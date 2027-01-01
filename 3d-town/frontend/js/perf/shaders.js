/**
 * No shader is ever built inside a frame. A draw whose program is not ready is left out (or made with the object's previous
 * material), its program is built by the driver in the background and the object appears a few frames later.
 */
import { MeshDepthMaterial, RGBADepthPacking, WebGLRenderTarget } from 'three';

const NEW = 1, WAIT = 2, READY = 3;

const CHECK = /[?&]glcheck/.test(globalThis.location?.search || '');
export class ShaderGate {
  constructor(renderer, scene, camera) {
    this.r = renderer; this.scene = scene; this.camera = camera;
    this.on = false; this.state = new WeakMap(); this.last = new WeakMap(); this.queue = []; this.waiting = [];
    this.skipped = 0; this.built = 0; this.sig = ''; this.epoch = 0; this.epochs = new Map([['', 0]]); this.rt = new WebGLRenderTarget(1, 1); this.known = new WeakSet();
    this.parallel = Boolean(renderer.getContext().getExtension('KHR_parallel_shader_compile'));
    renderer.debug.checkShaderErrors = false; // asking for the log makes the browser wait for the compiler; links are checked in _poll instead
    const draw0 = renderer.renderBufferDirect; let draw = draw0;
    if (/[?&]trace\b/.test(location.search)) { this.trace = []; draw = function (...a) { const t = performance.now(), n = renderer.info.programs?.length, r = draw0.apply(renderer, a), d = performance.now() - t; if (d > 6) this.gate.trace.push([Math.round(t), Math.round(d), a[1] === null ? 'shadow' : a[1] === scene ? 'scene' : 'other', a[4].name || a[4].parent?.name || '', a[3].type, a[3].name || a[3].customProgramCacheKey().slice(0, 40), (a[3].fragmentShader || '').length, renderer.info.programs?.length - n]); return r; }; renderer.gate = this; }
    renderer.renderBufferDirect = (cam, scn, geo, mat, obj, group) => {
      if (!this.on || scn === null ? !(this.on && obj.customDepthMaterial === mat) : scn !== this.scene) return draw.call(renderer, cam, scn, geo, mat, obj, group);
      const st = this._state(mat, this._key(obj, mat, scn === null));
      if (obj.main && this._state(obj.main.material, this._key(obj.main, obj.main.material, false)).s !== READY) { this.skipped++; return undefined; } // a depth pass without its picture would leave holes
      if (st.s === READY) { if (scn !== null) { const l = this.last.get(obj); if (l !== mat) this.last.set(obj, mat); } return draw.call(renderer, cam, scn, geo, mat, obj, group); }
      if (st.s === NEW) { st.s = WAIT; st.obj = obj; st.mat = mat; st.depth = scn === null; this.queue.push(st); }
      this.skipped++;
      if (scn !== null) { const old = this.last.get(obj); if (old && old !== mat && this._state(old, this._key(obj, old, false)).s === READY) return draw.call(renderer, cam, scn, geo, old, obj, group); }
      return undefined;
    };
  }
  _state(mat, key) { let m = this.state.get(mat); if (!m) this.state.set(mat, (m = new Map())); let s = m.get(key); if (!s) m.set(key, (s = { s: NEW, obj: null, mat: null, depth: false, prog: null })); return s; }
  /** What besides the material itself selects another program: the object's kind, one half of a two-pass material, the frame set-up. */
  _key(o, m, depth) { return (o.isInstancedMesh ? 1 : 0) + (o.isSkinnedMesh ? 2 : 0) + (o.instanceColor ? 4 : 0) + (o.isPoints ? 8 : 0) + (depth ? 16 : m.side * 32) + (o.geometry.morphAttributes?.position ? 128 : 0) + this.epoch * 256; }
  /** Same set-up of lights, target and fog = same programs. `seen` also finds draws nobody asked for yet, before the frame that would need them. */
  _setup(target, seen) {
    const r = this.r, s = this.scene; let n = 0, sh = 0, sig;
    s.traverseVisible((o) => {
      if (o.isLight) { n += o.isPointLight ? 1 : o.isDirectionalLight ? 32 : 1024; if (o.castShadow) sh++; } else if (seen && o.material && o.geometry) this._see(o);
    });
    sig = `${target ? 1 : 0}|${n}|${sh}|${r.shadowMap.enabled ? r.shadowMap.type : -1}|${r.toneMapping}|${s.fog ? (s.fog.isFogExp2 ? 2 : 1) : 0}|${s.environment ? s.environment.mapping + ':' + (s.environment.image?.height || 0) : 0}`;
    if (sig !== this.sig) { this.sig = sig; if (!this.epochs.has(sig)) this.epochs.set(sig, this.epochs.size); this.epoch = this.epochs.get(sig); }
  }
  _see(o) {
    if (Array.isArray(o.material)) { for (const m of o.material) this._want(o, m, false); } else this._want(o, o.material, false);
    const d = o.castShadow && o.customDepthMaterial; if (d) { const m = Array.isArray(o.material) ? o.material[0] : o.material; d.side = m.shadowSide ?? [1, 0, 2][m.side]; this._want(o, d, true); } // the side three will set itself
  }
  _want(o, m, depth) {
    if (!depth && m.transparent && m.side === 2 && !m.forceSinglePass) { for (let side = 0; side < 2; side++) { m.side = side; this._ask(o, m, depth); } m.side = 2; } else this._ask(o, m, depth);
  }
  _ask(o, m, depth) { const st = this._state(m, this._key(o, m, depth)); if (st.s === NEW) { st.s = WAIT; st.obj = o; st.mat = m; st.depth = depth; this.queue.push(st); } }
  /** Build programs for a list of { obj, mat, depth } with the render target the frame will really use. */
  _compile(list, target) {
    const r = this.r, old = r.getRenderTarget(), scene = this.scene;
    const stub = (job) => (job.obj.material === job.mat ? job.obj : Object.create(job.obj, { material: { value: job.mat } }));
    r.setRenderTarget(target || null);
    try {
      const main = list.filter((j) => !j.depth), deep = list.filter((j) => j.depth);
      if (main.length) r.compile({ traverse: (f) => main.forEach((j) => f(stub(j))), traverseVisible() {} }, this.camera, scene);
      if (deep.length) { this._deep ||= { traverseVisible: (f) => scene.traverseVisible(f) }; r.setRenderTarget(this.rt); r.compile({ traverse: (f) => deep.forEach((j) => f(stub(j))), traverseVisible() {} }, this.camera, this._deep); }
    } finally { r.setRenderTarget(old); }
    for (const j of list) { j.prog = r.properties.get(j.mat).currentProgram; j.t = performance.now(); }
  }
  _poll() {
    const gl = this.r.getContext(); let budget = this.parallel ? 6 : 1;
    this.waiting = this.waiting.filter((j) => {
      if (budget <= 0 || (j.prog && !j.prog.isReady() && performance.now() - j.t < 15000)) return true;
      j.s = READY; j.obj = null;
      if (!j.prog || this.known.has(j.prog)) { j.prog = null; return false; }
      this.known.add(j.prog); j.prog.usedTimes++; this.built++; budget--; // kept for ever: the next house or coat of the same kind needs it again
      const p = CHECK && j.prog?.program; // asking for LINK_STATUS makes the browser wait for the compiler: only with ?glcheck
      if (p && !gl.isContextLost() && !gl.getProgramParameter(p, gl.LINK_STATUS)) console.error('[perf] шейдер не собрался:', j.mat.type, j.mat.name || j.mat.customProgramCacheKey().slice(0, 80), gl.getProgramInfoLog(p));
      j.prog = null; return false;
    });
  }
  _flush(target, n) {
    const list = this.queue.splice(0, n);
    try { this._compile(list, target); } catch (e) { console.error('[perf] сборка шейдера:', e); for (const j of list) j.prog = null; }
    for (const j of list) this.waiting.push(j);
  }
  /** Once per frame, before drawing. */
  update(target) {
    if (!this.on) return;
    const e = this.epoch; this._setup(target, true); if (e !== this.epoch) this._setup(target, true);
    if (this.queue.length) this._flush(target, this.parallel ? 16 : 2);
    if (this.waiting.length) this._poll();
  }
  /** three's own shadow material is private, but programs are shared by their text: build the same ones here and keep them. */
  _builtin() {
    if (this.plain) return; this.plain = []; let base = null; this.scene.traverse((o) => { if (!base && o.isMesh && !o.isInstancedMesh && !o.isSkinnedMesh) base = o; }); if (!base) return;
    for (const flags of [{}, { isInstancedMesh: true, instanceColor: null, morphTexture: null }, { isSkinnedMesh: true }]) for (let side = 0; side < 3; side++) {
      const o = Object.create(base, Object.fromEntries(Object.entries(flags).map(([k, value]) => [k, { value }]))), m = new MeshDepthMaterial({ depthPacking: RGBADepthPacking, side });
      this.plain.push(m); this._ask(o, m, true);
    }
  }
  /** Programs of full-screen passes: [{ mats, scene, camera, mesh, target }]. */
  async passes(list) {
    const r = this.r, old = r.getRenderTarget(), wait = [];
    for (const p of list) for (const m of p.mats) { try { r.setRenderTarget(p.target); r.compile({ traverse: (f) => f(Object.create(p.mesh, { material: { value: m } })), traverseVisible() {} }, p.camera, p.scene); wait.push(r.properties.get(m).currentProgram); } catch (e) { console.error('[perf] проход:', e); } }
    r.setRenderTarget(old);
    for (let i = 0; i < 300 && wait.some((q) => q && !q.isReady()); i++) await new Promise((f) => setTimeout(f, 15));
  }
  get busy() { return this.queue.length + this.waiting.length; }
  /** Everything that is in the scene now, visible or not. onStep(0..1); returns when ready or after `limit` ms. */
  async warm(target, onStep, limit = 20000) {
    const t0 = performance.now(), nap = (ms) => new Promise((r) => setTimeout(r, ms));
    this._setup(target, false); this.scene.traverse((o) => { if (o.material && o.geometry) this._see(o); });
    this._builtin(); const all = this.queue.length || 1;
    while (this.queue.length) { this._flush(target, 4); onStep?.((1 - this.queue.length / all) / 3); await nap(0); }
    while (this.waiting.length && performance.now() - t0 < limit) { this._poll(); onStep?.(1 - (2 / 3) * Math.min(1, this.waiting.length / all)); await nap(15); }
    return { all, ms: Math.round(performance.now() - t0), left: this.waiting.length };
  }
}
