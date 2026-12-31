/**
 * Stylized 3D character builder, animation controller, remote player interpolator,
 * and projected HTML overhead nickname / 5s chat bubble / emote manager.
 */
import * as THREE from 'three';

const EMOTE_ICONS = {
  wave: '👋',
  cheer: '🎉',
  dance: '💃',
  heart: '❤️',
  laugh: '😂',
  interact: '✨',
};

export function buildAvatarMesh(avatarData = {}) {
  const root = new THREE.Group();
  const cfg = {
    hairStyle: avatarData.hairStyle || 'short',
    hairColor: avatarData.hairColor || '#4a3222',
    topStyle: avatarData.topStyle || 'sweater',
    topColor: avatarData.topColor || '#4c7a96',
    pantsColor: avatarData.pantsColor || '#3d4652',
    shoesColor: avatarData.shoesColor || '#5c3d28',
    hat: avatarData.hat || 'none',
    accessory: avatarData.accessory || 'none',
    skinColor: avatarData.skinColor || '#f4cbb0',
  };

  const skinMat = new THREE.MeshStandardMaterial({ color: cfg.skinColor, roughness: 0.72 });
  const topMat = new THREE.MeshStandardMaterial({ color: cfg.topColor, roughness: 0.8 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: cfg.pantsColor, roughness: 0.85 });
  const shoesMat = new THREE.MeshStandardMaterial({ color: cfg.shoesColor, roughness: 0.7 });
  const hairMat = new THREE.MeshStandardMaterial({ color: cfg.hairColor, roughness: 0.78 });

  // Body pivot for bounce/sit posture
  const body = new THREE.Group();
  root.add(body);

  // Legs
  const leftLegPivot = new THREE.Group();
  leftLegPivot.position.set(-0.12, 0.56, 0);
  const rightLegPivot = new THREE.Group();
  rightLegPivot.position.set(0.12, 0.56, 0);

  const legGeo = new THREE.CapsuleGeometry(0.085, 0.34, 4, 8);
  const shoeGeo = new THREE.BoxGeometry(0.16, 0.11, 0.25);

  const lLeg = new THREE.Mesh(legGeo, pantsMat);
  lLeg.position.y = -0.22;
  lLeg.castShadow = true;
  leftLegPivot.add(lLeg);
  const lShoe = new THREE.Mesh(shoeGeo, shoesMat);
  lShoe.position.set(0, -0.49, 0.045);
  lShoe.castShadow = true;
  leftLegPivot.add(lShoe);

  const rLeg = new THREE.Mesh(legGeo, pantsMat);
  rLeg.position.y = -0.22;
  rLeg.castShadow = true;
  rightLegPivot.add(rLeg);
  const rShoe = new THREE.Mesh(shoeGeo, shoesMat);
  rShoe.position.set(0, -0.49, 0.045);
  rShoe.castShadow = true;
  rightLegPivot.add(rShoe);

  body.add(leftLegPivot, rightLegPivot);

  // Torso (varies by topStyle)
  if (cfg.topStyle === 'dress') {
    const skirt = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.56, 10), topMat);
    skirt.position.y = 0.68;
    skirt.castShadow = true;
    body.add(skirt);
    const chest = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.22, 0.38, 10), topMat);
    chest.position.y = 0.98;
    chest.castShadow = true;
    body.add(chest);
  } else {
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.34, 6, 10), topMat);
    torso.scale.set(1.06, 1, 0.84);
    torso.position.y = 0.86;
    torso.castShadow = true;
    body.add(torso);
    if (cfg.topStyle === 'jacket' || cfg.topStyle === 'vest') {
      const shirtInner = new THREE.Mesh(
        new THREE.BoxGeometry(0.16, 0.42, 0.36),
        new THREE.MeshStandardMaterial({ color: 0xf4eee6, roughness: 0.85 })
      );
      shirtInner.position.set(0, 0.88, 0.04);
      body.add(shirtInner);
    } else if (cfg.topStyle === 'hoodie') {
      const hood = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.055, 6, 12), topMat);
      hood.rotation.x = Math.PI / 2;
      hood.position.set(0, 1.14, -0.05);
      body.add(hood);
    }
  }

  // Arms
  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.29, 1.04, 0);
  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.29, 1.04, 0);
  const armGeo = new THREE.CapsuleGeometry(0.068, 0.3, 4, 8);
  const handGeo = new THREE.SphereGeometry(0.072, 8, 8);

  const lArm = new THREE.Mesh(armGeo, topMat);
  lArm.position.y = -0.18;
  lArm.castShadow = true;
  leftArmPivot.add(lArm);
  const lHand = new THREE.Mesh(handGeo, skinMat);
  lHand.position.y = -0.38;
  leftArmPivot.add(lHand);

  const rArm = new THREE.Mesh(armGeo, topMat);
  rArm.position.y = -0.18;
  rArm.castShadow = true;
  rightArmPivot.add(rArm);
  const rHand = new THREE.Mesh(handGeo, skinMat);
  rHand.position.y = -0.38;
  rightArmPivot.add(rHand);
  body.add(leftArmPivot, rightArmPivot);

  // Head
  const head = new THREE.Group();
  head.position.y = 1.42;
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.27, 16, 14), skinMat);
  skull.castShadow = true;
  head.add(skull);

  // Eyes & cheeks
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x1e1a18 });
  const cheekMat = new THREE.MeshBasicMaterial({ color: 0xf0928d, transparent: true, opacity: 0.5 });
  for (const sx of [-0.095, 0.095]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.036, 8, 8), eyeMat);
    eye.position.set(sx, 0.02, 0.245);
    head.add(eye);
    const glint = new THREE.Mesh(
      new THREE.SphereGeometry(0.012, 6, 6),
      new THREE.MeshBasicMaterial({ color: 0xffffff })
    );
    glint.position.set(sx + 0.012, 0.032, 0.275);
    head.add(glint);
    const cheek = new THREE.Mesh(new THREE.SphereGeometry(0.042, 6, 6), cheekMat);
    cheek.scale.set(1.2, 0.65, 0.4);
    cheek.position.set(sx * 1.45, -0.055, 0.22);
    head.add(cheek);
  }
  // Cute smile
  const smile = new THREE.Mesh(
    new THREE.TorusGeometry(0.055, 0.012, 6, 10, Math.PI),
    new THREE.MeshBasicMaterial({ color: 0x7d3b33 })
  );
  smile.rotation.z = Math.PI;
  smile.position.set(0, -0.075, 0.255);
  head.add(smile);

  // Hair styles
  const hairCap = new THREE.Mesh(
    new THREE.SphereGeometry(0.285, 14, 12, 0, Math.PI * 2, 0, Math.PI * 0.58),
    hairMat
  );
  hairCap.position.y = 0.02;
  hairCap.castShadow = true;
  head.add(hairCap);

  if (cfg.hairStyle === 'bob') {
    const sideL = new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 0.24, 4, 8), hairMat);
    sideL.position.set(-0.22, -0.06, 0.02);
    head.add(sideL);
    const sideR = sideL.clone();
    sideR.position.x = 0.22;
    head.add(sideR);
  } else if (cfg.hairStyle === 'ponytail') {
    const tail = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.28, 4, 8), hairMat);
    tail.position.set(0, -0.08, -0.28);
    tail.rotation.x = 0.35;
    head.add(tail);
  } else if (cfg.hairStyle === 'curly') {
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const puff = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), hairMat);
      puff.position.set(Math.cos(a) * 0.22, 0.14, Math.sin(a) * 0.22);
      head.add(puff);
    }
  } else if (cfg.hairStyle === 'spiky') {
    for (let i = 0; i < 4; i++) {
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.22, 5), hairMat);
      spike.position.set((i - 1.5) * 0.1, 0.29, -0.02);
      spike.rotation.z = (1.5 - i) * 0.25;
      head.add(spike);
    }
  }

  // Hats
  if (cfg.hat === 'beanie') {
    const hat = new THREE.Mesh(
      new THREE.SphereGeometry(0.295, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.55),
      new THREE.MeshStandardMaterial({ color: 0xd96b4a, roughness: 0.9 })
    );
    hat.position.y = 0.08;
    head.add(hat);
    const pom = new THREE.Mesh(
      new THREE.SphereGeometry(0.08, 8, 8),
      new THREE.MeshStandardMaterial({ color: 0xfff5e4, roughness: 0.9 })
    );
    pom.position.set(0, 0.39, 0);
    head.add(pom);
  } else if (cfg.hat === 'straw') {
    const brim = new THREE.Mesh(
      new THREE.CylinderGeometry(0.45, 0.48, 0.05, 16),
      new THREE.MeshStandardMaterial({ color: 0xe6c87a, roughness: 0.85 })
    );
    brim.position.y = 0.18;
    head.add(brim);
    const crown = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.27, 0.22, 12),
      new THREE.MeshStandardMaterial({ color: 0xe6c87a, roughness: 0.85 })
    );
    crown.position.y = 0.3;
    head.add(crown);
  } else if (cfg.hat === 'beret') {
    const b = new THREE.Mesh(
      new THREE.SphereGeometry(0.28, 12, 8),
      new THREE.MeshStandardMaterial({ color: 0x8b3340, roughness: 0.9 })
    );
    b.scale.set(1.12, 0.36, 1.12);
    b.position.set(0.05, 0.24, -0.02);
    b.rotation.z = -0.18;
    head.add(b);
  } else if (cfg.hat === 'wizard') {
    const brim = new THREE.Mesh(
      new THREE.CylinderGeometry(0.42, 0.44, 0.05, 14),
      new THREE.MeshStandardMaterial({ color: 0x3b356e, roughness: 0.78 })
    );
    brim.position.y = 0.18;
    head.add(brim);
    const cone = new THREE.Mesh(
      new THREE.ConeGeometry(0.26, 0.65, 12),
      new THREE.MeshStandardMaterial({ color: 0x3b356e, roughness: 0.78 })
    );
    cone.position.set(0, 0.52, -0.03);
    cone.rotation.x = -0.12;
    head.add(cone);
  }

  // Accessories
  if (cfg.accessory === 'glasses') {
    const frameMat = new THREE.MeshBasicMaterial({ color: 0x262626 });
    for (const sx of [-0.095, 0.095]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.068, 0.012, 6, 12), frameMat);
      ring.position.set(sx, 0.02, 0.27);
      head.add(ring);
    }
  } else if (cfg.accessory === 'scarf') {
    const scarf = new THREE.Mesh(
      new THREE.TorusGeometry(0.2, 0.058, 6, 12),
      new THREE.MeshStandardMaterial({ color: 0xd94848, roughness: 0.88 })
    );
    scarf.rotation.x = Math.PI / 2;
    scarf.position.y = 1.14;
    body.add(scarf);
  } else if (cfg.accessory === 'backpack') {
    const pack = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.4, 0.18),
      new THREE.MeshStandardMaterial({ color: 0xb8763e, roughness: 0.8 })
    );
    pack.position.set(0, 0.9, -0.24);
    pack.castShadow = true;
    body.add(pack);
  }

  body.add(head);

  // Automatic cozy rain umbrella (toggled visible outdoors when weather === 'RAIN')
  const umbrella = new THREE.Group();
  umbrella.position.set(0.32, 1.05, 0.14);
  const stick = new THREE.Mesh(
    new THREE.CylinderGeometry(0.022, 0.022, 1.15, 6),
    new THREE.MeshStandardMaterial({ color: 0x3b2a1d, roughness: 0.7 })
  );
  stick.position.y = 0.52;
  umbrella.add(stick);
  const canopyCols = [0xd94848, 0x8d5cb8, 0x3b96b8, 0xe89b3c];
  const canopyColor = canopyCols[Math.abs((cfg.topColor || '#000').charCodeAt(1)) % canopyCols.length];
  const canopy = new THREE.Mesh(
    new THREE.ConeGeometry(0.88, 0.36, 12),
    new THREE.MeshStandardMaterial({ color: canopyColor, roughness: 0.55, side: THREE.DoubleSide })
  );
  canopy.position.y = 1.08;
  canopy.castShadow = true;
  umbrella.add(canopy);
  umbrella.visible = false;
  body.add(umbrella);

  // Soft ground contact shadow disc
  const shadowDisc = new THREE.Mesh(
    new THREE.CircleGeometry(0.36, 16),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28, depthWrite: false })
  );
  shadowDisc.rotation.x = -Math.PI / 2;
  shadowDisc.position.y = 0.03;
  root.add(shadowDisc);

  root.userData.parts = {
    body,
    head,
    leftLegPivot,
    rightLegPivot,
    leftArmPivot,
    rightArmPivot,
    umbrella,
  };
  return root;
}

export class AvatarManager {
  constructor(labelsLayer) {
    this.labelsLayer = labelsLayer;
    this.avatars = new Map(); // playerId -> entry
    this.activeScene = null;
    this.rainUmbrellas = false;
    this._projVec = new THREE.Vector3();
  }

  setRainUmbrellas(active) {
    this.rainUmbrellas = Boolean(active);
    for (const entry of this.avatars.values()) {
      const umb = entry.mesh.userData.parts?.umbrella;
      if (umb) umb.visible = this.rainUmbrellas;
    }
  }

  attachScene(scene) {
    if (this.activeScene === scene) return;
    for (const entry of this.avatars.values()) {
      if (entry.mesh.parent) entry.mesh.parent.remove(entry.mesh);
      if (scene) scene.add(entry.mesh);
    }
    this.activeScene = scene;
  }

  addOrUpdate(player, isSelf = false) {
    const id = player.telegramId;
    let entry = this.avatars.get(id);
    if (!entry) {
      const mesh = buildAvatarMesh(player.avatar);
      if (mesh.userData.parts?.umbrella) mesh.userData.parts.umbrella.visible = this.rainUmbrellas;
      mesh.userData.playerId = id;
      mesh.traverse((child) => {
        if (child.isMesh) child.userData.playerId = id;
      });
      if (this.activeScene) this.activeScene.add(mesh);

      const labelEl = document.createElement('div');
      labelEl.className = 'player-label';
      const bubbleEl = document.createElement('div');
      bubbleEl.className = 'label-bubble hidden';
      const emoteEl = document.createElement('div');
      emoteEl.className = 'label-emote hidden';
      const nameEl = document.createElement('div');
      nameEl.className = `label-name${isSelf ? ' is-self' : ''}`;
      nameEl.innerHTML = `<span class="status-dot"></span><span class="name-text"></span>`;
      nameEl.querySelector('.name-text').textContent = player.nickname;
      labelEl.append(emoteEl, bubbleEl, nameEl);
      this.labelsLayer.appendChild(labelEl);

      entry = {
        id,
        isSelf,
        player,
        mesh,
        labelEl,
        bubbleEl,
        emoteEl,
        nameEl,
        targetPos: new THREE.Vector3(...(player.position || [0, 0, 0])),
        targetRotY: player.rotationY || 0,
        anim: player.anim || 'idle',
        animTime: Math.random() * 10,
        emoteTimer: 0,
        bubbleTimer: 0,
        actionTimer: 0,
        jumpOffset: 0,
      };
      mesh.position.copy(entry.targetPos);
      mesh.rotation.y = entry.targetRotY;
      this.avatars.set(id, entry);
      return entry;
    }

    // Update appearance if avatar JSON changed
    const prevJson = JSON.stringify(entry.player.avatar || {});
    const nextJson = JSON.stringify(player.avatar || {});
    entry.player = { ...entry.player, ...player };
    entry.nameEl.querySelector('.name-text').textContent = entry.player.nickname;

    if (prevJson !== nextJson) {
      const oldMesh = entry.mesh;
      const newMesh = buildAvatarMesh(entry.player.avatar);
      if (newMesh.userData.parts?.umbrella) newMesh.userData.parts.umbrella.visible = this.rainUmbrellas;
      newMesh.position.copy(oldMesh.position);
      newMesh.rotation.copy(oldMesh.rotation);
      newMesh.userData.playerId = id;
      newMesh.traverse((child) => {
        if (child.isMesh) child.userData.playerId = id;
      });
      if (oldMesh.parent) oldMesh.parent.remove(oldMesh);
      if (this.activeScene) this.activeScene.add(newMesh);
      entry.mesh = newMesh;
    }
    return entry;
  }

  remove(playerId) {
    const entry = this.avatars.get(playerId);
    if (!entry) return;
    if (entry.mesh.parent) entry.mesh.parent.remove(entry.mesh);
    entry.labelEl.remove();
    this.avatars.delete(playerId);
  }

  clearRemote() {
    for (const [id, entry] of Array.from(this.avatars.entries())) {
      if (!entry.isSelf) this.remove(id);
    }
  }

  get(playerId) {
    return this.avatars.get(playerId) || null;
  }

  getPickableMeshes() {
    const list = [];
    for (const entry of this.avatars.values()) {
      if (!entry.isSelf) list.push(entry.mesh);
    }
    return list;
  }

  setRemoteTarget(playerId, pos, rotY, anim) {
    const entry = this.avatars.get(playerId);
    if (!entry) return;
    entry.targetPos.set(pos[0], pos[1], pos[2]);
    entry.targetRotY = rotY;
    if (anim) entry.anim = anim;
  }

  showChatBubble(playerId, text) {
    const entry = this.avatars.get(playerId);
    if (!entry) return;
    entry.bubbleEl.textContent = text;
    entry.bubbleEl.classList.remove('hidden');
    entry.bubbleTimer = 5.0; // exact 5 seconds per specification
  }

  showEmote(playerId, emote) {
    const entry = this.avatars.get(playerId);
    if (!entry) return;
    const icon = EMOTE_ICONS[emote] || '✨';
    entry.emoteEl.textContent = icon;
    entry.emoteEl.classList.remove('hidden');
    // Restart animation cleanly
    entry.emoteEl.style.animation = 'none';
    // eslint-disable-next-line no-unused-expressions
    entry.emoteEl.offsetHeight;
    entry.emoteEl.style.animation = '';
    entry.emoteTimer = 1.75;
    if (emote === 'wave' || emote === 'cheer' || emote === 'dance') {
      entry.anim = emote === 'wave' ? 'wave' : 'interact';
      entry.actionTimer = 1.8;
    }
  }

  triggerActionAnim(playerId, anim, duration = 2.0) {
    const entry = this.avatars.get(playerId);
    if (!entry) return;
    entry.anim = anim;
    entry.actionTimer = duration;
  }

  update(dt, camera, width, height) {
    for (const entry of this.avatars.values()) {
      entry.animTime += dt;

      if (!entry.isSelf) {
        // Smooth lerp remote players
        entry.mesh.position.lerp(entry.targetPos, Math.min(1, dt * 11));
        let diff = entry.targetRotY - entry.mesh.rotation.y;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        entry.mesh.rotation.y += diff * Math.min(1, dt * 12);
      }

      if (entry.actionTimer > 0) {
        entry.actionTimer -= dt;
        if (entry.actionTimer <= 0 && ['wave', 'cook', 'interact', 'chop', 'fish', 'mine'].includes(entry.anim)) {
          entry.anim = 'idle';
        }
      }

      this._animateLimbs(entry);

      // Timers for 5s chat bubble and emote
      if (entry.bubbleTimer > 0) {
        entry.bubbleTimer -= dt;
        if (entry.bubbleTimer <= 0) entry.bubbleEl.classList.add('hidden');
      }
      if (entry.emoteTimer > 0) {
        entry.emoteTimer -= dt;
        if (entry.emoteTimer <= 0) entry.emoteEl.classList.add('hidden');
      }

      // Project overhead label into screen space (distance-culled for 30+ player performance)
      const camDist = camera.position.distanceTo(entry.mesh.position);
      this._projVec.set(entry.mesh.position.x, entry.mesh.position.y + 2.05, entry.mesh.position.z);
      this._projVec.project(camera);
      if (camDist > 42 || this._projVec.z > 1 || this._projVec.z < -1) {
        entry.labelEl.style.display = 'none';
      } else {
        const sx = (this._projVec.x * 0.5 + 0.5) * width;
        const sy = (-this._projVec.y * 0.5 + 0.5) * height;
        entry.labelEl.style.display = 'flex';
        entry.labelEl.style.left = `${sx}px`;
        entry.labelEl.style.top = `${sy}px`;
      }
    }
  }

  _animateLimbs(entry) {
    const p = entry.mesh.userData.parts;
    if (!p) return;
    const t = entry.animTime;
    const anim = entry.anim;

    // Reset baseline
    p.body.position.y = 0;
    p.leftLegPivot.rotation.x = 0;
    p.rightLegPivot.rotation.x = 0;
    p.leftArmPivot.rotation.x = 0;
    p.rightArmPivot.rotation.x = 0;
    p.leftArmPivot.rotation.z = 0;
    p.rightArmPivot.rotation.z = 0;
    p.head.rotation.x = 0;

    if (anim === 'walk' || anim === 'run' || anim === 'climb') {
      const freq = anim === 'run' ? 14 : anim === 'climb' ? 11 : 9.5;
      const amp = anim === 'run' ? 0.72 : anim === 'climb' ? 0.62 : 0.48;
      const s = Math.sin(t * freq);
      p.leftLegPivot.rotation.x = s * amp;
      p.rightLegPivot.rotation.x = -s * amp;
      p.leftArmPivot.rotation.x = -s * amp * 0.85;
      p.rightArmPivot.rotation.x = s * amp * 0.85;
      p.body.position.y = Math.abs(Math.cos(t * freq)) * (anim === 'run' ? 0.08 : 0.045);
    } else if (anim === 'chop' || anim === 'mine') {
      const swing = Math.sin(t * 11);
      p.rightArmPivot.rotation.x = -1.35 + swing * 0.85;
      p.leftArmPivot.rotation.x = -0.95 + swing * 0.65;
      p.body.position.y = Math.abs(swing) * 0.04;
    } else if (anim === 'fish') {
      p.rightArmPivot.rotation.x = -0.85 + Math.sin(t * 2.5) * 0.12;
      p.leftArmPivot.rotation.x = -0.65;
      p.head.rotation.x = 0.15;
    } else if (anim === 'sit') {
      p.body.position.y = -0.18;
      p.leftLegPivot.rotation.x = -Math.PI * 0.46;
      p.rightLegPivot.rotation.x = -Math.PI * 0.46;
      p.leftArmPivot.rotation.x = -0.25;
      p.rightArmPivot.rotation.x = -0.25;
    } else if (anim === 'wave') {
      p.rightArmPivot.rotation.z = -2.45 + Math.sin(t * 14) * 0.38;
      p.rightArmPivot.rotation.x = -0.2;
    } else if (anim === 'cook') {
      p.rightArmPivot.rotation.x = -0.95 + Math.sin(t * 10) * 0.25;
      p.leftArmPivot.rotation.x = -0.75 + Math.cos(t * 10) * 0.15;
      p.head.rotation.x = 0.22;
    } else if (anim === 'interact') {
      p.rightArmPivot.rotation.x = -0.8 + Math.sin(t * 8) * 0.22;
      p.leftArmPivot.rotation.z = 0.45 + Math.sin(t * 6) * 0.25;
      p.body.position.y = Math.abs(Math.sin(t * 6)) * 0.08;
    } else {
      // Cozy breathing idle
      p.body.position.y = Math.sin(t * 2.4) * 0.018;
      p.leftArmPivot.rotation.z = 0.06;
      p.rightArmPivot.rotation.z = -0.06;
    }
  }
}
