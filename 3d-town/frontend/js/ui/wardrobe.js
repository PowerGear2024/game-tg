/** Full-screen character studio: live 3D stage, category rail, tiles photographed from the real model. */
import { h, icon, btn, clear, round, seg } from './dom.js';
import { nick } from './data.js';
import { CATEGORIES, COLORS, HAIR_FALLBACK, SET_NAMES, normalizeLook, randomize, slot } from './look.js';
import { Stage, stills, setBuilder, getBuilder } from './studio.js';

/** Catalogue lists of characters/styles.js by outfit key. Lists not named here (chain, watch, cane) get their own section when they hold mayor's items. */
const LISTS = { TOPS: 'top', BOTTOMS: 'bottom', SHOES: 'shoes', HATS: 'hat', GLASSES: 'glasses', BAGS: 'bag', PATTERNS: 'pattern', CHAINS: 'chain', NECKS: 'chain', WATCHES: 'watch', CANES: 'cane' };
const EXTRA_TITLE = { chain: 'Знак мэра', watch: 'Часы', cane: 'Трость' };
let catalog = null, catalogP = null;
/** {hair:[[id,name]], own:{key:[[id,name]]}, extra:[[key,[[id,name]]]]}; pass a module to replace the real one (preview). */
export function readCatalog(m) {
  const hair = (m.HAIR_STYLES || []).map((x) => [x.id, x.name]), own = {}, extra = [];
  for (const [name, list] of Object.entries(m)) {
    if (!Array.isArray(list)) continue; const mine = list.filter((x) => x?.exclusive === 'mayor'); if (!mine.length) continue;
    const key = LISTS[name] || mine[0].key || mine[0].slot; if (!key) continue;
    own[key] = mine.map((x) => [x.id, x.name]); if (EXTRA_TITLE[key]) extra.push(key);
  }
  return (catalog = { hair: hair.length ? hair : HAIR_FALLBACK, own, extra });
}
const loadCatalog = () => (catalog ? Promise.resolve(catalog) : (catalogP ||= import('../characters/styles.js').then(readCatalog).catch(() => { catalogP = null; return { hair: HAIR_FALLBACK, own: {}, extra: [] }; })));

export class Wardrobe {
  constructor(ui, look, build) {
    this.ui = ui; setBuilder(build); this.look = normalizeLook(look); this.start = JSON.stringify(this.look); this.set = this.look.outfits[ui.season] ? ui.season : 'autumn'; this.cat = 'hair'; this.gen = 0; this.hairs = HAIR_FALLBACK; this.cat3 = { own: {}, extra: [] };
    const cv = h('canvas');
    this.name = h('input', { type: 'text', maxlength: '24', value: ui.self.nickname || ui.self.name || '', placeholder: 'Ваше имя', 'aria-label': 'Имя персонажа', autocomplete: 'off', on: { keydown: (e) => { if (e.key !== 'Escape') e.stopPropagation(); if (e.key === 'Enter') this.name.blur(); } } });
    this.hint = h('div.stage__spin', icon('rotate'), 'Потяните, чтобы повернуть');
    this.stageEl = h('div.stage', cv, h('div.stage__name', this.name), h('div.stage__r', round('dice', 'Случайный образ', () => this.random(), 'round--dice')), this.hint);
    this.rail = h('div.kit__rail', { role: 'tablist' }, CATEGORIES.map((c) => h('button', { role: 'tab', data: { id: c.id }, 'aria-label': c.label, click: () => this.pick(c.id) }, icon(c.icon), h('span', c.short || c.label))));
    this.opts = h('div.kit__opts.scroll');
    this.save = btn('Сохранить', () => this.done(), { ic: 'check' });
    this.el = h('section.studio', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Внешность персонажа', tabindex: '-1' }, this.stageEl, h('div.kit', { style: { '--eave': 'var(--eave-red)' } }, h('div.win__eave'), h('div.kit__in', this.rail, this.opts, h('div.kit__foot', btn('Отмена', () => this.close(), { kind: 'quiet' }), this.save))));
    this.key = (e) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); this.close(); } };
    window.addEventListener('keydown', this.key, true);
    ui.el.append(this.el); ui.h.onPanel?.('studio'); this.el.focus({ preventScroll: true });
    setTimeout(() => this.hint.classList.add('off'), 6000);
    this.pick('hair', true);
    loadCatalog().then((c) => { this.hairs = c.hair; if (ui.self.mayor) this.cat3 = c; if (!this.closed) this.render(); });
    getBuilder().then((b) => {
      if (this.closed) return;
      if (!b) { clear(this.hint, 'Объёмная модель не загрузилась, но изменения сохранятся'); return; }
      try { this.stage = new Stage(cv, b, this.look, this.outfit()); this.stage.onTouch = () => this.hint.classList.add('off'); this.stage.setView('body'); setTimeout(() => { if (!this.closed && !this.stage.touched) this.stage.setView(this.view()); }, 900); } catch (e) { console.error('ui: stage failed', e); }
    });
  }
  view() { return CATEGORIES.find((c) => c.id === this.cat).view; }
  /** What the model wears right now: hats come off while the hair is being chosen. */
  outfit() { const o = this.look.outfits[this.set]; return this.cat === 'hair' || this.cat === 'face' || this.cat === 'eyes' ? { ...o, hat: 'none', ...(this.cat === 'hair' ? {} : { glasses: 'none' }) } : o; }
  pick(id, silent) {
    this.cat = id; for (const b of this.rail.children) { const on = b.dataset.id === id; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); if (on && !silent) b.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' }); }
    this.opts.scrollTop = 0; this.render(); this.stage?.setLook(this.look, this.outfit()); if (!silent) this.stage?.setView(this.view());
  }
  change(s, v, soft) {
    slot(this.look, this.set, s.at)[s.key] = v; this.stage?.setLook(this.look, this.outfit(), !soft);
    this.ui.h.haptic?.('select'); if (s.key === 'bag') this.stage?.setView(v === 'backpack' ? 'bag' : 'top');
    if (!soft) this.render();
  }
  random() { randomize(this.look, this.set, this.hairs); this.stage?.setLook(this.look, this.outfit(), true); this.render(); }

  render() {
    const c = CATEGORIES.find((x) => x.id === this.cat), y = this.opts.scrollTop, gen = ++this.gen, out = [], jobs = [];
    if (c.wear) out.push(h('div.kit__sets', { role: 'radiogroup', 'aria-label': 'Набор одежды' }, SET_NAMES.map(([id, name, ic]) => h('button', { role: 'radio', 'aria-checked': String(this.set === id), cls: this.set === id ? 'on' : '', click: () => { this.set = id; this.stage?.setLook(this.look, this.outfit()); this.render(); } }, icon(ic), name))));
    const extra = c.id === 'extra' ? this.cat3.extra.map((key) => ({ kind: 'tiles', at: 'outfit', key, title: EXTRA_TITLE[key], frame: key === 'chain' ? 'top' : 'body', opts: [['none', 'Без этого']] })) : [];
    for (const s of [...extra, ...c.sections]) {
      const box = slot(this.look, this.set, s.at), cur = box[s.key]; if (s.when && !s.when(box, this.look)) continue;
      if (s.kind === 'toggle') { const t = h('button.tog', { role: 'switch', 'aria-checked': String(Boolean(cur)), 'aria-label': s.title, click: () => { const on = t.getAttribute('aria-checked') !== 'true'; t.setAttribute('aria-checked', String(on)); this.change(s, on, true); } }); out.push(h('div.set', s.title, t)); continue; }
      const val = s.fmt ? h('span.muted.small', ` ${s.fmt(cur)}`) : null; out.push(h('h3', s.title, val));
      if (s.kind === 'seg') out.push(seg(s.opts, cur, (v) => this.change(s, v), s.title));
      else if (s.kind === 'slide') out.push(h('input.slide', { type: 'range', min: String(s.min), max: String(s.max), step: '0.01', value: String(cur ?? s.min), 'aria-label': s.title, on: { input: (e) => { const v = Number(e.target.value); if (val) val.textContent = ` ${s.fmt(v)}`; this.change(s, v, true); } } }));
      else if (s.kind === 'swatch') out.push(this.swatches(s, cur));
      else {
        const own = this.cat3.own[s.key] || [], L = s.opts === 'hair' ? this.hairs : [...own, ...s.opts];
        if (own.length) out.push(h('p.excl', icon('crest'), 'Только для мэра'));
        out.push(h('div.tiles', { role: 'radiogroup', 'aria-label': s.title }, L.map(([v, label]) => {
          const on = (cur ?? 'none') === v, none = v === 'none' && s.key !== 'beard' && s.key !== 'pattern', cv = none ? null : h('canvas', { width: 168, height: 168 }), t = h('button.tile', { role: 'radio', 'aria-checked': String(on), 'aria-label': label, title: label, cls: `${on ? 'on' : ''} ${own.some((x) => x[0] === v) ? 'tile--gold' : ''}`, click: () => this.change(s, v) }, cv, none ? h('span.tile__none', icon('close')) : null, h('span.tile__ok', icon('check')));
          if (cv) jobs.push([cv, s, v]); return t;
        })));
      }
    }
    // keep yesterday's pictures under the new ones so tiles never blink
    const old = new Map([...this.opts.querySelectorAll('.tile canvas')].map((k) => [k.dataset.k, k]));
    for (const [cv, s, v] of jobs) { cv.dataset.k = `${s.key}:${v}`; const o = old.get(cv.dataset.k); if (o && o.dataset.ready) { cv.getContext('2d').drawImage(o, 0, 0); cv.dataset.ready = '1'; } }
    this.rows = {}; for (const r of this.opts.querySelectorAll('.sws')) this.rows[r.ariaLabel] = r.scrollLeft; clear(this.opts, out); this.opts.scrollTop = y; for (const r of this.opts.querySelectorAll('.sws')) { const on = r.querySelector('.on'); if (on && r.scrollWidth > r.clientWidth) r.scrollLeft = this.rows?.[r.ariaLabel] ?? on.offsetLeft - r.clientWidth / 2; }
    const alive = () => !this.closed && gen === this.gen;
    for (const [cv, s, v] of jobs) {
      const look = structuredClone(this.look), o = look.outfits[this.set]; if (c.noHat || s.at === 'face') o.hat = 'none'; if (s.at === 'face') o.glasses = 'none'; if (s.key === 'mouth' || s.key === 'nose') look.face.beard = 'none'; if (s.key === 'glasses' || s.frame === 'eyes' || s.frame === 'close') o.scarf = 'none';
      if (s.key === 'pattern' && v !== 'none' && o.topColor2 === o.topColor) o.topColor2 = '#fff';
      slot(look, this.set, s.at)[s.key] = v; stills.shoot(cv, look, o, { frame: s.key === 'bag' && v !== 'backpack' ? 'top' : s.frame, alive }).then((ok) => { if (ok) cv.dataset.ready = '1'; });
    }
  }
  swatches(s, cur) {
    const L = COLORS[s.colors], same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase(), custom = s.any && cur && !L.some((x) => same(x, cur));
    return h('div.sws', { role: 'radiogroup', 'aria-label': s.title }, s.none ? h('button.swt', { role: 'radio', 'aria-label': 'Без шарфа', title: 'Без шарфа', cls: cur === 'none' ? 'on' : '', style: { display: 'grid', placeItems: 'center', color: '#a5774a' }, click: () => this.change(s, 'none') }, icon('close')) : null,
      L.map((c, i) => h('button.swt', { role: 'radio', 'aria-checked': String(same(c, cur)), 'aria-label': `${s.title}, вариант ${i + 1}`, cls: same(c, cur) ? 'on' : '', style: { '--c': c }, click: () => this.change(s, c) }, h('i'))),
      s.any ? h('label.swt.swt--any', { cls: custom ? 'on' : '', title: 'Свой цвет' }, h('i', { style: custom ? { background: cur } : {} }), h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(cur) ? cur : '#c9472f', 'aria-label': 'Свой цвет', on: { input: (e) => this.change(s, e.target.value, true), change: (e) => this.change(s, e.target.value) } })) : null);
  }
  done() {
    const nickname = this.name.value.trim(), dirty = JSON.stringify(this.look) !== this.start;
    if (nickname.length < 2) { this.ui.toast('Имя должно быть не короче двух букв', 'warn'); this.name.focus(); return; }
    if (dirty || nickname !== nick(this.ui.self)) { this.ui.send('update_avatar', { nickname, avatar: this.look }); this.ui.self.nickname = this.ui.self.name = nickname; this.ui.self.look = this.look; this.ui.setSelf(this.ui.self); this.ui.toast('Образ сохранён', 'success'); }
    this.close();
  }
  close() { if (this.closed) return; this.closed = true; this.stage?.dispose(); window.removeEventListener('keydown', this.key, true); this.el.remove(); this.ui.studio = null; this.ui.syncOpen(); this.ui.h.onPanel?.(null); this.ui.win.flush(); }
}
