/**
 * Main entry point & game loop orchestrator for 3D-Городок.
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { TelegramBridge } from './tg.js';
import { NetworkClient } from './network.js';
import { CollisionEngine } from './collision.js';
import { ExteriorWorld } from './world.js';
import { InteriorManager } from './interiors.js';
import { AvatarManager } from './avatars.js';
import { CameraController } from './camera.js';
import { InteractionDetector } from './interactions.js';
import { TownAudio } from './audio.js';
import { UIController } from './ui.js';

class TownGameApp {
  constructor() {
    this.canvas = document.getElementById('game-canvas');
    this.labelsLayer = document.getElementById('labels-layer');

    this.tg = new TelegramBridge();
    this.net = new NetworkClient();
    this.audio = new TownAudio();

    this.layout = null;
    this.collision = null;
    this.exterior = null;
    this.interiors = null;
    this.avatars = null;
    this.cameraCtrl = null;
    this.interactions = null;
    this.ui = null;

    this.renderer = null;
    this.selfUser = null;
    this.currentRoom = 'town_main';
    this.isTransitioning = false;
    this.isSitting = false;
    this.currentPrompt = null;
    this.activeScene = null;

    this.pos = new THREE.Vector3(0, 0, 8.6);
    this.rotY = Math.PI;
    this.velY = 0;
    this.jumpY = 0;
    this.keys = new Set();
    this.lastSendMove = 0;
    this.paused = false;
    this.lastFrameTime = performance.now();

    // Adaptive DPR tracking
    this.baseDpr = Math.min(window.devicePixelRatio || 1, 2.0);
    this.currentDpr = Math.min(this.baseDpr, 1.5);
    this.fpsAccum = 0;
    this.fpsFrames = 0;

    this._init();
  }

  async _init() {
    this.tg.init();
    this.ui = new UIController({
      onSetWeather: (mode) => this.net.send({ type: 'set_weather', mode }),
      onToggleCamera: () => this._toggleCamera(),
      onToggleAudio: () => this.audio.toggleMute(),
      onInteract: () => this._triggerInteract(),
      onStand: () => this._standUp(),
      onJump: () => this._jump(),
      onEmote: (emote) => {
        this.audio.emote();
        this.tg.haptic('light');
        this.net.send({ type: 'emote', emote });
      },
      onSendChat: (text) => {
        this.audio.click();
        this.net.send({ type: 'chat', text });
      },
      onOpenDmList: async () => {
        const convs = await this.net.fetchDmConversations();
        this.ui.renderDmConversations(convs);
      },
      onOpenDmThread: async (peerId) => {
        const history = await this.net.fetchDmHistory(peerId);
        this.ui.renderDmHistory(history);
      },
      onSendDm: (recipientId, text) => {
        this.audio.click();
        this.net.send({ type: 'dm', recipientId, text });
      },
      onViewProfile: async (tgId) => {
        try {
          const prof = await this.net.fetchProfile(tgId);
          this.ui.showProfileExtra(prof);
        } catch {
          this.ui.toast('Не удалось загрузить профиль');
        }
      },
      onOpenCustomize: () => {
        if (this.selfUser) this.ui.openCustomizeModal(this.selfUser);
      },
      onOpenHouses: () => {
        if (this.layout?.houses) this.ui.openHousesModal(this.layout.houses, this.roomCounts || {});
      },
      onSelectHouseWaypoint: (house) => {
        this.exterior.setActiveDoorMarker(house.id);
        const dx = house.doorTrigger[0] - this.pos.x;
        const dz = house.doorTrigger[2] - this.pos.z;
        const dist = Math.round(Math.hypot(dx, dz));
        this.ui.toast(`🧭 «${house.name}» — примерно ${dist} м от вас (метка у двери)`);
      },
      onOpenFamily: () => {
        this.ui.openFamilyModal(this.selfUser?.family || null);
      },
      onCreateFamily: (name, homeHouseId) => {
        this.audio.click();
        this.net.send({ type: 'family_create', name, homeHouseId });
      },
      onInviteFamily: (targetId) => {
        this.audio.click();
        this.net.send({ type: 'family_invite', targetId });
      },
      onRespondFamily: (familyId, accept) => {
        this.audio.click();
        this.net.send({ type: 'family_respond', familyId, accept });
      },
      onLeaveFamily: () => {
        this.audio.click();
        this.net.send({ type: 'family_leave' });
      },
      onUpgradeFamily: () => {
        this.audio.cook();
        this.net.send({ type: 'family_upgrade' });
      },
      onSaveAvatar: (data) => {
        this.audio.click();
        this.tg.haptic('success');
        this.net.send({ type: 'update_avatar', ...data });
        if (this.selfUser) {
          this.selfUser.nickname = data.nickname || this.selfUser.nickname;
          this.selfUser.avatar = data.avatar;
          this.ui.updateSelf(this.selfUser);
          this.avatars.addOrUpdate({ ...this.selfUser, position: [this.pos.x, this.pos.y, this.pos.z], rotationY: this.rotY }, true);
        }
      },
      onCookDish: (dish) => {
        this.audio.cook();
        this.tg.haptic('medium');
        this.net.send({ type: 'cook', dish });
      },
    });

    try {
      this.ui.setSplash(25, 'Загружаем карту острова...');
      this.layout = await this.net.fetchLayout();

      this.ui.setSplash(48, 'Авторизация Telegram...');
      const authRes = await this.net.authenticate(this.tg.getInitData(), this.tg.getDevKey());
      this.selfUser = authRes.user;
      this.ui.updateSelf(this.selfUser);

      this.ui.setSplash(72, 'Строим 3D-городок...');
      this._initRenderer();
      this.collision = new CollisionEngine(this.layout);
      this.exterior = new ExteriorWorld(this.layout);
      this.interiors = new InteriorManager(this.layout);
      this.avatars = new AvatarManager(this.labelsLayer);
      this.cameraCtrl = new CameraController(this.canvas);
      this.interactions = new InteractionDetector(this.layout);

      this.activeScene = this.exterior.scene;
      this.avatars.attachScene(this.activeScene);
      this.exterior.setWeather(authRes.weather || 'DAY');
      this.ui.updateWeather(authRes.weather || 'DAY');
      this.avatars.setRainUmbrellas(authRes.weather === 'RAIN');

      this._bindInputListeners();
      this._bindNetworkEvents();

      this.ui.setSplash(92, 'Подключаемся к миру...');
      this.net.connect();

      this.lastFrameTime = performance.now();
      requestAnimationFrame((t) => this._loop(t));
    } catch (err) {
      this.ui.setSplash(100, `Ошибка запуска: ${err.message}`);
      console.error(err);
    }
  }

  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(this.currentDpr);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;

    try {
      this.composer = new EffectComposer(this.renderer);
      this.renderPass = new RenderPass(this.exterior?.scene || new THREE.Scene(), this.cameraCtrl?.camera || new THREE.PerspectiveCamera());
      this.bloomPass = new UnrealBloomPass(
        new THREE.Vector2(window.innerWidth, window.innerHeight),
        0.36, // subtle warm glow strength
        0.55, // radius
        0.84  // high threshold so only lanterns, windows, fire & portal ring glow
      );
      this.outputPass = new OutputPass();
      this.composer.addPass(this.renderPass);
      this.composer.addPass(this.bloomPass);
      this.composer.addPass(this.outputPass);
    } catch {
      this.composer = null;
    }

    window.addEventListener('resize', () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      this.renderer.setSize(w, h);
      if (this.composer) this.composer.setSize(w, h);
      this.cameraCtrl.resize(w, h);
    });

    document.addEventListener('visibilitychange', () => {
      this.paused = document.hidden;
      if (!this.paused) this.lastFrameTime = performance.now();
    });

    const unlockAudio = () => this.audio.unlock();
    window.addEventListener('pointerdown', unlockAudio, { once: true });
    window.addEventListener('keydown', unlockAudio, { once: true });
  }

  _bindInputListeners() {
    window.addEventListener('keydown', (e) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
      this.keys.add(e.code);
      if (e.code === 'Space') {
        e.preventDefault();
        this._jump();
      } else if (e.code === 'KeyE') {
        this._triggerInteract();
      }
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));

    // Raycast click picking on remote players
    let downPos = null;
    this.canvas.addEventListener('pointerdown', (e) => {
      downPos = { x: e.clientX, y: e.clientY };
    });
    this.canvas.addEventListener('pointerup', (e) => {
      if (!downPos) return;
      const moved = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
      downPos = null;
      if (moved > 8 || this.isTransitioning) return;

      const hitId = this.interactions.pickPlayer(
        e.clientX,
        e.clientY,
        this.cameraCtrl.camera,
        this.avatars.getPickableMeshes()
      );
      if (hitId !== null) {
        const entry = this.avatars.get(hitId);
        if (entry) {
          this.audio.click();
          this.ui.openPlayerCard(entry.player);
        }
      }
    });
  }

  _bindNetworkEvents() {
    this.net.on('connection', ({ connected }) => {
      this.ui.setConnected(connected);
    });

    this.net.on('welcome', (msg) => {
      this.selfUser = { ...this.selfUser, ...msg.self };
      this.currentRoom = msg.self.roomId || 'town_main';
      this.pos.set(...msg.self.position);
      this.rotY = msg.self.rotationY || 0;
      this.isSitting = false;

      this.avatars.clearRemote();
      this.avatars.addOrUpdate(this.selfUser, true);
      for (const p of msg.roomPlayers || []) this.avatars.addOrUpdate(p, false);

      this.cameraCtrl.snapToTarget(this.pos);
      this.exterior.setWeather(msg.weather?.mode || 'DAY');
      this.ui.updateWeather(msg.weather?.mode || 'DAY');
      this.avatars.setRainUmbrellas(msg.weather?.mode === 'RAIN');
      this.ui.updateSelf(this.selfUser);
      this.ui.updateRoom('Площадь', false);
      this.roomCounts = msg.online?.rooms || {};
      this.ui.updateOnlineCount(msg.online?.total || 1);
      this.ui.resetRoomChat(msg.recentChat || []);
      this.ui.hideSplash();
    });

    this.net.on('online_count', (msg) => {
      this.roomCounts = msg.online?.rooms || {};
      this.ui.updateOnlineCount(msg.online?.total || 1);
    });

    this.net.on('player_joined', (msg) => {
      if (msg.player && msg.player.telegramId !== this.selfUser?.telegramId) {
        this.avatars.addOrUpdate(msg.player, false);
      }
    });

    this.net.on('player_left', (msg) => {
      this.avatars.remove(msg.playerId);
    });

    this.net.on('player_updated', (msg) => {
      const p = msg.player;
      if (!p) return;
      const isSelf = p.telegramId === this.selfUser?.telegramId;
      this.avatars.addOrUpdate(p, isSelf);
      if (isSelf) {
        this.selfUser = { ...this.selfUser, ...p };
        this.ui.updateSelf(this.selfUser);
      }
    });

    this.net.on('player_moved', (msg) => {
      if (msg.playerId === this.selfUser?.telegramId) return;
      this.avatars.setRemoteTarget(msg.playerId, msg.position, msg.rotationY, msg.anim);
    });

    this.net.on('position_correction', (msg) => {
      if (!msg.position) return;
      this.pos.set(msg.position[0], msg.position[1], msg.position[2]);
      const selfEntry = this.avatars.get(this.selfUser?.telegramId);
      if (selfEntry) selfEntry.mesh.position.copy(this.pos);
    });

    this.net.on('chat_message', (msg) => {
      if (!msg.message) return;
      this.ui.appendChatMessage(msg.message);
      this.avatars.showChatBubble(msg.message.senderId, msg.message.text);
      if (msg.message.senderId !== this.selfUser?.telegramId) this.audio.chat();
    });

    this.net.on('dm_message', (msg) => {
      if (!msg.message) return;
      this.ui.appendDmMessage(msg.message);
      if (msg.message.senderId !== this.selfUser?.telegramId) this.audio.chat();
    });

    this.net.on('player_emote', (msg) => {
      this.avatars.showEmote(msg.playerId, msg.emote);
    });

    this.net.on('door_anim', (msg) => {
      this.exterior.triggerDoor(msg.houseId, Boolean(msg.open), 2.5);
    });

    this.net.on('seat_update', (msg) => {
      const isSelf = msg.playerId === this.selfUser?.telegramId;
      if (msg.occupantId) {
        if (isSelf) {
          this.isSitting = true;
          this.pos.set(...msg.position);
          this.rotY = msg.rotationY;
          this.ui.setSitting(true);
          const se = this.avatars.get(this.selfUser.telegramId);
          if (se) se.anim = 'sit';
        } else {
          this.avatars.setRemoteTarget(msg.playerId, msg.position, msg.rotationY, 'sit');
        }
      } else if (isSelf) {
        this.isSitting = false;
        this.ui.setSitting(false);
      }
    });

    this.net.on('toggle_update', (msg) => {
      this.interiors.setFireplaceState(msg.objectId, msg.state);
      this.audio.fireplace(msg.state);
    });

    this.net.on('cooking_event', (msg) => {
      this.interiors.triggerCooking(msg.duration || 4.2);
      this.avatars.triggerActionAnim(msg.playerId, 'cook', msg.duration || 4.0);
      this.avatars.showChatBubble(msg.playerId, `🍳 Готовлю: ${msg.dishName}`);
      if (msg.playerId !== this.selfUser?.telegramId) this.audio.cook();
    });

    this.net.on('object_effect', (msg) => {
      this.avatars.triggerActionAnim(msg.playerId, 'interact', 1.2);
      this.avatars.showEmote(msg.playerId, 'interact');
    });

    this.net.on('progress_update', (msg) => {
      if (this.selfUser) {
        this.selfUser.xp = msg.xp;
        this.selfUser.level = msg.level;
        if (msg.inventory) this.selfUser.inventory = msg.inventory;
        this.ui.updateProgress(msg.xp, msg.level, msg.inventory);
      }
      if (msg.toast) this.ui.toast(msg.toast);
    });

    this.net.on('gather_event', (msg) => {
      this.avatars.triggerActionAnim(msg.playerId, msg.anim || 'interact', 1.8);
      this.avatars.showChatBubble(msg.playerId, msg.label || '✨');
      if (msg.playerId !== this.selfUser?.telegramId) this.audio.click();
    });

    this.net.on('family_update', (msg) => {
      if (this.selfUser) this.selfUser.family = msg.family;
      this.ui.renderFamily(msg.family);
      if (msg.toast) this.ui.toast(msg.toast);
    });

    this.net.on('family_invite_received', (msg) => {
      this.audio.chat();
      this.ui.showFamilyInvite(msg);
    });

    this.net.on('weather_update', (msg) => {
      this.exterior.setWeather(msg.mode);
      this.ui.updateWeather(msg.mode);
      this.avatars.setRainUmbrellas(this.currentRoom === 'town_main' && msg.mode === 'RAIN');
      const names = { DAY: 'Ясный день', SUNSET: 'Тёплый закат', RAIN: 'Дождь', SNOW: 'Снегопад' };
      this.ui.toast(`Погода: ${names[msg.mode] || msg.mode}`);
    });

    this.net.on('room_changed', (msg) => this._finishRoomTransition(msg));

    this.net.on('toast', (msg) => {
      if (msg.text) this.ui.toast(msg.text);
    });
  }

  _toggleCamera() {
    this.audio.click();
    const mode = this.cameraCtrl.toggleOutdoorMode();
    this.ui.updateCameraIcon(mode);
  }

  _jump() {
    if (this.isSitting || this.isTransitioning) return;
    if (this.jumpY <= 0.01) {
      this.velY = 6.2;
      this.tg.haptic('light');
    }
  }

  _standUp() {
    if (!this.isSitting) return;
    this.isSitting = false;
    this.ui.setSitting(false);
    this.net.send({ type: 'stand' });
  }

  _triggerInteract() {
    if (this.isTransitioning || !this.currentPrompt) return;
    const p = this.currentPrompt;
    this.tg.haptic('medium');

    if (p.kind === 'enter_house') {
      this._beginEnterHouse(p.id);
    } else if (p.kind === 'exit_house') {
      this._beginExitHouse();
    } else if (p.kind === 'sit' || p.kind === 'seat') {
      this.audio.sit();
      this.net.send({ type: 'sit', objectId: p.id });
    } else if (p.kind === 'stove') {
      this.ui.openCookModal();
    } else if (p.kind === 'wardrobe') {
      this.ui.openCustomizeModal(this.selfUser);
    } else if (p.kind === 'gather') {
      this.audio.click();
      this.net.send({ type: 'gather', nodeId: p.id });
    } else {
      this.audio.click();
      this.net.send({ type: 'interact', objectId: p.id });
    }
  }

  _beginEnterHouse(houseId) {
    this.isTransitioning = true;
    this.ui.setInteractPrompt(null);
    this.audio.door();
    this.exterior.triggerDoor(houseId, true, 1.8);
    this.cameraCtrl.setDoorZoom(1.0);

    setTimeout(() => {
      this.ui.setCurtain(true);
    }, 220);

    setTimeout(() => {
      this.net.send({ type: 'enter_house', houseId });
    }, 520);
  }

  _beginExitHouse() {
    this.isTransitioning = true;
    this.ui.setInteractPrompt(null);
    this.audio.door();
    this.interiors.triggerExitDoor(true);

    setTimeout(() => {
      this.ui.setCurtain(true);
    }, 180);

    setTimeout(() => {
      this.net.send({ type: 'exit_house' });
    }, 460);
  }

  _finishRoomTransition(msg) {
    const roomId = msg.roomId;
    this.currentRoom = roomId;
    this.isSitting = false;
    this._surfaceY = 0;
    this.ui.setSitting(false);
    this.avatars.clearRemote();

    if (roomId === 'town_main') {
      this.interiors.disposeActive();
      this.activeScene = this.exterior.scene;
      this.cameraCtrl.exitInterior();
      this.ui.updateRoom('Площадь', false);
      this.ui.updateCameraIcon(this.cameraCtrl.mode);
      this.avatars.setRainUmbrellas(this.exterior.weatherMode === 'RAIN');
    } else {
      const scene = this.interiors.load(roomId, msg.toggles || {});
      this.activeScene = scene || this.exterior.scene;
      this.cameraCtrl.enterInterior();
      const cfg = this.layout.interiors[roomId];
      this.ui.updateRoom(cfg?.name || 'Дом', true);
      this.ui.updateCameraIcon('interior');
      this.avatars.setRainUmbrellas(false);
    }

    this.avatars.attachScene(this.activeScene);
    this.pos.set(...msg.self.position);
    this.rotY = msg.self.rotationY || 0;
    const selfEntry = this.avatars.addOrUpdate({ ...this.selfUser, ...msg.self }, true);
    selfEntry.mesh.position.copy(this.pos);
    selfEntry.mesh.rotation.y = this.rotY;
    selfEntry.anim = 'idle';

    for (const p of msg.roomPlayers || []) {
      this.avatars.addOrUpdate(p, false);
    }

    this.cameraCtrl.snapToTarget(this.pos);
    this.ui.resetRoomChat(msg.recentChat || []);
    this.ui.updateOnlineCount(msg.online?.total || 1);

    // Smooth fade-in
    requestAnimationFrame(() => {
      this.ui.setCurtain(false);
      setTimeout(() => {
        this.isTransitioning = false;
      }, 280);
    });
  }

  _updateMovement(dt) {
    const selfEntry = this.avatars.get(this.selfUser?.telegramId);
    if (!selfEntry) return;

    // Gather directional input (keyboard + virtual joystick)
    let ix = this.ui.joystick.x;
    let iz = this.ui.joystick.y;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) iz -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) iz += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) ix -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) ix += 1;

    const mag = Math.hypot(ix, iz);
    const running = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || mag > 0.88;
    const moving = !this.isTransitioning && mag > 0.08;

    if (moving && this.isSitting) {
      this._standUp();
    }

    if (moving) {
      ix /= Math.max(1, mag);
      iz /= Math.max(1, mag);

      const camYaw = this.cameraCtrl.getYaw();
      const sin = Math.sin(camYaw);
      const cos = Math.cos(camYaw);
      // Camera-relative planar movement
      const wx = ix * cos + iz * sin;
      const wz = -ix * sin + iz * cos;
      const speed = running ? 6.1 : 4.1;
      const res = this.collision.resolveMove(this.currentRoom, this.pos.x, this.pos.z, wx * speed * dt, wz * speed * dt, this.pos.y);
      this.pos.x = res.x;
      this.pos.z = res.z;
      this._surfaceY = res.y || 0;

      const targetRot = Math.atan2(wx, wz);
      let diff = targetRot - this.rotY;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.rotY += diff * Math.min(1, dt * 10);

      if (selfEntry.actionTimer <= 0) {
        selfEntry.anim = res.onStairs ? 'climb' : running ? 'run' : 'walk';
      }
    } else if (!this.isSitting && selfEntry.actionTimer <= 0) {
      selfEntry.anim = 'idle';
    }

    // Jump physics
    if (this.jumpY > 0 || this.velY > 0) {
      this.velY -= 18.0 * dt;
      this.jumpY += this.velY * dt;
      if (this.jumpY <= 0) {
        this.jumpY = 0;
        this.velY = 0;
      }
    }

    // Smooth ground/bridge/stair elevation
    const groundY = this.currentRoom === 'town_main'
      ? this.collision.getBridgeHeightAt(this.pos.x, this.pos.z)
      : (this._surfaceY ?? this.collision.getInteriorSurface(this.currentRoom, this.pos.x, this.pos.z, this.pos.y).y);
    const targetY = groundY + this.jumpY;
    this.pos.y += (targetY - this.pos.y) * Math.min(1, dt * 18);

    selfEntry.mesh.position.copy(this.pos);
    selfEntry.mesh.rotation.y = this.rotY;

    this.audio.updateSteps(dt, moving && this.jumpY < 0.05, running, this.currentRoom !== 'town_main');

    // Sync position to server at <=18 Hz
    const now = performance.now();
    if (!this.isTransitioning && !this.isSitting && now - this.lastSendMove > 58) {
      if (moving || selfEntry.anim !== this._lastSentAnim) {
        this.lastSendMove = now;
        this._lastSentAnim = selfEntry.anim;
        this.net.send({
          type: 'move',
          position: [this.pos.x, this.pos.y, this.pos.z],
          rotationY: this.rotY,
          anim: selfEntry.anim,
        });
      }
    }

    // Proximity interactive button check + glowing golden door portal ring
    if (!this.isTransitioning) {
      this.currentPrompt = this.interactions.findNearest(this.currentRoom, this.pos.x, this.pos.z, this.isSitting, this.pos.y);
      this.ui.setInteractPrompt(this.currentPrompt);
      if (this.currentRoom === 'town_main') {
        const doorHouse = this.currentPrompt?.kind === 'enter_house' ? this.currentPrompt.id : null;
        this.exterior.setActiveDoorMarker(doorHouse);
      } else {
        this.exterior.setActiveDoorMarker(null);
      }
    }
  }

  _updateAdaptiveDpr(dt) {
    this.fpsAccum += dt;
    this.fpsFrames += 1;
    if (this.fpsAccum >= 2.2) {
      const fps = this.fpsFrames / this.fpsAccum;
      this.fpsAccum = 0;
      this.fpsFrames = 0;
      if (fps < 36 && this.currentDpr > 1.0) {
        this.currentDpr = Math.max(1.0, this.currentDpr - 0.25);
        this.renderer.setPixelRatio(this.currentDpr);
      } else if (fps > 54 && this.currentDpr < this.baseDpr) {
        this.currentDpr = Math.min(this.baseDpr, this.currentDpr + 0.15);
        this.renderer.setPixelRatio(this.currentDpr);
      }
    }
  }

  _loop(now) {
    requestAnimationFrame((t) => this._loop(t));
    if (this.paused || !this.renderer || !this.activeScene) return;

    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;

    this._updateMovement(dt);

    if (this.currentRoom === 'town_main') {
      this.exterior.update(dt);
    } else {
      this.interiors.update(dt);
    }

    const roomSize = this.currentRoom !== 'town_main' ? this.layout.interiors[this.currentRoom]?.roomSize : null;
    this.cameraCtrl.update(dt, this.pos, roomSize);

    this.avatars.update(dt, this.cameraCtrl.camera, window.innerWidth, window.innerHeight);
    if (this.composer && this.renderPass) {
      this.renderPass.scene = this.activeScene;
      this.renderPass.camera = this.cameraCtrl.camera;
      this.composer.render();
    } else {
      this.renderer.render(this.activeScene, this.cameraCtrl.camera);
    }
    this._updateAdaptiveDpr(dt);
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.__townApp = new TownGameApp();
});
