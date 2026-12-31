/** Procedural WebAudio: ambience beds (wind, rain, water, fire, birds, crickets), footsteps and small positional effects. */
import { clamp, damp } from './lib/shared.js';

const STORE = 'town3d_muted';
const rnd = (a, b) => a + Math.random() * (b - a);

function segDist2(px, pz, a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1], l = dx * dx + dz * dz || 1e-6;
  const t = clamp(((px - a[0]) * dx + (pz - a[1]) * dz) / l, 0, 1);
  return (px - a[0] - dx * t) ** 2 + (pz - a[1] - dz * t) ** 2;
}

export class TownAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    try { this.muted = localStorage.getItem(STORE) === '1'; } catch { /* private mode */ }
    this.lx = 0; this.lz = 0; this.yaw = 0;       // listener
    this.env = { night: 0, rain: 0, snow: 0, wind: 0.3, indoor: 0, water: 0, fire: 0, winter: 0 };
    this.waters = []; this.fires = [];
    this._scan = 0; this._bird = 2; this._cricket = 1; this._crackle = 0; this._drip = 0; this._step = 0;
    this._last = new Map();
  }

  setWorld(world) {
    this.waters = (world.water?.bodies || []).map((b) => b.poly).filter((p) => p?.length > 2);
    this.springs = (world.props || []).filter((p) => /^fountain/.test(p.kind)).map((p) => [p.x, p.z])
      .concat((world.water?.falls || []).map((f) => [f.x, f.z]));
    this.fires = (world.props || []).filter((p) => p.kind === 'campfire').map((p) => ({ x: p.x, z: p.z }));
  }

  /** Must be called from a user gesture. */
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try { this.ctx = new AC({ latencyHint: 'playback' }); } catch { return; }
      this._build();
    }
    if (this.ctx.state !== 'running') this.ctx.resume?.().catch(() => {});
  }

  _build() {
    const c = this.ctx;
    this.master = c.createGain();
    this.master.gain.value = this.muted ? 0 : 0.7;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -18; comp.ratio.value = 4;
    this.master.connect(comp).connect(c.destination);
    this.amb = c.createGain(); this.amb.connect(this.master);
    this.muffle = c.createBiquadFilter(); this.muffle.type = 'lowpass'; this.muffle.frequency.value = 16000; // walls dampen the street
    this.muffle.connect(this.amb);
    this.sfx = c.createGain(); this.sfx.gain.value = 1.9; this.sfx.connect(this.master);
    // Brown-ish and white noise, looped with a crossfade so there is no audible seam.
    const mk = (brown) => {
      const n = c.sampleRate * 4, f = c.sampleRate / 2, raw = new Float32Array(n + f);
      let y = 0;
      for (let i = 0; i < raw.length; i++) { const w = Math.random() * 2 - 1; if (brown) { y = (y + 0.03 * w) / 1.03; raw[i] = y * 3; } else raw[i] = w * 0.6; }
      const b = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = i < f ? raw[i] * (i / f) + raw[n + i] * (1 - i / f) : raw[i];
      return b;
    };
    this.white = mk(false); this.brown = mk(true);
    this.beds = {
      wind: this._bed(this.brown, 'lowpass', 420, 0.6, 0.11, 160),
      rain: this._bed(this.white, 'bandpass', 2600, 0.35, 0, 0),
      rainLow: this._bed(this.brown, 'lowpass', 700, 0.4, 0, 0),
      water: this._bed(this.white, 'bandpass', 900, 0.7, 0.35, 260),
      fire: this._bed(this.brown, 'lowpass', 260, 0.7, 0, 0),
    };
  }

  _bed(buf, type, freq, q, lfoHz, lfoDepth) {
    const c = this.ctx, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = buf; s.loop = true; s.playbackRate.value = rnd(0.92, 1.05);
    f.type = type; f.frequency.value = freq; f.Q.value = q; g.gain.value = 0;
    s.connect(f).connect(g).connect(this.muffle);
    if (lfoHz) { const l = c.createOscillator(), a = c.createGain(); l.frequency.value = lfoHz; a.gain.value = lfoDepth; l.connect(a).connect(f.frequency); l.start(); }
    s.start(0, rnd(0, 3));
    return { g, v: 0 };
  }

  setMuted(m) {
    this.muted = Boolean(m);
    try { localStorage.setItem(STORE, this.muted ? '1' : '0'); } catch { /* private mode */ }
    if (this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.7, this.ctx.currentTime, 0.08);
    return this.muted;
  }
  toggleMute() { return this.setMuted(!this.muted); }
  suspend(hidden) { if (this.ctx) (hidden ? this.ctx.suspend() : this.ctx.resume()).catch?.(() => {}); }
  get ok() { return !this.muted && this.ctx && this.ctx.state === 'running'; }

  // ---- primitives ----
  _out(pos, vol, bus) {
    const c = this.ctx, g = c.createGain();
    let v = vol, pan = 0;
    if (pos) {
      const dx = pos.x - this.lx, dz = pos.z - this.lz, d = Math.hypot(dx, dz);
      v *= clamp(1.25 / (1 + d * 0.28) - 0.12, 0, 1);
      pan = d > 0.6 ? clamp((dx * Math.cos(this.yaw) - dz * Math.sin(this.yaw)) / Math.max(4, d), -0.8, 0.8) : 0;
    }
    if (v < 0.002) return null;
    g.gain.value = v;
    if (c.createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = pan; g.connect(p).connect(bus || this.sfx); } else g.connect(bus || this.sfx);
    return g;
  }
  _tone(out, f, dur, { type = 'sine', gain = 1, to = null, at = 0, attack = 0.008 } = {}) {
    const c = this.ctx, t = c.currentTime + at, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t);
    if (to) o.frequency.exponentialRampToValueAtTime(Math.max(30, to), t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(gain, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(out); o.start(t); o.stop(t + dur + 0.03);
  }
  _noise(out, dur, { type = 'bandpass', f = 1000, q = 0.8, gain = 1, to = null, at = 0, attack = 0.004, brown = false } = {}) {
    const c = this.ctx, t = c.currentTime + at, s = c.createBufferSource(), fl = c.createBiquadFilter(), g = c.createGain();
    s.buffer = brown ? this.brown : this.white; fl.type = type; fl.Q.value = q; fl.frequency.setValueAtTime(f, t);
    if (to) fl.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(gain, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(fl).connect(g).connect(out); s.start(t, rnd(0, 3.2)); s.stop(t + dur + 0.03);
  }

  /** One-shot effect. pos (optional, {x,z}) makes it positional. */
  play(kind, pos = null) {
    if (!this.ok) return;
    const now = this.ctx.currentTime;
    if (now - (this._last.get(kind) ?? -1) < 0.05) return;
    this._last.set(kind, now);
    const fx = FX[kind];
    if (!fx) return;
    const out = this._out(pos, fx[0]);
    if (out) fx[1](this, out);
  }

  click() { this.play('click'); }

  /** Footsteps. surface: grass gravel stone wood tile carpet snow water */
  step(surface = 'grass', running = false, pos = null) {
    if (!this.ok) return;
    const out = this._out(pos, (running ? 0.2 : 0.14) * rnd(0.8, 1.1));
    if (!out) return;
    const s = STEP[surface] || STEP.grass;
    this._noise(out, s.d, { type: s.t, f: s.f * rnd(0.85, 1.15), q: s.q, gain: s.g, attack: 0.006, brown: s.b });
    if (s.thud) this._tone(out, s.thud * rnd(0.92, 1.08), 0.07, { gain: 0.5, to: s.thud * 0.6 });
  }

  /** Called with the local player's gait. */
  updateSteps(dt, moving, running, surface) {
    if (!moving) { this._step = 0.12; return; }
    this._step -= dt;
    if (this._step <= 0) { this.step(surface, running); this._step = running ? 0.28 : 0.42; }
  }

  // ---- ambience ----
  /** e: { x, z, yaw, night, weather:{kind,wind}, indoor:bool, winter, fire:{x,z}|null } */
  update(dt, e) {
    this.lx = e.x; this.lz = e.z; this.yaw = e.yaw;
    const v = this.env, k = e.weather?.kind;
    v.rain = damp(v.rain, k === 'rain' ? 0.7 : k === 'storm' ? 1 : 0, 0.8, dt);
    v.snow = damp(v.snow, k === 'snow' ? 1 : 0, 0.8, dt);
    v.wind = damp(v.wind, e.weather?.wind ?? 0.3, 0.6, dt);
    v.night = e.night || 0; v.winter = e.winter || 0;
    v.indoor = damp(v.indoor, e.indoor ? 1 : 0, 4, dt);
    if ((this._scan -= dt) <= 0) {
      this._scan = 0.3;
      let w = 1e9;
      for (const poly of this.waters) for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) w = Math.min(w, segDist2(e.x, e.z, poly[j], poly[i]));
      w = Math.sqrt(w);
      let near = clamp(1 - w / 16, 0, 1) * 0.55;
      for (const s of this.springs || []) near = Math.max(near, clamp(1 - Math.hypot(s[0] - e.x, s[1] - e.z) / 18, 0, 1));
      this._water = near * near * (1 - v.winter * 0.6);
      let f = 1e9;
      for (const s of this.fires) f = Math.min(f, Math.hypot(s.x - e.x, s.z - e.z));
      if (e.fire) f = Math.min(f, Math.hypot(e.fire.x - e.x, e.fire.z - e.z));
      this._fire = clamp(1 - f / 7, 0, 1);
    }
    v.water = damp(v.water, this._water || 0, 2, dt); v.fire = damp(v.fire, this._fire || 0, 2, dt);
    if (!this.ok) return;
    const out = 1 - v.indoor * 0.62, set = (bed, val) => { const b = this.beds[bed]; if (Math.abs(b.v - val) > 0.0015) { b.v = val; b.g.gain.setTargetAtTime(val, this.ctx.currentTime, 0.25); } };
    set('wind', (0.05 + v.wind * 0.3 + v.snow * 0.06) * out);
    set('rain', v.rain * 0.085 * out); set('rainLow', v.rain * 0.3 * out);
    set('water', v.water * 0.42 * out);
    set('fire', v.fire * 0.4);
    const cut = 16000 * (1 - v.indoor) ** 2 + 900;
    if (Math.abs(cut - (this._cut || 0)) > 60) { this._cut = cut; this.muffle.frequency.setTargetAtTime(cut, this.ctx.currentTime, 0.1); }

    if ((this._bird -= dt) <= 0) {
      this._bird = rnd(1.6, 6.5) * (1 + v.winter * 2);
      if (v.night < 0.35 && v.rain < 0.3) this._chirp();
    }
    if ((this._cricket -= dt) <= 0) {
      this._cricket = rnd(0.7, 1.6);
      if (v.night > 0.55 && v.rain < 0.2 && v.winter < 0.5 && v.snow < 0.2) this._cricketRun(v.night);
    }
    if (v.fire > 0.05 && (this._crackle -= dt) <= 0) {
      this._crackle = rnd(0.05, 0.4);
      const o = this._out(null, 0.16 * v.fire * Math.random());
      if (o) this._noise(o, rnd(0.015, 0.05), { type: 'highpass', f: rnd(1400, 4000), gain: 1, attack: 0.001 });
    }
    if (v.rain > 0.2 && (this._drip -= dt) <= 0) {
      this._drip = rnd(0.12, 0.5);
      const o = this._out(null, 0.022 * v.rain * out, this.muffle);
      if (o) { const f = rnd(900, 2200); this._tone(o, f, 0.05, { to: f * 1.4 }); }
    }
  }

  _somewhere(r) { const a = rnd(0, 6.28), d = rnd(r * 0.4, r); return { x: this.lx + Math.cos(a) * d, z: this.lz + Math.sin(a) * d }; }
  _chirp() {
    const o = this._out(this._somewhere(16), 0.11, this.muffle);
    if (!o) return;
    const base = rnd(2300, 4200), n = 2 + Math.floor(rnd(0, 5)), style = Math.floor(rnd(0, 3));
    for (let i = 0; i < n; i++) {
      const at = i * rnd(0.1, 0.17), f = base * (1 + (style === 1 ? i * 0.05 : style === 2 ? -i * 0.04 : rnd(-0.07, 0.07)));
      this._tone(o, f, rnd(0.06, 0.12), { at, to: f * (style ? 1.22 : 0.82), gain: rnd(0.5, 1), attack: 0.012 });
    }
  }
  _cricketRun(level) {
    const o = this._out(this._somewhere(12), 0.045 * level, this.muffle);
    if (!o) return;
    const f = rnd(3900, 4700), n = 3 + Math.floor(rnd(0, 4));
    for (let i = 0; i < n; i++) this._tone(o, f, 0.035, { at: i * 0.055, type: 'triangle', attack: 0.006 });
  }
}

const STEP = {
  grass: { t: 'bandpass', f: 900, q: 0.5, g: 0.8, d: 0.09 },
  gravel: { t: 'bandpass', f: 2300, q: 0.6, g: 0.9, d: 0.11 },
  stone: { t: 'bandpass', f: 1500, q: 1.2, g: 0.6, d: 0.05, thud: 170 },
  wood: { t: 'lowpass', f: 700, q: 0.8, g: 0.7, d: 0.07, thud: 125 },
  tile: { t: 'bandpass', f: 2100, q: 1.4, g: 0.45, d: 0.04, thud: 210 },
  carpet: { t: 'lowpass', f: 420, q: 0.5, g: 0.8, d: 0.08, b: true },
  snow: { t: 'bandpass', f: 1700, q: 0.4, g: 0.75, d: 0.15 },
  water: { t: 'bandpass', f: 1100, q: 0.6, g: 1, d: 0.16 },
};

const FX = {
  firework_launch: [0.1, (a, o) => a._tone(o, 500, 1.1, { to: 1900, gain: 0.35 })],
  firework_burst: [0.4, (a, o) => a._noise(o, 1.4, { type: 'lowpass', f: 420, to: 70, brown: true })],
  firework_crackle: [0.12, (a, o) => [0, 0.1, 0.17, 0.3, 0.38].forEach((at) => a._noise(o, 0.04, { f: 3200, at }))],
  countdown: [0.15, (a, o) => a._tone(o, 880, 0.18)],
  click: [0.1, (a, o) => a._tone(o, 620, 0.06, { type: 'triangle', to: 780 })],
  open: [0.09, (a, o) => { a._tone(o, 440, 0.09, { to: 590 }); a._tone(o, 660, 0.12, { at: 0.06, to: 740 }); }],
  chat: [0.1, (a, o) => { a._tone(o, 660, 0.09); a._tone(o, 880, 0.14, { at: 0.07 }); }],
  emote: [0.1, (a, o) => { a._tone(o, 520, 0.09, { to: 700 }); a._tone(o, 780, 0.12, { at: 0.08, to: 940 }); }],
  error: [0.09, (a, o) => a._tone(o, 240, 0.18, { type: 'triangle', to: 170 })],
  coin: [0.1, (a, o) => { a._tone(o, 1180, 0.09, { type: 'triangle' }); a._tone(o, 1580, 0.25, { at: 0.07, type: 'triangle' }); }],
  success: [0.12, (a, o) => [523, 659, 784, 1047].forEach((f, i) => a._tone(o, f, 0.28, { at: i * 0.09, type: 'triangle', attack: 0.015 }))],
  death: [0.14, (a, o) => [392, 330, 262, 196].forEach((f, i) => a._tone(o, f, 0.9, { at: i * 0.32, attack: 0.05 }))],
  door_open: [0.34, (a, o) => {
    a._noise(o, 0.04, { f: 1900, gain: 0.6, q: 2 });
    a._tone(o, 145, 0.32, { type: 'sawtooth', gain: 0.07, to: 205, at: 0.05, attack: 0.08 });
    a._noise(o, 0.3, { type: 'lowpass', f: 500, gain: 0.3, at: 0.04, attack: 0.1 });
  }],
  door_close: [0.4, (a, o) => {
    a._noise(o, 0.25, { type: 'lowpass', f: 420, gain: 0.2, attack: 0.12 });
    a._tone(o, 96, 0.16, { gain: 0.9, to: 58, at: 0.36 }); a._noise(o, 0.05, { f: 1500, gain: 0.5, at: 0.38, q: 1.5 });
  }],
  knock: [0.4, (a, o) => [0, 0.17, 0.34].forEach((at) => { a._tone(o, 185, 0.07, { gain: 0.8, to: 120, at }); a._noise(o, 0.03, { f: 1200, gain: 0.4, at }); })],
  sit: [0.22, (a, o) => a._noise(o, 0.16, { type: 'lowpass', f: 480, attack: 0.03, brown: true })],
  switch: [0.2, (a, o) => a._noise(o, 0.02, { f: 2600, q: 3 })],
  water: [0.2, (a, o) => a._noise(o, 1.1, { f: 1500, to: 900, attack: 0.15, gain: 0.7 })],
  drink: [0.16, (a, o) => [0, 0.28, 0.56].forEach((at) => a._tone(o, 210, 0.11, { to: 330, at }))],
  eat: [0.2, (a, o) => [0, 0.24, 0.5].forEach((at) => a._noise(o, 0.07, { f: 1700, q: 1.2, at }))],
  cook: [0.16, (a, o) => a._noise(o, 1.6, { type: 'highpass', f: 3200, attack: 0.2, gain: 0.6 })],
  fridge: [0.26, (a, o) => { a._noise(o, 0.06, { type: 'lowpass', f: 600 }); a._tone(o, 90, 0.5, { gain: 0.25, attack: 0.1 }); }],
  jump: [0.1, (a, o) => a._tone(o, 260, 0.13, { to: 420 })],
  land: [0.18, (a, o) => a._noise(o, 0.09, { type: 'lowpass', f: 380 })],
  bark: [0.28, (a, o) => [0, 0.2].forEach((at) => { a._tone(o, 420, 0.1, { type: 'sawtooth', gain: 0.4, to: 230, at }); a._noise(o, 0.08, { f: 900, gain: 0.5, at }); })],
  meow: [0.16, (a, o) => { a._tone(o, 640, 0.42, { type: 'triangle', to: 480, attack: 0.09 }); a._tone(o, 1280, 0.36, { gain: 0.25, to: 960, attack: 0.09 }); }],
  parrot: [0.12, (a, o) => [0, 0.16, 0.3].forEach((at, i) => a._tone(o, 1700 + i * 260, 0.1, { type: 'triangle', to: 1300, at }))],
  quack: [0.14, (a, o) => [0, 0.19].forEach((at) => { a._tone(o, 330, 0.12, { type: 'sawtooth', gain: 0.35, to: 260, at }); a._noise(o, 0.1, { f: 1300, q: 3, gain: 0.5, at }); })],
  cluck: [0.12, (a, o) => [0, 0.13, 0.24].forEach((at) => a._tone(o, 620, 0.06, { type: 'triangle', to: 430, at }))],
  moo: [0.16, (a, o) => a._tone(o, 150, 1.1, { type: 'sawtooth', gain: 0.4, to: 115, attack: 0.25 })],
  flap: [0.12, (a, o) => [0, 0.09, 0.18, 0.27].forEach((at) => a._noise(o, 0.05, { type: 'lowpass', f: 700, at }))],
  splash: [0.2, (a, o) => a._noise(o, 0.4, { f: 1200, to: 600, attack: 0.02 })],
  hammer: [0.24, (a, o) => { a._tone(o, 820, 0.09, { type: 'triangle', to: 640 }); a._noise(o, 0.03, { f: 2600, gain: 0.6 }); }],
  thunder: [0.5, (a, o) => a._noise(o, 2.8, { type: 'lowpass', f: 260, to: 70, attack: 0.12, brown: true })],
};
