/** Fireworks: every shell is a slot of uniforms, every spark a quad stretched along its flight. One draw call, no per-frame uploads. */
import * as THREE from 'three';
import { G, clamp } from '../lib/shared.js';

const SLOTS = 14, PER = 260, RISE = 1.35, SHAPE = { peony: 0, chrys: 1, ring: 2, willow: 3, palm: 4, heart: 5, star: 6, crackle: 7, saturn: 8, text: 9 };
// size m, life s, gravity, trail s, spark width m
const KIND = { peony: [12, 2.4, 2.2, 0.14, 0.30], chrys: [14, 3.0, 1.8, 0.42, 0.21], ring: [12, 2.3, 1.6, 0.14, 0.34], willow: [13, 4.4, 3.4, 0.70, 0.22], palm: [13, 3.0, 4.2, 0.20, 0.40], heart: [10, 2.8, 0.8, 0.07, 0.40], star: [10.5, 2.7, 0.9, 0.07, 0.36], crackle: [12, 2.9, 1.9, 0.06, 0.34], saturn: [11.5, 2.7, 1.5, 0.12, 0.31], text: [13, 4.4, 0.25, 0.03, 0.36] };
const COL = ['#ff2a2a', '#2aff62', '#3a7bff', '#ffc23a', '#ff4fd0', '#3af0ff', '#ff8a1e', '#b06bff', '#ffffff'].map((c) => new THREE.Color(c)), GOLD = new THREE.Color('#ffb648'), WHITE = new THREE.Color('#fff2dc');

export class Fireworks {
  constructor(ctx, quality) {
    this.ctx = ctx; this.left = 0; this.next = 0; this.n = 0; this.queue = []; this.onSound = null; this.t = 0;
    const N = SLOTS * PER, g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    const D = new Float32Array(N * 4), R = new Float32Array(N * 4), T = this.txt = new Float32Array(N * 2); let s = 7; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    // particle j of slot i: interleaved, so that a prefix of the instances thins every shell evenly
    for (let j = 0; j < PER; j++) for (let i = 0; i < SLOTS; i++) { const k = j * SLOTS + i, y = 1 - 2 * ((j * 0.7548777 + i * 0.13) % 1), a = ((j * 0.5698403 + i * 0.37) % 1) * 6.28318, r = Math.sqrt(1 - y * y); D.set([Math.cos(a) * r, y, Math.sin(a) * r, i], k * 4); R.set([rnd(), rnd(), rnd(), (j * 0.6180340 + 0.5 / PER) % 1], k * 4); }
    g.setAttribute('iD', new THREE.InstancedBufferAttribute(D, 4)); g.setAttribute('iR', new THREE.InstancedBufferAttribute(R, 4)); g.setAttribute('iT', this.aT = new THREE.InstancedBufferAttribute(T, 2)); g.instanceCount = N;
    const v4 = () => Array.from({ length: SLOTS }, () => new THREE.Vector4(0, -99, 0, 0)); this.u = { uP: { value: v4() }, uS: { value: v4() }, uK: { value: v4() }, uA: { value: v4() }, uB: { value: v4() }, uT: { value: 0 }, uRes: { value: 800 }, uFogD: { value: 0.003 } };
    const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: this.u,
      vertexShader: `#define TAU 6.28318
        attribute vec4 iD, iR; attribute vec2 iT; uniform vec4 uP[${SLOTS}], uS[${SLOTS}], uK[${SLOTS}], uA[${SLOTS}], uB[${SLOTS}]; uniform float uT, uRes, uFogD; varying vec3 vC; varying vec3 q;
        vec3 at(vec3 o, vec3 d, float R, float gr, float t){ float e = (1.0 - exp(-2.6 * t)) / 0.94; return o + d * R * e - vec3(0.0, gr * max(0.0, t - 0.25) * max(0.0, t - 0.25) * 0.42, 0.0); }
        void main(){
          int i = int(iD.w + 0.5); vec4 P = uP[i], S = uS[i], K = uK[i]; float t = uT - P.w, life = S.z, R = S.y, sh = S.x; vC = vec3(0.0); q = vec3(position.xy, 0.0); gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          if (t > life * 1.05 || t < -${RISE.toFixed(2)}) return;
          vec3 a, b; float w = K.z, br = 1.0; vec3 col;
          if (t < 0.0) {                                        // the shell climbs, dropping sparks
            float n = iR.w * ${PER}.0; if (n > 26.0) return; float ag = n * 0.028, u = clamp((t - ag) / ${RISE.toFixed(2)} + 1.0, 0.0, 1.0), h = 1.0 - (1.0 - u) * (1.0 - u); if (t - ag < -${RISE.toFixed(2)}) return;
            vec3 base = vec3(P.x + K.w, 1.0, P.z + K.w * 0.6); a = mix(base, P.xyz, h); a.x += sin(u * 19.0 + S.w) * 0.12; a += (iR.xyz - 0.5) * ag * 0.9; a.y -= ag * ag * 3.0; b = a - vec3(0.0, 0.5 * (1.0 - u) + 0.1, 0.0); w = 0.10; br = (n < 1.0 ? 2.6 : 0.9) * exp(-ag * 3.4); col = vec3(1.0, 0.72, 0.36);
          } else {
            vec3 d = iD.xyz; float sp = 0.90 + 0.10 * iR.x, tt = t; vec3 F = vec3(sin(S.w), 0.0, cos(S.w)), X = vec3(F.z, 0.0, -F.x); col = mix(uA[i].rgb, uB[i].rgb, smoothstep(0.15, 0.75, t / life));
            if (sh < 0.5) { if (iR.y < 0.25) { sp *= 0.5; col = uB[i].rgb; } }
            else if (sh < 1.5) { sp = 0.55 + 0.45 * sqrt(iR.x); }
            else if (sh < 2.5) { float g = iR.w * TAU; vec3 tl = normalize(vec3(sin(S.w * 3.0) * 0.5, 1.0, cos(S.w * 5.0) * 0.6)), ax = normalize(cross(tl, F)); d = ax * cos(g) + cross(tl, ax) * sin(g); sp = 0.97 + 0.03 * iR.x; if (iR.y < 0.3) { d = iD.xyz; sp = 0.35; col = uB[i].rgb; } }
            else if (sh < 3.5) { d.y = d.y * 0.8 + 0.25; sp = 0.65 + 0.35 * iR.x; tt = t; }
            else if (sh < 4.5) { float n = floor(iR.w * 13.0), g = n * 2.39996 + S.w, y = 0.15 + 0.75 * fract(n * 0.618); d = vec3(cos(g) * sqrt(1.0 - y * y), y, sin(g) * sqrt(1.0 - y * y)) + (iR.xyz - 0.5) * 0.09; tt = max(0.0, t - iR.y * 0.6); sp = 1.0; br = 1.0 - iR.y * 0.75; }
            else if (sh < 5.5) { float g = iR.w * TAU, sg = sin(g); vec2 h = vec2(16.0 * sg * sg * sg, 13.0 * cos(g) - 5.0 * cos(2.0 * g) - 2.0 * cos(3.0 * g) - cos(4.0 * g)) / 17.0; d = X * h.x + vec3(0.0, h.y + 0.1, 0.0); sp = iR.y < 0.72 ? 1.0 : 0.72; d += (iR.xyz - 0.5) * 0.05; }
            else if (sh < 6.5) { float g = iR.w * 10.0, f = fract(g), n = floor(g), r0 = mod(n, 2.0) < 0.5 ? 1.0 : 0.42, r1 = 1.42 - r0, g0 = n * TAU / 10.0, g1 = g0 + TAU / 10.0; vec2 h = mix(vec2(sin(g0), cos(g0)) * r0, vec2(sin(g1), cos(g1)) * r1, f); d = X * h.x + vec3(0.0, h.y, 0.0) + (iR.xyz - 0.5) * 0.04; sp = iR.y < 0.75 ? 1.0 : 0.6; }
            else if (sh < 7.5) { sp = 0.35 + 0.65 * iR.x; float k = floor(uT * 17.0) + iR.y * 91.0; br = t < life * 0.3 ? 1.0 : step(0.72, fract(sin(k * 12.9898) * 43758.5453)) * 4.2; if (t > life * 0.3) col = vec3(1.0, 0.9, 0.7); }
            else if (sh < 8.5) { if (iR.y < 0.42) { float g = iR.w * TAU; vec3 tl = normalize(vec3(sin(S.w) * 0.45, 1.0, cos(S.w) * 0.45)), ax = normalize(cross(tl, F)); d = ax * cos(g) + cross(tl, ax) * sin(g); sp = 1.25; col = uB[i].rgb; } else sp = 0.62 + 0.04 * iR.x; }
            else { d = X * iT.x + vec3(0.0, iT.y, 0.0); sp = 1.0; if (iT.x < -8.0) return; }
            float grow = min(1.0, t * 5.0); b = at(P.xyz, d * sp, R, K.x, tt); a = at(P.xyz, d * sp, R, K.x, max(0.0, tt - K.y * grow));
            float f = t / life; br *= exp(-f * f * 3.2) * smoothstep(1.02, 0.80, f) * (1.0 + 5.0 * exp(-t * 9.0)); if (sh < 7.0 || sh > 8.0) br *= 0.78 + 0.45 * sin(uT * (11.0 + 9.0 * iR.y) + iR.x * 40.0) * smoothstep(0.35, 0.7, f);
          }
          vec4 ca = viewMatrix * vec4(a, 1.0), cb = viewMatrix * vec4(b, 1.0); float dist = -cb.z; if (dist < 1.0 || -ca.z < 1.0) return;
          float px = w * projectionMatrix[1][1] * uRes * 0.5 / dist, gr2 = max(1.0, 1.1 / max(px, 1e-3)); w *= gr2; br /= mix(1.0, gr2, 0.6);
          vec2 pa = ca.xy / -ca.z, pb = cb.xy / -cb.z, dv = pb - pa; float l = length(dv); vec2 e = l > 1e-5 ? dv / l : vec2(0.0, 1.0), nn = vec2(-e.y, e.x); vec4 mv = mix(ca, cb, position.y); float side = position.x * w; mv.xy += nn * side + e * (position.y * 2.0 - 1.0) * w;
          q = vec3(position.x, position.y, w * 2.0 / (l * dist + 2.0 * w)); vC = col * br * exp(-dist * dist * uFogD * uFogD * 0.35); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying vec3 vC; varying vec3 q; void main(){ float e = max(q.z, 1e-3); float y = q.y > 1.0 - e * 0.5 ? (q.y - (1.0 - e * 0.5)) / (e * 0.5) : 0.0; float r = length(vec2(q.x, y)), tail = mix(0.0, 1.0, pow(clamp(q.y / (1.0 - e * 0.5), 0.0, 1.0), 1.7)); float k = max(0.0, 1.0 - r); k = k * k * tail; if (k < 0.002) discard;
          gl_FragColor = vec4(mix(vC, vec3(dot(vC, vec3(0.4))), 0.35 * k * k) * k * 9.0, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }` });
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 60; this.warm = 3; this.mesh.name = 'holiday-fireworks'; this.mesh.raycast = () => {};
    const sz = new THREE.Vector2(); this.mesh.onBeforeRender = (r, sc) => { const t = r.getRenderTarget(); this.u.uRes.value = t ? t.height : r.getDrawingBufferSize(sz).y; if (sc.fog?.density) this.u.uFogD.value = sc.fog.density; };
    this.slots = Array.from({ length: SLOTS }, () => ({ end: -1, boom: 0, done: true, col: new THREE.Color() })); this.flash = [];
    if (ctx.env?.registerLight) for (let i = 0; i < 2; i++) { const l = { pos: new THREE.Vector3(0, 13, -4 + i * 8), k: 0, c: new THREE.Color(), slot: -1 }; l.h = ctx.env.registerLight({ pos: l.pos, color: '#ffffff', intensity: 0, range: 46, halo: 0, isOn: () => l.k > 0.01 }); this.flash.push(l); }
    this.setQuality(quality);
  }
  setQuality(q) { this.per = q === 'low' ? 110 : q === 'medium' ? 180 : PER; this.max = q === 'low' ? 6 : q === 'medium' ? 10 : SLOTS; this.mesh.geometry.instanceCount = this.per * SLOTS; this.text(this.word || '2027'); }
  /** Points of a word for the `text` shell. */
  text(word) {
    this.word = word; const c = document.createElement('canvas'), W = c.width = 200, H = c.height = 64, x = c.getContext('2d', { willReadFrequently: true }); x.font = '900 60px system-ui,Arial,sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#fff'; x.fillText(word, W / 2, H / 2 + 3, W - 8);
    const d = x.getImageData(0, 0, W, H).data, on = []; for (let j = 0; j < W * H; j++) if (d[j * 4 + 3] > 120) on.push(j);
    // even filling: every next point is the one that is farthest from the chosen (of a few tries); odd slots take the other half
    const n = this.per * 2, rnd = Math.random, got = []; for (let j = 0; j < n && on.length; j++) { let best = 0, bd = -1; for (let q = 0; q < 14; q++) { const c = on[(rnd() * on.length) | 0], cx = c % W, cy = (c / W) | 0; let d = 1e9; for (const [gx, gy] of got) { const e = (gx - cx) ** 2 + (gy - cy) ** 2; if (e < d) d = e; } if (d > bd) { bd = d; best = [cx, cy]; } } got.push(best); }
    for (let j = 0; j < PER; j++) for (let i = 0; i < SLOTS; i++) { const g = j < this.per ? got[j * 2 + (i & 1)] : null; this.txt.set(g ? [(g[0] - W / 2) / 90, (H / 2 - g[1]) / 90] : [-9, 0], (j * SLOTS + i) * 2); } this.aT.needsUpdate = true;
  }
  /** Fire for `sec` seconds; the first volley writes the year in the sky. */
  start(sec = 60, word) { if (word && word !== this.word) this.text(word); if (this.left <= 0) { this.next = 0; this.n = 0; if (word) this.queue.push(['text', 0.6], ['peony', 0.9], ['peony', 1.1]); } this.left = Math.max(this.left, sec); this.mesh.visible = true; }
  stop() { this.left = 0; this.queue.length = 0; }
  launch(kind, delay = 0, twin = null) {
    const i = this.slots.findIndex((s, k) => k < this.max && this.t > s.end && (!twin || (k & 1) !== (twin.i & 1))); if (i < 0) return false; const s = this.slots[i], cam = this.ctx.camera, K = KIND[kind], r = Math.random, f = new THREE.Vector3(); cam.getWorldDirection(f); const yaw = Math.atan2(f.x, f.z), look = r() < 0.8 || kind === 'text', spread = clamp(0.42 * (cam.aspect || 1), 0.12, 0.62);
    const away = this.away(cam), base = this.tree?.y || 0, lift = this.tall ? 7 : 0;
    let a = yaw + (look ? (r() * 2 - 1) * (kind === 'text' ? 0.05 : spread) : r() * 6.28), d = kind === 'text' ? 62 : 46 + r() * 30, up = Math.max(f.y, -0.25) * d, y = clamp(cam.position.y + up + d * (0.12 + r() * 0.26) + (kind === 'text' ? 4 : 0), base + lift + 19, base + lift + 46);
    const small = clamp((cam.aspect || 1) * 1.15, 0.62, 1), c1 = kind === 'willow' ? GOLD : kind === 'palm' ? (r() < 0.6 ? GOLD : COL[(r() * 9) | 0]) : kind === 'heart' ? COL[r() < 0.7 ? 0 : 4] : kind === 'text' ? GOLD : COL[(r() * 9) | 0], c2 = kind === 'heart' || kind === 'text' ? WHITE : kind === 'willow' ? new THREE.Color('#ff8420') : COL[(r() * 9) | 0];
    if (kind === 'text') { const T = this.tree, ta = T ? Math.atan2(T.x - cam.position.x, T.z - cam.position.z) : 9, o = Math.atan2(Math.sin(ta - yaw), Math.cos(ta - yaw)); if (Math.abs(o) < 0.35 && cam.aspect > 1.2) a = yaw + (o > 0 ? -0.33 : 0.33); if (twin) a = twin.a; }
    if (away) { a = Math.atan2(this.tree.x - cam.position.x, this.tree.z - cam.position.z) + (r() - 0.5) * (kind === 'text' ? 0.06 : 0.5); d = Math.min(away, 170) * (0.9 + 0.25 * r()); y = Math.max(y, cam.position.y + d * 0.2); if (twin) a = twin.a; }
    const t0 = this.t + delay + RISE, x = cam.position.x + Math.sin(a) * d, z = cam.position.z + Math.cos(a) * d; this.u.uP.value[i].set(x, y, z, t0); this.u.uS.value[i].set(SHAPE[kind], K[0] * small * (kind === 'text' ? 1 : 0.8 + r() * 0.35), K[1], kind === 'heart' || kind === 'star' || kind === 'text' ? a + Math.PI : r() * 6.28); this.u.uK.value[i].set(K[2], K[3], K[4], (r() - 0.5) * 8); this.u.uA.value[i].set(c1.r, c1.g, c1.b, 0); this.u.uB.value[i].set(c2.r, c2.g, c2.b, 0);
    Object.assign(s, { end: t0 + K[1] * 1.06, boom: t0, done: false, kind, x, y, z, cr: false }); s.col.copy(c1); s.i = i; s.a = a; if (twin) { this.u.uP.value[i].copy(this.u.uP.value[twin.i]); this.u.uS.value[i].copy(this.u.uS.value[twin.i]); s.done = true; } else { this._snd('firework_launch', s); if (kind === 'text') this.launch('text', delay, s); } return true;
  }
  /** Farther than 130 m from the tree the salute stands over the square, not around the viewer. → metres or 0 */
  away(cam) { const T = this.tree, d = T ? Math.hypot(T.x - cam.position.x, T.z - cam.position.z) : 0; return d > 130 ? d : 0; }
  _snd(k, s) { const d = Math.hypot(s.x - this.ctx.camera.position.x, s.z - this.ctx.camera.position.z); this.onSound?.(k, { x: s.x, y: s.y, z: s.z }, d); }
  update(dt) {
    if (!this.mesh.visible) return; this.t += dt; this.u.uT.value = this.t;
    if (this.left > 0) {
      this.left -= dt; this.next -= dt; const end = this.left < 12;   // the finale is denser
      if (this.queue.length && this.next <= 0) { const [k, w] = this.queue.shift(); this.launch(k); this.next = w; }
      else if (this.next <= 0) { const R = ['peony', 'chrys', 'ring', 'willow', 'palm', 'heart', 'star', 'crackle', 'saturn']; this.n++; const v = this.n % 7 === 0 ? 4 : this.n % 3 === 0 ? 2 : 1, k = R[(this.n * 4 + ((Math.random() * 3) | 0)) % R.length]; for (let i = 0; i < v; i++) this.launch(v > 2 ? (this.n % 2 ? 'willow' : 'peony') : k, i * 0.16); if (this.n % 24 === 0) this.launch('text', 0.3); this.next = end ? 0.35 : v > 2 ? 2.4 : 0.45 + Math.random() * 0.75; }
    }
    let live = this.left > 0;
    for (const s of this.slots) { if (this.t < s.end) live = true; if (!s.done && this.t >= s.boom) { s.done = true; this._snd('firework_burst', s); const l = this.flash[0]?.k <= (this.flash[1]?.k ?? 9) ? this.flash[0] : this.flash[1]; if (l) { l.k = 1; l.c.copy(s.col).lerp(WHITE, 0.35); const T = this.tree || { x: 0, y: 0, z: 0 }; l.pos.set(T.x + clamp((s.x - T.x) * 0.22, -10, 10), T.y + 13, T.z + clamp((s.z - T.z) * 0.22, -12, 12)); } } if (s.done && s.kind === 'crackle' && !s.cr && this.t > s.boom + 1) { s.cr = true; this._snd('firework_crackle', s); } }
    for (const l of this.flash) { l.k *= Math.exp(-dt * 3.4); if (l.k < 0.01) l.k = 0; l.h?.set?.({ intensity: 620 * l.k, color: l.c }); }
    this.warm = Math.max(0, this.warm - Math.min(dt, 0.05)); if (!live && !this.warm) this.mesh.visible = false; // in the scene from the start: shaders are ready long before midnight
  }
  dispose() { for (const l of this.flash) l.h?.remove?.(); this.mesh.geometry.dispose(); this.mesh.material.dispose(); this.mesh.removeFromParent(); }
}
