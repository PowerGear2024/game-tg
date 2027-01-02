/** Everything that floats over the world: identity, clock, vitals, tracker, actions, joystick, toasts, streamers. */
import { h, icon, setIcon, setText, clear, round, bar, fmt, clamp } from './dom.js';
import { glyph } from './icons.js';
import { SEASON, WEATHER, VITALS, EMOTES, clockText, cityClock, distText, guestName, nick, xpLevel } from './data.js';
import { t, tText } from '../i18n.js';
import { localizePlace } from '../engine/city-pack.js';
import { putFace } from './studio.js';
import { normalizeLook, outfitOf } from './look.js';

const NS = 'http://www.w3.org/2000/svg';
function ring(r, size, cls = 'ring') {
  const s = document.createElementNS(NS, 'svg'); s.setAttribute('class', cls); s.setAttribute('viewBox', `0 0 ${size} ${size}`);
  const mk = () => { const c = document.createElementNS(NS, 'circle'); c.setAttribute('cx', size / 2); c.setAttribute('cy', size / 2); c.setAttribute('r', r); return c; };
  const a = mk(), b = mk(), len = 2 * Math.PI * r; b.setAttribute('stroke-dasharray', len); b.setAttribute('stroke-dashoffset', len); s.append(a, b);
  s.set = (k) => { const v = (len * (1 - clamp(k, 0, 1))).toFixed(1); if (s._v !== v) { s._v = v; b.style.strokeDashoffset = v; } };
  return s;
}

export class Hud {
  constructor(ui) {
    this.ui = ui; const H = ui.h;
    // identity
    this.xp = ring(26, 56); this.xp.style.setProperty('--c', '#3fa2ff');
    this.face = h('span.face'); this.lvl = h('span.me__lvl', { hidden: true }); this.name = h('span.me__name'); this.cash = h('b'); this.cashRow = h('span.me__cash', { hidden: true }, icon('coin'), this.cash); // nothing is shown before the server has said it: no invented money, season or health
    this.me = h('button.me', { hidden: true, click: () => ui.open('me'), 'aria-label': t('hud.me') }, h('span.me__pic', this.xp, this.face, this.lvl), h('span', h('span.me__name', { cls: 'nm' }), this.cashRow));
    this.name = this.me.querySelector('.nm'); this.name.style.display = 'block';
    // sky
    this.wIcon = icon('sunny', 'none'); this.temp = h('span.sky__temp', { hidden: true }); this.clock = h('span'); this.realDate = h('small.sky__date'); this.season = h('span.sky__season'); this.day = h('span'); this.daySep = h('span.sky__sep', { hidden: true }); this.dayOf = h('span.sky__of'); this.gameClock = h('small.sky__game'); this.dayBox = h('span.sky__day', { hidden: true }, h('span', this.day, this.dayOf), this.gameClock);
    this.place = h('span.sky__place'); this.placePill = h('div.pill.pill--place', { hidden: true }, icon('home'), this.place);
    this.sky = h('button.pill.sky', { hidden: true, click: () => ui.open('journal'), 'aria-label': t('hud.sky') }, this.wIcon, this.temp, this.season, h('span.sky__civil', this.clock, this.realDate), this.daySep, this.dayBox);
    // corner
    this.online = h('span', { hidden: true });
    this.onlineBtn = h('button.pill', { click: () => ui.open('online'), 'aria-label': t('hud.online') }, icon('users'), this.online);
    this.gearBtn = round('gear', t('hud.settings'), () => ui.open('settings'), 'round--gear');
    this.menuBtn = round('menu', t('hud.menu'), () => ui.open('menu'), 'round--menu'); this.mdot = h('span.dot', { hidden: true }); this.menuBtn.append(this.mdot);
    this.corner = h('div.corner', this.onlineBtn, this.cam = round('camera', t('hud.camera'), () => H.onToggleCamera?.(), 'round--cam'), this.gearBtn, this.menuBtn);
    this.qdot = h('span.dot', { hidden: true });
    this.miniBtn = h('button.mini', { click: () => ui.open('map'), 'aria-label': t('hud.map') });
    this.jbtn = round('book', t('hud.journal'), () => ui.open('journal')); this.jbtn.append(this.qdot);
    this.bagBtn = round('bag', t('hud.bag'), () => ui.open('bag'));
    this.housesBtn = round('home', t('hud.houses'), () => ui.open('houses'));
    this.tools = h('div.tools', this.bagBtn, this.jbtn, this.wbtn = round('briefcase', t('hud.work'), () => ui.openJobs()), this.housesBtn, this.crest = round('crest', t('hud.mayor'), () => ui.openMayor(), 'round--crest'));
    this.crest.hidden = true; this.cdot = h('span.dot', { hidden: true }); this.crest.append(this.cdot);
    // vitals
    this.vals = {}; this.vit = {};
    this.vitBar = h('button.vit', { hidden: true, click: () => this.toggleVit(), 'aria-label': t('hud.vitals') });
    for (const [k, name, c] of VITALS) { const r = ring(14, 32), el = h('span.vit__i', { style: { '--c': c }, title: name }, r, icon(k)); this.vit[k] = { el, r }; this.vitBar.append(el); }
    // tracker
    this.arrow = icon('arrow'); this.tText = h('span.track__txt'); this.tSub = h('span.track__sub');
    this.track = h('button.track', { hidden: true, click: () => ui.unguide() || (this.t?.tap ? this.t.tap() : ui.open(this.t?.open || 'journal')) }, h('span.track__dial', this.arrow), h('span.grow', this.tText, this.tSub), this.tSide = h('span.track__side', { hidden: true }));
    // actions
    this.main = h('button.act.act--main', { click: () => H.onInteract?.(), 'aria-label': t('hud.action') }, icon('hand'));
    this.jump = h('button.act.act--jump', { click: () => (this.sitting ? H.onStand?.() : this.weak ? ui.toast(t('vital.noJump'), 'warn') : H.onJump?.()), 'aria-label': t('hud.jump'), title: ui.fine ? t('hud.jumpTitle') : null }, icon('jump'));
    this.emo = h('button.act.act--emote', { click: () => this.toggleEmotes(), 'aria-label': t('hud.emotes') }, icon('smile'));
    this.acts = h('div.acts', this.main, this.jump, this.emo);
    this.pIcon = icon('hand'); this.pLabel = h('span'); this.pHint = h('small'); this.prompt = h('button.prompt', { hidden: true, click: () => H.onInteract?.() }, this.pIcon, h('span', this.pLabel, this.pHint), ui.fine ? h('kbd', 'E') : null);
    this.toasts = h('div.toasts', { role: 'status', 'aria-live': 'polite' }); this.offText = h('span', t('hud.offline')); this.off = h('div.offline', { hidden: true, role: 'alert' }, icon('offline'), this.offText);
    this.el = h('div.hud', this.me, this.sky, this.placePill, this.corner, this.miniBtn, this.tools, this.vitBar, this.track, this._joystick(), this.acts, this.prompt);
    ui.el.append(this.el, this.toasts, this.off);
    document.addEventListener('pointerdown', (e) => {
      if (this.card && !this.card.contains(e.target) && !this.vitBar.contains(e.target)) this.toggleVit(false);
      if (this.emoBox && !this.emoBox.contains(e.target) && !this.emo.contains(e.target)) this.toggleEmotes(false);
    }, true);
  }

  _joystick() {
    const k = h('div.joy__k'), el = this.joy = h('div.joy', icon('up'), icon('up'), icon('up'), icon('up'), k), H = this.ui.h; let id = null, cx = 0, cy = 0, R = 40;
    const send = (x, y) => H.onJoystick?.(x, y);
    const move = (e) => {
      const dx = e.clientX - cx, dy = e.clientY - cy, d = Math.hypot(dx, dy), m = Math.min(1, d / R), a = d ? 1 / d : 0;
      k.style.transform = `translate(${(dx * a * m * R).toFixed(1)}px,${(dy * a * m * R).toFixed(1)}px)`;
      el.classList.toggle('run', m > 0.92); send(dx * a * m, dy * a * m);
    };
    const end = (e) => { if (e.pointerId !== id) return; id = null; el.classList.remove('on', 'run'); k.style.transform = ''; send(0, 0); };
    el.addEventListener('pointerdown', (e) => { if (id !== null) return; e.preventDefault(); id = e.pointerId; try { el.setPointerCapture(id); } catch { /* synthetic */ } const b = el.getBoundingClientRect(); cx = b.left + b.width / 2; cy = b.top + b.height / 2; R = b.width * 0.36; el.classList.add('on'); move(e); });
    el.addEventListener('pointermove', (e) => { if (e.pointerId === id) move(e); });
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end); el.addEventListener('lostpointercapture', end);
    this.stopJoy = () => { if (id !== null) end({ pointerId: id }); };
    return el;
  }

  setSelf(p) {
    this._lastSelf = p; const nm = guestName(p.name || p.nickname); this.me.hidden = !nm; setText(this.name, nm || ''); const x = xpLevel(p); this.lvl.hidden = p.level == null && p.xp == null; if (!this.lvl.hidden) { setText(this.lvl, x.level); this.xp.set(x.frac); }
    const L = this.ui.look; putFace(this.face, L, outfitOf(L, this.ui.season));
    if (p.money != null) this.setMoney(p.money);
  }
  setMoney(n) { const t = fmt(n); if (this.cash._t !== undefined && this.cash._t !== t) { this.cashRow.classList.remove('bump'); void this.cashRow.offsetWidth; this.cashRow.classList.add('bump'); } this.cashRow.hidden = false; setText(this.cash, t); }
  setClock(c) { if (c.hour == null) return; this._gameClockState = c; const gh = c.gameHour ?? c.hour; setText(this.gameClock, `${t('hud.gameClock')} ${clockText({ hour: gh })}`); this.season.hidden = !SEASON[c.season]; setText(this.season, SEASON[c.season] || ''); this.sky.hidden = false; this.realTime(); }
  realTime(now = Date.now()) {
    const zone = this.ui.city?.timeZone || this._gameClockState?.timeZone || 'Europe/Kyiv', key = `${Math.floor(now / 60000)}:${zone}`;
    if (this._realMinute === key) return;
    this._realMinute = key; const c = cityClock(now, zone); this._lastReal = { ...c, zone };
    setText(this.clock, c.time); setText(this.realDate, c.date); this._sky(c.hour);
    this._updateSkyTitle();
  }
  setWeather(w) {
    this._weatherState = w && typeof w === 'object' ? w : null;
    this.w = w?.kind || (typeof w === 'string' ? w : null);
    const hasTemp = w && typeof w === 'object' && typeof w.temp === 'number' && Number.isFinite(w.temp);
    this.temp.hidden = !hasTemp;
    if (hasTemp) { const n = Math.round(w.temp); setText(this.temp, `${n > 0 ? '+' : ''}${n}°`); }
    this._sky(this.hour);
    this._updateSkyTitle();
  }
  _updateSkyTitle() {
    const r = this._lastReal; if (!r) return;
    const lines = [`${r.date} ${r.time} · ${r.zone}`];
    const w = this._weatherState;
    if (w?.kind) {
      const parts = [WEATHER[w.kind] || w.kind];
      if (typeof w.temp === 'number' && Number.isFinite(w.temp)) { const n = Math.round(w.temp); parts.push(`${n > 0 ? '+' : ''}${n}°C`); }
      if (typeof w.windKmh === 'number' && Number.isFinite(w.windKmh)) parts.push(`${Math.round(w.windKmh)} km/h`);
      lines.push(parts.join(' · '));
    }
    if (this._gameClockState) lines.push(`${t('hud.gameClock')}: ${clockText({ hour: this._gameClockState.gameHour ?? this._gameClockState.hour })}`);
    this.sky.title = lines.join('\n');
  }
  _sky(hour) { this.hour = hour; const night = hour < 6 || hour >= 21; this.wIcon.classList.toggle('none', !this.w); if (this.w) setIcon(this.wIcon, night && this.w === 'sunny' ? 'night' : this.w); }
  /** On a phone the name stays for a few seconds after every change; layout.js hides the pill then. */
  setPlace(n) { this._rawPlace = n || ''; const loc = n ? localizePlace(null, n) : ''; this.placePill.hidden = !loc; if (loc) { this.placeNew = true; clearTimeout(this._pt2); this._pt2 = setTimeout(() => { this.placeNew = false; this.ui.lay?.request(); }, 5000); } let show = loc; if (show && innerWidth < 600) show = show.replace(/^(Площадь|Майдан) /, 'пл. ').replace(/^Проспект /, 'пр-т ').replace(/^Улица /, 'ул. ').replace(/^Вулиця /, 'вул. ').replace(/ улица$/, ' ул.').replace(/^(Станция|Станція) метро /, 'м. '); if (this.place.textContent !== (show || '')) { this.placePill.style.maxWidth = this.place.style.fontSize = ''; } setText(this.place, show || ''); } // free size again → layout.js measures it anew
  relabel() {
    this.me.setAttribute('aria-label', t('hud.me'));
    this.sky.setAttribute('aria-label', t('hud.sky'));
    this.onlineBtn.setAttribute('aria-label', t('hud.online'));
    this.cam.setAttribute('aria-label', t('hud.camera'));
    this.gearBtn.setAttribute('aria-label', t('hud.settings'));
    this.menuBtn.setAttribute('aria-label', t('hud.menu'));
    this.miniBtn.setAttribute('aria-label', t('hud.map'));
    this.bagBtn.setAttribute('aria-label', t('hud.bag'));
    this.jbtn.setAttribute('aria-label', t('hud.journal'));
    this.wbtn.setAttribute('aria-label', t('hud.work'));
    this.housesBtn.setAttribute('aria-label', t('hud.houses'));
    this.crest.setAttribute('aria-label', t('hud.mayor'));
    this.vitBar.setAttribute('aria-label', t('hud.vitals'));
    this.main.setAttribute('aria-label', t('hud.action'));
    this.jump.setAttribute('aria-label', this.sitting ? t('hud.stand') : t('hud.jump'));
    if (this.ui.fine) this.jump.title = t('hud.jumpTitle');
    this.emo.setAttribute('aria-label', t('hud.emotes'));
    setText(this.offText, t('hud.offline'));
    for (const [k, name] of VITALS) if (this.vit[k]) this.vit[k].el.title = name;
    if (this.ui.season) setText(this.season, SEASON[this.ui.season] || '');
    if (this._dayNum) this.setDay(this._dayNum, this._dayTotal);
    if (this._gameClockState) this.setClock(this._gameClockState);
    if (this._lastSelf) this.setSelf(this._lastSelf);
    if (this._rawPlace) this.setPlace(this._rawPlace);
    this._realMinute = null; this.realTime();
    if (this.card) this._card();
    if (this.emoBox) { this.toggleEmotes(false); this.toggleEmotes(true); }
    this.compass();
  }
  setDay(d, total) { this._dayNum = d; this._dayTotal = total; this.dayBox.hidden = this.daySep.hidden = !d; setText(this.day, d ? t('hud.storyDay', { n: d }) : ''); setText(this.dayOf, d && total ? `/${total}` : ''); }
  /** On a phone all the buttons live behind one: what waits in the journal and in the office is counted on it. */
  dots() { const n = [this.qdot, this.crest.hidden ? null : this.cdot].reduce((a, d) => a + (d && !d.hidden ? Number(d.textContent) || 0 : 0), 0); setText(this.mdot, n); this.mdot.hidden = !n; }
  setOnline(n) { this.online.hidden = n == null; setText(this.online, n ?? ''); }

  setVitals(v) {
    this.vals = { ...this.vals, ...v };
    for (const [k] of VITALS) { const n = this.vals[k], q = this.vit[k]; q.el.hidden = n == null; if (n == null) continue; this.vitBar.hidden = false; q.r.set(n / 100); const s = (Math.ceil(n / 5) / 20).toFixed(2); if (q.s !== s) { q.s = s; q.el.style.setProperty('--n', s); } q.el.classList.toggle('crit', n <= 12); q.el.classList.toggle('low', n > 12 && n <= 30); }
    this.weak = this.vals.energy != null && this.vals.energy <= 0; this.jump.classList.toggle('weak', this.weak && !this.sitting);
    // all is well: a phone shows the needs as one narrow row. Two limits, so that it does not flicker at the border
    const low = Math.min(...VITALS.map(([k]) => this.vals[k] ?? 100)), well = low >= (this.well ? 40 : 46) && this.vals.canRun !== false; if (well !== this.well) { this.well = well; this.ui.lay?.request(); }
    const few = VITALS.some(([k]) => (this.vals[k] ?? 100) <= 30); if (few !== this.few) { this.few = few; this.vitBar.classList.toggle('few', few); this.ui.lay?.request(); } // a phone shows only what is running low
    if (this.card) this._card();
  }
  /** All the needs with numbers, for the menu of a phone. */
  needs() { return VITALS.filter(([k]) => this.vals[k] != null).map(([k, name, c]) => { const n = Math.round(this.vals[k]); return h('span.needs__i', { cls: n <= 12 ? 'crit' : n <= 30 ? 'low' : '', title: name }, icon(k), bar(n / 100, n <= 12 ? '#d5342b' : c), h('small', name)); }); }
  toggleVit(on = !this.card) { if (!on) { if (this.card) { this.card.remove(); this.card = null; this.ui.lay?.request(); } return; } if (this.card) return; this.card = h('div.vitcard.scroll'); this._card(); this.el.append(this.card); this.ui.lay?.run(); }
  _card() {
    const v = this.vals, worst = VITALS.filter(([k]) => (v[k] ?? 100) <= 30).sort((a, b) => v[a[0]] - v[b[0]])[0];
    clear(this.card, VITALS.filter(([k]) => v[k] != null).map(([k, name, c]) => { const n = Math.round(v[k]); return h('div.vitcard__r', { style: { '--c': n <= 12 ? '#ff5a50' : c } }, icon(k), h('span', name), bar(n / 100, n <= 12 ? '#ff5a50' : c), h('b', n)); }),
      ((L) => (L.length ? h('div.chips', L.map((s) => h('span.chip', s))) : null))([...(v.status || []), v.canRun === false ? t('vital.noRun') : null, v.speed < 0.97 ? t('vital.slowStep', { pct: Math.round((1 - v.speed) * 100) }) : null, v.reward < 0.97 ? t('vital.lessPay', { pct: Math.round((1 - v.reward) * 100) }) : null].filter(Boolean)), h('p.vitcard__tip', worst ? worst[3] : t('vital.good')));
  }

  setTrack(t) {
    this.t = t; this.track.hidden = !t; if (!t) return;
    setText(this.tText, t.text); this.track.classList.toggle('done', Boolean(t.done)); setIcon(this.arrow, t.done ? 'check' : t.target ? 'arrow' : 'scroll'); if (!t.target || t.done) { this._a = null; this.arrow.style.transform = ''; setText(this.tSub, this._sub(t, t.sub || '')); } else this.compass();
  }
  _sub(t, text) { const l = t.until != null && !t.done ? this.ui.left(t.until) : ''; this.track.classList.toggle('late', Boolean(l) && this.ui.hoursTo(t.until) < 1); return [l, text].filter(Boolean).join(', '); }
  /** 5 Hz: arrow, distance and time left only */
  compass() {
    const t_ = this.t, v = this.ui.view(); if (t_ && !t_.target && t_.until != null) setText(this.tSub, this._sub(t_, t_.sub || '')); if (!t_?.target || t_.done || !v) return; const T = this.ui.h.step?.(t_.target) || t_.target; // behind a wall: first the next door
    const dx = T.x - v.x, dz = T.z - v.z, d = Math.hypot(dx, dz), up = T.via ? '' : T.lift > 0 ? t('hud.higher') : T.lift < 0 ? t('hud.lower') : '' /* another floor: the server knows it */, f = v.heading, fx = Math.sin(f), fz = Math.cos(f);
    const ax = (T.ax ?? T.x) - v.x, az = (T.az ?? T.z) - v.z /* the corner to walk to now */, a = Math.round(Math.atan2(-ax * fz + az * fx, ax * fx + az * fz) * 57.3);
    if (this._a !== a) { this._a = a; this.arrow.style.transform = `rotate(${a}deg)`; }
    setText(this.tSub, this._sub(t_, `${t_.note ? t_.note + ', ' : ''}${d < 3 && !up ? (T.via ? T.label || t('hud.doorNear') : T.who ? t('hud.veryNear') : t('hud.arrived')) : `${T.label && T.label !== t_.text && (!t_.note || T.near || T.via || T.label.length < 12) ? T.label + ', ' : ''}${d < 3 ? '' : distText(d)}${up ? (d < 3 ? '' : ', ') + up : ''}`}`));
  }

  setPrompt(p) {
    this.prompt.hidden = !p; this.main.classList.toggle('live', Boolean(p)); setIcon(this.main.firstChild, p?.icon || 'hand');
    if (p) { setIcon(this.pIcon, p.icon); setText(this.pLabel, tText(p.label || '')); setText(this.pHint, tText(p.hint || '')); this.pHint.hidden = !p.hint; const t_ = `${p.label}|${p.hint}`; if (t_ !== this._pt || this._ph) { this._pt = t_; this.ui.lay?.prompt(); } }
    this._ph = !p;
  }
  setSitting(b) { this.sitting = Boolean(b); setIcon(this.jump.firstChild, b ? 'stand' : 'jump'); this.jump.setAttribute('aria-label', b ? t('hud.stand') : t('hud.jump')); this.jump.classList.toggle('up', this.sitting); }

  toggleEmotes(on = !this.emoBox) {
    if (!on) { if (this.emoBox) { this.emoBox.remove(); this.emoBox = null; this.ui.lay?.request(); } return; } if (this.emoBox) return;
    this.emoBox = h('div.emotes', EMOTES.map(([id, label, ic]) => h('button', { click: () => { this.ui.send('emote', { emote: id }); this.toggleEmotes(false); } }, icon(ic), label)));
    this.el.append(this.emoBox); this.ui.lay?.run();
  }

  toast(text, kind = 'info') {
    if (!text) return; let pic = ''; text = tText(String(text).replace(/^(\p{Extended_Pictographic})[\uFE0F\u200D]*\s+/u, (_, e) => { pic = glyph(e, ''); return ''; })); // the server may put an emoji first: our own picture stands for it
    if (this.lastToast?.isConnected && this.lastToast._k === text) return;
    const el = this.lastToast = h('div.toast', { cls: `toast--${kind}` }, icon(pic || { success: 'check', warn: 'alert', warning: 'alert', danger: 'alert', error: 'alert', mail: 'mail', money: 'coin' }[kind] || 'info'), h('span', text)); el._k = text;
    this.toasts.append(el); while (this.toasts.children.length > 4) this.toasts.children[1].remove(); // one after another: layout.js calls start() when a notice gets its place
    const gone = () => { if (el._out) return; el._out = true; el.classList.add('out'); setTimeout(() => { el.remove(); this.ui.lay?.request(); }, 260); }, full = 2600 + Math.min(3200, text.length * 34);
    el.start = () => { if (el._at) return; el._at = performance.now(); setTimeout(gone, full); }; el.hurry = () => { if (el._at) setTimeout(gone, Math.max(0, Math.min(1700, full) - (performance.now() - el._at))); };
    setTimeout(el.start, 7000); this.toasts.firstChild !== el && this.toasts.firstChild.hurry?.(); this.ui.lay?.request();
  }
}
