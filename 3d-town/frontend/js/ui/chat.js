/** Town chat and private letters. */
import { h, icon, clear, setText, round, store } from './dom.js';
import { hue, nick } from './data.js';
import { putFace } from './studio.js';
import { normalizeLook, outfitOf } from './look.js';
import { t } from '../i18n.js';

const SMILES = ['😊', '😂', '😍', '👋', '👍', '❤️', '🎉', '🔥', '😢', '😮', '😴', '🤔', '🌧️', '❄️', '🎣', '🏡'];
export class Chat {
  constructor(ui) {
    this.ui = ui; this.tab = 'all'; this.unread = 0; this.dmUnread = 0; this.peer = null;
    this.badge = h('span.dot', { hidden: true }); this.last = h('button.chat__last.off', { click: () => this.toggle(true) });
    this.bAll = h('button.on', { role: 'tab', click: () => this.show('all') }, t('chat.all')); this.dmBadge = h('span.dot', { hidden: true }); this.bDm = h('button', { role: 'tab', click: () => this.show('dm') }, t('chat.dm'), this.dmBadge);
    this.log = h('div.chat__log.scroll', { 'aria-live': 'off' }); this.dms = h('div.chat__log.scroll', { hidden: true });
    this.input = h('input', { type: 'text', maxlength: '240', placeholder: t('chat.placeholder'), 'aria-label': t('chat.inputAria'), enterkeyhint: 'send', autocomplete: 'off', on: {
      focus: () => { document.body.classList.add('typing'); ui.lay?.request(); }, blur: () => setTimeout(() => { if (document.activeElement !== this.input) { document.body.classList.remove('typing'); ui.lay?.request(); } }, 120),
      keydown: (e) => { e.stopPropagation(); if (e.key === 'Escape') this.input.blur(); } } });
    this.smileBtn = round('smile', t('chat.smiles'), () => { this.emo.hidden = !this.emo.hidden; });
    this.sendBtn = h('button.round.go', { type: 'submit', 'aria-label': t('chat.send') }, icon('send'));
    this.form = h('form.chat__form', { on: { submit: (e) => { e.preventDefault(); this.submit(); } } }, this.input, this.smileBtn, this.sendBtn);
    this.emo = h('div.chat__emo', { hidden: true }, SMILES.map((s) => h('button', { on: { pointerdown: (e) => e.preventDefault() }, click: () => { this.input.value += s; } }, s)));
    this.openBtn = h('button.round', { click: () => this.toggle(true), 'aria-label': t('chat.open') }, icon('chat'), this.badge);
    this.minBtn = h('button.chat__min', { click: () => this.toggle(false), 'aria-label': t('chat.min') }, icon('down'));
    this.el = h('section.chat', { 'aria-label': t('chat.aria') },
      h('div.chat__open', this.openBtn, this.last),
      h('div.chat__tabs', { role: 'tablist' }, this.bAll, this.bDm, this.minBtn),
      h('div.chat__box', this.log, this.dms, this.emo, this.form));
    ui.hud.el.append(this.el);
    // a small screen or a finger: folded until the player opens it himself, and then as he left it
    this.key = ui.fine && !ui.small() ? 'chat' : 'chatSmall'; this.toggle(store.get(this.key, this.key === 'chat'), true);
  }
  relabel() {
    this.bAll.textContent = t('chat.all');
    this.bDm.replaceChildren(t('chat.dm'), this.dmBadge);
    this.input.placeholder = t('chat.placeholder');
    this.input.setAttribute('aria-label', t('chat.inputAria'));
    this.smileBtn.setAttribute('aria-label', t('chat.smiles'));
    this.sendBtn.setAttribute('aria-label', t('chat.send'));
    this.openBtn.setAttribute('aria-label', t('chat.open'));
    this.minBtn.setAttribute('aria-label', t('chat.min'));
    this.el.setAttribute('aria-label', t('chat.aria'));
  }
  toggle(on, silent) { this.open = on; this.el.classList.toggle('open', on); if (!silent) store.set(this.key, on); this.ui.lay?.run(); if (on) { this._seen(); this._end(this.log); } }
  _end(el) { el.scrollTop = el.scrollHeight; }
  _seen() { if (this.open && this.tab === 'all') this.unread = 0; this._badges(); }
  _badges() {
    const n = this.unread + this.dmUnread; this.badge.hidden = !n; setText(this.badge, n > 99 ? '99+' : n);
    const o = this.tab === 'all' ? this.dmUnread : this.unread; this.dmBadge.hidden = !this.dmUnread || this.tab !== 'all'; setText(this.dmBadge, this.dmUnread); void o;
  }
  show(tab) {
    this.tab = tab; const all = tab === 'all';
    this.bAll.classList.toggle('on', all); this.bDm.classList.toggle('on', !all); this.log.hidden = !all; this.dms.hidden = all; this.form.hidden = !all && !this.peer;
    if (all) this._end(this.log); else { this.dmUnread = 0; if (!this.peer) this.list(); }
    this._seen();
  }
  line(m, self) {
    const id = m.senderId, name = m.senderName || nick(m);
    if (m.system || !name) return h('p.sys', m.text);
    return h('p', h('button.who', { style: { '--c': self ? '#8cc6ff' : hue(name) }, click: () => { if (!self && id != null) this.ui.playerCard({ telegramId: id, name }); } }, `${name}: `), m.text);
  }
  isMe(id) { return id != null && String(id).replace('p:', '') === String(this.ui.selfId ?? '').replace('p:', ''); }
  add(m, silent) {
    const me = this.isMe(m.senderId), stick = this.log.scrollHeight - this.log.scrollTop - this.log.clientHeight < 40;
    this.log.append(this.line(m, me)); while (this.log.childElementCount > 120) this.log.firstChild.remove();
    if (stick || me) this._end(this.log);
    if (silent) return;
    if (!me && !(this.open && this.tab === 'all')) this.unread += 1;
    this._badges();
    if (!this.open) { clear(this.last, h('span', m.senderName ? h('b', { style: { '--c': hue(m.senderName) } }, `${m.senderName}:`) : null, ` ${m.text}`)); this.last.classList.remove('off'); clearTimeout(this._t); this._t = setTimeout(() => this.last.classList.add('off'), 7000); }
  }
  reset(list) { this.log.replaceChildren(); for (const m of list || []) this.add(m, true); this._end(this.log); }
  submit() {
    const text = this.input.value.trim(); if (!text) return;
    if (this.tab === 'dm') { if (!this.peer) return; this.ui.send('dm', { recipientId: this.peer.telegramId, text }); } else this.ui.send('chat', { text });
    this.input.value = ''; this.emo.hidden = true; if (!this.ui.fine) this.input.blur();
  }
  // ── letters
  async list() {
    this.peer = null; this.form.hidden = true; clear(this.dms, h('p.sys', t('chat.loadingDms')));
    const c = (await Promise.resolve(this.ui.h.fetchDmConversations?.()).catch(() => null)) || [];
    if (this.peer || this.tab !== 'dm') return;
    clear(this.dms, c.length ? c.map(({ peer, unread, lastText }) => {
      const f = h('span.face'); const L = normalizeLook(peer.avatar); putFace(f, L, outfitOf(L, this.ui.season), { w: 72 });
      return h('button.dm', { click: () => this.openDm(peer) }, f, h('span.grow', peer.nickname, h('small', lastText || (peer.online ? t('chat.inTown') : t('chat.offline')))), unread ? h('span.dot', unread) : null);
    }) : h('p.sys', t('chat.noDms')));
  }
  async openDm(peer) {
    this.toggle(true, true); this.tab = 'dm'; this.peer = peer; this.show('dm'); this.form.hidden = false;
    this.thread = h('div'); clear(this.dms, h('div.dm__peer', round('back', t('chat.backToList'), () => this.list()), nick(peer)), this.thread);
    const list = (await Promise.resolve(this.ui.h.fetchDmHistory?.(peer.telegramId)).catch(() => null)) || [];
    if (this.peer !== peer) return;
    for (const m of list) this._dmLine(m);
    if (!list.length) this.thread.append(h('p.sys', t('chat.firstDm')));
    this._end(this.dms); if (this.ui.fine) this.input.focus();
  }
  _dmLine(m) { const me = this.isMe(m.senderId); this.thread.append(this.line({ ...m, senderName: me ? t('ui.you') : nick(this.peer) }, me)); }
  dm(m) {
    const me = this.isMe(m.senderId), other = me ? m.recipientId : m.senderId;
    if (this.tab === 'dm' && this.peer && String(this.peer.telegramId) === String(other)) { this.thread.querySelector('.sys')?.remove(); this._dmLine(m); this._end(this.dms); if (this.open) return; }
    if (me) return;
    this.dmUnread += 1; this._badges(); this.ui.toast(`${m.senderName || t('ui.letter')}: ${String(m.text).slice(0, 60)}`, 'mail');
    if (this.tab === 'dm' && !this.peer) this.list();
  }
}
