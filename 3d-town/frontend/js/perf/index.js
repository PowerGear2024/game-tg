/** Performance core (docs/PERF.md): shader gate, shared job queue, automatic quality, memory guard, graphics loss, background pause. */
import { ShaderGate } from './shaders.js';
import { Jobs } from './jobs.js';
import { QualityManager } from './quality.js';

const LOST = 'town3d_lost';

export class Perf {
  constructor(app) {
    this.app = app; this.jobs = new Jobs(); this.quality = new QualityManager(app); this.gate = null; this.memT = 0; this.warned = 0;
  }
  /** Renderer exists: no needless canvas reallocations, no waiting for shaders, recovery after a lost context. */
  attach(renderer, scene, camera, canvas) {
    const app = this.app, sp = renderer.setPixelRatio.bind(renderer), ss = renderer.setSize.bind(renderer);
    let W = 0, H = 0; // sp() calls renderer.setSize() itself
    renderer.setPixelRatio = (v) => { if (v && v !== renderer.getPixelRatio()) { W = 0; sp(v); } };
    renderer.setSize = (w, h, style) => { if (w !== W || h !== H) { W = w; H = h; ss(w, h, style); } };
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
    if (this.jobs.size) this.jobs.run(used > 12 ? 1 : used > 7 ? 2 : 4);
    this.gate?.update(this.target());
  }
  /** After drawing. */
  after(raw, cpu) {
    const app = this.app; if (!app.ready || document.hidden) return;
    this.quality.update(raw, cpu);
    if ((this.memT += raw) > 5) { this.memT = 0; this._memory(); }
  }
  _memory() {
    const m = performance.memory; if (!m) return;
    const used = m.usedJSHeapSize, limit = Math.min(m.jsHeapSizeLimit * 0.8, this.quality.mobile ? 420e6 : 1500e6);
    if (used > limit && performance.now() - this.warned > 60000) { this.warned = performance.now(); console.warn(`[perf] память ${(used / 1e6) | 0} МБ, облегчаем`); for (const k in this.app.mod) this.app._safe(k, (x) => x.trim?.()); this.quality.relieve(); }
  }
  stats() { const g = this.gate; return { jobs: this.jobs.stats(), shaders: { built: g.built, waiting: g.busy, skipped: g.skipped, warm: this.warmed, parallel: g.parallel }, quality: { level: this.quality.level, dpr: this.quality.dpr, eco: this.quality.eco, crashed: this.quality.crashed, log: this.quality.log } }; }
}
