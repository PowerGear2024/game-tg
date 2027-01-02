/**
 * UI facade (CONTRACT §10). Setters only store data and repaint what is visible;
 * dialog/card/house/shop/chest/cook/invite/death open something. Screens can be opened with ui.open(name).
 */
import { mountSprite } from './icons.js';
import { mountArt } from './art.js';
import { splashProgress, hideSplash } from './splash.js';
import { setText, h, fmt } from './dom.js';
import { loadItems, loadResidents, leftText, resident, townNo } from './data.js';
import { lx, t } from '../i18n.js';
import { normalizeLook } from './look.js';
import { Hud } from './hud.js';
import { Chat } from './chat.js';
import { Windows } from './windows.js';
import { SCREENS, WIDE } from './screens.js';
import { TownMap } from './map.js';
import { CityMap } from './citymap.js';
import { showDialog, closeDialog, showDay, showKnock, showEvent } from './talk.js';
import { NeedBanner, showAway, showDeath, showLeft } from './away.js';
import { eye } from './labels.js';
import { setBuilder } from './studio.js';
import { Wardrobe } from './wardrobe.js';
import { Layout } from './layout.js';
import { Creation } from './create.js';
import { Property, PROPERTY_SCREENS } from './property.js';
import { People, PEOPLE_SCREENS } from './people.js';
import { Goods, GOODS_SCREENS } from './goods.js';
import { Living, LIVING_SCREENS } from './living.js';
import { Biz, BIZ_SCREENS } from './biz.js';
import { Fines, FINES_SCREENS } from './fines.js';
import { Leisure, LEISURE_SCREENS } from './leisure.js';
import { Stars, STARS_SCREENS } from './stars.js';

Object.assign(SCREENS, PROPERTY_SCREENS, PEOPLE_SCREENS, GOODS_SCREENS, LIVING_SCREENS, BIZ_SCREENS, FINES_SCREENS, LEISURE_SCREENS, STARS_SCREENS); for (const n of ['goods', 'estate', 'biz', 'stars']) WIDE.add(n);

export class UI {
  constructor(handlers = {}) {
    this.h = handlers; mountSprite(); mountArt();
    this.el = document.getElementById('ui') || document.body.appendChild(h('div', { id: 'ui' }));
    this.fine = matchMedia('(hover: hover) and (pointer: fine)').matches && !matchMedia('(any-pointer: coarse)').matches; document.body.classList.toggle('fine', this.fine);
    this.self = {}; this.selfId = null; this.look = normalizeLook({}); this.money = null; this.items = {}; this.online = null; this.season = null; this.q = { active: [], available: [], done: 0 }; this.camp = null; this.list = []; this.homeId = null; this.events = new Map(); this.muted = false;
    this.prop = new Property(this); this.people = new People(this); this.shopG = new Goods(this); this.life = new Living(this); this.biz_ = new Biz(this); this.fines = new Fines(this); this.leis = new Leisure(this); this.stars = new Stars(this);
    this.win = new Windows(this); this.hud = new Hud(this); this.chatUI = new Chat(this); this.mapUI = new TownMap(this); this.bigMap = new CityMap(this); this.lay = new Layout(this); this.first = new Creation(this);
    loadItems().then(() => this.win.refresh()); loadResidents().then(() => this.win.refresh('journal'));
    this.plate = document.getElementById('boot-splash')?.cloneNode(true); // for «Выйти»: the same picture without loading
    this._timer = setInterval(() => { if (document.hidden) return; this._follow(); { const s = this.h.transport?.()?.panel?.stop; if (s && s !== this._board) { this._board = s; s.style.transform = 'none'; s.style.bottom = 'auto'; this.lay.dock(s, { want: 290, min: 170, prio: 4 }); } if (s && !s.hidden) { const f = this.h.hero?.(), k = f ? [f.x, f.y, f.h].map((q) => Math.round(q / 20)).join() : ''; if (k !== this._heroAt) { this._heroAt = k; this.lay.request(); } } } if (this.goal && !this.goal.who) { const v = this.view(); if (v && (this.h.arrived ? this.h.arrived(this.goal) : Math.hypot(v.x - this.goal.x, v.z - this.goal.z) < 3)) { this.goal = null; this._track(); } } this.hud.compass(); if (!this.el.dataset.open) this.mapUI.drawMini(); }, 220);
    addEventListener('resize', () => { this.mapUI.mw = 0; });
    document.addEventListener('pointerdown', () => {}, { passive: true }); // iOS :active
  }
  send(type, payload = {}) { this.h.haptic?.('light'); return this.h.send?.(type, payload); }

  // ── splash, connection ──
  setSplash(p, text) { splashProgress(p, text && text.replace(/(…|\.\.\.)$/, '')); }
  hideSplash() { hideSplash(); if (this.first.wait) this.first.leave(); setTimeout(() => this.win.flush(), 900); }
  setConnected(b) { this.hud.off.hidden = Boolean(b); }
  toast(text, kind) { this.hud.toast(text, { good: 'success', ok: 'success', warning: 'warn', error: 'danger' }[kind] || kind || 'info'); }

  /** S→C create: nickname and look before the first entry */
  create(m) { this.first.message(m); }

  // ── town hall: windows live in ./mayor.js (MAYOR), loaded on first use ──
  mayor(m) { this.hud.cdot.textContent = String((m.applications || []).filter((a) => a.status === 'pending').length); this.hud.cdot.hidden = this.hud.cdot.textContent === '0'; this.hud.dots(); this._office('mayor', m); }
  application(m) { this.prop.permit(m); this._office('application', m); }
  board(m) { this._office('board', m); }
  buildingState(m) { this.prop.site(m); this.officeUI?.buildingState?.(m); }
  city(m) { this.prop.city(m); this._office('city', m); }
  cityMy(m) { this.prop.city(m); this._office('city', m); }
  cityLog(m) { this._office('city', m); }
  cityApps(m) { this._office('city', m); }
  /** ./jobs.js (JOBS): the shift, its riddles and payday */
  job(m) { if (m.what === 'shift') this.duty = m.job; else if (m.what === 'none' || m.what === 'end') this.duty = null; (this._jobsP ||= import('./jobs.js').then((x) => (this.jobsUI = x.mountJobs(this))).catch((e) => { console.warn('ui: jobs not available', e.message); return null; })).then((j) => j?.msg(m)); }
  // ── homes for sale, money, bank, goods (property.js, goods.js), friends (people.js) ──
  estate(m) { this.prop.estate(m); }
  estateCard(m) { this.prop.card(m); }
  /** What the sign of an empty plot says to this player; null = free */
  plotOf(bid, signs) {
    const P = this.prop; if (!P.mine) { if (!this._askedPlots) { this._askedPlots = true; P._mine(); } return { label: lx('Ділянка під дім', 'Участок под дом', 'Building plot'), hint: lx('Подивитися', 'Посмотреть', 'Look') }; } // whose it is comes in a moment
    const own = P.mine.find((x) => x.building === bid); if (own) { const p = P.plan(own); return { label: t('plot.yours'), hint: !p || p.choose ? t('plot.chooseHouse') : p.text }; }
    const S = Object.values(signs || {}), s = S.find((x) => x.building === bid); if (!S.length || s?.status === 'free') return null;
    return s ? { label: s.status === 'held' ? t('plot.buying') : t('plot.selling'), hint: s.status === 'held' ? t('plot.hallReply') : t('plot.seePrice') } : { label: t('plot.busy'), hint: t('plot.hasOwner') };
  }
  estateSign(m) { this.prop.sign(m); }
  bank(m) { this.prop.bankMsg(m); }
  moneyPage(m) { this.prop.moneyPage(m); }
  goods(m) { this.shopG.goods(m); }
  goodsMine(m) { this.shopG.goodsMine(m); }
  friends(m) { this.people.friends(m); }
  friendRequest(m) { this.people.request(m); }
  homeInvite(m) { this.people.invited(m); }
  giftIn(m) { this.people.giftIn(m); }
  giftOk(m) { this.people.giftOk(m); }
  // ── earning a living (living.js); the report about the town workers goes only to the governor's cabinet ──
  living(m) { this.life.living(m); }
  biz(m) { this.biz_.msg(m); }
  bizShop(m) { this.biz_.shop(m); }
  fun(m) { this.leis.message(m); }
  svc(m) { if (m.patrol) this.fines.patrol(m.patrol); } // the levels of the city services have no screen yet
  svcFines(m) { this.fines.msg(m); }
  crew(m) { if (m.what === 'offers') this.life.offers(m); else if (this.self.mayor) this._office('crew', m); }
  /** id: the card of this job at once (the big button at the place of the first shift), otherwise the board */
  openJobs(id) { this.jobPick = typeof id === 'string' ? id : null; this.send('job', { cmd: 'board' }); }
  /** Answer to a wish for another nickname: price, reason of a refusal, or done. */
  rename(m) { this.renameData = m; if (this.win.name === 'rename') { if (m.ok && this.renaming) { this.renaming = false; this.win.close(); } else this.win.refresh('rename'); } else if (m.error) this.toast(m.error, 'warn'); }
  replaced(m) { this.toast(m?.text || t('load.replaced'), 'warn'); }
  starsOk(m) { this.stars.onOk(m); }
  onLangChange() {
    this.hud.relabel();
    this.chatUI.relabel?.();
    this._track();
    if (this.win.cur) this.win.refresh();
    if (this.first.plate) this.first.nick(this.first.input?.value, this.first.lastSuggest);
  }
  openMayor() { this._office('open'); }
  /** mayor.js exports mountMayor(ui) → { open(), mayor(m), application(m), board(m) } */
  _office(fn, m) {
    this._officeP ||= import('./mayor.js').then((x) => (this.officeUI = x.mountMayor(this))).catch((e) => { console.warn('ui: town hall not available', e.message); return null; }).then((o) => { this._roleUI(); return o; });
    this._officeP.then((o) => o?.[fn]?.(m));
  }
  /** The crest is there only for the mayor, and only when it has something to open. */
  _roleUI() { this.hud.crest.hidden = !(this.self.mayor && this.officeUI); }

  // ── state ──
  setSelf(p = {}) {
    Object.assign(this.self, p); this.selfId = p.id || (p.telegramId != null ? `p:${p.telegramId}` : this.selfId);
    const raw = p.look || p.avatar; if (raw && Object.keys(raw).length) this.look = normalizeLook(raw);
    if (p.items && !Array.isArray(p.items)) this.items = p.items; if (p.money != null) this.money = p.money;
    this.hud.setSelf(this.self); this.win.refresh('me'); if (this.self.mayor && !this._officeP) this._office('ready'); this._roleUI();
  }
  /** c.season is the value that also makes the snow (app.js puts the holiday into it): the only source of the season here. */
  setClock(c) { if (!c) return; if (c.absHours != null) this.abs = { h: c.absHours, t: performance.now(), sec: c.hourSeconds || 0 }; const s = c.season || this.season; if (s && s !== this.season) { this.season = s; document.documentElement.dataset.season = s; this.hud.setSelf(this.self); this.studio?.follow?.(s); } this.hud.setClock(c); }
  /** Game hours until an absolute game hour, running on between the clock messages; null while the clock is unknown. */
  hoursTo(until) { const a = this.abs; return a && until != null ? until - a.h - (a.sec ? (performance.now() - a.t) / 1000 / a.sec : 0) : null; }
  left(until) { const v = this.hoursTo(until); return v == null ? '' : leftText(v); }
  setWeather(w) { this.hud.setWeather(w); }
  setVitals(v) { this.hud.setVitals(v); if (v.dead === undefined ? v.health > 0 : !v.dead) this._alive(); }
  _alive() { if (this.death_) { this.death_.remove(); this.death_ = null; this.syncOpen(); this.win.flush(); } }
  setMoney(n) { this.money = Number(n) || 0; this.hud.setMoney(this.money); for (const n of ['shop', 'bizshop', 'premise']) this.win.refresh(n); this.prop._soft(); const p = this.win.cur?.extra?.querySelector('.coins--own b'); if (p) setText(p, fmt(this.money)); }
  setPrompt(p) { this.hud.setPrompt(p); }
  setSitting(b) { this.hud.setSitting(b); }
  /** A phone in the hand, also lying on its side. */
  small() { const w = this.el.clientWidth || innerWidth, h = this.el.clientHeight || innerHeight; return w < 600 || h < 480; }
  setPlace(n) { this.hud.setPlace(n); }
  setOnline(n) { const v = Number(n?.total ?? n); this.online = v > 0 ? v : null; this.hud.setOnline(this.online); this.win.refresh('online'); }
  setCameraMode(m) { this.cam = m; this.hud.cam.classList.toggle('on', m !== 'follow'); }
  setQuality(q) { this.quality = q; }

  // ── chat ──
  chat(m) { this.chatUI.add(m); }
  resetChat(l) { this.chatUI.reset(l); }
  dm(m) { this.chatUI.dm(m); }

  // ── talking, cards ──
  dialog(d) { if (d?.text != null) { if (d.close) { this.closeDialog(); return; } if (d.shop && this.win.name === 'shop') return; /* the reply that came with the opened shop */ showDialog(this, d); } }
  closeDialog() { return closeDialog(this); }
  card(d) { const same = this.cardData && String(this.cardData.id) === String(d.id) && this.win.name === 'card'; this.cardData = d; if (same) this.win.refresh('card'); else this.open('card'); }
  house(d) { this.houseData = d; if (this.win.name === 'house') this.win.refresh('house'); else this.open('house'); }
  playerCard(p) {
    const no = townNo(p), id = `p:${no}`, base = { kind: 'player', id, no, telegramId: no, name: p.name, look: p.look || this.lookOf(id) };
    this.card(base); Promise.resolve(this.h.fetchProfile?.(no)).then((r) => { if (r && this.win.name === 'card' && this.cardData === base) this.card({ ...base, ...r, name: r.nickname || p.name }); }).catch(() => {});
  }

  // ── quests and story ──
  quests(q) {
    const was = this.q; this.q = { active: q.active || [], available: q.available || [], done: q.done ?? was.done, stories: q.stories || was.stories, pay: 'pay' in q ? q.pay : was.pay };
    if (this.pinned && !this.q.active.some((x) => x.id === this.pinned)) this.pinned = null;
    const n = this.q.active.length; this.hud.qdot.hidden = !n; setText(this.hud.qdot, n); this.hud.dots(); this._track(); this.win.refresh('journal'); if (q.open) this.open('journal', 'offers');
  }
  campaign(c) {
    const prev = this.camp; this.camp = c; if (c.nextDayIn != null && this.abs) c.nextAt = c.nextDayIn - this.hoursTo(0); this.hud.setDay(c.day, c.total);
    if (prev && prev.day === c.day) for (const t of c.tasks || []) if (t.done && !prev.tasks?.find((x) => x.id === t.id)?.done) { this.hud.setTrack({ text: t.text, sub: lx('Готово', 'Готово', 'Done'), done: true }); clearTimeout(this._tt); this._tt = setTimeout(() => { this._tt = 0; this._track(); }, 2600); }
    this._track(); this.need_?.draw(); this.win.refresh('journal'); if (this.win.name === 'day') this.win.refresh('day');
    let seen = null; try { seen = localStorage.getItem('town.day'); } catch { /* private mode */ }
    const mark = c.finished ? 'end' : String(c.day);
    if (c.title && mark !== seen) { try { localStorage.setItem('town.day', mark); } catch { /* private mode */ } this.win.whenFree(() => showDay(this, prev && (prev.day < c.day || (c.finished && !prev.finished)) ? prev : null)); }
  }
  pin(id) { this.pinned = id; this._track(); this.h.onTask?.(); }
  _track() { if (!this._tt) this.hud.setTrack(this.goal ? { text: this.goal.label, sub: lx('Йдемо сюди', 'Идём сюда', 'On the way'), target: this.goal } : this.taskLine()); }
  /** What the line of the current task says; its target also gets the light column (app.js), so that both lead to one place. null = nothing to do. */
  taskLine() {
    const step = (q) => (q.steps || []).find((s) => s.active && !s.done) || (q.steps || []).find((s) => !s.done), Q = this.q.active, c = this.camp, pq = Q.find((q) => q.id === this.pinned);
    const T = (c?.tasks || []).filter((t) => !t.done), main = T.find((t) => t.main) || null, t = pq ? null : main || T.find((x) => x.target) || T[0];
    if (!pq && c?.canSleep && c.asleep) return { text: lx('Ви спите, це близько хвилини', 'Вы спите, это около минуты', 'You are asleep, it takes about a minute'), sub: '' };
    if (!pq && c?.canSleep && c.care) return { care: true, text: c.care.text, sub: c.care.open ? lx('Відкрийте сумку', 'Откройте сумку', 'Open your bag') : lx('Потім можна спати', 'Потом можно спать', 'Then you can sleep'), open: c.care.open, target: c.care.target };
    if (!pq && c?.canSleep) { const n = T.length, left = this.hoursTo(c.nextAt); return { text: lx('Можна лягати спати', 'Можно ложиться спать', 'You can go to bed'), sub: n ? lx(`Можна ще встигнути: ${n}`, `Можно успеть ещё: ${n}`, `Still possible today: ${n}`) : left > 9 ? lx(`Новий день історії: ${this.left(c.nextAt)}`, `Новый день истории: ${this.left(c.nextAt)}`, `New story day: ${this.left(c.nextAt)}`) : lx('Після сну почнеться новий день', 'После сна начнётся новый день', 'A new day starts after sleep'), target: c.bed || this.homeWay() }; }
    if (t) { const p = Array.isArray(t.progress) ? `${t.progress[0]} ${lx('з', 'из', 'of')} ${t.progress[1]}${t.unit ? ` ${t.unit}` : ''}` : ''; return { text: t.now || t.text, open: t.open, target: t.target, note: p, sub: [p, t.step].filter(Boolean).join(', ') || lx(`День ${c.day}`, `День ${c.day}`, `Day ${c.day}`) }; }
    if (!pq && c?.nextAt != null && !Q.length) return { text: lx('Новий день історії', 'Новый день истории', 'New story day'), sub: '', until: c.nextAt };
    if (pq || Q.length) { const q = pq || Q[0], s = step(q); return { text: s?.text || q.title, target: s?.target, sub: q.title, until: s?.until }; }
    return this.q.available.length ? { text: lx('Мешканцям потрібна допомога', 'Жителям нужна помощь', 'Residents need help'), sub: lx(`Прохань: ${this.q.available.length}`, `Просьб: ${this.q.available.length}`, `Requests: ${this.q.available.length}`) } : null;
  }
  /** The way home: the own stairs, or the front door of a house; the middle of a house is no place to walk to. */
  homeWay() { const b = this.houseOf(this.homeId); return this.h.homeWay?.() || (b ? { x: b.x, z: b.z, label: lx('Мій дім', 'Мой дом', 'My home'), door: true } : null); }
  /** Every open goal with coordinates, for the map */
  targets() { const o = []; for (const t of this.camp?.tasks || []) if (!t.done && t.target) o.push({ ...t.target, text: t.text }); for (const q of this.q.active) for (const s of q.steps || []) if (!s.done && s.target) o.push({ ...s.target, text: s.text }); return o; }
  event(e) { if (e?.id) showEvent(this, e); }
  eventEnd(id) { this.events.delete(id); for (const el of this.el.querySelectorAll('.event')) if (el.dataset.id === String(id)) el.remove(); }

  // ── things ──
  shop(s) { this.shopData = s; if (this.win.name === 'shop') this.win.refresh('shop'); else { closeDialog(this, true); this.open('shop'); } }
  inventory(i) { if (i.items) this.items = i.items; Object.assign(this.self, { xp: i.xp ?? this.self.xp, level: i.level ?? this.self.level, rep: i.rep ?? this.self.rep }); if (i.money != null) this.setMoney(i.money); this.hud.setSelf({ ...this.self, money: undefined }); for (const n of ['bag', 'chest', 'family', 'me']) this.win.refresh(n); }
  chest(c) { this.chestData = c; if (this.win.name === 'chest') this.win.refresh('chest'); else this.open('chest'); }
  cook(c) { this.cookData = c; if (this.win.name === 'cook') this.win.refresh('cook'); else this.open('cook'); }

  // ── home, family, visitors ──
  houses(list, homeId) { this.list = list || []; if (homeId !== undefined && homeId !== this.homeId) { this.homeId = homeId; this.mapUI.setHome(); } this._track(); this.win.refresh('houses'); }
  homeOwners(m) { const b = this.list.find((x) => x.id === m.buildingId); if (b) b.owners = m.names || []; this.win.refresh('houses'); if (this.win.name === 'house' && this.houseData?.id === m.buildingId) { this.houseData.owners = (m.names || []).map((name) => ({ name })); this.win.refresh('house'); } }
  goHome() { const t = this.camp?.canSleep && this.camp.bed || this.homeWay(); if (t) this.locate(t); }
  houseOf(id) { return id ? this.list.find((b) => b.id === id) || this.building(id) : null; }
  building(id) { return this.mapUI.P?.byId.get(id) || null; }
  family(f) { this.self.family = f || null; this.win.refresh('family'); this.win.refresh('me'); }
  familyInvite(i) { const r = (accept) => this.send('family_respond', { familyId: i.familyId, accept }); showKnock(this, { title: t('family.inviteTitle', { name: i.familyName }), text: t('family.inviteText', { name: i.fromName }), look: this.lookOf(`p:${i.fromId}`), ic: 'family', sec: 60, yes: t('family.join'), no: t('family.notNow'), onYes: () => r(true), onNo: () => r(false) }); }
  invite(i) { const r = (accept) => this.send('invite_reply', { from: i.from, accept }); showKnock(this, { title: t('knock.title', { name: i.name }), text: t('knock.text'), look: this.lookOf(i.from), sec: 25, yes: t('knock.letIn'), no: t('family.notNow'), onYes: () => r(true), onNo: () => r(false) }); }
  death(d) { showDeath(this, d); this.syncOpen(); }
  /** S→C need: food, water, strength or warmth is running out */
  need(m) { (this.need_ ||= new NeedBanner(this)).show(m); }
  /** S→C away: the session of an absent player is over; back() connects again */
  away(text, back) { if (this.leaving) return showLeft(this); showAway(this, text, back); }
  back() { if (!this.away_) return; this.away_.remove(); this.away_ = null; this.syncOpen(); this.win.flush(); }

  // ── map and character ──
  /** S→C biz_map: shops and public places; plots: the answer of home_build `plots` */
  bizMap(m) { this.bigMap.bizMap(m); }
  /** The map hides the whole 3D picture: nothing has to be drawn below it */
  get covered() { return this.win.name === 'map'; }
  plots(list) { this.bigMap.plotList(list); }
  map(world, getEntities) { this.getEntities = getEntities; if (world) this.mapUI.setWorld(world); }
  ents() { const e = this.getEntities?.(); return !e ? [] : e instanceof Map ? [...e.values()] : e; }
  view() {
    let me = null; for (const e of this.ents()) if (e.self || e.id === this.selfId) { me = e; break; }
    if (!me) return null; return { x: me.x ?? me.pos?.[0] ?? 0, z: me.z ?? me.pos?.[2] ?? 0, rot: me.rot || 0, heading: eye.heading ?? me.rot ?? 0 };
  }
  lookOf(id) { const l = this.h.getLook?.(id); if (l) return l; for (const e of this.ents()) if (e.id === id && e.look) return e.look; return resident(id)?.look || null; }
  openCustomizer(look, build) { if (this.studio) return; this.win._drop(); if (build) setBuilder(build); this.studio = new Wardrobe(this, look || this.self.look || this.self.avatar || this.look, build); this.syncOpen(); }

  // ── windows ──
  open(name, arg) { if (name === 'map') return this.bigMap.open(arg); if (name === 'day') return this.camp && showDay(this); const s = SCREENS[name]; if (s) this.win.open(name, (w, a) => s(this, w, a), arg, { wide: WIDE.has(name) }); }
  /** Every button that leads somewhere: the light column in the town and, in the line of the current task, name, arrow and distance */
  locate(t) { const own = t && (t.house || t.id) === this.homeId && this.homeId && this.homeWay(); if (own) t = own; const b = t && t.x == null && this.houseOf(t.id); if (b) t = { ...t, x: b.x, z: b.z, label: t.label || b.address }; if (t?.x == null) return this.toast('Это место сейчас не найти', 'warn'); this.win.close(); this.way(t); }
  way(t) { this.h.onLocate?.(t); this.goal = t; clearTimeout(this._tt); this._tt = 0; this._track(); }
  /** Help in need (away.js): the way also stands in the line of the current task, until the player is there or taps it away */
  guide(t) { this.locate(t); }
  /** A person of the town near the player: {e, d}, or null when out of sight */
  near(id) { const v = this.view(); if (!v) return null; for (const e of this.ents()) if (e.id === id) return { e, d: Math.hypot(e.x - v.x, e.z - v.z) }; return null; }
  /** On a patrol shift with this player in sight (the server checks the same 12 metres) */
  onPatrol(id) { const q = this.duty === 'police_helper' && this.near(id); return Boolean(q && q.d <= 11.5); }
  /** «Подойти и поговорить»: the arrow follows the person, the talk starts by itself when they meet. */
  walkUp(id, name) { const q = this.near(id); if (q) this.way({ x: q.e.x, z: q.e.z, label: name, who: id }); }
  _follow() {
    const G = this.goal, c = this.win.name === 'card' ? this.win.cur : null;
    if (c && c.far !== undefined && !c.gift && this.cardData?.kind !== 'player') { const q = this.near('n:' + String(this.cardData?.id || this.cardData?.npc || '').replace('n:', '')), far = q ? q.d > 2.6 : null; if (far !== c.far) { c.far = far; this.win.refresh('card'); } }
    if (c && c.cop !== undefined && c.cop !== this.onPatrol(this.cardData?.id)) this.win.refresh('card');
    if (!G?.who) return; const q = this.near(G.who); if (!q) return;
    if (this.talk) { this.unguide(); return; } const H = this.hud, seen = !H.prompt.hidden && H.pLabel.textContent.includes(q.e.name); // the hint of the hand knows about walls between them
    if ((seen && q.d < 2.6) || (q.d < 1.5 && performance.now() - (G.tried || -1e9) > 6000)) { G.tried = performance.now(); this.send('talk', { npc: G.who.replace('n:', '') }); if (seen) this.unguide(); return; }
    if (Math.hypot(q.e.x - G.x, q.e.z - G.z) > 1) { G.x = q.e.x; G.z = q.e.z; this.h.onLocate?.(G); this._track(); }
  }
  /** «Выйти»: the server puts the person to bed at home and ends the session, then comes `away`. */
  logout() {
    if (this.leaving) return; this.leaving = true; this.win.close(); this.hud.stopJoy(); this.send('logout', {});
    setTimeout(() => { if (this.leaving && !this.away_) { this.leaving = false; this.toast(t('load.noLogout'), 'warn'); } }, 6000);
  }
  unguide() { if (!this.goal) return false; this.goal = null; this.h.onLocate?.(null); this._track(); return true; }
  busy() { return Boolean(this.first.active || this.win.cur || this.talk || this.studio || this.death_ || this.away_ || document.getElementById('boot-splash')?.classList.contains('gone') === false); }
  isOpen() { return this.busy(); }
  /** Escape / Telegram back: closes the topmost thing, returns whether there was one. */
  escape() { if (this.studio?.first || this.first.active || this.away_) return false; if (this.studio) { this.studio.close(); return true; } if (this.win.close()) return true; if (this.closeDialog()) return true; if (this.hud.emoBox) { this.hud.toggleEmotes(false); return true; } return false; }
  syncOpen() { const n = this.away_ ? 'away' : this.first?.active || this.studio?.first ? 'create' : this.death_ ? 'death' : this.studio ? 'studio' : this.win.name || (this.talk ? 'talk' : ''); if (n) this.el.dataset.open = n; else delete this.el.dataset.open; this.h.setBack?.(n && n !== 'death' && n !== 'away' && n !== 'create' ? () => this.escape() : null); }
}
