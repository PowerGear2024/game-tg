"""Joins the scripts of the game into a few files for the players:  python tools/bundle.py      (--check: only look whether the joined files fit the sources, exit 1 when not)

The result lies in frontend/build/ (not in git). The server takes it only while it fits the sources (backend/clientfiles.py), otherwise the page loads the single files as before.
Nothing has to be installed. The code is read by a tokenizer (strings, templates, regular expressions, comments), not by search and replace; whatever it is not sure of stops the build.

How a module keeps its meaning
  * each module becomes a function of its own (names never meet), called once, in the order the browser would use;
  * `import {a}` becomes a constant taken from the finished module. That equals a live binding, because an export that changes later is refused here;
  * modules that import each other in a circle are generators: first all of them show their functions, then each runs, late names are filled in as soon as they exist;
  * `import()` stays a promise, and a module that the start does not need stays in a file of its own (three.js and its addons too);
  * comments and indentation go, line ends stay (they can end a statement).
Painters that run on the second thread (perf/bake.js) get files of their own: each with everything it imports, `three` stays an import, as bake.worker.js expects.
"""
import glob
import gzip
import hashlib
import json
import os
import posixpath
import re
import shutil
import subprocess
import sys

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(BASE, "backend"))
import clientfiles as served     # noqa: E402  (backend/clientfiles.py: the same fingerprint as the server)

FRONT, BUILD = served.FRONTEND_DIR, served.BUILD_DIR
JS = os.path.join(FRONT, "js")
SPLASH, APP = "ui/splash.js", "app.js"
# What every start needs although the code asks for it with import(): goes into the big file
EAGER = ["ui/index.js", "ui/labels.js", "ui/studio.js", "physics.js", "env/index.js", "terrain/index.js", "landmarks/index.js", "buildings/index.js", "characters/index.js", "nature/index.js",
         "props/index.js", "furniture/index.js", "builder/index.js"]


class Stop(Exception):
    pass


# ---------------------------------------------------------------------------------------------------------------- tokenizer
SPACE = re.compile(r"[ \t\v\f\r\n\u00a0\ufeff\u2028\u2029]+|//[^\n\r\u2028\u2029]*|/\*.*?\*/", re.S)
WORD = re.compile(r"#?[^\W\d][\w$]*|#?\$[\w$]*")
NUMBER = re.compile(r"0[xX][\da-fA-F_]+n?|0[oO][0-7_]+n?|0[bB][01_]+n?|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?n?")
STRING = re.compile(r"'(?:[^'\\\n\r]|\\(?:\r\n|[\s\S]))*'|\"(?:[^\"\\\n\r]|\\(?:\r\n|[\s\S]))*\"")
TEMPLATE = re.compile(r"(?:[^`\\$]|\\[\s\S]|\$(?!\{))*(`|\$\{)")
REGEX = re.compile(r"/(?![*/])(?:[^/\\\[\n\r]|\\[^\n\r]|\[(?:[^\]\\\n\r]|\\[^\n\r])*\])+/[A-Za-z]*")
PUNCT = re.compile(r">>>=|\.\.\.|===|!==|\*\*=|<<=|>>=|>>>|&&=|\|\|=|\?\?=|=>|==|!=|<=|>=|&&|\|\||\?\?|\?\.(?!\d)|\+\+|--|\+=|-=|\*=|/=|%=|&=|\|=|\^=|<<|>>|\*\*|[{}()\[\];,<>+\-*/%&|^!~?:=.@]")
LINE = re.compile(r"[\n\r\u2028\u2029]")
BEFORE_VALUE = {"return", "typeof", "instanceof", "in", "new", "delete", "void", "throw", "case", "do", "else", "extends", "default", "await", "yield"}
OPENERS = {")": "(", "]": "[", "}": "{"}


class Token:
    __slots__ = ("kind", "text", "nl", "gap", "depth", "at", "braces")       # kind: id num str tpl re punct; nl = a line end before it, gap = anything before it, braces = open { around it

    def __init__(self, kind, text, nl, gap, depth, at, braces):
        self.kind, self.text, self.nl, self.gap, self.depth, self.at, self.braces = kind, text, nl, gap, depth, at, braces

    def __repr__(self):
        return f"{self.kind}:{self.text[:40]}"


def tokenize(src, name):
    """All tokens without comments. A template is cut into pieces: `a${  }b${  }c`."""
    out, i, n, nl, gap = [], 0, len(src), False, False
    stack = []          # open brackets: [char, is it `if (`/`while (`…, or 'tpl' for ${ ]
    closed = False      # the last `)` closed the head of if/while/for
    braces = 0

    def fail(text):
        raise Stop(f"{name}:{src.count(chr(10), 0, i) + 1}: {text}: {src[i:i + 60]!r}")

    def add(kind, text):
        nonlocal nl, gap
        out.append(Token(kind, text, nl, gap, len(stack), i, braces))
        nl = gap = False

    while i < n:
        m = SPACE.match(src, i)
        if m:
            gap, nl, i = True, nl or bool(LINE.search(m.group())), m.end()
            continue
        c, p = src[i], out[-1] if out else None
        if c == "`" or (c == "}" and stack and stack[-1][0] == "tpl"):
            if c == "}":
                stack.pop()
                braces -= 1
            m = TEMPLATE.match(src, i + 1)
            if not m:
                fail("template without an end")
            add("tpl", src[i:m.end()])
            i = m.end()
            if m.group(1) == "${":
                stack.append(("tpl", False))
                braces += 1
            continue
        if c in "'\"":
            m = STRING.match(src, i)
            if not m:
                fail("string without an end")
            add("str", m.group())
            i = m.end()
            continue
        if c.isdigit() or (c == "." and i + 1 < n and src[i + 1].isdigit()):
            m = NUMBER.match(src, i)
            if m.end() < n and (src[m.end()].isalnum() or src[m.end()] in "_$"):
                fail("unknown number")
            add("num", m.group())
            i = m.end()
            continue
        m = WORD.match(src, i)
        if m:
            add("id", m.group())
            i = m.end()
            continue
        if c == "/":
            # a regular expression or a division? It depends on what stands before
            if p is None:
                value = True
            elif p.kind == "id":
                name_of_field = len(out) > 1 and out[-2].text in (".", "?.")
                if p.text == "of" and not name_of_field:
                    fail("/ after `of`: cannot tell a regular expression from a division")
                value = p.text in BEFORE_VALUE and not name_of_field
            elif p.kind in ("num", "str", "re"):
                value = False
            elif p.kind == "tpl":
                value = p.text.endswith("${")
            elif p.text == ")":
                value = closed
            elif p.text == "]":
                value = False
            elif p.text == "}":
                fail("/ after }: cannot tell a regular expression from a division, write it with brackets")
            elif p.text in ("++", "--"):
                if p.nl or len(out) < 2 or not (out[-2].kind in ("id", "num") or out[-2].text in (")", "]")):
                    fail("/ after ++ or --: unclear")
                value = False
            else:
                value = True
            if value:
                m = REGEX.match(src, i)
                if not m:
                    fail("regular expression without an end")
                add("re", m.group())
                i = m.end()
                continue
        m = PUNCT.match(src, i)
        if not m:
            fail("unknown sign")
        t = m.group()
        if t in ("(", "[", "{"):
            head = t == "(" and p is not None and p.kind == "id" and (p.text in ("if", "while", "for", "with") or (p.text == "await" and len(out) > 1 and out[-2].text == "for")) and not (len(out) > 1 and out[-2].text in (".", "?."))
            add("punct", t)
            stack.append((t, head))
            braces += t == "{"
        elif t in OPENERS:
            if not stack or stack[-1][0] != OPENERS[t]:
                fail("brackets do not match")
            closed = stack.pop()[1]
            braces -= t == "}"
            add("punct", t)
        else:
            add("punct", t)
        i = m.end()
    if stack:
        raise Stop(f"{name}: a bracket is not closed")
    return out


TIGHT = set("(){}[];,")


def write(tokens):
    """Tokens → text: a line end stays a line end, a space stays where the neighbours would change their meaning."""
    out, last = [], ""
    for t in tokens:
        if t.nl:
            if out:
                out.append("\n")
        elif t.gap and last and not (last in TIGHT or t.text[0] in TIGHT):
            out.append(" ")
        out.append(t.text)
        last = t.text[-1]
    return "".join(out)


# ---------------------------------------------------------------------------------------------------------------- one module
def text_of(tok, where):
    if tok.kind != "str" or "\\" in tok.text:
        raise Stop(f"{where}: a plain string expected, found {tok.text[:40]}")
    return tok.text[1:-1]


class Module:
    """imports: [(path or bare name, {exported: local} | None, namespace name | "*" = export all | None)] in the order of the text; names: exported → local; stars: modules of `export *`."""

    def __init__(self, path):
        self.path, self.names, self.imports, self.stars, self.dynamic, self.painters, self.extra, self.functions = path, {}, [], [], [], [], [], set()
        with open(os.path.join(JS, path), encoding="utf-8", newline="") as h:
            self.src = h.read()
        self.tokens = tokenize(self.src, path)
        for t in self.tokens:
            if t.kind == "id" and t.text.startswith("$$"):
                raise Stop(f"{path}: the name {t.text} is kept for the joined files")
        self.body = self._split()
        self._inside()

    def fail(self, text, tok=None):
        raise Stop(f"{self.path}{':%d' % (self.src.count(chr(10), 0, tok.at) + 1) if tok else ''}: {text}")

    def target(self, spec):
        if not spec.startswith("."):
            return spec if not spec.startswith("/") else self.fail(f"import by an absolute address: {spec}")
        p = posixpath.normpath(posixpath.join(posixpath.dirname(self.path), spec))
        if p.startswith("..") or not os.path.isfile(os.path.join(JS, p)):
            self.fail(f"there is no {spec}")
        return p

    def _list(self, i):
        """{ a, b as c } from token i (the bracket): pairs and the place behind it."""
        T, pairs, i = self.tokens, [], i + 1
        while T[i].text != "}":
            a = T[i]
            if a.kind != "id":
                self.fail("unknown import or export list", a)
            if T[i + 1].text == "as":
                b, i = T[i + 2], i + 3
                if b.kind != "id":
                    self.fail("unknown import or export list", b)
            else:
                b, i = a, i + 1
            pairs.append((a.text, b.text))
            if T[i].text == ",":
                i += 1
            elif T[i].text != "}":
                self.fail("unknown import or export list", T[i])
        return pairs, i + 1

    def _from(self, i):
        T = self.tokens
        if T[i].text != "from":
            self.fail("`from` expected", T[i])
        spec = text_of(T[i + 1], self.path)
        i += 2
        if i < len(T) and T[i].text in ("with", "assert") and not T[i].nl:
            self.fail("import attributes are not supported", T[i])
        return spec, self._end(i)

    def _end(self, i):
        T = self.tokens
        if i < len(T) and T[i].text == ";":
            return i + 1
        if i < len(T) and not T[i].nl:
            self.fail("end of the statement expected", T[i])
        return i

    def _export(self, outer, local, tok):
        if outer in self.names:
            self.fail(f"{outer} is exported twice", tok)
        if outer == "then":
            self.fail("an export named `then` would confuse import()", tok)
        self.names[outer] = local

    def _split(self):
        T, out, i, n = self.tokens, [], 0, len(self.tokens)
        while i < n:
            t = T[i]
            if t.depth or t.kind != "id" or t.text not in ("import", "export") or (i and T[i - 1].text in (".", "?.")) or (t.text == "import" and T[i + 1].text in ("(", ".")):
                out.append(t)
                i += 1
                continue
            if i and not (T[i - 1].text in (";", "}") or t.nl):
                self.fail("import or export inside another statement", t)
            j = i + 1
            if t.text == "import":
                names, space = {}, None
                if T[j].kind == "str":
                    spec = text_of(T[j], self.path)
                    i = self._end(j + 1)
                    self.imports.append((self.target(spec), None, None))
                    continue
                if T[j].kind == "id" and T[j].text != "from" or (T[j].text == "from" and T[j + 1].text == "from"):
                    names["default"] = [T[j].text]
                    j += 1
                    if T[j].text == ",":
                        j += 1
                    elif T[j].text != "from":
                        self.fail("unknown form of import", T[j])
                if T[j].text == "*":
                    if T[j + 1].text != "as" or T[j + 2].kind != "id":
                        self.fail("unknown form of import", T[j])
                    space = T[j + 2].text
                    j += 3
                elif T[j].text == "{":
                    pairs, j = self._list(j)
                    for a, b in pairs:
                        names.setdefault(a, []).append(b)
                spec, i = self._from(j)
                self.imports.append((self.target(spec), names, space))
                continue
            # export
            nxt = T[j].text
            if nxt == "*":
                if T[j + 1].text == "as":
                    self.fail("`export * as` is not supported", t)
                spec, i = self._from(j + 1)
                spec = self.target(spec)
                self.imports.append((spec, None, "*"))
                self.stars.append(spec)
            elif nxt == "{":
                pairs, j = self._list(j)
                if j < n and T[j].text == "from":
                    spec, i = self._from(j)
                    names = {}
                    for a, b in pairs:
                        local = f"$$e{len(self.extra)}"
                        self.extra.append(local)
                        names.setdefault(a, []).append(local)
                        self._export(b, local, t)
                    self.imports.append((self.target(spec), names, None))
                else:
                    i = self._end(j)
                    for a, b in pairs:
                        self._export(b, a, t)
            elif nxt == "default":
                k = j + 1
                if T[k].text == "async" and T[k + 1].text == "function" and not T[k + 1].nl:
                    k += 1
                named = T[k].text in ("function", "class")
                if named:
                    k += 1
                    if T[k].text == "*":
                        k += 1
                if named and T[k].kind == "id" and T[k].text != "extends":
                    self._export("default", T[k].text, t)
                    i = j + 1
                elif named:
                    self.fail("a default export without a name: give it one", t)
                else:
                    self._export("default", "$$default", t)
                    out.append(Token("id", "const", True, True, 0, t.at, 0))
                    out.append(Token("id", "$$default", False, True, 0, t.at, 0))
                    out.append(Token("punct", "=", False, True, 0, t.at, 0))
                    i = j + 1
                    continue
            elif nxt in ("function", "class") or (nxt == "async" and T[j + 1].text == "function" and not T[j + 1].nl):
                k = j + 1 + (nxt == "async")
                if T[k].text == "*":
                    k += 1
                if T[k].kind != "id":
                    self.fail("unknown export", T[k])
                self._export(T[k].text, T[k].text, t)
                i = j
            elif nxt == "const":
                for name in self._declared(T, j) or self.fail("unknown form of `export const`: export the names in a list", t):
                    self._export(name, name, t)
                i = j
            elif nxt in ("let", "var"):
                self.fail(f"`export {nxt}` may change later: export a function or an object instead", t)
            else:
                self.fail("unknown export", t)
            if T[i - 1] is t or nxt == "default":
                T[i].nl = True          # the declaration begins a line of its own
        return out

    @classmethod
    def _declared(cls, T, j):
        """Names of `const a = …, { b, c: d } = …` from the word const on; None: a form this tool does not know (another pattern)."""
        n, names, i = len(T), [], j + 1
        while True:
            if i < n and T[i].text == "{":
                i += 1
                while i + 1 < n and T[i].kind == "id" and T[i + 1].text in (",", "}", ":"):
                    if T[i + 1].text == ":":
                        i += 2
                        if T[i].kind != "id" or T[i + 1].text not in (",", "}"):
                            return None
                    names.append(T[i].text)
                    i += 1 if T[i + 1].text == "}" else 2
                if i + 1 >= n or T[i].text != "}" or T[i + 1].text != "=":
                    return None
            elif i + 1 < n and T[i].kind == "id" and T[i + 1].text == "=":
                names.append(T[i].text)
            else:
                return None
            i += 2
            while i < n:
                t = T[i]
                if t.depth == 0 and t.kind == "punct" and t.text in (",", ";"):
                    break
                if t.depth == 0 and t.nl and cls._ends(T[i - 1]) and (t.kind in ("num", "str") or t.text == "{" or (t.kind == "id" and t.text not in ("in", "instanceof"))):
                    return names        # a new statement without ;
                i += 1
            if i >= n or T[i].text == ";":
                return names
            i += 1

    @staticmethod
    def _ends(t):
        return t.kind in ("num", "str", "re") or (t.kind == "tpl" and t.text.endswith("`")) or (t.kind == "id" and t.text not in BEFORE_VALUE) or t.text in (")", "]", "}")

    def _inside(self):
        """Dynamic imports, import.meta, painters; exports that could change."""
        B, out, i = self.body, [], 0
        strings = [t.text[1:-1] for t in self.tokens if t.kind == "str" and "\\" not in t.text]

        def put(like, *parts):
            for k, (kind, text) in enumerate(parts):
                out.append(Token(kind, text, like.nl and not k, like.gap and not k, like.depth, like.at, like.braces))

        while i < len(B):
            t = B[i]
            word = t.text if t.kind == "id" and not (i and B[i - 1].text in (".", "?.")) else None
            if word == "import" and B[i + 1].text == "(":
                if B[i + 2].kind == "str" and B[i + 3].text == ")":
                    p = self.target(text_of(B[i + 2], self.path))
                    self.dynamic.append(p)
                    put(t, ("id", "$$i"), ("punct", "("), ("str", json.dumps(p)))
                    i += 3
                    continue
                # import(path): one of the files this module names somewhere
                found = [self.target(s) for s in strings if re.fullmatch(r"\.\.?/[\w./-]+\.js", s)]
                if not found:
                    self.fail("import() of an address that cannot be known", t)
                self.dynamic += found
                put(t, ("id", "$$p"), ("punct", "("), ("str", json.dumps(posixpath.dirname(self.path))), ("punct", ","))
                i += 2
                continue
            if word == "import":
                if [x.text for x in B[i + 1:i + 5]] != [".", "meta", ".", "url"]:
                    self.fail("only import.meta.url is supported", t)
                put(t, ("id", "$$u"), ("punct", "("), ("str", json.dumps(self.path)), ("punct", ")"))
                i += 5
                continue
            if word == "await" and t.braces == 0 and not any(x.text == "async" for x in self._statement(B, i)):
                self.fail("`await` outside a function is not supported", t)
            if word == "arguments" and t.braces == 0:
                self.fail("`arguments` outside a function", t)
            out.append(t)
            i += 1
        self.body = out
        self.painters = [s for s in strings if re.fullmatch(r"[\w-]+/[\w./-]+\.js", s) and os.path.isfile(os.path.join(JS, s))]
        self._constant()

    def _constant(self):
        """A value is handed over once, so nothing exported may change afterwards."""
        B, fixed, code = self.body, {b for _, names, _ in self.imports for bs in (names or {}).values() for b in bs}, set()
        fixed |= {space for _, _, space in self.imports}
        for i, t in enumerate(B):
            if t.depth == 0 and t.kind == "id" and not (i and B[i - 1].text in (".", "?.")):
                if t.text == "const":
                    fixed |= set(self._declared(B, i) or ())
                elif t.text in ("function", "class"):
                    name = B[i + 2 if B[i + 1].text == "*" else i + 1].text
                    code.add(name)
                    if t.text == "function" and not (i and B[i - 1].depth == 0 and not t.nl and B[i - 1].text not in (";", "}", "async")):
                        self.functions.add(name)
        for outer, name in self.names.items():
            if name in code:        # functions and classes
                for i, t in enumerate(B):
                    if t.kind == "id" and t.text == name and i + 1 < len(B):
                        back, nxt = B[i - 1].text if i else "", B[i + 1]
                        if back in ("++", "--") or (back not in (".", "?.", "const", "let", "var") and nxt.kind == "punct" and (nxt.text in ("++", "--") or (nxt.text.endswith("=") and nxt.text not in ("==", "===", "!=", "!==", "<=", ">=")))):
                            self.fail(f"the exported name {name} seems to change later", t)
            elif name not in fixed:
                self.fail(f"cannot tell that the exported name {name} never changes: declare it with const, function or class")

    @staticmethod
    def _statement(B, i):
        while i and not (B[i - 1].text == ";" and B[i - 1].depth == 0):
            i -= 1
            yield B[i]


# ---------------------------------------------------------------------------------------------------------------- the graph
class Graph:
    def __init__(self, entries):
        self.mods, queue = {}, list(entries)
        while queue:
            p = queue.pop(0)
            if p in self.mods:
                continue
            m = self.mods[p] = Module(p)
            queue += [s for s, _, _ in m.imports if os.path.isfile(os.path.join(JS, s))] + m.dynamic
        for p in self.mods:
            self.names(p)
        for m in self.mods.values():
            for spec, names, _ in m.imports:
                if spec in self.mods:
                    for a in names or ():
                        if a not in self.names(spec):
                            m.fail(f"{spec} does not export {a}")
        self.rings = self._rings()

    def deps(self, p):
        return [s for s, _, _ in self.mods[p].imports if s in self.mods]

    def names(self, p, seen=()):
        """Exported name → the code that gives its value, seen from inside the module."""
        m = self.mods[p]
        if hasattr(m, "all"):
            return m.all
        if p in seen:
            m.fail("`export *` in a circle")
        out = dict(m.names)
        for k, s in enumerate(m.stars):
            if s not in self.mods:
                m.fail("`export *` of a library")
            for a in self.names(s, (*seen, p)):
                if a == "default" or a in m.names:
                    continue
                if a in out:
                    m.fail(f"two `export *` give {a}")
                out[a] = f"$$s{k}.{a}"
        m.all = out
        return out

    def reach(self, entries):
        seen, queue = [], list(entries)
        while queue:
            p = queue.pop(0)
            if p not in seen:
                seen.append(p)
                queue += self.deps(p)
        return seen

    def _rings(self):
        """Modules that import each other in a circle: path → number of the ring."""
        index, low, stack, on, ring, count = {}, {}, [], set(), {}, 0

        def go(v):
            nonlocal count
            index[v] = low[v] = len(index)
            stack.append(v)
            on.add(v)
            for w in self.deps(v):
                if w not in index:
                    go(w)
                    low[v] = min(low[v], low[w])
                elif w in on:
                    low[v] = min(low[v], index[w])
            if low[v] == index[v]:
                part = []
                while True:
                    w = stack.pop()
                    on.discard(w)
                    part.append(w)
                    if w == v:
                        break
                if len(part) > 1 or v in self.deps(v):
                    count += 1
                    for w in part:
                        ring[w] = count
        for p in self.mods:
            if p not in index:
                go(p)
        return ring

    # ---- text of a module
    def code(self, p, outside):
        """`$$d(path, function)`; outside: bare name → variable of the file with the library."""
        m, ring, head, late = self.mods[p], self.rings.get(p), [], []
        for k, (spec, names, space) in enumerate(m.imports):
            if spec not in self.mods:
                v = outside.setdefault(spec, f"$$x{len(outside)}")
                if space:
                    head.append(f"const {space}={v};")
                got = v
            elif space == "*":
                head.append(f"const $$s{m.stars.index(spec)}=$$r({json.dumps(spec)});")
                if ring and self.rings.get(spec) == ring:
                    m.fail("`export *` inside a circle of imports")
                continue
            else:
                got = f"$$r({json.dumps(spec)})"
                if ring and self.rings.get(spec) == ring:
                    mine = [(a, b) for a, bs in (names or {}).items() for b in bs]
                    if mine:
                        head.append("let " + ",".join(b for _, b in mine) + ";")
                    if space:
                        head.append(f"const {space}={got};")
                    elif not mine:
                        head.append(got + ";")
                    else:
                        # functions exist from the beginning, everything else when its module has run
                        O = self.mods[spec]
                        ready = [(a, b) for a, b in mine if O.names.get(a) in O.functions]
                        after = [(a, b) for a, b in mine if (a, b) not in ready]
                        head.append(f"{{const $$m={got};" + "".join(f"{b}=$$m.{a};" for a, b in ready) + (f"$$l({json.dumps(spec)},()=>{{{''.join(f'{b}=$$m.{a};' for a, b in after)}}});" if after else "") + "}")
                    continue
                if space:
                    head.append(f"const {space}={got};")
                    got = space
            pairs = [(a, b) for a, bs in (names or {}).items() for b in bs]
            if pairs:
                head.append("const {" + ",".join(a if a == b else f"{a}:{b}" for a, b in pairs) + "}=" + got + ";")
            elif not space and spec in self.mods:
                head.append(got + ";")
        body, names = write(m.body), sorted(self.names(p).items())
        if [(t.kind, t.text, t.nl) for t in tokenize(body, p)][1:] != [(t.kind, t.text, t.nl) for t in m.body][1:]:
            m.fail("the shortened text does not read the same as the original")
        if ring:
            mates = json.dumps(sorted(q for q, r in self.rings.items() if r == ring))
            show = ",".join(f"{a}:()=>{v}" for a, v in names)
            return f"$$d({json.dumps(p)},(function*(){{yield{{{show}}};\n{''.join(head)}\n{body}\n}}),{mates});\n"
        give = ",".join(a if a == v else f"{a}:{v}" for a, v in names)
        return f"$$d({json.dumps(p)},(function(){{{''.join(head)}\n{body}\n;return{{{give}}}}}));\n"


RUNTIME = """const $$defs=new Map(),$$got=new Map(),$$close=(o)=>Object.freeze(Object.defineProperty(Object.setPrototypeOf(o,null),Symbol.toStringTag,{value:'Module'}));
const $$d=(id,f,ring)=>{if(!$$defs.has(id))$$defs.set(id,{f,ring});};
const $$l=(id,f)=>{const g=$$got.get(id);if(g.ns)f();else(g.late||=[]).push(f);};
const $$r=(id)=>{const g=$$got.get(id);if(g){if('err' in g)throw g.err;if(g.ns)return g.ns;if(!g.show)throw new Error('module '+id+' is asked for while it starts');}
const D=$$defs.get(id);if(!D)throw new Error('error loading dynamically imported module: '+id);
if(!D.ring){const s={};$$got.set(id,s);try{return s.ns=$$close(D.f.call(undefined))}catch(e){s.err=e;throw e}}
if(!g)for(const q of D.ring){const E=$$defs.get(q),it=E.f.call(undefined),show=it.next().value,o={};for(const k in show)Object.defineProperty(o,k,{get:show[k],enumerable:true});$$got.set(q,{it,show,wait:$$close(o)});}
const s=$$got.get(id);if(s.runs)return s.wait;s.runs=true;try{s.it.next();s.ns=s.wait;for(const f of s.late||[])f();return s.ns}catch(e){s.err=e;throw e}};
"""
LOADER = """const $$where=/*WHERE*/,$$i=async(id)=>{const g=$$got.get(id);if(g?.ns)return g.ns;if(!$$defs.has(id)){const w=$$where[id];if(!w)throw new TypeError('error loading dynamically imported module: '+id);await Promise.all(w.map((n)=>import(n)));}await new Promise((r)=>{const c=new MessageChannel();c.port1.onmessage=()=>{c.port1.close();r()};c.port2.postMessage(0)});return $$r(id)},
$$p=(dir,path)=>{const a=dir?dir.split('/'):[];for(const s of path.split('/'))if(s==='..')a.pop();else if(s!=='.')a.push(s);return $$i(a.join('/'))},
$$u=(id)=>new URL(/*BAKE*/+id,location.href).href;
"""


def outside_lines(outside):
    return "".join(f"import * as {v} from '{spec}';\n" for spec, v in outside.items())


def painter(graph, entry):
    """One file for the second thread: bake.worker.js loads it, puts its own `three` in and takes the named functions."""
    outside, order = {}, graph.reach([entry])
    body = "".join(graph.code(p, outside) for p in order)
    names = sorted(a for a in graph.names(entry) if a != "default")
    text = outside_lines(outside) + RUNTIME + body + f"const $$m=$$r({json.dumps(entry)});\n" + "".join(f"export const {a}=$$m.{a};\n" for a in names)
    for word in ("$$i(", "$$p(", "$$u("):
        if word in body:
            # the painter does not use it: an address it will never ask for, but the name must exist
            text = text.replace("const $$m=", "const $$i=()=>Promise.reject(new Error('no import() here')),$$p=$$i,$$u=()=>'blob:';\nconst $$m=", 1)
            break
    bad = re.findall(r"(?m)^\s*(?:import|export)\b[^'\"\n;]*?\bfrom\s*['\"]([^'\"]+)['\"]", text)
    if set(bad) - set(outside):
        raise Stop(f"{entry}: a line of its text looks like an import to bake.worker.js: {bad}")
    return text


def digest(data):
    return hashlib.sha256(data).hexdigest()[:16]


def build():
    graph = Graph([SPLASH, APP, *EAGER])
    M = graph.mods
    first = graph.reach([SPLASH])
    big = [p for p in graph.reach([APP, *EAGER]) if p not in first]
    base = set(first) | set(big)
    # what comes later: modules that are always wanted together share a file
    lazy = sorted({d for m in M.values() for d in m.dynamic} - base)
    wanted = {}
    for e in lazy:
        for p in graph.reach([e]):
            if p not in base:
                wanted.setdefault(p, []).append(e)
    groups = {}
    for p, es in wanted.items():
        groups.setdefault(tuple(es), []).append(p)
    files, imports = {}, {}         # address below build/ → text; name in the import map → address

    def put(name, text):
        f = f"js/{name}-{digest(text.encode())}.js"
        files[f] = text
        imports["town/" + name] = "/build/" + f

    painters = sorted({s for m in M.values() for s in m.painters})
    texts = {p: painter(graph, p) for p in painters}
    worker = "perf/bake.worker.js"
    with open(os.path.join(JS, worker), encoding="utf-8", newline="") as h:
        texts[worker] = h.read()
    bake = f"bake-{digest(json.dumps(texts, sort_keys=True).encode())}/js/"
    for p, text in texts.items():
        files[bake + p] = text

    where, parts = {}, {}
    for es, ps in sorted(groups.items()):
        name = (es[0][:-3] if len(es) == 1 else "shared/" + digest(" ".join(es).encode())[:6]).replace("/", "_")
        parts[name] = ps
        for e in es:
            where.setdefault(e, []).append("town/" + name)
    give = "export{$$d,$$r,$$l,$$i,$$p,$$u};\n"
    need = "import{$$d,$$r,$$l,$$i,$$p,$$u}from'town/start';\n"
    loader = LOADER.replace("/*WHERE*/", json.dumps(where, separators=(",", ":"))).replace("/*BAKE*/", json.dumps("/build/" + bake))
    outside = {}
    body = "".join(graph.code(p, outside) for p in first)
    put("start", outside_lines(outside) + RUNTIME + loader + body + f"$$r({json.dumps(SPLASH)});\n" + give)
    outside = {}
    body = "".join(graph.code(p, outside) for p in big)
    put("app", outside_lines(outside) + need + body + f"$$r({json.dumps(APP)});\n")
    for name, ps in parts.items():
        outside = {}
        body = "".join(graph.code(p, outside) for p in ps)
        put(name, outside_lines(outside) + need + body)
    libraries = [t for t in re.findall(r"(?m)^import \* as \$\$x\d+ from '([^']+)';$", files[imports["town/app"][7:]]) if t != "three"]
    return graph, files, page(imports, libraries), {"modules": len(M), "big": len(big), "later": len(parts), "painters": len(painters)}


def packed(data):
    """zstd where this Python has it (3.14 or newer): a fifth smaller than gzip for the big file. The server hands it to browsers that ask for it."""
    try:
        from compression import zstd
    except ImportError:
        return None
    P = zstd.CompressionParameter
    return zstd.compress(data, options={P.compression_level: 19, P.window_log: 23})        # browsers refuse a window above 8 MB


def page(imports, libraries):
    """index.html with the import map, the preload list and the two scripts of the joined files."""
    with open(os.path.join(FRONT, "index.html"), encoding="utf-8", newline="") as h:
        text = h.read().replace("\r\n", "\n")

    def swap(old, new, count=1):
        nonlocal text
        if text.count(old) != count:
            raise Stop(f"frontend/index.html: {old[:60]!r} expected {count} time(s)")
        text = text.replace(old, new)

    m = re.search(r'<script type="importmap">(.*?)</script>', text, re.S)
    table = json.loads(m.group(1))
    table["imports"].update(imports)
    swap(m.group(0), '<script type="importmap">' + json.dumps(table, ensure_ascii=False, separators=(",", ":")) + "</script>")
    a, b = text.index("  <!-- preload: tools/preload.py -->\n"), text.index("  <!-- /preload -->\n")
    folder = next(k for k in table["imports"] if k.endswith("/") and k.startswith("three"))
    libs = [table["imports"][folder] + s[len(folder):] for s in libraries]
    links = [f'  <link rel="modulepreload" href="{u}" />\n' for u in (imports["town/start"], table["imports"]["three"], *libs, imports["town/app"])]
    text = text[:a] + "".join(links) + text[b + len("  <!-- /preload -->\n"):]
    swap('<script type="module" src="/js/ui/splash.js"></script>', f'<script type="module" src="{imports["town/start"]}"></script>')
    swap('<script type="module" src="/js/app.js"></script>', f'<script type="module" src="{imports["town/app"]}"></script>')
    return text


def node_check(folder, files):
    """A second opinion when Node happens to be there; the build does not need it."""
    node = shutil.which("node")
    if not node:
        return "node is not installed: skipped"
    code = "const fs=require('fs'),vm=require('vm');let bad=0;for(const f of JSON.parse(fs.readFileSync(0,'utf8')))try{new vm.SourceTextModule(fs.readFileSync(f,'utf8'),{identifier:f})}catch(e){bad=1;console.error(f+': '+e.message)}process.exit(bad)"
    names = [os.path.join(folder, f) for f in files if f.endswith(".js") and not f.endswith("bake.worker.js")]
    r = subprocess.run([node, "--experimental-vm-modules", "--no-warnings", "-e", code], input=json.dumps(names), text=True, capture_output=True)
    if r.returncode:
        raise Stop("node does not accept the joined files:\n" + r.stderr[:2000])
    return "node reads all of them"


def main():
    now = served.fingerprint()
    if "--check" in sys.argv:
        state = served.Bundle().state()
        print(state or "frontend/build fits the sources")
        return 1 if state else 0
    _, files, html, info = build()
    os.makedirs(BUILD, exist_ok=True)
    name = f"index-{digest(html.encode())}.html"
    files[name] = html
    for f, text in files.items():
        path = os.path.join(BUILD, f)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path + ".tmp", "w", encoding="utf-8", newline="") as h:
            h.write(text)
        os.replace(path + ".tmp", path)
        small = packed(text.encode()) if f.endswith(".js") and len(text) > 2000 else None
        if small:
            with open(path + ".zst", "wb") as h:
                h.write(small)
        elif os.path.exists(path + ".zst"):
            os.remove(path + ".zst")
    opinion = node_check(BUILD, files)
    if served.fingerprint() != now:
        raise Stop("the sources changed during the build, run it again")
    old = served.read_manifest() or {}
    manifest = {"sources": now, "page": name, "files": {f: digest(t.encode()) for f, t in sorted(files.items())}}
    keep = set(manifest["files"]) | set(old.get("files", {}) if old.get("sources") != now else old.get("before", []))      # the files before stay: open pages may still ask for them
    manifest["before"] = sorted(keep - set(manifest["files"]))
    tmp = os.path.join(BUILD, "manifest.json.tmp")
    with open(tmp, "w", encoding="utf-8", newline="") as h:
        json.dump(manifest, h, indent=1)
    os.replace(tmp, os.path.join(BUILD, "manifest.json"))
    for path in glob.glob(os.path.join(BUILD, "**", "*"), recursive=True):
        rel = os.path.relpath(path, BUILD).replace(os.sep, "/")
        if os.path.isfile(path) and rel.removesuffix(".zst") not in keep and rel != "manifest.json":
            os.remove(path)
    for folder, dirs, inside in os.walk(BUILD, topdown=False):
        if folder != BUILD and not os.listdir(folder):
            os.rmdir(folder)
    kb = lambda f: len(gzip.compress(files[f].encode(), 9, mtime=0)) / 1024       # noqa: E731
    start, app = (next(f for f in files if f.startswith(f"js/{n}-")) for n in ("start", "app"))
    print(f"{info['modules']} modules → start {kb(start):.0f} KB, app {kb(app):.0f} KB ({info['big']} modules), {info['later']} files for later, {info['painters']} for the second thread (gzip); {opinion}")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Stop as e:
        sys.exit(f"bundle: {e}")
