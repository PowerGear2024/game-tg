/** Window manager: one little house at a time, keyboard and back-gesture friendly. */
import { h, icon, clear, add } from './dom.js';
import { t } from '../i18n.js';

const EAVES = { map: 'blue', houses: 'red', bag: 'ochre', chest: 'ochre', cook: 'ochre', settings: 'blue', online: 'blue', family: 'green', journal: 'red', card: 'green', shop: 'awning', goods: 'awning', estate: 'red', lot: 'red', money: 'ochre', living: 'green', biz: 'green', premise: 'green', mybiz: 'green', bizshop: 'awning' };

export class Windows {
  constructor(ui) {
    this.ui = ui; this.cur = null; this.queue = [];
    window.addEventListener('keydown', (e) => {
      if (!this.cur) return;
      if (e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); this.close(); }
      if (e.key === 'Tab') this._trap(e);
    }, true);
  }
  _trap(e) {
    const f = [...this.cur.shade.querySelectorAll('button:not(:disabled),input,[tabindex="0"]')].filter((x) => x.offsetParent);
    if (!f.length) return;
    const i = f.indexOf(document.activeElement);
    if (e.shiftKey ? i <= 0 : i === f.length - 1) { e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0].focus(); }
  }
  get name() { return this.cur?.name || null; }

  /** render(win, arg) fills the shell with win.fill({...}) and is called again on refresh(). */
  open(name, render, arg, { wide = false, bare = false, onClose } = {}) {
    this._drop();
    const w = { name, render, arg, onClose, bare };
    w.close = () => { if (this.cur === w) this.close(); };
    w.shade = h('div.shade', { on: { pointerdown: (e) => { if (e.target === w.shade) this.close(); } } });
    if (!bare) {
      w.title = h('h2'); w.extra = h('div.row'); w.tabs = h('div.tabs', { role: 'tablist', hidden: true }); w.body = h('div.win__body.scroll'); w.foot = h('div.win__foot', { hidden: true });
      w.frame = h('div.win__frame', h('header.win__head', w.title, w.extra, h('button.x', { click: () => this.close(), 'aria-label': t('ui.close') }, icon('close'))), w.tabs, w.body, w.foot);
      w.el = h(`section.win.win--${name}${wide ? '.win--wide' : ''}`, { role: 'dialog', 'aria-modal': 'true', tabindex: '-1', style: { '--eave': `var(--${EAVES[name] === 'awning' ? 'awning' : 'eave-' + (EAVES[name] || 'red')})` } }, h('div.win__eave'), w.frame);
      w.shade.append(w.el);
    }
    w.fill = ({ title, extra, tabs, body, foot, flush }) => {
      if (title !== undefined) { w.title.textContent = title; w.el.setAttribute('aria-label', title); }
      clear(w.extra, extra);
      w.tabs.hidden = !tabs; if (tabs) clear(w.tabs, tabs.map(([id, text, ic, n]) => h('button', { role: 'tab', cls: w.tab === id ? 'on' : '', 'aria-selected': String(w.tab === id), click: () => { w.tab = id; w.body.scrollTop = 0; this.refresh(name); } }, ic && icon(ic), text, n ? h('i', n) : null)));
      const y = w.body.scrollTop; clear(w.body, body); w.body.scrollTop = y;
      w.body.hidden = Boolean(flush);
      w.foot.hidden = !foot; clear(w.foot, foot);
    };
    this.cur = w; this.ui.el.append(w.shade); this.ui.syncOpen();
    render(w, arg);
    (w.el || w.shade.firstElementChild)?.focus?.({ preventScroll: true });
    this.ui.h.onPanel?.(name);
    return w;
  }
  refresh(name) { const w = this.cur; if (w && (!name || w.name === name) && !w.frozen) w.render(w, w.arg); }
  _drop() { const w = this.cur; if (!w) return; this.cur = null; w.shade.remove(); w.onClose?.(); }
  close() {
    if (!this.cur) return false;
    this._drop(); this.ui.syncOpen();
    if (document.activeElement?.blur) document.activeElement.blur();
    this.ui.h.onPanel?.(null);
    const next = !this.ui.busy() && this.queue.shift(); if (next) next();
    return true;
  }
  /** Run now, or as soon as nothing covers the world. */
  whenFree(fn) { if (this.ui.busy()) this.queue.push(fn); else fn(); }
  flush() { if (!this.ui.busy()) this.queue.shift()?.(); }
}
export { add };
