use crate::Options;
use crate::media::Media;
use crate::report::{File, Snapshot};
use anyhow::{Context, Result, ensure};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};

fn git(root: &Path) -> Command {
    let mut cmd = Command::new("git");
    cmd.current_dir(root).env("GIT_OPTIONAL_LOCKS", "0").args([
        "-c",
        "core.quotePath=true",
        "-c",
        "diff.suppressBlankEmpty=false",
    ]);
    cmd
}

fn checked(result: Output) -> Result<Vec<u8>> {
    ensure!(
        result.status.success(),
        "Git failed: {}",
        String::from_utf8_lossy(&result.stderr).trim()
    );
    Ok(result.stdout)
}

fn query(root: &Path, args: &[&str]) -> Result<String> {
    let output = git(root)
        .args(args)
        .output()
        .context("Cannot start Git in the selected directory")?;
    Ok(String::from_utf8(checked(output)?)?
        .trim_end_matches(['\r', '\n'])
        .to_owned())
}

fn revision(root: &Path, name: &str) -> Result<String> {
    query(
        root,
        &[
            "rev-parse",
            "--verify",
            "--end-of-options",
            &format!("{name}^{{commit}}"),
        ],
    )
    .with_context(|| format!("Cannot resolve revision {name}"))
}

fn comparison(root: &Path, opt: &Options, out: &mut Snapshot) -> Result<Vec<String>> {
    let branch = query(root, &["symbolic-ref", "--quiet", "--short", "HEAD"])
        .unwrap_or_else(|_| "HEAD".into());
    let label = |r: &str| {
        if r == "HEAD" {
            branch.clone()
        } else {
            r.to_owned()
        }
    };
    let mut args = Vec::new();
    if opt.unstaged {
        out.left = "Index".into();
        out.right = "Working tree".into();
        return Ok(args);
    }
    let spec = opt.refs.first().map_or("HEAD", String::as_str);
    let merge = spec.contains("...");
    let (a, b) = match spec.split_once(if merge { "..." } else { ".." }) {
        Some((a, b)) => (
            if a.is_empty() { "HEAD" } else { a },
            Some(if b.is_empty() { "HEAD" } else { b }),
        ),
        None => (spec, opt.refs.get(1).map(String::as_str)),
    };
    out.left = label(a);
    let mut base = match revision(root, a) {
        Ok(id) => id,
        Err(_) if opt.refs.is_empty() && branch != "HEAD" => {
            // An unborn branch has no HEAD. Ask Git for the empty tree in its own hash format.
            out.left = "Empty tree".into();
            query(root, &["hash-object", "-t", "tree", "--stdin"])?
        }
        Err(error) => return Err(error),
    };
    if let Some(b) = b {
        let head = revision(root, b)?;
        if merge {
            base = query(root, &["merge-base", &base, &head])?;
            out.merge_base = true;
        }
        out.right = label(b);
        out.head = head[..8].into();
        args.push(head);
    } else if opt.staged {
        out.right = "Index".into();
        args.push("--cached".into());
    } else {
        out.right = "Working tree".into();
    }
    out.base = base[..8].into();
    if opt.staged {
        args.push(base)
    } else {
        args.insert(0, base)
    }
    Ok(args)
}

fn diff(root: &Path, no_index: bool, revs: &[String], paths: &[String]) -> Result<Vec<u8>> {
    let mut cmd = git(root);
    cmd.arg("diff");
    if no_index {
        cmd.arg("--no-index");
    }
    cmd.args([
        "--raw",
        "--patch",
        "-z",
        "--no-abbrev",
        "--full-index",
        "--no-ext-diff",
        "--no-textconv",
        "--no-color",
        "--no-relative",
        "--src-prefix=a/",
        "--dst-prefix=b/",
        "--submodule=short",
        "--unified=3",
        "--find-renames",
    ])
    .args(revs)
    .arg("--");
    if no_index {
        cmd.arg("/dev/null");
    }
    let result = cmd.args(paths).output()?;
    // --no-index follows diff(1): exit code 1 means differences were found.
    if no_index && result.status.code() == Some(1) {
        return Ok(result.stdout);
    }
    checked(result)
}

fn field<'a>(input: &mut &'a [u8]) -> Result<&'a str> {
    let len = input
        .iter()
        .position(|&b| b == 0)
        .context("Unterminated Git field")?;
    let value = std::str::from_utf8(&input[..len]).context("Non-UTF-8 Git path")?;
    *input = &input[len + 1..];
    Ok(value)
}

fn append(mut bytes: &[u8], out: &mut Snapshot) -> Result<()> {
    if bytes.is_empty() {
        return Ok(());
    }
    let start = out.files.len();
    // With --raw -z --patch, Git sends NUL-delimited names before any patch text.
    while bytes.first() == Some(&b':') {
        let rec = field(&mut bytes)?;
        let parts: Vec<_> = rec
            .trim_start_matches(':')
            .split_ascii_whitespace()
            .collect();
        ensure!(
            parts.len() == 5,
            "Resolve unmerged files before generating a report"
        );
        let kind = parts[4].chars().next().context("Missing file status")?;
        ensure!(
            kind != 'U',
            "Resolve unmerged files before generating a report"
        );
        let mut path = field(&mut bytes)?.to_owned();
        let mut from = None;
        if matches!(kind, 'R' | 'C') {
            from = Some(path);
            path = field(&mut bytes)?.to_owned();
        }
        let mut file = File {
            path,
            from,
            kind,
            ..Default::default()
        };
        if parts[0] != parts[1] && !matches!(kind, 'A' | 'D') {
            file.modes = Some(format!("{} → {}", parts[0], parts[1]));
        }
        if parts[..2].contains(&"160000") {
            file.note = Some("submodule");
        } else if kind == 'T' {
            file.note = Some("type");
        } else {
            if kind != 'A' {
                file.blob = parts[2].to_owned();
            }
            if !parts[..2].contains(&"120000") {
                file.media = Media::for_path(&file.path);
                if file.media.is_some() && kind != 'D' && !parts[3].bytes().all(|b| b == b'0') {
                    file.new_blob = parts[3].to_owned();
                }
            }
        }
        out.files.push(file);
    }
    ensure!(
        bytes.first() == Some(&0),
        "Unexpected Git output. Check for unresolved conflicts"
    );
    let bytes = &bytes[1..];
    if let Ok(patch) = std::str::from_utf8(bytes) {
        if let Some(all) = &mut out.patch {
            all.push_str(patch);
        }
    } else {
        // A lossy patch must never be offered for download.
        out.patch = None;
    }
    let mut sections = bytes
        .split_inclusive(|&b| b == b'\n')
        .scan(0usize, |pos, line| {
            let i = *pos;
            *pos += line.len();
            Some((i, line))
        })
        .filter_map(|(i, l)| l.starts_with(b"diff --git ").then_some(i))
        .chain(std::iter::once(bytes.len()));
    let mut at = sections.next().context("Missing patch")?;
    for f in &mut out.files[start..] {
        // A file type change produces a deletion and an addition in a single raw entry.
        if f.kind == 'T' {
            sections.next().context("Missing old file type")?;
        }
        let end = sections
            .next()
            .with_context(|| format!("Missing patch for {}", f.path))?;
        if f.note.is_none() {
            if let Ok(patch) = std::str::from_utf8(&bytes[at..end]) {
                f.parse_patch(patch)
                    .with_context(|| format!("Invalid patch for {}", f.path))?;
            } else {
                f.note = Some("encoding");
            }
        }
        at = end;
    }
    ensure!(at == bytes.len(), "Unexpected extra Git patch");
    Ok(())
}

// A zero right-hand object ID in a worktree diff means the content lives on disk.
// Never dereference a worktree symlink or use a filename from the patch text.
fn working_media(root: &Path, path: &str) -> Result<Option<Vec<u8>>> {
    let path = root.join(path);
    if !path.symlink_metadata()?.file_type().is_file() {
        return Ok(None);
    }
    let resolved = path.canonicalize()?;
    if !resolved.starts_with(root.canonicalize()?) {
        return Ok(None);
    }
    Ok(Some(std::fs::read(resolved)?))
}

// Read the original text and both versions of media from a single Git process.
fn load_blobs(root: &Path, files: &mut [File], worktree: bool) -> Result<()> {
    let mut ids = Vec::new();
    let mut requests = Vec::new();
    for (index, f) in files.iter_mut().enumerate() {
        if !f.blob.is_empty() && (f.note.is_none() || f.media.is_some()) {
            writeln!(ids, "{}", f.blob)?;
            requests.push((index, 0));
        }
        if !f.new_blob.is_empty() {
            writeln!(ids, "{}", f.new_blob)?;
            requests.push((index, 1));
        } else if worktree
            && f.kind != 'D'
            && let Some(media) = &mut f.media
            && let Some(bytes) = working_media(root, &f.path)?
        {
            media.set(1, &f.path, &bytes);
        }
    }
    if ids.is_empty() {
        return Ok(());
    }
    let mut child = git(root)
        .args(["cat-file", "--batch"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let mut input = child.stdin.take().context("Cannot write Git input")?;
    // Drain stdout while sending the IDs to avoid filling the pipe on large comparisons.
    let sender = std::thread::spawn(move || input.write_all(&ids));
    let output = child.wait_with_output()?;
    sender
        .join()
        .map_err(|_| anyhow::anyhow!("Git input thread failed"))??;
    let bytes = checked(output)?;
    let mut data = bytes.as_slice();
    for (index, side) in requests {
        let f = &mut files[index];
        let object = if side == 0 { &f.blob } else { &f.new_blob };
        let header = data
            .iter()
            .position(|&b| b == b'\n')
            .context("Missing blob header")?;
        let line = std::str::from_utf8(&data[..header])?;
        let len = line
            .strip_prefix(&format!("{object} blob "))
            .with_context(|| format!("Cannot read Git blob for {}", f.path))?
            .parse::<usize>()?;
        data = &data[header + 1..];
        ensure!(data.get(len) == Some(&b'\n'), "Incomplete file from Git");
        if side == 0 && f.note.is_none() {
            f.load_before(&data[..len])?;
        }
        if let Some(media) = &mut f.media {
            let path = if side == 0 {
                f.from.as_ref().unwrap_or(&f.path)
            } else {
                &f.path
            };
            media.set(side, path, &data[..len]);
        }
        data = &data[len + 1..];
    }
    Ok(())
}

pub fn collect(opt: &Options) -> Result<Snapshot> {
    let root = PathBuf::from(query(&opt.repo, &["rev-parse", "--show-toplevel"])?);
    let mut out = Snapshot {
        project: root
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
        patch: Some(String::new()),
        ..Default::default()
    };
    let revs = comparison(&root, opt, &mut out)?;
    append(&diff(&root, false, &revs, &opt.paths)?, &mut out)?;
    if opt.untracked {
        let paths = checked(
            git(&root)
                .args(["ls-files", "-z", "--others", "--exclude-standard", "--"])
                .args(&opt.paths)
                .output()?,
        )?;
        let mut paths = paths.as_slice();
        while !paths.is_empty() {
            let path = field(&mut paths)?.to_owned();
            // An untracked nested repository is not a regular file.
            if path.ends_with('/') {
                continue;
            }
            let ty = root.join(&path).symlink_metadata()?.file_type();
            if ty.is_file() || ty.is_symlink() {
                append(&diff(&root, true, &[], &[path])?, &mut out)?;
            }
        }
    }
    load_blobs(&root, &mut out.files, !opt.staged && out.head.is_empty())?;
    out.files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repo() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        checked(git(dir.path()).args(["init", "-q"]).output().unwrap()).unwrap();
        dir
    }

    fn opts(root: &Path) -> Options {
        Options {
            repo: root.into(),
            ..Default::default()
        }
    }

    #[test]
    fn reads_media_from_the_selected_side_of_the_index() -> Result<()> {
        let dir = repo();
        let root = dir.path();
        let path = root.join("picture.png");
        std::fs::write(&path, b"old\0")?;
        checked(git(root).args(["add", "picture.png"]).output()?)?;
        std::fs::write(&path, b"new\0")?;
        let staged = collect(&Options {
            staged: true,
            ..opts(root)
        })?;
        let before = &staged.files[0].media.as_ref().unwrap().sides;
        assert!(before[0].is_none());
        assert_eq!(
            before[1].as_ref().unwrap().url,
            "data:image/png;base64,b2xkAA=="
        );
        let changes = collect(&Options {
            unstaged: true,
            ..opts(root)
        })?;
        let pair = &changes.files[0].media.as_ref().unwrap().sides;
        assert_eq!(
            pair[0].as_ref().unwrap().url,
            before[1].as_ref().unwrap().url
        );
        assert_eq!(
            pair[1].as_ref().unwrap().url,
            "data:image/png;base64,bmV3AA=="
        );
        std::fs::remove_file(path)?;
        let deleted = collect(&Options {
            unstaged: true,
            ..opts(root)
        })?;
        let old_only = &deleted.files[0].media.as_ref().unwrap().sides;
        assert!(old_only[0].is_some() && old_only[1].is_none());
        Ok(())
    }

    #[test]
    fn untracked_svg_keeps_source_and_image_separate() -> Result<()> {
        let dir = repo();
        let svg = "<svg><script>alert(1)</script></svg>";
        std::fs::write(dir.path().join("test.svg"), svg)?;
        let out = collect(&Options {
            untracked: true,
            ..opts(dir.path())
        })?;
        let f = &out.files[0];
        assert_eq!(f.edits[0].2[0], svg);
        let image = f.media.as_ref().unwrap().sides[1].as_ref().unwrap();
        assert!(image.url.starts_with("data:image/svg+xml;base64,"));
        assert!(!crate::report::render(&out)?.contains(svg));
        Ok(())
    }

    #[test]
    fn compares_an_unborn_branch_without_changing_the_index() -> Result<()> {
        let dir = repo();
        let root = dir.path();
        assert!(collect(&opts(root))?.files.is_empty());
        std::fs::write(root.join(".gitignore"), "private\n")?;
        std::fs::write(root.join("private"), "ignored")?;
        std::fs::write(root.join("новый файл.txt"), "hi\n")?;
        std::fs::write(root.join("empty"), "")?;
        std::fs::write(root.join("pic.dat"), [1, 2, 0, 4])?;
        let out = collect(&Options {
            untracked: true,
            ..opts(root)
        })?;
        assert_eq!(out.files.len(), 4);
        assert!(out.files.iter().any(|f| f.note == Some("binary")));
        assert!(
            out.files
                .iter()
                .any(|f| f.path == "новый файл.txt" && f.edits.len() == 1)
        );
        assert!(query(root, &["ls-files"])?.is_empty());
        Ok(())
    }

    #[test]
    fn index_and_working_tree_use_different_bases() -> Result<()> {
        let dir = repo();
        let root = dir.path();
        let file = root.join("sample.rs");
        std::fs::write(&file, "one\ntwo\nthree\n")?;
        checked(git(root).args(["add", "sample.rs"]).output()?)?;
        std::fs::write(&file, "one\n2\nthree\n")?;
        let staged = collect(&Options {
            staged: true,
            ..opts(root)
        })?;
        let unstaged = collect(&Options {
            unstaged: true,
            ..opts(root)
        })?;
        assert_eq!(staged.files[0].kind, 'A');
        assert_eq!(unstaged.files[0].before, ["one", "two", "three"]);
        assert_eq!(
            unstaged.files[0].edits,
            [crate::report::Edit(1, 1, vec!["2".into()])]
        );
        std::fs::remove_file(file)?;
        let deleted = collect(&Options {
            unstaged: true,
            ..opts(root)
        })?;
        assert_eq!(deleted.files[0].kind, 'D');
        assert_eq!(deleted.files[0].edits[0].1, 3);
        Ok(())
    }

    #[test]
    fn limits_untracked_files_to_selected_paths() -> Result<()> {
        let dir = repo();
        let root = dir.path();
        std::fs::write(root.join("one.rs"), "one")?;
        std::fs::write(root.join("two.rs"), "two")?;
        assert!(collect(&opts(root))?.files.is_empty());
        let out = collect(&Options {
            paths: vec!["one.rs".into()],
            untracked: true,
            ..opts(root)
        })?;
        assert_eq!(out.files.len(), 1);
        assert_eq!(out.files[0].path, "one.rs");
        assert!(!out.patch.unwrap().contains("two.rs"));
        Ok(())
    }

    #[test]
    fn rejects_missing_explicit_revision() {
        let dir = repo();
        let out = collect(&Options {
            refs: vec!["missing".into()],
            ..opts(dir.path())
        });
        assert!(out.is_err());
    }

    #[test]
    fn preserves_rename_paths_and_mode_changes() -> Result<()> {
        let mut out = Snapshot::default();
        append(b":100644 100755 abc def R100\0old file\0new file\0\0diff --git a/old file b/new file\nold mode 100644\nnew mode 100755\nsimilarity index 100%\nrename from old file\nrename to new file\n",&mut out)?;
        let f = &out.files[0];
        assert_eq!(f.path, "new file");
        assert_eq!(f.from.as_deref(), Some("old file"));
        assert!(f.modes.is_some());
        Ok(())
    }
}
