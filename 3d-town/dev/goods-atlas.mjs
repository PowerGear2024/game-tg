// Makes assets/ui/goods.webp and frontend/js/ui/goods-map.js from the real models. Run dev/serve.py first: node dev/goods-atlas.mjs [port] [sheet preview.png]
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url)), [port = '8309', prev] = process.argv.slice(2);
const r = spawnSync(process.execPath, ['dev/shot.mjs', `http://127.0.0.1:${port}/dev/goods-atlas.html`, ...(prev ? [prev] : []), '--size', '1440x1600', '--wait', '2000', '--eval', '(async()=>{for(let i=0;i<400&&!window.SHEET;i++)await new Promise(r=>setTimeout(r,200));return window.SHEET})()'], { cwd: root, encoding: 'utf8', maxBuffer: 64e6 });
const line = r.stdout.split('\n').find((l) => l.startsWith('EVAL {')); console.log(r.stdout.split('\n').filter((l) => !l.startsWith('EVAL') && !/favicon/.test(l)).join('\n').slice(0, 1500));
if (!line) { console.error('no sheet', r.stdout.slice(0, 300)); process.exit(1); }
const s = JSON.parse(line.slice(5)), bad = Object.entries(s.report).filter(([, v]) => typeof v === 'string'), img = Buffer.from(s.url.split(',')[1], 'base64');
mkdirSync(`${root}/assets/ui`, { recursive: true }); writeFileSync(`${root}/assets/ui/goods.webp`, img);
writeFileSync(`${root}/frontend/js/ui/goods-map.js`, `/** Made by dev/goods-atlas.mjs: order of the pictures in assets/ui/goods.webp. */\nexport const COLS = ${s.cols}, ROWS = ${Math.ceil(s.keys.length / s.cols)};\nexport const KEYS = '${s.keys.map((k) => (s.report[k] && typeof s.report[k] !== 'string' ? k : '-')).join(' ')}'.split(' ');\n`);
console.log(`${s.keys.length} pictures, ${Math.round(img.length / 1024)} KB`, bad.length ? 'missing ' + JSON.stringify(bad) : '');
