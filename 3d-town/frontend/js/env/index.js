/**
 * Environment: the only owner of renderer settings, sun/moon, sky, shadows, fog, weather, lamps, smoke, post — and the only writer of G.
 *
 *   const env = new Environment(ctx);           // ctx {scene,camera,renderer,world?,physics?,focus?,quality?}
 *   env.setClock(clock); env.setWeather(w);     // server messages; time runs on by itself between them
 *   each frame: env.update(dt); env.render();
 *   env.registerLight({pos,color,intensity,range,group?,isOn?,indoor?}) → {set(o), remove()}
 *        intensity = candela of a three PointLight, decay 2: street lamp 14/9 m, wall lantern 7/6 m, room ceiling 10/8 m, table lamp 4/4 m, fire 9/6 m
 *   env.registerSmoke(pos, isOn) → {remove()}   // chimney mouth, world space
 *   env.setIndoor(true|false|buildingId|null)   // optional; by default found from ctx.focus and building footprints
 *   env.onThunder = (distance01, metres) => {}  // called when the sound should start
 *   env.setQuality(q); env.setResolutionScale(0.6..1); env.resize(w, h, dpr?);
 */
import * as THREE from 'three';
import { G, clamp, damp, terrainHeight } from '../lib/shared.js';
import { E, patchChunks } from './patch.js';
import { SEASONS, solar, lookAt, makeLook } from './timeline.js';
import { Sky, SkyProbe, bakeCloudTexture } from './sky.js';
import { Lights } from './lights.js';
import { Weather, Smoke, insideOBB } from './weather.js';
import { Post } from './post.js';
import { Mirror } from './reflect.js';

// cover: overcast amount, cl: cloud coverage, dark: gloom, dens: fog density, gf: ground fog, haze: sky haze
const KINDS = {
  sunny: { cover: 0, cl: 0.42, dark: 0, dens: 0.0019, gf: 0, haze: 0, rain: 0, snow: 0, wind: 0.25 },
  cloudy: { cover: 0.62, cl: 0.86, dark: 0.12, dens: 0.0030, gf: 0, haze: 0.05, rain: 0, snow: 0, wind: 0.4 },
  rain: { cover: 0.88, cl: 1, dark: 0.6, dens: 0.0065, gf: 0.5, haze: 0.22, rain: 0.85, snow: 0, wind: 0.45 },
  storm: { cover: 1, cl: 1.05, dark: 0.85, dens: 0.0080, gf: 0.5, haze: 0.2, rain: 1, snow: 0, wind: 0.95 },
  fog: { cover: 0.7, cl: 0.75, dark: 0, dens: 0.0145, gf: 1.1, haze: 0.8, rain: 0, snow: 0, wind: 0.08 },
  snow: { cover: 0.74, cl: 0.95, dark: 0.05, dens: 0.0075, gf: 0.35, haze: 0.3, rain: 0, snow: 1, wind: 0.3 },
};
const WKEYS = Object.keys(KINDS.sunny);
const Q = {
  low: { shadow: 1024, range: 26, radius: 0, every: 2, dpr: 1, post: false, env: false },
  medium: { shadow: 2048, range: 38, radius: 1, every: 2, dpr: 1.25, post: true, samples: 0, ssao: false, levels: 4, env: false, air: 8, mirror: { size: 0.3, every: 3, far: 150 } },
  high: { shadow: 3072, range: 50, every: 1, dpr: 2, post: true, samples: 4, ssao: true, levels: 5, env: true, air: 14, mirror: { size: 0.45, every: 2, far: 260 } },
};
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export class Environment {
  constructor(ctx) {
    this.ctx = ctx; const r = this.renderer = ctx.renderer; this.scene = ctx.scene; this.camera = ctx.camera; ctx.env ??= this;
    this.world = ctx.world || {}; this.group = new THREE.Group(); this.group.name = 'environment'; this.scene.add(this.group);
    r.outputColorSpace = THREE.SRGBColorSpace; r.toneMapping = THREE.CustomToneMapping; r.toneMappingExposure = 1;
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap; r.shadowMap.autoUpdate = false; r.info.autoReset = false;

    this.cloudRT = bakeCloudTexture(r);
    this.lights = new Lights(this.group, r, this.world, this.cloudRT.texture);
    patchChunks(this.lights.target, this.cloudRT.texture);
    this.sky = new Sky(this.cloudRT.texture); this.group.add(this.sky.mesh);
    this.probe = null; this.probeT = 0; this.probeKey = -99;
    this.fog = this.scene.fog = new THREE.FogExp2('#cfe6fb', 0.002); this.scene.background = null;

    this.sun = new THREE.DirectionalLight('#fff', 3); this.sun.castShadow = true; this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.03;
    this.hemi = new THREE.HemisphereLight('#bcd2ff', '#a59a68', 1.2);
    this.group.add(this.sun, this.sun.target, this.hemi);
    this.weather = new Weather(this.group); this.smoke = new Smoke(this.group);
    this.weather.onStrike = (k, d) => { const id = setTimeout(() => { this._thunder?.delete(id); this.onThunder?.(k, d); }, d / 0.34 * 1.5); (this._thunder ||= new Set()).add(id); };
    this.onThunder = null;
    this.post = new Post(r); this.mirror = new Mirror(r); this.seeT = 0; this.seeY = null;

    this.look = makeLook(); this.sol = { x: 0.5, evening: 1, sunDir: new THREE.Vector3(0, 1, 0), moonDir: new THREE.Vector3(0, 1, 0) };
    this.hour = 15; this.hourTarget = 15; this.absHours = 15; this.hourSeconds = 120; this.day = 0; this.clockInit = false;
    this.sw = new Float64Array([0, 1, 0, 0]); this.season = 1; this.swInit = false;
    this.w = { ...KINDS.sunny }; this.wt = { ...KINDS.sunny }; this.kind = 'sunny'; this.wetT = 0; this.snowT = 0; this.wInit = false;
    this.indoorOverride = undefined; this.building = null; this.indoorK = 0; this.houses = (this.world.buildings || []);
    this.focus = new THREE.Vector3(); this.lightDir = new THREE.Vector3(0.4, 0.8, 0.4); this.frame = 0; this.scale = 1; this.inner = 1; // inner: size of the picture before the last pass, set by perf; the canvas itself stays (its reallocation stops the game for 200 ms)
    this.frozen = false; this.autoTime = true;
    this._v = new THREE.Vector3(); this._r = new THREE.Vector3(); this._u = new THREE.Vector3(); this._s = new THREE.Vector2(); this._c = new THREE.Color();
    this.groundAt = (x, z, y = 0) => {
      const p = this.ctx.physics; if (p?.ground) { try { const g = p.ground(x, z, y); if (g !== undefined) return g === null ? this.waterAt(x, z) : g; } catch { /* physics not ready */ } }
      return terrainHeight(this.world, x, z);
    };
    this.lampGround = (x, z, y) => terrainHeight(this.world, x, z);
    this.setQuality(ctx.quality || 'high');
    this.update(0);
  }

  waterAt(x, z) {
    for (const b of this.world.water?.bodies || []) {
      let inside = false; const p = b.poly || []; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > z) !== (p[j][1] > z) && x < ((p[j][0] - p[i][0]) * (z - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) inside = !inside;
      if (inside) return this.world.water.level;
    }
    return null;
  }

  // ---- inputs
  setClock(c) {
    if (!c) return;
    const h = c.hour ?? ((c.absHours ?? 15) % 24);
    if (c.absHours !== undefined) this.absHours = c.absHours;
    this.day = c.day ?? Math.floor(this.absHours / 24); if (c.hourSeconds) this.hourSeconds = c.hourSeconds;
    let d = ((h - this.hour + 36) % 24) - 12; this.hourErr = d;
    if (!this.clockInit || Math.abs(d) > 0.6) { this.hour = h; this.hourErr = 0; this.clockInit = true; this.probeT = Math.min(this.probeT, 0.1); }
    const s = typeof c.season === 'number' ? c.season : SEASONS.indexOf(c.season);
    if (s >= 0) { this.season = s; if (!this.swInit) { this.swInit = true; for (let i = 0; i < 4; i++) this.sw[i] = i === s ? 1 : 0; } }
  }
  setWeather(w) {
    if (!w) return; const kind = KINDS[w.kind] ? w.kind : 'sunny'; this.kind = kind;
    Object.assign(this.wt, KINDS[kind]); if (w.wind !== undefined) this.wt.wind = w.wind;
    this.wetT = w.wet ?? (this.wt.rain ? 1 : 0); this.snowT = w.snow ?? (kind === 'snow' ? 0.8 : this.snowT);
    if (!this.wInit) { this.wInit = true; this.snapWeather(); }
  }
  /** Skip the transition (first load, previews). */
  snapWeather() { Object.assign(this.w, this.wt); G.wet.value = this.wetT; G.snow.value = this.snowT; G.wind.value = this.wt.wind; this.weather.rain = this.wt.rain; this.weather.snow = this.wt.snow; for (let i = 0; i < 4; i++) this.sw[i] = i === this.season ? 1 : 0; this.probeT = 0; }
  setIndoor(v) { this.indoorOverride = v === null ? undefined : v; }
  registerLight(o) { return this.lights.register(o); }
  registerSmoke(pos, isOn) { return this.smoke.register(pos, isOn); }

  setQuality(q) {
    this.quality = Q[q] ? q : 'medium'; const c = this.q = Q[this.quality], s = this.sun.shadow;
    s.radius = c.radius ?? 1;
    const type = c.radius === undefined ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    if (this.renderer.shadowMap.type !== type) { this.renderer.shadowMap.type = type; this.scene.traverse((o) => { if (o.material) for (const m of [].concat(o.material)) m.needsUpdate = true; }); }
    if (s.mapSize.x !== c.shadow) { s.mapSize.set(c.shadow, c.shadow); s.map?.dispose(); s.map = null; }
    this.lights.setQuality(this.quality); this.weather.setQuality(this.quality); this.lights.fx.uStreak.value = c.post ? 1 : 0.6; this.lights.fx.uCone.value = c.post && c.air ? 0 : 1;
    this.post.configure({ samples: c.samples || 0, ssao: !!c.ssao, levels: c.levels || 4, air: !!(c.post && c.air) }); this.mirror.configure(c.mirror || null);
    if (!c.post) this.post.free(), (this.post.w = 0);
    if (c.env) { this.probe ||= new SkyProbe(this.renderer, this.sky); this.probeT = 0; } else this.scene.environment = null;
    if (globalThis.devicePixelRatio) this.renderer.setPixelRatio(Math.min(devicePixelRatio, c.dpr) * this.scale);
    this.renderer.shadowMap.needsUpdate = true;
  }
  /** Dynamic resolution hook for the app loop. */
  setResolutionScale(k) { this.scale = clamp(k, 0.5, 1); this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.q.dpr) * this.scale); }
  resize(w, h, dpr) { if (dpr) this.renderer.setPixelRatio(dpr); this.renderer.setSize(w, h); if (this.camera.isPerspectiveCamera) { this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); } }

  // ---- per frame
  update(dt) {
    dt = Math.min(dt, 0.1); G.time.value += dt; const w = this.w, wt = this.wt;
    if (this.autoTime && !this.frozen) { const st = dt / this.hourSeconds, fix = clamp(this.hourErr || 0, -dt * 0.05, dt * 0.05); this.hour = (this.hour + st + fix + 24) % 24; this.hourErr = (this.hourErr || 0) - fix; }
    // weather and seasons drift towards their targets
    let mv = 0; for (let i = 0; i < WKEYS.length; i++) { const k = WKEYS[i]; mv += Math.abs(wt[k] - w[k]); w[k] = damp(w[k], wt[k], k === 'wind' ? 0.5 : 0.28, dt); }
    G.wet.value = damp(G.wet.value, this.wetT, 0.25, dt); G.snow.value = damp(G.snow.value, this.snowT, 0.3, dt);
    G.wind.value = clamp(w.wind * (1 + 0.22 * Math.sin(G.time.value * 0.31) + 0.14 * Math.sin(G.time.value * 0.83 + 1)), 0, 1);
    const wa = 0.64 + 0.35 * Math.sin(G.time.value * 0.013); G.windDir.value.set(Math.cos(wa), Math.sin(wa));
    let sum = 0; for (let i = 0; i < 4; i++) { this.sw[i] = damp(this.sw[i], i === this.season ? 1 : 0, 0.22, dt); if (this.sw[i] < 1e-4) this.sw[i] = 0; sum += this.sw[i]; }
    for (let i = 0; i < 4; i++) { this.sw[i] /= sum; G[SEASONS[i]].value = this.sw[i]; }

    const f = this.ctx.focus; if (f) this.focus.copy(f); else { this.camera.getWorldDirection(this._v); this.focus.copy(this.camera.position).addScaledVector(this._v, 12); this.focus.y = 0; }
    this.findBuilding(dt);

    // sun, moon, palette
    const s = solar(this.hour, this.sw, this.sol), L = lookAt(s.x, s.evening, w.cover, w.dark, this.look), x = s.x;
    const night = 1 - sstep(-0.3, 0.02, x); G.night.value = night;
    const lampLevel = clamp(1 - sstep(0.02, 0.26, x) + sstep(0.35, 0.8, w.dark) * (1 - sstep(0.1, 0.75, x)), 0, 1); G.lamps.value = lampLevel;
    const useMoon = x < -0.07, sunK = sstep(-0.07, 0.05, x), moonK = sstep(-0.07, -0.22, x);
    const D = this.lightDir.copy(useMoon ? s.moonDir : s.sunDir);
    const minY = useMoon ? 0.42 : 0.17; if (D.y < minY) { const k = Math.sqrt((1 - minY * minY) / Math.max(1e-4, D.x * D.x + D.z * D.z)); D.set(D.x * k, minY, D.z * k); }
    const fl = this.weather.flashNow || 0;
    this.sun.color.copy(L.sun); this.sun.intensity = L.si * (useMoon ? moonK : sunK) * (1 - 0.35 * this.indoorK * (useMoon ? 1 : 0)) + fl * 1.2;
    this.sun.intensity *= 1 - 0.8 * w.cover * G.wet.value; // no hard sun glint on wet stone under clouds
    this.sun.shadow.intensity = (0.87 + 0.06 * night) * (1 - 0.5 * w.cover); // a little warm sun bounces into every shadow
    this.hemi.color.copy(L.hs); this.hemi.groundColor.copy(L.hg); this.hemi.intensity = L.hi * (1 + 2.2 * fl);
    // snow bounces cold light from below
    if (G.snow.value > 0.01) { this._c.copy(L.hs); this.hemi.groundColor.lerp(this._c, 0.45 * G.snow.value); if (night < 0.9) this.sun.intensity *= 1 - 0.16 * G.snow.value; }
    if (this.indoorK > 0) { this._c.setRGB(0.95, 0.78, 0.62); this.hemi.groundColor.lerp(this._c, 0.45 * this.indoorK * (1 - 0.5 * night)); }

    // sky
    const u = this.sky.u; this.sky.apply(L); u.uTime.value = G.time.value; u.uWind.value.x += G.windDir.value.x * (0.0008 + 0.0032 * w.wind) * dt; u.uWind.value.y += G.windDir.value.y * (0.0008 + 0.0032 * w.wind) * dt;
    u.uSun.value.copy(s.sunDir); u.uMoon.value.copy(s.moonDir); u.uPhase.value = (((this.day % 8) + 8) % 8) / 8 * 0.7 + 0.18; u.uCover.value = w.cl; u.uFlat.value = clamp(w.cover * 1.1 - 0.2, 0, 1); u.uHaze.value = w.haze; u.uFlash.value = fl; u.uSunVis.value = (1 - w.cover) * sstep(-0.05, 0.0, x);

    // fog takes the horizon colour so the edge of the world melts away
    this.fog.color.copy(L.hor).lerp(L.mid, 0.25 + 0.2 * (1 - w.haze)); this.fog.density = w.dens * (1 + 0.5 * night) / (1 + Math.max(0, this.camera.position.distanceTo(this.focus) - 10) / 38); // far cameras look through more air
    E.fogSun.set(s.sunDir.x, s.sunDir.y, s.sunDir.z, L.gl * 0.55); E.fogGlow.set(L.glow.r, L.glow.g, L.glow.b, w.gf);
    // cloud shadows only when there are gaps between clouds
    const gaps = clamp(1 - Math.abs(w.cl - 0.5) * 2.4, 0, 1) * (1 - w.cover) * (this.quality === 'low' ? 0 : 1);
    const cs = E.cloudSh; cs.x = u.uWind.value.x * 6 % 1; cs.y = u.uWind.value.y * 6 % 1; cs.z = 1 / 170; cs.w = 0.42 * gaps * sstep(0.12, 0.4, x); E.cloudCov.x = 0.80 - w.cl * 0.62;

    this.lights.update(dt, this.focus, this.building?.id ?? null, this.lampGround);
    this.lights.fx.uMist.value = clamp((w.dens - 0.003) / 0.016, 0, 1); this.lights.fx.uFog.value = this.fog.density;
    const fxCol = this.weather.u.uCol.value.copy(L.hor).lerp(L.cl, 0.5); if (w.snow > w.rain) fxCol.lerp(this._c.setRGB(1, 1, 1), 0.45).multiplyScalar(1.15); else fxCol.multiplyScalar(1.05 + 0.5 * night);
    this.weather.update(dt, this.camera, this.focus, { rain: wt.rain, snow: wt.snow, // ramps linearly to exactly 0, see Weather.update
      wind: G.wind.value, storm: this.kind === 'storm' }, this.groundAt, this.house);
    this.smoke.u.uCol.value.copy(L.cl).lerp(L.sun, 0.25).multiplyScalar(0.92); this.smoke.u.uShade.value.copy(L.cs).lerp(L.hs, 0.35).multiplyScalar(0.95); this.smoke.update(dt, w.wind);

    // grading
    const p = this.post.final.uniforms; const ex = L.ex * (1 + 0.10 * this.indoorK); this.renderer.toneMappingExposure = ex; p.expo.value = ex; p.bs.value = L.bs; this.post.bright.uniforms.thr.value = L.bt; p.sat.value = L.sat; p.con.value = L.con;
    p.warm.value.copy(L.warm).lerp(this._c.setRGB(1, 1, 1), 0.35); p.shad.value.setRGB(0.006 + 0.002 * night, 0.005 + 0.004 * night, 0.012 + 0.014 * night); p.vig.value = 0.11 + 0.12 * night;

    const env = L.env * (1 + 0.9 * G.wet.value) * (1 - 0.45 * this.indoorK);
    if (!this.q.env) {
      const c = this._c; E.skyZ.set(L.zen.r, L.zen.g, L.zen.b, env); c.copy(L.hor).lerp(L.mid, 0.3); E.skyH.set(c.r, c.g, c.b, 0); E.skyB.set(L.below.r * 0.47, L.below.g * 0.42, L.below.b * 0.34, 0);
      E.skyS.set(s.sunDir.x, s.sunDir.y, s.sunDir.z, 0); E.skyG.set(L.glow.r * L.gl, L.glow.g * L.gl, L.glow.b * L.gl, 0);
    }
    // reflections: rare, or soon after a noticeable change
    if (this.q.env) {
      this.scene.environmentIntensity = env; this.probeT -= dt;
      const key = x * 9 + w.cover * 5 + w.dark * 2;
      if (this.probeT <= 0 || Math.abs(key - this.probeKey) > 0.9) if (!(this.probeKey !== -99 && this.probeT > 17)) { this.probeT = 20; this.probeKey = key; this.probeDirty = true; }
    }
    this._air(dt, x, night); this.frame++;
  }

  /** How much light the air catches (low sun, mist, snow, dust indoors), and which level surface is near enough to mirror the town. */
  _air(dt, x, night) {
    if (this.post.air) {
      const w = this.w, low = 1 - sstep(0.12, 0.62, x), mist = clamp((w.dens - 0.003) / 0.016, 0, 1), day = 1 - night, k = (0.0005 + 0.0010 * low + 0.0036 * mist + 0.0015 * w.snow) * (1 - 0.75 * w.cover * (1 - mist)) * (0.35 + 0.65 * day) * (1 + 1.6 * this.indoorK);
      this.post.volume.set(this.camera, this.sun, this.lightDir, k, this.lights.pool, 0.0042 * (1 + 2.2 * mist + w.snow + w.rain * 0.8) * Math.max(G.lamps.value, this.indoorK * 0.3) * (1 - 0.6 * this.indoorK), this.focus.y, this.q.air);
    }
    if (!this.q.mirror) return;
    if ((this.seeT -= dt) <= 0) {
      this.seeT = 0.3; this.seeY = null; this.seeTol = 0.02; const wet = G.wet.value > 0.25 && G.snow.value < 0.6, c = this.camera.position;
      if (this.indoorK < 0.5) {
        this.camera.getWorldDirection(this._v); const a = Math.atan2(this._v.x, this._v.z);
        find: for (const r of wet ? [4, 10, 20] : [4, 10, 20, 34, 52, 74]) for (const o of [0, -0.25, 0.25, -0.5, 0.5, -0.8, 0.8]) { const y = this._waterAt(c.x + Math.sin(a + o) * r, c.z + Math.cos(a + o) * r); if (y !== null) { this.seeY = y; break find; } }
        if (this.seeY === null && wet) { const g = this.groundAt(this.focus.x, this.focus.z, this.focus.y); if (g !== null && g !== undefined) { this.seeY = g + 0.01; this.seeTol = 0.35; } }
      }
    }
    this.mirror.want(this.seeY, dt, this.seeTol);
  }
  _waterAt(x, z) {
    const L = this._pools ||= (this.world.water?.bodies || []).map((b) => { let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (const [a, c] of b.poly || []) { x0 = Math.min(x0, a); x1 = Math.max(x1, a); z0 = Math.min(z0, c); z1 = Math.max(z1, c); } return [x0, x1, z0, z1]; });
    return L.some((b) => x > b[0] && x < b[1] && z > b[2] && z < b[3]) ? this.waterAt(x, z) : null;
  }

  findBuilding(dt) {
    const o = this.indoorOverride; let b = null;
    if (o !== false) {
      if (typeof o === 'string') b = this.houses.find((h) => h.id === o) || null;
      else { const c = this.house; if (c && insideOBB(c, this.focus.x, this.focus.z, 0.15)) b = c; else for (let i = 0; i < this.houses.length; i++) if (insideOBB(this.houses[i], this.focus.x, this.focus.z, -0.1)) { b = this.houses[i]; break; } }
    }
    this.house = this.building = b; const t = b || o === true ? 1 : 0; this.indoorK += clamp(t - this.indoorK, -dt * 2, dt * 2);
  }

  /** Shadow box centred between camera focus and view direction, snapped to whole texels in light space. */
  fitShadow() {
    const c = this.sun.shadow.camera, R = this.q.range, D = this.lightDir, res = this.q.shadow, wp = (2 * R) / res;
    if (c.right !== R) { c.left = c.bottom = -R; c.right = c.top = R; c.near = 1; c.far = 190; c.updateProjectionMatrix(); }
    this._r.set(0, 1, 0).cross(D).normalize(); this._u.crossVectors(D, this._r).normalize();
    this.camera.getWorldDirection(this._v); this._v.y = 0; const l = this._v.length(); if (l > 0.01) this._v.multiplyScalar((R * 0.38) / l);
    this._v.add(this.focus);
    const a = Math.round(this._v.dot(this._r) / wp) * wp, b = Math.round(this._v.dot(this._u) / wp) * wp, d = this._v.dot(D);
    const T = this.sun.target.position.copy(this._r).multiplyScalar(a).addScaledVector(this._u, b).addScaledVector(D, d);
    this.sun.position.copy(T).addScaledVector(D, 95); this.sun.target.updateMatrixWorld(); this.sun.updateMatrixWorld();
    this.sun.shadow.normalBias = wp * (1.1 + 0.9 * (1 - D.y)); this.sun.shadow.bias = -0.00025 - 0.00035 * (1 - D.y);
  }

  render() {
    const r = this.renderer; r.info.reset();
    if (this.probeDirty) { this.probeDirty = false; this.scene.environment = this.probe.update(); }
    this.lights.renderMap();
    if (this.frame % this.q.every === 0 || !this.sun.shadow.map) { this.fitShadow(); r.shadowMap.needsUpdate = true; }
    if (!this.q.post) { r.setRenderTarget(null); r.render(this.scene, this.camera); return; }
    r.getDrawingBufferSize(this._s); this.mirror.render(this.scene, this.camera, this._s.x, this._s.y); this.post.resize(Math.max(2, Math.round(this._s.x * this.inner)), Math.max(2, Math.round(this._s.y * this.inner)));
    r.setRenderTarget(this.post.scene); r.render(this.scene, this.camera); this.post.finish(this.camera);
  }

  /** Live clock between server messages. */
  get clock() { const c = this._clk ||= {}; c.hour = this.hour; c.day = this.day; c.season = SEASONS[this.season]; c.hourSeconds = this.hourSeconds; c.absHours = this.day * 24 + this.hour; return c; }
  /** Values other modules or previews may want to read. */
  get state() { return { hour: this.hour, night: G.night.value, lamps: G.lamps.value, sun: this.sun.intensity, building: this.building?.id ?? null, sunHeight: this.sol.x, pool: this.lights.pool.filter((p) => p.e).length, lampMap: this.lights.lit }; }

  dispose() { this._thunder?.forEach(clearTimeout); this.lights.dispose(); this.post.dispose(); this.mirror.dispose(); this.probe?.dispose(); this.cloudRT.dispose(); this.group.removeFromParent(); this.scene.environment = null; this.scene.fog = null; }
}
