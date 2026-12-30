# Trench

Review Git changes in your browser. Compare code and images side by side and follow imports.

**Agent review mode** (`--wait`) sends your approval or line comments back to Codex CLI, Claude Code, or another coding agent.

![Trench showing a side-by-side Rust diff with a line comment](docs/trench.png)

```sh
cargo install --path . --locked

trench -u          # Open an offline diff, including untracked files
trench -u --wait   # Have your agent run this to receive your review
```

[Viewer guide](docs/guide.md) · [Agent reviews](docs/guide.md#agent-reviews)
