# Trench

Review Git changes in your browser. Compare code and images side by side and follow imports.

**Agent review mode** (`--wait`) sends your approval or line comments back to Codex CLI, Claude Code, or another coding agent.

![Trench showing a side-by-side Rust diff with a line comment](docs/trench.png)

```sh
cargo install --path . --locked

trench -u          # Open an offline diff, including untracked files
trench -u --wait   # Have your agent run this to receive your review
```

<table width="100%">
  <thead>
    <tr>
      <th align="left" width="800">Action</th>
      <th width="400">Chromium 158</th>
      <th width="400">Firefox 162</th>
    </tr>
  </thead>
  <tbody align="center">
    <tr><td align="left">Open a diff with 4,000 edits</td><td>274 ms</td><td>193 ms</td></tr>
    <tr><td align="left">Switch files in a tree of 1,000</td><td>29 ms</td><td>41 ms</td></tr>
    <tr><td align="left">Find 81,000 lines of code</td><td>69 ms</td><td>51 ms</td></tr>
    <tr><td align="left">Jump to a folded line</td><td>180 ms</td><td>107 ms</td></tr>
  </tbody>
</table>

[Median of 7 runs](docs/guide.md#benchmarks) · Linux x86-64, i7-9750H · Chrome, Edge and Safari untested

[Viewer guide](docs/guide.md) · [Agent reviews](docs/guide.md#agent-reviews)
