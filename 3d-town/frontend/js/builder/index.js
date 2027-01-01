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

import { flatOf } from './flat.js';
import { expand } from '../buildings/expand.js';

export const shared = (() => { const c = {}; return (k) => (c[k] ||= json(`/shared/${k}.json`).catch((e) => { delete c[k]; throw e; })); })();

/** The house without changes inside. raw: record of world.json as text, plan: file of shared/plans or null */
export function baseOf(raw, id, design, plan) {
  const b = JSON.parse(raw); if (!design) return b;
  const p = JSON.parse(JSON.stringify(plan).replaceAll('"@/', `"${id}/`).replaceAll('"@"', `"${id}"`));
  for (const k in p.porches[design.porch]) p[k] = p[k].concat(p.porches[design.porch][k]);
  const q = b.y ? expand({ id, y: b.y, arch: id }, { arch: { [id]: p } }) : p; for (const k of OWN) b[k] = q[k]; // on a hill every height moves with the ground of the lot
  Object.assign(b.style, design.style); b.x = Math.round((b.x + design.dx) * 1e3) / 1e3; b.z = Math.round((b.z + design.dz) * 1e3) / 1e3;
  return b;
}
export function merge(b, o) {
  const gone = new Set(o.gone), gi = new Set([...o.gone, ...o.goneI]);
  for (const lv of b.levels) for (const r of lv.rooms) Object.assign(r, o.rooms[r.id.split('/').pop()]);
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
    this.app = app; this.raw = new Map(); this.have = new Map(); this.over = new Map(); this.want = new Map(); this.prev = new Map(); this.line = Promise.resolve(); this.maybe = null; this.flats = new Map(); this.asked = new Set(); this.seen = new Map();
    this.ready = (async () => { while (!(app.inter && app.physics && app.mod?.buildings && app.welcomed)) await wait(120); this.timer = setInterval(() => { this._here(); this._blocks(); }, 400); })();
  }
  _want(b, v) { this.want.set(b, v); if (b.includes('/')) { const k = b.split('/')[0]; if (!this.flats.has(k)) this.flats.set(k, new Set()); this.flats.get(k).add(b); } }
  /** The home I am in: a house or a flat. */
  place() { const { me } = this.app; return flatOf(me.room) || me.building || null; }
  /** Record of a house that is loaded around the player, else undefined. */
  house(id) { return this.app.inter?.buildings.get(id); }
  send(cmd, o = {}) { this.app.net.send('home_build', { cmd, ...o }); }

  msg(m) {
    if (m.op === 'home' && !m.b.includes('/')) this.ready.then(() => this.app.mod.buildings.setFarHome?.(m)); // the town from afar, loaded or not
    if (m.op === 'list') { for (const b in m.v) this._want(b, m.v[b]); this.ready.then(() => this._fetch(Object.keys(m.v).filter((b) => !b.includes('/')))); }
    else if (m.op === 'changed') { this._want(m.b, m.v); this.ready.then(() => (m.b.includes('/') ? this._blocks() : this._fetch([m.b]))); }
    else if (m.op === 'home' && m.b.includes('/')) { this.over.set(m.b, m); this.have.set(m.b, m.v); this.ready.then(() => this._blocks()); }
    else if (m.op === 'home' && this.app.stream) { if (m.v >= (this.over.get(m.b)?.v ?? 0)) this.over.set(m.b, m); this.ready.then(() => this._blocks()); }
    else if (m.op === 'home') { this.over.set(m.b, m); this.line = this.line.then(() => this.ready).then(() => this._apply(m)).catch((e) => console.error('[homes]', m.b, e)); }
    else if (m.op === 'may') { if (this.maybe === m.b) this._button(m.yes ? m.b : null); }
    else if (m.op === 'edit' && !this.edit) { if (this.opening) this._open(m); }
    else if (m.op === 'refuse' && !this.edit) { this.opening = false; this.app.ui.toast(m.text, 'warn'); }
    else if (m.op === 'plans') this.onPlans?.(m);
    else if (m.op === 'plots') this.app.ui.plots?.(m.list);
    else this.edit?.msg(m);
  }
  /** Flats: the overlay hangs on the compact record of the block, where renderer, physics and Interactions find it. Blocks come and go with their chunks. */
  _blocks() {
    const S = this.app.stream; if (!S || !this.want.size) return; const ids = [];
    for (const c of S.live) if ((c.solid === 2 || c.view === 2) && c.solid !== 1 && c.view !== 1) for (const b of c.part?.buildings || []) {
      const h = this.over.get(b.id); if (h && (this.seen.get(b.id) !== b || this.have.get(b.id) !== h.v)) { if (this.seen.get(b.id) !== b) { this.prev.delete(b.id); this.have.delete(b.id); } this.line = this.line.then(() => this._apply(h, b, c)).catch((e) => console.error('[homes]', b.id, e)); this.seen.set(b.id, b); this.have.set(b.id, h.v); continue; }
      const m = this.flats.get(b.id); if (!m) continue; const k = b.compact || b; let fresh = false;
      for (const id of m) { if (this.edit?.look && this.edit.b === id) continue; const o = this.over.get(id), no = id.split('/')[1]; if (!o || o.v < this.want.get(id)) { if (!this.asked.has(`${id}@${this.want.get(id)}`)) { this.asked.add(`${id}@${this.want.get(id)}`); ids.push(id); } } if (o && k.over?.[no] !== o) { k.over = { ...k.over, [no]: o }; fresh = true; } }
      if (fresh) this._flat(k);
    }
    if (ids.length) this._fetch(ids);
  }
  _flat(k) {
    const { app } = this, S = app.stream; app.mod.buildings.setRecord(k); const I = S.inner; if (I && (I.b.compact || I.b).id === k.id) { const [f, e] = I.id.split('@')[1].split('.').map(Number); for (const _ of S._closeStorey(I)) void _; for (const _ of S._openStorey(I.id, I.b, I.c, f, e)) void _; }
    if (this.edit?.b.startsWith(`${k.id}/`)) this.edit.applied(this.edit.b, true);
  }
  _fetch(ids) { ids = ids.filter((b) => this.want.get(b) !== this.have.get(b)); while (ids.length) this.send('get', { ids: ids.splice(0, 60) }); }

  /** In the big city a house comes and goes with its chunk `c`: its fresh record `b` is changed once more each time. */
  async _apply(m, b = this.app.inter.buildings.get(m.b), c = null) {
    const A = this.app; if (!b || m.v < (this.have.get(m.b) ?? 0)) return;
    if (!this.raw.has(m.b)) this.raw.set(m.b, JSON.stringify(b));
    const plan = m.design ? await shared(`plans/${m.design.plan}`) : null, was = this.prev.get(m.b), n = merge(baseOf(this.raw.get(m.b), m.b, m.design, plan), m), S = JSON.stringify;
    const shape = S(was?.design || null) !== S(m.design || null), furn = S([was?.gone || [], was?.furniture || []]) !== S([m.gone, m.furniture]), paint = S(was?.rooms || {}) !== S(m.rooms);
    if (c && c.part?.buildings.includes(b) !== true) { this.seen.delete(m.b); return; }
    if (!c) this._forget(b); for (const k of [...OWN, 'x', 'z']) b[k] = n[k];
    this.prev.set(m.b, m); this.have.set(m.b, m.v); this.want.set(m.b, Math.max(m.v, this.want.get(m.b) || 0));
    if (c) { if (c.solid === 2) this._reseat(c); else if (c.solid) this.seen.delete(m.b); } else { if (shape || furn) this._solid(b); this._things(b); }
    const B = A.mod.buildings; if (shape) { B.setRecord?.({ ...b }, 'shape'); A.rig.setBuilding?.(b); A.mod.board?.reshape?.(b.id); if (A.bstates.has(b.id)) A._applyBuilding(b.id); }
    else { if (paint) B.setRecord?.({ ...b }, 'finish'); if (furn) B.setRecord?.({ ...b }, 'furniture'); }
    this.edit?.applied(m.b, furn);
  }
  /** A loaded chunk of the big city with a changed house: the same way out and in as in stream.js. */
  _reseat(c) { const A = this.app, P = c.part; A.inter.removePart(c.key); for (const _ of A.inter.addPart(c.key, P, P.buildings)) void _; A.physics.dropArea(c.key); A.physics.addArea(P); A._partIn(P); }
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
    const A = this.app, id = this.place(); if (id === this.maybe) return; this.maybe = id; this._button(null);
    if (id && (id.includes('/') || A.inter.buildings.get(id)?.kind === 'house')) this.send('may', { b: id });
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
    const A = this.app; if (this.edit || A.dead || this.place() !== m.b) { this.opening = false; return; }
    try { const [{ Edit }, cat] = await Promise.all([import('./edit.js'), shared('furnish')]); this.edit ||= new Edit(this, m, cat); } catch (e) { console.error('[homes] editor', e); A.ui.toast('Не удалось открыть обстановку, попробуйте ещё раз', 'warn'); }
    this.opening = false;
  }
}
