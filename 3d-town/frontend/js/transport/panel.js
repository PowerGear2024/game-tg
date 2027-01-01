/** Small panels: the next trams at a stop, the line on the way, the desk of the driver. Owner: TRANSPORT. */
import { getLang } from '../i18n.js';
const trl = (uk, ru, en) => { const l = getLang(); return l === 'uk' ? uk : l === 'en' ? en : ru; };
const CSS = `.tram{position:fixed;left:50%;bottom:calc(var(--b) + 118px);transform:translateX(-50%);z-index:4;display:flex;flex-direction:column;gap:7px;min-width:230px;max-width:min(92vw,380px);padding:10px 13px;border-radius:16px;background:var(--night-2);box-shadow:inset 0 0 0 1px var(--night-line);font:600 14px/1.25 var(--text);color:#fff;pointer-events:none}
.tram--stop{bottom:auto;top:calc(var(--t) + 54px);min-width:0;width:max-content;max-width:min(70vw,290px);padding:9px 12px}
.tram h4{font-size:14.5px}.tram ul{display:grid;grid-template-columns:minmax(0,1fr);gap:4px}.tram li{display:flex;align-items:center;gap:8px}.tram li b{min-width:30px;padding:1px 6px;border-radius:7px;text-align:center;font:800 14px/20px var(--display)}.tram li span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--fog);font-weight:500}.tram li i{font-style:normal;white-space:nowrap;font-variant-numeric:tabular-nums}
.tram .row{display:flex;gap:8px;align-items:center;justify-content:space-between}.tram .big{font:800 24px/1 var(--display);font-variant-numeric:tabular-nums}.tram small{color:var(--fog);font-weight:500}.tram .bar{height:7px;border-radius:5px;background:rgba(255,255,255,.14);overflow:hidden}.tram .bar i{display:block;height:100%;width:0;background:var(--lantern);border-radius:5px}
.tram--desk{bottom:var(--b);min-width:min(92vw,340px)}.tram-drive :is(.joy,.acts,.prompt,.emotes){display:none!important}@media (max-width:900px){.tram-drive .chat{display:none!important}}
.tram .tb{pointer-events:auto;color:#fff;border:0;padding:0 8px;flex:1;min-height:46px;border-radius:12px;background:rgba(255,255,255,.12);font-weight:700;touch-action:none;user-select:none}.tram .tb.on{background:var(--lantern);color:#2a1d06}.tram .tb:disabled{opacity:.4}
#ui[data-open] ~ .tram,.tram[hidden]{display:none}@media (max-width:700px){.tram--stop{top:calc(var(--t) + 148px)}}`;
const el = (t, c = '', x = '') => { const e = document.createElement(t); if (c) e.className = c; if (x) e.textContent = x; return e; }, text = (e, s) => { if (e.textContent !== s) e.textContent = s; };

export class Panel {
  constructor(T) {
    this.T = T; const st = el('style'); st.textContent = CSS; document.head.append(st); this.t = 0; this.d = null; this.lever = 0; this.sent = 0; this.sentT = 0; this.press = 0;
    this.stop = el('div', 'tram tram--stop'); this.stop.hidden = true; this.stopH = el('h4'); this.list = el('ul'); this.stop.append(this.stopH, this.list);
    const D = (this.desk = el('div', 'tram tram--desk')); D.hidden = true; const a = el('div', 'row'), L = el('div'), R = el('div'); this.next = el('b'); this.far = el('small'); this.speed = el('span', 'big'); this.late = el('small'); L.append(this.next, el('br'), this.far); R.style.textAlign = 'right'; R.append(this.speed, el('br'), this.late); a.append(L, R);
    const bar = el('div', 'bar'); this.fill = el('i'); bar.append(this.fill); const b = el('div', 'row'), c = el('div', 'row'); this.brake = this._hold(trl('Гальмо', 'Тормоз', 'Brake'), -1); this.go = this._hold(trl('Хід', 'Ход', 'Drive'), 1); this.door = el('button', 'tb', trl('Двері', 'Двери', 'Doors')); this.bell = el('button', 'tb', trl('Дзвінок', 'Звонок', 'Bell')); this.quit = el('button', 'tb', trl('Здати зміну', 'Сдать смену', 'End shift'));
    this.door.onclick = () => T.say('doors'); this.bell.onclick = () => T.say('bell'); this.quit.onclick = () => T.say('leave'); b.append(this.brake, this.door, this.go); c.append(this.bell, this.quit); D.append(a, bar, b, c); (document.getElementById('ui') || document.body).after(this.stop, D);
  }
  _hold(name, v) { const b = el('button', 'tb', name), off = () => { if (this.press === v) this.press = 0; }; b.onpointerdown = (e) => { b.setPointerCapture?.(e.pointerId); this.press = v; }; b.onpointerup = b.onpointercancel = b.onlostpointercapture = off; return b; }
  /** State of the shift from the server; null = no longer at the controls. */
  drive(m) {
    const was = this.d; this.d = m; this.desk.hidden = !m; document.body.classList.toggle('tram-drive', Boolean(m)); if (!m) { this.press = this.sent = 0; return; } const { app } = this.T;
    if (m.what === 'start') app.ui.toast(this.T.ride?.car?.line?.kind === 'trolley' ? trl('Ви керуєте тролейбусом. Тримайте «Хід», гальмуйте завчасно і зупиняйтеся точно на зупинці', 'Вы ведёте троллейбус. Держите «Ход», тормозите заранее и останавливайтесь точно у остановки', 'You are driving the trolleybus. Hold Drive, brake early, and stop right at the stop') : trl('Ви керуєте трамваєм. Тримайте «Хід», гальмуйте завчасно і зупиняйтеся точно на зупинці', 'Вы ведёте трамвай. Держите «Ход», тормозите заранее и останавливайтесь точно у остановки', 'You are driving the tram. Hold Drive, brake early, and stop right at the platform'), 'info');
    if (m.what === 'stop') { app.audio.play('door'); app.ui.toast(`${m.stop}: ${m.mark >= 0.9 ? trl('точно на місці', 'точно по месту', 'spot on') : m.mark >= 0.7 ? trl('добре', 'хорошо', 'good stop') : trl('можна точніше', 'можно точнее', 'a bit off')}`, m.mark >= 0.7 ? 'success' : 'info'); }
    if (m.what === 'state' && was && was.what === 'stop') m.what = was.what;
  }
  done(m) { const { app } = this.T; app.ui.toast(m.net ? trl(`Зміну завершено: зупинок ${m.stops}, зароблено ${m.net} (податок ${m.tax}${m.debt ? `, на погашення боргу ${m.debt}` : ''})`, `Смена окончена: остановок ${m.stops}, заработано ${m.net} (налог ${m.tax}${m.debt ? `, в счёт долга ${m.debt}` : ''})`, `Shift ended: ${m.stops} stops, earned ${m.net} (tax ${m.tax}${m.debt ? `, debt ${m.debt}` : ''})`) : m.error || trl('Зміну завершено', 'Смена окончена', 'Shift ended'), m.net ? 'success' : 'info'); }
  /** Keys or the stick: forward = power, back = brake. */
  hand(m) {
    const v = this.press || (m.mag > 0.3 ? (m.y < -0.3 ? 1 : m.y > 0.3 ? -1 : 0) : 0), now = performance.now(); this.lever = v;
    if (v !== this.sent || (v && now - this.sentT > 1500)) { this.sent = v; this.sentT = now; this.T.say('ctl', { t: v }); }
  }
  update(dt) {
    const T = this.T, { app } = T;
    if (this.d && T.ride) {
      const c = T.ride.car, d = this.d, left = Math.max(-9, (d.s - c.s) * (c.dir ? -1 : 1)), at = Math.abs(left) < 3 && c.v < 0.3; text(this.next, d.open ? trl('Стоїмо, двері відчинено', 'Стоим, двери открыты', 'Stopped, doors open') : d.next); text(this.far, d.open ? `${trl('наступна', 'следующая', 'next')}: ${d.next}` : at ? trl('відчиніть двері', 'откройте двери', 'open doors') : left > 0 ? trl(`до зупинки ${left.toFixed(0)} м`, `до остановки ${left.toFixed(0)} м`, `${left.toFixed(0)} m to stop`) : trl('зупинка позаду', 'остановка позади', 'past stop'));
      text(this.speed, `${Math.round(c.v * 3.6)} ${trl('км/год', 'км/ч', 'km/h')}`); text(this.late, d.late > 8 ? trl(`запізнення ${Math.round(d.late)} с`, `опоздание ${Math.round(d.late)} с`, `${Math.round(d.late)} s late`) : trl('за розкладом', 'по расписанию', 'on schedule')); this.fill.style.width = `${Math.max(0, Math.min(100, 100 - left / 1.3))}%`; text(this.door, d.open ? trl('Зачинити двері', 'Закрыть двери', 'Close doors') : trl('Двері', 'Двери', 'Doors')); this.door.classList.toggle('on', at && !d.open); this.go.classList.toggle('on', this.lever > 0); this.brake.classList.toggle('on', this.lever < 0); this.quit.disabled = !d.open;
    }
    if ((this.t -= dt) > 0) return; this.t = 0.5;
    const s = !T.ride && !app.creating && !app.arrival && !app.me.building && app.rig.mode === 'follow' ? T.nearStop(app.me.x, app.me.z, 9) : null, L = s ? T.arrivals(s.id, 4) : []; this.stop.hidden = !L.length; if (!L.length) return;
    text(this.stopH, s.name); while (this.list.children.length > L.length) this.list.lastChild.remove(); while (this.list.children.length < L.length) { const li = el('li'); li.append(el('b'), el('span'), el('i')); this.list.append(li); }
    L.forEach((a, i) => { const [n, to, w] = this.list.children[i].children; text(n, a.n); n.style.background = a.color; text(to, a.to); text(w, a.sec < 3 ? trl('стоїть', 'стоит', 'now') : a.sec < 60 ? `${Math.round(a.sec / 5) * 5} ${trl('с', 'с', 's')}` : `${Math.round(a.sec / 60)} ${trl('хв', 'мин', 'min')}`); });
  }
}
