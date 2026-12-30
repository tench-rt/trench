"""Run after cargo build. Requires Chromium and matching ChromeDriver on PATH."""

import json
import socket
import subprocess
import tempfile
import time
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
        with urllib.request.urlopen(req, timeout=15) as result:
            return json.load(result)["value"]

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
def live(b, repo, code, decision=None, flag="--wait"):
    with subprocess.Popen([TRENCH, "-C", repo, "-u", "--no-open", flag],
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) as process:
        try:
            url = process.stderr.readline().strip()
            assert url.startswith("http://127.0.0.1:"), url
            b.load(url)
            yield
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


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp, chromium() as browser:
        repo = Path(tmp) / "demo"
        fixture(repo)
        offline(browser, repo)
        line_comments(browser, repo)
        review(browser, repo)
        print("Browser checks passed")
