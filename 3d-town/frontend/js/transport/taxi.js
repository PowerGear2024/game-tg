/**
 * Taxi on the client. The cars are ordinary `v:*` vehicles; here are the seat inside, the yellow sign, and the small panels: where to, the price, the waiting, the wheel.
 * Server: backend/sim/taxi.py. Owner: TRANSPORT.
 * For the map and the phone: app.transport.taxi.open() shows the places; .to(x, z, name) asks for the price of a way to this point; .state = {state, car, eta, ...} | null;
 * .cars() = [{id, x, z, rot, mine}].
 */
import * as THREE from 'three';
import { G, clamp } from '../lib/shared.js';
import { getLang, pluralForms } from '../i18n.js';
const txl = (uk, ru, en) => { const l = getLang(); return l === 'uk' ? uk : l === 'en' ? en : ru; };

const FLOOR = 0.1;
const coins = (n) => `${n} ${pluralForms(n, txl('монета', 'монета', 'coin'), txl('монети', 'монеты', 'coins'), txl('монет', 'монет', 'coins'))}`;
const el = (t, c = '', x = '') => { const e = document.createElement(t); if (c) e.className = c; if (x) e.textContent = x; return e; }, text = (e, s) => { if (e.textContent !== s) e.textContent = s; };
const time = (s) => (s < 50 ? `${Math.max(5, Math.round(s / 5) * 5)} ${txl('с', 'с', 's')}` : `${Math.max(1, Math.round(s / 60))} ${txl('хв', 'мин', 'min')}`), way = (m) => (m < 950 ? `${Math.round(m / 10) * 10} ${txl('м', 'м', 'm')}` : `${(m / 1000).toFixed(1).replace('.', getLang() === 'en' ? '.' : ',')} ${txl('км', 'км', 'km')}`);
const CSS = `.cab{min-width:min(92vw,330px);pointer-events:auto}.cab .tb{min-height:44px}.cab .tb.main{background:var(--lantern);color:#2a1d06}.cab ul{max-height:min(38vh,290px);overflow:auto;gap:5px;overscroll-behavior:contain}.cab li button{width:100%;display:flex;justify-content:space-between;gap:10px;align-items:center;min-height:44px;padding:4px 12px;border:0;border-radius:11px;background:rgba(255,255,255,.1);color:#fff;font:600 14px/1.2 var(--text);text-align:left}.cab li button small{white-space:nowrap}
.cab-open .prompt{display:none!important}@media (max-width:1180px){.tram-drive .chat{display:none!important}}@media (max-width:900px){.cab.cab--state{bottom:calc(var(--b) + 212px)}.cab-open :is(.chat,.joy,.acts,.emotes){display:none!important}}`;

/** Speaks the language of a tram car, so the passenger code is the same. */
export class Cab {
  constructor(app, id) { this.app = app; this.id = id; this.cab = true; this.no = +id.replace(/\D/g, ''); this.x = this.y = this.z = this.v = this.rot = 0; this.dir = 0; this.side = 0; this.cut = null; this.taken = new Set(); this.frames = [this._f()]; this.old = [this._f()]; this.on = false; }
  _f() { return { x: 0, z: 0, ux: 0, uz: 1, y0: 0, y1: 0 }; }
  move(dt) {
    const e = this.app.ents.get(this.id), f = this.frames[0], o = this.old[0]; if (!e) { this.on = false; return; }
    Object.assign(o, f); f.x = e.x; f.z = e.z; f.y0 = f.y1 = e.y; f.ux = Math.sin(e.rot); f.uz = Math.cos(e.rot); if (!this.on) Object.assign(o, f); this.on = true;
    const v = Math.hypot(f.x - o.x, f.z - o.z) / Math.max(dt, 1e-3); this.v += ((v > 40 ? 0 : v) - this.v) * (1 - Math.exp(-6 * dt)); this.x = f.x; this.y = f.y0; this.z = f.z; this.rot = e.rot;
  }
  sec() { return 0; }
  world(lx, lz, out, F = this.frames) { const f = F[0]; out.x = f.x + f.ux * lz + f.uz * lx; out.y = f.y0 + FLOOR; out.z = f.z + f.uz * lz - f.ux * lx; out.rot = Math.atan2(f.ux, f.uz); return out; }
  local(x, z, out) { const f = this.frames[0], dx = x - f.x, dz = z - f.z; out.x = dx * f.uz - dz * f.ux; out.z = dx * f.ux + dz * f.uz; return out; }
}

/** Roof sign and the chequered band, one draw call for all cabs. */
class Signs {
  constructor(n) {
    const c = document.createElement('canvas'); c.width = 256; c.height = 128; const g = c.getContext('2d'); g.fillStyle = '#f6c42f'; g.fillRect(0, 0, 256, 64); g.fillStyle = '#1d1b17'; g.font = '800 46px "Nunito",system-ui,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('ТАКСИ', 128, 35);
    for (let i = 0; i < 16; i++) for (let j = 0; j < 2; j++) { g.fillStyle = (i + j) % 2 ? '#f4f0e4' : '#1d1b17'; g.fillRect(i * 16, 64 + j * 16, 16, 16); } g.fillStyle = '#f6c42f'; g.fillRect(0, 96, 256, 32);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; const P = [], N = [], U = [], I = [], q = (a, b, d, e, n, u) => { const k = P.length / 3; for (const p of [a, b, d, e]) P.push(...p); for (let i = 0; i < 4; i++) N.push(...n); U.push(u[0], u[1], u[2], u[1], u[2], u[3], u[0], u[3]); I.push(k, k + 1, k + 2, k, k + 2, k + 3); };
    const w = 0.33, y0 = 1.4, y1 = 1.6, z0 = -0.33, z1 = -0.13, T = [0.02, 0.52, 0.98, 0.98], E = [0.4, 0.05, 0.6, 0.2];
    q([-w, y0, z1], [w, y0, z1], [w * 0.92, y1, z1 - 0.04], [-w * 0.92, y1, z1 - 0.04], [0, 0, 1], T); q([w, y0, z0], [-w, y0, z0], [-w * 0.92, y1, z0 + 0.04], [w * 0.92, y1, z0 + 0.04], [0, 0, -1], T);
    q([-w * 0.92, y1, z1 - 0.04], [w * 0.92, y1, z1 - 0.04], [w * 0.92, y1, z0 + 0.04], [-w * 0.92, y1, z0 + 0.04], [0, 1, 0], E); q([w, y0, z1], [w, y0, z0], [w * 0.92, y1, z0 + 0.04], [w * 0.92, y1, z1 - 0.04], [1, 0, 0], E); q([-w, y0, z0], [-w, y0, z1], [-w * 0.92, y1, z1 - 0.04], [-w * 0.92, y1, z0 + 0.04], [-1, 0, 0], E);
    for (const s of [1, -1]) { const x = s * 0.852; q([x, 0.58, s * 1.02], [x, 0.58, -s * 1.02], [x, 0.7, -s * 1.02], [x, 0.7, s * 1.02], [s, 0, 0], [0, 0.252, 1, 0.498]); }
    const B = new THREE.BufferGeometry(); B.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); B.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); B.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); B.setIndex(I);
    const m = (this.mat = new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: '#ffffff', emissiveIntensity: 0, roughness: 0.5 })); this.mesh = new THREE.InstancedMesh(B, m, n); this.mesh.name = 'taxi-signs'; this.mesh.count = 0; this.mesh.frustumCulled = false; this.mesh.visible = false;
  }
  draw(list) { let n = 0; for (const m of list) this.mesh.setMatrixAt(n++, m); this.mesh.count = n; this.mesh.visible = n > 0; if (n) this.mesh.instanceMatrix.needsUpdate = true; this.mat.emissiveIntensity = 0.75 * G.lamps.value; }
}

export class Taxi {
  constructor(T) {
    this.T = T; this.app = T.app; this.list = []; this.map = new Map(); this.state = null; this.q = null; this.job = null; this.press = 0; this.sent = 0; this.sentT = 0; this.start = 25; this.per = 3; this.shown = ''; this.free = new Set();
    const st = el('style'); st.textContent = CSS; document.head.append(st); this.box = el('div', 'tram tram--desk cab'); this.box.hidden = true; (document.getElementById('ui') || document.body).after(this.box);
  }
  say(what, d = {}) { this.app.net.send('transport', { cmd: 'taxi', do: what, ...d }); }
  /** Cars in sight and the one on the way to the player, for the map. */
  cars() { return this.list.filter((c) => c.on || this.state?.car === c.id).map((c) => ({ id: c.id, x: c.on ? c.x : c.far[0], z: c.on ? c.z : c.far[1], rot: c.on ? c.rot : c.far[2], mine: this.state?.car === c.id })); }

  // ---- for the map, the phone and the stands
  open() { if (this.state) return this._show(); this.say('places'); }
  to(x, z, name) { this.say('quote', { to: { x, z, name } }); }
  toPlace(place) { this.say('quote', { to: { place } }); }

  msg(m) {
    const { app } = this, ui = app.ui;
    if (m.what === 'fleet') { this.start = m.start; this.per = m.per100; for (const id of m.cars) if (!this.map.has(id)) { const c = new Cab(app, id); this.map.set(id, c); this.list.push(c); } m.cars.forEach((id, i) => { this.map.get(id).far = m.pos[i]; }); if (!this.signs) { this.signs = new Signs(m.cars.length); app.scene.add(this.signs.mesh); } this.state = null; this.job = null; this._show(); }
    else if (m.what === 'places') { this.places = m; this.q = null; this._show('places'); }
    else if (m.what === 'quote') { this.q = m; this.qT = performance.now(); this._show('quote'); }
    else if (m.what === 'no') { ui.toast(m.error, 'warn'); if (this.shown === 'quote') this.close(); }
    else if (m.what === 'state') {
      const was = this.state?.state; this.state = m.state === 'none' ? null : m; if (m.pos) this.map.get(m.car).far = m.pos; if (this.state) { this.state.t = performance.now(); if (!was) { ui.toast(txl(`Таксі ${m.no} їде до вас`, `Такси ${m.no} едет к вам`, `Taxi ${m.no} is on the way`), 'success'); app.audio.play('coin'); } else if (was === 'coming' && m.state === 'here') { ui.toast(txl('Таксі чекає на вас', 'Такси ждёт вас', 'Your taxi is waiting'), 'success'); app.tg?.haptic?.('success'); } }
      if (was !== this.state?.state) app._psig = null; if (!this.job && (this.state || was)) this._show();
    } else if (m.what === 'done') ui.toast(m.back ? `${m.why}. ${txl('Повернулося', 'Вернулось', 'Refunded')}: ${coins(m.back)}` : m.why, 'info');
    else if (m.what === 'job') {
      const was = this.job; this.job = m; m.t = performance.now(); if (!was) this._show('job'); const o = m.order;
      if (m.event === 'start') ui.toast(txl('Ви за кермом таксі. Чекайте виклику, тримайте «Газ» і гальмуйте завчасно', 'Вы за рулём такси. Ждите вызова, держите «Газ» и тормозите заранее', 'You are driving a taxi. Wait for a ride request'), 'info'); else if (m.event === 'call') ui.toast(`${txl('Виклик', 'Вызов', 'Ride request')}: ${o.who}`, 'success');
      else if (m.event === 'ride') ui.toast(`${txl('Пасажир у машині. Їдемо', 'Пассажир в машине. Едем', 'Passenger on board. Heading to')}: ${o.name}`, 'info'); else if (m.event === 'there') ui.toast(m.mark >= 0.9 ? txl('Чудова поїздка', 'Отличная поездка', 'Great ride') : m.mark >= 0.7 ? txl('Хороша поїздка', 'Хорошая поездка', 'Good ride') : txl('Можна їхати спокійніше', 'Можно ехать спокойнее', 'Try driving smoother'), m.mark >= 0.7 ? 'success' : 'info');
    } else if (m.what === 'pay') { this.job = null; this.press = 0; ui.toast(m.net ? txl(`Зміну завершено: поїздок ${m.trips}, зароблено ${m.net} (податок ${m.tax}${m.debt ? `, борг ${m.debt}` : ''})`, `Смена окончена: поездок ${m.trips}, заработано ${m.net} (налог ${m.tax}${m.debt ? `, в счёт долга ${m.debt}` : ''})`, `Shift ended: ${m.trips} rides, earned ${m.net} (tax ${m.tax}${m.debt ? `, debt ${m.debt}` : ''})`) : m.error || txl('Зміну завершено', 'Смена окончена', 'Shift ended'), m.net ? 'success' : 'info'); this.close(); }
  }

  // ---- panel
  close() { this.q = null; this.shown = ''; this.box.hidden = true; document.body.classList.remove('cab-open', 'tram-drive'); this.app._psig = null; if (this.state || this.job) this._show(); }
  _b(name, f, c = '') { const b = el('button', `tb ${c}`, name); b.type = 'button'; b.onclick = f; return b; }
  _hold(name, v) { const b = this._b(name, null), off = () => { if (this.press === v) this.press = 0; }; b.onpointerdown = (e) => { b.setPointerCapture?.(e.pointerId); this.press = v; }; b.onpointerup = b.onpointercancel = b.onlostpointercapture = off; return b; }
  _show(what) {
    const B = this.box, s = this.state; what ||= this.job ? 'job' : s ? 'state' : ''; if (!what) { this.shown = ''; B.hidden = true; document.body.classList.remove('cab-open', 'tram-drive'); return; }
    this.shown = what; B.replaceChildren(); B.classList.toggle('cab--state', what === 'state'); B.hidden = false; document.body.classList.toggle('cab-open', what === 'places' || what === 'quote'); document.body.classList.toggle('tram-drive', what === 'job');
    const row = (...x) => { const r = el('div', 'row'); r.append(...x); return r; }, two = (a, b) => { const d = el('div'); this.a = el('b', '', a); this.b = el('small', '', b); d.append(this.a, el('br'), this.b); return d; };
    if (what === 'places') {
      const L = el('ul'); for (const p of this.places.list) { const li = el('li'), b = el('button'); b.type = 'button'; b.append(el('span', '', p.name), el('small', '', way(p.d))); b.onclick = () => this.say('quote', { to: p.place ? { place: p.place } : { x: p.x, z: p.z, name: p.name } }); li.append(b); L.append(li); }
      const near = this.places.shift, last = [this._b(txl('Закрити', 'Закрыть', 'Close'), () => this.close())]; if (near) last.unshift(this._b(txl('Працювати таксистом', 'Работать таксистом', 'Drive taxi'), () => { this.close(); this.say('shift', { car: near }); }));
      B.append(el('h4', '', txl('Куди поїдемо?', 'Куда поедем?', 'Where to?')), el('small', '', txl(`Посадка ${coins(this.start)}, далі ${this.per} за кожні 100 м. Будь-яке місце можна обрати на мапі`, `Посадка ${coins(this.start)}, дальше ${this.per} за каждые 100 м. Любое место можно выбрать на карте`, `Base fare ${coins(this.start)}, then ${this.per} per 100 m. Pick any spot on the map`)), L, row(...last));
    } else if (what === 'quote') {
      const q = this.q, p = el('span', 'big', String(q.price)); const r = el('div'); r.style.textAlign = 'right'; r.append(p, el('br'), el('small', '', txl('монет', 'монет', 'coins')));
      B.append(row(two(q.to.name, `${way(q.m)}, ${txl('у дорозі близько', 'в пути около', 'ETA')} ${time(q.ride)}`), r), el('small', '', txl(`Посадка ${q.start} і ${q.price - q.start} за дорогу. Машина буде приблизно за ${time(q.eta)}`, `Посадка ${q.start} и ${q.price - q.start} за дорогу. Машина будет примерно через ${time(q.eta)}`, `Base ${q.start} + ${q.price - q.start} distance. Pickup in ~${time(q.eta)}`)), row(this._b(txl('Скасувати', 'Отмена', 'Cancel'), () => this.close()), this._b(txl('Викликати', 'Вызвать', 'Call'), () => { this.say('order', { id: q.id }); this.close(); }, 'main')));
    } else if (what === 'state') { this.c = this._b(txl('Скасувати', 'Отменить', 'Cancel'), () => this.say(this.T.ride ? 'out' : 'cancel')); B.append(row(two('', ''), this.c)); this._text(); }
    else if (what === 'job') {
      this.speed = el('span', 'big', '0'); const r = el('div'); r.style.textAlign = 'right'; this.sub = el('small', '', txl('км/год', 'км/ч', 'km/h')); r.append(this.speed, el('br'), this.sub); const bar = el('div', 'bar'); this.fill = el('i'); bar.append(this.fill);
      this.brake = this._hold(txl('Гальмо', 'Тормоз', 'Brake'), -1); this.go = this._hold(txl('Газ', 'Газ', 'Gas'), 1); this.quit = this._b(txl('Завершити зміну', 'Закончить смену', 'End shift'), () => this.T.say('leave')); B.append(row(two('', ''), r), bar, row(this.brake, this.go), row(this._b(txl('Сигнал', 'Сигнал', 'Horn'), () => this.T.say('bell')), this.quit)); this._text();
    }
  }
  _text() {
    const s = this.state, j = this.job, now = performance.now();
    if (this.shown === 'state' && s) {
      const age = (now - s.t) / 1000, on = Boolean(this.T.ride); text(this.a, s.state === 'coming' ? txl(`Таксі ${s.no} їде до вас`, `Такси ${s.no} едет к вам`, `Taxi ${s.no} on the way`) : s.state === 'here' ? txl(`Таксі ${s.no} чекає на вас`, `Такси ${s.no} ждёт вас`, `Taxi ${s.no} waiting`) : s.state === 'there' ? txl('Приїхали', 'Приехали', 'Arrived') : `${txl('Їдемо', 'Едем', 'To')}: ${s.to.name}`);
      const me = this.app.me, d = s.meet ? Math.hypot(s.meet[0] - me.x, s.meet[2 - 1] - me.z) : 0; text(this.b, s.state === 'coming' ? txl(`буде за ${time(s.eta - age)}${d > 12 ? `, зустріч за ${way(d)} від вас` : ''}`, `будет через ${time(s.eta - age)}${d > 12 ? `, встреча в ${way(d)} от вас` : ''}`, `in ${time(s.eta - age)}${d > 12 ? `, pickup ${way(d)} away` : ''}`) : s.state === 'here' ? `${d > 5 ? `${Math.round(d)} ${txl('м', 'м', 'm')}, ` : ''}${txl('ще', 'ещё', '')} ${Math.max(0, Math.round(s.hold - age))} ${txl('с', 'с', 's')}` : s.state === 'there' ? txl('можна виходити', 'можно выходить', 'you may exit') : `${txl('залишилося', 'осталось', 'left')} ${way(s.left)}, ${time(s.eta - age)}`);
      text(this.c, on ? (s.state === 'there' ? txl('Вийти', 'Выйти', 'Exit') : txl('Вийти раніше', 'Выйти раньше', 'Exit early')) : txl('Скасувати', 'Отменить', 'Cancel')); this.c.hidden = on && s.state === 'there'; // the button of the action itself is there
    } else if (this.shown === 'job' && j) {
      const o = j.order, v = this.T.ride?.car?.v || 0; text(this.a, !o ? txl('Вільні, чекаємо виклику', 'Свободны, ждём вызова', 'Waiting for a call') : j.state === 'to' ? `${txl('До пасажира', 'К пассажиру', 'Pickup')}: ${o.who}` : j.state === 'here' ? `${o.who} ${txl('сідає', 'садится', 'boarding')}` : j.state === 'out' ? txl('Пасажир виходить', 'Пассажир выходит', 'Passenger exiting') : `${txl('Веземо', 'Везём', 'To')}: ${o.name}`); text(this.b, o && (j.state === 'to' || j.state === 'ride') ? `${j.street}, ${txl('залишилося', 'осталось', 'left')} ${way(Math.max(0, j.left - v * ((now - j.t) / 1000)))}` : j.street || '');
      text(this.speed, String(Math.round(v * 3.6))); this.fill.style.width = `${o && j.total ? clamp(100 - (100 * j.left) / j.total, 0, 100) : 0}%`; this.go.classList.toggle('on', this.lever > 0); this.brake.classList.toggle('on', this.lever < 0); this.quit.disabled = v > 0.5 || (o && o.state !== 'coming');
    }
  }
  /** Keys or the stick at the wheel. */
  hand(m) { const v = this.press || (m.mag > 0.3 ? (m.y < -0.3 ? 1 : m.y > 0.3 ? -1 : 0) : 0), now = performance.now(); this.lever = v; if (v !== this.sent || (v && now - this.sentT > 1500)) { this.sent = v; this.sentT = now; this.T.say('ctl', { t: v }); } }

  /** Height of the seat: tall people sit deeper, so that nobody's head comes through the roof. */
  low(car, id) { const D = this.app.mod.characters?.get?.(id)?.actor?.body?.D; return car.y + (D ? clamp(1.03 - D.H + D.hipY, -0.3, FLOOR) : FLOOR); }
  /** Does somebody sit at the wheel instead of the driver of the model? */
  wheel(car) { const r = this.T.ride; if (r?.driver && r.car === car) return true; for (const q of this.T.by.values()) if (q.car === car && q.tx > 0.2 && q.tz === 0.06) return true; return false; }

  // ---- every frame
  update(dt) { for (const c of this.list) c.move(dt); }
  draw() {
    if (!this.signs) return; const P = this.app.mod?.props?.vehicles, L = [];
    for (const c of this.list) { const o = c.on && P?.map?.get(c.id); if (!o) continue; if (this.T.ride?.car === c || this.T.hasRider(c)) { o.pos.set(c.x, c.y, c.z); o.rot = c.rot; P._place(o); if (this.wheel(c)) for (const m of o.mv) if (m.name === 'driver') P.lib.dyn.vis[m.sid] = 0; } L.push(o.m); } // who sits inside must not tremble against the car
    this.signs.draw(L); if (!this.box.hidden && (this.tick = !this.tick)) this._text(); if (this.shown === 'quote' && performance.now() - this.qT > 85000) this.close();
  }

  // ---- words
  place(r) { const s = this.state, j = this.job; return r.driver ? `${txl('Таксі', 'Такси', 'Taxi')} · ${j?.street || txl('за кермом', 'за рулём', 'driving')}` : `${txl('Таксі', 'Такси', 'Taxi')} · ${s?.to?.name || ''}`; }
  prompt(me, p) {
    const r = this.T.ride; if (r) return r.driver ? null : p('cab:out', 'door', this.state?.state === 'there' || r.car.v < 0.3 ? txl('Вийти', 'Выйти', 'Exit') : txl('Вийти раніше', 'Выйти раньше', 'Exit early'), this.state?.to?.name || '', { cmd: 'taxi', do: 'out' });
    if (this.shown === 'places' || this.shown === 'quote') return null;
    for (const c of this.list) { if (!c.on) continue; const d = Math.hypot(c.x - me.x, c.z - me.z); if (d > 4.2 || c.v > 0.3) continue; if (this.state) { if (this.state.car === c.id && this.state.state === 'here') return p(c.id, 'door', txl('Сісти в таксі', 'Сесть в такси', 'Enter taxi'), this.state.to.name, { cmd: 'taxi', do: 'board', car: c.id }, c); continue; } return p(c.id, 'door', txl('Поїхати на таксі', 'Поехать на такси', 'Take a taxi'), `${txl('Посадка', 'Посадка', 'Base')} ${coins(this.start)}`, { cmd: 'taxi', do: 'places' }, c); }
    return undefined;
  }
}
