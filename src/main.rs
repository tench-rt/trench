mod git;
mod history;
mod media;
mod report;
mod review;

use anyhow::{Context, Result, bail, ensure};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode, Stdio};

const HELP: &str = "\
Trench  •  Local Git diff viewer

Usage: trench [OPTIONS] [BASE [HEAD]] [-- PATH...]

  trench                          Tracked changes since HEAD, staged and unstaged
  trench -u                       Include untracked, non-ignored files
  trench --staged                 Compare HEAD to the index
  trench --unstaged               Compare the index to the working tree
  trench main                     Compare main to the working tree
  trench main HEAD                Compare two revisions (also main..HEAD)
  trench main...HEAD              Compare from their merge base
  trench HEAD~1 HEAD -- src       Limit the comparison to a path

  -C, --repo DIR                  Select a repository
  -o, --output FILE.html          Save a snapshot instead of using a temporary path
      --project                   Serve locally for jumps to tracked imports outside the diff
      --wait                      Include --project and wait for browser review. Print JSON
                                  (0 approved, 2 changes requested, 3 cancelled, 1 error)
      --no-history                Do not read or save review history, progress or drafts
      --no-open                   Print the path (or private live URL on stderr)
  -h, --help                      Show help
  -V, --version                   Show version

Paths after -- are relative to the repository root. Reports include file contents.";

#[derive(Default)]
struct Options {
    repo: PathBuf,
    output: Option<PathBuf>,
    no_open: bool,
    wait: bool,
    project: bool,
    no_history: bool,
    untracked: bool,
    staged: bool,
    unstaged: bool,
    refs: Vec<String>,
    paths: Vec<String>,
}

impl Options {
    fn parse(args: impl IntoIterator<Item = String>) -> Result<Self> {
        let mut options = Self {
            repo: ".".into(),
            ..Self::default()
        };
        let mut args = args.into_iter();
        while let Some(arg) = args.next() {
            match arg.as_str() {
                "-h" | "--help" => {
                    println!("{HELP}");
                    std::process::exit(0);
                }
                "-V" | "--version" => {
                    println!("trench {}", env!("CARGO_PKG_VERSION"));
                    std::process::exit(0);
                }
                "-C" | "--repo" => {
                    options.repo = args.next().context("Expected a repository path")?.into()
                }
                "-o" | "--output" => {
                    options.output = Some(args.next().context("Expected an HTML path")?.into())
                }
                "--no-open" => options.no_open = true,
                "--wait" => options.wait = true,
                "--project" => options.project = true,
                "--no-history" => options.no_history = true,
                "-u" | "--untracked" => options.untracked = true,
                "--staged" | "--cached" => options.staged = true,
                "--unstaged" => options.unstaged = true,
                "--" => {
                    options.paths = args.collect();
                    break;
                }
                _ if arg.starts_with('-') => bail!("Unknown option {arg}. Run trench --help"),
                _ => options.refs.push(arg),
            }
        }
        let refs = &options.refs;
        ensure!(
            !(options.wait || options.project) || options.output.is_none(),
            "--wait and --project serve a temporary local review. Omit --output"
        );
        ensure!(
            refs.len() <= 2,
            "Expected at most two revisions. Use -- before paths"
        );
        let range = refs.iter().any(|r| r.contains(".."));
        ensure!(!range || refs.len() == 1, "Use a revision range on its own");
        ensure!(
            !options.unstaged || (refs.is_empty() && !options.staged),
            "--unstaged compares the index to the working tree"
        );
        ensure!(
            !options.staged || (!range && refs.len() <= 1),
            "--staged takes at most one base revision"
        );
        ensure!(
            !options.untracked || (!options.staged && refs.len() < 2 && !range),
            "--untracked requires a working tree comparison"
        );
        Ok(options)
    }
}

fn save(
    path: Option<&Path>,
    write: impl FnOnce(&mut std::fs::File) -> Result<()>,
) -> Result<PathBuf> {
    let mut builder = tempfile::Builder::new();
    builder.prefix("trench-").suffix(".html");
    if let Some(path) = path {
        ensure!(
            path.extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("html")),
            "Choose an output path ending in .html"
        );
        let path = std::path::absolute(path)?;
        let mut file = builder.tempfile_in(path.parent().context("Missing output directory")?)?;
        write(file.as_file_mut())?;
        file.persist_noclobber(&path).with_context(|| {
            format!("Cannot save {}. Choose an unused filename", path.display())
        })?;
        return Ok(path);
    }
    let mut file = builder.tempfile()?;
    write(file.as_file_mut())?;
    Ok(file.keep()?.1)
}

fn open(path: impl AsRef<std::ffi::OsStr>) -> Result<()> {
    #[cfg(target_os = "windows")]
    let program = "explorer.exe";
    #[cfg(target_os = "macos")]
    let program = "open";
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let program = "xdg-open";
    let status = Command::new(program)
        .arg(path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()?;
    #[cfg(not(target_os = "windows"))]
    ensure!(status.success(), "The desktop did not open the report");
    #[cfg(target_os = "windows")]
    let _ = status;
    Ok(())
}

fn main() -> Result<ExitCode> {
    let opt = Options::parse(std::env::args().skip(1))?;
    let snapshot = git::collect(&opt)?;
    if opt.wait || opt.project {
        return review::run(&opt, &snapshot);
    }
    let path = save(opt.output.as_deref(), |file| {
        let mut writer = std::io::BufWriter::new(file);
        report::write_page(
            &mut writer,
            &snapshot,
            None,
            &serde_json::json!({"disabled": opt.no_history}),
        )?;
        writer.flush()?;
        Ok(())
    })?;
    println!("{}", path.display());
    if !opt.no_open {
        open(&path).context("Open the saved HTML file manually")?;
    }
    Ok(ExitCode::SUCCESS)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(args: &[&str]) -> Result<Options> {
        Options::parse(args.iter().map(|s| s.to_string()))
    }

    #[test]
    fn separates_paths_and_revisions() {
        let opts = parse(&[
            "-C",
            "folder",
            "--no-open",
            "main...HEAD",
            "--",
            "-x",
            "a b",
        ])
        .unwrap();
        assert_eq!(opts.refs, ["main...HEAD"]);
        assert_eq!(opts.paths, ["-x", "a b"]);
        assert!(opts.no_open);
    }

    #[test]
    fn rejects_ambiguous_comparisons() {
        for args in [
            &["--staged", "--unstaged"][..],
            &["-u", "A..B"],
            &["A", "B", "C"],
            &["--staged", "A", "B"],
            &["--unstaged", "A"],
            &["--unknown"],
            &["--wait", "-o", "result.html"],
        ] {
            assert!(parse(args).is_err());
        }
    }

    #[test]
    fn does_not_overwrite_a_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("view.html");
        save(Some(&path), |file| Ok(file.write_all(b"one")?)).unwrap();
        assert!(save(Some(&path), |file| Ok(file.write_all(b"two")?)).is_err());
        assert_eq!(std::fs::read_to_string(path).unwrap(), "one");
    }
}
