/**
 * HUD layout without breakpoints. Groups are measured, then placed one by one by priority into the space that is really free:
 * each has a few preferred spots and smaller variants, the least important give way. Runs only when a size or a text width changes.
 */
import { clamp } from './dom.js';

const hit = (a, b, g) => a.x < b.x + b.w + g && b.x < a.x + a.w + g && a.y < b.y + b.h + g && b.y < a.y + a.h + g;

export class Layout {
  constructor(ui) {
    this.ui = ui; this.docks = []; const H = ui.hud, c = ui.chatUI;
    this.request = this.request.bind(this);
    this.ro = new ResizeObserver(this.request);
    for (const e of [ui.el, H.me, H.sky, H.placePill, H.corner, H.miniBtn, H.tools, H.vitBar, H.track, H.acts, H.prompt, c.last]) this.ro.observe(e);
    this.dock(H.off, { want: 460, min: 170, prio: 0 }); this.dock(H.toasts, { want: 420, min: 190, prio: 3 });
    addEventListener('town:viewport', this.request); addEventListener('resize', this.request); addEventListener('orientationchange', this.request);
    window.visualViewport?.addEventListener('resize', this.request); window.visualViewport?.addEventListener('scroll', this.request);
    document.fonts?.ready?.then(this.request);
    this.run();
  }
  request() { if (!this._r) this._r = requestAnimationFrame(() => { this._r = 0; this.run(); }); }
  /** Banners, toasts and other visitors: they get the best free lane, and cover nothing. Lower prio goes first. */
  dock(el, o = {}) { if (!this.docks.some((d) => d.el === el)) { this.docks.push({ el, want: 420, min: 200, prio: 2, ...o }); this.docks.sort((a, b) => a.prio - b.prio); this.ro.observe(el); } this.request(); return () => this.undock(el); }
  undock(el) { this.docks = this.docks.filter((d) => d.el !== el); this.ro.unobserve(el); this.request(); }

  /** The part of the screen that is really visible: an iPhone keyboard covers the page without resizing it. */
  _viewport() {
    const vv = window.visualViewport, s = this.ui.el.style; if (!vv || vv.scale > 1.02) return;
    const lost = innerHeight - vv.height, on = lost > 90; if (on !== this._kb || on) { this._kb = on; s.top = on ? `${Math.round(vv.offsetTop)}px` : ''; s.height = on ? `${Math.round(vv.height)}px` : ''; }
  }

  run() {
    const ui = this.ui, H = ui.hud, C = ui.chatUI, root = ui.el, hud = H.el; this._viewport();
    const W = root.clientWidth, Hh = root.clientHeight; if (!W || !Hh) return;
    const cs = getComputedStyle(hud), pad = (k) => parseFloat(cs[k]) || 0, m = clamp(Math.min(W, Hh) * 0.026, 8, 16), g = this.g = W < 420 || Hh < 420 ? 7 : 9;
    const B = this.B = { l: pad('paddingLeft') + m, t: pad('paddingTop') + m, r: W - pad('paddingRight') - m, b: Hh - pad('paddingBottom') - m }, w = B.r - B.l, hh = B.b - B.t, touch = !ui.fine, P = this.P = [];
    const small = ui.small(), lean = small && touch, fold = small && !lean && H.well === true && !H.vitBar.hidden; hud.classList.toggle('lean', lean); H.placePill.hidden = !H.place.textContent || (small && !H.placeNew); H.vitBar.classList.toggle('fold', fold);
    const V = (k, v) => { if (this['$' + k] !== v) { this['$' + k] = v; hud.style.setProperty('--' + k, `${v}px`); } };
    const mini = Math.round(clamp(Math.min(w * 0.25, hh * 0.18), 72, 132)), act = Math.round(clamp(Math.min(w * 0.21, hh * 0.24), 62, 80)), act2 = Math.round(clamp(act * 0.68, 46, 56));
    V('mini', mini); V('joy', Math.round(clamp(Math.min(w * 0.33, hh * 0.36), 96, 126))); V('act', act); V('act2', act2);
    const typing = touch && document.body.classList.contains('typing');
    const set = (el, r) => { const s = el.style, x = `${Math.round(r.x)}px`, y = `${Math.round(r.y)}px`; if (s.left !== x) s.left = x; if (s.top !== y) s.top = y; };
    const size = (el) => ({ w: Math.ceil(el.offsetWidth), h: Math.ceil(el.offsetHeight) });
    const fits = (r, gap = g) => r.x >= B.l - 0.5 && r.y >= B.t - 0.5 && r.x + r.w <= B.r + 0.5 && r.y + r.h <= B.b + 0.5 && !P.some((q) => hit(r, q, gap - 1));
    const put = (el, r, key) => { if (el) { set(el, r); el.classList.remove('off'); } P.push({ ...r, el, key }); return r; };
    /** first variant and first spot that is free; variants: [className or {maxWidth}], spots: (w,h) → [[x,y],…] */
    const place = (el, key, variants, spots, { scan } = {}) => {
      if (el.hidden) return null;
      for (const v of variants) {
        el.dataset.v = v.v || ''; el.style.maxWidth = v.max ? `${Math.floor(v.max)}px` : ''; if (v.max === 0) continue;
        const s = size(el); if (!s.w) return null; for (const [x, y] of spots(s.w, s.h)) { const r = { x, y, ...s }; if (fits(r)) return put(el, r, key); }
      }
      if (scan) { const s = size(el), r = this._scan(s.w, s.h, scan, fits); if (r) return put(el, r, key); }
      el.classList.add('off'); return null;
    };

    // 1. who I am and the corner buttons: always there, they share the first row
    H.corner.dataset.v = ''; H.me.classList.remove('off'); H.corner.classList.remove('off'); H.name.style.maxWidth = w >= 760 ? '180px' : '124px'; let me = size(H.me), cor = size(H.corner), over = me.w + cor.w + g - w;
    if (over > 0 && H.name.offsetWidth - over < 70) { H.corner.dataset.v = 'nocam'; cor = size(H.corner); over = me.w + cor.w + g - w; }
    if (over > 0) { H.name.style.maxWidth = `${Math.max(40, H.name.offsetWidth - over)}px`; me = size(H.me); if (me.w + cor.w + g > w) { H.corner.dataset.v = 'min'; cor = size(H.corner); } }
    const A = me.w ? put(H.me, { x: B.l, y: B.t, ...me }, 'me') : { x: B.l, y: B.t, w: 0, h: 0 }, K = put(H.corner, { x: B.r - cor.w, y: B.t, ...cor }, 'corner');
    // 2. the hands: joystick left, actions right
    let J = null, X = null;
    H.joy.classList.toggle('off', !touch);
    if (touch) { const s = size(H.joy); J = put(H.joy, { x: B.l, y: B.b - s.h, ...s }, 'joy'); }
    H.acts.classList.toggle('off', !touch);
    if (touch) { const tall = hh > act * 2 + 190; H.acts.dataset.v = tall ? '' : 'flat'; const s = size(H.acts); X = put(H.acts, { x: B.r - s.w, y: B.b - s.h, ...s }, 'acts'); }
    // 3. map
    const M = put(H.miniBtn, { x: B.r - mini, y: Math.max(K.y + K.h, A.x + A.w + g > B.r - mini ? A.y + A.h : 0) + g, w: mini, h: mini }, 'mini');
    // 4. season, clock, day: in the middle of the first row, else under the name
    const gapL = A.x + A.w + g, gapR = K.x - g, mid = (ww) => clamp((W - ww) / 2, gapL, Math.max(gapL, gapR - ww)), under = () => Math.max(...P.filter((q) => q.x < B.l + 60 && q.key !== 'joy').map((q) => q.y + q.h)) + g;
    const row1 = (ww) => (ww <= gapR - gapL ? [[mid(ww), B.t]] : []), low = hh < 540;
    H.placePill.style.maxWidth = H.place.style.fontSize = ''; H.placePill.classList.remove('off');
    const shrink = (full, w) => { if (full > w + 0.5) H.place.style.fontSize = `${Math.max(72, Math.floor((w - 60) / (full - 60) * 100)) / 100}em`; }; /* a long name gets smaller letters before it is cut */ const pl = H.placePill.hidden || H.sky.hidden ? null : size(H.placePill), free = gapR - gapL; if (pl) pl.w++; /* offsetWidth rounds half a pixel away, and the last letters with it */
    H.sky.dataset.v = ''; H.sky.style.maxWidth = ''; const sk = size(H.sky); let S, U, pair = false;
    if (pl && !small && sk.w + g + Math.min(pl.w, 150) <= free) { const pw = Math.min(pl.w, 300, free - sk.w - g), x = clamp((W - sk.w - g - pw) / 2, gapL, gapR - sk.w - g - pw); S = put(H.sky, { x, y: B.t, ...sk }, 'sky'); H.placePill.style.maxWidth = `${pw}px`; shrink(pl.w, pw); put(H.placePill, { x: x + sk.w + g, y: B.t, w: pw, h: size(H.placePill).h }, 'place'); pair = true; }
    else {
      const left = (ww, h) => [[B.l, under()], [A.x + A.w + g, A.y + A.h + g], [M.x - g - ww, M.y]];
      // a phone, all needs fine: clock and needs share one row
      if (fold && !low) { H.vitBar.dataset.v = ''; const u = size(H.vitBar); for (const v of ['', 'short', 'brief', 'bare']) { H.sky.dataset.v = v; const s = size(H.sky), y = under(); if (fits({ x: B.l, y, w: s.w + g + u.w, h: Math.max(s.h, u.h) })) { S = put(H.sky, { x: B.l, y, ...s }, 'sky'); U = put(H.vitBar, { x: B.l + s.w + g, y, ...u }, 'vit'); break; } } }
      if (!S) S = low ? place(H.sky, 'sky', [{ v: '' }], row1) || place(H.sky, 'sky', [{ v: 'short' }], row1) || place(H.sky, 'sky', [{ v: '' }, { v: 'short' }, { v: 'day' }], left) : place(H.sky, 'sky', [{ v: '' }], row1) || place(H.sky, 'sky', [{ v: '' }, { v: 'short' }, { v: 'day' }], left) || place(H.sky, 'sky', [{ v: 'short' }], row1) || place(H.sky, 'sky', [{ v: 'day' }], left, { scan: { x: 0, y: 0 } });
    }
    // 5. how I feel
    if (lean && !H.few && !H.card) H.vitBar.classList.add('off'); // a phone: nothing is low, nothing to show; all the needs are in the menu and behind the portrait
    else U ||= place(H.vitBar, 'vit', [{ v: '' }, { v: 'tight' }, { v: 'two' }], (ww, h) => [[B.l, under()], ...(S && S.y > A.y ? [[S.x + S.w + g, S.y]] : []), [B.l + (J ? J.w + g : 0), B.b - h]], { scan: { x: 0, y: 0 } });
    // the hint above the hand needs its place before anything else is spread around
    const ph = 52, pw = Math.min(210, w * 0.6), ps = touch ? [[B.r - pw, X.y - g - ph], [X.x - g - pw, B.b - ph], [clamp(W / 2 - pw / 2, B.l, B.r - pw), B.b - ph]] : [[clamp(W / 2 - pw / 2, B.l, B.r - pw), B.b - ph - Math.min(60, hh * 0.08)], [B.r - pw, B.b - ph]], hold = ps.map(([x, y]) => ({ x, y, w: pw, h: ph })).find((r) => fits(r));
    if (hold) P.push(Object.assign(hold, { key: 'hold' }));
    // 6. bag, journal, houses (and the crest)
    if (lean) H.tools.classList.add('off'); else place(H.tools, 'tools', [{ v: '' }, { v: 'row' }, { v: 'grid' }], (ww, h) => { const v = H.tools.dataset.v; return v === '' ? [[B.r - ww, M.y + M.h + g]] : [[M.x - g - ww, M.y], [B.r - ww, M.y + M.h + g], [M.x - g - ww, M.y + M.h - h]]; }, { scan: { x: 1, y: 0.3 } });
    hud.classList.toggle('notools', H.tools.classList.contains('off'));   // no room: one menu button in the corner, same size as the one it replaces
    // 7. where to go now
    const T = H.track;
    if (!T.hidden) place(T, 'track', [{ max: Math.min(w >= 760 ? 300 : 256, w) }, ...(M.x - g - B.l > 212 ? [{ max: Math.min(256, M.x - g - B.l) }] : []), { max: 210 }, { max: 172 }, { v: 'dial' }], (ww, h) => [[B.l, under()], ...(U ? [[U.x + U.w + g, U.y]] : []), ...(S ? [[clamp((W - ww) / 2, B.l, B.r - ww), S.y + S.h + g]] : []), ...(J ? [[J.x + J.w + g, B.b - h]] : [])], { scan: { x: 0, y: 0.35 } });
    this._chat(typing, { B, P, J, X, W, w, hh, fits, put, size, set, g });
    // 8. the hint itself
    if (hold) P.splice(P.indexOf(hold), 1);
    this.put = put; this.fits = fits; this.size = size; this.X = X; this.W = W; this.prompt();
    // 9. where I am, when the first row had no room
    if (pl && !pair) this.placeAt = () => { const L = this._lane(pl.w, small ? 190 : 110, pl.h, 'place', S && S.y === B.t ? S.y + S.h : B.t); if (L && L.y < B.t + hh * (small ? 0.42 : 0.3)) { H.placePill.style.maxWidth = `${L.w}px`; shrink(pl.w, L.w); put(H.placePill, { ...L, w: Math.min(pl.w, L.w), x: L.x + (L.w - Math.min(pl.w, L.w)) / 2 }, 'place'); } else H.placePill.classList.add('off'); };
    else this.placeAt = null;
    const own = ui.h.hero?.(); if (own) P.push({ ...own, key: 'hero' }); // in the metro he stands higher on the screen
    else { const a = W > Hh ? 46 : 50, y = Hh * 0.42; P.push({ x: W / 2 - a, y, w: a * 2, h: Hh * (W > Hh ? 0.3 : 0.26), key: 'hero' }); } // the player's own figure: nothing may lie on it
    this.placeAt?.();
    this._docks(); this._pop();
    hud.classList.add('laid');
  }

  /** Closest free spot to a corner of the screen: x,y are 0..1 */
  _scan(w, h, at, fits) {
    const B = this.B, xs = [B.l, B.r - w, (B.l + B.r - w) / 2], ys = [B.t, B.b - h], g = this.g; for (const q of this.P) { xs.push(q.x + q.w + g, q.x - g - w); ys.push(q.y + q.h + g, q.y - g - h); }
    const tx = B.l + (B.r - B.l - w) * at.x, ty = B.t + (B.b - B.t - h) * at.y; let best = null, bd = 1e9;
    for (const x of xs) for (const y of ys) { const d = Math.abs(x - tx) + Math.abs(y - ty) * 1.3; if (d < bd && fits({ x, y, w, h })) { bd = d; best = { x, y, w, h }; } }
    return best;
  }
  /** Highest horizontal lane of height h, at least min wide, not above `from`. */
  _lane(want, min, h, key, from = this.B.t, skip = []) {
    const { B, g } = this, P = this.P.filter((q) => !skip.includes(q.key)); let best = null, bs = 1e9; min = Math.min(min, want, B.r - B.l);
    for (let y = from; y + h <= B.b + 0.5; y += 6) {
      let free = [[B.l, B.r]]; for (const q of P) if (q.y < y + h + g - 1 && y < q.y + q.h + g - 1) free = free.flatMap(([a, b]) => { const o = []; if (q.x - g > a) o.push([a, Math.min(b, q.x - g)]); if (q.x + q.w + g < b) o.push([Math.max(a, q.x + q.w + g), b]); return o.filter(([c, d]) => d - c >= 40); });
      for (const [a, b] of free) if (b - a >= min) { const w = Math.min(want, b - a), x = clamp((this.W - w) / 2, a, b - w), s = y - B.t + (want - w) * 0.45 + Math.abs(x + w / 2 - this.W / 2) * 0.12; if (s < bs) { bs = s; best = { x, y, w, h }; } }
      if (y - B.t > bs) break;
    }
    return best;
  }

  _chat(typing, { B, P, J, X, w, hh, fits, put, size, g }) {
    const C = this.ui.chatUI, el = C.el, hud = this.ui.hud.el, S = el.style, sheet = (on) => { hud.classList.toggle('sheet', on); };
    el.classList.remove('off'); S.maxWidth = ''; C.last.style.width = C.last.style.bottom = ''; C.last.classList.remove('above'); sheet(false);
    if (!C.open) {
      S.width = 'max-content'; S.height = ''; C.last.style.display = 'none'; const b = size(el), spots = J ? [[B.l, J.y - g - b.h], [J.x + J.w + g, B.b - b.h], [B.l, J.y - g - b.h - 40]] : [[B.l, B.b - b.h]];
      let r = spots.map(([x, y]) => ({ x, y, ...b })).find((q) => fits(q)) || this._scan(b.w, b.h, { x: 0, y: 0.7 }, fits); if (!r) { sheet(false); r = { x: B.l, y: B.b - b.h, ...b }; el.classList.add('off'); return; }
      // the last message stands above the button for a few seconds, its place is kept free; without room there it stands beside
      const held = P.find((q) => q.key === 'hold');
      for (const end of [r.y - 6, ...(held && held.y < r.y ? [held.y - g] : [])]) for (let t = Math.min(290, w); t >= 200; t -= 15) { const q = { x: r.x, y: end - 48, w: t, h: 48 }; if (fits(q)) { put(el, { ...r }, 'chat'); C.last.style.display = ''; C.last.style.width = `${t}px`; C.last.classList.add('above'); C.last.style.bottom = `${Math.round(r.y + b.h - end)}px`; P.push({ ...q, el: C.last, key: 'chat' }); return; } }
      let e = 0; for (let t = 290; t >= 160 && !e; t -= 16) if (fits({ x: r.x, y: r.y, w: t, h: Math.max(b.h, 46) })) e = t; // the last line gets whatever is free beside the button
      if (e) { C.last.style.display = ''; S.width = `${e}px`; } put(el, { ...r, w: e || b.w, h: e ? Math.max(b.h, 46) : b.h }, 'chat'); return;
    }
    // open: a box where there is room for reading, else a sheet over the whole HUD
    const full = () => { sheet(true); const hgt = Math.min(typing ? 330 : 520, B.b - B.t), ww = Math.min(w, 640); S.width = `${ww}px`; S.height = `${hgt}px`; put(el, { x: B.l + (w - ww) / 2, y: B.b - hgt, w: ww, h: hgt }, 'chat'); };
    if (typing) return full();
    let best = null; const want = w > 1500 ? 380 : 340;
    for (const [x, base] of [...(J ? [[B.l, J.y - g], [J.x + J.w + g, B.b]] : [[B.l, B.b]]), ...P.filter((q) => q.key === 'hold').map((q) => [B.l, q.y - g])]) for (let ww = want; ww >= 228; ww -= 14) for (let t = 280; t >= 176; t -= 8) { const r = { x, y: base - t, w: ww, h: t }; if (ww * t > (best ? best.w * best.h : 0) && fits(r)) best = r; }
    if (!best) return full();
    S.width = `${best.w}px`; S.height = `${best.h}px`; put(el, best, 'chat');
  }

  /** Called on every new hint text too: cheap, only this one element moves. */
  prompt() {
    const el = this.ui.hud.prompt, { P, B, g, X, W } = this; if (!P) return; const i = P.findIndex((q) => q.key === 'prompt'); if (i >= 0) P.splice(i, 1); if (el.hidden) return;
    for (const [max, v] of [[300, ''], [230, ''], [300, 'slim'], [204, 'slim'], [150, 'slim']]) {
      el.dataset.v = v; el.style.maxWidth = `${Math.min(max, B.r - B.l)}px`; const s = this.size(el), c = clamp((W - s.w) / 2, B.l, B.r - s.w);
      for (const [x, y] of X ? [[B.r - s.w, X.y - g - s.h], [X.x - g - s.w, B.b - s.h], [c, B.b - s.h], [c, X.y - g - s.h]] : [[c, B.b - s.h - Math.min(60, (B.b - B.t) * 0.08)], [B.r - s.w, B.b - s.h], [c, B.b - s.h]]) if (this.fits({ x, y, ...s })) { this.put(el, { x, y, ...s }, 'prompt'); return; }
    }
    const s = this.size(el), r = this._scan(s.w, s.h, { x: 1, y: 0.8 }, this.fits); if (r) this.put(el, r, 'prompt'); else el.classList.add('off');
  }

  /** Visitors. One banner at a time (the most important one, the others wait), one notice at a time on a phone; the person in the middle stays in sight. */
  _docks() {
    const P = this.P, T = this.ui.hud.toasts; for (const q of P) q.el?.classList.remove('veil');
    for (const d of this.docks) if (d.panel) { // the strip of the shift is no visitor. It never hides the task line: without room its clock moves into that line
      d.el.classList.remove('veil'); const fit = !d.el.hidden && this._dock(d); if (d.fused !== !fit) { d.fused = !fit; d.fuse?.(d.fused); this.request(); } }
    const base = this.P.slice(), on = (d) => !d.el.hidden && d.el.isConnected && d.el.childNodes.length, live = this.docks.filter((d) => !d.panel && on(d)), note = live.find((d) => d.el === T);
    const reset = () => { for (const q of base) q.el?.classList.remove('veil'); this.P = base.slice(); }; reset();
    let top = null; for (const d of live) if (d !== note) { if (!top && this._dock(d)) top = d; else d.el.classList.add('off'); }
    if (note && !this._dock(note) && top && !top.must && !(top.el.dataset.level > 2)) { reset(); top.el.classList.add('off'); this._dock(note); } // a short notice goes before a banner that can wait
    P.splice(0, P.length, ...this.P.filter((q) => q.key !== 'hero')); this.P = P;
    const tr = this.ui.hud.track; this._task = tr.hidden || tr.classList.contains('veil') ? 0 : this._task || performance.now(); // since when the task line can be read
  }
  /** One visitor into the best free lane. If there is none, the least important neighbours step aside while it is here. */
  _dock(d) {
    const { B } = this, P = this.P, el = d.el, board = el.classList.contains('tram--stop'), kids = el === this.ui.hud.toasts ? [...el.children] : board ? [...el.querySelectorAll('li')] : [], wide = Math.min(d.want, B.r - B.l), most = board ? 9 : this.ui.small() ? 1 : 3, yields = d.panel ? ['', 'place'] : ['', 'place', 'strip', 'track', 'chat', 'tools', 'vit', 'prompt', 'sky', 'mini', 'joy', 'acts', 'corner', 'me'];
    const was = el._spot, first = el.firstChild, key = d.key || 'dock', keep = (rect) => { this.P = [...P, { ...rect, el, key }]; kids.forEach((k, i) => { if (i < was.n) k.start?.(); }); return true; };
    if (was && was.first === first && was.W === this.W && !el.classList.contains('off')) { // still there and still free: nothing jumps while it is read
      kids.forEach((k, i) => { k.style.display = i < was.n ? '' : 'none'; }); const q = { x: was.x, y: was.y, w: el.offsetWidth, h: el.offsetHeight }; if (Math.abs(q.w - was.w) < 2 && Math.abs(q.h - was.h) < 2 && q.x >= B.l - 1 && q.y >= B.t - 1 && q.x + q.w <= B.r + 1 && q.y + q.h <= B.b + 1 && !P.some((p) => hit(q, p, 1))) return keep(q); // inside of the screen as it is now: Telegram may have gone full screen
    }
    for (let y = 0; y < yields.length; y++) {
      const skip = yields.slice(1, y + 1); if (y && !P.some((q) => q.key === yields[y])) continue; if (d.must !== true && y > (d.deep || 6)) break; if (yields[y] === 'track' && el.classList.contains('event') && this._task && performance.now() - this._task < 8000) break;
      for (let n = Math.min(most, kids.length) || 1; n > 0; n--) {
        kids.forEach((k, i) => { k.style.display = i < n ? '' : 'none'; }); let w = wide; // newer notices wait their turn
        for (let i = 0; i < 5; i++) {
          el.style.width = d.fit === false ? `${w}px` : 'max-content'; el.style.maxWidth = `${w}px`; el.classList.toggle('slim', w < 300); const s = { w: el.offsetWidth, h: el.offsetHeight }, L = this._lane(Math.min(w, s.w + 1), Math.min(d.min, s.w), s.h, '', B.t, skip);
          if (L && L.w >= s.w - 1) {
            L.x += (L.w - s.w) / 2; Object.assign(el.style, { left: `${Math.round(L.x)}px`, top: `${Math.round(L.y)}px` }); el.classList.remove('off'); const r = { x: L.x, y: L.y, w: s.w, h: s.h }; for (const q of P) if (skip.includes(q.key) && hit(r, q, 1)) q.el?.classList.add('veil');
            this.P = P.filter((q) => !q.el?.classList.contains('veil')); this.P.push({ ...r, el, key }); el._spot = { ...r, n, first, W: this.W }; for (let k = 0; k < n; k++) kids[k]?.start?.(); return true;
          }
          if (!L || L.w >= w) break; w = L.w;
        }
      }
    }
    el.classList.add('off'); return false;
  }

  /** Open popovers sit at their button; what is under them is not shown until they close. */
  _pop() {
    const { B, P } = this, H = this.ui.hud, G = P.slice();
    for (const [el, key, side] of [[H.card, 'vit', 0], [H.emoBox, 'acts', 1]]) {
      if (!el?.isConnected) continue; const a = P.find((q) => q.key === key) || { x: side ? B.r : B.l, y: side ? B.b : B.t, w: 0, h: 0 }; el.style.maxWidth = `${B.r - B.l}px`; el.style.maxHeight = `${B.b - B.t}px`;
      const w = el.offsetWidth, h = el.offsetHeight; let x = side ? a.x + a.w - w : a.x, y = side ? a.y - this.g - h : a.y + a.h + this.g;
      if (y + h > B.b || y < B.t) { y = side ? B.b - h : a.y; x = side ? a.x - this.g - w : a.x + a.w + this.g; if (x + w > B.r || x < B.l) { x = side ? B.r - w : B.l; y = side ? B.t : B.b - h; } }
      x = clamp(x, B.l, Math.max(B.l, B.r - w)); y = clamp(y, B.t, Math.max(B.t, B.b - h)); Object.assign(el.style, { left: `${Math.round(x)}px`, top: `${Math.round(y)}px` });
      const r = { x, y, w, h, el, key: 'pop' }; for (const q of G) if (q.el !== el && hit(r, q, 1)) q.el?.classList.add('veil'); G.push(r);
    }
  }
}
