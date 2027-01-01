/**
 * Own homes (backend/sim/builder.py, message type home_build): other plans, finishes per room, moved and bought furniture.
 *   new Homes(app).msg(m)     every message of the server; app.js loads this file with the first one
 * A home = its record of world.json (or a plan of shared/plans) + an overlay that the server has worked out. merge() does exactly what
 * Builder._merge does there, so everybody sees what he bumps into. The record object itself is changed in place: physics, prompts,
 * the camera, the board and the map all look at the same one.
 * The editor (edit.js, ui/builder.js) is loaded only when somebody opens it.
 */
const LISTS = ['levels', 'doors', 'stairs', 'features', 'furniture', 'lights', 'supports', 'colliders', 'interact'], OWN = ['w', 'd', 'comfort', 'rooms_count', 'floors_count', 'style', ...LISTS];
const json = (url) => fetch(url).then((r) => { if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.json(); });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const head = (id) => id.split('#')[0];

export const shared = (() => { const c = {}; return (k) => (c[k] ||= json(`/shared/${k}.json`).catch((e) => { delete c[k]; throw e; })); })();

/** The house without changes inside. raw: record of world.json as text, plan: file of shared/plans or null */
export function baseOf(raw, id, design, plan) {
  const b = JSON.parse(raw); if (!design) return b;
  const p = JSON.parse(JSON.stringify(plan).replaceAll('"@/', `"${id}/`).replaceAll('"@"', `"${id}"`));
  for (const k of OWN) b[k] = p[k];
  for (const k in p.porches[design.porch]) b[k] = b[k].concat(p.porches[design.porch][k]);
  Object.assign(b.style, design.style); b.x = Math.round((b.x + design.dx) * 1e3) / 1e3; b.z = Math.round((b.z + design.dz) * 1e3) / 1e3;
  return b;
}
export function merge(b, o) {
  const gone = new Set(o.gone), gi = new Set([...o.gone, ...o.goneI]);
  for (const lv of b.levels) for (const r of lv.rooms) Object.assign(r, o.rooms[r.id.split('/')[1]]);
  if (gone.size || o.furniture.length) {
    b.furniture = b.furniture.filter((f) => !gone.has(f.id)).concat(o.furniture);
    b.colliders = b.colliders.filter((c) => !gone.has(head(c.id))).concat(o.colliders);
    b.lights = b.lights.filter((q) => !gone.has(q.ref)).concat(o.lights);
  }
  if (gi.size || o.interact.length) b.interact = b.interact.filter((i) => !gi.has(i.id) && !gi.has(i.ref)).concat(o.interact);
  return b;
}

export class Homes {
  constructor(app) {
    this.app = app; this.raw = new Map(); this.have = new Map(); this.over = new Map(); this.want = new Map(); this.prev = new Map(); this.line = Promise.resolve(); this.maybe = null;
    this.ready = (async () => { while (!(app.inter && app.physics && app.mod?.buildings && app.welcomed)) await wait(120); this.timer = setInterval(() => this._here(), 400); })();
  }
  send(cmd, o = {}) { this.app.net.send('home_build', { cmd, ...o }); }

  msg(m) {
    if (m.op === 'list') { for (const b in m.v) this.want.set(b, m.v[b]); this.ready.then(() => this._fetch(Object.keys(m.v))); }
    else if (m.op === 'changed') { this.want.set(m.b, m.v); this.ready.then(() => this._fetch([m.b])); }
    else if (m.op === 'home') { this.over.set(m.b, m); this.line = this.line.then(() => this.ready).then(() => this._apply(m)).catch((e) => console.error('[homes]', m.b, e)); }
    else if (m.op === 'may') { if (this.maybe === m.b) this._button(m.yes ? m.b : null); }
    else if (m.op === 'edit' && !this.edit) { if (this.opening) this._open(m); }
    else if (m.op === 'refuse' && !this.edit) { this.opening = false; this.app.ui.toast(m.text, 'warn'); }
    else if (m.op === 'plans') this.onPlans?.(m);
    else this.edit?.msg(m);
  }
  _fetch(ids) { ids = ids.filter((b) => this.want.get(b) !== this.have.get(b)); while (ids.length) this.send('get', { ids: ids.splice(0, 60) }); }

  async _apply(m) {
    const A = this.app, b = A.inter.buildings.get(m.b); if (!b || m.v < (this.have.get(m.b) ?? 0)) return;
    if (!this.raw.has(m.b)) this.raw.set(m.b, JSON.stringify(b));
    const plan = m.design ? await shared(`plans/${m.design.plan}`) : null, was = this.prev.get(m.b), n = merge(baseOf(this.raw.get(m.b), m.b, m.design, plan), m), S = JSON.stringify;
    const shape = S(was?.design || null) !== S(m.design || null), furn = S([was?.gone || [], was?.furniture || []]) !== S([m.gone, m.furniture]), paint = S(was?.rooms || {}) !== S(m.rooms);
    this._forget(b); for (const k of [...OWN, 'x', 'z']) b[k] = n[k];
    this.prev.set(m.b, m); this.have.set(m.b, m.v); this.want.set(m.b, Math.max(m.v, this.want.get(m.b) || 0));
    if (shape || furn) this._solid(b); this._things(b);
    const B = A.mod.buildings; if (shape) { B.setRecord?.({ ...b }, 'shape'); A.rig.setBuilding?.(b); A.mod.board?.reshape?.(b.id); if (A.bstates.has(b.id)) A._applyBuilding(b.id); }
    else { if (paint) B.setRecord?.({ ...b }, 'finish'); if (furn) B.setRecord?.({ ...b }, 'furniture'); }
    this.edit?.applied(m.b, furn);
  }
  /** Walls and furniture one bumps into. */
  _solid(b) {
    const A = this.app, P = A.physics; if (!P.addArea) return; const there = !A.inter.absent.has(b.id);
    P.dropArea(b.id); P.addArea({ id: b.id, buildings: [{ ...b, initial: there ? 'built' : 'plot' }] });
    if (there) for (const d of b.doors) if (A.doorSt.get(d.id)?.open) P.setDoor?.(d.id, 1);
  }
  _forget(b) {
    const I = this.app.inter, gone = new Set();
    for (const id of [...b.interact.map((i) => i.id), ...b.levels.flatMap((l) => l.rooms.map((r) => `light:${r.id}`))]) { const o = I.byId.get(id); if (o) { gone.add(o); I.byId.delete(id); } }
    for (const d of b.doors) { const o = I.doors.get(d.id); if (o) { gone.add(o); I.doors.delete(d.id); } }
    for (const l of b.levels) for (const r of l.rooms) I.rooms.delete(r.id);
    I.items = I.items.filter((o) => !gone.has(o)); for (const [k, l] of I.grid) if (l.some((o) => gone.has(o))) I.grid.set(k, l.filter((o) => !gone.has(o)));
    if (gone.has(I.best)) I.best = null;
  }
  /** What can be used, prompts and doors: the same entries as the constructor of Interactions makes. */
  _things(b) {
    const I = this.app.inter, n = I.items.length, c = Math.cos(b.rotY || 0), s = Math.sin(b.rotY || 0);
    for (const L of b.levels) for (const r of L.rooms) I.rooms.set(r.id, { ...r, building: b, level: L.level });
    for (const it of b.interact) I._add(it, b); I._switches(b);
    for (const o of I.items.slice(n)) I._cell(o, o.x, o.z);
    for (const d of b.doors) { const r = (d.rotY || 0) + (b.rotY || 0), o = { type: 'door', id: d.id, d, b, building: b.id, level: d.level || 0, x: b.x + d.x * c + d.z * s, y: d.y, z: b.z - d.x * s + d.z * c, rotY: r, cos: Math.cos(r), sin: Math.sin(r), w: d.w }; I.doors.set(d.id, o); I._cell(o, o.x, o.z); }
  }

  // ── the way into the editor ──
  _here() {
    const A = this.app, id = A.me.building || null; if (id === this.maybe) return; this.maybe = id; this._button(null);
    if (id && A.inter.buildings.get(id)?.kind === 'house') this.send('may', { b: id });
  }
  async _button(id) {
    if (!id) { if (this.btn) { this.btn.remove(); this.btn = null; this.app.uiReal.lay?.request(); } return; } if (this.btn) return;
    const { round } = await import('../ui/dom.js'); if (this.btn || this.maybe !== id) return;
    this.btn = round('it-armchair', 'Обстановка и ремонт', () => this.open(id), 'round--decor'); this.app.uiReal.hud.tools.append(this.btn); this.app.uiReal.lay?.request();
  }
  /** For the application form (ui/mayor.js). */
  async design(id, was, palette) { await this.ready; const m = await import('./design.js'); return m.design(this, id, was, palette); }
  open(id) { if (this.edit || this.opening) return; this.opening = true; setTimeout(() => { this.opening = false; }, 5000); this.send('open', { b: id }); }
  async _open(m) {
    const A = this.app; if (this.edit || A.dead || A.me.building !== m.b) { this.opening = false; return; }
    try { const [{ Edit }, cat] = await Promise.all([import('./edit.js'), shared('furnish')]); this.edit ||= new Edit(this, m, cat); } catch (e) { console.error('[homes] editor', e); A.ui.toast('Не удалось открыть обстановку, попробуйте ещё раз', 'warn'); }
    this.opening = false;
  }
}
