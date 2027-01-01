/** Care for the player (CONTRACT §8): the banner of a need that is running out, the hospital and the screen «Вы отошли». Owner: LIFE. */
import { h, icon, btn, clear, plural, fmt } from './dom.js';
import { closeDialog } from './talk.js';
import { t, pluralForms, getLang } from '../i18n.js';

const CALM_MS = 20000;            // the first, mild warning goes away by itself
const READ_S = 8, REST_S = { 3: 60, 4: 30 }; // a banner over the task line folds after 8 seconds in sight and comes back later; the red ring stays
const many = (n, key) => `${fmt(n)} ${pluralForms(n, t(`${key}.one`), t(`${key}.few`), t(`${key}.many`))}`;
const far = (m) => (m < 1000 ? `${Math.max(1, m)} ${t('ui.meter')}` : `${(m / 1000).toFixed(1).replace('.', getLang() === 'en' ? '.' : ',')} ${t('ui.km')}`);

const goalText = (k) => (['thirst', 'hunger', 'energy', 'warmth'].includes(k) ? t(`need.goal.${k}`) : '');

/** need {key, level 0|2|3|4, text, minutes?, hint?: {label, x, z, dist} | {label, item}} */
export class NeedBanner {
  constructor(ui) { this.ui = ui; this.list = new Map(); this.el = null; this.top = ''; this.seen = 0; }

  show(m) {
    if (m.level) this.list.set(m.key, m); else this.list.delete(m.key);
    if (m.level === 4) { this.list.delete(m.key); this.list.set(m.key, m); } // the server names the worst one last
    this.draw(m.key);
  }

  clear() { this.list.clear(); this.draw(); }

  _show() { this.rest = 0; this.seen = 0; this.el.hidden = false; this.ui.lay.request(); }
  /** Twice a second: counts the time in sight and steps aside when it stands on the way of the player. */
  _fold() {
    const el = this.el, ui = this.ui, now = performance.now(); if (!el || document.hidden) return;
    if (el.hidden) { if (ui.goal) this.rest = Math.max(this.rest, now + 10000); else if (now > this.rest) this._show(); return; } // on the way to the water the arrow is the help
    if (el.classList.contains('off') || ui.el.dataset.open) return; const over = ui.el.querySelector('.hud > .veil, .shift.veil');
    if ((this.seen += 0.5) < READ_S || !over) return; const level = Number(el.dataset.level);
    if (level < 3) { for (const [k, m] of this.list) if (m.level < 3) this.list.delete(k); return this.draw(); }
    this._rest(level);
  }
  _rest(level) { this.rest = performance.now() + (REST_S[level] || 60) * 1000; this.el.hidden = true; this.ui.lay.request(); }

  draw(fresh) {
    clearTimeout(this._t);
    const now = this.ui.goal ? null : this.ui.taskLine(), told = (x) => x.level === 2 && (now?.care || now?.open === 'bag' && x.hint?.item); // the line above already says: eat, or open the bag
    let m = null; for (const x of this.list.values()) if (!told(x) && (!m || x.level >= m.level)) m = x;
    if (!m) { clearInterval(this._tick); this._tick = 0; this.top = ''; this.off?.(); this.off = null; this.el?.remove(); this.el = null; return; }
    if (!this.el) { this.el = h('div.need'); this.ui.el.append(this.el); this.off = this.ui.lay.dock(this.el, { want: 420, min: 190, prio: 1, deep: 9 /* without room it takes the place of the clock and the small map for its 8 seconds */ }); this._tick = setInterval(() => this._fold(), 500); }
    if (this.top !== `${m.key}${m.level}`) { this.top = `${m.key}${m.level}`; this._show(); } // something new or worse: at once
    const t_ = m.hint, el = this.el; clear(el); el.dataset.level = m.level; el.setAttribute('role', m.level > 2 ? 'alert' : 'status');
    const worst = m.level === 4 && m.minutes, near = worst && t_ && !t_.item && goalText(m.key); // in danger: few words, or the banner hides the person on a small phone
    const say = worst ? `${t('need.hospShort', { m: m.minutes })}${near ? `, ${near} ${far(t_.dist)}` : ''}. ` : m.minutes ? t('need.hospApprox', { m: many(m.minutes, 'ui.mins') }) : '';
    const way = near ? '' : t_ ? t_.item ? `${worst ? t_.label.replace(' у вас ', ' ') : t_.label}.` : `${t_.label}, ${far(t_.dist)}.` : '';
    el.append(icon(m.key), h('p', h('b', m.text), h('span', say + way)));
    if (t_?.item) el.append(btn(t('ui.open'), () => { const w = this.ui.win; this.ui.open('bag'); if (w.name === 'bag') { w.cur.sel = t_.item; w.refresh(); } }, { cls: 'btn--sm' }));
    else if (t_) el.append(btn(t('ui.path'), () => { this.ui.guide(t_); this._rest(m.level); }, { cls: 'btn--sm' }));
    if (m.level === 2) this._t = setTimeout(() => { this.list.delete(m.key); this.draw(); }, CALM_MS);
    if (fresh === m.key) { el.classList.remove('new'); void el.offsetWidth; el.classList.add('new'); }
    this.ui.lay.request();
  }
}

/** death {summary}: nobody is lost for good, an ambulance has come. */
export function showDeath(ui, d) {
  const s = d.summary || d, home = s.wake?.place !== 'clinic'; ui.death_?.remove(); ui.win.close(); closeDialog(ui, true); ui.hud.stopJoy(); ui.need_?.clear();
  const food = Object.values(s.lost?.items || {}).reduce((a, n) => a + n, 0), bill = s.bill?.coins || 0, debt = s.bill?.debt || 0, job = s.job;
  const rows = [bill || !debt ? [s.bill?.text || t('death.bill'), bill ? many(bill, 'ui.coins') : t('ui.free')] : null, debt ? [bill ? t('death.debtMore') : t('death.debtOnly'), many(debt, 'ui.coins')] : null, food ? [t('death.foodLost'), `${fmt(food)} ${t('ui.pcs')}`] : null, s.xp ? [t('death.xp'), `−${fmt(s.xp)}`] : null].filter(Boolean);
  const wake = () => { go.disabled = true; ui.send('respawn', {}); setTimeout(() => { go.disabled = false; }, 4000); };
  const go = btn(home ? t('death.wakeHome') : t('death.wakeClinic'), wake, { ic: home ? 'home' : 'health', kind: job ? 'quiet' : '' });
  const way = job && btn(t('death.wakeJob'), () => { if (go.disabled) return; wake(); ui.guide({ x: job.x, y: 0, z: job.z, label: `${job.title}: ${job.placeName}` }); }, { ic: 'briefcase' });
  ui.death_ = h('section.death', { role: 'alertdialog', 'aria-label': t('death.title') }, h('div',
    h('div.stone.stone--aid', h('div.stone__in.scroll', icon('health'), h('div.stone__cols',
      h('div', h('h2', t('death.title')), h('p.stone__ep', s.causeText ? t('death.cause', { text: s.causeText }) : '', home ? t('death.home') : t('death.clinic', { name: /^клиника$/i.test(s.wake.name || 'клиника') ? '' : ` «${s.wake.name}»` }), s.visit > 1 ? t('death.again') : '')),
      h('dl', rows.map(([a, b]) => h('div', h('dt', a), h('dd', b))))))),
    h('div.death__after', { cls: job ? 'death__after--job' : '' }, h('p', job ? t('death.jobHint', { title: job.title.toLowerCase(), place: job.placeName, dist: far(job.dist), pay: many(job.shiftPay, 'ui.coins'), debt: debt ? t('death.debtHint') : '' }) : t('death.kept')), way, go)));
  ui.el.append(ui.death_); (way || go).focus({ preventScroll: true });
}

/** The server has ended a session nobody was using: one tap or key brings the player back. */
export function showAway(ui, text, back) {
  ui.away_?.remove(); ui.win.close(); closeDialog(ui, true); ui.hud.stopJoy(); ui.need_?.clear();
  const [title, ...rest] = (text || t('away.default')).split('. ');
  const go = btn(t('ui.returnGame'), () => { if (go.disabled) return; go.disabled = true; go.lastChild.textContent = t('ui.returning'); back(); }, { ic: 'home' });
  ui.away_ = h('section.death.away', { role: 'alertdialog', 'aria-label': title, click: () => go.click() }, h('div.away__in', icon('bed'), h('h2', title), h('p', `${rest.join('. ')}.`), go));
  go.addEventListener('click', (e) => e.stopPropagation());
  ui.el.append(ui.away_); go.focus({ preventScroll: true }); ui.syncOpen();
}

/** After «Выйти»: the splash again (a copy made at the start), with the way back. */
export function showLeft(ui) {
  ui.win.close(); closeDialog(ui, true); ui.hud.stopJoy(); ui.need_?.clear(); const p = ui.plate, back = () => location.reload();
  if (!p?.querySelector('.bs-btn')) return showAway(ui, t('away.leftShort'), back);
  p.classList.remove('gone'); p.classList.add('err', 'retry'); p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', t('away.leftAria')); for (const a of ['aria-valuemin', 'aria-valuemax', 'aria-valuenow']) p.removeAttribute(a);
  const q = (s) => p.querySelector(s); q('#splash-status').textContent = t('away.leftTitle'); q('.bs-tip').textContent = t('away.leftHint'); q('.bs-tip').classList.remove('off'); for (const i of p.querySelectorAll('.bs-cam img')) i.classList.add('on');
  const b = q('.bs-btn'); b.textContent = t('ui.signIn'); b.addEventListener('click', back); ui.away_ = p; document.body.append(p); b.focus({ preventScroll: true }); ui.syncOpen();
}
