/**
 * Ground material. Everything static and low-frequency is baked once into two mipmapped maps over the town:
 *   uMac  rgb = turf tint / 2 (meadow variation, farmland, contact shade), a = paving brightness
 *   uCls  r forest floor, g bare earth, b sand or gravel shore, a class (0 plain, .5 sand, 1 tilled)
 * and one tiling noise (32 m). At run time a pixel costs the masks plus the one or two layers it really shows.
 */
import * as THREE from 'three';
import { G, rng, MIRROR_GLSL, MIRROR_OFF, mirrorUniforms } from '../lib/shared.js';
import { RANGE, SHORE_RANGE } from './fields.js';
import { L, T, TILE } from './surfaces.js';
import { compiled, gpuDone, offscreen } from './slice.js';

const R2 = (RANGE * 2).toFixed(1), S2 = (SHORE_RANGE * 2).toFixed(1);
const VS = 'varying vec2 vUv; uniform vec4 uMap; void main(){ vUv=uv*uMap.xy+uMap.zw; gl_Position=vec4(position.xy,0.,1.); }';
const BAKE_HEAD = /* glsl */`
precision highp float; varying vec2 vUv; uniform sampler2D uM1,uM2,uNoi; uniform vec4 uRect;
vec4 vn4(vec2 p){ vec2 i=floor(p),f=p-i; f=f*f*(3.-2.*f); return textureLod(uNoi,(i+f+.5)/128.,0.); }
float vn(vec2 p){ return vn4(p).x; }`;
const FIELD = /* glsl */`
  vec2 p=uRect.xy+vUv/uRect.zw; vec4 m1=texture2D(uM1,vUv), n0=vn4(p*.83), z=texture2D(uM2,vUv+(n0.xy-.5)*4.*uRect.zw); z.a=texture2D(uM2,vUv).a;
  float dDirt=(m1.r-.5)*${R2}, dBuild=(m1.g-.5)*${R2}, dShore=(m1.b-.5)*${S2}, built=m1.a, n1=vn(p*.043), n2=vn(p*.19+3.), n3=n0.z, n4=vn(p*2.7), ao=mix(.62,1.,smoothstep(-.1,.9,dBuild));`;
const BAKES = [
  `${BAKE_HEAD} void main(){ ${FIELD}
    vec3 t=mix(vec3(.66,.80,.70),vec3(1.14,1.06,.86),smoothstep(.2,.8,n1*.55+n2*.45)); t*=mix(vec3(1.),vec3(1.35,1.12,.76),smoothstep(.62,.88,n2)*.40); t*=mix(vec3(1.),vec3(1.30,1.10,.70),z.b*(.35+.45*n2)*step(.02,z.b));
    gl_FragColor=vec4(t*ao*.5,((.90+.20*n2)*ao-.5)/.65); }`,
  `${BAKE_HEAD} void main(){ ${FIELD}
    float forest=smoothstep(.12,.62,z.g*.9+(n2-.5)*.7-(1.-z.g)*.2)*step(.02,z.g);
    float bare=smoothstep(.9,.25,dBuild+(n3-.5)*.7)*.75, soil=step(.75,z.a), site=(1.-soil)*smoothstep(.1,.35,z.a)*smoothstep(.25,.6,n2*.6+n3*.4);
    float w=max(max(bare,max(soil,site)),smoothstep(.30,-.22,dDirt+(n3-.5)*.55+(n4-.5)*.22));
    float ks=max(smoothstep(.15,.7,z.r+(n2-.5)*.35),smoothstep(.55,-.25,dShore+(n3-.5)*.9)*(1.-.75*smoothstep(.4,.9,built)*step(0.,dShore)));
    gl_FragColor=vec4(forest,w,ks,max(soil,.5*step(.22,z.r+(n4-.5)*.2))); }`,
  // tiling noise: patches 1.2 m, grain .37 m, puddle basins, fine .3 m
  `precision highp float; varying vec2 vUv; float h1(vec2 p){ vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
    float vn(float n,float o){ vec2 p=vUv*n, i=floor(p), f=p-i; f=f*f*(3.-2.*f); return mix(mix(h1(mod(i,n)+o),h1(mod(i+vec2(1,0),n)+o),f.x),mix(h1(mod(i+vec2(0,1),n)+o),h1(mod(i+vec2(1,1),n)+o),f.x),f.y); }
    void main(){ gl_FragColor=vec4(vn(27.,3.),vn(86.,51.),vn(13.,90.)*.65+vn(42.,140.)*.35,vn(100.,220.)); }`,
];

/** Renders the maps (generator, see slice.js). */
export function* bakeMaps(renderer, tex, rect, quality) {
  const S = 128, d = new Uint8Array(S * S * 4), R = rng('ground-noise'); for (let i = 0; i < d.length; i++) d[i] = R() * 256;
  const noi = new THREE.DataTexture(d, S, S, THREE.RGBAFormat); noi.minFilter = noi.magFilter = THREE.LinearFilter; noi.wrapS = noi.wrapT = THREE.RepeatWrapping; noi.needsUpdate = true;
  const u = { uM1: { value: tex[1] }, uM2: { value: tex[2] }, uNoi: { value: noi }, uRect: { value: rect }, uMap: { value: new THREE.Vector4(1, 1, 0, 0) } };
  const scene = new THREE.Scene(), cam = new THREE.Camera(), quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); quad.frustumCulled = false; scene.add(quad);
  const ms = BAKES.map((fs) => new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: fs, uniforms: u, depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false }));
  const sizes = quality === 'low' ? [512, 1024, 256] : [1024, 2048, 256], aniso = Math.min(quality === 'low' ? 1 : 4, renderer.capabilities.getMaxAnisotropy());
  let whole = false; const out = sizes.map((s, i) => { const wrap = i === 2 ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping; return new THREE.WebGLRenderTarget(s, s, { depthBuffer: false, wrapS: wrap, wrapT: wrap, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, anisotropy: aniso }); });
  try {
    for (const m of ms) { offscreen(renderer, () => { quad.material = m; renderer.setRenderTarget(out[0]); renderer.compile(scene, cam); }); yield; }
    for (const t of tex) { renderer.initTexture(t); yield; }
    yield compiled(renderer, ms);
    for (let i = 0; i < ms.length; i++) { offscreen(renderer, () => { quad.material = ms[i]; renderer.setRenderTarget(out[i]); renderer.render(scene, cam); }); yield gpuDone(renderer); }
    whole = true;
  } finally { ms.forEach((m) => m.dispose()); quad.geometry.dispose(); noi.dispose(); if (!whole) out.forEach((t) => t.dispose()); }
  return out;
}

/** The same maps for the chunks of the city: layers of three texture arrays instead of one map over everything. */
export class ChunkMaps {
  constructor(renderer, quality, layers, F) {
    this.renderer = renderer; this.free = Array.from({ length: layers }, (_, i) => layers - 1 - i); const B = this.border = 2, S = this.size = Math.round(64 / F.step) + 1 + 2 * B, low = quality === 'low';
    const rt = (s) => { const t = new THREE.WebGLArrayRenderTarget(s, s, layers, { depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false }); t.texture.minFilter = t.texture.magFilter = THREE.LinearFilter; t.texture.generateMipmaps = false; return t; };
    this.rt = [rt(S), rt(low ? S >> 1 : S >> 1), rt(S)]; this.bytes = this.rt.reduce((a, t) => a + t.width * t.height * 4 * layers, 0);
    const tex = (w, h) => { const t = new THREE.DataTexture(new Uint8Array(w * h * 4), w, h, THREE.RGBAFormat); t.minFilter = t.magFilter = THREE.LinearFilter; return t; };
    this.tex = [tex(F.w, F.h), tex(F.w, F.h), null]; this._tex = tex;
    const N = 128, d = new Uint8Array(N * N * 4), R = rng('ground-noise'); for (let i = 0; i < d.length; i++) d[i] = R() * 256;
    const noi = this.noi = new THREE.DataTexture(d, N, N, THREE.RGBAFormat); noi.minFilter = noi.magFilter = THREE.LinearFilter; noi.wrapS = noi.wrapT = THREE.RepeatWrapping; noi.needsUpdate = true;
    this.u = { uM0: { value: this.tex[0] }, uM1: { value: this.tex[1] }, uM2: { value: null }, uNoi: { value: noi }, uRect: { value: new THREE.Vector4() }, uMap: { value: new THREE.Vector4(S / F.w, S / F.h, (F.margin / F.step - B) / F.w, (F.margin / F.step - B) / F.h) } };
    const fs = ['precision highp float; varying vec2 vUv; uniform sampler2D uM0; void main(){ gl_FragColor=texture2D(uM0,vUv); }', BAKES[0], BAKES[1]];
    this.ms = fs.map((f) => new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: f, uniforms: this.u, depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false }));
    this.scene = new THREE.Scene(); this.cam = new THREE.Camera(); this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); this.quad.frustumCulled = false; this.scene.add(this.quad);
    this.rect = new THREE.Vector4(0, 0, 1 / (F.step * S), (B + 0.5) / S);
  }
  *init() {
    for (const m of this.ms) { offscreen(this.renderer, () => { this.quad.material = m; this.renderer.setRenderTarget(this.rt[0], 0); this.renderer.compile(this.scene, this.cam); }); yield; }
    yield compiled(this.renderer, this.ms);
    this.noise = new THREE.WebGLRenderTarget(256, 256, { depthBuffer: false, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true });
    const m = new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: BAKES[2], uniforms: { uMap: { value: new THREE.Vector4(1, 1, 0, 0) } }, depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false });
    offscreen(this.renderer, () => { this.quad.material = m; this.renderer.setRenderTarget(this.noise); this.renderer.render(this.scene, this.cam); }); m.dispose(); yield;
  }
  /** tex[0], tex[1] hold the masks of the chunk already; one target per slice. */
  *bake(F, layer) {
    const z = F.zoneTex; if (!this.tex[2] || this.tex[2].image.width !== z.w) { this.tex[2]?.dispose(); this.tex[2] = this._tex(z.w, z.h); this.u.uM2.value = this.tex[2]; } this.tex[2].image.data.set(z.data);
    this.u.uRect.value.set(F.x0 - F.step / 2, F.z0 - F.step / 2, 1 / F.sx, 1 / F.sz);
    for (const t of this.tex) { t.needsUpdate = true; this.renderer.initTexture(t); yield; }
    for (let i = 0; i < 3; i++) { offscreen(this.renderer, () => { this.quad.material = this.ms[i]; this.renderer.setRenderTarget(this.rt[i], layer); this.renderer.render(this.scene, this.cam); }); yield; }
  }
  dispose() { [...this.rt, this.noise, ...this.tex, this.noi, ...this.ms, this.quad.geometry].forEach((o) => o?.dispose()); }
}

const FRAG = /* glsl */`
precision mediump sampler2DArray;
uniform sampler2DArray uAlb, uNrm; uniform highp sampler2DArray uOff; uniform sampler2D uNz; uniform highp vec4 uRect;
#ifdef CITY
uniform highp sampler2DArray uM0; uniform sampler2DArray uMac, uCls; uniform highp vec4 uSq[2]; uniform highp vec4 uOldQ; varying highp vec3 vCh;      // vCh: chunk corner, layer; uOldQ: the old quarter keeps its flagstones
#define M0(u) textureLod(uM0,vec3(u,vCh.z),0.)
#define MAC(u) textureLod(uMac,vec3(u,vCh.z),0.)
#define CLM(u) textureLod(uCls,vec3(u,vCh.z),0.)
#define MU(q) (((q)-vCh.xy)*uRect.z+uRect.w)
#else
uniform highp sampler2D uM0; uniform sampler2D uMac, uCls;
#define M0(u) texture2D(uM0,u)
#define MAC(u) texture2D(uMac,u)
#define CLM(u) texture2D(uCls,u)
#define MU(q) (((q)-uRect.xy)*uRect.zw)
#endif
 uniform highp vec3 uCirc[3]; uniform highp float uPR;

uniform float gSnow, gWet, uRain, uReflK; uniform highp float gTime; uniform vec4 uSeason; uniform vec3 uSky;
varying highp vec3 vP; varying mediump vec3 vWN; varying highp vec2 vKS;
highp float hh(highp vec2 p){ return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5453); }
struct Srf { mediump vec3 c; mediump float h; mediump vec2 n; mediump float r; };
bool gN;                                                        // normals are read only close to the camera
mediump vec3 lin(mediump vec3 c){ return c*(c*(c*.305306+.682171)+.012523); }
Srf fetchS(float l, highp vec2 uv, highp vec2 dx, highp vec2 dy, float r){  mediump vec4 a=textureGrad(uAlb,vec3(uv,l),dx,dy); mediump vec2 n=vec2(0.);
 if(gN) n=textureGrad(uNrm,vec3(uv,l),dx,dy).xy*2.-1.; return Srf(lin(a.rgb),a.a,n,r); }
void mixS(inout Srf g, Srf s, mediump float w){ g.c=mix(g.c,s.c,w); g.h=mix(g.h,s.h,w); g.n=mix(g.n,s.n,w); g.r=mix(g.r,s.r,w); }
mediump float hblend(mediump float k, mediump float hg, mediump float hs){ return smoothstep(-.18,.18,(k-.5)*1.4+(hs-hg)*.7*(1.-abs(2.*k-1.))); }
highp vec2 ring1(highp vec2 q, float o){ highp vec2 c=floor(q); highp float t=gTime*1.25+hh(c+o)*9.; highp float k=floor(t), f=t-k; highp vec2 d=q-c-.5-(vec2(hh(c+k),hh(c+k+5.))-.5)*.5; highp float r=length(d); return d/max(r,.02)*sin((r-f*.42)*52.)*smoothstep(.09,.0,abs(r-f*.42))*(1.-f); }
// edge of a paving made of whole stones: the mask is read at the centre of the stone
highp float stoneEdge(highp vec2 p, highp vec2 uv, float lay, float tile, bool slab, out float rnd){ highp vec3 o=textureLod(uOff,vec3(uv,lay),0.).xyz; highp vec2 ce=(floor(uv*512.)+.5)/512.*tile+(o.xy-.5)*2.; rnd=o.z; highp vec4 m=M0(MU(ce)); return ((slab?m.b:m.g)-.5)*${R2}; }
#ifdef CITY
bool oldQ(highp vec2 p){ highp vec2 q=abs(p-uOldQ.xy)-uOldQ.zw; return max(q.x,q.y)<0.; }
// grey concrete pavers 40 x 20 cm in running bond, a darker row now and then
Srf paver(highp vec2 p, highp vec2 dx, highp vec2 dy, highp float px){ Srf s=fetchS(8.,p/3.1,dx/3.1,dy/3.1,.84); highp vec2 q=p/vec2(.4,.2); highp float row=floor(q.y); q.x+=mod(row,2.)*.5; highp vec2 id=floor(q), f=q-id; highp vec2 e=min(f,1.-f)*vec2(.4,.2); mediump float fade=1.-smoothstep(.02,.09,px), j=mix(1.,smoothstep(.002,.011,min(e.x,e.y)),fade), h=hh(mod(id,97.));
  mediump float gy=dot(s.c,vec3(.34)); s.c=mix(vec3(.27,.262,.25),vec3(gy)*2.1,.35)*(1.+(h-.5)*.22*fade)*(h>.88?mix(1.,.86,fade):1.)*mix(.55,1.,j); s.n*=.4; s.h=mix(.15,.5+.2*h,j); return s; }
#endif
vec3 sWN; float sRough, sRefl;
void surface(inout vec3 diffuse){
  highp vec2 p=vP.xz, dx=dFdx(p), dy=dFdy(p); highp float px=max(length(dx),length(dy)), cd=distance(cameraPosition,vP); highp vec2 mu=MU(p);
  mediump vec4 nz=texture2D(uNz,p/32.), M=MAC(mu); mediump float n3=nz.r, n4=nz.g, pb=M.a*.65+.5, n2=clamp((pb-.9)*5.,0.,1.);
  mediump float nk=1.-smoothstep(N_BAND*.6,N_BAND,cd); gN=nk>0.; mediump float paved=0., rd=9.; Srf g;
#if WX>=2
  mediump float sa=smoothstep(0.,.9,gSnow*1.35-n3*.35); bool deep=sa>.92&&vWN.y>.78&&vP.y>-.55;      // snow hides the turf completely
#else
  const bool deep=false;
#endif
#if CLS==3
  if(vKS.x>2.9){ g=fetchS(${L.asphalt}.,p/${T(8)},dx/${T(8)},dy/${T(8)},.88); g.c*=pb; paved=1.;
#ifdef CITY
    if(vKS.x>6.5){ highp float s=vKS.y/1.6, id=floor(s), j=min(s-id,1.-s+id)*1.6; highp vec2 uv=abs(vWN.y)>.5?p:vec2(vKS.y,vP.y); g=fetchS(${L.rock}.,uv/2.6,dFdx(uv)/2.6,dFdy(uv)/2.6,.7); g.c=mix(g.c,vec3(.36,.335,.32),.62)*(.86+.2*hh(vec2(id,7.)))*mix(mix(.5,1.,smoothstep(.004,.02,j)),.97,smoothstep(10.,40.,cd)); g.n=vec2(0.); paved=.8; }
    else if(vKS.x>5.5){ g=fetchS(${L.slab}.,p/2.1,dx/2.1,dy/2.1,.85); g.c=vec3(dot(g.c,vec3(.3)))*vec3(1.,.95,.88)*(.7+.5*n3); }
    else if(vKS.x>4.5){ mediump float t=smoothstep(.42,.5,vKS.y)*(1.-smoothstep(.94,1.,vKS.y)); g.c=mix(vec3(.018),mix(vec3(.20,.17,.15),vec3(.46,.46,.47),smoothstep(.55,.65,vKS.y)*(1.-smoothstep(.85,.92,vKS.y))),t); g.r=mix(.9,.28,t); g.h=.6; paved=.5; }
    else if(vKS.x>3.5){ mediump float w=nz.r*.4+nz.a*.35+g.h*.35; g.c=mix(g.c,vec3(.62,.60,.55),(.35+.6*smoothstep(.22,.5,w))); g.r=.7; }
#endif
  }
  else {                                      // sidewalk / curb geometry
#ifdef CITY
    if(vKS.x<1.5&&!oldQ(p)) g=paver(p,dx,dy,px); else
#endif
    if(vKS.x<1.5){ g=fetchS(${L.slab}.,p/3.6,dx/3.6,dy/3.6,.82); g.c=mix(g.c,vec3(dot(g.c,vec3(.34)))*vec3(1.05,1.02,.98),.62)*.98; }
    else { highp float s=vKS.y/1.1, id=floor(s), j=min(s-id,1.-s+id)*1.1; g=fetchS(${L.rock}.,p/2.3+vP.y*.7,dx/2.3,dy/2.3,.85); g.c=mix(g.c,vec3(.44,.40,.36),.55)*(.76+.33*hh(vec2(id,3.)))*mix(mix(.45,1.,smoothstep(.004,.022,j)),.97,smoothstep(8.,26.,cd)); g.n*=.5; }
    paved=1.; g.c*=.92+.16*n3;
  }
#else
  {
#if CLS==0
    const mediump float kS=0., gS=0., kA=0.; mediump vec4 m0=vec4(2.);
#else
    mediump vec4 m0=(M0(mu)-.5)*${R2};
    mediump float fz=max(smoothstep(.035,.10,px),smoothstep(E_BAND*.7,E_BAND,cd)), kA=smoothstep(.05,-.03,m0.r), kS=0., gS=0., kC=0.;
    if(kA<.99){
      highp vec2 uvS=p/${T(5)}, uvC=p/${T(4)}; float rn;
      if(m0.b<.85){ mediump float a=smoothstep(.12,-.12,m0.b), d=m0.b; if(m0.b<-.9) a=1.; else if(
#ifdef CITY
 oldQ(p)&&
#endif
 fz<.98){ d=stoneEdge(p,uvS,1.,${T(5)},true,rn); a=mix(smoothstep(.02,-.02,d+.13-(rn-.5)*.22),a,fz); } kS=a; gS=mix(smoothstep(-.9,-.1,d),1.,smoothstep(.42,.62,n3*.5+n2*.5))*(1.-fz*.8); }
      mediump float R=0.; highp vec2 q=vec2(0.); if(m0.g<.85){ 
#if CLS==2
        for(int i=0;i<3;i++){ highp vec2 e=p-uCirc[i].xy; if(uCirc[i].z>0.&&dot(e,e)<(uCirc[i].z+.06)*(uCirc[i].z+.06)){ q=e; R=uCirc[i].z; break; } }
#endif
        if(R>0.) kC=1.; else { mediump float a=smoothstep(.1,-.1,m0.g); if(m0.g<-.8) a=1.; else if(fz<.98) a=mix(smoothstep(.02,-.02,stoneEdge(p,uvC,0.,${T(4)},false,rn)+.06-(rn-.5)*.1),a,fz); kC=a; } }
      // turf and loose ground: skipped where paving hides it
      bool full=kC>.99||(kS>.99&&gS<.02); g=Srf(vec3(.10,.08,.05),.1,vec2(0.),1.);
      if(!full)
#endif
      {
        bool n0=gN; gN=gN&&kS<.99; if(deep) g=Srf(vec3(.3,.32,.26),.4,vec2(0.),1.); else { g=fetchS(${L.grass}.,p/${T(0)},dx/${T(0)},dy/${T(0)},.95);
        g.c*=(uSeason.x*vec3(.80,1.04,.70)+uSeason.y*vec3(.74,.90,.70)+uSeason.z*vec3(1.42,1.0,.58)+uSeason.w*vec3(1.05,1.0,.95))*M.rgb*(1.68+.64*n3); g.c=mix(g.c,dot(g.c,vec3(.25,.6,.15))*vec3(1.42,1.12,.64),uSeason.w*.80); }
        if(kS<.99){
          mediump vec4 C=CLM(mu); mediump float br=min(pb*1.05,1.1);
          if(C.r>.02&&!deep){ Srf s=fetchS(${L.forest}.,p/${T(3)},dx/${T(3)},dy/${T(3)},.95); s.c*=mix(vec3(.86,.95,.8),vec3(1.12,1.02,.9),n2)*mix(vec3(1.),vec3(1.25,.95,.7),uSeason.z); mixS(g,s,hblend(C.r,g.h,s.h)); }
          if(C.g>.02){ bool soil=C.a>.75; Srf s=fetchS(${L.dirt}.,p/${T(1)},dx/${T(1)},dy/${T(1)},.93); s.c*=br*mix(.82,1.02,C.g); if(soil){ highp float a=p.x*8.4+(n3-.5)*.8; mediump float f=1.-smoothstep(.10,.3,px); s.c*=vec3(.62,.55,.50)*(.85+.3*sin(a)*f); s.n.x-=cos(a)*.38*nk; } mediump float w=soil?1.:hblend(C.g,g.h,s.h); mixS(g,s,w); paved=w*.35; }
          if(C.b>.02&&!deep){ bool sand=C.a>.25; float l=sand?${L.sand}.:${L.gravel}., t=sand?${T(2)}:${(TILE[7] * 1.35).toFixed(2)}; Srf s=fetchS(l,p/t,dx/t,dy/t,.9); if(!sand) s.c*=vec3(.80,.72,.60); mediump float wk=smoothstep(-.06,-.42,vP.y+(n3-.5)*.12); s.c*=1.-.42*wk; s.r-=.45*wk; mixS(g,s,hblend(C.b,g.h,s.h)); }
        }
        gN=n0;
#if CLS!=0
        if(m0.a<.4){ mediump float k=smoothstep(.16,-.12,m0.a+(n4-.5)*.34); if(k>.01){ Srf s=fetchS(${L.gravel}.,p/${T(7)},dx/${T(7)},dy/${T(7)},.9); s.c*=pb; k=hblend(k,g.h,s.h); mixS(g,s,k); paved=max(paved,k*.7); } }
#endif
      }
#if CLS!=0
      if(kS>.01){ Srf s=fetchS(${L.slab}.,uvS,dx/${T(5)},dy/${T(5)},.80);
#ifdef CITY
 if(!oldQ(p)){ s=paver(p,dx,dy,px); gS=0.; }
#endif
 s.c*=pb; mediump float k=kS*mix(1.,smoothstep(.20,.42,s.h),gS); mixS(g,s,k); paved=max(paved,k); }
      if(kC>.01){
#if CLS==2
        if(R>0.){ highp float r=max(length(q),.01); highp vec2 e=q/r, t=vec2(-e.y,e.x); highp vec2 uv=vec2(atan(q.y,q.x)*1.2732395,(R-r)/uPR), gx=vec2(dot(t,dx)/r*1.2732395,-dot(e,dx)/uPR), gy=vec2(dot(t,dy)/r*1.2732395,-dot(e,dy)/uPR);
          Srf s=fetchS(${L.plaza}.,uv,gx,gy,.78); s.n=s.n.x*t-s.n.y*e; s.c*=pb*1.01; mediump float k=smoothstep(R+.05,R+.01,r); mixS(g,s,k); paved=max(paved,k); }
        else
#endif
        { Srf s;
#ifdef CITY
          if(!oldQ(p)) s=paver(p,dx,dy,px); else   // the round old cobbles belong to the old quarter only
#endif
          s=fetchS(${L.cobble}.,uvC,dx/${T(4)},dy/${T(4)},.80); s.c*=pb*1.01;
#if defined(CITY) && CLS==2
          highp vec2 e=p-uSq[0].xy; highp float d=length(e), sl=1e3, chk=0.; bool on=false;
          if(uSq[0].z>0.&&d<uSq[0].z+.5){ on=true; highp float rr=(uSq[0].z-d)/7., n=d>uSq[0].z-21.?32.:(d>uSq[0].z-35.?16.:8.), an=atan(e.y,e.x)/6.2831853*n; chk=mod(floor(rr)+floor(an),2.); sl=min(abs(fract(rr+.5)-.5)*7.,d<7.?1e3:abs(fract(an+.5)-.5)*6.2831853*d/n); if(d<7.) sl=min(sl,abs(d-3.)); }
          else if(uSq[1].z!=0.){ e=p-uSq[1].xy; if(dot(e,e)<uSq[1].z*uSq[1].z){ on=true; highp vec2 q=vec2(e.x*cos(uSq[1].w)+e.y*sin(uSq[1].w),e.y*cos(uSq[1].w)-e.x*sin(uSq[1].w))/7.; chk=mod(floor(q.x)+floor(q.y),2.); highp vec2 a=abs(fract(q+.5)-.5)*7.; sl=min(a.x,a.y); } }
          if(on){ mediump float gy=dot(s.c,vec3(.34)); s.c=mix(s.c,gy*vec3(.98,.99,1.04),.75)*(chk>.5?.80:1.02); mediump float b=1.-smoothstep(.24-px*.5,.26+px*.5,sl); Srf u=s; u.c=vec3(gy)*vec3(1.55,1.47,1.36); mixS(s,u,b); }
#endif
          mediump float k=kC*mix(1.,smoothstep(.18,.40,s.h),smoothstep(-.5,-.05,m0.g)*(1.-fz)); mixS(g,s,k); paved=max(paved,k); } }
    }
    if(kA>.01){ rd=-m0.r; Srf s=fetchS(${L.asphalt}.,p/${T(8)},dx/${T(8)},dy/${T(8)},.88); s.c*=pb*mix(1.,.74,smoothstep(-.5,.0,m0.r)); s.c=mix(s.c,s.c*vec3(1.25,1.12,.92),smoothstep(-.45,-.05,m0.r+(n3-.5)*.4)*.6); if(kA<.99) mixS(g,s,kA); else g=s; paved=max(paved,kA); }
#endif
    g.c*=mix(vec3(1.),vec3(.50,.62,.56),smoothstep(-.5,-1.3,vP.y));
  }
#endif
  g.c*=mix(vec3(1.),vec3(.84,.81,.76),smoothstep(.5,1.,paved)); highp vec2 nn=g.n*nk;
  // rain: darker, glossy, puddles in the hollows
  mediump float wet=0., pd=0., sn=0., ruts=0., berm=0.;
#if defined(CITY) && CLS>=1 && CLS!=3 && WX>=2
  // carriageway of the big city: two wheel tracks along each side, cleared by traffic, and a low bank the plough left at the kerb
  if(rd<8.&&!oldQ(p)){ mediump float wob=(n3-.5)*.22+(n2-.5)*.3, tw=mix(1.-smoothstep(.06,.34,min(abs(rd+wob-.95),abs(rd+wob-2.1))),.22,smoothstep(.12,.5,px)); ruts=tw*(.25+.75*smoothstep(.25,.75,n4*.6+n2*.4))*.62; berm=(1.-smoothstep(.12,.42,rd+(n4-.5)*.2)); }
#endif
#if WX==1||WX==2
  wet=gWet*(1.-smoothstep(.3,.7,gSnow)); if(wet>.01){ pd=smoothstep(.0,.16,(nz.b-.645+.20*wet)*wet*step(.2,paved)-(g.h-.35)*.10*paved)*smoothstep(.15,.5,paved)*step(.8,vWN.y)*smoothstep(.35,.9,wet);
    g.c*=1.-wet*(.22+.22*paved); g.r=mix(g.r,mix(.62,.30,paved),wet*.9); nn=mix(nn,vec2(0.),pd*.94); g.r=mix(g.r,.05,pd); g.c*=1.-.45*pd; if(uRain>.02&&cd<R_BAND) nn+=(ring1(p*3.1,0.)+ring1(p*4.8+7.3,3.))*.16*uRain*(pd+.12*paved)*smoothstep(R_BAND,R_BAND*.6,cd); }
#endif
#if WX>=2
#if CLS==3 && defined(CITY)
  if(vKS.x>1.5&&vKS.x<2.9&&!oldQ(p)){ g.c=mix(g.c,vec3(dot(g.c,vec3(.34))),.8)*1.12; sa*=.62; }   // granite kerbs stay visible between road and walk
#endif
  // snow: full on grass, trodden on paving
  if(vP.y>-.62){ mediump float tr=paved*(.42+.62*g.h+.45*(n3-.5)+.25*(n2-.5))+ruts*.62-berm*.55; sn=clamp(smoothstep(.0,.42,sa-tr*.93-(1.-sa)*g.h*.5),0.,1.)*smoothstep(.45,.75,vWN.y);
    g.c=mix(g.c,mix(vec3(.72,.80,.93),vec3(.93,.955,1.),.32+.42*n4+.40*n3)*(.95+.07*n2),sn*mix(.97,.80,paved)); nn=mix(nn,(vec2(n4,nz.a)-.5)*.24+(vec2(n3,nz.b)-.5)*.34+nn*.15,sn); g.r=mix(g.r,.72,sn); }
#endif
  sWN=normalize(normalize(vWN)+vec3(nn.x,0.,nn.y)*mix(1.,.35,smoothstep(.02,.2,px)));
  sRough=clamp(g.r,.04,1.); sRefl=(pd*.9+wet*paved*.22)*(1.-sn);
  diffuse=g.c;
}
`;
const SKY = 'eSkyLight';
/**
 * cls: 0 turf and bare ground, 1 with paths and roads, 2 with a round plaza, 3 raised walks, curbs and bridge roadway. wx: 0 dry, 1 wet, 2 wet snow, 3 deep snow.
 * high and medium: physically based. low (phones): Lambert with its own wet highlight and the analytic sky as ambient light.
 */
export function groundMaterial(quality, uniforms, cls = 2, wx = 2, city = false) {
  const wet = wx === 1 || wx === 2, pbr = quality !== 'low', m = pbr ? new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }) : new THREE.MeshLambertMaterial();
  m.defines = { ...m.defines, CLS: cls, WX: wx, N_BAND: { low: '14.', medium: '26.', high: '70.' }[quality], E_BAND: { low: '28.', medium: '34.', high: '70.' }[quality], R_BAND: quality === 'low' ? '12.' : '25.' };
  if (city) { m.defines.CITY = 1; if (cls === 3) { m.polygonOffset = true; m.polygonOffsetFactor = -1; m.polygonOffsetUnits = -2; } }
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms, pbr ? mirrorUniforms() : null, { gSnow: G.snow, gWet: G.wet, gTime: G.time });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n attribute vec2 aKS; varying highp vec3 vP; varying mediump vec3 vWN; varying highp vec2 vKS;\n#ifdef CITY\n attribute vec3 aCh; varying highp vec3 vCh;\n#endif').replace('#include <begin_vertex>', '#include <begin_vertex>\n vP=(modelMatrix*vec4(position,1.)).xyz; vWN=normal; vKS=aKS;\n#ifdef CITY\n vCh=aCh;\n#endif');
    let f = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + (pbr ? MIRROR_GLSL : MIRROR_OFF) + '\n' + FRAG)
      .replace('#include <color_fragment>', 'surface(diffuseColor.rgb);')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=sRough;')
      .replace('#include <normal_fragment_maps>', 'normal=normalize(mat3(viewMatrix)*sWN);')
      .replace('#include <emissivemap_fragment>', !wet ? '' : 'if(sRefl>.003){ vec3 V=normalize(cameraPosition-vP); float fr=.03+.97*pow(1.-max(dot(sWN,V),0.),5.); vec4 mr=mirr(vP,sWN.xz*1.6,.5); totalEmissiveRadiance+=mix(uSky*uReflK*fr,mr.rgb*min(1.,fr*1.2+.06),mr.a)*sRefl; }');
    if (!pbr) {
      f = f.replace('#include <lights_lambert_pars_fragment>', `#include <lights_lambert_pars_fragment>
        void RE_Direct_Ground(const in IncidentLight dl, const in vec3 gp, const in vec3 gn, const in vec3 gv, const in vec3 gc, const in LambertMaterial mt, inout ReflectedLight rl){
          vec3 ir=saturate(dot(gn,dl.direction))*dl.color; rl.directDiffuse+=ir*(mt.diffuseColor+.006)*RECIPROCAL_PI;
          ${wet ? '' : '//'}if(sRefl>.003){ float a=sRough*sRough, e=min(2./(a*a)-2.,3000.); rl.directSpecular+=ir*pow(max(dot(gn,normalize(dl.direction+gv)),0.),max(e,1.))*(e+8.)*.0016; }
        }
        #undef RE_Direct
        #define RE_Direct RE_Direct_Ground`)
        .replace('vec3 outgoingLight = reflectedLight.directDiffuse', 'vec3 outgoingLight = reflectedLight.directSpecular + reflectedLight.directDiffuse');
      if (THREE.ShaderChunk.lights_pars_begin.includes(SKY)) f = f.replace('#include <lights_fragment_begin>', '#include <lights_fragment_begin>\n { vec3 sk=eSkyLight(sWN,1.); irradiance+=PI*sk; totalEmissiveRadiance+=sk*.018; }');
    }
    sh.fragmentShader = f;
  };
  m.customProgramCacheKey = () => `terrain-ground3${quality}${cls}${wx}${city ? 'c' : ''}`;
  return m;
}
