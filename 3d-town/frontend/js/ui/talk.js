/** Moments that are not windows: talking to a resident, the day calendar, a knock at the door, town events. */
import { h, icon, btn, clear, plural, fmt } from './dom.js';
import { mood, resident, loadResidents } from './data.js';
import { normalizeLook, outfitOf } from './look.js';
import { putFace } from './studio.js';
import { faceEl, taskList, rewardRow, payNote, relationEl } from './screens.js';
import { t as tr } from '../i18n.js';

export function showDialog(ui, d) {
  const id = String(d.npc || d.id || '').replace('n:', ''), fresh = !ui.talk || ui.talk.id !== id;
  if (fresh) {
    closeDialog(ui, true); ui.win.close();
    const t = ui.talk = { id }; t.face = h('div.pane', { style: { width: '92px', height: '108px' } }); t.name = h('h2'); t.sub = h('div.talk__sub'); t.rel = h('div'); t.text = h('p.talk__text.scroll'); t.opts = h('div.talk__opts.scroll');
    t.el = h('section.talk', { role: 'dialog', 'aria-label': tr('talk.aria'), tabindex: '-1' }, h('div.talk__box', h('button.x', { click: () => ui.closeDialog(), 'aria-label': tr('talk.end') }, icon('close')), h('div.talk__who', h('div.sill', t.face), h('div.talk__meta', t.name, t.sub, t.rel)), t.text, t.opts));
    ui.el.append(t.el); ui.syncOpen(); ui.h.onPanel?.('talk'); t.el.focus({ preventScroll: true });
    t.key = (e) => { if (ui.win.cur) return; if (e.key === 'Escape') { e.stopImmediatePropagation(); ui.closeDialog(); } else if (/^[1-9]$/.test(e.key)) t.opts.children[e.key - 1]?.click(); };
    window.addEventListener('keydown', t.key, true);
  }
  const t = ui.talk, r = resident(id) || {}, g = d.gender || r.gender, m = mood(d.mood || d.emo, g), L = d.look || r.look || ui.lookOf('n:' + id);
  putFace(t.face, L ? normalizeLook(L) : normalizeLook({ gender: g }), d.outfit || (L && outfitOf(L, ui.season)), { emo: d.mood || d.emo || 'neutral', frame: 'bust', w: 184, h: 216 });
  if (!L) loadResidents().then(() => { if (ui.talk === t && resident(id)) showDialog(ui, d); });
  t.name.textContent = d.name || r.name || ''; clear(t.sub, d.job || r.job ? h('span', d.job || r.job) : null, h('span', icon(m.icon), m.text));
  clear(t.rel, d.relation != null ? relationEl(d.relation, d.stage) : null); t.text.textContent = d.text || ''; t.text.scrollTop = 0;
  t.opts.classList.remove('wait');
  const O = d.options || [], bye = O.some((o) => /^(bye|leave|end|close)/.test(o.id));
  t.opts.classList.toggle('many', O.length > 5);
  clear(t.opts, O.map((o) => h('button.opt', { cls: `${/^(bye|leave|end|close)/.test(o.id) ? 'bye' : ''} ${/^q:/.test(o.id) || o.label.length > 21 ? 'full' : ''}`, click: () => { t.opts.classList.add('wait'); clearTimeout(t.w); t.w = setTimeout(() => t.opts.classList.remove('wait'), 2500); ui.send('say', { npc: d.npc || id, option: o.id }); if (/^(bye|leave|end|close)$/.test(o.id)) ui.closeDialog(); } }, icon(o.icon ? o.icon : /^q:/.test(o.id) ? 'scroll' : 'chat'), h('span', o.label))),
    bye ? null : h('button.opt.bye', { click: () => ui.closeDialog() }, icon('exit'), h('span', tr('talk.bye'))));
}
export function closeDialog(ui, silent) {
  const t = ui.talk; if (!t) return false; ui.talk = null; clearTimeout(t.w); window.removeEventListener('keydown', t.key, true); t.el.remove();
  if (!silent) { ui.syncOpen(); ui.h.onPanel?.(null); ui.win.flush(); }
  return true;
}

const fin = (c) => Boolean(c.finished && c.finale?.text);
/** The last evening as short pages, one phone screen each; the sums and the reward stand on the last one. */
export const finalePages = (f) => (f.pages?.length ? f.pages : [f.text]).filter(Boolean);
/** The main task is done: its reward is already in the purse, so the leaf does not promise it again. */
const paid = (c) => !c.finished && (c.tasks || []).some((t) => t.main && t.done);
/** Tear-off calendar; its last page is the finale. With prev the old page is torn away first. */
export function showDay(ui, prev) {
  let w = null;
  const P = (c) => finalePages(c.finale).length, at = (c) => Math.min(w?.leaf || 0, P(c) - 1), more = (c) => fin(c) && at(c) < P(c) - 1;
  const page = (c, live) => h('div.cal__page', h('div.cal__top', h('div.cal__num', c.day), h('div.cal__of', h('b', c.chapterTitle || tr('cal.storyFallback')), tr('cal.dayOf', { d: c.day, t: c.total || 60 })), live ? h('button.x', { click: () => w.close(), 'aria-label': tr('ui.close') }, icon('close')) : h('span.x')),
    h('div.cal__body.scroll', fin(c) ? [h('h2', c.finale.title), h('p.cal__story', finalePages(c.finale)[at(c)]), P(c) > 1 ? h('div.cal__dots', { role: 'img', 'aria-label': tr('cal.pageOf', { p: at(c) + 1, t: P(c) }) }, finalePages(c.finale).map((_, i) => h('i', { cls: i === at(c) ? 'on' : '' }))) : null, more(c) ? null : h('dl.cal__sum', h('div', h('dt', tr('cal.friends')), h('dd', c.finale.friends ?? 0)), h('div', h('dt', tr('cal.goodDeeds')), h('dd', c.finale.side ?? 0)))]
      : [h('h2', c.title), h('p.cal__story', c.story), taskList(ui, c, { locate: false }), c.canSleep ? h('p.own', { style: { marginTop: '12px' } }, icon('bed'), tr('cal.canSleep')) : null], !fin(c) && c.unlocks?.length ? h('p.small.muted', { style: { marginTop: '10px' } }, tr('cal.unlocks', { list: c.unlocks.join('; ') })) : null),
    h('div.cal__foot', more(c) || paid(c) ? null : rewardRow(fin(c) ? c.finale.reward : c.reward, fin(c) ? null : c.pay), fin(c) || paid(c) ? null : payNote(c.pay, c.reward), more(c) ? btn(tr('cal.readMore'), () => { w.leaf = at(c) + 1; w.render(w, w.arg); }, { ic: 'book' }) : btn(fin(c) ? tr('cal.liveOn') : c.canSleep ? tr('cal.homeSleep') : tr('cal.toWork'), () => { w.close(); if (fin(c)) return; if (c.canSleep) { ui.goHome(); return; } const t_ = (c.tasks || []).find((x) => x.main && !x.done); if (t_?.open) ui.open(t_.open); /* the task line leads the player */ }, { ic: 'check' })));
  w = ui.win.open('day', (win) => {
    w = win;
    clear(win.shade, h('div.cal', { role: 'dialog', 'aria-label': tr('hud.day', { n: ui.camp.day }), tabindex: '-1' }, h('div.cal__bind'), page(ui.camp, true), prev && !win.torn ? (() => { win.torn = true; const p = page(prev, false); p.classList.add('torn'); p.addEventListener('animationend', () => p.remove()); p.setAttribute('aria-hidden', 'true'); return p; })() : null));
  }, null, { bare: true });
}

/** A knock: another player at the door, or a family invitation. */
export function showKnock(ui, { title, text, look, ic = 'knock', sec = 25, calm, yes, no, onYes, onNo }) {
  ui.knock?.remove(); let done = false;
  const end = (f) => { if (done) return; done = true; clearInterval(tm); el.remove(); if (ui.knock === el) ui.knock = null; f?.(); }; let left = sec; const tm = setInterval(() => { if (!(calm && ui.el.dataset.open) && (left -= 0.25) <= 0) end(onNo); }, 250); // a calm one waits behind an open window
  const p = h('span.pic', icon(ic)); if (look) { p.classList.add('face-pic'); p.replaceChildren(faceEl(ui, normalizeLook(look))); }
  const el = ui.knock = h('section.knock', { cls: calm ? 'knock--calm' : '', role: 'alertdialog', 'aria-label': title }, h('div.knock__t', p, h('div.grow', h('h3', title), h('p', text))), h('div.row', btn(yes, () => end(onYes), { cls: 'btn--sm' }), btn(no, () => end(onNo), { kind: 'quiet', cls: 'btn--sm' })), h('div.knock__time', h('i', { style: { animationDuration: `${sec}s` } })));
  ui.el.append(el); const off = ui.lay.dock(el, { want: 370, min: 250, prio: 0.5, must: true, fit: false }), rm = el.remove.bind(el); el.remove = () => { off(); rm(); };
}

export function showEvent(ui, e) {
  ui.eventEnd(e.id); const el = h('div.event', { data: { id: e.id } }, icon(e.icon || 'cheer'), h('div.grow', h('h4', e.title || e.name), h('p', e.text || e.desc || '')), e.x != null ? round2('pin', tr('ui.showPath'), () => { ui.locate({ x: e.x, z: e.z, label: e.place || e.title }); el.remove(); }) : null, round2('close', tr('ui.hide'), () => el.remove()));
  ui.el.querySelector('.event')?.remove(); ui.el.append(el); ui.events.set(e.id, e); { const off = ui.lay.dock(el, { want: 420, min: 200, prio: 2 }), rm = el.remove.bind(el); el.remove = () => { off(); rm(); }; } let left = 28, all = 240; const tm = setInterval(() => { if (!el.isConnected || --all < 0 || (!el.classList.contains('off') && !ui.el.dataset.open && (left -= ui.hud.track.classList.contains('veil') ? 2.4 : 1) < 0)) { clearInterval(tm); el.remove(); ui.lay?.request(); } else if (all % 4 === 0 && el.classList.contains('off')) ui.lay?.request(); }, 500); // 14 seconds in sight: while it waits behind another banner the time stands still
}
const round2 = (ic, label, click) => h('button.round', { click, 'aria-label': label }, icon(ic));

