// @ts-check
/** Painted town: the painter of ground and roofs, the mini-map disc, drawn houses for cards. The full-screen map is citymap.js. */
import { h, clamp } from './dom.js';
import { getCityPack, hasCityOsm, inLegacyExclude, polyInLegacyExclude } from '../engine/city-pack.js';

export const COL = { sea: '#6aaed0', region: '#d7e3c6', ringRoad: '#e8b948', ringEdge: '#8f6b24', arterial: '#f5d27a', arterialE: '#a98134', cliff: '#827164', land: '#93c067', land2: '#b0d67d', road: '#f0dec0', roadEdge: '#b08a58', asphalt: '#9b9891', asphaltE: '#68645e', slab: '#e7decb', dirt: '#cda672', water: '#529dc8', waterE: '#326c92', wood: '#aa713b', woodE: '#5e3819', tree: '#48823c', tree2: '#74b158', pine: '#336846', ink: '#351e10' };
const poly = (P, p, close = true) => { p.forEach(([x, z], i) => (i ? P.lineTo(x, z) : P.moveTo(x, z))); if (close) P.closePath(); return P; };
const shade = (hex, k) => { if (!/^#[0-9a-f]{6}$/i.test(hex || '')) return hex || '#c9472f'; const n = parseInt(hex.slice(1), 16), f = (v) => clamp(Math.round(v * k), 0, 255); return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`; };
const footprint = (b) => { const o = b.levels?.[0]?.outline; if (o?.length > 2) return o; const w = (b.w || 9) / 2, d = (b.d || 8) / 2; return [[-w, -d], [w, -d], [w, d], [-w, d]]; };
const rot = (g, b) => { const c = Math.cos(b.rotY || 0), s = Math.sin(b.rotY || 0); g.transform(c, -s, s, c, b.x, b.z); }; // local (x,z) → world, same as toWorld()

// ── squares and landmarks of the big city ──
const FLOOR = { cobble: '#ead8b4', slab: '#e6ded0', asphalt: '#b0aba2', gravel: '#e4d1a8', dirt: '#d4b07e' };
const SHAPE = { lm_park_fountain: 'fountain', lm_mirror: 'fountain', lm_fountain_k: 'fountain', lm_spring: 'fountain', lm_shevchenko: 'statue', lm_wheel: 'wheel', lm_metalist: 'pitch', lm_dynamo: 'pitch', lm_circus: 'round', lm_tv: 'mast', lm_blagovest: 'dome', lm_uspen: 'dome', lm_pokrov: 'dome', lm_hh_church: 'dome', lm_mosque: 'dome', lm_synagogue: 'dome' };
const disc = (g, r, fill, line, w = 0.5, x = 0, z = 0) => { g.beginPath(); g.arc(x, z, r, 0, 7); if (fill) { g.fillStyle = fill; g.fill(); } if (line) { g.strokeStyle = line; g.lineWidth = w; g.stroke(); } };
/** A landmark seen from above, around its own centre; true = drawn, false = an ordinary roof does. */
const MARK = {
  fountain(g, W, D) {
    const r = Math.max(3.4, Math.min(W, D) / 2);
    disc(g, r + 0.35, 'rgba(42,28,16,.22)', null, 0, 0.45, 0.7);
    disc(g, r, '#e4dccd', '#7c7260', 0.65);
    const w = g.createRadialGradient(-r * 0.16, -r * 0.16, r * 0.08, 0, 0, r * 0.8);
    w.addColorStop(0, '#7cc6ea'); w.addColorStop(0.68, COL.water); w.addColorStop(1, '#397ea8');
    disc(g, r * 0.8, w, COL.waterE, 0.55);
    disc(g, r * 0.56, null, 'rgba(232,246,255,.78)', 0.42);
    disc(g, r * 0.34, null, 'rgba(255,255,255,.7)', 0.32);
    disc(g, r * 0.2, '#e2dacb', '#867a68', 0.38);
    disc(g, r * 0.1, '#ffffff');
  },
  statue(g, W, D) {
    const r = Math.min(W, D) / 2;
    disc(g, r + 0.3, 'rgba(42,28,16,.22)', null, 0, 0.5, 0.75);
    disc(g, r, '#d9d1c2', '#756a5a', 0.6);
    disc(g, r * 0.7, '#c2b8a6', '#756a5a', 0.5);
    star(g, 0, 0, r * 0.6); g.fillStyle = '#735b36'; g.fill(); g.strokeStyle = '#4a381e'; g.lineWidth = 0.35; g.stroke();
    disc(g, r * 0.22, '#c8a66a', '#594222', 0.32, -r * 0.04, -r * 0.05);
  },
  wheel(g, W, D) {
    const r = Math.max(W, D) / 2;
    disc(g, r + 0.35, 'rgba(42,28,16,.18)', null, 0, 0.55, 0.85);
    disc(g, r, 'rgba(255,251,240,.62)', '#c83e2b', 1.5);
    disc(g, r * 0.9, null, 'rgba(255,255,255,.85)', 0.55);
    g.beginPath();
    for (let i = 0; i < 6; i++) { const a = i * Math.PI / 6, x = Math.cos(a) * r * 0.96, z = Math.sin(a) * r * 0.96; g.moveTo(-x, -z); g.lineTo(x, z); }
    g.strokeStyle = '#737c88'; g.lineWidth = 0.5; g.stroke();
    for (let i = 0; i < 12; i++) disc(g, 1.35, i % 3 === 0 ? '#ffc53d' : i % 3 === 1 ? '#3b8dd2' : '#e45842', '#522c18', 0.28, Math.cos(i * Math.PI / 6) * r, Math.sin(i * Math.PI / 6) * r);
    disc(g, r * 0.19, '#fff5dc', '#c83e2b', 0.65);
  },
  pitch(g, W, D) {
    const e = (k, ox = 0, oz = 0) => { g.beginPath(); g.ellipse(ox, oz, W / 2 * k, D / 2 * k, 0, 0, 7); }, a = W * 0.27, b = D * 0.27;
    e(1.01, 0.7, 1.0); g.fillStyle = 'rgba(42,28,16,.22)'; g.fill();
    e(1); g.fillStyle = '#e0c68c'; g.fill(); g.strokeStyle = '#6c522c'; g.lineWidth = 0.75; g.stroke();
    e(0.9); g.strokeStyle = 'rgba(138,100,48,.48)'; g.lineWidth = 0.5; g.stroke();
    e(0.79); g.fillStyle = '#c15e42'; g.fill(); g.strokeStyle = 'rgba(255,244,228,.55)'; g.lineWidth = 0.35; g.stroke();
    g.save(); g.beginPath(); g.rect(-a, -b, a * 2, b * 2); g.clip();
    g.fillStyle = '#69aa47'; g.fillRect(-a, -b, a * 2, b * 2);
    g.fillStyle = '#79ba56'; const st = Math.max(a, b) / 3;
    if (W > D) for (let x = -a; x < a; x += st * 2) g.fillRect(x, -b, st, b * 2);
    else for (let z = -b; z < b; z += st * 2) g.fillRect(-a, z, a * 2, st);
    g.restore();
    g.strokeStyle = '#ffffff'; g.lineWidth = 0.65; g.strokeRect(-a, -b, a * 2, b * 2);
    g.beginPath(); if (W > D) { g.moveTo(0, -b); g.lineTo(0, b); } else { g.moveTo(-a, 0); g.lineTo(a, 0); } g.stroke();
    disc(g, Math.min(a, b) * 0.3, null, '#ffffff', 0.6);
    disc(g, Math.min(a, b) * 0.06, '#ffffff');
  },
  round(g, W, D) {
    const r = Math.min(W, D) / 2;
    disc(g, r + 0.35, 'rgba(42,28,16,.24)', null, 0, 0.55, 0.85);
    for (let i = 0; i < 8; i++) {
      g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, r, i * Math.PI / 4, (i + 1) * Math.PI / 4); g.closePath();
      g.fillStyle = i % 2 ? '#e9b96f' : '#d69748'; g.fill();
      g.strokeStyle = 'rgba(116,74,26,.55)'; g.lineWidth = 0.42; g.stroke();
    }
    disc(g, r, null, '#643f14', 0.78);
    disc(g, r * 0.27, '#faecc8', '#8a5920', 0.5);
    disc(g, r * 0.09, '#ffc84a', '#6e4614', 0.3);
  },
  mast(g, W) {
    const r = W / 2;
    g.save(); g.translate(0.5, 0.75); g.strokeStyle = 'rgba(42,28,16,.22)'; g.lineWidth = 1.1; g.strokeRect(-r, -r, r * 2, r * 2); g.restore();
    g.beginPath(); g.moveTo(-r, -r); g.lineTo(r, r); g.moveTo(r, -r); g.lineTo(-r, r); g.rect(-r, -r, r * 2, r * 2);
    g.strokeStyle = '#c83e2b'; g.lineWidth = 1; g.stroke();
    disc(g, r * 0.38, '#fff7e8', '#c83e2b', 0.85);
    disc(g, r * 0.14, '#c83e2b');
  },
};
const dome = (g, W, D) => {
  const r = Math.min(W, D) * 0.28;
  disc(g, r, 'rgba(42,28,16,.26)', null, 0, 0.45, 0.65);
  const gr = g.createRadialGradient(-r * 0.28, -r * 0.28, r * 0.08, 0, 0, r);
  gr.addColorStop(0, '#fff0a8'); gr.addColorStop(0.52, '#f7c43e'); gr.addColorStop(1, '#ba8115');
  disc(g, r, gr, '#6a460b', 0.65);
  disc(g, r * 0.26, '#fff8dc', '#a87518', 0.25, -r * 0.1, -r * 0.1);
};

class Painter {
  constructor(world) {
    const pack = this.pack = getCityPack(), useOsm = hasCityOsm(world, pack), osm = useOsm ? pack.osm : null;
    this.w = world; this.inland = Boolean(pack.manifest?.world?.inland && (world.transit || []).some((r) => r.id === 'metro'));
    const E = world.edge?.length ? world.edge : [[-60, -60], [60, -60], [60, 60], [-60, 60]], xs = E.map((p) => p[0]), zs = E.map((p) => p[1]);
    this.box = { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
    this.edge = poly(new Path2D(), E);
    this.zones = (world.zones || []).filter((z) => z.poly && (!this.inland || (z.type !== 'farm' && !polyInLegacyExclude(pack, z.poly)))).map((z) => [{ forest: '#6ea04c', farm: '#c9be64', park: '#94c868', garden: '#9fd071', beach: '#f2e0ad', site: '#ccb286', playground: '#edd092', parking: '#aba79f' }[z.type], poly(new Path2D(), z.poly)]).filter((z) => z[0]);
    this.water = (world.water?.bodies || []).filter((b) => !this.inland || !polyInLegacyExclude(pack, b.poly)).map((b) => poly(new Path2D(), b.poly));
    this.extraRivers = this.inland ? (pack.extraRivers || []).map((r) => [r.width, poly(new Path2D(), r.pts, false)]) : [];
    this.railways = this.inland ? (pack.railways || []).map((pts) => poly(new Path2D(), pts, false)) : [];
    if (this.inland && osm) {
      const mkLines = (arr) => { const p = new Path2D(); for (const pts of arr) poly(p, pts, false); return p; };
      this.osmRivers = mkLines((osm.rivers || []).filter((r) => r.kind === 'river').map((r) => r.pts));
      this.osmStreams = mkLines((osm.rivers || []).filter((r) => r.kind !== 'river').map((r) => r.pts));
      this.osmRail = mkLines(osm.railways || []);
      this.osmRes = mkLines((osm.roads || []).filter((r) => r.cls === 'residential' || r.cls === 'living_street' || r.cls === 'unclassified').map((r) => r.pts));
      this.osmTert = mkLines((osm.roads || []).filter((r) => r.cls === 'tertiary').map((r) => r.pts));
      this.osmSec = mkLines((osm.roads || []).filter((r) => r.cls === 'secondary').map((r) => r.pts));
      this.osmPrim = mkLines((osm.roads || []).filter((r) => r.cls === 'primary' || r.cls === 'trunk' || r.cls === 'motorway').map((r) => r.pts));
      const ob = this.osmBuildings = new Path2D();
      for (const b of osm.buildings || []) { ob.rect(b.x - b.w / 2, b.z - b.d / 2, b.w, b.d); }
    }
    const T = this.trees = { a: new Path2D(), b: new Path2D(), p: new Path2D() };
    for (const t of world.trees || []) { if (this.inland && inLegacyExclude(pack, t.x, t.z)) continue; const r = 1.7 * (t.scale || 1), pine = /pine|spruce/.test(t.species), P = pine ? T.p : T.a; P.moveTo(t.x + r, t.z); P.arc(t.x, t.z, r, 0, 7); T.b.moveTo(t.x - r * 0.25 + r * 0.55, t.z - r * 0.3); T.b.arc(t.x - r * 0.25, t.z - r * 0.3, r * 0.55, 0, 7); }
    this.fence = new Path2D(); for (const f of world.fences || []) { if (this.inland && inLegacyExclude(pack, (f.ax + f.bx) / 2, (f.az + f.bz) / 2)) continue; this.fence.moveTo(f.ax, f.az); this.fence.lineTo(f.bx, f.bz); }
    this.byId = new Map((world.buildings || []).filter((b) => !this.inland || b.kind === 'landmark' || !inLegacyExclude(pack, b.x, b.z)).map((b) => [b.id, b]));
  }
  land(g) {
    const w = this.w; g.lineJoin = g.lineCap = 'round';
    if (this.inland) {
      g.fillStyle = '#aacd7b'; g.fill(this.edge);
      g.strokeStyle = COL.ringEdge; g.lineWidth = 10; g.stroke(this.edge);
      g.strokeStyle = COL.ringRoad; g.lineWidth = 5.5; g.stroke(this.edge);
    } else {
      g.save(); g.translate(0.6, 3.2); g.fillStyle = COL.cliff; g.fill(this.edge); g.restore();
      g.strokeStyle = 'rgba(255,255,255,.4)'; g.lineWidth = 3; g.stroke(this.edge); g.fillStyle = COL.land; g.fill(this.edge);
    }
    g.save(); g.clip(this.edge);
    for (const [c, p] of this.zones) { g.fillStyle = c; g.fill(p); }
    for (const hl of w.hills || []) { const r = g.createRadialGradient(hl.x - hl.r * 0.2, hl.z - hl.r * 0.2, 0, hl.x, hl.z, hl.r); r.addColorStop(0, 'rgba(222,238,158,.78)'); r.addColorStop(1, 'rgba(222,238,158,0)'); g.fillStyle = r; g.beginPath(); g.arc(hl.x, hl.z, hl.r, 0, 7); g.fill(); }
    for (const p of this.water) { g.strokeStyle = 'rgba(218,200,158,.48)'; g.lineWidth = 4.2; g.stroke(p); g.strokeStyle = COL.waterE; g.lineWidth = 2.1; g.stroke(p); g.fillStyle = COL.water; g.fill(p); g.save(); g.clip(p); g.strokeStyle = 'rgba(202,236,252,.42)'; g.lineWidth = 1.6; g.stroke(p); g.restore(); }
    for (const [rw, p] of this.extraRivers) { g.strokeStyle = 'rgba(218,200,158,.45)'; g.lineWidth = rw + 3; g.stroke(p); g.strokeStyle = COL.waterE; g.lineWidth = rw + 1.4; g.stroke(p); g.strokeStyle = COL.water; g.lineWidth = rw; g.stroke(p); }
    if (this.osmRivers) {
      g.strokeStyle = COL.waterE; g.lineWidth = 5.4; g.stroke(this.osmRivers);
      g.strokeStyle = COL.water; g.lineWidth = 3.8; g.stroke(this.osmRivers);
      g.strokeStyle = COL.water; g.lineWidth = 1.8; g.stroke(this.osmStreams);
    }
    if (this.osmRes) {
      g.strokeStyle = 'rgba(130,118,98,.48)'; g.lineWidth = 3.0; g.stroke(this.osmRes);
      g.strokeStyle = '#ece6d8'; g.lineWidth = 2.0; g.stroke(this.osmRes);
      g.strokeStyle = COL.asphaltE; g.lineWidth = 5.0; g.stroke(this.osmTert);
      g.strokeStyle = '#f2ede1'; g.lineWidth = 3.8; g.stroke(this.osmTert);
      g.strokeStyle = COL.arterialE; g.lineWidth = 6.8; g.stroke(this.osmSec);
      g.strokeStyle = '#f7e5b4'; g.lineWidth = 5.2; g.stroke(this.osmSec);
      g.strokeStyle = COL.arterialE; g.lineWidth = 9.0; g.stroke(this.osmPrim);
      g.strokeStyle = COL.arterial; g.lineWidth = 7.0; g.stroke(this.osmPrim);
    }
    if (this.osmRail) {
      g.save(); g.lineCap = 'butt';
      g.strokeStyle = 'rgba(255,250,236,.55)'; g.lineWidth = 3.0; g.stroke(this.osmRail);
      g.strokeStyle = '#5a544e'; g.lineWidth = 1.7; g.stroke(this.osmRail);
      g.setLineDash([5, 5]); g.strokeStyle = '#f5f0e6'; g.lineWidth = 1.0; g.stroke(this.osmRail);
      g.setLineDash([]); g.restore();
    }
    g.restore();
    const line = (r) => { const p = new Path2D(); poly(p, r.points, r.closed); return p; };
    // When OSM road layers are active for Kharkiv, skip duplicate stroke of w.roads (already drawn by osmRes/Tert/Sec/Prim)
    const R = (this.inland && this.osmRes) ? [] : (w.roads || []).map((r) => [r, r._mp ||= line(r)]);
    for (const [r, p] of R) { const art = this.inland && r.width >= 9; g.strokeStyle = art ? COL.arterialE : r.surface === 'asphalt' ? COL.asphaltE : COL.roadEdge; g.lineWidth = r.width + 2 * (r.sidewalk || 0) + 1; g.stroke(p); }
    const plazas = (w.plazas || []).filter((q) => !this.inland || (q.poly ? !polyInLegacyExclude(this.pack, q.poly) : !inLegacyExclude(this.pack, q.x, q.z)));
    const pl = plazas.map((p) => { if (!p._mp) { p._mp = new Path2D(); if (p.shape === 'circle' || !p.poly) p._mp.arc(p.x, p.z, p.r || 8, 0, 7); else poly(p._mp, p.poly); } return p._mp; });
    g.strokeStyle = COL.roadEdge; g.lineWidth = 1.2; for (const p of pl) g.stroke(p);
    for (const [r, p] of R) { const art = this.inland && r.width >= 9; if (r.sidewalk) { g.strokeStyle = COL.slab; g.lineWidth = r.width + 2 * r.sidewalk; g.stroke(p); } g.strokeStyle = art ? COL.arterial : r.surface === 'asphalt' ? COL.asphalt : r.surface === 'dirt' || r.surface === 'gravel' ? COL.dirt : COL.road; g.lineWidth = r.width; g.stroke(p); }
    if (this.railways.length) {
      g.save(); g.lineCap = 'butt';
      for (const p of this.railways) { g.setLineDash([]); g.strokeStyle = 'rgba(255,250,236,.75)'; g.lineWidth = 4.6; g.stroke(p); g.strokeStyle = '#534e49'; g.lineWidth = 2.8; g.stroke(p); g.setLineDash([7, 7]); g.strokeStyle = '#f5f0e6'; g.lineWidth = 1.6; g.stroke(p); }
      g.setLineDash([]); g.restore();
    }
    plazas.forEach((q, i) => { g.fillStyle = (w.parts && FLOOR[q.surface]) || COL.road; g.fill(pl[i]); });
    g.fillStyle = '#94c868'; g.strokeStyle = COL.roadEdge; g.lineWidth = 0.5; for (const f of w.forbid || []) if (f.poly && String(f.id).startsWith('lm_')) { const p = f._mp ||= poly(new Path2D(), f.poly); g.fill(p); g.stroke(p); } // lawns of a landmark
    for (const b of [...(w.bridges || []), ...(w.piers || [])]) { g.save(); rot(g, b); g.fillStyle = COL.wood; g.strokeStyle = COL.woodE; g.lineWidth = 0.5; g.fillRect(-b.width / 2, -b.length / 2, b.width, b.length); g.beginPath(); for (let z = -b.length / 2 + 1.2; z < b.length / 2; z += 1.2) { g.moveTo(-b.width / 2, z); g.lineTo(b.width / 2, z); } g.globalAlpha = 0.5; g.stroke(); g.globalAlpha = 1; g.strokeRect(-b.width / 2, -b.length / 2, b.width, b.length); g.restore(); }
    g.fillStyle = '#d97fa0'; for (const b of w.beds || []) { if (this.inland && inLegacyExclude(this.pack, b.x, b.z)) continue; g.beginPath(); g.arc(b.x, b.z, Math.max(0.7, (b.r || Math.min(b.w || 1, b.d || 1) / 2)), 0, 7); g.fill(); }
    g.strokeStyle = 'rgba(107,65,32,.55)'; g.lineWidth = 0.35; g.stroke(this.fence);
  }
  /** Joints of the paving on big squares, only on the sharp little map. */
  paving(g, [x, z, r]) {
    for (const q of this.w.plazas || []) {
      if (!q._mp || !q.poly || !/cobble|slab/.test(q.surface)) continue; const b = q._box ||= [Math.min(...q.poly.map((p) => p[0])), Math.min(...q.poly.map((p) => p[1])), Math.max(...q.poly.map((p) => p[0])), Math.max(...q.poly.map((p) => p[1]))];
      const a = [Math.max(b[0], x - r), Math.max(b[1], z - r), Math.min(b[2], x + r), Math.min(b[3], z + r)]; if (a[0] >= a[2] || a[1] >= a[3] || (b[2] - b[0]) * (b[3] - b[1]) < 300) continue;
      const S = 5; g.save(); g.clip(q._mp); g.beginPath(); for (let i = Math.ceil(a[0] / S) * S; i < a[2]; i += S) { g.moveTo(i, a[1]); g.lineTo(i, a[3]); } for (let i = Math.ceil(a[1] / S) * S; i < a[3]; i += S) { g.moveTo(a[0], i); g.lineTo(a[2], i); } g.strokeStyle = 'rgba(150,118,72,.3)'; g.lineWidth = 0.35; g.stroke(); g.restore();
    }
  }
  /** The New Year tree and the fair, as long as the holiday lasts. */
  feast(g) {
    const f = this.w.feast?.(); if (!f) return;
    for (const q of f.plan?.props || []) { if (!/stall|kiosk|booth/.test(q.kind || '')) continue; g.save(); rot(g, { x: q.x, z: q.z, rotY: q.rotY }); g.fillStyle = '#c8402f'; g.fillRect(-1.7, -1.3, 3.4, 2.6); g.fillStyle = '#fff3dc'; g.fillRect(-0.85, -1.3, 0.85, 2.6); g.fillRect(0.85, -1.3, 0.85, 2.6); g.strokeStyle = '#6b2a1c'; g.lineWidth = 0.35; g.strokeRect(-1.7, -1.3, 3.4, 2.6); g.restore(); }
    const R = 3.2 * (f.tree.scale || 1); g.save(); g.translate(f.tree.x, f.tree.z); disc(g, R * 1.25, 'rgba(255,214,120,.55)');
    for (const [k, col] of /** @type {Array<[number, string]>} */ ([[1, '#2f6b46'], [0.72, '#3b8457'], [0.42, '#4f9d6a']])) { g.beginPath(); for (let i = 0; i < 20; i++) { const a = i * Math.PI / 10, q = R * k * (i % 2 ? 0.74 : 1); g.lineTo(Math.cos(a) * q, Math.sin(a) * q); } g.closePath(); g.fillStyle = col; g.fill(); }
    for (let i = 0; i < 9; i++) disc(g, 0.42, ['#ff5a4a', '#ffd24a', '#5ab4ff'][i % 3], null, 0, Math.cos(i * 2.4) * R * (0.35 + i * 0.06), Math.sin(i * 2.4) * R * (0.35 + i * 0.06)); star(g, 0, 0, R * 0.36); g.fillStyle = '#ffd24a'; g.fill(); g.strokeStyle = '#8a5a10'; g.lineWidth = 0.3; g.stroke(); g.restore();
  }
  /** Trees, beds and fences of the loaded pieces of the big city (world.parts). */
  green(g) {
    const P = this.w.parts?.() || [], box = (b, w, d, col, line) => { g.save(); rot(g, b); g.fillStyle = col; g.fillRect(-w / 2, -d / 2, w, d); if (line) { g.strokeStyle = line; g.lineWidth = 0.4; g.strokeRect(-w / 2, -d / 2, w, d); } g.restore(); };
    for (const p of P) {
      for (const y of p.yards || []) box(y, y.w, y.d, '#efe0ba', 'rgba(138,104,60,.62)');
      for (const q of p.crossings || []) { g.save(); rot(g, q); g.fillStyle = 'rgba(255,255,255,.85)'; const W = q.width || 3, L = q.length || 6; for (let z = -L / 2 + 0.3; z < L / 2; z += 1.3) g.fillRect(-W / 2, z, W, 0.65); g.restore(); }
      for (const q of p.props || []) if (/^(kiosk|market_stall)/.test(q.kind || '')) box(q, 3, 2.4, q.params?.color || '#3f8fd0', 'rgba(40,30,20,.6)');
    }
    for (const p of P) {
      g.fillStyle = '#d97fa0'; for (const b of p.beds || []) { g.beginPath(); g.arc(b.x, b.z, Math.max(0.7, b.r || Math.min(b.w || 1, b.d || 1) / 2), 0, 7); g.fill(); }
      g.strokeStyle = 'rgba(70,95,45,.6)'; g.lineWidth = 0.5; g.beginPath(); for (const f of p.fences || []) { g.moveTo(f.ax, f.az); g.lineTo(f.bx, f.bz); } g.stroke();
      for (const t of p.trees || []) { const r = 1.7 * (t.scale || 1), pine = /pine|spruce/.test(t.species); g.fillStyle = 'rgba(42,28,16,.15)'; g.beginPath(); g.arc(t.x + 0.5, t.z + 0.8, r, 0, 7); g.fill(); g.fillStyle = pine ? COL.pine : COL.tree; g.beginPath(); g.arc(t.x, t.z, r, 0, 7); g.fill(); g.fillStyle = pine ? '#4b8660' : COL.tree2; g.globalAlpha = pine ? 0.52 : 0.82; g.beginPath(); g.arc(t.x - r * 0.25, t.z - r * 0.3, r * 0.55, 0, 7); g.fill(); g.globalAlpha = 1; }
    }
  }
  /** Houses of the real map by their outline; rows of real_far.json, parts above the ground are left out.
   * @param {CanvasRenderingContext2D} g @param {[number, number, number] | null} cut */
  real(g, cut) {
    const R = this.w.realRows; if (!R) return;
    /** @type {any} */ const self = this;
    if (self.cells?.R !== R) { self.cells = new Map(); self.cells.R = R; for (const q of R) { if (q.length > 10 && q[3] - q[2] > 1.2) continue; const p = q[1], k = `${Math.floor(p[0] / 128)}:${Math.floor(p[1] / 128)}`; const arr = self.cells.get(k); if (arr) arr.push(q); else self.cells.set(k, [q]); } }
    const draw = (q) => { const P = new Path2D(); for (const p of [q[1], ...(q[9] || [])]) { for (let i = 0; i < p.length; i += 2) i ? P.lineTo(p[i], p[i + 1]) : P.moveTo(p[0], p[1]); P.closePath(); } g.save(); g.translate(0.7, 1.1); g.fillStyle = 'rgba(42,28,16,.2)'; g.fill(P, 'evenodd'); g.restore(); g.fillStyle = q[8] ? '#e0b489' : '#d9c7a8'; g.fill(P, 'evenodd'); g.strokeStyle = '#8d6f52'; g.lineWidth = 0.5; g.stroke(P); };
    if (!cut) { for (const l of self.cells.values()) l.forEach(draw); return; }
    const r = cut[2] + 140; for (let i = Math.floor((cut[0] - r) / 128); i <= Math.floor((cut[0] + r) / 128); i++) for (let j = Math.floor((cut[1] - r) / 128); j <= Math.floor((cut[1] + r) / 128); j++) self.cells.get(`${i}:${j}`)?.forEach(draw);
  }
  /** @param {CanvasRenderingContext2D} g @param {string} homeId @param {[number, number, number] | null} [cut] */
  roofs(g, homeId, cut = null) {
    if (this.osmBuildings) {
      g.save(); g.translate(0.7, 1.0); g.fillStyle = 'rgba(42,28,16,.20)'; g.fill(this.osmBuildings); g.restore();
      g.fillStyle = '#c4a482'; g.fill(this.osmBuildings);
      g.strokeStyle = '#735a42'; g.lineWidth = 0.52; g.stroke(this.osmBuildings);
    }
    for (const b of this.w.buildings || []) {
      if (this.inland && b.kind !== 'landmark' && b.id !== homeId) continue;
      if (cut) { const far = cut[2] + 2 + Math.hypot(b.w || 9, b.d || 8) / 2; if (Math.abs(b.x - cut[0]) > far || Math.abs(b.z - cut[1]) > far) continue; }
      const own = b.id === homeId, lm = b.kind === 'landmark' && this.w.parts, sh = lm && SHAPE[b.id]; if (MARK[sh]) { g.save(); rot(g, b); MARK[sh](g, b.w || 9, b.d || 8); g.restore(); continue; }
      const col = own ? '#ffc53d' : lm ? '#daa252' : b.style?.roofColor || '#c9472f', o = footprint(b), W = b.w || 9, D = b.d || 8, alongX = (b.style?.roofRidge || (W >= D ? 'x' : 'z')) === 'x';
      g.save(); rot(g, b); const p = poly(new Path2D(), o);
      g.save(); g.translate(0.9, 1.4); g.fillStyle = 'rgba(42,28,16,.14)'; g.fill(p); g.restore();
      g.save(); g.translate(0.45, 0.75); g.fillStyle = 'rgba(42,28,16,.28)'; g.fill(p); g.restore();
      g.fillStyle = shade(col, 0.76); g.fill(p); g.save(); g.clip(p); g.fillStyle = shade(col, 1.18); if (alongX) g.fillRect(-W, -D, W * 2, D); else g.fillRect(-W, -D, W, D * 2); g.restore();
      g.strokeStyle = shade(col, 0.42); g.lineWidth = own ? 0.95 : 0.52; g.stroke(p);
      g.beginPath(); if (alongX) { g.moveTo(-W / 2, 0); g.lineTo(W / 2, 0); } else { g.moveTo(0, -D / 2); g.lineTo(0, D / 2); } g.strokeStyle = shade(col, 0.44); g.lineWidth = 0.5; g.stroke();
      g.beginPath(); if (alongX) { g.moveTo(-W / 2, -0.25); g.lineTo(W / 2, -0.25); } else { g.moveTo(-0.25, -D / 2); g.lineTo(-0.25, D / 2); } g.strokeStyle = 'rgba(255,248,225,.42)'; g.lineWidth = 0.34; g.stroke();
      if (sh === 'dome') dome(g, W, D); g.restore();
    }
    this.real(g, cut);
    g.save(); g.translate(0.5, 0.8); g.fillStyle = 'rgba(42,28,16,.14)'; g.fill(this.trees.a); g.fill(this.trees.p); g.restore();
    g.fillStyle = COL.tree; g.fill(this.trees.a); g.fillStyle = COL.pine; g.fill(this.trees.p); g.fillStyle = COL.tree2; g.globalAlpha = 0.82; g.fill(this.trees.b); g.globalAlpha = 1;
  }
}

const star = (g, x, y, r) => { g.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, q = i % 2 ? r * 0.45 : r; g.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q); } g.closePath(); };
export const MK = { // markers in screen pixels
  npc(g, x, y, s = 1) { g.beginPath(); g.arc(x, y, 5 * s, 0, 7); g.fillStyle = '#fff6e0'; g.fill(); g.strokeStyle = '#3a2112'; g.lineWidth = 2; g.stroke(); },
  player(g, x, y, s = 1) { g.beginPath(); g.arc(x, y, 6 * s, 0, 7); g.fillStyle = '#1f8dff'; g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 2.2; g.stroke(); },
  target(g, x, y, s = 1) { g.beginPath(); g.moveTo(x, y); g.bezierCurveTo(x - 4 * s, y - 8 * s, x - 11 * s, y - 11 * s, x - 11 * s, y - 19 * s); g.arc(x, y - 19 * s, 11 * s, Math.PI, 0); g.bezierCurveTo(x + 11 * s, y - 11 * s, x + 4 * s, y - 8 * s, x, y); g.fillStyle = '#ffc53d'; g.fill(); g.strokeStyle = '#7a4a10'; g.lineWidth = 2; g.stroke(); g.fillStyle = '#3a2112'; g.font = `900 ${15 * s}px "Trebuchet MS",sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('!', x, y - 18.5 * s); },
  way(g, x, y, s = 1) { g.beginPath(); g.arc(x, y, 7 * s, 0, 7); g.strokeStyle = '#fff'; g.lineWidth = 5; g.stroke(); g.strokeStyle = '#1f8dff'; g.lineWidth = 2.5; g.stroke(); },
  home(g, x, y, s = 1) { const r = 12 * s; g.beginPath(); g.moveTo(x - r, y); g.lineTo(x, y - r); g.lineTo(x + r, y); g.lineTo(x + r * 0.68, y); g.lineTo(x + r * 0.68, y + r * 0.85); g.lineTo(x - r * 0.68, y + r * 0.85); g.lineTo(x - r * 0.68, y); g.closePath(); g.fillStyle = '#ffc83d'; g.strokeStyle = '#6b3a0a'; g.lineWidth = 2.4; g.lineJoin = 'round'; g.stroke(); g.fill(); g.fillStyle = '#6b3a0a'; g.fillRect(x - 2.5 * s, y + r * 0.25, 5 * s, r * 0.6); },
  event(g, x, y, s = 1) { star(g, x, y, 11 * s); g.fillStyle = '#e2453a'; g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke(); },
  me(g, x, y, a, s = 1) { g.save(); g.translate(x, y); g.rotate(a); g.beginPath(); g.moveTo(0, -12 * s); g.lineTo(9 * s, 10 * s); g.lineTo(0, 5.5 * s); g.lineTo(-9 * s, 10 * s); g.closePath(); g.fillStyle = '#1f8dff'; g.strokeStyle = '#fff'; g.lineWidth = 3; g.lineJoin = 'round'; g.stroke(); g.fill(); g.restore(); },
};
export const angle = (r) => Math.PI - (r || 0); // rotY → screen (north = −z up)

export class TownMap {
  constructor(ui) { this.ui = ui; this.mini = h('canvas'); ui.hud.miniBtn.append(this.mini); }
  setWorld(w) {
    this.P = new Painter(w); const b = this.P.box, S = this.S = Math.min(4, 1700 / Math.max(b.x1 - b.x0, b.z1 - b.z0)), M = 40; this.M = M;
    const c = this.base = document.createElement('canvas'); c.width = (b.x1 - b.x0 + M * 2) * S; c.height = (b.z1 - b.z0 + M * 2) * S;
    const g = c.getContext('2d'); if (!g) return; g.fillStyle = this.P.inland ? COL.region : COL.sea; g.fillRect(0, 0, c.width, c.height); g.setTransform(S, 0, 0, S, (M - b.x0) * S, (M - b.z0) * S); this.P.land(g); this.P.roofs(g, this.ui.homeId); this.drawMini(true);
  }
  setHome() { if (this.P) this.setWorld(this.P.w); }
  /** The picture of the whole city is too coarse for the little map: a sharp square of 150 m around the player, drawn anew every 35 m. */
  _around(v) {
    let c = /** @type {any} */ (this.near); if (c && c.P === this.P && c.home === this.ui.homeId && Math.hypot(v.x - c.x - 75, v.z - c.z - 75) < 35 && (c.n === this.P?.w.version?.() || performance.now() - c.t < 4000)) return c;
    if (!c) { c = this.near = document.createElement('canvas'); c.width = c.height = 480; }
    if (!this.P) return null;
    const k = 480 / 150, g = c.getContext('2d'); if (!g) return null; Object.assign(c, { x: v.x - 75, z: v.z - 75, P: this.P, home: this.ui.homeId, n: this.P.w.version?.(), t: performance.now() }); g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = this.P.inland ? COL.region : COL.sea; g.fillRect(0, 0, 480, 480); g.setTransform(k, 0, 0, k, -c.x * k, -c.z * k); this.P.land(g); const cut = /** @type {[number, number, number]} */ ([v.x, v.z, 76]); if (this.P.w.parts) this.P.paving(g, cut); this.P.roofs(g, c.home, cut); this.P.green(g); this.P.feast(g); return c;
  }
  drawMini(force) {
    const P = this.P, base = this.base; if (!P || !base) return; const v = this.ui.view(), el = this.mini; if (!v) return;
    if (!this.mw || force) { this.mw = this.ui.hud.miniBtn.clientWidth || 92; const d = Math.min(2, devicePixelRatio || 1); el.width = el.height = this.mw * d; this.md = d; }
    const n = this.mw, sc = n / 62, g = el.getContext('2d'); if (!g) return; const k = sc / (this.S || 1); g.setTransform(this.md || 1, 0, 0, this.md || 1, 0, 0); g.fillStyle = P.inland ? COL.region : COL.sea; g.fillRect(0, 0, n, n);
    const b = P.box, near = (this.S || 1) < 2.5 && this._around(v); if (near) g.drawImage(near, n / 2 + (near.x - v.x) * sc, n / 2 + (near.z - v.z) * sc, 150 * sc, 150 * sc); else g.drawImage(base, n / 2 - (v.x - b.x0 + (this.M || 0)) * sc, n / 2 - (v.z - b.z0 + (this.M || 0)) * sc, base.width * k, base.height * k);
    const put = (x, z, f, edge) => { let dx = (x - v.x) * sc, dy = (z - v.z) * sc; const d = Math.hypot(dx, dy), R = n / 2 - 11; if (d > R) { if (!edge) return; dx *= R / d; dy *= R / d; } f(n / 2 + dx, n / 2 + dy); };
    for (const e of this.ui.ents()) { if (e.self || e.kind === 'pet' || e.kind === 'car') continue; if (e.kind === 'npc') put(e.x, e.z, (x, y) => MK.npc(g, x, y, 0.55)); else if (e.kind === 'player') put(e.x, e.z, (x, y) => MK.player(g, x, y, 0.65)); }
    const hb = this.ui.houseOf(this.ui.homeId); if (hb) put(hb.x, hb.z, (x, y) => MK.home(g, x, y, 0.62), true);
    const t = this.ui.hud.t?.target; if (t && !this.ui.hud.t.done) put(t.x, t.z, (x, y) => MK.target(g, x, y + 5, 0.62), true);
    MK.me(g, n / 2, n / 2, angle(v.rot), 0.68);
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
