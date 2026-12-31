/** The two shared prop materials (solid + clear), the 4-channel detail texture and the sign atlas. */
import * as THREE from 'three';
import { COLOR_MAX } from './batch.js';
import { G, weatherize } from '../lib/shared.js';

let detailTex;
/** Tileable grey-scale details: R wood grain along u, G stone mottling, B weave/fibre, A scuffs. */
function detail() {
  if (detailTex) return detailTex;
  const N = 256, d = new Uint8Array(N * N * 4);
  const H = (x, y, s) => { const q = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453; return q - Math.floor(q); };
  const noise = (x, y, px, py, s) => { const i = Math.floor(x), j = Math.floor(y); let a = x - i, b = y - j; a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b); const g = (u, v) => H(((i + u) % px + px) % px, ((j + v) % py + py) % py, s); return (g(0, 0) * (1 - a) + g(1, 0) * a) * (1 - b) + (g(0, 1) * (1 - a) + g(1, 1) * a) * b; };
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = x / N, v = y / N, k = (y * N + x) * 4;
    const warp = noise(u * 4, v * 6, 4, 6, 1) * 0.06, g1 = noise(u * 3, (v + warp) * 36, 3, 36, 2), g2 = noise(u * 6, (v + warp) * 90, 6, 90, 3), line = Math.pow(noise(u * 2, (v + warp) * 22, 2, 22, 4), 5);
    d[k] = 255 * Math.min(1, Math.max(0, 0.24 + 0.42 * g1 + 0.34 * g2 - 0.75 * line + 0.05));
    const s1 = noise(u * 7, v * 7, 7, 7, 5), s2 = noise(u * 22, v * 22, 22, 22, 6), s3 = noise(u * 48, v * 48, 48, 48, 7), pq = Math.min(1, Math.max(0, (s3 - 0.7) / 0.28)), pit = pq * pq * (3 - 2 * pq) * 0.2;
    d[k + 1] = 255 * Math.min(1, Math.max(0, 0.12 + 0.38 * s1 + 0.26 * s2 + 0.24 * s3 - pit + 0.06));
    d[k + 2] = 255 * (0.5 + 0.2 * Math.sin(x * Math.PI / 4) * Math.sin(y * Math.PI / 4) + 0.3 * (noise(u * 40, v * 9, 40, 9, 8) - 0.5));
    const w1 = noise(u * 5, v * 5, 5, 5, 9), w2 = noise(u * 40, v * 40, 40, 40, 10);
    d[k + 3] = 255 * Math.min(1, 0.3 + 0.4 * w1 + 0.15 * w2 - 0.18 * Math.min(1, Math.max(0, (0.3 - w1) * 8)) * Math.min(1, Math.max(0, (w2 - 0.5) * 4)));
  }
  detailTex = new THREE.DataTexture(d, N, N, THREE.RGBAFormat);
  detailTex.wrapS = detailTex.wrapT = THREE.RepeatWrapping; detailTex.magFilter = THREE.LinearFilter; detailTex.minFilter = THREE.LinearMipmapLinearFilter; detailTex.generateMipmaps = true; detailTex.anisotropy = 4; detailTex.needsUpdate = true;
  return detailTex;
}

const FONT = '"PT Sans Caption","Trebuchet MS","Segoe UI",Verdana,sans-serif', SERIF = 'Georgia,"PT Serif","Times New Roman",serif';
/**
 * Canvas atlas with every printed thing: names, numbers, road signs, clock faces, posters. Equal texts share one cell.
 * The width is fixed; when full, the canvas doubles in height (up to GROW×). v is stored for the largest height and scaled by
 * the uniform kV, so models that are already uploaded keep pointing at the right cell. release() gives cells of old names back.
 */
const GROW = 4;
export class SignAtlas {
  constructor(size = 2048) {
    this.S = size; this.H = size; this.HM = size * GROW; this.kV = { value: GROW }; this.cv = document.createElement('canvas'); this.cv.width = this.cv.height = size; this.x = this.cv.getContext('2d');
    this.x.fillStyle = '#888'; this.x.fillRect(0, 0, size, size);
    this.map = new Map(); this.shelves = []; this.y = 0; this.spare = []; this.log = null; this.full = 0; this.max = 4096;
    this.tex = new THREE.CanvasTexture(this.cv); this.tex.colorSpace = THREE.SRGBColorSpace; this.tex.anisotropy = 8;
  }
  get(label, aspect, o = {}) {
    const key = `${label}|${aspect.toFixed(2)}|${o.style || ''}|${o.bg || ''}|${o.fg || ''}|${o.border || ''}|${o.res || ''}`;
    let r = this.map.get(key); if (!r) { r = this._make(label, aspect, o); r.key = key; r.ref = 0; this.map.set(key, r); }
    if (this.log && !this.log.includes(r)) { this.log.push(r); r.ref++; } return r;
  }
  _make(label, aspect, o) {
    const k = this.S / 2048; let h = Math.round((o.res || 96) * k), w = Math.round(h * aspect); if (w > 512 * k) { h = Math.round((h * 512 * k) / w); w = Math.round(512 * k); }
    const at = this._place(w, h); if (!at) { if (!this.full++) console.warn('props: sign atlas full'); return { ...this._uv(0, 0, 1, 1), o }; }
    this._draw(label, at.x, at.y, w, h, o); this.tex.needsUpdate = true; return { ...this._uv(at.x, at.y, w, h), cw: at.cw, ch: at.ch, o };
  }
  _uv(x, y, w, h) { return { u0: (x + 0.5) / this.S, u1: (x + w - 0.5) / this.S, v0: (y + h - 0.5) / this.HM, v1: (y + 0.5) / this.HM, x, y, w, h }; }
  _place(w, h) {
    const f = this.spare.findIndex((c) => c.cw >= w && c.ch >= h && c.cw < w * 1.5 + 8 && c.ch < h * 1.5 + 8); if (f >= 0) return this.spare.splice(f, 1)[0];
    let sh = this.shelves.find((s) => s.h >= h && s.h <= h * 1.25 + 4 && s.x + w + 4 <= this.S);
    if (!sh) {
      while (this.y + h + 4 > this.H) if (!this._grow()) { sh = this.shelves.find((s) => s.h >= h && s.x + w + 4 <= this.S); if (!sh) return null; break; }
      if (!sh) { sh = { y: this.y, h, x: 0 }; this.shelves.push(sh); this.y += h + 4; }
    }
    const x = sh.x + 2; sh.x += w + 4; return { x, y: sh.y + 2, cw: w, ch: sh.h };
  }
  _grow() {
    const H = this.H * 2; if (H > this.HM || H > this.max) return false; const cv = document.createElement('canvas'); cv.width = this.S; cv.height = H; const x = cv.getContext('2d');
    x.fillStyle = '#888'; x.fillRect(0, 0, this.S, H); x.drawImage(this.cv, 0, 0); this.cv.width = this.cv.height = 0; this.cv = cv; this.x = x; this.H = H; this.kV.value = this.HM / H;
    this.tex.dispose(); this.tex.image = cv; this.tex.needsUpdate = true; return true; // new size = new GL texture
  }
  release(r) { if (--r.ref > 0 || !r.cw) return; this.map.delete(r.key); this.spare.push({ x: r.x, y: r.y, cw: r.cw, ch: r.ch }); }
  _draw(label, X, Y, w, h, o) {
    const c = this.x; c.save(); c.beginPath(); c.rect(X - 2, Y - 2, w + 4, h + 4); c.clip(); c.translate(X, Y);
    const bg = o.bg || '#f3ead6', fg = o.fg || '#33241a'; c.fillStyle = bg; c.fillRect(-2, -2, w + 4, h + 4); c.textAlign = 'center'; c.textBaseline = 'middle';
    const fit = (t, y, hh, font = FONT, weight = 'bold', mw = w * 0.88) => { let s = hh; c.font = `${weight} ${s}px ${font}`; const m = c.measureText(t).width; if (m > mw) { s *= mw / m; c.font = `${weight} ${s}px ${font}`; } c.fillText(t, w / 2, y); };
    const S = { ...STYLES }[o.style];
    if (S) S(c, w, h, label, { bg, fg, fit });
    else {
      if (o.style !== 'flat') { for (let i = 0; i < 40; i++) { c.fillStyle = `rgba(60,30,10,${0.02 + Math.random() * 0.03})`; c.fillRect(0, Math.random() * h, w, 1 + Math.random() * 2); } }
      if (o.border) { c.strokeStyle = o.border; c.lineWidth = Math.max(2, h * 0.05); c.strokeRect(h * 0.06, h * 0.06, w - h * 0.12, h - h * 0.12); }
      const L = String(label).split('\n'), lh = (h * 0.84) / L.length; c.fillStyle = fg;
      L.forEach((t, i) => fit(t, h * 0.09 + lh * (i + 0.5), lh * 0.78, o.style === 'serif' ? SERIF : FONT));
    }
    c.restore();
  }
}
const circ = (c, x, y, r) => { c.beginPath(); c.arc(x, y, r, 0, 7); };
const walker = (c, x, y, s) => { c.save(); c.translate(x, y); c.scale(s, s); c.lineWidth = 0.13; c.lineCap = 'round'; circ(c, 0.02, -0.42, 0.1); c.fill(); c.beginPath(); c.moveTo(0, -0.26); c.lineTo(-0.02, 0.05); c.lineTo(-0.2, 0.42); c.moveTo(-0.02, 0.05); c.lineTo(0.16, 0.22); c.lineTo(0.2, 0.44); c.moveTo(0, -0.24); c.lineTo(-0.2, -0.04); c.moveTo(0, -0.24); c.lineTo(0.2, -0.02); c.stroke(); c.restore(); };
const STYLES = {
  roadCross(c, w, h) { c.fillStyle = '#1c5fb8'; c.fillRect(0, 0, w, h); c.strokeStyle = '#fff'; c.lineWidth = w * 0.03; c.strokeRect(w * 0.05, h * 0.05, w * 0.9, h * 0.9); c.fillStyle = '#fff'; c.beginPath(); c.moveTo(w * 0.5, h * 0.13); c.lineTo(w * 0.9, h * 0.86); c.lineTo(w * 0.1, h * 0.86); c.fill(); c.fillStyle = c.strokeStyle = '#111'; walker(c, w * 0.5, h * 0.62, h * 0.42); c.fillRect(w * 0.2, h * 0.82, w * 0.6, h * 0.025); },
  roadLimit(c, w, h, t, { fit }) { c.fillStyle = '#c8202a'; c.fillRect(0, 0, w, h); c.fillStyle = '#fff'; circ(c, w / 2, h / 2, w * 0.38); c.fill(); c.fillStyle = '#111'; fit(t || '30', h * 0.53, h * 0.44, FONT, 'bold', w * 0.6); },
  roadParking(c, w, h, t, { fit }) { c.fillStyle = '#1c5fb8'; c.fillRect(0, 0, w, h); c.strokeStyle = '#fff'; c.lineWidth = w * 0.03; c.strokeRect(w * 0.05, h * 0.05, w * 0.9, h * 0.9); c.fillStyle = '#fff'; fit('P', h * 0.54, h * 0.78); },
  roadStop(c, w, h, t, { fit }) { c.fillStyle = '#fff'; c.fillRect(0, 0, w, h); c.fillStyle = '#c8202a'; c.beginPath(); for (let i = 0; i < 8; i++) { const a = (i + 0.5) * Math.PI / 4; c.lineTo(w / 2 + Math.cos(a) * w * 0.49, h / 2 + Math.sin(a) * h * 0.49); } c.fill(); c.fillStyle = '#fff'; fit('СТОП', h * 0.52, h * 0.3, FONT, 'bold', w * 0.74); },
  roadKids(c, w, h) { c.fillStyle = '#c8202a'; c.fillRect(0, 0, w, h); c.fillStyle = '#fff'; c.beginPath(); c.moveTo(w * 0.5, h * 0.2); c.lineTo(w * 0.86, h * 0.88); c.lineTo(w * 0.14, h * 0.88); c.fill(); c.fillStyle = c.strokeStyle = '#111'; walker(c, w * 0.41, h * 0.68, h * 0.3); walker(c, w * 0.6, h * 0.7, h * 0.25); },
  roadGive(c, w, h) { c.fillStyle = '#c8202a'; c.fillRect(0, 0, w, h); c.fillStyle = '#fff'; c.beginPath(); c.moveTo(w * 0.17, h * 0.11); c.lineTo(w * 0.83, h * 0.11); c.lineTo(w * 0.5, h * 0.78); c.fill(); },
  bus(c, w, h) { c.fillStyle = '#1c5fb8'; c.fillRect(0, 0, w, h); c.strokeStyle = '#fff'; c.lineWidth = w * 0.03; c.strokeRect(w * 0.05, h * 0.05, w * 0.9, h * 0.9); c.fillStyle = '#fff'; c.beginPath(); c.roundRect(w * 0.2, h * 0.2, w * 0.6, h * 0.52, w * 0.08); c.fill(); circ(c, w * 0.34, h * 0.75, w * 0.075); c.fill(); circ(c, w * 0.66, h * 0.75, w * 0.075); c.fill(); c.fillStyle = '#1c5fb8'; c.fillRect(w * 0.26, h * 0.28, w * 0.48, h * 0.2); circ(c, w * 0.31, h * 0.6, w * 0.035); c.fill(); circ(c, w * 0.69, h * 0.6, w * 0.035); c.fill(); },
  clock(c, w, h) { c.fillStyle = '#f7f0dc'; c.fillRect(0, 0, w, h); c.translate(w / 2, h / 2); c.strokeStyle = '#2a2320'; c.lineWidth = w * 0.025; circ(c, 0, 0, w * 0.44); c.stroke(); c.fillStyle = '#2a2320'; c.font = `bold ${w * 0.13}px ${SERIF}`; ['XII', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'].forEach((t, i) => { const a = i * Math.PI / 6 - Math.PI / 2; c.save(); c.translate(Math.cos(a) * w * 0.345, Math.sin(a) * w * 0.345); c.fillText(t, 0, 0); c.restore(); }); for (let i = 0; i < 60; i++) { c.save(); c.rotate(i * Math.PI / 30); c.fillRect(-w * 0.004, -w * 0.43, w * 0.008, i % 5 ? w * 0.02 : w * 0.045); c.restore(); } },
  timetable(c, w, h, t, { fit }) { c.fillStyle = '#f4f1e6'; c.fillRect(0, 0, w, h); c.fillStyle = '#1c5fb8'; c.fillRect(0, 0, w, h * 0.16); c.fillStyle = '#fff'; fit(t || 'Расписание', h * 0.085, h * 0.1); c.fillStyle = '#333'; for (let i = 0; i < 9; i++) { const y = h * (0.21 + i * 0.085); c.fillRect(w * 0.07, y, w * 0.13, h * 0.035); for (let k = 0; k < 5; k++) { c.globalAlpha = 0.55; c.fillRect(w * (0.28 + k * 0.13), y + h * 0.006, w * 0.09, h * 0.022); c.globalAlpha = 1; } } },
  townmap(c, w, h, t, { fit }) { c.fillStyle = '#dfeec4'; c.fillRect(0, 0, w, h); c.strokeStyle = '#5fb3d6'; c.lineWidth = w * 0.08; c.beginPath(); c.moveTo(w * 0.1, h); c.bezierCurveTo(w * 0.3, h * 0.6, w * 0.1, h * 0.4, w * 0.5, 0); c.stroke(); c.strokeStyle = '#efe0b8'; c.lineWidth = w * 0.035; c.beginPath(); c.moveTo(0, h * 0.62); c.lineTo(w, h * 0.45); c.moveTo(w * 0.62, 0); c.lineTo(w * 0.7, h); c.stroke(); for (let i = 0; i < 16; i++) { c.fillStyle = ['#c9513c', '#4a6da0', '#d99a3f'][i % 3]; c.fillRect(w * (0.36 + ((i * 37) % 60) / 100), h * (0.16 + ((i * 53) % 74) / 100), w * 0.05, w * 0.04); } c.fillStyle = '#c9402f'; circ(c, w * 0.6, h * 0.5, w * 0.03); c.fill(); c.fillStyle = 'rgba(60,40,25,.92)'; c.fillRect(0, 0, w, h * 0.13); c.fillStyle = '#ffe9c0'; fit(t || 'План городка', h * 0.07, h * 0.085); },
  poster(c, w, h, t, { bg, fg, fit }) { c.fillStyle = bg; c.fillRect(0, 0, w, h); c.fillStyle = fg; const L = t.split('\n'); fit(L[0], h * 0.16, h * 0.17); c.globalAlpha = 0.5; for (let i = 0; i < 4; i++) c.fillRect(w * 0.12, h * (0.7 + i * 0.065), w * (0.76 - (i % 3) * 0.14), h * 0.022); c.globalAlpha = 1; if (L[1]) { c.font = `${h * 0.34}px "Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif`; c.fillText(L[1], w / 2, h * 0.46); } },
  chess(c, w, h) { for (let i = 0; i < 64; i++) { c.fillStyle = (i + (i >> 3)) % 2 ? '#6b4327' : '#ead3a6'; c.fillRect(((i % 8) * w) / 8, ((i >> 3) * h) / 8, w / 8 + 1, h / 8 + 1); } },
  board(c, w, h, t, { bg, fg, fit }) { const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, 'rgba(255,235,200,.12)'); g.addColorStop(1, 'rgba(0,0,0,.18)'); c.fillStyle = g; c.fillRect(0, 0, w, h); for (let i = 0; i < 50; i++) { c.fillStyle = `rgba(30,12,0,${0.04 + Math.random() * 0.07})`; c.fillRect(Math.random() * w * 0.4, Math.random() * h, w * (0.3 + Math.random()), 1); } const L = t.split('\n'), lh = (h * 0.84) / L.length; L.forEach((s, i) => { const y = h * 0.09 + lh * (i + 0.52); c.fillStyle = 'rgba(0,0,0,.45)'; fit(s, y + h * 0.018, lh * 0.76, SERIF); c.fillStyle = fg; fit(s, y, lh * 0.76, SERIF); }); },
  chalk(c, w, h, t, { fit }) { c.fillStyle = '#26302b'; c.fillRect(0, 0, w, h); for (let i = 0; i < 30; i++) { c.fillStyle = 'rgba(255,255,255,.025)'; c.fillRect(Math.random() * w, Math.random() * h, w * 0.3, h * 0.05); } const L = t.split('\n'), lh = (h * 0.86) / L.length; L.forEach((s, i) => { c.fillStyle = i ? '#f1efe4' : '#ffd27a'; fit(s, h * 0.07 + lh * (i + 0.5), lh * (i ? 0.62 : 0.74), FONT, i ? 'normal' : 'bold', w * 0.86); }); },
  mags(c, w, h) { const P = ['#d6463a', '#2f7fc2', '#f0b63c', '#4a9a5a', '#8a5bb0', '#e88', '#eee']; for (let r = 0; r < 3; r++) for (let i = 0; i < 6; i++) { const x = (i + 0.08) * w / 6, y = (r + 0.1) * h / 3, ww = w / 6 * 0.84, hh = h / 3 * 0.84; c.fillStyle = P[(i * 3 + r * 5) % 7]; c.fillRect(x, y, ww, hh); c.fillStyle = 'rgba(255,255,255,.85)'; c.fillRect(x + ww * 0.1, y + hh * 0.07, ww * 0.8, hh * 0.14); c.fillStyle = 'rgba(0,0,0,.3)'; circ(c, x + ww / 2, y + hh * 0.55, ww * 0.26); c.fill(); } },
  plate(c, w, h, t, { fit }) { c.fillStyle = '#fafafa'; c.fillRect(0, 0, w, h); c.strokeStyle = '#111'; c.lineWidth = h * 0.06; c.strokeRect(h * 0.05, h * 0.05, w - h * 0.1, h * 0.9); c.fillStyle = '#111'; fit(t, h * 0.54, h * 0.74); },
  sale(c, w, h, t, { fit }) { const [a, b, d] = t.split('\n'); c.fillStyle = '#fbf3df'; c.fillRect(0, 0, w, h); c.fillStyle = '#c23b2c'; c.fillRect(0, 0, w, h * 0.42); c.strokeStyle = '#7c2219'; c.lineWidth = h * 0.03; c.strokeRect(h * 0.03, h * 0.03, w - h * 0.06, h * 0.94); c.fillStyle = '#fff6e0'; fit(a, h * 0.235, h * 0.27, FONT, 'bold', w * 0.84); c.fillStyle = '#33241a'; if (b) fit(b, h * (d ? 0.58 : 0.7), h * 0.21); if (d) fit(d, h * 0.81, h * 0.15, FONT, '600'); },
  transit(c, w, h, t, { bg }) { c.fillStyle = bg; c.fillRect(0, 0, w, h); c.strokeStyle = c.fillStyle = '#fff'; c.lineWidth = w * 0.055; const tr = t === 'trolley'; c.fillRect(w * 0.27, h * 0.26, w * 0.46, h * 0.5); c.fillStyle = bg; c.fillRect(w * 0.33, h * 0.33, w * 0.34, h * 0.2); for (const x of [0.36, 0.64]) { circ(c, w * x, h * 0.65, w * 0.035); c.fill(); } c.beginPath(); if (t === 'tram') { c.moveTo(w * 0.36, h * 0.12); c.lineTo(w * 0.64, h * 0.12); c.moveTo(w * 0.42, h * 0.12); c.lineTo(w * 0.5, h * 0.25); c.lineTo(w * 0.58, h * 0.12); c.moveTo(w * 0.2, h * 0.87); c.lineTo(w * 0.8, h * 0.87); } else if (tr) { c.moveTo(w * 0.44, h * 0.26); c.lineTo(w * 0.62, h * 0.08); c.moveTo(w * 0.56, h * 0.26); c.lineTo(w * 0.74, h * 0.08); } c.stroke(); if (t !== 'tram') { c.fillStyle = '#fff'; for (const x of [0.3, 0.6]) c.fillRect(w * x, h * 0.76, w * 0.1, h * 0.1); } },
  metro(c, w, h, t, { bg, fit }) { c.fillStyle = '#fff'; c.fillRect(0, 0, w, h); c.fillStyle = bg; circ(c, w / 2, h / 2, w * 0.47); c.fill(); c.fillStyle = '#fff'; c.beginPath(); for (const [x, y] of [[0.17, 0.72], [0.36, 0.25], [0.5, 0.52], [0.64, 0.25], [0.83, 0.72], [0.68, 0.72], [0.61, 0.52], [0.5, 0.74], [0.39, 0.52], [0.32, 0.72]]) c.lineTo(w * x, h * y); c.fill(); },
  metromap(c, w, h) { c.fillStyle = '#f7f5ee'; c.fillRect(0, 0, w, h); c.lineWidth = w * 0.035; c.lineJoin = 'round'; for (const [col, P] of [['#c8402f', [[0.08, 0.8], [0.3, 0.6], [0.5, 0.6], [0.92, 0.85]]], ['#2f6fb0', [[0.42, 0.66], [0.5, 0.42], [0.72, 0.3], [0.92, 0.12]]], ['#3f8f4f', [[0.6, 0.72], [0.52, 0.36], [0.3, 0.2], [0.12, 0.12]]]]) { c.strokeStyle = col; c.beginPath(); for (const [x, y] of P) c.lineTo(w * x, h * y); c.stroke(); for (const [x, y] of P) { c.fillStyle = '#fff'; circ(c, w * x, h * y, w * 0.026); c.fill(); c.lineWidth = w * 0.012; c.stroke(); c.lineWidth = w * 0.035; } } },
  /** City silhouette at dusk: towers in steps, domes, trees; first line big, the rest small. */
  skyline(c, w, h, t, { fit }) {
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#2f6ea8'); g.addColorStop(0.6, '#8fc0dc'); g.addColorStop(1, '#ffe0ad'); c.fillStyle = g; c.fillRect(0, 0, w, h); c.fillStyle = '#fff3cf'; circ(c, w * 0.78, h * 0.5, h * 0.09); c.fill();
    const b = (x, y, ww, col) => { c.fillStyle = col; c.fillRect(w * x, h * y, w * ww, h * (1 - y)); }; for (const [x, y, q] of [[0, 0.72, 0.1], [0.08, 0.66, 0.08], [0.8, 0.7, 0.1], [0.9, 0.64, 0.1]]) b(x, y, q, '#7fa3bd'); for (const [x, y, q] of [[0.2, 0.62, 0.07], [0.27, 0.52, 0.08], [0.35, 0.6, 0.06], [0.41, 0.46, 0.09], [0.5, 0.58, 0.07], [0.57, 0.5, 0.08], [0.65, 0.63, 0.08]]) b(x, y, q, '#46688a'); c.fillStyle = 'rgba(255,226,160,.85)'; for (let i = 0; i < 70; i++) { const x = 0.21 + ((i * 37) % 51) / 100, y = 0.65 + ((i * 53) % 24) / 100; c.fillRect(w * x, h * y, w * 0.008, h * 0.014); }
    c.fillStyle = '#3f7a55'; for (let i = 0; i < 12; i++) { circ(c, w * (i / 11), h * (0.965 + (i % 3) * 0.012), h * 0.075); c.fill(); }
  },
  city(c, w, h, t, o) { const L = t.split('\n'); STYLES.skyline(c, w, h, t, o); c.fillStyle = 'rgba(20,52,88,.35)'; c.fillRect(0, 0, w, h * 0.4); c.fillStyle = '#fff'; o.fit(L[0], h * (L[1] ? 0.15 : 0.2), Math.min(h * 0.19, w * 0.15)); if (L[1]) { c.fillStyle = '#ffe9b8'; o.fit(L[1], h * 0.31, Math.min(h * 0.1, w * 0.085), undefined, '600'); } },
  book(c, w, h, t, { fit }) { c.fillStyle = '#fff'; c.fillRect(0, 0, w, h); c.fillStyle = '#c33'; fit(t, h * 0.5, h * 0.7); },
};

const HEAD_V = `attribute vec4 aMat; attribute vec4 aFx; varying vec4 vMat; varying vec4 vFx; varying vec2 vDt;\n`;
function patch(sh, clear, atlas) {
  sh.uniforms.gNight = G.night; sh.uniforms.gLamps = G.lamps; sh.uniforms.tDetail = { value: detail() }; sh.uniforms.tSign = { value: atlas.tex }; sh.uniforms.kSign = atlas.kV;
  let v = sh.vertexShader;
  if (!v.includes('USE_BATCHING\n          wzP')) v = v.replace('#ifdef USE_INSTANCING\n          wzP', '#ifdef USE_BATCHING\n          wzP = batchingMatrix * wzP; wzN = mat3(batchingMatrix) * wzN;\n        #endif\n        #ifdef USE_INSTANCING\n          wzP');
  v = v.replace('#include <common>', '#include <common>\n' + HEAD_V)
    // paint mask: the batch colour only tints painted vertices
    .replace('#include <color_vertex>', `#include <color_vertex>
      vMat = aMat; vFx = aFx; vDt = uv;
      #ifdef USE_BATCHING_COLOR
        #ifdef USE_COLOR_ALPHA
          vColor = vec4(color.xyz * color.xyz * ${COLOR_MAX.toFixed(2)}, 1.0); // packed by Batch
        #else
          vColor.xyz = color.xyz;
        #endif
        if (aFx.x > 0.5) vColor.xyz *= batchingColor.xyz;
      #endif`)
    .replace('#include <project_vertex>', `if (aFx.y > 0.004) {
        float pw = aFx.y, pa = pw * (0.3 + 0.9 * gWind) * 0.34;
        float ph = dot(wzP.xz, gWindDir) * 3.4 + wzP.y * 1.3 - gTime * (2.6 + 4.2 * gWind);
        vec2 pd = pw < 0.35 ? gWindDir : vec2(-gWindDir.y, gWindDir.x);
        vec3 po = vec3(pd.x, 0.0, pd.y) * ((sin(ph) + 0.35 * sin(ph * 2.3 + 1.0)) * pa) + vec3(0.0, cos(ph * 1.4) * pa * 0.25, 0.0);
        #ifdef USE_BATCHING
          po = po * mat3(batchingMatrix);
        #endif
        transformed += po * mat3(modelMatrix);
      }
      #include <project_vertex>`);
  sh.vertexShader = v;
  let f = sh.fragmentShader;
  f = f.replace('#include <common>', `#include <common>
    varying vec4 vMat; varying vec4 vFx; varying vec2 vDt; uniform float gNight, gLamps; uniform sampler2D tDetail, tSign; uniform float kSign; vec3 pBase; float pH;`);
  if (!f.includes('uniform float gTime')) f = f.replace('#include <common>', '#include <common>\nuniform float gTime;');
  if (!clear) f = f.replace('diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93', 'if (vFx.w > 0.5) wzS = 0.0; // bare\n        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93');
  if (clear) {
    f = f.replace('#include <color_fragment>', `#include <color_fragment>
      float pW = vFx.w, pSp = 0.0; vec3 pV = normalize(vViewPosition);
      float pF = pow(1.0 - abs(dot(normalize(vNormal), pV)), 3.0);
      if (pW < 0.1) diffuseColor.a = mix(0.26, 0.72, pF);
      else if (pW < 0.45) { // basin surface
        vec2 q = vDt; float t = gTime;
        float rr = length(q); float wv = sin(rr * 13.0 - t * 5.0) * 0.5 + wzNoise(q * 5.0 + t * 0.9) + wzNoise(q * 11.0 - t * 1.3) * 0.6 - 0.8;
        pSp = smoothstep(0.62, 1.15, wv); diffuseColor.rgb = mix(diffuseColor.rgb * 0.78, vec3(0.86, 0.97, 1.0), pSp * 0.75 + 0.12 * wv * 0.5); diffuseColor.a = 0.88;
      } else { // falling sheet, v = metres down, u = metres around
        float t = gTime; float a1 = wzNoise(vec2(vDt.x * 16.0, vDt.y * 2.2 - t * 5.0)), a2 = wzNoise(vec2(vDt.x * 38.0 + 7.0, vDt.y * 3.5 - t * 7.5));
        pSp = smoothstep(0.42, 0.95, a1 * 0.62 + a2 * 0.5); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), pSp * 0.85); diffuseColor.a = mix(0.16, 0.9, smoothstep(0.25, 0.85, a1 * 0.6 + a2 * 0.5));
      }
      pBase = diffuseColor.rgb; float wzS0 = 0.0;`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = vMat.x;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        if (pW > 0.1) { totalEmissiveRadiance += mix(vec3(0.02, 0.10, 0.15), vec3(0.05, 0.20, 0.40) * 0.7, gNight) * (0.45 + 0.9 * pSp); }
        else totalEmissiveRadiance += pBase * vMat.z * mix(gLamps, 1.0, vFx.z) * 3.0;`);
  } else {
    f = f.replace('#include <color_fragment>', `#include <color_fragment>
      float pD = floor(vMat.w * 7.97 + 0.5); pH = 0.5;
      if (pD > 4.5) diffuseColor.rgb *= texture2D(tSign, vec2(vDt.x, 1.0 - vDt.y * kSign)).rgb;
      else if (pD > 3.5) { pH = texture2D(tDetail, vDt * 0.9).a; diffuseColor.rgb *= 0.86 + 0.28 * pH; }
      else if (pD > 2.5) { pH = texture2D(tDetail, vDt * 3.0).b; diffuseColor.rgb *= 0.8 + 0.4 * pH; }
      else if (pD > 1.5) { pH = texture2D(tDetail, vDt * 0.8).g; diffuseColor.rgb *= 0.62 + 0.76 * pH; }
      else if (pD > 0.5) { pH = texture2D(tDetail, vDt * vec2(0.45, 1.5)).r; diffuseColor.rgb *= 0.52 + 0.96 * pH; }
      pBase = diffuseColor.rgb;`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(vMat.x + (pH - 0.5) * 0.25, 0.06, 1.0);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = vMat.y * (1.0 - clamp(wzS, 0.0, 1.0));')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        { float pz = length(vViewPosition); if (pD > 0.5 && pD < 4.5 && pz < 22.0) {
            vec3 sx = dFdx(vViewPosition), sy = dFdy(vViewPosition); vec3 r1 = cross(sy, normal), r2 = cross(normal, sx); float dt = dot(sx, r1);
            vec2 dh = vec2(dFdx(pH), dFdy(pH)) * 0.012 * (1.0 - pz / 22.0) * (pD < 1.5 ? 1.0 : pD < 2.5 ? 1.6 : 0.6);
            if (abs(dt) > 1e-9) normal = normalize(abs(dt) * normal - sign(dt) * (dh.x * r1 + dh.y * r2)); } }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += pBase * vMat.z * mix(gLamps, 1.0, vFx.z) * 4.0;`);
  }
  sh.fragmentShader = f;
}

export function makeMaterials(atlas) {
  const solid = weatherize(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1 }), { snow: 1, wet: 0.9, extra: (s) => patch(s, false, atlas), extraKey: 'props-solid' });
  const clear = weatherize(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, transparent: true, depthWrite: false, side: THREE.DoubleSide }), { snow: 0.15, wet: 0, extra: (s) => patch(s, true, atlas), extraKey: 'props-clear' });
  solid.name = 'props-solid'; clear.name = 'props-clear';
  return { solid, clear };
}

let shared;
/** One material pair and one atlas for the whole page (props, vehicles, pickups). */
export function sharedMaterials(size = 2048) { if (!shared) { const atlas = new SignAtlas(size); shared = { atlas, ...makeMaterials(atlas) }; } return shared; }
