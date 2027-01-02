// @ts-check
/**
 * The metro on the client: solids of the stations, trains by the clock of the server, what is drawn below the street and its light. Owner: TRANSPORT.
 * Server: backend/sim/metro.py. Pictures: hall.js. The cars are cars like the trams (index.js), numbers from 100; `ride` and everything aboard is done there.
 */
import * as THREE from 'three';
import { G, clamp } from '../lib/shared.js';
import { E } from '../env/patch.js';
import { Way } from './ways.js';
import { Trams } from './trams.js';
import { station, hall, tunnel, materials, COLORS } from './hall.js';
import { cutHole } from './hole.js';
import { localizeKharkiv } from '../ui/citymap-kharkiv.js';

const uk = (s) => (s ? (localizeKharkiv(null, s, 'uk') || s) : '');
const LOW = 2.7, UP = 0.9, W_ST = 1.7, HALF_P = 4.3, WALL = 7.1, SEG = 6, SHOW = 34;
const SLOPE = 0.6, DEEP = 4.6, ROOM = 9.0, GATE = 4.2, HALL_H = 4.6, LEN = 48.0, SHAFT = 3.9, ASIDE = 24.0, W_ROOM = 4.2;

/** Expand compact server plan spec {deep, twin, cols} into exact same solids as backend/sim/metro.py:plan(). */
function expandPlan(p) {
  if (p && p.b) return p;
  const deep = p.deep, twin = Boolean(p.twin), columns = p.cols?.length ? p.cols : [1];
  const b = [], s = [];
  const V = -deep, z1 = UP - deep / SLOPE, z2 = z1 - ROOM, P = V - DEEP;
  const zh = z2 - SHAFT, z3 = z2 - DEEP / SLOPE, zb = zh - LEN, gate = z1 - GATE;
  const r2 = (v) => Math.round(v * 100) / 100;
  const box = (x0, x1, za, zb_, y0, y1) => b.push([r2((x0 + x1) / 2), r2((za + zb_) / 2), r2(Math.abs(x1 - x0) / 2), r2(Math.abs(zb_ - za) / 2), r2(y0), r2(y1)]);
  const floor = (x0, x1, za, zb_, y, y1 = y) => { const lo = Math.min(za, zb_), hi = Math.max(za, zb_); s.push([r2((x0 + x1) / 2), r2((lo + hi) / 2), r2(Math.abs(x1 - x0) / 2), r2((hi - lo) / 2), r2(y), r2(y1)]); };

  floor(-W_ST, W_ST, UP, z1, V, 0);
  for (const k of [-1, 1]) box(k * W_ST, k * (W_ST + 0.3), UP + 0.25, z1, V - 1, -0.02);
  let z = -3.35;
  while (z > z1) {
    const e = Math.max(z1, z - 1.2), y = (z - UP) * SLOPE + LOW;
    if (y < -0.3) box(-W_ST, W_ST, z, e, y, Math.max(y + 0.1, Math.min(y + 2.0, -0.05)));
    z = e;
  }
  box(-2.1, 2.1, -3.5, -3.2, -0.12, 3.1);
  const cols = [];
  const halls = /** @type {Array<[number, boolean]>} */ ([[0, true], ...(twin ? [[ASIDE, false]] : [])]);
  for (const [hx, street] of halls) {
    cols.push([]);
    const za = street ? z1 : gate - 0.4;
    floor(hx - W_ROOM, hx + W_ROOM, za, z2, V);
    box(hx - W_ROOM - 0.3, hx + W_ROOM + 0.3, za + 0.3, z2 - 0.3, V + LOW, V + LOW + 1.7);
    for (const k of [-1, 1]) {
      if (street) box(hx + k * W_ST, hx + k * (W_ROOM + 0.3), za, za + 0.3, V - 0.5, V + LOW);
      box(hx + k * W_ST, hx + k * (W_ROOM + 0.3), z2, z2 - 0.3, V - 0.5, V + LOW);
      const hole = twin && (k > 0) === street;
      if (hole) {
        box(hx + k * W_ROOM, hx + k * (W_ROOM + 0.3), za, gate - 1.4, V - 0.5, V + LOW);
        box(hx + k * W_ROOM, hx + k * (W_ROOM + 0.3), gate - 4.2, z2, V - 0.5, V + LOW);
      } else {
        box(hx + k * W_ROOM, hx + k * (W_ROOM + 0.3), za, z2, V - 0.5, V + LOW);
      }
    }
    if (!street) box(hx - W_ROOM - 0.3, hx + W_ROOM + 0.3, za, za + 0.3, V - 0.5, V + LOW);
    floor(hx - W_ST, hx + W_ST, z2, z3, P, V);
    for (const k of [-1, 1]) {
      box(hx + k * W_ST, hx + k * (W_ST + 0.2), z2, zh, P - 0.5, V + LOW);
      let zz = zh;
      while (zz > z3 + 0.01) {
        const e = Math.max(z3, zz - 1.0);
        box(hx + k * W_ST, hx + k * (W_ST + 0.15), zz, e, P - 0.2, V + (zz - z2) * SLOPE + 1.0);
        zz = e;
      }
      box(hx + k * W_ST, hx + k * (HALF_P + 0.3), zh, zh + 0.3, P - 0.5, P + HALL_H);
      box(hx + k * (HALF_P - 0.25), hx + k * (HALF_P - 0.15), zh, zb, P - 0.3, P + 1.25);
      box(hx + k * WALL, hx + k * (WALL + 0.4), zh + 1, zb - 1, P - 1.5, P + HALL_H);
    }
    box(hx - W_ST, hx + W_ST, z2, zh, V + LOW, V + LOW + 1.5);
    box(hx - HALF_P, hx + HALF_P, zb, zb - 0.3, P - 0.5, P + HALL_H);
    box(hx - WALL - 0.4, hx + WALL + 0.4, zh + 0.3, zb - 0.3, P + HALL_H, P + HALL_H + 1.8);
    floor(hx - HALF_P, hx + HALF_P, zh, zb, P);
    if (columns[cols.length - 1]) {
      for (let i = 0; i < 7; i++) {
        for (const k of [-1, 1]) {
          const zc = zh - 7.0 - 6.0 * i;
          box(hx + k * 2.25, hx + k * 2.95, zc - 0.4, zc + 0.4, P, P + HALL_H);
          cols[cols.length - 1].push([r2(k * 2.6), r2(zc)]);
        }
      }
    }
  }
  box(-W_ROOM, W_ROOM, gate - 0.16, gate + 0.16, V - 0.1, V + 1.1);
  if (twin) {
    const a = gate - 1.4, c = gate - 4.2, x0 = W_ROOM, x1 = ASIDE - W_ROOM;
    floor(x0 - 0.1, x1 + 0.1, a, c, V);
    box(x0, x1, a, a + 0.3, V - 0.5, V + LOW);
    box(x0, x1, c, c - 0.3, V - 0.5, V + LOW);
    box(x0, x1, a, c, V + LOW - 0.2, V + LOW + 1.5);
  }
  return { b, s, cols, V: r2(V), P: r2(P), z1: r2(z1), z2: r2(z2), z3: r2(z3), zh: r2(zh), zb: r2(zb), gate: r2(gate), up: r2(UP), twin };
}
const coins = (n) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? 'монета' : n % 10 > 1 && n % 10 < 5 && (n % 100 < 10 || n % 100 > 20) ? 'монети' : 'монет'}`;
const _m = new THREE.Matrix4(), _q = [0, 0, 0], _r = [0, 0, 0], _v = new THREE.Vector3();

export class Metro {
  constructor(T, net, Car) {
    if (Array.isArray(net?.plans)) net.plans = net.plans.map(expandPlan);
    this.T = T; this.app = T.app; this.net = net; this.fare = net.fare; this.below = false; this.k = 0; this.cars = []; this.views = new Map(); this.halls = new Map(); this.said = '';
    /** @type {THREE.Vector3 | undefined} */ this._fv = undefined;
    /** @type {Record<string, any> | undefined} */ this._b = undefined;
    this.app.rig.roof = (p, f) => this._roof(p, f); this.stations = net.stations.map((s, i) => ({ ...s, i, c: Math.cos(s.rot), s: Math.sin(s.rot), plan: net.plans[s.plan] })); this.ways = net.ways.map((d) => new Way(d, net));
    for (const w of this.ways) for (let j = 0; j < w.count; j++) for (let i = 0; i < net.cars; i++) { const c = new Car(net.no + this.cars.length, w); Object.assign(c, { M: this, metro: true, got: true, phase: w.phase + j * net.headway, off: ((net.cars - 1) / 2 - i) * net.pitch, nth: i, run: j, row: (w.n - 1) * 2 + w.way, dir: 0 }); c.move = Metro.move; this.cars.push(c); }
    for (const s of this.stations) this.app.physics.addArea(this._part(s));
    this.group = new THREE.Group(); this.group.name = 'metro'; this.group.visible = false; this.app.scene.add(this.group); this.mats = materials();
  }
  /** A car, this way and run, at a moment of the server's clock. @this {any} */
  static move(now, dt) {
    const w = this.line, tau = now / 1000 + this.phase, s = w.sAt(tau) + this.off, [c, here] = w.callAt(tau), t = w.wrap(tau); this.active = t < w.end; this.show = tau; this.call = c;
    const v = Math.abs(s - this.s) / Math.max(dt, 1e-3); this.v = v > 40 ? 0 : this.v + (v - this.v) * (1 - Math.exp(-8 * dt)); this.s = s; this.last = here && c[2] === w.stops.length - 1; this.side = here && t >= c[0] + 0.5 && t <= (this.last && !this.M.full(this) ? c[0] + 7 : c[1] - 1.3) ? -1 : 0; this.lead = this.nth === 0 ? 1 : 0; this.open[0] = this._slide(this.open[0], this.side < 0, dt); this.pose();
  }
  world(s, x, y, z) { return [s.x + x * s.c + z * s.s, s.y + y, s.z - x * s.s + z * s.c]; }
  local(s, x, z) { const dx = x - s.x, dz = z - s.z; return [dx * s.c - dz * s.s, dx * s.s + dz * s.c]; }
  _part(s) {
    const P = s.plan, at = (x, z) => { const q = this.world(s, x, 0, z); return { x: q[0], z: q[2], rotY: s.rot }; }, h = at(0, (UP - 3.35) / 2);
    return { id: `metro:${s.ref}`, forbid: [{ x: h.x, z: h.z, w: 2 * W_ST, d: UP + 3.35, rotY: s.rot }], colliders: P.b.map(([x, z, hw, hd, y0, y1]) => ({ t: 'b', ...at(x, z), hw, hd, y0: y0 + s.y, y1: y1 + s.y, surf: 'stone' })), supports: P.s.map(([x, z, hw, hd, y0, y1]) => ({ ...at(x, z), hw, hd, y: y0 + s.y, surf: 'stone', ...(y0 !== y1 ? { kind: 'ramp', y1: y1 + s.y } : { kind: 'flat' }) })) };
  }
  car(no) { return this.cars[no - this.net.no]; }
  /** Which station, and where in it: [station, x, z (its frame), y from the pavement] */
  at(x, y, z) {
    for (const s of this.stations) { if ((x - s.x) ** 2 + (z - s.z) ** 2 > 8100) continue; const [lx, lz] = this.local(s, x, z), w = s.plan.twin ? 12 : 0; if (y < s.y - 0.25 && lz < UP && lz > s.plan.zb - 1 && Math.abs(lx - w) < w + WALL + 0.5) return [s, lx, lz, y - s.y]; }
    return null;
  }

  // ---- every frame
  update(dt, now) {
    const { app, T } = this, me = app.me, r = T.ride?.car.metro ? T.ride : null, at = (this.here = r ? null : this.at(me.x, me.y, me.z)); this.ride = r;
    for (const c of this.cars) if (r || at) c.move(now, dt);
    if (r) { this.goal = this.net.halls[r.car.line.halls[r.car.call[2]]]; this._announce(r.car); } else this.goal = null;
    this.below = Boolean(r || at); if (at) { const C = app.camera.position; this.eye = this.local(at[0], C.x, C.z)[1] < -3.5 && C.y < at[0].y - 0.2; }
    const mine = app.rig.mode === 'follow'; // the view from above shows the city as ever
    this.deep = Boolean(mine && (r || (at && at[3] < -2.6 && this.eye))); // deep: under the earth, the city is out of sight
    this.k = !mine ? 0 : r ? 1 : at ? clamp((-at[3] - 0.6) / 3, 0, 1) : 0; this.porch = r || at ? null : this.stations.find((s) => { if (Math.abs(s.x - me.x) > 12 || Math.abs(s.z - me.z) > 12 || Math.abs(me.y - s.y) > 1) return false; const q = this.local(s, me.x, me.z); return Math.abs(q[0]) < 2.4 && q[1] > -3.4 && q[1] < 8.5; }) || null; app.rig.below = r ? 2 : at || this.porch && this.local(this.porch, me.x, me.z)[1] < 3.6 ? 1 : 0;
  }
  /** The eye of somebody in the pavilion or below: under the roof, over the steps, then under the ceiling; it never looks out of the pavement behind the back wall. */
  _roof(pos, f) {
    const s = this.here?.[0] || this.porch; if (!s) return; const P = s.plan, [lx, lz] = this.local(s, pos.x, pos.z), [fx, fz] = this.local(s, f.x, f.z), fy = f.y - s.y, low = P.V + LOW - 0.75, Z = -3.1, R = 2.35, ceil = (z) => (z > P.z1 ? Math.max(low, Math.min(-0.12, (z - UP) * 0.6 + LOW) - 0.7) : z > P.zh ? low : -1);
    if (fz <= Z || fy < P.V + 1.9) {
      if (lz < Z) pos.y = Math.min(pos.y, s.y + ceil(lz));
      if (fz < P.z1 && lz > P.z1) pos.y = Math.min(pos.y, f.y + ((P.V + 2.05 - fy) * (lz - fz)) / (P.z1 - fz));
      if (fz <= P.zh + 1.0 && fy < P.P + 2.8) {
        const hs = (s.halls || []).map((i) => this.net.halls[i]).filter(Boolean);
        const hall = hs.reduce((b, h) => (!b || Math.abs(fx - h.hx) < Math.abs(fx - b.hx) ? h : b), null);
        const hx = hall ? hall.hx : 0, hi = hall ? s.halls.indexOf(this.net.halls.indexOf(hall)) : 0;
        const hasCols = Boolean(P.cols?.[hi]?.length);
        const padX = hasCols ? 2.05 : HALF_P - 0.55;
        const clx = clamp(lx, hx - padX, hx + padX);
        const clz = clamp(lz, P.zb + 0.8, P.zh - 0.5);
        if (clx !== lx || clz !== lz) {
          const q = this.world(s, clx, 0, clz);
          pos.x = q[0]; pos.z = q[2];
        }
        pos.y = clamp(pos.y, s.y + P.P + 0.6, s.y + P.P + 4.0);
      }
      return;
    } // below the board at the foot of the stairs
    let y = pos.y - s.y; const dx = lx - fx, dz = lz - fz;
    if (Math.abs(fx) < 2.05 && fz < 3.5) { const out = Math.min(1, (2.1 - Math.sign(dx) * fx) / (Math.abs(dx) || 1e-6), dz > 0 ? (3.55 - fz) / dz : 9); y = Math.min(y, fy + Math.max(0.1, R - fy) / out); }
    else if (lz < 3.6) y -= Math.max(0, y - R) * clamp((2.7 - Math.abs(lx)) / 0.6, 0, 1); // he walks out, the eye still looks through the door
    if (lz >= Z || Math.abs(lx) > 2.1) { pos.y = s.y + y; return; }
    const u = clamp((0.9 - fy) / 0.8, 0, 1), e = clamp(u * 2 - 1, 0, 1), d = clamp(u * 2, 0, 1), k = Math.min(1, (fz - Z) / (fz - lz)), x = fx + dx * (k + (1 - k) * e), z = Z + (lz - Z) * e, h = fy + (y - fy) * (k + (1 - k) * e), q = this.world(s, clamp(x, -1.3, 1.3), 0, z);
    pos.set(q[0], s.y + h + (Math.min(h, ceil(z)) - h) * d, q[2]);
  }
  _announce(c) {
    const next = c.line.stops[c.call[2]].name, L = c.line.stops.length - 1, key = `${next}${c.side ? 1 : 0}`; if (key === this.said) return; const first = !this.said; this.said = key; this.app._psig = null;
    if (c.side) this.app.audio.play?.('door'); else if (!first) { this._chime(); if (c.call[2] === L) this.app.ui.toast(`Следующая станция «${next}», конечная`, 'info'); }
  }
  _chime() { const a = this.app.audio; if (!a.ok) return; const o = a._out(this.app.me, 0.3); if (o) [[784, 0], [659, 0.28], [523, 0.56]].forEach(([f, at]) => a._tone(o, f, 0.9, { at, gain: 0.35, attack: 0.01 })); }
  /** Where the streets are wanted: on the way already those round the next station. */
  ahead() { const q = this.goal && this.stations[this.goal.st]; return q ? q : null; }

  // ---- pictures
  _station(i) { let g = this.views.get(i); if (!g) { const s = this.stations[i]; g = station(this.net, i, this.mats); this._place(g, s); this.views.set(i, g); } return g; }
  /** A hall is built in parts beforehand, near its entrance or on the way to it: undefined until it is there. */
  _hall(i) {
    const g = this.halls.get(i); if (g || this.halls.has(i)) return g; this.halls.set(i, null);
    this.app.perf.jobs.add(hall(this.net, i, this.mats), { prio: 0, name: `hall ${i}`, owner: 'metro' }).done.then((h) => { if (!h) { this.halls.delete(i); return; } const q = /** @type {any} */ (new THREE.Group()); q.add(h); q.boards = h.boards; this._place(q, this.stations[this.net.halls[i].st]); this.halls.set(i, q); q.visible = false; });
    return undefined;
  }
  _place(g, s) { g.position.set(s.x, s.y, s.z); g.rotation.y = s.rot; g.updateMatrixWorld(true); this.group.add(g); }
  /** The ground gets its hole when a piece of it has been built. */
  _holes() {
    const live = this.app.mod.terrain?.city?.live; if (!live) return;
    for (const s of this.stations) { if (Math.hypot(s.x - this.app.me.x, s.z - this.app.me.z) > 150) continue; const q = this.world(s, 0, 0, (UP - 3.35) / 2); for (const c of live.values()) { if (Math.abs(c.ix * 64 + 32 - q[0]) > 36 || Math.abs(c.iz * 64 + 32 - q[2]) > 36) continue; for (const o of [c.base, c.detail]) if (o && !(o.userData.holes ||= new Set()).has(s.i)) { o.userData.holes.add(s.i); try { cutHole(o.geometry, q[0], q[2], s.c, s.s, W_ST, (UP + 3.35) / 2); } catch (e) { this.app._complain('metro.hole', e); } } } }
  }
  draw(dt) {
    const { app } = this, me = app.me, cam = app.camera.position, r = this.ride, at = this.here; if ((this.t = (this.t || 0) - dt) <= 0) { this.t = 0.3; this._holes(); this._near = this.stations.filter((s) => Math.hypot(s.x - me.x, s.z - me.z) < 45); for (const s of this._near) if (Math.hypot(s.x - me.x, s.z - me.z) < 22) this._hall(s.halls[0]); if (r) this._hall(r.car.line.halls[r.car.call[2]]); }
    const shown = new Set(), rooms = new Set(); if (!r) for (const s of this._near || []) rooms.add(s.i); if (at && at[3] < -2.6) { const s = at[0]; rooms.add(s.i); for (const h of s.halls) { const H = this.net.halls[h]; if (Math.abs(at[1] - H.hx) < 9 && at[2] < s.plan.z1 + 2) shown.add(h); } }
    if (r) { const w = r.car.line, s = r.car.s; w.stops.forEach((q) => { if (Math.abs(q.s - s) < 85) shown.add(q.hall); }); } // the hall is there before its light is seen
    for (const i of rooms) this._station(i); for (const i of shown) this._hall(i); for (const [i, g] of this.views) { g.visible = rooms.has(i); g.day.visible = this.deep; } for (const [i, g] of this.halls) { if (!g) continue; g.visible = shown.has(i); if (!g.visible) continue; this._boards(g, this.stations[this.net.halls[i].st]); }
    for (const i of rooms) { const g = this.views.get(i); this._boards(g, this.stations[i]); if (app.scene.fog) g.day.material.color.copy(app.scene.fog.color); }
    this.group.visible = rooms.size + shown.size > 0 || Boolean(r);
    // tunnels: round the train, and behind the mouths of the hall in which one stands
    const seg = []; const add = (w, from, to) => { for (let s = Math.ceil(from / SEG) * SEG; s <= to; s += SEG) if (!w.stops.some((q) => Math.abs(q.s - s) < 24 + SEG / 2)) seg.push([w, s]); };
    if (r) add(r.car.line, r.car.s - 42, r.car.s + 78); else for (const h of shown) for (const w of this.ways) for (const q of w.stops) if (q.hall === h) { add(w, q.s - 62, q.s - 24); add(w, q.s + 24, q.s + 62); }
    if (seg.length && !this.tube) { this.tube = tunnel(this.mats); this.group.add(this.tube); } if (this.tube) { const t = this.tube, n = Math.min(seg.length, 90); for (let i = 0; i < n; i++) { const [w, s] = seg[i]; w.point(0, s - 3, _q); w.point(0, s + 3, _r); const ux = _r[0] - _q[0], uy = _r[1] - _q[1], uz = _r[2] - _q[2], l = Math.hypot(ux, uz) || 1, k = uy / l; _m.set(uz / l, 0, ux / l, (_q[0] + _r[0]) / 2, 0, 1, k, (_q[1] + _r[1]) / 2, -ux / l, 0, uz / l, (_q[2] + _r[2]) / 2, 0, 0, 0, 1); t.setMatrixAt(i, _m); } t.count = n; t.visible = n > 0; t.instanceMatrix.needsUpdate = true; }
    // trains
    const list = []; if (this.below) for (const c of this.cars) { if (!c.active) continue; const mine = r && c.line === r.car.line && c.run === r.car.run; if (!mine && !(shown.size && c.line.stops.some((q) => shown.has(q.hall) && Math.abs(q.s - c.s) < 66))) continue; if (Math.hypot(c.x - cam.x, c.z - cam.z) > 95) continue; list.push(c); if (!mine) c.cut = this._cut(c); else if (c !== r.car) { c.cut = null; this.T.cutaway(c); } }
    if (list.length && !this.trains) { const lines = []; for (const w of this.ways) if (!w.way) lines[w.n - 1] = { n: w.n, color: COLORS[w.n], stops: w.stops }; const tr = /** @type {any} */ (new Trams(app.ctx, { cars: { length: 20 } }, lines, 'metro')); tr.nearM = 200; this.trains = tr; this.group.add(this.trains.group); } this.list = list.slice(0, 18); this.trains?.draw(this.list);
  }
  /** Where the hero and the name over his head are on the screen: down here the camera is lower than in the street, and the HUD lays its boards past him. */
  figure() {
    if (!this.below) return null; const { camera: cam, me } = this.app, W = innerWidth, H = innerHeight, v = (this._fv ||= new THREE.Vector3()), at = (y) => (v.set(me.x, me.y + y, me.z).project(cam).z > 1 ? null : [((v.x + 1) / 2) * W, ((1 - v.y) / 2) * H]), a = at(1.95), b = at(0); if (!a || !b) return null;
    const y = Math.max(0, a[1]), h = Math.min(b[1] + 10 - y, H * 0.56), w = Math.max(56, (b[1] - a[1]) * 0.44); return h > 0 ? { x: b[0] - w / 2, y, w, h } : null;
  }
  _boards(g, s) { const a = this.local(s, this.app.camera.position.x, this.app.camera.position.z)[1], b = this.local(s, this.app.me.x, this.app.me.z)[1]; for (const q of g.boards) { const z = q.userData.z; q.visible = (a > z - 0.3 && a < z + 0.3 ? 0 : (a - z) * (b - z)) > 0 || Math.abs(a - z) > 12; } }
  /** A train between the viewer and the player is opened. */
  _cut(c) { const a = this.app; if (Math.hypot(c.x - a.me.x, c.z - a.me.z) > 16 || !this.T._hides(c)) return null; this.T.cutaway(c); return c.cut; }

  /** Instead of env.render(): below the earth the city is not drawn, and the light is that of the lamps. */
  render(env) {
    if (!this.below || !env.sun || this.app.rig.mode !== 'follow') { env.render(); return; }
    const { scene, renderer } = this.app, k = this.k, hid = [], set = [], keep = (o, key, v) => { set.push([o, key, o[key]]); o[key] = v; }, mix = (o, key, v) => keep(o, key, o[key] + (v - o[key]) * k), vis = (o) => { if (o.visible) { hid.push(o); o.visible = false; } };
    const tun = this.ride && !this.ride.car.line.stops.some((q) => Math.abs(q.s - this.ride.car.s) < 30) ? 0.55 : 1; this.tun = (this.tun ?? 1) + (tun - (this.tun ?? 1)) * 0.04;
    if (this.deep) { const mine = this._keepers(); for (const o of scene.children) if (!mine.has(o) && o !== env.group) vis(o); for (const o of env.group.children) if (o !== env.sun && o !== env.sun.target && o !== env.hemi && o !== env.lights.group) vis(o); for (const o of env.lights.group.children) if (!o.isLight) vis(o); }
    if (this.k > 0.12 && !this.deep) for (const o of scene.children) if (o.name === 'env-weather') vis(o); // no snow under the ceiling
    for (const l of env.lights.pool) { const o = l.light || l.l || l; if (o.isLight) mix(o, 'intensity', 0); }
    const sc = env.sun.color.clone(), hc = env.hemi.color.clone(), hg = env.hemi.groundColor.clone(), D = env.lightDir.clone(), fogC = env.fog.color.clone(), U = /** @type {Array<[any, number]>} */ ([E.lampRect, E.cloudSh, E.fogSun, E.fogGlow, E.skyZ, E.skyS].map((u) => [u, u.w])), sky = /** @type {Array<[any, number, number, number]>} */ ([E.skyZ, E.skyH, E.skyB].map((u) => [u, u.x, u.y, u.z])), g = /** @type {Array<[any, number]>} */ ([G.wet, G.snow, G.lamps, G.night].map((u) => [u, u.value])), p = env.post.final.uniforms, P = ['expo', 'sat', 'con', 'vig'].filter((q) => p[q]).map((q) => [p[q], p[q].value]);
    env.sun.color.lerp(_w.set('#fff1d8'), k); env.hemi.color.lerp(_w.set('#fff6e6'), k); env.hemi.groundColor.lerp(_w.set('#b9a78f'), k); mix(env.sun, 'intensity', 1.25 * this.tun); mix(env.hemi, 'intensity', 1.35 * this.tun); env.lightDir.lerp(_v.set(0.16, 0.97, 0.1), k).normalize(); mix(env.fog, 'density', 0.0005); env.fog.color.lerp(_w.set('#1a1a1c'), k);
    for (const [u, v] of U) u.w = v * (1 - k * (u === E.skyZ ? 0.7 : 1)); for (const [u, x, y, z] of sky) { const a = 0.5; u.x = x + (a - x) * k; u.y = y + (a * 0.96 - y) * k; u.z = z + (a * 0.88 - z) * k; } G.wet.value *= 1 - k; G.snow.value *= 1 - k; G.lamps.value += (1 - G.lamps.value) * k; G.night.value *= 1 - k;
    mix(renderer, 'toneMappingExposure', 1); mix(scene, 'environmentIntensity', 0.3); for (const [u, v] of P) { const to = u === p.expo ? 1 : u === p.vig ? 0.16 : 1; u.value = v + (to - v) * k; }
    try { env.render(); } finally {
      for (const o of hid) o.visible = true; for (let i = set.length - 1; i >= 0; i--) set[i][0][set[i][1]] = set[i][2]; env.sun.color.copy(sc); env.hemi.color.copy(hc); env.hemi.groundColor.copy(hg); env.lightDir.copy(D); env.fog.color.copy(fogC); for (const [u, v] of U) u.w = v; for (const [u, x, y, z] of sky) { u.x = x; u.y = y; u.z = z; } for (const [u, v] of g) u.value = v; for (const [u, v] of P) u.value = v;
    }
  }
  _keepers() { const a = this.app, out = new Set([this.group, a.camera]); const c = a.mod.characters?.group; if (c) out.add(c); return out; }

  // ---- words
  /** Somebody is still aboard: at the last station the doors stay open for him. */
  full(c) { const own = (q) => q && q.metro && q.line === c.line && q.run === c.run; if (own(this.T.ride?.car)) return true; for (const q of this.T.by.values()) if (own(q.car)) return true; return false; }
  /** Platform edge of a way at this hall: 'слева' | 'справа' for who comes from the stairs. */
  edge(w, hall) { return w.sign[w.stops.findIndex((s) => s.hall === hall)] > 0 ? 'слева' : 'справа'; }
  /** At a last station only one track is for getting on: [way that leaves, way that only arrives] */
  terminus(hall) { const L = this.ways.filter((w) => w.stops.some((s) => s.hall === hall)), end = L.find((w) => w.stops[w.stops.length - 1].hall === hall); return end ? [L.find((w) => w !== end), end] : null; }
  hallOf(me) { const a = this.here; if (!a || Math.abs(a[3] - a[0].plan.P) > 1.5) return null; const h = a[0].halls.find((i) => Math.abs(a[1] - this.net.halls[i].hx) < HALF_P); return h === undefined ? null : this.net.halls[h]; }
  place() {
    const r = this.ride; if (r) { const c = r.car; return `Метро · ${c.side ? 'станция' : 'следующая'}: ${c.line.stops[c.call[2]].name}`; }
    const a = this.here; if (!a || a[3] < -40) return null; if (a[3] > -1.5) return null; const h = this.hallOf(); return `Метро «${h ? h.name : a[0].name}»`;
  }
  gate() { const a = this.here; if (!a) return null; const P = a[0].plan; return Math.abs(a[3] - P.V) < 0.6 && Math.abs(a[1]) < 4.2 && Math.abs(a[2] - P.gate) < 2.0 ? a : null; }
  prompt(me, p) {
    if (!this.below) {
      const s = this.stations.find((q) => Math.abs(q.x - me.x) < 12 && Math.abs(q.z - me.z) < 12 && Math.abs(me.y - q.y) < 1.2);
      if (!s) return undefined;
      const [x, z] = this.local(s, me.x, me.z);
      if (Math.abs(x) > 5.5 || z < -5.5 || z > 7.5 || (Math.abs(x) <= 2.1 && z < 2.4 && Math.cos(me.rot - s.rot) > 0.2)) return undefined;
      return p(`down${s.i}`, 'metro', 'Спуститься в метро', `Проезд ${coins(this.fare)}`, { cmd: 'metro', do: 'down' }, { x: s.x, z: s.z });
    }
    const a = this.gate(), to = a && a[2] < a[0].plan.gate ? 1 : -1;
    if (a && to * Math.cos(me.rot - a[0].rot) > -0.35) { const inside = to > 0, q = this.world(a[0], a[1], 0, a[0].plan.gate); return p(`gate${inside ? 1 : 0}`, 'door', inside ? 'Выйти через турникет' : 'Пройти через турникет', inside ? 'Выход бесплатно' : `Проезд ${coins(this.fare)}, пересадки бесплатно`, { cmd: 'metro', do: 'gate' }, { x: q[0], z: q[2] }); }
    const h = this.hallOf(); if (!h) return undefined;
    const hall = this.net.halls.indexOf(h), T = this.terminus(hall); if (T && T[0] && this.here) {
      const dx = this.here[1] - h.hx, arr = this.edge(T[1], hall); if (Math.abs(dx) > 2.3 && (dx < 0 ? 'слева' : 'справа') === arr) {
        const go = this.edge(T[0], hall), q = this.arrivals(h.id, 1)[0], sec = q ? Math.ceil(q.sec / 10) * 10 : 0, when = !q ? '' : sec < 5 ? ', поезд уже стоит' : sec < 60 ? `, поезд через ${sec} с` : `, поезд через ${Math.round(sec / 60)} мин`, stands = (this.list || []).some((c) => c.last && Math.abs(c.x - me.x) < 20 && Math.abs(c.z - me.z) < 20), why = `Посадка на другой стороне платформы, ${go} от входа`;
        return { ...p(`end${hall}`, 'metro', stands ? `Дальше не идёт, посадка ${go}` : `Посадка ${go} от входа`, `${go === 'слева' ? 'Слева' : 'Справа'} от входа${when}`, {}), allowed: false, why };
      }
    }
    for (const c of this.list || []) {
      if (!c.side || Math.abs(c.x - me.x) > 10 || Math.abs(c.z - me.z) > 10 || c.call[2] === c.line.stops.length - 1) continue;
      const q = c.local(me.x, me.z, this._b ||= {}), out = -c.side * q.x;
      if (out < 0.85 || out > 3.6 || Math.abs(q.z) > 6.2) continue;
      const i = [-4.35, 0, 4.35].reduce((b, d, k, arr) => (Math.abs(d - q.z) < Math.abs(arr[b] - q.z) ? k : b), 0);
      const L = c.line.stops;
      return p(`train${c.no}:${i}`, 'door', 'Войти в поезд', `До станции «${L[L.length - 1].name}»`, { cmd: 'board', car: c.no, door: i }, c);
    }
    return undefined;
  }
  /** Screen-space hit test for metro pavilions, turnstiles, and trains. */
  pick(px, py, w, h, cam, v, me, radius = 44) {
    /** @type {any} */ let best = null;
    let bs = Infinity;
    const hit = (obj, wx, wy, wz, rad) => {
      v.set(wx, wy, wz).project(cam);
      if (v.z > 1) return;
      const d = Math.hypot((v.x * 0.5 + 0.5) * w - px, (0.5 - v.y * 0.5) * h - py);
      if (d <= rad && d < bs) { bs = d; best = obj; }
    };
    if (!this.below) {
      const r = Math.max(radius, 56);
      for (const s of this.stations) {
        if (Math.abs(s.x - me.x) + Math.abs(s.z - me.z) > 48) continue;
        const t = { kind: 'metro_down', station: s };
        hit(t, s.x, s.y + 1.5, s.z, r);
        const porch = this.world(s, 0, 1.0, 2.2);
        hit(t, porch[0], porch[1], porch[2], r);
        const sign = this.world(s, 0, 4.1, 3.0);
        hit(t, sign[0], sign[1], sign[2], r);
      }
      return best;
    }
    if (!this.ride) {
      const rt = Math.max(radius, 52);
      for (const c of this.list || []) {
        if (Math.abs(c.x - me.x) > 28 || Math.abs(c.z - me.z) > 28) continue;
        const t = { kind: 'metro_train', car: c };
        for (const f of c.frames || []) hit(t, f.x, (f.y0 + f.y1) / 2 + 1.4, f.z, rt);
      }
      const a = this.here;
      if (a && Math.abs(a[3] - a[0].plan.V) < 0.8) {
        const s = a[0], P = s.plan, g = this.world(s, 0, P.V + 0.9, P.gate);
        hit({ kind: 'metro_gate', station: s }, g[0], g[1], g[2], Math.max(radius, 48));
      }
    }
    return best;
  }
  tap(px, py, w, h, cam, v, me, radius = 44) {
    const pick = this.pick(px, py, w, h, cam, v, me, radius);
    if (!pick) return false;
    if (pick.kind === 'metro_down') {
      const s = pick.station;
      if (Math.hypot(s.x - me.x, s.z - me.z) < 16) this.T.say('metro', { do: 'down' });
      else { const q = this.world(s, 0, 0, 3.5); this.app.walkTo({ x: q[0], y: s.y, z: q[2] }, true, { type: 'metro_down' }); }
      return true;
    }
    if (pick.kind === 'metro_gate') {
      if (this.gate()) this.T.say('metro', { do: 'gate' });
      else if (this.here) {
        const s = this.here[0], P = s.plan, q = this.world(s, clamp(this.here[1], -2.8, 2.8), P.V, P.gate + (this.here[2] < P.gate ? -0.9 : 0.9));
        this.app.walkTo({ x: q[0], y: q[1], z: q[2] }, true, { type: 'metro_gate' });
      }
      return true;
    }
    if (pick.kind === 'metro_train') {
      const c = pick.car;
      if (!c.side) { this.app.ui.toast('Двері відчиняться на зупинці', 'info'); return true; }
      if (c.call[2] === c.line.stops.length - 1) { this.app.ui.toast('Кінцева станція, поїзд далі не йде', 'info'); return true; }
      const doors = [-4.35, 0, 4.35], q = c.local(me.x, me.z, this._b ||= {});
      const door = doors.reduce((b, d, k) => (Math.abs(d - q.z) < Math.abs(doors[b] - q.z) ? k : b), 0), out = -c.side * q.x;
      if (out >= 0.85 && Math.hypot(q.z - doors[door], out - 1.2) < 3.1) this.T.say('board', { car: c.no, door });
      else { const pos = this.T.aside(c, door, 0.55); this.app.walkTo({ x: pos.x, y: pos.y, z: pos.z }, true, { type: 'board', car: c.no, door }); }
      return true;
    }
    return false;
  }
  msg(m) {
    const { app } = this; if (m.what === 'down') { app.walkTo({ x: m.pos[0], y: m.pos[1], z: m.pos[2] }, false, null); return; } if (m.what !== 'gate') return; app._shift(...m.pos); app.me.rot = m.rot; app.me.vx = app.me.vz = 0; app.walk = null; app._psig = null;
    if (m.paid) { app.audio.play('coin'); app.ui.toast(`Проїзд у метро: ${coins(m.paid)}. Пересадки всередині безкоштовно`, 'money'); } else app.audio.play('door');
  }
  nearStop() { const h = this.hallOf(); return h ? { id: h.id, name: uk(h.name) } : null; }
  arrivals(id, max) {
    const out = [], now = this.app.net.serverNow() / 1000; for (const w of this.ways) { const i = w.stops.findIndex((s) => s.id === id); if (i < 0 || i === w.stops.length - 1) continue; const [arr, dep] = w.calls[i]; for (let j = 0; j < w.count; j++) { let s = arr - w.wrap(now + w.phase + j * this.net.headway); if (s < 0 && s > arr - dep + 1.3) s = 0; else if (s < 0) s += w.period; out.push({ n: w.n, color: w.color, to: `${uk(w.stops[w.stops.length - 1].name)}, колія ${this.edge(w, w.stops[i].hall)}`, sec: s }); } }
    return out.sort((a, b) => a.sec - b.sec).slice(0, max);
  }
}
const _w = new THREE.Color();
