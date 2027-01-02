"""python tools/worldgen/real/pack.py FOLDER: a built real-scale city (build.py, walk.py, people.py) -> shared/center.zip, only what differs from shared/world."""
import json
import os
import subprocess
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "backend"))
from center import files, stamp  # noqa: E402


def text(path):
    with open(path, "rb") as f:
        return f.read().replace(b"\r\n", b"\n")


def main(new, base=os.path.join(ROOT, "shared", "world"), out=os.path.join(ROOT, "shared", "center.zip")):
    # only what git knows: others get just that, and stray files of this computer must not count
    a = {f for f in subprocess.run(["git", "ls-files", "."], cwd=base, capture_output=True, text=True, check=True).stdout.split("\n") if f}
    b = set(files(new)) - {"center.done"}
    differ = sorted(f for f in b if f not in a or text(os.path.join(base, f)) != text(os.path.join(new, f)))
    about = dict(files=sorted(a), base=stamp(base, a), rev=stamp(new, b), gone=sorted(a - b), source="(c) OpenStreetMap contributors, ODbL")
    with zipfile.ZipFile(out, "w", zipfile.ZIP_LZMA) as z:
        for name, data in [("center.json", json.dumps(about).encode())] + [(f, text(os.path.join(new, f))) for f in differ]:
            z.writestr(zipfile.ZipInfo(name, (2027, 1, 1, 0, 0, 0)), data, zipfile.ZIP_LZMA)      # the same date: the same bytes for the same city
    print(len(differ), "files,", round(os.path.getsize(out) / 1e6, 1), "MB ->", out)


if __name__ == "__main__":
    main(sys.argv[1])
