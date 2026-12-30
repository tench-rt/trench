"""After cargo build --release, run python3 tests/benchmark.py and open the printed file."""

import json
import os
import subprocess
import tempfile
from pathlib import Path

TARGET = Path(__file__).resolve().parents[1] / "target"
TRENCH = TARGET / "release" / ("trench.exe" if os.name == "nt" else "trench")


def report(directory, name, files, lines, dense=False):
    repo = directory / name
    repo.mkdir()
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    env.update(GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1")

    def run(*args):
        subprocess.run(args, cwd=repo, env=env, stdout=subprocess.DEVNULL, check=True)

    run("git", "init", "-q")
    for version in (0, 1):
        for i in range(files):
            path = repo / f"src/group_{i//25:03}/file_{i:04}.rs"
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("".join(
                f"pub fn value_{i:04}_{j:06}(x: u32) -> u32 {{ x + {version if dense or j == lines//2 else 0} }}\n"
                for j in range(lines)), encoding="utf-8")
        if version == 0:
            run("git", "add", ".")
            run("git", "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "Base")
    path = directory / (name + ".html")
    run(TRENCH, "--no-open", "--no-history", "-o", path)
    return path.read_text(encoding="utf-8")


# Run the actual viewer in a fixed-size frame. Every action includes the next
# paint opportunity. No browser extension, driver, web server or network needed.
PAGE = r"""<!doctype html>
<meta charset="utf-8">
<title>Trench browser benchmark</title>
<style>
  body {margin:16px; font:14px system-ui; color:#dce1e9; background:#191c21}
  h1 {display:inline; font-size:18px; margin-right:12px}
  button {background:#73d6c5; color:#142824; padding:6px 12px; border:none; border-radius:4px}
  pre {font:13px monospace; color:#73d6c5}
  iframe {border:0; width:1280px; height:720px}
</style>
<h1>Trench browser benchmark</h1><button id="run">Run again</button>
<p>Keep this tab visible. One warm-up, then seven runs at 1280 × 720. Times include two animation frames.</p>
<pre id="result"></pre>
<iframe title="Test diff"></iframe>
<script>
const reports = /* REPORTS */;
const frame = document.querySelector('iframe'), output = document.querySelector('#result');
const start = document.querySelector('#run');
const raf = () => new Promise(resolve => requestAnimationFrame(resolve));
const el = selector => frame.contentDocument.querySelector(selector);
const check = ok => { if (!ok) throw Error('Unexpected viewer state'); };
function load(report) {
  return new Promise(resolve => {
    frame.onload = resolve;
    frame.srcdoc = report;
  });
}
function search(value) {
  const box = el('#q');
  box.value = value;
  box.dispatchEvent(new Event('input',{bubbles:true}));
}
async function time(action) {
  await raf();
  const t = performance.now();
  await action();
  await raf();
  await raf();
  return Math.round(performance.now()-t);
}
async function run() {
  start.disabled = true;
  const samples = [];
  try {
    for (let i=0; i<=7; i++) {
      output.textContent = i ? 'Run '+i+' of 7' : 'Warming up…';
      const open = await time(() => load(reports.dense));
      check(el('#doc .row[data-new="1"]'));
      await load(reports.wide);
      const change = await time(() => el('#tree [data-file="1"]').click());
      check(el('#path').title.endsWith('file_0001.rs'));
      const find = await time(() => search('pub'));
      check(el('#resultCount').textContent.includes('81000'));
      await load(reports.fold);
      search('value_0000_002000');
      const jump = await time(() => el('#tree .result').click());
      check(el('#doc .hit').dataset.new==='2001');
      if (i) samples.push({open,change,find,jump});
    }
    const names = {open:'Open 4,000 replacements',change:'Switch files among 1,000',
      find:'Find 81,000 matching lines',jump:'Jump to folded line 2,001 of 12,000'};
    output.textContent = Object.entries(names).map(([key,title]) => {
      const ms = samples.map(s => s[key]);
      return title.padEnd(38) + [...ms].sort((a,b)=>a-b)[3]+' ms    ['+ms.join(', ')+']';
    }).join('\n');
  } catch (e) {
    output.textContent = 'Benchmark failed. '+e;
  } finally { start.disabled = false; }
}
start.onclick = run;
run();
</script>
"""

if __name__ == "__main__":
    with tempfile.TemporaryDirectory(dir=TARGET) as tmp:
        reports = {
            "dense": report(Path(tmp), "dense", 1, 4000, dense=True),
            "wide": report(Path(tmp), "wide", 1000, 80),
            "fold": report(Path(tmp), "fold", 1, 12000),
        }
    output = TARGET / "trench-benchmark.html"
    output.write_text(PAGE.replace("/* REPORTS */", json.dumps(reports).replace("<", "\\u003c")), encoding="utf-8")
    print(output)
