"""expand.js gives the same records as tools/worldgen/city/sections.py: every block (all storeys, ids, positions) and every copied house."""
import glob, json, os, subprocess, sys, tempfile
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

JS = r'''
import { expand, units } from '%s';
import { readFileSync } from 'node:fs'; import readline from 'node:readline';
const J = (f) => JSON.parse(readFileSync(f, 'utf8')), W = process.argv[2] + '/shared/world/', templates = J(W + 'templates.json'), arch = {};
const diff = (a, b, p) => { if (typeof a === 'number' && typeof b === 'number') return a === b ? null : `${p}: ${a} != ${b}`; if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return a === b ? null : `${p}: ${a} != ${b}`;
  const k = Object.keys(a), q = Object.keys(b); if (k.length !== q.length) return `${p}: keys ${k.filter((x) => !(x in b))} / ${q.filter((x) => !(x in a))} (${k.length}, ${q.length})`; for (const i of k) { const d = i in b ? diff(a[i], b[i], p + '.' + i) : p + '.' + i + ' missing'; if (d) return d; } return null; };
let n = 0, bad = 0, objs = 0, t = [0, 0, 0], mx = [0, 0]; const L = ['doors', 'furniture', 'lights', 'supports', 'colliders', 'interact', 'stairs'];
for await (const line of readline.createInterface({ input: process.stdin })) {
  const [b, want] = JSON.parse(line); if (b.arch !== 'block') arch[b.arch] ??= J(W + 'arch/' + b.arch + '.json');
  const got = expand(b, { templates, arch }, b.arch === 'block' ? { full: 99 } : {}), d = diff(got, want, b.id); n++; if (d) { if (bad++ < 5) console.log('DIFF', d); }
  if (b.arch !== 'block') continue; for (const k of L) objs += got[k].length; const all = new Map(); for (const k of L) for (const e of got[k]) { if (all.has(k + e.id)) { bad++; console.log('twice', e.id); } all.set(k + e.id, JSON.stringify(e)); }
  let t0 = performance.now(); const s = expand(b, { templates }); let u = performance.now() - t0; t[0] += u; mx[0] = Math.max(mx[0], u); const S = b.floors >> 1; t0 = performance.now(); const o = expand(b, { templates }, { storey: S }); u = performance.now() - t0; t[1] += u; mx[1] = Math.max(mx[1], u); t[2]++;
  for (const r of [s, o]) for (const k of L) for (const e of r[k]) if (all.get(k + e.id) !== JSON.stringify(e)) { bad++; if (bad < 9) console.log('part', k, e.id); }
  for (const k of L) if (o[k].filter((e) => (e.level ?? e.from) === S).length !== got[k].filter((e) => (e.level ?? e.from) === S).length) { bad++; console.log('storey', b.id, k); }
  if (JSON.stringify(o.levels[S]) !== JSON.stringify(got.levels[S])) { bad++; console.log('level', b.id); }
}
console.log(JSON.stringify({ records: n, objects: objs, bad, shell_ms: +(t[0] / t[2]).toFixed(2), storey_ms: +(t[1] / t[2]).toFixed(2), max: mx.map((v) => +v.toFixed(1)) })); process.exit(bad ? 1 : 0);
'''

def records():
    for f in sorted(glob.glob(ROOT + '/shared/world/c_*.json')):
        yield from (b for b in json.load(open(f, encoding='utf8')).get('buildings', []) if 'arch' in b)

def test_expand_same_as_python():
    from tools.worldgen.city.sections import expand
    W = ROOT + '/shared/world/'
    tpl = json.load(open(W + 'templates.json', encoding='utf8'))
    arch = {os.path.basename(f)[:-5]: json.load(open(f, encoding='utf8')) for f in glob.glob(W + 'arch/*.json')}
    js = os.path.join(tempfile.mkdtemp(), 'cmp.mjs')
    src = os.environ.get('EXPAND_JS', ROOT + '/frontend/js/buildings/expand.js').replace('\\', '/')
    with open(js, 'w', encoding='utf8') as f:
        f.write(JS.replace('%s', 'file:///' + src.lstrip('/').replace(' ', '%20')))
    p = subprocess.Popen(['node', js, ROOT.replace('\\', '/')], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding='utf8')
    n = 0
    for b in records():
        p.stdin.write(json.dumps([b, expand(b, tpl, arch)], separators=(',', ':')) + '\n')
        n += 1
    out = p.communicate()[0]
    print(out)
    assert p.returncode == 0, out
    assert json.loads(out.strip().splitlines()[-1])['records'] == n > 601


if __name__ == '__main__':
    test_expand_same_as_python()
    print('ok')
