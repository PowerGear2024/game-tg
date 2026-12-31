/** Precipitation around the camera (rain streaks, snow flakes), splashes near the focus, lightning bolts, chimney smoke. */
import * as THREE from 'three';
import { G, clamp } from '../lib/shared.js';

const COUNT = { low: [500, 500, 40], medium: [1300, 1400, 100], high: [2400, 2600, 160] };
const NOHOUSE = /* glsl */`
  uniform vec4 uHouse; uniform vec4 uHouseR;
  bool inHouse(vec2 p){ if (uHouse.z <= 0.0) return false; vec2 d = p - uHouse.xy; vec2 l = vec2(d.x * uHouseR.x - d.y * uHouseR.y, d.x * uHouseR.y + d.y * uHouseR.x); return abs(l.x) < uHouse.z && abs(l.y) < uHouse.w; }`;

function instanced(n, seed4 = true) {
  const q = new THREE.PlaneGeometry(1, 1), g = new THREE.InstancedBufferGeometry(); g.index = q.index; g.setAttribute('position', q.attributes.position); g.setAttribute('uv', q.attributes.uv);
  if (seed4) { const a = new Float32Array(n * 4); for (let i = 0; i < a.length; i++) a[i] = Math.random(); g.setAttribute('iSeed', new THREE.InstancedBufferAttribute(a, 4)); }
  g.instanceCount = 0; return g;
}

export class Weather {
  constructor(scene) {
    this.group = new THREE.Group(); this.group.name = 'env-weather'; scene.add(this.group);
    this.rain = 0; this.snow = 0; this.quality = 'high'; this.onStrike = null; this.nextStrike = 5; this.flash = 0;
    const u = this.u = { uTime: { value: 0 }, uWind: { value: new THREE.Vector2() }, uDrift: { value: new THREE.Vector2() }, uCol: { value: new THREE.Color() }, uC: { value: new THREE.Vector3() },
      uHouse: { value: new THREE.Vector4() }, uHouseR: { value: new THREE.Vector4(1, 0, 0, 0) }, uAsp: { value: 1 } };
    // every kind of precipitation has its own amount, so one never lights up the leftovers of the other
    this.aRain = { value: 0 }; this.aSnow = { value: 0 }; const uR = { ...u, uAmt: this.aRain }, uS = { ...u, uAmt: this.aSnow };
    const base = { transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide };
    const tail = '\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n';
    this.rainM = new THREE.Mesh(instanced(2400), new THREE.ShaderMaterial({ ...base, uniforms: uR,
      vertexShader: `attribute vec4 iSeed; uniform float uTime, uAmt; uniform vec2 uWind, uDrift; uniform vec3 uC; varying vec2 vUv; varying float vA; ${NOHOUSE}
        void main(){ vUv = uv; vec3 box = vec3(30.0, 15.0, 30.0); float sp = 13.0 + 5.0 * iSeed.w; vec3 vel = vec3(uWind.x * 5.0, -sp, uWind.y * 5.0);
          vec3 p = iSeed.xyz * box + vec3(uDrift.x * 5.0, -sp * uTime, uDrift.y * 5.0); p = mod(p - uC, box) - box * 0.5 + uC;
          vec3 dir = normalize(vel), eye = p - cameraPosition; float d = length(eye); vec3 side = normalize(cross(dir, eye));
          float len = 0.45 + 0.5 * iSeed.w, w = 0.006 + 0.0011 * d;
          vec3 wp = p + dir * position.y * len + side * position.x * w * 2.0;
          vA = smoothstep(0.7, 2.5, d) * smoothstep(17.0, 9.0, d) * (0.35 + 0.65 * fract(iSeed.w * 7.0)) * uAmt;
          if (inHouse(p.xz)) vA = 0.0; if (vA <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0); }`,
      fragmentShader: `varying vec2 vUv; varying float vA; uniform vec3 uCol; void main(){ float x = 1.0 - abs(vUv.x * 2.0 - 1.0); float a = x * smoothstep(0.0, 0.7, vUv.y) * smoothstep(1.0, 0.85, vUv.y); gl_FragColor = vec4(uCol, a * vA * 0.5); ${tail} }` }));
    this.snowM = new THREE.Mesh(instanced(2600), new THREE.ShaderMaterial({ ...base, uniforms: uS,
      vertexShader: `attribute vec4 iSeed; uniform float uTime, uAmt; uniform vec2 uWind, uDrift; uniform vec3 uC; varying vec2 vUv; varying float vA; ${NOHOUSE}
        void main(){ vUv = uv; vec3 box = vec3(34.0, 16.0, 34.0); float sp = 0.9 + 0.8 * iSeed.w; float ph = iSeed.x * 40.0;
          vec3 p = iSeed.xyz * box + vec3(uDrift.x * 2.2, -sp * uTime, uDrift.y * 2.2); p.xz += vec2(sin(uTime * 0.9 + ph), cos(uTime * 0.7 + ph * 1.7)) * 0.45;
          p = mod(p - uC, box) - box * 0.5 + uC;
          vec4 mv = viewMatrix * vec4(p, 1.0); float d = -mv.z; float s = (0.035 + 0.05 * iSeed.w * iSeed.w) * (1.0 + d * 0.03);
          vA = smoothstep(0.8, 2.2, d) * smoothstep(19.0, 12.0, d) * uAmt * (0.55 + 0.45 * fract(iSeed.w * 9.0));
          if (inHouse(p.xz) || vA <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
          mv.xy += position.xy * s * 2.0; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying vec2 vUv; varying float vA; uniform vec3 uCol; void main(){ float r = length(vUv * 2.0 - 1.0); float a = smoothstep(1.0, 0.25, r); if (a < 0.01) discard; gl_FragColor = vec4(uCol, a * vA * 0.95); ${tail} }` }));
    // splashes: a flat ring and a small upright crown per drop
    const N = 160, ring = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), crown = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
    const pos = new Float32Array(24), uv = new Float32Array(16), kind = new Float32Array(8);
    pos.set(ring.attributes.position.array, 0); pos.set(crown.attributes.position.array, 12); uv.set(ring.attributes.uv.array, 0); uv.set(crown.attributes.uv.array, 8); kind.fill(1, 4);
    const sg = new THREE.InstancedBufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); sg.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); sg.setAttribute('kind', new THREE.BufferAttribute(kind, 1));
    sg.setIndex([0, 2, 1, 2, 3, 1, 4, 6, 5, 6, 7, 5]); this.sp = new THREE.InstancedBufferAttribute(new Float32Array(N * 4).fill(-99), 4); this.sp.setUsage(THREE.DynamicDrawUsage); sg.setAttribute('iP', this.sp); sg.instanceCount = 0;
    this.spT = new Float32Array(N); for (let i = 0; i < N; i++) this.spT[i] = Math.random() * 0.45;
    this.splash = new THREE.Mesh(sg, new THREE.ShaderMaterial({ ...base, uniforms: uR, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      vertexShader: `attribute vec4 iP; attribute float kind; uniform float uTime; varying vec2 vUv; varying float vT, vK;
        void main(){ vUv = uv; vK = kind; vT = clamp((uTime - iP.w) / 0.42, 0.0, 1.0); vec3 p = iP.xyz; p.y += 0.03;
          if (kind < 0.5) p += position * (0.06 + 0.26 * vT); else { vec3 r = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]); p += r * position.x * 0.10 + vec3(0.0, position.y * 0.13 * sin(3.1416 * min(vT * 1.7, 1.0)), 0.0); }
          gl_Position = iP.y < -50.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(p, 1.0); }`,
      fragmentShader: `varying vec2 vUv; varying float vT, vK; uniform vec3 uCol; uniform float uAmt;
        void main(){ float a; vec2 q = vUv * 2.0 - 1.0; if (vK < 0.5) { float r = length(q); a = smoothstep(0.25, 0.0, abs(r - 0.72)) * (1.0 - vT) * 0.75; }
          else { float t = min(vT * 1.7, 1.0); a = smoothstep(0.30, 0.0, abs(abs(q.x) - 0.25 - 0.55 * vUv.y)) * (1.0 - vUv.y * 0.6) * (1.0 - t); }
          gl_FragColor = vec4(uCol * 1.15, a * uAmt * 0.8); ${tail} }` }));
    // lightning
    this.boltG = new THREE.BufferGeometry(); this.boltG.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3 * 6 * 90), 3)); this.boltG.setAttribute('side', new THREE.BufferAttribute(new Float32Array(6 * 90), 1));
    this.boltU = { uA: { value: 0 } };
    this.bolt = new THREE.Mesh(this.boltG, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms: this.boltU,
      vertexShader: 'attribute float side; varying float s; void main(){ s = side; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
      fragmentShader: `varying float s; uniform float uA; void main(){ float e = 1.0 - abs(s); gl_FragColor = vec4((vec3(0.45,0.5,1.0) * e * e * 1.2 + vec3(5.0) * smoothstep(0.72, 0.95, e)) * uA, 1.0); ${tail} }` }));
    for (const m of [this.rainM, this.snowM, this.splash, this.bolt]) { m.frustumCulled = false; m.visible = false; m.raycast = () => {}; this.group.add(m); }
    this.rainM.renderOrder = 80; this.snowM.renderOrder = 80; this.splash.renderOrder = 30; this.bolt.renderOrder = 10;
  }
  setQuality(q) { this.quality = COUNT[q] ? q : 'medium'; }

  strike(cam, power = 1) {
    // somewhere in front of the camera so that it is actually seen
    const f = this._f || (this._f = new THREE.Vector3()); cam.getWorldDirection(f);
    const a = Math.atan2(f.x, f.z) + (Math.random() - 0.5) * 1.3, d = 110 + Math.random() * 130, bx = cam.position.x + Math.sin(a) * d, bz = cam.position.z + Math.cos(a) * d;
    const P = this.boltG.attributes.position, S = this.boltG.attributes.side, sx = Math.cos(a), sz = -Math.sin(a); let v = 0;
    const seg = (x0, y0, x1, y1, w) => { if (v + 6 > P.count) return; const put = (x, y, s) => { P.setXYZ(v, bx + sx * x, y, bz + sz * x); S.setX(v, s); v++; };
      put(x0 - w, y0, -1); put(x0 + w, y0, 1); put(x1 + w, y1, 1); put(x0 - w, y0, -1); put(x1 + w, y1, 1); put(x1 - w, y1, -1); };
    const run = (x, y, w, n, slope) => { for (let i = 0; i < n; i++) { const nx = x + (Math.random() - 0.5) * 9 + slope, ny = y - 4 - Math.random() * 5; seg(x, y, nx, ny, w); if (w > 0.8 && Math.random() < 0.28) run(nx, ny, w * 0.45, 5, (Math.random() - 0.5) * 9); x = nx; y = ny; if (y < -25) break; } };
    run(0, 95, 1.5, 24, (Math.random() - 0.5) * 2);
    for (let i = v; i < P.count; i++) P.setXYZ(i, 0, -999, 0);
    P.needsUpdate = S.needsUpdate = true; this.flash = power; this.flT = 0; this.onStrike?.(clamp((d - 100) / 150, 0, 1), d);
  }

  update(dt, cam, focus, st, groundAt, house) {
    const u = this.u, c = COUNT[this.quality]; u.uTime.value += dt; if (u.uTime.value > 3600) { u.uTime.value -= 3600; this.spT.fill(0); } const t = u.uTime.value;
    this.rain += clamp(st.rain - this.rain, -dt * 0.5, dt * 0.35); this.snow += clamp(st.snow - this.snow, -dt * 0.5, dt * 0.3);
    this.aRain.value = this.rain; this.aSnow.value = this.snow; u.uWind.value.copy(G.windDir.value).multiplyScalar(0.15 + st.wind * 0.9); u.uDrift.value.addScaledVector(u.uWind.value, dt);
    // box centre slightly ahead of the camera, between camera and focus
    u.uC.value.copy(cam.position).lerp(focus, 0.45);
    if (house) { u.uHouse.value.set(house.x, house.z, house.w / 2 + 0.05, house.d / 2 + 0.05); u.uHouseR.value.set(Math.cos(house.rotY), Math.sin(house.rotY), 0, 0); } else u.uHouse.value.z = 0;
    this.rainM.visible = this.rain > 0; this.rainM.geometry.instanceCount = Math.floor(c[0] * Math.min(1, this.rain * 1.4));
    this.snowM.visible = this.snow > 0; this.snowM.geometry.instanceCount = Math.floor(c[1] * Math.min(1, this.snow * 1.4));
    const ns = this.rain > 0.05 ? Math.floor(c[2] * this.rain) : 0; this.splash.visible = ns > 0; this.splash.geometry.instanceCount = ns;
    if (ns) {
      let ch = false; const cx = focus.x * 0.7 + cam.position.x * 0.3, cz = focus.z * 0.7 + cam.position.z * 0.3;
      for (let i = 0; i < ns; i++) if (t > this.spT[i]) {
        const a = Math.random() * 6.283, r = 11 * Math.sqrt(Math.random()), x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
        const y = house && insideOBB(house, x, z) ? null : groundAt(x, z, focus.y + 1);
        this.sp.setXYZW(i, x, y ?? -99, z, t); this.spT[i] = t + 0.42 + Math.random() * 0.12; ch = true;
      }
      if (ch) this.sp.needsUpdate = true;
    }
    if (st.storm) { this.nextStrike -= dt; if (this.nextStrike <= 0) { this.nextStrike = 5 + Math.random() * 11; this.strike(cam, 0.6 + Math.random() * 0.4); } }
    if (this.flash > 0) {
      this.flT += dt; const k = this.flT; // double flicker, then decay
      const a = k < 0.07 ? 1 : k < 0.12 ? 0.25 : k < 0.2 ? 0.9 : Math.max(0, 0.9 - (k - 0.2) * 2.6);
      this.flashNow = a * this.flash; this.bolt.visible = k < 0.32; this.boltU.uA.value = a; if (a <= 0) { this.flash = 0; this.flashNow = 0; this.bolt.visible = false; }
    } else this.flashNow = 0;
  }
}
export function insideOBB(b, x, z, m = 0) {
  const c = Math.cos(b.rotY), s = Math.sin(b.rotY), dx = x - b.x, dz = z - b.z;
  return Math.abs(dx * c - dz * s) < b.w / 2 + m && Math.abs(dx * s + dz * c) < b.d / 2 + m;
}

const PUFFS = 9, CHIM = 64;
export class Smoke {
  constructor(scene) {
    this.list = []; const n = PUFFS * CHIM, g = instanced(n, false);
    this.p = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4); this.s = new THREE.InstancedBufferAttribute(new Float32Array(n * 2), 2); this.p.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iP', this.p); g.setAttribute('iS', this.s);
    this.u = { uTime: { value: 0 }, uWind: { value: new THREE.Vector2() }, uCol: { value: new THREE.Color() }, uShade: { value: new THREE.Color() } };
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: this.u,
      vertexShader: `attribute vec4 iP; attribute vec2 iS; uniform float uTime; uniform vec2 uWind; varying vec2 vUv; varying float vA, vR;
        void main(){ vUv = uv; float t = fract(uTime / 6.5 + iS.x); float on = iP.w; float r = fract(iS.x * 7.3 + iS.y); vR = r;
          vec3 p = iP.xyz; float h = t * (3.6 + 1.2 * r); p.y += h; p.xz += uWind * (t * t * 4.2) + vec2(sin(uTime * 0.7 + iS.x * 30.0), cos(uTime * 0.6 + iS.x * 50.0)) * 0.22 * t;
          float s = (0.20 + 1.05 * pow(t, 0.8)) * (0.75 + 0.5 * r); vec4 mv = viewMatrix * vec4(p, 1.0); float d = -mv.z;
          vA = on * smoothstep(0.0, 0.10, t) * (1.0 - t) * (1.0 - t * 0.35) * smoothstep(130.0, 90.0, d) * smoothstep(1.0, 4.0, d);
          float a = r * 6.28 + t * 1.2; mat2 m = mat2(cos(a), sin(a), -sin(a), cos(a)); mv.xy += m * position.xy * s * 1.7;
          if (vA < 0.004) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; } gl_Position = projectionMatrix * mv; vUv = m * (uv - 0.5); }`,
      fragmentShader: `varying vec2 vUv; varying float vA, vR; uniform vec3 uCol, uShade;
        void main(){ vec2 q = vUv * 2.0; float an = atan(q.y, q.x); float r = length(q) * (1.0 + 0.07 * sin(an * 5.0 + vR * 20.0) + 0.05 * sin(an * 9.0 - vR * 31.0));
          float a = smoothstep(1.0, 0.15, r); if (a < 0.01) discard; float l = clamp(0.55 + q.y * 0.45 + q.x * 0.2, 0.0, 1.0);
          gl_FragColor = vec4(mix(uShade, uCol, l), a * a * vA * 0.62);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }` }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 50; this.mesh.visible = false; this.mesh.raycast = () => {}; this.mesh.name = 'env-smoke'; scene.add(this.mesh);
  }
  register(pos, isOn) {
    const e = { pos, isOn, on: 0, want: 0, t: Math.random() }; this.list.push(e); this.dirty = true;
    return { remove: () => { const i = this.list.indexOf(e); if (i >= 0) this.list.splice(i, 1); this.dirty = true; } };
  }
  update(dt, wind) {
    const L = this.list; this.u.uTime.value += dt; this.u.uWind.value.copy(G.windDir.value).multiplyScalar(0.25 + wind);
    let any = false, ch = this.dirty; this.dirty = false;
    for (let i = 0; i < L.length; i++) { const e = L[i]; e.t -= dt; if (e.t < 0) { e.t = 1; e.want = e.isOn ? +!!e.isOn() : 1; } if (e.on !== e.want) { e.on += clamp(e.want - e.on, -dt * 0.4, dt * 0.4); ch = true; } if (e.on > 0) any = true; }
    this.mesh.visible = any; if (!ch) return;
    let n = 0;
    for (let i = 0; i < L.length && n < PUFFS * CHIM; i++) { const e = L[i]; if (e.on <= 0) continue; for (let k = 0; k < PUFFS; k++, n++) { this.p.setXYZW(n, e.pos.x, e.pos.y, e.pos.z, e.on); this.s.setXY(n, (k + 0.37 * (i % 7) / 7) / PUFFS + i * 0.137, i * 0.31); } }
    this.mesh.geometry.instanceCount = n; this.p.needsUpdate = this.s.needsUpdate = true;
  }
}
