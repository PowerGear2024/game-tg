// 2.5D character controller, client prediction. Line-by-line mirror of backend/world/physics.py:
// change both files together, tests/test_physics.py compares them.
//
//   const p = new Physics(world);                    // parsed shared/world.json
//   p.move(x, y, z, dx, dz, r?, bodies?)             -> [x, y, z, hit]
//   p.ground(x, z, y) -> number|null                 p.canStand(x, z, y, r?) -> bool
//   p.locate(x, y, z) -> [buildingId|null, level, roomId|null]
//   p.setDoor(id, open01)                            p.toWorld(buildingId, lx, lz, rot?) -> [x, z, rot]
//   p.lineClear(x0, y0, z0, x1, y1, z1, r?, doors?)  p.doorsNear(x, y, z, r) -> [doorId, ...] nearest first
//   p.doors: Map(id -> {id,b,level,kind,style,x,y,z,rot,w,h,open})
//   p.setBuilding(id, present)  empty lot <-> house, with outdoor colliders/supports/forbid tagged 'b:<id>';
//                               buildings with initial === 'plot' start absent; p.absent: Set of ids
//   p.step(jump, x, y, z, vx, vz, dt, r?, bodies?, can?) -> [x, y, z, hit, TOOK_OFF | LANDED flags], jump = new Jump();
//       (x, y, z) stays the point on the ground, jump.h is the height of the feet above it: draw at y + jump.h and
//       never pass that to move(). jump.ask() on the button, jump.reset() when seated, lying, dead or teleported.
//   p.headroom(x, y, z, r?) -> metres             p.spread(x, y, z, dt, r?, bodies?) -> [x, y, z] soft push-apart
//   p.addArea(part) / p.dropArea(id)  streaming: new Physics(index) with only `edge` and the water polygons, then parts
//       {id, rect: [x0, z0, x1, z1], hills, forbid, colliders, supports, buildings} in any order
//       (backend/world/areas.py cuts a world into them); without rect a part adds things to ground that is there.
// Door leaf: hinge -1/+1 = jamb at local x = -w/2 / +w/2; swing +1/-1 opens towards local +z / -z; 100 deg.
// world.relief = {x0, z0, step, nx, nz, h: [cm, rows along x]}: height of the land, bilinear between the nodes; p.height(x, z)
// bodies: [x,y,z,r,h?] circles, [x,y,z,hw,hd,rotY,h?] boxes, or objects with the same names.

export const BODY_R = 0.25;
export const BODY_H = 1.5;
export const STEP_UP = 0.42;
export const MAX_DROP = 0.6;
const LIFT = STEP_UP * 0.7;
const SUBSTEP = 0.1;
const CHUNK = 0.3;
const INFLATE = 0.85;
const DOOR_OPEN = 0.6;
export const DOOR_ANGLE = 100.0 * Math.PI / 180.0;
const LEAF_HALF = 0.03;
const SEAM = 0.002;
const EPS = 1e-4;
export const JUMP_V = 3.15;
export const JUMP_G = 11.0;
export const JUMP_BUFFER = 0.14;
export const JUMP_COYOTE = 0.12;
export const JUMP_REST = 0.28;
export const JUMP_COST = 0.4;
const AIR_ACC = 3.5;
const FALL_MIN = 0.22;
const HEAD = 1.75;
const SLAB = 0.25;
const SPREAD = 1.5;
export const TOOK_OFF = 1;
export const LANDED = 2;
const KEY = 4096;
const TURNS = [[0.75, 0.4330127018922193], [0.75, -0.4330127018922193],
  [0.25, 0.4330127018922193], [0.25, -0.4330127018922193]];
const NONE = [];

const { sqrt, sin, cos, floor, abs, min, max } = Math;

export function pointInPoly(x, z, poly) {
  let inside = false;
  let x1 = poly[poly.length - 1][0], z1 = poly[poly.length - 1][1];
  for (let i = 0; i < poly.length; i++) {
    const x0 = poly[i][0], z0 = poly[i][1];
    if ((z0 > z) !== (z1 > z) && x < (x1 - x0) * (z - z0) / (z1 - z0) + x0) inside = !inside;
    x1 = x0; z1 = z0;
  }
  return inside;
}

function rowsOf(poly) {
  // polygon edges by the 1 m rows they touch
  const out = new Map();
  let x1 = poly[poly.length - 1][0], z1 = poly[poly.length - 1][1];
  for (const p of poly) {
    const x0 = p[0], z0 = p[1];
    for (let iz = floor(min(z0, z1)); iz <= floor(max(z0, z1)); iz++) put(out, iz, [x0, z0, x1, z1]);
    x1 = x0; z1 = z0;
  }
  return out;
}

const reliefOf = (r) => (r && r.h.some((v) => v) ? [r.x0, r.z0, r.step, r.nx, r.nz, Int16Array.from(r.h)] : null);

const rowOf = (key) => (key + KEY / 2) - floor((key + KEY / 2) / KEY) * KEY - KEY / 2;

function cellEdges(rows, key) {
  const iz = rowOf(key), ix = (key - iz) / KEY;
  return (rows.get(iz) || NONE).filter((e) => max(e[0], e[2]) >= ix);
}

function odd(x, z, segs) {
  let inside = false;
  for (let i = 0; i < segs.length; i++) {
    const e = segs[i], z0 = e[1], z1 = e[3];
    if ((z0 > z) !== (z1 > z) && x < (e[2] - e[0]) * (z - z0) / (z1 - z0) + e[0]) inside = !inside;
  }
  return inside;
}

function box(x, z, hw, hd, c, s, y0, y1) {
  // 0:x 1:z 2:hw 3:hd 4:cos 5:sin 6:y0 7:y1 8:bounding radius; circles have hw = -1 and hd = radius
  return [x, z, hw, hd, c, s, y0, y1, sqrt(hw * hw + hd * hd)];
}

function circle(x, z, r, y0, y1) {
  return [x, z, -1, r, 1, 0, y0, y1, r];
}

function dist(q, x, z) {
  const dx = x - q[0], dz = z - q[1];
  if (q[2] < 0) return sqrt(dx * dx + dz * dz) - q[3];
  const c = q[4], s = q[5];
  const ax = abs(dx * c - dz * s) - q[2];
  const az = abs(dx * s + dz * c) - q[3];
  if (ax <= 0) return az > ax ? az : ax;
  if (az <= 0) return ax;
  return sqrt(ax * ax + az * az);
}

const P = [0, 0];

function push(q, x, z, r) {
  const dx = x - q[0], dz = z - q[1];
  if (q[2] < 0) {
    const d = sqrt(dx * dx + dz * dz);
    if (d < 1e-9) { P[0] = x + q[3] + r; P[1] = z; return; }
    const k = (q[3] + r) / d;
    P[0] = q[0] + dx * k; P[1] = q[1] + dz * k;
    return;
  }
  const c = q[4], s = q[5];
  let lx = dx * c - dz * s;
  let lz = dx * s + dz * c;
  let ax = abs(lx) - q[2];
  let az = abs(lz) - q[3];
  if (ax > 0 && az > 0) {
    const k = r / sqrt(ax * ax + az * az);
    ax = q[2] + ax * k;
    az = q[3] + az * k;
    lx = lx > 0 ? ax : -ax;
    lz = lz > 0 ? az : -az;
  } else if (ax > az) {
    lx = lx > 0 ? q[2] + r : -q[2] - r;
  } else {
    lz = lz > 0 ? q[3] + r : -q[3] - r;
  }
  P[0] = q[0] + lx * c + lz * s; P[1] = q[1] - lx * s + lz * c;
}

function before(a, b) {
  for (let i = 0; i < 9; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}

export function bodyShape(b) {
  if (Array.isArray(b)) {
    const n = b.length, y = b[1];
    if (n <= 5) return circle(b[0], b[2], b[3], y, y + (n === 5 ? b[4] : BODY_H));
    return box(b[0], b[2], b[3], b[4], cos(b[5]), sin(b[5]), y, y + (n === 7 ? b[6] : BODY_H));
  }
  const y = b.y || 0, h = b.h || BODY_H;
  if (b.hw !== undefined && b.hw !== null) {
    const rot = b.rotY || b.rot || 0;
    return box(b.x, b.z, b.hw, b.hd, cos(rot), sin(rot), y, y + h);
  }
  return circle(b.x, b.z, b.r || BODY_R, y, y + h);
}

function take(cells, item, keys) {
  for (const k of keys) {
    const a = cells.get(k);
    if (!a) continue;
    if (a.length === 1) { if (a[0] === item) cells.delete(k); continue; }
    const left = a.filter((q) => q !== item);
    if (left.length) cells.set(k, left); else cells.delete(k);
  }
}

function run(steps) {
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

function levelOf(lv) {
  const rooms = [];
  for (const r of lv.rooms || NONE) {
    for (const q of r.rects) rooms.push([r.id, min(q[0], q[2]), min(q[1], q[3]), max(q[0], q[2]), max(q[1], q[3])]);
  }
  return [lv.level, lv.y, lv.outline || NONE, rooms, lv.y + (lv.h || 2.8)];
}

function put(map, key, item) {
  const a = map.get(key);
  if (a) a.push(item); else map.set(key, [item]);
}

function ownerOf(item) {
  if (typeof item.tag === 'string' && item.tag.startsWith('b:')) return item.tag.slice(2);
  if (typeof item.ref === 'string' && item.ref.startsWith('b:')) return item.ref.slice(2);
  return null;
}

function cellKeys(x, z, r) {
  const out = [];
  eachCell(x, z, r, (k) => out.push(k));
  return out;
}

function eachCell(x, z, r, fn) {
  for (let ix = floor(x - r); ix <= floor(x + r); ix++) {
    for (let iz = floor(z - r); iz <= floor(z + r); iz++) fn(ix * KEY + iz, ix, iz);
  }
}

function outlineCells(poly) {
  const out = new Set();
  let x1 = poly[poly.length - 1][0], z1 = poly[poly.length - 1][1];
  for (const p of poly) {
    const x0 = p[0], z0 = p[1];
    const n = floor(max(abs(x1 - x0), abs(z1 - z0)) / 0.5) + 1;
    for (let i = 0; i <= n; i++) {
      const fx = floor(x0 + (x1 - x0) * i / n);
      const fz = floor(z0 + (z1 - z0) * i / n);
      for (let ix = fx - 1; ix <= fx + 1; ix++) for (let iz = fz - 1; iz <= fz + 1; iz++) out.add(ix * KEY + iz);
    }
    x1 = x0; z1 = z0;
  }
  return out;
}

function fill(poly, rim, rect) {
  const [x0, z0, x1, z1] = rect || [-1e9, -1e9, 1e9, 1e9];
  const full = [];
  let lo = Infinity, hi = -Infinity;
  for (const p of poly) { lo = min(lo, p[1]); hi = max(hi, p[1]); }
  const n = poly.length;
  for (let iz = max(z0, floor(lo)); iz <= min(z1 - 1, floor(hi)); iz++) {
    const z = iz + 0.5;
    const xs = [];
    for (let i = 0; i < n; i++) {
      const [ax, az] = poly[i];
      const [bx, bz] = poly[(i + n - 1) % n];
      if ((az > z) !== (bz > z)) xs.push((bx - ax) * (z - az) / (bz - az) + ax);
    }
    xs.sort((a, b) => a - b);
    for (let i = 0; i < xs.length - 1; i += 2) {
      for (let ix = max(x0, floor(xs[i])); ix <= min(x1 - 1, floor(xs[i + 1])); ix++) {
        const key = ix * KEY + iz;
        if (xs[i] <= ix + 0.5 && ix + 0.5 <= xs[i + 1] && !rim.has(key)) full.push(key);
      }
    }
  }
  return full;
}

/** Where a segment enters a collider, 0..1; 2 = never, or it starts inside. */
function segmentEnters(q, x0, y0, z0, dx, dy, dz, r) {
  let t0 = -1e9, t1 = 1e9; const ox = x0 - q[0], oz = z0 - q[1];
  const slab = (o, d, lo, hi) => { if (abs(d) < 1e-9) { if (o <= lo || o >= hi) t0 = 1e9; return; } const a = (lo - o) / d, b = (hi - o) / d; t0 = max(t0, min(a, b)); t1 = min(t1, max(a, b)); };
  if (q[2] < 0) {
    const a = dx * dx + dz * dz, b = ox * dx + oz * dz, c = ox * ox + oz * oz - (q[3] + r) * (q[3] + r), k = b * b - a * c;
    if (a < 1e-9 ? c >= 0 : k <= 0) return 2; if (a >= 1e-9) { t0 = (-b - sqrt(k)) / a; t1 = (-b + sqrt(k)) / a; }
  } else { const c = q[4], s = q[5]; slab(ox * c - oz * s, dx * c - dz * s, -q[2] - r, q[2] + r); slab(ox * s + oz * c, dx * s + dz * c, -q[3] - r, q[3] + r); }
  slab(y0, dy, q[6] - r, q[7] + r);
  return t0 < t1 && t0 >= 0 && t0 <= 1 ? t0 : 2;
}

function segmentHits(q, x0, y0, z0, dx, dy, dz, r) {
  const ox = x0 - q[0], oz = z0 - q[1];
  let t0, t1;
  if (q[2] < 0) {
    const rad = q[3] + r;
    const a = dx * dx + dz * dz;
    const c = ox * ox + oz * oz - rad * rad;
    if (a < 1e-12) {
      if (c >= 0) return false;
      t0 = 0; t1 = 1;
    } else {
      const b = ox * dx + oz * dz;
      let k = b * b - a * c;
      if (k <= 0) return false;
      k = sqrt(k);
      t0 = (-b - k) / a;
      t1 = (-b + k) / a;
    }
  } else {
    const c = q[4], s = q[5];
    t0 = 0; t1 = 1;
    for (let i = 0; i < 2; i++) {
      const o = i ? ox * s + oz * c : ox * c - oz * s;
      const d = i ? dx * s + dz * c : dx * c - dz * s;
      const h = (i ? q[3] : q[2]) + r;
      if (abs(d) < 1e-12) {
        if (abs(o) >= h) return false;
        continue;
      }
      let a = (-h - o) / d, b = (h - o) / d;
      if (a > b) { const t = a; a = b; b = t; }
      if (a > t0) t0 = a;
      if (b < t1) t1 = b;
    }
  }
  if (t0 < 0) t0 = 0;
  if (t1 > 1) t1 = 1;
  if (t0 >= t1) return false;
  let a = y0 + dy * t0, b = y0 + dy * t1;
  if (a > b) { const t = a; a = b; b = t; }
  return b > q[6] && a < q[7];
}

export class Jump {
  constructor() { this.reset(); }

  reset() {
    this.h = 0; this.v = 0; this.vx = 0; this.vz = 0;
    this.want = 0; this.coyote = 0; this.rest = 0; this.impact = 0;
  }

  ask() { this.want = JUMP_BUFFER; }

  get airborne() { return this.h > 0 || this.v > 0; }
}

function _realZone(rz) {
  if (!rz) return null;
  if (Array.isArray(rz)) return rz.length >= 5 ? [Number(rz[0]), Number(rz[1]), Number(rz[2]), Number(rz[3]), Number(rz[4])] : null;
  const b = rz.bounds;
  return Array.isArray(b) && b.length >= 4 ? [Number(b[0]), Number(b[1]), Number(b[2]), Number(b[3]), Number(rz.y || 0)] : null;
}

export class Physics {
  constructor(world) {
    this.world = world;
    this.cells = new Map();
    this.supCells = new Map();
    this.tiles = new Map();                          // 64 m square -> a byte per cell: 0 none, 1 plain, 2 see land
    this.land = new Map();                           // key -> [tests, hills] of the cells that are not plain
    this.relief = reliefOf(world.relief);
    this.marks = new Map();
    this.bCells = new Map();
    this.doors = new Map();
    this.doorCells = new Map();
    this.buildings = [];
    this.bIndex = new Map();
    this.absent = new Set();
    this.areas = new Map();
    this._parts = new Map();
    this._doors = new Map();
    this._landOf = new Map();
    this._polys = new Map();
    this._out = [0, 0, 0, false];
    run(this._addMarks(world, null));
    this._rims = null;                                // 64 m square -> [[polygon, its border cells there], ...]
    this._inner = new Map();                          // building -> areas with its storeys
    this._adding = new Set();                         // areas that addAreaSteps() is working on
    this._dropping = new Set();
    this.realZone = _realZone(world.realZone);
    // a town in chunks (index.json of shared/world) gets its ground with the chunks
    if (world.edge && world.edge.length && !world.chunks) run(this._layLand(null, world.hills || NONE, new Set()));
    run(this._addThings(world, null));
    if (world.chunks && world.edge) this._borders();
  }

  // ---------------------------------------------------------------- build
  * _addMarks(part, area) {
    for (const f of part.forbid || NONE) {
      if (f.shape === 'poly') continue;
      let t, r;
      if (f.shape === 'circle') {
        r = f.r;
        t = [2, f.x, f.z, r * r];
      } else {
        const rot = f.rotY || 0;
        t = [3, f.x, f.z, cos(rot), sin(rot), f.w / 2, f.d / 2];
        r = sqrt(t[5] * t[5] + t[6] * t[6]);
      }
      this._mark(t, cellKeys(f.x, f.z, r), ownerOf(f) || area, true);
      yield;
    }
    for (const b of part.buildings || NONE) {
      const rot = b.rotY || 0;
      const t = [3, b.x, b.z, cos(rot), sin(rot), b.w / 2, b.d / 2];
      this._mark(t, cellKeys(b.x, b.z, sqrt(t[5] * t[5] + t[6] * t[6])), b.id, true);
      yield;
    }
  }

  _mark(t, keys, owner, on) {
    if (owner) put(this._landOf, owner, [t, keys]);
    for (const k of keys) {
      let m = this.marks.get(k) || NONE;
      m = on ? m.concat([t]) : m.filter((q) => q !== t);
      if (m.length) this.marks.set(k, m); else this.marks.delete(k);
      const iz = rowOf(k), ix = (k - iz) / KEY, tile = this.tiles.get((ix >> 6) * KEY + (iz >> 6));
      if (!tile || !tile[(ix & 63) << 6 | iz & 63]) continue;
      const cur = this.land.get(k), old = cur ? cur[0] : NONE;
      this._cell(k, on ? old.concat([t]) : old.filter((q) => q !== t), cur ? cur[1] : NONE);
    }
  }

  _cell(k, tests, hills) {
    const iz = rowOf(k), ix = (k - iz) / KEY, c = (ix >> 6) * KEY + (iz >> 6);
    let tile = this.tiles.get(c);
    if (!tile) this.tiles.set(c, tile = new Uint8Array(4096));
    const plain = !tests.length && !hills.length;
    if (plain) this.land.delete(k); else this.land.set(k, [tests, hills]);
    tile[(ix & 63) << 6 | iz & 63] = plain ? 1 : 2;
  }

  _borders() {
    // borders of the land and of the water, sorted into squares once
    this._rims = new Map();
    for (const poly of [this.world.edge, ...(this.world.forbid || NONE).filter((f) => f.shape === 'poly').map((f) => f.poly)]) {
      const c = [rowsOf(poly), Infinity, Infinity, -Infinity, -Infinity];
      for (const [x, z] of poly) { c[1] = min(c[1], x); c[2] = min(c[2], z); c[3] = max(c[3], x); c[4] = max(c[4], z); }
      this._polys.set(poly, c);
      for (const k of outlineCells(poly)) {
        const iz = rowOf(k), ix = (k - iz) / KEY, q = (ix >> 6) * KEY + (iz >> 6);
        let m = this._rims.get(q);
        if (!m) this._rims.set(q, m = new Map());
        put(m, poly, k);
      }
    }
  }

  * _layLand(rect, hillList, inside) {
    // the land of a rectangle or all of it; `inside` collects the cells
    const edge = this.world.edge;
    if (!edge || !edge.length) return;
    if (!this._rims) this._borders();
    const tests = new Map(), rims = new Map();
    const [x0, z0, x1, z1] = rect || [-1e9, -1e9, 1e9, 1e9];
    const take = (m) => {
      for (const [poly, keys] of m) {
        let rim = rims.get(poly);
        if (!rim) rims.set(poly, rim = new Set());
        for (const k of keys) {
          const iz = rowOf(k), ix = (k - iz) / KEY;
          if (ix >= x0 && ix < x1 && iz >= z0 && iz < z1) rim.add(k);
        }
      }
    };
    if (rect) {
      for (let a = x0 >> 6; a <= (x1 - 1) >> 6; a++) {
        for (let b = z0 >> 6; b <= (z1 - 1) >> 6; b++) take(this._rims.get(a * KEY + b) || NONE);
      }
    } else for (const m of this._rims.values()) take(m);
    yield;
    for (const [poly, c] of this._polys) {
      if (c[1] > x1 || c[3] < x0 || c[2] > z1 || c[4] < z0) continue;
      const rim = rims.get(poly) || new Set();
      const full = fill(poly, rim, rect);
      if (poly === edge) {
        for (const k of full) inside.add(k);
        for (const k of rim) inside.add(k);
      } else for (const k of full) inside.delete(k);
      for (const k of rim) put(tests, k, [poly === edge ? 0 : 1, cellEdges(c[0], k)]);
      yield;
    }
    const hills = new Map();
    for (const h of hillList) {
      if (h.x + h.r >= x0 && h.x - h.r <= x1 && h.z + h.r >= z0 && h.z - h.r <= z1) {
        eachCell(h.x, h.z, h.r, (k) => { if (inside.has(k)) put(hills, k, [h.x, h.z, h.r * h.r, h.h]); });
      }
    }
    yield;
    let n = 0;
    for (const k of inside) {
      const t = tests.get(k), m = this.marks.get(k);
      this._cell(k, t ? m ? t.concat(m) : t : m || NONE, hills.get(k) || NONE);
      if (++n % 400 === 0) yield;
    }
  }

  * _addThings(part, area) {
    let n = 0;
    for (const c of part.colliders || NONE) {
      if (this.skip?.(c)) continue;
      this._addCollider(c, 0, 0, 1, 0, 0, ownerOf(c) || area);
      if (++n % 40 === 0) yield;
    }
    for (const s of part.supports || NONE) this._addSupport(s, 0, 0, 1, 0, 0, ownerOf(s) || area);
    for (const b of part.buildings || NONE) {
      yield* this._addBuilding(b);
      if (b.initial === 'plot') this.setBuilding(b.id, false);
    }
  }

  /* A part of the town: {id, rect?, colliders, supports, forbid, hills, buildings} (a chunk of shared/world with full
     houses), or storeys of a house that is already there: {id, building, colliders, supports, doors, levels?} with
     x and z local to the house. Returns false when the area is known. */
  addArea(part) {
    if (this._adding.has(part.id)) return false;
    return run(this.addAreaSteps(part));
  }

  // the same in small steps: for (const _ of physics.addAreaSteps(part)) { ... }. dropArea() in between calls it off:
  // the next step then cleans up and returns false.
  * addAreaSteps(part) {
    const a = part.id, own = '@' + a, bid = part.building;
    if (this.areas.has(a) || this._adding.has(a) || this._dropping.has(a) || (bid && !this.bIndex.has(bid))) return false;
    this._adding.add(a);
    const ids = [], ground = new Set();
    const work = bid ? this._addStorey(part, own) : this._addPart(part, own, ids, ground);
    for (;;) {
      if (work.next().done) break;
      yield;
      if (!this._adding.has(a)) { yield* this._forget(ids, own, ground); return false; }
    }
    this._adding.delete(a);
    this.areas.set(a, [ids, Int32Array.from(ground), bid || null]);
    if (bid) {
      put(this._inner, bid, a);
      if (this.absent.has(bid)) this.setBuilding(own, false);
    }
    return true;
  }

  * _addPart(part, own, ids, ground) {
    for (const b of part.buildings || NONE) ids.push(b.id);
    yield* this._addMarks(part, own);
    if (part.rect) {
      const all = this.world.hills || NONE, known = new Set(all.map((h) => `${h.x}:${h.z}:${h.r}`));
      yield* this._layLand(part.rect, all.concat((part.hills || NONE).filter((h) => !known.has(`${h.x}:${h.z}:${h.r}`))), ground);
    }
    yield* this._addThings(part, own);
  }

  * _addStorey(part, own) {
    const e = this.buildings[this.bIndex.get(part.building)], [bid, X, Z, C, S, levels, b] = e, rot = b.rotY || 0;
    let n = 0;
    for (const c of part.colliders || NONE) {
      this._addCollider(c, X, Z, C, S, rot, own);
      if (++n % 40 === 0) yield;
    }
    for (const s of part.supports || NONE) this._addSupport(s, X, Z, C, S, rot, own);
    for (const d of part.doors || NONE) this._addDoor(d, bid, X, Z, C, S, rot, own);
    for (const lv of part.levels || NONE) {
      const now = levelOf(lv), old = levels.findIndex((l) => l[0] === now[0]);
      if (old < 0) levels.push(now); else if (now[3].length > levels[old][3].length) levels[old] = now;
    }
    levels.sort((p, q) => p[0] - q[0]);
  }

  * _forget(ids, own, ground) {
    let n = 0;
    for (const o of [...ids, own]) {
      for (const a of this._inner.get(o) || NONE) yield* this.dropAreaSteps(a);
      if (!this.absent.has(o)) {
        for (const [cells, item, keys] of this._parts.get(o) || NONE) {
          take(cells, item, keys);
          if (++n % 40 === 0) yield;
        }
        this._parts.delete(o);
      }
      this._inner.delete(o);
      this.setBuilding(o, false);
      this.absent.delete(o);
      this._parts.delete(o);
      this._doors.delete(o);
      this._landOf.delete(o);
      if (this.bIndex.has(o)) this.buildings[this.bIndex.get(o)] = null;
      this.bIndex.delete(o);
    }
    const touched = new Map();
    for (const k of ground) {
      this.land.delete(k);
      const iz = rowOf(k), ix = (k - iz) / KEY, c = (ix >> 6) * KEY + (iz >> 6), tile = this.tiles.get(c);
      if (!tile) continue;
      tile[(ix & 63) << 6 | iz & 63] = 0;
      touched.set(c, tile);
      if (++n % 2048 === 0) yield;
    }
    for (const [c, tile] of touched) if (!tile.some((v) => v)) this.tiles.delete(c);
  }

  dropArea(area) {
    return run(this.dropAreaSteps(area));
  }

  // the same in small steps; the area can be added again after the last one
  * dropAreaSteps(area) {
    if (this._adding.delete(area)) return true;       // addAreaSteps() cleans up at its next step
    if (!this.areas.has(area) && !this.bIndex.has(area)) return false;
    const [ids, ground, bid] = this.areas.get(area) || [[area], NONE, null];
    this.areas.delete(area);
    if (bid && this._inner.has(bid)) this._inner.set(bid, this._inner.get(bid).filter((a) => a !== area));
    this._dropping.add(area);
    yield* this._forget(ids, '@' + area, ground);
    this._dropping.delete(area);
    return true;
  }

  _addCollider(c, X, Z, C, S, rot, owner) {
    const x = X + c.x * C + c.z * S;
    const z = Z - c.x * S + c.z * C;
    let q;
    if (c.t === 'c') q = circle(x, z, c.r, c.y0, c.y1);
    else {
      const a = (c.rotY || 0) + rot;
      q = box(x, z, c.hw, c.hd, cos(a), sin(a), c.y0, c.y1);
    }
    this._register(this.cells, q, q, owner);
  }

  _register(cells, q, item, owner) {
    let ex, ez;
    if (q[2] < 0) ex = ez = q[3] + INFLATE;
    else {
      ex = abs(q[2] * q[4]) + abs(q[3] * q[5]) + INFLATE;
      ez = abs(q[2] * q[5]) + abs(q[3] * q[4]) + INFLATE;
    }
    const keys = [];
    for (let ix = floor(q[0] - ex); ix <= floor(q[0] + ex); ix++) {
      for (let iz = floor(q[1] - ez); iz <= floor(q[1] + ez); iz++) {
        if (dist(q, ix + 0.5, iz + 0.5) <= INFLATE + 0.7072) keys.push(ix * KEY + iz);
      }
    }
    this._put(cells, item, keys, owner);
  }

  _put(cells, item, keys, owner) {
    for (const k of keys) put(cells, k, item);
    if (owner) put(this._parts, owner, [cells, item, keys]);
  }

  setBuilding(buildingId, present) {
    if ((!this.bIndex.has(buildingId) && !this._parts.has(buildingId) && !this._landOf.has(buildingId))
      || present === !this.absent.has(buildingId)) return false;
    for (const [cells, item, keys] of this._parts.get(buildingId) || NONE) {
      if (!present) take(cells, item, keys);
      else for (const k of keys) {
        put(cells, k, item);
      }
    }
    for (const o of this._doors.get(buildingId) || NONE) {
      if (present) {
        o.open = 0;
        o.solid = true;
        this.doors.set(o.id, o);
      } else if (this.doors.get(o.id) === o) this.doors.delete(o.id);
    }
    for (const [t, keys] of this._landOf.get(buildingId) || NONE) this._mark(t, keys, null, present);
    if (present) this.absent.delete(buildingId); else this.absent.add(buildingId);
    for (const a of this._inner.get(buildingId) || NONE) this.setBuilding('@' + a, present);
    return true;
  }

  _addSupport(s, X, Z, C, S, rot, owner) {
    const a = (s.rotY || 0) + rot;
    const c = cos(a), sn = sin(a);
    const x = X + s.x * C + s.z * S;
    const z = Z - s.x * S + s.z * C;
    const hw = s.hw, hd = s.hd, y = s.y;
    let k = 0, v = 0;
    if (s.kind === 'ramp') { k = 1; v = s.y1 - y; } else if (s.kind === 'arch') { k = 2; v = s.rise || 0; }
    const q = [x, z, hw, hd, c, sn, k, y, v];
    const ex = abs(hw * c) + abs(hd * sn) + SEAM;
    const ez = abs(hw * sn) + abs(hd * c) + SEAM;
    const keys = [];
    for (let ix = floor(x - ex); ix <= floor(x + ex); ix++) {
      for (let iz = floor(z - ez); iz <= floor(z + ez); iz++) keys.push(ix * KEY + iz);
    }
    this._put(this.supCells, q, keys, owner);
  }

  * _addBuilding(b) {
    const X = b.x, Z = b.z, rot = b.rotY || 0;
    const C = cos(rot), S = sin(rot);
    let n = 0;
    for (const c of b.colliders || NONE) {
      this._addCollider(c, X, Z, C, S, rot, b.id);
      if (++n % 40 === 0) yield;
    }
    for (const s of b.supports || NONE) this._addSupport(s, X, Z, C, S, rot, b.id);
    const levels = [];
    let reach = sqrt(b.w * b.w + b.d * b.d) / 2;
    for (const lv of b.levels || NONE) {
      const l = levelOf(lv);
      for (const p of l[2]) reach = max(reach, sqrt(p[0] * p[0] + p[1] * p[1]));
      levels.push(l);
    }
    levels.sort((a, c) => a[0] - c[0]);
    let i = this.buildings.indexOf(null);
    if (i < 0) i = this.buildings.length;
    this.buildings[i] = [b.id, X, Z, C, S, levels, b];
    this.bIndex.set(b.id, i);
    this._put(this.bCells, i, cellKeys(X, Z, reach), b.id);
    for (const d of b.doors || NONE) this._addDoor(d, b.id, X, Z, C, S, rot, b.id);
  }

  _addDoor(d, bid, X, Z, C, S, rot, owner) {
    const w = d.w;
    const o = {
      id: d.id, b: bid, level: d.level || 0, kind: d.kind || 'room', style: d.style || 'panel',
      x: X + d.x * C + d.z * S, y: d.y, z: Z - d.x * S + d.z * C,
      rot: (d.rotY || 0) + rot, c: 0, s: 0, w, h: d.h, open: 0, solid: true, closed: null, leaves: null,
    };
    const c = o.c = cos(o.rot), s = o.s = sin(o.rot);
    const y0 = o.y, y1 = o.y + o.h;
    o.closed = [box(o.x, o.z, w / 2, LEAF_HALF, c, s, y0, y1)];
    const hinge = (d.hinge || -1) < 0 ? -1 : 1;
    const swing = (d.swing || 1) < 0 ? -1 : 1;
    o.leaves = (o.style === 'double' ? [[-1, w / 2], [1, w / 2]] : [[hinge, w]]).map(([h, lw]) => {
      const ux = -h * cos(DOOR_ANGLE);
      const uz = swing * sin(DOOR_ANGLE);
      const lx = h * w / 2 + ux * lw / 2;
      const lz = uz * lw / 2;
      return box(o.x + lx * c + lz * s, o.z - lx * s + lz * c, lw / 2, LEAF_HALF,
        ux * c + uz * s, ux * s - uz * c, y0, y1);
    });
    this.doors.set(o.id, o);
    put(this._doors, owner, o);
    this._register(this.doorCells, circle(o.x, o.z, w * 1.12 + LEAF_HALF, y0, y1), o, owner);
  }

  // ---------------------------------------------------------------- queries
  height(x, z) {
    const [x0, z0, step, nx, nz, h] = this.relief;
    let u = (x - x0) / step, v = (z - z0) / step;
    const i = min(max(floor(u), 0), nx - 2), j = min(max(floor(v), 0), nz - 2), k = j * nx + i;
    const a = h[k], b = h[k + 1], c = h[k + nx], d = h[k + nx + 1];
    if (a === b && b === c && c === d) return a * 0.01;
    u = min(max(u - i, 0), 1);
    v = min(max(v - j, 0), 1);
    return ((a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v) * 0.01;
  }

  setRealZone(rz) {
    this.realZone = _realZone(rz);
  }

  terrain(x, z) {
    const ix = floor(x), iz = floor(z), t = this.land.get(ix * KEY + iz);
    if (t === undefined) {
      const tile = this.tiles.get((ix >> 6) * KEY + (iz >> 6));
      if (tile === undefined || !tile[(ix & 63) << 6 | iz & 63]) {
        const rz = this.realZone;
        if (rz !== null && x >= rz[0] && x <= rz[2] && z >= rz[1] && z <= rz[3]) return rz[4];
        return null;
      }
      return this.relief ? this.height(x, z) : 0;
    }
    const tests = t[0], hills = t[1];
    for (let i = 0; i < tests.length; i++) {
      const q = tests[i], k = q[0];
      if (k === 0) {
        if (!odd(x, z, q[1])) return null;
      } else if (k === 1) {
        if (odd(x, z, q[1])) return null;
      } else {
        const dx = x - q[1], dz = z - q[2];
        if (k === 2) {
          if (dx * dx + dz * dz < q[3]) return null;
        } else if (abs(dx * q[3] - dz * q[4]) < q[5] && abs(dx * q[4] + dz * q[3]) < q[6]) return null;
      }
    }
    let y = this.relief ? this.height(x, z) : 0;
    for (let i = 0; i < hills.length; i++) {
      const q = hills[i], dx = x - q[0], dz = z - q[1];
      const k = 1 - (dx * dx + dz * dz) / q[2];
      if (k > 0) y += q[3] * k * k;
    }
    return y;
  }

  ground(x, z, y) {
    const top = y + STEP_UP;
    let best = null;
    const list = this.supCells.get(floor(x) * KEY + floor(z));
    if (list) {
      for (let i = 0; i < list.length; i++) {
        const q = list[i], dx = x - q[0], dz = z - q[1];
        const lx = dx * q[4] - dz * q[5];
        if (lx > q[2] + SEAM || lx < -q[2] - SEAM) continue;
        let lz = dx * q[5] + dz * q[4];
        const hd = q[3];
        if (lz > hd + SEAM || lz < -hd - SEAM) continue;
        let h = q[7];
        const k = q[6];
        if (k) {
          lz = lz < -hd ? -1 : lz > hd ? 1 : lz / hd;
          h += k === 1 ? q[8] * (lz + 1) / 2 : q[8] * (1 - lz * lz);
        }
        if (h <= top && (best === null || h > best)) best = h;
      }
    }
    const t = this.terrain(x, z);
    if (t !== null && t <= top && (best === null || t > best)) best = t;
    return best;
  }

  _near(x, z, r) {
    const key = floor(x) * KEY + floor(z);
    const m = r + CHUNK + 0.3;
    const out = [];
    const list = this.cells.get(key);
    if (list) {
      for (let i = 0; i < list.length; i++) {
        const q = list[i], dx = x - q[0], dz = z - q[1], k = q[8] + m;
        if (dx * dx + dz * dz < k * k) out.push(q);
      }
    }
    const doors = this.doorCells.get(key);
    if (doors) for (const o of doors) for (const q of o.solid ? o.closed : o.leaves) out.push(q);
    return out;
  }

  canStand(x, z, y, r = BODY_R) {
    const g = this.ground(x, z, y);
    if (g === null || y - g > MAX_DROP) return false;
    const lo = g + LIFT, hi = g + BODY_H;
    for (const q of this._near(x, z, r)) {
      if (q[7] > lo && q[6] < hi && dist(q, x, z) < r - EPS) return false;
    }
    return true;
  }

  locate(x, y, z) {
    let rank = 0, best = null, level = 0;            // 2 inside of the outline, 1 on a balcony
    for (const i of this.bCells.get(floor(x) * KEY + floor(z)) || NONE) {
      const [bid, X, Z, C, S, levels] = this.buildings[i];
      const dx = x - X, dz = z - Z;
      const lx = dx * C - dz * S;
      const lz = dx * S + dz * C;
      let cur = null;
      for (const lv of levels) if (cur === null || (y >= lv[1] - 0.5 && y >= (cur[1] + lv[1]) / 2)) cur = lv;   // see locate() of the server
      if (cur === null || y < cur[1] - 0.5) continue;
      for (const r of cur[3]) {
        if (r[1] <= lx && lx <= r[3] && r[2] <= lz && lz <= r[4]) return [bid, cur[0], r[0]];
      }
      let k = 0;
      if (cur[2].length && pointInPoly(lx, lz, cur[2])) k = 2;
      else if (cur !== levels[0] && this._hangs(cur[2], lx, lz, x, y, z)) k = 1;
      if (k > rank || (k && k === rank && bid < best)) { rank = k; best = bid; level = cur[0]; }
    }
    return [best, level, null];
  }

  _hangs(outline, lx, lz, x, y, z) {
    if (outline.length) {
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (const p of outline) { x0 = min(x0, p[0]); x1 = max(x1, p[0]); z0 = min(z0, p[1]); z1 = max(z1, p[1]); }
      if (lx <= x0 - 3.5 || lx >= x1 + 3.5 || lz <= z0 - 3.5 || lz >= z1 + 3.5) return false;
    }
    const t = this.terrain(x, z);
    return t === null || y > t + 1;
  }

  toWorld(buildingId, lx, lz, rot = 0) {
    const [, X, Z, C, S, , b] = this.buildings[this.bIndex.get(buildingId)];
    return [X + lx * C + lz * S, Z - lx * S + lz * C, rot + (b.rotY || 0)];
  }

  setDoor(doorId, open01) {
    const o = this.doors.get(doorId);
    if (o) {
      o.open = open01;
      o.solid = open01 < DOOR_OPEN;
    }
  }

  doorsNear(x, y, z, r) {
    const out = [];
    eachCell(x, z, r, (k, ix, iz) => {
      for (const o of this.doorCells.get(k) || NONE) {
        if (floor(o.x) === ix && floor(o.z) === iz && abs(o.y - y) < 1.2) {
          const dx = o.x - x, dz = o.z - z, d = sqrt(dx * dx + dz * dz);
          if (d <= r) out.push([d, o.id]);
        }
      }
    });
    out.sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : 1));
    return out.map((e) => e[1]);
  }

  /** Is the point inside a big outdoor wall (a landmark)? Posts, trees and benches do not count. */
  wallAt(x, y, z) {
    for (const q of this.cells.get(floor(x) * KEY + floor(z)) || NONE) if (q[2] > 0.4 && q[3] > 0.4 && q[7] - q[6] > 3 && y > q[6] && y < q[7] && dist(q, x, z) <= 0) return true;
    return false;
  }

  lineClear(x0, y0, z0, x1, y1, z1, r = 0, doors = true) {
    const dx = x1 - x0, dz = z1 - z0, dy = y1 - y0;
    const n = floor(sqrt(dx * dx + dz * dz) / 0.5) + 1;
    let prev = null;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const key = floor(x0 + dx * t) * KEY + floor(z0 + dz * t);
      if (key === prev) continue;
      prev = key;
      for (const q of this.cells.get(key) || NONE) if (segmentHits(q, x0, y0, z0, dx, dy, dz, r)) return false;
      if (doors) {
        for (const o of this.doorCells.get(key) || NONE) {
          for (const q of o.solid ? o.closed : o.leaves) if (segmentHits(q, x0, y0, z0, dx, dy, dz, r)) return false;
        }
      }
    }
    return true;
  }

  /** For the camera: how far (0..1) a view line gets before something big: kiosks, sheds, monuments, landmarks. Posts, fences, glass, trunks and furniture do not count. */
  viewClear(x0, y0, z0, x1, y1, z1, r = 0.2) {
    const dx = x1 - x0, dz = z1 - z0, dy = y1 - y0, n = floor(sqrt(dx * dx + dz * dz) / 0.5) + 1; let prev = null, best = 1;
    for (let i = 0; i <= n && i / n < best + 1 / n; i++) {
      const key = floor(x0 + dx * i / n) * KEY + floor(z0 + dz * i / n); if (key === prev) continue; prev = key;
      for (const q of this.cells.get(key) || NONE) if (q[7] - q[6] >= 1.7 && (q[2] < 0 ? q[3] >= 0.5 : min(q[2], q[3]) >= 0.12 && max(q[2], q[3]) >= 0.55)) best = min(best, segmentEnters(q, x0, y0, z0, dx, dy, dz, r));
    }
    return best;
  }

  // ---------------------------------------------------------------- movement
  headroom(x, y, z, r = BODY_R) {
    let top = y + 9 + HEAD;
    const lo = y + BODY_H;
    for (const q of this._near(x, z, r)) if (lo <= q[6] && q[6] < top && dist(q, x, z) < r - 0.02) top = q[6];
    const key = floor(x) * KEY + floor(z);
    for (const q of this.supCells.get(key) || NONE) {
      if (q[7] + max(q[8], 0) - SLAB < lo) continue;
      const dx = x - q[0], dz = z - q[1];
      const lx = dx * q[4] - dz * q[5];
      let lz = dx * q[5] + dz * q[4];
      if (abs(lx) > q[2] || abs(lz) > q[3]) continue;
      let h = q[7] - SLAB;
      if (q[6]) {
        lz /= q[3];
        h += q[6] === 1 ? q[8] * (lz + 1) / 2 : q[8] * (1 - lz * lz);
      }
      if (lo <= h && h < top) top = h;
    }
    for (const i of this.bCells.get(key) || NONE) {
      const [, X, Z, C, S, levels] = this.buildings[i];
      if (!levels.length) continue;
      const lv = levels[levels.length - 1], dx = x - X, dz = z - Z;
      if (lv[4] < top && lv[2].length && pointInPoly(dx * C - dz * S, dx * S + dz * C, lv[2])) top = lv[4];
    }
    return max(0, top - y - HEAD);
  }

  step(j, x, y, z, vx, vz, dt, r = BODY_R, bodies = NONE, can = true) {
    let ev = 0;
    let air = j.h > 0 || j.v > 0;
    if (air) j.coyote -= dt;
    else {
      j.coyote = JUMP_COYOTE;
      j.vx = vx; j.vz = vz;
    }
    if (j.want > 0 && j.rest <= 0 && j.coyote > 0 && can) {
      j.want = 0; j.coyote = 0;
      j.v = JUMP_V;
      air = true;
      ev = TOOK_OFF;
    }
    j.want -= dt;
    j.rest -= dt;
    if (air) {
      const ax = vx - j.vx, az = vz - j.vz;
      const a = sqrt(ax * ax + az * az);
      let k = AIR_ACC * dt;
      k = a <= k ? 1 : k / a;
      j.vx += ax * k;
      j.vz += az * k;
    }
    const [nx, ny, nz, hit] = this.move(x, y, z, j.vx * dt, j.vz * dt, r, bodies);
    if (!air) {
      if (y - ny > FALL_MIN) { j.h = y - ny; j.v = 0; }
      return [nx, ny, nz, hit, ev];
    }
    if (hit && dt > 0) {
      j.vx = (nx - x) / dt;
      j.vz = (nz - z) / dt;
    }
    j.h += y - ny + j.v * dt - JUMP_G * dt * dt / 2;
    j.v -= JUMP_G * dt;
    if (j.h > 0) {
      const room = this.headroom(nx, ny, nz, r);
      if (j.h > room) {
        j.h = room;
        j.v = min(j.v, 0);
      }
    }
    if (j.h <= 0) {
      j.h = 0;
      if (j.v <= 0) {
        j.impact = -j.v;
        j.v = 0;
        j.rest = JUMP_REST;
        ev |= LANDED;
      }
    }
    return [nx, ny, nz, hit, ev];
  }

  spread(x, y, z, dt, r = BODY_R, bodies = NONE) {
    let px = 0, pz = 0;
    for (const b of bodies) {
      const q = bodyShape(b);
      if (q[7] <= y + LIFT || q[6] >= y + BODY_H) continue;
      const d = r - dist(q, x, z);
      if (d <= 0.01) continue;
      push(q, x, z, r);
      const ax = P[0] - x, az = P[1] - z;
      const a = sqrt(ax * ax + az * az);
      if (a > 1e-9) {
        const k = min(d, 0.3) / a;
        px += ax * k;
        pz += az * k;
      }
    }
    const a = sqrt(px * px + pz * pz);
    if (a < 1e-9) return [x, y, z];
    const k = min(a * min(1, 8 * dt), SPREAD * dt) / a;
    const p = this.move(x, y, z, px * k, pz * k, r);
    return [p[0], p[1], p[2]];
  }

  move(x, y, z, dx, dz, r = BODY_R, bodies = NONE) {
    const g = this.ground(x, z, y);
    let lost = g === null;
    if (!lost) y = g;
    const length = sqrt(dx * dx + dz * dz);
    if (length < 1e-9) return [x, y, z, false];
    const n = floor(length / SUBSTEP - 1e-9) + 1;
    const sx = dx / n, sz = dz / n;
    let hit = false;
    const extra = bodies.length ? bodies.map(bodyShape) : null;
    let near = NONE, left = 0;
    for (let i = 0; i < n; i++) {
      if (left === 0) {
        near = this._near(x, z, r);
        if (extra) {
          const m = r + CHUNK + 0.3;
          for (const q of extra) {
            const ax = x - q[0], az = z - q[1], k = q[8] + m;
            if (ax * ax + az * az < k * k) near.push(q);
          }
        }
        left = 3;
      }
      left--;
      let p = this._step(x, y, z, sx, sz, r, near, lost);
      if (p === null) {
        hit = true;
        for (let k = 0; k < 4 && p === null; k++) {
          const c = TURNS[k][0], s = TURNS[k][1];
          p = this._step(x, y, z, sx * c - sz * s, sx * s + sz * c, r, near, lost);
        }
        if (p === null) break;
      } else if (abs(p[0] - x - sx) + abs(p[2] - z - sz) > 1e-6) hit = true;
      x = p[0]; y = p[1]; z = p[2]; lost = p[3];
    }
    return [x, y, z, hit];
  }

  // the returned array is reused by the next call
  _step(x, y, z, dx, dz, r, near, lost) {
    let nx = x + dx, nz = z + dz;
    const lo = y + LIFT, hi = y + BODY_H, reach = r + 0.35;
    let act = null;
    for (let i = 0; i < near.length; i++) {
      const q = near[i];
      if (q[7] <= lo || q[6] >= hi) continue;
      const d = dist(q, x, z);
      if (d >= reach || d <= 0) continue;
      if (act === null) act = [];
      let at = act.length;                    // nearest first, equal ones by position: no matter in what order areas came
      act.push(q, 0, 0);
      while (at > 0 && (act[at - 1] > d || (act[at - 1] === d && before(q, act[at - 3])))) {
        act[at] = act[at - 3]; act[at + 1] = act[at - 2]; act[at + 2] = act[at - 1];
        at -= 3;
      }
      act[at] = q; act[at + 1] = d >= r - 0.001 ? r : d; act[at + 2] = d;
    }
    if (act) {
      let settled = false;
      for (let it = 0; it < 5; it++) {
        let moved = false;
        for (let i = 0; i < act.length; i += 3) {
          if (dist(act[i], nx, nz) < act[i + 1] - 1e-9) {
            push(act[i], nx, nz, act[i + 1]);
            nx = P[0]; nz = P[1];
            moved = true;
          }
        }
        if (!moved) { settled = true; break; }
      }
      if (!settled) {
        for (let i = 0; i < act.length; i += 3) if (dist(act[i], nx, nz) < act[i + 1] - EPS) return null;
      }
      const ax = nx - x, az = nz - z;
      if (ax * ax + az * az > 0.0225 || ax * dx + az * dz < -1e-9) return null;
    }
    const out = this._out;
    const g = this.ground(nx, nz, y);
    if (g === null) {
      if (!lost) return null;
      out[0] = nx; out[1] = y; out[2] = nz; out[3] = true;
      return out;
    }
    if (y - g > MAX_DROP) return null;
    if (g !== y) {
      const nlo = g + LIFT, nhi = g + BODY_H;
      for (let i = 0; i < near.length; i++) {
        const q = near[i];
        if (q[7] > nlo && q[6] < nhi && (q[7] <= lo || q[6] >= hi)) {
          const d = dist(q, nx, nz);
          if (d < r - 0.001 && d < dist(q, x, z) - EPS) return null;
        }
      }
    }
    out[0] = nx; out[1] = g; out[2] = nz; out[3] = false;
    return out;
  }
}
