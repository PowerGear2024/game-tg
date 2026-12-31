/**
 * Client core: boot, module wiring, protocol → modules, prediction, interpolation, main loop, quality.
 * A visual module that is missing or throws never stops the game: it is logged and replaced by a plain stand-in.
 */
import * as THREE from 'three';
import { G, clamp, damp, dampAngle, terrainHeight } from './lib/shared.js';
import { NetworkClient, InterpBuffer } from './network.js';
import { TelegramBridge } from './tg.js';
import { TownAudio } from './audio.js';
import { CameraRig } from './camera.js';
import { Controls } from './controls.js';
import { Interactions, findPath } from './interact.js';

const WALK = 3.0, RUN = 5.2, BODY_R = 0.25;
const MOVE_EVERY = 72;               // ms, below the 15 Hz server limit
const DOOR_TIME = 0.45;
const QKEY = 'town3d_quality'; const CKEY = 'town3d_chase';
const pid = (v) => (String(v).startsWith('p:') ? String(v) : `p:${v}`);
const JUMP = { v: 3.15, g: 11, buffer: 0.14, coyote: 0.12, rest: 0.28 }; // 0.45 m high, 0.57 s in the air
const LOCO = new Set(['idle', 'walk', 'run', 'fastwalk', 'carry_walk', 'umbrella_walk']);
const EMOTES = { wave: ['wave', 'happy'], cheer: ['cheer', 'happy'], dance: ['dance', 'happy'], laugh: ['laugh', 'laugh'], heart: ['wave', 'love'], hug: ['hug', 'love'], cry: ['talk', 'sad'], sad: ['talk', 'sad'], angry: ['argue', 'angry'], sit: ['rest', 'neutral'], interact: ['gesture', 'neutral'] };
const FLOOR_SOUND = { wood: 'wood', parquet: 'wood', tile: 'tile', checker: 'tile', carpet: 'carpet', stone: 'stone' };
const ROAD_SOUND = { asphalt: 'stone', cobble: 'stone', slab: 'stone', gravel: 'gravel', dirt: 'grass' };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Lets the browser paint; does not hang in a hidden tab. */
const breathe = () => new Promise((r) => { const t = setTimeout(r, 60); requestAnimationFrame(() => { clearTimeout(t); setTimeout(r, 0); }); });
const wrapPi = (d) => { d %= Math.PI * 2; return d > Math.PI ? d - Math.PI * 2 : d < -Math.PI ? d + Math.PI * 2 : d; };
const plain = (id) => String(id).replace(/^[a-z]:/, '');

// ---------------------------------------------------------------- stand-ins for missing modules
class FallbackPhysics {
  constructor(world) { this.world = world; this.doors = new Map(); }
  ground(x, z) { return this._in(x, z) ? terrainHeight(this.world, x, z) : null; }
  _in(x, z) { const e = this.world.edge || []; let c = e.length < 3; for (let i = 0, j = e.length - 1; i < e.length; j = i++) if ((e[i][1] > z) !== (e[j][1] > z) && x < ((e[j][0] - e[i][0]) * (z - e[i][1])) / (e[j][1] - e[i][1]) + e[i][0]) c = !c; return c; }
  canStand(x, z) { return this._in(x, z); }
  locate() { return [null, 0, null]; }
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
  set(at) { this.at = at; this.group.visible = Boolean(at); if (at) this.group.position.set(at.x, (at.y || 0) + 0.06, at.z); }
  update(t) { if (this.at) { const k = 1 + Math.sin(t * 2.6) * 0.08; this.ring.scale.set(k, 1, k); this.beam.material.opacity = 0.75 + Math.sin(t * 2.6) * 0.2; } }
}

// ---------------------------------------------------------------- quality
class QualityManager {
  constructor(app) {
    this.app = app;
    const nav = navigator, ua = nav.userAgent || '';
    this.mobile = /Android|iPhone|iPad|Mobile/i.test(ua) || (nav.maxTouchPoints > 1 && Math.min(screen.width, screen.height) < 900);
    let saved = null;
    try { saved = localStorage.getItem(QKEY); } catch { /* private mode */ }
    const url = new URLSearchParams(location.search).get('q');
    this.setting = ['low', 'medium', 'high'].includes(url) ? url : ['low', 'medium', 'high'].includes(saved) ? saved : 'auto';
    this.level = this.setting === 'auto' ? this._guess() : this.setting;
    this.dpr = Math.min(this.cap(), this.mobile ? 1.5 : 1.75);
    this._best = this.setting === 'auto' ? this.level : this._guess(); this.calm = 0;
    this.t = 0; this.n = 0; this.hold = 4; this.good = 0; this.dead = 0; this.lastFps = 0; this.fps = 60;
  }
  _guess() {
    const nav = navigator, cores = nav.hardwareConcurrency || 4, mem = nav.deviceMemory || 4;
    let gpu = '';
    try { const gl = document.createElement('canvas').getContext('webgl2'), x = gl.getExtension('WEBGL_debug_renderer_info'); gpu = String(gl.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : gl.RENDERER)); gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch { /* unknown GPU */ }
    this.gpu = gpu;
    if (/SwiftShader|llvmpipe|Basic Render/i.test(gpu)) return 'low';
    if (this.mobile) return cores >= 8 && mem >= 6 && !/Adreno \(TM\) [3-5]\d\d|Mali-[GT][1-6]\d\b/.test(gpu) ? 'medium' : /Apple/.test(gpu) && cores >= 6 ? 'medium' : 'low';
    if (/Intel.*(HD|UHD) Graphics/i.test(gpu) || cores <= 4) return 'medium';
    return 'high';
  }
  cap() { return Math.min(window.devicePixelRatio || 1, { low: 1.1, medium: 1.5, high: 2 }[this.level]); }
  floor() { return { low: 0.65, medium: 0.8, high: 0.9 }[this.level] * Math.min(1, window.devicePixelRatio || 1); }
  set(setting) {
    this.setting = ['low', 'medium', 'high'].includes(setting) ? setting : 'auto';
    try { localStorage.setItem(QKEY, this.setting); } catch { /* private mode */ }
    this.dead = 0;
    this.apply(this.setting === 'auto' ? this._guess() : this.setting);
  }
  apply(level) { this.level = level; this.dpr = Math.min(this.cap(), Math.max(this.floor(), this.dpr)); this.hold = 3; this.good = 0; this.app.applyQuality(level); }
  update(rawDt) {
    if (rawDt > 0.4) { this.t = this.n = 0; return; } // tab switch, not slowness
    const D = this.dts ||= new Float32Array(256);
    this.t += rawDt; if (this.n < 256) D[this.n++] = rawDt;
    if (this.t < 1.5) return;
    // Judge by the typical frame, not the mean: a hitch while a house is being built says nothing about the GPU.
    const m = D.subarray(0, this.n).sort()[Math.floor(this.n * 0.6)] || 0.016;
    this.fps = 1 / m; this.t = this.n = 0;
    if ((this.hold -= 1.5) > 0) return;
    const target = this.mobile ? 29 : 45, floorFps = this.mobile ? 24 : 32, fps = this.fps; // below target: fewer pixels; below floorFps as well: a lower level
    if (fps < target) {
      this.good = 0; this.calm = 0;
      if (this.dpr > this.floor() + 0.02 && this.dead < 2) {
        this.dead = this.lastFps && fps < this.lastFps * 1.06 ? this.dead + 1 : 0; // fewer pixels did not help: CPU bound
        this.lastFps = fps;
        this.dpr = Math.max(this.floor(), this.dpr * (fps < target * 0.7 ? 0.8 : 0.9));
        this.app.resize(); this.hold = 1.5;
      } else if (this.setting === 'auto' && this.level !== 'low' && (fps < floorFps || this.level === 'high')) { this.lastFps = 0; this.dead = 0; this.apply(this.level === 'high' ? 'medium' : 'low'); this.hold = 6; }
    } else {
      this.lastFps = 0;
      if (fps > (this.mobile ? 50 : 57) && this.dpr < this.cap() - 0.02 && ++this.good >= 4) { this.good = 0; this.dpr = Math.min(this.cap(), this.dpr * 1.08); this.app.resize(); this.hold = 3; }
      // A hiccup (shader compile, busy laptop) must not leave the player on low for ever: one or two careful tries upwards.
      if (this.setting === 'auto' && this.level !== this._best && fps > (this.mobile ? 50 : 57) && this.dpr >= this.cap() - 0.02 && (this.ups || 0) < 2 && ++this.calm > 20) { this.ups = (this.ups || 0) + 1; this.calm = 0; this.apply(this.level === 'low' ? 'medium' : 'high'); this.hold = 6; }
    }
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
    this.self = null; this.selfId = null; this.home = null; this.vitals = null; this.clock = null; this.weather = { kind: 'sunny', wind: 0.3 };
    this.quests = null; this.campaign = null;
    this.me = { x: 0, y: 0, z: 0, rot: 0, building: null, level: 0, room: null, anim: 'idle', emo: 'neutral', vx: 0, vz: 0, seat: null, moving: false, running: false, onStairs: false, jump: 0, vj: 0, ox: 0, oy: 0, oz: 0, slope: 0 };
    this.mod = {}; this.broken = {}; this.things = new Map();
    this.move = {}; this.walk = null; this.observe = null; this.prompt = null; this.pushT = 0; this.lastSend = 0; this.sentAnim = '';
    this.frame = 0; this.time = 0; this.ready = false; this.dead = false;
    this._v = new THREE.Vector3(); this._ray = new THREE.Raycaster(); this._ndc = new THREE.Vector2();
    this._bodies = []; this._people = []; this._subject = { x: 0, y: 0, z: 0, buildingId: null, level: 0, onStairs: false };
    this._audio = {}; this._doorCool = 0; this._slowT = 0; this._ms = 0; this._plates = new Map(); this.bstates = new Map(); this._badFrames = 0; this._envFails = 0; this._jumpAsk = 0; this._jumpRest = 0; this._coyote = 0; this.creating = false; this._hidden = null; this._good = { x: 0, y: 0, z: 0 };
  }

  async start() {
    this.tg.init();
    await this._loadUI();
    const ui = this.ui;
    try {
      ui.setSplash(6, 'Открываем ворота городка…');
      const json = async (u) => { for (let i = 0; ; i++) { try { const r = await fetch(u); if (!r.ok) throw new Error(`${u}: HTTP ${r.status}`); return await r.json(); } catch (e) { if (i >= 2) throw e; await sleep(500 * (i + 1)); } } };
      const [world, catalog, residents, auth] = await Promise.all([
        this.o.world || json('/shared/world.json'), this.o.catalog || json('/shared/catalog.json'),
        this.o.residents || json('/shared/residents.json').catch((e) => { console.error('[core] жители:', e); return { residents: [] }; }),
        this.net.authenticate(this.tg.getInitData(), this.tg.getDevKey()),
      ]);
      this.world = world; this.catalog = catalog; this.dev = Boolean(auth.devMode);
      this.residentsData = residents;
      for (const r of Array.isArray(residents) ? residents : residents.residents || []) this.residents.set(r.id, r);
      this.self = auth.user || {}; ui.setSelf(this.self);
      ui.setSplash(22, 'Рисуем улицы и дома…');
      await this._initWorld();
      this._bindNet();
      const welcome = new Promise((r) => this.net.on('welcome', r)), create = new Promise((r) => this.net.on('create', r));
      this.net.connect();
      await this._loadVisuals();
      ui.setSplash(90, 'Знакомимся с соседями…');
      await Promise.race([welcome, create]);
      if (this.creating) { ui.hideSplash(); this.ready = true; await welcome; }
      this._startLoop();
      await this._warm();
      ui.setSplash(100, 'Добро пожаловать!');
      ui.hideSplash();
      this.ready = true;
      this._loadRest();
    } catch (e) {
      console.error('[core] запуск:', e);
      const denied = e.status === 401 || e.status === 403;
      ui.setSplash(100, denied ? 'Откройте игру через бота в Telegram' : 'Не получается связаться с городком. Пробуем ещё раз…');
      if (!denied) { await sleep(5000); location.reload(); }
    }
  }

  // ---- UI ----
  async _loadUI() {
    let UI = this.o.UI, Labels = null;
    if (UI === undefined) { try { UI = (await import('./ui/index.js')).UI; } catch (e) { console.error('[core] ui не загрузился:', e); } }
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
      onLocate: (t) => this.locate(t),
      onObserve: (id) => this.observeEntity(id),
      onFullscreen: () => this.tg.toggleFullscreen(),
      haptic: (k) => this.tg.haptic(k),
      setBack: (fn) => this.tg.setBack(fn),
      getLook: (id) => this.ents.get(id)?.full.look || null,
      onPanel: (name) => { if (name) this.controls?.release(); if (name === 'settings') this._chaseRow(); },
      getChase: () => this.rig.chase,
      onChase: (on) => this.setChase(on === undefined ? !this.rig.chase : on),
      fetchDmConversations: () => this.net.fetchDmConversations(),
      fetchDmHistory: (id) => this.net.fetchDmHistory(id),
      fetchProfile: (id) => this.net.fetchProfile(plain(id)),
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
    this.quality = new QualityManager(this);
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.info.autoReset = false;
    this.canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
    this.canvas.addEventListener('webglcontextrestored', () => location.reload());
    this.scene = new THREE.Scene();
    this.reduced = matchMedia?.('(prefers-reduced-motion: reduce)').matches || false;
    this.rig = new CameraRig({ world, aspect: innerWidth / innerHeight, reducedMotion: this.reduced });
    try { this.rig.chase = localStorage.getItem(CKEY) !== '0'; } catch { /* private mode */ }
    this.camera = this.rig.camera; this.scene.add(this.camera);
    let Physics = FallbackPhysics;
    try { Physics = (await import('./physics.js')).Physics; } catch (e) { console.error('[core] physics.js не загрузился, столкновений не будет:', e); }
    try { this.physics = new Physics(world); } catch (e) { console.error('[core] physics:', e); this.physics = new FallbackPhysics(world); }
    this.ctx = { THREE, scene: this.scene, camera: this.camera, renderer: this.renderer, world, catalog: this.catalog, physics: this.physics, quality: this.quality.level, env: null, focus: this.rig.focus };
    this.inter = new Interactions({
      world, physics: this.physics, residents: this.residents, home: () => this.home, isGuest: (b) => this._guest?.has(b),
      doorState: (id) => this.doorSt.get(id) || CLOSED, object: (id) => this.objects.get(id), entities: () => this.ents, selfId: () => this.selfId,
    });
    for (const b of world.buildings || []) if (b.initial && b.initial !== 'built') this._buildingState({ id: b.id, state: b.initial, progress: 0 });
    this._roads = [];
    for (const r of world.roads || []) for (let i = 0; i + 1 < r.points.length; i++) this._roads.push([r.points[i], r.points[i + 1], r.width / 2 + (r.sidewalk || 0), ROAD_SOUND[r.surface] || 'stone']);
    this.audio.setWorld(world);
    const s = world.spawn || { x: 0, y: 0, z: 0 };
    this.me.x = s.x; this.me.y = s.y || 0; this.me.z = s.z; this.me.rot = s.rotY || 0;
    this.rig.snap(s.x, s.y || 0, s.z);
    this.beacons = { quest: new Beacon('#ffd35a'), way: new Beacon('#6fd8ff') };
    this.scene.add(this.beacons.quest.group, this.beacons.way.group);
    this._bindInput();
    this.resize();
    addEventListener('resize', () => this.resize());
    addEventListener('town:viewport', () => this.resize());
    document.addEventListener('visibilitychange', () => { this.audio.suspend(document.hidden); this._last = performance.now(); });
  }

  resize() {
    const w = Math.max(1, innerWidth), h = Math.max(1, innerHeight);
    this.renderer.setPixelRatio(this.quality.dpr);
    this.renderer.setSize(w, h);
    this.rig.resize(w / h);
    this._safe('env', (m) => (m.resize ? m.resize(w, h, this.quality.dpr) : m.setSize?.(w, h, this.quality.dpr)));
  }
  applyQuality(q) {
    if (!this.ctx) return;
    this.ctx.quality = q;
    for (const k in this.mod) this._safe(k, (m) => m.setQuality?.(q));
    this.resize();
    this.ui.setQuality(q);
  }

  /** Import + construct one module; a stand-in takes over on any failure. */
  async _load(name, path, cls, Stand, optional = false) {
    const given = this.o.modules?.[name];
    let inst = null;
    if (given !== false) {
      try {
        const C = given || (await import(path))[cls];
        if (!C) throw new Error(`нет экспорта ${cls}`);
        inst = new C(this.ctx);
        if (inst.ready?.then) await Promise.race([inst.ready, sleep(8000)]);
      } catch (e) {
        inst = null;
        if (optional && /import|fetch|module script/i.test(e.message)) console.info(`[core] ${name}: пока нет`); else { console.error(`[core] модуль ${name} не работает:`, e); this.broken[name] = 1; }
      }
    }
    if (!inst && Stand) { inst = new Stand(this.ctx); inst.standIn = true; }
    if (!inst) return null;
    this.mod[name] = inst;
    if (inst.group && !inst.group.parent) this.scene.add(inst.group);
    return inst;
  }
  async _loadVisuals() {
    const step = async (p, text, ...a) => { this.ui.setSplash(p, text); await breathe(); return this._load(...a); };
    this.ctx.env = await step(28, 'Зажигаем солнце…', 'env', './env/index.js', 'Environment', FallbackEnv);
    this._applyClock(); this._applyWeather();
    await step(38, 'Насыпаем холмы и пускаем реку…', 'terrain', './terrain/index.js', 'Terrain', FallbackTerrain);
    await step(52, 'Строим дома…', 'buildings', './buildings/index.js', 'Buildings', FallbackBuildings);
    await step(68, 'Будим жителей…', 'characters', './characters/index.js', 'Characters', FallbackBodies);
    this._readdBodies('characters');
    await step(78, 'Сажаем деревья…', 'nature', './nature/index.js', 'Nature', null);
    this._replayState();
  }
  async _loadRest() {
    await breathe(); await this._load('props', './props/index.js', 'Props', null); this._readdBodies('props');
    await breathe(); await this._load('creatures', './creatures/index.js', 'Creatures', FallbackBodies); this._readdBodies('creatures');
    await breathe(); await this._load('holiday', './holiday/index.js', 'Holiday', null, true);
    await breathe(); await this._load('board', './board/index.js', 'Board', null, true);
    this._replayState();
    this.restLoaded = true; this.quality.hold = 6;
  }
  async _warm() {
    this.rig.update(0.016, this._viewSubject());
    try { await Promise.race([this.renderer.compileAsync(this.scene, this.camera), sleep(5000)]); } catch (e) { this._complain('compile', e); }
    await breathe(); await breathe();
  }
  /** Something in the scene cannot be drawn: find whose it is, hide only that for a while, keep the town on screen. */
  _healRender() {
    const draw = () => { try { this.mod.env.render(); return true; } catch { return false; } };
    this._badFrames = 0;
    for (const k of ['props', 'holiday', 'board', 'creatures', 'characters', 'nature', 'buildings', 'terrain']) {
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
      me.x = g.x; me.y = g.y; me.z = g.z; me.vx = me.vz = me.ox = me.oy = me.oz = me.jump = me.vj = 0; if (!Number.isFinite(me.rot)) me.rot = 0; this.walk = null;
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
    for (const id of this.bstates.keys()) this._applyBuilding(id);
    this._applyHoliday(); this._applyBoard();
    this._applyClock(); this._applyWeather();
    this._wireModules();
  }
  /** Optional extras some modules offer. */
  _wireModules() {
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
    try { this.labels.set(e.id, { name: e.name, job: e.job, quest, self: e.local, kind: e.kind, ...extra }); } catch (x) { this._complain('labels', x); }
  }
  labelPos(id, v) {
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
    on('clock', (m) => { this.clock = { ...m, at: performance.now() }; this._applyClock(); ui.setClock(this._clockView(m)); });
    on('weather', (m) => { const w = m.weather || m; this.weather = w; this._applyWeather(); ui.setWeather(this._weatherView(w)); });
    on('door', (m) => this._doorMsg(m.id, m));
    on('object', (m) => { const { type, id, ...st } = m; if (id.startsWith('q:')) return this._questThing(id, st); const cur = this.objects.get(id) || {}; const was = cur.on; Object.assign(cur, st); this.objects.set(id, cur); this._applyObject(id, cur); if ('on' in st && st.on !== was) this._soundAtObject(id, 'switch'); });
    on('bubble', (m) => this.bubble(m.id, m.text, m.sec, m.emo));
    on('outfit', (m) => { const e = this.ents.get(m.id); if (e) { e.full.outfit = m.outfit; e.state.outfit = m.outfit; } });
    on('slot', (m) => this._slot(m));
    on('unslot', (m) => this._unslot(m));
    on('dialog', (m) => { ui.dialog(m); this.audio.play('open'); this._faceTo(this.ents.get(String(m.npc).startsWith('n:') ? m.npc : `n:${m.npc}`)); });
    on('home_owners', (m) => {
      if (!m.buildingId) return;
      const h = this.home || (this.home = {}); (h.owners ||= {})[m.buildingId] = m.names || [];
      this._safe('buildings', (b) => b.setOwners?.({ [m.buildingId]: m.names || [] })); this._safe('props', (q) => q.setHome?.({ owners: { [m.buildingId]: m.names || [] } }));
      this._housesUI(); ui.homeOwners(m);
    });
    // Nickname and looks come first: until the server is satisfied nothing reaches the world.
    on('create', (m) => { this._setCreating(!(m.done || m.step === 'done' || m.step === 'finish')); ui.create(m); });
    on('holiday', (m) => { this.holiday = m; this._applyHoliday(); ui.holiday(m); this._applyClock(); this._applyWeather(); if (this.clock) ui.setClock(this._clockView(this.clock)); if (this.weather) ui.setWeather(this._weatherView(this.weather)); });
    on('board', (m) => { this.board = m; this._applyBoard(); ui.board(m); });
    on('building_state', (m) => this._buildingState(m));
    on('mayor', (m) => ui.mayor(m));
    on('application', (m) => { ui.application(m); if (m.status) this.audio.play(m.status === 'rejected' ? 'error' : 'success'); });
    on('card', (m) => ui.card(m));
    on('house', (m) => ui.house(m));
    on('quests', (m) => { this.quests = m; ui.quests(m); this._retarget(); for (const e of this.ents.values()) if (e.kind === 'npc') this._label(e); });
    on('event', (m) => ui.event(m.event || m));
    on('event_end', (m) => ui.eventEnd(m.id));
    on('shop', (m) => { ui.shop(m); this.audio.play('open'); });
    on('inventory', (m) => { if (this.self && m.money > (this.self.money ?? Infinity)) this.audio.play('coin'); Object.assign(this.self, { money: m.money ?? this.self.money, xp: m.xp ?? this.self.xp, level: m.level ?? this.self.level, rep: m.rep ?? this.self.rep, items: m.items ?? this.self.items }); ui.inventory(m); if (m.money != null) ui.setMoney(m.money); });
    on('correct', (m) => this._correct(m.pos, m.rot));
    on('vitals', (m) => { this.vitals = m; ui.setVitals(m); if (m.health > 0) this.dead = false; });
    on('home', (m) => { this.home = m; this._applyHome(); });
    on('campaign', (m) => { if (this.campaign && m.day > this.campaign.day) this.audio.play('success'); this.campaign = m; ui.campaign(m); this._retarget(); });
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
      e.name = p.nickname || p.name || e.name; e.full.name = e.name; e.full.look = p.look || p.avatar || e.full.look; if (p.outfit) e.full.outfit = p.outfit;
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
    for (const t of ['chest', 'cook']) on(t, (m) => { ui[t](m); this.audio.play('open'); });
    on('dialog_end', () => ui.closeDialog());
    on('respawned', (m) => { this.dead = false; this._correct(m.pos, m.rot); this.rig.snap(this.me.x, this.me.y, this.me.z, { intro: true }); ui.respawned(m); });
    on('dev_state', (m) => { this.devState = m; });
    on('guest', (m) => this._setGuest(m.buildingId, m.untilAbsHours ?? m.until));
  }

  _welcome(m) {
    const s = m.self || {};
    if (this.creating) this._setCreating(false);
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
    this.addEntity({ ...mine, id: this.selfId, kind: 'player', name: s.name || s.nickname || this.self.nickname, look: s.look || s.avatar || mine.look, outfit: s.outfit || mine.outfit, pos, rot: this.me.rot, anim: 'idle' });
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
    if (m.home) this.net.emit('home', m.home);
    for (const k of ['holiday', 'board', 'mayor']) if (m[k] && typeof m[k] === 'object') this.net.emit(k, { type: k, ...m[k] });
    if (m.vitals) this.net.emit('vitals', m.vitals);
    if (m.quests) this.net.emit('quests', m.quests);
    if (m.campaign) this.net.emit('campaign', m.campaign);
    for (const e of m.events || []) ui.event(e);
    ui.resetChat(m.recentChat || []);
    if (m.online != null) ui.setOnline(m.online?.total ?? m.online);
    ui.map(this.world, () => this.mapEntities());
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
      e.buf.push(m.t, r[1], r[2], r[3], r[4]);
      e.anim = r[5] || 'idle'; e.emo = r[6] || 'neutral'; e.flags = flags; e.prop = r[8] || null; e.lookAt = r[9] || null;
    }
  }

  /** While the New Year tree stands it is winter with snow, whatever the game calendar says. */
  _winter() { return Boolean(this.holiday?.active); }
  _clockView(c) { return c && this._winter() && c.season !== 'winter' ? { ...c, season: 'winter' } : c; }
  _weatherView(w) {
    if (!w || !this._winter()) return w;
    const kind = w.kind === 'rain' || w.kind === 'storm' ? 'snow' : w.kind;
    return { ...w, kind, wet: 0, snow: Math.max(0.85, w.snow || 0), temp: Math.min(-3, w.temp ?? -3) };
  }
  _applyClock() { const c = this._clockView(this.clock); if (c) for (const k in this.mod) this._safe(k, (m) => m.setClock?.(c)); }
  _applyWeather() { const w = this._weatherView(this.weather); for (const k in this.mod) this._safe(k, (m) => m.setWeather?.(w)); }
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
    if (!o) { if (b) { this.scene.remove(b.group); this.things.delete(id); } return; }
    if (!b) { b = new Beacon('#ffe08a'); b.group.scale.set(0.45, 0.5, 0.45); this.scene.add(b.group); this.things.set(id, b); }
    b.st = st; b.set(o); this._pickup(id, b);
  }
  /** The thing to pick up, drawn as itself inside the glow. */
  _pickup(id, b) {
    const st = b.st; if (!st) return;
    if (st.dyn !== 'pickup') { if (b.model) { b.group.remove(b.model); b.model = null; } return; }
    if (b.model || !this.mod.props) return;
    if (!this._buildPickup) {
      if (this._buildPickup === undefined) { this._buildPickup = null; import('./props/index.js').then((m) => { this._buildPickup = m.buildPickup; for (const [i, q] of this.things) this._pickup(i, q); }).catch(() => {}); }
      return;
    }
    try { b.model = this._buildPickup(st.model || st.item || 'parcel'); b.model.scale.set(1 / 0.45, 1 / 0.5, 1 / 0.45); b.model.rotation.y = st.rotY || 0; b.group.add(b.model); } catch (e) { this._complain('pickup', e); }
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
  }

  _applyObject(id, st) {
    if (this.inter.rooms.has(id)) { if ('on' in st) this._safe('buildings', (m) => m.setLight(id, Boolean(st.on))); return; }
    this._safe('buildings', (m) => (m.setObject ? m.setObject(id, st) : m.furniture?.setObject?.(id, st)));
    this._safe('props', (m) => m.setState?.(id, st));
  }
  _soundAtObject(id, snd) {
    const it = this.inter.byId.get(id) || this.inter.items.find((i) => i.ref === id || i.ref === `${id}`);
    if (it && Math.hypot(it.x - this.me.x, it.z - this.me.z) < 14) this.audio.play(snd, it);
  }

  _setCreating(on) {
    this.creating = on; this.walk = null;
    if (this.controls) { this.controls.release(); this.controls.enabled = !on; }
    this.controls?.setJoystick(0, 0);
  }
  // ---- town hall: notice board, New Year, houses that are not there yet ----
  _applyHoliday() {
    const h = this.holiday; if (!h) return;
    this._safe('holiday', (m) => { const f = m.setState || m.setHoliday || m.set; if (f) f.call(m, h); else if (m.group) m.group.visible = Boolean(h.active); });
    // The tree stands where the fountain is.
    const f = (this.world.props || []).filter((p) => /^fountain/.test(p.kind)).sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z))[0];
    if (f) this.inter.hideRef(f.id, Boolean(h.active));
    if (f && this.mod.holiday) this._safe('props', (m) => m.setState?.(f.id, { hidden: Boolean(h.active) }));
  }
  _applyBoard() { const b = this.board; if (b) this._safe('board', (m) => (m.setBoard || m.setText || m.set)?.call(m, b)); }
  _buildingState(m) {
    if (!this.inter.buildings.has(m.id)) return;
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
    this._safe('buildings', (b) => b.setBuildingState?.(id, s.state, s.progress ?? (s.state === 'built' ? 1 : 0), s.style));
    this._safe('board', (b) => b.setBuildingState?.(s));
    // A plot has a peg to apply at, a site has a place to lend a hand.
    const q = s.spot && !(s.state === 'built' && s.paint == null) ? s.spot : null, work = q && s.state !== 'plot';
    this.inter.setDynamic(`site/${id}`, q ? { kind: 'site', x: q.x, y: 0, z: q.z, rotY: q.rotY, label: work ? 'Помочь на стройке' : 'Свободный участок', hint: work ? [s.label, s.hours ? `осталось ${s.hours} ч` : ''].filter(Boolean).join(', ') : 'Подать заявку на дом' } : { gone: true });
    if (q) this.objects.set(`site/${id}`, { work: Boolean(work) }); else this.objects.delete(`site/${id}`);
  }
  _applyHome() {
    const b = this.inter.buildings.get(this.home.buildingId);
    this._homeB = b || null;
    if (b) { const L = b.levels?.[b.levels.length - 1]; this._homeTop = (L ? L.y + (L.h || 3) : 6) + 3.4; }
    try { this.labels?.set('home', b ? { name: 'Мой дом', own: true, house: true } : null); } catch (e) { this._complain('labels', e); }
    const names = {};
    for (const [id, l] of Object.entries(this.home.owners || {})) { const n = this.inter.ownerNames(id); if (n.length) names[id] = n; }
    this._safe('buildings', (m) => (m.setOwners ? m.setOwners(names) : m.setHome?.(this.home)));
    this._safe('props', (m) => m.setHome?.(this.home));
    this._housesUI();
  }
  _housesUI() {
    // Every front door says whose house it is.
    this._plates ||= new Map();
    for (const d of this.inter.doors.values()) {
      if (d.d.kind !== 'entry') continue;
      if (this.inter.absent.has(d.building)) { this._plates.delete(`house:${d.building}`); this.labels?.set(`house:${d.building}`, null); continue; }
      const id = `house:${d.building}`, names = this.inter.ownerNames(d.building), own = this.home?.buildingId === d.building;
      this._plates.set(id, d);
      try { this.labels?.set(id, { name: own ? 'Мой дом' : d.b.access === 'public' ? d.b.name : names.length ? names.join(', ') : 'Свободный дом', house: true }); } catch (e) { this._complain('labels', e); }
    }
    const list = (this.world.buildings || []).map((b) => ({ id: b.id, name: b.name, address: b.address, number: b.number, kind: b.kind, access: b.access, x: b.x, z: b.z, comfort: b.comfort, playerHome: Boolean(b.playerHome), owners: this.inter.ownerNames(b.id) }));
    this.ui.houses(list, this.home?.buildingId || null);
  }
  _setGuest(bid, until) { (this._guest ||= new Map()).set(bid, until || Infinity); }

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
    me.x = x; me.y = y; me.z = z;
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
    this._label(e, { bubble: { text, sec: sec || 4 } });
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
  /** Remember the press for a moment: tapped just before landing it still counts. */
  jump() { this._jumpAsk = JUMP.buffer; }
  _tickJump(dt) {
    const me = this.me;
    this._jumpAsk -= dt; this._jumpRest -= dt;
    const footing = me.y - (this.physics.ground(me.x, me.z, me.y) ?? me.y) < 0.12;
    this._coyote = footing ? JUMP.coyote : this._coyote - dt;
    if (this._jumpAsk > 0 && me.jump === 0 && this._jumpRest <= 0 && this._coyote > 0 && !me.seat && !this.dead && !this.creating && this.rig.mode !== 'free' && !(this.vitals && this.vitals.energy <= 0)) {
      this._jumpAsk = 0; me.vj = JUMP.v; me.jump = 0.001; me.act = null;
      this.net.send('jump', {}); this.audio.play('jump'); this.tg.haptic('light');
    }
    if (me.vj || me.jump > 0) {
      me.jump += me.vj * dt - (JUMP.g * dt * dt) / 2; me.vj -= JUMP.g * dt; // exact parabola at any frame rate
      const L = me.building && this.inter.buildings.get(me.building)?.levels?.[me.level], room = L ? (L.h || 3) - 1.75 : 9; // no heads through ceilings
      if (me.jump > room) { me.jump = Math.max(0.001, room); me.vj = Math.min(0, me.vj); }
      if (me.jump <= 0) { me.jump = 0; me.vj = 0; this._jumpRest = JUMP.rest; this.audio.play('land'); }
    }
  }
  stand() {
    if (!this.me.seat) return;
    if (!this.pendingStand) { this.net.send('stand'); this.pendingStand = performance.now(); }
  }
  setChase(on) { this.rig.setChase(on); try { localStorage.setItem(CKEY, on ? '1' : '0'); } catch { /* private mode */ } return this.rig.chase; }
  /** «Камера за спиной» in the settings window, until the window has its own row (marked data-chase). */
  _chaseRow() {
    const body = document.querySelector('.win--settings .win__body');
    if (!body || body.querySelector('[data-chase]')) return;
    const row = document.createElement('div'), b = document.createElement('button');
    row.className = 'set'; row.dataset.chase = ''; row.append('Камера за спиной', b);
    b.className = 'tog'; b.type = 'button'; b.setAttribute('role', 'switch'); b.setAttribute('aria-label', 'Камера за спиной'); b.setAttribute('aria-checked', String(this.rig.chase));
    b.onclick = () => { b.setAttribute('aria-checked', String(this.setChase(!this.rig.chase))); this.audio.click(); };
    const at = [...body.children].find((x) => x.textContent.startsWith('Камера')); if (at) at.after(row); else body.append(row);
  }
  toggleCamera() { this.audio.click(); this.setCamera(this.rig.mode === 'follow' ? 'free' : 'follow'); }
  setCamera(mode, id = null) {
    this.observe = mode === 'observe' ? id : null;
    if (mode === 'free') this.walk = null;
    this.rig.setMode(mode);
    this.ui.setCameraMode(mode);
    this.ui.setPrompt(null); this.prompt = null;
  }
  observeEntity(id) { const e = this.ents.get(id) || this.ents.get(`n:${id}`); if (e) { this.setCamera('observe', e.id); this.ui.toast(`Наблюдаем: ${e.name}`); } }
  locate(t) {
    if (!t) return this.setWaypoint(null);
    const b = t.id && this.inter.buildings.get(t.id);
    this.setWaypoint({ x: t.x ?? b?.x, y: t.y || 0, z: t.z ?? b?.z, label: t.label || b?.name || b?.address || 'Метка' });
    return undefined;
  }
  setWaypoint(t) {
    this.beacons.way.set(t);
    try { this.labels?.set('wp:way', t ? { name: t.label, kind: 'waypoint' } : null); } catch (e) { this._complain('labels', e); }
  }
  /** The nearest unfinished step of the current task gets a light column. */
  _retarget() {
    let t = null;
    for (const k of this.campaign?.tasks || []) if (!k.done && k.target) { t = k.target; break; }
    if (!t) for (const q of this.quests?.active || []) { const s = (q.steps || []).find((x) => !x.done); if (s?.target) { t = s.target; break; } }
    this.beacons.quest.set(t || null);
    try { this.labels?.set('wp:quest', t ? { name: t.label || 'Задание', kind: 'target' } : null); } catch (e) { this._complain('labels', e); }
  }

  _me() { return this.me; }
  interact() {
    if (this.dead) return;
    if (this.rig.mode !== 'follow') { this.setCamera('follow'); return; }
    if (this.me.seat && !this.prompt) { this.stand(); return; }
    if (this.prompt) this.act(this.prompt);
  }
  act(r) {
    const o = r.target;
    this.walk = null;
    if (!r.allowed) { this.ui.toast(r.why, 'warn'); this.audio.play('error'); this.tg.haptic('warning'); return; }
    this.tg.haptic('light');
    this._faceTo(o.type === 'use' ? { x: o.ox, z: o.oz } : o);
    if (r.sound) this.audio.play(r.sound, o);
    if (r.local === 'player') return this.playerCard(o);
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
    const ceil = vb ? (vb.levels.find((l) => l.level === view.level)?.y ?? 0) + 1.2 : Infinity;
    for (let t = 0.5; t < 160; t += 0.2) {
      const px = o.x + d.x * t, py = o.y + d.y * t, pz = o.z + d.z * t;
      if (py > 14) continue;
      const v = this.rig.buildingAt(px, pz), own = v && vb && v.id === vb.id;
      if (v && !own && this.rig._inside(v, px, py, pz)) return { house: v.b };
      const g = this.physics.ground(px, pz, own ? Math.min(py, ceil) : py);
      if (g != null && py <= g + 0.05) return { x: px, y: g, z: pz };
      if (py < -3) return null;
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
    const hit = this._pickEntity(x, y, 16) || (this.rig.mode === 'follow' && this.inter.pickScreen(x, y, innerWidth, innerHeight, this.camera, this._v, this.me, this.rig.place, 18));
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
  walkTo(goal, run, target) {
    const at = this.physics.locate(goal.x, (goal.y || 0) + 0.05, goal.z)[0];
    if (at && at !== this.me.building && target?.building !== undefined && target.type !== 'door' && !this.inter.mayEnter(at)) { // somebody else's home: go and knock
      const entry = [...this.inter.doors.values()].find((d) => d.building === at && d.d.kind === 'entry');
      if (entry) return this.approach(entry, run);
    }
    if (this.me.seat) { this._afterStand = () => this.walkTo(goal, run, target); this.stand(); return; }
    const path = findPath(this.physics, this.inter, this.me, goal);
    if (!path) { this.ui.toast('Туда не пройти', 'info'); return; }
    if (!path.length) { if (target) this.act(this.inter.describe(target, this.me)); return; }
    this.walk = { path, i: 0, run: run || Math.hypot(goal.x - this.me.x, goal.z - this.me.z) > 14, target, goal, stuck: 0, best: Infinity, tries: 0 };
    this.beacons.tap?.set(goal);
  }

  _autoSteer(dt, out) {
    const w = this.walk, me = this.me;
    if (!w) return false;
    if (w.target && w.target.type === undefined) { // moving creature: re-aim when it wanders off
      if (Math.hypot(w.target.x - me.x, w.target.z - me.z) < (w.target.kind === 'pet' ? 1.3 : 1.7)) { this.walk = null; this.act(this.inter.describe(w.target, me)); return false; }
      if ((w.re = (w.re || 0) + dt) > 1.2) { const s = this.inter.standFor(w.target, me); if (Math.hypot(s.x - w.goal.x, s.z - w.goal.z) > 1) { const t = w.target; if (++w.tries > 12) { this.walk = null; return false; } const n = w.tries; this.walkTo(s, w.run, t); if (this.walk) this.walk.tries = n; return Boolean(this.walk) && this._autoSteer(dt, out); } w.re = 0; }
    }
    let p = w.path[w.i], dx = p[0] - me.x, dz = p[2] - me.z, d = Math.hypot(dx, dz);
    const last = w.i === w.path.length - 1;
    if (d < (last ? 0.12 : 0.3)) {
      if (last) { this.walk = null; if (w.target) this.act(this.inter.describe(w.target, me)); return false; }
      w.i++; w.best = Infinity; w.stuck = 0; p = w.path[w.i]; dx = p[0] - me.x; dz = p[2] - me.z; d = Math.hypot(dx, dz);
    }
    if (d < w.best - 0.05) { w.best = d; w.stuck = 0; } else if ((w.stuck += dt) > 1.1) {
      if (++w.tries > 3) { this.walk = null; return false; }
      const { goal, run, target, tries } = w; this.walkTo(goal, run, target); if (this.walk) this.walk.tries = tries; return false;
    }
    const door = this.inter.doorNear(me.x + (dx / d) * 0.5, me.y, me.z + (dz / d) * 0.5, 0.9);
    if (door && door !== w.target) {
      const ahead = (door.x - me.x) * dx + (door.z - me.z) * dz > 0;
      if (ahead) { this._openDoor(door); if ((this.doorAnim.get(door.id)?.v ?? 0) < 0.65) { out.mag = 0; w.stuck = Math.min(w.stuck, 0.6); return true; } }
    }
    out.x = dx / d; out.z = dz / d; out.mag = 1; out.run = w.run && (d > 1.2 || !last); out.maxStep = d;
    return true;
  }
  _openDoor(door) {
    if (this.doorSt.get(door.id)?.open || this._doorCool > 0 || !this.inter.passable(door, this.me)) return;
    this._doorCool = 0.9; this.net.send('door', { id: door.id });
  }

  // ---- player ----
  _updateSelf(dt) {
    const me = this.me, e = this.ents.get(this.selfId), rig = this.rig, m = this.controls.readMove(this.move);
    if (this.creating) m.mag = 0;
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
        this.walk = null;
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
      const grip = me.jump > 0 ? 2.5 : speed ? 14 : 20; // little control in the air
      me.vx = damp(me.vx, wx * speed, grip, dt); me.vz = damp(me.vz, wz * speed, grip, dt);
      const v = Math.hypot(me.vx, me.vz);
      me.moving = v > 0.15; me.gx = me.gz = 0;
      if (!speed) this._combo = '';
      if (me.act && (me.moving || performance.now() > me.actEnd)) { me.act = null; if (e) e.prop = null; this.ui.action(null); }
      if (me.moving) {
        this._gather();
        const x0 = me.x, y0 = me.y, z0 = me.z, r = this.physics.move(x0, y0, z0, me.vx * dt, me.vz * dt, BODY_R, this._bodies);
        me.x = r[0]; me.y = r[1]; me.z = r[2];
        me.gx = (me.x - x0) / Math.max(dt, 0.004); me.gz = (me.z - z0) / Math.max(dt, 0.004);
        me.oy += y0 - me.y; // steps are climbed smoothly
        const real = Math.hypot(me.x - x0, me.z - z0) / dt;
        me.slope = damp(me.slope, real > 0.3 ? Math.abs(me.y - y0) / dt / real : me.slope, 8, dt);
        if (speed) me.rot = dampAngle(me.rot, Math.atan2(wx, wz), 13, dt);
        me.turn = null;
        if (r[3] && speed) {
          this.pushT += dt;
          if (this.pushT > 0.14) { const d = this.inter.doorNear(me.x + wx * 0.45, me.y, me.z + wz * 0.45, 0.75); if (d) this._openDoor(d); }
          if (real < 0.35) { me.moving = false; me.vx *= 0.7; me.vz *= 0.7; }
        } else this.pushT = 0;
      } else { me.vx = me.vz = 0; me.slope = 0; if (me.turn != null) { me.rot = dampAngle(me.rot, me.turn, 12, dt); if (Math.abs(wrapPi(me.turn - me.rot)) < 0.03) me.turn = null; } }
    }
    this._tickJump(dt);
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
      this._host(e, (c) => c.setState(e.id, s));
    }
    if (!me.seat && !this.dead && !this.creating) {
      const now = performance.now(), a = me.jump > 0.02 ? 'jump' : me.moving ? (me.running ? 'run' : 'walk') : 'idle';
      const changed = a !== this.sentAnim || Math.abs(wrapPi(me.rot - (this.sentRot || 0))) > 0.06;
      if (now - this.lastSend >= MOVE_EVERY && (me.moving || changed)) {
        this.lastSend = now; this.sentAnim = a; this.sentRot = me.rot;
        this.net.send('move', { p: [+me.x.toFixed(3), +me.y.toFixed(3), +me.z.toFixed(3)], r: +me.rot.toFixed(3), a });
      }
    }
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

  _updateRemote(dt) {
    const now = this.net.serverNow();
    this._people.length = 0;
    for (const e of this.ents.values()) {
      if (e.kind !== 'car') this._people.push(e.state.pos);
      if (e.local) continue;
      const b = e.buf;
      b.sample(now, dt);
      e.x = b.x; e.y = b.y; e.z = b.z; e.rot = b.rot;
      if (e.actT > 0) e.actT -= dt;
      const s = e.state, act = e.actT > 0 && LOCO.has(e.anim) && e.anim === 'idle';
      s.pos.set(b.x, b.y, b.z); s.rot = b.rot; this._rideAlong(e, s); s.anim = act ? e.act : e.anim; s.emo = act ? e.actEmo : e.emo; s.talk = Boolean(e.flags & 1); s.prop = e.prop; s.umbrella = Boolean(e.flags & 4); s.lookAt = this._look(e);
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
    if (this.rig.mode === 'follow' && !this.dead && !me.seat) r = this.inter.describe(this.inter.find(me), me);
    this.prompt = r;
    const sig = r ? `${r.id}|${r.label}|${r.icon}|${r.hint}` : '';
    if (sig !== this._psig) { this._psig = sig; this.ui.setPrompt(r ? { icon: r.icon, label: r.label, hint: r.hint, blocked: !r.allowed } : null); }
    // People inside other houses keep their names to themselves.
    const pl = this.rig.place;
    for (const e of this.ents.values()) { let u = false; if (e.flags & 2 && !e.local) { const L = this.physics.locate(e.x, e.y + 0.05, e.z); u = Boolean(L[0]) && (!pl || L[0] !== pl.buildingId || L[1] > pl.level); } e.unseen = u; }
    this.surface = this._surface();
    const place = this._place();
    if (place !== this._pname) { this._pname = place; this.ui.setPlace(place); }
    const w = this.beacons.way.at;
    if (w && Math.hypot(w.x - me.x, w.z - me.z) < 3) { this.setWaypoint(null); this.ui.toast('Вы на месте', 'success'); }
    if (this._guest) for (const [b, u] of this._guest) if (this.clock?.absHours > u) this._guest.delete(b);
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
    const me = this.me, b = me.building && this.inter.buildings.get(me.building);
    if (b) {
      const room = me.room && this.inter.rooms.get(me.room)?.name;
      const t = this.home?.buildingId === b.id ? 'Мой дом' : b.access === 'public' ? b.name : this.inter.ownerNames(b.id).length ? `Дом: ${this.inter.ownerNames(b.id).join(', ')}` : b.address || b.name;
      return room ? `${t} · ${room}` : t;
    }
    for (const z of this.world.zones || []) {
      let c = false; const e = z.poly || [];
      for (let i = 0, j = e.length - 1; i < e.length; j = i++) if ((e[i][1] > me.z) !== (e[j][1] > me.z) && me.x < ((e[j][0] - e[i][0]) * (me.z - e[i][1])) / (e[j][1] - e[i][1]) + e[i][0]) c = !c;
      if (c && z.name) return z.name;
    }
    let best = 'Городок', bd = 9;
    for (const r of this.world.roads || []) if (r.name) for (let i = 0; i + 1 < r.points.length; i++) {
      const [ax, az] = r.points[i], [bx, bz] = r.points[i + 1], dx = bx - ax, dz = bz - az, k = clamp(((me.x - ax) * dx + (me.z - az) * dz) / (dx * dx + dz * dz || 1), 0, 1), d = Math.hypot(me.x - ax - dx * k, me.z - az - dz * k);
      if (d < bd) { bd = d; best = r.name; }
    }
    return best;
  }
  mapEntities() {
    const out = [];
    for (const e of this.ents.values()) out.push({ id: e.id, kind: e.kind, name: e.name, x: e.x, z: e.z, rot: e.rot, self: e.local });
    for (const k of ['quest', 'way']) { const a = this.beacons[k].at; if (a) out.push({ id: `wp:${k}`, kind: k === 'quest' ? 'target' : 'waypoint', name: a.label || '', x: a.x, z: a.z }); }
    return out;
  }

  // ---- loop ----
  _startLoop() {
    if (this._looping) return;
    this._looping = true; this._last = performance.now();
    this.renderer.setAnimationLoop((t) => this._frame(t));
  }
  _frame() {
    if (this.lost) return;
    const now = performance.now(), raw = (now - this._last) / 1000;
    this._last = now;
    const dt = clamp(raw, 0.001, 0.05);
    this.time += dt; this.frame++;
    this.renderer.info.reset();
    this._tickDoors(dt);
    this._updateSelf(dt);
    this._updateRemote(dt);
    this._sane();
    this.rig.update(dt, this._viewSubject());
    this.camera.updateMatrixWorld();
    if ((this._slowT -= dt) <= 0) { this._slowT = 0.15; try { this._slow(); } catch (e) { this._complain('slow', e); } }
    this._safe('buildings', (m) => m.setFocus(this.rig.place, this.camera.position));
    const inB = this.rig.place?.buildingId ?? null;
    if (inB !== this._inB) { this._inB = inB; this._safe('env', (m) => m.setIndoor?.(inB ?? false)); }
    for (const k of UPDATE_ORDER) this._safe(k, (m) => m.update?.(dt));
    for (const b of this.things.values()) b.update(this.time);
    this.beacons.quest.update(this.time); this.beacons.way.update(this.time + 1);
    const a = this._audio;
    a.x = this.rig.focus.x; a.z = this.rig.focus.z; a.yaw = this.rig.yaw; a.night = G.night.value; a.weather = this.weather; a.indoor = Boolean(this.rig.place); a.winter = G.winter.value;
    this.audio.update(dt, a);
    const env = this.mod.env;
    try { env.render(); this._badFrames = 0; } catch (e) { this._complain('env.render', e); if (++this._badFrames >= 3) this._healRender(); }
    if (this._hidden && now > this._hidden.until) { const h = this._hidden; this._hidden = null; h.group.visible = true; this._badFrames = 1; }
    if (this.labels) { try { this.labels.update(this.camera, this._posOf); } catch (e) { this._complain('labels.update', e); } }
    this._ms = this._ms * 0.95 + (performance.now() - now) * 0.05;
    if (this.ready && !document.hidden) this.quality.update(raw);
  }

  // ---- debug ----
  debugApi() {
    const app = this;
    return {
      app,
      state: () => ({ ready: app.ready, connected: app.net.connected, rtt: Math.round(app.net.rtt), self: app.selfId, me: { ...app.me, seat: app.me.seat && { id: app.me.seat.id, slot: app.me.seat.slot, pose: app.me.seat.pose } }, prompt: app.prompt && { label: app.prompt.label, id: app.prompt.id, allowed: app.prompt.allowed, why: app.prompt.why }, place: app._pname, camera: { mode: app.rig.mode, dist: app.rig.effDist, pitch: app.rig.effPitch, yaw: app.rig.yaw, place: app.rig.place && { ...app.rig.place } }, home: app.home?.buildingId, clock: app.clock, weather: app.weather, vitals: app.vitals, corrections: app.corrections || 0, walking: Boolean(app.walk), broken: { ...app.broken }, standIns: Object.keys(app.mod).filter((k) => app.mod[k].standIn) }),
      tp: (x, z, y = 0) => app.net.send('dev', typeof x === 'string' ? { cmd: 'tp', id: x } : { cmd: 'tp', x, y, z }),
      dev: (cmd, p = {}) => app.net.send('dev', { ...p, cmd }),
      setTime: (hour) => app.net.send('dev', { cmd: 'time', hour }),
      setWeather: (kind) => app.net.send('dev', { cmd: 'weather', kind, value: kind }),
      setSeason: (season) => app.net.send('dev', { cmd: 'season', season, value: season }),
      setCam: ({ mode, yaw, pitch, dist, x, z, y = 0, id } = {}) => {
        const r = app.rig;
        if (mode) app.setCamera(mode, id);
        if (yaw != null) r.yaw = r.tYaw = yaw;
        if (pitch != null) r.pitch = r.tPitch = pitch;
        if (dist != null) { r.userDist = dist; r.dist = r.userDist; }
        if (x != null && r.mode === 'free') { r.freeTarget.set(x, y, z); r.focus.set(x, y + 1, z); r.settle = 1; }
      },
      entities: () => [...app.ents.values()].map((e) => ({ id: e.id, name: e.name, x: +e.x.toFixed(2), y: +e.y.toFixed(2), z: +e.z.toFixed(2), anim: e.anim, emo: e.emo, flags: e.flags })),
      walkTo: (x, z, y = 0) => (typeof x === 'string' ? window.__town.use(x) : typeof x === 'object' ? app.walkTo({ y: 0, ...x }, false, null) : app.walkTo({ x, y, z }, false, null)),
      use: (id) => { const o = app.inter.byId.get(id) || app.inter.doors.get(id) || app.ents.get(id); if (o) app.approach(o); return Boolean(o); },
      perf: () => ({ fps: +app.quality.fps.toFixed(1), cpuMs: +app._ms.toFixed(2), calls: app.renderer.info.render.calls, tris: app.renderer.info.render.triangles, geometries: app.renderer.info.memory.geometries, textures: app.renderer.info.memory.textures, dpr: +app.quality.dpr.toFixed(2), quality: app.quality.level, setting: app.quality.setting, gpu: app.quality.gpu }),
    };
  }
}

const CLOSED = Object.freeze({ open: false, locked: false });
const UPDATE_ORDER = ['env', 'terrain', 'nature', 'props', 'buildings', 'holiday', 'board', 'creatures', 'characters'];

if (!window.__TOWN_MANUAL__) {
  const boot = () => {
    const app = new TownApp();
    app.start().then(() => { if (app.dev || /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) window.__town = app.debugApi(); });
  };
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', boot); else boot();
}
