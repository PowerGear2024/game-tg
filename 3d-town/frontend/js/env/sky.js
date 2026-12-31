/** Sky dome: gradient, sun and halo, moon with phases, twinkling stars, two cloud layers from one baked tileable noise texture. */
import * as THREE from 'three';

/** 512² tile: r = cumulus density, g = puffy detail, b = soft wisps, a = fine noise. Baked once on the GPU. */
export function bakeCloudTexture(renderer) {
  const rt = new THREE.WebGLRenderTarget(512, 512, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping });
  const mat = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false,
    vertexShader: 'varying vec2 v; void main(){ v = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: /* glsl */`
      varying vec2 v;
      vec2 h2(vec2 p, float per){ p = mod(p, per); return fract(sin(vec2(dot(p, vec2(127.1,311.7)), dot(p, vec2(269.5,183.3)))) * 43758.5453); }
      float vn(vec2 p, float per){ vec2 i = floor(p), f = fract(p); f = f*f*f*(f*(f*6.0-15.0)+10.0);
        return mix(mix(h2(i,per).x, h2(i+vec2(1,0),per).x, f.x), mix(h2(i+vec2(0,1),per).x, h2(i+vec2(1,1),per).x, f.x), f.y); }
      float wo(vec2 p, float per){ vec2 i = floor(p), f = fract(p); float d = 1.0;
        for (int y=-1;y<=1;y++) for (int x=-1;x<=1;x++) { vec2 g = vec2(x,y); vec2 r = g + h2(i+g,per) - f; d = min(d, dot(r,r)); }
        return 1.0 - sqrt(d); }
      void main(){
        float base = vn(v*4.0,4.0)*0.5 + vn(v*8.0+3.0,8.0)*0.3 + vn(v*16.0+7.0,16.0)*0.2;
        float puff = wo(v*10.0,10.0)*0.55 + wo(v*22.0,22.0)*0.3 + wo(v*46.0,46.0)*0.15;
        float r = clamp(base*0.80 + (puff-0.5)*0.62 + 0.06, 0.0, 1.0);
        vec2 q = v + 0.03*vec2(vn(v*6.0,6.0), vn(v*6.0+9.0,6.0));
        float w = vn(q*vec2(4.0,16.0),16.0)*0.5 + vn(q*vec2(8.0,32.0)+5.0,32.0)*0.3 + vn(q*vec2(16.0,64.0),64.0)*0.2;
        gl_FragColor = vec4(r, puff, w, vn(v*128.0,128.0)*0.6 + vn(v*64.0,64.0)*0.4);
      }` });
  const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat), s = new THREE.Scene(); q.frustumCulled = false; s.add(q);
  const old = renderer.getRenderTarget(), tm = renderer.toneMapping;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.setRenderTarget(rt); renderer.render(s, new THREE.Camera()); renderer.setRenderTarget(old);
  renderer.toneMapping = tm; mat.dispose(); q.geometry.dispose();
  rt.texture.anisotropy = 1;
  return rt;
}

export class Sky {
  constructor(cloudTex) {
    const c = () => ({ value: new THREE.Color() }), f = (v = 0) => ({ value: v });
    this.u = {
      uZen: c(), uMid: c(), uHor: c(), uBelow: c(), uGlow: c(), uSunCol: c(), uCl: c(), uCs: c(),
      uSun: { value: new THREE.Vector3(0, 1, 0) }, uMoon: { value: new THREE.Vector3(0, 1, 0) }, uPhase: f(0.5),
      uGl: f(), uStars: f(), uCover: f(0.4), uFlat: f(), uTime: f(), uWind: { value: new THREE.Vector2() }, uFlash: f(), uNoise: { value: cloudTex }, uSimple: f(), uSunVis: f(1), uHaze: f(),
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.u, side: THREE.BackSide, depthWrite: false, fog: false,
      vertexShader: `varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); gl_Position = p.xyww; gl_Position.z *= 0.999999; }`,
      fragmentShader: /* glsl */`
        varying vec3 vD;
        uniform vec3 uZen, uMid, uHor, uBelow, uGlow, uSunCol, uCl, uCs, uSun, uMoon; uniform vec2 uWind;
        uniform float uPhase, uGl, uStars, uCover, uFlat, uTime, uFlash, uSimple, uSunVis, uHaze; uniform sampler2D uNoise;
        vec3 h3(vec3 p){ p = fract(p * vec3(.1031,.1030,.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
        void main(){
          vec3 d = normalize(vD); float y = d.y;
          float up = max(y, 0.0);
          vec3 col = mix(uHor, uMid, smoothstep(0.0, 0.26, up)); col = mix(col, uZen, smoothstep(0.12, 0.85, up));
          col = mix(col, uBelow, smoothstep(0.02, -0.28, y));
          float sd = dot(d, uSun), s0 = max(sd, 0.0);
          float low = 1.0 - smoothstep(0.0, 0.5, up);
          col += uGlow * uGl * (0.38 * pow(s0, 4.0) * low + 0.30 * pow(s0, 24.0) + 0.5 * pow(s0, 220.0));
          float cloud = 0.0; vec3 cc = uCs;
          if (uSimple < 0.5) {
            // stars
            if (uStars > 0.01 && y > 0.0) {
              vec3 p = d * 95.0, id = floor(p), r = h3(id);
              float m = length(fract(p) - 0.25 - 0.5 * h3(id + 7.0));
              float b = step(0.80, r.x) * (0.25 + 0.75 * pow(r.y, 4.0));
              float tw = 0.72 + 0.28 * sin(uTime * (1.5 + 4.0 * r.z) + r.x * 90.0);
              col += mix(vec3(0.75,0.85,1.0), vec3(1.0,0.86,0.7), step(0.8, r.z)) * b * tw * smoothstep(0.17, 0.02, m) * 2.2 * uStars * smoothstep(0.0, 0.25, y);
              // a faint milky band
              float bn = exp(-pow(dot(d, normalize(vec3(0.5, 0.45, -0.74))) * 4.2, 2.0));
              col += vec3(0.10, 0.13, 0.26) * bn * uStars * (0.3 + 0.9 * textureLod(uNoise, d.xz * 0.9 + d.y * 0.4, 1.0).b) * smoothstep(0.02, 0.4, y);
            }
            // sun disc
            col += (uSunCol * 7.0 + 1.0) * smoothstep(0.99915, 0.99945, sd) * uSunVis;
            // moon
            float md = dot(d, uMoon);
            if (md > 0.985 && uStars > 0.02) {
              vec3 mx = normalize(cross(vec3(0,1,0), uMoon)), my = cross(uMoon, mx);
              vec2 q = vec2(dot(d, mx), dot(d, my)) / 0.042; float rr = dot(q, q);
              col += vec3(0.30, 0.42, 0.78) * uStars * 0.42 * exp(-max(rr - 1.0, 0.0) * 0.16) * smoothstep(0.985, 0.994, md);
              if (rr < 1.0) {
                vec3 n = vec3(q, sqrt(1.0 - rr)); float a = uPhase * 6.2831853;
                float lit = smoothstep(-0.08, 0.22, dot(n, vec3(sin(a), 0.12, -cos(a))));
                float cr = textureLod(uNoise, q * 0.16 + 0.3, 1.0).r;
                float k = smoothstep(1.0, 0.92, rr) * uStars;
                col = mix(col, vec3(1.5, 1.55, 1.7) * (0.62 + 0.6 * smoothstep(0.25, 0.65, cr)) * (0.05 + 0.95 * lit), k * (0.35 + 0.65 * lit));
              }
            }
          }
          vec2 toS = normalize(uSun.xz + 1e-4);
          if (y > 0.015) {
            // overhead cumulus, projected on a plane, plus thin wisps
            vec2 uv = d.xz / (y + 0.26) * 0.115 + uWind;
            float lod = uSimple * 3.0;
            float n = textureLod(uNoise, uv, lod).r;
            float dt = textureLod(uNoise, uv * 3.1 + uWind * 0.6, lod).g * 0.65 + textureLod(uNoise, uv * 8.3, lod + 0.5).g * 0.35;
            float dn = n + (dt - 0.5) * 0.34;
            float th = 0.80 - uCover * 0.62;
            float a = smoothstep(th, th + 0.09 + 0.1 * uFlat, dn) * smoothstep(0.015, 0.20, y);
            float n2 = textureLod(uNoise, uv + toS * 0.018, lod + 1.0).r;
            float lit = clamp(0.62 + (n - n2) * 4.2 + (dt - 0.5) * 0.5 - (dn - th) * 0.55, 0.0, 1.0);
            float w = textureLod(uNoise, uv * 0.55 + uWind * 0.4 + 0.4, lod).b;
            float wa = smoothstep(0.50, 0.85, w) * 0.42 * (1.0 - uFlat) * (1.0 - 0.75 * uStars) * smoothstep(0.05, 0.35, y);
            col = mix(col, uCl, wa);
            col = mix(col, mix(uCs, uCl, mix(lit, 0.35 + 0.4 * dt, uFlat * 0.6)) + uGlow * uGl * 0.35 * pow(s0, 6.0), a * 0.96);
            cloud = a;
          }
          {
            // heaped clouds standing on the horizon
            float az = atan(d.x, d.z) / 6.2831853;
            vec2 uv = vec2(az * 2.0 + uWind.x * 0.25, y * 1.25 + 0.17);
            float n = textureLod(uNoise, uv, 1.0 + uSimple * 2.0).r, dt = textureLod(uNoise, uv * 3.0, 0.5).g * 0.7 + textureLod(uNoise, uv * 8.0, 0.5).g * 0.3;
            float e = n + (dt - 0.5) * 0.34 - max(y, 0.0) * 1.45 + min(y, 0.0) * 0.8;
            float th = 0.46 - uCover * 0.24;
            float a = smoothstep(th, th + 0.07, e) * smoothstep(-0.25, -0.05, y);
            float n2 = textureLod(uNoise, uv + vec2(-0.02 * dot(normalize(vec2(d.z, -d.x)), toS), 0.035), 1.5).r;
            float lit = clamp(0.50 + (n - n2) * 3.4 + (dt - 0.45) * 0.9 + y * 1.5, 0.0, 1.0);
            vec3 c2 = mix(uCs, uCl, lit); c2 = mix(c2, uHor, 0.35 * (1.0 - smoothstep(0.0, 0.16, y))) + uGlow * uGl * (0.30 * pow(s0, 5.0));
            col = mix(col, c2, a * (0.92 - 0.35 * uFlat));
          }
          col = mix(col, uHor, uHaze * (1.0 - smoothstep(0.1, 0.9, y) * 0.55));
          col += vec3(0.75, 0.82, 1.15) * uFlash * (0.25 + 0.9 * cloud);
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }` });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 9000; this.mesh.matrixAutoUpdate = false; this.mesh.name = 'sky';
    this.mesh.raycast = () => {};
  }
  apply(look) {
    const u = this.u;
    u.uZen.value.copy(look.zen); u.uMid.value.copy(look.mid); u.uHor.value.copy(look.hor); u.uBelow.value.copy(look.below);
    u.uGlow.value.copy(look.glow); u.uSunCol.value.copy(look.sun); u.uCl.value.copy(look.cl); u.uCs.value.copy(look.cs);
    u.uGl.value = look.gl; u.uStars.value = look.st;
  }
}

/** Small reflection probe of the sky (64² cube → PMREM), refreshed rarely into the same target. */
export class SkyProbe {
  constructor(renderer, sky) {
    this.r = renderer; this.sky = sky;
    this.cube = new THREE.WebGLCubeRenderTarget(64, { type: THREE.HalfFloatType, generateMipmaps: false });
    this.cam = new THREE.CubeCamera(0.1, 10, this.cube);
    this.scene = new THREE.Scene();
    this.mesh = new THREE.Mesh(sky.mesh.geometry, sky.mesh.material); this.mesh.frustumCulled = false; this.scene.add(this.mesh);
    this.pm = new THREE.PMREMGenerator(renderer); this.rt = null;
  }
  update() {
    const u = this.sky.u, below = u.uBelow.value, b = [below.r, below.g, below.b], sv = u.uSunVis.value;
    // the lower half reflects warm paving instead of bright clouds
    below.multiplyScalar(0.42); below.r *= 1.12; below.b *= 0.82;
    u.uSimple.value = 1; u.uSunVis.value = 0;
    const tm = this.r.toneMapping, auto = this.r.shadowMap.autoUpdate; this.r.toneMapping = THREE.NoToneMapping; this.r.shadowMap.autoUpdate = false;
    this.cam.update(this.r, this.scene);
    this.rt = this.pm.fromCubemap(this.cube.texture, this.rt);
    this.r.toneMapping = tm; this.r.shadowMap.autoUpdate = auto;
    u.uSimple.value = 0; u.uSunVis.value = sv; below.setRGB(...b);
    return this.rt.texture;
  }
  dispose() { this.cube.dispose(); this.pm.dispose(); this.rt?.dispose(); }
}
