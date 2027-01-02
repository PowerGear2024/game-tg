/** Everything beyond the detailed chunks: one map of the whole city, one mesh of 64 m tiles that step aside for ready chunks, rivers as ribbons. */
import * as THREE from 'three';
import { G, clamp } from '../lib/shared.js';
import { L } from './surfaces.js';
import { inPoly, noise2, smooth } from './fields.js';
import { offscreen, compiled } from './slice.js';
import { TILE_M } from './citydata.js';

/** r asphalt, g paving, b its kind (0 dirt, .5 gravel, 1 stone) or forest where g = 0, a land. Drawn once on the GPU. */
export function* cityMap(renderer, city, quality) {
  const W = city.world, pos = [], col = [], idx = [], w = city.x1 - city.x0, h = city.z1 - city.z0;
  const put = (pts, tris, c) => { const n = pos.length / 3; for (const [x, z] of pts) { pos.push((x - city.x0) / w * 2 - 1, (z - city.z0) / h * 2 - 1, 0); col.push(...c); } for (const t of tris) idx.push(n + t[0], n + t[1], n + t[2]); };
  const poly = (p, c) => { const v = p.map(([x, z]) => new THREE.Vector2(x, z)); put(p, THREE.ShapeUtils.triangulateShape(v, []), c); };
  const ribbon = (pts, wd, c) => { const o = [], t = []; pts.forEach((p, i) => { const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / l * wd / 2, nz = (b[0] - a[0]) / l * wd / 2; o.push([p[0] + nx, p[1] + nz], [p[0] - nx, p[1] - nz]); if (i) t.push([i * 2 - 2, i * 2 - 1, i * 2], [i * 2 - 1, i * 2 + 1, i * 2]); }); put(o, t, c); };
  const PAVE = { dirt: 0, gravel: 0.5 }; let n = 0;
  for (const z of W.zones || []) if (z.type === 'forest') { poly(z.poly, [0, 0, 1, 1]); yield; }
  for (const b of city.bodies) { poly(b.poly, [0, 0, 0, 0]); yield; }
  for (const r of W.railways || []) ribbon(r.points, r.width, [0, 1, 0.5, 1]); yield;
  const roads = [...city.roadOf.values()];
  for (const r of roads) if (r.surface !== 'asphalt') { ribbon(r.pts, r.width, [0, 1, PAVE[r.surface] ?? 1, 1]); if (n++ % 20 === 0) yield; }
  for (const p of W.plazas || []) { const c = p.surface === 'asphalt' ? [1, 0, 0, 1] : [0, 1, PAVE[p.surface] ?? 1, 1]; poly(p.poly || Array.from({ length: 28 }, (_, i) => [p.x + Math.cos(i * 0.2244) * p.r, p.z + Math.sin(i * 0.2244) * p.r]), c); if (n++ % 20 === 0) yield; }
  for (const r of roads) if (r.surface === 'asphalt') { ribbon(r.pts, r.width + 2 * (r.sidewalk || 0), [0, 1, 1, 1]); if (n++ % 20 === 0) yield; }
  for (const r of roads) if (r.surface === 'asphalt') { ribbon(r.pts, r.width, [1, 0, 0, 1]); if (n++ % 20 === 0) yield; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aC', new THREE.Float32BufferAttribute(col, 4)); g.setIndex(idx);
  const m = new THREE.ShaderMaterial({ vertexShader: 'attribute vec4 aC; varying vec4 vC; void main(){ vC=aC; gl_Position=vec4(position,1.); }', fragmentShader: 'varying vec4 vC; void main(){ gl_FragColor=vC; }', depthTest: false, depthWrite: false, blending: THREE.NoBlending, side: THREE.DoubleSide, toneMapped: false });
  const S = quality === 'low' ? 1024 : 2048, rt = new THREE.WebGLRenderTarget(S, S, { depthBuffer: false, samples: 4, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, anisotropy: quality === 'low' ? 2 : 8 });
  const scene = new THREE.Scene(), mesh = new THREE.Mesh(g, m), cam = new THREE.Camera(); mesh.frustumCulled = false; scene.add(mesh);
  offscreen(renderer, () => { renderer.setRenderTarget(rt); renderer.compile(scene, cam); }); yield compiled(renderer, [m]);
  offscreen(renderer, () => { const c = renderer.getClearColor(new THREE.Color()), a = renderer.getClearAlpha(); renderer.setRenderTarget(rt); renderer.setClearColor(0x000000, 1); renderer.clear(true, false, false); renderer.render(scene, cam); renderer.setClearColor(c, a); }); g.dispose(); m.dispose(); return rt;
}

export class Far {
  *steps(ctx, city, surf, uni, noise) {
    const { renderer, quality: q } = ctx, r = city.r, pos = [], tile = [], idx = [], nx = Math.round((city.x1 - city.x0) / TILE_M), nz = Math.round((city.z1 - city.z0) / TILE_M); this.nx = nx; this.nz = nz; this.city = city;
    this.map = yield* cityMap(renderer, city, q);
    const H = city.reliefAt, C = q === 'low' ? 2 : 4, ch = TILE_M / C;
    for (let j = 0; j < nz; j++) { yield; for (let i = 0; i < nx; i++) {
      const X = city.x0 + i * TILE_M, Z = city.z0 + j * TILE_M; let flat = true; for (let b = 0; flat && b <= 16; b += 2) for (let a = 0; a <= 16; a += 2) if (Math.abs(H(X + a * 4, Z + b * 4)) > 0.02) { flat = false; break; }
      const n = flat ? 1 : C, s = TILE_M / n, base = pos.length / 3, id = j * nx + i, V = (x, y, z) => { pos.push(x, y, z); tile.push(id); return pos.length / 3 - 1; };
      for (let b = 0; b <= n; b++) for (let a = 0; a <= n; a++) V(X + a * s, H(X + a * s, Z + b * s) - 0.03, Z + b * s);
      for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) { const k = base + b * (n + 1) + a; idx.push(k, k + n + 1, k + n + 2, k, k + n + 2, k + 1); }
      // skirt: hides the difference in detail to a neighbour
      const rim = []; for (let a = 0; a < n; a++) rim.push([a, 0]); for (let a = 0; a < n; a++) rim.push([n, a]); for (let a = n; a > 0; a--) rim.push([a, n]); for (let a = n; a > 0; a--) rim.push([0, a]);
      if (!flat) { const lo = rim.map(([a, b]) => V(X + a * s, H(X + a * s, Z + b * s) - 1.1, Z + b * s)); rim.forEach(([a, b], k) => { const o = (k + 1) % rim.length, p = base + b * (n + 1) + a, u = base + rim[o][1] * (n + 1) + rim[o][0]; idx.push(p, u, lo[o], p, lo[o], lo[k]); }); }
    } }
    // wooded hills all around: the city ends in a landscape, not in a rim
    { yield; const R = [0, 26, 70, 130, 210, 330, 480, 700], M = 72, cx = (city.x0 + city.x1) / 2, cz = (city.z0 + city.z1) / 2, hx = (city.x1 - city.x0) / 2, hz = (city.z1 - city.z0) / 2, rows = [];
      const on = Array.from({ length: M }, (_, k) => { const p = k / M * 4, e = Math.floor(p), t = (p - e) * 2 - 1; return [[t, -1], [1, t], [-t, 1], [-1, -t]][e]; });
      for (const d of R) rows.push(on.map(([a, b]) => { const l = Math.hypot(a, b), x = cx + a * hx + a / l * d * 1.15, z = cz + b * hz + b / l * d * 1.15, u = smooth(10, 320, d), y = u * (12 + 46 * noise2(x / 190 + 40, z / 190) * noise2(x / 420, z / 420 + 9) * 1.7 + 9 * noise2(x / 60, z / 60 + 5)); pos.push(x, d ? y : H(clamp(x, city.x0, city.x1), clamp(z, city.z0, city.z1)) - 0.03, z); tile.push(-1); return pos.length / 3 - 1; }));
      for (let i = 1; i < rows.length; i++) for (let k = 0; k < M; k++) { const o = (k + 1) % M; idx.push(rows[i][k], rows[i - 1][k], rows[i - 1][o], rows[i][k], rows[i - 1][o], rows[i][o]); } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aTile', new THREE.Float32BufferAttribute(tile, 1)); g.setIndex(idx); g.computeVertexNormals(); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5); this.tris = idx.length / 3; yield;
    this.on = new THREE.DataTexture(new Uint8Array(nx * nz), nx, nz, THREE.RedFormat); this.on.unpackAlignment = 1; this.on.needsUpdate = true;
    const m = this.material = q === 'low' ? new THREE.MeshLambertMaterial() : new THREE.MeshStandardMaterial({ roughness: 0.95 }), u = this.uniforms = { ...surf.uniforms, uNz: { value: noise }, uMap: { value: this.map.texture }, uOn: { value: this.on }, uBox: { value: new THREE.Vector4(city.x0, city.z0, 1 / (city.x1 - city.x0), 1 / (city.z1 - city.z0)) }, uSeason: uni.uSeason, uSky: uni.uSky };
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, u, { gSnow: G.snow, gWet: G.wet });
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n attribute float aTile; uniform sampler2D uOn; varying vec3 vP; varying vec3 vWN; varying float vRim;')
        .replace('#include <project_vertex>', `#include <project_vertex>\n vP=position; vWN=normal; vRim=step(aTile,-.5); if(aTile>-.5&&texelFetch(uOn,ivec2(int(aTile+.5)%${nx},int(aTile+.5)/${nx}),0).r>.5) gl_Position=vec4(2.,2.,2.,1.);`);
      let f = sh.fragmentShader.replace('#include <common>', `#include <common>
        precision mediump sampler2DArray; uniform sampler2DArray uAlb; uniform sampler2D uNz,uMap; uniform highp vec4 uBox; uniform vec4 uSeason; uniform float gSnow,gWet; varying highp vec3 vP; varying vec3 vWN; varying float vRim; vec3 fN; uniform vec3 uSky; float wfr;
        vec3 lin(vec3 c){ return c*(c*(c*.305306+.682171)+.012523); } vec3 mean(float l){ return lin(textureLod(uAlb,vec3(.5,.5,l),12.).rgb); }`)
        .replace('#include <color_fragment>', `highp vec2 p=vP.xz; vec4 c=texture2D(uMap,(p-uBox.xy)*uBox.zw), n1=texture2D(uNz,p/410.), n2=texture2D(uNz,p/93.);
          highp vec2 ou=abs(p-uBox.xy-.5/uBox.zw)-.5/uBox.zw; float rim=vRim; c.rg*=1.-smoothstep(0.,2.,max(ou.x,ou.y)); c.a=max(c.a,rim*smoothstep(-2.,20.,max(ou.x,ou.y)));
          highp float cd=distance(cameraPosition,vP); float wat=1.-c.a; if(cd<420.&&textureLod(uMap,(p-uBox.xy)*uBox.zw,0.).a<.5&&rim<.5) discard; float kd=c.b/max(c.g,.02), fo=max(max(c.b-c.g-c.r,0.),rim*smoothstep(0.,15.,length(max(ou,0.))));
          vec3 g=mean(${L.grass}.)*(uSeason.x*vec3(.80,1.04,.70)+uSeason.y*vec3(.74,.90,.70)+uSeason.z*vec3(1.42,1.0,.58)+uSeason.w*vec3(1.05,1.0,.95))*mix(vec3(.66,.80,.70),vec3(1.14,1.06,.86),smoothstep(.2,.8,n1.r*.55+n2.r*.45))*.96; g=mix(g,dot(g,vec3(.25,.6,.15))*vec3(1.42,1.12,.64),uSeason.w*.8);
          vec3 crown=mix(mix(vec3(.045,.085,.028),vec3(.20,.10,.03),uSeason.z*.8),vec3(.10,.085,.07),uSeason.w)*(.6+.9*n2.g*n2.b+.5*n1.b); g=mix(g,crown,fo*mix(.55,1.,rim)); float pv=smoothstep(.3,.7,c.g+c.r);
          vec3 pc=kd<.25?mean(${L.dirt}.):kd<.75?mean(${L.gravel}.):vec3(dot(mean(${L.slab}.),vec3(.34)))*vec3(1.03,1.01,.98); g=mix(g,pc*.95,pv); float as=smoothstep(.3,.7,c.r); g=mix(g,mean(${L.asphalt}.)*.98,as); float hard=max(pv,as); g*=1.-gWet*(.2+.2*hard)*(1.-gSnow);
          float sn=smoothstep(.0,.5,smoothstep(0.,.9,gSnow*1.35-n2.r*.3)-hard*.5)*mix(1.,.55,fo); g=mix(g,vec3(.83,.88,.97)*(.94+.1*n2.g),sn*mix(.97,.8,hard)); fN=normalize(vWN+vec3(n2.r-.5,0.,n2.g-.5)*fo*1.4); { float fr=pow(1.-clamp(normalize(cameraPosition-vP).y,0.,1.),4.); wfr=wat*(.05+.6*fr)*(1.-sn); g=mix(g,vec3(.02,.09,.10),wat*(1.-.6*sn)); } diffuseColor.rgb=g;`)
        .replace('#include <normal_fragment_maps>', 'normal=normalize(mat3(viewMatrix)*fN);').replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance+=uSky*wfr;');
      if (q === 'low' && THREE.ShaderChunk.lights_pars_begin.includes('eSkyLight')) f = f.replace('#include <lights_fragment_begin>', '#include <lights_fragment_begin>\n { vec3 sk=eSkyLight(fN,1.); irradiance+=PI*sk; totalEmissiveRadiance+=sk*.018; }');
      sh.fragmentShader = f;
    };
    m.customProgramCacheKey = () => `terrain-far${nx}${q === 'low' ? '' : 'p'}`;
    this.mesh = new THREE.Mesh(g, m); this.mesh.name = 'far-ground'; this.mesh.frustumCulled = false; this.mesh.matrixAutoUpdate = false; this.mesh.receiveShadow = false; this.mesh.renderOrder = 3; return this;
  }
  /** Tile ix:iz (world chunk numbers) gives way to its detailed chunk, or returns. */
  hide(ix, iz, yes) { const i = ix - this.city.x0 / TILE_M, j = iz - this.city.z0 / TILE_M; if (i < 0 || j < 0 || i >= this.nx || j >= this.nz) return; this.on.image.data[j * this.nx + i] = yes ? 255 : 0; this.on.needsUpdate = true; }
  dispose() { this.mesh?.geometry.dispose(); this.material?.dispose(); this.map?.dispose(); this.on?.dispose(); }
}

/** Rivers (outline = one bank forth, the other back) and ponds as strips; aEdge = distance to the bank, walled bank or not. */
export function* riverStrips(city, level, every = 1) {
  const pos = [], fl = [], ed = [], idx = [], bodies = city.bodies.filter((b) => b.natural), walls = []; for (const t of city.tiles.values()) for (const g of t.granite) walls.push(g.pts);
  const dist = (p, x, z) => { let d = 1e9; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length], dx = b[0] - a[0], dz = b[1] - a[1], u = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1e-9), 0, 1); d = Math.min(d, (x - a[0] - dx * u) ** 2 + (z - a[1] - dz * u) ** 2); } return Math.sqrt(d); };
  const box = new Map(bodies.map((b) => { let q = [1e9, 1e9, -1e9, -1e9]; for (const [x, z] of b.poly) q = [Math.min(q[0], x), Math.min(q[1], z), Math.max(q[2], x), Math.max(q[3], z)]; return [b, q]; }));
  const wall = new Set(); for (const w of walls) for (const p of w) wall.add(`${p[0]},${p[1]}`);
  let layer = 0; for (const b of bodies) {
    const others = bodies.filter((o) => o !== b && o.kind === 'river'), y = level - 0.004 * layer++, isW = (p) => (wall.has(`${p[0]},${p[1]}`) ? 1 : 0);
    const put = (x, z, t, fx, fz, w) => { for (const o of others) { const q = box.get(o); if (x > q[0] && x < q[2] && z > q[1] && z < q[3] && inPoly(o.poly, x, z)) t = Math.max(t, dist(o.poly, x, z)); } pos.push(x, y, z); ed.push(t, w); fl.push(fx, fz, 0); return pos.length / 3 - 1; };
    const p = b.poly, n = p.length; let prev = null;
    if (b.kind === 'river') { const h = n >> 1, sp = b.id.includes('yar') ? 0.6 : 0.8; for (let i = 0; i < h; i++) {
      if (i % 12 === 0) yield; if (i % every && i < h - 1) continue; const a = p[i], c = p[n - 1 - i], w = Math.hypot(a[0] - c[0], a[1] - c[1]), i0 = Math.max(0, i - 1), i1 = Math.min(h - 1, i + 1), dx = (p[i1][0] + p[n - 1 - i1][0] - p[i0][0] - p[n - 1 - i0][0]), dz = (p[i1][1] + p[n - 1 - i1][1] - p[i0][1] - p[n - 1 - i0][1]), l = Math.hypot(dx, dz) || 1, fx = dx / l * sp, fz = dz / l * sp, wa = isW(a), wc = isW(c), row = [0, 0.5, 1].map((t) => put(a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t, Math.min(t, 1 - t) * w, fx * (t === 0.5 ? 1 : 0.4), fz * (t === 0.5 ? 1 : 0.4), t < 0.5 ? wa : t > 0.5 ? wc : (wa + wc) / 2));
      if (prev) for (let k = 0; k < 2; k++) idx.push(prev[k], row[k], row[k + 1], prev[k], row[k + 1], prev[k + 1]); prev = row; } }
    else { let cx = 0, cz = 0; for (const [x, z] of p) { cx += x / n; cz += z / n; } const c = put(cx, cz, dist(p, cx, cz), 0, 0, 0), rim = p.map(([x, z]) => put(x, z, 0, 0, 0, 0)), mid = p.map(([x, z]) => put((x + cx) / 2, (z + cz) / 2, dist(p, (x + cx) / 2, (z + cz) / 2), 0, 0, 0)); for (let i = 0; i < n; i++) { const o = (i + 1) % n; idx.push(c, mid[i], mid[o], mid[i], rim[i], rim[o], mid[i], rim[o], mid[o]); } yield; }
  }
  // facing up whatever the winding of the outline was
  for (let i = 0; i < idx.length; i += 3) { const [a, b, c] = [idx[i] * 3, idx[i + 1] * 3, idx[i + 2] * 3]; if ((pos[b + 2] - pos[a + 2]) * (pos[c] - pos[a]) - (pos[b] - pos[a]) * (pos[c + 2] - pos[a + 2]) < 0) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aFlow', new THREE.Float32BufferAttribute(fl, 3)); g.setAttribute('aEdge', new THREE.Float32BufferAttribute(ed, 2)); g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3)); g.setIndex(idx); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5); return g;
}
