/** Cloud sea under the island plus soft billboards: rim clouds and waterfall mist. */
import * as THREE from 'three';
import { G, rng, toWorld } from '../lib/shared.js';
import { compiled, gpuDone, offscreen } from './slice.js';

function* billow(renderer) {
  const rt = new THREE.WebGLRenderTarget(512, 512, { depthBuffer: false, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true });
  const m = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, toneMapped: false, vertexShader: 'varying vec2 v; void main(){ v=uv; gl_Position=vec4(position.xy,0.,1.); }', fragmentShader: `varying vec2 v;
    vec2 h2(vec2 p){ vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); q+=dot(q,q.yzx+33.33); return fract((q.xx+q.yz)*q.zy); }
    float puff(vec2 p,float n){ vec2 i=floor(p),f=fract(p); float d=1.; for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ vec2 g=vec2(x,y); vec2 r=g+h2(mod(i+g,n))-f; d=min(d,dot(r,r)); } return 1.-sqrt(d); }
    float f(vec2 u){ return puff(u*4.,4.)*.50+puff(u*9.+.3,9.)*.27+puff(u*21.+.7,21.)*.15+puff(u*47.+.1,47.)*.08; }
    void main(){ float a=f(v); gl_FragColor=vec4(a,puff(v*3.+.4,3.),f(v+.01)-a+.5,1.); }` });
  const s = new THREE.Scene(), q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m); q.frustumCulled = false; s.add(q); const cam = new THREE.Camera();
  offscreen(renderer, () => { renderer.setRenderTarget(rt); renderer.compile(s, cam); }); yield compiled(renderer, [m]);
  offscreen(renderer, () => { renderer.setRenderTarget(rt); renderer.render(s, cam); }); yield gpuDone(renderer); q.geometry.dispose(); m.dispose(); return rt;
}

export class Clouds {
  constructor() { this.group = new THREE.Group(); }
  *steps(ctx, F, mouths, uni) {
    const { world, renderer, quality } = ctx; this.rt = yield* billow(renderer); this.uni = uni;
    let rad = 0; for (const [x, z] of world.edge) rad = Math.max(rad, Math.hypot(x, z));
    const U = this.u = { uT: { value: this.rt.texture }, gTime: G.time, uCl: { value: new THREE.Color('#fff') }, uCs: { value: new THREE.Color('#9db4d6') }, uFog: { value: new THREE.Color('#cfe6fb') }, uDeep: { value: new THREE.Color('#5f94cf') }, uSun: { value: new THREE.Vector3(0.4, 0.7, 0.4) } };
    const g = new THREE.RingGeometry(rad * 0.45, 1500, 48, 5).rotateX(-Math.PI / 2);
    this.sea = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms: U, transparent: true, depthWrite: false, vertexShader: 'varying vec3 vP; void main(){ vP=position; vP.y=-27.; gl_Position=projectionMatrix*viewMatrix*vec4(vP,1.); }', fragmentShader: `varying vec3 vP; uniform sampler2D uT; uniform float gTime; uniform vec3 uCl,uCs,uFog,uDeep,uSun;
      void main(){ vec2 p=vP.xz; vec3 V=normalize(vP-cameraPosition); float t=gTime*.0022; vec2 par=V.xz/max(-V.y,.12);
        vec2 q=p/260.+vec2(t,t*.4); float h=texture2D(uT,q).r; q-=par*(h-.5)*9./260.; vec4 a=texture2D(uT,q); float b=texture2D(uT,p/71.-vec2(t*1.7,-t)).r, big=texture2D(uT,p/900.+t*.3).g; float d=a.r*.70+b*.30;
        float den=smoothstep(.36,.62,d+(big-.45)*.45); vec2 sd=normalize(uSun.xz+.001)*.012; float d2=texture2D(uT,q+sd).r*.70+texture2D(uT,p/71.-vec2(t*1.7,-t)+sd*2.).r*.30; float lit=clamp(.55+(d-d2)*5.5+(d-.5)*.9,0.,1.);
        vec3 c=mix(uCs,uCl,lit); c=mix(uDeep,c,den); float r=length(p); float far=smoothstep(180.,900.,distance(cameraPosition,vP)); c=mix(c,uFog,far*.6); gl_FragColor=vec4(c,1.-smoothstep(320.,1000.,distance(cameraPosition,vP)));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }` })); this.sea.frustumCulled = false; this.sea.renderOrder = 3; this.sea.name = 'cloud-sea'; this.group.add(this.sea);

    // billboards: xyz, size | rise, seed, alpha, stretch
    const R = rng('puffs'), P = [], A = [], put = (x, y, z, s, rise, al, st) => { P.push(x, y, z, s); A.push(rise, R(), al, st); };
    const n = { low: 26, medium: 48, high: 70 }[quality] || 48, E = world.edge;
    for (let i = 0; i < n; i++) { const e = E[Math.floor((i + R()) / n * E.length) % E.length], l = Math.hypot(...e), o = R.range(9, 34); put(e[0] * (1 + o / l), R.range(-22, -11) - 4 * R(), e[1] * (1 + o / l), R.range(13, 27), 0, R.range(0.45, 0.85), R.range(1.3, 2.1)); }
    for (const m of mouths) for (let i = 0, k = quality === 'low' ? 8 : 18; i < k; i++) { const up = i < k * 0.35, [x, z] = toWorld(m, m.cx + R.range(-0.55, 0.55) * m.w, m.out + (up ? R.range(0.2, 1.4) : R.range(1.5, 5))); put(x, up ? R.range(-2.6, -0.9) : R.range(-19, -10), z, up ? R.range(1.2, 2.4) : R.range(5, 11), up ? 1.1 : 3.5, up ? 0.20 : 0.55, 1.15); }
    const q = new THREE.InstancedBufferGeometry(); q.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); q.setIndex([0, 1, 2, 0, 2, 3]); q.setAttribute('iP', new THREE.InstancedBufferAttribute(new Float32Array(P), 4)); q.setAttribute('iA', new THREE.InstancedBufferAttribute(new Float32Array(A), 4)); q.instanceCount = P.length / 4;
    this.puffs = new THREE.Mesh(q, new THREE.ShaderMaterial({ uniforms: U, transparent: true, depthWrite: false, vertexShader: `attribute vec4 iP,iA; varying vec2 v; varying vec3 vK; uniform float gTime; void main(){ v=position.xy; float life=iA.x>0.?fract(gTime*.09*(1.+iA.y)+iA.y*7.):.5; vec3 c=iP.xyz; c.y+=(life-.5)*iA.x*1.6; c.xz+=vec2(sin(gTime*.05+iA.y*40.),cos(gTime*.04+iA.y*30.))*(iA.x>0.?.3:2.5); float s=iP.w*(iA.x>0.?.55+.75*life:1.);
        vK=vec3(iA.y,iA.z*(iA.x>0.?sin(life*3.1416):1.),iA.x); vec4 m=viewMatrix*vec4(c,1.); m.xy+=position.xy*vec2(iA.w,1.)*s*.5; vK.y*=smoothstep(2.,14.,-m.z+iA.x*2.); gl_Position=projectionMatrix*m; if(iA.x>0.){ vec4 n=projectionMatrix*vec4(m.xy,min(m.z+3.,-.2),1.); gl_Position.z=n.z/n.w*gl_Position.w; } }`,       // spray floats in front of the falling sheet
      fragmentShader: `varying vec2 v; varying vec3 vK; uniform sampler2D uT; uniform float gTime; uniform vec3 uCl,uCs; void main(){ float r=length(v); vec2 q=v*.17+vK.x*9.+gTime*.002; float n=texture2D(uT,q).r, n2=texture2D(uT,q*2.3+.3).r; float d=smoothstep(.0,.55,(1.-r)*1.15-(1.-n)*.75+(n2-.5)*.25); if(d<.01) discard; vec3 c=mix(uCs,uCl,clamp(.55+v.y*.45+(n-.5)*.9,0.,1.)); gl_FragColor=vec4(mix(c,uCl,step(.1,vK.z)*.5),d*vK.y);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }` })); this.puffs.frustumCulled = false; this.puffs.renderOrder = 5; this.puffs.name = 'mist'; this.group.add(this.puffs); return this;
  }
  update(ctx) {
    const l = ctx.env?.look, u = this.u; if (l?.cl) { u.uCl.value.copy(l.cl); u.uCs.value.copy(l.cs).lerp(l.cl, 0.25); if (l.mid) u.uDeep.value.copy(l.mid).lerp(l.cs, 0.35); }
    if (ctx.scene.fog) u.uFog.value.copy(ctx.scene.fog.color); if (ctx.env?.lightDir) u.uSun.value.copy(ctx.env.lightDir);
    if (!l) { const n = 1 - 0.9 * G.night.value; u.uCl.value.setRGB(n, n, n); u.uCs.value.setRGB(0.5 * n, 0.6 * n, 0.78 * n); }
  }
  dispose() { this.sea.geometry.dispose(); this.sea.material.dispose(); this.puffs.geometry.dispose(); this.puffs.material.dispose(); this.rt.dispose(); }
}
