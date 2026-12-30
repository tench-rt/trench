//! Local review state. A saved draft is never a decision.
use crate::{Options, report::Snapshot, review::LineComment};
use anyhow::{Context, Result, ensure};
use flate2::{Compression, write::GzEncoder};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

#[derive(Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Progress {
    pub viewed: Vec<String>,
    pub notes: Vec<LineComment>,
    pub general: String,
}

impl Progress {
    pub fn valid(&self, snapshot: &Snapshot, wait: bool) -> bool {
        let mut ids: HashSet<_> = snapshot.files.iter().map(|f| f.id.as_str()).collect();
        self.viewed.len() <= ids.len()
            && self.viewed.iter().all(|id| ids.remove(id.as_str()))
            && (wait || (self.notes.is_empty() && self.general.is_empty()))
            && self.notes.iter().all(|n| n.valid(snapshot))
    }

    fn clear_draft(&mut self) {
        self.notes.clear();
        self.general.clear();
    }
}

#[derive(Default, Deserialize, Serialize)]
struct Saved {
    version: String,
    progress: Progress,
}

pub struct History {
    path: PathBuf,
    saved: Saved,
    previous: Option<fs::File>,
}

fn directory() -> Option<PathBuf> {
    let dir = |name| {
        std::env::var_os(name)
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
    };
    dir("TRENCH_STATE_DIR").or_else(|| {
        dir("XDG_STATE_HOME")
            .or_else(|| dir("LOCALAPPDATA"))
            .or_else(|| dir("HOME").map(|p| p.join(".local/state")))
            .map(|p| p.join("trench"))
    })
}

fn private_dir(path: &Path, root: &Path) -> Result<()> {
    // Also check the existing parent when XDG_STATE_HOME points through
    // a symlink. Creating even an empty directory in the project is unwanted.
    let parent = path
        .ancestors()
        .find(|p| p.exists())
        .context("Missing parent")?;
    ensure!(
        !path
            .components()
            .any(|c| c == std::path::Component::ParentDir)
            && !parent.canonicalize()?.starts_with(root),
        "Keep review state outside the repository"
    );
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.recursive(true).create(path)?;
    ensure!(
        path.symlink_metadata()?.is_dir(),
        "Invalid history directory"
    );
    Ok(())
}

fn write_atomic(path: &Path, write: impl FnOnce(&mut fs::File) -> Result<()>) -> Result<()> {
    let mut tmp = tempfile::NamedTempFile::new_in(path.parent().context("Missing directory")?)?;
    write(tmp.as_file_mut())?;
    tmp.persist(path)?;
    Ok(())
}

const LIFETIME: Duration = Duration::from_secs(14 * 24 * 60 * 60);

fn expire(directory: &Path) {
    let Ok(entries) = fs::read_dir(directory) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        let Some((id, kind)) = name.split_once('.') else {
            continue;
        };
        if id.len() == 64
            && id.bytes().all(|b| b.is_ascii_hexdigit())
            && matches!(kind, "progress.json" | "previous.gz")
            && entry.file_type().is_ok_and(|ty| ty.is_file())
            && entry
                .metadata()
                .and_then(|m| m.modified())
                .is_ok_and(|t| t.elapsed().is_ok_and(|age| age > LIFETIME))
        {
            let _ = fs::remove_file(entry.path());
        }
    }
}

impl History {
    pub fn open(opt: &Options, snapshot: &Snapshot) -> Result<Self> {
        Self::at(
            directory().context("Missing state directory")?,
            opt,
            snapshot,
        )
    }

    fn at(directory: PathBuf, opt: &Options, snapshot: &Snapshot) -> Result<Self> {
        let directory = directory.join("reviews");
        private_dir(&directory, &snapshot.root.canonicalize()?)?;
        expire(&directory);
        let index = if opt.wait && opt.unstaged {
            Some(crate::git::index_key(&snapshot.root, &opt.paths)?)
        } else {
            None
        };
        let scope = serde_json::to_vec(&(
            1,
            &snapshot.root,
            &snapshot.branch,
            &snapshot.base,
            index,
            &opt.refs,
            &opt.paths,
            opt.staged,
            opt.unstaged,
            opt.untracked,
            opt.wait,
        ))?;
        let path = directory.join(blake3::hash(&scope).to_hex().as_str());
        let mut saved: Saved = fs::read(path.with_extension("progress.json"))
            .ok()
            .and_then(|v| serde_json::from_slice(&v).ok())
            .unwrap_or_default();
        let mut hash = blake3::Hasher::new();
        hash.update(snapshot.head.as_bytes());
        let ids: HashSet<_> = snapshot
            .files
            .iter()
            .map(|f| {
                hash.update(f.id.as_bytes());
                f.id.as_str()
            })
            .collect();
        let version = hash.finalize().to_hex().to_string();
        saved.progress.viewed.retain(|id| ids.contains(id.as_str()));
        if saved.version != version || !saved.progress.valid(snapshot, opt.wait) {
            saved.progress.clear_draft();
        }
        saved.version = version;
        // Pin this session to the same previous submission even if another
        // Trench process replaces it before the user switches views.
        let previous = fs::File::open(path.with_extension("previous.gz")).ok();
        Ok(Self {
            path,
            saved,
            previous,
        })
    }

    pub fn seed(&self) -> serde_json::Value {
        serde_json::json!({
            "progress": self.saved.progress,
            "previous": self.previous.is_some(),
        })
    }

    pub fn previous(&mut self) -> Option<&mut fs::File> {
        use std::io::Seek;
        let file = self.previous.as_mut()?;
        file.rewind().ok()?;
        Some(file)
    }

    fn persist(&self) -> Result<()> {
        write_atomic(&self.path.with_extension("progress.json"), |file| {
            serde_json::to_writer(file, &self.saved)?;
            Ok(())
        })
    }

    pub fn save(&mut self, progress: Progress) -> Result<()> {
        self.saved.progress = progress;
        self.persist()
    }

    pub fn finish(&mut self, snapshot: &Snapshot, remember: bool) -> Result<()> {
        self.saved.progress.clear_draft();
        self.persist()?;
        if remember {
            // Save only the files needed to build the next comparison. Never persist
            // approval, a command to publish, or the private loopback URL.
            write_atomic(&self.path.with_extension("previous.gz"), |file| {
                let mut gzip = GzEncoder::new(file, Compression::fast());
                {
                    // Batch the serializer's many small writes before compression.
                    let mut json = BufWriter::with_capacity(64 * 1024, &mut gzip);
                    serde_json::to_writer(&mut json, &snapshot.files)?;
                    json.flush()?;
                }
                gzip.finish()?;
                Ok(())
            })?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::report::File;
    use flate2::read::GzDecoder;

    fn snapshot(root: &Path) -> Snapshot {
        Snapshot {
            root: root.into(),
            branch: "main".into(),
            base: "base".into(),
            files: ["a", "b"]
                .into_iter()
                .map(|name| File {
                    id: name.repeat(64),
                    path: name.into(),
                    kind: 'M',
                    before: vec!["hello".into()],
                    ..Default::default()
                })
                .collect(),
            ..Default::default()
        }
    }

    fn progress() -> Result<Progress> {
        Ok(Progress {
            viewed: vec!["a".repeat(64), "b".repeat(64)],
            general: "Instruction".into(),
            notes: vec![serde_json::from_str(
                r#"{"path":"a","line":1,"side":"new","text":"Comment"}"#,
            )?],
        })
    }

    #[test]
    fn only_a_matching_comparison_can_restore_a_draft() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let repo = tempfile::tempdir()?;
        let mut snap = snapshot(repo.path());
        let mut opt = Options {
            wait: true,
            ..Default::default()
        };
        let open = |opt: &Options, snap: &Snapshot| History::at(tmp.path().into(), opt, snap);
        let mut state = open(&opt, &snap)?;
        let mut invalid = progress()?;
        assert!(invalid.valid(&snap, true));
        assert!(!invalid.valid(&snap, false));
        invalid.viewed[0] = "b".repeat(64);
        assert!(!invalid.valid(&snap, true));
        invalid.viewed[0] = "c".repeat(64);
        assert!(!invalid.valid(&snap, true));
        state.save(progress()?)?;
        let saved = open(&opt, &snap)?.saved.progress;
        assert_eq!(saved.general, "Instruction");
        assert_eq!(saved.notes.len(), 1);
        assert_eq!(saved.viewed.len(), 2);
        snap.files[0].id = "f".repeat(64);
        let changed = open(&opt, &snap)?.saved.progress;
        assert_eq!(changed.viewed, ["b".repeat(64)]);
        assert!(changed.general.is_empty() && changed.notes.is_empty());
        opt.paths.push("b".into());
        assert!(open(&opt, &snap)?.saved.progress.viewed.is_empty());
        opt.paths.clear();
        snap.branch = "other".into();
        assert!(open(&opt, &snap)?.saved.progress.viewed.is_empty());
        Ok(())
    }

    #[test]
    fn submitting_stores_only_files_and_cancelling_preserves_the_previous_round() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let repo = tempfile::tempdir()?;
        let snap = snapshot(repo.path());
        let opt = Options {
            wait: true,
            ..Default::default()
        };
        let open = || History::at(tmp.path().into(), &opt, &snap);
        let mut state = open()?;
        assert!(state.previous().is_none());
        state.save(progress()?)?;
        state.finish(&snap, true)?;
        let mut next = open()?;
        assert!(next.saved.progress.general.is_empty() && next.saved.progress.notes.is_empty());
        assert_eq!(next.saved.progress.viewed.len(), 2);
        next.save(progress()?)?;
        next.finish(&snap, false)?;
        let mut last = open()?;
        assert!(last.saved.progress.notes.is_empty() && last.saved.progress.general.is_empty());
        for _ in 0..2 {
            let gz = GzDecoder::new(last.previous().unwrap());
            assert_eq!(
                serde_json::from_reader::<_, serde_json::Value>(gz)?,
                serde_json::to_value(&snap.files)?
            );
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            for entry in fs::read_dir(tmp.path().join("reviews"))? {
                assert_eq!(entry?.metadata()?.permissions().mode() & 0o077, 0);
            }
        }
        Ok(())
    }

    #[test]
    fn state_stays_outside_the_worktree_and_expires_selectively() -> Result<()> {
        let repo = tempfile::tempdir()?;
        let snap = snapshot(repo.path());
        let inside = repo.path().join("state");
        assert!(History::at(inside.clone(), &Options::default(), &snap).is_err());
        assert!(!inside.exists());
        let tmp = tempfile::tempdir()?;
        let id = "1".repeat(64);
        let old = tmp.path().join(format!("{id}.previous.gz"));
        let keep = tmp.path().join(format!("{id}.other"));
        let new = tmp.path().join(format!("{id}.progress.json"));
        fs::write(&new, "current")?;
        for file in [&old, &keep] {
            fs::File::create(file)?
                .set_modified(std::time::SystemTime::now() - LIFETIME - Duration::from_secs(60))?;
        }
        expire(tmp.path());
        assert!(!old.exists() && new.exists() && keep.exists());
        Ok(())
    }
}
