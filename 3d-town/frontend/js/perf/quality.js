/**
 * Picks how much is drawn from measured frame times. A ladder of small steps: fewer pixels → fewer shadow updates and simpler people → a lower level.
 * Each step down needs a slow measurement, each step up a long calm one; a step up that failed is not tried again soon.
 */
const QKEY = 'town3d_quality', SEEN = 'town3d_perf', BOOT = 'town3d_boot';
const LEVELS = ['low', 'medium', 'high'];
const PHONE = 0.75; // pixel ratio of the picture on phones in «auto»; names, buttons and texts are not part of it and stay sharp
const ECO = [ // extra savings inside a level: k = distance of detailed people, shadow = redraw the shadow map every n-th frame more
  { k: 1, shadow: 0 }, { k: 0.75, shadow: 1 }, { k: 0.55, shadow: 2 },
];
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* private mode */ } } };

export class QualityManager {
  constructor(app) {
    this.app = app;
    const nav = navigator, ua = nav.userAgent || '';
    this.ios = /iPhone|iPad|iPod/i.test(ua) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1); // its web view is closed by the system when it takes too much memory
    this.mobile = this.ios || /Android|Mobile/i.test(ua) || (nav.maxTouchPoints > 1 && Math.min(screen.width, screen.height) < 900);
    const url = new URLSearchParams(location.search).get('q'), saved = store.get(QKEY);
    this.setting = LEVELS.includes(url) ? url : LEVELS.includes(saved) ? saved : 'auto';
    this.eco = 0; this.fps = 60; this.frame = 16; this.cpu = 0; this.hold = 4; this.t = 0; this.n = 0; this.slow = 0; this.calm = 0; this.wait = 8; this.dead = 0; this.lastUp = null; this.huge = 0; this.age = 0; this.bad = 0;
    this.dts = new Float32Array(256); this.log = [];
    this._best = this._guess(); this.level = this.setting === 'auto' ? this._best : this.setting;
    this.dpr = Math.min(this.cap(), this.mobile ? 1.5 : 1.75);
    if (this.setting === 'auto') this._remembered();
    // The last start never got as far as a calm minute (killed by the phone for memory, or hung): begin as light as possible.
    this.crashed = store.get(BOOT) === '1'; store.set(BOOT, '1');
    if (this.crashed && this.setting === 'auto' && this.mobile) { this.level = 'low'; this.dpr = Math.min(this.cap(), 1); }
    addEventListener('pagehide', () => { store.set(BOOT, null); this._remember(); });
  }
  _guess() {
    const nav = navigator, cores = nav.hardwareConcurrency || 4, mem = nav.deviceMemory || (this.mobile ? 3 : 8);
    let gpu = '';
    try { const gl = document.createElement('canvas').getContext('webgl2'), x = gl.getExtension('WEBGL_debug_renderer_info'); gpu = String(gl.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : gl.RENDERER)); gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch { /* unknown GPU */ }
    this.gpu = gpu;
    if (/SwiftShader|llvmpipe|Basic Render/i.test(gpu)) return 'low';
    // Phones always play on the low level: medium takes three times the texture memory and nearly double the time of a frame. Who wants more chooses it in the settings.
    if (this.mobile) return 'low';
    if (/Intel.*(HD|UHD|Iris)|Radeon\(TM\) (Vega|Graphics)|Microsoft Basic/i.test(gpu) || cores <= 4 || mem < 4) return 'medium';
    return 'high';
  }
  _remembered() {
    try { const m = JSON.parse(store.get(SEEN) || 'null'); if (m && m.gpu === this.gpu && LEVELS.includes(m.level)) { this.level = this.mobile ? 'low' : m.level; this.eco = Math.min(ECO.length - 1, m.eco | 0); this.dpr = Math.min(this.cap(), Math.max(this.floor(), +m.dpr || 1)); } } catch { /* broken entry */ }
  }
  _remember() { if (this.setting === 'auto' && this.app.ready) store.set(SEEN, JSON.stringify({ gpu: this.gpu, level: this.level, eco: this.eco, dpr: +this.dpr.toFixed(2) })); }

  /** A phone that chooses by itself. */
  get phone() { return this.mobile && this.setting === 'auto'; }
  cap() { return this.phone ? Math.min(window.devicePixelRatio || 1, PHONE) : Math.min(window.devicePixelRatio || 1, { low: 1.1, medium: 1.5, high: 2 }[this.level]); }
  floor() { return this.phone ? this.cap() : { low: 0.7, medium: 0.8, high: 0.9 }[this.level] * Math.min(1.25, window.devicePixelRatio || 1); }
  set(setting) {
    this.setting = LEVELS.includes(setting) ? setting : 'auto'; store.set(QKEY, this.setting);
    this.dead = this.slow = this.calm = 0; this.wait = 8; this.eco = 0; this.lastUp = null;
    this.apply(this.setting === 'auto' ? this._guess() : this.setting);
  }
  apply(level) { this.level = level; this.dpr = Math.min(this.cap(), Math.max(this.floor(), this.dpr)); this.hold = 4; this.app.applyQuality(level); this.tune(); }
  /** Extra savings on top of the level, given to the modules that understand them. */
  tune() {
    const e = ECO[this.eco], m = this.app.mod;
    try {
      m.characters?.setQuality?.(this.level); if (m.characters?.d && e.k < 1) m.characters.d = m.characters.d.map((v) => v * e.k);
      const env = m.env; if (env?.mirror) env.mirror.eco = this.eco; if (env?.q?.every) { env.q0 = env.q0?.of === this.level ? env.q0 : { of: this.level, every: env.q.every }; if (e.shadow || env.q.every !== env.q0.every) env.q = { ...env.q, every: env.q0.every + e.shadow }; }
    } catch (x) { console.error('[perf] tune:', x); }
  }
  _px(v) { this.dpr = Math.min(this.cap(), Math.max(this.floor(), v)); this.app.resize(); this.hold = 2; }
  _note(what) { this.log.push(`${Math.round(performance.now() / 1000)}s ${what} (${this.frame.toFixed(0)} ms, js ${this.cpu.toFixed(0)})`); if (this.log.length > 40) this.log.shift(); }

  /** raw = seconds since the previous frame, cpu = ms of our own work in this frame */
  update(raw, cpu = 0) {
    if (raw > 0.4) { if (raw > 2 || ++this.huge < 4) { this.t = this.n = 0; if (raw > 2) this.huge = 0; return; } } else if (this.huge) this.huge = Math.max(0, this.huge - 0.1); // one long gap is a tab switch, several in a row are slowness
    this.age += raw; this.cpu += (cpu - this.cpu) * 0.04; this.t += raw; if (this.n < 256) this.dts[this.n++] = raw;
    const early = this.setting === 'auto' && this.level !== 'low' && this.age < 40; // the first seconds: a wrong guess is put right at once
    if (this.t < (early ? 1 : 1.5)) return;
    // Judge by the typical frame, not the mean: one hitch says nothing about the speed.
    const m = this.dts.subarray(0, this.n).sort()[Math.floor(this.n * 0.6)] || 0.016, span = this.t;
    this.frame = m * 1000; this.fps = 1 / m; this.t = this.n = 0;
    if (!this.steady && performance.now() > 60000) { this.steady = true; store.set(BOOT, null); }
    if (early && this.app.restLoaded && this.frame > 60) { if (++this.bad >= 2) { this.bad = 0; this.eco = 0; this.dpr = Math.min(this.dpr, 0.85 * Math.min(1.25, window.devicePixelRatio || 1)); this.apply('low'); this.wait = Math.max(this.wait, 40); this._note('сразу на лёгкий уровень'); return; } } else this.bad = 0;
    if ((this.hold -= span) > 0) return;
    const target = this.mobile ? 29 : 42, fast = this.mobile ? 48 : 56;
    if (this.fps < target) { this.calm = 0; if (++this.slow >= (this.fps < target * 0.6 ? 1 : 2)) { this.slow = 0; this._down(this.fps / target); } } else { this.slow = 0; if (this.fps > fast && this.cpu < 9) { this.calm += span; if (this.calm > this.wait) { this.calm = 0; this._up(); } } else this.calm = Math.max(0, this.calm - span); if (this.lastUp && performance.now() - this.lastUp.at > 20000) this.lastUp = null; }
  }
  _down(k) {
    if (this.lastUp) { this.wait = Math.min(600, this.wait * 3); const u = this.lastUp; this.lastUp = null; this._note(`вернули: ${u.what}`); u.undo(); return; }
    const js = this.cpu > this.frame * 0.6, auto = this.setting === 'auto'; // our own code is the slow part: fewer pixels would change nothing
    if (!js && this.dpr > this.floor() + 0.02 && this.dead < 2) {
      this.dead = this.prev && this.fps < this.prev * 1.05 ? this.dead + 1 : 0; this.prev = this.fps;
      this._px(this.dpr * (k < 0.7 ? 0.78 : 0.88)); this._note(`пиксели ${this.dpr.toFixed(2)}`); return;
    }
    this.prev = 0; this.dead = 0;
    if (this.eco < ECO.length - 1) { this.eco++; this.tune(); this.hold = 2; this._note(`экономия ${this.eco}`); return; }
    if (auto && this.level !== 'low') { this.eco = 0; const l = LEVELS[LEVELS.indexOf(this.level) - 1]; this.apply(l); this.hold = 6; this._note(`уровень ${l}`); }
  }
  _up() {
    const at = performance.now(), dpr = this.dpr, eco = this.eco, level = this.level; let what = '';
    if (dpr < this.cap() - 0.02) { this._px(dpr * 1.12); what = `пиксели ${this.dpr.toFixed(2)}`; this.lastUp = { at, what, undo: () => this._px(dpr) }; }
    else if (eco > 0) { this.eco--; this.tune(); this.hold = 2; what = `экономия ${this.eco}`; this.lastUp = { at, what, undo: () => { this.eco = eco; this.tune(); this.hold = 2; } }; }
    else if (this.setting === 'auto' && level !== 'high' && level !== this._best && !this.mobile && this.wait < 200) { const l = LEVELS[LEVELS.indexOf(level) + 1]; this.wait = Math.max(this.wait, 40); this.apply(l); this.hold = 6; what = `уровень ${l}`; this.lastUp = { at: at + 15000, what, undo: () => this.apply(level) }; }
    if (what) this._note(what);
  }
  /** Memory is short: shrink for the rest of this visit. */
  relieve() { this.wait = 600; this.lastUp = null; if (this.eco < ECO.length - 1) { this.eco = ECO.length - 1; this.tune(); } if (this.dpr > this.floor() + 0.05) this._px(this.floor()); else if (this.level !== 'low' && this.setting === 'auto') this.apply(LEVELS[LEVELS.indexOf(this.level) - 1]); this._note('мало памяти'); }
}
