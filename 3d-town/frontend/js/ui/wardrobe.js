/** Full-screen character studio: live 3D stage, category rail, tiles photographed from the real model. */
import { h, icon, btn, clear, round, seg } from './dom.js';
import { nick } from './data.js';
import { CATEGORIES, COLORS, HAIR_FALLBACK, SET_NAMES, normalizeLook, slot, surprise } from './look.js';
import { Stage, stills, setBuilder, getBuilder } from './studio.js';
import { getLang } from '../i18n.js';
const wl = (uk, ru, en) => { const l = getLang(); return l === 'uk' ? uk : l === 'en' ? en : ru; };

/** Catalogue lists of characters/styles.js by outfit key. Lists not named here (chain, watch, cane) get their own section when they hold mayor's items. */
const LISTS = { TOPS: 'top', BOTTOMS: 'bottom', SHOES: 'shoes', HATS: 'hat', GLASSES: 'glasses', BAGS: 'bag', PATTERNS: 'pattern', CHAINS: 'chain', NECKS: 'chain', WATCHES: 'watch', CANES: 'cane' };
const extraTitle = (key) => ({ chain: wl('Знак влади', 'Знак власти', 'Badge of office'), watch: wl('Годинник', 'Часы', 'Watch'), cane: wl('Тростина', 'Трость', 'Cane') }[key]);
const EXTRA_TITLE = { chain: 'chain', watch: 'watch', cane: 'cane' };
let catalog = null, catalogP = null;
/** {hair:[[id,name]], own:{key:[[id,name]]}, extra:[[key,[[id,name]]]]}; pass a module to replace the real one (preview). */
export function readCatalog(m) {
  const hair = (m.HAIR_STYLES || []).map((x) => [x.id, x.name]), own = {}, extra = [];
  for (const [name, list] of Object.entries(m)) {
    if (!Array.isArray(list)) continue; const mine = list.filter((x) => x?.exclusive === 'mayor'); if (!mine.length) continue;
    const key = LISTS[name] || mine[0].key || mine[0].slot; if (!key) continue;
    own[key] = mine.map((x) => [x.id, x.name]); if (EXTRA_TITLE[key]) extra.push(key);
  }
  return (catalog = { ready: m.LOOK_PRESETS || [], hair: hair.length ? hair : HAIR_FALLBACK, own, extra });
}
const loadCatalog = () => (catalog ? Promise.resolve(catalog) : (catalogP ||= import('../characters/styles.js').then(readCatalog).catch(() => { catalogP = null; return { hair: HAIR_FALLBACK, own: {}, extra: [] }; })));

/** The wardrobe at home: hair and beard belong to the hairdresser, the server would not take them from here. */
const HOME = CATEGORIES.filter((c) => c.id !== 'hair').map((c) => ({ ...c, sections: c.sections.filter((s) => s.key !== 'beard') }));

export class Wardrobe {
  /** first: {name, start(look), back(look), draft(look)} – the same room, but before the first entry (create.js).
   *  With {salon, cats, label, change(look)} it is the hairdresser's (leisure.js): only hair and beard, paid by `start`. */
  constructor(ui, look, build, first = null) {
    this.first = first; this.cats = first?.cats || (first || ui.self.mayor ? CATEGORIES : HOME);
    this.ui = ui; setBuilder(build); this.look = normalizeLook(look); this.start = JSON.stringify(this.look); this.set = this.look.outfits[ui.season] ? ui.season : 'autumn'; this.cat = 'hair'; this.gen = 0; this.hairs = HAIR_FALLBACK; this.cat3 = { own: {}, extra: [] };
    const cv = h('canvas');
    this.hint = h('div.stage__spin', icon('rotate'), wl('Потягніть, щоб повернути', 'Потяните, чтобы повернуть', 'Drag to rotate'));
    this.stageEl = h('div.stage', cv, h('div.stage__name', h('div.stage__plate', first ? first.name : nick(ui.self))), h('div.stage__r', first?.salon ? null : round('dice', wl('Випадковий образ', 'Случайный образ', 'Random look'), () => this.random(), 'round--dice')), this.hint);
    this.rail = h('div.kit__rail', { role: 'tablist' }, this.cats.map((c) => h('button', { role: 'tab', data: { id: c.id }, 'aria-label': c.label, click: () => this.pick(c.id) }, icon(c.icon), h('span', c.short || c.label))));
    this.opts = h('div.kit__opts.scroll');
    this.save = btn(first?.label || (first ? wl('Почати', 'Начать', 'Start') : wl('Зберегти', 'Сохранить', 'Save')), () => this.done(), { ic: 'check' });
    this.el = h('section.studio', { role: 'dialog', 'aria-modal': 'true', 'aria-label': wl('Зовнішність персонажа', 'Внешность персонажа', 'Character appearance'), tabindex: '-1' }, this.stageEl, h('div.kit', { style: { '--eave': 'var(--eave-red)' } }, h('div.win__eave'), h('div.kit__in', this.rail, this.opts, h('div.kit__foot', btn(first && !first.salon ? wl('Назад', 'Назад', 'Back') : wl('Скасувати', 'Отмена', 'Cancel'), () => (first ? first.back(this.look) : this.close()), { kind: 'quiet' }), this.save))));
    this.key = (e) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); if (!first || first.salon) this.close(); } };
    window.addEventListener('keydown', this.key, true);
    ui.el.append(this.el); ui.h.onPanel?.('studio'); this.el.focus({ preventScroll: true });
    setTimeout(() => this.hint.classList.add('off'), 6000);
    this.pick(!first ? 'face' : first.salon ? 'hair' : 'ready', true);
    loadCatalog().then((c) => { this.hairs = c.hair; this.ready = c.ready || []; if (ui.self.mayor) this.cat3 = c; if (!this.closed) this.render(); });
    getBuilder().then((b) => {
      if (this.closed) return;
      if (!b) { clear(this.hint, wl('Об’ємна модель не завантажилася, але зміни збережуться', 'Объёмная модель не загрузилась, но изменения сохранятся', '3D preview failed to load, changes will still save')); return; }
      try { this.stage = new Stage(cv, b, this.look, this.outfit()); this.stage.onTouch = () => this.hint.classList.add('off'); this.stage.setView('body'); setTimeout(() => { if (!this.closed && !this.stage.touched) this.stage.setView(this.view()); }, 900); } catch (e) { console.error('ui: stage failed', e); }
    });
  }
  /** An unfinished look survives a reload. */
  _draft() { if (this.first?.salon) { this.first.change(this.look); return; } if (!this.first) return; clearTimeout(this._dt); this._dt = setTimeout(() => { if (!this.closed) this.first.draft(this.look); }, 900); }
  view() { return this.cats.find((c) => c.id === this.cat).view; }
  /** What the model wears right now: hats come off while the hair is being chosen. */
  /** The season became known after the studio had opened: show its clothes, unless the player already chose a set. */
  follow(season) { if (this.setChosen || !this.look.outfits[season] || this.set === season) return; this.set = season; this.stage?.setLook(this.look, this.outfit(), true); this.render(); }
  outfit() { const o = this.look.outfits[this.set]; return this.cat === 'hair' || this.cat === 'beard' || this.cat === 'face' || this.cat === 'eyes' ? { ...o, hat: 'none', ...(this.cat === 'hair' ? {} : { glasses: 'none' }) } : o; }
  pick(id, silent) {
    this.cat = id; for (const b of this.rail.children) { const on = b.dataset.id === id; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); if (on && !silent) b.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' }); }
    this.opts.scrollTop = 0; this.render(); this.stage?.setLook(this.look, this.outfit()); if (!silent) this.stage?.setView(this.view());
  }
  change(s, v, soft) {
    if (s.key === 'gender') this.chose = true; slot(this.look, this.set, s.at)[s.key] = v; this.stage?.setLook(this.look, this.outfit(), !soft);
    this._draft(); this.ui.h.haptic?.('select'); if (s.key === 'bag') this.stage?.setView(v === 'backpack' ? 'bag' : 'top');
    if (!soft) this.render();
  }
  random() { this.dress(surprise(this.first && !this.chose ? undefined : this.look.gender)); }
  /** At home only the hairdresser's work stays: a ready look comes with the hair one has. */
  _keep(look) { if (this.cats === HOME) { look.hair = { ...this.look.hair }; look.face.beard = this.look.face.beard; } return look; }
  dress(look) { this.look = this._keep(look); this.stage?.setLook(this.look, this.outfit(), true); this.render(); this._draft(); }

  render() {
    const c = this.cats.find((x) => x.id === this.cat), y = this.opts.scrollTop, gen = ++this.gen, out = [], jobs = [];
    if (c.wear) out.push(h('div.kit__sets', { role: 'radiogroup', 'aria-label': wl('Набір одягу', 'Набор одежды', 'Outfit set') }, SET_NAMES.map(([id, name, ic]) => h('button', { role: 'radio', 'aria-checked': String(this.set === id), cls: this.set === id ? 'on' : '', click: () => { this.set = id; this.setChosen = true; this.stage?.setLook(this.look, this.outfit()); this.render(); } }, icon(ic), name))));
    if (this.cats === HOME && c.id === 'face') out.push(h('p.small.muted', wl('Зачіску, колір волосся та бороду змінюють у перукарні', 'Причёску, цвет волос и бороду меняют в парикмахерской', 'Hairstyle, hair color and beard can be changed at a hair salon')));
    const extra = c.id === 'extra' ? this.cat3.extra.map((key) => ({ kind: 'tiles', at: 'outfit', key, title: extraTitle(key), frame: key === 'chain' ? 'top' : 'body', opts: [['none', wl('Без цього', 'Без этого', 'None')]] })) : [];
    for (const s of [...extra, ...c.sections]) {
      const box = slot(this.look, this.set, s.at), cur = box[s.key]; if (s.when && !s.when(box, this.look)) continue;
      if (s.kind === 'toggle') { const t = h('button.tog', { role: 'switch', 'aria-checked': String(Boolean(cur)), 'aria-label': s.title, click: () => { const on = t.getAttribute('aria-checked') !== 'true'; t.setAttribute('aria-checked', String(on)); this.change(s, on, true); } }); out.push(h('div.set', s.title, t)); continue; }
      const val = s.fmt ? h('span.muted.small', ` ${s.fmt(cur)}`) : null; out.push(h('h3', s.title, val));
      if (s.kind === 'seg') out.push(seg(s.opts, cur, (v) => this.change(s, v), s.title));
      else if (s.kind === 'slide') out.push(h('input.slide', { type: 'range', min: String(s.min), max: String(s.max), step: '0.01', value: String(cur ?? s.min), 'aria-label': s.title, on: { input: (e) => { const v = Number(e.target.value); if (val) val.textContent = ` ${s.fmt(v)}`; this.change(s, v, true); } } }));
      else if (s.kind === 'swatch') out.push(this.swatches(s, cur));
      else {
        const own = this.cat3.own[s.key] || [], L = s.opts === 'hair' ? this.hairs : [...own, ...s.opts];
        if (own.length) out.push(h('p.excl', icon('crest'), this.ui.self.title === 'Мэр' ? wl('Лише для мера', 'Только для мэра', 'Mayor only') : wl('Лише для губернатора', 'Только для губернатора', 'Governor only')));
        out.push(h('div.tiles', { role: 'radiogroup', 'aria-label': s.title }, L.map(([v, label]) => {
          const on = (cur ?? 'none') === v, none = v === 'none' && s.key !== 'beard' && s.key !== 'pattern', cv = none ? null : h('canvas', { width: 168, height: 168 }), t = h('button.tile', { role: 'radio', 'aria-checked': String(on), 'aria-label': label, title: label, cls: `${on ? 'on' : ''} ${own.some((x) => x[0] === v) ? 'tile--gold' : ''}`, click: () => this.change(s, v) }, cv, none ? h('span.tile__none', icon('close')) : null, h('span.tile__ok', icon('check')));
          if (cv) jobs.push([cv, s, v]); return t;
        })));
      }
    }
    if (c.id === 'ready') out.push(h('div.tiles.tiles--tall', (this.ready || []).map((p) => { const cv = h('canvas', { width: 168, height: 224 }), look = this._keep(normalizeLook(p.look)), on = look.hair.style === this.look.hair.style && look.hair.color === this.look.hair.color && look.skin === this.look.skin; jobs.push([cv, { key: 'ready', at: 'look', frame: 'body', look }, p.id]); return h('button.tile', { 'aria-label': p.name, title: p.name, 'aria-pressed': String(on), cls: on ? 'on' : '', click: () => { this.chose = true; this.dress(normalizeLook(p.look)); } }, cv, h('span.tile__name', p.name), h('span.tile__ok', icon('check'))); })));
    // keep yesterday's pictures under the new ones so tiles never blink
    const old = new Map([...this.opts.querySelectorAll('.tile canvas')].map((k) => [k.dataset.k, k]));
    for (const [cv, s, v] of jobs) { cv.dataset.k = `${s.key}:${v}`; const o = old.get(cv.dataset.k); if (o && o.dataset.ready) { cv.getContext('2d').drawImage(o, 0, 0); cv.dataset.ready = '1'; } }
    this.rows = {}; for (const r of this.opts.querySelectorAll('.sws')) this.rows[r.ariaLabel] = r.scrollLeft; clear(this.opts, out); this.opts.scrollTop = y; for (const r of this.opts.querySelectorAll('.sws')) { const on = r.querySelector('.on'); if (on && r.scrollWidth > r.clientWidth) r.scrollLeft = this.rows?.[r.ariaLabel] ?? on.offsetLeft - r.clientWidth / 2; }
    const alive = () => !this.closed && gen === this.gen;
    for (const [cv, s, v] of jobs) {
      if (s.look) { stills.shoot(cv, s.look, s.look.outfits[this.set], { frame: 'body', alive }).then((ok) => { if (ok) cv.dataset.ready = '1'; }); continue; }
      const look = structuredClone(this.look), o = look.outfits[this.set]; if (c.noHat || s.at === 'face') o.hat = 'none'; if (s.at === 'face') o.glasses = 'none'; if (s.key === 'mouth' || s.key === 'nose') look.face.beard = 'none'; if (s.key === 'glasses' || s.frame === 'eyes' || s.frame === 'close') o.scarf = 'none';
      if (s.key === 'pattern' && v !== 'none' && o.topColor2 === o.topColor) o.topColor2 = '#fff';
      slot(look, this.set, s.at)[s.key] = v; stills.shoot(cv, look, o, { frame: s.key === 'bag' && v !== 'backpack' ? 'top' : s.frame, alive }).then((ok) => { if (ok) cv.dataset.ready = '1'; });
    }
  }
  swatches(s, cur) {
    const L = COLORS[s.colors], same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase(), custom = s.any && cur && !L.some((x) => same(x, cur));
    return h('div.sws', { role: 'radiogroup', 'aria-label': s.title }, s.none ? h('button.swt', { role: 'radio', 'aria-label': wl('Без шарфа', 'Без шарфа', 'No scarf'), title: wl('Без шарфа', 'Без шарфа', 'No scarf'), cls: cur === 'none' ? 'on' : '', style: { display: 'grid', placeItems: 'center', color: '#a5774a' }, click: () => this.change(s, 'none') }, icon('close')) : null,
      L.map((c, i) => h('button.swt', { role: 'radio', 'aria-checked': String(same(c, cur)), 'aria-label': `${s.title}, ${wl('варіант', 'вариант', 'option')} ${i + 1}`, cls: same(c, cur) ? 'on' : '', style: { '--c': c }, click: () => this.change(s, c) }, h('i'))),
      s.any ? h('label.swt.swt--any', { cls: custom ? 'on' : '', title: wl('Свій колір', 'Свой цвет', 'Custom color') }, h('i', { style: custom ? { background: cur } : {} }), h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(cur) ? cur : '#c9472f', 'aria-label': wl('Свій колір', 'Свой цвет', 'Custom color'), on: { input: (e) => this.change(s, e.target.value, true), change: (e) => this.change(s, e.target.value) } })) : null);
  }
  done() {
    if (this.first?.salon) { this.first.start(this.look); return; }
    if (this.first) { clearTimeout(this._dt); this.save.disabled = true; setTimeout(() => { this.save.disabled = false; }, 4000); this.first.start(this.look); return; }
    if (JSON.stringify(this.look) !== this.start) { this.ui.send('update_avatar', { look: this.look }); this.ui.self.look = this.look; this.ui.setSelf(this.ui.self); this.ui.toast(wl('Образ збережено', 'Образ сохранён', 'Look saved'), 'success'); }
    this.close();
  }
  close() { if (this.closed) return; this.closed = true; this.stage?.dispose(); window.removeEventListener('keydown', this.key, true); this.el.remove(); this.ui.studio = null; this.ui.syncOpen(); this.ui.h.onPanel?.(null); this.ui.win.flush(); }
}
