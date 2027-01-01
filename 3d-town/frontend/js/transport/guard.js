/**
 * The own player and the vehicles, without the delay of the network: the drawn tram brakes for him at once, and who jumps in right before it is led out of the lane
 * to the side. Nobody is driven through and nobody is thrown back. Server side: backend/sim/giveway.py. Owner: TRANSPORT.
 */
import { clamp } from '../lib/shared.js';
import { HALF, JOINTS } from './path.js';

const W = 1.2, R = 0.25, PUSH = 6.5, LEAD = 0.35, NEED = W + R + 0.03;

/** Metres from the bumper to the place where he crosses the lane if both want to be there at the same time, else null. */
export function meet(lat, along, vlat, vlong, v, half, length) {
  const side = Math.abs(lat) - half; if (side <= 0) return along > -0.5 ? along + Math.min(0, vlong) * (0.3 + v / 4) : null;
  const near = lat > 0 ? -vlat : vlat; if (near < 0.4 || side > 9) return null;
  const t0 = side / near, t1 = (side + 2 * half) / near, at = along + vlong * t0; if (t0 > 3 || at < -0.5) return null;
  v = Math.max(v, 2); return at / v > t1 + 0.5 || at / v + 0.35 < t0 ? null : at;
}

export class Guard {
  constructor(T) { this.T = T; this.p = [0, 0, 0]; this.q = [0, 0, 0]; this.l = { x: 0, z: 0 }; }
  get on() { const { app, ride } = this.T, me = app.me; return !ride && !app.dead && !me.seat && !me.building && !app.creating && !app.arrival && !this.T.below; }
  /** m/s the drawn car may have now because of the own player; `dt` for the last metre. */
  limit(c, dt) {
    const me = this.T.app.me, v = c.v; if (!this.on || Math.abs(c.x - me.x) + Math.abs(c.z - me.z) > 75 || Math.abs(c.y - me.y) > 2.5 || v < 0.05 && c.side) return 99;
    const up = c.dir ? -1 : 1, f = c.s + up * HALF, look = 8 + v * v / 4 * 1.15 + v * 0.3, { p, q } = this; let best = 100, at = -1;
    for (let d = -4; d <= look + 8; d += 2) { const s = f + up * d; if (s < 0 || s > c.line.len) break; c.line.point(c.dir, s, p); const w = (p[0] - me.x) ** 2 + (p[2] - me.z) ** 2; if (w < best) { best = w; at = d; } }
    if (best > 90) return 99; c.line.point(c.dir, clamp(f + up * (at - 0.5), 0, c.line.len), p); c.line.point(c.dir, clamp(f + up * (at + 0.5), 0, c.line.len), q);
    const l = Math.hypot(q[0] - p[0], q[2] - p[2]) || 1, ux = (q[0] - p[0]) / l, uz = (q[2] - p[2]) / l, dx = me.x - (p[0] + q[0]) / 2, dz = me.z - (p[2] + q[2]) / 2, lat = dx * uz - dz * ux, along = at + dx * ux + dz * uz;
    const vx = me.moving ? me.vx : 0, vz = me.moving ? me.vz : 0, d = meet(lat, along, vx * uz - vz * ux, vx * ux + vz * uz, v, W + 0.15 + R, 2 * HALF); if (d === null) return 99;
    let lim = Math.sqrt(2 * 5 * Math.max(0, d - R - 1.8)); if (Math.abs(lat) < NEED && along > -0.3) { const gap = Math.max(0, along - R - 0.05); lim = Math.min(lim, gap / Math.max(dt, 0.004)); if (gap < 1.5) c.hard = true; } return lim;
  }
  /** Before the player walks: out of the lane. */
  step(dt) {
    if (!this.on) return; const { app } = this.T, me = app.me; dt = Math.min(dt, 0.1);
    for (const c of this.T.cars) {
      if (Math.abs(c.x - me.x) > 16 || Math.abs(c.z - me.z) > 16 || Math.abs(c.y - me.y) > 2) continue; const L = c.local(me.x, me.z, this.l), a = L.z * (c.dir ? -1 : 1), go = c.v > 0.2;
      if (a > -HALF - 0.28 && a < HALF + (go ? 0.3 + c.v * LEAD : 0.25) && Math.abs(L.x) < W + R) { const f = c.frames[c.sec(L.z)]; this._out(f.uz, -f.ux, L.x, NEED, dt); }
    }
    for (const c of this.T.taxi.list) if (c.on) this._car(c.x, c.y, c.z, c.rot, c.v, 0.86, 2.05, dt);
    for (const id of ['v:bus', 'v:van']) { const e = app.ents.get(id); if (!e) continue; const o = (this[id] ||= { x: e.x, z: e.z, v: 0 }), v = Math.hypot(e.x - o.x, e.z - o.z) / Math.max(dt, 1e-3); o.v += ((v > 30 ? 0 : v) - o.v) * (1 - Math.exp(-6 * dt)); o.x = e.x; o.z = e.z; this._car(e.x, e.y, e.z, e.rot, o.v, id === 'v:bus' ? 1.2 : 0.95, id === 'v:bus' ? 3.75 : 2.3, dt); }
  }
  _car(x, y, z, rot, v, w, front, dt) {
    const me = this.T.app.me, dx = me.x - x, dz = me.z - z; if (v < 0.2 || Math.abs(dx) > 10 || Math.abs(dz) > 10 || Math.abs(y - me.y) > 1.6) return; const s = Math.sin(rot), c = Math.cos(rot), f = dx * s + dz * c, o = dx * c - dz * s;
    if (f > -front - 0.2 && f < front + 0.3 + v * LEAD && Math.abs(o) < w + R) this._out(c, -s, o, w + R + 0.03, dt);
  }
  /** One step sideways; his own steps towards the lane do not count. */
  _out(nx, nz, off, need, dt) {
    const { app } = this.T, me = app.me, own = me.moving ? me.vx * nx + me.vz * nz : 0; let side = Math.abs(off) < 0.5 && Math.abs(own) > 1.5 ? Math.sign(own) : off >= 0 ? 1 : -1;
    for (let i = 0; i < (Math.abs(off) < 0.6 ? 2 : 1); i++, side = -side) {
      const k = Math.min(need - off * side, PUSH * dt), r = app.physics.move(me.x, me.y, me.z, nx * k * side, nz * k * side, R), got = ((r[0] - me.x) * nx + (r[2] - me.z) * nz) * side;
      if (got > 0.3 * k) { me.x = r[0]; me.y = r[1]; me.z = r[2]; const into = (me.vx * nx + me.vz * nz) * side; if (into < 0) { me.vx -= into * side * nx; me.vz -= into * side * nz; } this.wall = { nx: nx * side, nz: nz * side, t: performance.now() }; return; }
    }
  }
  /** Hull of a car for the walker: in front of a moving one the lane is closed already. */
  box(c, i, o) {
    const f = c.frames[i], h = (JOINTS[i + 1] - JOINTS[i]) / 2, lead = c.dir ? 0 : 2, more = i === lead && c.v > 0.5 ? c.v * LEAD * 0.9 : 0, up = c.dir ? -1 : 1;
    o.x = f.x + f.ux * up * more / 2; o.y = (f.y0 + f.y1) / 2; o.z = f.z + f.uz * up * more / 2; o.hw = W; o.hd = h + 0.03 + more / 2; o.rotY = Math.atan2(f.ux, f.uz); o.h = 2.8;
  }
}
