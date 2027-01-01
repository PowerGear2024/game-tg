/** Care for the player (CONTRACT §8): the banner of a need that is running out, the hospital and the screen «Вы отошли». Owner: LIFE. */
import { h, icon, btn, clear, plural, fmt } from './dom.js';
import { closeDialog } from './talk.js';

const CALM_MS = 20000;            // the first, mild warning goes away by itself
const many = (n, a, b, c) => `${fmt(n)} ${plural(n, a, b, c)}`;
const far = (m) => (m < 1000 ? `${Math.max(1, m)} м` : `${(m / 1000).toFixed(1).replace('.', ',')} км`);

const GOAL = { thirst: 'до воды', hunger: 'до еды', energy: 'до постели', warmth: 'до тепла' };

/** need {key, level 0|2|3|4, text, minutes?, hint?: {label, x, z, dist} | {label, item}} */
export class NeedBanner {
  constructor(ui) { this.ui = ui; this.list = new Map(); this.el = null; }

  show(m) {
    if (m.level) this.list.set(m.key, m); else this.list.delete(m.key);
    if (m.level === 4) { this.list.delete(m.key); this.list.set(m.key, m); } // the server names the worst one last
    this.draw(m.key);
  }

  clear() { this.list.clear(); this.draw(); }

  draw(fresh) {
    clearTimeout(this._t);
    let m = null; for (const x of this.list.values()) if (!m || x.level >= m.level) m = x;
    if (!m) { this.off?.(); this.off = null; this.el?.remove(); this.el = null; return; }
    if (!this.el) { this.el = h('div.need'); this.ui.el.append(this.el); this.off = this.ui.lay.dock(this.el, { want: 420, min: 190, prio: 1 }); }
    const t = m.hint, el = this.el; clear(el); el.dataset.level = m.level; el.setAttribute('role', m.level > 2 ? 'alert' : 'status');
    const worst = m.level === 4 && m.minutes, near = worst && t && !t.item && GOAL[m.key]; // in danger: few words, or the banner hides the person on a small phone
    const say = worst ? `До больницы ${m.minutes} мин${near ? `, ${near} ${far(t.dist)}` : ''}. ` : m.minutes ? `До больницы примерно ${many(m.minutes, 'минута', 'минуты', 'минут')}. ` : '';
    const way = near ? '' : t ? t.item ? `${worst ? t.label.replace(' у вас ', ' ') : t.label}.` : `${t.label}, ${far(t.dist)}.` : '';
    el.append(icon(m.key), h('p', h('b', m.text), h('span', say + way)));
    if (t?.item) el.append(btn('Открыть', () => { const w = this.ui.win; this.ui.open('bag'); if (w.name === 'bag') { w.cur.sel = t.item; w.refresh(); } }, { cls: 'btn--sm' }));
    else if (t) el.append(btn('Путь', () => this.ui.locate({ x: t.x, y: t.y, z: t.z, label: t.label }), { cls: 'btn--sm' }));
    if (m.level === 2) this._t = setTimeout(() => { this.list.delete(m.key); this.draw(); }, CALM_MS);
    if (fresh === m.key) { el.classList.remove('new'); void el.offsetWidth; el.classList.add('new'); }
    this.ui.lay.request();
  }
}

/** death {summary}: nobody is lost for good, an ambulance has come. */
export function showDeath(ui, d) {
  const s = d.summary || d, home = s.wake?.place !== 'clinic'; ui.death_?.remove(); ui.win.close(); closeDialog(ui, true); ui.hud.stopJoy(); ui.need_?.clear();
  const food = Object.values(s.lost?.items || {}).reduce((a, n) => a + n, 0), bill = s.bill?.coins || 0, debt = s.bill?.debt || 0, job = s.job;
  const rows = [bill || !debt ? [s.bill?.text || 'счёт из больницы', bill ? many(bill, 'монета', 'монеты', 'монет') : 'бесплатно'] : null, debt ? [bill ? 'ещё в долг городу' : 'счёт из больницы, в долг', many(debt, 'монета', 'монеты', 'монет')] : null, food ? ['еда из сумки пропала', `${fmt(food)} шт.`] : null, s.xp ? ['опыт', `−${fmt(s.xp)}`] : null].filter(Boolean);
  const wake = () => { go.disabled = true; ui.send('respawn', {}); setTimeout(() => { go.disabled = false; }, 4000); };
  const go = btn(home ? 'Очнуться дома' : 'Очнуться в клинике', wake, { ic: home ? 'home' : 'health', kind: job ? 'quiet' : '' });
  const way = job && btn('Очнуться и идти на работу', () => { if (go.disabled) return; wake(); ui.locate({ x: job.x, y: 0, z: job.z, label: `${job.title}: ${job.placeName}` }); }, { ic: 'briefcase' });
  ui.death_ = h('section.death', { role: 'alertdialog', 'aria-label': 'Вам стало плохо' }, h('div',
    h('div.stone.stone--aid', h('div.stone__in.scroll', icon('health'), h('div.stone__cols',
      h('div', h('h2', 'Вам стало плохо'), h('p.stone__ep', s.causeText ? `Причина: ${s.causeText}. ` : '', home ? 'Скорая успела вовремя, врачи вылечили вас и отвезли домой.' : `Скорая успела вовремя. Вы в клинике${/^клиника$/i.test(s.wake.name || 'клиника') ? '' : ` «${s.wake.name}»`}, вас накормили супом.`, s.visit > 1 ? ' Вы здесь снова: сил теперь меньше.' : '')),
      h('dl', rows.map(([a, b]) => h('div', h('dt', a), h('dd', b))))))),
    h('div.death__after', { cls: job ? 'death__after--job' : '' }, h('p', job ? `Рядом возьмут сразу: ${job.title.toLowerCase()}, ${job.placeName}, ${far(job.dist)}. За смену около ${many(job.shiftPay, 'монеты', 'монет', 'монет')}${debt ? ', долг вернёте частями с зарплаты' : ''}.` : 'Остальные вещи, деньги в банке, дом, сундук и друзья остаются с вами.'), way, go)));
  ui.el.append(ui.death_); (way || go).focus({ preventScroll: true });
}

/** The server has ended a session nobody was using: one tap or key brings the player back. */
export function showAway(ui, text, back) {
  ui.away_?.remove(); ui.win.close(); closeDialog(ui, true); ui.hud.stopJoy(); ui.need_?.clear();
  const [title, ...rest] = (text || 'Вы отошли. Персонаж спит дома. Нажмите, чтобы вернуться').split('. ');
  const go = btn('Вернуться в игру', () => { if (go.disabled) return; go.disabled = true; go.lastChild.textContent = 'Возвращаемся'; back(); }, { ic: 'home' });
  ui.away_ = h('section.death.away', { role: 'alertdialog', 'aria-label': title, click: () => go.click() }, h('div.away__in', icon('bed'), h('h2', title), h('p', `${rest.join('. ')}.`), go));
  go.addEventListener('click', (e) => e.stopPropagation());
  ui.el.append(ui.away_); go.focus({ preventScroll: true }); ui.syncOpen();
}
