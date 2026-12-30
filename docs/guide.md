# Trench guide

Install from the checkout with `cargo install --path . --locked` using stable Rust. Run Trench inside a Git working tree or select one with `-C`. You need Git and a browser.

## Compare

| Command | Comparison |
| --- | --- |
| `trench` | HEAD against the working tree, including staged changes |
| `trench -u` | Also include untracked files that Git does not ignore |
| `trench --staged` | HEAD against the index |
| `trench --unstaged` | Index against the working tree |
| `trench main` | Branch or commit against the working tree |
| `trench main HEAD` | Two revisions, equivalent to `trench main..HEAD` |
| `trench main...HEAD` | Merge base against HEAD |
| `trench HEAD~1 HEAD -- src tests` | Last commit, limited to paths relative to the repository root |

By default Trench prints the path to a standalone HTML snapshot in your temporary directory. To save it elsewhere, choose an unused filename outside the compared tree or in an ignored directory.

```sh
trench -C ../project --no-open -o review.html main...HEAD
```

## Navigate

- Drag tabs to reorder them. Right-click a tab to close others or tabs on either side. Middle-click closes one tab.
- Closing a folder also closes its subfolders. The double arrow on its row expands or collapses a branch. The buttons above the tree act on all folders.
- Search paths and code with `Ctrl+Shift+F` (`⌘⇧F`). The tree lists one result per matching line, including removed and folded lines. Use `Enter` or `Shift+Enter` to step through the results.
- Use `Ctrl+F` (`⌘F`) for every occurrence in the open file. Pick either side or both. `F3` and `Shift+F3` move between matches.
- `F7` and `Shift+F7` follow changes across filtered files. Changed words are highlighted. **Ignore whitespace** affects highlighting and navigation only. Use `Alt+←` and `Alt+→` to switch files, `?` for shortcuts.
- Check a file or press `V` to mark it viewed. Click the progress counter to hide viewed files. Editing a file resets its check on the next comparison.
- Switch between EN and RU or download the Git patch with **.diff**.

### Go to Definition

Ctrl-click a name or import (⌘-click on macOS), or click it and press `F12` or `Ctrl+B` / `⌘B`. Use the **F12** button if your browser reserves the key. Go back with the arrow beside the path or `Ctrl+Alt+←`.

Lookup searches the selected side of the diff, including folded lines. In unified view, removed lines use the old version and shared lines use the new version. Language patterns can miss generated code, re-exports, overloads and complex scopes.

Run `trench --project` to follow imports into tracked files outside the diff. In `use crate::tools::double;`, click `tools` for the module or `double` for the function. Common relative JS/TS imports, Python imports and C/C++ includes also work. Dependencies outside the repository and custom build aliases are unavailable.

Trench reads individual UTF-8 files up to 2 MiB on demand from the selected commit, index or working tree. Source tabs stay separate from the change list, search and patch. Use × in the header to stop the server.

### Previews

Compare images side by side, drag the slider or highlight changed pixels. Pixel comparison uses one frame up to 16 megapixels. SVG also has a code view. For TTF, OTF, WOFF or WOFF2 fonts, type a sample and adjust its size.

Switch from **Code** to **Page** in HTML files for a static preview. Scripts and network access are disabled. Relative images, fonts and linked CSS must be in the diff.

## Agent reviews

Have the same running agent (for example, Codex CLI or Claude Code) execute `trench -u --wait` and wait for its result. The command includes project navigation. Trench returns one JSON line on stdout. The caller handles any subsequent edits, commits and pushes.

Click a line number to comment. Shift-click a second number on the same side to select a range. **Suggest replacement** starts with the selected code. Clear the replacement to suggest deletion. Click **Done** or press `Ctrl+Enter` / `⌘Enter`. In **Submit review**, click a location to edit a comment or add a general note below the list.

On the next `--wait` run with the same repository, branch, base and options, **Since review** compares the last submitted version with the current one, including reverted files. You can comment on current lines that belong to the full diff. For other changes use the general comment. Approval and the **.diff** download always cover the full comparison.

| Action | Exit | stdout |
| --- | --- | --- |
| Approve | 0 | `{"decision":"approved","comments":[]}` |
| Request changes | 2 | `{"decision":"changes_requested","comments":[{"path":"src/main.rs","side":"new","line":12,"text":"Add a test"}],"general_comment":"Explain the API change"}` |
| Send comment | 2 | `{"decision":"changes_requested","comments":[],"general_comment":"Why change the API?"}` |
| Cancel review | 3 | `{"decision":"cancelled"}` |
| Empty or stale comparison, or error | 1 | No decision |

- Each entry in `comments` has a path, side (`old` or `new`), one-based `line` and `text`. Optional `end_line` is inclusive. Optional `suggestion` replaces that range, preserving whitespace. An empty string suggests deletion. Trench passes suggestions to the agent without applying them.
- `general_comment` is an optional question or instruction for the agent. Trench omits it when blank. Any general comment returns exit 2, including an explicit request to publish. The agent interprets the text according to the project's rules.

Trench rechecks the comparison before returning approval or a general comment. If it changed, the command exits 1 without a decision. Copy unsent comments before closing the dialog. Cancellation discards drafts. Submissions are limited to 1 MiB of JSON.

Define how the agent handles each field in your project's instructions, such as `AGENTS.md`.

> Run `trench -u --wait`. On approval, commit and push the reviewed changes. On exit 2, follow `general_comment` and address each line comment separately. An explicit instruction like “push to dev” authorizes that action without another review if the diff is unchanged and all comments are resolved. A question or branch name alone grants no permission. Show a fresh review if the diff changed or a decision is still needed. Stop on cancellation or error.

## Privacy and limits

Live sessions save viewed files locally. In `--wait`, drafts reopen only for an identical diff. Submitting clears the draft and saves one compressed snapshot of the compared files for the next round. Cancelling leaves the previous snapshot intact. Trench prunes entries older than 14 days on subsequent live runs. State lives under `$XDG_STATE_HOME/trench/reviews` (normally `~/.local/state/trench/reviews`), `%LOCALAPPDATA%\trench\reviews` on Windows, or `$TRENCH_STATE_DIR/reviews`. Offline reports keep viewed marks in browser storage when available. Use `--no-history` to skip reading and saving state.

Keep live URLs private. Both `--project` and `--wait` serve one review at a random URL on `127.0.0.1`. Anyone with local access and that URL can view tracked source files, including those outside path filters, and submit a decision in wait mode. Use `--no-open` to print the URL to stderr. Closing the tab leaves the command waiting. Use Ctrl+C to stop it. Saved reports (`-o`) are offline only.

Reports embed compared text, including folded lines, and original files for supported images and fonts. Check the scope before sharing. Text and paths should be UTF-8. Resolve merge conflicts first. Binary files, submodules and file type changes are listed separately. The patch excludes binary payloads. Patch download is disabled for non-UTF-8 patches.

## Tests

Run `cargo test --locked` for CLI and repository tests. For browser checks, run `cargo build --locked` followed by `python3 tests/browser.py` with Chromium and matching ChromeDriver on your PATH.

### Benchmarks

Run `cargo build --release --locked` and [`python3 tests/benchmark.py`](../tests/benchmark.py). Open the resulting HTML in each browser and keep the tab visible. The benchmark uses synthetic Git changes in a 1280 × 720 frame, one warm-up and seven measured runs. Opening starts when the frame receives the report. Each timing ends after two animation frames. File switching and search use 1,000 files. The jump targets line 2,001 of 12,000.
