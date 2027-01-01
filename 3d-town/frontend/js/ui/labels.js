/** Names, bubbles and markers over heads. Pooled DOM, transform-only updates, no layout reads. */
import { h, icon, setText, setIcon } from './dom.js';
import { guestName, mayorTitle } from './data.js';

const MAX = 28, NAME_FAR = 24, BUBBLE_FAR = 45, MARK_FAR = 80, HOUSE_FAR = 34;
/** Heading of the last camera used for labels: ground direction it looks at, as rotY. Read by the compass. */
export const eye = { heading: null };

export class Labels {
  constructor(layer) { this.layer = layer; this.items = new Map(); this.pool = []; this.order = []; this.v = { x: 0, y: 0, z: 0 }; this.tick = 0; this.W = innerWidth; this.H = innerHeight; this._rs = () => { this.W = innerWidth; this.H = innerHeight; }; addEventListener('resize', this._rs); }
  dispose() { removeEventListener('resize', this._rs); this.layer.replaceChildren(); this.items.clear(); }

  /** d: {name, job, mayor:bool, title, quest:bool, own:bool (gold home), self, house, bubble:string|{text,sec,emo}, emote:glyph, occluded, hidden}. Partial updates merge; null removes. */
  set(id, d) {
    if (!d) return this.remove(id);
    let it = this.items.get(id);
    if (!it) { it = { id, node: null, dist: 1e9, sx: NaN, sy: NaN, op: -1, show: false, clash: false }; this.items.set(id, it); this.order.push(it); }
    if ('bubble' in d) this.say(id, d.bubble, undefined, it);
    for (const k in d) if (k !== 'bubble') it[k] = d[k];
    if (d.own && (d.kind === 'player' || d.kind === 'npc')) { it.own = false; it.self = true; } // app.js marks the local player with own
    it.w = Math.max((it.name || '').length * 7.6, (it.job || '').length * 6.2) + 22; it.rank = mayorTitle(it); if (it.rank) it.w = Math.max(it.w, it.rank.length * 7 + 44); it.dirty = true;
  }
  say(id, b, sec, it = this.items.get(id)) {
    if (!it) return;
    const text = typeof b === 'string' ? b : b?.text; clearTimeout(it.timer); it.text = text || null; it.dirty = true;
    if (text) it.timer = setTimeout(() => { it.text = null; it.dirty = true; }, 1000 * (sec || b.sec || Math.min(8, 2.5 + text.length * 0.06)));
  }
  emote(id, glyph, sec = 2.2) { const it = this.items.get(id); if (!it) return; it.emo = glyph; it.dirty = true; clearTimeout(it.etimer); it.etimer = setTimeout(() => { it.emo = null; it.dirty = true; }, sec * 1000); }
  remove(id) { const it = this.items.get(id); if (!it) return; clearTimeout(it.timer); clearTimeout(it.etimer); this._free(it); this.items.delete(id); this.order.splice(this.order.indexOf(it), 1); }
  has(id) { return this.items.has(id); }

  _node() {
    const n = this.pool.pop(); if (n) { n.el.style.display = ''; return n; }
    const e = { home: h('div.lb__home', icon('goldhome')), mark: h('div.lb__mark', icon('bang')), emo: h('div.lb__emote', icon('heart')), say: h('div.lb__say'), job: h('span.lb__job'), nm: h('span'), rk: h('span') };
    e.title = h('span.lb__title', icon('crest'), e.rk); e.name = h('div.lb__name', e.title, e.nm, e.job); e.el = h('div.lb', h('div.lb__in', e.home, e.mark, e.emo, e.say, e.name)); this.layer.append(e.el); return e;
  }
  _free(it) { if (!it.node) return; it.node.el.style.display = 'none'; this.pool.push(it.node); it.node = null; it.sx = it.sy = NaN; it.op = -1; it.dirty = true; }
  _paint(it) {
    const n = it.node, near = it.dist < (it.house ? HOUSE_FAR : NAME_FAR); it.dirty = false; it.near = near;
    n.el.className = `lb${it.self ? ' is-self' : ''}${it.house ? ' is-house' : ''}${it.rank ? ' is-mayor' : ''}`;
    const vis = (e, on) => { if (e._on !== on) { e._on = on; e.style.display = on ? '' : 'none'; } };
    vis(n.home, Boolean(it.own)); vis(n.mark, Boolean(it.quest)); vis(n.emo, Boolean(it.emo)); if (it.emo) setIcon(n.emo.firstChild, it.emo);
    const say = it.text && it.dist < BUBBLE_FAR; vis(n.say, Boolean(say)); if (say && n.say._t !== it.text) { setText(n.say, it.text); n.say.style.animation = 'none'; requestAnimationFrame(() => { n.say.style.animation = ''; }); }
    const nm = guestName(it.name); vis(n.name, Boolean(nm) && near && !it.clash); setText(n.nm, nm || ''); vis(n.title, Boolean(it.rank)); setText(n.rk, it.rank || ''); vis(n.job, Boolean(it.job) && it.dist < 9); setText(n.job, it.job || '');
  }
  /**
   * posOf(id, out) writes the point above the head into out ({x,y,z}) and returns falsy to hide, or returns a vector itself.
   * An object with occluded:true hides the label too.
   */
  update(camera, posOf) {
    const m = camera.matrixWorldInverse.elements, p = camera.projectionMatrix.elements, w = camera.matrixWorld.elements, W = this.W, H = this.H, v = this.v;
    if (Math.abs(w[8]) + Math.abs(w[10]) > 0.02) eye.heading = Math.atan2(-w[8], -w[10]);
    const list = this.order;
    for (let i = 0; i < list.length; i++) {
      const it = list[i]; it.vis = false; if (it.hidden || it.occluded) continue;
      const r = posOf(it.id, v); if (!r || r.occluded) continue;
      const q = r === true ? v : r, X = q.x, Y = q.y, Z = q.z;
      const vz = m[2] * X + m[6] * Y + m[10] * Z + m[14]; if (vz > -0.3) continue;
      const vx = m[0] * X + m[4] * Y + m[8] * Z + m[12], vy = m[1] * X + m[5] * Y + m[9] * Z + m[13], cw = p[3] * vx + p[7] * vy + p[11] * vz + p[15];
      it.px = ((p[0] * vx + p[8] * vz + p[12]) / cw * 0.5 + 0.5) * W; it.py = (0.5 - (p[5] * vy + p[9] * vz + p[13]) / cw * 0.5) * H; it.dist = -vz;
      const far = it.own ? 400 : it.quest ? MARK_FAR : it.text || it.emo ? BUBBLE_FAR : it.house ? HOUSE_FAR : NAME_FAR;
      it.far = far; it.vis = it.dist < far && it.px > -90 && it.px < W + 90 && it.py > -10 && it.py < H + 90;
    }
    if (this.tick-- <= 0) { this.tick = 9; this._rank(); }
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      if (!it.vis || !it.show) { if (it.node) this._free(it); continue; }
      if (!it.node) { it.node = this._node(); it.dirty = true; }
      if (it.dirty) this._paint(it);
      const s = it.dist < 9 ? 1 : it.dist < 40 ? 1 - (it.dist - 9) * 0.009 : 0.72, x = Math.round(it.px * 2) / 2, y = Math.round(it.py * 2) / 2, k = Math.round(s * 100);
      if (it.sx !== x || it.sy !== y || it.sk !== k) { it.sx = x; it.sy = y; it.sk = k; it.node.el.style.transform = `translate3d(${x}px,${y}px,0) scale(${k / 100})`; }
      const o = Math.max(0, Math.min(20, Math.round((it.far - it.dist) / (it.far * 0.2) * 20)));
      if (it.op !== o) { it.op = o; it.node.el.style.opacity = o / 20; }
    }
  }
  /** ~6 Hz: keep the nearest, hide names that would cover a nearer one */
  _rank() {
    const L = this.order; L.sort((a, b) => (b.self === true) - (a.self === true) || (b.vis === true) - (a.vis === true) || a.dist - b.dist);
    for (let i = 0, n = 0; i < L.length; i++) {
      const it = L[i]; it.show = it.vis && n < MAX; if (!it.show) continue; n++;
      let clash = false;
      if (!it.self) for (let j = 0; j < i && !clash; j++) { const o = L[j]; if (o.show && !o.clash && Math.abs(o.px - it.px) < (o.w + it.w) * 0.42 && Math.abs(o.py - it.py) < 21) clash = true; }
      const near = it.dist < (it.house ? HOUSE_FAR : NAME_FAR), job = it.dist < 9;
      if (clash !== it.clash || near !== it.near || job !== it.jobOn) { it.clash = clash; it.jobOn = job; it.dirty = true; }
      const z = 400 - Math.min(399, it.dist | 0); if (it.node && it.z !== z) { it.z = z; it.node.el.style.zIndex = z; }
    }
  }
}
