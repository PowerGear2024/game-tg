/**
 * One "uber" standard material covers wood / fabric / ceramic / metal / stone / leaf / emissive: the surface comes from
 * per-vertex bytes (surf = roughness, metalness, emissive, texture layer), so a whole furnished level is one draw call.
 * The same shader compiled two-sided (leaves, thin cloth) and transparent (glass). Plus contact shadows and fx sprites.
 */
import * as THREE from 'three';
import { G } from '../lib/shared.js';
import { buildTextures, L } from './textures.js';
import { take } from '../perf/bake.js';

const BUMP = Object.entries({ wood: .0011, weave: .0022, knit: .005, quilt: .008, check: .0018, leather: .0016, stone: .0045, wicker: .005, straw: .006, paint: .0004 });

function uber(tex, extra, bump) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1, envMapIntensity: .55, ...extra });
  m.emissive.set('#fff'); m.emissiveIntensity = 1;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.fLayers = { value: tex };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 surf; varying vec4 vSurf; varying vec2 vFuv;')
      .replace('#include <color_vertex>', '#include <color_vertex>\nvColor.rgb = pow(vColor.rgb, vec3(2.2)); vSurf = surf; vFuv = uv;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        precision highp sampler2DArray; uniform sampler2DArray fLayers; varying vec4 vSurf; varying vec2 vFuv; float fHgt; float fLay;`)
      .replace('#include <color_fragment>', `
        fLay = floor(vSurf.w * 255.0 + .5); vec4 fTx = texture(fLayers, vec3(vFuv, fLay)); fHgt = fTx.a;
        diffuseColor *= vec4(vColor.rgb * fTx.rgb, vColor.a);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(vSurf.x + (.5 - fHgt) * .12, .04, 1.0);')
      .replace('#include <metalnessmap_fragment>', `float metalnessFactor = vSurf.y;
        #ifndef USE_ENVMAP
          metalnessFactor *= .35;
        #endif`)
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance = diffuseColor.rgb * vSurf.z * 2.6;')
      .replace('#include <normal_fragment_maps>', bump ? `
        { float amp = 0.0; ${BUMP.map(([n, v]) => `if (fLay == ${L[n]}.0) amp = ${v.toFixed(5)};`).join(' ')}
          float fade = 1.0 - smoothstep(5.0, 13.0, length(vViewPosition));
          if (amp * fade > 0.0) {
            vec2 dx = dFdx(vFuv), dy = dFdy(vFuv);
            float hx = texture(fLayers, vec3(vFuv + dx, fLay)).a - fHgt, hy = texture(fLayers, vec3(vFuv + dy, fLay)).a - fHgt;
            vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition), r1 = cross(sy, normal), r2 = cross(normal, sx);
            float det = dot(sx, r1);
            vec3 gr = sign(det) * (hx * r1 + hy * r2) * amp * fade;
            normal = normalize(abs(det) * normal - gr);
          } }` : '');
  };
  m.customProgramCacheKey = () => `furn-uber-${bump}`;
  return m;
}

const FX_VERT = `
attribute vec4 aData; attribute vec4 aCol; attribute vec2 aExt; // aData: type, phase, w, h; aExt: ori, param
varying vec2 vUv; varying vec4 vCol; varying float vType; varying float vPh; varying float vP;
#include <common>
#include <clipping_planes_pars_vertex>
#include <logdepthbuf_pars_vertex>
void main(){
  vUv = uv; vCol = aCol; vCol.rgb = pow(vCol.rgb, vec3(2.2)); vType = aData.x; vPh = aData.y; vP = aExt.y;
  vec4 mvPosition;
  float on = step(.004, aCol.a);
  if (aExt.x < 1.5) {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 up = aExt.x < .5 ? vec3(0.0, 1.0, 0.0) : vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    if (aExt.x < .5) right = normalize(vec3(right.x, 0.0, right.z) + vec3(1e-5, 0.0, 0.0));
    wp.xyz += (right * (uv.x - .5) * aData.z + up * (aExt.x < .5 ? uv.y : uv.y - .5) * aData.w) * on;
    mvPosition = viewMatrix * wp;
  } else mvPosition = modelViewMatrix * vec4(position * 1.0, 1.0);
  if (aExt.x > .5 && aExt.x < 1.5) mvPosition.xyz += normalize(-mvPosition.xyz) * .08; // halos in front of their lamp
  gl_Position = projectionMatrix * mvPosition;
  if (on < .5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  #include <clipping_planes_vertex>
  #include <logdepthbuf_vertex>
}`;
const FX_FRAG = `
uniform float gTime; uniform float gNight;
varying vec2 vUv; varying vec4 vCol; varying float vType; varying float vPh; varying float vP;
#include <common>
#include <clipping_planes_pars_fragment>
#include <logdepthbuf_pars_fragment>
float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ return n2(p)*.55 + n2(p*2.1+7.0)*.3 + n2(p*4.3+3.0)*.15; }
float disc(vec2 p, vec2 c, float r){ return smoothstep(r, r*.9, length(p-c)); }
float boxm(vec2 p, vec2 c, vec2 h){ vec2 d = abs(p-c)-h; return smoothstep(.008, 0.0, max(d.x,d.y)); }
vec3 tvShow(vec2 u, float t, float ch){
  vec3 c; float k = mod(floor(t/11.0) + ch, 5.0);
  if (k < 1.0) { // sailing at sunset
    c = mix(vec3(1.0,.55,.25), vec3(.3,.28,.6), u.y); c = mix(c, vec3(1.0,.9,.6), disc(u, vec2(.62,.52), .13));
    if (u.y < .42) { float w = n2(vec2(u.x*22.0 + sin(t), u.y*60.0 - t*1.5)); c = mix(vec3(.08,.2,.4), vec3(1.0,.65,.35), w*w*(1.0-abs(u.x-.62)*1.6)); }
    float bx = .15 + fract(t*.05)*.7, by = .42 + .012*sin(t*2.0); c = mix(c, vec3(.2,.08,.06), boxm(u, vec2(bx,by), vec2(.08,.02)));
    c = mix(c, vec3(.96), step(bx, u.x)*step(by+.03,u.y)*step(u.y, by+.28-(u.x-bx)*2.6)*step(u.x,bx+.1));
  } else if (k < 2.0) { // forest and deer-like runner
    c = mix(vec3(.75,.9,.95), vec3(.35,.65,.9), u.y); float hl = .5+.1*n2(vec2(u.x*3.0+t*.15,1.0)); c = mix(c, vec3(.3,.5,.35), step(u.y, hl));
    float tx = u.x*7.0+t*.8; float id = floor(tx); float tr = abs(fract(tx)-.5); float th = .45+.35*h2(vec2(id,3.0)); c = mix(c, vec3(.12,.34,.2)*(.8+.5*h2(vec2(id,1.0))), step(tr, (th-u.y)*.55)*step(.2,u.y)); c = mix(c, vec3(.45,.65,.25), step(u.y,.24));
    float jy = .26+.07*abs(sin(t*4.0)); c = mix(c, vec3(.65,.38,.18), max(boxm(u,vec2(.42,jy+.05),vec2(.07,.035)), max(disc(u,vec2(.51,jy+.13),.035), max(boxm(u,vec2(.37+.02*sin(t*8.0),jy),vec2(.009,.05)),boxm(u,vec2(.47-.02*sin(t*8.0),jy),vec2(.009,.05))))));
  } else if (k < 3.0) { // news
    c = mix(vec3(.08,.16,.4), vec3(.16,.35,.7), u.y + .2*sin(u.x*6.0+t*.5)); c = mix(c, vec3(.95,.8,.6), disc(u, vec2(.35,.62), .12)); c = mix(c, vec3(.3,.18,.1), disc(u, vec2(.35,.7), .115)*step(.68,u.y)); c = mix(c, vec3(.75,.2,.25), boxm(u,vec2(.35,.34),vec2(.17,.15)));
    c = mix(c, vec3(.05), max(disc(u,vec2(.31,.63),.012),disc(u,vec2(.39,.63),.012))); c = mix(c, vec3(.6,.15,.15), boxm(u,vec2(.35,.55),vec2(.03,.006+.012*abs(sin(t*9.0))))); c = mix(c, vec3(.9,.92,.95), boxm(u,vec2(.76,.62),vec2(.16,.2))); c = mix(c, vec3(.95,.5,.2), boxm(u,vec2(.68+.08*floor(mod((u.x-.64)/.08,3.0)),.52),vec2(.02,.05+.03*floor(mod((u.x-.64)/.08,3.0))))*step(.62,u.x)*step(u.x,.88));
    c = mix(c, vec3(.85,.15,.15), boxm(u,vec2(.5,.09),vec2(.5,.06))); float s = step(.45, n2(vec2(u.x*40.0+t*6.0, 2.0))); c = mix(c, vec3(1.0), s*boxm(u,vec2(.5,.09),vec2(.5,.02)));
  } else if (k < 4.0) { // cartoon balls
    c = mix(vec3(1.0,.85,.5), vec3(.5,.85,.95), u.y); c = mix(c, vec3(.45,.75,.35), step(u.y,.25+.04*sin(u.x*9.0)));
    for (int i=0;i<4;i++){ float f=float(i); vec2 p = vec2(fract(.23*f+t*(.07+.02*f)), .3+.35*abs(sin(t*(1.6+.3*f)+f))); vec3 q = .5+.5*cos(6.28*(f*.27+vec3(0.0,.33,.67))); c = mix(c,q,disc(u,p,.09)); c = mix(c, vec3(1.0), max(disc(u,p+vec2(-.03,.03),.024),disc(u,p+vec2(.03,.03),.024))); c = mix(c, vec3(.05), max(disc(u,p+vec2(-.025,.03),.011),disc(u,p+vec2(.035,.03),.011))); }
  } else { // football
    c = mix(vec3(.25,.6,.25), vec3(.3,.68,.3), step(.5, fract(u.x*6.0+t*.1))); c = mix(c, vec3(.95), max(smoothstep(.012,.004,abs(u.x-.5-.2*sin(t*.3))), smoothstep(.012,.004,abs(length((u-vec2(.5+.2*sin(t*.3),.5))*vec2(1.6,1.0))-.2))));
    for (int i=0;i<7;i++){ float f=float(i); vec2 p = vec2(.5+.42*sin(t*.5+f*1.9), .5+.4*cos(t*.37+f*2.7)); c = mix(c, i<4?vec3(.85,.15,.12):vec3(.95,.95,1.0), disc(u,p,.03)); } c = mix(c, vec3(1.0,1.0,.9), disc(u, vec2(.5+.35*sin(t*.9),.5+.35*sin(t*1.3)), .016));
  }
  return c;
}
vec3 pcShow(vec2 u, float t, float ch){
  vec3 c = mix(vec3(.12,.3,.5), vec3(.25,.55,.7), u.y); vec2 q = (u-vec2(.46,.54))/vec2(.4,.38); float w = boxm(u,vec2(.46,.54),vec2(.4,.38)); vec3 p = vec3(.97);
  if (mod(ch,2.0) < 1.0) { float r = floor((1.0-u.y)*22.0); float ln = step(.3,fract((1.0-u.y)*22.0))*step(u.x, .12+.5*h2(vec2(r,1.0))+.12)*step(.1,u.x)*step(r, mod(t*1.4,18.0)); p = mix(p, vec3(.3,.35,.45), ln*step(.12,u.x)); }
  else { float b = floor(u.x*12.0); p = mix(p, .5+.5*cos(vec3(0.0,2.0,4.0)+b), step(u.y, .25+.45*h2(vec2(b,floor(t*.7))))*step(.22,u.y)*step(.2,fract(u.x*12.0))); }
  p = mix(p, vec3(.9,.45,.25), step(.86,q.y*.5+.5)); c = mix(c, p, w); return mix(c, vec3(.05,.08,.12), step(u.y,.07));
}
void main(){
  #include <clipping_planes_fragment>
  #include <logdepthbuf_fragment>
  vec2 u = vUv; float t = gTime + vPh, a = 0.0, add = 0.0; vec3 c = vCol.rgb;
  if (vType < .5) { // flame
    float x = (u.x-.5)*2.0; float n = fbm(vec2(x*1.7+vPh, u.y*2.2 - t*1.9)); float n3 = fbm(vec2(x*3.4-vPh, u.y*3.0 - t*2.9));
    x += (n-.5)*1.1*u.y; float body = 1.0 - abs(x)/(max(.02,(1.0-u.y*.96))*(.86+.1*sin(t*5.0))); float f = body*1.25 + (n3-.5)*1.1 - u.y*.55 + .12; f *= smoothstep(0.0,.07,u.y);
    a = smoothstep(.12,.42,f); float hot = clamp(f*1.25 - u.y*.35, 0.0, 1.0);
    c = mix(vec3(.95,.16,.02), vec3(1.0,.5,.06), smoothstep(.15,.55,hot)); c = mix(c, vec3(1.0,.9,.45), smoothstep(.55,.95,hot)); if (vCol.b > vCol.r * 1.6) c = mix(vec3(.08,.25,1.0), vec3(.55,.8,1.0), hot) * 1.1; else c *= vCol.rgb*mix(1.35,1.9,gNight); add = .65;
  } else if (vType < 1.5) { // steam / smoke
    float life = fract(t*.23); vec2 p = u - vec2(.5 + .1*sin(t*1.3+u.y*4.0)*u.y, 0.0); float w = .1+u.y*.26; float s = exp(-p.x*p.x/(w*w)); float n = fbm(vec2(p.x*5.0+vPh, u.y*3.5 - t*.8)); a = s*smoothstep(.32,.72,n)*smoothstep(0.0,.18,u.y)*smoothstep(1.0,.4,u.y)*.55; c *= mix(1.0,.35,gNight*.6); life = 0.0;
  } else if (vType < 2.5) { // running water
    float n = n2(vec2(u.x*5.0+vPh, u.y*9.0*max(1.0,vP) + t*11.0)); float e = 1.0 - pow(abs(u.x-.5)*2.0, 3.0); a = e*(.38+.4*n); c = mix(vec3(.5,.75,.88), vec3(1.0), n*n); c *= mix(1.0,.5,gNight*.5);
  } else if (vType < 3.5) { // shower drops
    float col = floor(u.x*26.0), r = h2(vec2(col,vPh)); float y = fract(u.y*2.2 + t*(2.3+r) + r*7.0); a = smoothstep(.5,.95,y)*smoothstep(1.0,.95,y)*smoothstep(.5,.2,abs(fract(u.x*26.0)-.5))*step(.35,r)*.75; c = vec3(.8,.93,1.0);
  } else if (vType < 4.5) { c = tvShow(u, t, vP)*1.25; a = 1.0; float v = 1.0-.35*pow(length(u-.5)*1.3,3.0); c *= v; } // tv
  else if (vType < 5.5) { c = pcShow(u, t, vP)*1.1; a = 1.0; }
  else if (vType < 6.5) { float d = length(u-.5)*2.0; a = pow(max(0.0,1.0-d),2.2)*(.94+.06*sin(t*3.0)*vP); add = 1.0; a *= .55 * mix(.3, 1.0, gNight); } // halo
  else if (vType < 7.5) { // gas burner ring
    vec2 p = (u-.5)*2.0; float r = length(p), an = atan(p.y,p.x), teeth = .5+.5*cos(an*14.0), fl = .06*n2(vec2(an*5.0,t*9.0)); a = smoothstep(.98+fl,.75,r)*smoothstep(.42,.56,r)*(.35+.65*teeth); c = mix(vec3(.25,.6,1.0), vec3(.06,.2,1.0), smoothstep(.55,.9,r))*1.1; add = .8;
  } else if (vType < 8.5) { // aquarium water: caustics, light rays and bubbles
    float w = n2(vec2(u.x*9.0+t*.5,u.y*5.0+t*.35))*n2(vec2(u.x*7.0-t*.4,u.y*8.0)); vec2 b = vec2(u.x*9.0, u.y*3.0-t*.5); float id = floor(b.x); b.y += h2(vec2(id,2.0))*5.0; vec2 f = vec2(fract(b.x)-.5+.15*sin(t*3.0+id), (fract(b.y)-.5)*3.6); float bb = smoothstep(.16,.1,length(f))*step(.55,h2(vec2(id,floor(b.y)))); c = vCol.rgb*(.5+1.5*w) + bb*.8; a = .1+.3*w+bb*.6; add = .4;
  } else if (vType < 9.5) { // sparks (broken device)
    vec2 p = u*vec2(5.0,5.0); vec2 i = floor(p); float r = h2(i+floor(t*7.0)); a = step(.9,r)*smoothstep(.4,.0,length(fract(p)-.5)); c = vec3(1.0,.85,.4)*2.0; add = 1.0;
  } else { // soft light pool on a surface
    float d = length(u-.5)*2.0; a = pow(max(0.0,1.0-d),1.5)*.35; add = 1.0; }
  a *= vCol.a; if (a < .004) discard;
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor = vec4(gl_FragColor.rgb * a, a * (1.0 - add));
}`;

export function createMaterials(quality = 'medium', anisotropy = 4) {
  const low = quality === 'low', how = [low ? 256 : 512, anisotropy], tex = take('furniture/textures.js', 'buildTextures', how) || buildTextures(...how);
  const o = uber(tex, {}, !low), d = uber(tex, { side: THREE.DoubleSide }, !low);
  const g = uber(tex, { transparent: true, depthWrite: false, side: THREE.DoubleSide }, false); g.envMapIntensity = 1;
  const shadow = new THREE.ShaderMaterial({
    clipping: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    vertexShader: `attribute vec4 aData; varying vec2 vP; varying vec4 vD;
      #include <common>
      #include <clipping_planes_pars_vertex>
      #include <logdepthbuf_pars_vertex>
      void main(){ vP = uv; vD = aData; vec4 mvPosition = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * mvPosition;
      #include <clipping_planes_vertex>
      #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `varying vec2 vP; varying vec4 vD;
      #include <common>
      #include <clipping_planes_pars_fragment>
      #include <logdepthbuf_pars_fragment>
      void main(){
      #include <clipping_planes_fragment>
      #include <logdepthbuf_fragment>
      vec2 q = abs(vP) - vD.xy + .1; float d = length(max(q, 0.0)) + min(max(q.x,q.y), 0.0); float a = vD.z * (1.0 - smoothstep(-.12, vD.w + .1, d)); gl_FragColor = vec4(.07, .035, .015, a); }`,
  });
  const fx = new THREE.ShaderMaterial({
    uniforms: { gTime: G.time, gNight: G.night }, vertexShader: FX_VERT, fragmentShader: FX_FRAG, clipping: true, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendEquation: THREE.AddEquation,
  });
  return { o, d, g, shadow, fx, tex, dispose() { for (const m of [o, d, g, shadow, fx]) m.dispose(); tex.dispose(); } };
}
