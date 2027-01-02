/**
 * One damped orbit rig for everything: follow the player, watch a resident, fly over the map.
 * Interiors never switch rigs: `indoor01` only bends pitch/zoom limits, so crossing a doorway has no jump.
 */
import * as THREE from 'three';
import { clamp, damp, dampAngle, terrainHeight } from './lib/shared.js';

const DEG = Math.PI / 180;
const EYE = 1.05;                         // focus height above the feet
const FOLLOW = { min: 3, max: 40, pMin: 14 * DEG, pMax: 80 * DEG };
const FREE = { min: 4, max: 75, pMin: 24 * DEG, pMax: 85 * DEG };
// Looking up: dragging on past the lowest angle raises the gaze. rest = drag swallowed before it starts, top = highest gaze above the horizon.
const UP = { rest: 11 * DEG, give: 0.12, gain: 1.15, top: { follow: 50 * DEG, observe: 50 * DEG, free: 30 * DEG }, eye: { follow: 0.45, observe: 0.45, free: 1.7 }, near: 1.9 };
const INDOOR_MAX_DIST = 10.5;
const INDOOR_PITCH = 42 * DEG;
const VIEW = { pitch: 19 * DEG, dist: 7.4, climb: 1.5, near: 2.2 }; // the usual view along the street; climb = price of rising over what stands behind the person (coming closer is cheaper, or the town turns into a view from above); near = closer than this while standing: look for a better side
const LIFTS = [0, 6, 12, 18, 25, 32, 40, 50, 60].map((d) => d * DEG);
// Chase: the view trails behind the walker. Angles are between "behind the walker" and the present view.
const CHASE = { hold: 2.5, warm: 0.22, rate: 2, rateIn: 1.25, start: 11 * DEG, startIn: 20 * DEG, stop: 2 * DEG };
const wrapPi = (a) => { a %= Math.PI * 2; return a > Math.PI ? a - Math.PI * 2 : a < -Math.PI ? a + Math.PI * 2 : a; };
const fade = (x, a, b) => { const t = clamp((b - x) / (b - a), 0, 1); return t * t * (3 - 2 * t); }; // 1 below a, 0 above b
const SWINGS0 = [0], SWINGS = [0, 25, -25, 50, -50, 80, -80, 115, -115].map((d) => d * DEG);

const BOOM = { gap: 0.22, near: 0.9, in: 20, fast: 16, soon: 7, soft: 2.2, out: 2.4, hold: 0.35, ahead: [0.22, 0.45] }; // the camera slides in front of what stands between it and the person: margin, shortest way, rates in and back out, fast = top speed m/s; ahead = seconds of the walk looked ahead, approached at the calmer rate `soon`, not nearer than `soft`

/** Awnings, porch roofs and canopies hang over the pavement, walkers pass below: boxes in the house's own frame, as buildings/shell.js and blockface.js draw them. */
function eavesOf(b) {
  const out = [], add = (x, z, hw, hd, rot, y0, y1) => out.push({ x, z, hw, hd, cos: Math.cos(rot), sin: Math.sin(rot), y0, y1 });
  if (b.access === 'flats') {
    const fam = b.style?.family, deep = fam === 'khru' || fam === 'panel' ? 1.4 : fam === 'stalin' ? 0.36 : 1.05;
    for (const d of b.doors || []) if (d.kind === 'entry') { if (/door_shop/.test(d.id)) for (const q of [-2.1, 2.1]) add(d.x + q, d.z + 0.45, 1.02, 0.45, 0, d.y + 1.82, d.y + 2.3); else add(d.x, d.z + deep / 2, 1.4, deep / 2, 0, d.y + 2.3, d.y + 2.9); }
    return out;
  }
  for (const f of b.features || []) {
    const rot = f.rotY ?? { front: 0, back: Math.PI, left: -Math.PI / 2, right: Math.PI / 2 }[f.side] ?? 0, turn = Math.abs(Math.sin(rot)) > 0.7 && f.kind === 'canopy', w = turn ? f.d : f.w, d = turn ? f.w : f.d, y = f.y ?? (b.y || 0) + 2.6;
    if (f.kind === 'canopy') add(f.x, f.z, f.w / 2, f.d / 2, rot, y - 0.45 * f.d - 0.25, y + 0.05); else if ((f.kind === 'porch' || f.kind === 'veranda') && f.roof && f.roof !== 'none') { const r = f.roofY || y + 2.75; add(f.x, f.z, w / 2 + 0.25, d / 2 + 0.25, rot, r - 0.16, r + (f.roof === 'flat' ? 0.25 : 0.8)); }
  }
  return out;
}
/** Where a ray (unit direction) enters a box standing upright; len = never, or it starts inside. o, d: in the frame of the parent of q. */
function enterBox(q, ox, oy, oz, dx, dy, dz, len, m) {
  let a = 0, b = len; ox -= q.x; oz -= q.z;
  for (let i = 0; i < 3; i++) {
    const o = i === 0 ? ox * q.cos - oz * q.sin : i === 1 ? ox * q.sin + oz * q.cos : oy, d = i === 0 ? dx * q.cos - dz * q.sin : i === 1 ? dx * q.sin + dz * q.cos : dy, lo = (i === 0 ? -q.hw : i === 1 ? -q.hd : q.y0) - m, hi = (i === 0 ? q.hw : i === 1 ? q.hd : q.y1) + m;
    if (Math.abs(d) < 1e-9) { if (o <= lo || o >= hi) return len; continue; }
    const s = (lo - o) / d, t = (hi - o) / d; a = Math.max(a, Math.min(s, t)); b = Math.min(b, Math.max(s, t)); if (a >= b) return len;
  }
  return a > 0 ? a : len;
}

/** Coarse solids of a building for the camera: a box up to the eaves plus a sloped roof. */
function volumeOf(b) {
  let x0 = -b.w / 2, x1 = b.w / 2, z0 = -b.d / 2, z1 = b.d / 2, eave = 3;
  for (const L of b.levels || []) {
    for (const [x, z] of L.outline || []) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    eave = Math.max(eave, (L.y || 0) + (L.h || 3));
  }
  const s = b.style || {}, flat = s.roof === 'flat' || s.roof === 'shed' || s.roof === 'butterfly';
  const p = s.roofPitch == null ? 0.7 : s.roofPitch > 3 ? s.roofPitch * DEG : s.roofPitch;
  const alongX = s.roofRidge !== 'z', half = (alongX ? z1 - z0 : x1 - x0) / 2;
  const roofH = flat ? 1 : clamp(half * Math.tan(Math.min(p, 1.2)), 0.8, 5);
  return { id: b.id, b, eaves: eavesOf(b), x0, x1, z0, z1, cos: Math.cos(b.rotY), sin: Math.sin(b.rotY), eave, roofH, flat, alongX, half, r: Math.hypot(x1 - x0, z1 - z0) / 2 + 1 };
}

const _e = new THREE.Vector3(), _g = new THREE.Vector3();
export class CameraRig {
  constructor({ world, aspect = 1, reducedMotion = false }) {
    this.world = world;
    this.camera = new THREE.PerspectiveCamera(42, aspect, 0.25, 1500);
    this.reduced = reducedMotion;
    this.mode = 'follow';
    this.volumes = (world.buildings || []).map(volumeOf);
    this.byId = new Map(this.volumes.map((v) => [v.id, v]));
    this.edge = world.edge || [];

    this.focus = new THREE.Vector3(); this._look = new THREE.Vector3();
    this.yaw = this.tYaw = 0.6;
    this.pitch = this.tPitch = VIEW.pitch;    // t* = what the user asked for
    this.dist = this.tDist = VIEW.dist;
    this.freeDist = 26; this.free = new THREE.Vector3(); this.freeTarget = new THREE.Vector3();
    this.observeDist = 9;
    this.vYaw = 0; this.vPitch = 0; this.vx = 0; this.vz = 0;
    this.indoor01 = 0;
    this.lift = 0; this.tLift = 0; this.squeeze = 1; this.tSqueeze = 1; this._clearFor = 0; this._probe = 0; this._swing = 0; this._idle = 9;
    this.settle = 1;                        // 0 right after a mode switch: slow glide to the new target
    this.place = null;                      // {buildingId, level} the view is looking into
    this._place = { buildingId: '', level: 0 };
    this.levelOverride = null;
    this.pull = 0; this.up = 0; this.reach = 1e3; this._gaze0 = -10 * DEG; this.walls = null; this.floor = null; // looking up: drag past the limit, damped angle it gives, free room behind the person; walls(x0,y0,z0,x1,y1,z1) → clear?, floor(x,z,y) → height
    this.view = null; this.trees = []; this.movers = null; this.cars = []; this.boom = Infinity; this._boomHold = 0; // view(x0,y0,z0,x1,y1,z1) → free part 0..1 of the line; trees: big firs {x, z, y0, y1, r, trunk}
    this.held = false;                      // a finger or button is on the view right now
    this.chase = true; this.chaseTurn = 0; this._hand = 0; this._walkT = 0; this._om = 0; this._chasing = false; this._covered = 0; this._hx = 0; this._hz = 0;
    this.effPitch = this.pitch;
    this.resize(aspect);
  }

  resize(aspect) {
    this.camera.aspect = aspect;
    this.camera.fov = aspect >= 1 ? 42 : 42 + (1 - aspect) * 26; // portrait phones need a taller frustum
    this.camera.updateProjectionMatrix();
  }

  // ---- user input ----
  get userDist() { return this.mode === 'free' ? this.freeDist : this.mode === 'observe' ? this.observeDist : this.tDist; }
  set userDist(v) {
    const L = this.mode === 'free' ? FREE : FOLLOW, d = clamp(v, L.min, L.max);
    if (this.mode === 'free') this.freeDist = d; else if (this.mode === 'observe') this.observeDist = d; else this.tDist = d;
  }
  orbit(dx, dy) {
    this._idle = 0; this._hand = CHASE.hold;
    this.tYaw -= dx; this.vYaw = 0; this.vPitch = 0;
    this._tilt((this.mode === 'free' ? this.tPitch : this._pitchBase()) + dy, dy);
  }
  /** Angle first, then the gaze; on the way back the other way round. */
  _tilt(p, dy, fling = false) {
    if (this.pull > 0) { this.pull = clamp(this.pull - dy, 0, this._pullMax()); return; }
    const lo = (this.mode === 'free' ? FREE : FOLLOW).pMin; this._setPitch(p);
    if (p < lo && !fling && this._canLookUp()) this.pull = Math.min(lo - p, this._pullMax());
  }
  _canLookUp() { return this.mode === 'free' ? !this.place : this.indoor01 < 0.5 && !this.place; }
  _pullMax() { return UP.rest + (UP.top[this.mode] - this._gaze0) / UP.gain; }
  /** Drag past the limit → angle the gaze is raised by; the first part is a soft stop. */
  _rise() { const q = this.pull; return q < UP.rest ? q * UP.give : Math.min(UP.rest * UP.give + (q - UP.rest) * UP.gain, UP.top[this.mode] - this._gaze0); }
  /** Angle of the camera above what it looks at; negative = gaze above the horizon. Used from outside (tests, pictures). */
  setPitch(p) {
    const lo = (this.mode === 'free' ? FREE : FOLLOW).pMin; this.pull = 0; if (p >= lo) { this.pitch = this.tPitch = p; this.up = 0; return; }
    this.pitch = this.tPitch = lo; const g = this._gaze0, to = p <= 0 ? -p - g : -g * (1 - p / lo); this.pull = clamp((to - UP.rest * UP.give) / UP.gain + UP.rest, 0, this._pullMax()); this.up = this._rise(); this._pin = true;
  }
  /** Indoors the shown pitch may be above the asked one; dragging must start from what is seen. */
  _pitchBase() { return this.indoor01 > 0.5 ? Math.max(this.tPitch, this._indoorPitch(this.dist) * this.indoor01) : this.tPitch; }
  _setPitch(p) { const L = this.mode === 'free' ? FREE : FOLLOW; this.tPitch = clamp(p, L.pMin, L.pMax); }
  /** Inertia after a drag, radians per second. */
  fling(vyaw, vpitch) { if (!this.reduced) { this.vYaw = clamp(-vyaw, -5, 5); this.vPitch = clamp(vpitch, -2.5, 2.5); } }
  zoom(factor) { this.userDist = this.userDist * factor; }
  rotate(a) { this.tYaw += a; if (a) { this._idle = 0; this._hand = CHASE.hold; } }
  /** Yaw that movement keys refer to: turns made by the chase itself do not bend a straight walk. */
  get moveYaw() { return this.tYaw - this.chaseTurn; }
  setChase(on) { this.chase = Boolean(on); this._hand = 0; }
  /**
   * s.vx, s.vz: real ground speed; s.analog: a stick steers relative to the present view (then the error never shrinks by itself,
   * so a strafe must not turn the view), otherwise the direction is fixed in the world while the view swings round.
   */
  _follow(dt, s) {
    const v = Math.hypot(s.vx || 0, s.vz || 0), walking = v > 0.6;
    this._walkT = walking ? this._walkT + dt : 0;
    if (walking) { const k = this._walkT <= dt * 1.5 ? 1 : 1 - Math.exp(-9 * dt); this._hx += (s.vx / v - this._hx) * k; this._hz += (s.vz / v - this._hz) * k; }
    if (this.held || this.vYaw) this._hand = CHASE.hold; else if (walking && this._hand > 0) this._hand -= dt;
    let want = 0;
    if (this.chase && walking && !this.held && this._hand <= 0 && this._walkT > CHASE.warm) {
      const e = wrapPi(Math.atan2(this._hx, this._hz) + Math.PI - this.tYaw), a = Math.abs(e), inside = this.indoor01 > 0.5;
      if (a > (inside ? CHASE.startIn : CHASE.start)) this._chasing = true; else if (a < CHASE.stop) this._chasing = false;
      if (this._chasing) {
        const max = (inside ? CHASE.rateIn : CHASE.rate) * (this.reduced ? 0.6 : 1) * Math.min(1, v / 1.4);
        want = Math.sign(e) * Math.min(max, a * (s.analog ? 1.5 : 2.4)) * (s.analog ? fade(a, 40 * DEG, 80 * DEG) : fade(a, 112 * DEG, 138 * DEG));
      }
    } else this._chasing = false;
    this._om = this.held || !walking ? damp(this._om, 0, 14, dt) : damp(this._om, want, 6, dt);
    if (Math.abs(this._om) < 0.002) { this._om = 0; return; }
    const d = this._om * dt; this.tYaw += d;
    if (!s.analog) this.chaseTurn += d;
  }
  /** Free mode: drag the ground by screen pixels. */
  pan(dxPx, dyPx, viewH) {
    const k = (2 * Math.tan((this.camera.fov * DEG) / 2) * this.dist) / viewH;
    const f = (dyPx * k) / Math.max(0.45, Math.sin(this.pitch)), r = -dxPx * k;
    this._shift(r, f); this.vx = this.vz = 0;
  }
  flingPan(vxPx, vyPx, viewH) {
    if (this.reduced) return;
    const k = (2 * Math.tan((this.camera.fov * DEG) / 2) * this.dist) / viewH;
    this.vx = -vxPx * k; this.vz = (vyPx * k) / Math.max(0.45, Math.sin(this.pitch));
  }
  /** Keyboard/joystick flight, -1..1 each. y > 0 = towards the viewer. */
  fly(x, y, dt, fast) { const v = (6 + this.dist * 0.75) * (fast ? 2 : 1) * dt; this._shift(x * v, y * v); }
  _shift(right, back) {
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw), t = this.freeTarget;
    t.x += right * c + back * s; t.z += -right * s + back * c;
    this._bound(t);
  }
  _bound(t) {
    const e = this.edge;
    if (e.length < 3) return;
    let inside = false, best = Infinity, bx = t.x, bz = t.z;
    for (let i = 0, j = e.length - 1; i < e.length; j = i++) {
      const [ax, az] = e[j], [cx, cz] = e[i];
      if ((cz > t.z) !== (az > t.z) && t.x < ((ax - cx) * (t.z - cz)) / (az - cz) + cx) inside = !inside;
      const dx = cx - ax, dz = cz - az, k = clamp(((t.x - ax) * dx + (t.z - az) * dz) / (dx * dx + dz * dz || 1), 0, 1);
      const px = ax + dx * k, pz = az + dz * k, d = (t.x - px) ** 2 + (t.z - pz) ** 2;
      if (d < best) { best = d; bx = px; bz = pz; }
    }
    if (!inside) { t.x = bx; t.z = bz; }
  }
  /** Free mode: look at another storey of the house under the focus. */
  stepLevel(d) {
    if (this.mode !== 'free' || !this.place) return;
    const n = this.byId.get(this.place.buildingId)?.b.levels?.length || 1;
    this.levelOverride = clamp(this.place.level + d, 0, n - 1);
  }

  /** Houses of the big city come and go with their piece of the map. */
  addHouses(list) { for (const b of list) if (!this.byId.has(b.id)) { const v = volumeOf(b); this.byId.set(b.id, v); this.volumes.push(v); } }
  dropHouses(ids) { for (const id of ids) { this.setAbsent(id, true); this.byId.delete(id); } if (this.place && !this.byId.has(this.place.buildingId)) this.place = null; if (ids.includes(this._freeB)) this._freeB = null; if (this._near) this._near.length = 0; }
  /** An empty plot blocks no view. */
  setAbsent(id, off) { const v = this.byId.get(id), i = v ? this.volumes.indexOf(v) : -1; if (off && i >= 0) this.volumes.splice(i, 1); else if (!off && v && i < 0) this.volumes.push(v); }
  /** Another house stands on this lot now (own plan of a player). */
  setBuilding(b) { const o = this.byId.get(b.id), v = volumeOf(b), i = this.volumes.indexOf(o); this.byId.set(b.id, v); if (i >= 0) this.volumes[i] = v; }
  setMode(mode, at = null) {
    if (mode === this.mode && !at) return;
    if (mode === 'free') {
      this.freeTarget.copy(at || this.focus);
      this._bound(this.freeTarget);
      if (this.mode !== 'free') this.freeDist = clamp(Math.max(this.dist * 1.5, 18), FREE.min, FREE.max);
      if (this.mode !== 'free') { this._savedPitch = this.tPitch; this.tPitch = Math.max(this.tPitch, 45 * DEG); }
    } else if (this.mode === 'free' && this._savedPitch) this.tPitch = this._savedPitch;
    this.mode = mode; this.pull = 0; this._pin = false;
    this.levelOverride = null;
    this.vx = this.vz = this.vYaw = this.vPitch = 0;
    this.settle = 0;
  }

  /** Put the view on a point at once (first spawn, respawn, reconnect far away). intro = start further out and glide in. */
  snap(x, y, z, { yaw = null, intro = false } = {}) {
    this.focus.set(x, y + EYE, z);
    if (yaw !== null) this.yaw = this.tYaw = yaw;
    this.chaseTurn = 0; this._om = 0; this._hand = 0; this.pull = this.up = 0; this._pin = false;
    this.pitch = this.tPitch; this.lift = this.tLift = 0; this.squeeze = this.tSqueeze = 1;
    this.dist = intro && !this.reduced ? 30 : this.userDist; this.boom = Infinity; this._probe = 0;
    this.settle = intro ? 0 : 1;
  }

  sane() { const p = this.camera.position, f = this.focus; return Number.isFinite(p.x + p.y + p.z + f.x + f.y + f.z + this.yaw + this.tYaw + this.pitch + this.tPitch + this.dist + this.tDist + this.freeDist + this.lift + this.squeeze + this.indoor01 + this.settle + this.chaseTurn + this._om + this._hx + this._hz + this.pull + this.up + this.freeTarget.x + this.freeTarget.z + this.vYaw + this.vPitch); }
  /** Forget every damped value. */
  reset(x, y, z, yaw) {
    this.yaw = this.tYaw = Number.isFinite(yaw) ? yaw : 0; this.tPitch = VIEW.pitch; this.tDist = VIEW.dist; this.freeDist = 26; this.observeDist = 9;
    this.lift = this.tLift = 0; this.squeeze = this.tSqueeze = 1; this.indoor01 = 0; this.vYaw = this.vPitch = this.vx = this.vz = 0; this._hx = this._hz = 0; this._swing = 0;
    this.mode = 'follow'; this.freeTarget.set(x, y, z); this.camera.position.set(x, y + 4, z); this.camera.quaternion.identity(); this.snap(x, y, z);
  }

  // ---- solids ----
  _inside(v, x, y, z, m = 0.55) {
    if (this.below) return false; // under the houses
    if (y > v.eave + v.roofH + 0.6) return false;
    const dx = x - v.b.x, dz = z - v.b.z, lx = dx * v.cos - dz * v.sin, lz = dx * v.sin + dz * v.cos;
    if (lx < v.x0 - m || lx > v.x1 + m || lz < v.z0 - m || lz > v.z1 + m) return false;
    if (v.flat || y < v.eave + 0.5) return true;
    const off = v.alongX ? Math.abs(lz - (v.z0 + v.z1) / 2) : Math.abs(lx - (v.x0 + v.x1) / 2);
    return y < v.eave + 0.6 + v.roofH * (1 - off / (v.half + m));
  }
  /** The same for what hangs or stands outside: awnings, porch roofs, kiosks, monuments, the New Year firs. (dx, dy, dz) = unit direction. */
  _free(fx, fy, fz, dx, dy, dz, len, skip, m = BOOM.gap) {
    if (this.below === 2) return len; if (this.below && this.view) { _e.set(fx + dx * len, fy + dy * len, fz + dz * len); _g.set(fx, fy, fz); this.roof?.(_e, _g); return len * this.view(fx, fy, fz, _e.x, _e.y, _e.z); } // the metro: only its own walls
    for (const v of this._near) {
      if (v.id === skip || !v.eaves.length) continue; const ox = fx - v.b.x, oz = fz - v.b.z, lx = ox * v.cos - oz * v.sin, lz = ox * v.sin + oz * v.cos, ex = dx * v.cos - dz * v.sin, ez = dx * v.sin + dz * v.cos;
      for (const q of v.eaves) len = enterBox(q, lx, fy, lz, ex, dy, ez, len, m);
    }
    for (const t of this.trees) { // a cone; steps are enough, its side is never steep to the line
      const ox = fx - t.x, oz = fz - t.z; if (ox * ox + oz * oz > (len + t.r + 1) ** 2) continue; const hit = (l) => { const y = fy + dy * l; if (y > t.y1) return false; const r = y < t.y0 - m ? t.trunk : t.r * (1 - Math.max(0, (y - t.y0) / (t.y1 - t.y0))); return Math.hypot(ox + dx * l, oz + dz * l) < r + m; };
      if (!hit(0)) for (let l = 0.2; l <= len; l += 0.2) if (hit(l)) { let a = l - 0.2, b = l; for (let i = 0; i < 6; i++) { const c = (a + b) / 2; if (hit(c)) b = c; else a = c; } len = a; break; }
    }
    for (const q of this.cars) len = enterBox(q, fx, fy, fz, dx, dy, dz, len, m);
    if (this.view && !this.place) len *= this.view(fx, fy, fz, fx + dx * len, fy + dy * len, fz + dz * len);
    return len;
  }
  /** Free way from the person along a line, houses included: to the centimetre, for the camera itself. */
  _way(fx, fy, fz, dx, dy, dz, len, skip) {
    len = this._free(fx, fy, fz, dx, dy, dz, len, skip); const m = BOOM.gap;
    for (const v of this._near) {
      if (v.id === skip || this._inside(v, fx, fy, fz, m)) continue;
      for (let l = 0.25; l < len + 0.25; l += 0.25) { const e = Math.min(l, len); if (this._inside(v, fx + dx * e, fy + dy * e, fz + dz * e, m)) { let a = l - 0.25, b = e; for (let i = 0; i < 6; i++) { const c = (a + b) / 2; if (this._inside(v, fx + dx * c, fy + dy * c, fz + dz * c, m)) b = c; else a = c; } len = a; break; } }
    }
    return len;
  }
  /** How far the view line stays free of foreign buildings, up to `len`. */
  _clear(fx, fy, fz, yaw, pitch, len, skip) {
    const cp = Math.cos(pitch), dx = Math.sin(yaw) * cp, dy = Math.sin(pitch), dz = Math.cos(yaw) * cp;
    for (const v of this._near) {
      if (v.id === skip) continue;
      for (let t = 0.8; t <= len + 0.01; t += 0.5) if (this._inside(v, fx + dx * t, fy + dy * t, fz + dz * t)) { len = t - 0.5; break; }
    }
    return Math.max(0.3, this._free(fx, fy, fz, dx, dy, dz, len, skip, 0.3));
  }
  _indoorPitch(dist) { return Math.max(INDOOR_PITCH, Math.asin(clamp(2.55 / Math.max(2.6, dist), 0, 0.98))); }

  buildingAt(x, z) {
    for (const v of this.volumes) {
      const dx = x - v.b.x, dz = z - v.b.z;
      if (dx * dx + dz * dz > v.r * v.r) continue;
      const lx = dx * v.cos - dz * v.sin, lz = dx * v.sin + dz * v.cos;
      if (lx > v.x0 && lx < v.x1 && lz > v.z0 && lz < v.z1) return v;
    }
    return null;
  }

  // ---- looking up ----
  /** Distance and height of the camera for the present gaze: [metres behind the person, height above the floor, gaze]. */
  _stand(d0) {
    const g = this._gaze0 + this.up, free = this.mode === 'free', k = 1 - fade(g, this._gaze0, 14 * DEG), eye = UP.eye[this.mode];
    if (free) return [d0, eye, g, k];
    const below = g - 0.27 * this.camera.fov * DEG, head = Math.max(0.85, 0.62 + EYE - eye - (this._slope || 0)); // the head a good quarter of the picture under its middle
    return [Math.min(d0, below > 0.02 ? Math.max(UP.near * clamp(0.6 / this.camera.aspect, 1, 1.35), head / Math.tan(below)) : 1e3), eye, g, k];
  }
  _under(x, z, y) { if (this.below) return this.floor?.(x, z, y + 0.6) ?? y - 0.6; const t = terrainHeight(this.world, x, z), g = this.floor ? this.floor(x, z, y + 0.6) : null; return g != null && g > t && g < y + 1.2 ? g : t; }
  /** How far back the camera may go at its low height before a wall. */
  _room() {
    const [d, eye, , k] = this._stand(this.dist * Math.cos(this.pitch)), f = this.focus, feet = f.y - EYE, sx = Math.sin(this.yaw), sz = Math.cos(this.yaw), y0 = f.y + 0.3;
    const ok = (l) => { const x = f.x + sx * l, z = f.z + sz * l, y = (this._under(x, z, feet) + eye) * k + (f.y + Math.sin(this.pitch) * l) * (1 - k), L = Math.hypot(x - f.x, y - y0, z - f.z) || 1; if (this._free(f.x, y0, f.z, (x - f.x) / L, (y - y0) / L, (z - f.z) / L, L, this.place?.buildingId) < L - 0.01) return false; if (this.walls && !this.walls(f.x, y0, f.z, x, y, z)) return false; for (const v of this._near) if (v.id !== this.place?.buildingId && this._inside(v, x, y, z)) return false; return true; };
    let a = 0.3, b = d + 0.3; if (ok(b)) { this.reach = 1e3; return; } for (let i = 0; i < 6; i++) { const m = (a + b) / 2; if (ok(m)) a = m; else b = m; } this.reach = Math.max(0.3, a - 0.3);
  }
  /** Places the camera low behind the person and raises the gaze; continuous with the ordinary view at up = 0. */
  _lookUp(d0) {
    const f = this.focus, pos = this.camera.position, h0 = Math.hypot(pos.x - f.x, pos.z - f.z), [want, eye, g, k] = this._stand(h0); this._reach = damp(this._reach ?? want, Math.min(want, this.reach), this.reach < (this._reach ?? 0) ? 30 : 4, this._dt || 0.016);
    const h = Math.min(want, this._reach), x = f.x + Math.sin(this.yaw) * h, z = f.z + Math.cos(this.yaw) * h, feet = f.y - EYE, under = this._under(x, z, feet); this._slope = damp(this._slope || 0, clamp(under - feet, -0.3, 1), 5, this._dt || 0.016); // ground rising behind the person
    let y = pos.y + (under + eye - pos.y) * k; if (this.mode !== 'free') y += (feet + 1.95 - y) * fade(h / want, 0.45, 0.85) * k; // no room behind the person: over his head
    pos.set(x, Math.max(y, under + 0.3), z); const r = 10; this._look.set(x - Math.sin(this.yaw) * Math.cos(g) * r, pos.y + Math.sin(g) * r, z - Math.cos(this.yaw) * Math.cos(g) * r);
    return this.mode === 'free' ? d0 : Math.max(1.5, h);
  }

  // ---- per frame ----
  /** subject {x,y,z, buildingId|null, level, onStairs} — whom we look at in follow/observe mode. */
  update(dt, subject) {
    this._dt = dt; if (!this.up) { this._reach = undefined; this._slope = 0; }
    this.settle = Math.min(1, this.settle + dt / 1.1);
    this._idle += dt;
    const ease = this.settle * this.settle;
    if (this.vYaw || this.vPitch) {
      this.tYaw += this.vYaw * dt; this._tilt(this.tPitch + this.vPitch * dt, this.vPitch * dt, true);
      const k = Math.exp(-4.5 * dt); this.vYaw *= k; this.vPitch *= k;
      if (Math.abs(this.vYaw) + Math.abs(this.vPitch) < 0.01) this.vYaw = this.vPitch = 0;
    }

    let tx, ty, tz, bid = null, level = 0, lamXZ = 3 + 12 * ease, lamY = 3 + 5 * ease;
    if (this.mode === 'free') {
      if (this.vx || this.vz) {
        this._shift(this.vx * dt, this.vz * dt);
        const k = Math.exp(-4 * dt); this.vx *= k; this.vz *= k;
        if (Math.abs(this.vx) + Math.abs(this.vz) < 0.05) this.vx = this.vz = 0;
      }
      tx = this.freeTarget.x; tz = this.freeTarget.z;
      const v = this.buildingAt(tx, tz), n = v?.b.levels?.length || 0;
      if (v && n) {
        if (this._freeB !== v.id) { this._freeB = v.id; this.levelOverride = null; this._freeL = -1; }
        // Zooming in peels the house floor by floor: roof → top storey → ... → ground floor.
        const step = 6, h = 0.8, cur = this._freeL; let L = -1;
        for (let i = 0; i < n; i++) if (this.freeDist < 14 + i * step + (cur >= 0 && cur <= i ? h : -h)) { L = i; break; }
        this._freeL = L;
        if (L >= 0) { bid = v.id; level = this.levelOverride ?? L; }
        ty = L >= 0 ? v.b.levels[level].y : v.b.y || 0;
      } else { this._freeB = null; ty = terrainHeight(this.world, tx, tz); }
      lamXZ = 4 + 10 * ease; lamY = 4;
    } else {
      tx = subject.x; ty = subject.y; tz = subject.z; bid = subject.buildingId || null; level = subject.level || 0;
      if (subject.onStairs) lamY = Math.min(lamY, 4.5);
      if (this.mode === 'follow') this._follow(dt, subject);
    }
    // Storey changes are debounced so the ceiling does not flicker on the stairs.
    if (bid !== (this.place?.buildingId ?? null) || (bid && level !== this.place.level)) {
      const wait = bid && this.place?.buildingId === bid ? 0.18 : 0.05;
      this._placeT = (this._placeT || 0) + dt;
      if (this._placeT > wait) { if (bid) { this._place.buildingId = bid; this._place.level = level; this.place = this._place; } else this.place = null; this._placeT = 0; }
    } else this._placeT = 0;

    this.focus.x = damp(this.focus.x, tx, lamXZ, dt);
    this.focus.z = damp(this.focus.z, tz, lamXZ, dt);
    this.focus.y = damp(this.focus.y, ty + EYE, lamY, dt);
    this.indoor01 = damp(this.indoor01, this.place ? 1 : 0, this.place ? 3 : 2.2, dt);
    if (this.indoor01 < 0.002) this.indoor01 = 0;
    const i01 = this.indoor01 * this.indoor01 * (3 - 2 * this.indoor01);

    this.yaw = dampAngle(this.yaw, this.tYaw, 16, dt);
    const asked = this.userDist;
    const wantDist = this.mode === 'free' ? asked : asked + (Math.min(asked, INDOOR_MAX_DIST) - asked) * i01;
    this.dist = damp(this.dist, wantDist, 2 + 5 * ease, dt);

    let p = this.tPitch;
    p += Math.max(0, this._indoorPitch(this.dist) - p) * i01;
    this.pitch = damp(this.pitch, p, 12, dt);

    // A short pull springs back by itself, a raised gaze comes down when the person walks on or goes inside.
    if (this.pull) {
      if (this.held) this._pin = false;
      const walks = this.mode !== 'free' && this._walkT > 0.35 && !this.held && !this._pin;
      if (!this._canLookUp()) this.pull = damp(this.pull, 0, 7, dt); else if (walks) this.pull = damp(this.pull, 0, 2.6, dt); else if (this.pull < UP.rest && !this.held) this.pull = damp(this.pull, 0, 6, dt);
      if (this.pull < 0.002) this.pull = 0;
    }
    this.up = damp(this.up, this._rise(), this.held ? 14 : 7, dt); if (this.up < 0.0005) this.up = 0;

    // Neighbouring houses must never cover the subject or swallow the camera: raise first, then come closer.
    if ((this._probe -= dt) <= 0) {
      this._probe = 0.08;
      this._near = this._near || []; this._near.length = 0;
      if (this.up > 0) this._room();
      for (const v of this.volumes) if (Math.hypot(v.b.x - this.focus.x, v.b.z - this.focus.z) < v.r + this.dist + 1) this._near.push(v);
      const skip = this.place?.buildingId || (this.mode === 'free' ? this._freeB : null), { x, y, z } = this.focus;
      const climb = this.mode === 'follow' && !this.place && !this.below ? VIEW.climb : 0.5, top = climb > 0.5 ? Math.max(50 * DEG, this.pitch) : 82 * DEG; let best = -9, bl = 0, bs = 1, by = 0, hl = 0, hs = 1;
      if ((this._near.length || this.trees.length || this.view) && this.up < 0.05) for (const yo of (this._idle > 1.5 && this.mode !== 'free' && (!(this.chase && this.mode === 'follow') || this._covered > 1) ? SWINGS : SWINGS0)) {
        for (const l of LIFTS) {
          const pp = Math.min(this.pitch + l, top), c = this._clear(x, y, z, this.tYaw + yo, pp, this.dist + 0.8, skip) - 0.8;
          const s = clamp(c / this.dist, 0, 1), score = s - l * climb - (yo ? 0.12 + Math.abs(yo) * 0.2 : 0) - 0.8 * (1 - clamp(c / 2.6, 0, 1)); // nose to nose with the person is worse than a view from above
          if (score > best + 1e-4) { best = score; bl = pp - this.pitch; bs = s; by = yo; }
          if (pp >= top) break;
        }
        if (!yo) { hl = bl; hs = bs; if (best > 0.93) break; }
      }
      this._swing = by; if (Math.abs(by) > 12 * DEG) { bl = hl; bs = hs; } // until it has come round, the best view from here
      // Chasing leaves the view alone while standing, unless a wall or porch hides the player for good.
      const still = this.mode === 'follow' && this._walkT === 0;
      if (by) this._covered = still ? 2 : 0; else this._covered = still && (bl > 30 * DEG || bs * this.dist < VIEW.near) ? this._covered + 0.08 : 0;
      const relax = bl < this.tLift - 0.01 || bs > this.tSqueeze + 0.02;
      this._clearFor = relax ? this._clearFor + 0.08 : 0;
      if (!relax || this._clearFor > 0.45) { this.tLift = bl; this.tSqueeze = Math.max(bs, Math.min(1, 3.6 / this.dist)); }
    }
    // Behind a tall house lifting is not enough: drift around it, but never against the user's hand.
    if (this._swing && this._idle > 1.5) { const q = Math.sign(this._swing) * Math.min(Math.abs(this._swing), 0.9 * dt); this.tYaw += q; if (!subject.analog) this.chaseTurn += q; } // looking round a corner must not turn the walker
    this.lift = damp(this.lift, this.tLift, this.tLift > this.lift ? 4.5 : 1.8, dt);
    this.squeeze = damp(this.squeeze, this.tSqueeze, this.tSqueeze < this.squeeze ? 4.5 : 1.6, dt);

    const pitch = Math.min(this.pitch + this.lift, 84 * DEG); let d = this.dist * this.squeeze;
    const cp = Math.cos(pitch), pos = this.camera.position, f = this.focus;
    this.cars = (this.mode !== 'free' && !this.place && this.movers?.(f)) || []; // trams beside the person, from outside
    if (this.mode !== 'free' && this._near) { // what still stands in between: stop before it, quickly but not in one frame; go back slowly
      const skip = this.place?.buildingId || null, sp = Math.sin(pitch), floor = BOOM.near, ray = (x, z, yaw) => Math.max(floor, this._way(x, f.y, z, Math.sin(yaw) * cp, sp, Math.cos(yaw) * cp, d, skip));
      const kv = 1 - Math.exp(-10 * dt), vx = (f.x - (this._fx ?? f.x)) / Math.max(dt, 1e-3), vz = (f.z - (this._fz ?? f.z)) / Math.max(dt, 1e-3), jump = vx * vx + vz * vz > 400; // a jump of the view is no walk
      this._vx = jump ? 0 : (this._vx || 0) + (vx - (this._vx || 0)) * kv; this._vz = jump ? 0 : (this._vz || 0) + (vz - (this._vz || 0)) * kv;
      const now = this.up > 0.05 ? d : ray(f.x, f.z, this.yaw); let soon = now;
      if (this.up <= 0.05 && !skip) { const moves = Math.hypot(this._vx, this._vz) > 0.3, turn = wrapPi(this.tYaw - this.yaw); if (moves || Math.abs(turn) > 0.02) for (const t of BOOM.ahead) { const x = f.x + this._vx * t, z = f.z + this._vz * t; if (moves && this._near.some((v) => this._inside(v, x, f.y, z, 0.25))) break; soon = Math.min(soon, Math.max(BOOM.soft, ray(x, z, this.yaw + turn * t * 2))); } }
      if (soon >= d - 0.01 && this.boom >= d - 0.02) this.boom = Infinity; else {
        if (this.boom > d) this.boom = d;
        if (soon < this.boom) { const a = damp(this.boom, soon, BOOM.soon, dt), b = now < this.boom ? Math.max(damp(this.boom, now, BOOM.in, dt), this.boom - BOOM.fast * dt) : a; this.boom = Math.min(a, b); this._boomHold = BOOM.hold; } else if ((this._boomHold -= dt) <= 0) this.boom = damp(this.boom, soon, BOOM.out, dt);
        d = Math.min(d, this.boom);
      }
    } else this.boom = Infinity;
    this._fx = f.x; this._fz = f.z;
    pos.set(f.x + Math.sin(this.yaw) * cp * d, f.y + Math.sin(pitch) * d, f.z + Math.cos(this.yaw) * cp * d);
    if (this.below !== 2) this.roof?.(pos, f); // stairs and halls of the metro: under the ceiling, not out in the street
    const ground = this.below ? (this.floor?.(pos.x, pos.z, Math.min(f.y - 0.5 + Math.hypot(pos.x - f.x, pos.z - f.z) * 0.62, Math.max(pos.y, f.y - 1.2))) ?? f.y - 1.6) + (this.below === 2 ? 0.2 : 0.8) : terrainHeight(this.world, pos.x, pos.z) + 0.9;
    if (pos.y < ground) pos.y = ground;
    // Look a little above the subject: more street ahead, the figure sits in the lower half as on a stage.
    this._look.copy(f); if (this.mode !== 'free') this._look.y += d * 0.075 * (1 - i01 * 0.6);
    if (this.up > 0) d = this._lookUp(d); else this._gaze0 = Math.max(-35 * DEG, Math.atan2(this._look.y - pos.y, Math.hypot(pos.x - f.x, pos.z - f.z) || 1));
    this.camera.lookAt(this._look);
    this.effPitch = pitch; this.effDist = d;
    const near = clamp(d * 0.06, 0.15, 1.2);
    if (Math.abs(near - this.camera.near) > 0.05) { this.camera.near = near; this.camera.updateProjectionMatrix(); }
  }
}

