/** Painted town map: mini-map disc and the full, pannable map. Everything is drawn from world.json. */
import { h, icon, btn, clear, round, clamp, store } from './dom.js';
import { KIND, distText } from './data.js';
import { eye } from './labels.js';

const COL = { sea: '#6fb3d4', cliff: '#8d7f73', land: '#8fbe62', land2: '#a9cf76', road: '#e9d5ac', roadEdge: '#b99868', asphalt: '#a5a39e', asphaltE: '#7d7a75', slab: '#e2d8c4', dirt: '#cda977', water: '#5aa6d1', waterE: '#3f83ad', wood: '#a8713e', woodE: '#6b4120', tree: '#4f8a42', tree2: '#6fa854', pine: '#3b7350', ink: '#3a2112' };
const poly = (P, p, close = true) => { p.forEach(([x, z], i) => (i ? P.lineTo(x, z) : P.moveTo(x, z))); if (close) P.closePath(); return P; };
const shade = (hex, k) => { if (!/^#[0-9a-f]{6}$/i.test(hex || '')) return hex || '#c9472f'; const n = parseInt(hex.slice(1), 16), f = (v) => clamp(Math.round(v * k), 0, 255); return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`; };
const footprint = (b) => { const o = b.levels?.[0]?.outline; if (o?.length > 2) return o; const w = (b.w || 9) / 2, d = (b.d || 8) / 2; return [[-w, -d], [w, -d], [w, d], [-w, d]]; };
const rot = (g, b) => { const c = Math.cos(b.rotY || 0), s = Math.sin(b.rotY || 0); g.transform(c, -s, s, c, b.x, b.z); }; // local (x,z) → world, same as toWorld()

class Painter {
  constructor(world) {
    this.w = world; const E = world.edge?.length ? world.edge : [[-60, -60], [60, -60], [60, 60], [-60, 60]], xs = E.map((p) => p[0]), zs = E.map((p) => p[1]);
    this.box = { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
    this.edge = poly(new Path2D(), E);
    this.zones = (world.zones || []).filter((z) => z.poly).map((z) => [{ forest: '#79aa57', farm: '#c7bd6a', park: '#9ccc6c', garden: '#a2cf73', beach: '#efdda8', site: '#cdb68c', playground: '#e8c98a', parking: '#b4b0a8' }[z.type], poly(new Path2D(), z.poly)]).filter((z) => z[0]);
    this.water = (world.water?.bodies || []).map((b) => poly(new Path2D(), b.poly));
    const T = this.trees = { a: new Path2D(), b: new Path2D(), p: new Path2D() };
    for (const t of world.trees || []) { const r = 1.7 * (t.scale || 1), pine = /pine|spruce/.test(t.species), P = pine ? T.p : T.a; P.moveTo(t.x + r, t.z); P.arc(t.x, t.z, r, 0, 7); T.b.moveTo(t.x - r * 0.25 + r * 0.55, t.z - r * 0.3); T.b.arc(t.x - r * 0.25, t.z - r * 0.3, r * 0.55, 0, 7); }
    this.fence = new Path2D(); for (const f of world.fences || []) { this.fence.moveTo(f.ax, f.az); this.fence.lineTo(f.bx, f.bz); }
    this.byId = new Map((world.buildings || []).map((b) => [b.id, b]));
  }
  land(g) {
    const w = this.w; g.lineJoin = g.lineCap = 'round';
    g.save(); g.translate(0.6, 3.2); g.fillStyle = COL.cliff; g.fill(this.edge); g.restore();
    g.strokeStyle = 'rgba(255,255,255,.4)'; g.lineWidth = 3; g.stroke(this.edge); g.fillStyle = COL.land; g.fill(this.edge);
    g.save(); g.clip(this.edge);
    for (const [c, p] of this.zones) { g.fillStyle = c; g.fill(p); }
    for (const hl of w.hills || []) { const r = g.createRadialGradient(hl.x - hl.r * 0.2, hl.z - hl.r * 0.2, 0, hl.x, hl.z, hl.r); r.addColorStop(0, 'rgba(214,232,150,.75)'); r.addColorStop(1, 'rgba(214,232,150,0)'); g.fillStyle = r; g.beginPath(); g.arc(hl.x, hl.z, hl.r, 0, 7); g.fill(); }
    g.fillStyle = COL.water; g.strokeStyle = COL.waterE; g.lineWidth = 1.6; for (const p of this.water) { g.stroke(p); g.fill(p); }
    g.restore();
    const line = (r) => { const p = new Path2D(); poly(p, r.points, r.closed); return p; }, R = (w.roads || []).map((r) => [r, r._mp ||= line(r)]);
    for (const [r, p] of R) { g.strokeStyle = r.surface === 'asphalt' ? COL.asphaltE : COL.roadEdge; g.lineWidth = r.width + 2 * (r.sidewalk || 0) + 1; g.stroke(p); }
    const pl = (w.plazas || []).map((p) => { if (!p._mp) { p._mp = new Path2D(); if (p.shape === 'circle' || !p.poly) p._mp.arc(p.x, p.z, p.r || 8, 0, 7); else poly(p._mp, p.poly); } return p._mp; });
    g.strokeStyle = COL.roadEdge; g.lineWidth = 1.2; for (const p of pl) g.stroke(p);
    for (const [r, p] of R) { if (r.sidewalk) { g.strokeStyle = COL.slab; g.lineWidth = r.width + 2 * r.sidewalk; g.stroke(p); } g.strokeStyle = r.surface === 'asphalt' ? COL.asphalt : r.surface === 'dirt' || r.surface === 'gravel' ? COL.dirt : COL.road; g.lineWidth = r.width; g.stroke(p); }
    g.fillStyle = COL.road; for (const p of pl) g.fill(p);
    g.fillStyle = '#9ccc6c'; g.strokeStyle = COL.roadEdge; g.lineWidth = 0.5; for (const f of w.forbid || []) if (f.poly && String(f.id).startsWith('lm_')) { const p = f._mp ||= poly(new Path2D(), f.poly); g.fill(p); g.stroke(p); } // lawns of a landmark
    for (const b of [...(w.bridges || []), ...(w.piers || [])]) { g.save(); rot(g, b); g.fillStyle = COL.wood; g.strokeStyle = COL.woodE; g.lineWidth = 0.5; g.fillRect(-b.width / 2, -b.length / 2, b.width, b.length); g.beginPath(); for (let z = -b.length / 2 + 1.2; z < b.length / 2; z += 1.2) { g.moveTo(-b.width / 2, z); g.lineTo(b.width / 2, z); } g.globalAlpha = 0.5; g.stroke(); g.globalAlpha = 1; g.strokeRect(-b.width / 2, -b.length / 2, b.width, b.length); g.restore(); }
    g.fillStyle = '#d97fa0'; for (const b of w.beds || []) { g.beginPath(); g.arc(b.x, b.z, Math.max(0.7, (b.r || Math.min(b.w || 1, b.d || 1) / 2)), 0, 7); g.fill(); }
    g.strokeStyle = 'rgba(107,65,32,.55)'; g.lineWidth = 0.35; g.stroke(this.fence);
  }
  /** Trees, beds and fences of the loaded pieces of the big city (world.parts). */
  green(g) {
    for (const p of this.w.parts?.() || []) {
      g.fillStyle = '#d97fa0'; for (const b of p.beds || []) { g.beginPath(); g.arc(b.x, b.z, Math.max(0.7, b.r || Math.min(b.w || 1, b.d || 1) / 2), 0, 7); g.fill(); }
      g.strokeStyle = 'rgba(70,95,45,.6)'; g.lineWidth = 0.5; g.beginPath(); for (const f of p.fences || []) { g.moveTo(f.ax, f.az); g.lineTo(f.bx, f.bz); } g.stroke();
      for (const t of p.trees || []) { const r = 1.7 * (t.scale || 1), pine = /pine|spruce/.test(t.species); g.fillStyle = pine ? COL.pine : COL.tree; g.beginPath(); g.arc(t.x, t.z, r, 0, 7); g.fill(); if (!pine) { g.fillStyle = COL.tree2; g.globalAlpha = 0.75; g.beginPath(); g.arc(t.x - r * 0.25, t.z - r * 0.3, r * 0.55, 0, 7); g.fill(); g.globalAlpha = 1; } }
    }
  }
  /** cut: [x, z, r] = only what lies around this point. */
  roofs(g, homeId, cut = null) {
    for (const b of this.w.buildings || []) {
      if (cut && (Math.abs(b.x - cut[0]) > cut[2] || Math.abs(b.z - cut[1]) > cut[2])) continue;
      const own = b.id === homeId, col = own ? '#ffc53d' : b.style?.roofColor || '#c9472f', o = footprint(b), W = b.w || 9, D = b.d || 8, alongX = (b.style?.roofRidge || (W >= D ? 'x' : 'z')) === 'x';
      g.save(); rot(g, b); const p = poly(new Path2D(), o);
      g.save(); g.translate(0.5, 0.8); g.fillStyle = 'rgba(40,30,20,.28)'; g.fill(p); g.restore();
      g.fillStyle = shade(col, 0.82); g.fill(p); g.save(); g.clip(p); g.fillStyle = shade(col, 1.12); if (alongX) g.fillRect(-W, -D, W * 2, D); else g.fillRect(-W, -D, W, D * 2); g.restore();
      g.strokeStyle = shade(col, 0.45); g.lineWidth = own ? 0.9 : 0.5; g.stroke(p); g.beginPath(); if (alongX) { g.moveTo(-W / 2, 0); g.lineTo(W / 2, 0); } else { g.moveTo(0, -D / 2); g.lineTo(0, D / 2); } g.lineWidth = 0.45; g.stroke(); g.restore();
    }
    g.fillStyle = COL.tree; g.fill(this.trees.a); g.fillStyle = COL.pine; g.fill(this.trees.p); g.fillStyle = COL.tree2; g.globalAlpha = 0.75; g.fill(this.trees.b); g.globalAlpha = 1;
  }
}

const star = (g, x, y, r) => { g.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, q = i % 2 ? r * 0.45 : r; g.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q); } g.closePath(); };
const MK = { // markers in screen pixels
  npc(g, x, y, s = 1) { g.beginPath(); g.arc(x, y, 5 * s, 0, 7); g.fillStyle = '#fff6e0'; g.fill(); g.strokeStyle = '#3a2112'; g.lineWidth = 2; g.stroke(); },
  player(g, x, y, s = 1) { g.beginPath(); g.arc(x, y, 6 * s, 0, 7); g.fillStyle = '#1f8dff'; g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 2.2; g.stroke(); },
  target(g, x, y, s = 1) { g.beginPath(); g.moveTo(x, y); g.bezierCurveTo(x - 4 * s, y - 8 * s, x - 11 * s, y - 11 * s, x - 11 * s, y - 19 * s); g.arc(x, y - 19 * s, 11 * s, Math.PI, 0); g.bezierCurveTo(x + 11 * s, y - 11 * s, x + 4 * s, y - 8 * s, x, y); g.fillStyle = '#ffc53d'; g.fill(); g.strokeStyle = '#7a4a10'; g.lineWidth = 2; g.stroke(); g.fillStyle = '#3a2112'; g.font = `900 ${15 * s}px "Trebuchet MS",sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('!', x, y - 18.5 * s); },
  way(g, x, y, s = 1) { g.beginPath(); g.arc(x, y, 7 * s, 0, 7); g.strokeStyle = '#fff'; g.lineWidth = 5; g.stroke(); g.strokeStyle = '#1f8dff'; g.lineWidth = 2.5; g.stroke(); },
  home(g, x, y, s = 1) { const r = 12 * s; g.beginPath(); g.moveTo(x - r, y); g.lineTo(x, y - r); g.lineTo(x + r, y); g.lineTo(x + r * 0.68, y); g.lineTo(x + r * 0.68, y + r * 0.85); g.lineTo(x - r * 0.68, y + r * 0.85); g.lineTo(x - r * 0.68, y); g.closePath(); g.fillStyle = '#ffc83d'; g.strokeStyle = '#6b3a0a'; g.lineWidth = 2.4; g.lineJoin = 'round'; g.stroke(); g.fill(); g.fillStyle = '#6b3a0a'; g.fillRect(x - 2.5 * s, y + r * 0.25, 5 * s, r * 0.6); },
  event(g, x, y, s = 1) { star(g, x, y, 11 * s); g.fillStyle = '#e2453a'; g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke(); },
  me(g, x, y, a, s = 1) { g.save(); g.translate(x, y); g.rotate(a); g.beginPath(); g.moveTo(0, -12 * s); g.lineTo(9 * s, 10 * s); g.lineTo(0, 5.5 * s); g.lineTo(-9 * s, 10 * s); g.closePath(); g.fillStyle = '#1f8dff'; g.strokeStyle = '#fff'; g.lineWidth = 3; g.lineJoin = 'round'; g.stroke(); g.fill(); g.restore(); },
};
const LAYERS = [['me', 'Вы'], ['home', 'Мой дом'], ['target', 'Задания'], ['npc', 'Жители'], ['player', 'Игроки'], ['places', 'Заведения'], ['event', 'События']];
const angle = (r) => Math.PI - (r || 0); // rotY → screen (north = −z up)

export class TownMap {
  constructor(ui) { this.ui = ui; this.on = { me: true, home: true, target: true, npc: true, player: true, places: true, event: true, ...store.get('layers', {}) }; this.mini = h('canvas'); ui.hud.miniBtn.append(this.mini); }
  setWorld(w) {
    this.P = new Painter(w); const b = this.P.box, S = this.S = Math.min(4, 1700 / Math.max(b.x1 - b.x0, b.z1 - b.z0)), M = 40; this.M = M;
    const c = this.base = document.createElement('canvas'); c.width = (b.x1 - b.x0 + M * 2) * S; c.height = (b.z1 - b.z0 + M * 2) * S;
    const g = c.getContext('2d'); g.fillStyle = COL.sea; g.fillRect(0, 0, c.width, c.height); g.setTransform(S, 0, 0, S, (M - b.x0) * S, (M - b.z0) * S); this.P.land(g); this.P.roofs(g, this.ui.homeId); this.drawMini(true);
  }
  setHome() { if (this.P) this.setWorld(this.P.w); }
  /** The picture of the whole city is too coarse for the little map: a sharp square of 150 m around the player, drawn anew every 35 m. */
  _around(v) {
    let c = this.near; if (c && c.P === this.P && c.home === this.ui.homeId && Math.hypot(v.x - c.x - 75, v.z - c.z - 75) < 35 && (c.n === this.P.w.version?.() || performance.now() - c.t < 4000)) return c;
    if (!c) { c = this.near = document.createElement('canvas'); c.width = c.height = 480; }
    const k = 480 / 150, g = c.getContext('2d'); Object.assign(c, { x: v.x - 75, z: v.z - 75, P: this.P, home: this.ui.homeId, n: this.P.w.version?.(), t: performance.now() }); g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = COL.sea; g.fillRect(0, 0, 480, 480); g.setTransform(k, 0, 0, k, -c.x * k, -c.z * k); this.P.land(g); this.P.roofs(g, c.home, [v.x, v.z, 110]); this.P.green(g); return c;
  }
  drawMini(force) {
    if (!this.P) return; const v = this.ui.view(), el = this.mini; if (!v) return;
    if (!this.mw || force) { this.mw = this.ui.hud.miniBtn.clientWidth || 92; const d = Math.min(2, devicePixelRatio || 1); el.width = el.height = this.mw * d; this.md = d; }
    const n = this.mw, sc = n / 62, g = el.getContext('2d'), k = sc / this.S; g.setTransform(this.md, 0, 0, this.md, 0, 0); g.fillStyle = COL.sea; g.fillRect(0, 0, n, n);
    const b = this.P.box, near = this.S < 2.5 && this._around(v); if (near) g.drawImage(near, n / 2 + (near.x - v.x) * sc, n / 2 + (near.z - v.z) * sc, 150 * sc, 150 * sc); else g.drawImage(this.base, n / 2 - (v.x - b.x0 + this.M) * sc, n / 2 - (v.z - b.z0 + this.M) * sc, this.base.width * k, this.base.height * k);
    const put = (x, z, f, edge) => { let dx = (x - v.x) * sc, dy = (z - v.z) * sc; const d = Math.hypot(dx, dy), R = n / 2 - 11; if (d > R) { if (!edge) return; dx *= R / d; dy *= R / d; } f(n / 2 + dx, n / 2 + dy); };
    for (const e of this.ui.ents()) { if (e.self || e.kind === 'pet' || e.kind === 'car') continue; if (e.kind === 'npc') put(e.x, e.z, (x, y) => MK.npc(g, x, y, 0.55)); else if (e.kind === 'player') put(e.x, e.z, (x, y) => MK.player(g, x, y, 0.65)); }
    const hb = this.ui.houseOf(this.ui.homeId); if (hb) put(hb.x, hb.z, (x, y) => MK.home(g, x, y, 0.62), true);
    const t = this.ui.hud.t?.target; if (t && !this.ui.hud.t.done) put(t.x, t.z, (x, y) => MK.target(g, x, y + 5, 0.62), true);
    MK.me(g, n / 2, n / 2, angle(v.rot), 0.68);
  }

  // ── full map ──
  open() {
    const ui = this.ui, cv = this.cv = h('canvas'), tip = this.tip = h('div'), wrap = h('div.map', cv, h('div.map__z', round('plus', 'Ближе', () => this.zoom(1.5)), round('minus', 'Дальше', () => this.zoom(1 / 1.5)), round('target', 'Где я', () => this.center())), tip);
    const legend = h('div.map__f', LAYERS.map(([id, label]) => { const c = h('canvas', { width: 44, height: 44, style: { width: '22px', height: '22px' } }), g = c.getContext('2d'); g.scale(2, 2); ({ me: () => MK.me(g, 11, 11, 0, 0.72), home: () => MK.home(g, 11, 11, 0.8), target: () => MK.target(g, 11, 21, 0.68), npc: () => MK.npc(g, 11, 11, 1.2), player: () => MK.player(g, 11, 11, 1.1), event: () => MK.event(g, 11, 11, 0.85), places: () => { g.fillStyle = '#c9472f'; g.strokeStyle = '#4a1a10'; g.lineWidth = 1.5; g.fillRect(3, 6, 16, 11); g.strokeRect(3, 6, 16, 11); g.beginPath(); g.moveTo(3, 11.5); g.lineTo(19, 11.5); g.stroke(); } })[id]();
      const b = h('button', { cls: this.on[id] ? 'on' : '', 'aria-pressed': String(this.on[id]), click: () => { this.on[id] = !this.on[id]; b.classList.toggle('on', this.on[id]); b.setAttribute('aria-pressed', String(this.on[id])); store.set('layers', this.on); this.draw(); } }, c, label); return b; }));
    const w = ui.win.open('map', (win) => { win.fill({ title: 'Карта города', flush: true }); if (!win.done) { win.done = true; win.frame.append(wrap, legend); } }, null, { wide: true, onClose: () => { this.ro.disconnect(); clearInterval(this.timer); this.cv = null; } });
    w.el.classList.add('mapwin'); w.frozen = true;
    if (!this.P) { clear(wrap, h('div.empty', icon('map'), h('h3', 'Карта ещё рисуется'), h('p', 'Откройте её через пару секунд.'))); this.ro = { disconnect() {} }; return; }
    this.ro = new ResizeObserver(() => { const r = wrap.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1); this.W = r.width; this.H = r.height; this.D = d; cv.width = r.width * d; cv.height = r.height * d; const b = this.P.box, fit = Math.min(r.width / (b.x1 - b.x0 + 12), r.height / (b.z1 - b.z0 + 12)); this.min = fit * 0.9; if (!this.v) this.v = { x: 0, z: 0, s: 0 }; if (!this.v.s) { const p = ui.view(); this.v.s = Math.max(fit, Math.min(4.2, fit * 1.9)); this.v.x = p?.x ?? (b.x0 + b.x1) / 2; this.v.z = p?.z ?? (b.z0 + b.z1) / 2; } this.draw(); });
    this.v = null; this.ro.observe(wrap); this.timer = setInterval(() => this.draw(), 500); this._input(cv);
  }
  zoom(k, cx = this.W / 2, cy = this.H / 2) { const v = this.v, s = clamp(v.s * k, this.min, 22), wx = v.x + (cx - this.W / 2) / v.s, wz = v.z + (cy - this.H / 2) / v.s; v.x = wx - (cx - this.W / 2) / s; v.z = wz - (cy - this.H / 2) / s; v.s = s; this.draw(); }
  center() { const p = this.ui.view(); if (p) { this.v.x = p.x; this.v.z = p.z; this.v.s = Math.max(this.v.s, 5); this.draw(); } }
  _input(cv) {
    const pts = new Map(); let moved = 0, pinch = 0; const at = (e) => { const r = this._r ||= cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    cv.addEventListener('pointerdown', (e) => { this._r = null; try { cv.setPointerCapture(e.pointerId); } catch { /* synthetic */ } pts.set(e.pointerId, at(e)); moved = 0; });
    cv.addEventListener('pointermove', (e) => { const p = pts.get(e.pointerId); if (!p) return; const q = at(e); if (pts.size === 1) { this.v.x -= (q[0] - p[0]) / this.v.s; this.v.z -= (q[1] - p[1]) / this.v.s; moved += Math.hypot(q[0] - p[0], q[1] - p[1]); } p[0] = q[0]; p[1] = q[1]; if (pts.size === 2) { const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); moved = 99; if (pinch) this.zoom(d / pinch, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); pinch = d; } this.draw(); });
    const up = (e) => { const p = pts.get(e.pointerId); pts.delete(e.pointerId); pinch = 0; if (p && e.type === 'pointerup' && moved < 8) this.tap(p[0], p[1]); }; cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.addEventListener('wheel', (e) => { e.preventDefault(); this._r = null; const [x, y] = at(e); this.zoom(Math.exp(-e.deltaY * 0.0016), x, y); }, { passive: false });
  }
  draw() { if (!this.cv || this._q || !this.v) return; this._q = true; requestAnimationFrame(() => { this._q = false; if (this.cv && this.v) this._draw(); }); }
  _draw() {
    const g = this.cv.getContext('2d'), v = this.v, D = this.D, W = this.W, H = this.H, ui = this.ui, b = this.P.box;
    const keep = (c, lo, hi, half) => (hi - lo + 24 <= half * 2 ? (lo + hi) / 2 : clamp(c, lo - 12 + half, hi + 12 - half)); // never more sea than needed
    v.x = keep(v.x, b.x0, b.x1, W / 2 / v.s); v.z = keep(v.z, b.z0, b.z1, H / 2 / v.s); const { x, z, s } = v; const X = (a) => (a - x) * s + W / 2, Y = (a) => (a - z) * s + H / 2;
    g.setTransform(D, 0, 0, D, 0, 0); g.fillStyle = COL.sea; g.fillRect(0, 0, W, H); g.setTransform(D * s, 0, 0, D * s, D * (W / 2 - x * s), D * (H / 2 - z * s)); this.P.land(g); this.P.roofs(g, ui.homeId, this.S < 2.5 && [x, z, Math.max(W, H) / 2 / s + 40]); g.setTransform(D, 0, 0, D, 0, 0);
    const hits = this.hits = [], used = [], text = (t, px, py, size = 13, bg = 'rgba(255,248,230,.92)') => { g.font = `700 ${size}px "Trebuchet MS",Roboto,sans-serif`; const w = g.measureText(t).width; if (px < -60 || px > W + 60 || py < -20 || py > H + 20 || used.some((u) => Math.abs(u[0] - px) < (u[2] + w) / 2 + 8 && Math.abs(u[1] - py) < 19)) return; used.push([px, py, w]); g.fillStyle = bg; g.beginPath(); g.roundRect(px - w / 2 - 6, py - 10, w + 12, 20, 6); g.fill(); g.fillStyle = COL.ink; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t, px, py + 0.5); };
    const hb = ui.houseOf(ui.homeId), t = ui.hud.t?.target, me = ui.view();
    if (t) used.push([X(t.x), Y(t.z) - 16, 24]); if (hb) used.push([X(hb.x), Y(hb.z), 26]);
    for (const e of ui.ents()) { if (e.self || !(e.kind === 'npc' || e.kind === 'player') || !this.on[e.kind]) continue; const px = X(e.x), py = Y(e.z); if (px < -9 || py < -9 || px > W + 9 || py > H + 9) continue; MK[e.kind](g, px, py); hits.push([px, py, 13, { type: e.kind, e }]); if (s > 9) text(e.name, px, py - 16, 12); }
    for (const q of this.P.w.buildings || []) { const px = X(q.x), py = Y(q.z); hits.push([px, py, Math.max(13, 5 * s), { type: 'house', b: q }]); if (this.on.places && q.kind !== 'house' && s > 2.4) text(q.name || KIND[q.kind], px, py + 5.5 * s + 8); else if (q.kind === 'house' && s > 7 && q.id !== ui.homeId) { const o = ui.houseOf(q.id)?.owners?.map((k) => k.name || k)[0]; if (o) text(o, px, py + 5.5 * s + 8, 12); } }
    if (s > 1.7) for (const p of this.P.w.pois || []) if (/plaza|park|lake|pier|beach|forest|playground|field|garden|viewpoint|memorial/.test(p.kind || p.id) && this.on.places) text(p.name, X(p.x), Y(p.z), 12, 'rgba(226,242,204,.92)');
    if (this.on.event) for (const e of ui.events.values()) if (e.x != null) { MK.event(g, X(e.x), Y(e.z)); hits.push([X(e.x), Y(e.z), 15, { type: 'event', e }]); }
    for (const e of ui.ents()) if (e.kind === 'waypoint') MK.way(g, X(e.x), Y(e.z));
    if (hb && this.on.home) MK.home(g, X(hb.x), Y(hb.z));
    if (this.on.target) for (const q of ui.targets()) { MK.target(g, X(q.x), Y(q.z)); hits.push([X(q.x), Y(q.z) - 14, 17, { type: 'target', q }]); }
    if (me && this.on.me) MK.me(g, X(me.x), Y(me.z), angle(me.rot));
  }
  tap(px, py) {
    const hit = (this.hits || []).filter(([x, y, r]) => Math.hypot(x - px, y - py) < r).sort((a, b) => (a[3].type === 'house') - (b[3].type === 'house') || Math.hypot(a[0] - px, a[1] - py) - Math.hypot(b[0] - px, b[1] - py))[0]?.[3], ui = this.ui;
    let p; const v = ui.view();
    if (!hit) p = { x: this.v.x + (px - this.W / 2) / this.v.s, z: this.v.z + (py - this.H / 2) / this.v.s, title: 'Точка на карте', text: '' };
    else if (hit.type === 'house') { const b = ui.houseOf(hit.b.id) || hit.b, own = b.id === ui.homeId, o = (b.owners || []).map((k) => k.name || k).filter((k) => typeof k === 'string').join(', '); p = { x: b.x, z: b.z, title: own ? 'Мой дом' : b.kind !== 'house' ? b.name || KIND[b.kind] : o ? `Дом: ${o}` : 'Свободный дом', text: b.address || '', more: () => ui.send('ask', { what: 'house', id: b.id }), label: own ? 'Мой дом' : b.name || b.address }; }
    else if (hit.type === 'npc') p = { x: hit.e.x, z: hit.e.z, title: hit.e.name, text: 'Житель города', more: () => ui.send('ask', { what: 'card', id: hit.e.id }) };
    else if (hit.type === 'player') p = { x: hit.e.x, z: hit.e.z, title: hit.e.name, text: 'Игрок', more: () => ui.playerCard({ telegramId: hit.e.id.replace('p:', ''), name: hit.e.name, id: hit.e.id }) };
    else if (hit.type === 'event') p = { x: hit.e.x, z: hit.e.z, title: hit.e.title, text: hit.e.place || hit.e.text };
    else p = { x: hit.q.x, z: hit.q.z, title: hit.q.text || hit.q.label, text: hit.q.label || 'Задание' };
    const d = v ? distText(Math.hypot(p.x - v.x, p.z - v.z)) : '';
    clear(this.tip, h('div.map__tip', h('div.grow', h('h4', p.title), h('p', [p.text, d].filter(Boolean).join(', '))), p.more ? btn('Подробнее', p.more, { kind: 'quiet', cls: 'btn--sm' }) : null, btn('Идти', () => ui.locate({ x: p.x, z: p.z, label: p.label || p.title }), { cls: 'btn--sm', ic: 'pin' })));
  }
}

// ── drawn houses for cards and lists ───────────────────────────────────────
const C = (c, d) => (/^#[0-9a-f]{3,8}$/i.test(c || '') ? c : d);
export function houseIcon(b, own) {
  const s = b.style || {}, r = own ? '#ffc53d' : C(s.roofColor, '#c9472f'), el = h('span.pic', { style: { background: '#a9d4ea' } });
  el.innerHTML = `<svg class="ic" viewBox="0 0 24 24" style="width:38px;height:38px"><path d="M4.500 11h15v10.500h-15z" fill="${C(s.wallColor, '#f0dcb4')}"/><path d="M4.500 16h15M12 11v3M7.500 21.500l-3-5.500M16.500 21.500l3-5.500" stroke="${C(s.trimColor, '#6b4120')}" stroke-width="1"/><path d="M1.500 12.500L7 4h10l5.500 8.500z" fill="${r}" stroke="#3a2112" stroke-opacity=".5" stroke-linejoin="round"/><path d="M10 21.500v-4.500a2 2 0 0 1 4 0v4.500z" fill="${C(s.doorColor, '#6b3a1c')}"/><path d="M6.300 13.200h2.700v2.300H6.300zM15 13.200h2.700v2.300H15z" fill="#ffd97a"/></svg>`;
  return el;
}
export function houseArt(b, season, own) {
  const s = b.style || {}, roof = C(s.roofColor, '#c9472f'), wall = C(s.wallColor, '#f0dcb4'), trim = C(s.trimColor, '#6b4120'), door = C(s.doorColor, '#6b3a1c'), W = 150, x = 145, y = 70, G = 120, win = (a, c, w = 17, k = 20) => `<rect x="${a}" y="${c}" width="${w}" height="${k}" rx="1.500" fill="#ffd97a"/><path d="M${a + w / 2} ${c}v${k}M${a} ${c + k / 2}h${w}" stroke="${trim}" stroke-width="1.800"/><rect x="${a}" y="${c}" width="${w}" height="${k}" rx="1.500" fill="none" stroke="${trim}" stroke-width="2.800"/>${s.shutters ? `<path d="M${a - 7} ${c - 1}h6v${k + 2}h-6zM${a + w + 1} ${c - 1}h6v${k + 2}h-6z" fill="${C(s.shutterColor, roof)}"/>` : ''}`;
  let tiles = ''; for (let r = 0; r < 5; r++) for (let q = 0; q < 24; q++) { const yy = 30 + r * 9, l = 176 - r * 9.500, R = 264 + r * 9.500, a = l + q * 11 + (r % 2) * 5; if (a > l && a + 11 < R) tiles += `M${a} ${yy}a5.500 5 0 0 0 11 0`; }
  const timber = s.wall === 'timber' || s.wall == null || s.wall === 'plaster', w2 = shade(wall, 0.9), land = season === 'winter' ? '#eef5fb' : season === 'autumn' ? '#c2b04f' : '#8fbe62', leaf = season === 'winter' ? '#dfeaf2' : season === 'autumn' ? '#e08a3c' : season === 'spring' ? '#f3a9c4' : '#5f9b46', cloud = (cx, cy, k) => `<g transform="translate(${cx} ${cy}) scale(${k})" fill="#fff" opacity=".8"><circle r="11"/><circle cx="13" cy="3" r="9"/><circle cx="-13" cy="4" r="8"/><rect x="-20" y="3" width="42" height="9" rx="4.500"/></g>`;
  const el = document.createElement('div'); el.style.display = 'contents';
  el.innerHTML = `<svg viewBox="0 0 400 128" preserveAspectRatio="xMidYMax meet" aria-hidden="true">${cloud(40, 28, 1)}${cloud(362, 22, 1.2)}${cloud(-130, 34, 1.3)}${cloud(560, 30, 1.1)}<g transform="translate(-20 0)"><path d="M-600 118Q-240 96 0 112q110-14 220-6t220 0Q700 92 1000 116v30H-600z" fill="${shade(land.length === 7 ? land : '#8fbe62', 0.88)}"/><path d="M-600 120h1600v20H-600z" fill="${land}"/>
  <path d="M96 120v-34" stroke="#6b4a30" stroke-width="7"/><circle cx="96" cy="72" r="24" fill="${leaf}"/><circle cx="87" cy="63" r="13" fill="#fff" opacity=".16"/><path d="M345 120v-26" stroke="#6b4a30" stroke-width="6"/><circle cx="345" cy="84" r="19" fill="${leaf}"/>
  <rect x="${x + W - 34}" y="8" width="17" height="40" fill="#9a8a7d"/><rect x="${x + W - 37}" y="5" width="23" height="6" rx="1.500" fill="#75685e"/><rect x="${x}" y="${y}" width="${W}" height="${G - y}" fill="${wall}"/><rect x="${x}" y="${G - 9}" width="${W}" height="9" fill="${w2}"/>
  ${timber ? `<path d="M${x + 2} ${y}v50M${x + W - 2} ${y}v50M${x + 48} ${y}v50M${x + W - 48} ${y}v50M${x + 4} 117l14-15M${x + W - 4} 117l-14-15" stroke="${trim}" stroke-width="4" fill="none"/>` : ''}<path d="M124 78L176 26h88l52 52z" fill="${roof}" stroke="${shade(roof, 0.6)}" stroke-width="3" stroke-linejoin="round"/><path d="${tiles}" fill="none" stroke="${shade(roof, 0.68)}" stroke-width="1.600"/>${season === 'winter' ? '<path d="M174 25h92l9 9c-9 6-15-1-23 3-10 5-16-3-26 1-12 5-18-3-30 1-10 3-20-1-31-5z" fill="#fff"/>' : ''}
  <path d="M203 54l17-17 17 17v22h-34z" fill="${wall}"/><path d="M198 56l22-23 22 23" fill="none" stroke="${shade(roof, 0.7)}" stroke-width="5" stroke-linejoin="round"/>${win(212, 53, 16, 17)}${win(161, 83)}${win(262, 83)}<path d="M207 120V95a13 13 0 0 1 26 0v25z" fill="${door}" stroke="${trim}" stroke-width="3"/><circle cx="228" cy="106" r="1.800" fill="#ffd97a"/><rect x="201" y="118" width="38" height="5" fill="#b8ab9d"/>${own ? '<g transform="translate(290 88) scale(1.300)"><use href="#i-goldhome" width="24" height="24"/></g>' : ''}</g></svg>`;
  return el;
}
