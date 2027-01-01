/** Performance core (docs/PERF.md): shader gate, shared job queue, automatic quality, memory guard, graphics loss, background pause. */
import { ShaderGate } from './shaders.js';
import { Jobs } from './jobs.js';
import { QualityManager } from './quality.js';

const LOST = 'town3d_lost';

export class Perf {
  constructor(app) {
    this.app = app; this.jobs = new Jobs(); this.quality = new QualityManager(app); this.gate = null; this.memT = 0; this.trimT = 0; this.warned = 0; this.raw = 16; this.rest = 9;
  }
  /** Renderer exists: no needless canvas reallocations, no waiting for shaders, recovery after a lost context. */
  attach(renderer, scene, camera, canvas) {
    const app = this.app, sp = renderer.setPixelRatio.bind(renderer), ss = renderer.setSize.bind(renderer);
    let W = 0, H = 0; // sp() calls renderer.setSize() itself
    renderer.setPixelRatio = (v) => { if (v && v !== renderer.getPixelRatio()) { W = 0; sp(v); } };
    renderer.setSize = (w, h, style) => { if (w !== W || h !== H) { W = w; H = h; ss(w, h, style); } };
    const gd = renderer.getDrawingBufferSize.bind(renderer); this.part = 1; renderer.getDrawingBufferSize = (v) => gd(v).multiplyScalar(this.part).floor(); // the part that is really drawn
    this.gate = new ShaderGate(renderer, scene, camera);
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); app.lost = true; this._lost(); });
    canvas.addEventListener('webglcontextrestored', () => this._reload());
  }
  /** The driver dropped our pictures. Baked textures cannot be brought back one by one, so the page starts again; the server keeps the player's place. */
  _lost() {
    let n = 0; try { const [k, t] = (sessionStorage.getItem(LOST) || '0|0').split('|').map(Number); n = Date.now() - t < 300000 ? k + 1 : 1; sessionStorage.setItem(LOST, `${n}|${Date.now()}`); if (n >= 2) localStorage.setItem('town3d_boot', '1'); } catch { /* private mode */ }
    console.error('[perf] графика потеряна, раз:', n);
    this.app.ui?.toast?.('Восстанавливаем картинку…');
    this._t = setTimeout(() => this._reload(), n >= 3 ? 8000 : 3000);
  }
  _reload() { if (this._gone) return; if (document.hidden) { document.addEventListener('visibilitychange', () => this._reload(), { once: true }); return; } this._gone = true; clearTimeout(this._t); location.reload(); }

  /**
   * One time budget for everything that is built a little every frame (docs/PERF.md, "Плавная ходьба").
   *   const P = this.ctx.perf, ms = P ? P.slice('creatures', 3) : 3; if (ms > 0) { const t = performance.now(); work(ms); P?.done('creatures', performance.now() - t); }
   * Call it only when there is work. done() tells what it really took: a step that was too long is paid back by the next frames, whoever wants them.
   * While the player moves the budget is a small part of the frame, while he stands a larger one. Who has waited longer than the others goes first.
   * urgent: the player is waiting for it (the ground ahead, his own house or body).
   */
  slice(who, want = 3, urgent = false) {
    const f = this.app.frame, S = (this._sl ||= { f: -1, left: 0, given: new Map(), wait: new Map(), seen: new Map() }), W = S.wait;
    if (S.f !== f) { const b = this.budget(); S.f = f; S.left = Math.min(b, Math.max(S.left, b * -5) + b); }
    S.seen.set(who, f); let ms = 0; const mine = W.get(who) ?? f;
    if (urgent) ms = Math.max(3, Math.min(want, 8, S.left));
    else if (S.left > 0.4) { ms = Math.min(want, S.left); for (const [k, g] of W) if (k !== who && g < mine - 3 && S.seen.get(k) >= f - 1) { ms = 0; break; } }
    if (ms > 0) { S.left -= ms; S.given.set(who, ms); W.delete(who); } else if (!W.has(who)) W.set(who, f);
    return ms;
  }
  done(who, ms) { const S = this._sl, g = S?.given.get(who); if (g === undefined) return; S.given.delete(who); S.left += g - ms; }
  /** ms of this frame for building: a share of the frame, so that a slow phone gets even frames and a fast one does not wait. */
  budget() { if (!this.app.ready || this.veil) return 40; const r = this.raw || 16; return this.rest > 0.6 ? Math.min(16, Math.max(8, r * 0.3)) : Math.min(8, Math.max(5, r * 0.25)); }
  /** Decoration may be built: the player stands, or everything around him is there already. */
  calm() {
    if (!this.app.ready || this.rest > 0.6) return true; const a = this.app, f = a.frame; if (this._cf === f) return this._calm; this._cf = f;
    return (this._calm = !a.stream?.job && !a.mod.terrain?.city?.job && !a.mod.buildings?.jobs?.length);
  }

  /**
   * Pixel ratio of the canvas. A new canvas size stops the game for 70-240 ms, so the canvas keeps its size and only the picture in it gets smaller:
   * with a post chain its inner target, without one the lower left part of the canvas (`part`), which the browser then stretches over the window.
   */
  pixels() {
    const q = this.quality, e = this.app.mod.env;
    if (!this._outer || q.dpr > this._outer + 0.01 || this._level !== q.level) { this._outer = Math.max(q.dpr, Math.min(q.cap(), 1)); this._level = q.level; }
    const k = q.dpr / this._outer, post = Boolean(e?.q?.post) && e.inner !== undefined; if (e?.inner !== undefined) e.inner = post ? k : 1;
    this.part = post ? 1 : k; return this._outer;
  }
  /** Draw into the lower left part of the canvas and show that part over the whole window. */
  crop(w, h) {
    const r = this.app.renderer, s = r.domElement.style, k = this.part; r.setViewport(0, 0, w * k, h * k); const t = k < 0.999 ? `scale(${(1 / k).toFixed(5)})` : '';
    if (s.transform !== t) { s.transformOrigin = '0 100%'; s.transform = t; }
  }
  target() { const e = this.app.mod.env; return e?.q?.post ? e.post?.scene || null : null; }
  /** Loading screen: build every program with the real target before the first frame. */
  async warm(onStep) {
    const app = this.app, env = app.mod.env, r = app.renderer;
    if (env?.q?.post && env.post && !env.post.scene) { const s = r.getDrawingBufferSize(app._ndc.clone()); env.post.resize(Math.max(2, s.x), Math.max(2, s.y)); }
    this.gate.on = true;
    const P = env?.q?.post && env.post; let post = null;
    if (P?.quad && P.scene && P.mips) post = this.gate.passes([{ mats: [P.bright, P.down, P.up, P.ssao && P.ao].filter(Boolean), scene: P.sc, camera: P.cam, mesh: P.quad, target: P.mips[0] }, { mats: [P.final], scene: P.sc, camera: P.cam, mesh: P.quad, target: null }]);
    this.warmed = await this.gate.warm(this.target(), onStep, 15000); await post;
    return this.warmed;
  }
  /** Before drawing. used = ms of this frame already spent. */
  frame(used) {
    if (this.jobs.size) { const top = this.calm() ? 9 : 1, p = this.jobs.first(); if (p <= top) { const ms = this.slice('jobs', 4, p === 0); if (ms > 0) { const t = performance.now(); this.jobs.run(ms, top); this.done('jobs', performance.now() - t); } } }
    this.gate?.update(this.target());
  }
  /** After drawing. */
  after(raw, cpu) {
    const app = this.app; if (!app.ready || document.hidden) return;
    this.quality.update(raw, cpu); this.raw = (this.raw || raw * 1000) * 0.95 + Math.min(raw, 0.2) * 50; this.rest = app.me?.moving || app.transport?.ride ? 0 : (this.rest || 0) + raw;
    if ((this.memT += raw) > 5) { this.memT = 0; this._memory(); }
    if (this.quality.ios && (this.trimT += raw) > 25) { this.trimT = 0; this._trimAll(); }
  }
  _trimAll() { for (const k in this.app.mod) this.app._safe(k, (x) => x.trim?.()); }
  _memory() {
    const m = performance.memory;
    const info = this.app.renderer?.info?.memory;
    const heapOver = Boolean(m && m.usedJSHeapSize > Math.min(m.jsHeapSizeLimit * 0.8, this.quality.mobile ? 420e6 : 1500e6));
    const texCap = this.quality.ios ? 45 : this.quality.mobile ? 65 : 140;
    const geoCap = this.quality.ios ? 260 : this.quality.mobile ? 420 : 1200;
    const glOver = Boolean(info && (info.textures > texCap || info.geometries > geoCap));
    if ((heapOver || glOver) && performance.now() - this.warned > 60000) {
      this.warned = performance.now();
      if (heapOver) console.warn(`[perf] память ${(m.usedJSHeapSize / 1e6) | 0} МБ, облегчаем`);
      else console.warn(`[perf] WebGL-ресурсы (tex=${info.textures}, geo=${info.geometries}), чистим кэш`);
      this._trimAll();
      this.quality.relieve();
    }
  }
  stats() { const g = this.gate; return { jobs: this.jobs.stats(), shaders: { built: g.built, waiting: g.busy, skipped: g.skipped, warm: this.warmed, parallel: g.parallel }, quality: { level: this.quality.level, dpr: this.quality.dpr, eco: this.quality.eco, crashed: this.quality.crashed, log: this.quality.log } }; }
}
