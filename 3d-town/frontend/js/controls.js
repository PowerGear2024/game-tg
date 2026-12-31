/** Raw input → intents. Keyboard, mouse, touch and the UI joystick; knows nothing about the world. */

const MOVE = { KeyW: [0, -1], ArrowUp: [0, -1], KeyS: [0, 1], ArrowDown: [0, 1], KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0] };
const typing = () => { const e = document.activeElement; return Boolean(e && (e.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName))); };

export class Controls {
  /**
   * h: { tap(x,y,touch), hover(x,y), orbit(dyaw,dpitch), fling(vyaw,vpitch), pan(dx,dy), flingPan(vx,vy), zoom(factor), twist(rad),
   *      interact(), jump(), camera(), escape(), level(±1), gesture(), isFree() }
   */
  constructor(canvas, h) {
    this.canvas = canvas; this.h = h;
    this.keys = new Set();
    this.joy = { x: 0, y: 0 };
    this.enabled = true;
    this.ptr = new Map();
    this._off = [];
    canvas.style.touchAction = 'none';
    const on = (t, ev, fn, o) => { t.addEventListener(ev, fn, o); this._off.push(() => t.removeEventListener(ev, fn, o)); };

    on(window, 'keydown', (e) => this._key(e));
    on(window, 'keyup', (e) => { this.keys.delete(e.code); if (e.key === 'Meta') this.keys.clear(); });
    // Key-up never arrives after a focus loss, so forget held keys; auto-repeat re-adds a key that is really still down.
    on(window, 'blur', () => this.release());
    on(document, 'visibilitychange', () => { if (document.hidden) this.release(); });
    on(document, 'focusin', () => { if (typing()) this.keys.clear(); });

    on(canvas, 'pointerdown', (e) => this._down(e));
    on(window, 'pointermove', (e) => this._move(e));
    on(window, 'pointerup', (e) => this._up(e, false));
    on(window, 'pointercancel', (e) => this._up(e, true));
    on(canvas, 'contextmenu', (e) => e.preventDefault());
    on(canvas, 'wheel', (e) => {
      e.preventDefault();
      const px = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY;
      this.h.zoom(Math.exp(Math.max(-120, Math.min(120, px)) * (e.ctrlKey ? 0.008 : 0.0014)));
    }, { passive: false });
    for (const ev of ['gesturestart', 'gesturechange', 'dblclick']) on(canvas, ev, (e) => e.preventDefault());
  }

  dispose() { this._off.forEach((f) => f()); this._off = []; }
  release() { this.keys.clear(); this.joy.x = this.joy.y = 0; this.ptr.clear(); this.dragging = false; this.gestureOn = false; }
  setJoystick(x, y) { this.joy.x = Number.isFinite(x) ? x : 0; this.joy.y = Number.isFinite(y) ? y : 0; if (x || y) this.h.gesture?.(); }

  /** Screen-space direction, y down. Returns magnitude 0..1; run when Shift is held or the stick is pushed to the rim. */
  readMove(out) {
    let x = this.joy.x, y = this.joy.y;
    out.analog = Math.hypot(x, y) >= 0.12;
    if (this.enabled) for (const k in MOVE) if (this.keys.has(k)) { x += MOVE[k][0]; y += MOVE[k][1]; }
    const m = Math.hypot(x, y);
    out.mag = m < 0.12 ? 0 : Math.min(1, m);
    out.x = m ? x / m : 0; out.y = m ? y / m : 0;
    out.run = out.mag > 0 && (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || Math.hypot(this.joy.x, this.joy.y) > 0.9);
    return out;
  }

  _key(e) {
    if (typing() || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'Escape') { this.h.escape?.(); return; }
    if (!this.enabled) return;
    const c = e.code;
    if (MOVE[c] || c.startsWith('Shift')) { if (c.startsWith('Arrow')) e.preventDefault(); this.keys.add(c); this.h.gesture?.(); return; }
    const act = { KeyE: 'interact', Enter: 'interact', Space: 'jump', KeyF: 'camera' }[c];
    if (act) {
      // Enter must still press a focused button; Space must not.
      const btn = document.activeElement?.tagName === 'BUTTON';
      if (c === 'Enter' && btn) return;
      if (btn) document.activeElement.blur();
      e.preventDefault();
      if (!e.repeat) { this.h.gesture?.(); this.h[act]?.(); }
      return;
    }
    if (c === 'PageUp' || c === 'BracketRight') this.h.level?.(1);
    else if (c === 'PageDown' || c === 'BracketLeft') this.h.level?.(-1);
    else if (c === 'Equal' || c === 'NumpadAdd') this.h.zoom(0.88);
    else if (c === 'Minus' || c === 'NumpadSubtract') this.h.zoom(1.14);
    else return;
    e.preventDefault();
  }

  _down(e) {
    this.h.gesture?.();
    if (typing()) document.activeElement.blur();
    if (this.ptr.size >= 2) return;
    try { this.canvas.setPointerCapture(e.pointerId); } catch { /* synthetic events have no pointer to capture */ }
    this.ptr.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY });
    if (this.ptr.size === 1) {
      this.t0 = performance.now(); this.tapOk = e.button === 0; this.touch = e.pointerType === 'touch';
      this.button = e.button; this.lastT = this.t0; this.vx = this.vy = 0; this.dragging = false;
    } else { this.tapOk = false; this.dragging = true; this._pinch = null; }
  }

  _move(e) {
    const p = this.ptr.get(e.pointerId);
    if (!p) { if (!this.ptr.size && e.pointerType === 'mouse' && e.target === this.canvas) this.h.hover?.(e.clientX, e.clientY); return; }
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (this.ptr.size === 2) return this._two();
    if (!this.dragging) {
      if (Math.hypot(p.x - p.sx, p.y - p.sy) < (this.touch ? 10 : 5)) return;
      this.dragging = true; this.tapOk = false;
    }
    const now = performance.now(), dt = Math.max(0.004, (now - this.lastT) / 1000), k = Math.min(1, dt * 18);
    this.lastT = now;
    this.vx += (dx / dt - this.vx) * k; this.vy += (dy / dt - this.vy) * k;
    this.panning = this.h.isFree?.() && this.button === 0;
    if (this.panning) this.h.pan(dx, dy);
    else { const s = this._sens(); this.h.orbit(dx * s, dy * s * 0.75); }
  }
  _sens() { return this.touch ? 0.0072 : 0.0055; }

  _two() {
    const [a, b] = [...this.ptr.values()];
    const d = Math.max(12, Math.hypot(a.x - b.x, a.y - b.y)), ang = Math.atan2(b.y - a.y, b.x - a.x), cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2, q = this._pinch;
    if (!q) { this._pinch = { d, ang, cx, cy }; return; }
    let da = ang - q.ang; if (da > Math.PI) da -= 2 * Math.PI; if (da < -Math.PI) da += 2 * Math.PI;
    this.h.zoom(q.d / d);
    this.h.twist?.(da);
    if (this.h.isFree?.()) this.h.pan(cx - q.cx, cy - q.cy);
    else this.h.orbit(0, (cy - q.cy) * 0.004);
    q.d = d; q.ang = ang; q.cx = cx; q.cy = cy;
  }

  _up(e, cancelled) {
    const p = this.ptr.get(e.pointerId);
    if (!p) return;
    const two = this.ptr.size === 2;
    this.ptr.delete(e.pointerId);
    if (cancelled) return;
    if (two) { this.lastT = performance.now(); this.vx = this.vy = 0; const r = this.ptr.values().next().value; if (r) { r.sx = r.x; r.sy = r.y; } return; }
    const now = performance.now();
    if (this.tapOk && !this.dragging) { if (now - this.t0 < 500) this.h.tap(e.clientX, e.clientY, this.touch); return; }
    if (this.dragging && now - this.lastT < 60) {
      if (this.panning) this.h.flingPan?.(this.vx, this.vy);
      else { const s = this._sens(); this.h.fling?.(this.vx * s, this.vy * s * 0.75); }
    }
  }
}
