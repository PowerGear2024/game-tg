/**
 * Independent lazy-loaded 3D Interior Scene Manager — High-Detail Cozy Edition.
 * Features bump-mapped oak plank floors, timber wall beams, stone chimney hearths
 * with mantel candles/artwork, curtained windows, plush sofas with throw pillows,
 * full kitchens with retro fridge & exhaust hood, chandeliers, and tea-set tables.
 */
import * as THREE from 'three';
import {
  createPlasterTexture,
  createRugTexture,
  createStoneWallSet,
  createWoodPlankSet,
} from './textures.js';

export class InteriorManager {
  constructor(layout) {
    this.layout = layout;
    this.activeId = null;
    this.activeScene = null;
    this.fireplaces = new Map();
    this.steamParticles = [];
    this.stoveFlames = [];
    this.cookingTimer = 0;
    this.doorPivot = null;
    this.doorTarget = 0;
    this.tvMat = null;
    this.elapsed = 0;
  }

  getActiveScene() {
    return this.activeScene;
  }

  getActiveConfig() {
    return this.activeId ? this.layout.interiors[this.activeId] : null;
  }

  disposeActive() {
    if (!this.activeScene) return;
    this.activeScene.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m.map) m.map.dispose();
          if (m.bumpMap) m.bumpMap.dispose();
          m.dispose();
        }
      }
    });
    this.activeScene = null;
    this.activeId = null;
    this.fireplaces.clear();
    this.steamParticles = [];
    this.stoveFlames = [];
    this.cookingTimer = 0;
    this.doorPivot = null;
    this.doorTarget = 0;
    this.tvMat = null;
  }

  load(interiorId, toggles = {}) {
    this.disposeActive();
    const cfg = this.layout.interiors[interiorId];
    if (!cfg) return null;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x16100d);
    this.activeScene = scene;
    this.activeId = interiorId;

    const [rw, rh, rd] = cfg.roomSize;

    // Warm golden cozy lighting rig
    const hemi = new THREE.HemisphereLight(0xffe7c2, 0x4f3828, 0.85);
    scene.add(hemi);
    const keyLight = new THREE.DirectionalLight(0xffdfb0, 1.05);
    keyLight.position.set(4.5, rh + 6, 5.5);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.left = -10;
    keyLight.shadow.camera.right = 10;
    keyLight.shadow.camera.top = 10;
    keyLight.shadow.camera.bottom = -10;
    scene.add(keyLight);

    const overhead = new THREE.PointLight(0xffd291, 1.15, 24, 1.4);
    overhead.position.set(0, rh - 0.8, 0);
    scene.add(overhead);

    this._buildRoomShell(scene, cfg, rw, rh, rd);
    this._addChandelier(scene, 0, rh - 0.9, -0.35);
    this._buildStairsAndFloor2(scene, cfg);
    this._buildThemeInterior(scene, cfg, toggles);

    return scene;
  }

  _buildRoomShell(scene, cfg, rw, rh, rd) {
    const floorSet = createWoodPlankSet(cfg.floorColor, 4, 4);
    const wallTex = createPlasterTexture(cfg.wallColor, 2, 1);
    const beamSet = createWoodPlankSet(cfg.ceilingColor, 2, 1);

    const floor = new THREE.Mesh(
      new THREE.BoxGeometry(rw + 0.5, 0.3, rd + 0.5),
      new THREE.MeshStandardMaterial({
        map: floorSet.map,
        bumpMap: floorSet.bumpMap,
        bumpScale: 0.06,
        roughness: 0.68,
      })
    );
    floor.position.y = -0.15;
    floor.receiveShadow = true;
    scene.add(floor);

    const wallMat = new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.86 });
    const trimMat = new THREE.MeshStandardMaterial({
      map: beamSet.map,
      color: cfg.ceilingColor,
      roughness: 0.8,
    });

    const north = new THREE.Mesh(new THREE.BoxGeometry(rw + 0.4, rh, 0.25), wallMat);
    north.position.set(0, rh / 2, -rd / 2);
    north.receiveShadow = true;
    scene.add(north);

    const west = new THREE.Mesh(new THREE.BoxGeometry(0.25, rh, rd + 0.4), wallMat);
    west.position.set(-rw / 2, rh / 2, 0);
    west.receiveShadow = true;
    scene.add(west);

    const east = new THREE.Mesh(new THREE.BoxGeometry(0.25, rh, rd + 0.4), wallMat);
    east.position.set(rw / 2, rh / 2, 0);
    east.receiveShadow = true;
    scene.add(east);

    // Timber corner posts & cozy waist-high wainscoting paneling
    for (const [cx, cz] of [[-rw / 2 + 0.1, -rd / 2 + 0.1], [rw / 2 - 0.1, -rd / 2 + 0.1], [-rw / 2 + 0.1, rd / 2 - 0.1], [rw / 2 - 0.1, rd / 2 - 0.1]]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.28, rh, 0.28), trimMat);
      post.position.set(cx, rh / 2, cz);
      scene.add(post);
    }
    const wainN = new THREE.Mesh(new THREE.BoxGeometry(rw, 1.05, 0.3), trimMat);
    wainN.position.set(0, 0.525, -rd / 2 + 0.04);
    scene.add(wainN);
    const wainW = new THREE.Mesh(new THREE.BoxGeometry(0.3, 1.05, rd), trimMat);
    wainW.position.set(-rw / 2 + 0.04, 0.525, 0);
    scene.add(wainW);
    const wainE = new THREE.Mesh(new THREE.BoxGeometry(0.3, 1.05, rd), trimMat);
    wainE.position.set(rw / 2 - 0.04, 0.525, 0);
    scene.add(wainE);

    // Overhead timber beams on back wall
    const topN = new THREE.Mesh(new THREE.BoxGeometry(rw + 0.3, 0.24, 0.36), trimMat);
    topN.position.set(0, rh - 0.12, -rd / 2);
    scene.add(topN);

    // Cutaway foreground wooden railing (matching cozy diorama look of reference)
    const southLow = new THREE.Mesh(new THREE.BoxGeometry(rw + 0.4, 0.48, 0.22), trimMat);
    southLow.position.set(0, 0.24, rd / 2);
    scene.add(southLow);

    // Exit door frame & patterned welcome mat
    const mat = new THREE.Mesh(
      new THREE.BoxGeometry(1.85, 0.04, 0.96),
      new THREE.MeshStandardMaterial({ color: cfg.accentColor, roughness: 0.92 })
    );
    mat.position.set(0, 0.02, rd / 2 - 0.65);
    mat.receiveShadow = true;
    scene.add(mat);

    const doorFrame = new THREE.Group();
    doorFrame.position.set(0, 0, rd / 2 - 0.08);
    const jambMat = new THREE.MeshStandardMaterial({ color: 0x5c3c24, roughness: 0.8 });
    for (const sx of [-0.68, 0.68]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.15, 0.2), jambMat);
      p.position.set(sx, 0.58, 0);
      doorFrame.add(p);
    }
    const doorPivot = new THREE.Group();
    doorPivot.position.set(-0.6, 0, -0.02);
    const leaf = new THREE.Mesh(
      new THREE.BoxGeometry(1.18, 1.05, 0.1),
      new THREE.MeshStandardMaterial({ color: 0x7a4e2d, roughness: 0.72 })
    );
    leaf.position.set(0.59, 0.52, 0);
    doorPivot.add(leaf);
    doorFrame.add(doorPivot);
    scene.add(doorFrame);
    this.doorPivot = doorPivot;

    // Warm sunlit curtained windows
    const curtainMat = new THREE.MeshStandardMaterial({ color: cfg.accentColor, roughness: 0.88 });
    const addWin = (x, y, z, ry, ww = 1.65, wh = 1.4) => {
      const wg = new THREE.Group();
      wg.position.set(x, y, z);
      wg.rotation.y = ry;
      wg.add(new THREE.Mesh(new THREE.BoxGeometry(ww + 0.26, wh + 0.26, 0.12), trimMat));
      const pane = new THREE.Mesh(
        new THREE.PlaneGeometry(ww, wh),
        new THREE.MeshBasicMaterial({ color: 0xffe4b8 })
      );
      pane.position.z = 0.08;
      wg.add(pane);
      const mv = new THREE.Mesh(new THREE.BoxGeometry(0.08, wh, 0.08), trimMat);
      mv.position.z = 0.09;
      wg.add(mv);
      const mh = new THREE.Mesh(new THREE.BoxGeometry(ww, 0.08, 0.08), trimMat);
      mh.position.z = 0.09;
      wg.add(mh);
      // Hanging fabric curtains on left & right of window
      for (const sx of [-1, 1]) {
        const curt = new THREE.Mesh(new THREE.BoxGeometry(0.36, wh + 0.35, 0.14), curtainMat);
        curt.position.set(sx * (ww / 2 + 0.1), -0.05, 0.12);
        wg.add(curt);
      }
      // Curtain rod
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, ww + 0.85, 8), trimMat);
      rod.rotation.z = Math.PI / 2;
      rod.position.set(0, wh / 2 + 0.2, 0.16);
      wg.add(rod);
      scene.add(wg);
    };

    addWin(-rw * 0.28, 2.5, -rd / 2 + 0.15, 0, 1.55, 1.35);
    addWin(rw / 2 - 0.15, 2.5, -0.5, -Math.PI / 2, 1.85, 1.4);
    addWin(-rw / 2 + 0.15, 2.5, 0.2, Math.PI / 2, 1.5, 1.25);

    // Warm wall lantern sconces
    const addSconce = (sx, sy, sz) => {
      const sc = new THREE.Mesh(
        new THREE.BoxGeometry(0.22, 0.3, 0.22),
        new THREE.MeshStandardMaterial({ color: 0xffe8a6, emissive: 0xffa834, emissiveIntensity: 1.5 })
      );
      sc.position.set(sx, sy, sz);
      scene.add(sc);
      const pl = new THREE.PointLight(0xffb454, 0.9, 6.5, 2);
      pl.position.set(sx, sy, sz + (sz < 0 ? 0.5 : 0));
      scene.add(pl);
    };
    addSconce(-rw * 0.16, 2.55, -rd / 2 + 0.32);
    addSconce(rw * 0.16, 2.55, -rd / 2 + 0.32);
  }

  _addChandelier(scene, x, y, z) {
    const cg = new THREE.Group();
    cg.position.set(x, y, z);
    const brass = new THREE.MeshStandardMaterial({ color: 0xd4a64a, metalness: 0.72, roughness: 0.28 });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.75, 0.055, 8, 20), brass);
    ring.rotation.x = Math.PI / 2;
    cg.add(ring);
    const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.1, 6), brass);
    chain.position.y = 0.55;
    cg.add(chain);
    const bulbMat = new THREE.MeshBasicMaterial({ color: 0xfff2ba });
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const candle = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.18, 6), new THREE.MeshBasicMaterial({ color: 0xfef9eb }));
      candle.position.set(Math.cos(a) * 0.75, 0.12, Math.sin(a) * 0.75);
      cg.add(candle);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 6), bulbMat);
      bulb.position.set(Math.cos(a) * 0.75, 0.25, Math.sin(a) * 0.75);
      cg.add(bulb);
    }
    scene.add(cg);
  }

  _addFireplace(scene, objectId, x, z, isOn = true, scale = 1.0) {
    const fg = new THREE.Group();
    fg.position.set(x, 0, z);
    fg.scale.setScalar(scale);
    const stoneSet = createStoneWallSet('#968b7e', 2, 2);
    const stoneMat = new THREE.MeshStandardMaterial({
      map: stoneSet.map,
      bumpMap: stoneSet.bumpMap,
      bumpScale: 0.12,
      roughness: 0.88,
    });
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x563922, roughness: 0.82 });

    const hearth = new THREE.Mesh(new THREE.BoxGeometry(3.15, 0.18, 1.45), stoneMat);
    hearth.position.set(0, 0.09, 0.22);
    fg.add(hearth);
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.75, 2.35, 1.08), stoneMat);
    body.position.y = 1.18;
    body.castShadow = true;
    fg.add(body);
    const flue = new THREE.Mesh(new THREE.BoxGeometry(1.55, 2.8, 0.84), stoneMat);
    flue.position.y = 3.65;
    fg.add(flue);
    const mantle = new THREE.Mesh(new THREE.BoxGeometry(3.15, 0.22, 1.28), woodMat);
    mantle.position.y = 1.72;
    fg.add(mantle);
    // Mantel candles & framed landscape painting above hearth
    for (const cx of [-0.95, 0.95]) {
      const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.11, 0.24, 8), new THREE.MeshStandardMaterial({ color: 0xb86642 }));
      pot.position.set(cx, 1.95, 0.25);
      fg.add(pot);
      const bush = new THREE.Mesh(new THREE.DodecahedronGeometry(0.18, 0), new THREE.MeshStandardMaterial({ color: 0x4b8f3c }));
      bush.position.set(cx, 2.18, 0.25);
      fg.add(bush);
    }
    const frame = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.78, 0.08), woodMat);
    frame.position.set(0, 2.6, 0.48);
    fg.add(frame);
    const art = new THREE.Mesh(
      new THREE.PlaneGeometry(0.98, 0.58),
      new THREE.MeshBasicMaterial({ color: 0x7cb8d9 })
    );
    art.position.set(0, 2.6, 0.53);
    fg.add(art);

    const cavity = new THREE.Mesh(
      new THREE.BoxGeometry(1.48, 1.05, 0.48),
      new THREE.MeshBasicMaterial({ color: 0x160f0c })
    );
    cavity.position.set(0, 0.64, 0.36);
    fg.add(cavity);
    const logMat = new THREE.MeshStandardMaterial({ color: 0x4e321d, roughness: 0.92 });
    for (const lx of [-0.28, 0.22]) {
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.12, 0.94, 8), logMat);
      log.rotation.z = Math.PI / 2 + lx * 0.4;
      log.position.set(lx * 0.35, 0.28, 0.42);
      fg.add(log);
    }

    const flames = [];
    const flameColors = [0xff5500, 0xffaa2b, 0xffe66d];
    for (let i = 0; i < 4; i++) {
      const fm = new THREE.Mesh(
        new THREE.ConeGeometry(0.24 - i * 0.04, 0.78 - i * 0.12, 7),
        new THREE.MeshBasicMaterial({ color: flameColors[i % 3], transparent: true, opacity: 0.92 })
      );
      fm.position.set((i - 1.5) * 0.16, 0.64, 0.44);
      fm.visible = isOn;
      fg.add(fm);
      flames.push(fm);
    }
    const light = new THREE.PointLight(0xff842b, isOn ? 3.1 : 0, 12.5, 1.5);
    light.position.set(0, 0.95, 1.15);
    fg.add(light);

    scene.add(fg);
    this.fireplaces.set(objectId, { group: fg, flames, light, isOn });
  }

  _addKitchenUnit(scene, x, z, w = 3.4, d = 1.2, counterColor = 0xe8e2d5, cabinetColor = 0x6b4d33) {
    const kg = new THREE.Group();
    kg.position.set(x, 0, z);
    const cab = new THREE.Mesh(
      new THREE.BoxGeometry(w, 0.94, d),
      new THREE.MeshStandardMaterial({ color: cabinetColor, roughness: 0.74 })
    );
    cab.position.y = 0.47;
    cab.castShadow = true;
    cab.receiveShadow = true;
    kg.add(cab);

    const top = new THREE.Mesh(
      new THREE.BoxGeometry(w + 0.08, 0.1, d + 0.08),
      new THREE.MeshStandardMaterial({ color: counterColor, roughness: 0.35 })
    );
    top.position.y = 0.98;
    top.receiveShadow = true;
    kg.add(top);

    // Cream Retro Refrigerator on the left side of the kitchen!
    const fridge = new THREE.Mesh(
      new THREE.BoxGeometry(0.88, 2.05, 0.85),
      new THREE.MeshStandardMaterial({ color: 0xf4eee1, roughness: 0.3, metalness: 0.12 })
    );
    fridge.position.set(-w / 2 - 0.52, 1.025, 0.05);
    fridge.castShadow = true;
    kg.add(fridge);
    const handle = new THREE.Mesh(
      new THREE.BoxGeometry(0.05, 0.42, 0.08),
      new THREE.MeshStandardMaterial({ color: 0xb8bdc2, metalness: 0.75, roughness: 0.25 })
    );
    handle.position.set(-w / 2 - 0.22, 1.35, 0.5);
    kg.add(handle);

    // Range exhaust hood above stove
    const hood = new THREE.Mesh(
      new THREE.ConeGeometry(0.72, 0.65, 4),
      new THREE.MeshStandardMaterial({ color: 0x5c636a, metalness: 0.65, roughness: 0.38 })
    );
    hood.rotation.y = Math.PI / 4;
    hood.position.set(0, 2.55, -0.05);
    kg.add(hood);

    // Stove plate + copper pot
    const plate = new THREE.Mesh(
      new THREE.BoxGeometry(1.0, 0.05, 0.78),
      new THREE.MeshStandardMaterial({ color: 0x222529, roughness: 0.38, metalness: 0.55 })
    );
    plate.position.set(0, 1.04, 0.05);
    kg.add(plate);

    const pot = new THREE.Mesh(
      new THREE.CylinderGeometry(0.25, 0.22, 0.3, 14),
      new THREE.MeshStandardMaterial({ color: 0xd46a3e, roughness: 0.32, metalness: 0.55 })
    );
    pot.position.set(-0.08, 1.2, 0.05);
    pot.castShadow = true;
    kg.add(pot);

    // Upper spice shelf with colorful jars
    const shelf = new THREE.Mesh(
      new THREE.BoxGeometry(w * 0.45, 0.09, 0.35),
      new THREE.MeshStandardMaterial({ color: 0x5c3e26, roughness: 0.8 })
    );
    shelf.position.set(w * 0.28, 2.15, -0.35);
    kg.add(shelf);
    [0xc94536, 0xe8b949, 0x57b5a5].forEach((jc, idx) => {
      const jar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.08, 0.08, 0.24, 8),
        new THREE.MeshStandardMaterial({ color: jc, roughness: 0.4 })
      );
      jar.position.set(w * 0.16 + idx * 0.25, 2.31, -0.35);
      kg.add(jar);
    });

    const burnerFlame = new THREE.Mesh(
      new THREE.TorusGeometry(0.22, 0.045, 6, 12),
      new THREE.MeshBasicMaterial({ color: 0xff7b29 })
    );
    burnerFlame.rotation.x = Math.PI / 2;
    burnerFlame.position.set(-0.08, 1.07, 0.05);
    burnerFlame.visible = false;
    kg.add(burnerFlame);
    this.stoveFlames.push(burnerFlame);

    for (let i = 0; i < 5; i++) {
      const puff = new THREE.Mesh(
        new THREE.SphereGeometry(0.15, 7, 7),
        new THREE.MeshBasicMaterial({ color: 0xf7fbff, transparent: true, opacity: 0.0 })
      );
      puff.position.set(-0.08, 1.42, 0.05);
      kg.add(puff);
      this.steamParticles.push({ mesh: puff, phase: i * 0.2 });
    }

    scene.add(kg);
  }

  _addSofa(scene, x, z, rotY = 0, w = 2.6, color = 0xb8664b) {
    const sg = new THREE.Group();
    sg.position.set(x, 0, z);
    sg.rotation.y = rotY;
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.88 });
    const cushMat = new THREE.MeshStandardMaterial({ color: 0xd99b72, roughness: 0.86 });
    const base = new THREE.Mesh(new THREE.BoxGeometry(w, 0.44, 1.04), mat);
    base.position.y = 0.24;
    base.castShadow = true;
    sg.add(base);
    const back = new THREE.Mesh(new THREE.BoxGeometry(w, 0.62, 0.26), mat);
    back.position.set(0, 0.68, -0.39);
    back.castShadow = true;
    sg.add(back);
    for (const ax of [-w / 2 + 0.14, w / 2 - 0.14]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.36, 1.02), mat);
      arm.position.set(ax, 0.56, 0);
      arm.castShadow = true;
      sg.add(arm);
    }
    // Fluffy throw pillows!
    for (const px of [-w * 0.32, w * 0.32]) {
      const pil = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.36, 0.16), cushMat);
      pil.position.set(px, 0.65, -0.18);
      pil.rotation.z = px < 0 ? 0.22 : -0.22;
      sg.add(pil);
    }
    scene.add(sg);
  }

  _addTableWithChairs(scene, x, z, w = 2.4, d = 1.5, color = 0x7c502b) {
    const tg = new THREE.Group();
    tg.position.set(x, 0, z);
    const wood = new THREE.MeshStandardMaterial({ color, roughness: 0.74 });
    const top = new THREE.Mesh(new THREE.BoxGeometry(w, 0.11, d), wood);
    top.position.y = 0.78;
    top.castShadow = true;
    top.receiveShadow = true;
    tg.add(top);
    for (const lx of [-w / 2 + 0.16, w / 2 - 0.16]) {
      for (const lz of [-d / 2 + 0.16, d / 2 - 0.16]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.76, 0.12), wood);
        leg.position.set(lx, 0.38, lz);
        tg.add(leg);
      }
    }
    // Ceramic plates, teapot & warm meal
    const dishMat = new THREE.MeshStandardMaterial({ color: 0xf7f1e6, roughness: 0.35 });
    for (const px of [-0.55, 0.55]) {
      const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.2, 0.04, 12), dishMat);
      plate.position.set(px, 0.86, 0);
      tg.add(plate);
    }
    const teapot = new THREE.Mesh(
      new THREE.SphereGeometry(0.18, 10, 8),
      new THREE.MeshStandardMaterial({ color: 0xd98a3b, roughness: 0.3 })
    );
    teapot.position.set(0, 0.96, 0);
    tg.add(teapot);
    const candle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.05, 0.22, 6),
      new THREE.MeshBasicMaterial({ color: 0xfff3d0 })
    );
    candle.position.set(0.1, 0.95, 0.32);
    tg.add(candle);

    for (const cz of [-d / 2 - 0.38, d / 2 + 0.38]) {
      for (const cx of [-0.55, 0.55]) {
        const chair = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.48, 0.44), wood);
        chair.position.set(cx, 0.24, cz);
        chair.castShadow = true;
        tg.add(chair);
      }
    }
    scene.add(tg);
  }

  _addPlant(scene, x, z, scale = 1.0) {
    const pg = new THREE.Group();
    pg.position.set(x, 0, z);
    pg.scale.setScalar(scale);
    const pot = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.2, 0.48, 10),
      new THREE.MeshStandardMaterial({ color: 0xb86d49, roughness: 0.8 })
    );
    pot.position.y = 0.24;
    pot.castShadow = true;
    pg.add(pot);
    const leaves = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.44, 0),
      new THREE.MeshStandardMaterial({ color: 0x458c3c, roughness: 0.78 })
    );
    leaves.position.y = 0.84;
    leaves.castShadow = true;
    pg.add(leaves);
    scene.add(pg);
  }

  _addBookshelf(scene, x, z, rotY = 0, w = 2.2) {
    const bg = new THREE.Group();
    bg.position.set(x, 0, z);
    bg.rotation.y = rotY;
    const wood = new THREE.MeshStandardMaterial({ color: 0x5c3e26, roughness: 0.8 });
    const frame = new THREE.Mesh(new THREE.BoxGeometry(w, 2.25, 0.65), wood);
    frame.position.y = 1.125;
    frame.castShadow = true;
    bg.add(frame);
    const cols = [0xc44b3b, 0x3b729c, 0x5b8f52, 0xd4a448];
    for (let row = 0; row < 3; row++) {
      for (let i = 0; i < 6; i++) {
        const book = new THREE.Mesh(
          new THREE.BoxGeometry(0.18, 0.36, 0.4),
          new THREE.MeshStandardMaterial({ color: cols[(i + row) % cols.length], roughness: 0.72 })
        );
        book.position.set(-w / 2 + 0.32 + i * 0.28, 0.56 + row * 0.62, 0.18);
        bg.add(book);
      }
    }
    scene.add(bg);
  }

  _addBed(scene, x, z, color = 0x4f7894) {
    const bg = new THREE.Group();
    bg.position.set(x, 0, z);
    const wood = new THREE.MeshStandardMaterial({ color: 0x614028, roughness: 0.82 });
    const frame = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.42, 2.45), wood);
    frame.position.y = 0.21;
    frame.castShadow = true;
    bg.add(frame);
    const mattress = new THREE.Mesh(
      new THREE.BoxGeometry(1.5, 0.25, 2.25),
      new THREE.MeshStandardMaterial({ color: 0xf4eee1, roughness: 0.9 })
    );
    mattress.position.y = 0.5;
    bg.add(mattress);
    const blanket = new THREE.Mesh(
      new THREE.BoxGeometry(1.54, 0.28, 1.48),
      new THREE.MeshStandardMaterial({ color, roughness: 0.86 })
    );
    blanket.position.set(0, 0.52, 0.36);
    bg.add(blanket);
    const pillow = new THREE.Mesh(
      new THREE.BoxGeometry(0.95, 0.18, 0.48),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 })
    );
    pillow.position.set(0, 0.68, -0.76);
    bg.add(pillow);
    scene.add(bg);
  }

  /** Builds real 3D staircases (steps, risers, railings) + 2nd floor decks from layout */
  _buildStairsAndFloor2(scene, cfg) {
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x6b472b, roughness: 0.76 });
    const railMat = new THREE.MeshStandardMaterial({ color: 0x452c1a, roughness: 0.8 });

    for (const st of cfg.stairs || []) {
      const steps = 11;
      const dz = (st.zEnd - st.zStart) / steps;
      const dy = (st.yEnd - st.yStart) / steps;
      for (let i = 0; i < steps; i++) {
        const sy = st.yStart + (i + 0.5) * dy;
        const sz = st.zStart + (i + 0.5) * dz;
        const tread = new THREE.Mesh(new THREE.BoxGeometry(st.w, dy + 0.08, Math.abs(dz) + 0.08), woodMat);
        tread.position.set(st.x, sy, sz);
        tread.castShadow = true;
        tread.receiveShadow = true;
        scene.add(tread);
      }
      // Side handrail posts & sloped rail
      for (const side of [-1, 1]) {
        const rx = st.x + side * (st.w / 2 - 0.07);
        const railCurve = new THREE.LineCurve3(
          new THREE.Vector3(rx, st.yStart + 0.92, st.zStart),
          new THREE.Vector3(rx, st.yEnd + 0.92, st.zEnd)
        );
        scene.add(new THREE.Mesh(new THREE.TubeGeometry(railCurve, 8, 0.045, 6, false), railMat));
        for (const t of [0, 0.5, 1]) {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.92, 0.08), railMat);
          post.position.set(
            rx,
            st.yStart + t * (st.yEnd - st.yStart) + 0.46,
            st.zStart + t * (st.zEnd - st.zStart)
          );
          scene.add(post);
        }
      }
    }

    const f2 = cfg.floor2;
    if (!f2) return;
    const b = f2.bounds;
    const fw = b.xMax - b.xMin;
    const fd = b.zMax - b.zMin;
    const fcx = (b.xMin + b.xMax) / 2;
    const fcz = (b.zMin + b.zMax) / 2;

    const floorSet = createWoodPlankSet(cfg.floorColor, 3, 2);
    const deck = new THREE.Mesh(
      new THREE.BoxGeometry(fw, 0.24, fd),
      new THREE.MeshStandardMaterial({ map: floorSet.map, bumpMap: floorSet.bumpMap, bumpScale: 0.05, roughness: 0.72 })
    );
    deck.position.set(fcx, f2.y - 0.12, fcz);
    deck.castShadow = true;
    deck.receiveShadow = true;
    scene.add(deck);

    // Balustrade railings along open edges of Floor 2
    for (const r of f2.railing || []) {
      const len = Math.hypot(r.x2 - r.x1, r.z2 - r.z1);
      const ang = Math.atan2(r.x2 - r.x1, r.z2 - r.z1);
      const rg = new THREE.Group();
      rg.position.set((r.x1 + r.x2) / 2, f2.y, (r.z1 + r.z2) / 2);
      rg.rotation.y = ang;
      const topRail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.1, len), railMat);
      topRail.position.y = 0.88;
      rg.add(topRail);
      const posts = Math.max(3, Math.round(len / 0.55));
      for (let i = 0; i < posts; i++) {
        const pz = -len / 2 + (len / (posts - 1)) * i;
        const bal = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.86, 0.07), railMat);
        bal.position.set(0, 0.43, pz);
        rg.add(bal);
      }
      scene.add(rg);
    }

    // 2nd Floor Cozy Bedroom Furnishings (synced with floor: 2 colliders!)
    for (const col of cfg.colliders || []) {
      if ((col.floor || 1) !== 2) continue;
      if (col.id.includes('bed')) {
        const bg = new THREE.Group();
        bg.position.set(col.x, f2.y, col.z);
        this._addBed(bg, 0, 0, cfg.accentColor || 0x4f7894);
        scene.add(bg);
      } else {
        const box = new THREE.Mesh(
          new THREE.BoxGeometry(col.w, 1.85, col.d),
          new THREE.MeshStandardMaterial({ color: 0x5c3e26, roughness: 0.8 })
        );
        box.position.set(col.x, f2.y + 0.925, col.z);
        box.castShadow = true;
        scene.add(box);
      }
    }
  }

  /** Renders unique 1st-floor interior & focal centerpiece for ALL 30 house themes */
  _buildThemeInterior(scene, cfg, toggles) {
    const [rw, , rd] = cfg.roomSize;
    const cp = cfg.centerpiece || 'fireplace';
    const opp = cfg.stairs?.[0]?.x < 0 ? 1 : -1;

    // Woven rug matching house accent color
    const rug = new THREE.Mesh(
      new THREE.PlaneGeometry(4.2, 3.0),
      new THREE.MeshStandardMaterial({ map: createRugTexture(cfg.accentColor, '#edd4a2'), roughness: 0.94 })
    );
    rug.rotation.x = -Math.PI / 2;
    rug.position.set(opp * 0.4, 0.02, 0.1);
    rug.receiveShadow = true;
    scene.add(rug);

    // Core interactive furniture synced to colliders
    const hearthCol = cfg.colliders.find((c) => c.id.endsWith('_hearth'));
    const sofaCol = cfg.colliders.find((c) => c.id.endsWith('_sofa'));
    const tableCol = cfg.colliders.find((c) => c.id.endsWith('_table'));
    const kitchenCol = cfg.colliders.find((c) => c.id.endsWith('_kitchen'));

    if (hearthCol) {
      const fpBtn = cfg.interactions.find((i) => i.type === 'fireplace');
      const fpId = fpBtn ? fpBtn.id : `${cfg.id}_fireplace_btn`;
      const isOn = toggles[`${cfg.id}:${fpId}`] ?? true;
      this._addFireplace(scene, fpId, hearthCol.x, hearthCol.z, isOn, 0.96);
    }
    if (sofaCol) {
      this._addSofa(scene, sofaCol.x, sofaCol.z, 0, sofaCol.w, cfg.accentColor);
    }
    if (tableCol) {
      this._addTableWithChairs(scene, tableCol.x, tableCol.z, tableCol.w, tableCol.d, 0x7c502b);
    }
    if (kitchenCol) {
      this._addKitchenUnit(scene, kitchenCol.x, kitchenCol.z, kitchenCol.w, kitchenCol.d, 0xf2ead9, cfg.ceilingColor);
    }

    // Distinct focal centerpiece props per house theme!
    const propX = opp * (rw * 0.25);
    const propZ = 1.9;
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x5c3e26, roughness: 0.78 });

    if (cp === 'telescope') {
      const tripod = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.35, 3), woodMat);
      tripod.position.set(propX, 0.68, propZ);
      scene.add(tripod);
      const tube = new THREE.Mesh(
        new THREE.CylinderGeometry(0.12, 0.16, 1.45, 10),
        new THREE.MeshStandardMaterial({ color: 0xd4a64a, metalness: 0.72, roughness: 0.28 })
      );
      tube.position.set(propX, 1.45, propZ);
      tube.rotation.x = -0.65;
      scene.add(tube);
    } else if (cp === 'grand_piano') {
      const piano = new THREE.Mesh(
        new THREE.BoxGeometry(1.75, 0.85, 1.4),
        new THREE.MeshStandardMaterial({ color: 0x1e1e24, roughness: 0.18, metalness: 0.2 })
      );
      piano.position.set(propX, 0.65, propZ);
      piano.castShadow = true;
      scene.add(piano);
      const keys = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.08, 0.35), new THREE.MeshBasicMaterial({ color: 0xf8f8f8 }));
      keys.position.set(propX, 0.78, propZ + 0.65);
      scene.add(keys);
    } else if (cp === 'easels') {
      const easel = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.65, 0.12), woodMat);
      easel.position.set(propX, 1.05, propZ);
      easel.rotation.x = -0.15;
      scene.add(easel);
      const canvas = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.95), new THREE.MeshBasicMaterial({ color: 0xffe4b5 }));
      canvas.position.set(propX, 1.2, propZ + 0.09);
      scene.add(canvas);
    } else if (cp === 'tv_lounge') {
      this.tvMat = new THREE.MeshStandardMaterial({ color: 0x162432, emissive: 0x4ba3c3, emissiveIntensity: 0.85 });
      const tv = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.25, 0.1), this.tvMat);
      tv.position.set(opp * 0.2, 2.2, -rd / 2 + 0.22);
      scene.add(tv);
    } else if (cp === 'library_wall' || cp === 'clocks') {
      this._addBookshelf(scene, opp * (rw / 2 - 0.55), 0.2, opp > 0 ? -Math.PI / 2 : Math.PI / 2, 2.2);
    } else if (cp === 'forge' || cp === 'anvil_forge') {
      const anvil = new THREE.Mesh(
        new THREE.BoxGeometry(0.85, 0.45, 0.42),
        new THREE.MeshStandardMaterial({ color: 0x3b4046, metalness: 0.78, roughness: 0.32 })
      );
      anvil.position.set(propX, 0.5, propZ);
      scene.add(anvil);
    } else if (cp === 'pottery_wheel' || cp === 'alchemy') {
      const cauld = new THREE.Mesh(
        new THREE.SphereGeometry(0.45, 10, 8),
        new THREE.MeshStandardMaterial({ color: cp === 'alchemy' ? 0x2f3b36 : 0xb86d49, roughness: 0.5 })
      );
      cauld.position.set(propX, 0.48, propZ);
      scene.add(cauld);
    } else if (cp === 'garden_room' || cp === 'sunroom') {
      this._addPlant(scene, propX - 0.6, propZ, 1.2);
      this._addPlant(scene, propX + 0.6, propZ, 1.15);
    }

    // Potted greenery corners in every house
    this._addPlant(scene, -opp * (rw / 2 - 0.75), rd / 2 - 0.85, 1.05);
    this._addPlant(scene, opp * (rw / 2 - 0.75), rd / 2 - 0.85, 0.95);
  }

  _buildCottage(scene, cfg, toggles) {
    const rug = new THREE.Mesh(
      new THREE.PlaneGeometry(4.4, 3.2),
      new THREE.MeshStandardMaterial({ map: createRugTexture('#b84930', '#edd4a2'), roughness: 0.95 })
    );
    rug.rotation.x = -Math.PI / 2;
    rug.position.set(-2.6, 0.02, 0.1);
    rug.receiveShadow = true;
    scene.add(rug);

    this._addFireplace(scene, 'h1_fireplace_btn', 0.2, -4.2, toggles['house_01:h1_fireplace_btn'] ?? true, 1.0);
    this._addSofa(scene, -1.6, -0.6, 0, 2.5, 0x9c6549);
    const coffee = new THREE.Mesh(
      new THREE.BoxGeometry(1.4, 0.45, 0.8),
      new THREE.MeshStandardMaterial({ color: 0x6e472b, roughness: 0.72 })
    );
    coffee.position.set(-1.6, 0.225, 0.8);
    coffee.castShadow = true;
    scene.add(coffee);
    const mug = new THREE.Mesh(
      new THREE.CylinderGeometry(0.08, 0.07, 0.14, 8),
      new THREE.MeshStandardMaterial({ color: 0xfff5e4, roughness: 0.35 })
    );
    mug.position.set(-1.35, 0.52, 0.8);
    scene.add(mug);

    this._addTableWithChairs(scene, 2.9, 0.6, 2.5, 1.5, 0x7c502b);
    this._addKitchenUnit(scene, 3.5, -3.95, 3.2, 1.2, 0xeee4d0, 0x745032);
    this._addBookshelf(scene, 5.0, -1.4, -Math.PI / 2, 2.1);

    this._addPlant(scene, 4.6, 3.2, 1.1);
    this._addPlant(scene, -4.4, 3.4, 0.95);
  }

  _buildModern(scene) {
    const rug = new THREE.Mesh(
      new THREE.PlaneGeometry(4.4, 3.3),
      new THREE.MeshStandardMaterial({ map: createRugTexture('#52796f', '#e7eee9'), roughness: 0.9 })
    );
    rug.rotation.x = -Math.PI / 2;
    rug.position.set(3.2, 0.02, -1.2);
    rug.receiveShadow = true;
    scene.add(rug);

    this._addKitchenUnit(scene, -3.4, -4.1, 4.2, 1.25, 0xf5f5f5, 0x52796f);
    const island = new THREE.Mesh(
      new THREE.BoxGeometry(2.9, 0.94, 1.1),
      new THREE.MeshStandardMaterial({ color: 0xe6e8e6, roughness: 0.4 })
    );
    island.position.set(-3.2, 0.47, -1.4);
    island.castShadow = true;
    scene.add(island);

    const consoleBox = new THREE.Mesh(
      new THREE.BoxGeometry(3.0, 0.55, 0.75),
      new THREE.MeshStandardMaterial({ color: 0x3b4448, roughness: 0.45 })
    );
    consoleBox.position.set(1.6, 0.275, -4.25);
    scene.add(consoleBox);

    this.tvMat = new THREE.MeshStandardMaterial({
      color: 0x162432,
      emissive: 0x4ba3c3,
      emissiveIntensity: 0.85,
      roughness: 0.15,
    });
    const tv = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.35, 0.1), this.tvMat);
    tv.position.set(1.6, 1.85, -4.55);
    scene.add(tv);

    this._addSofa(scene, 1.6, -0.8, Math.PI, 2.9, 0x708d81);
    this._addTableWithChairs(scene, -3.2, 1.8, 2.2, 1.45, 0xa48868);
    this._addPlant(scene, 5.1, 3.4, 1.25);
    this._addPlant(scene, -5.0, 3.4, 1.15);
  }

  _buildFisherman(scene) {
    const rug = new THREE.Mesh(
      new THREE.PlaneGeometry(3.8, 3.0),
      new THREE.MeshStandardMaterial({ map: createRugTexture('#2f6a7d', '#d8c3a5'), roughness: 0.95 })
    );
    rug.rotation.x = -Math.PI / 2;
    rug.position.set(1.2, 0.02, -0.4);
    scene.add(rug);

    this._addFireplace(scene, 'h3_fireplace_btn', 0.0, -3.9, true, 0.92);
    this._addKitchenUnit(scene, 3.4, -3.75, 2.6, 1.2, 0xb8b2a8, 0x4e5d6c);
    this._addTableWithChairs(scene, 1.2, -0.4, 2.2, 1.4, 0x6b533b);

    const chest = new THREE.Mesh(
      new THREE.BoxGeometry(1.25, 0.72, 0.85),
      new THREE.MeshStandardMaterial({ color: 0x6b4728, roughness: 0.76 })
    );
    chest.position.set(4.2, 0.36, 1.6);
    chest.castShadow = true;
    scene.add(chest);

    const wheel = new THREE.Mesh(
      new THREE.TorusGeometry(0.58, 0.075, 8, 16),
      new THREE.MeshStandardMaterial({ color: 0x7c4e28, roughness: 0.7 })
    );
    wheel.position.set(0.0, 2.75, -4.25);
    scene.add(wheel);

    this._addPlant(scene, 4.2, 3.2, 0.95);
  }

  _buildManor(scene, cfg, toggles) {
    const rug = new THREE.Mesh(
      new THREE.PlaneGeometry(5.4, 4.0),
      new THREE.MeshStandardMaterial({ map: createRugTexture('#843b46', '#e6c89a'), roughness: 0.92 })
    );
    rug.rotation.x = -Math.PI / 2;
    rug.position.set(0, 0.02, -0.5);
    scene.add(rug);

    this._addFireplace(scene, 'h4_fireplace_btn', 0.2, -4.65, toggles['house_04:h4_fireplace_btn'] ?? true, 1.12);
    this._addSofa(scene, 0.0, -1.0, Math.PI, 3.1, 0x843b46);
    this._addKitchenUnit(scene, 4.4, -4.5, 3.6, 1.25, 0xf4ead6, 0x5c3d34);
    this._addTableWithChairs(scene, 3.8, 0.8, 2.7, 1.55, 0x613e2a);

    const woodMat = new THREE.MeshStandardMaterial({ color: 0x614028, roughness: 0.78 });
    const ward = new THREE.Mesh(new THREE.BoxGeometry(0.95, 2.3, 1.75), woodMat);
    ward.position.set(-5.6, 1.15, 3.2);
    ward.castShadow = true;
    scene.add(ward);

    this._addPlant(scene, 5.5, 3.5, 1.25);
  }

  _buildWorkshop(scene, cfg, toggles) {
    this._addFireplace(scene, 'h5_forge_btn', -3.4, -3.85, toggles['house_05:h5_forge_btn'] ?? true, 1.05);

    const stump = new THREE.Mesh(
      new THREE.CylinderGeometry(0.45, 0.5, 0.62, 10),
      new THREE.MeshStandardMaterial({ color: 0x5c3e26, roughness: 0.9 })
    );
    stump.position.set(-3.4, 0.31, -1.4);
    scene.add(stump);
    const anvil = new THREE.Mesh(
      new THREE.BoxGeometry(0.92, 0.36, 0.42),
      new THREE.MeshStandardMaterial({ color: 0x3b4046, metalness: 0.78, roughness: 0.32 })
    );
    anvil.position.set(-3.4, 0.8, -1.4);
    anvil.castShadow = true;
    scene.add(anvil);

    this._addKitchenUnit(scene, 2.8, -3.65, 3.8, 1.25, 0x8f6b47, 0x3d6e61);

    const benchB = new THREE.Mesh(
      new THREE.BoxGeometry(1.25, 0.95, 3.35),
      new THREE.MeshStandardMaterial({ color: 0x7c5330, roughness: 0.82 })
    );
    benchB.position.set(4.65, 0.475, 0.5);
    benchB.castShadow = true;
    scene.add(benchB);
    const jar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.16, 0.36, 8),
      new THREE.MeshStandardMaterial({ color: 0x57b5a5, roughness: 0.25, transparent: true, opacity: 0.85 })
    );
    jar.position.set(4.65, 1.12, 0.2);
    scene.add(jar);

    this._addTableWithChairs(scene, -0.4, 0.6, 2.3, 1.35, 0x6e4b2e);
    const scroll = new THREE.Mesh(
      new THREE.PlaneGeometry(1.25, 0.82),
      new THREE.MeshStandardMaterial({ color: 0xf0e6ce, roughness: 0.9 })
    );
    scroll.rotation.x = -Math.PI / 2;
    scroll.position.set(-0.4, 0.85, 0.6);
    scene.add(scroll);

    const bMat = new THREE.MeshStandardMaterial({ color: 0x694528, roughness: 0.85 });
    for (const [bx, bz] of [[-4.6, 1.4], [-4.5, 2.2]]) {
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.32, 0.85, 10), bMat);
      bar.position.set(bx, 0.425, bz);
      bar.castShadow = true;
      scene.add(bar);
    }

    this._addPlant(scene, 4.5, 3.4, 0.95);
  }

  setFireplaceState(objectId, isOn) {
    const fp = this.fireplaces.get(objectId);
    if (!fp) return;
    fp.isOn = Boolean(isOn);
    for (const fm of fp.flames) fm.visible = fp.isOn;
    fp.light.intensity = fp.isOn ? 3.1 : 0;
  }

  triggerCooking(duration = 4.2) {
    this.cookingTimer = Math.max(this.cookingTimer, duration);
  }

  triggerExitDoor(open = true) {
    this.doorTarget = open ? 1.35 : 0;
  }

  update(dt) {
    if (!this.activeScene) return;
    this.elapsed += dt;
    const t = this.elapsed;

    for (const fp of this.fireplaces.values()) {
      if (!fp.isOn) continue;
      fp.flames.forEach((fm, idx) => {
        fm.scale.y = 0.8 + Math.sin(t * 11 + idx * 1.9) * 0.28;
        fm.scale.x = 0.88 + Math.cos(t * 8 + idx) * 0.14;
      });
      fp.light.intensity = 2.9 + Math.sin(t * 9.5) * 0.42 + Math.cos(t * 14.2) * 0.2;
    }

    if (this.tvMat) {
      this.tvMat.emissiveIntensity = 0.72 + Math.sin(t * 2.2) * 0.2;
    }

    if (this.cookingTimer > 0) {
      this.cookingTimer = Math.max(0, this.cookingTimer - dt);
      for (const fl of this.stoveFlames) fl.visible = true;
      for (const sp of this.steamParticles) {
        const p = (t * 0.9 + sp.phase) % 1;
        sp.mesh.position.y = 1.38 + p * 1.25;
        sp.mesh.position.x = -0.08 + Math.sin(t * 3 + sp.phase * 6) * 0.12;
        sp.mesh.scale.setScalar(0.7 + p * 1.45);
        sp.mesh.material.opacity = (1 - p) * 0.68;
      }
    } else {
      for (const fl of this.stoveFlames) fl.visible = false;
      for (const sp of this.steamParticles) sp.mesh.material.opacity = 0;
    }

    if (this.doorPivot) {
      this.doorPivot.rotation.y += (this.doorTarget - this.doorPivot.rotation.y) * Math.min(1, dt * 6.5);
    }
  }
}
