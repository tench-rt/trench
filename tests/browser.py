"""Run after cargo build. Requires Chromium and matching ChromeDriver on PATH."""

import json
import os
import socket
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
from contextlib import ExitStack, contextmanager
from pathlib import Path

TRENCH = Path(__file__).resolve().parents[1] / "target/debug/trench"
CTRL = 2  # Chromium input modifier


class Browser:
    def __init__(self, base):
        self.base = base
        self.session = ""

    def request(self, route, payload=None):
        data = json.dumps(payload).encode() if payload is not None else None
        req = urllib.request.Request(self.base + self.session + route, data,
                                     {"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=15) as result:
                return json.load(result)["value"]
        except urllib.error.HTTPError as error:
            raise RuntimeError(error.read().decode()[:800]) from error

    def load(self, url):
        self.request("/url", {"url": url})
        logs = self.request("/log", {"type": "browser"})
        assert not logs, logs
        assert self.js("doc.querySelector('.row') !== null")

    def js(self, expression):
        return self.request("/execute/sync", {"script": "return " + expression, "args": []})

    def click(self, selector):
        self.js(f"document.querySelector({json.dumps(selector)}).click()")

    def write(self, selector, text):
        el = f"document.querySelector({json.dumps(selector)})"
        self.js(f"{el}.value = {json.dumps(text)}")
        self.js(f"{el}.dispatchEvent(new Event('input'))")

    def file(self, path):
        self.js(f"choose(files.find(f => f.path === {json.dumps(path)}))")
        self.expect(path)

    def expect(self, path):
        deadline = time.monotonic() + 4
        while self.js("active.path") != path:
            if time.monotonic() > deadline:
                raise AssertionError((path, self.js("[active.path, $('definitionHint').textContent]")))
            time.sleep(0.03)

    def until(self, condition, timeout=5):
        deadline = time.monotonic() + timeout
        while not self.js(condition):
            if time.monotonic() > deadline:
                raise AssertionError((condition, self.request("/log", {"type": "browser"})))
            time.sleep(0.025)

    def mouse(self, element, button="left", modifiers=0, drag=0):
        x, y = self.js("""(() => {
            const node = %s;
            node.scrollIntoView({block:'nearest'});
            const r = node.getBoundingClientRect();
            return [r.left + r.width/2, r.top + r.height/2];
        })()""" % element)
        for event, dx in [("mouseMoved", 0), ("mousePressed", 0),
                          ("mouseMoved", drag), ("mouseReleased", drag)]:
            self.request("/goog/cdp/execute", {
                "cmd": "Input.dispatchMouseEvent",
                "params": {"type": event, "x": x + dx, "y": y, "button": button,
                           "clickCount": 1, "modifiers": modifiers},
            })

    def symbol(self, name, side="last", line="", shortcut=None):
        selector = f".row{line} .cell:{side}-child [data-col]"
        token = f"[...doc.querySelectorAll('{selector}')].find(t=>t.textContent==={json.dumps(name)})"
        self.mouse(token, modifiers=0 if shortcut else CTRL)
        if shortcut:
            self.key(shortcut, CTRL if shortcut == "KeyB" else 0)

    def key(self, code, modifiers=0):
        for event in ("keyDown", "keyUp"):
            self.request("/goog/cdp/execute", {
                "cmd": "Input.dispatchKeyEvent",
                "params": {"type": event, "key": code, "code": code, "modifiers": modifiers},
            })


@contextmanager
def chromium():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    browser = Browser(f"http://127.0.0.1:{port}")
    with subprocess.Popen(["chromedriver", f"--port={port}"], stdout=subprocess.DEVNULL) as driver:
        try:
            for _ in range(50):
                try:
                    browser.request("/status")
                    break
                except OSError:
                    time.sleep(0.1)
            args = ["--headless", "--lang=en", "--window-size=1440,970", "--disable-background-networking"]
            config = {"browserName": "chrome", "goog:chromeOptions": {"args": args}}
            result = browser.request("/session", {"capabilities": {"alwaysMatch": config}})
            browser.session = "/session/" + result["sessionId"]
            yield browser
        finally:
            if browser.session:
                urllib.request.urlopen(urllib.request.Request(
                    browser.base + browser.session, method="DELETE"), timeout=5).close()
            driver.terminate()


def fixture(repo):
    def write(path, text):
        dest = repo / path
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(text, encoding="utf-8")

    def git(*args):
        subprocess.run(["git", "-C", repo, *args], check=True)

    repo.mkdir()
    git("init", "-q")
    write("src/main.rs", "use crate::tools::double;\nfn main() { double(1); old_name(); }\n")
    write("src/tools.rs", "// old\n" * 577 + "pub fn double(x: i32) -> i32 { x*2 }\n")
    write("src/tools/extra.rs", "pub struct Data;\nimpl Data { pub fn make() -> Self { Self } }\n")
    write("src/misc.rs", "fn old_name() {}\n" + "// more\n"*50 + "fn other() {}\n")
    write("ui/lib.ts", "export function greet() {}\n")
    write("utils.py", "def add(a,b):\n    return a+b\n")
    git("add", ".")
    git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "Initial")
    write("src/main.rs", "use crate::tools::double;\nfn main() { double(2); new_name(); other(); }\n")
    write("src/misc.rs", "fn new_name() {}\n" + "// more\n"*50 + "fn other() {}\n")
    for path in ["a/a/a/file.rs", "a/a/main.rs", "a/b/more.rs", "a/b/b/file.rs"]:
        write(path, "// new file\n")
    write("ui/app.ts", "import {\n  greet as say\n} from './lib';\nsay();\n")
    write("src/other.rs", "use crate::{tools::{double as twice, extra::Data}};\n"
                          "fn repeated() {}\nfn foo() { twice(22); Data::make(); }\n")
    write("src/repeat.rs", "fn repeated() {}\nfn choice() { repeated(); }\n")
    write("main.py", "from utils import add\nadd(1,2)\n")


def offline(b, repo):
    output = repo.parent / "report.html"
    subprocess.run([TRENCH, "-C", repo, "-u", "--no-open", "-o", output], check=True)
    b.load(output.as_uri())
    assert b.js("$('project').innerText") == repo.name
    assert b.js("!$('submitReview') && !doc.querySelector('button.ln')")
    for name, side, shortcut, line in [("new_name", "last", None, 1),
                                       ("old_name", "first", "F12", 1),
                                       ("other", "last", "KeyB", 52)]:
        b.symbol(name, side, shortcut=shortcut)
        b.expect("src/misc.rs")
        assert b.js("doc.querySelector('.hit .current').textContent") == name
        assert b.js("doc.querySelector('.hit').dataset.old") == str(line)
        b.click("#returnToUse")
    b.click("#unified")
    b.symbol("old_name")
    b.expect("src/misc.rs")
    b.click("#returnToUse")

    b.click('[data-dir="a"]')
    b.click('[data-dir="a"]')
    assert b.js("""tree.querySelector('[data-dir="a/a"]').ariaExpanded === 'false'""")
    b.click('[data-expand-dir="a"]')
    assert b.js("""tree.querySelector('[data-dir="a/a/a"]').ariaExpanded === 'true'""")
    b.click('[data-collapse-dir="a"]')
    assert b.js("""tree.querySelector('[data-dir="a/b"]').ariaExpanded === 'false'""")
    b.click("#collapse")
    b.click('[data-dir="a"]')
    assert b.js("""tree.querySelector('[data-dir="a/b"]').ariaExpanded === 'false'""")
    b.click("#expand")

    b.file("main.py")
    b.file("ui/app.ts")
    before = b.js("opened.map(f=>f.path)")
    b.mouse("tabs.children[0]", drag=135)
    assert b.js("opened.map(f=>f.path)") == [before[1], before[0], *before[2:]]
    # Firefox dismisses auto popovers when the opening press ends outside.
    # Chromium does not, so also check the dismissal mode here.
    assert b.js("$('tabMenu').popover === 'manual'")
    b.mouse("tabs.children[1]", button="right", drag=-5)
    assert b.js("$('tabMenu').matches(':popover-open')")
    b.key("Escape")
    assert b.js("!$('tabMenu').matches(':popover-open') && tabs.contains(document.activeElement)")
    b.mouse("tabs.children[0]", button="right")
    assert b.js("$('tabMenu').querySelector('[data-msg=closeLeft]').disabled")
    b.mouse("$('project')")
    assert b.js("!$('tabMenu').matches(':popover-open') && opened.length === 4")
    b.mouse("tabs.children[3]", button="right")
    for index, action, count in [(1, "closeLeft", 3), (1, "closeRight", 2), (0, "closeOthers", 1)]:
        b.mouse(f"tabs.children[{index}]", button="right", drag=-3)
        assert b.js("$('tabMenu').matches(':popover-open')")
        b.mouse(f"document.querySelector('#tabMenu [data-msg={action}]')")
        assert b.js("!$('tabMenu').matches(':popover-open')")
        assert b.js("opened.length") == count and b.js("opened.includes(active)")

    b.file("src/repeat.rs")
    b.symbol("repeated", line='[data-new="2"]')
    assert b.js("$('chooser').open && $('definitions').children.length===2")
    b.click("#definitions button:last-child")
    b.expect("src/other.rs")
    b.click("#search")
    b.js("$('q').value='src/ma'")
    b.js("$('q').dispatchEvent(new Event('input'))")
    assert b.js("visible.length === 1 && visible[0].path === 'src/main.rs'")
    b.click("#clear")
    b.file("src/main.rs")
    b.symbol("double")
    assert b.js("$('definitionHint').textContent.includes('--project')")


@contextmanager
def live(b, repo, code, decision=None, flag="--wait", extra=()):
    state = repo.parent / "history"
    with subprocess.Popen([TRENCH, "-C", repo, "-u", "--no-open", flag, *extra],
                          env=dict(os.environ, TRENCH_STATE_DIR=str(state)),
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) as process:
        try:
            url = process.stderr.readline().strip()
            assert url.startswith("http://127.0.0.1:"), url
            b.load(url)
            yield state / "reviews"
            if code is None:  # Simulate the CLI disappearing before submission.
                return
            out, err = process.communicate(timeout=6)
            assert process.returncode == code, (out, err)
            assert (json.loads(out) if out else None) == decision, (out, err)
        finally:
            process.terminate()


def line_comments(b, repo):
    expected = [
        {"path": "src/main.rs", "side": "old", "line": 2, "text": "Вернуть проверку?"},
        {"path": "src/main.rs", "side": "new", "line": 2, "text": "Нужен тест\nна <b>пустой</b> ввод"},
        {"path": "main.py", "side": "new", "line": 1, "text": "Почему add?"},
    ]
    general = "Проверь все три пункта"
    with live(b, repo, 2, {"decision": "changes_requested", "comments": expected, "general_comment": general}):
        b.mouse("""doc.querySelector('.row[data-old="2"] button[data-side=old]')""")
        b.write(".line-note textarea", "first draft")
        b.key("Enter", CTRL)
        b.click('.row[data-new="2"] button[data-side=new]')
        b.write(".line-note textarea", expected[1]["text"])
        b.click(".save-comment")
        b.click("#unified")
        assert b.js("doc.querySelectorAll('.line-note .review-card').length === 2 && !doc.querySelector('.line-note b')")
        b.file("main.py")
        b.click('.row[data-new="1"] button[data-side=new]')
        b.write(".line-note textarea", expected[2]["text"])
        b.click("#submitReview")
        assert b.js("document.querySelector('#responseTitle .project').innerText") == repo.name
        assert b.js("$('pending').children.length === 3")
        assert b.js("!$('lineCommentsLabel').hidden && $('lineCount').textContent === '3'")
        b.write("#comment", general)
        b.click("#dismissResponse")
        b.request("/refresh", {})
        assert b.js("$('commentCount').textContent === '4'")
        b.click("#submitReview")
        assert b.js("$('comment').value") == general
        b.click("#pending .comment-link")
        b.expect("src/main.rs")
        assert b.js("document.querySelector('.line-note textarea').value === 'first draft'")
        b.write(".line-note textarea", expected[0]["text"])
        b.click(".save-comment")
        b.click('.row[data-new="1"] button[data-side=new]')
        b.write(".line-note textarea", "discard")
        b.key("Escape")
        assert b.js("$('commentCount').textContent === '4'")
        b.click('.row[data-new="1"] button[data-side=new]')
        b.write(".line-note textarea", "remove")
        b.click("#submitReview")
        b.click("#pending .review-card:last-child .actions button:last-child")
        assert b.js("$('commentCount').textContent === '4' && $('send').classList.contains('request')")
        assert b.js("$('lineCount').textContent === '3' && $('decisionHint').textContent === t('withBoth')")
        b.click("#send")

    with live(b, repo, 2, {"decision": "changes_requested", "comments": expected[:1]}):
        b.click('.row[data-old="2"] button[data-side=old]')
        b.write(".line-note textarea", expected[0]["text"])
        b.click("#submitReview")
        b.write("#comment", "  ")
        assert b.js("$('decisionHint').textContent === t('withLines') && $('send').textContent === t('requestChanges')")
        b.click("#send")


def review(b, repo):
    comment = "Почему поменялся API?\nПокажи пример."
    with live(b, repo, 2, {"decision": "changes_requested", "comments": [], "general_comment": comment}):
        b.symbol("double")
        b.expect("src/tools.rs")
        assert b.js("doc.querySelector('.hit').dataset.new==='578' && doc.querySelectorAll('.row').length<200")
        b.click("#returnToUse")
        b.symbol("tools", "first")
        b.expect("src/tools.rs")
        assert b.js("active.contextOld")
        b.file("src/other.rs")
        b.symbol("twice", line='[data-new="3"]')
        b.expect("src/tools.rs")
        assert b.js("doc.querySelector('.hit .current').textContent==='double'")
        b.click("#returnToUse")
        b.symbol("make")
        b.expect("src/tools/extra.rs")
        assert b.js("doc.querySelector('.hit .current').textContent==='make'")
        b.file("ui/app.ts")
        b.symbol("say", line='[data-new="4"]')
        b.expect("ui/lib.ts")
        assert b.js("doc.querySelector('.hit .current').textContent==='greet'")
        b.click("#returnToUse")
        b.symbol("'./lib'")
        b.expect("ui/lib.ts")
        b.file("main.py")
        b.symbol("add")
        b.expect("utils.py")
        assert b.js("!doc.querySelector('button.ln')")
        b.click("#submitReview")
        b.write("#comment", "  " + comment + "  ")
        assert b.js("$('lineCommentsLabel').hidden && $('pending').children.length === 0")
        assert b.js("$('send').classList.contains('request') && $('send').textContent === t('sendComment')")
        assert b.js("$('decisionHint').textContent === t('withGeneral')")
        b.click("#send")

    with live(b, repo, 0, {"decision": "approved", "comments": []}):
        b.request("/goog/cdp/execute", {
            "cmd": "Emulation.setDeviceMetricsOverride",
            "params": {"width": 320, "height": 720, "deviceScaleFactor": 1, "mobile": False},
        })
        for _ in range(2):
            b.click("#locale")
            assert b.js("$('project').title") == repo.name
            assert b.js("0 < $('project').clientWidth && $('project').scrollWidth <= $('project').clientWidth")
            assert b.js("$('submitReview').getBoundingClientRect().right <= innerWidth")
        b.request("/goog/cdp/execute", {"cmd": "Emulation.clearDeviceMetricsOverride", "params": {}})
        b.click("#submitReview")
        b.write("#comment", "    ")
        assert b.js("!$('send').classList.contains('request')")
        b.click("#send")
    with ExitStack() as idle, live(b, repo, 3, {"decision": "cancelled"}):
        # A browser can open extra loopback sockets without sending requests.
        # Keep them open until the waiting process returns the actual decision.
        address = ("127.0.0.1", int(b.js("location.port")))
        for _ in range(3):
            idle.enter_context(socket.create_connection(address, timeout=2))
        b.click("#submitReview")
        b.click("#cancelReview")
    with live(b, repo, 0, flag="--project"):
        assert b.js("$('submitReview').hidden && !doc.querySelector('button.ln')")
        b.click("#finish")
    # The agent interprets the instruction. Trench still returns it as text.
    publish = "пуляй в dev"
    with live(b, repo, 2, {"decision": "changes_requested", "comments": [], "general_comment": publish}):
        b.click("#submitReview")
        b.write("#comment", publish)
        b.click("#send")
    with live(b, repo, 1):
        b.click('.row[data-new="2"] button[data-side=new]')
        b.write(".line-note textarea", "Проверь этот вызов")
        b.click("#submitReview")
        b.write("#comment", publish)
        (repo / "main.py").write_text("new changes during review")
        b.click("#send")
    deadline = time.monotonic() + 4
    while b.js("document.body.dataset.live"):
        assert time.monotonic() < deadline, "Missing stale review warning"
        time.sleep(0.03)
    assert b.js("$('response').open && $('decisionHint').textContent === t('staleDraft')")
    assert b.js("$('comment').readOnly && $('send').hidden && $('cancelReview').hidden")
    assert b.js("$('comment').value") == publish
    assert b.js("$('pending').querySelector('p').textContent") == "Проверь этот вызов"
    b.click("#dismissResponse")
    assert all("409" in log["message"] for log in b.request("/log", {"type": "browser"}))
    with live(b, repo, 1):
        (repo / "main.py").write_text("changed")
        b.click("#submitReview")
        b.click("#send")
    b.until("!document.body.dataset.live")
    assert b.js("$('outcome').dataset.msg==='stale'")
    assert all("409" in log["message"] for log in b.request("/log", {"type": "browser"}))


def workload(repo):
    repo.mkdir()
    def git(*args):
        subprocess.run(["git", "-C", repo, *args], check=True)

    def content(version):
        (repo / "a.rs").write_text(
            "fn demo() {\n    call(" + ("new, keep, right" if version else "old, keep, left") +
            ");\n    let x = 1;\n    done();\n}\n")
        (repo / "b.rs").write_text("fn blank() {" + ("   " if version else "") + "}\n")
        (repo / "c.rs").write_text("".join(
            f"fn common_{i}() {{ let n = {version}; }}\n" for i in range(1200)))
        (repo / "d.rs").write_text("".join(
            f"fn target_{i}() {{ let n = {version if i == 5000 else 0}; }}\n"
            for i in range(10000)))
    git("init", "-q")
    content(0)
    git("add", ".")
    git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "Initial")
    content(1)


def large_diff(b, repo):
    report = repo.parent / "large.html"
    subprocess.run([TRENCH, "-C", repo, "--no-open", "-o", report], check=True)
    b.load(report.as_uri())
    assert b.js("[...doc.querySelectorAll('.row .cell:last-child mark')].map(e=>e.textContent)") == ["new", "right"]
    b.js("window.firstLeaf = tree.querySelector('.file')")
    b.key("F7")
    b.expect("b.rs")
    assert b.js("tree.querySelector('.file')===window.firstLeaf")
    b.click("#ignore")
    assert b.js("$('counter').textContent==='0 / 0' && !doc.querySelector('[data-change]')")
    b.key("F7")
    b.expect("c.rs")
    b.key("F7", 8)
    b.expect("a.rs")
    b.click("#ignore")
    b.key("KeyV")
    assert b.js("$('progressCount').textContent==='1/4'")
    b.request("/refresh", {})
    assert b.js("$('fileViewed').ariaPressed==='true'")
    b.click("#progress")
    b.expect("b.rs")
    assert b.js("visible.length === 3 && !tree.querySelector('[data-file=\"0\"]')")
    b.click("#progress")
    b.file("c.rs")
    assert b.js("doc.querySelectorAll('.row').length < 200")
    b.js("""(() => {
        view.focus();
        const range = document.createRange();
        range.selectNodeContents(doc.querySelector('.row .cell:last-child code'));
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        view.scrollTop = view.scrollHeight;
    })()""")
    b.until("!!doc.querySelector('[data-new=\"1200\"]')")
    assert b.js("""(() => {
        const last = doc.querySelector('[data-new="1200"] .cell:last-child code');
        getSelection().extend(last, last.childNodes.length);
        const data = new DataTransfer();
        document.dispatchEvent(new ClipboardEvent('copy', {clipboardData:data, cancelable:true}));
        getSelection().removeAllRanges();
        return data.getData('text/plain') === active.after.join('\\n');
    })()""")
    b.click("#wrap")
    b.click("#bigger")
    b.click("#unified")
    b.js("view.scrollTop=view.scrollHeight")
    b.until("!!doc.querySelector('[data-new=\"1200\"]')")
    b.click("#split")
    b.click("#search")
    b.write("#q", "common_")
    assert b.js("results.length===2400 && tree.querySelectorAll('.result').length<200")
    b.key("Enter", 8)
    assert b.js("doc.querySelector('.hit').dataset.old==='1200' && resultIndex===2399")
    assert b.js("tree.querySelector('.picked').dataset.old==='1200'")
    b.key("Enter")
    assert b.js("doc.querySelector('.hit').dataset.new==='1' && resultIndex===0")
    b.click("#clear")
    b.file("d.rs")
    b.key("KeyF", CTRL)
    b.write("#findText", "target_2000")
    assert b.js("!$('findBar').hidden && doc.querySelector('.hit').dataset.new==='2001'")
    assert b.js("doc.querySelectorAll('.row').length<220 && active.expanded[0][0]>0")
    b.write("#findText", "target_5000")
    assert b.js("$('findCount').textContent==='1 / 2'")
    b.key("F3")
    assert b.js("$('findCount').textContent==='2 / 2'")
    b.js("$('findSide').value='old'")
    b.js("$('findSide').dispatchEvent(new Event('change'))")
    assert b.js("$('findCount').textContent==='1 / 1'")
    b.key("Escape")
    assert b.js("$('findBar').hidden")
    b.js("view.scrollTop=0")
    b.until("!!doc.querySelector('.fold[data-expand=\"0\"]')")
    b.click(".fold")
    assert b.js("doc.querySelector('.hit').dataset.old==='1'")
    b.click("#fold")
    b.js("view.scrollTop=view.scrollHeight")
    b.until("!!doc.querySelector('[data-new=\"10000\"]')")
    assert b.js("doc.querySelectorAll('.row').length<230")


def saved_reviews(b, repo):
    line = dict(path="a.rs", side="new", line=2, end_line=4, text="Range", suggestion="    fix();\n    done();")
    general = "Publish only after review"
    with live(b, repo, None) as state:
        b.file("a.rs")
        b.click("#fileViewed")
        b.file("b.rs")
        b.click("#fileViewed")
        b.file("a.rs")
        b.click('.row[data-new="2"] button[data-side=new]')
        b.mouse("""doc.querySelector('.row[data-new="4"] button[data-side=new]')""", modifiers=8)
        assert b.js("doc.querySelectorAll('.in-range').length===3")
        b.write(".line-note textarea", "Range")
        b.click(".toggle-suggestion")
        assert b.js("document.querySelector('.suggestion-input').value") == (
            "    call(new, keep, right);\n    let x = 1;\n    done();")
        b.write(".suggestion-input", line["suggestion"])
        b.click(".save-comment")
        b.click("#submitReview")
        b.write("#comment", general)
        deadline = time.monotonic() + 4
        while not any(json.loads(p.read_bytes())["progress"]["general"] == general
                      for p in state.glob("*.progress.json")):
            assert time.monotonic() < deadline, "Draft was not persisted"
            time.sleep(.025)
    with live(b, repo, 2, {"decision": "changes_requested", "comments": [line], "general_comment": general}):
        assert b.js("$('commentCount').textContent==='2' && $('progressCount').textContent==='2/4'")
        b.click("#submitReview")
        assert b.js("$('comment').value") == general
        assert b.js("$('pending').querySelector('.suggestion').textContent") == line["suggestion"]
        assert b.js("$('pending').querySelector('.comment-link').textContent.endsWith('2–4')")
        b.click("#send")
    b.until("!document.body.dataset.live")
    assert b.js("!doc.querySelector('button.ln') && !doc.querySelector('.line-note')")
    path = repo / "a.rs"
    path.write_text(path.read_text().replace("new, keep, right", "fixed, keep, right"))
    subprocess.run(["git", "-C", repo, "restore", "d.rs"], check=True)
    (repo / "extra.rs").write_text("one\ntwo\n")
    suggestion = dict(path="a.rs", side="new", line=2, text="", suggestion="")
    with live(b, repo, 2, {"decision": "changes_requested", "comments": [suggestion]}):
        assert b.js("$('commentCount').hidden && !$('comment').value && $('progressCount').textContent==='1/4'")
        assert b.js("!$('round').hidden")
        b.click("#since")
        b.until("sinceReview")
        assert b.js("files.map(f=>f.path)") == ["a.rs", "d.rs", "extra.rs"]
        b.file("d.rs")
        assert b.js("active.after[5000].includes('= 0') && active.before[5000].includes('= 1')")
        b.file("a.rs")
        assert b.js("active.before[1].includes('new,') && active.after[1].includes('fixed,')")
        assert b.js("!doc.querySelector('button[data-side=old]')")
        b.click('.row[data-new="2"] button[data-side=new]')
        b.click(".toggle-suggestion")
        b.write(".suggestion-input", "")
        b.click(".save-comment")
        b.click("#full")
        assert b.js("active.before[1].includes('old,') && !!doc.querySelector('.suggestion')")
        b.click("#submitReview")
        assert b.js("$('send').textContent === t('requestChanges')")
        b.click("#send")
    with live(b, repo, 3, dict(decision="cancelled"), extra=("--no-history",)):
        assert b.js("$('round').hidden && $('commentCount').hidden && $('progressCount').textContent==='0/4'")
        b.click("#submitReview")
        b.click("#cancelReview")

    (repo / "b.rs").unlink()
    (repo / "extra.rs").unlink()
    with live(b, repo, 0, dict(decision="approved", comments=[])):
        b.click("#since")
        b.until("sinceReview")
        assert b.js("files.map(f=>[f.path,f.kind])") == [["b.rs", "D"], ["extra.rs", "D"]]
        b.click("#submitReview")
        assert b.js("!$('reviewScope').hidden")
        b.click("#send")
    subprocess.run(["git", "-C", repo, "restore", "b.rs"], check=True)
    with live(b, repo, 3, dict(decision="cancelled")):
        b.click("#since")
        b.until("sinceReview")
        assert b.js("files.length===1 && active.kind==='A' && active.path==='b.rs'")
        assert b.js("active.after[0]==='fn blank() {}' && !doc.querySelector('button.ln')")
        b.click("#submitReview")
        b.click("#cancelReview")


def many_files(b, repo):
    folder = repo / "many"
    folder.mkdir()
    for i in range(300):
        (folder / f"{i:03}.txt").write_text(f"number {i}, number {i}\n")
    report = repo.parent / "many.html"
    subprocess.run([TRENCH, "-C", repo, "-u", "--no-open", "-o", report, "--", "many"], check=True)
    b.load(report.as_uri())
    assert b.js("visible.length===300 && tree.querySelectorAll('.file').length<140")
    b.key("F7", 8)
    b.expect("many/299.txt")
    assert b.js("tree.querySelector('.selected').dataset.file==='299' && tree.scrollTop>0")
    b.key("F7")
    b.expect("many/000.txt")
    b.js("tree.scrollTop=tree.scrollHeight")
    b.until("!!tree.querySelector('[data-file=\"299\"]')")
    b.click('[data-file="299"]')
    b.expect("many/299.txt")
    b.key("KeyF", CTRL)
    b.write("#findText", "number")
    b.key("Enter")
    assert b.js("matchIndex===1 && inFile.length===2 && inFile[1].pos===12")
    b.key("Enter", 8)
    assert b.js("matchIndex===0")
    b.key("KeyF", CTRL | 8)
    assert b.js("document.activeElement===$('q')")
    b.write("#q", "number")
    b.key("Enter", 8)
    assert b.js("results.length===300 && tree.querySelector('.picked').dataset.file==='299'")
    with live(b, repo, 1, extra=("--no-history", "--", "many")):
        b.click("#submitReview")
        (folder / "299.txt").write_text("changed after opening\n")
        b.click("#send")
    b.until("!document.body.dataset.live")
    assert b.js("$('outcome').dataset.msg==='stale'")
    assert all("409" in log["message"] for log in b.request("/log", {"type": "browser"}))


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp, chromium() as browser:
        repo = Path(tmp) / "demo-app"
        fixture(repo)
        offline(browser, repo)
        line_comments(browser, repo)
        review(browser, repo)
        big = Path(tmp) / "changes"
        workload(big)
        large_diff(browser, big)
        saved_reviews(browser, big)
        many_files(browser, big)
        print("Browser checks passed")
