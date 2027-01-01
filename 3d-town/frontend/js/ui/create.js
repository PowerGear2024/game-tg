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

export class Creation {
  constructor(ui) { this.ui = ui; this.min = 3; this.max = 16; this.look = null; }
  get active() { return Boolean(this.el); }

  message(m) {
    if (m.min) this.min = m.min; if (m.max) this.max = m.max; if (m.look) this.look = this._start(m);
    if (m.done || m.step === 'done') { try { sessionStorage.removeItem('town.first'); } catch { /* private mode */ } return this.enter(m); }
    if (m.mayor !== undefined) this.ui.self.mayor = Boolean(m.mayor);
    if (m.cmd === 'check') return this.answer(m);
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
    if (/^(Гость|Гість|Guest)\b/i.test(String(name || '').trim())) name = ''; // nobody wants to delete a name the game has made up
    this.lastSuggest = suggest;
    let fresh = true;
    const langBar = seg([['uk', 'UK'], ['ru', 'RU'], ['en', 'EN']], getLang(), (code) => { setLang(code); }, t('settings.lang'));
    this.input = h('input', { type: 'text', value: name || '', maxlength: String(this.max + 8), placeholder: t('create.placeholder'), 'aria-label': t('create.placeholder'), 'aria-describedby': 'nick-say', autocomplete: 'off', autocapitalize: 'words', spellcheck: 'false', enterkeyhint: 'next', on: { focus: () => { if (fresh && this.input.value) { try { this.input.setSelectionRange(0, this.input.value.length); } catch { this.input.select(); } } }, mouseup: (e) => { if (fresh && this.input.value) { e.preventDefault(); this.input.select(); fresh = false; } }, input: () => { fresh = false; this.check(); }, keydown: (e) => { if (e.key !== 'Escape') e.stopPropagation(); } } });
    this.say = h('p.nick__say', { id: 'nick-say', role: 'status', 'aria-live': 'polite' }); this.sug = h('div.nick__sug'); this.go = btn(t('ui.next'), null, { ic: 'check' }); this.go.type = 'submit';
    const pane = faceEl(this.ui, normalizeLook(this.look || {}), { pane: true, emo: 'happy' });
    const form = h('form.create__card', { on: { submit: (e) => { e.preventDefault(); this.next(); } } }, h('div.win__eave'),
      h('div.create__in', h('div.create__body.scroll', h('div.create__hi', pane, h('div.grow', h('h2', t('create.welcome', { city: cityName(this.ui.city) })), h('p', t('create.plateAsk')))),
        h('div.row', { style: { justifyContent: 'flex-end', marginBottom: '8px' } }, langBar),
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
    ui.studio = new Wardrobe(ui, this.look || ui.look, undefined, { name: this.name,
      start: (look) => ui.send('create', { cmd: 'finish', look }), back: (look) => { ui.send('create', { cmd: 'look', look }); ui.send('create', { cmd: 'back' }); },
      draft: (look) => ui.send('create', { cmd: 'look', look }) });
    ui.syncOpen();
  }

  // ── a short way to the town: until the first picture is ready ──
  enter(m) {
    if (m.name) this.name = m.name; const look = this.ui.studio?.look; if (look) this.ui.look = look;
    this._screen(h('section.create.create--in', { role: 'status' }, h('div.create__way', faceEl(this.ui, normalizeLook(look || this.look || {}), { pane: true, emo: 'happy' }), h('h2', this.name || ''), h('p', t('create.ready')))));
    this.wait = setTimeout(() => this.leave(), 20000);
  }
  leave() { if (!this.el) return; clearTimeout(this.wait); const el = this.el; this.el = null; this.plate = null; el.classList.add('gone'); setTimeout(() => el.remove(), 400); this.ui.el.classList.remove('creating'); this.ui.syncOpen(); this.ui.lay.request(); this.ui.win.flush(); }
}
