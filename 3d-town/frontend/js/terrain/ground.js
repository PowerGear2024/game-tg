/** Ground: one conforming adaptive mesh + raised sidewalks/curbs, one splat shader driven by the distance-field masks. */
import * as THREE from 'three';
import { G, clamp, rng, toWorld } from '../lib/shared.js';
import { RANGE, SHORE_RANGE, walkLine, smoothLine } from './fields.js';
import { L, T, TILE } from './surfaces.js';

export const WALK_Y = 0.045, CURB_Y = 0.075;

function maskTexture(F, chans) {
  const { w, h } = F, d = new Uint8Array(w * h * 4);
  chans.forEach(([g, r], c) => { const k = 127.5 / r; for (let i = 0, o = c; i < g.length; i++, o += 4) d[o] = clamp(127.5 + g[i] * k, 0, 255); });
  return dataTex(d, w, h);
}
function dataTex(d, w, h) {
  const t = new THREE.DataTexture(d, w, h, THREE.RGBAFormat); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
}

/** Quadtree with shared border vertices → no cracks. finest = 1 m near water, rims and slopes. */
function terrainGeometry(F, world, fine) {
  const NX = Math.ceil(F.sx / 8), NZ = Math.ceil(F.sz / 8), W = NX * 8 + 1, key = (i, j) => j * W + i, leaves = [], used = new Set();
  const X = (i) => F.x0 + i, Z = (j) => F.z0 + j;
  const want = (i, j, s) => {
    const x = X(i + s / 2), z = Z(j + s / 2), sh = F.at(F.shore, x, z), e = F.at(F.edge, x, z);
    if (e < -s * 0.75 - 2.2) return 99;                                // off the island
    if (sh > -s * 0.75 - 3 && sh < s * 0.75 + 0.3) return fine;
    if (Math.abs(e + 0.75) < s * 0.75 + 0.8) return fine;
    for (const h of world.hills || []) if (Math.hypot(x - h.x, z - h.z) < h.r + s * 0.7) return Math.max(fine, h.h / (h.r * h.r) > 0.03 ? 1 : 2);
    return 8;
  };
  const split = (i, j, s) => {
    const q = want(i, j, s); if (q === 99) return;
    if (s > q) { const h = s / 2; split(i, j, h); split(i + h, j, h); split(i, j + h, h); split(i + h, j + h, h); return; }
    leaves.push(i, j, s); used.add(key(i, j)).add(key(i + s, j)).add(key(i, j + s)).add(key(i + s, j + s));
  };
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) split(i * 8, j * 8, 8);

  const pos = [], land = [], idx = [], vid = new Map(), cut = new Map();
  const add = (x, z, l) => { pos.push(x, F.height(x, z), z); land.push(l); return land.length - 1; };
  const V = (i, j) => { const k = key(i, j) * 2; let v = vid.get(k); if (v === undefined) { const x = X(i), z = Z(j); vid.set(k, v = add(x, z, F.land(x, z) + 0.12)); } return v; };
  const mid = (a, b) => {
    const k = a < b ? a * 4e6 + b : b * 4e6 + a; let v = cut.get(k);
    if (v === undefined) { const t = land[a] / (land[a] - land[b]); cut.set(k, v = add(pos[a * 3] + (pos[b * 3] - pos[a * 3]) * t, pos[a * 3 + 2] + (pos[b * 3 + 2] - pos[a * 3 + 2]) * t, 1e-6)); }
    return v;
  };
  const tri = (a, b, c) => {
    const t = [a, b, c], o = [];
    for (let i = 0; i < 3; i++) { const p = t[i], q = t[(i + 1) % 3]; if (land[p] > 0) o.push(p); if ((land[p] > 0) !== (land[q] > 0)) o.push(mid(p, q)); }
    for (let i = 2; i < o.length; i++) idx.push(o[0], o[i - 1], o[i]);
  };
  for (let l = 0; l < leaves.length; l += 3) {
    const i = leaves[l], j = leaves[l + 1], s = leaves[l + 2], ring = [];
    for (let k = 0; k < s; k++) if (used.has(key(i, j + k))) ring.push(V(i, j + k));
    for (let k = 0; k < s; k++) if (used.has(key(i + k, j + s))) ring.push(V(i + k, j + s));
    for (let k = 0; k < s; k++) if (used.has(key(i + s, j + s - k))) ring.push(V(i + s, j + s - k));
    for (let k = 0; k < s; k++) if (used.has(key(i + s - k, j))) ring.push(V(i + s - k, j));
    if (ring.length === 4) { if ((i + j) / s & 1) { tri(ring[0], ring[1], ring[2]); tri(ring[0], ring[2], ring[3]); } else { tri(ring[1], ring[2], ring[3]); tri(ring[1], ring[3], ring[0]); } } else {
      const x = X(i + s / 2), z = Z(j + s / 2), c = add(x, z, F.land(x, z) + 0.12);
      for (let k = 0; k < ring.length; k++) tri(c, ring[k], ring[(k + 1) % ring.length]);
    }
  }
  return { pos, idx };
}

/** Raised sidewalks (clipped cell mesh) and curb stones along both borders. Lowered at crossings. */
function sidewalks(F, out, drop, deck) {
  const f = (x, z) => { const s = F.at(F.shore, x, z); return Math.max(F.at(F.wide, x, z), -F.at(F.asphalt, x, z), -F.at(F.street, x, z), 0.35 - s, 0.2 - F.at(F.edge, x, z), -deck(x, z)); };
  const cell = 1.2, nx = Math.ceil(F.sx / cell), nz = Math.ceil(F.sz / cell), W = nx + 1, v = new Float32Array(W * (nz + 1));
  let any = false;
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) { const x = F.x0 + i * cell, z = F.z0 + j * cell; const q = F.at(F.wide, x, z) < 1 ? f(x, z) : 1; v[j * W + i] = q || 1e-5; any ||= q < 0; }
  if (!any) return;
  const push = (x, y, z, n, k, s) => { out.pos.push(x, y, z); out.nrm.push(n[0], n[1], n[2]); out.kind.push(k); out.s.push(s); return out.kind.length - 1; }, up = [0, 1, 0];
  const vm = new Map(), vert = (id, x, z) => { let q = vm.get(id); if (q === undefined) vm.set(id, q = push(x, WALK_Y * (0.35 + 0.65 * drop(x, z)), z, up, 1, 0)); return q; };
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const c = [[i, j], [i, j + 1], [i + 1, j + 1], [i + 1, j]], o = [];
    const val = c.map(([a, b]) => v[b * W + a]); if (val.every((q) => q >= 0)) continue;
    for (let k = 0; k < 4; k++) {
      const [a, b] = c[k], [p, q] = c[(k + 1) % 4], va = val[k], vb = val[(k + 1) % 4], ia = b * W + a, ib = q * W + p;
      if (va < 0) o.push(vert(ia * 3, F.x0 + a * cell, F.z0 + b * cell));
      if ((va < 0) !== (vb < 0)) { const lo = Math.min(ia, ib), dir = Math.abs(ia - ib) === 1 ? 1 : 2, t = va / (va - vb); o.push(vert(lo * 3 + dir, F.x0 + (a + (p - a) * t) * cell, F.z0 + (b + (q - b) * t) * cell)); }
    }
    for (let k = 2; k < o.length; k++) out.idx.push(o[0], o[k - 1], o[k]);
  }
  for (const line of F.contours((x, z) => (F.at(F.wide, x, z) < 1 ? f(x, z) : 1), cell)) {
    const p = simplify(smoothLine(line, 1), 0.025); let s = 0, prev = null;
    for (let i = 0; i < p.length; i++) {
      const a = p[Math.max(0, i - 1)], b = p[Math.min(p.length - 1, i + 1)]; let tx = b[0] - a[0], tz = b[1] - a[1]; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
      if (i) s += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
      let ox = -tz, oz = tx; const [x, z] = p[i]; if (f(x + ox * 0.3, z + oz * 0.3) < f(x - ox * 0.3, z - oz * 0.3)) { ox = -ox; oz = -oz; }   // outwards
      const road = F.at(F.asphalt, x, z) < 0.25, k = 0.35 + 0.65 * drop(x, z), top = (road ? CURB_Y : 0.058) * k, wIn = road ? 0.2 : 0.12, bev = 0.03;
      const prof = road ? [[-wIn, WALK_Y * k - 0.02], [-wIn + 0.015, top], [0.02 - bev, top], [0.03, top - bev], [0.045, -0.06]] : [[-wIn, top], [0.02 - bev, top], [0.045, -0.06]];
      const ns = road ? [[-0.7, 0.7], [0, 1], [0.25, 0.97], [0.85, 0.5], [1, 0.05]] : [[-0.1, 1], [0.35, 0.93], [1, 0.1]];
      const row = prof.map(([o, y], q) => push(x + ox * o, y, z + oz * o, [ox * ns[q][0], ns[q][1], oz * ns[q][0]], road ? 2 : 2.4, s));
      if (prev) { const flip = ox * -tz + oz * tx > 0; for (let q = 0; q + 1 < Math.min(prev.length, row.length); q++) { const A = prev[q], B = row[q], C = row[q + 1], D = prev[q + 1]; if (flip) out.idx.push(A, B, C, A, C, D); else out.idx.push(A, C, B, A, D, C); } }
      prev = row;
    }
  }
}

/** Douglas–Peucker: long straight curbs need few segments. */
function simplify(p, tol) {
  const keep = new Uint8Array(p.length); keep[0] = keep[p.length - 1] = 1; if (p.length > 8) keep[p.length >> 1] = 1;
  const go = (a, b) => { if (b - a < 2) return; const [x, z] = p[a], dx = p[b][0] - x, dz = p[b][1] - z, l = Math.hypot(dx, dz) || 1e-9; let m = 0, k = 0; for (let i = a + 1; i < b; i++) { const d = Math.abs((p[i][0] - x) * dz - (p[i][1] - z) * dx) / l; if (d > m) { m = d; k = i; } } if (m > tol || l > 9) { k ||= (a + b) >> 1; keep[k] = 1; go(a, k); go(k, b); } };
  if (p.length > 8) { go(0, p.length >> 1); go(p.length >> 1, p.length - 1); } else keep.fill(1);
  return p.filter((_, i) => keep[i]);
}

const FRAG_HEAD = /* glsl */`
precision highp sampler2DArray;
uniform sampler2DArray uAlb, uNrm, uOff; uniform sampler2D uM0, uM1, uM2; uniform vec4 uRect; uniform vec3 uCirc[3]; uniform float uPR;
uniform float gSnow, gWet, gTime, uRain, uReflK; uniform vec4 uSeason; uniform vec3 uSky;
varying vec3 vP; varying vec3 vWN; varying vec2 vKS;
float hh(vec2 p){ return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5453); }
uniform sampler2D uNoi; vec4 vn4(vec2 p){ vec2 i=floor(p),f=p-i; f=f*f*(3.-2.*f); return textureLod(uNoi,(i+f+.5)/128.,0.); }
float vn(vec2 p){ return vn4(p).x; }
struct Srf { vec3 c; float h; vec2 n; float ao; float r; };
Srf fetchS(float l, vec2 uv, vec2 dx, vec2 dy, float r){ vec4 a=textureGrad(uAlb,vec3(uv,l),dx,dy), n=textureGrad(uNrm,vec3(uv,l),dx,dy); return Srf(pow(a.rgb,vec3(2.2)),a.a,n.xy*2.-1.,n.b,r); }
void mixS(inout Srf g, Srf s, float w){ g.c=mix(g.c,s.c,w); g.h=mix(g.h,s.h,w); g.n=mix(g.n,s.n,w); g.ao=mix(g.ao,s.ao,w); g.r=mix(g.r,s.r,w); }
float hblend(float k, float hg, float hs){ return smoothstep(-.18,.18,(k-.5)*1.4+(hs-hg)*.7*(1.-abs(2.*k-1.))); }
vec2 rings(vec2 p){ vec2 n=vec2(0.); for(int k=0;k<2;k++){ vec2 q=p*(3.1+float(k)*1.7)+float(k)*7.3; vec2 c=floor(q); float t=gTime*1.25+hh(c+float(k)*3.)*9.; vec2 o=fract(q)-.5-(vec2(hh(c+floor(t)),hh(c+floor(t)+5.))-.5)*.5; float f=fract(t), r=length(o); float w=sin((r-f*.42)*52.)*smoothstep(.09,.0,abs(r-f*.42))*(1.-f); n+=o/max(r,.02)*w; } return n; }
vec3 sWN; float sRough, sRefl;
void surface(inout vec3 diffuse){
  vec2 p=vP.xz, dx=dFdx(p), dy=dFdy(p); float px=max(length(dx),length(dy)); vec2 mu=(p-uRect.xy)*uRect.zw;
  vec4 m0=(texture2D(uM0,mu)-.5)*${(RANGE * 2).toFixed(1)}, m1=texture2D(uM1,mu), n0=vn4(p*.83), z=texture2D(uM2,mu+(n0.xy-.5)*4.*uRect.zw); if(z.a>.02) z.a=texture2D(uM2,mu).a;
  float dDirt=(m1.r-.5)*${(RANGE * 2).toFixed(1)}, dBuild=(m1.g-.5)*${(RANGE * 2).toFixed(1)}, dShore=(m1.b-.5)*${(SHORE_RANGE * 2).toFixed(1)}, built=m1.a;
  float n1=vn(p*.043), n2=vn(p*.19+3.), n3=n0.z, n4=vn(p*2.7);
  float paved=0., soft=1.; Srf g; bool deck=vKS.x>2.9; if(deck){ dShore=9.; dBuild=9.; }
  if(vKS.x>.5&&vKS.x<2.9){                                                       // sidewalk / curb geometry
    if(vKS.x<1.5){ g=fetchS(${L.slab}.,p/3.6,dx/3.6,dy/3.6,.82); g.c=mix(g.c,vec3(dot(g.c,vec3(.34)))*vec3(1.05,1.02,.98),.62)*.98; }
    else { float s=vKS.y/1.1, id=floor(s), j=min(fract(s),1.-fract(s))*1.1; g=fetchS(${L.rock}.,p/2.3+vP.y*.7,dx/2.3,dy/2.3,.85); g.c=mix(g.c,vec3(.44,.40,.36),.55)*(.82+.36*hh(vec2(id,3.)))*mix(.45,1.,smoothstep(.004,.022,j)); g.n*=.5; }
    paved=1.; g.c*=.92+.16*n3;
  } else {
    // fully paved pixels never show turf: skip its layers
    bool full=dShore>.2&&(deck||m0.r<-.1||m0.g<-.55||m0.b<-1.15); if(full){ g=Srf(vec3(.10,.08,.05),.1,vec2(0.),1.,.9); z=vec4(0.); dDirt=9.; } else {
    g=fetchS(${L.grass}.,p/${T(0)},dx/${T(0)},dy/${T(0)},.95);
    vec2 pr=mat2(.8,.6,-.6,.8)*p/11.; vec3 far=pow(textureGrad(uAlb,vec3(pr,0.),dx/11.,dy/11.).rgb,vec3(2.2)); g.c=mix(g.c,far,.35);
    vec3 tint=uSeason.x*vec3(.80,1.04,.70)+uSeason.y*vec3(.74,.90,.70)+uSeason.z*vec3(1.42,1.0,.58)+uSeason.w*vec3(1.22,.98,.80);
    g.c*=tint*mix(vec3(.66,.80,.70),vec3(1.14,1.06,.86),smoothstep(.2,.8,n1*.55+n2*.45)); g.c*=.84+.32*n3;
    g.c=mix(g.c,g.c*vec3(1.35,1.12,.76),smoothstep(.62,.88,n2)*.40);
    if(z.g>.02){ Srf s=fetchS(${L.forest}.,p/${T(3)},dx/${T(3)},dy/${T(3)},.95); s.c*=mix(vec3(.86,.95,.8),vec3(1.12,1.02,.9),n2)*mix(vec3(1.),vec3(1.25,.95,.7),uSeason.z); mixS(g,s,hblend(smoothstep(.12,.62,z.g*.9+(n2-.5)*.7-(1.-z.g)*.2),g.h,s.h)); }
    if(z.b>.02){ g.c=mix(g.c,g.c*vec3(1.30,1.10,.70),z.b*(.35+.45*n2)); }
    }
    float bare=smoothstep(.9,.25,dBuild+(n3-.5)*.7)*.75; float w=max(bare,0.);
    float soil=step(.75,z.a), site=(1.-soil)*smoothstep(.1,.35,z.a)*smoothstep(.25,.6,n2*.6+n3*.4);
    w=max(w,max(soil,site)); float kd=smoothstep(.30,-.22,dDirt+(n3-.5)*.55+(n4-.5)*.22); w=max(w,kd);
    if(w>.01){ Srf s=fetchS(${L.dirt}.,p/${T(1)},dx/${T(1)},dy/${T(1)},.93); s.c*=mix(1.,.86+.3*n2,1.); if(soil>.5){ float f=sin(p.x*8.4+(n3-.5)*.8); s.c*=vec3(.62,.55,.50)*(.85+.3*f); s.n.x+=-cos(p.x*8.4)*.38; } s.c*=mix(.80,1.05,smoothstep(.0,.6,-dDirt+bare)); w=soil>.5?1.:hblend(w,g.h,s.h); mixS(g,s,w); soft=1.-w*.5; paved=max(paved,w*.35); }
    float kb=smoothstep(.15,.7,z.r+(n2-.5)*.35); float ks=max(kb,smoothstep(.55,-.25,dShore+(n3-.5)*.9)*(1.-.75*smoothstep(.4,.9,built)*step(0.,dShore)));
    if(ks>.01){ bool sand=z.r+(n4-.5)*.2>.22; float l=sand?${L.sand}.:${L.gravel}., t=sand?${T(2)}:${(TILE[7] * 1.35).toFixed(2)}; Srf s=fetchS(l,p/t,dx/t,dy/t,.9); if(!sand) s.c*=vec3(.80,.72,.60); float wetK=smoothstep(.35,-.35,dShore+(n3-.5)*.4); s.c*=1.-.42*wetK; s.r-=.45*wetK; mixS(g,s,hblend(ks,g.h,s.h)); soft*=1.-ks*.4; }
    float land=smoothstep(-.02,.05,dShore);
    if(m0.a<.6){ float k=smoothstep(.16,-.12,m0.a+(n4-.5)*.34)*land; if(k>.01){ Srf s=fetchS(${L.gravel}.,p/${T(7)},dx/${T(7)},dy/${T(7)},.9); s.c*=.88+.26*n2; k=hblend(k,g.h,s.h); mixS(g,s,k); paved=max(paved,k*.7); } }
    float fz=smoothstep(.035,.10,px);
    if(m0.b<.9){ vec2 uv=p/${T(5)}; vec3 o=textureLod(uOff,vec3(uv,1.),0.).xyz; vec2 ce=(floor(uv*512.)+.5)/512.*${T(5)}+(o.xy-.5)*2.; float dc=(texture2D(uM0,(ce-uRect.xy)*uRect.zw).b-.5)*${(RANGE * 2).toFixed(1)};
      float pr=mix(smoothstep(.02,-.02,dc+.13-(o.z-.5)*.22),smoothstep(.12,-.12,m0.b),fz)*land; if(pr>.01){ Srf s=fetchS(${L.slab}.,uv,dx/${T(5)},dy/${T(5)},.80); float st=smoothstep(.20,.42,s.h); float gj=mix(smoothstep(-.9,-.1,dc),1.,smoothstep(.42,.62,n3*.5+n2*.5)); float k=pr*mix(mix(1.,st,gj),1.,fz*.8); s.c*=.90+.2*n2; mixS(g,s,k); paved=max(paved,k); } }
    if(m0.g<.9){ float R=0.; vec2 q; for(int i=0;i<3;i++){ vec2 d=p-uCirc[i].xy; if(uCirc[i].z>0.&&dot(d,d)<(uCirc[i].z+.06)*(uCirc[i].z+.06)){ q=d; R=uCirc[i].z; } }
      if(R>0.){ float r=max(length(q),.01); vec2 e=q/r, t=vec2(-e.y,e.x); vec2 uv=vec2(atan(q.y,q.x)*1.2732395,(R-r)/uPR); vec2 gx=vec2(dot(t,dx)/r*1.2732395,-dot(e,dx)/uPR), gy=vec2(dot(t,dy)/r*1.2732395,-dot(e,dy)/uPR);
        Srf s=fetchS(${L.plaza}.,uv,gx,gy,.78); s.n=s.n.x*t-s.n.y*e; s.c*=.90+.22*n2; float k=smoothstep(R+.05,R+.01,r)*land; mixS(g,s,k); paved=max(paved,k); }
      else { vec2 uv=p/${T(4)}; vec3 o=textureLod(uOff,vec3(uv,0.),0.).xyz; vec2 ce=(floor(uv*512.)+.5)/512.*${T(4)}+(o.xy-.5)*2.; float dc=(texture2D(uM0,(ce-uRect.xy)*uRect.zw).g-.5)*${(RANGE * 2).toFixed(1)};
        float pr=mix(smoothstep(.02,-.02,dc+.06-(o.z-.5)*.1),smoothstep(.1,-.1,m0.g),fz)*land; if(pr>.01){ Srf s=fetchS(${L.cobble}.,uv,dx/${T(4)},dy/${T(4)},.80); float st=smoothstep(.18,.40,s.h); float k=pr*mix(mix(1.,st,smoothstep(-.5,-.05,dc)),1.,fz); s.c*=.90+.22*n2; mixS(g,s,k); paved=max(paved,k); } } }
    if(m0.r<.2){ float k=smoothstep(.05,-.03,m0.r)*land; Srf s=fetchS(${L.asphalt}.,p/${T(8)},dx/${T(8)},dy/${T(8)},.88); s.c*=.86+.28*n2; s.c*=mix(1.,.74,smoothstep(-.5,.0,m0.r)); s.c=mix(s.c,s.c*vec3(1.25,1.12,.92),smoothstep(-.45,-.05,m0.r+(n3-.5)*.4)*.6); mixS(g,s,k); paved=max(paved,k); }
    g.ao*=mix(.62,1.,smoothstep(-.1,.9,dBuild));
    if(dShore<0.) g.c*=mix(vec3(1.),vec3(.50,.62,.56),smoothstep(-.35,-1.8,dShore));
  }
  g.c*=mix(1.,g.ao,.85)*mix(vec3(1.),vec3(.84,.81,.76),smoothstep(.5,1.,paved)); vec2 nn=g.n;
  // rain: darker, glossy, puddles in the hollows
  float wet=gWet*(1.-smoothstep(.3,.7,gSnow)); float pd=0.;
  if(wet>.01){ float bas=vn(p*.42+20.)*.65+vn(p*1.3)*.35; pd=smoothstep(.0,.16,(bas-.68+.20*wet)*wet*step(.2,paved)-(g.h-.35)*.10*paved)*smoothstep(.15,.5,paved)*step(.8,vWN.y); pd*=smoothstep(.35,.9,wet);
    g.c*=1.-wet*(.22+.22*paved); g.r=mix(g.r,mix(.62,.30,paved),wet*.9); nn=mix(nn,vec2(0.),pd*.94); g.r=mix(g.r,.05,pd); g.c*=1.-.45*pd; if(uRain>.02&&px<.03) nn+=rings(p)*.16*uRain*(pd+.12*paved); }
  // snow: full on grass, trodden on paving
  float sa=smoothstep(0.,.9,gSnow*1.35-vn(p*.9)*.35); float sn=0.;
  if(sa>.005&&vP.y>-.62){ float tr=paved*(.42+.62*g.h+.45*(n3-.5)+.25*(n2-.5)); sn=clamp(smoothstep(.0,.42,sa-tr*.93-(1.-sa)*g.h*.5),0.,1.)*smoothstep(.45,.75,vWN.y); vec3 sc=mix(vec3(.72,.80,.93),vec3(.93,.955,1.),.55+.45*n4)*(.95+.07*n2); g.c=mix(g.c,sc,sn*mix(.97,.80,paved)); nn=mix(nn,vec2(vn(p*3.1)-.5,vn(p*3.1+4.)-.5)*.22+nn*.15,sn); g.r=mix(g.r,.72,sn); }
  sWN=normalize(normalize(vWN)+vec3(nn.x,0.,nn.y)*mix(1.,.35,smoothstep(.02,.2,px)));
  sRough=clamp(g.r,.04,1.); sRefl=(pd*.9+wet*paved*.22)*(1.-sn);
  diffuse=g.c;
}
`;

export class Ground {
  constructor(ctx, F, surf, uni, addPaving) {
    const { world } = ctx, q = ctx.quality;
    this.uni = uni;
    const crossings = this.crossings = findCrossings(F, world);
    const drop = (x, z) => { let k = 1; for (const c of crossings) { const dx = x - c.x, dz = z - c.z, u = Math.abs(dx * c.nx + dz * c.nz); if (Math.abs(dx * c.tx + dz * c.tz) < c.w + 3) k = Math.min(k, clamp((u - c.hw + 0.1) / 0.9, 0, 1)); } return k; };
    const t = terrainGeometry(F, world, q === 'low' ? 2 : 1);
    const out = { pos: t.pos, idx: t.idx, nrm: [], kind: [], s: [] }, n = [0, 1, 0];
    for (let i = 0; i < t.pos.length; i += 3) { F.normal(t.pos[i], t.pos[i + 2], n); out.nrm.push(n[0], n[1], n[2]); out.kind.push(0); out.s.push(0); }
    this.terrainTris = t.idx.length / 3;
    // signed distance to the nearest bridge deck rectangle: raised walks end where a deck begins
    const deck = (x, z) => { let d = 9; for (const b of world.bridges || []) { const c = Math.cos(b.rotY), q = Math.sin(b.rotY), dx = x - b.x, dz = z - b.z; d = Math.min(d, Math.max(Math.abs(dx * c - dz * q) - b.width / 2 - 0.6, Math.abs(dx * q + dz * c) - b.length / 2 + 0.5)); } return d; };
    sidewalks(F, out, drop, deck); addPaving?.(out);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(out.pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(out.nrm, 3));
    const ks = new Float32Array(out.kind.length * 2); for (let i = 0; i < out.kind.length; i++) { ks[i * 2] = out.kind[i]; ks[i * 2 + 1] = out.s[i]; }
    g.setAttribute('aKS', new THREE.BufferAttribute(ks, 2)); g.setIndex(out.idx);

    const bank = new Float32Array(F.w * F.h); for (let j = 0, k = 0; j < F.h; j++) for (let i = 0; i < F.w; i++, k++) bank[k] = F.coarse(F.built, F.x0 + i * F.step, F.z0 + j * F.step) * 2 - 1;
    this.tex = [maskTexture(F, [[F.asphalt, RANGE], [F.cobble, RANGE], [F.slab, RANGE], [F.gravel, RANGE]]), maskTexture(F, [[F.dirt, RANGE], [F.build, RANGE], [F.shore, SHORE_RANGE], [bank, 1]]), dataTex(F.zoneTex.data, F.zoneTex.w, F.zoneTex.h)];
    { const S = 128, d = new Uint8Array(S * S * 4), R = rng('ground-noise'); for (let i = 0; i < d.length; i++) d[i] = R() * 256; this.noise = dataTex(d, S, S); this.noise.wrapS = this.noise.wrapT = THREE.RepeatWrapping; }
    uni.uM1 = { value: this.tex[1] };
    // texel centres sit on grid nodes
    uni.uRect = { value: new THREE.Vector4(F.x0 - F.step / 2, F.z0 - F.step / 2, 1 / F.sx, 1 / F.sz) };
    const circ = [0, 1, 2].map((i) => { const c = F.circles[i]; return c && Math.abs(c.r - surf.plazaR) < surf.plazaR * 0.75 ? new THREE.Vector3(c.x, c.z, c.r) : new THREE.Vector3(0, 0, 0); });
    const m = this.material = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, surf.uniforms, { uM0: { value: this.tex[0] }, uM1: uni.uM1, uM2: { value: this.tex[2] }, uRect: uni.uRect, uCirc: { value: circ }, uPR: { value: surf.plazaR }, gSnow: G.snow, gWet: G.wet, gTime: G.time, uRain: uni.uRain, uSky: uni.uSky, uSeason: uni.uSeason, uReflK: uni.uReflK, uNoi: { value: this.noise } });
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n attribute vec2 aKS; varying vec3 vP; varying vec3 vWN; varying vec2 vKS;').replace('#include <begin_vertex>', '#include <begin_vertex>\n vP=(modelMatrix*vec4(position,1.)).xyz; vWN=normal; vKS=aKS;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + FRAG_HEAD)
        .replace('#include <color_fragment>', 'surface(diffuseColor.rgb);')
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=sRough;')
        .replace('#include <normal_fragment_maps>', 'normal=normalize(mat3(viewMatrix)*sWN);')
        .replace('#include <emissivemap_fragment>', `{ vec3 V=normalize(cameraPosition-vP); float fr=.03+.97*pow(1.-max(dot(sWN,V),0.),5.); totalEmissiveRadiance+=uSky*fr*sRefl*uReflK; }`);
    };
    m.customProgramCacheKey = () => 'terrain-ground';
    this.mesh = new THREE.Mesh(g, m); this.mesh.name = 'ground'; this.mesh.receiveShadow = true; this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = 2;            // after walls and trees: they hide much of the expensive ground shader
    this.decals = decalMesh(F, world, crossings, ctx);
  }
  dispose() { this.mesh.geometry.dispose(); this.material.dispose(); this.tex.forEach((t) => t.dispose()); this.noise.dispose(); if (this.decals) { this.decals.geometry.dispose(); this.decals.material.dispose(); } }
}

/** Zebra places: world.crossings (rotY looks across the road), otherwise where a walkway centre line crosses or ends at the carriageway, at least 9 m apart. */
function findCrossings(F, world) {
  if (world.crossings?.length) return world.crossings.map((c) => ({ x: c.x, z: c.z, tx: Math.sin(c.rotY), tz: Math.cos(c.rotY), nx: Math.cos(c.rotY), nz: -Math.sin(c.rotY), w: c.length / 2, hw: c.width / 2 }));
  const out = [], roads = F.roads.filter((r) => r.surface === 'asphalt' && r.kind === 'road');
  const add = (x, z) => {
    let best = null;
    for (const r of roads) for (let i = 1; i < r.pts.length; i++) {
      const [ax, az] = r.pts[i - 1], [bx, bz] = r.pts[i], dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz; if (l2 < 1e-6) continue;
      const u = clamp(((x - ax) * dx + (z - az) * dz) / l2, 0, 1), px = ax + dx * u, pz = az + dz * u, d = Math.hypot(x - px, z - pz);
      if (!best || d < best.d) best = { d, x: px, z: pz, nx: dx / Math.sqrt(l2), nz: dz / Math.sqrt(l2), w: r.width / 2, hw: 1.35, r };
    }
    if (!best || best.d > best.w + 1.2) return;
    const near = roads.filter((r) => r !== best.r).some((r) => r.pts.some((q) => Math.hypot(q[0] - best.x, q[1] - best.z) < r.width / 2 + 2.5));
    if (near || F.at(F.shore, best.x, best.z) < 3 || out.some((c) => Math.hypot(c.x - best.x, c.z - best.z) < 9)) return;
    best.tx = -best.nz; best.tz = best.nx; out.push(best);
  };
  for (const r of F.roads) if (r.surface !== 'asphalt') { let was = false; walkLine(r.pts, 0.5, (x, z) => { const on = F.at(F.asphalt, x, z) < -0.4; if (on && !was) add(x, z); was = on; }); const e = [r.pts[0], r.pts[r.pts.length - 1]]; if (!r.closed) for (const [x, z] of e) if (F.at(F.wide, x, z) < 0.6) add(x, z); }
  return out;
}

/** Worn road paint: centre dashes, zebras, stop lines, parking bays. */
function decalMesh(F, world, crossings, ctx) {
  const pos = [], uv = [], idx = [];
  // paint follows the deck of stone road bridges
  const Y = (x, z) => { for (const b of world.bridges || []) { if (b.material !== 'stone') continue; const c = Math.cos(b.rotY), s = Math.sin(b.rotY), v = (x - b.x) * s + (z - b.z) * c, t = 2 * v / b.length; if (Math.abs(t) < 1 && Math.abs((x - b.x) * c - (z - b.z) * s) < b.width / 2) return 0.05 * Math.min(1, (1 - Math.abs(t)) * b.length / 2.4) + b.rise * (1 - t * t) + 0.014; } return 0.006; };
  const quad = (a, b, c, d) => { const n = pos.length / 3; for (const p of [a, b, c, d]) { pos.push(p[0], Y(p[0], p[1]), p[1]); uv.push(p[0], p[1]); } idx.push(n, n + 1, n + 2, n, n + 2, n + 3); };
  const bar = (x, z, tx, tz, l, w) => { const a = tx * l / 2, b = tz * l / 2, c = -tz * w / 2, d = tx * w / 2; quad([x - a - c, z - b - d], [x - a + c, z - b + d], [x + a + c, z + b + d], [x + a - c, z + b - d]); };
  const roads = F.roads.filter((r) => r.surface === 'asphalt' && r.kind === 'road' && r.width >= 3.8);
  const clear = (x, z, self) => !crossings.some((c) => Math.hypot(c.x - x, c.z - z) < c.hw + 1.4) && !roads.some((r) => r !== self && nearLine(r.pts, x, z) < r.width / 2 + 0.9);
  for (const r of roads) walkLine(r.pts, 2.6, (x, z, tx, tz) => { if (clear(x, z, r) && F.at(F.asphalt, x, z) < -r.width * 0.36) bar(x, z, tx, tz, 1.25, 0.11); });
  for (const c of crossings) {
    const n = Math.max(3, Math.floor((c.w * 2 - 0.5) / 0.85));
    for (let i = 0; i < n; i++) { const o = (i - (n - 1) / 2) * 0.85; bar(c.x + c.tx * o, c.z + c.tz * o, c.nx, c.nz, c.hw * 2 - 0.3, 0.46); }
    for (const s of [-1, 1]) { const o = -s * c.w / 2; bar(c.x + c.nx * s * (c.hw + 0.75) + c.tx * o, c.z + c.nz * s * (c.hw + 0.75) + c.tz * o, c.tx, c.tz, c.w - 0.35, 0.2); }
  }
  const bays = world.parkings?.length ? world.parkings : (world.props || []).filter((p) => /^car_|^van$/.test(p.kind) && (world.zones || []).some((z) => z.type === 'parking' && insideP(z.poly, p.x, p.z)));
  for (const p of bays) {
    const at = (x, z) => toWorld(p, x, z), hw = (p.w || 2.44) / 2, hd = (p.d || 5) / 2;
    for (const [x0, z0, x1, z1] of [[-hw, -hd, -hw, hd], [hw, -hd, hw, hd], [-hw, hd, hw, hd]]) { const a = at(x0, z0), b = at(x1, z1), l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (F.at(F.asphalt, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2) < -0.1) bar((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (b[0] - a[0]) / l, (b[1] - a[1]) / l, l + 0.1, 0.1); }
  }
  if (!idx.length) return null;
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3)); g.setIndex(idx);
  const m = new THREE.MeshStandardMaterial({ color: '#d9d2c2', roughness: 0.75, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { gSnow: G.snow, gWet: G.wet });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n varying vec2 vQ;').replace('#include <begin_vertex>', '#include <begin_vertex>\n vQ=uv;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\n varying vec2 vQ; uniform float gSnow,gWet; float dh(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5453);} float dn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(dh(i),dh(i+vec2(1,0)),f.x),mix(dh(i+vec2(0,1)),dh(i+vec2(1,1)),f.x),f.y);}`)
      .replace('#include <color_fragment>', 'float wr=dn(vQ*3.)*.45+dn(vQ*14.)*.35+dn(vQ*46.)*.2; diffuseColor.a=(.30+.58*smoothstep(.22,.55,wr))*(1.-smoothstep(.15,.6,gSnow)); diffuseColor.rgb*=1.-.25*gWet;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=mix(roughness,.3,gWet);');
  };
  const mesh = new THREE.Mesh(g, m); mesh.receiveShadow = true; mesh.renderOrder = 3; mesh.name = 'road-paint'; return mesh;
}
const insideP = (p, x, z) => { let r = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > z) !== (p[j][1] > z) && x < (p[j][0] - p[i][0]) * (z - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) r = !r; return r; };
export function nearLine(p, x, z) { let b = 1e9; for (let i = 1; i < p.length; i++) { const [ax, az] = p[i - 1], dx = p[i][0] - ax, dz = p[i][1] - az, u = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1e-9), 0, 1); b = Math.min(b, Math.hypot(x - ax - dx * u, z - az - dz * u)); } return b; }
