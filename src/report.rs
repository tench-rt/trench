use crate::media::Media;
use anyhow::{Context, Result, ensure};
use serde::Serialize;

#[derive(Default, PartialEq, Serialize)]
pub struct Snapshot {
    #[serde(skip)]
    pub root: std::path::PathBuf,
    #[serde(skip)]
    pub branch: String,
    pub project: String,
    pub left: String,
    pub right: String,
    pub base: String,
    pub head: String,
    pub merge_base: bool,
    pub files: Vec<File>,
    #[serde(serialize_with = "downloadable_patch")]
    pub patch: Vec<u8>,
}

// Keep the exact bytes for --wait, even when patch download is unavailable.
fn downloadable_patch<S: serde::Serializer>(
    bytes: &[u8],
    serializer: S,
) -> Result<S::Ok, S::Error> {
    std::str::from_utf8(bytes).ok().serialize(serializer)
}

#[derive(Default, PartialEq, Serialize)]
pub struct File {
    pub id: String,
    pub path: String,
    pub from: Option<String>,
    pub kind: char,
    pub modes: Option<String>,
    pub note: Option<&'static str>,
    pub before: Vec<String>,
    pub edits: Vec<Edit>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub media: Option<Media>,
    #[serde(skip)]
    pub blob: String,
    #[serde(skip)]
    pub new_blob: String,
}

// Positions are zero-based in the old file. A replacement is a single navigation stop.
#[derive(Serialize, Debug, Default, PartialEq)]
pub struct Edit(pub usize, pub usize, pub Vec<String>);

impl File {
    pub fn parse_patch(&mut self, patch: &str) -> Result<()> {
        let mut old = 0;
        let mut in_hunk = false;
        let mut group = false;
        for line in patch.split_terminator('\n') {
            if line.starts_with("diff --git ") {
                in_hunk = false;
            } else if line.starts_with("Binary files ") || line == "GIT binary patch" {
                self.note = Some("binary");
                return Ok(());
            } else if let Some(header) = line.strip_prefix("@@ -") {
                // In a zero-length range Git names the line *before* an insertion.
                let range = header.split_once(' ').context("Missing new range")?.0;
                let (start, len) = range.split_once(',').unwrap_or((range, "1"));
                old = start
                    .parse::<usize>()?
                    .saturating_sub(usize::from(len != "0"));
                in_hunk = true;
                group = false;
            } else if in_hunk {
                let Some(sign) = line.as_bytes().first() else {
                    continue;
                };
                match sign {
                    b' ' => {
                        old += 1;
                        group = false;
                    }
                    b'+' | b'-' => {
                        if !group {
                            self.edits.push(Edit(old, 0, Vec::new()));
                            group = true;
                        }
                        let edit = self.edits.last_mut().unwrap();
                        if *sign == b'-' {
                            edit.1 += 1;
                            old += 1;
                        } else {
                            edit.2.push(line[1..].trim_end_matches('\r').to_owned());
                        }
                    }
                    // Git can put this marker between the removed and added lines.
                    b'\\' => {}
                    _ => anyhow::bail!("Unexpected line inside Git hunk"),
                }
            }
        }
        Ok(())
    }

    pub fn load_before(&mut self, bytes: &[u8]) -> Result<()> {
        if bytes.contains(&0) {
            self.note = Some("binary");
        } else if let Ok(content) = std::str::from_utf8(bytes) {
            self.before = content.lines().map(String::from).collect();
            let mut end = 0;
            for Edit(start, count, _) in &self.edits {
                ensure!(
                    *start >= end && start + count <= self.before.len(),
                    "Inconsistent change ranges in {}",
                    self.path
                );
                end = start + count;
            }
        } else {
            self.note = Some("encoding");
        }
        Ok(())
    }
}

// Stream the snapshot into the output and escape script boundaries without
// retaining separate copies of the unescaped JSON, escaped JSON and HTML.
struct ScriptData;

impl serde_json::ser::Formatter for ScriptData {
    fn write_string_fragment<W: ?Sized + std::io::Write>(
        &mut self,
        writer: &mut W,
        fragment: &str,
    ) -> std::io::Result<()> {
        let mut parts = fragment.split('<');
        writer.write_all(parts.next().unwrap().as_bytes())?;
        for part in parts {
            writer.write_all(br"\u003c")?;
            writer.write_all(part.as_bytes())?;
        }
        Ok(())
    }
}

#[cfg(test)]
pub fn render(snapshot: &Snapshot) -> Result<String> {
    render_page(snapshot, None)
}

#[cfg(test)]
fn render_page(snapshot: &Snapshot, live: Option<&str>) -> Result<String> {
    let mut buffer = Vec::new();
    write_page(&mut buffer, snapshot, live, &serde_json::json!({}))?;
    Ok(String::from_utf8(buffer)?)
}

pub fn write_page(
    mut writer: impl std::io::Write,
    snapshot: &Snapshot,
    live: Option<&str>,
    seed: &serde_json::Value,
) -> Result<()> {
    let mut template = include_str!("../assets/index.html").to_string();
    if let Some(mode) = live {
        template = template
            .replace(
                "default-src 'none';",
                "default-src 'none'; connect-src 'self';",
            )
            .replace("<body>", &format!("<body data-live=\"{mode}\">"))
            .replace("/* ROUNDS */", include_str!("../assets/rounds.js"))
            .replace("<!-- REVIEW -->", include_str!("../assets/review.html"))
            .replace("/* REVIEW */", include_str!("../assets/review.js"));
    }
    let template = template
        .replace("/* STYLE */", include_str!("../assets/theme.css"))
        .replace("/* PREVIEW_STYLE */", include_str!("../assets/preview.css"))
        .replace("/* LANGUAGES */", include_str!("../assets/languages.js"))
        .replace("/* PREVIEWS */", include_str!("../assets/preview.js"))
        .replace("/* DIFF */", include_str!("../assets/diff.js"))
        .replace("/* WINDOW */", include_str!("../assets/window.js"))
        .replace("/* SEARCH */", include_str!("../assets/search.js"))
        .replace(
            "/* DEFINITIONS */",
            include_str!("../assets/definitions.js"),
        )
        .replace("/* VIEWER */", include_str!("../assets/viewer.js"));
    let (header, rest) = template.split_once("/* RESUME */").unwrap();
    let (middle, footer) = rest.split_once("/* SNAPSHOT */").unwrap();
    writer.write_all(header.as_bytes())?;
    seed.serialize(&mut serde_json::Serializer::with_formatter(
        &mut writer,
        ScriptData,
    ))?;
    writer.write_all(middle.as_bytes())?;
    snapshot.serialize(&mut serde_json::Serializer::with_formatter(
        &mut writer,
        ScriptData,
    ))?;
    writer.write_all(footer.as_bytes())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_insertions_context_and_removals() {
        let mut f = File::default();
        f.parse_patch("@@ -0,0 +1 @@\n+head\n@@ -2,4 +3,4 @@ fn a()\n same\n---before\n+++after\n middle\n-last\n\\ No newline at end of file\n+done\n").unwrap();
        assert_eq!(
            f.edits,
            [
                Edit(0, 0, vec!["head".into()]),
                Edit(2, 1, vec!["++after".into()]),
                Edit(4, 1, vec!["done".into()]),
            ]
        );
    }

    #[test]
    fn untrusted_sources_are_data() {
        let snap = Snapshot {
            project: "</script><img src=x>".into(),
            ..Default::default()
        };
        let html = render(&snap).unwrap();
        assert!(!html.contains("</script><img"));
        assert!(html.contains("\\u003c/script>"));
    }

    #[test]
    fn draft_and_diff_cannot_end_their_script_or_replace_template_markers() -> Result<()> {
        let value = "</script>/* SNAPSHOT */<img src=x>/* RESUME */<";
        let snap = Snapshot {
            project: value.into(),
            ..Default::default()
        };
        let mut page = Vec::new();
        write_page(
            &mut page,
            &snap,
            Some("wait"),
            &serde_json::json!({"general":value}),
        )?;
        let html = String::from_utf8(page)?;
        for (id, key) in [("resume", "general"), ("snapshot", "project")] {
            let data = html
                .split_once(&format!("id=\"{id}\" type=\"application/json\">"))
                .unwrap()
                .1
                .split_once("</script>")
                .unwrap()
                .0;
            assert!(!data.contains('<'));
            assert_eq!(serde_json::from_str::<serde_json::Value>(data)?[key], value);
        }
        Ok(())
    }

    #[test]
    fn only_live_reports_can_contact_the_local_process() {
        let snap = Snapshot::default();
        let offline = render(&snap).unwrap();
        assert!(!offline.contains("connect-src"));
        assert!(!offline.contains("id=\"submitReview\""));
        assert!(!offline.contains("fetch("));
        let live = render_page(&snap, Some("wait")).unwrap();
        assert!(live.contains("connect-src 'self'"));
        assert!(live.contains("id=\"submitReview\""));
        assert!(live.contains("<body data-live=\"wait\">"));
    }

    #[test]
    fn handles_crlf_and_missing_trailing_newline() {
        let mut f = File::default();
        f.parse_patch("@@ -1 +1 @@\n-abc\r\n+def\n\\ No newline at end of file\n")
            .unwrap();
        f.load_before(b"abc\r\n").unwrap();
        assert_eq!(f.before, ["abc"]);
        assert_eq!(f.edits, [Edit(0, 1, vec!["def".into()])]);
    }
}
