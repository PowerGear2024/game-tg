/**
 * Client core: boot, module wiring, protocol → modules, prediction, interpolation, main loop, quality.
 * A visual module that is missing or throws never stops the game: it is logged and replaced by a plain stand-in.
 */
import * as THREE from 'three';
import { want, settled, rest } from './perf/bake.js';
import { G, clamp, damp, dampAngle, terrainHeight, weatherize, signalClock } from './lib/shared.js';
import { NetworkClient, InterpBuffer } from './network.js';
import { TelegramBridge } from './tg.js';
import { TownAudio } from './audio.js';
import { CameraRig } from './camera.js';
import { Controls } from './controls.js';
import { Interactions, pathSteps, doorAhead } from './interact.js';
import { DoorEntry } from './door-entry.js';
import { WayOut } from './wayout.js';
import { Perf } from './perf/index.js';
import { CityStream } from './stream.js';
import { Transport } from './transport/index.js';
import { getLang, onLangChange, t, cityName } from './i18n.js';
import './cities/kharkiv.js';
import { getCityPack, setActiveCity } from './engine/city-pack.js';
import { setSplashCity } from './ui/splash.js';

const MOD_LOADERS = {
  env: () => import('./env/index.js'),
  terrain: () => import('./terrain/index.js'),
  landmarks: () => import('./landmarks/index.js'),
  buildings: () => import('./buildings/index.js'),
  characters: () => import('./characters/index.js'),
  nature: () => import('./nature/index.js'),
  props: () => import('./props/index.js'),
  creatures: () => import('./creatures/index.js'),
  holiday: () => import('./holiday/index.js'),
  board: () => import('./board/index.js'),
  toponyms: () => import('./ui/toponyms.js'),
  kharkiv3d: () => {
    const loader = getCityPack().loadSceneLayer;
    return loader ? loader() : Promise.resolve({});
  },
  kharkivReal: () => import('./kharkiv-real.js'),
};

const WALK = 3.0, RUN = 5.2, BODY_R = 0.25;
const MOVE_EVERY = 100;              // ms
const DOOR_TIME = 0.45;
const CKEY = 'town3d_chase';
const pid = (v) => (String(v).startsWith('p:') ? String(v) : `p:${v}`);
const TOOK_OFF = 1, HOP = { v: 3.15, g: 11 }; // other people's jumps are only drawn
const LOCO = new Set(['idle', 'walk', 'run', 'fastwalk', 'carry_walk', 'umbrella_walk']);
const EMOTES = { wave: ['wave', 'happy'], cheer: ['cheer', 'happy'], dance: ['dance', 'happy'], laugh: ['laugh', 'laugh'], heart: ['wave', 'love'], hug: ['hug', 'love'], cry: ['talk', 'sad'], sad: ['talk', 'sad'], angry: ['argue', 'angry'], sit: ['rest', 'neutral'], interact: ['gesture', 'neutral'] };
const FLOOR_SOUND = { wood: 'wood', parquet: 'wood', tile: 'tile', checker: 'tile', carpet: 'carpet', stone: 'stone' };
const ROAD_SOUND = { asphalt: 'stone', cobble: 'stone', slab: 'stone', gravel: 'gravel', dirt: 'grass' };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Lets the browser paint; does not hang in a hidden tab. */
const breathe = () => new Promise((r) => { const t = setTimeout(r, 60); requestAnimationFrame(() => { clearTimeout(t); setTimeout(r, 0); }); });
const inPoly = (p, x, z) => { if (!p || p.length < 3) return false; let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > z) !== (p[j][1] > z) && x < ((p[j][0] - p[i][0]) * (z - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) c = !c; return c; };
const wrapPi = (d) => { d %= Math.PI * 2; return d > Math.PI ? d - Math.PI * 2 : d < -Math.PI ? d + Math.PI * 2 : d; };
const plain = (id) => String(id).replace(/^[a-z]:/, '');

// ---------------------------------------------------------------- stand-ins for missing modules
class FallbackPhysics {
  constructor(world) { this.world = world; this.doors = new Map(); }
  ground(x, z) { return this._in(x, z) ? terrainHeight(this.world, x, z) : null; }
  _in(x, z) { const e = this.world.edge || []; let c = e.length < 3; for (let i = 0, j = e.length - 1; i < e.length; j = i++) if ((e[i][1] > z) !== (e[j][1] > z) && x < ((e[j][0] - e[i][0]) * (z - e[i][1])) / (e[j][1] - e[i][1]) + e[i][0]) c = !c; return c; }
  canStand(x, z) { return this._in(x, z); }
  locate() { return [null, 0, null]; }
  step(j, x, y, z, vx, vz, dt, r, b) { return [...this.move(x, y, z, vx * dt, vz * dt, r, b), 0]; }
  setDoor() {} doorsNear() { return []; } lineClear() { return true; }
  move(x, y, z, dx, dz) { return this._in(x + dx, z + dz) ? [x + dx, terrainHeight(this.world, x + dx, z + dz), z + dz, false] : [x, y, z, true]; }
}
class FallbackEnv {
  constructor(ctx) {
    this.ctx = ctx; this.group = new THREE.Group();
    ctx.scene.background = new THREE.Color('#a9d3ea');
    this.sun = new THREE.DirectionalLight('#fff1d6', 2.4); this.sun.position.set(30, 60, 25);
    this.group.add(this.sun, new THREE.HemisphereLight('#dff0ff', '#7a8a58', 1.3));
    ctx.renderer.toneMapping = THREE.ACESFilmicToneMapping;
  }
  setClock(c) { const n = clamp(Math.abs(((c.hour + 12) % 24) - 12) / 12, 0, 1); G.night.value = n > 0.6 ? 0 : n < 0.45 ? 1 : (0.6 - n) / 0.15; this.sun.intensity = 2.4 - G.night.value * 2; }
  setWeather() {} registerLight() { return { remove() {} }; } update() {}
  render() { this.ctx.renderer.render(this.ctx.scene, this.ctx.camera); }
}
class FallbackTerrain {
  constructor({ world }) {
    this.group = new THREE.Group();
    const s = new THREE.Shape((world.edge?.length ? world.edge : [[-60, -60], [60, -60], [60, 60], [-60, 60]]).map(([x, z]) => new THREE.Vector2(x, -z)));
    this.group.add(new THREE.Mesh(new THREE.ShapeGeometry(s).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#7fae5a', roughness: 1 })));
  }
  update() {}
}
class FallbackBuildings {
  constructor({ world }) {
    this.group = new THREE.Group();
    const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), wall = new THREE.MeshStandardMaterial({ color: '#e8d9bd', transparent: true, opacity: 0.55 });
    for (const b of world.buildings || []) { const m = new THREE.Mesh(box, wall); m.scale.set(b.w, 6, b.d); m.position.set(b.x, 0, b.z); m.rotation.y = b.rotY || 0; this.group.add(m); }
  }
  setDoor() {} setFocus() {} setLight() {} update() {}
}
class FallbackBodies {
  constructor() { this.group = new THREE.Group(); this.m = new Map(); this.geo = new THREE.CapsuleGeometry(0.24, 1, 4, 10).translate(0, 0.74, 0); }
  add(e) { this.remove(e.id); const o = new THREE.Mesh(this.geo, new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL((String(e.id).length * 0.37 + String(e.id).charCodeAt(2) * 0.071) % 1, 0.5, 0.6) })); if (e.kind === 'pet') o.scale.setScalar(0.4); this.m.set(e.id, o); this.group.add(o); }
  remove(id) { const o = this.m.get(id); if (o) { this.group.remove(o); o.material.dispose(); this.m.delete(id); } }
  setState(id, s) { const o = this.m.get(id); if (o) { o.position.copy(s.pos); o.rotation.y = s.rot; o.rotation.x = s.anim === 'sleep' ? -Math.PI / 2 : 0; } }
  setLocal() {} update() {}
  get(id) { const o = this.m.get(id); return o && { object: o, headPos: (v) => v.copy(o.position).setY(o.position.y + 1.6) }; }
}

// ---------------------------------------------------------------- target marker (quests, waypoints)
class Beacon {
  constructor(color) {
    this.group = new THREE.Group();
    const mat = (o) => new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, fog: false, toneMapped: false, ...o });
    this.ring = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.045, 8, 40).rotateX(Math.PI / 2), mat({ opacity: 0.9 }));
    const g = new THREE.CylinderGeometry(0.5, 0.6, 3.2, 24, 1, true).translate(0, 1.6, 0), p = g.attributes.position, a = new Float32Array(p.count * 4);
    for (let i = 0; i < p.count; i++) { a[i * 4] = a[i * 4 + 1] = a[i * 4 + 2] = 1; a[i * 4 + 3] = (1 - p.getY(i) / 3.2) * 0.4; }
    g.setAttribute('color', new THREE.BufferAttribute(a, 4));
    this.beam = new THREE.Mesh(g, mat({ vertexColors: true, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
    this.group.add(this.ring, this.beam); this.group.visible = false; this.at = null;
  }
  set(at) { this.at = at; this.group.visible = Boolean(at); if (at) this.group.position.set(at.x, (at.y || Beacon.ground?.(at.x, at.z) || 0) + 0.06, at.z); }
  update(t) { if (this.at) { const k = 1 + Math.sin(t * 2.6) * 0.08; this.ring.scale.set(k, 1, k); this.beam.material.opacity = 0.75 + Math.sin(t * 2.6) * 0.2; } }
}

/** A young tree on a stake, planted by players. */
class Sapling {
  constructor(st, y) {
    if (!Sapling.geo) {
      const P = [], add = (g, c, x, yy, z) => { g.translate(x, yy, z); g.userData.color = c; const n = g.index ? g.toNonIndexed() : g, k = new THREE.Color(c), a = new Float32Array(n.attributes.position.count * 3); for (let i = 0; i < a.length; i += 3) k.toArray(a, i); n.setAttribute('color', new THREE.BufferAttribute(a, 3)); P.push(n); };
      add(new THREE.SphereGeometry(0.34, 14, 5, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.3, 1), '#6b4a30', 0, 0, 0);
      add(new THREE.CylinderGeometry(0.016, 0.026, 1.15, 7), '#7d5b3c', 0, 0.6, 0);
      add(new THREE.CylinderGeometry(0.018, 0.018, 1.0, 6), '#c9a877', 0.09, 0.5, 0.02);
      add(new THREE.BoxGeometry(0.13, 0.03, 0.05), '#d9534a', 0.045, 0.78, 0.01);
      for (let i = 0; i < 22; i++) { const a = i * 2.4, h = i / 21, r = 0.1 + 0.17 * Math.sin((1 - h) * 2.6 + 0.4), g = new THREE.SphereGeometry(0.075, 6, 4).scale(1, 0.4, 0.62); g.rotateZ(0.5).rotateY(-a); add(g, ['#5f9a45', '#76b052', '#4f8a3e'][i % 3], Math.cos(a) * r, 0.72 + h * 0.62, Math.sin(a) * r); }
      let n = 0; for (const g of P) n += g.attributes.position.count;
      const out = new THREE.BufferGeometry(); for (const k of ['position', 'normal', 'color']) { const a = new Float32Array(n * 3); let o = 0; for (const g of P) { a.set(g.attributes[k].array, o); o += g.attributes[k].array.length; } out.setAttribute(k, new THREE.BufferAttribute(a, 3)); }
      Sapling.geo = out; Sapling.mat = weatherize(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), { snow: 0.6 });
    }
    this.group = new THREE.Group(); this.group.position.set(st.x, y, st.z); this.group.rotation.y = st.rotY || st.x * 7 + st.z * 3;
    const m = new THREE.Mesh(Sapling.geo, Sapling.mat); m.castShadow = m.receiveShadow = true; this.group.add(m); this.setWet(st.watered);
  }
  setWet(w) { this.group.scale.setScalar(w ? 1.12 : 1); }
}

/** The first look at the town: views from `scene` [{x, z, sec, text}], any key or tap on the button skips. */
const NIGHT_LAMPS = { low: 2, medium: 4, high: 8 }; // number of moving point lights per level: POOL in env/lights.js
/**
 * Who in a crowd gets a name plate, a bubble or a quest mark. The nearest and those facing the player come first,
 * and whatever would cover something already placed on the screen waits for its turn.
 */
class Crowd {
  constructor(app) { this.app = app; this.next = 0; this.list = []; this.boxes = []; this.v = new THREE.Vector3(); }
  _fits(x, y, w, h) { for (const b of this.boxes) if (Math.abs(b[0] - x) < (b[2] + w) / 2 + 3 && b[1] - b[3] < y + 3 && y - h < b[1] + 3) return false; return true; }
  update(now) {
    if (now < this.next) return;
    this.next = now + 160;
    const { app, list, boxes, v } = this, { me, camera: cam } = app, W = innerWidth, H = innerHeight;
    list.length = boxes.length = 0;
    for (const e of app.ents.values()) {
      if (e.kind === 'car') continue;
      if (e.say && now > e.say.until) { e.say = null; e.said = false; }
      if (!e.name && !e.say && !e.quest) continue;
      e.off = true;
      const p = app.labelPos(e.id, v); if (!p) { list.push(e); continue; }
      const d = p.distanceTo(cam.position), dx = me.x - e.state.pos.x, dz = me.z - e.state.pos.z, l = Math.hypot(dx, dz) || 1;
      p.project(cam); e.off = p.z > 1 || Math.abs(p.x) > 1.05 || Math.abs(p.y) > 1.1;
      e.px = (p.x * 0.5 + 0.5) * W; e.py = (0.5 - p.y * 0.5) * H; e.far = d;
      const face = (Math.sin(e.state.rot) * dx + Math.cos(e.state.rot) * dz) / l; // 1 = looks at the player
      e.score = e.local ? -1 : l * (1 - 0.3 * face) * (e.kind === 'player' ? 0.7 : 1) * (e.plate || e.said || e.mark ? 0.8 : 1);
      list.push(e);
    }
    list.sort((a, b) => a.off - b.off || a.score - b.score);
    let plates = 0, says = 0, marks = 0;
    for (const e of list) {
      let plate = false, say = false, mark = false;
      if (!e.off) {
        const k = e.far < 9 ? 1 : e.far < 40 ? 1 - (e.far - 9) * 0.009 : 0.72; let y = e.py;
        const w = (Math.max((e.name || '').length * 8, e.far < 9 ? (e.job || '').length * 6.6 : 0, e.full.mayor ? 90 : 0) + 22) * k, h = (e.far < 9 && e.job ? 38 : 24) * k;
        if (e.local || (plates < 8 && e.far < 24 && e.name && this._fits(e.px, y, w, h))) { plate = true; if (!e.local) plates++; boxes.push([e.px, y, w, h]); y -= h + 4 * k; }
        if (e.say && says < 3 && e.far < 45) {
          const n = e.say.text.length, sw = Math.min(210, n * 7.8 + 26) * k, sh = (Math.ceil((n * 7.8) / 180) * 18 + 20) * k;
          if (e.local || this._fits(e.px, y, sw, sh)) { say = true; says++; boxes.push([e.px, y, sw, sh]); y -= sh + 4 * k; }
        }
        if (e.quest && marks < 3 && this._fits(e.px, y, 32 * k, 32 * k)) { mark = true; marks++; boxes.push([e.px, y, 32 * k, 32 * k]); }
      }
      if (plate !== Boolean(e.plate) || mark !== Boolean(e.mark)) { e.plate = plate; e.mark = mark; app._label(e); }
      const text = say ? e.say.text : null;
      if (text !== (e.said || null)) { e.said = text; app._label(e, { bubble: say ? { text, sec: (e.say.until - now) / 1000 } : null }); }
    }
  }
}

class Arrival {
  constructor(app, scene, done) {
    Object.assign(this, { app, scene, done, i: -1, t: 0 });
    const el = (this.el = document.createElement('div')), css = document.createElement('style');
    css.textContent = `body[data-arrival] #ui>*,body[data-arrival] #labels-layer{visibility:hidden!important}
      .arrive{position:fixed;inset:0;z-index:40;pointer-events:none;font:600 clamp(17px,2.4vw,24px)/1.4 inherit;color:#fff}
      .arrive i{position:absolute;inset:0;background:#0c1220;transition:opacity .35s}
      .arrive p{position:absolute;left:50%;bottom:calc(var(--safe-bottom,0px) + 84px);transform:translateX(-50%);width:min(620px,calc(100% - 40px));margin:0;text-align:center;text-shadow:0 2px 10px rgba(0,0,0,.75),0 0 2px #000;transition:opacity .3s}
      .arrive::after{content:"";position:absolute;inset:auto 0 0;height:240px;background:linear-gradient(transparent,rgba(8,12,24,.6));z-index:-1}
      .arrive button{position:absolute;right:calc(var(--safe-right,0px) + 16px);bottom:calc(var(--safe-bottom,0px) + 20px);min-height:44px;padding:0 20px;border:0;border-radius:22px;background:rgba(20,28,44,.78);color:#fff;font:600 16px inherit;font-family:inherit;pointer-events:auto;cursor:pointer}`;
    this.veil = document.createElement('i'); this.line = document.createElement('p'); this.line.setAttribute('role', 'status');
    const b = document.createElement('button'); b.type = 'button'; b.textContent = t('ui.skip'); b.onclick = () => this.end();
    el.className = 'arrive'; el.append(css, this.veil, this.line, b); document.body.append(el); document.body.dataset.arrival = '';
    this._key = (e) => { if (['Escape', 'Enter', 'Space', 'KeyE'].includes(e.code)) { e.preventDefault(); e.stopPropagation(); this.end(); } }; addEventListener('keydown', this._key, true);
    this._next();
  }
  _next() {
    const s = this.scene[++this.i]; if (!s) return this.end();
    this.t = 0; this.sec = Math.max(2, s.sec || 4); this.line.textContent = s.text ? tText(s.text) : '';
    this._place(); return undefined;
  }
  /** Street door of our own stairs: the nearest entry of the house to where we stand (our flat). */
  _ownDoor() {
    const { app } = this, b = app._homeB; if (!b) return null; let best = null, bd = 1e9;
    for (const q of app.inter.doors.values()) if (q.building === b.id && q.d.kind === 'entry' && !/shop/.test(q.id)) { const d = Math.hypot(q.x - app.me.x, q.z - app.me.z); if (d < bd) { bd = d; best = q; } }
    return best;
  }
  /** Plants, posts and booths around the picture: [x, z, radius, from height, to height], trees as a crown and a trunk. */
  _things(r) {
    const { app, x, z } = this, W = app.world, parts = app.stream ? [...app.stream.live].map((c) => c.part).filter(Boolean) : [W], out = [], y = (o) => terrainHeight(W, o.x, o.z), near = (o) => Math.hypot(o.x - x, o.z - z) < r;
    for (const p of parts) {
      for (const t of p.trees || []) if (near(t)) { const k = t.scale || 1, fir = /pine|spruce/.test(t.species), h = (/apple|cherry/.test(t.species) ? 5.1 : 9) * k, g = y(t); out.push([t.x, t.z, h * (fir ? 0.26 : 0.38), g + h * (t.species === 'spruce' ? 0.03 : 0.2), g + h], [t.x, t.z, 0.35, g, g + h * 0.4]); }
      for (const t of p.bushes || []) if (near(t)) { const g = y(t); out.push([t.x, t.z, (t.r || 0.7) + 0.2, g, g + 1.5 * (t.scale || 1)]); }
      for (const t of p.props || []) if (near(t)) { const g = y(t), k = t.kind || ''; if (/lamp|pole|sign|light|hydrant|bollard|mailbox|clothes/.test(k)) out.push([t.x, t.z, 0.35, g, g + 6]); else if (/kiosk|stall|stop|garage|notice|car_|climber|carousel|slide|swing_set|statue/.test(k)) out.push([t.x, t.z, 1.8, g, g + 2.8]); }
    }
    return out;
  }
  /** What is in the way from the target to a camera there: 0 = nothing; the camera itself needs more room than the line. */
  _blocked(T, yaw, pitch, len) {
    const c = Math.cos(pitch), dx = Math.sin(yaw) * c, dy = Math.sin(pitch), dz = Math.cos(yaw) * c; let n = 0;
    for (const [x, z, r, lo, hi] of T) for (let t = len + 0.5; t > 1; t -= 0.5) { const Y = this.y + dy * t, room = r + 0.25 + Math.max(0, t / len - 0.5) * 1.6; if (Y > lo - 0.5 && Y < hi + 0.5 && Math.hypot(this.x + dx * t - x, this.z + dz * t - z) < room) n++; }
    return n;
  }
  _place() {
    const s = this.scene[this.i], app = this.app, home = s.place === 'home', d = home ? this._ownDoor() : null, rig = app.rig; this.door = d?.id || null; this.wait = home && !d;
    const tree = !home && app.holiday?.active && (app.mod.holiday?.near ? app.mod.holiday.near(s.x, s.z) : Math.hypot(s.x, s.z) < 6); // the New Year tree is the star of the square
    this.x = d ? d.x : s.x; this.z = d ? d.z : s.z; this.y = (d && app.stream ? d.y : terrainHeight(app.world, this.x, this.z)) + (tree ? 4.2 : d ? 1.9 : 1.4);
    const len = tree ? 17 : d ? 10 : 11, pitch = tree ? 0.2 : 0.3, T = this._things(len + 6); rig._near = rig.volumes.filter((v) => Math.hypot(v.b.x - this.x, v.b.z - this.z) < v.r + len);
    // The first free place: a house is seen from its door, straight on if possible; elsewhere the longest free view.
    let best = null; const look = d ? [[pitch, 1], [0.18, 1], [0.45, 1], [pitch, 0.75], [0.18, 0.75], [0.5, 0.75], [0.2, 0.55]] : [[pitch, 1], [pitch, 0.7]];
    for (const [p, q] of look) for (let k = 0; k < (d ? 19 : 16); k++) {
      const yaw = d ? d.rotY + (k % 2 ? -1 : 1) * Math.ceil(k / 2) * 0.13 : (k / 16) * Math.PI * 2, want = len * q, free = Math.min(want, rig._clear(this.x, this.y, this.z, yaw, p, want)), far = Math.max(free, 3.5), B = this._blocked(T, yaw, p, far);
      const cx = this.x + Math.sin(yaw) * Math.cos(p) * far, cz = this.z + Math.cos(yaw) * Math.cos(p) * far, low = terrainHeight(app.world, cx, cz) + 0.7 > this.y + Math.sin(p) * far ? 3 : 0;
      const bad = B * 1.5 + low + (want - free) * 0.8 + (1 - q) * 4 + (d ? Math.abs(yaw - d.rotY) * 1.2 : 0) + Math.abs(p - pitch) * 2; if (!best || bad < best.bad - 0.01) best = { bad, yaw, p, far, free: B === 0 && !low };
    }
    this.yaw = best.yaw; this.pitch = best.p; this.dist = clamp(best.far, d ? 3.5 : 4.5, len); this.free = best.free;
  }
  update(dt) {
    if (this.wait) { // the piece of town with our house is still on its way: the veil stays down
      this.waited = (this.waited || 0) + dt; this._place(); if (this.waited > 6) this.wait = false; this.t = 0;
    }
    this.t += dt;
    if (this.t > this.sec) { this._next(); if (this.over) return; }
    const fade = Math.min(this.t / 0.4, (this.sec - this.t) / 0.4), app = this.app, k = app.reduced ? 0.5 : this.t / this.sec;
    this.veil.style.opacity = fade < 1 ? 1 : 0; this.line.style.opacity = this.t > 0.3 ? 1 : 0;
    const yaw = this.yaw + (k - 0.5) * 0.22, d = this.dist * (1.04 - 0.08 * k), c = Math.cos(this.pitch) * d, cam = app.camera;
    app.rig.focus.set(this.x, this.y, this.z); app.rig.place = null;
    cam.position.set(this.x + Math.sin(yaw) * c, this.y + Math.sin(this.pitch) * d, this.z + Math.cos(yaw) * c); cam.lookAt(this.x, this.y, this.z);
  }
  end() {
    if (this.over) return; this.over = true;
    removeEventListener('keydown', this._key, true); delete document.body.dataset.arrival; this.el.style.transition = 'opacity .5s'; this.el.style.opacity = 0; setTimeout(() => this.el.remove(), 520);
    this.done();
  }
}

// ---------------------------------------------------------------- application
export class TownApp {
  /** o (all optional, for previews): { canvas, labels, net, tg, audio, UI, world, catalog, residents, modules:{name:false|Class} } */
  constructor(o = {}) {
    this.o = o;
    this.canvas = o.canvas || document.getElementById('game-canvas') || document.body.appendChild(Object.assign(document.createElement('canvas'), { id: 'game-canvas' }));
    this.tg = o.tg || new TelegramBridge();
    this.net = o.net || new NetworkClient();
    this.audio = o.audio || new TownAudio();
    this.ents = new Map();
    this.objects = new Map(); this.doorSt = new Map(); this.doorAnim = new Map();
    this.residents = new Map();
    this.self = null; this.selfId = null; this.home = null; this.vitals = null; this.clock = null; this.weather = { kind: 'sunny', wind: 0.3 }; this.seasonPref = this._loadSeasonPref();
    this.quests = null; this.campaign = null;
    this.me = { x: 0, y: 0, z: 0, rot: 0, building: null, level: 0, room: null, anim: 'idle', emo: 'neutral', vx: 0, vz: 0, seat: null, moving: false, running: false, onStairs: false, jump: 0, ox: 0, oy: 0, oz: 0, slope: 0 };
    this.mod = {}; this.broken = {}; this.things = new Map(); this.built = new Map(); this.signs = {}; this.arrival = null; this.crowd = new Crowd(this);
    this.move = {}; this.walk = null; this.observe = null; this.prompt = null; this.pushT = 0; this.lastSend = 0; this.sentAnim = ''; this._trail = [0, 0, 0];
    this.frame = 0; this.time = 0; this.ready = false; this.dead = false;
    this._v = new THREE.Vector3(); this._ray = new THREE.Raycaster(); this._ndc = new THREE.Vector2();
    this._bodies = []; this._people = []; this._subject = { x: 0, y: 0, z: 0, buildingId: null, level: 0, onStairs: false };
    this._audio = {}; this._doorCool = 0; this._slowT = 0; this._ms = 0; this._plates = new Map(); this.bstates = new Map(); this._badFrames = 0; this._envFails = 0; this.creating = false; this._hidden = null; this._good = { x: 0, y: 0, z: 0 };
  }

  /** Loading times, read by dev/perf-load.mjs. */
  _mark(k) { (this.marks ||= {})[k] = Math.round(performance.now()); }
  async start() {
    this._mark('start'); this.tg.init();
    if (!this.o.modules) for (const m of ['env', 'terrain', 'buildings', 'characters', 'nature', 'props']) MOD_LOADERS[m]().catch(() => {}); // all downloads at once, not one after another
    const json = async (u) => { for (let i = 0; ; i++) { try { const r = await fetch(u); if (!r.ok) throw new Error(`${u}: HTTP ${r.status}`); return await r.json(); } catch (e) { if (i >= 2) throw e; await sleep(500 * (i + 1)); } } };
    const early = this.o.world ? null : { world: json('/api/health').catch(() => null), auth: this.net.authenticate(this.tg.getInitData(), this.tg.getDevKey(), getLang(), this.tg.getStartParam()), index: fetch('/world/index.json').then((r) => (r.ok ? r.json() : null)).catch(() => null), catalog: json('/shared/catalog.json').catch(() => null), people: (globalThis.townPeople = json('/shared/residents.json').catch(() => null)) }; // on their way while the interface loads
    early?.auth.catch(() => {});
    await this._loadUI();
    const ui = this.ui;
    onLangChange((lang) => {
      this.net.setLang(lang);
      if (this.net.connected) this.net.send('lang', { lang });
      const title = cityName(this.cityMeta, lang);
      document.title = title;
      setSplashCity(title);
      this.mod.toponyms?.setLocale?.(lang);
      this.ui?.onLangChange?.(lang);
    });
    try {
      ui.setSplash(6, t('splash.opening'));
      const which = early ? await early.world : null; this.cityMeta = which?.city || this.cityMeta || null; this.cityId = which?.cityId || 'kharkiv'; setActiveCity(this.cityId); this.city = which?.world === 'city'; // the server decides which world is played
      document.title = cityName(this.cityMeta);
      setSplashCity(cityName(this.cityMeta));
      const [world, catalog, residents, auth] = await Promise.all([
        this.o.world || (this.city ? (await early?.index) || json('/world/index.json') : json('/shared/world.json')), this.o.catalog || (await early?.catalog) || json('/shared/catalog.json'),
        this.o.residents || (await early?.people) || json('/shared/residents.json').catch((e) => { console.error('[core] жители:', e); return { residents: [] }; }),
        early ? early.auth : this.net.authenticate(this.tg.getInitData(), this.tg.getDevKey(), getLang(), this.tg.getStartParam()),
      ]);
      if (auth.city) this.cityMeta = auth.city;
      if (auth.cityId) { this.cityId = auth.cityId; setActiveCity(this.cityId); }
      document.title = cityName(this.cityMeta);
      setSplashCity(cityName(this.cityMeta));
      this.ui.city = this.cityMeta; this.ui.cityId = this.cityId;
      this._mark('data'); this.world = world; this.catalog = catalog; this.dev = Boolean(auth.devMode);
      this.residentsData = residents;
      for (const r of Array.isArray(residents) ? residents : residents.residents || []) this.residents.set(r.id, r);
      this.self = auth.user || {}; ui.setSelf(this.self);
      ui.setSplash(22, t('load.world'));
      await this._initWorld();
      this._bindNet(); if (this.world.transit?.length && this.world.relief) this.transport = new Transport(this);
      const welcome = new Promise((r) => this.net.on('welcome', (m) => { if (!this.ready) this.stream?.plan(); r(m); })), create = new Promise((r) => this.net.on('create', r));
      this.net.connect();
      await this._loadVisuals();
      ui.setSplash(90, t('load.people'));
      await Promise.race([welcome, create]);
      if (this.stream) this.stream.t = 0; // now it is known where the player stands
      await this._loadRest(); // behind the splash: a second of building right after it looked like a freeze
      if (this.creating) { await this._warm(); await welcome; } // the whole town gets ready while the newcomer dresses
      this._mark('visuals'); this.ctx.hold = true; await this._warm(); this._mark('warm'); // hold: the ground farther away waits for the first picture
      this._safe('env', (m) => m.snapWeather?.()); // the first picture already has today's snow
      this._startLoop();
      await breathe(); await breathe();
      ui.setSplash(100, t('load.welcome'));
      ui.hideSplash();
      this.ready = true; this.ctx.hold = false; this._rest(performance.now());
      this._playArrival();
      this._later();
    } catch (e) {
      console.error('[core] запуск:', e);
      const denied = e.status === 401 || e.status === 403;
      ui.setSplash(100, denied ? t('splash.tgOnly') : t('load.connErr'));
      if (!denied) { await sleep(5000); location.reload(); }
    }
  }

  // ---- UI ----
  async _loadUI() {
    let UI = this.o.UI, Labels = null;
    if (UI === undefined) { try { UI = (await import('./ui/index.js')).UI; } catch (e) { console.error('[core] ui не загрузился:', e); } }
    if (UI) try { const studio = await import('./ui/studio.js'); studio.waitFor?.(new Promise((r) => { this._calm = r; })); this._setStudioRenderer = studio.setRenderer; } catch { /* faces at once */ }
    try { Labels = this.o.Labels === undefined ? (await import('./ui/labels.js')).Labels : this.o.Labels; } catch (e) { console.error('[core] labels не загрузился:', e); }
    const h = {
      send: (type, payload) => this._uiSend(type, payload),
      onToggleCamera: () => this.toggleCamera(),
      onToggleAudio: () => { this.audio.unlock(); return this.audio.toggleMute(); },
      isMuted: () => this.audio.muted,
      onInteract: () => this.interact(), onStand: () => this.stand(), onJump: () => this.jump(),
      onJoystick: (x, y) => this.controls?.setJoystick(x, y),
      onQuality: (q) => { this.quality?.set(q); return this.quality?.setting; },
      getQuality: () => this.quality?.setting || 'auto',
      getSeason: () => this.seasonPref,
      onSeason: (s) => this.setSeasonPref(s),
      canNewPlayer: () => Boolean(this.dev && !this.tg.isTelegram),
      onNewPlayer: () => { this.tg.resetDevKey(); try { sessionStorage.removeItem('town.first'); } catch { /* private mode */ } location.reload(); },
      onLocate: (t) => this.locate(t),
      step: (t) => this._step(t),
      arrived: (w) => this._arrived(w), onTask: () => this._retarget(), homeWay: () => this._homeWay(), transport: () => this.transport, hero: () => this.transport?.metro?.figure() || null,
      onObserve: (id) => this.observeEntity(id),
      onFullscreen: () => this.tg.toggleFullscreen(),
      haptic: (k) => this.tg.haptic(k),
      setBack: (fn) => this.tg.setBack(fn),
      getLook: (id) => this.ents.get(id)?.full.look || null,
      homes: () => this.homes || null, // own homes, for the application form
      onPanel: (name) => { if (name) this.controls?.release(); if (name === 'settings') this._chaseRow(); },
      getChase: () => this.rig.chase,
      onChase: (on) => this.setChase(on === undefined ? !this.rig.chase : on),
      getToponymsVisible: () => this.mod.toponyms?.visible ?? true,
      onToggleToponyms: () => { const m = this.mod.toponyms; if (!m) return true; m.setVisible(!m.visible); return m.visible; },
      onTravel: (to) => this.net.send('travel', { to }),
      fetchDmConversations: () => this.net.fetchDmConversations(),
      fetchDmHistory: (id) => this.net.fetchDmHistory(id),
      fetchProfile: (id) => this.net.fetchProfile(plain(id)),
      shareInvite: (url, text) => this.tg.shareLink(url, text),
      fetchStarsCatalog: () => this.net.fetchStarsCatalog(),
      createStarsInvoice: (sku) => this.net.createStarsInvoice(sku),
      devCompleteStars: (orderId) => this.net.devCompleteStars(orderId),
      openInvoice: (url) => this.tg.openInvoice(url),
    };
    let real = null;
    if (UI) { try { real = new UI(h); } catch (e) { console.error('[core] ui:', e); } }
    this.uiReal = real;
    // Any missing or throwing UI method becomes a no-op: the HUD can never stop the world.
    this.ui = new Proxy({}, { get: (_, k) => (...a) => { const f = real?.[k]; if (typeof f !== 'function') return undefined; try { return f.apply(real, a); } catch (e) { this._complain(`ui.${String(k)}`, e); return undefined; } } });
    const layer = this.o.labels || document.getElementById('labels-layer');
    if (Labels && layer) { try { this.labels = new Labels(layer); } catch (e) { console.error('[core] labels:', e); } }
    this._lv = new THREE.Vector3();
    this._posOf = (id) => this.labelPos(id, this._lv);
  }
  _complain(where, e) { const n = (this.broken[where] = (this.broken[where] || 0) + 1); if (n <= 3) console.error(`[core] ${where}:`, e); return n; }

  _uiSend(type, payload = {}) {
    if (this.creating && type !== 'create' && type !== 'update_avatar') return false;
    if (type === 'stand') return this.stand();
    if (type === 'update_avatar' || type === 'buy' || type === 'quest') this.tg.haptic('light');
    if (type === 'emote') { this.audio.play('emote'); this._emote(this.selfId, payload.emote); }
    return this.net.send(type, payload);
  }

  // ---- world ----
  async _initWorld() {
    const { world } = this;
    this.perf = new Perf(this); this.quality = this.perf.quality;
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.info.autoReset = false;
    this._setStudioRenderer?.(this.renderer);
    this.scene = new THREE.Scene();
    if (this.city) { this.stream = new CityStream(this, world); Beacon.ground = (x, z) => terrainHeight(world, x, z); }
    this.reduced = matchMedia?.('(prefers-reduced-motion: reduce)').matches || false;
    this.rig = new CameraRig({ world, aspect: innerWidth / innerHeight, reducedMotion: this.reduced });
    this.rig.walls = (a, b, c, x, y, z) => this.physics.lineClear?.(a, b, c, x, y, z, 0.15, false) ?? true; this.rig.floor = (x, z, y) => this.physics.ground?.(x, z, y); this.rig.view = (a, b, c, x, y, z) => this.physics.viewClear?.(a, b, c, x, y, z) ?? 1; this.rig.movers = (f) => this.transport?.solids?.(f);
    try { this.rig.chase = localStorage.getItem(CKEY) !== '0'; } catch { /* private mode */ }
    this.camera = this.rig.camera; this.scene.add(this.camera);
    this.perf.attach(this.renderer, this.scene, this.camera, this.canvas);
    let Physics = FallbackPhysics;
    this.hop = { h: 0, v: 0, ask() {}, reset() {} };
    try { const nav = await import('./physics.js'); Physics = nav.Physics; if (nav.Jump) this.hop = new nav.Jump(); } catch (e) { console.error('[core] physics.js не загрузился, столкновений не будет:', e); }
    try { this.physics = new Physics(world); } catch (e) { console.error('[core] physics:', e); this.physics = new FallbackPhysics(world); }
    { const q = this.quality.level, low = q === 'low', an = Math.min(8, this.renderer.capabilities.getMaxAnisotropy() || 4); // the large textures are painted by a second thread meanwhile
      if (!this.o.modules) for (const w of [['nature/atlas.js', 'foliageAtlas', [low ? 1024 : 2048]], ...(this.city ? [['nature/library.js', 'shapes', [], true]] : []), ['buildings/textures.js', 'buildTextures', [low ? 256 : 512, an]], ['furniture/textures.js', 'buildTextures', [low ? 256 : 512, an]], ['characters/material.js', 'layers'], ['terrain/waves.js', 'waveTexture'], ['props/detail.js', 'detail']]) want(...w); }
    this.ctx = { THREE, scene: this.scene, camera: this.camera, renderer: this.renderer, world, catalog: this.catalog, physics: this.physics, quality: this.quality.level, env: null, focus: this.rig.focus, jobs: this.perf.jobs, perf: this.perf };
    this.inter = new Interactions({
      boss: () => Boolean(this.ui?.self?.mayor),
      world, physics: this.physics, residents: this.residents, home: () => this.home, keys: () => this.keys, guests: () => this.guests, hour: () => { const c = this.clock; return c ? (c.hour + (performance.now() - (c.at || performance.now())) / 1000 / (c.hourSeconds || 120)) % 24 : null; }, hours: () => this.hours,
      doorState: (id) => this.doorSt.get(id) || CLOSED, object: (id) => this.objects.get(id), entities: () => this.ents, selfId: () => this.selfId,
      season: () => this._clockView(this.clock)?.season, working: () => typeof this.ui.duty === 'string',
    });
    for (const b of world.buildings || []) if (b.initial && b.initial !== 'built') this._buildingState({ id: b.id, state: b.initial, progress: 0 });
    this._roads = [];
    for (const r of world.roads || []) for (let i = 0; i + 1 < r.points.length; i++) this._roads.push([r.points[i], r.points[i + 1], r.width / 2 + (r.sidewalk || 0), ROAD_SOUND[r.surface] || 'stone']);
    this.audio.setWorld(world);
    const s = world.spawn || { x: 0, y: 0, z: 0 };
    this.me.x = s.x; this.me.y = s.y || 0; this.me.z = s.z; this.me.rot = s.rotY || 0;
    this.rig.snap(s.x, s.y || 0, s.z); this.stream?.plan(); // the pieces around the gate are on their way while the modules start
    this.beacons = { quest: new Beacon('#ffd35a'), way: new Beacon('#6fd8ff') }; this.goals = { quest: null, way: null }; // the goals themselves; a column may stand at a door on the way
    this.scene.add(this.beacons.quest.group, this.beacons.way.group);
    this._bindInput();
    this.resize();
    addEventListener('resize', () => this.resize());
    addEventListener('town:viewport', () => this.resize());
    document.addEventListener('visibilitychange', () => { this.audio.suspend(document.hidden); this._last = performance.now(); });
  }

  /** A new size wipes the canvas, so in the running game it waits for the start of the next frame and is painted over at once. */
  resize() { if (this._looping) this._resize = true; else this._resizeNow(); }
  _resizeNow() {
    this._resize = false;
    const w = Math.max(1, innerWidth), h = Math.max(1, innerHeight);
    const dpr = this.perf.pixels();
    // Each setSize/setPixelRatio makes the browser allocate the canvas anew, so both are set in one go; env sizes its targets from the renderer.
    const r = this.renderer, c = r.domElement;
    if (c.width !== Math.floor(w * dpr) || c.height !== Math.floor(h * dpr) || r.getPixelRatio() !== dpr) r.setDrawingBufferSize(w, h, dpr);
    c.style.width = `${w}px`; c.style.height = `${h}px`; this.perf.crop(w, h);
    this.rig.resize(w / h);
  }
  /** Another level means other shaders and another target: the last picture stays on screen until they are built. */
  applyQuality(q) {
    if (!this.ctx) return;
    this.ui.setQuality(q);
    const set = () => { for (const k in this.mod) this._safe(k, (m) => m.setQuality?.(q)); };
    if (!this._looping) { this.ctx.quality = q; set(); this.resize(); return; }
    const my = (this._switch = (this._switch || 0) + 1), mine = () => my === this._switch, oops = (e) => this._complain('compile', e);
    this.changing = true;
    this._prebuild(q, mine).catch(oops).then(() => {
      if (!mine()) return null;
      this.still = true; this.ctx.quality = q; set();
      return Promise.race([this.perf.warm(), sleep(4000)]).catch(oops);
    }).then(() => {
      if (!mine()) return;
      this.still = this.changing = false; this.resize();
      const env = this.mod.env; if (env) env.q0 = null; // the savings of the manager were laid on the old level
      this.quality.tune(); this.quality.hold = Math.max(this.quality.hold, 4);
    });
  }
  /** The programs of another level, built a few per frame while the old picture goes on: copies of the materials are compiled under the lights and target to come. */
  async _prebuild(q, mine) {
    const r = this.renderer, gate = this.perf.gate, env = this.mod.env, L = env?.lights; if (!gate?.on || !L?.pool) return;
    const type = q === 'high' ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap, lamps = NIGHT_LAMPS[q], seen = new Map(), jobs = [], progs = new Set(), extra = [];
    this.scene.traverse((o) => {
      if (o.material && o.geometry) for (const m of [].concat(o.material)) { const k = gate._key(o, m, false); let set = seen.get(m); if (!set) seen.set(m, (set = new Set())); if (!set.has(k)) { set.add(k); jobs.push({ obj: o, mat: m, depth: false }); } }
    });
    for (let i = L.pool.length; i < lamps; i++) extra.push(new THREE.PointLight('#fff', 0, 10, 2));
    while (jobs.length && mine()) {
      const list = jobs.splice(0, 4).map((j) => ({ ...j, mat: Object.create(j.mat) })), was = r.shadowMap.type, off = L.pool.slice(lamps).map((p) => p.light).filter((l) => l.visible), sky = this.scene.environment;
      r.shadowMap.type = type; if (q !== 'high') this.scene.environment = null; for (const l of off) l.visible = false; for (const l of extra) this.scene.add(l);
      try { gate._compile(list, q === 'low' ? null : env.post?.scene || gate.rt); } finally { r.shadowMap.type = was; this.scene.environment = sky; for (const l of off) l.visible = true; for (const l of extra) this.scene.remove(l); }
      for (const j of list) if (j.prog) progs.add(j.prog);
      await sleep(16);
    }
    for (const t = performance.now(); mine() && performance.now() - t < 15000 && [...progs].some((p) => !p.isReady());) await sleep(50);
  }
  /** Real midnight: from two minutes before to five after it nothing may disturb the picture. */
  _midnight() {
    const d = new Date(), m = d.getHours() * 60 + d.getMinutes(), t = performance.now() - (this._newYear ?? -Infinity);
    return this._winter() && (m >= 1438 || m < 5 || (t > -120000 && t < 300000));
  }

  /** Import + construct one module; a stand-in takes over on any failure. */
  async _load(name, path, cls, Stand, optional = false, ctx = this.ctx) {
    const given = this.o.modules?.[name];
    let inst = null;
    if (given !== false) {
      try {
        const loader = MOD_LOADERS[name];
        const C = given || (loader ? (await loader())[cls] : null);
        if (!C) throw new Error(`нет экспорта ${cls}`);
        inst = new C(ctx); if (this.stream && name === 'terrain') this.mod.terrain = inst; // takes pieces of the city before its own materials are ready
        if (inst.ready?.then) await Promise.race([inst.ready, sleep(8000)]);
      } catch (e) {
        inst = null; if (this.mod[name] && name === 'terrain') delete this.mod.terrain;
        if (optional && /import|fetch|module script/i.test(e.message)) console.info(`[core] ${name}: пока нет`); else { console.error(`[core] модуль ${name} не работает:`, e); this.broken[name] = 1; }
      }
    }
    if (!inst && Stand) { inst = new Stand(this.ctx); inst.standIn = true; }
    if (!inst) return null;
    this.mod[name] = inst; this._mark(name);
    if (inst.group && !inst.group.parent) this.scene.add(inst.group);
    return inst;
  }
  async _loadVisuals() {
    const step = async (p, text, ...a) => { this.ui.setSplash(p, text); await breathe(); await this._typing(); return this._load(...a); };
    Object.defineProperty(this.ctx, 'haste', { get: () => (this.ready || this.creating ? 0 : 24), configurable: true }); // behind the splash long slices, nobody sees them
    this.ctx.env = await step(28, t('load.env'), 'env', './env/index.js', 'Environment', FallbackEnv);
    this._applyClock(); this._applyWeather();
    const land = this._land = step(38, t('load.world'), 'terrain', './terrain/index.js', 'Terrain', FallbackTerrain); if (!this.city) await land; // in the city it mostly waits for the graphics card: the others go on meanwhile
    if (this.city) await step(46, t('load.world'), 'landmarks', './landmarks/index.js', 'Landmarks', null);
    await settled('buildings/'); await step(52, t('load.world'), 'buildings', './buildings/index.js', 'Buildings', FallbackBuildings);
    await settled('characters/'); await step(68, t('load.people'), 'characters', './characters/index.js', 'Characters', FallbackBodies);
    this._readdBodies('characters');
    await settled('nature/'); await step(78, t('load.nature'), 'nature', './nature/index.js', 'Nature', null);
  }
  /** Tells the server that somebody is at the screen; pings, moves and the rest do not say who made them. */
  _active() {
    const now = performance.now(); if (this.away || !this.welcomed || now - (this._activeAt ?? -1e9) < (this.vitals?.doze ? 1000 : 30000)) return;
    if (this.net.connected) { this._activeAt = now; this.net.send('active'); }
  }
  /** While somebody is typing his name, the next heavy piece of the town waits for a pause. */
  async _typing() {
    if (!this.creating) return;
    if (!this._typed) { this._typed = 1; for (const t of ['keydown', 'input', 'pointerdown']) addEventListener(t, () => { this._typed = performance.now(); }, { capture: true, passive: true }); }
    for (let i = 0; i < 40 && this.creating && performance.now() - this._typed < 450; i++) await sleep(100);
  }
  async _loadRest() {
    await breathe(); await this._typing(); await settled('props/'); await this._load('props', './props/index.js', 'Props', null); this._readdBodies('props');
    const ctx = this.ctx;
    if (this.stream) {
      await this.stream.templates; this.stream.introduce();
      this.me.y = Math.max(this.me.y, terrainHeight(this.world, this.me.x, this.me.z));
      if (!(await this._surround(12000, this.ctx.quality === 'low' ? 36 : 60))) console.warn('[core] окрестности не успели загрузиться', this.stream.stats());
      await this._land; if (this._nearFeast()) await this._loadFeast(4000);
      this._replayState(); this.restLoaded = true; this.quality.hold = 6; this.quality.tune(); return; // the others come in the running game: _later()
    }
    await breathe(); await this._typing(); await this._load('creatures', './creatures/index.js', 'Creatures', FallbackBodies, false, ctx); this._readdBodies('creatures');
    await breathe(); await this._typing(); await this._load('holiday', './holiday/index.js', 'Holiday', null, true, ctx);
    await breathe(); await this._typing(); await this._load('board', './board/index.js', 'Board', null, true, ctx);
    this._replayState();
    this.restLoaded = true; this.quality.hold = 6; this.quality.tune();
  }
  /** Wildlife, garlands and the notice board belong to the old quarter of the city: they get it as a world of its own. */
  _oldQuarter() {
    return (this._oldQ ||= this.stream.quarterWorld().then((q) => { this.quarter = q; this.audio.setWorld({ ...this.world, props: q.props }); return Object.create(this.ctx, { world: { value: q, writable: true } }); }));
  }
  _nearFeast() { const t = this.holiday?.active && this.holiday.tree, near = (x, z, r) => Math.hypot(x - this.me.x, z - this.me.z) < r; return Boolean(t && (near(t.x, t.z, 130) || near(0, 0, 70))); }
  async _loadFeast(ms) {
    if (this.mod.holiday) return; await this._load('holiday', './holiday/index.js', 'Holiday', null, true, await this._oldQuarter());
    this._safe('holiday', (m) => m.mount?.({ props: this.mod.props, physics: this.physics, inter: this.inter })); if (ms) try { this._applyHoliday(); await this.mod.holiday?.settle?.(ms); } catch (e) { this._complain('holiday', e); }
  }
  /** A second renderer for the 3D portraits stops the picture for about 0.2 s: it starts when the player stands still, at the latest after 40 s. */
  _rest(t0, still = 0) {
    const t = performance.now() - t0; still = this.me.moving ? 0 : still + 1;
    if (t > 40000 || (t > 6000 && still > 3)) this._calm?.(); else setTimeout(() => this._rest(t0, still), 400);
  }
  /** City: what the first steps do not need arrives one by one while the player already walks; what belongs to a place comes when he gets near it, and in any case after a while. */
  async _later() {
    if (!this.stream) return; const t0 = performance.now(), Q = this.world.quarter || [], far = (x, z) => Math.hypot(x - this.me.x, z - this.me.z), old = () => Math.min(far(0, 0), ...Q.map(([x, z]) => far(x, z)));
    const pets = () => { for (const e of this.ents.values()) if (e.kind === 'pet') return true; return false; }, tree = () => (this.holiday?.active && this.holiday.tree ? far(this.holiday.tree.x, this.holiday.tree.z) : 1e9);
    const jobs = [
      [() => true, () => this.mod.landmarks?.setFar?.((this.world.far || []).filter((r) => /^(lm|shed)_/.test(r[9])))],
      [() => true, () => this._load('toponyms', './ui/toponyms.js', 'ToponymSprites', null, true)],
      [() => true, () => {
        const pack = getCityPack();
        return pack.loadSceneLayer && pack.sceneLayerExport ? this._load('kharkiv3d', './kharkiv-3d.js', pack.sceneLayerExport, null, true) : Promise.resolve();
      }],

      [(t) => t > 40 || old() < 330 || pets(), async () => { await this._load('creatures', './creatures/index.js', 'Creatures', FallbackBodies, false, await this._oldQuarter()); this._readdBodies('creatures'); this._wireModules(); }],
      [(t) => t > 75 || old() < 330 || tree() < 420, async () => { await this._loadFeast(0); this._applyHoliday(); this._wireModules(); }],
      [(t) => t > 110 || old() < 330, async () => { await this._load('board', './board/index.js', 'Board', null, true, await this._oldQuarter()); this._applyBoard(); for (const s of this.bstates.values()) this._safe('board', (m) => m.setBuildingState?.(s)); }],
    ];
    await sleep(3000);
    while (jobs.length) {
      const t = (performance.now() - t0) / 1000, i = jobs.findIndex(([when]) => when(t)); if (i < 0) { await sleep(700); continue; }
      const [[, run]] = jobs.splice(i, 1); try { await run(); } catch (e) { this._complain('later', e); } await sleep(900);
    }
    rest(); this._mark('later');
  }
  /** Behind the splash or the veil: everything near the player gets built without regard for the frame time. */
  _surround(ms, far) {
    return this.stream.settle(ms, far, () => {
      if (this._looping) return; // the running game updates the modules itself
      this.rig.focus.set(this.me.x, this.me.y + 1, this.me.z); this.rig.update(0.016, this._viewSubject()); this.camera.updateMatrixWorld();
      for (const k of ['terrain', 'buildings', 'props']) this._safe(k, (m) => { m.update?.(0.016); m.runJobs?.(8); });
    });
  }
  /** A jump across the city: a short veil until there is ground and a street around the player. */
  async _travel() {
    if (!this.stream || !this.ready) return; const my = (this._trip = (this._trip || 0) + 1);
    let v = this._veil; if (!v) { v = this._veil = document.createElement('div'); v.style.cssText = 'position:fixed;inset:0;z-index:6;background:#0c1220;pointer-events:none;opacity:0;transition:opacity .18s'; document.body.append(v); }
    v.style.opacity = 1; this.stream.t = 0; const t0 = performance.now(); await this._surround(6000, 48);
    await sleep(Math.max(0, 260 - (performance.now() - t0)));
    if (my === this._trip) { this.me.y = this.physics.ground(this.me.x, this.me.z, this.me.y + 0.4) ?? this.me.y; v.style.opacity = 0; }
  }
  async _warm() {
    this.rig.update(0.016, this._viewSubject()); this.camera.updateMatrixWorld();
    await this._settle();
    try { await this.perf.warm((k) => this.ui.setSplash(90 + k * 9, t('load.paint'))); } catch (e) { this._complain('compile', e); this.perf.gate.on = false; }
  }
  /** Still behind the splash: put up the house the player wakes in and the people around, so nothing pops up in front of him. */
  async _settle() {
    const b = this.mod.buildings, end = performance.now() + 5000, id = this.rig.place?.buildingId, h = id && b?.list?.find?.((x) => x.b?.id === id);
    this.rig.update(0.016, this._viewSubject()); this.camera.updateMatrixWorld();
    for (let i = 0; performance.now() < end; i++) {
      this._safe('buildings', (m) => { m.setFocus(this.rig.place, this.camera.position); m.update(0.016); m.runJobs?.(20); });
      this._updateRemote(0.016); this._safe('characters', (m) => m.update(0.016));
      if (i > 3 && (!h || !b.runJobs || (h.inner && h.furn?.length))) break;
      await breathe();
    }
  }
  /** Something in the scene cannot be drawn: find whose it is, hide only that for a while, keep the town on screen. */
  _healRender() {
    const draw = () => { try { this.mod.env.render(); return true; } catch { return false; } };
    this._badFrames = 0;
    for (const k of ['kharkiv3d', 'toponyms', 'props', 'holiday', 'board', 'creatures', 'characters', 'nature', 'landmarks', 'buildings', 'terrain']) {
      const g = this.mod[k]?.group; if (!g || !g.visible) continue;
      g.visible = false;
      if (draw()) { this._heals = (this._heals || 0) + 1; console.error(`[core] ${k} мешает рисовать, скрыт на время`); this._hidden = { group: g, until: performance.now() + Math.min(60000, 800 * 2 ** Math.min(6, this._heals)) }; return; }
      g.visible = true;
    }
    if (++this._envFails > 3) { this.mod.env = this.ctx.env = new FallbackEnv(this.ctx); this.scene.add(this.mod.env.group); }
  }
  /** A NaN once in, a damped value never recovers: put the player and the camera back on the last good spot. */
  _sane() {
    const me = this.me, ok = Number.isFinite(me.x + me.y + me.z + me.rot + me.vx + me.vz + me.ox + me.oy + me.oz);
    if (ok) { const g = this._good; g.x = me.x; g.y = me.y; g.z = me.z; } else {
      const g = this._good; console.error('[core] сбой координат, возвращаемся', { ...me, seat: null });
      me.x = g.x; me.y = g.y; me.z = g.z; me.vx = me.vz = me.ox = me.oy = me.oz = me.jump = 0; this.hop.reset(); if (!Number.isFinite(me.rot)) me.rot = 0; this.walk = null;
    }
    if (!this.rig.sane()) { console.error('[core] сбой камеры, ставим заново'); this.rig.reset(me.x, me.y, me.z, me.rot + Math.PI); }
  }
  /** Module call guarded: errors are logged; a module that keeps failing in update() is switched off. */
  _safe(name, fn) {
    const m = this.mod[name];
    if (!m || m.off) return undefined;
    try { return fn(m); } catch (e) { if (this._complain(name, e) > 200 && name !== 'env') { m.off = true; console.error(`[core] модуль ${name} отключён`); } return undefined; }
  }
  /** State that arrived before a module was ready. */
  _replayState() {
    for (const [id, st] of this.objects) this._applyObject(id, st);
    if (this.mod.props) { for (const ref of this._seatRefs().keys()) this._occupy(ref); for (const [id, b] of this.things) this._pickup(id, b); }
    for (const [id, st] of this.doorSt) this._safe('buildings', (m) => m.setDoor(id, this.doorAnim.get(id)?.v ?? (st.open ? 1 : 0)));
    if (this.home) this._applyHome();
    this._safe('props', (m) => m.setSales?.(this.signs));
    for (const id of this.bstates.keys()) this._applyBuilding(id);
    this._applyHoliday(); this._applyBoard();
    this._applyClock(); this._applyWeather();
    this._wireModules();
  }
  /** Optional extras some modules offer. */
  _syncRealZone() {
    const rz = this.realZone;
    if (!rz || !Array.isArray(rz.bounds)) return;
    const inReal = this.me.x >= rz.bounds[0] - 160;
    const mod = this.mod.kharkivReal;
    if (inReal) {
      if (!mod && !this._realLoading) {
        this._realLoading = true;
        this._load('kharkivReal', './kharkiv-real.js', 'KharkivReal1to1', null, true).then((inst) => {
          this._realLoading = false;
          if (!inst) return;
          inst.group.visible = true;
          inst.setClock?.(this._clockView(this.clock));
          inst.ensureLoaded?.().then(() => { inst.update?.(0); });
        });
      } else if (mod && !mod.group.visible) {
        mod.group.visible = true;
        mod.setClock?.(this._clockView(this.clock));
        mod.update?.(0);
      }
    } else if (mod && mod.group.visible && this.me.x < 1500) {
      mod.group.visible = false;
    }
  }
  _wireModules() {
    this._safe('holiday', (m) => { m.onSound = (k) => this.audio.play(k); }); // heard all over the town
    this._safe('env', (m) => { m.onThunder = (k) => this.audio.play('thunder', { x: this.rig.focus.x + (1 - k) * 14, z: this.rig.focus.z }); });
    this._safe('creatures', (m) => { m.onSound = (kind, id, pos) => { if (pos) this.audio.play(kind, pos); }; m.lookup = (id, v) => { const e = this.ents.get(id); return e ? v.copy(e.state.pos) : null; }; m.setBodies?.(this._people); });
    if (this.handBone === undefined) { this.handBone = null; import('./characters/rig.js').then((r) => { this.handBone = r.B?.handR ?? null; }).catch(() => {}); }
  }
  /** World position of someone's right hand, copied into v. */
  _handOf(id, v) {
    const e = this.ents.get(id); if (!e) return v.set(NaN, NaN, NaN);
    const a = this._safe('characters', (m) => m.get?.(id)?.actor), P = a?.anim?.p?.P, j = this.handBone === null ? NaN : this.handBone * 3;
    if (P && P[j + 1] > 0.05) return a.object.localToWorld(v.set(P[j], P[j + 1], P[j + 2]));
    const r = e.state.rot, q = e.state.pos; // stand-in: beside the hip
    return v.set(q.x - Math.cos(r) * 0.25, q.y + 0.65, q.z + Math.sin(r) * 0.25);
  }
  /** Residents walking a dog hold its leash (owner → dog comes from residents.json). */
  _leashes() {
    const c = this.mod.creatures; if (!c?.setLeash) return;
    if (!this._dogs) {
      const R = this.residentsData, pets = (R && !Array.isArray(R) && R.pets) || [];
      this._dogs = pets.filter((p) => p.species === 'dog').map((p) => ({ id: `a:${p.id}`, owner: `n:${p.owner}`, on: false }));
    }
    for (const d of this._dogs) {
      const on = this.ents.get(d.owner)?.prop === 'leash' && this.ents.has(d.id);
      if (on === d.on) continue;
      d.on = on; d.get ||= (v) => this._handOf(d.owner, v);
      this._safe('creatures', (m) => m.setLeash(d.id, on ? d.get : null));
    }
  }

  // ---- entities ----
  _hostOf(e) { return e.kind === 'pet' ? 'creatures' : e.kind === 'car' ? 'props' : 'characters'; }
  _host(e, fn) {
    this._safe(this._hostOf(e), (m) => {
      if (e.kind === 'car') { const v = m.vehicles || m; if (v.add && v.remove) fn(v); } else fn(m);
    });
  }
  addEntity(f) {
    if (!f?.id) return null;
    const pos = f.pos || f.position || [0, 0, 0], rot = f.rot ?? f.rotationY ?? 0;
    let e = this.ents.get(f.id);
    if (e) this._host(e, (m) => m.remove(e.id));
    const res = f.kind === 'npc' ? this.residents.get(plain(f.id)) : null;
    e = {
      id: f.id, kind: f.kind || 'npc', name: f.name || f.nickname || res?.name || '', job: f.job || res?.job || '', species: f.species,
      x: pos[0], y: pos[1], z: pos[2], rot, anim: f.anim || 'idle', emo: f.emo || 'neutral', flags: f.flags || 0, talk: Boolean(f.talk), prop: f.prop || null, lookAt: f.lookAt || null,
      full: { ...f, pos, rot, look: f.look || f.avatar || res?.look }, buf: new InterpBuffer(pos[0], pos[1], pos[2], rot), local: f.id === this.selfId, actT: 0, act: null,
      state: { pos: new THREE.Vector3(pos[0], pos[1], pos[2]), rot, anim: 'idle', emo: 'neutral', talk: false, prop: null, lookAt: null, umbrella: false },
    };
    e.buf.reset(this.net.synced ? this.net.serverNow() - 1000 : 0, pos[0], pos[1], pos[2], rot);
    this.ents.set(e.id, e);
    for (const [at, who] of this.inter.taken) if (who === e.id) { const n = at.lastIndexOf('#'); this._seatOf(e.id, this.inter.byId.get(at.slice(0, n)), Number(at.slice(n + 1))); break; }
    this._host(e, (m) => m.add(e.full));
    if (e.local) this._safe('characters', (m) => m.setLocal?.(e.id));
    this._label(e);
    return e;
  }
  removeEntity(id) {
    const e = this.ents.get(id);
    if (!e) return;
    this._host(e, (m) => m.remove(id));
    this.ents.delete(id); this.inter.freeOf(id);
    this.labels?.remove ? this.labels.remove(id) : this.labels?.set(id, null);
    if (this.observe === id) this.setCamera('follow');
  }
  _readdBodies(host) {
    for (const e of this.ents.values()) if (this._hostOf(e) === host) { this._host(e, (m) => m.add(e.full)); if (e.local) this._safe('characters', (m) => m.setLocal?.(e.id)); }
  }
  _label(e, extra) {
    if (!this.labels || e.kind === 'car') return;
    const npc = plain(e.id), quest = e.kind === 'npc' && (this.quests?.available || []).some((q) => plain(q.npc) === npc);
    e.quest = quest;
    try { this.labels.set(e.id, { name: e.local || e.plate ? e.name : '', job: e.job, quest: quest && Boolean(e.mark), self: e.local, kind: e.kind, mayor: Boolean(e.full.mayor), title: e.full.title || '', ...extra }); } catch (x) { this._complain('labels', x); }
  }
  labelPos(id, v) {
    if (this.transport?.below && !this.ents.has(id)) return null; // signs of the street
    if (id === 'home') { const b = this._homeB; return b && this.rig.place?.buildingId !== b.id ? v.set(b.x, this._homeTop, b.z) : null; }
    if (id.startsWith('house:')) { const d = this._plates.get(id); return d && !this.rig.place ? v.set(d.x + d.sin * 0.4, d.y + 2.75, d.z + d.cos * 0.4) : null; }
    if (id === 'wp:quest' || id === 'wp:way') { const a = this.beacons[id.slice(3)].at, me = this.me; if (!a) return null;
      const near = Math.hypot(a.x - me.x, a.z - me.z), b = me.building && this.inter.buildings.get(me.building);
      if (near < 2.5 || (b && Math.hypot(a.x - b.x, a.z - b.z) < 1.5)) return null; // already there: a target "house" means its centre
      return v.set(a.x, (a.y || 0) + 2.2, a.z); }
    const e = this.ents.get(id);
    if (!e || e.unseen) return null;
    const c = this._safe(this._hostOf(e), (m) => (e.kind === 'car' ? null : m.get?.(id)));
    if (c?.headPos) { const r = c.headPos(v); return r || v; }
    return v.set(e.state.pos.x, e.state.pos.y + (e.kind === 'pet' ? 0.7 : 1.75), e.state.pos.z);
  }

  // ---- protocol ----
  _bindNet() {
    const n = this.net, ui = this.ui, on = (t, f) => n.on(t, f);
    on('connection', ({ connected }) => ui.setConnected(connected));
    on('welcome', (m) => this._welcome(m));
    on('snap', (m) => this._snap(m));
    on('enter', (m) => { if (m.entity?.id !== this.selfId) this.addEntity(m.entity); });
    on('leave', (m) => { if (m.id !== this.selfId) this.removeEntity(m.id); });
    on('clock', (m) => { this.clock = { ...m, at: performance.now() }; this._applyClock(); });
    on('weather', (m) => { this.weather = m.weather || m; this._applyWeather(); });
    on('door', (m) => this._doorMsg(m.id, m));
    on('object', (m) => { const { type, id, ...st } = m; if (id.startsWith('q:')) return this._questThing(id, st); const cur = this.objects.get(id) || {}; const was = cur.on; Object.assign(cur, st); this.objects.set(id, cur); this._applyObject(id, cur); if ('on' in st && st.on !== was) this._soundAtObject(id, 'switch'); });
    on('bubble', (m) => this.bubble(m.id, m.text, m.sec, m.emo));
    on('outfit', (m) => { if (m.outfit?.top === 'swim') this._steamP ||= import('./steam.js').then((x) => { this.steam = new x.Steam(this); }, () => { this._steamP = null; }); const e = this.ents.get(m.id); if (e) { e.full.outfit = m.outfit; e.state.outfit = m.outfit; } });
    on('slot', (m) => this._slot(m));
    on('unslot', (m) => this._unslot(m));
    on('dialog', (m) => { ui.dialog(m); this.audio.play('open'); this._faceTo(this.ents.get(String(m.npc).startsWith('n:') ? m.npc : `n:${m.npc}`)); });
    on('home_owners', (m) => {
      if (!m.buildingId) return;
      const h = this.home || (this.home = {}); (h.owners ||= {})[m.buildingId] = m.names || []; for (const k of ['buildings', 'props']) if (this.mod[k]) this.mod[k]._ownersSig = '';
      this._safe('buildings', (b) => b.setOwners?.({ [m.buildingId]: m.names || [] })); this._safe('props', (q) => q.setHome?.({ owners: { [m.buildingId]: m.names || [] } }));
      this._housesUI(); ui.homeOwners(m);
    });
    // Nickname and looks come first: until the server is satisfied nothing reaches the world.
    on('create', (m) => { if (m.city) { this.cityMeta = m.city; this.ui.city = m.city; } if (m.cityId) { this.cityId = m.cityId; setActiveCity(this.cityId); this.ui.cityId = m.cityId; } this._setCreating(!(this.welcomed && (m.done || m.step === 'done'))); this._season().then(() => { ui.create(m); ui.hideSplash(); }); }); // a newcomer signs his door while the town is being built behind
    on('lang', (m) => { if (m.lang) this.net.setLang(m.lang); });
    on('holiday', (m) => { this.holiday = m; if (m.secondsToMidnight > 0 && !this._midnight()) this._newYear = performance.now() + m.secondsToMidnight * 1000; this._applyHoliday(); this._applyClock(); this._applyWeather(); ui.holiday(m); });
    on('board', (m) => { this.board = m; this._applyBoard(); ui.board(m); });
    on('building_state', (m) => this._buildingState(m));
    on('mayor', (m) => ui.mayor(m));
    on('application', (m) => { ui.application(m); if (m.status) this.audio.play(m.status === 'rejected' ? 'error' : 'success'); });
    on('card', (m) => ui.card(m));
    on('house', (m) => ui.house(m));
    on('quests', (m) => { this.quests = m; ui.quests(m); this._retarget(); for (const e of this.ents.values()) if (e.kind === 'npc') this._label(e); });
    on('event', (m) => this._news(m.event || m));
    on('event_end', (m) => ui.eventEnd(m.id));
    on('shop', (m) => { ui.shop(m); this.audio.play('open'); });
    on('inventory', (m) => { if (this.self && m.money > (this.self.money ?? Infinity)) this.audio.play('coin'); Object.assign(this.self, { money: m.money ?? this.self.money, xp: m.xp ?? this.self.xp, level: m.level ?? this.self.level, rep: m.rep ?? this.self.rep, items: m.items ?? this.self.items }); ui.inventory(m); if (m.money != null) ui.setMoney(m.money); });
    on('correct', (m) => this._correct(m.pos, m.rot));
    on('vitals', (m) => { this.vitals = m; ui.setVitals(m); if (m.health > 0) this.dead = false; });
    on('home', (m) => { this.home = m; this._applyHome(); });
    on('campaign', (m) => { if (this.campaign && m.day > this.campaign.day) this.audio.play('success'); this.campaign = m; ui.campaign(m); this._retarget(); });
    on('need', (m) => { ui.need(m); if (m.level > 2) this.tg.haptic('warning'); });
    // Nobody was here for a quarter of an hour: the server has put the person to bed. Only a tap connects again.
    on('away', (m) => { this.net.disconnect(); this.net.queue = []; this.away = true; this.walk = null; ui.setConnected(true); ui.away(m.text, () => { this.away = false; this.net.connect(); }); });
    for (const t of ['pointerdown', 'keydown', 'wheel', 'touchstart']) addEventListener(t, () => this._active(), { capture: true, passive: true });
    on('death', (m) => { this.dead = true; this.me.anim = 'sleep'; this.walk = null; this.audio.play('death'); this.tg.haptic('error'); ui.death(m); });
    on('invite', (m) => { ui.invite(m); this.audio.play('knock'); this.tg.haptic('warning'); });
    on('toast', (m) => { if (!m.text) return; ui.toast(m.text, m.kind); if (m.kind === 'error' || m.kind === 'warn') this.audio.play('error'); else if (m.kind === 'success') { this.audio.play('success'); this.tg.haptic('success'); } });
    on('online_count', (m) => ui.setOnline(m.online?.total ?? m.count ?? m.online ?? 1));
    on('chat_message', (m) => { if (!m.message) return; ui.chat(m.message); this.bubble(pid(m.message.senderId), m.message.text, 6); if (pid(m.message.senderId) !== this.selfId) this.audio.play('chat'); });
    on('dm_message', (m) => { if (!m.message) return; ui.dm(m.message); if (pid(m.message.senderId) !== this.selfId) { this.audio.play('chat'); this.tg.haptic('light'); } });
    on('player_emote', (m) => { const id = pid(m.id ?? m.playerId); if (id !== this.selfId) { this._emote(id, m.emote); this.audio.play('emote', this.ents.get(id)); } });
    on('player_updated', (m) => {
      const p = m.player; if (!p) return;
      const id = pid(p.id ?? p.telegramId), e = this.ents.get(id);
      if (id === this.selfId) { Object.assign(this.self, p); ui.setSelf(this.self); }
      if (!e) return;
      e.name = p.nickname || p.name || e.name; e.full.name = e.name; e.full.look = p.look || p.avatar || e.full.look; if (p.outfit) e.full.outfit = p.outfit; if (p.mayor !== undefined) e.full.mayor = p.mayor; if (p.title !== undefined) e.full.title = p.title;
      e.full.pos = [e.x, e.y, e.z]; e.full.rot = e.rot;
      this._host(e, (c) => { c.remove(id); c.add(e.full); if (e.local) c.setLocal?.(id); });
      this._label(e);
    });
    on('progress_update', (m) => { for (const k of ['xp', 'level', 'money', 'rep']) if (m[k] != null) { if (k === 'level' && m.level > (this.self.level || 0)) { this.audio.play('success'); this.tg.haptic('success'); } this.self[k] = m[k]; } ui.setSelf(this.self); if (m.money != null) ui.setMoney(m.money); if (m.toast) ui.toast(m.toast); });
    on('family_update', (m) => { if (this.self) this.self.family = m.family; ui.family(m.family); if (m.toast) ui.toast(m.toast); });
    on('family_invite_received', (m) => { ui.familyInvite(m); this.audio.play('chat'); });
    // Our own timed action: play it now instead of waiting for the next snapshot.
    on('act', (m) => { const me = this.me, e = this.ents.get(this.selfId); me.srvAnim = null; me.act = m.sec > 0 || m.loop ? m.anim : null; me.actEnd = m.loop ? Infinity : performance.now() + m.sec * 1000; if (e) e.prop = m.prop || null; ui.action(m); this._actSound(m.anim); });
    on('wardrobe', (m) => { if (this._uiHas('wardrobe')) ui.wardrobe(m); else ui.openCustomizer(this.self.look || this.self.avatar, this.buildPreview()); });
    on('estate_sign', (m) => { if (m.sign) this.signs[m.id] = m.sign; else delete this.signs[m.id]; this._safe('props', (p) => p.setSale?.(m.id, m.sign, m.building)); ui.estateSign(m); });
    on('arrival', (m) => this._arrive(m));
    // Everything the town hall, shops, banks and jobs send goes to the screen method of the same name (city_log → ui.cityLog).
    for (const t of ['job', 'city', 'city_my', 'city_log', 'city_apps', 'estate', 'estate_card', 'estate_deals', 'bank', 'biz', 'biz_shop', 'goods', 'goods_mine', 'fun', 'svc', 'svc_fines', 'money_page', 'friends', 'friend_request', 'gift_ok', 'gift_in', 'home_invite', 'crew', 'living', 'biz_map', 'rename', 'online_list', 'replaced', 'stars_ok']) { const f = t.replace(/_(.)/g, (_, c) => c.toUpperCase()); on(t, (m) => ui[f](m)); }
    for (const t of ['chest', 'cook']) on(t, (m) => { ui[t](m); this.audio.play('open'); });
    on('dialog_end', () => ui.closeDialog());
    // Own homes: plans, finishes, furniture. js/builder/ is loaded with the first message.
    on('home_build', (m) => { (this._homesP ||= import('./builder/index.js').then((x) => (this.homes = new x.Homes(this)))).then((o) => o.msg(m), (e) => this._complain('homes', e)); });
    on('respawned', (m) => { this.dead = false; this._correct(m.pos, m.rot); this.rig.snap(this.me.x, this.me.y, this.me.z, { intro: true }); ui.respawned(m); });
    on('dev_state', (m) => { this.devState = m; });
    on('keys', (m) => { this.keys = m.keys || []; this.guests = m.guest || []; });
  }

  _welcome(m) {
    if (m.city) { this.cityMeta = m.city; this.ui.city = m.city; document.title = cityName(m.city); }
    if (m.cityId) { this.cityId = m.cityId; setActiveCity(this.cityId); this.ui.cityId = m.cityId; }
    if (m.realZone) { this.realZone = m.realZone; this.physics?.setRealZone?.(m.realZone); this.ui.realZone = m.realZone; }
    const s = m.self || {}; if (Number.isFinite(m.wall)) signalClock.now = () => (this.net.synced ? (this.net.serverNow() + m.wall) / 1000 : Date.now() / 1000); // the town's clock, not the phone's
    if (this.creating) this._setCreating(false);
    this.ui.back?.();
    this.self = { ...this.self, ...s };
    this.selfId = pid(s.id ?? s.telegramId ?? this.self.telegramId);
    for (const id of [...this.ents.keys()]) this.removeEntity(id);
    this.inter.clearSlots();
    this.objects.clear();
    for (const id of [...this.doorSt.keys()]) if (!m.doors?.[id]) this._doorMsg(id, { open: 0, locked: false }, true);
    for (const id in m.doors || {}) this._doorMsg(id, m.doors[id], true);
    for (const id of [...this.things.keys()]) this._questThing(id, { gone: true });
    for (const id in m.objects || {}) if (id.startsWith('q:')) this._questThing(id, m.objects[id]); else { this.objects.set(id, { ...m.objects[id] }); this._applyObject(id, this.objects.get(id)); }
    for (const e of m.entities || []) if (e.id !== this.selfId) this.addEntity(e);
    const mine = (m.entities || []).find((e) => e.id === this.selfId) || {}, pos = s.pos || s.position || mine.pos || [this.me.x, this.me.y, this.me.z];
    const far = Math.hypot(pos[0] - this.me.x, pos[2] - this.me.z) > 12;
    Object.assign(this.me, { x: pos[0], y: pos[1], z: pos[2], rot: s.rot ?? s.rotationY ?? mine.rot ?? 0, seat: null, anim: 'idle', vx: 0, vz: 0, ox: 0, oy: 0, oz: 0 });
    this.walk = null; this.pendingStand = 0;
    this.addEntity({ ...mine, id: this.selfId, kind: 'player', name: s.name || s.nickname || this.self.nickname, mayor: s.mayor ?? mine.mayor, title: s.title ?? mine.title, look: s.look || s.avatar || mine.look, outfit: s.outfit || mine.outfit, pos, rot: this.me.rot, anim: 'idle' });
    for (const q of m.slots || []) this._slot(q);
    for (const ref of this._seatRefs().keys()) this._occupy(ref);
    if (s.slot) this._slot({ who: this.selfId, ...(Array.isArray(s.slot) ? { interactId: s.slot[0], slot: s.slot[1] } : s.slot) });
    else this.ui.setSitting(false);
    if (!this.welcomed || far) this.rig.snap(this.me.x, this.me.y, this.me.z, { yaw: this.welcomed ? null : this.me.rot + Math.PI, intro: !this.welcomed });
    this.welcomed = true;
    if (m.holiday) this.holiday = m.holiday; else this._holidayByDate();
    if (m.clock) this.net.emit('clock', { ...m.clock, type: 'clock' });
    if (m.weather) this.net.emit('weather', m.weather);
    const ui = this.ui;
    ui.setSelf(this.self);
    if (this.self.money != null) ui.setMoney(this.self.money);
    if (s.items) ui.inventory({ money: s.money, xp: s.xp, level: s.level, rep: s.rep, items: s.items });
    const bs = m.buildingStates || m.building_states || m.buildings;
    if (bs) for (const q of Array.isArray(bs) ? bs : Object.entries(bs).map(([id, v]) => (typeof v === 'string' ? { id, state: v } : { id, ...v }))) if (q?.state) this._buildingState(q);
    if (m.signs) { this.signs = { ...m.signs }; this._safe('props', (p) => p.setSales?.(this.signs)); }
    this.keys = m.keys || []; this.guests = m.guest || []; this.hours = m.hours || null; // what the doors ask (access.js)
    if (m.home) this.net.emit('home', m.home);
    for (const k of ['holiday', 'board', 'mayor']) if (m[k] && typeof m[k] === 'object') this.net.emit(k, { type: k, ...m[k] });
    if (m.vitals) this.net.emit('vitals', m.vitals);
    if (m.quests) this.net.emit('quests', m.quests);
    if (m.campaign) this.net.emit('campaign', m.campaign);
    for (const e of m.events || []) this._news(e);
    ui.resetChat(m.recentChat || []);
    if (m.online != null) ui.setOnline(m.online?.total ?? m.online);
    ui.map(this.stream ? this.stream.map() : this.world, () => this.mapEntities());
    this._housesUI();
  }

  _snap(m) {
    for (const r of m.e || []) {
      const e = this.ents.get(r[0]);
      if (!e) continue;
      const flags = r[7] | 0;
      if (e.local) {
        // Only what the server decides for us: actions and mood. Position stays predicted.
        this.me.srvAnim = LOCO.has(r[5]) ? null : r[5];
        this.me.emo = r[6] || 'neutral'; e.prop = r[8] || null; e.flags = flags; e.lookAt = r[9] || null;
        continue;
      }
      e.buf.push(m.t, r[1], r[2], r[3], r[4], LOCO.has(r[5]) ? r[5] !== 'idle' : e.kind === 'car' ? undefined : false); if (LOCO.has(r[5]) && r[5] !== 'idle') e.gait = r[5];
      e.anim = r[5] || 'idle'; e.emo = r[6] || 'neutral'; e.flags = flags; e.prop = r[8] || null; e.lookAt = r[9] || null;
    }
  }

  /** While the New Year tree stands it is winter with snow, whatever the game calendar says. */
  _loadSeasonPref() {
    try {
      const v = localStorage.getItem('town.season');
      return ['auto', 'spring', 'summer', 'autumn', 'winter'].includes(v) ? v : 'auto';
    } catch { return 'auto'; }
  }
  setSeasonPref(mode) {
    const next = ['auto', 'spring', 'summer', 'autumn', 'winter'].includes(mode) ? mode : 'auto';
    this.seasonPref = next;
    try { localStorage.setItem('town.season', next); } catch { /* private mode */ }
    if (this.dev && this.net.connected) {
      this.net.send('dev', next === 'auto' ? { cmd: 'real' } : { cmd: 'season', season: next, value: next });
    }
    this._applyClock();
    this._applyWeather();
    this._safe('env', (m) => m.snapWeather?.());
    return this.seasonPref;
  }
  /** While the New Year tree stands it is winter with snow, whatever the game calendar says (unless player overrides season). */
  _winter() {
    if (this.seasonPref && this.seasonPref !== 'auto') return this.seasonPref === 'winter';
    return Boolean(this.holiday?.active);
  }
  _clockView(c) {
    if (!c) return c;
    let out = c;
    if (c.realClock && c.realHour != null) {
      const elapsed = c.at ? Math.max(0, (performance.now() - c.at) / 1000) : 0;
      out = {
        ...c,
        gameHour: c.hour,
        gameHourSeconds: c.hourSeconds,
        hour: (c.realHour + elapsed / 3600) % 24,
        hourSeconds: 3600,
      };
    }
    if (this.seasonPref && this.seasonPref !== 'auto') return { ...out, season: this.seasonPref };
    return this._winter() && out.season !== 'winter' ? { ...out, season: 'winter' } : out;
  }
  _weatherView(w) {
    if (!w) return w;
    if (this._winter()) {
      const kind = w.kind === 'rain' || w.kind === 'storm' ? 'snow' : w.kind;
      return { ...w, kind, wet: 0, snow: Math.max(0.85, w.snow || 0), temp: Math.min(-3, w.temp ?? -3) };
    }
    if (this.seasonPref && this.seasonPref !== 'auto') {
      const temps = { spring: 13, summer: 24, autumn: 11 };
      const kind = w.kind === 'snow' ? 'sunny' : w.kind;
      const temp = (w.temp ?? 15) < 2 ? temps[this.seasonPref] : w.temp;
      return { ...w, kind, snow: 0, temp };
    }
    return w;
  }
  /** The only two places where season, hour and weather leave for the scene AND the screen: they cannot disagree. */
  _applyClock() {
    const c = this._clockView(this.clock); if (!c) return;
    for (const k in this.mod) this._safe(k, (m) => m.setClock?.(c));
    this.ui.setClock(c);
    for (const [id, b] of this.built) if (b.kind === 'snowman') this._safe('props', (m) => m.setState(id, { hidden: c.season !== 'winter' }));
  }
  _applyWeather() {
    const w = this._weatherView(this.weather); if (!w) return;
    for (const k in this.mod) this._safe(k, (m) => m.setWeather?.(w));
    this.ui.setWeather(w);
  }
  /** A server that does not announce the holiday yet: go by the calendar, 20 December to 14 January. */
  _holidayByDate() {
    if (this.holiday) return;
    const d = new Date(), md = (d.getMonth() + 1) * 100 + d.getDate(), active = md >= 1220 || md <= 114, year = d.getFullYear() + (d.getMonth() === 11 ? 1 : 0);
    this.holiday = { active, kind: 'newyear', year, secondsToMidnight: Math.max(0, Math.round((new Date(year, 0, 1) - d) / 1000)), local: true };
  }
  _uiHas(k) { return typeof this.uiReal?.[k] === 'function'; }
  _actSound(anim) { const s = { drink: 'drink', eat: 'eat', wash: 'water', water: 'water', cook: 'cook', hammer: 'hammer', repair: 'hammer', saw: 'hammer', knock: 'knock' }[anim]; if (s) this.audio.play(s); }

  /** A thing of our quest lying in the world: usable, with a light of its own. */
  _questThing(id, st) {
    if (!this.inter.setDynamic(id, st, [plain(this.selfId), this.self.telegramId])) return;
    this._safe('props', (m) => m.setState?.(id, st));
    const o = this.inter.byId.get(id); let b = this.things.get(id);
    if (!o) { if (b) { this.scene.remove(b.group); this.things.delete(id); this._safe('props', (m) => m.removeTrace?.(id)); } return; }
    if (!b) { b = new Beacon('#ffe08a'); b.group.scale.set(0.45, 0.5, 0.45); this.scene.add(b.group); this.things.set(id, b); }
    b.st = st; b.set(o); this._pickup(id, b);
  }
  /** The thing to pick up, drawn as itself inside the glow. */
  _pickup(id, b) {
    const s = b.st; if (!s) return;
    this._safe('props', (m) => m.trace?.(s.trace || (s.dyn === 'pickup' && (s.model || s.item || s.icon || 'parcel')), s.x, s.y, s.z, s.rotY || 0, id));
  }

  _doorMsg(id, m, instant) {
    const st = { open: Boolean(Number(m.open)), locked: Boolean(m.locked) }, was = this.doorSt.get(id);
    this.doorSt.set(id, st);
    let a = this.doorAnim.get(id);
    if (!a) this.doorAnim.set(id, (a = { v: 0, to: 0, live: false }));
    const changed = (was?.open || false) !== st.open;
    a.to = st.open ? 1 : 0;
    if (instant) { a.v = a.to; a.live = false; this._setDoor(id, a.v); } else if (a.v !== a.to) a.live = true;
    if (changed && !instant) { const d = this.inter.doors.get(id); if (d && Math.abs(d.x - this.me.x) + Math.abs(d.z - this.me.z) < 30) this.audio.play(st.open ? 'door_open' : 'door_close', d); }
  }
  _setDoor(id, v) { this.physics.setDoor(id, v); this._safe('buildings', (m) => m.setDoor(id, v)); }
  _tickDoors(dt) {
    for (const [id, a] of this.doorAnim) {
      if (!a.live) continue;
      a.v = a.to > a.v ? Math.min(a.to, a.v + dt / DOOR_TIME) : Math.max(a.to, a.v - dt / DOOR_TIME);
      if (a.v === a.to) a.live = false;
      this._setDoor(id, a.v);
    }
    const entry = this.doorEntry;
    if (entry) {
      const goal = entry.update(performance.now(), this.doorSt.get(entry.id), this.doorAnim.get(entry.id)?.v || 0, this.me, this.physics);
      if (!entry.active) this.doorEntry = null;
      if (goal) this.walkTo(goal, false, null);
    }
  }

  _applyObject(id, st) {
    if (/^(build|plant):/.test(id)) return this._built(id, st);
    if (this.inter.rooms.has(id)) { if ('on' in st) this._safe('buildings', (m) => m.setLight(id, Boolean(st.on))); return; }
    this._safe('buildings', (m) => (m.setObject ? m.setObject(id, st) : m.furniture?.setObject?.(id, st)));
    this._safe('props', (m) => m.setState?.(id, st));
  }
  /** What players made together: snowmen, benches, birdhouses, flower beds (stage 1..stages) and young trees. */
  _built(id, st) {
    if (!this.mod.props || !Number.isFinite(st.x + st.z)) return;
    const done = !st.stages || (st.stage || 0) >= st.stages, kind = st.gone || (!st.build && !st.plant) ? null : st.plant ? 'sapling' : done || st.stage > 1 ? st.build : 'plank_pile';
    const old = this.built.get(id), sig = `${kind}|${done}|${st.x}|${st.z}`;
    if (old?.sig === sig) { if (old.setWet) old.setWet(st.watered); return; }
    if (old) { if (old.group) this.scene.remove(old.group); else this._safe('props', (m) => m.removeChunk(`built:${id}`)); this.built.delete(id); }
    if (!kind) return;
    const y = st.y || terrainHeight(this.world, st.x, st.z), b = kind === 'sapling' ? new Sapling(st, y) : { kind };
    b.sig = sig; b.kind = kind; this.built.set(id, b);
    if (b.group) { this.scene.add(b.group); return; }
    this._safe('props', (m) => {
      m.addChunk(`built:${id}`, { props: [{ id, kind, x: st.x, y, z: st.z, rotY: st.rotY || 0, scale: kind === 'plank_pile' ? 0.6 : 1 }], hills: this.world.hills });
      m.setState(id, { broken: !done && kind === 'bench', hidden: kind === 'snowman' && this._clockView(this.clock)?.season !== 'winter' });
    });
  }
  _soundAtObject(id, snd) {
    const it = this.inter.byId.get(id) || this.inter.items.find((i) => i.ref === id || i.ref === `${id}`);
    if (it && Math.hypot(it.x - this.me.x, it.z - this.me.z) < 14) this.audio.play(snd, it);
  }

  /** The wardrobe opens on clothes for today's season, but the clock comes only with the welcome: ask for it once. */
  _season() {
    return (this._seasonP ||= Promise.race([sleep(1500), fetch('/api/health').then((r) => r.json()).then((h) => {
      if (this.clock || !h.clock) return;
      this._holidayByDate(); this.net.emit('clock', { ...h.clock, type: 'clock' });
    })]).catch(() => {}));
  }
  _setCreating(on) {
    if (on) this._calm?.();
    this.creating = on; this.walk = null;
    if (this.controls) { this.controls.release(); this.controls.enabled = !on; }
    this.controls?.setJoystick(0, 0);
  }
  // ---- first evening in town: a few still views with a line of text, then our own bed ----
  _arrive(m) {
    if (m.pos) this._correct(m.pos, m.rot);
    if (m.first && m.scene?.length) { this._arrivalMsg = m; this._playArrival(); }
  }
  _playArrival() {
    const m = this._arrivalMsg; if (!m || !this.ready || this.arrival) return;
    this._arrivalMsg = null;
    this.arrival = new Arrival(this, m.scene, () => {
      this.arrival = null; if (this.controls) this.controls.enabled = !this.creating;
      this.rig.snap(this.me.x, this.me.y, this.me.z, { yaw: this.me.rot + Math.PI });
    });
    this.walk = null; this.controls.release(); this.controls.enabled = false;
  }
  // ---- town hall: notice board, New Year, houses that are not there yet ----
  _applyHoliday() {
    const h = this.holiday; if (!h) return;
    this._safe('holiday', (m) => { const f = m.setState || m.setHoliday || m.set; if (f) f.call(m, h); else if (m.group) m.group.visible = Boolean(h.active); });
    // The tree stands where the fountain is.
    this._safe('landmarks', (m) => m.setHoliday?.(Boolean(h.active)));
    const f = ((this.quarter || this.world).props || []).filter((p) => /^fountain/.test(p.kind)).sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z))[0];
    if (f) this.inter.hideRef(f.id, Boolean(h.active));
    if (f && this.mod.holiday) this._safe('props', (m) => m.setState?.(f.id, { hidden: Boolean(h.active) }));
    // The camera keeps out of the crowns (sizes: holiday/foliage.js BOT, TOP, crownR).
    this.rig.trees = h.active ? [f && { x: f.x, y: f.y || 0, z: f.z, scale: 1 }, h.tree].filter(Boolean).map((t) => { const k = +t.scale || 1, y = +t.y || 0; return { x: +t.x, z: +t.z, y0: y + 1.12 * k, y1: y + 10.42 * k, r: 3.1 * k, trunk: 0.5 * k }; }) : [];
  }
  _applyBoard() { const b = this.board; if (b) this._safe('board', (m) => (m.setBoard || m.setText || m.set)?.call(m, b)); }
  _buildingState(m) {
    if (!this.inter.buildings.has(m.id)) { if (this.stream) { this.bstates.set(m.id, { ...m }); this._safe('buildings', (b) => b.setBuildingState?.(m.id, m.state, m.progress ?? (m.state === 'built' ? 1 : 0), m.style)); } return; }
    this.bstates.set(m.id, { ...m });
    this._applyBuilding(m.id); if (this.welcomed) { this._housesUI(); this.ui.buildingState(m); }
  }
  _applyBuilding(id) {
    const s = this.bstates.get(id), on = s.present ?? (s.state === 'built' || s.state === 'demolition'), was = !this.inter.absent.has(id);
    if (on !== was) {
      if (on) this.inter.absent.delete(id); else this.inter.absent.add(id);
      try { this.physics.setBuilding?.(id, on); } catch (e) { this._complain('physics', e); }
      this.rig.setAbsent(id, !on); this.walk = null;
    }
    this._safe('props', (p) => p.setBuildingPresent?.(id, on));
    this._safe('buildings', (b) => b.setBuildingState?.(id, s.state, s.progress ?? (s.state === 'built' ? 1 : 0), s.style));
    this._safe('board', (b) => b.setBuildingState?.(s));
    // A plot has a peg to apply at, a site has a place to lend a hand.
    const q = s.spot && !(s.state === 'built' && s.paint == null) ? s.spot : null, work = q && s.state !== 'plot';
    this.inter.plotOf ||= (b) => this.ui.plotOf?.(b, this.signs); // whose plot it is
    this.inter.setDynamic(`site/${id}`, q ? { kind: 'site', x: q.x, y: this.stream ? terrainHeight(this.world, q.x, q.z) : 0, z: q.z, rotY: q.rotY, label: work ? t('app.siteHelp') : t('app.siteFree'), hint: work ? [s.label, s.hours ? t('app.siteLeft', { h: s.hours }) : ''].filter(Boolean).join(', ') : t('app.siteApply') } : { gone: true });
    if (q) this.objects.set(`site/${id}`, { work: Boolean(work) }); else this.objects.delete(`site/${id}`);
  }
  _applyHome() {
    const b = this.inter.buildings.get(this.home.buildingId);
    this._homeB = b || null;
    if (b) { const L = b.levels?.[b.levels.length - 1]; this._homeTop = (L ? L.y + (L.h || 3) : 6) + 3.4; }
    try { this.labels?.set('home', b ? { name: t('hud.myHome'), own: true, house: true } : null); } catch (e) { this._complain('labels', e); }
    const names = {};
    for (const [id, l] of Object.entries(this.home.owners || {})) { const n = this.inter.ownerNames(id); if (n.length) names[id] = n; }
    // Door plates and mailboxes are redrawn only when a name really changed, not with every message about the home.
    const sig = JSON.stringify([names, this.home.buildingId]);
    for (const k of ['buildings', 'props']) { const m = this.mod[k]; if (!m || m._ownersSig === sig) continue; m._ownersSig = sig; this._safe(k, () => (k === 'buildings' && m.setOwners ? m.setOwners(names) : m.setHome?.(this.home))); }
    this._housesUI();
  }
  _housesUI() {
    // Every front door says whose house it is.
    for (const d of this.inter.doors.values()) this._plate(d);
    const list = (this.stream ? [...this.stream.known.values()] : this.world.buildings || []).map((b) => ({ id: b.id, name: b.name, address: b.address, number: b.number, kind: b.kind, access: b.access, x: b.x, z: b.z, comfort: b.comfort, playerHome: Boolean(b.playerHome), owners: this.inter.ownerNames(b.id) }));
    this.ui.houses(list, this.home?.buildingId || null);
  }
  _plate(d) {
    if (d.d.kind !== 'entry') return; this._plates ||= new Map(); const flats = d.b.access === 'flats', id = flats ? `house:${d.id}` : `house:${d.building}`;
    if (this.inter.absent.has(d.building)) { this._plates.delete(id); this.labels?.set(id, null); return; }
    const names = flats ? [] : this.inter.ownerNames(d.building), nr = flats && /~e(\d+)/.exec(d.id), no = flats && +(this.home?.unit || '').split('/')[1], own = this.home?.buildingId === d.building && (!flats || Boolean(nr && no) && Math.ceil(no / (d.b.type === 'A' ? 1 : 2) / d.b.floors) === +nr[1]), shop = flats && !nr && this.inter.placeTitle(d, { zone: 'shop' });
    this._plates.set(id, d);
    try { this.labels?.set(id, { name: own ? t('hud.myHome') : shop || (flats ? `${d.b.address}${nr && d.b.entrances > 1 ? `, ${t('app.entrance', { n: nr[1] })}` : ''}` : d.b.access === 'public' ? d.b.name : d.b.governorHome ? t('app.govResidence') : names.length ? names.join(', ') : t('app.freeHouse')), house: true }); } catch (e) { this._complain('labels', e); }
  }
  /** A piece of the big city can be walked now: give its houses and doors the state the server has told so far. */
  _partIn(P) {
    this._refs = null;
    for (const b of P.buildings) {
      if (b.initial && b.initial !== 'built' && !this.bstates.has(b.id)) this.bstates.set(b.id, { id: b.id, state: b.initial, progress: 0 });
      if (this.inter.absent.has(b.id)) { this.physics.setBuilding?.(b.id, false); this.rig.setAbsent(b.id, true); } else if (b.initial === 'plot') this.physics.setBuilding?.(b.id, true);
      if (this.bstates.has(b.id)) this._applyBuilding(b.id);
      for (const d of b.doors || []) { const a = this.doorAnim.get(d.id), o = this.inter.doors.get(d.id); if (a?.v) this.physics.setDoor(d.id, a.v); if (o) this._plate(o); }
    }
    for (const o of P.interact || []) if (o.ref) this._occupy(o.ref);
    if (this.home && P.buildings.some((b) => b.id === this.home.buildingId)) this._applyHome();
    if (this.restLoaded) this._applyBoard();
  }
  _storeyIn(P) {
    this._refs = null; for (const d of P.doors || []) { const a = this.doorAnim.get(d.id), o = this.inter.doors.get(d.id); if (a?.v) this.physics.setDoor(d.id, a.v); if (o) this._plate(o); }
    for (const o of P.interact || []) if (o.ref) this._occupy(o.ref);
  }
  _partOut(P) {
    this._refs = null;
    for (const b of P.buildings) { for (const d of b.doors || []) for (const id of [`house:${d.id}`, `house:${b.id}`]) if (this._plates?.delete(id)) this.labels?.set(id, null); if (this._homeB === b) { this._homeB = null; this.labels?.set('home', null); } }
  }

  /** Outdoor furniture that moves with its riders: props count seats per object, the server per interact point. */
  _seatRefs() {
    if (this._refs) return this._refs;
    const props = new Set((this.world.props || []).map((p) => p.id)); this._refs = new Map(); this._seatBase = new Map();
    for (const o of this.inter.items) if (o.ref && o.slots.length && props.has(o.ref)) {
      const l = this._refs.get(o.ref) || []; if (!l.length) this._refs.set(o.ref, l);
      this._seatBase.set(o.id, l.reduce((n, q) => n + q.slots.length, 0)); l.push(o);
    }
    return this._refs;
  }
  _occupy(ref) {
    const l = this._seatRefs().get(ref); if (!l) return;
    const slots = [];
    for (const o of l) for (let i = 0; i < o.slots.length; i++) if (this.inter.taken.has(`${o.id}#${i}`)) slots.push(this._seatBase.get(o.id) + i);
    this._safe('props', (m) => m.setState?.(ref, { slots, occupied: slots.length }));
  }
  _seatOf(who, it, slot) {
    const e = this.ents.get(who) || (who === this.selfId ? this.me : null), old = e?.ride;
    if (e) e.ride = it?.ref && this._seatRefs().has(it.ref) ? { ref: it.ref, slot: this._seatBase.get(it.id) + slot } : null;
    if (old && old.ref !== e.ride?.ref) this._occupy(old.ref);
    if (it?.ref) this._occupy(it.ref);
  }
  /** Swings, carousels and seesaws carry the drawn body along; the logical position stays put. */
  _rideAlong(e, s) {
    s.pitch = s.roll = 0;
    if (!e.ride) return;
    const o = this._ride || (this._ride = {}), r = this._safe('props', (m) => m.seatOffset?.(e.ride.ref, e.ride.slot, s.pos, o));
    if (!r) return;
    s.pos.x += r.dx || 0; s.pos.y += r.dy || 0; s.pos.z += r.dz || 0; s.rot += r.yaw || 0; s.pitch = r.pitch || 0; s.roll = r.roll || 0;
  }
  _slot(m) {
    this.inter.setSlot(m.interactId, m.slot, m.who);
    const it = this.inter.byId.get(m.interactId), sl = it?.slots[m.slot];
    this._seatOf(m.who, it, m.slot);
    if (m.who !== this.selfId) return;
    const pos = m.pos || (sl ? [sl.x, sl.y, sl.z] : [this.me.x, this.me.y, this.me.z]), me = this.me, pose = m.pose || sl?.pose || 'sit';
    me.seat = { id: m.interactId, slot: m.slot, pose, it }; me.vx = me.vz = 0; me.moving = false; this.walk = null; this.pendingStand = 0;
    this._shift(pos[0], pos[1], pos[2]);
    me.rot = m.rot ?? sl?.rotY ?? me.rot;
    me.srvAnim = null;
    this.ui.setSitting(true); this.audio.play('sit'); this.tg.haptic('light');
  }
  _unslot(m) {
    this.inter.freeOf(m.who); this._seatOf(m.who, null);
    if (m.who !== this.selfId || !this.me.seat) return;
    this._leaveSeat(m.pos, m.rot);
  }
  _leaveSeat(pos, rot) {
    const me = this.me, seat = me.seat;
    this._seatOf(this.selfId, null);
    me.seat = null; me.srvAnim = null; this.pendingStand = 0;
    if (!pos && seat?.it) { const s = seat.it.slots[seat.slot]; pos = [s?.ax ?? seat.it.x, seat.it.y, s?.az ?? seat.it.z]; }
    if (pos) this._shift(pos[0], pos[1], pos[2]);
    if (rot != null) me.rot = rot;
    this.ui.setSitting(false);
  }
  /** Logical position jumps, the drawn body glides after it. */
  _shift(x, y, z) {
    const me = this.me, d = Math.hypot(me.x + me.ox - x, me.z + me.oz - z);
    if (d < 5) { me.ox += me.x - x; me.oy += me.y - y; me.oz += me.z - z; } else { me.ox = me.oy = me.oz = 0; if (this.rig.mode === 'follow') { if (d > 45) this.rig.snap(x, y, z); else this.rig.settle = 0; } }
    me.x = x; me.y = y; me.z = z; this.hop.reset(); this._trail = [x, y, z]; this.sentX = x; this.sentZ = z;
    if (this.stream && d > 5 && !this.stream.ready(x, z, 30)) this._travel();
  }
  _correct(pos, rot) {
    if (!pos || !pos.every(Number.isFinite)) return;
    const d = Math.hypot(pos[0] - this.me.x, pos[2] - this.me.z);
    if (d > 0.02 || Math.abs(pos[1] - this.me.y) > 0.3) { this.corrections = (this.corrections || 0) + 1; this._shift(pos[0], pos[1], pos[2]); }
    if (d > 3) { this.walk = null; if (rot != null) this.me.rot = rot; if (this.me.seat) { this.me.seat = null; this.ui.setSitting(false); } }
  }

  bubble(id, text, sec = 4, emo) {
    const e = this.ents.get(id);
    if (!e || !text) return;
    if (emo) e.emo = emo;
    e.say = { text, until: performance.now() + (sec || 4) * 1000 }; this.crowd.next = 0;
  }
  _emote(id, name) {
    const e = this.ents.get(id);
    if (!e) return;
    const [anim, emo] = EMOTES[name] || ['wave', 'happy'];
    try { this.labels?.emote?.(id, name); } catch (x) { this._complain('labels', x); }
    e.act = anim; e.actEmo = emo; e.actT = name === 'dance' ? 7 : 2.6;
  }

  // ---- input ----
  _bindInput() {
    const rig = this.rig, free = () => rig.mode === 'free';
    this.controls = new Controls(this.canvas, {
      isFree: free, gesture: () => this.audio.unlock(),
      orbit: (a, b) => rig.orbit(a, b), fling: (a, b) => rig.fling(a, b), zoom: (f) => rig.zoom(f), twist: (a) => rig.rotate(a),
      pan: (x, y) => rig.pan(x, y, innerHeight), flingPan: (x, y) => rig.flingPan(x, y, innerHeight), level: (d) => rig.stepLevel(d),
      interact: () => this.interact(), jump: () => (this.me.seat ? this.stand() : this.jump()), camera: () => this.toggleCamera(),
      escape: () => { if (!this.ui.escape() && rig.mode !== 'follow') this.setCamera('follow'); },
      tap: (x, y, t) => this.tap(x, y, t), hover: (x, y) => this._hover(x, y),
    });
  }
  /** The press is remembered for a moment (physics.js): tapped just before landing it still counts. */
  jump() { if (this._mayJump()) this.hop.ask(); }
  _mayJump() { return !this.me.seat && !this.transport?.ride && !this.dead && !this.creating && !this.arrival && this.rig.mode !== 'free' && !(this.vitals && this.vitals.energy <= 0); }
  stand() {
    if (!this.me.seat) return;
    if (!this.pendingStand) { this.net.send('stand'); this.pendingStand = performance.now(); }
  }
  setChase(on) { this.rig.setChase(on); try { localStorage.setItem(CKEY, on ? '1' : '0'); } catch { /* private mode */ } return this.rig.chase; }
  /** «Камера за спиной» in the settings window, until the window has its own row (marked data-chase). */
  _chaseRow() {
    const body = document.querySelector('.win--settings .win__body');
    if (!body || body.querySelector('[data-chase]')) return;
    const row = document.createElement('div'), b = document.createElement('button'), label = t('settings.chase');
    row.className = 'set'; row.dataset.chase = ''; row.append(label, b);
    b.className = 'tog'; b.type = 'button'; b.setAttribute('role', 'switch'); b.setAttribute('aria-label', label); b.setAttribute('aria-checked', String(this.rig.chase));
    b.onclick = () => { b.setAttribute('aria-checked', String(this.setChase(!this.rig.chase))); this.audio.click(); };
    const camLabel = t('settings.camera'), at = [...body.children].find((x) => x.textContent.startsWith(camLabel)); if (at) at.after(row); else body.append(row);
  }
  toggleCamera() { this.audio.click(); this.setCamera(this.rig.mode === 'follow' ? 'free' : 'follow'); }
  setCamera(mode, id = null) {
    this.observe = mode === 'observe' ? id : null;
    if (mode === 'free') this.walk = null;
    this.rig.setMode(mode);
    this.ui.setCameraMode(mode);
    this.ui.setPrompt(null); this.prompt = null;
  }
  observeEntity(id) { const e = this.ents.get(id) || this.ents.get(`n:${id}`); if (e) { this.setCamera('observe', e.id); this.ui.toast(t('app.observe', { name: e.name })); } }
  locate(goal) {
    if (!goal) return this.setWaypoint(null);
    const b = goal.id && this.inter.buildings.get(goal.id);
    this.setWaypoint({ x: goal.x ?? b?.x, y: goal.y || 0, z: goal.z ?? b?.z, label: goal.label || b?.name || b?.address || t('app.pin'), ...(goal.door && { door: goal.door }) });
    return undefined;
  }
  /** In the first days far events stay quiet: a newcomer can not get there yet, and the banner would hide his task. */
  _news(e) { if (this.ui?.self?.mayor && /breakdown|lost_|rain_help|shop_shortage|sick_day|visitor|quarrel/.test(e?.kind || '')) return; const p = e?.pos || e, x = Array.isArray(p) ? p[0] : p?.x, z = Array.isArray(p) ? p[p.length - 1] : p?.z; if (this.stream && this.campaign?.day < 5 && x != null && Math.hypot(x - this.me.x, z - this.me.z) > 250) return; this.ui.event(e); }
  setWaypoint(goal) { this.goals.way = goal; this._lead(); }
  /** The arrow and the light lead to the next door or round the house; a person who walks on is followed. */
  _step(goal) { const e = goal?.who && this.ents.get(goal.who), q = e ? { ...goal, x: e.x, y: e.y, z: e.z } : goal; const is = (g) => g && goal && (g === goal || (g.who || '') === (goal.who || '') && Math.abs(g.x - goal.x) < 0.1 && Math.abs(g.z - goal.z) < 0.1), W = this.ways ||= { quest: this._wayOut(), way: this._wayOut(), work: this._wayOut(), tap: this._wayOut() }; // each goal has its own search, or they would spoil each other's path
    const on = goal?.tram && this.transport?.ride?.car; if (on && !on.cab) { const here = on.side && goal.label === `Выйти: «${this.transport.stopName(on)}»`; if (here && !this._off) this.ui.toast(t('app.tramStop'), 'success'); this._off = !!here; }
    if (goal?.tram && !this.transport?.ride && goal.label.startsWith('Трамвай')) { const d = this.transport?.called?.(goal, this.me); if (!d) this._car = 0; else { if (this._car !== d.car) { this._car = d.car; this.ui.toast(t('app.tramArrivedToast'), 'success'); } return { ...goal, x: d.x, z: d.z, label: t('app.tramArrived') }; } }
    const till = this._counter(goal); if (till && !goal.tap) return { ...goal, x: till.x, y: till.y, z: till.z, door: undefined, label: t('app.counter') };
    if (till) { try { const s = W.tap.step(this.me, { x: till.x, y: till.y, z: till.z, label: 'Кран, подойдите' }); return s; } catch { /* the plain way below */ } }
    try { return W[is(this.goals.way) ? 'way' : is(this.goals.quest) ? 'quest' : 'work'].step(this.me, q) || q; } catch { return q; } }
  /** Inside a shop the way goes on to the counter: nobody has to look for the place to buy. */
  _counter(t) {
    const me = this.me; if (!t?.door || t.meal || !me.building || Math.hypot(t.x - me.x, t.z - me.z) > 16) return null; const C = this._till || (this._till = {}), now = performance.now();
    if (C.b !== me.building || C.tap !== t.tap || C.x !== t.x || C.z !== t.z || now - C.at > 2000) {
      Object.assign(C, { b: me.building, tap: t.tap, x: t.x, z: t.z, at: now, o: null }); let d = t.tap ? 24 : 14;
      for (const [id, o] of this.inter.byId) { if (!id.startsWith(`${me.building}/`) || !(t.tap ? /\/(kitchen_sink|fountain)/ : /\/(shop_\d|counter|cash|stall|kiosk)/).test(id) || Math.abs(o.y - me.y) > 2) continue; const q = Math.hypot(o.x - t.x, o.z - t.z) + (/\/shop_\d/.test(id) ? 0 : 3); if (q < d) { d = q; C.o = o; } }
    }
    return C.o;
  }
  /** A way the player chose is over: at the counter of a shop, inside a house, or close enough. */
  _arrived(w) {
    const me = this.me, c = this._counter(w); if (w.meal) return false; /* the button «Пообедать» is the end of this way */ if (c) return Math.hypot(c.x - me.x, c.z - me.z) < 1.6;
    return Math.hypot(w.x - me.x, w.z - me.z) < (w.door ? (me.building ? 9 : 0) : me.building ? 1.5 : 3) && Math.abs((w.y || me.y) - me.y) < 3;
  }
  /** «Домой»: to the own stairs or front door, and from inside of the house up to the own bed. */
  _homeWay() {
    const H = this.home, me = this.me; if (!H) return null; const bed = me.building === H.buildingId && this.inter.byId.get(H.bed), d = H.door || this.inter.buildings.get(H.buildingId);
    return bed ? { x: bed.x, y: bed.y, z: bed.z, label: 'Ваша кровать' } : d ? { x: d.x, z: d.z, label: 'Мой дом', door: true, home: true } : null;
  }
  _wayOut() { return new WayOut(this.inter, this.physics, pathSteps); }
  /** The light columns stand at the next door while the goal is behind a wall, otherwise at the goal itself. */
  _lead() {
    for (const k of ['quest', 'way']) {
      const g = this.goals[k], wp = g && this._step(g), b = this.beacons[k], o = b.at, same = o === wp || (o && wp && o.x === wp.x && o.z === wp.z && o.y === wp.y && o.label === wp.label); if (same) continue;
      b.set(wp || null);
      try { this.labels?.set(`wp:${k}`, wp ? { name: wp.label || t('app.task'), kind: k === 'quest' ? 'target' : 'waypoint' } : null); } catch (e) { this._complain('labels', e); }
    }
  }
  /** The step in the task line gets a light column. */
  _retarget() {
    this.goals.quest = this.ui.taskLine?.()?.target || null; this._lead(); // the same step that the task line names (ui/index.js)
  }

  _me() { return this.me; }
  interact() {
    if (this.dead) return;
    if (this.rig.mode !== 'follow') { this.setCamera('follow'); return; }
    if (this.me.seat && !this.prompt) { this.stand(); return; }
    if (this.prompt) this.act(this.prompt);
  }
  act(r) {
    if (!this.net.connected) { this.ui.toast(t('hud.offline'), 'warn'); return; }
    const o = r.target;
    this.walk = null;
    this.doorEntry = null;
    if (!r.allowed) { this.ui.toast(r.why, 'warn'); this.audio.play('error'); this.tg.haptic('warning'); return; }
    this.tg.haptic('light');
    this._faceTo(o.type === 'use' ? { x: o.ox, z: o.oz } : o);
    if (r.sound) this.audio.play(r.sound, o);
    if (r.local === 'player') return this.playerCard(o);
    if (r.local === 'job') return this.ui.openJobs(o.id);
    if (r.local === 'tram_walk') return this.walkTo({ x: o.x, y: this.physics.ground(o.x, o.z, this.me.y + 0.5) ?? this.me.y, z: o.z }, true, { type: 'board', car: o.car, door: o.door });
    if (r.local === 'meal') { this.net.send('living', { cmd: 'meal' }); if (this.goals.way?.meal) this.ui.unguide(); return; }
    if (r.local === 'kh_metro') return this.mod.kharkiv3d?.openMetroMenu?.(o.station, this);
    if (r.crossDoor) this.doorEntry = new DoorEntry(o, this.me, performance.now());
    this.net.send(r.send, r.payload);
  }
  buildPreview() { const m = this.mod.characters; return this._buildPreview || (this._buildPreview = m?.buildPreview ? m.buildPreview.bind(m) : null); }
  playerCard(e) {
    const base = { type: 'card', kind: 'player', id: e.id, telegramId: Number(plain(e.id)), name: e.name, look: e.full.look };
    this.ui.card(base);
    this.net.fetchProfile(plain(e.id)).then((p) => this.ui.card({ ...base, ...p, name: p.nickname || e.name })).catch(() => {});
  }
  _faceTo(o) { if (o && !this.me.moving && !this.me.seat) { const a = Math.atan2(o.x - this.me.x, o.z - this.me.z); if (Math.hypot(o.x - this.me.x, o.z - this.me.z) > 0.15) this.me.turn = a; } }

  // ---- tap ----
  _pickEntity(x, y, radius) {
    this._ndc.set((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2);
    this._ray.setFromCamera(this._ndc, this.camera);
    for (const h of ['characters', 'creatures']) {
      const id = this._safe(h, (m) => m.pick?.(this._ray));
      const e = id && this.ents.get(id);
      if (e && !e.local && !e.unseen) return e;
    }
    let best = null, bs = radius; const v = this._v;
    for (const e of this.ents.values()) {
      if (e.local || e.kind === 'car') continue;
      if (e.unseen) continue;
      v.set(e.x, e.y + (e.kind === 'pet' ? 0.3 : 0.9), e.z).project(this.camera);
      if (v.z > 1) continue;
      const d = Math.hypot((v.x * 0.5 + 0.5) * innerWidth - x, (0.5 - v.y * 0.5) * innerHeight - y);
      if (d < bs) { bs = d; best = e; }
    }
    return best;
  }
  /** March the tap ray over the walkable surfaces; also reports the first foreign house it runs into. */
  _pickGround(x, y) {
    this._ndc.set((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2);
    this._ray.setFromCamera(this._ndc, this.camera);
    const o = this._ray.ray.origin, d = this._ray.ray.direction, view = this.rig.place, vb = view && this.inter.buildings.get(view.buildingId);
    const me = this.me, ceil = vb ? (vb.levels.find((l) => l.level === view.level)?.y ?? 0) + 1.2 : Infinity;
    let free = false;
    for (let t = 0.5; t < 160; t += 0.2) {
      const px = o.x + d.x * t, py = o.y + d.y * t, pz = o.z + d.z * t;
      if (py > me.y + 14) continue;
      const v = this.rig.buildingAt(px, pz), own = v && vb && v.id === vb.id;
      if (v && !own && this.rig._inside(v, px, py, pz)) return { house: v.b };
      if (!vb && this.physics.wallAt(px, py, pz)) { // wall or door of a landmark: the place in front of it, up its stairs, not the street behind it
        if (free) for (let b = 0.3, k = Math.hypot(d.x, d.z) || 1; b < 1.6; b += 0.1) { const x = px - (d.x / k) * b, z = pz - (d.z / k) * b, g = this.physics.ground(x, z, py); if (g != null && this.physics.canStand(x, z, g, 0.27)) return { x, y: g, z }; }
      } else free = true;
      const g = this.physics.ground(px, pz, own ? Math.min(py, ceil) : py);
      if (g != null && py <= g + 0.05) return { x: px, y: g, z: pz };
      if (py < Math.min(-3, me.y - 12)) return null;
    }
    return null;
  }
  tap(x, y, touch) {
    if (!this.ready || this.dead) return;
    const me = this.me, now = performance.now(), dbl = now - (this._tapAt || 0) < 350; this._tapAt = now;
    const e = this._pickEntity(x, y, touch ? 34 : 24);
    if (this.rig.mode !== 'follow') {
      if (e && e.kind !== 'car') { this.observeEntity(e.id); if (e.kind === 'npc') this.net.send('ask', { what: 'card', id: plain(e.id) }); else if (e.kind === 'player') this.playerCard(e); return; }
      const h = this._pickGround(x, y);
      if (h?.house) this.net.send('ask', { what: 'house', id: h.house.id });
      return;
    }
    if (e) {
      const d = Math.hypot(e.x - me.x, e.z - me.z);
      if (e.kind === 'player') return this.playerCard(e);
      if (e.kind === 'npc' && d > 9) return this.net.send('ask', { what: 'card', id: plain(e.id) });
      return this.approach(e, dbl);
    }
    if (this.transport?.tap?.(x, y, innerWidth, innerHeight, this.camera, this._v, me, touch ? 44 : 30)) return;
    const o = this.inter.pickScreen(x, y, innerWidth, innerHeight, this.camera, this._v, me, this.rig.place, touch ? 40 : 26);
    const g = this._pickGround(x, y);
    // An object wins over the floor right under the finger only when it is not hidden behind a house.
    if (o && !(g?.house && g.house.id !== o.building)) return this.approach(o, dbl);
    if (!g) return undefined;
    if (g.house) return this.net.send('ask', { what: 'house', id: g.house.id });
    return this.walkTo(g, dbl, null);
  }
  _hover(x, y) {
    const now = performance.now();
    if (now - (this._hovAt || 0) < 120 || !this.ready) return;
    this._hovAt = now;
    const hit = this._pickEntity(x, y, 16) || (this.rig.mode === 'follow' && (this.transport?.pickHover?.(x, y, innerWidth, innerHeight, this.camera, this._v, this.me, 24) || this.inter.pickScreen(x, y, innerWidth, innerHeight, this.camera, this._v, this.me, this.rig.place, 18)));
    this.canvas.style.cursor = hit ? 'pointer' : 'default';
  }
  /** Go to a target and use it on arrival. */
  approach(o, run = false) {
    const me = this.me, reach = o.type === 'door' ? 1.4 : o.type === 'use' ? 0 : o.kind === 'pet' ? 1.4 : 2;
    if (reach && Math.hypot(o.x - me.x, o.z - me.z) < reach && Math.abs(o.y - me.y) < 1) return this.act(this.inter.describe(o, me));
    const s = this.inter.standFor(o, me);
    if (Math.hypot(s.x - me.x, s.z - me.z) < 0.5) return this.act(this.inter.describe(o, me));
    return this.walkTo(s, run, o);
  }
  walkTo(goal, run, target, tries = 0) {
    if (target?.building !== undefined && target.type !== 'door') { // behind a door that is shut for us: go there and knock
      const [at, , room] = this.physics.locate(goal.x, (goal.y || 0) + 0.05, goal.z), door = at && this.inter.barrier(at, room, this.me);
      if (door) return this.approach(door, run);
    }
    if (this.me.seat) { this._afterStand = () => this.walkTo(goal, run, target, tries); this.stand(); return; }
    // A short way is found at once; a long one goes on in the job queue while the player keeps doing what he did.
    this._seek?.cancel(); this._seek = null;
    const it = pathSteps(this.physics, this.inter, this.me, goal), t0 = performance.now(); let r;
    do r = it.next(); while (!r.done && performance.now() - t0 < 5);
    if (r.done) return this._goPath(r.value, goal, run, target, tries);
    const job = (this._seek = this.perf.jobs.add(it, { prio: 0, name: 'path', owner: 'core' }));
    job.done.then((path) => { if (this._seek !== job) return; this._seek = null; if (!this.me.seat && !this.dead && !this.creating) this._goPath(path, goal, run, target, tries); });
  }
  _finishTarget(target) {
    if (!target) return;
    if (target.type === 'board') return this.net.send('transport', { cmd: 'board', car: target.car, door: target.door });
    if (target.type === 'metro_down') return this.net.send('transport', { cmd: 'metro', do: 'down' });
    if (target.type === 'metro_gate') return this.net.send('transport', { cmd: 'metro', do: 'gate' });
    const d = this.inter.describe(target, this.me);
    if (d) this.act(d);
  }
  _goPath(path, goal, run, target, tries) {
    if (!path) { this.ui.toast(target ? t('app.noPathTarget') : t('app.noPathHere'), 'info'); return; }
    if (path.part && !tries) this.ui.toast(t('app.pathPart'), 'info');
    if (!path.length) { if (target) this._finishTarget(target); return; }
    this.walk = { path, i: 0, run: run || Math.hypot(goal.x - this.me.x, goal.z - this.me.z) > 14, target, goal, stuck: 0, best: Infinity, tries };
    this.beacons.tap?.set(goal);
  }

  _autoSteer(dt, out) {
    const w = this.walk, me = this.me;
    if (!w || (this.stream && !this.stream.ground(me.x, me.z))) return false;
    if (w.target?.type === 'board') {
      const c = this.transport?.car?.(w.target.car);
      if (!c || !c.side) { this.walk = null; this.beacons.tap?.hide?.(); this.ui.toast('Двери уже закрылись, дождитесь следующего', 'info'); return false; }
      const q = c.local(me.x, me.z, this._tb ||= {}), outD = -c.side * q.x, doors = [-4.35, 0, 4.35];
      if (outD >= 0.85 && Math.hypot(q.z - doors[w.target.door], outD - 1.2) < 2.6) { this.walk = null; this.beacons.tap?.hide?.(); this.net.send('transport', { cmd: 'board', car: w.target.car, door: w.target.door }); return false; }
    }
    if (w.target && w.target.type === undefined) { // moving creature: re-aim when it wanders off
      if (Math.hypot(w.target.x - me.x, w.target.z - me.z) < (w.target.kind === 'pet' ? 1.3 : 1.7)) { this.walk = null; this.act(this.inter.describe(w.target, me)); return false; }
      if ((w.re = (w.re || 0) + dt) > 1.2) { const s = this.inter.standFor(w.target, me); if (Math.hypot(s.x - w.goal.x, s.z - w.goal.z) > 1) { const t = w.target; if (++w.tries > 12) { this.walk = null; this.beacons.tap?.hide?.(); this.ui.toast(t('app.noPathTarget'), 'info'); return false; } w.goal = s; this.walkTo(s, w.run, t, w.tries); if (this.walk !== w) return Boolean(this.walk) && this._autoSteer(dt, out); } w.re = 0; }
    }
    // Whatever holds him up (a door that never opens, a crowd, a parked car): not from the spot for some seconds = give up and say so.
    if (w.hx === undefined || Math.hypot(me.x - w.hx, me.z - w.hz) > 0.5) { w.hx = me.x; w.hz = me.z; w.still = 0; } else if ((w.still += dt) > 5) return this._walkFails();
    let p = w.path[w.i], dx = p[0] - me.x, dz = p[2] - me.z, d = Math.hypot(dx, dz);
    const last = w.i === w.path.length - 1;
    if (d < (last || Math.abs(p[1] - me.y) > 0.12 ? 0.12 : 0.3)) { // on stairs exactly: two steps too early the landing beside is still too high
      if (last) { this.walk = null; if (w.target && !w.path.part) this._finishTarget(w.target); return false; }
      w.i++; w.best = Infinity; w.stuck = 0; p = w.path[w.i]; dx = p[0] - me.x; dz = p[2] - me.z; d = Math.hypot(dx, dz);
    }
    if (d < w.best - 0.05) { w.best = d; w.stuck = 0; } else if ((w.stuck += dt) > 1.1) {
      if (++w.tries > 3) return this._walkFails();
      const { hx, hz, still } = w; w.stuck = 0; w.best = Infinity; this.walkTo(w.goal, w.run, w.target, w.tries); if (this.walk && this.walk !== w) Object.assign(this.walk, { hx, hz, still }); return false;
    }
    // Only a door that the way leads through: the leaf of any other one would swing into the corridor and shut us in.
    const door = doorAhead(this.inter, me, w.path, w.i);
    if (door && door !== w.target && Math.hypot(door.x - me.x, door.z - me.z) < 1.3 && this.inter.passable(door, me)) { this._openDoor(door); if ((this.doorAnim.get(door.id)?.v ?? 0) < 0.65) { out.mag = 0; w.stuck = Math.min(w.stuck, 0.6); return true; } }
    out.x = dx / d; out.z = dz / d; out.mag = 1; out.run = w.run && (d > 1.2 || !last); out.maxStep = d;
    return true;
  }
  _walkFails() { this.walk = null; this.beacons.tap?.hide?.(); this.ui.toast(t('app.pathStuck'), 'info'); return false; }
  _openDoor(door) {
    if (this.doorSt.get(door.id)?.open || this._doorCool > 0 || !this.inter.passable(door, this.me)) return;
    this._doorCool = 0.9; this.net.send('door', { id: door.id });
  }

  // ---- player ----
  _updateSelf(dt) {
    const me = this.me, e = this.ents.get(this.selfId), rig = this.rig, m = this.controls.readMove(this.move);
    if (!this.net.connected) { m.mag = 0; this.walk = null; this.doorEntry = null; }
    if (this.creating || this.arrival || (this.stream && !this.stream.ground(me.x, me.z))) m.mag = 0;
    this._doorCool -= dt;
    if (rig.mode === 'free') { if (m.mag) rig.fly(m.x * m.mag, m.y * m.mag, dt, m.run); m.mag = 0; }
    else if (rig.mode === 'observe' && m.mag) this.setCamera('follow');
    let wx = 0, wz = 0, speed = 0; me.running = false;
    if (this.dead) { this.walk = null; m.mag = 0; }
    if (me.seat) {
      if (m.mag > 0.3) this.stand();
      if (this.pendingStand && performance.now() - this.pendingStand > 1500) this._leaveSeat(); // never trapped on a bench, even offline
    } else {
      if (this._afterStand) { const f = this._afterStand; this._afterStand = null; f(); }
      if (m.mag) {
        this.walk = null; if (this._seek) { this._seek.cancel(); this._seek = null; }
        // Keys hold a world direction while the camera swings behind; each new key combination starts from what is on screen.
        const combo = m.analog ? 'j' : `${Math.round(m.x * 2)},${Math.round(m.y * 2)}`;
        if (combo !== this._combo) { this._combo = combo; rig.chaseTurn = 0; }
        const s = Math.sin(rig.moveYaw), c = Math.cos(rig.moveYaw);
        wx = m.x * c + m.y * s; wz = -m.x * s + m.y * c;
        me.running = m.run; speed = m.run ? RUN : WALK * Math.max(0.45, m.mag);
      } else if (this.walk) {
        this._combo = ''; rig.chaseTurn = 0;
        const a = this._steer || (this._steer = {});
        a.mag = 0; a.maxStep = Infinity;
        if (this._autoSteer(dt, a) && a.mag) { wx = a.x; wz = a.z; me.running = a.run; speed = Math.min(a.run ? RUN : WALK, Math.max(0.6, a.maxStep / Math.max(dt, 0.008))); }
      }
      if (me.onStairs) speed *= 0.72;
      const weak = this.vitals && (this.vitals.energy <= 0 || this.vitals.health < 12);
      if (weak) { speed = Math.min(speed, WALK * 0.75); me.running = false; }
      const J = this.hop, air = J.h > 0 || J.v > 0, grip = speed ? 14 : 20;
      me.vx = damp(me.vx, wx * speed, grip, dt); me.vz = damp(me.vz, wz * speed, grip, dt);
      const v = Math.hypot(me.vx, me.vz);
      me.moving = v > 0.15; me.gx = me.gz = 0; if (!me.moving) me.vx = me.vz = 0;
      if (!speed) this._combo = '';
      if (me.act && (me.moving || performance.now() > me.actEnd)) { me.act = null; if (e) e.prop = null; this.ui.action(null); }
      if (me.moving || air || J.want > 0) {
        this._gather();
        // (x, y, z) stays the point on the ground, J.h is only drawn: nobody jumps over a rail.
        const x0 = me.x, y0 = me.y, z0 = me.z, r = this.physics.step(J, x0, y0, z0, me.vx, me.vz, dt, BODY_R, this._bodies, this._mayJump());
        me.x = r[0]; me.y = r[1]; me.z = r[2];
        if (r[4] & TOOK_OFF) { me.act = null; this.net.send('jump', {}); this.audio.play('jump'); this.tg.haptic('light'); } else if (r[4]) this.audio.play('land');
        me.gx = (me.x - x0) / Math.max(dt, 0.004); me.gz = (me.z - z0) / Math.max(dt, 0.004);
        if (!air) me.oy += y0 - me.y; // steps are climbed smoothly; in the air J.h already has the difference
        const real = Math.hypot(me.x - x0, me.z - z0) / dt;
        me.slope = damp(me.slope, real > 0.3 ? Math.abs(me.y - y0) / dt / real : me.slope, 8, dt);
        if (speed) me.rot = dampAngle(me.rot, Math.atan2(wx, wz), 13, dt);
        if (speed) me.turn = null;
        if (r[3] && speed) {
          this.pushT += dt;
          if (this.pushT > 0.14) { const d = this.inter.doorNear(me.x + wx * 0.45, me.y, me.z + wz * 0.45, 0.75); if (d) this._openDoor(d); }
          if (real < 0.35) { me.moving = false; me.vx *= 0.7; me.vz *= 0.7; }
        } else this.pushT = 0;
      } else { J.rest -= dt; me.slope = 0; if (me.turn != null) { me.rot = dampAngle(me.rot, me.turn, 12, dt); if (Math.abs(wrapPi(me.turn - me.rot)) < 0.03) me.turn = null; } }
    }
    if (me.seat || this.dead) this.hop.reset();
    me.jump = this.hop.h;
    me.rot = wrapPi(me.rot);
    const k = Math.exp(-(me.seat || Math.hypot(me.ox, me.oz) > 0.4 ? 9 : 13) * dt);
    me.ox *= k; me.oy *= k; me.oz *= k;

    const L = this.physics.locate(me.x, me.y + 0.05, me.z);
    me.building = L[0]; me.level = L[1]; me.room = L[2];
    me.onStairs = me.building !== null && me.slope > 0.16;

    if (me.act && performance.now() > me.actEnd) { me.act = null; this.ui.action(null); }
    if (me.act) me.anim = me.act;
    else if (me.seat) me.anim = me.srvAnim || (me.seat.pose === 'lie' ? 'sleep' : me.seat.pose === 'stand' ? 'idle' : 'sit');
    else if (this.dead) me.anim = 'sleep';
    else if (me.jump > 0) me.anim = 'jump';
    else if (me.moving) me.anim = me.running ? 'run' : 'walk';
    else me.anim = me.srvAnim || 'idle';

    if (e) {
      if (e.actT > 0) { e.actT -= dt; if (me.moving) e.actT = 0; }
      const s = e.state, act = e.actT > 0 && !me.seat;
      e.x = me.x; e.y = me.y; e.z = me.z; e.rot = me.rot; e.anim = me.anim;
      s.pos.set(me.x + me.ox, me.y + me.oy + me.jump, me.z + me.oz); s.rot = me.rot; this._rideAlong(e, s);
      s.anim = act ? e.act : me.anim; s.emo = act ? e.actEmo : me.emo; s.talk = Boolean(e.flags & 1); s.prop = e.prop; s.umbrella = Boolean(e.flags & 4); s.lookAt = this._look(e);
      s.tired = this.vitals ? clamp((40 - this.vitals.energy) / 40, 0, 1) : 0;
      this._host(e, (c) => c.setState(e.id, s));
    }
    if (!me.seat && !this.dead && !this.creating) {
      const now = performance.now(), a = me.jump > 0.02 ? 'jump' : me.moving ? (me.running ? 'run' : 'walk') : 'idle';
      const changed = a !== this.sentAnim || Math.abs(wrapPi(me.rot - (this.sentRot || 0))) > 0.06;
      // The server walks straight from point to point: a corner taken between two messages is sent as well, otherwise on a staircase the line cuts across the well and the server throws the player back.
      const q = this._trail, ux = me.x - q[0], uz = me.z - q[2], vx = q[0] - this.sentX, vz = q[2] - this.sentZ, a1 = Math.hypot(ux, uz), c1 = Math.hypot(vx, vz);
      if (me.moving && now - (this._cornerAt || 0) > 80 && a1 > 0.01 && a1 < 3 && c1 > 0.05 && c1 < 3 && ux * vx + uz * vz < 0.92 * a1 * c1) { this._cornerAt = now; this.sentX = q[0]; this.sentZ = q[2]; this.net.send('move', { p: q.map((v) => +v.toFixed(3)), r: +me.rot.toFixed(3), a }); }
      if (now - this.lastSend >= MOVE_EVERY && (me.moving || changed || Math.abs(me.x - this.sentX) + Math.abs(me.z - this.sentZ) > 0.02)) {
        this.sentX = me.x; this.sentZ = me.z; this.lastSend = now; this.sentAnim = a; this.sentRot = me.rot;
        this.net.send('move', { p: [+me.x.toFixed(3), +me.y.toFixed(3), +me.z.toFixed(3)], r: +me.rot.toFixed(3), a });
      }
    }
    this._trail[0] = me.x; this._trail[1] = me.y; this._trail[2] = me.z;
    this.audio.updateSteps(dt, me.moving && me.jump < 0.03 && !me.seat, me.running, this.surface);
  }
  /** Nearby bodies for the controller. */
  _gather() {
    const me = this.me, b = this._bodies; let n = 0;
    for (const e of this.ents.values()) {
      if (e.local) continue;
      const dx = e.x - me.x, dz = e.z - me.z, R = e.kind === 'car' ? 7 : 1.6;
      if (dx * dx + dz * dz > R * R || Math.abs(e.y - me.y) > 1.6 || e.anim === 'sleep' || String(e.anim).startsWith('sit')) continue;
      const o = b[n] && b[n].car === (e.kind === 'car') ? b[n] : (b[n] = { car: e.kind === 'car' });
      o.x = e.x; o.y = e.y; o.z = e.z;
      if (o.car) { const c = this.catalog?.props?.[e.full.model || e.full.species] || (/bus/.test(e.id) ? { w: 2.4, d: 7.5 } : { w: 1.8, d: 4 }); o.hw = c.w / 2; o.hd = c.d / 2; o.rotY = e.rot; o.h = 2; } else { o.r = e.kind === 'pet' ? 0.16 : 0.24; o.h = 1.5; }
      n++;
    }
    if (this.transport) n = this.transport.bodies(b, n);
    b.length = n;
  }
  _look(e) {
    const l = e.lookAt;
    if (!l) return null;
    const v = e.lookV || (e.lookV = new THREE.Vector3());
    if (Array.isArray(l)) return v.set(l[0], l[1], l[2]);
    const t = this.ents.get(l);
    return t ? v.set(t.state.pos.x, t.state.pos.y + (t.kind === 'pet' ? 0.3 : 1.25), t.state.pos.z) : null;
  }

  /** The body is drawn up to a second later than the message: the legs go by what is seen, not by what was just told. */
  _legs(e) {
    if (!LOCO.has(e.anim) || e.kind === 'car' || this.transport?.by?.has(e.id)) return e.anim;
    return e.pace > (e.going ? 0.12 : 0.3) ? ((e.going = true), e.anim !== 'idle' ? e.anim : e.gait || 'walk') : ((e.going = false), 'idle');
  }
  _updateRemote(dt) {
    const now = this.net.serverNow();
    this._people.length = 0;
    for (const e of this.ents.values()) {
      if (e.kind !== 'car') this._people.push(e.state.pos);
      if (e.local) continue;
      const b = e.buf;
      const ox = b.x, oz = b.z, off = Math.hypot(b.x - this.me.x, b.z - this.me.z); b.sample(now, dt, off > (e.kind === 'car' ? 72 : 30)); // 90 and 40 m: beyond them the server tells once a second
      e.pace = damp(e.pace || 0, Math.hypot(b.x - ox, b.z - oz) / Math.max(dt, 0.001), 12, dt); this.transport?.carry(e, b, dt);
      e.x = b.x; e.y = b.y; e.z = b.z; e.rot = b.rot;
      if (e.actT > 0) e.actT -= dt;
      const s = e.state, act = e.actT > 0 && LOCO.has(e.anim) && e.anim === 'idle';
      if (e.anim === 'jump' && e.kind === 'player') { const t = (e.hopT = (e.hopT || 0) + dt); s.pos.set(b.x, b.y + Math.max(0, HOP.v * t - (HOP.g * t * t) / 2), b.z); } else { e.hopT = 0; s.pos.set(b.x, b.y, b.z); }
      s.rot = b.rot; this._rideAlong(e, s); s.anim = act ? e.act : this._legs(e); s.emo = act ? e.actEmo : e.emo; s.talk = Boolean(e.flags & 1); s.prop = e.prop; s.umbrella = Boolean(e.flags & 4); s.lookAt = this._look(e);
      this._host(e, (c) => c.setState(e.id, s));
    }
  }

  _viewSubject() {
    const q = this._subject, o = this.observe && this.ents.get(this.observe);
    if (o) {
      const L = this.physics.locate(o.x, o.y + 0.05, o.z);
      q.x = o.x; q.y = o.y; q.z = o.z; q.buildingId = L[0]; q.level = L[1]; q.onStairs = false; q.vx = q.vz = 0;
    } else {
      const me = this.me;
      q.x = me.x + me.ox; q.y = me.y + me.oy; q.z = me.z + me.oz; q.buildingId = me.building; q.level = me.level; q.onStairs = me.onStairs;
      q.vx = me.seat ? 0 : me.gx || 0; q.vz = me.seat ? 0 : me.gz || 0; q.analog = Boolean(this.move.mag && this.move.analog);
      this.rig.held = this.controls.ptr.size > 0 && this.controls.dragging;
    }
    return q;
  }

  /** ~5 Hz housekeeping: prompt, place name, footstep surface, waypoint. */
  _slow() {
    const me = this.me;
    this._leashes();
    let r = null;
    if (this.rig.mode === 'follow' && !this.dead && !me.seat && !this.creating && !this.arrival) { r = this.transport?.prompt(me); if (r === undefined) r = this.inter.describe(this.inter.find(me), me); if (!r) r = this.mod.kharkiv3d?.prompt?.(me) || null; }
    const J = this.goals.quest?.job && typeof this.ui.duty !== 'string' && this.rig.mode === 'follow' && !this.dead && !me.seat && Math.hypot(this.goals.quest.x - me.x, this.goals.quest.z - me.z) < 6 ? this.goals.quest : null; // the place of the first shift: the way in is the big button
    if (J) r = { id: `job:${J.job}`, label: t('app.startShift'), hint: J.title || '', icon: 'work', allowed: true, local: 'job', target: { type: 'job', id: J.job, x: J.x, y: me.y, z: J.z } };
    const M = !J && this.rig.mode === 'follow' && !this.dead && !me.seat && [this.goals.way, this.goals.quest].find((g) => g?.meal && Math.hypot(g.x - me.x, g.z - me.z) < 5); // at the door of a canteen: free of charge at any hour
    if (M) r = { id: 'meal', label: 'Пообедать', hint: 'Бесплатно', icon: 'pot', allowed: true, local: 'meal', target: { type: 'meal', id: 'meal', x: M.x, y: me.y, z: M.z } };
    this.prompt = r;
    const sig = r ? `${r.id}|${r.label}|${r.icon}|${r.hint}` : '';
    if (sig !== this._psig) { this._psig = sig; this.ui.setPrompt(r ? { icon: r.icon, label: r.label, hint: r.hint, blocked: !r.allowed } : null); }
    // People inside other houses keep their names to themselves.
    const pl = this.rig.place;
    for (const e of this.ents.values()) { let u = false, up = false; if (e.flags & 2 && !e.local) { const L = this.physics.locate(e.x, e.y + 0.05, e.z); u = Boolean(L[0]) && (!pl || L[0] !== pl.buildingId || L[1] !== pl.level); up = Boolean(pl) && L[0] === pl.buildingId && L[1] > pl.level; } if (!e.local && this.transport?.apart(e)) u = up = true; e.unseen = u; e.state.hide = up; }
    this.surface = this._surface();
    const place = this._place();
    if (place !== this._pname) { this._pname = place; this.ui.setPlace(place); }
    this._lead();
    const w = this.goals.way;
    if (w && this._arrived(w)) { this.setWaypoint(null); this.ui.toast(t('app.arrived'), 'success'); }
  }
  _surface() {
    const me = this.me;
    if (me.building) { const r = me.room && this.inter.rooms.get(me.room); return FLOOR_SOUND[r?.floorMat] || 'wood'; }
    const t = this.physics.terrain?.(me.x, me.z);
    if (t == null || me.y > t + 0.15) return 'wood';
    if (G.snow.value > 0.45) return 'snow';
    for (const p of this.world.plazas || []) if (p.r ? Math.hypot(p.x - me.x, p.z - me.z) < p.r : false) return 'stone';
    for (const [a, b, w, s] of this._roads) {
      const dx = b[0] - a[0], dz = b[1] - a[1], k = clamp(((me.x - a[0]) * dx + (me.z - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
      if ((me.x - a[0] - dx * k) ** 2 + (me.z - a[1] - dz * k) ** 2 < w * w) return s;
    }
    return 'grass';
  }
  _place() {
    const rz = this.realZone, me0 = this.me;
    if (rz && Array.isArray(rz.bounds) && me0.x >= rz.bounds[0] && me0.x <= rz.bounds[2] && me0.z >= rz.bounds[1] && me0.z <= rz.bounds[3]) {
      let best = null, bd = 1e9;
      for (const lm of rz.landmarks || []) {
        const d = Math.hypot(me0.x - lm.x, me0.z - lm.z);
        if (d < bd) { bd = d; best = lm; }
      }
      const lang = getLang();
      const name = best?.name?.[lang] || best?.name?.uk || best?.name?.ru || '';
      return name ? `Харків 1:1 · ${name}` : 'Харків 1:1';
    }
    const tram = this.transport?.place(); if (tram) return tram;
    const me = this.me, b = me.building && this.inter.buildings.get(me.building);
    if (b) {
      const room = me.room && this.inter.rooms.get(me.room)?.name;
      const q = b.access === 'flats' && /^[^/]+\/(\d+)\//.exec(me.room || ''), mine = q ? this.home?.unit === `${b.id}/${q[1]}` : b.access !== 'flats' && this.home?.buildingId === b.id;
      const label = mine ? t('hud.myHome') : q ? `${b.address}, ${t('app.apt', { n: q[1] })}` : b.access === 'public' ? b.name : this.inter.ownerNames(b.id).length ? t('app.houseOf', { names: this.inter.ownerNames(b.id).join(', ') }) : b.address || b.name;
      return room ? `${label} · ${room}` : label;
    }
    if (this.stream) for (const p of this.world.plazas || []) if (p.name && (p.poly ? inPoly(p.poly, me.x, me.z) : Math.hypot(p.x - me.x, p.z - me.z) < p.r)) return p.name;
    if (this.stream && !inPoly(this.world.quarter, me.x, me.z)) { const r = this._street(12); if (r) return r; } // in the city the street says more than the district
    for (const z of this.world.zones || []) {
      let c = false; const e = z.poly || [];
      for (let i = 0, j = e.length - 1; i < e.length; j = i++) if ((e[i][1] > me.z) !== (e[j][1] > me.z) && me.x < ((e[j][0] - e[i][0]) * (me.z - e[i][1])) / (e[j][1] - e[i][1]) + e[i][0]) c = !c;
      if (c && z.name) return z.name;
    }
    return this._street(9) || cityName(this.cityMeta);
  }
  _street(bd) {
    const me = this.me; let best = null;
    for (const r of this.world.roads || []) if (r.name) for (let i = 0; i + 1 < r.points.length; i++) {
      const [ax, az] = r.points[i], [bx, bz] = r.points[i + 1], dx = bx - ax, dz = bz - az, k = clamp(((me.x - ax) * dx + (me.z - az) * dz) / (dx * dx + dz * dz || 1), 0, 1), d = Math.hypot(me.x - ax - dx * k, me.z - az - dz * k);
      if (d < bd) { bd = d; best = r.name; }
    }
    return best;
  }
  mapEntities() {
    const out = [];
    for (const e of this.ents.values()) out.push({ id: e.id, kind: e.kind, name: e.name, x: e.x, z: e.z, rot: e.rot, self: e.local });
    for (const k of ['quest', 'way']) { const a = this.goals[k]; if (a) out.push({ id: `wp:${k}`, kind: k === 'quest' ? 'target' : 'waypoint', name: a.label || '', x: a.x, z: a.z }); }
    return out;
  }

  /** js/leisure/ is loaded with the first step into the hall of a cinema. */
  _cinema(dt) {
    if (this.film) { try { this.film.update(dt); } catch (e) { this._complain('cinema', e); this.film.leave(); } }
    else if (!this._filmP && /\/hall~\d+$/.test(this.me.room || '')) this._filmP = import('./leisure/cinema.js').then((m) => { this.film = new m.Cinema(this); }, (e) => { this._complain('cinema', e); setTimeout(() => { this._filmP = null; }, 5000); });
  }

  // ---- loop ----
  _startLoop() {
    if (this._looping) return;
    this._resizeNow(); this._looping = true; this._last = performance.now();
    this.renderer.setAnimationLoop((t) => this._frame(t));
  }
  _frame() {
    if (this.lost) return;
    const now = performance.now(), raw = (now - this._last) / 1000;
    this._last = now;
    const dt = clamp(raw, 0.001, 0.05);
    this.time += dt; this.frame++;
    this.renderer.info.reset();
    if (this._resize && !this.still) this._resizeNow();
    this._tickDoors(dt);
    if (this.stream && this.ready) try { this.stream.update(dt); } catch (e) { this._complain('stream', e); }
    if (this.transport) try { this.transport.update(dt); } catch (e) { this._complain('transport', e); }
    if (this.transport?.ride) this.transport.self(dt); else this._updateSelf(dt);
    this._updateRemote(dt); this.steam?.update(dt);
    this._sane();
    if (this.arrival) { try { this.arrival.update(clamp(raw, 0.001, 0.25)); } catch (e) { this._complain('arrival', e); this.arrival?.end(); } } else this.rig.update(dt, this._viewSubject());
    this._cinema(dt);
    this.camera.updateMatrixWorld();
    if ((this._slowT -= dt) <= 0) { this._slowT = 0.15; try { this._slow(); } catch (e) { this._complain('slow', e); } }
    this._safe('buildings', (m) => m.setFocus(this.rig.place, this.camera.position));
    this.mod.nature?.see?.(this.me.x, this.me.y + 1.1, this.me.z, this.rig.mode === 'follow');
    if (this.arrival) this.mod.nature?.see?.(this.arrival.x, this.arrival.y, this.arrival.z, true);
    const inB = this.rig.place?.buildingId ?? null;
    if (inB !== this._inB) { this._inB = inB; this._safe('env', (m) => m.setIndoor?.(inB ?? false)); }
    if (this.transport) try { this.transport.draw(dt); } catch (e) { this._complain('transport', e); }
    this._syncRealZone();
    for (const k of UPDATE_ORDER) this._safe(k, (m) => m.update?.(dt));
    for (const b of this.things.values()) b.update(this.time);
    this.beacons.quest.update(this.time); this.beacons.way.update(this.time + 1);
    const a = this._audio;
    a.x = this.rig.focus.x; a.z = this.rig.focus.z; a.yaw = this.rig.yaw; a.night = G.night.value; a.weather = this.weather; a.indoor = Boolean(this.rig.place || this.transport?.below); a.winter = G.winter.value;
    this.audio.update(dt, a);
    const env = this.mod.env;
    if (this.still) return; // the level is changing: the world lives on under the last picture
    try { this.perf.frame(performance.now() - now); } catch (e) { this._complain('perf', e); }
    if (this.uiReal?.covered) return; // the big map hides the whole picture
    this.film?.light(env);
    try { if (this.transport) this.transport.render(env); else env.render(); this._badFrames = 0; } catch (e) { this._complain('env.render', e); if (++this._badFrames >= 3) this._healRender(); }
    if (this._hidden && now > this._hidden.until) { const h = this._hidden; this._hidden = null; h.group.visible = true; this._badFrames = 1; }
    if (this.labels) { this.crowd.update(now); try { this.labels.update(this.camera, this._posOf); } catch (e) { this._complain('labels.update', e); } }
    const spent = performance.now() - now; this._ms = this._ms * 0.95 + spent * 0.05;
    if (this.changing || this._midnight()) this.quality.t = this.quality.n = 0; // no measuring, no switching
    this.perf.after(raw, spent);
  }

  // ---- debug ----
  debugApi() {
    const app = this;
    return {
      app,
      state: () => ({ ready: app.ready, connected: app.net.connected, rtt: Math.round(app.net.rtt), self: app.selfId, me: { ...app.me, seat: app.me.seat && { id: app.me.seat.id, slot: app.me.seat.slot, pose: app.me.seat.pose } }, prompt: app.prompt && { label: app.prompt.label, id: app.prompt.id, allowed: app.prompt.allowed, why: app.prompt.why }, place: app._pname, camera: { mode: app.rig.mode, dist: app.rig.effDist, pitch: app.rig.effPitch, yaw: app.rig.yaw, place: app.rig.place && { ...app.rig.place } }, home: app.home?.buildingId, clock: app.clock, weather: app.weather, vitals: app.vitals, corrections: app.corrections || 0, walking: Boolean(app.walk), broken: { ...app.broken }, standIns: Object.keys(app.mod).filter((k) => app.mod[k].standIn) }),
      tp: (x, z, y = (this.stream && this.physics.height?.(x, z)) || 0) => app.net.send('dev', typeof x === 'string' ? { cmd: 'tp', id: x } : { cmd: 'tp', x, y, z }),
      dev: (cmd, p = {}) => app.net.send('dev', { ...p, cmd }),
      setTime: (hour) => app.net.send('dev', { cmd: 'time', hour }),
      setWeather: (kind) => app.net.send('dev', { cmd: 'weather', kind, value: kind }),
      setSeason: (season) => app.net.send('dev', { cmd: 'season', season, value: season }),
      setCam: ({ mode, yaw, pitch, dist, x, z, y = 0, id } = {}) => {
        const r = app.rig;
        if (mode) app.setCamera(mode, id);
        if (yaw != null) r.yaw = r.tYaw = yaw;
        if (pitch != null) r.setPitch(pitch); // below zero: gaze above the horizon
        if (dist != null) { r.userDist = dist; r.dist = r.userDist; }
        if (x != null && r.mode === 'free') { r.freeTarget.set(x, y, z); r.focus.set(x, y + 1, z); r.settle = 1; }
      },
      entities: () => [...app.ents.values()].map((e) => ({ id: e.id, name: e.name, x: +e.x.toFixed(2), y: +e.y.toFixed(2), z: +e.z.toFixed(2), anim: e.anim, emo: e.emo, flags: e.flags })),
      walkTo: (x, z, y = 0) => (typeof x === 'string' ? window.__town.use(x) : typeof x === 'object' ? app.walkTo({ y: 0, ...x }, false, null) : app.walkTo({ x, y, z }, false, null)),
      use: (id) => { const o = app.inter.byId.get(id) || app.inter.doors.get(id) || app.ents.get(id); if (o) app.approach(o); return Boolean(o); },
      perf: () => ({ fps: +app.quality.fps.toFixed(1), cpuMs: +app._ms.toFixed(2), calls: app.renderer.info.render.calls, tris: app.renderer.info.render.triangles, geometries: app.renderer.info.memory.geometries, textures: app.renderer.info.memory.textures, dpr: +app.quality.dpr.toFixed(2), quality: app.quality.level, setting: app.quality.setting, gpu: app.quality.gpu, ...app.perf.stats(), stream: app.stream?.stats() }),
    };
  }
}

const CLOSED = Object.freeze({ open: false, locked: false });
const UPDATE_ORDER = ['env', 'terrain', 'landmarks', 'nature', 'props', 'buildings', 'holiday', 'board', 'creatures', 'characters', 'toponyms', 'kharkiv3d', 'kharkivReal'];

if (!window.__TOWN_MANUAL__) {
  const boot = () => {
    const app = new TownApp();
    app.start().then(() => { if (app.dev || /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) window.__town = app.debugApi(); });
  };
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', boot); else boot();
}
