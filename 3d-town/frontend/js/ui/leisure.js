/** Cinema (tickets, timetable) and hairdresser (backend/sim/leisure.py). The server says what is on and what it costs; the seconds run down here. */
import { h, icon, btn, coins, bar, fmt, setText } from './dom.js';
import { opId } from './property.js';
import { CATEGORIES } from './look.js';
import { Wardrobe } from './wardrobe.js';
import { nick } from './data.js';

const mmss = (s) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0')}`;
const section = (key) => CATEGORIES.flatMap((c) => c.sections).find((s) => s.key === key);
const CUTS = [{ ...CATEGORIES.find((c) => c.id === 'hair') }, { id: 'beard', label: 'Борода и усы', short: 'Борода', icon: 'face', view: 'face', noHat: true, sections: [section('beard')] }];

export class Leisure {
  constructor(ui) { this.ui = ui; this.c = null; }
  message(m) {
    if (m.view === 'cinema') { this.c = m; this.t0 = performance.now(); if (this.ui.win.name === 'cinema') this.ui.win.refresh('cinema'); else this.ui.open('cinema'); }
    else if (m.view === 'salon') this.salon(m);
    else if (m.view === 'cut') this.cut(m);
    else if (m.view === 'bank') this.ui.open('money', 'bank'); // the door of a bank
    else if (m.view === 'mail') { const c = this.ui.chatUI; c.toggle(true); c.show('dm'); } // post office and letter boxes
  }
  send(cmd, d) { this.ui.send('fun', { cmd, ...d }); }
  /** Seconds since the last word of the server. */
  get past() { return (performance.now() - this.t0) / 1000; }

  // ── hairdresser ──
  salon(m) {
    const ui = this.ui; if (ui.studio) return; if (!m.open) { ui.toast(`Парикмахерская работает с ${m.hours[0]}:00 до ${m.hours[1]}:00`, 'warn'); return; }
    ui.win._drop(); const look = ui.self.look || ui.look, old = structuredClone(look), cats = look.gender === 'f' ? CUTS.slice(0, 1) : CUTS, label = `Стрижка за ${m.price}`;
    const same = (a) => a.hair.style === old.hair.style && String(a.hair.color).toLowerCase() === String(old.hair.color).toLowerCase() && (a.face.beard || 'none') === (old.face.beard || 'none');
    const S = ui.studio = new Wardrobe(ui, look, undefined, { name: nick(ui.self), salon: true, cats, label,
      change: (a) => { const poor = ui.money < m.price; S.save.disabled = Boolean(S.busy) || poor || same(a); setText(S.save.querySelector('span') || S.save, poor ? `Не хватает ${fmt(m.price - ui.money)}` : label); },
      start: (a) => { S.busy = true; S.save.disabled = true; clearTimeout(S.late); S.late = setTimeout(() => { S.busy = false; S.first.change(S.look); }, 5000); this.send('cut', { id: m.id, hair: { style: a.hair.style, color: a.hair.color }, beard: a.face.beard || 'none', op: opId() }); },
      back: () => S.close() });
    S.first.change(S.look); ui.syncOpen();
  }
  cut(m) {
    const S = this.ui.studio; this.ui.toast(m.text, m.ok ? 'success' : 'warn'); if (!S?.first?.salon) return; clearTimeout(S.late); S.busy = false;
    if (!m.ok) { S.first.change(S.look); return; } const hat = S.look.outfits[S.set]?.hat; S.close(); if (hat && hat !== 'none') this.ui.toast('Сейчас причёску прикрывает головной убор. Снять его можно дома у шкафа', 'info');
  }
}

function cinema(ui, w) {
  const L = ui.leis, m = L.c; if (!m) return; const F = Object.fromEntries(m.films.map((f) => [f.id, f])), past = L.past, T = m.ticket, run = [];
  const clock = (sec, words) => { const el = h('span'); run.push(() => setText(el, words(sec - L.past))); return el; };
  const list = m.shows.filter((s) => s.in - past > -14), sel = (!T && list.find((s) => s.n === w.sel)) || (w.sel = null), lack = m.price - ui.money;
  const row = (s) => h('button.pick2', { cls: w.sel === s.n ? 'on' : '', disabled: !m.desk || Boolean(T) || s.left <= 0, 'aria-pressed': String(w.sel === s.n), click: () => { w.sel = w.sel === s.n ? null : s.n; w.render(w, w.arg); } }, h('span.pic.wood', icon('it-projector')),
    h('span.grow', h('h4', F[s.film].title), h('small', F[s.film].about), h('small', h('b', clock(s.in, (q) => (q > 0 ? `через ${mmss(q)}` : 'уже начался'))), s.left > 0 ? `, мест: ${s.left}` : ', мест нет')));
  const mine = !T ? null : h('p.own.wide', icon('it-ticket'), h('span.grow', !T.here ? `У вас билет в другой кинотеатр: ${T.name}` : T.film ? ['Ваш билет: ', h('b', `«${F[T.film].title}»`), clock(T.in, (q) => (q <= 0 ? ', сеанс идёт, место в зале ждёт' : `, начало через ${mmss(q)}. ${m.now.left > L.past && T.in - m.now.left > 1 ? 'Занять кресло можно, когда закончится идущий фильм' : 'Садитесь в любое кресло в зале'}`))] : 'Ваш билет действует на любой ближайший сеанс, садитесь в зале'));
  w.fill({ title: 'Кинотеатр', extra: coins(ui.money, 'coins--own'), body: [mine,
    h('p.told', clock(m.now.left, (q) => (q > 0 ? `Сейчас на экране «${F[m.now.film].title}», ещё ${mmss(q)}` : 'В зале горит свет, скоро новый сеанс'))),
    m.open ? null : h('p.own.wide', icon('clock'), `Касса работает с ${m.hours[0]}:00 до ${m.hours[1]}:00`), m.open && !list.length ? h('p.muted', 'Сегодня сеансов больше нет, касса скоро закроется') : null, list.map(row),
    m.fun == null ? null : [h('h3', `Настроение ${m.fun} из 100`), bar(m.fun / 100, '#7fc04a', 'wish__bar'), h('p.small.muted.told', 'Фильм поднимает настроение. Когда оно хорошее, силы тратятся медленнее')]],
  foot: !m.desk ? null : h('div.row.fun__foot', btn('Буфет', () => L.send('goods', { id: m.id }), { kind: 'quiet', ic: 'basket' }), T ? null : btn(lack > 0 ? `Не хватает ${fmt(lack)}` : sel ? `Билет за ${m.price}` : 'Выберите сеанс', () => { L.send('ticket', { id: m.id, show: sel.n, op: opId() }); }, { ic: sel && lack <= 0 ? 'coin' : null, disabled: !sel || lack > 0 })) });
  clearInterval(w.tick); const beat = () => { if (ui.win.cur !== w) { clearInterval(w.tick); return; } for (const f of run) f(); if (list.some((s) => s.in - L.past <= -14) || m.now.left > 0 && L.past > m.now.left + 31) { clearInterval(w.tick); if (m.desk) L.send('see', { id: m.id }); else w.render(w, w.arg); } }; for (const f of run) f(); w.tick = setInterval(beat, 500);
}
export const LEISURE_SCREENS = { cinema };
