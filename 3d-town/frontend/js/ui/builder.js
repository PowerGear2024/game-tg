/**
 * The workbench of the home editor (js/builder/edit.js): what can be bought or taken from the store room, finishes, helpers, and the
 * buttons for the piece in hand. It only shows what the server sent; the editor sends the commands.
 */
import { h, icon, btn, seg, fmt, clear, setText, plural } from './dom.js';
import { goodsPic } from './goods-art.js';

const CSS = `
.homing #labels-layer, .homing .hud, .homing .chat, .homing .event { display: none !important; }
.hb { position: absolute; inset: 0; pointer-events: none; z-index: 5; } .hb > * { pointer-events: auto; position: absolute; } .hb.away { display: none; }
.hb__top { left: var(--l); right: var(--r); top: var(--t); display: flex; gap: 8px; align-items: center; pointer-events: none; } .hb__top > * { pointer-events: auto; } .hb__top .pill { padding: 0 15px 0 11px; } .hb__top .grow { flex: 1; pointer-events: none; }
.hb__lv { display: flex; border-radius: 22px; background: var(--night); box-shadow: inset 0 0 0 1px var(--night-line); } .hb__lv button { white-space: nowrap; flex: none; min-width: 44px; min-height: 44px; padding: 0 13px; border-radius: 22px; font-weight: 700; font-size: 14px; } .hb__lv .on { background: var(--lantern); color: var(--ink); }
.hb__say { left: 50%; top: calc(var(--t) + 54px); transform: translateX(-50%); width: max-content; max-width: min(440px, calc(100% - var(--l) - var(--r))); padding: 10px 16px; border-radius: 14px; background: var(--night-2); font-weight: 600; font-size: 14.5px; line-height: 1.35; text-align: center; box-shadow: inset 0 0 0 1px var(--night-line); pointer-events: none; } .hb__say.bad { box-shadow: inset 0 0 0 2px #ff7a62; }
.hb__dock { left: 0; right: 0; bottom: 0; color: var(--ink); background: var(--plaster); border-top: 6px solid var(--timber); box-shadow: 0 -3px 0 var(--timber-d), 0 -10px 24px rgba(20, 12, 6, .28); padding: 0 0 var(--safe-bottom); display: flex; flex-direction: column; max-height: 46%; }
.hb__tabs { display: flex; gap: 2px; padding: 6px var(--r) 0 var(--l); overflow-x: auto; scrollbar-width: none; flex: none; } .hb__tabs::-webkit-scrollbar, .hb__strip::-webkit-scrollbar { display: none; }
.hb__tabs button { flex: 1 0 auto; min-height: 46px; padding: 0 11px; display: inline-flex; align-items: center; justify-content: center; gap: 6px; font: 800 14.5px/1 var(--display); color: var(--ink-2); border-bottom: 3px solid transparent; } .hb__tabs .ic { width: 21px; height: 21px; } .hb__tabs .on { color: var(--ink); border-color: var(--roof); } .hb__tabs i { font-style: normal; background: #37691a; color: #fff; border-radius: 10px; min-width: 20px; line-height: 20px; font-size: 12px; text-align: center; padding: 0 5px; }
.hb__body { padding: 8px var(--r) 12px var(--l); min-height: 0; overflow-y: auto; } .hb__strip { display: flex; gap: 8px; overflow-x: auto; margin: 0 calc(-1 * var(--r)) 0 calc(-1 * var(--l)); padding: 2px var(--r) 4px var(--l); scrollbar-width: none; touch-action: pan-x; }
.hb__strip.chips { flex-wrap: nowrap; gap: 4px; padding-bottom: 6px; } .hb__strip.chips button { flex: none; min-height: 44px; padding: 0 13px; border-radius: 12px; font-weight: 700; font-size: 14px; color: var(--ink-2); } .hb__strip.chips .on { background: var(--timber); color: #fff3d6; }
.hb__card { flex: none; width: 98px; min-height: 108px; padding: 7px 5px 8px; border-radius: 12px; background: var(--plaster-hi); box-shadow: inset 0 0 0 1.5px var(--line); display: flex; flex-direction: column; align-items: center; gap: 3px; text-align: center; position: relative; }
.hb__card.on { box-shadow: inset 0 0 0 3px #c08522; background: #ffe9b0; } .hb__card b { font-weight: 700; font-size: 12.5px; line-height: 1.15; min-height: 29px; display: grid; place-items: center; } .hb__card .pic, .hb__card .ic.big { width: 54px; height: 54px; } .hb__card span.p { font-weight: 800; font-size: 13px; display: inline-flex; gap: 4px; align-items: center; } .hb__card span.p .ic { width: 15px; height: 15px; } .hb__card .poor { color: var(--danger); } .hb__card em { position: absolute; right: 5px; top: 5px; font-style: normal; font-weight: 800; font-size: 12px; background: #37691a; color: #fff; border-radius: 9px; padding: 1px 7px; }
.hb__hand { display: flex; gap: 12px; align-items: center; margin-bottom: 8px; } .hb__hand .pic { width: 58px; height: 58px; flex: none; } .hb__hand h3 { font-size: 18px; } .hb__hand p { font-size: 14px; font-weight: 600; color: var(--ink-2); line-height: 1.3; } .hb__hand p.no { color: var(--danger); } .hb__hand p.yes { color: #3f7019; }
.hb__turn { display: flex; gap: 6px; margin-left: auto; } .hb__turn button { width: 48px; height: 48px; border-radius: 13px; background: var(--plaster-hi); box-shadow: inset 0 0 0 2px var(--timber); display: grid; place-items: center; font: 800 14px/1 var(--display); } .hb__turn .flip .ic { transform: scaleX(-1); } .hb__turn .ic { width: 24px; height: 24px; }
.hb .tiers { margin: 0 0 8px; } .hb .tiers button { background: var(--plaster-hi); color: var(--ink); box-shadow: inset 0 0 0 1.5px var(--line); min-height: 46px; } .hb .tiers .on { background: #ffe9b0; box-shadow: inset 0 0 0 3px #c08522; }
.hb .sws { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; gap: 2px; margin: 0 0 6px -5px; } .hb .sws::-webkit-scrollbar { display: none; } .hb .sws > * { flex: none; } .hb .row { margin-top: 2px; } .hb .row + .row { margin-top: 8px; }
.hb__mat { flex: none; min-height: 50px; padding: 5px 14px; border-radius: 12px; background: var(--plaster-hi); box-shadow: inset 0 0 0 1.5px var(--line); font-weight: 700; font-size: 14px; text-align: left; } .hb__mat small { display: block; font-size: 12.5px; color: var(--ink-2); font-weight: 600; } .hb__mat.on { background: #ffe9b0; box-shadow: inset 0 0 0 3px #c08522; }
.hb__none { padding: 10px 2px 14px; font-size: 15px; line-height: 1.4; color: var(--ink-2); font-weight: 600; } .hb__field { display: flex; gap: 8px; margin-top: 8px; } .hb__field input { flex: 1; min-width: 0; min-height: 46px; border-radius: 12px; border: 2px solid #a5774a; background: var(--plaster-hi); padding: 0 13px; font-size: 16px; font-weight: 600; }
.hb__plan { flex: none; width: 168px; padding: 9px 11px 10px; border-radius: 12px; background: var(--plaster-hi); box-shadow: inset 0 0 0 1.5px var(--line); text-align: left; } .hb__plan.on { box-shadow: inset 0 0 0 3px #c08522; background: #ffe9b0; } .hb__plan b { font: 800 15px/1.2 var(--display); display: block; } .hb__plan small { font-size: 12.5px; font-weight: 600; color: var(--ink-2); display: block; line-height: 1.3; } .hb__plan svg { display: block; width: 100%; height: 66px; margin-bottom: 6px; }
.hb__lab { font: 800 14px/1 var(--display); margin: 8px 0 7px; } .hb__body > .hb__lab:first-child { margin-top: 2px; }
@container ui (max-width: 459px) { .hb__tabs .ic { display: none; } .hb__tabs button { padding: 0 6px; } }
@container ui (max-height: 520px) and (min-width: 560px) { .hb__dock { left: auto; top: 0; right: 0; width: min(350px, 48%); max-height: none; border-top: 0; border-left: 6px solid var(--timber); padding: 0 var(--safe-right) 0 0; } .hb__tabs { padding: 4px 8px 0; } .hb__tabs button { flex: 1 0 auto; padding: 0 8px; font-size: 13.5px; } .hb__body { padding: 6px 12px 10px; flex: 1; } .hb__strip { margin: 0 -12px; padding-inline: 12px; } .hb__top { right: calc(min(350px, 48%) + 10px); } .hb__say { left: calc((100% - min(350px, 48%)) / 2); max-width: calc(100% - min(350px, 48%) - 24px); } .hb__strip.goods { flex-wrap: wrap; } }
@container ui (min-width: 900px) and (min-height: 521px) { .hb__dock { left: 50%; transform: translateX(-50%); right: auto; width: min(880px, 94%); border: 6px solid var(--timber); border-bottom: 0; border-radius: 18px 18px 0 0; } }
`;

export class Dock {
  constructor(edit) {
    this.E = edit; this.ui = edit.app.uiReal; this.tab = 'shop'; this.step = 90; this.group = edit.cat.groups[0].id; this.tier = 0; this.part = 'wall';
    if (!document.getElementById('home-css')) document.head.append(h('style', { id: 'home-css' }, CSS));
    this.lv = h('div.hb__lv', { role: 'radiogroup', 'aria-label': 'Этаж' }); this.money = h('span.pill'); this.note = h('div.hb__say', { hidden: true, role: 'status' }); this.tabs = h('div.hb__tabs', { role: 'tablist' }); this.body = h('div.hb__body.scroll');
    this.el = h('div.hb', h('div.hb__top', h('button.pill', { click: () => edit.close() }, icon('back'), 'Готово'), h('span.grow'), this.lv, this.money), this.note, h('div.hb__dock', this.tabs, this.body));
    this.ui.el.append(this.el); this.ui.el.classList.add('homing'); this.render();
    if (this.say1()) this.say('Коснитесь вещи, чтобы передвинуть её, или выберите новую внизу');
  }
  say1() { try { const k = 'town.ui.home1'; if (localStorage.getItem(k)) return false; localStorage.setItem(k, '1'); } catch { /* private mode */ } return true; }
  close() { clearTimeout(this._n); this.el.remove(); this.ui.el.classList.remove('homing'); this.ui.lay?.request(); }
  away(on) { if (this._aw === on) return; this._aw = on; this.el.classList.toggle('away', on); }
  say(text, bad = false) { this.note.hidden = !text; setText(this.note, text || ''); this.note.classList.toggle('bad', bad); clearTimeout(this._n); this._n = setTimeout(() => { this.note.hidden = true; }, bad ? 4200 : 3400); }

  cash() { const t = fmt(this.ui.money || 0); if (this._c !== t) { this._c = t; clear(this.money, icon('coin'), t); } }
  render() {
    const E = this.E, D = E.data; if (E.closed) return; const L = E.rec.levels;
    this.cash(); clear(this.lv, L.length > 1 ? L.map((l) => h('button', { role: 'radio', 'aria-checked': String(l.level === E.level), cls: l.level === E.level ? 'on' : '', click: () => E.setLevel(l.level) }, `${l.level + 1} этаж`)) : null); this.lv.hidden = L.length < 2;
    const keep = [...this.body.querySelectorAll('.hb__strip')].map((x) => x.scrollLeft), top = this.body.scrollTop, hand = Boolean(E.ghost), store = Object.values(D.own).reduce((a, n) => a + n, 0) + D.stored.length;
    this.tabs.hidden = hand; if (!hand) clear(this.tabs, [['shop', 'Мебель', 'it-armchair'], ['store', 'Кладовая', 'chest', store], ['finish', 'Ремонт', 'it-paint'], D.owner ? ['people', 'Помощники', 'users'] : null].filter(Boolean).map(([id, t, ic, n]) => h('button', { role: 'tab', 'aria-selected': String(this.tab === id), cls: this.tab === id ? 'on' : '', click: () => { if (E.look) E.unlook(); this.tab = id; this.sel = null; this.render(); } }, icon(ic), t, n ? h('i', n) : null)));
    clear(this.body, hand ? this._hand() : { shop: this._shop, store: this._store, finish: this._finish, people: this._people }[this.tab].call(this));
    if (this._was === (hand ? 'hand' : this.tab)) { [...this.body.querySelectorAll('.hb__strip')].forEach((x, i) => { x.scrollLeft = keep[i] || 0; }); this.body.scrollTop = top; } this._was = hand ? 'hand' : this.tab;
  }
  _pic(kind, name) { return goodsPic(`furniture:${kind}`, name); }

  // ── what is in hand ──
  _hand() {
    const E = this.E, g = E.ghost, f = g.f, k = E.cat.kinds[f.kind], src = g.src, D = E.data, busy = Boolean(E.busy), wall = k.on === 'wall', bought = !g.fresh && D.bought[g.id];
    this.why = h('p'); const price = src?.good && !src.own ? D.price[f.kind][this.tier] : 0, poor = price > this.ui.money; this.go = null;
    const head = h('div.hb__hand', this._pic(f.kind, k.name), h('div', h('h3', k.name), this.why), h('div.hb__turn', wall ? null : [h('button.flip', { 'aria-label': 'Повернуть влево', click: () => E.rotate(1) }, icon('rotate')), h('button', { 'aria-label': 'Повернуть вправо', click: () => E.rotate(-1) }, icon('rotate')), h('button', { 'aria-label': `Шаг поворота ${this.step} градусов`, click: () => { this.step = { 90: 45, 45: 15, 15: 90 }[this.step]; this.render(); } }, `${this.step}°`)]));
    const out = [head];
    if (src?.good && !src.own) {
      out.push(h('div.tiers', { role: 'radiogroup', 'aria-label': 'Качество' }, D.tiers.map((t, i) => h('button', { role: 'radio', 'aria-checked': String(i === this.tier), cls: i === this.tier ? 'on' : '', click: () => { this.tier = i; E.bring({ ...src, good: `furniture:${f.kind}:${t.id}` }); } }, h('b', t.name.replace(' работа', '')), h('span', fmt(D.price[f.kind][i]))))));
    }
    if (src?.good) out.push(h('div.sws', { role: 'radiogroup', 'aria-label': 'Цвет' }, [k.colors[k.tint2 ? 1 : 0], ...E.cat.tint].map((c, i) => h('button.swt', { role: 'radio', 'aria-label': `Цвет ${i + 1}`, 'aria-checked': String((src.tint ?? -1) === i - 1), cls: (src.tint ?? -1) === i - 1 ? 'on' : '', click: () => E.bring({ ...src, tint: i ? i - 1 : null }) }, h('i', { style: { '--c': c } })))));
    this.go = btn(busy ? 'Секунду' : poor ? `Не хватает ${fmt(price - this.ui.money)}` : price ? `Купить за ${fmt(price)}` : g.fresh ? 'Поставить' : 'Поставить сюда', () => E.confirm(), { ic: price ? 'basket' : 'check', disabled: busy || poor });
    out.push(h('div.row', btn('Отмена', () => E.cancel(), { kind: 'quiet', disabled: busy }), this.go));
    if (!g.fresh) out.push(h('div.row', btn('В кладовую', () => E.store(), { kind: 'quiet', ic: 'chest', disabled: busy }), bought?.mine ? btn(this.sure ? `Продать за ${fmt(bought.sell)}?` : `Продать за ${fmt(bought.sell)}`, () => { if (this.sure) { this.sure = false; E.sell(); } else { this.sure = true; this.render(); } }, { kind: this.sure ? 'danger' : 'quiet', ic: 'coin', disabled: busy }) : null));
    else if (price > D.threshold) out.push(h('p.hb__none', { style: { padding: '8px 2px 0', fontSize: '13.5px' } }, 'Дорогую покупку подтверждает губернатор: монеты отложим, после его ответа вещь будет в кладовой.'));
    if (g.fresh) this.sure = false; this._state(); return out;
  }
  _state() { const g = this.E.ghost; if (!g || !this.why) return; const w = g.why, t = this.E.busy === 'settle' ? 'Готово' : w || (g.fresh || g.moved ? 'Здесь можно поставить' : 'Потяните вещь пальцем'); setText(this.why, t); this.why.className = w ? 'no' : 'yes'; }
  /** Called on every step of a drag: only the text changes. */
  state() { this._state(); }

  // ── shelves ──
  _shop() {
    const E = this.E, D = E.data, K = Object.entries(E.cat.kinds).filter(([id, k]) => k.group === this.group && D.price[id]);
    return [h('div.hb__strip.chips', { role: 'tablist', 'aria-label': 'Отделы' }, E.cat.groups.map((g) => h('button', { role: 'tab', 'aria-selected': String(g.id === this.group), cls: g.id === this.group ? 'on' : '', click: () => { this.group = g.id; this._was = ''; this.render(); } }, g.name))),
      h('div.hb__strip.goods', K.map(([id, k]) => { const p = D.price[id][0], n = D.tiers.reduce((a, t) => a + (D.own[`furniture:${id}:${t.id}`] || 0), 0); return h('button.hb__card', { click: () => { this.tier = 0; E.bring({ kind: id, good: `furniture:${id}:${D.tiers[0].id}` }); } }, this._pic(id, k.name), h('b', k.name), h('span.p', { cls: p > this.ui.money ? 'poor' : '' }, icon('coin'), fmt(p)), n ? h('em', `есть ${n}`) : null); }))];
  }
  _store() {
    const E = this.E, D = E.data, own = Object.entries(D.own).map(([gid, n]) => { const [, kind, t] = gid.split(':'); return { gid, kind, n, tier: D.tiers.find((x) => x.id === t) }; }).filter((x) => E.cat.kinds[x.kind]);
    if (!own.length && !D.stored.length) return h('p.hb__none', 'Здесь лежат купленные и убранные вещи. Пока пусто.');
    return h('div.hb__strip.goods', own.map((x) => h('button.hb__card', { click: () => E.bring({ kind: x.kind, good: x.gid, own: true }) }, this._pic(x.kind), h('b', E.cat.kinds[x.kind].name), h('span.p', x.tier?.name.replace(' работа', '') || ''), x.n > 1 ? h('em', x.n) : null)),
      D.stored.filter((s) => E.cat.kinds[s.kind]).map((s) => h('button.hb__card', { click: () => E.bring({ kind: s.kind, stored: s }) }, this._pic(s.kind), h('b', E.cat.kinds[s.kind].name), h('span.p', 'из дома'))));
  }

  // ── finishes ──
  pickRoom(id) { const E = this.E; if (E.look) E.unlook(); this.room = id; this.sel = null; this.render(); }
  done(what) { if (what === 'finish') this.sel = null; }
  _finish() {
    const E = this.E, D = E.data, here = D.rooms.filter((r) => r.level === E.level); if (!here.some((r) => r.id === this.room)) this.room = here.find((r) => `${E.b}/${r.id}` === E.app.me.room)?.id || here[0]?.id; const R = here.find((r) => r.id === this.room); if (!R) return null;
    const rec = E.floor.rooms.find((r) => r.id === `${E.b}/${R.id}`), P = this.part, mats = E.cat[P === 'wall' ? 'walls' : 'floors'], cols = E.cat[P === 'wall' ? 'wallColors' : 'floorColors'], now = { m: rec[`${P}Mat`], c: rec[`${P}Color`] }, S = this.sel || now, price = (m) => R.price[P][mats.find((x) => x.id === m)?.tier];
    const pick = (o) => { const n = { m: S.m || mats[0].id, c: cols.includes(S.c) ? S.c : cols[0], ...o }; this.sel = n; E.preview(R.id, P, n.m, n.c); this.render(); }, cost = this.sel ? price(S.m) : 0, lack = cost - this.ui.money, same = !this.sel || (S.m === now.m && S.c === now.c);
    return [h('div.hb__strip.chips', { 'aria-label': 'Комнаты' }, here.map((r) => h('button', { cls: r.id === R.id ? 'on' : '', click: () => this.pickRoom(r.id) }, r.name))),
      seg([['wall', 'Стены'], ['floor', 'Пол']], P, (v) => { if (E.look) E.unlook(); this.part = v; this.sel = null; this.render(); }, 'Что меняем'),
      h('div.hb__strip', { style: { marginTop: '9px' } }, mats.map((m) => h('button.hb__mat', { cls: S.m === m.id ? 'on' : '', 'aria-pressed': String(S.m === m.id), click: () => pick({ m: m.id }) }, m.name, h('small', `${fmt(price(m.id))} ${plural(price(m.id), 'монета', 'монеты', 'монет')}`)))),
      h('div.sws', { role: 'radiogroup', 'aria-label': 'Цвет' }, cols.map((c, i) => h('button.swt', { role: 'radio', 'aria-label': `Цвет ${i + 1}`, 'aria-checked': String(S.c === c), cls: S.c === c ? 'on' : '', click: () => pick({ c }) }, h('i', { style: { '--c': c } })))),
      this.sel ? h('div.row', btn('Вернуть как было', () => { E.unlook(); this.sel = null; this.render(); }, { kind: 'quiet', disabled: Boolean(E.busy) }), btn(E.busy ? 'Секунду' : same ? 'Так уже есть' : lack > 0 ? `Не хватает ${fmt(lack)}` : `Сделать за ${fmt(cost)}`, () => E.finish({ room: R.id, part: P, m: S.m, c: S.c }), { ic: 'it-paint', disabled: Boolean(E.busy) || same || lack > 0 })) : null];
  }

  _people() {
    const E = this.E, L = E.data.helpers; const f = h('input', { type: 'text', inputmode: 'numeric', maxlength: 7, placeholder: 'ID жителя', 'aria-label': 'ID жителя', on: { keydown: (e) => { if (e.key !== 'Escape') e.stopPropagation(); } } });
    return [h('p.hb__none', { style: { paddingBottom: '2px' } }, `Помощники могут расставлять мебель и делать ремонт в вашем доме, пока вы не передумаете. Можно до ${E.data.limits.helpers} человек.`), L.map((p) => h('div.li', icon('users'), h('span.grow', h('h4', p.name || `ID ${p.pid}`), h('p', `ID ${p.pid}`)), btn('Убрать', () => E.helper(p.pid, false), { kind: 'quiet', cls: 'btn--sm' }))),
      h('div.hb__field', f, btn('Разрешить', () => { const n = Number(f.value.replace(/\D/g, '')); if (n) E.helper(n, true); else this.say('Введите ID жителя: он написан в его карточке', true); }, {}))];
  }
}

const TINT = { living: '#f0c987', kitchen: '#e9b28d', dining: '#edbf96', bath: '#a9cbd6', bedroom_main: '#c9b6d9', bedroom_2: '#d8c6e2', study: '#b9c99a', hall: '#dccaa4', corridor: '#e2d3b2', storage: '#c9b99a', greenhouse: '#a8c98a' };
/** Both storeys of a plan side by side. */
function planArt(p) {
  const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'), w = p.w + 0.8, d = p.d + 0.4; s.setAttribute('viewBox', `${-w / 2} ${-d / 2} ${w * p.draw.length} ${d}`); s.setAttribute('aria-hidden', 'true');
  p.draw.forEach((L, i) => { for (const [t, x0, z0, x1, z1] of L) { const r = document.createElementNS(NS, 'rect'); r.setAttribute('x', x0 + i * w); r.setAttribute('y', z0); r.setAttribute('width', x1 - x0); r.setAttribute('height', z1 - z0); r.setAttribute('fill', TINT[t] || '#dccaa4'); r.setAttribute('stroke', '#74482a'); r.setAttribute('stroke-width', '.16'); s.append(r); } }); return s;
}
const TABS = [['plan', 'Проект', 'home'], ['roof', 'Крыша', 'up'], ['wall', 'Стены', 'it-brick'], ['colors', 'Цвета', 'it-paint']], PAINT = { wallColor: 'Стены', roofColor: 'Крыша', doorColor: 'Дверь и ставни' };

/** The same workbench for a house that is not built yet (js/builder/design.js). */
export class DesignDock {
  constructor(D) {
    this.D = D; this.ui = D.app.uiReal; this.tab = 'plan'; if (!document.getElementById('home-css')) document.head.append(h('style', { id: 'home-css' }, CSS));
    this.lv = h('div.hb__lv', { role: 'radiogroup', 'aria-label': 'Что показать' }); this.tabs = h('div.hb__tabs', { role: 'tablist' }); this.body = h('div.hb__body.scroll'); this.dock = h('div.hb__dock', this.tabs, this.body);
    this.el = h('div.hb', h('div.hb__top', h('button.pill', { click: () => D.close(null) }, icon('back'), 'Назад'), h('span.grow'), this.lv), this.dock); this.ui.el.append(this.el); this.ui.el.classList.add('homing'); this.render();
  }
  free() { const r = this.dock.getBoundingClientRect(); return r.top < 60 ? [r.left / 2, innerHeight * 0.55] : [innerWidth / 2, (r.top + 50) / 2]; }
  close() { this.el.remove(); this.ui.el.classList.remove('homing'); this.ui.lay?.request(); }
  render() {
    const D = this.D, d = D.d, C = D.cat, keep = [...this.body.querySelectorAll('.hb__strip')].map((x) => x.scrollLeft), was = this._was === this.tab; this._was = this.tab;
    clear(this.lv, [['out', 'Снаружи'], [0, '1 этаж'], [1, '2 этаж']].map(([v, t]) => h('button', { role: 'radio', 'aria-checked': String(D.view === v), cls: D.view === v ? 'on' : '', click: () => D.look(v) }, t)));
    clear(this.tabs, TABS.map(([id, t, ic]) => h('button', { role: 'tab', 'aria-selected': String(this.tab === id), cls: this.tab === id ? 'on' : '', click: () => { this.tab = id; this.render(); } }, icon(ic), t)));
    const pick = (list, key, only) => h('div.hb__strip', list.filter((x) => !only || only.includes(x.id)).map((x) => h('button.hb__mat', { cls: d[key] === x.id ? 'on' : '', 'aria-pressed': String(d[key] === x.id), click: () => D.set({ [key]: x.id }) }, x.name)));
    clear(this.body, { plan: () => [h('div.hb__strip', D.plans.map((p) => h('button.hb__plan', { cls: d.plan === p.id ? 'on' : '', 'aria-pressed': String(d.plan === p.id), title: p.text, click: () => D.set({ plan: p.id }) }, planArt(p), h('b', p.name), h('small', `${p.m2} м², ${p.rooms} ${plural(p.rooms, 'комната', 'комнаты', 'комнат')}`)))), h('div.hb__lab', 'Крыльцо'), pick(C.porches, 'porch', D.fit[d.plan])],
      roof: () => [h('div.hb__lab', 'Форма'), pick(C.roofs, 'roof'), h('div.hb__lab', 'Покрытие'), pick(C.roofMats, 'roofMat')], wall: () => [h('div.hb__lab', 'Из чего стены'), pick(C.walls, 'wall')],
      colors: () => Object.entries(PAINT).map(([k, t]) => [h('div.hb__lab', t), h('div.sws', { role: 'radiogroup', 'aria-label': t }, (D.palette[k] || []).map((q) => h('button.swt', { role: 'radio', 'aria-label': q.n, title: q.n, 'aria-checked': String(d.colors[k] === q.c), cls: d.colors[k] === q.c ? 'on' : '', click: () => D.set({ colors: { ...d.colors, [k]: q.c } }) }, h('i', { style: { '--c': q.c } }))))]) }[this.tab](),
      h('div.row', { style: { marginTop: '10px' } }, btn('Выбрать этот дом', () => D.ok(), { ic: 'check' })));
    if (was) [...this.body.querySelectorAll('.hb__strip')].forEach((x, i) => { x.scrollLeft = keep[i] || 0; });
  }
}
