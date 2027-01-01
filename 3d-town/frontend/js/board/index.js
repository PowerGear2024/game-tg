/**
 * What the town hall shows in the world (CONTRACT §11): the governor's paper on the notice board, signs on free plots,
 * fences, materials and scaffolding around building sites. The house itself grows in js/buildings.
 *   setBoard({title,text,by,at}) · setBuildingState({id,state,progress,present,stage,label,spot,paint})
 */
import * as THREE from 'three';
import { G, weatherize, mergeColored, terrainHeight } from '../lib/shared.js';
import { bounds, plotParts, siteParts, paintParts, FENCE } from './site.js';

const SHEET = { w: 1.24, h: 0.72, y: 1.115, z: 0.052 };        // free field of notice_board_out, in front of its posters
const HEAD = { w: 0.92, h: 0.135, y: 1.555, z: 0.027 };          // name plate of the board, follows the title of its owner
const CW = 512, CH = 288, COLS = 4, ROWS = 6;                  // sign atlas: 24 signs
const FONT = '"Trebuchet MS", "Segoe UI", Roboto, "Noto Sans", sans-serif';

const lines = (g, text, width) => {
  const out = [];
  for (const par of String(text).split('\n')) {
    let cur = '';
    for (let word of par.split(' ')) {
      while (g.measureText(word).width > width) {               // one endless word
        const all = [...word]; let n = all.length; while (n > 1 && g.measureText(all.slice(0, n).join('')).width > width) n--;
        if (cur) { out.push(cur); cur = ''; } out.push(all.slice(0, n).join('')); word = all.slice(n).join('');
      }
      const next = cur ? `${cur} ${word}` : word;
      if (g.measureText(next).width > width && cur) { out.push(cur); cur = word; } else cur = next;
    }
    out.push(cur);
  }
  return out;
};
const fit = (g, text, weight, max, min, width, height, lead) => {
  // measured once at the largest size and scaled: every new font size costs the phone 20-50 ms
  g.font = `${weight} ${max}px ${FONT}`; const wide = new Map(); let k = 1; const M = { measureText: (t) => { let w = wide.get(t); if (w === undefined) wide.set(t, (w = g.measureText(t).width)); return { width: w * k }; } };
  for (let s = max; ; s -= 2) { k = s / max; const L = lines(M, text, width); if (L.length * s * lead <= height || s <= min) { g.font = `${weight} ${s}px ${FONT}`; return { s, L: L.slice(0, Math.max(1, Math.floor(height / (s * lead)))) }; } }
};

export class Board {
  constructor(ctx) {
    this.ctx = ctx; this.group = new THREE.Group(); this.group.name = 'board'; this.quality = ctx.quality || 'medium';
    this.by = new Map((ctx.world.buildings || []).map((b) => [b.id, b])); this.st = new Map(); this.sites = new Map(); this.dirty = new Set(); this.cells = new Map(); this.solid = new Set(); this.news = null;
    this.mat = weatherize(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86 }), { snow: 0.9 });
    this.lamp = new THREE.MeshStandardMaterial({ color: '#ffb23d', emissive: '#ff9a1f', emissiveIntensity: 0, roughness: 0.4 });
    const c = (this.atlas = document.createElement('canvas')); c.width = CW * COLS; c.height = CH * ROWS;
    this.signTex = this._tex(c); this.signMat = weatherize(new THREE.MeshStandardMaterial({ map: this.signTex, roughness: 0.75 }), { snow: 0 });
    this._sheet();
  }
  _tex(canvas) { const t = new THREE.CanvasTexture(canvas); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = Math.min(8, this.ctx.renderer?.capabilities.getMaxAnisotropy() || 4); return t; }

  // ── notice board ──
  _sheet() {
    const p = (this.ctx.world.props || []).find((q) => q.id === 'board_hall'); if (!p) return;
    const c = (this.paper = document.createElement('canvas')), k = this.quality === 'low' ? 1024 : 1536; c.width = k; c.height = Math.round(k * SHEET.h / SHEET.w);
    this.paperTex = this._tex(c); this.paperMat = weatherize(new THREE.MeshStandardMaterial({ map: this.paperTex, emissiveMap: this.paperTex, emissive: '#ffffff', emissiveIntensity: 0, roughness: 0.92 }), { snow: 0, wet: 0.35 });
    const g = new THREE.PlaneGeometry(SHEET.w, SHEET.h, 12, 6), a = g.attributes.position;       // the corners lift a little
    for (let i = 0; i < a.count; i++) { const x = Math.abs(a.getX(i)) / (SHEET.w / 2), y = a.getY(i) / (SHEET.h / 2); a.setZ(i, 0.018 * x ** 6 * Math.max(0, -y) ** 3); }
    g.computeVertexNormals();
    const o = (this.sheet = new THREE.Group()), m = new THREE.Mesh(g, this.paperMat); m.receiveShadow = true;
    const pins = mergeColored([-1, 1].flatMap((s) => [1, -0.86].map((v) => new THREE.SphereGeometry(0.016, 10, 8).translate(s * (SHEET.w / 2 - 0.035), v * (SHEET.h / 2 - 0.035), 0.01)))); this.pinMat = new THREE.MeshStandardMaterial({ color: '#c9372a', roughness: 0.35 });
    o.add(m, new THREE.Mesh(pins, this.pinMat)); const r = p.rotY || 0; o.position.set(p.x + Math.sin(r) * SHEET.z, (p.y || 0) + terrainHeight(this.ctx.world, p.x, p.z) + SHEET.y, p.z + Math.cos(r) * SHEET.z); o.rotation.y = r; o.visible = false;
    this.group.add(o);
    const n = document.createElement('canvas'); n.width = 1024; n.height = 150; this.headTex = this._tex(n); this.headMat = weatherize(new THREE.MeshStandardMaterial({ map: this.headTex, roughness: 0.8 }), { snow: 0 });
    const plate = (this.plate = new THREE.Mesh(new THREE.PlaneGeometry(HEAD.w, HEAD.h), this.headMat)); plate.receiveShadow = true; plate.position.set(p.x + Math.sin(r) * HEAD.z, o.position.y - SHEET.y + HEAD.y, p.z + Math.cos(r) * HEAD.z); plate.rotation.y = r; plate.visible = false; this.group.add(plate);
  }
  _head(text) {
    if (!this.plate || this.plate.userData.text === text) return; this.plate.userData.text = text; const c = this.headTex.image, g = c.getContext('2d'); g.fillStyle = '#7d5130'; g.fillRect(0, 0, c.width, c.height);
    g.strokeStyle = 'rgba(40,20,8,.35)'; g.lineWidth = 3; for (const y of [52, 101]) { g.beginPath(); g.moveTo(0, y); g.lineTo(c.width, y); g.stroke(); }
    const t = fit(g, text, 800, 92, 40, c.width - 60, 110, 1.05); g.fillStyle = '#ffe9bd'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t.L[0], c.width / 2, c.height / 2 + 4); this.headTex.needsUpdate = true; this.plate.visible = true;
  }
  setBoard(m) { if (m?.head) this._head(m.head); this.news = m; if (!this.sheet) return; this.sheet.visible = Boolean(m?.title); if (m?.title) this._write(m); }
  _write(m) {
    const c = this.paper, g = c.getContext('2d'), W = c.width, H = c.height, u = W / 1536, pad = 92 * u;
    g.fillStyle = '#fffaf0'; g.fillRect(0, 0, W, H); const sh = g.createLinearGradient(0, 0, 0, H); sh.addColorStop(0, 'rgba(214,190,140,0)'); sh.addColorStop(1, 'rgba(214,190,140,.22)'); g.fillStyle = sh; g.fillRect(0, 0, W, H);
    g.strokeStyle = '#c9472f'; g.lineWidth = 7 * u; g.strokeRect(26 * u, 26 * u, W - 52 * u, H - 52 * u); g.strokeStyle = '#d8a032'; g.lineWidth = 2.5 * u; g.strokeRect(40 * u, 40 * u, W - 80 * u, H - 80 * u);
    g.textBaseline = 'alphabetic'; g.fillStyle = '#7a2a18'; g.textAlign = 'center';
    const t = fit(g, m.title, 800, Math.round(104 * u), Math.round(54 * u), W - pad * 2, 220 * u, 1.12); let y = 66 * u; for (const l of t.L) { y += t.s * 1.08; g.fillText(l, W / 2, y); }
    y += 30 * u; g.fillStyle = '#d8a032'; g.fillRect(W / 2 - 120 * u, y, 240 * u, 5 * u); y += 26 * u;
    const foot = H - 72 * u, room = foot - 50 * u - y; g.fillStyle = '#33200f'; g.textAlign = 'left'; const b = fit(g, m.text || '', 600, Math.round(66 * u), Math.round(24 * u), W - pad * 2, room, 1.3), h = b.L.length * b.s * 1.3; y += Math.max(0, (room - h) * 0.4);
    const wide = Math.max(...b.L.map((l) => g.measureText(l).width)), x = b.L.length <= 3 ? (W - wide) / 2 : pad; for (const l of b.L) { y += b.s * 1.3; g.fillText(l, x, y - b.s * 0.28); }
    g.font = `600 ${Math.round(42 * u)}px ${FONT}`; g.fillStyle = '#75543a'; g.fillText(m.by || '', pad, foot, W * 0.55); g.textAlign = 'right'; if (m.at) g.fillText(new Date(m.at * 1000).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' }), W - pad, foot);
    this.paperTex.needsUpdate = true;
  }

  // ── plots and sites ──
  setBuildingState(m) {
    const b = this.by.get(m.id); if (!b) return; const was = this.st.get(m.id); this.st.set(m.id, m);
    const paint = m.state === 'built' && m.paint != null, mode = m.state === 'plot' ? 'plot' : paint ? 'paint' : m.state === 'built' ? '' : m.present && m.state === 'demolition' ? 'leave' : m.state;
    const prog = Math.round((m.progress || 0) * 20) / 20, key = `${mode}|${m.stage || ''}|${mode === 'construction' || mode === 'demolition' ? prog : ''}|${m.spot ? 1 : 0}|${m.sold ? 1 : 0}`;
    this._solid(b, mode === 'construction' || mode === 'demolition');
    if (was?.key === key && this.sites.has(m.id)) { m.key = key; m.mode = mode; return; }
    m.key = key; m.mode = mode; this.dirty.add(m.id);
  }
  /** Another house stands on this lot now: fence and sign get its size. Call setBuildingState afterwards. */
  reshape(id) {
    const ph = this.ctx.physics, key = `site:${id}`, b = this.by.get(id), m = this.st.get(id); if (!b) return; const on = this.solid.has(id);
    if (ph?._parts) { ph.setBuilding(key, false); ph._parts.delete(key); ph.absent.delete(key); } this.solid.delete(id); if (on) this._solid(b, true);
    if (m) { m.key = ''; this.dirty.add(id); }
  }
  /** Same solid box as Mayor._fence on the server, so the prediction does not walk into the site. */
  _solid(b, on) {
    const ph = this.ctx.physics, key = `site:${b.id}`; if (!ph?._addCollider || this.solid.has(b.id) === on) return;
    try {
      if (!on) { this.solid.delete(b.id); ph.setBuilding(key, false); return; } this.solid.add(b.id); if (ph.setBuilding(key, true)) return;
      const [x0, z0, x1, z1] = bounds(b); ph._addCollider({ t: 'b', x: (x0 + x1) / 2, z: (z0 + z1) / 2, hw: (x1 - x0) / 2 + FENCE, hd: (z1 - z0) / 2 + FENCE, rotY: 0, y0: -0.5, y1: 1.6 }, b.x, b.z, Math.cos(b.rotY), Math.sin(b.rotY), b.rotY, key);
    } catch (e) { console.warn('board: site fence', e.message); }
  }
  _cell(id) { if (!this.cells.has(id)) { const used = new Set(this.cells.values()); let i = 0; while (used.has(i)) i++; if (i >= COLS * ROWS) return -1; this.cells.set(id, i); } return this.cells.get(id); }
  _drop(id) { const s = this.sites.get(id); if (!s) return; this.group.remove(s); s.traverse((o) => o.geometry?.dispose()); this.sites.delete(id); }
  _build(id) {
    this._drop(id); const b = this.by.get(id), m = this.st.get(id); if (!m?.mode) { this.cells.delete(id); return; }
    const P = m.mode === 'plot' ? plotParts(b, m) : m.mode === 'paint' ? paintParts(b, m) : siteParts(b, m, this.quality), g = new THREE.Group(); g.position.set(b.x, terrainHeight(this.ctx.world, b.x, b.z), b.z); g.rotation.y = b.rotY; g.matrixAutoUpdate = false; g.updateMatrix();
    const mesh = new THREE.Mesh(mergeColored(P.solid), this.mat); mesh.castShadow = mesh.receiveShadow = true; g.add(mesh);
    if (P.flowers) { const f = new THREE.Mesh(mergeColored(P.flowers), this.mat); f.visible = this._bloom(); g.userData.flowers = f; g.add(f); }
    if (P.lamps.length) g.add(new THREE.Mesh(mergeColored(P.lamps), this.lamp));
    const i = this._cell(id); if (P.sign && i >= 0) { const q = new THREE.PlaneGeometry(P.sign.w, P.sign.h), uv = q.attributes.uv; for (let k = 0; k < uv.count; k++) uv.setXY(k, ((i % COLS) + 0.008 + uv.getX(k) * 0.984) / COLS, 1 - (Math.floor(i / COLS) + 0.012 + (1 - uv.getY(k)) * 0.976) / ROWS);
      const s = new THREE.Mesh(q.applyMatrix4(P.sign.at), this.signMat); s.receiveShadow = true; g.add(s); this._sign(i, m, b); }
    this.group.add(g); this.sites.set(id, g);
  }
  _sign(i, m, b) {
    const g = this.atlas.getContext('2d'), X = (i % COLS) * CW, Y = Math.floor(i / COLS) * CH, plot = m.mode === 'plot', down = m.mode === 'demolition' || m.mode === 'leave', C = plot ? ['#3f7a45', '#fff6dc', '#ffd977'] : m.mode === 'paint' ? ['#2f6f8f', '#ffffff', '#ffe08a'] : down ? ['#b5382c', '#fff6dc', '#ffe08a'] : ['#f2b630', '#2a1a0c', '#7a2a18'];
    g.save(); g.beginPath(); g.rect(X, Y, CW, CH); g.clip(); g.translate(X, Y); g.fillStyle = C[0]; g.fillRect(0, 0, CW, CH); g.globalAlpha = 0.09; g.fillStyle = '#000'; for (let y = 47; y < CH; y += 48) g.fillRect(0, y, CW, 2); g.globalAlpha = 1;
    g.strokeStyle = C[1]; g.lineWidth = 5; g.strokeRect(12, 12, CW - 24, CH - 24); g.textAlign = 'center'; g.textBaseline = 'middle';
    const T = plot ? (m.sold ? ['Участок продан', b.address || '', 'Здесь будет новый дом'] : ['Участок свободен', b.address || '', 'Спросите в ратуше']) : m.mode === 'paint' ? ['Осторожно, краска', b.address || '', 'Красим фасад'] : down ? ['Идёт снос', b.address || '', m.label || ''] : ['Идёт стройка', b.address || '', m.label || ''];
    let s = 62; do { g.font = `800 ${s}px ${FONT}`; s -= 2; } while (g.measureText(T[0]).width > CW - 60); g.fillStyle = C[1]; g.fillText(T[0], CW / 2, 84);
    g.font = `700 34px ${FONT}`; g.fillText(T[1], CW / 2, 152, CW - 50);
    if (m.mode === 'construction' || m.mode === 'demolition') { g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(56, 184, CW - 112, 16); g.fillStyle = C[1]; g.fillRect(56, 184, (CW - 112) * (m.progress || 0), 16); }
    else { g.fillStyle = C[2]; g.fillRect(CW / 2 - 60, 190, 120, 4); }
    g.font = `600 30px ${FONT}`; g.fillStyle = plot ? C[2] : C[1]; g.fillText(T[2], CW / 2, 238, CW - 50); g.restore(); this.signTex.needsUpdate = true;
  }

  /** Nothing blooms in the snow. */
  _bloom() { return G.winter.value < 0.3 && G.snow.value < 0.15; }
  update() {
    const bloom = this._bloom(); if (bloom !== this.bloom) { this.bloom = bloom; for (const s of this.sites.values()) if (s.userData.flowers) s.userData.flowers.visible = bloom; }
    if (this.dirty.size) { const id = this.dirty.values().next().value; this.dirty.delete(id); this._build(id); }     // one a frame
    const l = G.lamps.value; this.lamp.emissiveIntensity = 2.4 * l; if (this.paperMat) this.paperMat.emissiveIntensity = 0.32 * l;
  }
  flush() { while (this.dirty.size) this.update(); }
  setQuality(q) { if (q === this.quality) return; this.quality = q; for (const id of this.sites.keys()) this.dirty.add(id); }
  dispose() { for (const id of [...this.sites.keys()]) this._drop(id); this.group.traverse((o) => o.geometry?.dispose()); for (const k of ['mat', 'lamp', 'signMat', 'signTex', 'paperMat', 'paperTex', 'pinMat']) this[k]?.dispose(); this.group.removeFromParent(); }
}
