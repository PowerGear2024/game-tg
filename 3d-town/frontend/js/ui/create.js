/**
 * First entry (CONTRACT §17): the name goes on the plate by the door, then the wardrobe, then the town.
 * The server owns the step: every `create` message says where we are, also after a reload. Checks here only save a round trip.
 */
import { h, icon, btn, clear, seg } from './dom.js';
import { faceEl } from './screens.js';
import { normalizeLook, surprise } from './look.js';
import { Wardrobe } from './wardrobe.js';
import { getLang, setLang, t, cityName } from '../i18n.js';

const tidy = (s) => String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim(), OK = /^[A-Za-zА-Яа-яЁёІіЇїЄєҐґ0-9 _-]+$/;

const POLISH_ID = 'create-polish';
function ensureStyles() {
  if (typeof document === 'undefined' || document.getElementById(POLISH_ID)) return;
  const s = document.createElement('style');
  s.id = POLISH_ID;
  s.textContent = `
.create .create__card { animation: cr-pop .32s cubic-bezier(.2, 1.15, .35, 1) both; filter: drop-shadow(0 20px 38px rgba(24, 10, 4, .52)); }
@keyframes cr-pop { from { opacity: 0; transform: translateY(10px) scale(.97); } to { opacity: 1; transform: none; } }
.create .create__in { background: radial-gradient(ellipse 120% 70% at 50% 0%, #fffaf0 0%, var(--plaster) 66%, #e8ce9c 100%); box-shadow: inset 0 1px 0 rgba(255, 252, 240, .8), inset 0 -1px 0 rgba(116, 72, 42, .18); }
.create .create__body { padding: 20px 18px 16px; }
.create .create__bar { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding-bottom: 11px; margin-bottom: 14px; border-bottom: 1.5px solid rgba(116, 72, 42, .16); }
.create .create__orn { display: flex; align-items: center; gap: 6px; flex: 1; min-width: 0; }
.create .create__orn::before { content: ""; width: 7px; height: 7px; border-radius: 50%; flex: none; background: linear-gradient(145deg, #ffe9a8, #d89b32); box-shadow: 0 0 0 1.5px rgba(116, 72, 42, .45), inset 0 1px 0 #fff7da; }
.create .create__orn::after { content: ""; flex: 1; max-width: 64px; height: 1.5px; border-radius: 2px; background: linear-gradient(90deg, rgba(168, 117, 42, .55), rgba(168, 117, 42, 0)); }
.create .create__lang { flex: none; padding: 3px; border-radius: 999px; background: rgba(116, 72, 42, .12); box-shadow: inset 0 1px 2px rgba(58, 33, 18, .18), 0 1px 0 rgba(255, 248, 226, .65); }
.create .create__lang button { min-height: 44px; min-width: 46px; padding: 0 11px; border-radius: 999px; font-size: 12.5px; font-weight: 800; letter-spacing: .05em; color: var(--ink-2); transition: background .18s, color .18s, box-shadow .18s, transform .1s; }
.create .create__lang button:hover:not(.on) { color: var(--ink); background: rgba(255, 248, 228, .45); }
.create .create__lang button:active { transform: scale(.96); }
.create .create__lang button.on { background: linear-gradient(180deg, #fff9e8, #fde3a4); color: var(--ink); box-shadow: inset 0 1px 0 #fff, 0 0 0 1.5px rgba(124, 78, 38, .62), 0 2px 5px rgba(58, 33, 18, .18); }
.create .create__hi { gap: 15px; margin-bottom: 18px; }
.create .create__hi .pane { width: 84px; height: 98px; box-shadow: 0 0 0 2px var(--timber-d), 0 0 0 4px rgba(255, 206, 102, .35), 0 6px 14px rgba(42, 18, 6, .28), inset 0 0 0 2px rgba(69, 39, 17, .45); }
.create .create__hi h2 { font-size: clamp(19px, 5.8cqw, 24px); color: var(--ink); margin-bottom: 4px; letter-spacing: -.015em; }
.create .create__hi p { font-size: 14.5px; line-height: 1.38; color: var(--ink-2); font-weight: 600; }
.create .plate { position: relative; background: linear-gradient(180deg, #9a6439 0%, #7f4e2b 52%, #6c4123 100%); background-image: var(--grain), linear-gradient(180deg, rgba(255, 228, 178, .14) 0%, rgba(0, 0, 0, .06) 55%, rgba(28, 12, 4, .22) 100%); border-radius: 12px; padding: 10px 30px; box-shadow: inset 0 1px 0 #e6b877, inset 0 0 0 3px var(--timber-d), inset 0 0 0 5px #c58f52, 0 5px 0 #3a2112, 0 12px 22px rgba(32, 14, 4, .34); transition: box-shadow .22s ease, transform .18s ease; }
.create .plate::after { content: ""; position: absolute; inset: 7px 14px; border-radius: 7px; border: 1px dashed rgba(255, 226, 160, .24); pointer-events: none; }
.create .plate i { width: 11px; height: 11px; top: calc(50% - 5.5px); left: 11px; background: linear-gradient(145deg, #fff3c4 0%, #f5c35b 52%, #a87022 100%); box-shadow: inset 0 -1.5px 0 rgba(92, 56, 12, .55), 0 1px 2px rgba(24, 10, 2, .55); }
.create .plate i::after { content: ""; position: absolute; left: 2px; right: 2px; top: calc(50% - .6px); height: 1.2px; border-radius: 1px; background: rgba(96, 56, 14, .62); transform: rotate(-32deg); }
.create .plate i + i { left: auto; right: 11px; }
.create .plate i + i::after { transform: rotate(24deg); }
.create .plate input { position: relative; z-index: 1; height: 48px; font: 800 24px/1 var(--display); letter-spacing: .015em; color: #fff6dc; text-shadow: 0 2px 0 rgba(36, 16, 4, .75); }
.create .plate input::placeholder { color: rgba(255, 238, 198, .54); font-weight: 700; text-shadow: none; }
.create .plate:focus-within { box-shadow: inset 0 1px 0 #ffebb0, inset 0 0 0 3px var(--timber-d), inset 0 0 0 5px var(--lantern), 0 0 0 4px rgba(255, 197, 61, .28), 0 5px 0 #3a2112, 0 12px 24px rgba(32, 14, 4, .36); }
.create .create__card.is-ok .plate { box-shadow: inset 0 1px 0 #d9f5b0, inset 0 0 0 3px #2d4e16, inset 0 0 0 5px #88c94e, 0 0 0 4px rgba(108, 178, 56, .24), 0 5px 0 #3a2112, 0 12px 22px rgba(32, 14, 4, .32); }
.create .create__card.is-bad .plate { box-shadow: inset 0 1px 0 #ffd0cc, inset 0 0 0 3px #5c181d, inset 0 0 0 5px #e05a5c, 0 0 0 4px rgba(206, 56, 62, .22), 0 5px 0 #3a2112, 0 12px 22px rgba(32, 14, 4, .32); }
.create .create__card.is-wait .plate { animation: cr-wait 1.4s ease-in-out infinite alternate; }
@keyframes cr-wait { from { box-shadow: inset 0 1px 0 #e6b877, inset 0 0 0 3px var(--timber-d), inset 0 0 0 5px #c58f52, 0 5px 0 #3a2112, 0 12px 22px rgba(32, 14, 4, .34); } to { box-shadow: inset 0 1px 0 #ffeab0, inset 0 0 0 3px var(--timber-d), inset 0 0 0 5px #f4be55, 0 0 0 3px rgba(255, 197, 61, .22), 0 5px 0 #3a2112, 0 12px 22px rgba(32, 14, 4, .36); } }
.create .nick__say { min-height: 30px; margin-top: 13px; padding: 5px 12px; border-radius: 10px; display: inline-flex; width: 100%; gap: 6px; align-items: center; justify-content: center; text-align: center; font-weight: 700; font-size: 13.5px; line-height: 1.32; color: var(--ink-2); background: rgba(116, 72, 42, .06); box-shadow: inset 0 0 0 1px rgba(116, 72, 42, .12); transition: color .2s ease, background .2s ease, box-shadow .2s ease, transform .2s ease; }
.create .nick__say .ic { width: 17px; height: 17px; flex: none; }
.create .create__card.is-ok .nick__say { color: #2b5a12; background: rgba(88, 152, 46, .14); box-shadow: inset 0 0 0 1.5px rgba(88, 152, 46, .34); }
.create .create__card.is-ok .nick__say .ic { animation: cr-tick .28s cubic-bezier(.2, 1.35, .4, 1) both; }
@keyframes cr-tick { from { opacity: 0; transform: scale(.65); } to { opacity: 1; transform: none; } }
.create .create__card.is-bad .nick__say { color: #961e26; background: rgba(194, 47, 53, .11); box-shadow: inset 0 0 0 1.5px rgba(194, 47, 53, .28); }
.create .create__card.is-wait .nick__say { color: #6e4410; background: rgba(216, 137, 27, .12); box-shadow: inset 0 0 0 1.5px rgba(216, 137, 27, .28); opacity: 1; }
.create .create__card.is-wait .nick__say::before { content: ""; width: 8px; height: 8px; border-radius: 50%; flex: none; background: #e09624; animation: cr-pulse 1s ease-in-out infinite; }
@keyframes cr-pulse { 0%, 100% { opacity: .35; transform: scale(.85); } 50% { opacity: 1; transform: scale(1.15); } }
.create .nick__sug { gap: 8px; }
.create .nick__sug:not(:empty) { margin-top: 11px; }
.create .nick__sug button { min-height: 44px; padding: 0 14px; border-radius: 999px; background: linear-gradient(180deg, #fffaf0, #f5e2ba); color: var(--ink); box-shadow: inset 0 1px 0 #fff, 0 0 0 1.5px #c79e5e, 0 2px 0 #a98142; font-weight: 800; font-size: 13.5px; transition: transform .1s, box-shadow .14s, background .14s; animation: cr-chip .22s cubic-bezier(.2, 1.2, .35, 1) both; }
.create .nick__sug button:nth-child(2) { animation-delay: 45ms; }
.create .nick__sug button:nth-child(3) { animation-delay: 90ms; }
@keyframes cr-chip { from { opacity: 0; transform: translateY(4px) scale(.94); } to { opacity: 1; transform: none; } }
.create .nick__sug button:hover { background: linear-gradient(180deg, #fffdf6, #fae9c3); box-shadow: inset 0 1px 0 #fff, 0 0 0 1.5px #b3813d, 0 2px 0 #946628; }
.create .nick__sug button:active { transform: translateY(1.5px); box-shadow: inset 0 1px 0 #fff, 0 0 0 1.5px #b3813d, 0 0 0 #946628; }
.create__step { display: inline-flex; align-items: center; gap: 6px; min-height: 26px; padding: 3px 10px; border-radius: 999px; font-size: 11.5px; font-weight: 800; letter-spacing: .04em; color: var(--ink-2); background: rgba(116, 72, 42, .12); box-shadow: inset 0 0 0 1px rgba(116, 72, 42, .2); white-space: nowrap; }
.where__tools { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; }
.where__rand { display: inline-flex; align-items: center; gap: 6px; min-height: 36px; padding: 0 12px; border-radius: 999px; font-size: 12.5px; font-weight: 800; color: var(--ink); background: linear-gradient(180deg, #fffaf0, #f5e2ba); box-shadow: inset 0 1px 0 #fff, 0 0 0 1.5px #c79e5e, 0 2px 0 #a98142; cursor: pointer; }
.where__rand:active { transform: translateY(1px); box-shadow: inset 0 1px 0 #fff, 0 0 0 1.5px #b3813d; }
.where__rand .ic { width: 16px; height: 16px; }
.where__map { margin-bottom: 10px; border-radius: 14px; overflow: hidden; background: linear-gradient(180deg, #efe4c8 0%, #e4d4b0 100%); box-shadow: inset 0 0 0 1.5px rgba(124, 78, 38, .34), inset 0 2px 6px rgba(58, 33, 18, .12); }
.where__map svg { display: block; width: 100%; height: auto; aspect-ratio: 320 / 150; touch-action: manipulation; }
.where__pin { cursor: pointer; }
.where__pin circle.dot { fill: #fff8e6; stroke: #8a5a2c; stroke-width: 2; transition: r .15s, fill .15s; }
.where__pin.on circle.dot { fill: #f5b93a; stroke: #5a3412; stroke-width: 2.5; }
.where__pin circle.halo { fill: rgba(245, 185, 58, .32); opacity: 0; transform-box: fill-box; transform-origin: center; }
.where__pin.on circle.halo { opacity: 1; animation: wm-pulse 1.5s ease-out infinite; }
.where__pin text { font: 800 9.5px/1 system-ui, sans-serif; fill: #3f2814; paint-order: stroke; stroke: #f6ecd2; stroke-width: 2.6px; stroke-linejoin: round; pointer-events: none; }
.where__pin.on text { fill: #251508; stroke: #ffe9aa; stroke-width: 3px; }
@keyframes wm-pulse { 0% { transform: scale(.85); opacity: .75; } 100% { transform: scale(1.7); opacity: 0; } }
.where { display: grid; gap: 8px; } .where__i { display: flex; align-items: center; gap: 12px; min-height: 64px; padding: 9px 13px; border-radius: 14px; text-align: left; color: var(--ink); background: rgba(255, 250, 238, .75); box-shadow: 0 0 0 1.5px rgba(124, 78, 38, .3); } .where__i.on { background: #ffe7a6; box-shadow: 0 0 0 2.5px #b3762a; }
.where__i .ic { width: 22px; height: 22px; flex: none; color: #8a5a2c; } .where__i b { display: block; font-size: 16.5px; } .where__i span span, .where__i .grow > span { display: block; font-size: 13.5px; line-height: 1.3; color: var(--ink-2); } .where__i small { font-size: 12.5px; font-weight: 700; color: #5d7a2b; }
.create .create__foot { padding: 11px 15px 13px; box-shadow: inset 0 1px 0 rgba(255, 224, 168, .22); }
.create .create__foot .btn { transition: transform .1s, filter .15s, opacity .15s; }
.create .create__foot .btn:disabled { opacity: .68; filter: saturate(.75); }
.create .create__way { border: 2px solid rgba(255, 214, 128, .38); box-shadow: inset 0 1px 0 rgba(255, 240, 200, .2), 0 18px 40px rgba(0, 0, 0, .48); background: linear-gradient(180deg, rgba(48, 24, 11, .78), rgba(32, 15, 7, .86)); }
.create .create__way .pane { box-shadow: 0 0 0 2px var(--timber-d), 0 0 22px rgba(255, 198, 86, .35); animation: cr-bob 2.2s ease-in-out infinite; }
@keyframes cr-bob { 50% { transform: translateY(-4px); } }
@container ui (max-height: 480px) {
  .create .create__body { padding: 14px 14px 10px; }
  .create .create__bar { padding-bottom: 8px; margin-bottom: 10px; }
  .create .create__lang button { padding: 0 9px; font-size: 12px; }
  .create .create__hi { margin-bottom: 10px; }
  .create .plate { padding: 6px 28px; }
  .create .plate input { height: 42px; font-size: 21px; }
  .create .nick__say { margin-top: 8px; min-height: 26px; padding: 4px 10px; font-size: 13px; }
}
@media (prefers-reduced-motion: reduce) {
  .create .create__card, .create .create__card.is-wait .plate, .create .create__card.is-ok .nick__say .ic, .create .create__card.is-wait .nick__say::before, .create .nick__sug button, .create .create__way .pane { animation: none; }
}`;
  document.head.append(s);
}

export class Creation {
  constructor(ui) { this.ui = ui; this.min = 3; this.max = 16; this.look = null; }
  get active() { return Boolean(this.el); }

  message(m) {
    if (m.min) this.min = m.min; if (m.max) this.max = m.max; if (m.look) this.look = this._start(m);
    if (m.done || m.step === 'done') { try { sessionStorage.removeItem('town.first'); } catch { /* private mode */ } return this.enter(m); }
    if (m.mayor !== undefined) this.ui.self.mayor = Boolean(m.mayor);
    if (m.cmd === 'check') return this.answer(m);
    if (m.quarters) { this.quarters = m.quarters; if (this.where) this._places(); }
    if (m.cmd === 'look') return; // our own draft, saved
    if (m.step === 'look') { this.name = m.name; return this.studio(); }
    if (m.ok === false) { if (!this.plate) this.nick(m.name, m.suggest); const clean = /^(Гость|Гість|Guest)\b/i.test(m.name || '') ? '' : m.name; this.input.value = clean || this.input.value; return this.answer(m); }
    // the first message, a reconnect or «back»: keep what is being typed
    if (this.plate && m.cmd !== 'back') { this.check(true); return; }
    this.nick(m.name, m.suggest);
  }

  /** A newcomer starts from a good ready look, not from the plain default; it is saved at once, so a reload shows the same person. */
  _start(m) {
    let seen = this.drafted; try { seen ||= sessionStorage.getItem('town.first'); } catch { /* private mode */ }
    if (seen) return m.look; this.drafted = true; try { sessionStorage.setItem('town.first', '1'); } catch { /* private mode */ }
    if (m.mayor) { this._mayorLook(); return m.look; }
    const look = surprise(); this.ui.send('create', { cmd: 'look', look }); return look;
  }

  /** The head of the town starts in his own suit (shared/mayor_look.json) and may still change it. */
  async _mayorLook() {
    const d = await fetch('/shared/mayor_look.json').then((r) => (r.ok ? r.json() : null)).catch(() => null), raw = d?.look || d; if (!raw?.outfits) return;
    this.look = normalizeLook(raw); this.ui.send('create', { cmd: 'look', look: this.look }); if (this.ui.studio?.first) this.ui.studio.dress(normalizeLook(raw)); else if (this.plate) this.plate.querySelector('.sill')?.replaceWith(faceEl(this.ui, this.look, { pane: true, emo: 'happy' }));
  }

  _screen(el, name) { this.el?.remove(); this.plate = null; if (this.ui.studio) { this.ui.studio.onClosed = null; this.ui.studio.close(true); } this.el = el; if (el) this.ui.el.append(el); this.ui.el.classList.toggle('creating', Boolean(el) || name === 'studio'); this.ui.syncOpen(); }

  // ── the plate by the door ──
  nick(name, suggest) {
    ensureStyles();
    if (/^(Гость|Гість|Guest)\b/i.test(String(name || '').trim())) name = ''; // nobody wants to delete a name the game has made up
    this.lastSuggest = suggest;
    let fresh = true;
    const langBar = seg([['uk', 'UK'], ['ru', 'RU'], ['en', 'EN']], getLang(), (code) => { setLang(code); }, t('settings.lang'));
    langBar.classList.add('create__lang');
    this.input = h('input', { type: 'text', value: name || '', maxlength: String(this.max + 8), placeholder: t('create.placeholder'), 'aria-label': t('create.placeholder'), 'aria-describedby': 'nick-say', autocomplete: 'off', autocapitalize: 'words', spellcheck: 'false', enterkeyhint: 'next', on: { focus: () => { if (fresh && this.input.value) { try { this.input.setSelectionRange(0, this.input.value.length); } catch { this.input.select(); } } }, mouseup: (e) => { if (fresh && this.input.value) { e.preventDefault(); this.input.select(); fresh = false; } }, input: () => { fresh = false; this.check(); }, keydown: (e) => { if (e.key !== 'Escape') e.stopPropagation(); } } });
    this.say = h('p.nick__say', { id: 'nick-say', role: 'status', 'aria-live': 'polite' }); this.sug = h('div.nick__sug'); this.go = btn(t('ui.next'), null, { ic: 'check' }); this.go.type = 'submit';
    const pane = faceEl(this.ui, normalizeLook(this.look || {}), { pane: true, emo: 'happy' });
    const form = h('form.create__card', { on: { submit: (e) => { e.preventDefault(); this.next(); } } }, h('div.win__eave'),
      h('div.create__in', h('div.create__body.scroll',
        h('div.create__bar', h('span.create__step', t('create.stepNick')), h('div.create__orn', { 'aria-hidden': 'true' }), langBar),
        h('div.create__hi', pane, h('div.grow', h('h2', t('create.welcome', { city: cityName(this.ui.city) })), h('p', t('create.plateAsk')))),
        h('div.plate', this.input, h('i'), h('i')), this.say, this.sug), h('div.create__foot', this.go)));
    this._screen(h('section.create', { role: 'dialog', 'aria-modal': 'true', 'aria-label': t('create.aria') }, form)); this.plate = form;
    this.suggest(suggest); if (name) this.check(true); else this.tell('', t('create.rules', { min: this.min, max: this.max }));
    if (this.ui.fine) { this.input.focus({ preventScroll: true }); this.input.select(); }
  }
  tell(kind, text) { this.plate?.classList.remove('is-ok', 'is-bad', 'is-wait'); if (kind) this.plate?.classList.add(`is-${kind}`); this.state = kind; clear(this.say, kind === 'ok' ? icon('check') : kind === 'bad' ? icon('alert') : null, h('span', text)); }
  suggest(list) { const cur = tidy(this.input?.value); clear(this.sug, (list || []).filter((s) => s !== cur).slice(0, 3).map((s) => h('button', { click: () => { this.input.value = s; this.check(true); } }, s))); }
  local(name) { return name.length < this.min ? t('create.short', { min: this.min }) : name.length > this.max ? t('create.long', { max: this.max }) : !OK.test(name) ? t('create.chars') : ''; }
  check(now) {
    clearTimeout(this.t); clearTimeout(this.slow); const name = tidy(this.input.value), bad = this.local(name);
    if (bad) { this.suggest([]); this.tell(name.length < this.min ? '' : 'bad', bad); return; }
    this.tell('wait', t('create.checking')); this.t = setTimeout(() => { this.asked = name; this.ui.send('create', { cmd: 'check', name }); this.slow = setTimeout(() => { if (this.plate && this.state === 'wait') this.tell('wait', t('create.waiting')); }, 3000); }, now ? 0 : 320);
  }
  answer(m) {
    if (!this.plate) return; const cur = tidy(this.input.value); if (m.name !== cur && m.cmd === 'check') return; // an answer to what is no longer typed
    clearTimeout(this.slow); this.go.disabled = false; if (m.ok === false || m.free === false) { this.tell('bad', m.error || t('create.taken')); this.suggest(m.suggest); } else { this.tell('ok', t('create.free')); this.suggest([]); }
  }
  next() {
    const name = tidy(this.input.value), bad = this.local(name); if (bad || this.state === 'bad') { this.tell('bad', bad || this.say.textContent); this.plate.querySelector('.plate').animate?.([{ transform: 'translateX(0)' }, { transform: 'translateX(-6px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(0)' }], { duration: 220 }); this.input.focus(); return; }
    clearTimeout(this.t); this.go.disabled = true; setTimeout(() => { if (this.go) this.go.disabled = false; }, 4000); this.input.blur(); this.ui.send('create', { cmd: 'name', name });
  }

  // ── the wardrobe ──
  studio() {
    const ui = this.ui; if (ui.studio?.first) return; this._screen(null, 'studio');
    ui.studio = new Wardrobe(ui, this.look || ui.look, undefined, { name: this.name, label: this.quarters?.length > 1 ? t('ui.next') : null,
      start: (look) => { if (this.quarters?.length > 1) this.district(look); else ui.send('create', { cmd: 'finish', look }); }, back: (look) => { ui.send('create', { cmd: 'look', look }); ui.send('create', { cmd: 'back' }); },
      draft: (look) => ui.send('create', { cmd: 'look', look }) });
    ui.syncOpen();
  }

  // ── the district of the first flat ──
  district(look) {
    ensureStyles(); this.look = look; this.ui.send('create', { cmd: 'look', look }); // the numbers of free flats come back with the answer
    if (!this.quarters?.length) { this.ui.send('create', { cmd: 'finish', look }); return; }
    const go = btn(t('create.whereGo'), () => { go.disabled = true; setTimeout(() => { go.disabled = false; }, 4000); this.ui.send('create', { cmd: 'finish', look, quarter: this.pick }); }, { ic: 'home' });
    this.pick = this.quarters.some((q) => q.id === this.pick) ? this.pick : this.quarters[0].id;
    const randBtn = h('button.where__rand', { type: 'button', click: () => { if (!this.quarters?.length) return; const pool = this.quarters.length > 1 ? this.quarters.filter((q) => q.id !== this.pick) : this.quarters; this.pick = pool[Math.floor(Math.random() * pool.length)].id; this._places(); } }, icon('dice'), h('span', t('create.whereRandom')));
    this.whereMap = h('div.where__map', { 'aria-label': t('create.whereMapAria') });
    this.where = h('div.where', { role: 'radiogroup', 'aria-label': t('create.whereAria') });
    const el = h('section.create', { role: 'dialog', 'aria-modal': 'true', 'aria-label': t('create.whereAria') }, h('div.create__card', h('div.win__eave'), h('div.create__in', h('div.create__body.scroll',
      h('div.where__tools', h('span.create__step', t('create.stepDistrict')), randBtn),
      h('div.create__hi', faceEl(this.ui, normalizeLook(look || {}), { pane: true, emo: 'happy' }), h('div.grow', h('h2', t('create.where')), h('p', t('create.whereSub')))),
      this.whereMap, this.where),
      h('div.create__foot', h('div.row', btn(t('create.whereBack'), () => { this.where = null; this.whereMap = null; this._screen(null); this.ui.studio = null; this.studio(); }, { kind: 'quiet' }), go)))));
    const where = this.where, whereMap = this.whereMap; this._screen(el, 'where'); this.ui.studio = null; this.where = where; this.whereMap = whereMap; this._places();
  }
  _drawWhereMap(say) {
    if (!this.whereMap || !this.quarters?.length || typeof document === 'undefined') return;
    const ns = 'http://www.w3.org/2000/svg', mk = (tag, attrs = {}) => { const n = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v)); return n; };
    const W = 320, H = 150, padX = 34, padY = 24;
    const pts = this.quarters.filter((q) => Number.isFinite(q.x) && Number.isFinite(q.z));
    if (!pts.length) { this.whereMap.hidden = true; return; }
    this.whereMap.hidden = false;
    const xs = pts.map((q) => q.x), zs = pts.map((q) => q.z);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
    const spanX = Math.max(1, maxX - minX), spanZ = Math.max(1, maxZ - minZ);
    const sx = (x) => padX + ((x - minX) / spanX) * (W - padX * 2);
    const sz = (z) => padY + ((z - minZ) / spanZ) * (H - padY * 2);
    const svg = mk('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': t('create.whereMapAria') });
    for (let i = 1; i < 4; i++) svg.append(mk('line', { x1: 0, y1: (H * i) / 4, x2: W, y2: (H * i) / 4, stroke: 'rgba(124,78,38,.12)', 'stroke-width': 1 }));
    for (let i = 1; i < 5; i++) svg.append(mk('line', { x1: (W * i) / 5, y1: 0, x2: (W * i) / 5, y2: H, stroke: 'rgba(124,78,38,.12)', 'stroke-width': 1 }));
    const ordered = [...pts].sort((a, b) => (a.id === this.pick ? 1 : b.id === this.pick ? -1 : 0));
    for (const q of ordered) {
      const cx = sx(q.x), cy = sz(q.z), on = q.id === this.pick;
      const g = mk('g', { class: `where__pin${on ? ' on' : ''}`, role: 'button', tabindex: '0', 'aria-label': say(`create.q.${q.id}`, q.id) });
      g.append(mk('circle', { class: 'halo', cx, cy, r: 10 }));
      g.append(mk('circle', { class: 'dot', cx, cy, r: on ? 6.5 : 5 }));
      const label = mk('text', { x: cx, y: cy > 26 ? cy - 10 : cy + 16, 'text-anchor': cx < 54 ? 'start' : cx > W - 54 ? 'end' : 'middle' });
      label.textContent = say(`create.q.${q.id}`, q.id);
      g.append(label);
      const select = () => { this.pick = q.id; this._places(); };
      g.addEventListener('click', select);
      g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(); } });
      svg.append(g);
    }
    clear(this.whereMap, svg);
  }
  _places() {
    const say = (k, d) => { const s = t(k); return s === k ? d : s; };
    if (this.quarters?.length && !this.quarters.some((q) => q.id === this.pick)) this.pick = this.quarters[0].id;
    this._drawWhereMap(say);
    clear(this.where, this.quarters.map((q) => h('button.where__i', { type: 'button', role: 'radio', 'aria-checked': String(q.id === this.pick), cls: q.id === this.pick ? 'on' : '', click: () => { this.pick = q.id; this._places(); } }, icon(q.id === this.pick ? 'check' : 'home'), h('span.grow', h('b', say(`create.q.${q.id}`, q.id)), h('span', say(`create.qs.${q.id}`, '')), h('small', t('create.flats', { n: q.free }))))));
  }

  // ── a short way to the town: until the first picture is ready ──
  enter(m) {
    ensureStyles();
    if (m.name) this.name = m.name; const look = this.ui.studio?.look; if (look) this.ui.look = look;
    this._screen(h('section.create.create--in', { role: 'status' }, h('div.create__way', faceEl(this.ui, normalizeLook(look || this.look || {}), { pane: true, emo: 'happy' }), h('h2', this.name || ''), h('p', t('create.ready')))));
    this.wait = setTimeout(() => this.leave(), 20000);
  }
  leave() { if (!this.el) return; clearTimeout(this.wait); const el = this.el; this.el = null; this.plate = null; el.classList.add('gone'); setTimeout(() => el.remove(), 400); this.ui.el.classList.remove('creating'); this.ui.syncOpen(); this.ui.lay.request(); this.ui.win.flush(); }
}
