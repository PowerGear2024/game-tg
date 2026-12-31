/** Lakes, rivers, waterfalls, water lilies and reeds. */
import * as THREE from 'three';
import { G, rng, clamp, toWorld, weatherize } from '../lib/shared.js';
import { SHORE_RANGE, inPoly, noise2, smooth, walkLine, smoothLine } from './fields.js';
import { L } from './surfaces.js';
import { Bag, COLOR_SCALE, tube } from './rocks.js';

/** Tileable wave normal (rg), foam noise (b), height (a). */
function* waveTexture() {
  const S = 256, R = rng('waves'), H = new Float32Array(S * S), W = [];
  for (let i = 0; i < 26; i++) { const k = R.range(2, 13), a = R() * 6.283; W.push([Math.round(Math.cos(a) * k), Math.round(Math.sin(a) * k), R() * 6.283, 1 / (1.5 + k)]); }
  const sin = new Float32Array(4096); for (let i = 0; i < 4096; i++) sin[i] = Math.sin(i / 4096 * 6.2831853);
  for (const [kx, ky, ph, a] of W) { yield; for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) H[y * S + x] += a * sin[(((kx * x + ky * y) * 16 + ph * 652) | 0) & 4095]; }
  yield; let lo = 1e9, hi = -1e9; for (const h of H) { lo = Math.min(lo, h); hi = Math.max(hi, h); }
  for (let i = 0; i < H.length; i++) { const t = (H[i] - lo) / (hi - lo); H[i] = 1 - Math.abs(t * 2 - 1) * 0.85 * (t > 0.5 ? 1 : 0.6); }
  const pts = Array.from({ length: 180 }, () => [R() * S, R() * S]), cells = {}, d = new Uint8Array(S * S * 4), at = (x, y) => H[((y + S) % S) * S + (x + S) % S];
  pts.forEach((p) => { for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) { const q = [p[0] + ox, p[1] + oy], k = `${q[0] >> 5},${q[1] >> 5}`; (cells[k] ||= []).push(q); } });
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    if (x === 0 && y % 6 === 0) yield; const nx = (at(x - 1, y) - at(x + 1, y)) * 7, ny = (at(x, y - 1) - at(x, y + 1)) * 7, l = 1 / Math.hypot(nx, ny, 1), i = (y * S + x) * 4;
    let a = 1e9, b = 1e9; for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) for (const q of cells[`${(x >> 5) + u},${(y >> 5) + v}`] || []) { const e = Math.hypot(q[0] - x, q[1] - y); if (e < a) { b = a; a = e; } else if (e < b) b = e; }
    d[i] = nx * l * 127 + 128; d[i + 1] = ny * l * 127 + 128; d[i + 2] = clamp(255 * (1 - (b - a) / 9), 0, 255); d[i + 3] = H[y * S + x] * 255;
  }
  const t = new THREE.DataTexture(d, S, S, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t;
}

/** Flow vectors on a 2 m grid: downstream along the geodesic distance to each river's outlet. */
function* flowField(F, world) {
  const c = 2, w = Math.ceil(F.sx / c) + 1, h = Math.ceil(F.sz / c) + 1; let fx = new Float32Array(w * h), fz = new Float32Array(w * h);
  for (const b of world.water?.bodies || []) {
    yield; const cells = [], id = new Int32Array(w * h).fill(-1), [dx, dz] = b.flow || [0, 0], sp = Math.hypot(dx, dz);
    let bx0 = 1e9, bx1 = -1e9, bz0 = 1e9, bz1 = -1e9; for (const [x, z] of b.poly) { bx0 = Math.min(bx0, x); bx1 = Math.max(bx1, x); bz0 = Math.min(bz0, z); bz1 = Math.max(bz1, z); }
    const i0 = Math.max(0, Math.floor((bx0 - F.x0) / c)), i1 = Math.min(w - 1, Math.ceil((bx1 - F.x0) / c)), j0 = Math.max(0, Math.floor((bz0 - F.z0) / c)), j1 = Math.min(h - 1, Math.ceil((bz1 - F.z0) / c));
    for (let j = j0; j <= j1; j++) { if (j % 16 === 0) yield; for (let i = i0; i <= i1; i++) if (inPoly(b.poly, F.x0 + i * c, F.z0 + j * c)) { id[j * w + i] = cells.length; cells.push(j * w + i); } }
    if (sp < 0.4 || b.kind !== 'river') { for (const k of cells) if (!fx[k] && !fz[k]) { fx[k] = dx; fz[k] = dz; } continue; }
    const dist = new Float32Array(cells.length).fill(1e9); let q = [], best = -1e9;
    const proj = (k) => (k % w) * dx + Math.floor(k / w) * dz; for (const k of cells) best = Math.max(best, proj(k));
    cells.forEach((k, i) => { if (proj(k) > best - 1.5 * sp) { dist[i] = 0; q.push(i); } });
    let it = 0; while (q.length) { if (it++ % 4 === 0) yield; const n = []; for (const i of q) { const k = cells[i]; for (const [a, e, l] of [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414]]) { const m = id[k + a + e * w]; if (m >= 0 && dist[i] + l < dist[m] - 1e-4) { dist[m] = dist[i] + l; n.push(m); } } } q = n; }
    yield; for (let i = 0; i < cells.length; i++) { if (i % 400 === 399) yield; const k = cells[i]; let gx = 0, gz = 0; for (let e = -2; e <= 2; e++) for (let a = -2; a <= 2; a++) { const m = id[k + a + e * w]; if (m >= 0 && dist[m] < 1e8) { const s = dist[i] - dist[m]; gx += a * s; gz += e * s; } } const l = Math.hypot(gx, gz) || 1; fx[k] = gx / l * sp; fz[k] = gz / l * sp; }
  }
  for (let it = 0; it < 3; it++) for (const g of [0, 1]) { yield; const s = g ? fz : fx, o = s.slice(); for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) { const k = j * w + i; let a = 0, n = 0; for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) { const q = s[k + u + v * w]; if (q || fx[k + u + v * w]) { a += q; n++; } } if (n) o[k] = a / n; } if (g) fz = o; else fx = o; }
  return (x, z) => { const i = clamp(Math.round((x - F.x0) / c), 0, w - 1), j = clamp(Math.round((z - F.z0) / c), 0, h - 1); return [fx[j * w + i], fz[j * w + i]]; };
}

/** city: ribbons without a depth map, the depth follows from the distance to the bank (aEdge.x) and its kind (aEdge.y = walled). */
export function waterMaterial(uni, surf, waves, map, city = false) {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.07, metalness: 0, transparent: true, envMapIntensity: 0.42 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uDep: { value: map }, uWav: { value: waves }, uRect: uni.uRect, uHole: uni.uHole || { value: null }, uAlb: surf.uniforms.uAlb, gTime: G.time, gSnow: G.snow, gWind: G.wind, gWindDir: G.windDir, uRain: uni.uRain, uSky: uni.uSky, uReflK: uni.uReflK, uSeason: uni.uSeason, gNight: G.night });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n attribute vec3 aFlow; varying vec3 vP; varying vec3 vF;' + (city ? '\n attribute vec2 aEdge; varying vec2 vE;' : '')).replace('#include <begin_vertex>', '#include <begin_vertex>\n vP=(modelMatrix*vec4(position,1.)).xyz; vF=aFlow;' + (city ? ' vE=aEdge;' : ''));
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      precision highp sampler2DArray; uniform sampler2DArray uAlb; uniform sampler2D uDep,uWav; uniform vec4 uRect; uniform float gTime,gSnow,gWind,uRain,uReflK,gNight; uniform vec2 gWindDir; uniform vec3 uSky; uniform vec4 uSeason; varying vec3 vP; varying vec3 vF; ${city ? 'varying vec2 vE; uniform vec4 uHole;' : ''}
      float hh(vec2 p){ return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5453); }
      vec2 rings(vec2 p){ vec2 n=vec2(0.); for(int k=0;k<3;k++){ vec2 q=p*(2.2+float(k)*1.3)+float(k)*7.3; vec2 c=floor(q); float t=gTime*1.1+hh(c+float(k)*3.)*9.; vec2 o=fract(q)-.5-(vec2(hh(c+floor(t)),hh(c+floor(t)+5.))-.5)*.4; float f=fract(t), r=length(o); n+=o/max(r,.02)*sin((r-f*.45)*44.)*smoothstep(.12,.0,abs(r-f*.45))*(1.-f); } return n; }
      vec3 wN; float wRough,wFoam,wIce; float wFr;`)
      .replace('#include <color_fragment>', `
      vec2 p=vP.xz; ${city ? `vec2 hq=abs(p-uHole.xy)-uHole.zw; if(max(hq.x,hq.y)<0.) discard; vec4 dm=vec4(0.); float te=vE.x+(texture2D(uWav,p/23.).a-.5)*.5*(1.-vE.y); float dep=-.45+mix(.95*smoothstep(-.1,1.9,te)+.9*smoothstep(1.2,5.,te),1.75*smoothstep(.05,.75,te),smoothstep(.35,.8,vE.y));` : 'vec4 dm=texture2D(uDep,(p-uRect.xy)*uRect.zw); float dep=dm.r*2.5-.5;'} float sp=length(vF.xy);
      vec2 uv=p/4.2, fl=vF.xy*.42; float ph=gTime*.32, a0=fract(ph), a1=fract(ph+.5), mw=abs(2.*a0-1.);
      vec4 w0=texture2D(uWav,uv-fl*a0), w1=texture2D(uWav,uv*1.02+.37-fl*a1), wl=mix(w0,w1,mw);
      vec4 w2=texture2D(uWav,p/1.55-gWindDir*gTime*.045+wl.rg*.05), w3=texture2D(uWav,p/9.5+gWindDir*gTime*.018);
      float cam=distance(cameraPosition,vP), nf=mix(1.,.35,smoothstep(20.,140.,cam));
      vec2 n=((wl.rg-.5)*(.22+.24*min(sp,1.))+(w2.rg-.5)*(.13+.26*gWind)*mix(1.,.25,smoothstep(18.,55.,cam))+(w3.rg-.5)*.26)*nf;
      float hgt=wl.a*.5+w2.a*.3+w3.a*.2;
      float k=1.-exp(-max(dep,0.)*1.55); vec3 sh=vec3(.10,.36,.29), md=vec3(.014,.150,.160), dp=vec3(.006,.060,.082); vec3 col=mix(sh,md,smoothstep(.0,.72,k)); col=mix(col,dp,smoothstep(.70,1.,k)*.9);
      col*=.80+.50*smoothstep(.45,.95,hgt); col+=vec3(.02,.10,.10)*smoothstep(.55,.95,wl.b*.5+w2.b*.5)*(1.-k*.6)*mix(1.,.4,smoothstep(20.,60.,cam));
      float al=mix(.42,.95,smoothstep(.0,.85,k));
      // foam: lapping edge, wakes round posts, streaks running to the falls
      float lap=.10+.07*sin(gTime*.9+p.x*.7+p.y*.6)+.10*(wl.b-.5); float edge=smoothstep(lap+.05,lap-.06,dep)*smoothstep(-.12,.02,dep); float ln=smoothstep(.05,.0,abs(dep-lap-.16-.05*w3.a))*smoothstep(.55,.9,w2.b)*.4;
      float ob=smoothstep(.45,.95,dm.g+(w2.b-.5)*.5)*.75; float st=smoothstep(.55,1.05,wl.a*.55+w2.a*.2+vF.z*.42)*vF.z*.9; float cur=smoothstep(.93,1.,wl.b)*smoothstep(.62,.8,w3.a)*smoothstep(.5,1.,sp)*.28;
      wFoam=clamp(edge*.8+ln+ob+st+cur,0.,1.);
      if(uRain>.02&&cam<45.) n+=rings(p)*.20*uRain*smoothstep(45.,20.,cam);
      // ice
      wIce=smoothstep(.35,.85,gSnow)*smoothstep(.3,.8,uSeason.w); wIce*=mix(1.,smoothstep(.75,.45,dep+(w3.a-.5)*.4),smoothstep(.35,.8,sp));
      if(wIce>.01){ vec4 c1=texture(uAlb,vec3(p/9.,${L.rock}.)), c2=texture(uAlb,vec3(p/3.3+.4,${L.rock}.)); float cr=smoothstep(.42,.22,c1.a)+.4*smoothstep(.38,.2,c2.a); float sn=smoothstep(.42,.62,w3.a*.6+c1.a*.4); vec3 ic=mix(vec3(.30,.50,.62),vec3(.56,.72,.80),c1.a); ic=mix(ic,vec3(.86,.93,.98),clamp(cr,0.,1.)*.55); ic=mix(ic,vec3(.90,.94,1.),sn*.85);
        col=mix(col,ic,wIce); al=mix(al,.97,wIce); n=mix(n,vec2(c1.a-.5,c2.a-.5)*.05,wIce); wFoam*=1.-wIce; }
      diffuseColor=vec4(mix(col,vec3(.86,.94,.96),wFoam),max(al,wFoam*.92)*smoothstep(-.06,.03,dep+wFoam*.03));
      wN=normalize(vec3(n.x,1.,n.y)); wRough=mix(mix(.07,.55,wFoam),mix(.16,.5,smoothstep(.4,.7,w3.a)),wIce); vec3 V=normalize(cameraPosition-vP); wFr=.02+.98*pow(1.-max(dot(wN,V),0.),5.); diffuseColor.a=mix(diffuseColor.a,1.,wFr*.8*step(.01,dep));`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=wRough;')
      .replace('#include <normal_fragment_maps>', 'normal=normalize(mat3(viewMatrix)*wN);')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance+=uSky*wFr*uReflK*(1.-wFoam)*(1.-.6*wIce);');
  };
  m.customProgramCacheKey = () => `terrain-water${city ? 'c' : ''}`;
  return m;
}

export class Water {
  constructor() { this.group = new THREE.Group(); this.dead = { value: 0 }; }
  *steps(ctx, F, surf, uni) {
    const { world } = ctx, level = world.water?.level ?? -0.45, q = ctx.quality;
    const obst = []; for (const b of world.bridges || []) { if (b.material !== 'stone') for (const f of b.length > 7.5 ? [-0.27, 0.27] : [0]) for (const s of [-1, 1]) obst.push([...toWorld(b, s * (b.width / 2 - 0.2) * 1.08, f * b.length * 1.04), 0.12]); }
    for (const p of world.piers || []) { const n = Math.round(p.length / 1.7); for (const s of [-1, 1]) for (let k = 0; k <= n; k++) obst.push([...toWorld(p, s * (p.width / 2 - 0.09), -p.length / 2 + p.length * k / n), 0.12]); }
    this.obst = obst; const flow = this.flow = yield* flowField(F, world);

    // depth + obstacle foam map on the field grid
    const st = 1, w = Math.ceil(F.w / st), h = Math.ceil(F.h / st), d = new Uint8Array(w * h * 2);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { if (i === 0 && j % 8 === 0) yield; const k = (j * w + i) * 2, s = F.shore[j * st * F.w + i * st]; if (s < 0.6) d[k] = clamp((level - F.height(F.x0 + i * st * F.step, F.z0 + j * st * F.step) + 0.5) / 2.5, 0, 1) * 255; }
    for (const [x, z, r] of obst) { const R = 1.1, i0 = Math.floor((x - R - F.x0) / F.step), i1 = Math.ceil((x + R - F.x0) / F.step), j0 = Math.floor((z - R - F.z0) / F.step), j1 = Math.ceil((z + R - F.z0) / F.step); for (let j = Math.max(0, j0); j <= Math.min(h - 1, j1); j++) for (let i = Math.max(0, i0); i <= Math.min(w - 1, i1); i++) { const e = Math.hypot(F.x0 + i * F.step - x, F.z0 + j * F.step - z) - r, k = (j * w + i) * 2 + 1; d[k] = Math.max(d[k], clamp(1 - e / 0.8, 0, 1) * 255); } }
    const map = this.map = new THREE.DataTexture(d, w, h, THREE.RGFormat); map.minFilter = map.magFilter = THREE.LinearFilter; map.unpackAlignment = 1; map.needsUpdate = true; this.waves = yield* waveTexture(); ctx.renderer.initTexture(map); ctx.renderer.initTexture(this.waves); yield;

    // surface: 1.5 m cells clipped by shoreline and rim
    const cell = 1.5, nx = Math.ceil(F.sx / cell), nz = Math.ceil(F.sz / cell), W = nx + 1, v = new Float32Array(W * (nz + 1)), pos = [], fl = [], idx = [], ids = new Map();
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) { if (i === 0 && j % 6 === 0) yield; const x = F.x0 + i * cell, z = F.z0 + j * cell; v[j * W + i] = Math.max(F.at(F.shore, x, z) - 0.8 * smooth(0.5, 3, F.at(F.edge, x, z)), -F.land(x, z) - 0.15) || 1e-5; }
    const vert = (id, x, z) => { let k = ids.get(id); if (k === undefined) { ids.set(id, k = pos.length / 3); pos.push(x, level, z); const f = flow(x, z), e = smooth(3.4, -0.4, F.at(F.edge, x, z)); fl.push(f[0], f[1], e * Math.min(1, Math.hypot(f[0], f[1]) * 1.6)); } return k; };
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      if (i === 0 && j % 6 === 0) yield; const c = [[i, j], [i, j + 1], [i + 1, j + 1], [i + 1, j]], o = [];
      for (let k = 0; k < 4; k++) { const [a, b] = c[k], [p, r] = c[(k + 1) % 4], ia = b * W + a, ib = r * W + p, va = v[ia], vb = v[ib]; if (va < 0) o.push(vert(ia * 3, F.x0 + a * cell, F.z0 + b * cell)); if ((va < 0) !== (vb < 0)) { const lo = Math.min(ia, ib), t = va / (va - vb); o.push(vert(lo * 3 + (Math.abs(ia - ib) === 1 ? 1 : 2), F.x0 + (a + (p - a) * t) * cell, F.z0 + (b + (r - b) * t) * cell)); } }
      for (let k = 2; k < o.length; k++) idx.push(o[0], o[k - 1], o[k]);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aFlow', new THREE.Float32BufferAttribute(fl, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3)); g.setIndex(idx);
    const m = this.material = waterMaterial(uni, surf, this.waves, map);
    const mesh = this.mesh = new THREE.Mesh(g, m); mesh.name = 'water'; mesh.receiveShadow = true; mesh.renderOrder = 1; mesh.matrixAutoUpdate = false; this.group.add(mesh);
    this.tris = idx.length / 3;
    yield* this._plants(F, world, level, q); yield* this._falls(F, level, uni); return this;
  }

  /** Lilies and reeds in one mesh. uv.x: 1 = lily (sinks in winter), 0 = reed. */
  *_plants(F, world, level, q) {
    const R = rng('lilies'), bag = new Bag(), c = new THREE.Color(), few = q === 'low' ? 0.5 : 1;
    const free = (x, z, r) => !this.obst.some((o) => Math.hypot(o[0] - x, o[1] - z) < r + 0.5) && ![...(world.bridges || []), ...(world.piers || [])].some((b) => { const co = Math.cos(b.rotY), s = Math.sin(b.rotY), dx = x - b.x, dz = z - b.z; return Math.abs(dx * co - dz * s) < b.width / 2 + r + 0.3 && Math.abs(dx * s + dz * co) < b.length / 2 + r; });
    const pads = [], pad = (x, z, r) => {
      if (F.at(F.shore, x, z) > -r - 0.35 || F.height(x, z) > level - 0.3 || !free(x, z, r) || F.at(F.edge, x, z) < 6 || pads.some((p) => Math.hypot(p[0] - x, p[1] - z) < p[2] + r + 0.02)) return false; pads.push([x, z, r]);
      const a0 = R() * 6.283, n = 9, y = level + 0.026 + pads.length % 5 * 0.002, k = R.range(0.85, 1.15), m = bag.v(x, y - 0.004, z, 0, 1, 0, 0.20 * k, 0.33 * k, 0.08 * k, 1, 0), rim = [], in_ = []; c.setRGB(0.13 * k, 0.30 * k, 0.075 * k);
      for (let i = 0; i <= n; i++) { const a = a0 + 0.22 + (6.283 - 0.44) * i / n, w = r * (1 + 0.035 * Math.sin(i * 2.6)), ca = Math.cos(a), sa = Math.sin(a), v = i % 2 ? 0.88 : 1.06; in_.push(bag.v(x + ca * w * 0.86, y, z + sa * w * 0.86, ca * 0.1, 1, sa * 0.1, c.r * v, c.g * v, c.b * v, 1, 0)); rim.push(bag.v(x + ca * w, y + 0.022, z + sa * w, -ca * 0.5, 0.85, -sa * 0.5, 0.27 * k, 0.42 * k, 0.12 * k, 1, 0)); }
      for (let i = 0; i < n; i++) { bag.tri(m, in_[i + 1], in_[i]); bag.tri(in_[i], in_[i + 1], rim[i + 1]); bag.tri(in_[i], rim[i + 1], rim[i]); }
      return true;
    };
    const flower = (x, z, s) => { const pink = R.chance(0.65); for (const [n, rad, h, tilt, k] of [[7, 0.17, 0.05, 0.35, 0], [6, 0.13, 0.09, 0.8, 1], [4, 0.075, 0.12, 1.4, 2]]) for (let i = 0; i < n; i++) { const a = i / n * 6.283 + k * 0.4, ca = Math.cos(a), sa = Math.sin(a), o = [x + ca * 0.02 * s, level + 0.03, z + sa * 0.02 * s], t = [x + ca * rad * s, level + 0.03 + (h + rad * tilt * 0.5) * s, z + sa * rad * s], md = [x + ca * rad * 0.55 * s, level + 0.03 + h * 0.6 * s, z + sa * rad * 0.55 * s], w = rad * 0.34 * s, l = [md[0] - sa * w, md[1] + 0.012, md[2] + ca * w], r2 = [md[0] + sa * w, md[1] + 0.012, md[2] - ca * w]; c.set(pink ? ['#f3a8c4', '#f8c3d6', '#fbe0ea'][k] : ['#f6eef0', '#fbf6f2', '#fff8e6'][k]); bag.quad(o, l, t, r2, c, [[1, 0], [1, 0], [1, 0], [1, 0]]); bag.quad(o, r2, t, l, c, [[1, 0], [1, 0], [1, 0], [1, 0]]); }
      c.set('#f2c12e'); tube(bag, [[x, level + 0.05, z], [x, level + 0.05 + 0.08 * s, z]], () => 0.03 * s, 5, c, 1); };
    for (const b of world.water?.bodies || []) {
      let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (const [x, z] of b.poly) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
      const n = (b.kind === 'river' ? 24 : b.kind === 'lake' ? 12 : 7) * few; let made = 0;
      for (let t = 0; t < 900 && made < n; t++) { if (t % 40 === 0) yield; const x = R.range(x0, x1), z = R.range(z0, z1), s = F.at(F.shore, x, z), f = this.flow(x, z); if (!inPoly(b.poly, x, z) || s > -0.9 || s < (b.kind === 'river' ? -2.3 : -4.5) || (b.kind === 'river' && Math.hypot(...f) > 0.5 && s < -2)) continue; let k = 0; for (let i = 0; i < 9; i++) { const a = R() * 6.28, d = 0.25 + i * 0.16; if (pad(x + Math.cos(a) * d, z + Math.sin(a) * d, R.range(0.17, 0.36))) { k++; if (k === 2 && R.chance(0.6)) { const p = pads[pads.length - 1]; flower(p[0] + 0.03, p[1], R.range(0.9, 1.35)); } } } if (k) made++; }
    }
    // reeds along natural shores
    const at = []; for (const line of yield* F.shoreLines()) walkLine(smoothLine(line, 1), 1.75 / few, (...a) => at.push(a)); let k = 0;
    for (const [x, z, tx, tz] of at) {
      if (k++ % 10 === 0) yield;
      // walled banks get sparser stands than natural ones
      if (F.coarse(F.beach, x, z) > 0.25 || F.at(F.edge, x, z) < 5 || noise2(x * 0.16 + 30, z * 0.16) < 0.45 + 0.22 * F.coarse(F.built, x, z)) continue;
      let ox = -tz, oz = tx; if (F.at(F.shore, x + ox * 0.4, z + oz * 0.4) > F.at(F.shore, x - ox * 0.4, z - oz * 0.4)) { ox = -ox; oz = -oz; }
      const d = R.range(0.45, 1.35), X = x + ox * d, Z = z + oz * d; if (!free(X, Z, 0.5)) continue; const n = R.int(6, 9);
      for (let i = 0; i < n; i++) { const a = R() * 6.283, r = R() * 0.32, bx = X + Math.cos(a) * r, bz = Z + Math.sin(a) * r, by = Math.min(F.height(bx, bz), level) - 0.05, hh = R.range(0.55, 1.2) + level - by, le = R.range(0.1, 0.42) * hh, w = R.range(0.028, 0.046), sx = -Math.sin(a) * w, sz = Math.cos(a) * w, k = R.range(0.8, 1.15); let prev = null;
        for (let s = 0; s <= 3; s++) { const t = s / 3, cx = bx + Math.cos(a) * le * t * t, cz = bz + Math.sin(a) * le * t * t, y = by + hh * t * (1 - 0.12 * t), g = (0.55 + 0.6 * t) * k, wd = 1 - t * 0.92, A = bag.v(cx - sx * wd, y, cz - sz * wd, Math.cos(a) * 0.4, 0.8, Math.sin(a) * 0.4, 0.22 * g, 0.36 * g, 0.09 * g, 0, 0), B = bag.v(cx + sx * wd, y, cz + sz * wd, Math.cos(a) * 0.4, 0.8, Math.sin(a) * 0.4, 0.22 * g, 0.36 * g, 0.09 * g, 0, 0); if (prev) { bag.tri(prev[0], prev[1], B); if (s < 3) bag.tri(prev[0], B, A); } prev = [A, B]; }
        if (i < 2 && R.chance(0.5)) { const y = by + hh + 0.12; c.setRGB(0.30, 0.40, 0.14); tube(bag, [[bx, by, bz], [bx + 0.02, y, bz]], () => 0.009, 3, c, 0); c.setRGB(0.24, 0.12, 0.055); tube(bag, [[bx + 0.02, y - 0.2, bz], [bx + 0.02, y - 0.18, bz], [bx + 0.02, y - 0.02, bz], [bx + 0.02, y, bz]], (t) => (t < 0.01 || t > 0.99 ? 0.006 : 0.028), 4, c, 0); } }
    }
    const g = yield* bag.build(); if (!g) return;
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, side: THREE.DoubleSide }); weatherize(m, { sway: 0.09, swayBase: -0.4, wet: 0.3, snow: 0.6, extraKey: 'terrain-plants', extra: (sh) => {
      sh.uniforms.uSpr = G.spring; sh.uniforms.uAut = G.autumn; sh.uniforms.uWin = this.dead;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n uniform float uWin; varying float vLy;').replace('#include <begin_vertex>', '#include <begin_vertex>\n vLy=uv.x; ').replace(/^/, '#define USE_UV\n').replace('#include <project_vertex>', 'if(uv.x>.5) transformed.y+=.008*sin(gTime*1.3+position.x*1.7+position.z)-uWin*.6;\n#include <project_vertex>');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n uniform float uAut,uWin; varying float vLy;').replace('#include <color_fragment>', `diffuseColor.rgb*=vColor*${COLOR_SCALE.toFixed(1)}; diffuseColor.rgb=mix(diffuseColor.rgb,vec3(dot(diffuseColor.rgb,vec3(.5)))*vec3(1.7,1.15,.55),(uAut*.7+uWin*.9)*(1.-.7*vLy));`);
    } });
    this.plants = new THREE.Mesh(g, m); this.plants.name = 'water-plants'; this.plants.castShadow = q === 'high'; this.plants.receiveShadow = true; this.group.add(this.plants);
  }

  *_falls(F, level, uni) {
    const pos = [], uv = [], nrm = [], idx = []; this.mouths = [];
    for (const f of F.falls) {
      yield; const o = [Math.sin(f.rotY), Math.cos(f.rotY)]; let r = -1; for (let t = -1; t < 4; t += 0.1) if (F.land(f.x + o[0] * t, f.z + o[1] * t) > 0) r = t;
      // the real opening is where the river bed meets the rim
      const span = (s) => { let u = 0; for (let t = 0; t < f.width; t += 0.2) { const [x, z] = toWorld(f, s * t, r - 0.3); if (F.at(F.shore, x, z) > 0.1) break; u = t; } return u; }; const a = span(-1), b = span(1), W = a + b, cx = (b - a) / 2;
      this.mouths.push({ x: f.x, z: f.z, rotY: f.rotY, out: r, w: W, cx });
      const H = 21, NX = 12, NY = 10;
      // the rim may run askew to the flow: every column starts at its own rim point
      const rim = Array.from({ length: NX + 1 }, (_, i) => { let e = r - 2.5; for (let t = r - 2.5; t < r + 2.5; t += 0.05) { const [x, z] = toWorld(f, cx + (i / NX * 2 - 1) * W / 2 * 0.97, t); if (F.land(x, z) > 0) e = t; } return e; });
      const rs = rim.map((_, i) => { let q = 0, n = 0; for (let k = Math.max(0, i - 1); k <= Math.min(NX, i + 1); k++) { q += rim[k]; n++; } return q / n; });
      for (const lay of [0, 1]) { const base = pos.length / 3;
        for (let j = 0; j <= NY; j++) for (let i = 0; i <= NX; i++) {
          const s = i / NX * 2 - 1, t = j / NY, tt = t * t * 1.02, wob = noise2(i * 0.45 + f.x, 3) - 0.5, reach = 1.8 + wob * 0.7 + lay * 0.35 - 0.5 * s * s; const drop = t < 0.12 ? 0.10 * (t / 0.12) ** 2 : 0.10 + (H - 0.1) * ((t - 0.12) / 0.88) ** 1.55;
          const out = -0.7 + Math.min(1, t / 0.12) * 0.75 + reach * (1 - Math.exp(-Math.max(0, t - 0.08) * 4.5)), [x, z] = toWorld(f, cx + s * W / 2 * (1 + 0.10 * tt - 0.03), rs[i] + out);
          pos.push(x, level - 0.015 * lay - drop + (t < 0.05 ? 0.012 : 0), z); nrm.push(o[0] * 0.8, t < 0.1 ? 0.9 : 0.35, o[1] * 0.8); uv.push((s + 1) * W / 2 + lay * 3.3, drop + (lay ? 100 : 0));
        }
        for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) { const k = base + j * (NX + 1) + i; idx.push(k, k + NX + 1, k + 1, k + 1, k + NX + 1, k + NX + 2); } }
    }
    if (!idx.length) return; const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
    const m = new THREE.MeshStandardMaterial({ roughness: 0.35, transparent: true, side: THREE.DoubleSide });      // writes depth: otherwise the ambient occlusion pass draws the rock behind through the sheet
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, { uWav: { value: this.waves }, gTime: G.time, uSky: uni.uSky, gSnow: G.snow, uSeason: uni.uSeason });
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n varying vec2 vQ;').replace('#include <begin_vertex>', '#include <begin_vertex>\n vQ=uv;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n varying vec2 vQ; uniform sampler2D uWav; uniform float gTime,gSnow; uniform vec3 uSky; uniform vec4 uSeason;')
        .replace('#include <color_fragment>', `float lay=step(50.,vQ.y), y=vQ.y-lay*100., ice=smoothstep(.4,.9,gSnow)*uSeason.w*.75; float ty=sqrt(max(y,0.)+.05); float sp=gTime*(.62+.12*lay)*(1.-ice);
          float s1=texture2D(uWav,vec2(vQ.x*.30,ty*.55-sp)).a, s2=texture2D(uWav,vec2(vQ.x*.85+.3,ty*.9-sp*1.5)).a, s3=texture2D(uWav,vec2(vQ.x*1.9,ty*.35-sp*.8)).b; float st=s1*.45+s2*.35+s3*.3; float top=1.-smoothstep(.02,.5,y);
          float wh=smoothstep(.50,.80,st+.08*smoothstep(0.,8.,y)-top*.22); diffuseColor.rgb=mix(vec3(.09,.36,.42),vec3(.93,.97,.97),clamp(wh+.22*smoothstep(1.,9.,y)+.8*smoothstep(8.,15.,y),0.,1.)); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.70,.86,.95),ice*.7);
          float a=mix(.95,smoothstep(.22,.60,st+.12),lay*.75+.25*smoothstep(2.,12.,y)); a*=smoothstep(21.,11.,y+s1*4.)*mix(smoothstep(0.,.03,y),1.,lay); diffuseColor.a=a*mix(.96,.75,lay); if(diffuseColor.a<.06) discard;`)
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance+=uSky*.10*wh;');
    };
    m.customProgramCacheKey = () => 'terrain-falls';
    this.falls = new THREE.Mesh(g, m); this.falls.name = 'waterfalls'; this.falls.renderOrder = 4; this.group.add(this.falls);
  }
  /** Lilies sink and reeds turn to straw in winter and under lying snow. */
  update(season) { this.dead.value = season.w; }
  dispose() { this.group.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); }); this.map?.dispose(); this.waves?.dispose(); }
}
export { SHORE_RANGE };
