"""Writes the list of scripts the browser shall fetch at once into frontend/index.html (between the preload marks).

Run after adding, renaming or removing a file under frontend/js:  python tools/preload.py   (--check: only compare, exit 1 when stale)
Without the list the browser finds each file only after reading the one before it: ten round trips on a phone.
"""
import os
import re
import sys

ROOT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "frontend")
START = ["js/ui/splash.js", "js/app.js", "js/ui/index.js", "js/ui/labels.js", "js/physics.js"] + [f"js/{m}/index.js" for m in ("env", "terrain", "landmarks", "buildings", "characters", "nature", "props")]
IMPORT = re.compile(r"""^\s*(?:import|export)\b[^'"\n;]*?(?:from\s*)?['"](\.{1,2}/[^'"]+)['"]""", re.M)
MARKS = ("  <!-- preload: tools/preload.py -->\n", "  <!-- /preload -->\n")


def graph():
    seen, queue = [], list(START)
    while queue:
        f = queue.pop(0)
        if f in seen or not os.path.isfile(os.path.join(ROOT, f)):
            continue
        seen.append(f)
        with open(os.path.join(ROOT, f), encoding="utf-8") as h:
            queue += [os.path.normpath(os.path.join(os.path.dirname(f), m)).replace(os.sep, "/") for m in IMPORT.findall(h.read())]
    return seen


def main():
    page = os.path.join(ROOT, "index.html")
    with open(page, encoding="utf-8", newline="") as h:
        old = h.read()
    nl = "\r\n" if "\r\n" in old else "\n"
    text = old.replace("\r\n", "\n")
    three = re.search(r'"three":\s*"([^"]+)"', text).group(1)
    body = f'  <link rel="modulepreload" href="{three}" crossorigin />\n' + "".join(f'  <link rel="modulepreload" href="/{f}" />\n' for f in graph())
    block = MARKS[0] + body + MARKS[1]
    if MARKS[0] in text:
        a, b = text.index(MARKS[0]), text.index(MARKS[1]) + len(MARKS[1])
        text = text[:a] + block + text[b:]
    else:
        text = text.replace("  <!-- after the splash on purpose", block + "  <!-- after the splash on purpose", 1)
    text = text.replace("\n", nl)
    if "--check" in sys.argv:
        sys.exit(0 if text == old else "frontend/index.html: the preload list is stale, run python tools/preload.py")
    if text != old:
        with open(page, "w", encoding="utf-8", newline="") as h:
            h.write(text)
    print(f"{body.count('<link')} files in the list")


if __name__ == "__main__":
    main()
