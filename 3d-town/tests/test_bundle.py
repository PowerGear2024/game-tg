"""The joined scripts: python tests/test_bundle.py   (under a minute, no network; the part that runs the joined code needs node and is skipped without it)

1. tools/bundle.py reads JavaScript right and stops at what it does not support.
2. Small modules behave the same joined and single: order, circles, default and star exports, import().
3. backend/clientfiles.py takes a build only while it fits the sources; the server answers accordingly.
"""
from __future__ import annotations

import asyncio
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TMP = tempfile.TemporaryDirectory(prefix="town-bundle-", ignore_cleanup_errors=True)
WORK = Path(TMP.name)
os.environ.update(DEV_MODE="1", TELEGRAM_BOT_TOKEN="", TOWN_WORLD="quarter", TOWN_DB_PATH=str(WORK / "t.db"), BACKUP_DIR=str(WORK / "bk"), MAYOR_TG_ID="777000111", BUNDLE="1")
sys.path[:0] = [str(ROOT / "tools"), str(ROOT / "backend")]
import bundle                 # noqa: E402
import clientfiles            # noqa: E402

bad = 0


def check(ok: object, name: str, more: object = "") -> None:
    global bad
    bad += not ok
    print(("  ok    " if ok else "  FAIL  ") + name + ("" if ok else f"  {more}"))


def words(src: str) -> list:
    return [t.text for t in bundle.tokenize(src, "t.js")]


def reading() -> None:
    print("Reading")
    for src, want in [
        ("a = b / c / d", ["a", "=", "b", "/", "c", "/", "d"]),
        ("a = /[/]\\/x/g.test(b)", ["a", "=", "/[/]\\/x/g", ".", "test", "(", "b", ")"]),
        ("if (a) /x/.exec(b)", ["if", "(", "a", ")", "/x/", ".", "exec", "(", "b", ")"]),
        ("(a) / 2", ["(", "a", ")", "/", "2"]),
        ("x.return / 2", ["x", ".", "return", "/", "2"]),
        ("return /'/ // ' \n", ["return", "/'/"]),
        ("`a${b + `c${'}'}`}d` / 2", ["`a${", "b", "+", "`c${", "'}'", "}`", "}d`", "/", "2"]),
        ("'//' + \"/*\" /* ' */ + 1", ["'//'", "+", "\"/*\"", "+", "1"]),
        ("a?.5:b?.c", ["a", "?", ".5", ":", "b", "?.", "c"]),
        ("i++ / 2", ["i", "++", "/", "2"]),
        ("1_000n + 0xFF + .5e-3 + 1..x", ["1_000n", "+", "0xFF", "+", ".5e-3", "+", "1.", ".", "x"]),
    ]:
        got = words(src)
        check(got == want, src.strip(), got)
    for src in ("a = `b", "a = 'b\n'", "(a]", "{} /x/.y", "a = (", "for (a of /x/) b"):
        try:
            words(src)
            check(False, f"refused: {src!r}")
        except bundle.Stop:
            check(True, f"refused: {src!r}")
    t = "let a = 1 // x\nlet b = a + +a - -1, c = typeof a\n/* long\n */ return\na"
    short = bundle.write(bundle.tokenize(t, "t"))
    check(words(short) == words(t) and "\n" in short and "+ +a" in short and "- -1" in short and short.endswith("return\na"), "line ends and needed spaces stay", short)


def put(files: dict) -> Path:
    js = WORK / f"js{len(list(WORK.iterdir()))}"
    for name, text in files.items():
        p = js / name
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding="utf-8")
    bundle.JS = str(js)
    return js


def refusing() -> None:
    print("Refusing")
    for name, text in {
        "export let": "export let a = 1; export const up = () => { a++; };", "a list with let": "let a = 1, b = 2; export { b };", "function put anew": "export function f() {}\nf = 1;",
        "await outside": "const a = await fetch('x');\nexport { a };", "import attributes": "import a from './b.js' with { type: 'json' };", "unknown import()": "export const f = (x) => import(x);",
        "missing file": "import './no.js';", "missing name": "import { no } from './b.js';", "export * as": "export * as x from './b.js';", "import.meta.env": "export const a = import.meta.env;",
        "a pattern": "export const [a] = [1];", "kept name": "export const $$d = 1;",
    }.items():
        put({"app.js": text, "b.js": "export const yes = 1;"})
        try:
            bundle.Graph(["app.js"])
            check(False, f"refused: {name}")
        except bundle.Stop as e:
            check(True, f"refused: {name} ({str(e)[:70]})")


MODULES = {
    "app.js": """import './side.js';
import { a, later, B } from './ring1.js'; import def, { two as zwei } from './def.js'; import * as all from './star.js'; import { PI2 } from './star.js'; import { ofRing } from './ring2.js'
log.push('app', a(), later(), new B().name, def(), zwei, Object.keys(all).join(), PI2, all.PI2 === PI2, ofRing());
log.push(Object.prototype.toString.call(all), String(Object.isFrozen(all) || 'native'), typeof this)
const name = './lazy.js', async = (x) => x
export const done = (async () => { const one = await import('./lazy.js'), two = await import(name), three = await import(`./${'lazy'}.js`); log.push(one.x, one === two, two === three, async(1)); try { await import('./broken.js'); } catch (e) { log.push(e.message); } try { await import('./broken.js'); } catch (e) { log.push(e.message); } return log; })();
""",
    "side.js": "globalThis.log = ['side'];\n",
    "ring1.js": "import { b, K } from './ring2.js';\nlog.push('ring1');\nexport function a() { return 'a' + b() + K; }\nexport const later = () => 'late' + K, C2 = 3;\nexport class B { get name() { return 'B' + b(); } }\n",
    "ring2.js": "import { a, later as spaeter, B } from './ring1.js';\nlog.push('ring2', typeof a);\nexport const K = 7;\nexport function b() { return 'b'; }\nexport const ofRing = () => a() + spaeter() + new B().name;\n",
    "def.js": "log.push('def');\nexport default (() => 'default')\nexport const one = 1, two = one + 1\nexport { one as eins };\n",
    "star.js": "export * from './deep.js';\nexport { two } from './def.js';\nexport const { q, w: PI2 } = { q: 1, w: 6.28 };\n",
    "deep.js": "log.push('deep');\nexport const z = 1, y = 2;\nexport default 5;\n",
    "lazy.js": "import { one } from './def.js';\nlog.push('lazy');\nexport const x = 'x' + one;\n",
    "broken.js": "log.push('broken');\nthrow new Error('broken on purpose');\n",
}


def same() -> None:
    print("Joined = single")
    node = shutil.which("node")
    if not node:
        print("  skipped: no node")
        return
    js = put(MODULES)
    g = bundle.Graph(["app.js"])
    check(set(g.rings) == {"ring1.js", "ring2.js"}, "the circle is found", g.rings)
    loader = bundle.LOADER.replace("/*WHERE*/", "{}").replace("/*BAKE*/", "'/build/'").replace("location.href", "'http://x/'")
    (js / "joined.mjs").write_text(bundle.RUNTIME + loader + "".join(g.code(p, {}) for p in g.mods) + "console.log(JSON.stringify(await $$r('app.js').done));\n", encoding="utf-8")
    (js / "single.mjs").write_text("import { done } from './app.js';\nconsole.log(JSON.stringify(await done));\n", encoding="utf-8")
    (js / "package.json").write_text('{"type":"module"}')
    out = [subprocess.run([node, str(js / f)], capture_output=True, text=True, encoding="utf-8") for f in ("single.mjs", "joined.mjs")]
    a, b = (json.loads(r.stdout) if r.stdout else r.stderr[-900:] for r in out)
    check(a[:-1] and [x for x in a if x != "native"] == [x for x in b if x != "true"], "order, circles, default, star and import()", f"\n{a}\n{b}")


async def serving() -> None:
    print("Serving")
    import server
    from aiohttp.test_utils import TestClient, TestServer
    front, build = WORK / "site" / "frontend", WORK / "site" / "frontend" / "build"
    (front / "js").mkdir(parents=True)
    (build / "js").mkdir(parents=True)
    (front / "index.html").write_text("<p>single</p>")
    (front / "js" / "app.js").write_text("one")
    clientfiles.BASE_DIR, clientfiles.FRONTEND_DIR, clientfiles.BUILD_DIR, clientfiles.LOOK_EVERY = str(WORK / "site"), str(front), str(build), 0
    server.FRONTEND_DIR = str(front)

    def make() -> None:
        files = {"index-1.html": "<p>joined</p>", "js/app-1.js": "joined " * 400}
        for n, t in files.items():
            (build / n).write_bytes(t.encode())
        (build / "js" / "app-1.js.zst").write_bytes(b"small")
        (build / "manifest.json").write_text(json.dumps({"sources": clientfiles.fingerprint(), "page": "index-1.html", "files": {n: bundle.digest(t.encode()) for n, t in files.items()}}))
    async with TestClient(TestServer(server.create_app())) as c:
        async def page() -> str:
            r = await c.get("/")
            return ("joined" if "joined" in await r.text() else "single") if r.status == 200 else str(r.status)
        check(await page() == "single", "no build: single files")
        make()
        check(await page() == "joined", "a fitting build is used")
        r = await c.get("/")
        check("no-cache" in r.headers["Cache-Control"] and "script-src 'self'" in r.headers["Content-Security-Policy"] and "blob:" not in r.headers["Content-Security-Policy"].split("script-src")[1].split(";")[0], "the page is asked for again each time, the same CSP")
        r = await c.get("/build/js/app-1.js", headers={"Accept-Encoding": "gzip"})
        check(r.status == 200 and "immutable" in r.headers["Cache-Control"] and r.headers.get("Content-Encoding") == "gzip", "a joined file is kept for a year", dict(r.headers))
        async with c.session.get(c.make_url("/build/js/app-1.js"), headers={"Accept-Encoding": "gzip, zstd"}, auto_decompress=False) as r:
            check(r.headers.get("Content-Encoding") == "zstd" and await r.read() == b"small", "zstd for those who ask")
        for p in ("/build/manifest.json", "/build/index-1.html", "/build/js/app-1.js.zst", "/build/..%2findex.html", "/build/js/none.js"):
            check((await c.get(p)).status == 404, f"{p} -> 404")
        # the two contents differ in length: within one tick of the clock a file of the same length looks untouched
        for name, change, back in [
            ("a source changed", lambda: (front / "js" / "app.js").write_text("another"), lambda: (front / "js" / "app.js").write_text("one")),
            ("a source is new", lambda: (front / "js" / "new.js").write_text("x"), lambda: (front / "js" / "new.js").unlink()),
            ("index.html changed", lambda: (front / "index.html").write_text("<p>single!</p>"), lambda: (front / "index.html").write_text("<p>single</p>")),
            ("a joined file is damaged", lambda: (build / "js" / "app-1.js").write_bytes(b"joi"), make),
            ("a joined file is missing", lambda: (build / "js" / "app-1.js").unlink(), make),
            ("the list is broken", lambda: (build / "manifest.json").write_text("{"), make),
        ]:
            change()
            first = await page()
            back()
            check(first == "single" and await page() == "joined", f"{name}: single files, then joined again", first)
        (front / "js" / "app.js").write_bytes(b"one")
        check(await page() == "joined", "a new date alone changes nothing")


def main() -> int:
    reading()
    refusing()
    same()
    asyncio.run(serving())
    print("FAILED" if bad else "all good", bad or "")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
