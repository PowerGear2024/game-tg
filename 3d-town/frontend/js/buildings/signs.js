/** Painted text: one canvas atlas with house numbers, name plates and shop signs; quads are part of the house mesh (flag TEXT). */
import * as THREE from 'three';
import { L, SCALE } from './textures.js';
import { shade, mixc } from './facade.js';
import { enter } from './plan.js';
import { localizeKharkiv } from '../ui/citymap-kharkiv.js';

export const TEXT = 32;
const SERIF = '"Georgia","Times New Roman",serif', SANS = '"Trebuchet MS","Segoe UI",sans-serif';

export class Signs {
  constructor(low, renderer, size = 2048) {
    this.W = this.H = size; this.renderer = renderer; this.free = new Map(); this.dirty = [];
    this.k = low ? 0.5 : 1; this.canvas = document.createElement('canvas'); this.canvas.width = size * this.k; this.canvas.height = size * this.k; this.g = this.canvas.getContext('2d', { willReadFrequently: true }); this.g.scale(this.k, this.k); this.x = 4; this.y = 4; this.row = 0; this.plates = new Map(); this.cache = new Map();
    this.texture = new THREE.CanvasTexture(this.canvas); this.texture.colorSpace = THREE.SRGBColorSpace; this.texture.anisotropy = 8;
  }
  slot(w, h) { const { W, H } = this, old = this.free.get(w + 'x' + h)?.pop(); if (old) return old; if (this.x + w + 4 > W) { this.x = 4; this.y += this.row + 6; this.row = 0; } const r = { x: this.x, y: this.y, w, h }; this.x += w + 6; this.row = Math.max(this.row, h); if (this.y + h > H) { this.y -= this.row + 6; this.x = W; return this.evict(w, h) || this.warnFull(r, h); } return r; }
  /** Atlas full: take the plate of a house nobody is near (inUse is set by Buildings). */
  evict(w, h) { for (const [k, r] of this.cache) if (r.w === w && r.h === h && (k[0] === 'n' || k[0] === 'p') && !this.inUse?.(k.slice(1))) { this.cache.delete(k); if (k[0] === 'p') { this.plates.delete(k.slice(1)); if (this.shown) delete this.shown[k.slice(1)]; } return r; } return null; }
  warnFull(r, h) { if (!this.warned) console.warn('buildings: sign atlas full'); this.warned = true; r.x = 4; r.y = this.H - h; return r; }
  paint(r, text, { bg, fg, border, font = SERIF, weight = 'bold', size = r.h * 0.6, sub }) {
    const g = this.g; g.save(); g.beginPath(); g.rect(r.x, r.y, r.w, r.h); g.clip(); g.fillStyle = bg; g.fillRect(r.x - 3, r.y - 3, r.w + 6, r.h + 6);
    const n = parseInt(bg.slice(1), 16), dark = ((n >> 16) + (n >> 8 & 255) + (n & 255)) < 380; for (let i = 0; i < 26; i++) { g.fillStyle = dark ? 'rgba(255,230,190,.035)' : 'rgba(80,50,20,.04)'; g.fillRect(r.x, r.y + ((i * 37) % r.h), r.w, 1 + (i % 3)); }
    if (border) { g.strokeStyle = border; g.lineWidth = Math.max(2, r.h * 0.035); const p = r.h * 0.07; g.strokeRect(r.x + p, r.y + p, r.w - p * 2, r.h - p * 2); }
    g.textAlign = 'center'; g.textBaseline = 'middle'; let s = size; const fit = (t, z, f) => { g.font = `${weight} 40px ${f}`; const w = g.measureText(t).width / 40; g.font = `${weight} ${Math.max(9, Math.min(z, Math.floor(r.w * 0.86 / Math.max(0.01, w))))}px ${f}`; }; fit(text, s, font); g.shadowColor = 'rgba(0,0,0,.35)'; g.shadowBlur = 3; g.shadowOffsetY = 1.5; g.fillStyle = fg; g.fillText(text, r.x + r.w / 2, r.y + r.h * (sub ? 0.4 : 0.53)); if (sub) { g.shadowBlur = 0; fit(sub, size * 0.42, SANS); g.fillText(sub, r.x + r.w / 2, r.y + r.h * 0.78); }
    g.restore(); if (this.uploaded()) this.dirty.push(r); else this.texture.needsUpdate = true;
  }
  uploaded() { return !!this.renderer?.properties.get(this.texture).__webglTexture; }
  /** The atlas is 16 MB: a new plate sends only its own rectangle, written directly: renderer.copyTextureToTexture reads GL state back and waits for the whole GPU queue. */
  upload(max = 3) {
    if (!this.primed && this.uploaded()) { this.primed = true; if (!this.dirty.length) this.dirty.push({ x: 4, y: 4, w: 96, h: 72 }); } // the first partial upload makes the driver rebuild the texture: do it while loading
    if (this.dirty.length && !this.uploaded()) { this.dirty.length = 0; this.texture.needsUpdate = true; }
    if (!this.dirty.length) return; const R = this.renderer, gl = R.getContext(), k = this.k, H2 = this.canvas.height; R.state.bindTexture(gl.TEXTURE_2D, R.properties.get(this.texture).__webglTexture, gl.TEXTURE0); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    while (max-- > 0 && this.dirty.length) { const r = this.dirty.shift(), w = Math.round(r.w * k), h = Math.round(r.h * k), x = Math.round(r.x * k), y = Math.round(r.y * k), a = new Uint32Array(this.g.getImageData(x, y, w, h).data.buffer), b = new Uint32Array(w * h); for (let i = 0; i < h; i++) b.set(a.subarray(i * w, i * w + w), (h - 1 - i) * w); gl.texSubImage2D(gl.TEXTURE_2D, 0, x, H2 - y - h, w, h, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(b.buffer)); }
    if (!this.dirty.length) gl.generateMipmap(gl.TEXTURE_2D); // smaller levels once, after the last plate
  }
  /** Number and door plate painted ahead, so that a house appearing nearby has nothing to paint. */
  reserve(b) { if (b.number !== undefined && b.number !== '' && b.number !== null) this.number(b); if (b.access !== 'public') this.namePlate(b); }
  release(b) { for (const k of ['n' + b.id, 'p' + b.id]) { const r = this.cache.get(k); if (!r) continue; this.cache.delete(k); const q = r.w + 'x' + r.h; this.free.has(q) ? this.free.get(q).push(r) : this.free.set(q, [r]); } this.plates.delete(b.id); if (this.shown) delete this.shown[b.id]; }
  number(b) { return this.once('n' + b.id, 96, 72, (q) => this.paint(q, String(b.number), { bg: '#23456b', fg: '#ffffff', border: '#f2ead8', font: SANS, size: 50 })); }
  namePlate(b) { return this.once('p' + b.id, 224, 72, (q) => { this.plates.set(b.id, q); this.plate(b.id, this.names?.[b.id]); }); }
  /** Textured quad in the current frame, facing +z. */
  quad(m, r, x0, y0, x1, y1, z, ao = 1) {
    const f = m.flags, { W, H } = this; m.flags |= TEXT; m.mat(L.PLAIN, '#ffffff'); const [su, sv] = SCALE[L.PLAIN], u0 = r.x / W * su, u1 = (r.x + r.w) / W * su, v1 = (1 - r.y / H) * sv, v0 = (1 - (r.y + r.h) / H) * sv; m.quad([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z], [u0, v0, u1, v1], ao, ao); m.flags = f;
  }
  once(key, w, h, draw) { let r = this.cache.get(key); if (!r) { r = this.slot(w, h); this.cache.set(key, r); draw(r); } return r; }
  /** House number and the owners' plate below it, beside the door. */
  house(m, b, x, y, wide) {
    if (b.number !== undefined && b.number !== '' && b.number !== null) { const r = this.number(b); m.mat(L.PLAIN, '#e9e2d2'); m.box(x - 0.15, y + 0.03, 0, x + 0.15, y + 0.25, 0.018, { skip: 'k' }); this.quad(m, r, x - 0.14, y + 0.04, x + 0.14, y + 0.24, 0.02); }
    if (b.access !== 'public') { const r = this.namePlate(b), yy = wide ? y + 0.13 : y - 0.13, xx = wide ? x - 0.42 : x; m.mat(L.WOOD, '#6d4a2e'); m.box(xx - 0.2, yy - 0.075, 0, xx + 0.2, yy + 0.075, 0.02, { skip: 'k' }); this.quad(m, r, xx - 0.185, yy - 0.06, xx + 0.185, yy + 0.06, 0.0225); }
  }
  plate(id, name) { const r = this.plates.get(id); if (r) this.paint(r, name || 'Вільний', { bg: '#caa25a', fg: '#3a2510', border: '#8d6a2c', size: 34 }); }
  setNames(map) { this.names = { ...this.names, ...map }; for (const id in map) if (this.shown?.[id] !== map[id]) { this.plate(id, map[id]); if (this.plates.has(id)) (this.shown ||= {})[id] = map[id]; } }
  colors(S, st) { const c = st.awning?.color || st.doorColor || '#7a4a2a', n = parseInt(c.slice(1), 16), lum = ((n >> 16) * 0.3 + (n >> 8 & 255) * 0.59 + (n & 255) * 0.11); return { bg: lum > 150 ? shade(c, 0.5) : mixc(c, '#2a1a10', 0.35), fg: '#ffe9b8', border: '#e0b65c' }; }
  /** Framed board flat on the wall plus a hanging sign: {text,w,h} at wall coordinate t, centre height y. */
  shopBoard(m, S, st, t, y, w, h, text, key) {
    const ukText = localizeKharkiv(null, text, 'uk') || text;
    const C = this.colors(S, st), pw = Math.min(1000, Math.round(128 * w / h)), r = this.once('s' + key, Math.max(128, pw), 128, (q) => this.paint(q, ukText, { ...C, size: 84 })); m.mat(S.modern ? L.PLAIN : L.WOOD, S.modern ? '#3f4449' : S.trim, 0.03); m.box(t - w / 2 - 0.06, y - h / 2 - 0.06, 0, t + w / 2 + 0.06, y + h / 2 + 0.06, 0.09, { bevel: 0.02, skip: 'k' }); this.quad(m, r, t - w / 2, y - h / 2, t + w / 2, y + h / 2, 0.0925);
    m.mat(L.PLAIN, '#2f2a28'); const f = m.flags; for (const q of w > 1.8 ? [-0.3, 0.3] : [0]) { m.mat(L.PLAIN, '#2f2a28'); m.tube([t + w * q, y + h / 2 + 0.05, 0.05], [t + w * q, y + h / 2 + 0.2, 0.3], 0.012, 0.012, 4); m.tube([t + w * q, y + h / 2 + 0.23, 0.26], [t + w * q, y + h / 2 + 0.13, 0.36], 0.03, 0.075, 6); m.flags = 8; m.mat(L.PLAIN, '#ffd890'); m.ring(t + w * q, y + h / 2 + 0.128, 0.362, 0, 0.06, 6); m.flags = f; }
  }
  /** Signboard feature. Under an eave the board would vanish in the roof, so it moves to the porch front or to the gutter line. */
  board(m, f, P, n) {
    const { S, b } = P; if (!n) return; const W = n.W, h = f.h || 0.5, text = f.text || b.style.sign || b.name, key = b.id + (f.text || ''); let w = f.w || 2.2, y = f.y, z = 0, t = n.t; const last = W.level === b.levels.length - 1, topAt = (x) => { for (let i = 0; W.top && i + 1 < W.top.length; i++) { const [p, q] = [W.top[i], W.top[i + 1]]; if (x <= q[0]) return p[1] + (q[1] - p[1]) * (x - p[0]) / Math.max(1e-6, q[0] - p[0]); } return W.y1; }, hidden = last && P.roofs.main.vols.length && y + h / 2 > Math.min(topAt(t - w / 2), topAt(t + w / 2)) - 0.25;
    const porch = (b.features || []).find((p) => (p.kind === 'porch' || p.kind === 'veranda') && p.roof && p.roof !== 'none' && Math.abs((p.rotY || 0) - (f.rotY || 0)) < 0.1 && Math.abs((p.x - f.x) * W.dx + (p.z - f.z) * W.dz) < (p.w + w) / 2 - 0.15 && (p.roofY || 2.95) + 0.9 > y && y > 2.4);
    enter(m, W); if (porch) { t = (porch.x - W.ox) * W.dx + (porch.z - W.oz) * W.dz; w = Math.min(w, porch.w + 0.2); const flat = porch.roof === 'flat', y0 = porch.roofY || 2.95; z = (porch.x - W.ox) * W.n[0] + (porch.z - W.oz) * W.n[1] + porch.d / 2 + (flat ? 0.02 : 0.3); y = flat ? y0 + 0.21 + h / 2 : porch.roof === 'shed' ? y0 + 0.02 : y0 + 0.06; m.group = P.groups.add({ type: 'att', level: W.level, W: W.g, y0: y - h, y1: y + h }); }
    else if (hidden) { z = P.roofs.ov + 0.13; y = W.y1 + 0.16; m.group = P.gRoof; } if (z) m.move(0, 0, z); this.shopBoard(m, S, b.style, t, y, w, h, text, key);
    if (z) { m.mat(S.modern ? L.PLAIN : L.WOOD, S.modern ? '#3f4449' : S.trim); m.box(t - w / 2 - 0.06, y - h / 2 - 0.06, -0.03, t + w / 2 + 0.06, y + h / 2 + 0.06, 0, { skip: 'f' }); for (const q of [-0.36, 0.36]) m.box(t + w * q - 0.03, y - 0.03, -0.3, t + w * q + 0.03, y + 0.03, -0.03); } m.pop();
  }
  shop(m, b, W2, o, S, P) { const t = (o.x0 + o.x1) / 2, w = Math.min(3, Math.max(1.6, String(b.style.sign).length * 0.24)); void P; this.shopBoard(m, S, b.style, Math.max(w / 2 + 0.2, Math.min(W2.len - w / 2 - 0.2, t)), 2.92, w, 0.42, b.style.sign, b.id); }
  dispose() { this.texture.dispose(); }
}
