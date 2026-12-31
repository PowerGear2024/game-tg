// Headless GPU screenshot + console errors via CDP. node dev/shot.mjs <url> <out.png> [--size WxH] [--wait ms] [--eval js] [--mobile] [--steps file.json]
// --eval runs after --wait, its (awaited) result is printed; then 400 ms later the shot is taken.
// --steps: [{"eval":"js","wait":500,"shot":"path.png"}, ...] executed in order in the same page.
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, existsSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const a = process.argv.slice(2), opt = (n, d) => { const i = a.indexOf('--' + n); return i < 0 ? d : a[i + 1]; };
const [url, out] = a, [W, H] = opt('size', '1280x800').split('x').map(Number), wait = +opt('wait', 3000);
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
const dir = mkdtempSync(join(tmpdir(), 'shot-'));
const p = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, `--window-size=${W},${H}`, '--no-first-run', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--mute-audio', '--hide-scrollbars', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const kill = setTimeout(() => { console.error('TIMEOUT'); p.kill(); process.exit(2); }, 240000);
try {
  const port = await new Promise((res) => { let s = ''; p.stderr.on('data', (d) => { s += d; const m = s.match(/127\.0\.0\.1:(\d+)/); if (m) res(m[1]); }); });
  let t; for (let i = 0; i < 40 && !t; i++) { t = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((x) => x.type === 'page'); if (!t) await sleep(100); }
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
  let id = 0; const cb = new Map();
  const send = (method, params = {}) => new Promise((r) => { cb.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  ws.onmessage = (e) => { const m = JSON.parse(e.data);
    if (m.id) { cb.get(m.id)?.(m); cb.delete(m.id); }
    else if (m.method === 'Runtime.exceptionThrown') console.log('EXCEPTION', m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    else if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) console.log(m.params.type.toUpperCase(), m.params.args.map((x) => x.value ?? x.description).join(' ').slice(0, 1200));
    else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') console.log('LOG', m.params.entry.text, m.params.entry.url || ''); };
  await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: a.includes('--mobile') });
  if (a.includes('--mobile')) await send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await send('Page.navigate', { url }); await sleep(wait);
  const ev = async (js) => { const r = await send('Runtime.evaluate', { expression: `(async()=>{ return (${js}) })()`, awaitPromise: true, returnByValue: true }); console.log('EVAL', JSON.stringify(r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description)); };
  const shot = async (f) => { const r = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(f, Buffer.from(r.result.data, 'base64')); console.log('SHOT', f); };
  if (opt('eval')) { await ev(opt('eval')); await sleep(400); }
  if (opt('steps')) for (const s of JSON.parse(readFileSync(opt('steps'), 'utf8'))) { if (s.eval) await ev(s.eval); await sleep(s.wait ?? 400); if (s.shot) await shot(s.shot); }
  if (out && !out.startsWith('--')) await shot(out);
} finally { clearTimeout(kill); p.kill(); await sleep(300); try { rmSync(dir, { recursive: true, force: true }); } catch {} process.exit(0); }
