/**
 * Lamp registry. Nearest lit lamps get one of a few real PointLights (cross-faded, with hysteresis);
 * every outdoor lamp that has none is drawn into the lamp map, a top-down irradiance texture that all lit materials read.
 * Bulb halos and wet-ground reflection streaks are two instanced draw calls.
 */
import * as THREE from 'three';
import { G, clamp } from '../lib/shared.js';
import { E } from './patch.js';

const GAIN = 2.15, GAIN_IN = 1.48;   // night exposure of outdoor / indoor lamps
const MAP = 160, RES = 320, MAXI = 256;
const POOL = { low: 2, medium: 4, high: 8 };

export class Lights {
  constructor(scene, renderer, world, cloudTex) {
    this.renderer = renderer; this.list = []; this.pool = []; this.group = new THREE.Group(); this.group.name = 'env-lights'; scene.add(this.group);
    this.timer = 0; this.dirty = true; this.cx = NaN; this.cz = NaN; this.mapT = 0;
    this.rt = new THREE.WebGLRenderTarget(RES, RES, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false });
    const inst = (geo, attrs) => {
      const g = new THREE.InstancedBufferGeometry(); g.index = geo.index; g.setAttribute('position', geo.attributes.position); g.setAttribute('uv', geo.attributes.uv);
      for (const k in attrs) g.setAttribute(k, attrs[k]); g.instanceCount = 0; return g;
    };
    const dyn = (n) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(MAXI * n), n); a.setUsage(THREE.DynamicDrawUsage); return a; };
    const quad = new THREE.PlaneGeometry(2, 2);

    // --- lamp map pass
    this.mPos = dyn(4); this.mCol = dyn(4);
    this.mapGeo = inst(quad, { iPos: this.mPos, iCol: this.mCol });
    this.mapRect = { value: new THREE.Vector4() };
    const add = { transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor };
    const mm = new THREE.ShaderMaterial({ ...add, side: THREE.DoubleSide, uniforms: { uRect: this.mapRect },
      vertexShader: `attribute vec4 iPos, iCol; uniform vec4 uRect; varying vec2 q; varying vec4 vC; varying vec2 vH;
        void main(){ q = position.xy * iPos.w; vC = iCol; vH = vec2(iPos.y, iPos.w); vec2 p = (iPos.xz + q - uRect.xy) * uRect.z * 2.0 - 1.0; gl_Position = vec4(p, 0.0, 1.0); }`,
      fragmentShader: `varying vec2 q; varying vec4 vC; varying vec2 vH;
        void main(){ float r2 = dot(q, q), R2 = max(vH.y * vH.y, 1e-4), rn = r2 / R2; if (rn >= 1.0) discard;
          float h = max(vC.a, 1.0); float d2 = r2 + h * h;
          float edge = 1.0 - smoothstep(0.28, 1.0, rn);
          float att = mix(1.0 / (d2 + 1.4), 1.0 / max(d2, 0.75), 0.65);
          vec3 c = vC.rgb * edge * edge * att; gl_FragColor = vec4(c, (c.r + c.g + c.b) * vH.x); }` });
    this.mapScene = new THREE.Scene(); this.mapCam = new THREE.Camera();
    this.mapMesh = new THREE.Mesh(this.mapGeo, mm); this.mapMesh.frustumCulled = false; this.mapScene.add(this.mapMesh);
    // building footprints cut street light out of rooms
    this.footprints(world?.buildings || []);
    // --- halos and wet streaks share instance buffers
    this.hPos = dyn(4); this.hCol = dyn(4);
    this.fx = { uWet: G.wet, uMist: { value: 0 }, uFog: { value: 0.003 }, uTime: G.time, uNoise: { value: cloudTex }, uStreak: { value: 1 }, uCone: { value: 0 } }; // uCone: a drawn cone of light where the air is not walked through (env/volume.js)
    const glow = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, uniforms: this.fx };
    this.halo = new THREE.Mesh(inst(quad, { iPos: this.hPos, iCol: this.hCol }), new THREE.ShaderMaterial({ ...glow,
      vertexShader: `attribute vec4 iPos, iCol; uniform float uMist, uFog; varying vec2 q; varying vec3 vC;
        void main(){ q = position.xy; vec4 mv = viewMatrix * vec4(iPos.xyz, 1.0); float d = -mv.z;
          float s = iPos.w * (1.0 + 1.15 * uMist) * (1.0 + d * 0.0065); mv.xyz *= 1.0 - min(0.4, d * 0.1) / max(d, 0.1); mv.xy += position.xy * s;
          float f = exp(-d * d * uFog * uFog * 0.42) * smoothstep(0.5, 2.6, d); vC = iCol.rgb * f * (0.52 + 0.46 * uMist); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying vec2 q; varying vec3 vC; uniform float uMist, uCone;
        void main(){ float r = length(q); if (r > 1.0) discard; float e = 1.0 - r;
          float corona = e * e * (0.14 + 0.17 * uMist) + pow(e, 4.0) * 0.16;
          float core = pow(e, 7.5) * 0.88;
          vec3 tint = mix(vC, vC * vec3(1.04, 1.0, 0.92), smoothstep(0.35, 1.0, e));
          gl_FragColor = vec4(tint * (corona + core + uCone * (0.10 + 0.16 * uMist) * smoothstep(0.0, 0.12, -q.y) * (1.0 - smoothstep(0.2, 1.0, -q.y)) * smoothstep(0.10 - 0.55 * q.y, 0.0, abs(q.x))), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }` }));
    this.streak = new THREE.Mesh(inst(quad, { iPos: this.hPos, iCol: this.hCol }), new THREE.ShaderMaterial({ ...glow, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, side: THREE.DoubleSide,
      vertexShader: `attribute vec4 iPos, iCol; varying vec2 q; varying vec3 vC; varying vec3 vP;
        void main(){ q = position.xy; float gy = iCol.a; float h = max(iPos.y - gy, 0.2), H = max(cameraPosition.y - gy, 0.3);
          vec2 to = cameraPosition.xz - iPos.xz; float D = length(to); vec2 dir = to / max(D, 0.01), sd = vec2(-dir.y, dir.x);
          float m = D * h / (H + h);           // where the mirrored lamp meets the ground
          float len = clamp(m * 0.75 + 0.5, 0.6, 9.0), wd = 0.20 + 0.012 * D + 0.06 * m;
          vec2 p = iPos.xz + dir * (m + position.y * len) + sd * position.x * wd;
          float fres = mix(0.35, 1.0, pow(1.0 - H / sqrt(H * H + D * D), 2.0));
          vC = iCol.rgb * fres * smoothstep(75.0, 35.0, D) * smoothstep(1.0, 4.0, D); vP = vec3(p.x, gy + 0.05, p.y); gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0); }`,
      fragmentShader: `varying vec2 q; varying vec3 vC; varying vec3 vP; uniform float uWet, uTime, uStreak; uniform sampler2D uNoise;
        void main(){ float n = texture2D(uNoise, vP.xz * 0.19).g, n2 = texture2D(uNoise, vP.xz * 0.61 + 0.2).r;
          float x = abs(q.x) + (n - 0.5) * 0.42; float a = smoothstep(1.0, 0.0, x) * smoothstep(1.0, 0.12, abs(q.y)); a *= a;
          a *= 0.28 + 1.45 * smoothstep(0.30, 0.72, n2 * 0.6 + n * 0.45);
          a *= 0.94 + 0.06 * sin(uTime * 1.9 + vP.x * 1.7 + vP.z * 1.3);
          gl_FragColor = vec4(vC * a * smoothstep(0.14, 0.82, uWet) * uStreak * 0.56, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }` }));
    this.halo.frustumCulled = this.streak.frustumCulled = false; this.halo.renderOrder = 60; this.streak.renderOrder = 20;
    this.halo.raycast = this.streak.raycast = () => {};
    this.group.add(this.halo, this.streak);
    this.setQuality('high');
  }

  get target() { return this.rt.texture; }

  setQuality(q) {
    const n = POOL[q] || 5;
    while (this.pool.length < n) {
      const l = new THREE.PointLight('#fff', 0, 10, 2); l.position.set(0, -50, 0); l.castShadow = false; this.group.add(l);
      this.pool.push({ light: l, e: null, f: 0, keep: true });
    }
    while (this.pool.length > n) { const s = this.pool.pop(); if (s.e) s.e.w = 0; this.group.remove(s.light); s.light.dispose(); }
    this.dirty = true;
  }

  /** intensity = candela of a three PointLight with decay 2 (street lamp ≈ 14, table lamp ≈ 4); range in metres. */
  /** Street light stays out of these houses; called again when the big city streams other ones in. */
  footprints(bs) {
    if (!bs.length && !this.foot) return;
    const pos = [];
    for (const b of bs) {
      const hw = b.w / 2 - 0.45, hd = b.d / 2 - 0.45, c = Math.cos(b.rotY), s = Math.sin(b.rotY);
      const p = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, -hd], [hw, hd], [-hw, hd]];
      for (const [x, z] of p) pos.push(b.x + x * c + z * s, 0, b.z - x * s + z * c);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    if (this.foot) { this.foot.geometry.dispose(); this.foot.geometry = g; return; }
    const m = this.foot = new THREE.Mesh(g, new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, side: THREE.DoubleSide, transparent: true, blending: THREE.NoBlending, uniforms: { uRect: this.mapRect },
      vertexShader: 'uniform vec4 uRect; void main(){ gl_Position = vec4((position.xz - uRect.xy) * uRect.z * 2.0 - 1.0, 0.0, 1.0); }', fragmentShader: 'void main(){ gl_FragColor = vec4(0.0); }' }));
    m.frustumCulled = false; m.renderOrder = 1; this.mapScene.add(m);
  }
  register({ pos, color = '#ffc37a', intensity = 10, range = 9, group = null, isOn = null, indoor = null, ground = null, halo = null }) {
    isOn ||= indoor ? null : () => G.lamps.value > 0.35; // street lamps follow the evening unless told otherwise
    const e = { pos, color: new THREE.Color(color), intensity, range, group, isOn, indoor: indoor || null, on: 0, w: 0, slot: null, score: 0, want: false, ground, size: halo ?? clamp(0.35 + range * 0.075, 0.4, 1.5), alive: true };
    this.list.push(e); this.timer = 0;
    return { entry: e, set: (o) => { if (o.color !== undefined) e.color.set(o.color); if (o.intensity !== undefined) e.intensity = o.intensity; if (o.range !== undefined) e.range = o.range; this.dirty = true; },
      remove: () => { if (!e.alive) return; e.alive = false; const i = this.list.indexOf(e); if (i >= 0) this.list.splice(i, 1); if (e.slot) { e.slot.e = null; e.slot.f = 0; e.slot.light.intensity = 0; } this.dirty = true; } };
  }

  update(dt, focus, building, groundAt) {
    const L = this.list;
    this.timer -= dt; let moved = false;
    // smooth switching
    for (let i = 0; i < L.length; i++) {
      const e = L[i]; let t = 1; if (e.isOn) t = +e.isOn(); if (!(t >= 0)) t = 0;
      if (Math.abs(t - e.on) > 0.002) { e.on += clamp(t - e.on, -dt * 3, dt * 3); if (!e.indoor) moved = true; } else e.on = t;
    }
    if (this.timer <= 0) {
      this.timer = 0.2;
      for (let i = 0; i < L.length; i++) {
        const e = L[i], p = e.pos, dy = p.y - focus.y; e.want = false;
        if (e.on < 0.02 && !(e.isOn ? e.isOn() : 1)) { e.score = 1e9; continue; }
        if (e.indoor) { if (e.indoor !== building || dy > 3.1 || dy < -0.4) { e.score = 1e9; continue; } }
        else if (building) { e.score = 1e9; continue; }          // street lamps would shine through walls; the lamp map does not
        let d = Math.hypot(p.x - focus.x, dy * 0.6, p.z - focus.z) - Math.min(3, e.range * 0.2);
        if (e.slot) d = d * 0.82 - 0.8;                    // hysteresis
        e.score = d > 42 ? 1e9 : d;
      }
      for (let k = 0; k < this.pool.length; k++) {
        let best = null; for (let i = 0; i < L.length; i++) { const e = L[i]; if (!e.want && e.score < 1e8 && (!best || e.score < best.score)) best = e; }
        if (!best) break; best.want = true;
      }
      for (const s of this.pool) s.keep = !!s.e && s.e.want;
      for (let i = 0; i < L.length; i++) { const e = L[i]; if (!e.want || e.slot) continue; const s = this.pool.find((q) => !q.e); if (!s) break; s.e = e; e.slot = s; s.f = 0; s.keep = true; }
    }
    for (let i = 0; i < this.pool.length; i++) {
      const s = this.pool[i], e = s.e, l = s.light;
      if (!e) { l.intensity = 0; continue; }
      const f = clamp(s.f + (s.keep ? dt : -dt) * 2.2, 0, 1); if (f !== s.f) { s.f = f; if (!e.indoor) moved = true; }
      e.w = s.f;
      l.position.copy(e.pos); l.color.copy(e.color); l.distance = e.range * 1.25; l.intensity = e.intensity * (e.indoor ? GAIN_IN : GAIN) * e.on * s.f;
      if (!s.keep && s.f <= 0) { e.slot = null; e.w = 0; s.e = null; l.intensity = 0; }
    }
    if (moved) this.dirty = true;
    const cx = Math.round(focus.x / 16) * 16, cz = Math.round(focus.z / 16) * 16;
    if (cx !== this.cx || cz !== this.cz) { this.cx = cx; this.cz = cz; this.dirty = true; }
    this.mapT -= dt;
    if (this.dirty) { this.dirty = false; this.fill(groundAt); }
  }

  fill(groundAt) {
    let n = 0, h = 0; const L = this.list, x0 = this.cx - MAP / 2, z0 = this.cz - MAP / 2;
    for (let i = 0; i < L.length; i++) {
      const e = L[i]; if (e.indoor || e.on < 0.003) continue;
      const p = e.pos, r = e.range;
      if (p.x < x0 - r || p.x > x0 + MAP + r || p.z < z0 - r || p.z > z0 + MAP + r) continue;
      if (e.ground === null) e.ground = groundAt(p.x, p.z, p.y);
      const k = e.on * e.intensity;
      if (e.w < 0.999 && n < MAXI) {
        const q = k * GAIN * (1 - e.w);
        this.mPos.setXYZW(n, p.x, p.y, p.z, r); this.mCol.setXYZW(n, e.color.r * q, e.color.g * q, e.color.b * q, p.y - e.ground); n++;
      }
      if (e.size > 0 && h < MAXI) {
        const q = e.on * clamp(0.5 + e.intensity * 0.06, 0.5, 1.8);
        this.hPos.setXYZW(h, p.x, p.y, p.z, e.size); this.hCol.setXYZW(h, e.color.r * q, e.color.g * q, e.color.b * q, e.ground); h++;
      }
    }
    this.mapGeo.instanceCount = n; this.halo.geometry.instanceCount = this.streak.geometry.instanceCount = h;
    this.halo.visible = h > 0; this.mPos.needsUpdate = this.mCol.needsUpdate = this.hPos.needsUpdate = this.hCol.needsUpdate = true;
    this.mapRect.value.set(x0, z0, 1 / MAP, 0);
    E.lampRect.set(x0, z0, 1 / MAP, n ? 1 : 0);
    this.mapNeeds = true; this.lit = n;
  }

  /** Called from render(): draws the lamp map when something changed. */
  renderMap() {
    if (!this.mapNeeds) return; this.mapNeeds = false;
    if (!this.lit) return;
    const r = this.renderer, rt = r.getRenderTarget(), c = this._c || (this._c = new THREE.Color()), a = r.getClearAlpha(), auto = r.shadowMap.autoUpdate, nu = r.shadowMap.needsUpdate;
    r.getClearColor(c); r.setClearColor(0x000000, 0); r.shadowMap.autoUpdate = false; r.shadowMap.needsUpdate = false;
    r.setRenderTarget(this.rt); r.clear(); r.render(this.mapScene, this.mapCam); r.setRenderTarget(rt);
    r.setClearColor(c, a); r.shadowMap.autoUpdate = auto; r.shadowMap.needsUpdate = nu;
  }
  dispose() { this.rt.dispose(); this.group.removeFromParent(); }
}
