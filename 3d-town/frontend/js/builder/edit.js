/**
 * The editor of an own home: view from above, one finger moves the view, a finger on the piece moves the piece.
 * Every change is a command to the server; until it answers only a "ghost" stands in the room. Nothing here decides anything.
 */
import * as THREE from 'three';
import { fit, loc, turn, onTop, roomAt, Obb } from './fit.js';
import { blockOf, flatRec } from './flat.js';
import { Dock } from '../ui/builder.js';

const DEG = Math.PI / 180, OK = 0x6fd34a, BAD = 0xff5a46, STEP = 0.1, _v = new THREE.Vector3(), noop = () => {};
const opId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export class Edit {
  constructor(homes, m, cat) {
    const A = this.app = homes.app; this.homes = homes; this.cat = cat; this.b = m.b; this.data = m; this.ghost = null; this.look = null;
    this.level = A.me.level || 0; this.ray = new THREE.Raycaster(); this.ndc = new THREE.Vector2();
    this.root = new THREE.Group(); this.root.name = 'home-edit'; this._place(); A.scene.add(this.root);
    this.plate = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.62, depthWrite: false, side: THREE.DoubleSide })); this.plate.renderOrder = 4; this.plate.visible = false; this.root.add(this.plate);
    this._view(); this._hands(); A.mod.buildings.onFurnished = (id) => { if (id === this.b) this._settled(); };
    this.dock = new Dock(this); this.lookAt(...this._local(A.me.x, A.me.z)); this.timer = setInterval(() => { if (A.dead || homes.place() !== this.b || !A.net.connected) this.close(); else if (A.uiReal.win.cur || A.uiReal.talk) this.dock.away(true); else { this.dock.away(false); this._frame(); this._swapped(); this.dock.cash(); } }, 250);
  }
  get rec() { return this.b.includes('/') ? (this._last = flatRec(this.app, this.b, this.homes.over.get(this.b)) || this._last) : this.app.inter.buildings.get(this.b); }
  get house() { return this.b.split('/')[0]; }
  get floor() { return this.rec.levels.find((l) => l.level === this.level) || this.rec.levels[0]; }
  _place() { const b = this.rec, h = this.app.mod.buildings.houses?.get(this.b); this.root.position.set(b.x, h ? h.g.position.y - (b.y || 0) : 0, b.z) /* heights in the record are absolute */; this.root.rotation.y = b.rotY || 0; this.root.updateMatrixWorld(true); }

  // ── view and hands ──
  _view() {
    const A = this.app, R = A.rig, me = A.me; this.was = { mode: R.mode, pitch: R.tPitch }; A.walk = null; A.observe = null; A.prompt = null; A.ui.setPrompt(null); A.controls.release();
    R.setMode('free', _v.set(me.x, me.y, me.z)); R._freeB = this.house; R._freeL = 0; R.levelOverride = this.level; R.freeDist = innerHeight > innerWidth ? 13 : 9.5; R.tPitch = 66 * DEG;
  }
  /** The middle of the part of the screen that the workbench leaves free. */
  _free01() { const r = this.dock?.el.querySelector('.hb__dock').getBoundingClientRect(); if (!r?.width) return [innerWidth / 2, innerHeight * 0.32]; return r.top < 60 ? [r.left / 2, innerHeight * 0.55] : [innerWidth / 2, (r.top + 60) / 2]; }
  _mid() { return this._at(this._cast(...this._free01()), this.floor.y) || [0, 0]; }
  lookAt(x, z) { const R = this.app.rig, b = this.rec, [X, Z] = loc(b.x, b.z, b.rotY || 0, x, z); R.freeTarget.x = X; R.freeTarget.z = Z; this._hold(); this._frame(); }
  /** The view point is drawn in the middle of that free part. */
  _frame() {
    const [x, y] = this._free01(), key = [Math.round(x / 4), Math.round(y / 4), innerWidth, innerHeight].join(); if (key === this._fr) return; this._fr = key; const C = this.app.camera; C.setViewOffset(innerWidth, innerHeight, innerWidth / 2 - x, innerHeight / 2 - y, innerWidth, innerHeight);
  }
  _hold() {
    const R = this.app.rig, b = this.rec, t = R.freeTarget, v = b.box || R.byId?.get(this.b), [x, z] = this._local(t.x, t.z), k = 0.25, q = v || { x0: -b.w / 2, x1: b.w / 2, z0: -b.d / 2, z1: b.d / 2 }, [X, Z] = loc(b.x, b.z, b.rotY || 0, Math.max(q.x0 + k, Math.min(q.x1 - k, x)), Math.max(q.z0 + k, Math.min(q.z1 - k, z)));
    t.x = X; t.z = Z; R._freeB = this.house; R.levelOverride = this.level;
  }
  _hands() {
    const A = this.app, H = A.controls.h, R = A.rig; this.old = { ...H };
    const hold = () => this._hold();
    Object.assign(H, { tap: (x, y) => this.tap(x, y), hover: noop, interact: () => this.confirm(), jump: noop, camera: noop, flingPan: noop, level: (d) => this.setLevel(this.level + d), escape: () => { if (this.ghost) this.cancel(); else this.close(); },
      pan: (x, y) => { this.old.pan(x, y); hold(); }, zoom: (f) => { this.old.zoom(f); R.freeDist = Math.max(4.5, Math.min(18.5, R.freeDist)); hold(); } });
    const on = (t, fn) => { window.addEventListener(t, fn, true); return () => window.removeEventListener(t, fn, true); };
    this.off = [on('pointerdown', (e) => this._down(e)), on('pointermove', (e) => this._move(e)), on('pointerup', (e) => this._up(e)), on('pointercancel', (e) => this._up(e)), on('keydown', (e) => { if (e.code === 'KeyR' && this.ghost && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName)) { this.rotate(e.shiftKey ? 1 : -1); e.stopPropagation(); } })];
  }
  close() {
    if (this.closed) return; this.closed = true; clearInterval(this.timer); this._drop(); if (this.look) this.unlook(); const A = this.app; for (const f of this.off) f(); Object.assign(A.controls.h, this.old); A.controls.release();
    A.camera.clearViewOffset(); A.rig.setMode('follow'); A.rig.tPitch = this.was.pitch; A.ui.setCameraMode('follow'); A.mod.buildings.onFurnished = null; this.plate.geometry.dispose(); this.plate.material.dispose(); this.root.removeFromParent(); this.dock.close(); this.homes.edit = null;
  }
  setLevel(l) { if (l === this.level || !this.rec.levels.some((q) => q.level === l)) return; if (this.ghost && !this.ghost.fresh) this.cancel(); this.level = l; this.app.rig.levelOverride = l; if (this.ghost) this._set(this.ghost.raw.x, this.ghost.raw.z, true); this.dock.render(); }

  // ── geometry under the finger ──
  _local(x, z) { const b = this.rec, dx = x - b.x, dz = z - b.z, c = Math.cos(b.rotY || 0), s = Math.sin(b.rotY || 0); return [dx * c - dz * s, dx * s + dz * c]; }
  /** Ray through a screen point in the space of the house: [ox,oy,oz, dx,dy,dz] */
  _cast(x, y) {
    this.ndc.set((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2); this.ray.setFromCamera(this.ndc, this.app.camera); const { origin: o, direction: d } = this.ray.ray, [a, b] = this._local(o.x, o.z), [p, q] = this._local(o.x + d.x, o.z + d.z);
    return [a, o.y - this.root.position.y, b, p - a, d.y, q - b];
  }
  _at(r, y) { const t = (y - r[1]) / r[4]; return t > 0 && t < 200 ? [r[0] + r[3] * t, r[2] + r[5] * t] : null; }
  /** Distance along the ray to the box of a piece, or null. */
  _hit(r, f, pad = 0) {
    const c = Math.cos(f.rotY), s = Math.sin(f.rotY), L = (x, z) => [x * c - z * s, x * s + z * c], [ox, oz] = L(r[0] - f.x, r[2] - f.z), [dx, dz] = L(r[3], r[5]); let a = 0, b = 1e9;
    for (const [o, d, lo, hi] of [[ox, dx, -f.w / 2 - pad, f.w / 2 + pad], [r[1], r[4], f.y - pad / 3, f.y + f.h + pad / 3], [oz, dz, -f.d / 2 - pad, f.d / 2 + pad]]) {
      if (Math.abs(d) < 1e-9) { if (o < lo || o > hi) return null; continue; } const p = (lo - o) / d, q = (hi - o) / d; a = Math.max(a, Math.min(p, q)); b = Math.min(b, Math.max(p, q));
    }
    return a <= b ? a : null;
  }

  tap(x, y) {
    if (this.busy) return; const r = this._cast(x, y);
    if (this.dock.tab === 'finish') { const p = this._at(r, this.floor.y), q = p && roomAt(this.floor, ...p); if (q) this.dock.pickRoom(q.id.split('/').pop()); return; }
    if (this.ghost?.fresh) { const p = this._at(r, this.floor.y); if (p) this._set(...p); return; }
    let best = null, bt = 1e9; for (const f of this.rec.furniture) {
      if (f.level !== this.level || (this.ghost && f.id === this.ghost.f.id)) continue; const t = this._hit(r, f, f.w * f.d < 0.2 ? 0.1 : 0); if (t === null) continue;
      const k = t + (this.cat.kinds[f.kind]?.on === 'rug' ? 50 : 0) - (this.cat.kinds[f.kind]?.on === 'top' ? 0.6 : 0) + (f.kind === 'curtains' ? 1 : 0); if (k < bt) { bt = k; best = f; }
    }
    if (!best) { if (this.ghost) this.cancel(); return; } if (!this.cat.kinds[best.kind]) return this.dock.say('Эта вещь стоит на своём месте'); this.pick(best);
  }
  _down(e) {
    if (e.target !== this.app.canvas || !this.ghost || this.busy || this.drag || e.button || this.app.controls.ptr.size) return; const g = this.ghost, r = this._cast(e.clientX, e.clientY); if (this._hit(r, g.f, e.pointerType === 'touch' ? 0.28 : 0.08) === null) return;
    const y = this.cat.kinds[g.f.kind].on === 'wall' ? g.f.y + g.f.h / 2 : this.floor.y, p = this._at(r, y); if (!p) return; e.stopImmediatePropagation(); e.preventDefault(); this.drag = { id: e.pointerId, y, dx: g.f.x - p[0], dz: g.f.z - p[1] };
  }
  _move(e) { if (this.drag?.id !== e.pointerId) return; e.stopImmediatePropagation(); const p = this._at(this._cast(e.clientX, e.clientY), this.drag.y); if (p) this._set(p[0] + this.drag.dx, p[1] + this.drag.dz); }
  _up(e) { if (this.drag?.id !== e.pointerId) return; e.stopImmediatePropagation(); this.drag = null; }

  // ── the ghost ──
  _ghost(f, tops, o) {
    this._drop(); const y = this.floor.y, c = (q, i) => { const [x, z] = loc(0, 0, -f.rotY, q.x - f.x, q.z - f.z); return { ...q, id: `ghost/${i}`, room: undefined, level: 0, x, z, y: q.y - y, rotY: turn(q.rotY - f.rotY) }; };
    const F = this.app.mod.buildings.furniture, mesh = F.buildRoomSet({ id: 'ghost', levels: [{ level: 0, y: 0 }], furniture: [f, ...tops].map(c) }, 0);
    this.ghost = { f: { ...f }, tops, mesh, y0: f.y - y, raw: { x: f.x, z: f.z }, start: JSON.stringify([f.x, f.z, f.rotY, f.level]), ...o }; this.root.add(mesh); this._hide(); this._set(f.x, f.z, !o.fresh, true);
  }
  _hide() { const F = this.app.mod.buildings.furniture, g = this.ghost; if (g && !g.fresh) for (const q of [g.f, ...g.tops]) { const r = F.items.get(q.id); if (r) F._show(r, false); } }
  _drop(show = true) { const g = this.ghost, F = this.app.mod.buildings.furniture; if (!g) return; this.ghost = null; this.drag = null; this.busy = false; F.disposeSet(g.mesh); this.plate.visible = false; if (show && !g.fresh) for (const q of [g.f, ...g.tops]) { const r = F.items.get(q.id); if (r) F._show(r, true); } }
  /** A piece that stands here. */
  pick(f) { this._ghost(f, onTop(this.cat, this.rec, f), { fresh: false, id: f.id }); this.dock.render(); }
  /** A new one: src = {good} or {stored: record}; it appears in the middle of the view. */
  bring(src) {
    const k = this.cat.kinds[src.kind], tier = src.good ? this.data.tiers.findIndex((q) => src.good.endsWith(`:${q.id}`)) : src.stored.variant, col = [...k.colors]; if (src.tint != null) col[k.tint2 ? 1 : 0] = this.cat.tint[src.tint];
    let [x, z] = this._mid(), rotY = this.ghost?.fresh ? this.ghost.f.rotY : 0; if (this.ghost?.fresh) ({ x, z } = this.ghost.raw);
    const f = { id: src.stored?.id || 'ghost', kind: src.kind, level: this.level, x, z, y: this.floor.y + (k.y || 0), rotY, w: k.w, d: k.d, h: k.h, variant: tier, color: col[0], color2: col[1], ...(src.stored ? { w: src.stored.w, d: src.stored.d, h: src.stored.h, color: src.stored.color, color2: src.stored.color2 } : {}) };
    const keep = this.ghost?.fresh; this._ghost(f, [], { fresh: true, src }); if (!keep) this._free(); this.dock.render();
  }
  /** Look for a spot around the middle of the view where it stands well: cupboards, beds, sofas with their back to a wall. */
  _free() {
    const g = this.ghost, { x, z } = g.raw, k = this.cat.kinds[g.f.kind], out = [];
    if (k.on === 'floor' && !/table|chair|rug|stool|island|toys|pet_/.test(g.f.kind)) { const L = this._walls(x, z); if (L.length) { g.auto = L; return this._put(L.shift()); } }
    if (!this._why(x, z)) return;
    for (let r = 0.3; r < 7 && out.length < 8; r += 0.3) for (let i = 0, n = Math.max(6, Math.round(r * 7)); i < n && out.length < 8; i++) for (const a of [0, 90, 180, 270]) { const X = x + Math.cos(i / n * 6.283) * r, Z = z + Math.sin(i / n * 6.283) * r, f = { ...g.f, rotY: a * DEG }; f.x = X; f.z = Z; this._snap(f); if (out.every((p) => Math.hypot(p.x - f.x, p.z - f.z) > 0.55) && !this._ask(f)) { out.push(f); break; } }
    if (out.length) { g.auto = out; this._put(out.shift()); }
  }
  /** Good places along the walls of this room, the nearest first, room to walk in front preferred. */
  _walls(x, z) {
    const g = this.ghost, lv = this.floor, room = roomAt(lv, x, z) || roomAt(lv, ...this._local(this.app.me.x, this.app.me.z)); if (!room) return []; const C = [], { w, d } = g.f, e = d / 2 + 0.01;
    const F = (ax, edge, sg, at) => this._face(ax, edge, sg, at), m = w / 2 + 0.16;
    for (const [x0, z0, x1, z1] of room.rects) { for (let a = x0 + m; a < x1 - m + 0.2; a += 0.3) C.push([a, F('z', z0, 1, a) + e, 0], [a, F('z', z1, -1, a) - e, 180]); for (let a = z0 + m; a < z1 - m + 0.2; a += 0.3) C.push([F('x', x0, 1, a) + e, a, 90], [F('x', x1, -1, a) - e, a, -90]); }
    const good = []; for (const [X, Z, a] of C) { const f = { ...g.f, x: X, z: Z, rotY: a * DEG }, bk = e + 0.3; if (roomAt(lv, X - Math.sin(f.rotY) * bk, Z - Math.cos(f.rotY) * bk) === room || this._ask(f)) continue; const o = 0.4, wide = { ...f, d: d + 2 * o, x: X + Math.sin(f.rotY) * o, z: Z + Math.cos(f.rotY) * o }; good.push({ x: X, z: Z, rotY: f.rotY, s: Math.hypot(X - x, Z - z) + (this._ask(wide) ? 5 : 0) }); }
    good.sort((p, q) => p.s - q.s); const out = []; for (const q of good) if (out.length < 8 && out.every((p) => Math.hypot(p.x - q.x, p.z - q.z) > 0.55)) out.push(q); return out;
  }
  _put(p) { const keep = this.ghost.auto; this.ghost.f.rotY = p.rotY; this._set(p.x, p.z, true); this.ghost.auto = keep; this.lookAt(p.x, p.z); }
  /** The server knows more: whether everything in the home can still be reached. */
  _verify() {
    const g = this.ghost; clearTimeout(this._vt); this._n = (this._n || 0) + 1; if (!g || g.why || this.busy || (!g.fresh && !g.moved)) return; const n = this._n;
    this._vt = setTimeout(() => { if (this.ghost !== g || this.busy || n !== this._n) return; const { x, z, rotY, level } = g.f; this.homes.send('check', { b: this.b, n, level, x, z, rotY, ...(!g.fresh ? { id: g.id } : g.src.stored ? { stored: g.src.stored.id } : { good: g.src.good, buy: true }) }); }, 260);
  }
  _why(x, z) { const f = { ...this.ghost.f, x, z }; this._snap(f); return this._ask(f); }
  /** Everybody in the room, me too, needs his place. */
  _ask(f, skip) {
    const why = fit(this.cat, this.rec, f, skip); if (why || !['floor', 'top'].includes(this.cat.kinds[f.kind].on) || f.y > this.floor.y + 0.05) return why; const box = new Obb(f.x, f.z, f.w / 2, f.d / 2, f.rotY), y = this.root.position.y + this.floor.y;
    for (const e of this.app.ents.values()) { const p = e.local ? this.app.me : e; if (e.kind === 'car' || Math.abs(p.y - y) > 1) continue; if (box.dist(...this._local(p.x, p.z)) < 0.27) return e.local ? 'Здесь стоите вы' : 'Здесь кто-то стоит'; }
    return '';
  }
  /** Surface of the wall at an edge of a room: in some houses rooms end at the surface, in flats at the middle of the wall. */
  _face(ax, edge, sg, at) {
    const o = ax === 'x' ? 'z' : 'x'; let f = edge; for (const w of this.floor.walls) { const c = w[`a${ax}`]; if (Math.abs(c - w[`b${ax}`]) > 0.01 || Math.abs(c - edge) > 0.25) continue; const p = w[`a${o}`], q = w[`b${o}`]; if (at < Math.min(p, q) - 0.01 || at > Math.max(p, q) + 0.01) continue; const s = c + sg * w.th / 2; if ((s - f) * sg > 0) f = s; }
    return f;
  }
  /** 10 cm grid; close to a wall the piece stands flat against it. */
  _snap(f) {
    if (this.cat.kinds[f.kind].on === 'wall') return; const lv = this.floor, q = (v) => Math.round(v / STEP) * STEP, room = roomAt(lv, f.x, f.z); f.x = q(f.x); f.z = q(f.z); const n = Math.abs(Math.sin(f.rotY)), c = Math.abs(Math.cos(f.rotY)); if (!room || Math.min(n, c) > 0.01 || this.cat.kinds[f.kind].on !== 'floor') return;
    const ex = (c * f.w + n * f.d) / 2, ez = (c * f.d + n * f.w) / 2, near = (v) => Math.abs(v) < 0.16; for (const [x0, z0, x1, z1] of room.rects) {
      if (f.z > z0 && f.z < z1) { const a = this._face('x', x0, 1, f.z), b = this._face('x', x1, -1, f.z); if (near(f.x - ex - a)) f.x = a + ex + 0.005; else if (near(f.x + ex - b)) f.x = b - ex - 0.005; }
      if (f.x > x0 && f.x < x1) { const a = this._face('z', z0, 1, f.x), b = this._face('z', z1, -1, f.x); if (near(f.z - ez - a)) f.z = a + ez + 0.005; else if (near(f.z + ez - b)) f.z = b - ez - 0.005; }
    }
  }
  _set(x, z, exact = false) {
    const g = this.ghost, f = g.f, k = this.cat.kinds[f.kind]; g.raw = { x, z }; Object.assign(f, { x, z, level: this.level }); if (k.on === 'wall') { const y = g.fresh ? 0 : f.y; f.y = y; } if (!exact) this._snap(f);
    const why = this._ask(f, new Set([f.id, ...g.tops.map((q) => q.id)])); g.why = why; g.moved = JSON.stringify([f.x, f.z, f.rotY, f.level]) !== g.start; if (!f.y) f.y = this.floor.y + (k.y || 0);
    g.mesh.position.set(f.x, f.y - g.y0, f.z); g.mesh.rotation.y = f.rotY; g.mesh.scale.y = 1; this._mark(f, why); this.dock.state(); g.auto = null; this._verify();
  }
  /** Footprint on the floor with an arrow that shows the front. */
  _mark(f, why) {
    const w = f.w / 2 + 0.07, d = f.d / 2 + 0.07, key = `${w},${d}`, P = this.plate; if (this._plate !== key) { this._plate = key; const g = P.geometry; g.setAttribute('position', new THREE.Float32BufferAttribute([-w, 0, -d, w, 0, -d, w, 0, d, -w, 0, d, -0.16, 0, d + 0.04, 0.16, 0, d + 0.04, 0, 0, d + 0.24], 3)); g.setIndex([0, 2, 1, 0, 3, 2, 4, 6, 5]); g.computeBoundingSphere(); }
    P.position.set(f.x, this.floor.y + 0.035, f.z); P.rotation.y = f.rotY; P.material.color.setHex(why ? BAD : OK); P.visible = true;
  }
  rotate(sign, step = this.dock.step) { const g = this.ghost; if (!g || this.busy || this.cat.kinds[g.f.kind].on === 'wall') return; g.f.rotY = turn(Math.round((g.f.rotY / DEG + sign * step) / 15) * 15 * DEG); this._set(g.raw.x, g.raw.z); }

  // ── commands ──
  _send(cmd, o) { this.busy = cmd; this.homes.send(cmd, { b: this.b, ...o }); clearTimeout(this._late); this._late = setTimeout(() => { if (this.busy === cmd) { this.busy = false; this.dock.say('Сервер не ответил, попробуйте ещё раз'); this.dock.render(); } }, 7000); this.dock.render(); }
  confirm() {
    const g = this.ghost; if (!g || this.busy) return; if (g.why) return this.dock.say(g.why); const { x, z, rotY, level } = g.f, at = { level, x, z, rotY };
    if (!g.fresh) { if (!g.moved) return this.cancel(); this._send('move', { id: g.id, ...at }); } else if (g.src.stored) this._send('place', { stored: g.src.stored.id, ...at }); else this._send('place', { good: g.src.good, tint: g.src.tint ?? undefined, buy: !g.src.own, op: (g.op ||= opId()), ...at });
  }
  cancel() { if (this.busy) return; this._drop(); this.dock.render(); }
  store() { if (this.ghost && !this.ghost.fresh && !this.busy) this._send('store', { id: this.ghost.id }); }
  sell() { if (this.ghost && !this.ghost.fresh && !this.busy) this._send('sell', { id: this.ghost.id }); }
  finish(o) { if (!this.busy) this._send('finish', { ...o, op: opId() }); }
  helper(pid, on) { if (!this.busy) this._send('helper', { pid, on }); }

  /** Finishes shown only here until they are paid for. */
  preview(room, part, m, c) {
    if (this.b.includes('/')) { const k = blockOf(this.app, this.b), no = this.b.split('/')[1], o = this.homes.over.get(this.b) || { rooms: {}, gone: [], goneI: [], furniture: [], colliders: [], lights: [], interact: [] }; this.look = room; (k.over ||= {}); k.over = { ...k.over, [no]: { ...o, v: `look${(this._lk = (this._lk || 0) + 1)}`, rooms: { ...o.rooms, [room]: { ...o.rooms[room], [`${part}Mat`]: m, [`${part}Color`]: c } } } }; this.app.mod.buildings.setRecord(k); return; }
    const b = this.rec, B = this.app.mod.buildings; this.look = room; const levels = b.levels.map((l) => ({ ...l, rooms: l.rooms.map((r) => (r.id === `${this.b}/${room}` ? { ...r, [`${part}Mat`]: m, [`${part}Color`]: c } : r)) })); B.setRecord({ ...b, levels }, 'finish');
  }
  unlook() { this.look = null; if (this.b.includes('/')) { const k = blockOf(this.app, this.b), no = this.b.split('/')[1], o = this.homes.over.get(this.b); if (!k) return; k.over = { ...k.over }; if (o) k.over[no] = o; else delete k.over[no]; this.app.mod.buildings.setRecord(k); return; } this.app.mod.buildings.setRecord({ ...this.rec }, 'finish'); }

  msg(m) {
    if (m.b && m.b !== this.b) return;
    if (m.op === 'check') { const g = this.ghost; if (!g || m.n !== this._n || this.busy) return; if (m.text && g.auto?.length) { this._put(g.auto.shift()); return; } g.auto = null; if (m.text !== g.why) { g.why = m.text; this._mark(g.f, m.text); this.dock.state(); } return; }
    if (m.op === 'edit') { this.data = m; this.dock.render(); return; }
    clearTimeout(this._late); const cmd = this.busy; this.busy = false;
    if (m.op === 'refuse') { if (this.ghost) this.ghost.op = null; this.dock.say(m.text, true); this.app.audio.play('error'); }
    else if (m.op === 'done') {
      if (m.text) this.dock.say(m.text); this.app.audio.play(m.wait ? 'open' : 'success');
      if (m.wait) this._drop(); else if (['place', 'move', 'store', 'sell'].includes(cmd) && this.ghost) { const g = this.ghost; g.gone = true; if (cmd === 'store' || cmd === 'sell') { g.mesh.visible = false; this.plate.visible = false; } this.plate.visible = false; this.busy = 'settle'; clearTimeout(this._st); this._st = setTimeout(() => this._settled(), 4000); }
      if (cmd === 'finish') { if (m.wait) this.unlook(); else this.look = null; this.dock.done('finish'); }
    }
    this.dock.render();
  }
  /** The rooms were rebuilt with the new record: now the real thing stands where the ghost stood. */
  _settled() { if (this.busy === 'settle') { clearTimeout(this._st); this._drop(false); this.dock.render(); } else this._hide(); }
  applied() { this._place(); this.fresh = true; }
  /** Sections of a block are swapped when they are complete (buildings/blocks.js). */
  _swapped() { if (this.fresh && this.busy === 'settle' && this.b.includes('/') && !this.app.mod.buildings.blocks.units.some((u) => u.next && u.block.b.id === this.house)) { this.fresh = false; this._settled(); } }
}
