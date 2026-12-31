/** Procedural surface library rendered once on the GPU into texture arrays: albedo(gamma, relief shade included below L.rock)+height, normal+ao, and per-stone centre offsets. */
import * as THREE from 'three';
import { compiled, gpuDone, offscreen } from './slice.js';

export const L = { grass: 0, dirt: 1, sand: 2, forest: 3, cobble: 4, slab: 5, plaza: 6, gravel: 7, asphalt: 8, rock: 9, wood: 10 };
const N = 11;
/** World size of one tile (m) per layer, as GLSL float literals via T(). */
export const T = (i) => TILE[i].toFixed(3);
export const TILE = [3.2, 4.0, 4.0, 3.4, 4.2, 5.0, 1, 2.6, 5.0, 4.0, 1.4];
const RELIEF = [0.05, 0.05, 0.035, 0.05, 0.06, 0.055, 0.055, 0.045, 0.008, 0.16, 0.014];

const LIB = /* glsl */`
precision highp float; precision highp int;
varying vec2 vUv; uniform float R;
float h1(vec2 p){ p=fract(p*vec2(.1031,.1030)); p+=dot(p,p.yx+33.33); return fract((p.x+p.y)*p.x*7.13+p.y*3.7); }
vec2 h2(vec2 p){ vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); q+=dot(q,q.yzx+33.33); return fract((q.xx+q.yz)*q.zy); }
vec3 h3(vec2 p){ vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); q+=dot(q,q.yxz+33.33); return fract((q.xxy+q.yzz)*q.zyx); }
float vn(vec2 p, vec2 per){ vec2 i=floor(p), f=fract(p); f=f*f*f*(f*(f*6.-15.)+10.);
  return mix(mix(h1(mod(i,per)),h1(mod(i+vec2(1,0),per)),f.x),mix(h1(mod(i+vec2(0,1),per)),h1(mod(i+vec2(1,1),per)),f.x),f.y); }
float fbm(vec2 uv, float f, int o){ float a=.5,s=0.,n=0.; for(int i=0;i<8;i++){ if(i>=o) break; s+=a*vn(uv*f+float(i)*17.,vec2(f)); n+=a; a*=.5; f*=2.; } return s/n; }
float fbm(vec2 uv, vec2 f, int o){ float a=.5,s=0.,n=0.; for(int i=0;i<8;i++){ if(i>=o) break; s+=a*vn(uv*f+float(i)*17.,f); n+=a; a*=.5; f*=2.; } return s/n; }
float sat(float x){ return clamp(x,0.,1.); }
float smn(float a,float b,float k){ float h=max(k-abs(a-b),0.)/k; return min(a,b)-h*h*k*.25; }
vec3 hex(float r,float g,float b){ return vec3(r,g,b)/255.; }
// Staggered jittered cells: returns (rounded border distance in cells, id.xy), centre offset in off
vec3 cells(vec2 uv, vec2 n, float jit, float rnd, out vec2 off){
  vec2 p=uv*n; vec2 b=floor(p); vec2 best=vec2(0.), bid=vec2(0.); float md=1e9;
  for(int j=-2;j<=2;j++) for(int i=-2;i<=2;i++){ vec2 c=b+vec2(i,j); vec2 w=mod(c,n); vec2 o=vec2(mod(w.y,2.)*.5,0.)+.5+(h2(w+3.7)-.5)*jit; vec2 r=c+o-p; float d=dot(r,r); if(d<md){md=d;best=r;bid=c;} }
  float e=1e9;
  for(int j=-2;j<=2;j++) for(int i=-2;i<=2;i++){ vec2 c=bid+vec2(i,j); if(i==0&&j==0) continue; vec2 w=mod(c,n); vec2 o=vec2(mod(w.y,2.)*.5,0.)+.5+(h2(w+3.7)-.5)*jit; vec2 r=c+o-p; vec2 df=r-best; e=smn(e,dot(.5*(best+r),normalize(df)),rnd); }
  off=best/n; return vec3(e,mod(bid,n));
}
// one weathered paving stone: base tint, border distance e (m), id
vec4 stone(vec2 uv, float e, vec2 id, vec3 a, vec3 b, vec3 c, float gap, float bev, float f){
  vec3 h=h3(id+11.3);
  float rough=fbm(uv+h.xy,f,5), pit=fbm(uv+h.yz,f*4.,3);
  e+= (fbm(uv,f*1.5,4)-.5)*bev*1.3;
  float body=smoothstep(gap,gap+bev,e), top=smoothstep(gap,gap+bev*2.8,e);
  vec3 col=mix(mix(a,b,h.x),c,h.y*h.y*.8);
  col*=.86+.3*h.z; col*=.82+.36*rough; col*=.93+.14*pit;
  col=mix(col,col*vec3(1.13,1.10,1.04),smoothstep(.45,.95,top)*(1.-smoothstep(.95,1.,top))*.7);
  float crack=abs(fbm(uv+h.zx*3.,f*.6,4)-.5); col*=1.-.32*(1.-smoothstep(0.,.012,crack))*step(.55,h.x)*top;
  float hh=.12+.62*body+.16*top+.10*(rough-.5)*body+(h.y-.5)*.16*body;
  return vec4(col,hh);
}
vec4 joint(vec2 uv, vec4 s, float body){ float m=fbm(uv,14.,4); vec3 j=mix(hex(88.,72.,58.),hex(96.,104.,52.),smoothstep(.48,.62,m)); j*=.75+.5*fbm(uv,60.,3);
  return mix(vec4(j,.08+.12*m),s,body); }
`;

const LAYER = [
/* grass */ `vec4 layer(vec2 uv){
  float g=fbm(uv,5.,4); vec3 col=mix(hex(86.,112.,38.),hex(120.,146.,58.),g); float H=.12+.12*g;
  for(int k=0;k<9;k++){ float fk=float(k); float n=20.+fk*2.; vec2 p=uv*n+h2(vec2(fk,7.))*n; vec2 b=floor(p);
    for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){ vec2 c=b+vec2(i,j); vec3 h=h3(mod(c,n)+fk*31.); vec2 o=c+h.xy-p; float a=h.z*6.283+fk*1.7; vec2 d=vec2(cos(a),sin(a));
      float t=dot(-o,d), w=dot(-o,vec2(-d.y,d.x)); float len=.75+.35*h.x; float s=sat(t/len+.5); w+=.22*(s-.3)*(s-.3)*(h.y-.5)*3.; 
      float wd=.085*(1.-s*s)*step(0.,s)*step(s,.999); float m=smoothstep(wd,wd*.35,abs(w))*step(abs(t/len),.5);
      float bh=.2+fk*.045+.38*s; if(m>0.&&bh*m>H-.25){ vec3 bc=mix(hex(92.,122.,40.),hex(160.,182.,82.),h.y*.55+.35*s); bc=mix(bc,hex(182.,178.,84.),step(.9,h.z)*.6); bc*=.72+.42*s; bc*=1.-.25*smoothstep(.0,wd,abs(w));
        col=mix(col,bc,m); H=mix(H,bh,m);} } }
  return vec4(col,sat(H)); }`,
/* dirt */ `vec4 layer(vec2 uv){
  float g=fbm(uv,4.,6), f=fbm(uv+.37,24.,4); vec3 col=mix(hex(118.,86.,56.),hex(172.,134.,92.),g); col*=.82+.36*f; float H=.35+.3*g+.12*f;
  float track=fbm(uv,vec2(7.,3.),3); col*=.92+.16*track;
  for(int k=0;k<3;k++){ float n=14.+float(k)*13.; vec2 o; vec3 c=cells(uv+float(k)*.21,vec2(n),.9,.12,o); float s=step(.90,h1(c.yz+float(k)*5.)); float r=length(o*n); float sz=.18+.22*h1(c.yz+9.);
    float m=s*smoothstep(sz,sz*.7,r+.12*(fbm(uv,50.,2)-.5)); vec3 h=h3(c.yz); col=mix(col,mix(hex(150.,126.,100.),hex(186.,162.,130.),h.x)*(.75+.4*(1.-r/sz)),m); H=mix(H,H+.35*sqrt(max(0.,1.-r*r/(sz*sz))),m); col*=1.-.25*s*(1.-m)*smoothstep(sz*1.6,sz,r); }
  return vec4(col,sat(H)); }`,
/* sand */ `vec4 layer(vec2 uv){
  float w=fbm(uv,3.,4); float rp=sin((uv.y*13.+ (w-.5)*2.4+ .35*sin(uv.x*12.566))*6.283); float f=fbm(uv,64.,3); vec3 col=mix(hex(214.,182.,128.),hex(240.,214.,164.),.5+.28*rp*w+.5*(w-.5)); col*=.9+.2*f; float H=.45+.16*rp*smoothstep(.25,.7,w)+.18*(w-.5)+.1*f;
  vec2 o; vec3 c=cells(uv,vec2(17.),.9,.1,o); float r=length(o*17.); float m=step(.93,h1(c.yz))*smoothstep(.2,.14,r); col=mix(col,mix(hex(250.,240.,224.),hex(196.,150.,120.),h1(c.zy)),m); H+=m*.2;
  return vec4(col,sat(H)); }`,
/* forest floor */ `vec4 layer(vec2 uv){
  float g=fbm(uv,5.,5); vec3 col=mix(hex(70.,54.,34.),hex(104.,82.,50.),g); float moss=smoothstep(.5,.66,fbm(uv+.5,4.,4)); col=mix(col,mix(hex(62.,86.,30.),hex(104.,124.,48.),fbm(uv,40.,3)),moss*.85); float H=.2+.2*g+.1*moss;
  for(int k=0;k<7;k++){ float fk=float(k); float n=15.+fk*2.; vec2 p=uv*n+h2(vec2(fk,3.))*n; vec2 b=floor(p);
    for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){ vec2 c=b+vec2(i,j); vec3 h=h3(mod(c,n)+fk*13.); if(h.z>.5) continue; vec2 o=p-(c+h.xy); float a=h.z*25.; o=mat2(cos(a),sin(a),-sin(a),cos(a))*o; float sz=.3+.18*h.x; o/=sz; float d=length(vec2(o.x*1.0,o.y*(1.7+.6*abs(o.x)))); float m=smoothstep(1.,.86,d); float vein=1.-.35*smoothstep(.09,.0,abs(o.y)); 
      vec3 lc=mix(hex(136.,92.,42.),hex(178.,120.,52.),h.y); lc=mix(lc,hex(122.,124.,52.),step(.72,h.x)); lc=mix(lc,hex(150.,70.,36.),step(.86,h.y)); float s=sin(a)*o.x*.2+.8; col=mix(col,lc*vein*(.62+.4*s),m); H=mix(H,.4+fk*.05+.1*o.x*(h.y-.5),m); } }
  return vec4(col,sat(H)); }`,
/* cobble */ `vec4 layer(vec2 uv){
  vec2 q=uv+(vec2(fbm(uv,6.,3),fbm(uv+.4,6.,3))-.5)*.02; vec2 o; vec3 c=cells(q,vec2(9.,10.),.52,.06,o); float e=c.x*.44; vec4 s=stone(uv,e,c.yz,hex(172.,152.,130.),hex(150.,136.,122.),hex(186.,150.,120.),.008,.026,18.);
  float r=length(o*vec2(9.,10.)); s.a-=.22*r*r; return joint(uv,s,smoothstep(.004,.020,e)); }`,
/* irregular slabs */ `vec4 layer(vec2 uv){
  vec2 q=uv+(vec2(fbm(uv,5.,3),fbm(uv+.4,5.,3))-.5)*.028; vec2 o; vec3 c=cells(q,vec2(7.,8.),.74,.07,o); float e=c.x*.66; vec4 s=stone(uv,e,c.yz,hex(190.,164.,138.),hex(168.,146.,128.),hex(196.,152.,122.),.012,.034,14.);
  return joint(uv,s,smoothstep(.006,.026,e)); }`,
/* concentric plaza, u = 1/8 turn, v = metres from the rim / R */ `vec4 layer(vec2 uv){
  float W=.64; float rim=uv.y*R; vec2 P; vec2 wob=(vec2(fbm(uv,vec2(18.,22.),3),fbm(uv+.3,vec2(18.,22.),3))-.5)*vec2(.17,.17);
  float rad=max(R-rim,.4); float arc=6.2831853*rad/8.; rim+=wob.y; float u=uv.x+wob.x/arc; float k0=floor(rim/W); float md=1e9; vec2 bp=vec2(0.),bid=vec2(0.); 
  for(int pass=0;pass<1;pass++) for(int j=-1;j<=1;j++){ float k=k0+float(j); float rk=max(R-(k+.5)*W,.3); float len=k<.5?1.0:.74; float m=max(1.,floor(6.2831853*rk/8./len+.5)); float b=floor(u*m-mod(k,2.)*.5);
    for(int i=-1;i<=2;i++){ float ci=b+float(i); vec2 id=vec2(mod(ci,m),k); vec2 h=h2(id+5.1); float jit=k<.5?.15:.5; vec2 r=vec2(((ci+.5+mod(k,2.)*.5+(h.x-.5)*jit)/m-u)*arc,(k+.5+(h.y-.5)*jit*.7)*W-rim); r.y+=0.; float d=dot(r,r); if(d<md){md=d;bp=r;bid=id;} } }
  float e=1e9;
  for(int j=-1;j<=1;j++){ float k=k0+float(j); float rk=max(R-(k+.5)*W,.3); float len=k<.5?1.0:.74; float m=max(1.,floor(6.2831853*rk/8./len+.5)); float b=floor(u*m-mod(k,2.)*.5);
    for(int i=-2;i<=3;i++){ float ci=b+float(i); vec2 id=vec2(mod(ci,m),k); vec2 h=h2(id+5.1); float jit=k<.5?.15:.5; vec2 r=vec2(((ci+.5+mod(k,2.)*.5+(h.x-.5)*jit)/m-u)*arc,(k+.5+(h.y-.5)*jit*.7)*W-rim); vec2 df=r-bp; if(dot(df,df)>1e-5) e=smn(e,dot(.5*(bp+r),normalize(df)),.05); } }
  vec3 a=hex(190.,164.,138.),b=hex(166.,144.,126.),c=hex(200.,158.,126.); float acc=step(bid.y,.5)+step(abs(bid.y-6.),.5)+step(abs(bid.y-13.),.5); a=mix(a,hex(150.,128.,116.),acc*.8); b=mix(b,hex(134.,116.,108.),acc*.8); c=mix(c,hex(164.,126.,104.),acc*.8);
  vec4 s=stone(uv*vec2(arc/max(arc,1.),1.),e,bid,a,b,c,.008,.028,26.); return joint(uv,s,smoothstep(.003,.020,e)); }`,
/* gravel */ `vec4 layer(vec2 uv){
  vec3 col=mix(hex(140.,118.,92.),hex(170.,146.,114.),fbm(uv,8.,4)); float H=.15;
  for(int k=0;k<3;k++){ float n=52.-float(k)*13.; vec2 o; vec3 c=cells(uv+float(k)*.17,vec2(n),.85,.18,o); float e=c.x; float on=k==0?1.:step(.42,h1(c.yz+float(k))); float b=smoothstep(.04,.26,e)*on; vec3 h=h3(c.yz+float(k)*7.); vec3 s=mix(hex(168.,150.,128.),hex(206.,190.,164.),h.x); s=mix(s,hex(148.,126.,112.),step(.7,h.y)); s*=.7+.45*b; if(b>.05){ col=mix(col,s,smoothstep(.05,.3,b)); H=mix(H,.25+float(k)*.12+.35*b,smoothstep(.05,.3,b)); } }
  return vec4(col,sat(H)); }`,
/* asphalt */ `vec4 layer(vec2 uv){
  float g=fbm(uv,4.,5), f=fbm(uv,180.,2), a=fbm(uv+.3,90.,2); vec3 col=mix(hex(94.,92.,89.),hex(105.,102.,98.),g); col*=.78+.44*f; col=mix(col,hex(158.,152.,146.),smoothstep(.68,.8,a)*.5);
  float cr=abs(fbm(uv+.13,5.,6)-.5); float ck=(1.-smoothstep(.0,.004,cr))*smoothstep(.52,.62,fbm(uv+.6,3.,3)); col*=1.-.5*ck; 
  return vec4(col,sat(.5+.3*(f-.5)+.3*(a-.5)-.5*ck)); }`,
/* rock face: tilted facets, bedding lines, a few long fractures */ `vec4 layer(vec2 uv){
  vec2 q=uv+(vec2(fbm(uv,3.,4),fbm(uv+.4,3.,4))-.5)*.16; vec2 o,o2; vec3 c=cells(q,vec2(3.,4.),.95,.02,o), d=cells(q+.13,vec2(8.,12.),.95,.02,o2); vec3 h=h3(c.yz),hb=h3(d.yz+4.);
  float pl=dot(o*3.,h.xy-.5)*.85+dot(o2*10.,hb.xy-.5)*.42; float g=fbm(uv,8.,6), g2=fbm(uv+.3,40.,3); float bed=fbm(uv+vec2(0.,(g-.5)*.05),vec2(2.,22.),4);
  float fr=abs(fbm(uv+.21,vec2(4.,5.),6)-.5), ck=(1.-smoothstep(.0,.016,fr))*smoothstep(.45,.6,fbm(uv+.6,4.,3));
  float H=.46+pl*.55+.32*(g-.5)+.30*(bed-.5)+.10*(h.z-.5)+.10*(g2-.5)-.10*ck;
  vec3 col=mix(hex(140.,130.,120.),hex(198.,184.,166.),sat(g*.75+pl*.55+(bed-.5)*.5)); col*=.90+.16*h.z; col*=.88+.24*g2; col*=1.-.16*ck; col=mix(col,hex(142.,142.,104.),smoothstep(.58,.76,fbm(uv+.7,5.,4))*.30);
  return vec4(col,sat(H)); }`,
/* wood grain, v along the plank */ `vec4 layer(vec2 uv){
  float w=fbm(uv,vec2(6.,2.),4); float x=uv.x+(w-.5)*.06; vec2 o; vec3 kc=cells(uv,vec2(3.,2.),.7,.1,o); float kn=step(.62,h1(kc.yz+2.)); vec2 ko=o*vec2(1.,.45); float kd=length(ko)*9.; x+=kn*.028*exp(-kd*kd*2.)*sign(o.x);
  float ring=fbm(vec2(x,uv.y),vec2(30.,1.),3), fine=fbm(vec2(x,uv.y),vec2(120.,4.),3); float gr=smoothstep(.36,.62,ring); vec3 col=mix(vec3(.60),vec3(.98),gr); col*=.80+.34*fine; col*=.9+.2*w; float knot=kn*smoothstep(.34,.16,kd); col=mix(col,vec3(.42)*(.8+.4*sin(kd*60.)),knot*.8);
  float sp=(1.-smoothstep(0.,.012,abs(fbm(vec2(x+.2,uv.y),vec2(14.,1.),2)-.5)))*step(.6,w); col*=1.-.5*sp; return vec4(col,sat(.35+.35*gr+.3*fine-.35*sp)); }`,
];
const OFFS = [
  `vec2 q=vUv+(vec2(fbm(vUv,6.,3),fbm(vUv+.4,6.,3))-.5)*.02; vec2 o; vec3 c=cells(q,vec2(9.,10.),.52,.10,o); o+=q-vUv; gl_FragColor=vec4(o*4.2*.5+.5,h1(c.yz),1.);`,
  `vec2 q=vUv+(vec2(fbm(vUv,5.,3),fbm(vUv+.4,5.,3))-.5)*.028; vec2 o; vec3 c=cells(q,vec2(7.,8.),.74,.13,o); o+=q-vUv; gl_FragColor=vec4(o*5.*.5+.5,h1(c.yz),1.);`,
];
const VS = 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }';

export class Surfaces {
  constructor(renderer, quality, plazaR = 14) {
    const S = this.size = quality === 'low' ? 512 : 1024, SN = quality === 'high' ? 1024 : 512;
    this.renderer = renderer; this.plazaR = plazaR;
    const gl = renderer.getContext(), half = this.half = !!gl.getExtension('EXT_color_buffer_float') || !!gl.getExtension('EXT_color_buffer_half_float');
    const arr = (s, n, mip, type = THREE.UnsignedByteType) => {
      const rt = new THREE.WebGLArrayRenderTarget(s, s, n, { depthBuffer: false, type, format: THREE.RGBAFormat });
      const t = rt.texture; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = mip ? THREE.LinearFilter : THREE.NearestFilter; t.minFilter = mip ? THREE.LinearMipmapLinearFilter : THREE.NearestFilter;
      t.anisotropy = mip ? Math.min(quality === 'low' ? 2 : 6, renderer.capabilities.getMaxAnisotropy()) : 1; t.generateMipmaps = false; return rt;
    };
    this.albedo = arr(S, N, true); this.normal = arr(SN, N, true); this.offset = arr(512, 2, false, half ? THREE.HalfFloatType : THREE.UnsignedByteType);
    this.uniforms = { uAlb: { value: this.albedo.texture }, uNrm: { value: this.normal.texture }, uOff: { value: this.offset.texture } };
  }

  /** Paints all layers (generator, see slice.js). */
  *steps() {
    const { renderer, size: S, half, plazaR } = this;
    const tmp = new THREE.WebGLRenderTarget(S, S, { depthBuffer: false, type: half ? THREE.HalfFloatType : THREE.UnsignedByteType, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping });
    const scene = new THREE.Scene(), cam = new THREE.Camera(), quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); quad.frustumCulled = false; scene.add(quad);
    const mk = (fs, u = {}) => new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: fs, uniforms: u, depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false });
    // relief shade; ground layers get it multiplied into the albedo (one fetch less per pixel)
    const AO = `varying vec2 vUv; uniform sampler2D t; uniform vec2 px; float H(vec2 o){ return textureLod(t,vUv+o*px,0.).a; }
      float shade(){ float c=H(vec2(0)), a=0.; for(int i=0;i<8;i++){ float an=float(i)*.785; vec2 d=vec2(cos(an),sin(an)); a+=max(0.,H(d*5.)-c)+max(0.,H(d*12.)-c)*.8; } return clamp(1.-a*.13,0.,1.); }`;
    const copy = mk(`${AO} uniform float ao; void main(){ vec4 c=clamp(textureLod(t,vUv,0.),0.,1.); if(ao>0.) c.rgb*=pow(mix(1.,shade(),.85),.4545); gl_FragColor=c; }`, { t: { value: tmp.texture }, px: { value: new THREE.Vector2(1 / S, 1 / S) }, ao: { value: 0 } });
    const norm = mk(`${AO} uniform vec2 k;
      void main(){ vec2 g=vec2((H(vec2(1,0))-H(vec2(-1,0)))*2.+H(vec2(1,1))+H(vec2(1,-1))-H(vec2(-1,1))-H(vec2(-1,-1)),(H(vec2(0,1))-H(vec2(0,-1)))*2.+H(vec2(1,1))+H(vec2(-1,1))-H(vec2(1,-1))-H(vec2(-1,-1)))/8.;
        vec3 n=normalize(vec3(-g*k,1.)); gl_FragColor=vec4(n.xy*.5+.5,shade(),H(vec2(0))); }`, { t: { value: tmp.texture }, px: { value: new THREE.Vector2(1 / S, 1 / S) }, k: { value: new THREE.Vector2() } });
    const draw = (m, rt, layer) => offscreen(renderer, () => { quad.material = m; renderer.setRenderTarget(rt, layer); renderer.render(scene, cam); });
    // build every program first: the driver compiles them in parallel
    const gens = LAYER.map((src) => mk(LIB + src + ' void main(){ gl_FragColor=layer(vUv); }', { R: { value: plazaR } }));
    const offs = OFFS.map((src) => mk(LIB + `void main(){ ${src} }`, { R: { value: 1 } }));
    const all = [copy, norm, ...gens, ...offs];
    try {
      for (const m of all) { offscreen(renderer, () => { quad.material = m; renderer.setRenderTarget(tmp); renderer.compile(scene, cam); }); yield gpuDone(renderer); }
      for (let i = 0; i < N; i++) {
        yield compiled(renderer, all.slice(0, 7 + i)); draw(gens[i], tmp); yield gpuDone(renderer);
        if (i === N - 1) this.albedo.texture.generateMipmaps = this.normal.texture.generateMipmaps = true;
        copy.uniforms.ao.value = i < L.rock ? 1 : 0; draw(copy, this.albedo, i); yield;
        const tw = i === L.plaza ? 2 * Math.PI * plazaR * 0.72 / 8 : TILE[i], th = i === L.plaza ? plazaR : TILE[i];
        norm.uniforms.k.value.set(RELIEF[i] * S / tw, RELIEF[i] * S / th); draw(norm, this.normal, i); yield gpuDone(renderer);
      }
      for (let i = 0; i < offs.length; i++) { yield compiled(renderer, [offs[i]]); draw(offs[i], this.offset, i); yield gpuDone(renderer); }
    } finally { tmp.dispose(); all.forEach((m) => m.dispose()); quad.geometry.dispose(); }
  }
  dispose() { this.albedo.dispose(); this.normal.dispose(); this.offset.dispose(); }
}
