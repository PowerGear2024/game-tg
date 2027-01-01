/** Hum of the motors, the bell, the doors; only the nearest car. Owner: TRANSPORT. */
export class Sound {
  constructor(T) { this.T = T; this.n = null; this.was = new Map(); }
  bell(c) { const a = this.T.app.audio; if (!a.ok || !c) return; const o = a._out(c, 0.5); if (!o) return; for (let i = 0; i < 2; i++) for (const [f, g] of [[1760, 0.5], [2637, 0.25], [3520, 0.12]]) a._tone(o, f, 0.7, { at: i * 0.22, gain: g, attack: 0.002 }); }
  _start(a) {
    const c = a.ctx, g = c.createGain(), lp = c.createBiquadFilter(); g.gain.value = 0; lp.type = 'lowpass'; lp.frequency.value = 500; lp.connect(g).connect(a.muffle || a.sfx); const mk = (type, v) => { const o = c.createOscillator(), q = c.createGain(); o.type = type; q.gain.value = v; o.connect(q).connect(lp); o.start(); return o; };
    const r = c.createBufferSource(), rg = c.createGain(); r.buffer = a.brown; r.loop = true; rg.gain.value = 0.9; r.connect(rg).connect(lp); r.start(); this.n = { g, lp, a: mk('sawtooth', 0.16), b: mk('triangle', 0.3) };
  }
  update() {
    const { app, cars, ride } = this.T, a = app.audio; if (!a.ok) return; let best = null, d = 60; for (const c of this.T.below ? this.T.metro.list || [] : cars) { const q = Math.hypot(c.x - app.rig.focus.x, c.z - app.rig.focus.z); if (q < d) { d = q; best = c; } const s = Boolean(c.side), w = this.was.get(c); if (w !== undefined && w !== s && q < 30) { const o = a._out(c, 0.22); if (o) { a._noise(o, 0.5, { f: 900, to: s ? 1600 : 500, q: 0.6, gain: 0.6, attack: 0.05 }); if (!s) a._tone(o, 1200, 0.12, { gain: 0.4 }); } } this.was.set(c, s); }
    if (!this.n) { if (!best) return; this._start(a); } const n = this.n, t = a.ctx.currentTime, v = best ? best.v : 0, near = best ? (ride?.car === best ? 0.5 : Math.max(0, 1 - d / 60) ** 2 * 0.7) : 0, f = 46 + v * 15;
    n.g.gain.setTargetAtTime(near * (0.02 + Math.min(1, v / 9) * 0.22), t, 0.12); n.a.frequency.setTargetAtTime(f, t, 0.08); n.b.frequency.setTargetAtTime(f * 2.02, t, 0.08); n.lp.frequency.setTargetAtTime(260 + v * 70, t, 0.1);
  }
}
