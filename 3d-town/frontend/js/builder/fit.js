/**
 * Would a piece stand well? The same rules as Builder.fit on the server, for the colour under the finger; the server decides.
 * fit(cat, rec, f) → '' or the reason; it also puts things that hang on their wall and small ones on their table (changes f).
 */
const SURFACES = new Set('coffee_table tv_stand kitchen_base kitchen_corner kitchen_island dining_table round_table shoe_rack console nightstand dresser desk reading_table workbench washing_machine chest toy_chest crate barrel'.split(' '));
const SEATS = new Set(['chair', 'stool', 'bar_stool', 'office_chair']), TABLES = new Set('dining_table round_table desk kitchen_island reading_table piano sewing_table chess_table vanity'.split(' '));
export const loc = (x, z, r, lx, lz) => { const c = Math.cos(r), s = Math.sin(r); return [x + lx * c + lz * s, z - lx * s + lz * c]; };
export const turn = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** Upright box on the plan: centre, half sizes, angle, height range. */
export class Obb {
  constructor(x, z, hw, hd, rot = 0, y0 = 0, y1 = 9) { Object.assign(this, { x, z, hw, hd, y0, y1, c: Math.cos(rot), s: Math.sin(rot) }); }
  local(x, z) { const dx = x - this.x, dz = z - this.z; return [dx * this.c - dz * this.s, dx * this.s + dz * this.c]; }
  dist(x, z) { const [a, b] = this.local(x, z), u = Math.abs(a) - this.hw, v = Math.abs(b) - this.hd; return u > 0 || v > 0 ? Math.hypot(Math.max(u, 0), Math.max(v, 0)) : Math.max(u, v); }
  corners(pad = 0) { const w = this.hw - pad, d = this.hd - pad; return [[-w, -d], [w, -d], [w, d], [-w, d]].map(([a, b]) => [this.x + a * this.c + b * this.s, this.z - a * this.s + b * this.c]); }
  points(pad = 0) { const P = this.corners(pad), o = []; for (let i = 0; i < 4; i++) { const [a, b] = P[i], [c, d] = P[(i + 1) % 4], n = Math.max(1, Math.ceil(Math.hypot(c - a, d - b) / 0.3)); for (let k = 0; k < n; k++) o.push([a + (c - a) * k / n, b + (d - b) * k / n]); } return o; }
  hits(o, slack = 0) {
    if (this.y1 <= o.y0 + 1e-3 || o.y1 <= this.y0 + 1e-3) return false;
    for (const q of [this, o]) for (const [ax, az] of [[q.c, -q.s], [q.s, q.c]]) {
      const r = (b) => b.hw * Math.abs(ax * b.c - az * b.s) + b.hd * Math.abs(ax * b.s + az * b.c);
      if (Math.abs((o.x - this.x) * ax + (o.z - this.z) * az) >= r(this) + r(o) - slack) return false;
    }
    return true;
  }
}
const boxOf = (c) => (c.t === 'c' ? new Obb(c.x, c.z, c.r, c.r, 0, c.y0, c.y1) : new Obb(c.x, c.z, c.hw, c.hd, c.rotY || 0, c.y0, c.y1));
const inRooms = (R, x, z) => R.some((q) => q[0] - 1e-3 <= x && x <= q[2] + 1e-3 && q[1] - 1e-3 <= z && z <= q[3] + 1e-3);
const parts = (cat, f) => { const k = cat.kinds[f.kind]; return f.kind === 'sofa_corner' && k?.parts ? k.parts.map((p) => { const [x, z] = loc(f.x, f.z, f.rotY, f.mirror ? -p[0] : p[0], p[1]); return new Obb(x, z, p[2] / 2, p[3] / 2, f.rotY, f.y, f.y + f.h); }) : [new Obb(f.x, f.z, f.w / 2, f.d / 2, f.rotY, f.y, f.y + f.h)]; };
export const roomAt = (lv, x, z) => lv.rooms.find((r) => inRooms(r.rects, x, z)) || null;
/** What stands on this piece. */
export const onTop = (cat, rec, f) => (SURFACES.has(f.kind) ? rec.furniture.filter((q) => cat.kinds[q.kind]?.on === 'top' && q.level === f.level && Math.abs(q.y - f.y - f.h) < 0.08 && new Obb(f.x, f.z, f.w / 2, f.d / 2, f.rotY).dist(q.x, q.z) < 0) : []);

function hang(lv, f, k) {
  let best = null; const high = f.y > lv.y + 0.05 && f.y < lv.y + 2.7 ? f.y : lv.y + k.y;
  for (const w of lv.walls) {
    const ln = Math.hypot(w.bx - w.ax, w.bz - w.az); if (ln < 0.2) continue; const ux = (w.bx - w.ax) / ln, uz = (w.bz - w.az) / ln, off = (f.x - w.ax) * -uz + (f.z - w.az) * ux, t = Math.max(Math.min((f.x - w.ax) * ux + (f.z - w.az) * uz, ln), 0);
    const d = Math.abs(off) + Math.abs(Math.hypot(f.x - w.ax - ux * t, f.z - w.az - uz * t) - Math.abs(off)); if (!best || d < best.d) best = { d, w, ln, ux, uz, t, off };
  }
  if (!best || best.d > 0.9) return 'Поднесите к стене';
  const { w, ln, ux, uz, off } = best, sg = off >= 0 ? 1 : -1, half = f.w / 2; if (ln < 2 * half) return 'Стена слишком короткая';
  let t = Math.max(half, Math.min(ln - half, best.t)), why = ''; const d = w.th / 2 + f.d / 2 + 0.005;
  if (f.kind === 'curtains') {
    const o = (w.openings || []).filter((q) => q.kind === 'window' && Math.abs(q.t - t) < 0.9).sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t))[0]; if (!o || !w.ext) return 'Шторы вешают на окно'; t = o.t; f.w = o.w + 0.35;
  } else if ((w.openings || []).some((o) => Math.abs(o.t - t) < o.w / 2 + half - 0.02 && high < lv.y + (o.sill || 0) + o.h && high + f.h > lv.y + (o.sill || 0))) why = 'Здесь окно или дверь';
  f.y = high; f.x = w.ax + ux * t - uz * sg * d; f.z = w.az + uz * t + ux * sg * d; f.rotY = turn(Math.atan2(-uz * sg, ux * sg)); return why;
}

export function fit(cat, rec, f, skip = new Set()) {
  const k = cat.kinds[f.kind], lv = rec.levels.find((q) => q.level === f.level), on = k.on, fy = lv.y; if (on === 'wall') { const w = hang(lv, f, k); if (w) return w; }
  const room = roomAt(lv, f.x, f.z); if (!room) { if (on !== 'wall') f.y = on === 'ceiling' ? fy + k.y : fy; return 'Поставьте вещь внутри комнаты'; } f.room = room.id;
  const others = rec.furniture.filter((q) => q.id !== f.id && !skip.has(q.id) && q.level === f.level); let table = null;
  if (on === 'ceiling') f.y = fy + k.y;
  else if (on === 'top') { table = others.find((q) => SURFACES.has(q.kind) && new Obb(q.x, q.z, q.w / 2, q.d / 2, q.rotY).dist(f.x, f.z) < 0); f.y = table ? table.y + table.h : fy; } else if (on !== 'wall') f.y = fy;
  const P = parts(cat, f), name = (q) => (cat.kinds[q]?.name || 'вещь').toLowerCase();
  if (table) { const t = new Obb(table.x, table.z, table.w / 2 + 0.02, table.d / 2 + 0.02, table.rotY); if (P[0].corners(0.02).some(([x, z]) => t.dist(x, z) > 0)) return 'Вещь не помещается на столешнице'; }
  for (const p of P) if (p.points(on !== 'wall' ? 0.03 : p.hd > 0.13 ? 0.12 : p.hd).some(([x, z]) => !inRooms(room.rects, x, z))) return 'Вещь не помещается в комнате';
  const hole = (lv.holes || []).some((h) => P.some((p) => p.hits(new Obb((h[0] + h[2]) / 2, (h[1] + h[3]) / 2, (h[2] - h[0]) / 2, (h[3] - h[1]) / 2), 0.02))), hard = rec.colliders.filter((c) => !c.id.includes('#') && c.tag !== 'floor');
  if (on !== 'wall') for (const c of hard) if (P.some((p) => p.hits(boxOf(c), 0.03)) && (on !== 'rug' || (c.y0 < fy + 1 && c.y1 > fy + 0.05))) return ['stair', 'rail', 'post'].includes(c.tag) ? 'Мешает лестница' : 'Мешает стена';
  if (hole && on !== 'wall') return 'Здесь лестница'; if (on === 'rug') return '';
  for (const q of others) {
    if (cat.kinds[q.kind]?.on === 'rug' || (f.kind === 'curtains') !== (q.kind === 'curtains')) continue;
    const near = (SEATS.has(f.kind) && TABLES.has(q.kind)) || (SEATS.has(q.kind) && TABLES.has(f.kind)) ? 0.2 : 0.03; if (P.some((p) => parts(cat, q).some((s) => p.hits(s, near + 0.02)))) return `Мешает ${name(q.kind)}`;
  }
  if (on === 'floor') for (const w of lv.walls) for (const o of w.openings || []) if (o.kind === 'window' && f.y + f.h > fy + o.sill + 0.17) {
    const ln = Math.hypot(w.bx - w.ax, w.bz - w.az) || 1, ux = (w.bx - w.ax) / ln, uz = (w.bz - w.az) / ln; if (P.some((p) => p.hits(new Obb(w.ax + ux * o.t, w.az + uz * o.t, o.w / 2, 0.3, Math.atan2(-uz, ux)), 0.03))) return 'Вещь закроет окно';
  }
  if (on === 'floor' || (on === 'top' && !table)) for (const d of rec.doors) if (d.level === f.level && sweep(d).some(([x, z]) => P.some((p) => p.dist(x, z) < 0.02))) return 'Вещь мешает двери';
  return '';
}
/** Points a door leaf and a person in the doorway pass. */
function sweep(d) {
  const o = [], at = (x, z) => o.push(loc(d.x, d.z, d.rotY, x, z)), s = d.swing || 1;
  for (const [h, w] of d.style === 'double' ? [[-1, d.w / 2], [1, d.w / 2]] : [[d.hinge || -1, d.w]]) for (let a = 4; a < 101; a += 8) for (const t of [0.35, 0.7, 1]) at(h * d.w / 2 - h * Math.cos(a * Math.PI / 180) * w * t, s * Math.sin(a * Math.PI / 180) * w * t);
  for (const z of [-0.55, -0.3, 0.3, 0.55]) for (const x of [-0.27, 0, 0.27]) at(x, z); return o;
}
