/** Moments that are not windows: talking to a resident, the day calendar, a knock at the door, town events, the end of a life. */
import { h, icon, btn, clear, plural, fmt } from './dom.js';
import { mood, resident, loadResidents } from './data.js';
import { normalizeLook, outfitOf } from './look.js';
import { putFace } from './studio.js';
import { faceEl, taskEl, rewardRow, payNote, relationEl } from './screens.js';

export function showDialog(ui, d) {
  const id = String(d.npc || d.id || '').replace('n:', ''), fresh = !ui.talk || ui.talk.id !== id;
  if (fresh) {
    closeDialog(ui, true); ui.win.close();
    const t = ui.talk = { id }; t.face = h('div.pane', { style: { width: '92px', height: '108px' } }); t.name = h('h2'); t.sub = h('div.talk__sub'); t.rel = h('div'); t.text = h('p.talk__text.scroll'); t.opts = h('div.talk__opts.scroll');
    t.el = h('section.talk', { role: 'dialog', 'aria-label': 'Разговор', tabindex: '-1' }, h('div.talk__box', h('button.x', { click: () => ui.closeDialog(), 'aria-label': 'Закончить разговор' }, icon('close')), h('div.talk__who', h('div.sill', t.face), h('div.talk__meta', t.name, t.sub, t.rel)), t.text, t.opts));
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
    bye ? null : h('button.opt.bye', { click: () => ui.closeDialog() }, icon('exit'), h('span', 'До встречи')));
}
export function closeDialog(ui, silent) {
  const t = ui.talk; if (!t) return false; ui.talk = null; clearTimeout(t.w); window.removeEventListener('keydown', t.key, true); t.el.remove();
  if (!silent) { ui.syncOpen(); ui.h.onPanel?.(null); ui.win.flush(); }
  return true;
}

const fin = (c) => Boolean(c.finished && c.finale?.text);
/** The last evening as short pages, one phone screen each; the sums and the reward stand on the last one. */
export const finalePages = (f) => (f.pages?.length ? f.pages : [f.text]).filter(Boolean);
/** Tear-off calendar; its last page is the finale. With prev the old page is torn away first. */
export function showDay(ui, prev) {
  let w = null;
  const P = (c) => finalePages(c.finale).length, at = (c) => Math.min(w?.leaf || 0, P(c) - 1), more = (c) => fin(c) && at(c) < P(c) - 1;
  const page = (c, live) => h('div.cal__page', h('div.cal__top', h('div.cal__num', c.day), h('div.cal__of', h('b', c.chapterTitle || 'История города'), `День ${c.day} из ${c.total || 60}`), live ? h('button.x', { click: () => w.close(), 'aria-label': 'Закрыть' }, icon('close')) : h('span.x')),
    h('div.cal__body.scroll', fin(c) ? [h('h2', c.finale.title), h('p.cal__story', finalePages(c.finale)[at(c)]), P(c) > 1 ? h('div.cal__dots', { role: 'img', 'aria-label': `Страница ${at(c) + 1} из ${P(c)}` }, finalePages(c.finale).map((_, i) => h('i', { cls: i === at(c) ? 'on' : '' }))) : null, more(c) ? null : h('dl.cal__sum', h('div', h('dt', 'Друзей в городе'), h('dd', c.finale.friends ?? 0)), h('div', h('dt', 'Добрых дел'), h('dd', c.finale.side ?? 0)))]
      : [h('h2', c.title), h('p.cal__story', c.story), (c.tasks || []).map((t) => taskEl(ui, t, { locate: false })), c.canSleep ? h('p.own', { style: { marginTop: '12px' } }, icon('bed'), 'Главное сделано, можно ложиться спать') : null], !fin(c) && c.unlocks?.length ? h('p.small.muted', { style: { marginTop: '10px' } }, `Откроется: ${c.unlocks.join('; ')}`) : null),
    h('div.cal__foot', more(c) ? null : rewardRow(fin(c) ? c.finale.reward : c.reward), fin(c) ? null : payNote(c.pay, c.reward), more(c) ? btn('Читать дальше', () => { w.leaf = at(c) + 1; w.render(w, w.arg); }, { ic: 'book' }) : btn(fin(c) ? 'Жить дальше' : c.canSleep ? 'Домой, спать' : 'За дело', () => { w.close(); if (fin(c)) return; if (c.canSleep) { ui.goHome(); return; } const t = (c.tasks || []).find((x) => !x.done && x.target); if (t) ui.locate(t.target); }, { ic: 'check' })));
  w = ui.win.open('day', (win) => {
    w = win;
    clear(win.shade, h('div.cal', { role: 'dialog', 'aria-label': `День ${ui.camp.day}`, tabindex: '-1' }, h('div.cal__bind'), page(ui.camp, true), prev && !win.torn ? (() => { win.torn = true; const p = page(prev, false); p.classList.add('torn'); p.addEventListener('animationend', () => p.remove()); p.setAttribute('aria-hidden', 'true'); return p; })() : null));
  }, null, { bare: true });
}

/** A knock: another player at the door, or a family invitation. */
export function showKnock(ui, { title, text, look, ic = 'knock', sec = 25, yes, no, onYes, onNo }) {
  ui.knock?.remove(); let done = false;
  const end = (f) => { if (done) return; done = true; clearTimeout(tm); el.remove(); if (ui.knock === el) ui.knock = null; f?.(); }, tm = setTimeout(() => end(onNo), sec * 1000);
  const p = h('span.pic', icon(ic)); if (look) { p.classList.add('face-pic'); p.replaceChildren(faceEl(ui, normalizeLook(look))); }
  const el = ui.knock = h('section.knock', { role: 'alertdialog', 'aria-label': title }, h('div.knock__t', p, h('div.grow', h('h3', title), h('p', text))), h('div.row', btn(yes, () => end(onYes), { cls: 'btn--sm' }), btn(no, () => end(onNo), { kind: 'quiet', cls: 'btn--sm' })), h('div.knock__time', h('i', { style: { animationDuration: `${sec}s` } })));
  ui.el.append(el); const off = ui.lay.dock(el, { want: 370, min: 250, prio: 1, must: true, fit: false }), rm = el.remove.bind(el); el.remove = () => { off(); rm(); };
}

export function showEvent(ui, e) {
  ui.eventEnd(e.id); const el = h('div.event', { data: { id: e.id } }, icon(e.icon || 'cheer'), h('div.grow', h('h4', e.title || e.name), h('p', e.text || e.desc || '')), e.x != null ? round2('pin', 'Показать путь', () => { ui.locate({ x: e.x, z: e.z, label: e.place || e.title }); el.remove(); }) : null, round2('close', 'Скрыть', () => el.remove()));
  ui.el.querySelector('.event')?.remove(); ui.el.append(el); ui.events.set(e.id, e); { const off = ui.lay.dock(el, { want: 420, min: 200, prio: 2 }), rm = el.remove.bind(el); el.remove = () => { off(); rm(); }; } setTimeout(() => el.remove(), 14000);
}
const round2 = (ic, label, click) => h('button.round', { click, 'aria-label': label }, icon(ic));

const RIP = (t) => (t ? new Date(t * 1000).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }).replace(/\s*г\.$/, '') : '');
export function showDeath(ui, d) {
  const s = d.summary || d; ui.death_?.remove(); ui.win.close(); closeDialog(ui, true); ui.hud.stopJoy();
  const born = RIP(s.bornReal), died = RIP(s.diedReal), lost = [s.lost?.money ? `${fmt(s.lost.money)} ${plural(s.lost.money, 'монета', 'монеты', 'монет')}` : null, Object.keys(s.lost?.items || {}).length ? 'вещи из сумки' : null].filter(Boolean).join(' и ');
  const go = btn('Начать новую жизнь', () => { go.disabled = true; ui.send('respawn', {}); setTimeout(() => { go.disabled = false; }, 4000); }, { ic: 'home' });
  ui.death_ = h('section.death', { role: 'alertdialog', 'aria-label': 'Жизнь окончена' }, h('div',
    h('div.stone', h('div.stone__in.scroll', icon('leaf'), h('div.stone__cols', h('div', h('p.big', 'Жизнь окончена'), h('h2', s.name || ui.self.name || 'Горожанин'), h('p.stone__dates', born && died ? (born === died ? died : `${born} – ${died}`) : ''), h('p.stone__ep', s.causeText ? `${s.causeText[0].toUpperCase()}${s.causeText.slice(1)}. ` : '', s.epitaph || '')), h('dl', (s.stats || (s.days != null ? [{ label: 'Прожито дней', value: s.days }] : [])).map((x) => h('div', h('dt', x.label), h('dd', String(x.value).replace('.', ','))))))),
    ),
    h('div.death__after', h('p', `${lost ? `Потеряно: ${lost}. ` : ''}Дом, сундук и день истории остаются с вами. В саду памяти появится камень с этим именем.`), go)));
  ui.el.append(ui.death_); go.focus({ preventScroll: true });
}

