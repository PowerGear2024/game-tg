/**
 * Lightweight Web Audio API sound effects synthesizer.
 * Zero external audio assets needed; unlocks cleanly on first user gesture.
 */

export class TownAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.stepTimer = 0;
  }

  unlock() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  setMuted(flag) {
    this.muted = Boolean(flag);
  }

  toggleMute() {
    this.muted = !this.muted;
    return this.muted;
  }

  _ready() {
    return !this.muted && this.ctx && this.ctx.state === 'running';
  }

  _tone(freq, dur = 0.12, type = 'sine', gain = 0.08, slideTo = null) {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, slideTo), now + dur);
    }
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(gain, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(g);
    g.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  _noise(dur = 0.25, gain = 0.05, filterFreq = 1200) {
    if (!this._ready()) return;
    const sampleRate = this.ctx.sampleRate;
    const length = Math.max(1, Math.floor(sampleRate * dur));
    const buf = this.ctx.createBuffer(1, length, sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / length);
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = filterFreq;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    src.connect(filter);
    filter.connect(g);
    g.connect(this.ctx.destination);
    src.start();
  }

  click() {
    this._tone(520, 0.06, 'triangle', 0.05, 680);
  }

  chat() {
    this._tone(587, 0.09, 'sine', 0.06, 784);
  }

  emote() {
    this._tone(440, 0.08, 'sine', 0.06, 660);
    setTimeout(() => this._tone(660, 0.1, 'sine', 0.05, 880), 65);
  }

  door() {
    this._tone(160, 0.22, 'sawtooth', 0.04, 110);
    this._noise(0.18, 0.03, 520);
  }

  sit() {
    this._tone(210, 0.12, 'triangle', 0.05, 165);
  }

  cook() {
    this._noise(0.65, 0.07, 2600);
    this._tone(420, 0.14, 'triangle', 0.05, 630);
    setTimeout(() => this._tone(660, 0.18, 'sine', 0.05, 880), 220);
  }

  fireplace(isOn) {
    this._noise(0.28, isOn ? 0.06 : 0.03, isOn ? 900 : 400);
    this._tone(isOn ? 320 : 220, 0.14, 'sine', 0.04, isOn ? 500 : 140);
  }

  step(indoor = false) {
    this._noise(0.05, indoor ? 0.025 : 0.018, indoor ? 620 : 1100);
  }

  updateSteps(dt, moving, running, indoor) {
    if (!moving) {
      this.stepTimer = 0.08;
      return;
    }
    this.stepTimer -= dt;
    if (this.stepTimer <= 0) {
      this.step(indoor);
      this.stepTimer = running ? 0.27 : 0.39;
    }
  }
}
