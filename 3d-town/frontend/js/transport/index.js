/**
 * Trams on the client: every car is computed from the timetable of the server (backend/sim/transport.py), so all players see it at the same place.
 * Aboard, the player walks in the space of the car; the car carries him, the camera and all other passengers along. Owner: TRANSPORT.
 * app.js calls: update(dt) before the player, self(dt) instead of walking while `ride`, carry(e, b, dt) for other passengers, prompt(me), bodies(list, n), place(), ahead().
 */
import { clamp, damp, dampAngle, G } from '../lib/shared.js';
import { Line, JOINTS } from './path.js';
import { Trams } from './trams.js';
import { Panel } from './panel.js';
import { Sound } from './sound.js';
import { Taxi } from './taxi.js';
import { Metro } from './metro.js';
import { Guard } from './guard.js';
import { localizeKharkiv } from '../ui/citymap-kharkiv.js';

const uk = (s) => (s ? (localizeKharkiv(null, s, 'uk') || s) : '');

const WALK = 2.2, RUN = 3.3, FLOOR = 0.36, W = 1.2, DOORS = [-4.35, 0, 4.35], AISLE = 0.42, BAY = 0.85, END = 5.2, OPEN_IN = 0.5, SHUT_IN = 1.3, SEND = 90;
const CUSHION = 0.47, SEATS = []; for (const z of [-3.3, -2.65, -1.55, -0.95, 0.95, 1.55, 2.65, 3.3]) for (const x of [-1, 1]) SEATS.push([x * 0.82, z, x < 0 ? 0 : Math.PI]);
const wrap = (a) => { a %= Math.PI * 2; return a > Math.PI ? a - Math.PI * 2 : a < -Math.PI ? a + Math.PI * 2 : a; };
const coins = (n) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? 'монета' : n % 10 > 1 && n % 10 < 5 && (n % 100 < 10 || n % 100 > 20) ? 'монеты' : 'монет'}`;

class Car {
  constructor(no, line) {
    this.no = no; this.line = line; this.tau = 0; this.rate = 1; this.t = 0; this.got = false; this.hand = null; this.late = 0;
    this.show = 0; this.s = 0; this.dir = 0; this.v = 0; this.x = this.y = this.z = 0; this.open = [0, 0]; this.side = 0; this.lead = 1; this.row = 0; this.cut = null;
    this.q = JOINTS.map(() => [0, 0, 0]); this.frames = [0, 1, 2].map(() => ({ x: 0, z: 0, ux: 0, uz: 1, y0: 0, y1: 0 })); this.old = this.frames.map((f) => ({ ...f })); this.riders = new Map(); this.taken = new Set();
  }
  /** Row of the server at its time t (ms). */
  set(r, t) {
    const was = this.hand; this.t = t;
    if (r[1] < 0) { this.hand = { s: r[2] / 100, v: r[3] / 100, open: r[5], pid: r[6] }; this.dir = r[4]; } else { this.hand = null; this.tau = r[1] / 1000; this.rate = r[2] / 1000; this.late = r[3]; }
    if (!this.got || Boolean(was) !== Boolean(this.hand)) { this.got = true; this.show = this.hand ? this.hand.s : was ? this.tau : this.tau; }
  }
  /** lim: m/s, the own player is in the way (guard.js). */
  move(now, dt, lim = 99) {
    const ln = this.line, age = clamp((now - this.t) / 1000, -0.5, 30), s0 = this.s; let side = 0;
    if (this.hand) {
      const h = this.hand, up = this.dir ? -1 : 1, want = h.s + up * h.v * Math.min(age, 1); const e = want - this.show; this.show = Math.abs(e) > 12 ? want : this.show + up * h.v * dt + e * (1 - Math.exp(-5 * dt)); this.s = this.show; side = h.open;
    } else {
      const P = ln.period, want = this.tau + this.rate * age; let e = want - this.show; e -= Math.round(e / P) * P;
      if (Math.abs(e) > (this.held > 0 ? 6 : 2.5)) { this.show = want; this.go = this.rate; } else { // brakes and starts like a car, also when the news are late
        let r = Math.max(0, this.rate + clamp(e * (1 - Math.exp(-3 * dt)) / Math.max(dt, 1e-3), -2, 0.9)); const vt = Math.abs(ln.sAt(this.show + 0.05) - ln.sAt(this.show - 0.05)) / 0.1, m = Math.max(vt, 1.5), was = this.go ?? r;
        this.held = lim < r * vt ? 2 : Math.max(0, (this.held || 0) - dt); const stop = vt > 0.05 ? Math.min(r, lim / vt) : r; r = this.hard ? Math.min(stop, was + 4 * dt / m) : clamp(stop, was - 9 * dt / m, was + 4 * dt / m); this.go = Math.max(0, r); this.show += this.go * dt;
      }
      this.hard = false;
      this.s = ln.sAt(this.show); this.dir = ln.dirAt(this.show); const [c, here] = ln.callAt(this.show), t = ((this.show % P) + P) % P; if (here && t >= c[0] + OPEN_IN && t <= c[1] - SHUT_IN) side = c[4];
    }
    const v = Math.abs(this.s - s0) / Math.max(dt, 1e-3); this.v = v > 40 ? 0 : damp(this.v, v, 8, dt);
    this.side = side; this.lead = this.dir ? -1 : 1;
    this.open[0] = this._slide(this.open[0], side < 0, dt); this.open[1] = this._slide(this.open[1], side > 0, dt);
    this.pose();
  }
  _slide(v, on, dt) { return clamp(v + (on ? dt : -dt) / 0.9, 0, 1); }
  pose() {
    for (let i = 0; i < 4; i++) this.line.point(this.dir, this.s + JOINTS[i], this.q[i]);
    for (let i = 0; i < 3; i++) { const a = this.q[i], b = this.q[i + 1], f = this.frames[i], o = this.old[i], dx = b[0] - a[0], dz = b[2] - a[2], l = Math.hypot(dx, dz) || 1; Object.assign(o, f); f.x = (a[0] + b[0]) / 2; f.z = (a[2] + b[2]) / 2; f.ux = dx / l; f.uz = dz / l; f.y0 = a[1]; f.y1 = b[1]; }
    const m = this.frames[1]; this.x = m.x; this.z = m.z; this.y = (m.y0 + m.y1) / 2;
  }
  sec(lz) { return lz < JOINTS[1] ? 0 : lz <= JOINTS[2] ? 1 : 2; }
  world(lx, lz, out, F = this.frames) {
    const i = this.sec(lz), f = F[i], a = JOINTS[i], b = JOINTS[i + 1], o = lz - (a + b) / 2, k = (lz - a) / (b - a);
    out.x = f.x + f.ux * o + f.uz * lx; out.y = f.y0 + (f.y1 - f.y0) * k + FLOOR; out.z = f.z + f.uz * o - f.ux * lx; out.rot = Math.atan2(f.ux, f.uz); return out;
  }
  local(x, z, out) {
    let best = 1e9; for (let i = 0; i < 3; i++) { const f = this.frames[i], dx = x - f.x, dz = z - f.z, o = dx * f.ux + dz * f.uz, lx = dx * f.uz - dz * f.ux, h = (JOINTS[i + 1] - JOINTS[i]) / 2, over = Math.max(0, Math.abs(o) - h); if (over < best) { best = over; out.x = lx; out.z = (JOINTS[i] + JOINTS[i + 1]) / 2 + o; } }
    return out;
  }
}

/** Where a passenger can stand. */
function inside(x, z, out) { z = clamp(z, -END, END); const w = DOORS.some((d) => Math.abs(z - d) < 0.55) ? BAY : AISLE; out.x = clamp(x, -w, w); out.z = z; return out; }

export class Transport {
  constructor(app) { this._eta = new Map();
    this.app = app; this.cars = []; this.lines = []; this.fare = 6; this.ticket = 0; this.ride = null; this.by = new Map(); this._a = {}; this._b = {}; this._ah = { x: 0, z: 0 }; this.listT = 0;
    this.taxi = new Taxi(this); this.guard = new Guard(this); this.metro = null; app.physics.skip = (c) => c.tag === 'metro_entrance' && c.surf === 'stone'; // the pavilions are open: stairs instead of a block
    app.net.on('transport', (m) => { try { this.msg(m); } catch (e) { app._complain('transport', e); } });
    app.net.on('welcome', () => app.net.send('transport', { cmd: 'hello' }));
    if (app.net.connected && app.welcomed) app.net.send('transport', { cmd: 'hello' });
  }
  /** In the metro or on the stairs to it. */
  get below() { return Boolean(this.metro?.below); }
  /** Instead of env.render(): the metro has its own light and hides the city above. */
  render(env) { if (this.metro?.below) this.metro.render(env); else env.render(); }
  /** Somebody on the other side of the earth: on the street while I am in the metro, or the reverse. */
  apart(e) { const M = this.metro; if (!M) return false; const dy = e.y - this.app.me.y; return Math.abs(dy) > 3.6 && (M.below || Boolean(dy < 0 && M.at(e.x, e.y, e.z))); }
  car(no) { return this.cars[no] || this.metro?.car(no); }
  say(cmd, d = {}) { this.app.net.send('transport', { cmd, ...d }); }
  msg(m) {
    const { app } = this;
    if (m.cmd === 'taxi') { this.taxi.msg(m); return; }
    if (m.cmd === 'net') {
      this.fare = m.fare; this.ticketAt(m.ticket);
      if (!this.cars.length) {
        const paths = new Map((app.world.transit || []).map((t) => [t.id, t.path])); this.lines = m.lines.map((d) => new Line(d, paths.get(d.id))); this.cars = m.cars.map(([no, i]) => new Car(no, this.lines[i])); this.cars.forEach((c) => { c.li = this.lines.indexOf(c.line); });
        this.view = new Trams(app.ctx, m, this.lines, 'tram'); app.scene.add(this.view.group);
        if (this.lines.some((ln) => ln.kind === 'trolley')) { this.trolleyView = new Trams(app.ctx, m, this.lines, 'trolley'); app.scene.add(this.trolleyView.group); }
        this.panel = new Panel(this); this.sound = new Sound(this);
      }
      if (m.metro && !this.metro) this.metro = new Metro(this, m.metro, Car); if (this.metro && m.metro) this.metro.fare = m.metro.fare;
      this.leave(); m.c.forEach((r) => this.cars[r[0]].set(r, m.t));
    } else if (!this.cars.length) return;
    else if (m.cmd === 'cars') for (const r of m.c) this.cars[r[0]].set(r, m.t);
    else if (m.cmd === 'riders') this.riders(m.taxi ? this.taxi.map.get(m.taxi) : this.car(m.car), m.r);
    else if (m.cmd === 'metro') this.metro?.msg(m);
    else if (m.cmd === 'ride') this.board(m);
    else if (m.cmd === 'off') { const r = this.ride; this.leave(); if (m.why !== 'moved') { app._shift(...m.pos); app.me.rot = m.rot; app.me.vx = app.me.vz = 0; if (r) app.audio.play('door'); if (m.why === 'end') app.ui.toast('Кінцева станція, поїзд далі не йде', 'info'); } } else if (m.cmd === 'bell') this.sound.bell(this.cars[m.car]);
    else if (m.cmd === 'aside') { if (!app.move?.mag && !app.me.seat && !app.dead) app.walkTo({ x: m.pos[0], y: m.pos[1], z: m.pos[2] }, false, null); }
    else if (m.cmd === 'drive') this.panel.drive(m);
    else if (m.cmd === 'shift_end') this.panel.done(m);
    else if (m.cmd === 'stop') this.panel.times?.(m);
  }
  ticketAt(sec) { this.ticket = sec > 0 ? performance.now() + sec * 1000 : 0; }
  hasRider(car) { for (const q of this.by.values()) if (q.car === car) return true; return false; }
  riders(car, list) {
    if (!car) return;
    const seen = new Set(); car.taken.clear();
    for (const [id, x, z, r] of list) { seen.add(id); let q = this.by.get(id); if (!q || q.car !== car) this.by.set(id, (q = { car, x, z, r, tx: x, tz: z, tr: r })); q.tx = x; q.tz = z; q.tr = r; SEATS.forEach((s, i) => { if (Math.abs(s[0] - x) < 0.02 && Math.abs(s[1] - z) < 0.02) car.taken.add(i); }); }
    for (const [id, q] of this.by) if (q.car === car && !seen.has(id)) { this.by.delete(id); this._rise(id); }
  }

  // ---- the player aboard
  board(m) {
    const { app } = this, me = app.me, car = m.taxi ? this.taxi.map.get(m.taxi) : this.car(m.car), fresh = !this.ride; if (!car) return; if (car.cab) car.move(0.016); if (car.metro) car.move(app.net.serverNow(), 0.016); this.ticketAt(m.ticket); let r = this.ride;
    if (fresh) {
      r = this.ride = { car, x: m.p[0], z: m.p[1], r: m.r, seat: null, vx: 0, vz: 0, send: 0, sx: 0, sz: 0, sr: 0, driver: false, t: 0, gx: 0, gz: 0, go: 0 };
      app.walk = null; app._shift(...Object.values(this.at(r)).slice(0, 3)); const e = m.from; if (e) { r.gx = e[0] - r.x; r.gz = e[1] - r.z; } app.me.ox = app.me.oz = app.me.oy = 0; app.hop.reset();
      if (m.fare != null) this.fare = m.fare; if (m.gift) app.ui.toast('Перша поїздка безкоштовно, ласкаво просимо!', 'success');
      if (m.paid) { app.audio.play('coin'); app.ui.toast(`Квиток на проїзд: ${coins(m.paid)}. Діє 5 хвилин, і на пересадку теж`, 'money'); }
    }
    const drove = r.driver, sat = r.seat; r.car = car; r.x = m.p[0]; r.z = m.p[1]; r.seat = m.seat; r.driver = m.driver; r.vx = r.vz = 0; if (fresh || m.seat !== null || m.driver || drove) r.r = m.r;
    if (sat !== m.seat) app.ui.setSitting(m.seat !== null); if (drove && !m.driver) this.panel.drive(null); me.act = null; app._psig = null;
  }
  leave() { const r = this.ride; if (!r) return; this.ride = null; this._rise(this.app.selfId); this.app.ui.setSitting(false); this.app._psig = null; r.car.cut = null; this.panel.drive(null); this.app.me.gx = this.app.me.gz = 0; }
  /** The height of the seat for somebody who sits aboard: the figure is placed by the cushion, its feet hang `drop` lower. 0 = he stands. */
  _seat(id, car, sits) {
    const a = this.app.mod.characters?.get?.(id)?.actor; if (!a) return 0; if (!sits) { a.drop = undefined; return 0; }
    if (!car.cab) { a.drop = CUSHION; return CUSHION; } const h = this.taxi.low(a); a.drop = Math.max(0.02, h - 0.14); return h;
  }
  _rise(id) { const a = this.app.mod.characters?.get?.(id)?.actor; if (a) a.drop = undefined; }
  at(r) { const o = r.car.world(r.x + r.gx, r.z + r.gz, this._a); return { x: o.x, y: o.y, z: o.z, rot: o.rot }; }
  /** Instead of walking about the town. */
  self(dt) {
    const { app, ride: r } = this, me = app.me, e = app.ents.get(app.selfId), rig = app.rig, m = app.controls.readMove(app.move), car = r.car;
    if (rig.mode === 'free') { if (m.mag) rig.fly(m.x * m.mag, m.y * m.mag, dt, m.run); m.mag = 0; } else if (rig.mode === 'observe' && m.mag) app.setCamera('follow');
    if (app.dead) m.mag = 0;
    r.t += dt; const k = Math.exp(-6 * dt); r.gx *= k; r.gz *= k; let moving = false, run = false;
    if (r.driver) (r.car.cab ? this.taxi : this.panel).hand(m); else if (r.seat !== null) { if (m.mag > 0.3 && r.t - r.go > 0.8 && !r.car.cab) { r.go = r.t; this.say('stand'); } } else {
      let sp = 0, x = 0, z = 0; const a = car.world(r.x, r.z, this._b).rot;
      if (m.mag) { const s = Math.sin(rig.moveYaw), c = Math.cos(rig.moveYaw), wx = m.x * c + m.y * s, wz = -m.x * s + m.y * c; z = wx * Math.sin(a) + wz * Math.cos(a); x = wx * Math.cos(a) - wz * Math.sin(a); run = m.run; sp = run ? RUN : WALK * Math.max(0.45, m.mag); }
      r.vx = damp(r.vx, x * sp, 14, dt); r.vz = damp(r.vz, z * sp, 14, dt); const ox = r.x, oz = r.z, q = inside(r.x + r.vx * dt, r.z + r.vz * dt, this._b); // along a wall one slides into the bay of a door
      r.x = q.x; r.z = q.z; const v = Math.hypot(r.x - ox, r.z - oz) / dt; moving = v > 0.2; if (sp) r.r = dampAngle(r.r, Math.atan2(x, z), 13, dt);
    }
    const o = car.world(r.x + r.gx, r.z + r.gz, this._a); me.x = o.x; me.y = o.y + (e ? this._seat(e.id, car, car.cab || r.driver || r.seat !== null) : 0); me.z = o.z; me.rot = wrap(o.rot + r.r); me.vx = me.vz = me.gx = me.gz = 0; me.ox = me.oy = me.oz = me.jump = 0; me.moving = moving; me.building = null; me.level = 0; me.room = null; me.onStairs = false; me.turn = null; app.walk = null;
    if (me.act && (moving || performance.now() > me.actEnd)) { me.act = null; if (e) e.prop = null; app.ui.action(null); }
    me.anim = app.dead ? 'sleep' : me.act || (r.seat !== null || r.driver ? 'sit' : moving ? (run ? 'run' : 'walk') : 'idle');
    if (e) {
      if (e.actT > 0) { e.actT -= dt; if (moving) e.actT = 0; } const s = e.state, act = e.actT > 0 && r.seat === null; e.x = me.x; e.y = me.y; e.z = me.z; e.rot = me.rot; e.anim = me.anim;
      s.pos.set(me.x, me.y, me.z); s.rot = me.rot; s.pitch = s.roll = 0; s.anim = act ? e.act : me.anim; s.emo = act ? e.actEmo : me.emo; s.talk = Boolean(e.flags & 1); s.prop = e.prop; s.umbrella = false; s.lookAt = app._look(e); s.tired = 0; app._host(e, (c) => c.setState(e.id, s)); this._glue(e.id, car, r.x, r.z);
    }
    const now = performance.now(); if (!r.driver && r.seat === null && now - r.send > SEND && (moving || Math.abs(r.x - r.sx) + Math.abs(r.z - r.sz) > 0.01 || Math.abs(wrap(r.r - r.sr)) > 0.08)) { r.send = now; r.sx = r.x; r.sz = r.z; r.sr = r.r; app.net.send('move', { car: car.no, p: [+r.x.toFixed(3), 0, +r.z.toFixed(3)], r: +r.r.toFixed(3), a: moving ? (run ? 'run' : 'walk') : 'idle' }); }
    app.audio.updateSteps(dt, moving, run, 'wood'); if (car.cab) car.cut = null; else if (rig.mode === 'follow') this.cutaway(car); else car.cut = null;
  }
  /** The car moves, the view goes with it: the camera is fixed to the section in which the player is. */
  _camera(r) {
    const rig = this.app.rig; if (rig.mode !== 'follow') return; const i = r.car.sec(r.z), a = r.car.old[i], b = r.car.frames[i]; if (Math.hypot(a.x - b.x, a.z - b.z) > 30) { rig.snap(this.app.me.x, this.app.me.y, this.app.me.z); return; }
    const f = rig.focus, dx = f.x - a.x, dz = f.z - a.z, o = dx * a.ux + dz * a.uz, l = dx * a.uz - dz * a.ux, d = wrap(Math.atan2(b.ux, b.uz) - Math.atan2(a.ux, a.uz));
    f.x = b.x + b.ux * o + b.uz * l; f.z = b.z + b.uz * o - b.ux * l; f.y += (b.y0 + b.y1 - a.y0 - a.y1) / 2; rig.yaw += d; rig.tYaw += d;
  }
  /** The figure takes its steps from its own way through the world: the way of the car under it does not count. */
  _glue(id, car, x, z) {
    const a = this.app.mod.characters?.get?.(id)?.actor; if (!a?.prev) return; const n = car.world(x, z, this._n || (this._n = {})), o = car.world(x, z, this._o || (this._o = {}), car.old); if (Math.hypot(n.x - o.x, n.z - o.z) > 8) return;
    a.prev.x += n.x - o.x; a.prev.y += n.y - o.y; a.prev.z += n.z - o.z; if (a.prevRot !== undefined) a.prevRot += wrap(n.rot - o.rot);
  }
  /** Which walls stand between the viewer and the passenger. */
  /** The cars near a point as boxes, for the camera; the one the player rides in is cut open instead. */
  solids(p) {
    const out = [], own = this.ride?.car;
    for (const c of this.cars) if (c !== own && c.frames?.[1] && Math.abs(c.frames[1].x - p.x) + Math.abs(c.frames[1].z - p.z) < 26) c.frames.forEach((f, i) => out.push({ x: f.x, z: f.z, hw: 1.25, hd: (JOINTS[i + 1] - JOINTS[i]) / 2, cos: f.uz, sin: f.ux, y0: Math.min(f.y0, f.y1), y1: Math.max(f.y0, f.y1) + 3.4 }));
    return out;
  }
  cutaway(car) {
    const c = this.app.camera.position; car.cut ||= [1, 1, 1];
    for (let i = 0; i < 3; i++) {
      const f = car.frames[i], dx = c.x - f.x, dz = c.z - f.z, flip = i === 0 ? -1 : 1, lx = (dx * f.uz - dz * f.ux) * flip, lz = (dx * f.ux + dz * f.uz) * flip; const was = car.cut[i] - 1, h = (bit, v, lo) => (v > lo + 0.25 || (v > lo - 0.25 && was & bit) ? bit : 0);
      car.cut[i] = 1 + h(2, lx, 0.9) + h(4, -lx, 0.9) + (i === 1 ? 0 : h(8, lz, 1.6));
    }
  }

  // ---- every frame
  update(dt) {
    const { app } = this; if (!this.cars.length) return; const now = app.net.serverNow();
    for (const c of this.cars) { c.move(now, dt, this.guard.limit(c, dt)); const [q, here] = c.hand ? [null, false] : c.line.callAt(c.show); c.row = c.li * 2 + (c.hand ? c.dir : here && q[2] === c.line.stops.length - 1 ? 1 : c.dir); }
    this.taxi.update(dt); this.metro?.update(dt, now); this.guard.step(dt); if (this.ride) { this._camera(this.ride); return; }
    for (const c of this.cars) if (c.cut || (Math.abs(c.x - app.me.x) < 14 && Math.abs(c.z - app.me.z) < 14)) { if (this._hides(c)) { c.seenT = 0.5; this.cutaway(c); } else if (c.cut && (c.seenT -= dt) <= 0) c.cut = null; }
  }
  /** Does the car stand between the viewer and the player? Then it is opened like the one he rides in. */
  _hides(car) {
    const { app } = this, me = app.me, c = app.camera.position, q = this._b; if (app.rig.mode !== 'follow' || Math.hypot(car.x - me.x, car.z - me.z) > 14) return false;
    for (let i = 1; i < 14; i++) { const k = i / 14, x = me.x + (c.x - me.x) * k, y = me.y + 1 + (c.y - me.y - 1) * k, z = me.z + (c.z - me.z) * k; if (y > car.y + 2.9) return false; car.local(x, z, q); if (Math.abs(q.x) < 1.3 && Math.abs(q.z) < 7.6) return true; }
    return false;
  }
  /** After the camera has its place. */
  draw(dt) { if (!this.view) return; this.metro?.draw(dt); const vis = !this.metro?.deep; this.view.group.visible = vis; if (this.trolleyView) { this.trolleyView.group.visible = vis; this.view.draw(this.cars.filter((c) => c.line.kind !== 'trolley')); this.trolleyView.draw(this.cars.filter((c) => c.line.kind === 'trolley')); } else this.view.draw(this.cars); this.taxi.draw(); this.sound.update(dt); this.panel.update(dt); }
  /** Other people aboard are drawn inside of the car, wherever the last snapshot has seen them. */
  carry(e, b, dt) {
    const q = this.by.get(e.id); if (!q) return; const k = 1 - Math.exp(-9 * dt); q.x += (q.tx - q.x) * k; q.z += (q.tz - q.z) * k; q.r = dampAngle(q.r, q.tr, 10, dt); const o = q.car.world(q.x, q.z, this._b); b.x = o.x; b.y = o.y + this._seat(e.id, q.car, q.car.cab || e.anim === 'sit' || SEATS.some((s) => Math.abs(s[0] - q.tx) < 0.02 && Math.abs(s[1] - q.tz) < 0.02)); b.z = o.z; b.rot = wrap(o.rot + q.r); this._glue(e.id, q.car, q.x, q.z);
  }
  /** Hulls of the cars for the walker. */
  bodies(list, n) {
    const me = this.app.me; if (this.ride) return n;
    for (const c of this.cars) { if (Math.abs(c.x - me.x) > 12 || Math.abs(c.z - me.z) > 12) continue; for (let i = 0; i < 3; i++) { const o = list[n]?.car ? list[n] : (list[n] = { car: true }); this.guard.box(c, i, o); n++; } }
    return n;
  }
  /** The streets ahead of the tram are wanted before the car is there. */
  ahead() { const r = this.ride, me = this.app.me; if (r?.car.metro) return this.metro.ahead() || me; if (!r || r.car.v < 2) return me; if (r.car.cab) { const f = r.car.frames[0], k = Math.min(42, r.car.v * 3.2); this._ah.x = f.x + f.ux * k; this._ah.z = f.z + f.uz * k; return this._ah; } const c = r.car, d = Math.min(42, c.v * 3.2) * (c.dir ? -1 : 1), q = c.line.point(c.dir, clamp(c.s + d, 0, c.line.len), this._p || (this._p = [0, 0, 0])); this._ah.x = q[0]; this._ah.z = q[2]; return this._ah; }

  // ---- words
  stopName(c) { const L = c.line; if (c.metro) return uk(L.stops[c.call[2]].name); if (c.hand) return uk(L.stops.reduce((a, s) => { const d = (s.s - c.s) * (c.dir ? -1 : 1); return d > -2 && d < a[0] ? [d, s.name] : a; }, [1e9, ''])[1]); return uk(L.stops[L.callAt(c.show)[0][2]].name); }
  _veh(c) { return c.line?.kind === 'trolley' ? 'Тролейбус' : 'Трамвай'; }
  place() { const r = this.ride; if (!r || r.car.metro) return this.metro?.place() ?? null; if (r.car.cab) return this.taxi.place(r); const c = r.car; return `${this._veh(c)} ${c.line.n} · ${c.side ? 'зупинка' : 'наступна'}: ${this.stopName(c)}`; }
  /** What the button offers; undefined = nothing of ours. */
  prompt(me) {
    const p = (id, icon, label, hint, d, at = me) => ({ id, icon, label, hint, allowed: true, send: 'transport', payload: d, target: { type: 'tram', x: at.x, z: at.z } });
    if (!this.cars.length) return undefined; const r = this.ride; if (!r || r.car.cab) { const t = this.taxi.prompt(me, p); if (t !== undefined) return t; }
    if (r) {
      const c = r.car; if (r.driver) return null;
      const near = DOORS.reduce((b, d, i) => (Math.abs(d - r.z) < Math.abs(DOORS[b] - r.z) ? i : b), 0), dist = Math.abs(DOORS[near] - r.z);
      if (!c.metro && c.side && r.seat === null && Math.abs(r.z) > 4.95 && !c.hand && Math.sign(r.z) === this.head(c)) return p('drive', 'briefcase', c.line?.kind === 'trolley' ? 'Вести тролейбус' : 'Вести трамвай', 'Зміна водія', { cmd: 'drive' });
      if (c.side && (dist < 1.1 || r.seat !== null)) return p(`off${near}`, 'door', 'Вийти', this.stopName(c), { cmd: 'off', door: near }, this.aside(c, near, 1.4));
      if (r.seat !== null) return p('stand', 'stand', 'Встати', '', { cmd: 'stand' });
      let s = -1, bd = 0.95; SEATS.forEach((q, i) => { const d = Math.hypot(q[0] - r.x, q[1] - r.z); if (d < bd && !c.taken.has(i)) { bd = d; s = i; } }); if (s >= 0) return p(`seat${s}`, 'hand', 'Сісти', '', { cmd: 'sit', seat: s });
      return null;
    }
    if (this.metro) { const q = this.metro.prompt(me, p); if (q || this.below) return q; }
    let fallback = undefined;
    for (const c of this.cars) {
      if (Math.abs(c.x - me.x) > 11 || Math.abs(c.z - me.z) > 11 || Math.abs(c.y - me.y) >= 1.6) continue;
      const q = c.local(me.x, me.z, this._b);
      if (Math.abs(q.z) > 6.2) continue;
      const i = DOORS.reduce((b, d, k) => (Math.abs(d - q.z) < Math.abs(DOORS[b] - q.z) ? k : b), 0);
      const vName = this._veh(c), vAcc = c.line?.kind === 'trolley' ? 'тролейбус' : 'трамвай';
      if (c.side) {
        const out = -c.side * q.x;
        if (out >= W - 0.35 && out <= W + 3.0) {
          if (Math.hypot(q.z - DOORS[i], out - W) >= 3.1) {
            const pos = this.aside(c, i, 0.6);
            return { id: `tram_walk${c.no}:${i}`, icon: 'door', label: `Увійти в ${vAcc} ${c.line.n}`, hint: 'Підійти до відчинених дверей', allowed: true, local: 'tram_walk', target: { type: 'tram', x: pos.x, z: pos.z, car: c.no, door: i } };
          }
          const L = c.line.stops, to = uk(c.hand ? L[c.dir ? 0 : L.length - 1].name : c.line.goal(c.show));
          return p(`tram${c.no}:${i}`, 'door', `Увійти в ${vAcc} ${c.line.n}`, `До «${to}», ${this.ticket > performance.now() ? 'квиток діє' : this.fare ? coins(this.fare) : 'перша поїздка безкоштовно'}`, { cmd: 'board', car: c.no, door: i }, c);
        }
        if (!fallback && -out >= W - 0.35 && -out <= W + 2.2) {
          const pos = this.aside(c, i, 0.6);
          fallback = { id: `tram_side${c.no}`, icon: 'door', label: 'Обійти до дверей', hint: `${vName} ${c.line.n} · вхід з іншого боку`, allowed: true, local: 'tram_walk', target: { type: 'tram', x: pos.x, z: pos.z, car: c.no, door: i } };
        }
      } else if (!fallback && c.v < 1.2 && Math.abs(q.x) <= W + 2.2) {
        fallback = { id: `tram_shut${c.no}`, icon: 'door', label: `${vName} ${c.line.n}`, hint: 'Двері зачинено', allowed: false, why: 'Двері відчиняться на зупинці', target: { type: 'tram', x: c.x, z: c.z } };
      }
    }
    return fallback;
  }
  _pickTram(px, py, w, h, cam, v, me, radius = 44) {
    let best = null, bs = Infinity;
    const rad = Math.max(radius, 52);
    for (const c of this.cars) {
      if (Math.abs(c.x - me.x) > 28 || Math.abs(c.z - me.z) > 28) continue;
      for (const f of c.frames || []) {
        v.set(f.x, (f.y0 + f.y1) / 2 + 1.35, f.z).project(cam);
        if (v.z > 1) continue;
        const d = Math.hypot((v.x * 0.5 + 0.5) * w - px, (0.5 - v.y * 0.5) * h - py);
        if (d <= rad && d < bs) { bs = d; best = c; }
      }
    }
    return best;
  }
  pickHover(px, py, w, h, cam, v, me, radius = 24) {
    if (!this.cars.length || this.ride) return null;
    const m = this.metro?.pick?.(px, py, w, h, cam, v, me, radius);
    if (m) return m;
    if (this.below) return null;
    return this._pickTram(px, py, w, h, cam, v, me, radius);
  }
  tap(px, py, w, h, cam, v, me, radius = 30) {
    if (!this.cars.length || this.ride) return false;
    if (this.metro?.tap?.(px, py, w, h, cam, v, me, radius)) return true;
    if (this.below) return false;
    const c = this._pickTram(px, py, w, h, cam, v, me, radius);
    if (!c) return false;
    if (!c.side) { this.app.ui.toast('Двери откроются на остановке', 'info'); return true; }
    const q = c.local(me.x, me.z, this._b);
    const door = DOORS.reduce((b, d, k) => (Math.abs(d - q.z) < Math.abs(DOORS[b] - q.z) ? k : b), 0);
    const out = -c.side * q.x;
    if (out >= W - 0.35 && Math.hypot(q.z - DOORS[door], out - W) < 3.1) { this.say('board', { car: c.no, door }); return true; }
    const pos = this.aside(c, door, 0.55);
    const gy = this.app.physics.ground(pos.x, pos.z, pos.y + 0.5) ?? pos.y;
    this.app.walkTo({ x: pos.x, y: gy, z: pos.z }, true, { type: 'board', car: c.no, door });
    return true;
  }
  /** The tram the task waits for stands at the stop with open doors: {car, x, z} of its nearest door, or null. */
  called(t, me) {
    let b = null, d = 45;
    for (const c of this.cars) { if (!c.side || c.hand || String(c.line.n) !== String(t.tram) || !t.label.includes(`«${c.line.goal(c.show)}»`)) continue; DOORS.forEach((_, i) => { const o = this.aside(c, i, 0.5), q = Math.hypot(o.x - me.x, o.z - me.z); if (q < d) { d = q; b = { car: c.no, x: o.x, z: o.z }; } }); }
    return b;
  }
  /** End of the car at which the driver will sit after this stop: +1 or -1. */
  head(c) { const [q] = c.line.callAt(c.show), n = c.line.stops.length; return q[2] === n - 1 ? -1 : q[2] === 0 ? 1 : c.dir ? -1 : 1; }
  aside(c, door, out) { const o = c.world(-c.side * (W + out), DOORS[door], {}); return o; }
  /** Next cars at a stop: [{n, color, to, sec}], from the same table the cars follow. A car that stands keeps its time: the board never counts backwards. */
  arrivals(id, max = 5) {
    if (String(id).startsWith('metro:')) return this.metro?.arrivals(id, max) || [];
    const out = []; for (const c of this.cars) { const ln = c.line, n = ln.stops.length; if (c.hand) continue; for (const q of ln.calls) { if (ln.stops[q[2]].id !== id) continue; let s = (((q[0] - c.show) % ln.period) + ln.period) % ln.period; if (s > ln.period - (q[1] - q[0])) s = 0; const k = `${id}|${c.no}|${q[0]}`, was = this._eta.get(k); if (was !== undefined && s > was && s - was < 90) s = was; this._eta.set(k, s); out.push({ n: ln.n, color: ln.color, to: ln.stops[q[3] === 0 && q[2] < n - 1 ? n - 1 : 0].name, sec: s, car: c.no }); } }
    return out.sort((a, b) => a.sec - b.sec).slice(0, max);
  }
  nearStop(x, z, r) { if (this.below) return this.metro.nearStop(); let b = null, d = r; for (const ln of this.lines) for (const s of ln.stops) { const q = Math.hypot(s.x - x, s.z - z); if (q < d) { d = q; b = s; } } return b; }
}
void G;
