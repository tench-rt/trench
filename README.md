# Trench

Review Git changes in your browser. Trench creates a single HTML snapshot with a file tree, tabs, side-by-side and unified views, syntax highlighting and search across both sides of the diff. The viewer works offline in English and Russian.

## Install

Build with Git on your PATH and a current stable Rust toolchain.

```sh
cargo install --path . --locked
```

The resulting executable needs Git and a browser. Run `trench` from any directory inside a Git working tree.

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

Use `-C` to select another repository. To save a report without opening the browser, choose a new output filename.

```sh
trench -C ../project --no-open -o review.html main...HEAD
```

Trench prints the saved path. By default the snapshot stays in your system's temporary directory. Run the command again for a fresh snapshot.

## Review

- Click a file to open a tab. Use the filters above the tree to narrow the list by change type.
- Search for paths or code, including removed lines. Select a match to reveal its context.
- Use `F7` and `Shift+F7` to move between changes, `Alt+←` and `Alt+→` to switch files, and `?` for all shortcuts.
- Switch between EN and RU in the toolbar. Download the comparison as a Git patch with the `.diff` button.
- Compare images side by side, drag the slider or highlight changed pixels. Pixel comparison uses a single frame and supports up to 16 megapixels. SVG also has a code view.
- Type a sample and adjust its size to compare TTF, OTF, WOFF or WOFF2 fonts.
- Switch from **Code** to **Page** in HTML files for a static preview. View either revision at full width or both together. Scripts and network access are disabled. Relative images, fonts and linked CSS are resolved from the corresponding side of the diff. Unchanged dependencies outside the report are unavailable.

## Privacy and limits

Trench reads the selected repository locally. The report embeds compared text, including folded lines, and the original files for supported images and fonts. Review its scope before sharing it. Use `-u` only when you want new files included. Store reports outside the compared tree or in an ignored directory.

Text and paths are expected to be UTF-8. Binary files, submodules and file type changes are listed separately from text changes. The patch uses Git's regular binary notices and contains no binary payloads. Patch download is disabled if the patch is not valid UTF-8. Resolve merge conflicts before generating a report.
