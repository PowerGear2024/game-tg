/**
 * One flat of a block (`b_012/17`) in the form of a house with one storey, for the home editor; twin of Builder._flat on the server.
 *   flatOf(roomId) → flat id | null · blockOf(app, flatId) → compact record while its chunk is loaded · flatRec(app, flatId, overlay) → record
 */
import { expand, units } from '../buildings/expand.js';

export const flatOf = (room) => { const a = String(room || '').split('/'); return a.length === 3 && /^\d+$/.test(a[1]) ? `${a[0]}/${a[1]}` : null; };
export function blockOf(app, id) { const b = app.stream?.house.get(id.split('/')[0]) || app.inter.buildings.get(id.split('/')[0]); return b ? b.compact || b : null; }

const kept = { key: '', rec: null };
export function flatRec(app, id, o) {
  const c = blockOf(app, id), no = +id.split('/')[1]; if (!c) return null; const key = `${id}|${o?.v ?? 0}`; if (kept.key === key) return kept.rec;
  const u = units(c).find((q) => q[0] === no); if (!u) return null; const [, e, f] = u, S = app.stream, x = expand({ ...c, over: o ? { [no]: o } : undefined }, { templates: S.tpl, arch: S.arch }, { storey: f, entrance: e }), pre = `${id}/`, own = (o) => o.id.startsWith(pre), at = x.levels[f];
  const lv = { ...at, rooms: at.rooms.filter(own), walls: at.walls.filter((w) => w.room.startsWith(pre) || (w.room2 || '').startsWith(pre)) }, R = lv.rooms.flatMap((r) => r.rects);
  const rec = { id, kind: 'flat', x: c.x, z: c.z, rotY: c.rotY || 0, w: c.w, d: c.d, levels: [lv], stairs: [], features: [], supports: [], box: { x0: Math.min(...R.map((q) => q[0])), z0: Math.min(...R.map((q) => q[1])), x1: Math.max(...R.map((q) => q[2])), z1: Math.max(...R.map((q) => q[3])) } };
  for (const k of ['furniture', 'doors', 'lights', 'interact']) rec[k] = x[k].filter(own); rec.colliders = x.colliders.filter((o) => (own(o) || !o.id.includes('#')) && (o.level ?? f) === f);
  kept.key = key; kept.rec = rec; return rec;
}
