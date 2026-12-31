/**
 * Mobile-game HUD controller matching the reference screenshots,
 * including a live 3D rotating character preview inside the customizer.
 */
import * as THREE from 'three';
import { buildAvatarMesh } from './avatars.js';

const WEATHER_META = {
  DAY: { icon: '☀️', text: 'День' },
  SUNSET: { icon: '🌅', text: 'Закат' },
  RAIN: { icon: '🌧️', text: 'Дождь' },
  SNOW: { icon: '❄️', text: 'Снег' },
};

export class UIController {
  constructor(callbacks = {}) {
    this.cb = callbacks;
    this.selfId = null;
    this.chatUnread = 0;
    this.dmUnread = 0;
    this.activeTab = 'public';
    this.activeDmPeer = null;
    this.selectedPlayer = null;
    this.joystick = { x: 0, y: 0, active: false };

    this._cache();
    this._bindEvents();
    this._initJoystick();
    this._startClock();
  }

  _cache() {
    const $ = (id) => document.getElementById(id);
    this.el = {
      splash: $('boot-splash'),
      splashStatus: $('splash-status'),
      splashProgress: $('splash-progress'),
      hud: $('hud'),
      curtain: $('transition-curtain'),
      connBanner: $('conn-banner'),
      toasts: $('toast-container'),
      hudAvatar: $('hud-avatar-badge'),
      hudNick: $('hud-nickname'),
      hudLevel: $('hud-level'),
      hudXpFill: $('hud-xp-fill'),
      resWood: $('res-wood'),
      resStone: $('res-stone'),
      resFish: $('res-fish'),
      hudRoomName: $('hud-room-name'),
      hudRoomPill: $('hud-room-pill'),
      hudOnline: $('hud-online-count'),
      hudWeatherIcon: $('hud-weather-icon'),
      hudWeatherText: $('hud-weather-text'),
      hudClock: $('hud-clock'),
      hudCameraIcon: $('hud-camera-icon'),
      hudAudioIcon: $('hud-audio-icon'),
      weatherPopover: $('weather-popover'),
      btnWeather: $('btn-weather'),
      btnCamera: $('btn-camera'),
      btnAudio: $('btn-audio'),
      btnProfileSelf: $('btn-profile-self'),
      btnHouses: $('btn-houses'),
      btnFamily: $('btn-family'),
      btnCustomize: $('btn-customize'),
      btnInteract: $('btn-interact'),
      btnInteractCircle: $('btn-interact-circle'),
      interactIcon: $('interact-icon'),
      interactLabel: $('interact-label'),
      btnStand: $('btn-stand'),
      btnJump: $('btn-jump'),
      btnEmotes: $('btn-emotes'),
      emoteBar: $('emote-bar'),
      chatDock: $('chat-dock'),
      tabPublic: $('tab-chat-public'),
      tabDm: $('tab-chat-dm'),
      btnCollapse: $('btn-chat-collapse'),
      publicPane: $('chat-public-pane'),
      dmPane: $('chat-dm-pane'),
      dmHeaderRow: $('dm-header-row'),
      badgeChat: $('badge-chat'),
      badgeDm: $('badge-dm'),
      chatMessages: $('chat-messages'),
      chatForm: $('chat-form'),
      chatInput: $('chat-input'),
      btnDmBack: $('btn-dm-back'),
      dmTitle: $('dm-title'),
      dmConversations: $('dm-conversations'),
      dmThread: $('dm-thread'),
      dmForm: $('dm-form'),
      dmInput: $('dm-input'),
      modalPlayer: $('modal-player'),
      pcAvatar: $('pc-avatar'),
      pcName: $('pc-name'),
      pcSub: $('pc-sub'),
      pcExtra: $('pc-profile-extra'),
      pcBtnDm: $('pc-btn-dm'),
      pcBtnFamily: $('pc-btn-family'),
      pcBtnProfile: $('pc-btn-profile'),
      modalHouses: $('modal-houses'),
      housesList: $('houses-list'),
      modalFamily: $('modal-family'),
      famCreateView: $('family-create-view'),
      famInfoView: $('family-info-view'),
      famNameInput: $('fam-name-input'),
      famHouseSelect: $('fam-house-select'),
      famBtnCreate: $('fam-btn-create'),
      famTitle: $('fam-title'),
      famLevel: $('fam-level'),
      famMembers: $('fam-members'),
      famUpgradeCost: $('fam-upgrade-cost'),
      famBtnUpgrade: $('fam-btn-upgrade'),
      famBtnLeave: $('fam-btn-leave'),
      modalFamilyInvite: $('modal-family-invite'),
      famInviteText: $('fam-invite-text'),
      famInviteAccept: $('fam-invite-accept'),
      famInviteDecline: $('fam-invite-decline'),
      modalCustomize: $('modal-customize'),
      custNick: $('cust-nickname'),
      custPreviewCanvas: $('cust-preview-canvas'),
      custSave: $('cust-save'),
      modalCook: $('modal-cook'),
      joystickZone: $('joystick-zone'),
      joystickBase: $('joystick-base'),
      joystickKnob: $('joystick-knob'),
    };
  }

  _startClock() {
    const update = () => {
      const d = new Date();
      const hh = String(d.getHours()).padStart(2, '0');
      const mm = String(d.getMinutes()).padStart(2, '0');
      if (this.el.hudClock) this.el.hudClock.textContent = `${hh}:${mm}`;
    };
    update();
    setInterval(update, 30000);
  }

  _bindEvents() {
    document.querySelectorAll('[data-close]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = document.getElementById(btn.dataset.close);
        if (target) target.classList.add('hidden');
      });
    });

    this.el.btnWeather.addEventListener('click', (e) => {
      e.stopPropagation();
      this.el.weatherPopover.classList.toggle('hidden');
    });
    this.el.weatherPopover.querySelectorAll('button[data-weather]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.el.weatherPopover.classList.add('hidden');
        this.cb.onSetWeather?.(btn.dataset.weather);
      });
    });
    window.addEventListener('click', (e) => {
      if (!this.el.weatherPopover.contains(e.target) && !this.el.btnWeather.contains(e.target)) {
        this.el.weatherPopover.classList.add('hidden');
      }
    });

    this.el.btnCamera.addEventListener('click', () => this.cb.onToggleCamera?.());
    this.el.btnAudio.addEventListener('click', () => {
      const muted = this.cb.onToggleAudio?.();
      this.el.hudAudioIcon.textContent = muted ? '🔇' : '🔊';
    });

    this.el.btnInteract.addEventListener('click', () => this.cb.onInteract?.());
    this.el.btnInteractCircle.addEventListener('click', () => this.cb.onInteract?.());
    this.el.btnStand.addEventListener('click', () => this.cb.onStand?.());
    this.el.btnJump.addEventListener('click', () => this.cb.onJump?.());

    this.el.btnProfileSelf.addEventListener('click', () => this.cb.onOpenCustomize?.());
    this.el.btnCustomize.addEventListener('click', () => this.cb.onOpenCustomize?.());
    this.el.btnHouses.addEventListener('click', () => this.cb.onOpenHouses?.());
    this.el.btnFamily.addEventListener('click', () => this.cb.onOpenFamily?.());

    this.el.famBtnCreate.addEventListener('click', () => {
      this.cb.onCreateFamily?.(this.el.famNameInput.value.trim(), this.el.famHouseSelect.value);
    });
    this.el.famBtnUpgrade.addEventListener('click', () => this.cb.onUpgradeFamily?.());
    this.el.famBtnLeave.addEventListener('click', () => this.cb.onLeaveFamily?.());
    this.el.famInviteAccept.addEventListener('click', () => {
      this.el.modalFamilyInvite.classList.add('hidden');
      if (this._pendingInvite) this.cb.onRespondFamily?.(this._pendingInvite.familyId, true);
    });
    this.el.famInviteDecline.addEventListener('click', () => {
      this.el.modalFamilyInvite.classList.add('hidden');
      if (this._pendingInvite) this.cb.onRespondFamily?.(this._pendingInvite.familyId, false);
    });

    this.el.btnEmotes.addEventListener('click', () => this.el.emoteBar.classList.toggle('hidden'));
    this.el.emoteBar.querySelectorAll('button[data-emote]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.el.emoteBar.classList.add('hidden');
        this.cb.onEmote?.(btn.dataset.emote);
      });
    });

    this.el.btnCollapse.addEventListener('click', () => {
      this.el.chatDock.classList.toggle('collapsed');
    });

    this.el.tabPublic.addEventListener('click', () => {
      this.activeTab = 'public';
      this.chatUnread = 0;
      this._updateBadges();
      this.el.tabPublic.classList.add('active');
      this.el.tabDm.classList.remove('active');
      this.el.publicPane.classList.remove('hidden');
      this.el.dmPane.classList.add('hidden');
      this.el.chatDock.classList.remove('collapsed');
    });

    this.el.tabDm.addEventListener('click', () => {
      this.activeTab = 'dm';
      this.dmUnread = 0;
      this._updateBadges();
      this.el.tabDm.classList.add('active');
      this.el.tabPublic.classList.remove('active');
      this.el.dmPane.classList.remove('hidden');
      this.el.publicPane.classList.add('hidden');
      this.el.chatDock.classList.remove('collapsed');
      this.showDmList();
      this.cb.onOpenDmList?.();
    });

    this.el.chatForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = this.el.chatInput.value.trim();
      if (!text) return;
      this.cb.onSendChat?.(text);
      this.el.chatInput.value = '';
    });

    this.el.btnDmBack.addEventListener('click', () => {
      this.showDmList();
      this.cb.onOpenDmList?.();
    });

    this.el.dmForm.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!this.activeDmPeer) return;
      const text = this.el.dmInput.value.trim();
      if (!text) return;
      this.cb.onSendDm?.(this.activeDmPeer.telegramId, text);
      this.el.dmInput.value = '';
    });

    this.el.pcBtnDm.addEventListener('click', () => {
      if (!this.selectedPlayer) return;
      this.el.modalPlayer.classList.add('hidden');
      this.openDmThread(this.selectedPlayer);
      this.cb.onOpenDmThread?.(this.selectedPlayer.telegramId);
    });
    this.el.pcBtnProfile.addEventListener('click', () => {
      if (!this.selectedPlayer) return;
      this.cb.onViewProfile?.(this.selectedPlayer.telegramId);
    });
    this.el.pcBtnFamily.addEventListener('click', () => {
      if (!this.selectedPlayer) return;
      this.el.modalPlayer.classList.add('hidden');
      this.cb.onInviteFamily?.(this.selectedPlayer.telegramId);
    });

    this._initCustomizerControls();
    this.el.custSave.addEventListener('click', () => {
      const data = {
        nickname: this.el.custNick.value.trim(),
        avatar: { ...this._draftAvatar },
      };
      this.el.modalCustomize.classList.add('hidden');
      this._stopPreviewLoop();
      this.cb.onSaveAvatar?.(data);
    });

    this.el.modalCook.querySelectorAll('.cook-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.el.modalCook.classList.add('hidden');
        this.cb.onCookDish?.(btn.dataset.dish);
      });
    });
  }

  _initJoystick() {
    let activeId = null;
    const maxDist = 32;
    const updateKnob = (dx, dy) => {
      const dist = Math.hypot(dx, dy);
      const clamped = Math.min(maxDist, dist);
      const angle = Math.atan2(dy, dx);
      const kx = Math.cos(angle) * clamped;
      const ky = Math.sin(angle) * clamped;
      this.el.joystickKnob.style.transform = `translate(${kx}px, ${ky}px)`;
      this.joystick.x = kx / maxDist;
      this.joystick.y = ky / maxDist;
      this.joystick.active = clamped > 4;
    };

    const reset = () => {
      activeId = null;
      this.el.joystickBase.classList.remove('active');
      this.el.joystickKnob.style.transform = 'translate(0px, 0px)';
      this.joystick.x = 0;
      this.joystick.y = 0;
      this.joystick.active = false;
    };

    this.el.joystickZone.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      activeId = e.pointerId;
      this.el.joystickZone.setPointerCapture(e.pointerId);
      this.el.joystickBase.classList.add('active');
      const rect = this.el.joystickBase.getBoundingClientRect();
      updateKnob(e.clientX - (rect.left + rect.width / 2), e.clientY - (rect.top + rect.height / 2));
    });
    this.el.joystickZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== activeId) return;
      e.stopPropagation();
      const rect = this.el.joystickBase.getBoundingClientRect();
      updateKnob(e.clientX - (rect.left + rect.width / 2), e.clientY - (rect.top + rect.height / 2));
    });
    this.el.joystickZone.addEventListener('pointerup', (e) => {
      if (e.pointerId === activeId) reset();
    });
    this.el.joystickZone.addEventListener('pointercancel', reset);
  }

  setSplash(percent, text) {
    if (this.el.splashProgress) this.el.splashProgress.style.width = `${percent}%`;
    if (text && this.el.splashStatus) this.el.splashStatus.textContent = text;
  }

  hideSplash() {
    this.el.hud.classList.remove('hidden');
    this.el.splash.classList.add('fade-out');
    setTimeout(() => this.el.splash.classList.add('hidden'), 480);
  }

  setCurtain(active) { this.el.curtain.classList.toggle('active', Boolean(active)); }
  setConnected(connected) { this.el.connBanner.classList.toggle('hidden', connected); }

  toast(text) {
    const div = document.createElement('div');
    div.className = 'toast';
    div.textContent = text;
    this.el.toasts.appendChild(div);
    setTimeout(() => div.remove(), 3100);
  }

  updateSelf(user) {
    this.selfId = user.telegramId;
    this.el.hudNick.textContent = user.nickname;
    this.el.hudLevel.textContent = `Ур. ${user.level || 1}`;
    this.el.hudXpFill.style.width = `${(user.xp || 0) % 100}%`;
    this.el.hudAvatar.textContent = (user.nickname || 'Г').charAt(0).toUpperCase();
    if (user.avatar?.topColor) this.el.hudAvatar.style.background = user.avatar.topColor;
    this.updateInventory(user.inventory);
  }

  updateInventory(inv) {
    if (!inv) return;
    if (this.el.resWood) this.el.resWood.textContent = String(inv.wood ?? 0);
    if (this.el.resStone) this.el.resStone.textContent = String(inv.stone ?? 0);
    if (this.el.resFish) this.el.resFish.textContent = String(inv.fish ?? 0);
  }

  updateProgress(xp, level, inventory = null) {
    this.el.hudLevel.textContent = `Ур. ${level}`;
    this.el.hudXpFill.style.width = `${xp % 100}%`;
    if (inventory) this.updateInventory(inventory);
  }

  updateRoom(roomName, isIndoor) {
    this.el.hudRoomName.textContent = roomName;
    this.el.hudRoomPill.classList.toggle('hidden', !isIndoor);
  }

  updateOnlineCount(total) { this.el.hudOnline.textContent = String(total); }

  updateWeather(mode) {
    const meta = WEATHER_META[mode] || WEATHER_META.DAY;
    this.el.hudWeatherIcon.textContent = meta.icon;
    this.el.hudWeatherText.textContent = meta.text;
    this.el.weatherPopover.querySelectorAll('button[data-weather]').forEach((b) => {
      b.classList.toggle('active', b.dataset.weather === mode);
    });
  }

  updateCameraIcon(mode) {
    this.el.hudCameraIcon.textContent = mode === 'overview' ? '🗺️' : mode === 'interior' ? '🏠' : '⛶';
  }

  setInteractPrompt(prompt) {
    if (!prompt) {
      this.el.btnInteract.classList.add('hidden');
      return;
    }
    this.el.interactIcon.textContent = prompt.icon || '✨';
    this.el.interactLabel.textContent = prompt.label;
    this.el.btnInteract.classList.remove('hidden');
  }

  setSitting(isSitting) {
    this.el.btnStand.classList.toggle('hidden', !isSitting);
    this.el.btnJump.classList.toggle('hidden', isSitting);
  }

  resetRoomChat(messages) {
    this.el.chatMessages.innerHTML = '';
    for (const m of messages || []) this.appendChatMessage(m, true);
  }

  appendChatMessage(msg, silent = false) {
    const mine = msg.senderId === this.selfId;
    const item = document.createElement('div');
    item.className = `chat-line${mine ? ' mine' : ''}`;
    const author = document.createElement('span');
    author.className = 'msg-author';
    author.textContent = `${msg.senderName}:`;
    const body = document.createElement('span');
    body.textContent = msg.text;
    item.append(author, body);
    this.el.chatMessages.appendChild(item);
    this.el.chatMessages.scrollTop = this.el.chatMessages.scrollHeight;

    if (!silent && !mine && this.activeTab !== 'public') {
      this.chatUnread += 1;
      this._updateBadges();
    }
  }

  showDmList() {
    this.activeDmPeer = null;
    this.el.dmHeaderRow.classList.add('hidden');
    this.el.dmConversations.classList.remove('hidden');
    this.el.dmThread.classList.add('hidden');
    this.el.dmForm.classList.add('hidden');
  }

  renderDmConversations(convs) {
    this.el.dmConversations.innerHTML = '';
    if (!convs || convs.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'dm-empty';
      empty.textContent = 'Нажмите на персонажа в городе, чтобы написать в личные сообщения.';
      this.el.dmConversations.appendChild(empty);
      return;
    }
    for (const c of convs) {
      const btn = document.createElement('button');
      btn.className = 'dm-conv-item';
      const dot = c.peer.online ? '🟢' : '⚪';
      btn.innerHTML = `<span>${dot}</span><div style="flex:1"><strong></strong></div>`;
      btn.querySelector('strong').textContent = `${c.peer.nickname} (Ур. ${c.peer.level})`;
      if (c.unread > 0) {
        const b = document.createElement('span');
        b.className = 'badge';
        b.textContent = String(c.unread);
        btn.appendChild(b);
      }
      btn.addEventListener('click', () => {
        this.openDmThread(c.peer);
        this.cb.onOpenDmThread?.(c.peer.telegramId);
      });
      this.el.dmConversations.appendChild(btn);
    }
  }

  openDmThread(peer) {
    this.activeDmPeer = peer;
    this.activeTab = 'dm';
    this.el.tabDm.classList.add('active');
    this.el.tabPublic.classList.remove('active');
    this.el.dmPane.classList.remove('hidden');
    this.el.publicPane.classList.add('hidden');
    this.el.chatDock.classList.remove('collapsed');
    this.el.dmHeaderRow.classList.remove('hidden');
    this.el.dmTitle.textContent = peer.nickname;
    this.el.dmConversations.classList.add('hidden');
    this.el.dmThread.classList.remove('hidden');
    this.el.dmForm.classList.remove('hidden');
    this.el.dmThread.innerHTML = '';
    this.dmUnread = 0;
    this._updateBadges();
  }

  renderDmHistory(messages) {
    this.el.dmThread.innerHTML = '';
    for (const m of messages || []) this.appendDmMessage(m, true);
  }

  appendDmMessage(msg, silent = false) {
    const mine = msg.senderId === this.selfId;
    const isCurrentThread =
      this.activeTab === 'dm' &&
      this.activeDmPeer &&
      (msg.senderId === this.activeDmPeer.telegramId || msg.recipientId === this.activeDmPeer.telegramId);

    if (isCurrentThread) {
      const item = document.createElement('div');
      item.className = `chat-line${mine ? ' mine' : ''}`;
      const author = document.createElement('span');
      author.className = 'msg-author';
      author.textContent = mine ? 'Вы:' : `${this.activeDmPeer.nickname}:`;
      const body = document.createElement('span');
      body.textContent = msg.text;
      item.append(author, body);
      this.el.dmThread.appendChild(item);
      this.el.dmThread.scrollTop = this.el.dmThread.scrollHeight;
    } else if (!silent && !mine) {
      this.dmUnread += 1;
      this._updateBadges();
      this.toast(`✉️ ${msg.senderName || 'ЛС'}: ${msg.text.slice(0, 42)}`);
    }
  }

  openPlayerCard(player) {
    this.selectedPlayer = player;
    this.el.pcName.textContent = player.nickname;
    this.el.pcSub.textContent = `Уровень ${player.level || 1} • В сети`;
    this.el.pcAvatar.textContent = (player.nickname || 'Г').charAt(0).toUpperCase();
    this.el.pcAvatar.style.background = player.avatar?.topColor || '#e67e45';
    this.el.pcExtra.classList.add('hidden');
    this.el.modalPlayer.classList.remove('hidden');
  }

  showProfileExtra(profile) {
    const loc = profile.online
      ? profile.roomId === 'town_main'
        ? 'На площади'
        : 'В одном из домов'
      : 'Не в сети';
    const famText = profile.family ? `${profile.family.name} (Ур. ${profile.family.level})` : 'Нет';
    this.el.pcExtra.innerHTML = `
      <div>Ник: <strong></strong></div>
      <div>Уровень: <strong>${profile.level}</strong> (${profile.xp} XP)</div>
      <div>Семья: <strong></strong></div>
      <div>Статус: <strong>${loc}</strong></div>
    `;
    const strongs = this.el.pcExtra.querySelectorAll('strong');
    strongs[0].textContent = profile.nickname;
    strongs[2].textContent = famText;
    this.el.pcExtra.classList.remove('hidden');
  }

  openHousesModal(houses, roomCounts = {}) {
    if (!this.el.housesList) return;
    this.el.housesList.innerHTML = '';
    for (const h of houses) {
      const count = roomCounts[h.id] || 0;
      const btn = document.createElement('button');
      btn.className = 'dm-conv-item';
      btn.innerHTML = `<span style="font-size:18px">🏠</span><div style="flex:1"><strong></strong><div style="font-size:11px;opacity:.7"></div></div><span style="font-size:12px;opacity:.85">👥 ${count}</span>`;
      btn.querySelector('strong').textContent = h.name;
      btn.querySelector('div > div').textContent = `Крыша: ${h.roofType} • Фасад: ${h.facadeType}`;
      btn.addEventListener('click', () => {
        this.el.modalHouses.classList.add('hidden');
        this.cb.onSelectHouseWaypoint?.(h);
      });
      this.el.housesList.appendChild(btn);
    }
    this.el.modalHouses.classList.remove('hidden');
  }

  openFamilyModal(family) {
    this.renderFamily(family);
    this.el.modalFamily.classList.remove('hidden');
  }

  renderFamily(family) {
    if (!family) {
      this.el.famCreateView.classList.remove('hidden');
      this.el.famInfoView.classList.add('hidden');
      return;
    }
    this.el.famCreateView.classList.add('hidden');
    this.el.famInfoView.classList.remove('hidden');
    this.el.famTitle.textContent = family.name;
    this.el.famLevel.textContent = String(family.level);
    this.el.famMembers.textContent = (family.members || []).map((m) => m.nickname).join(', ');
    const cw = 4 * family.level;
    const cs = 3 * family.level;
    this.el.famUpgradeCost.textContent = `Улучшение до ур. ${family.level + 1}: ${cw} 🪵, ${cs} 🪨`;
  }

  showFamilyInvite(msg) {
    this._pendingInvite = msg;
    this.el.famInviteText.textContent = `${msg.fromName} приглашает вас в семью «${msg.familyName}».`;
    this.el.modalFamilyInvite.classList.remove('hidden');
  }

  _initCustomizerControls() {
    this._draftAvatar = {
      hairStyle: 'short',
      hairColor: '#4a3222',
      topStyle: 'sweater',
      topColor: '#3b82f6',
      pantsColor: '#2b3340',
      shoesColor: '#4a301d',
      hat: 'none',
      accessory: 'none',
      skinColor: '#f4cbb0',
    };

    // Build color swatch buttons
    document.querySelectorAll('.swatch-row[data-cust-color]').forEach((row) => {
      const key = row.dataset.custColor;
      const colors = (row.dataset.colors || '').split(',').filter(Boolean);
      for (const col of colors) {
        const sw = document.createElement('button');
        sw.type = 'button';
        sw.className = 'swatch';
        sw.dataset.val = col;
        sw.style.background = col;
        sw.addEventListener('click', () => {
          this._draftAvatar[key] = col;
          this._syncCustomizerUI();
          this._refreshPreviewMesh();
        });
        row.appendChild(sw);
      }
    });

    // Bind chip selectors
    document.querySelectorAll('.chip-row[data-cust-group]').forEach((row) => {
      const key = row.dataset.custGroup;
      row.querySelectorAll('.chip').forEach((btn) => {
        btn.addEventListener('click', () => {
          this._draftAvatar[key] = btn.dataset.val;
          this._syncCustomizerUI();
          this._refreshPreviewMesh();
        });
      });
    });

    // Drag to rotate 3D preview
    this._previewRotY = 0.35;
    let dragging = false;
    let lastX = 0;
    this.el.custPreviewCanvas?.addEventListener('pointerdown', (e) => {
      dragging = true;
      lastX = e.clientX;
    });
    window.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      this._previewRotY += (e.clientX - lastX) * 0.015;
      lastX = e.clientX;
    });
    window.addEventListener('pointerup', () => { dragging = false; });

    // Stop preview loop when closed via X
    this.el.modalCustomize.querySelector('[data-close]')?.addEventListener('click', () => {
      this._stopPreviewLoop();
    });
  }

  _syncCustomizerUI() {
    document.querySelectorAll('.chip-row[data-cust-group]').forEach((row) => {
      const key = row.dataset.custGroup;
      row.querySelectorAll('.chip').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.val === this._draftAvatar[key]);
      });
    });
    document.querySelectorAll('.swatch-row[data-cust-color]').forEach((row) => {
      const key = row.dataset.custColor;
      row.querySelectorAll('.swatch').forEach((sw) => {
        sw.classList.toggle('active', sw.dataset.val.toLowerCase() === (this._draftAvatar[key] || '').toLowerCase());
      });
    });
  }

  _refreshPreviewMesh() {
    if (!this._previewScene) return;
    if (this._previewMesh) this._previewScene.remove(this._previewMesh);
    this._previewMesh = buildAvatarMesh(this._draftAvatar);
    this._previewMesh.position.set(0, -0.82, 0);
    this._previewScene.add(this._previewMesh);
  }

  _startPreviewLoop() {
    if (!this.el.custPreviewCanvas) return;
    if (!this._previewRenderer) {
      this._previewRenderer = new THREE.WebGLRenderer({
        canvas: this.el.custPreviewCanvas,
        alpha: true,
        antialias: true,
      });
      this._previewRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this._previewRenderer.setSize(210, 185, false);
      this._previewScene = new THREE.Scene();
      this._previewCamera = new THREE.PerspectiveCamera(36, 210 / 185, 0.1, 20);
      this._previewCamera.position.set(0, 0.25, 3.15);
      this._previewScene.add(new THREE.HemisphereLight(0xfff5e4, 0x3b4d63, 1.3));
      const dir = new THREE.DirectionalLight(0xffffff, 1.2);
      dir.position.set(2, 3, 3);
      this._previewScene.add(dir);
    }
    this._refreshPreviewMesh();
    this._previewRunning = true;
    const tick = () => {
      if (!this._previewRunning) return;
      if (this._previewMesh) {
        this._previewRotY += 0.008;
        this._previewMesh.rotation.y = this._previewRotY;
      }
      this._previewRenderer.render(this._previewScene, this._previewCamera);
      this._previewRaf = requestAnimationFrame(tick);
    };
    tick();
  }

  _stopPreviewLoop() {
    this._previewRunning = false;
    if (this._previewRaf) cancelAnimationFrame(this._previewRaf);
  }

  openCustomizeModal(user) {
    this._draftAvatar = { ...this._draftAvatar, ...(user.avatar || {}) };
    this.el.custNick.value = user.nickname || '';
    this._syncCustomizerUI();
    this.el.modalCustomize.classList.remove('hidden');
    this._startPreviewLoop();
  }

  openCookModal() { this.el.modalCook.classList.remove('hidden'); }

  _updateBadges() {
    this.el.badgeChat.textContent = String(this.chatUnread);
    this.el.badgeChat.classList.toggle('hidden', this.chatUnread === 0);
    this.el.badgeDm.textContent = String(this.dmUnread);
    this.el.badgeDm.classList.toggle('hidden', this.dmUnread === 0);
  }
}
