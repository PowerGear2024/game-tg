/** Light in the air. For a quarter of the pixels the way from the eye to the surface is walked through the shadow map of the sun (shafts between houses, through
 *  branches and windows), and the glow of the nearest lamps is added in closed form. Post adds the result to the picture. */
import * as THREE from 'three';

const VS = 'varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }', LAMPS = 8;
const pass = (fs, uniforms, extra = {}) => new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: fs, uniforms, depthTest: false, depthWrite: false, toneMapped: false, ...extra });

export class Volume {
  constructor() {
    this.on = false; this.rt = this.tmp = null; this._m = new THREE.Matrix4(); this._v = new THREE.Vector3();
    this.march = pass(/* glsl */`varying vec2 vUv; uniform highp sampler2D dep, sm; uniform mat4 iPV, sM; uniform vec3 cp, sd, sc, ext; uniform vec2 px; uniform float reach, steps; uniform vec4 lp[${LAMPS}]; uniform vec3 lc[${LAMPS}]; uniform int n;
      #include <packing>
      void main(){
        vec2 uv = (floor(vUv / px) + 0.5) * px; float z = textureLod(dep, uv, 0.0).x; vec4 w = iPV * vec4(uv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0); vec3 r = w.xyz / w.w - cp; float far = length(r); r /= far; float len = min(far, reach);
        float j = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715)))), dt = len / steps, sum = 0.0; vec3 c = vec3(0.0);
        if (dot(sc, sc) > 0.0) {
          for (float i = 0.0; i < steps; i++) { vec3 p = cp + r * (i + j) * dt; vec3 s = (sM * vec4(p, 1.0)).xyz; vec2 e = abs(s.xy - 0.5); float inside = smoothstep(0.5, 0.44, max(e.x, e.y));
            float lit = step(s.z - 0.0012, unpackRGBAToDepth(textureLod(sm, clamp(s.xy, 0.0, 1.0), 0.0))); sum += mix(0.35, lit, inside) * exp(-max(p.y - ext.x, 0.0) * ext.y); }
          float m = dot(r, sd), g = 0.62; c += sc * sum * dt * ((1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * m, 1.5) * 0.5 + 0.22);
        }
        for (int i = 0; i < ${LAMPS}; i++) { if (i >= n) break; vec3 q = lp[i].xyz - cp; float b = dot(q, r), h = sqrt(max(dot(q, q) - b * b, 0.0) + 0.05); c += lc[i] * (atan((min(far, 60.0) - b) / h) + atan(b / h)) / h * smoothstep(lp[i].w, 0.0, h); }
        gl_FragColor = vec4(min(c, vec3(6.0)), 1.0); }`, {
      dep: { value: null }, sm: { value: null }, iPV: { value: new THREE.Matrix4() }, sM: { value: new THREE.Matrix4() }, cp: { value: new THREE.Vector3() }, sd: { value: new THREE.Vector3() }, sc: { value: new THREE.Color() }, ext: { value: new THREE.Vector3(0, 0.035, 0) },
      px: { value: new THREE.Vector2() }, reach: { value: 60 }, steps: { value: 12 }, lp: { value: Array.from({ length: LAMPS }, () => new THREE.Vector4()) }, lc: { value: Array.from({ length: LAMPS }, () => new THREE.Color()) }, n: { value: 0 } });
    this.soft = pass(/* glsl */`varying vec2 vUv; uniform sampler2D tex; uniform vec2 px; void main(){ vec3 c = vec3(0.0); for (int i = -2; i <= 1; i++) for (int j = -2; j <= 1; j++) c += texture2D(tex, vUv + (vec2(i, j) + 0.5) * px).rgb; gl_FragColor = vec4(c / 16.0, 1.0); }`,
      { tex: { value: null }, px: { value: new THREE.Vector2() } });
  }
  resize(w, h, opts) { this.free(); const a = Math.max(2, w >> 2), b = Math.max(2, h >> 2); this.rt = new THREE.WebGLRenderTarget(a, b, opts); this.tmp = new THREE.WebGLRenderTarget(a, b, opts); this.march.uniforms.px.value.set(1 / w, 1 / h); this.soft.uniforms.px.value.set(1 / a, 1 / b); }
  /** sun: the directional light with its shadow, dir: towards it, air: how much light the air catches, lamps: the pool of the lights. */
  set(cam, sun, dir, air, lamps, glow, floor, steps) {
    const u = this.march.uniforms, map = sun.shadow.map; u.steps.value = steps; u.reach.value = Math.min(90, sun.shadow.camera.right * 1.9); u.sm.value = map?.texture || null; u.sM.value.copy(sun.shadow.matrix); u.cp.value.copy(cam.position); u.sd.value.copy(dir); u.ext.value.x = floor;
    u.sc.value.copy(sun.color).multiplyScalar(map ? sun.intensity * air : 0); u.iPV.value.multiplyMatrices(cam.matrixWorld, cam.projectionMatrixInverse); let n = 0;
    if (glow > 0) for (const p of lamps) { const l = p.light; if (n >= LAMPS || !p.e || !(l.intensity > 0.05) || l.position.distanceToSquared(cam.position) > 3600) continue; u.lp.value[n].set(l.position.x, l.position.y, l.position.z, 5.5); u.lc.value[n++].copy(l.color).multiplyScalar(l.intensity * glow); }
    u.n.value = n; this.on = n > 0 || u.sc.value.r + u.sc.value.g + u.sc.value.b > 1e-4;
  }
  draw(blit, depth) { this.march.uniforms.dep.value = depth; blit(this.march, this.tmp); this.soft.uniforms.tex.value = this.tmp.texture; blit(this.soft, this.rt); return this.rt.texture; }
  free() { this.rt?.dispose(); this.tmp?.dispose(); this.rt = this.tmp = null; }
  dispose() { this.free(); this.march.dispose(); this.soft.dispose(); }
}
