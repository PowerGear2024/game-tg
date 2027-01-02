/** Hand-made post chain: HDR scene → 4-level bloom → one full-screen pass (FXAA, bloom, AO, exposure, tone curve, grade, vignette, dither). */
import * as THREE from 'three';
import { TONE_GLSL } from './patch.js';
import { Volume } from './volume.js';

const VS = 'varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const pass = (fs, uniforms, extra = {}) => new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: fs, uniforms, depthTest: false, depthWrite: false, toneMapped: false, ...extra });

export class Post {
  constructor(renderer) {
    this.r = renderer; this.w = this.h = 0; this.samples = 0; this.volume = null; this.air = false; this.ssao = false; this.levels = 4;
    const tri = new THREE.BufferGeometry(); tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.quad = new THREE.Mesh(tri, null); this.quad.frustumCulled = false; this.sc = new THREE.Scene(); this.sc.add(this.quad); this.cam = new THREE.Camera();
    const gl = renderer.getContext(); this.small = !!gl.getExtension('EXT_color_buffer_float');
    const V2 = () => ({ value: new THREE.Vector2() });
    this.bright = pass(/* glsl */`varying vec2 vUv; uniform sampler2D tex; uniform vec2 px; uniform float thr;
      vec3 s(vec2 o){ vec3 c = min(texture2D(tex, vUv + o * px).rgb, vec3(24.0)); float l = max(c.r, max(c.g, c.b)); float k = max(0.0, l - thr); k = k * k / (k + 0.35); c *= k / max(l, 1e-4); return c / (1.0 + max(c.r, max(c.g, c.b)) * 0.25); }
      void main(){ vec3 c = s(vec2(-1.0,-1.0)) + s(vec2(1.0,-1.0)) + s(vec2(-1.0,1.0)) + s(vec2(1.0,1.0)); gl_FragColor = vec4(c * 0.25, 1.0); }`, { tex: { value: null }, px: V2(), thr: { value: 1 } });
    this.down = pass(/* glsl */`varying vec2 vUv; uniform sampler2D tex; uniform vec2 px;
      void main(){ vec3 c = texture2D(tex, vUv).rgb * 4.0; c += texture2D(tex, vUv + px * vec2(-1.0,-1.0)).rgb + texture2D(tex, vUv + px * vec2(1.0,-1.0)).rgb + texture2D(tex, vUv + px * vec2(-1.0,1.0)).rgb + texture2D(tex, vUv + px).rgb; gl_FragColor = vec4(c / 8.0, 1.0); }`, { tex: { value: null }, px: V2() });
    this.up = pass(/* glsl */`varying vec2 vUv; uniform sampler2D tex; uniform vec2 px; uniform float k;
      void main(){ vec3 c = vec3(0.0); c += texture2D(tex, vUv + px * vec2(-1.0,0.0)).rgb + texture2D(tex, vUv + px * vec2(1.0,0.0)).rgb + texture2D(tex, vUv + px * vec2(0.0,1.0)).rgb + texture2D(tex, vUv + px * vec2(0.0,-1.0)).rgb;
        c += 2.0 * (texture2D(tex, vUv + px * vec2(-0.5,0.5)).rgb + texture2D(tex, vUv + px * vec2(0.5,0.5)).rgb + texture2D(tex, vUv + px * vec2(-0.5,-0.5)).rgb + texture2D(tex, vUv + px * vec2(0.5,-0.5)).rgb); gl_FragColor = vec4(c / 12.0 * k, 1.0); }`,
      { tex: { value: null }, px: V2(), k: { value: 1 } }, { transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendEquation: THREE.AddEquation });
    this.ao = pass(/* glsl */`varying vec2 vUv; uniform sampler2D dep; uniform vec2 px; uniform vec4 cam; uniform float rad;
      float lin(vec2 u){ float z = textureLod(dep, u, 0.0).x * 2.0 - 1.0; return 2.0 * cam.x * cam.y / (cam.y + cam.x - z * (cam.y - cam.x)); }
      void main(){ vec2 uv = (floor(gl_FragCoord.xy) * 2.0 + 0.5) * px; float z = lin(uv); if (z > 70.0) /* uv, d: exact pixel centres. vUv falls on the border of two pixels here and phones round it either way: stripes across the floor */ { gl_FragColor = vec4(1.0); return; }
        vec2 dz = vec2(0.0); { float a = lin(uv + vec2(px.x, 0.0)) - z, b = z - lin(uv - vec2(px.x, 0.0)); dz.x = abs(a) < abs(b) ? a : b; a = lin(uv + vec2(0.0, px.y)) - z; b = z - lin(uv - vec2(0.0, px.y)); dz.y = abs(a) < abs(b) ? a : b; }
        float n = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715)))) * 6.2831853;
        float R = clamp(rad * cam.z / z, 3.0 * px.y, 0.09); float o = 0.0;
        for (int i = 0; i < 10; i++) { float fi = float(i) + 0.5; float a = fi * 2.399963 + n, r = R * sqrt(fi / 10.0); vec2 d = floor(vec2(cos(a) * cam.w, sin(a)) * r / px + 0.5) * px;
          float zs = lin(uv + d); float pl = z + dot(d / px, dz); float df = pl - zs - 0.02 - 0.004 * z; o += smoothstep(0.0, 0.18, df) * smoothstep(rad * 3.0, rad, df); }
        gl_FragColor = vec4(vec3(1.0 - o / 10.0), 1.0); }`, { dep: { value: null }, px: V2(), cam: { value: new THREE.Vector4() }, rad: { value: 0.55 } });
    this.final = pass(/* glsl */`varying vec2 vUv; uniform sampler2D tex, blo, aoT, volT; uniform float volK; uniform vec2 px, apx; uniform float expo, bs, sat, con, vig, aoK, fx, flash; uniform vec3 warm, shad;
      ${TONE_GLSL}
      float L(vec3 c){ float l = dot(c, vec3(0.299, 0.587, 0.114)) * expo; return sqrt(l / (1.0 + l)); }
      void main(){
        vec3 c = texture2D(tex, vUv).rgb;
        if (fx > 0.5) {
          vec3 a = texture2D(tex, vUv + px * vec2(-0.5, -0.5)).rgb, b = texture2D(tex, vUv + px * vec2(0.5, -0.5)).rgb, d = texture2D(tex, vUv + px * vec2(-0.5, 0.5)).rgb, e = texture2D(tex, vUv + px * vec2(0.5, 0.5)).rgb;
          float lm = L(c), la = L(a), lb = L(b), ld = L(d), le = L(e), mn = min(lm, min(min(la, lb), min(ld, le))), mx = max(lm, max(max(la, lb), max(ld, le)));
          if (mx - mn > max(0.022, mx * 0.09)) {
            vec2 dir = vec2(-((la + lb) - (ld + le)), (la + ld) - (lb + le));
            float rd = max((la + lb + ld + le) * 0.03, 0.008); dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + rd), -8.0, 8.0) * px;
            vec3 A = 0.5 * (texture2D(tex, vUv + dir * (1.0 / 3.0 - 0.5)).rgb + texture2D(tex, vUv + dir * (2.0 / 3.0 - 0.5)).rgb);
            vec3 B = A * 0.5 + 0.25 * (texture2D(tex, vUv - dir * 0.5).rgb + texture2D(tex, vUv + dir * 0.5).rgb); float lB = L(B);
            c = (lB < mn || lB > mx) ? A : B;
          }
        }
        if (aoK > 0.0) { float o = 0.25 * (texture2D(aoT, vUv + apx * vec2(-0.75, -0.75)).r + texture2D(aoT, vUv + apx * vec2(0.75, -0.75)).r + texture2D(aoT, vUv + apx * vec2(-0.75, 0.75)).r + texture2D(aoT, vUv + apx * vec2(0.75, 0.75)).r);
          o = mix(1.0, o, aoK); c *= mix(vec3(o), vec3(1.0), (1.0 - o) * vec3(0.10, 0.06, 0.22)); }
        if (volK > 0.0) c += texture2D(volT, vUv).rgb * volK;
        c += texture2D(blo, vUv).rgb * bs;
        c = townTone(c * expo);
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        c = mix(vec3(l), c, sat) * warm + shad * (1.0 - l) * (1.0 - l);
        c = pow(max(c, 0.0), vec3(1.0 / 2.2)); c = (c - 0.5) * con + 0.5;
        vec2 q = vUv - 0.5; c *= 1.0 - vig * smoothstep(0.18, 0.62, dot(q, q) * 1.35);
        c += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
        gl_FragColor = vec4(c, 1.0); }`,
      { tex: { value: null }, blo: { value: null }, aoT: { value: null }, volT: { value: null }, volK: { value: 0 }, px: V2(), apx: V2(), expo: { value: 1 }, bs: { value: 0.2 }, sat: { value: 1 }, con: { value: 1 }, vig: { value: 0.2 }, aoK: { value: 0 }, fx: { value: 1 }, flash: { value: 0 }, warm: { value: new THREE.Color(1, 1, 1) }, shad: { value: new THREE.Color(0, 0, 0) } });
  }
  rtOpts(o = {}) {
    const t = { type: THREE.HalfFloatType, format: this.small ? THREE.RGBFormat : THREE.RGBAFormat, depthBuffer: false, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, ...o };
    if (this.small) t.internalFormat = 'R11F_G11F_B10F';
    return t;
  }
  configure({ samples, ssao, levels, air }) { if (samples === this.samples && ssao === this.ssao && levels === this.levels && air === this.air) return; this.air = air; if (air) this.volume ||= new Volume(); this.samples = samples; this.ssao = ssao; this.levels = levels; this.w = 0; }
  resize(w, h) {
    if (w === this.w && h === this.h) return; this.free(); this.w = w; this.h = h;
    this.scene = new THREE.WebGLRenderTarget(w, h, this.rtOpts({ depthBuffer: true, samples: this.samples }));
    if (this.ssao || this.air) { this.scene.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType); this.scene.depthTexture.minFilter = this.scene.depthTexture.magFilter = THREE.NearestFilter; }
    if (this.air) this.volume.resize(w, h, this.rtOpts());
    if (this.ssao) { this.aoRT = new THREE.WebGLRenderTarget(w >> 1, h >> 1, { depthBuffer: false, format: THREE.RedFormat }); }
    this.mips = []; for (let i = 0; i < this.levels; i++) this.mips.push(new THREE.WebGLRenderTarget(Math.max(2, w >> (i + 2)), Math.max(2, h >> (i + 2)), this.rtOpts()));
  }
  blit(mat, target) { this.quad.material = mat; this.r.setRenderTarget(target); this.r.render(this.sc, this.cam); }
  finish(cam) {
    const m = this.mips, S = this.scene, ac = this.r.autoClear, nu = this.r.shadowMap.needsUpdate, au = this.r.shadowMap.autoUpdate; this.r.autoClear = false; this.r.shadowMap.autoUpdate = false; this.r.shadowMap.needsUpdate = false;
    this.bright.uniforms.tex.value = S.texture; this.bright.uniforms.px.value.set(1 / this.w, 1 / this.h); this.blit(this.bright, m[0]);
    for (let i = 1; i < m.length; i++) { this.down.uniforms.tex.value = m[i - 1].texture; this.down.uniforms.px.value.set(1 / m[i - 1].width, 1 / m[i - 1].height); this.blit(this.down, m[i]); }
    for (let i = m.length - 1; i > 0; i--) { this.up.uniforms.tex.value = m[i].texture; this.up.uniforms.px.value.set(1 / m[i].width, 1 / m[i].height); this.up.uniforms.k.value = 0.9; this.blit(this.up, m[i - 1]); }
    const f = this.final.uniforms;
    if (this.ssao) { const a = this.ao.uniforms; a.dep.value = S.depthTexture; a.px.value.set(1 / this.w, 1 / this.h); a.cam.value.set(cam.near, cam.far, cam.projectionMatrix.elements[5] * 0.5, cam.projectionMatrix.elements[0] / cam.projectionMatrix.elements[5]); this.blit(this.ao, this.aoRT); f.aoT.value = this.aoRT.texture; f.apx.value.set(1 / this.aoRT.width, 1 / this.aoRT.height); f.aoK.value = 0.85; } else f.aoK.value = 0;
    if (this.air && this.volume.on) { f.volT.value = this.volume.draw((a, b) => this.blit(a, b), S.depthTexture); f.volK.value = 1; } else f.volK.value = 0;
    f.tex.value = S.texture; f.blo.value = m[0].texture; f.px.value.set(1 / this.w, 1 / this.h); f.fx.value = this.samples ? 0 : 1; this.blit(this.final, null);
    this.r.autoClear = ac; this.r.shadowMap.autoUpdate = au; this.r.shadowMap.needsUpdate = nu;
  }
  free() { this.volume?.free(); this.scene?.depthTexture?.dispose(); this.scene?.dispose(); this.aoRT?.dispose(); this.mips?.forEach((m) => m.dispose()); this.scene = this.aoRT = null; }
  dispose() { this.free(); this.volume?.dispose(); for (const m of [this.bright, this.down, this.up, this.ao, this.final]) m.dispose(); }
}
