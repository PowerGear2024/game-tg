/**
 * Stylized 3D Floating Island Exterior Scene Builder — High-Detail Edition.
 * Features painterly 512px bump-mapped materials, sea of floating clouds,
 * cascading cliff waterfall, jewel water with foam/reeds/ducks/fish,
 * spinning windmill, wooden fences, market awning, flower cart, snowman,
 * rain puddles, and 5 architecturally rich closed European village houses.
 */
import * as THREE from 'three';
import {
  createCloudTexture,
  createCobbleSet,
  createGlowTexture,
  createGrassTexture,
  createPlasterTexture,
  createRoofTileSet,
  createStoneWallSet,
  createStripedAwningTexture,
  createWaterSet,
  createWoodPlankSet,
} from './textures.js';

const WEATHER_CONFIG = {
  DAY: {
    skyTop: 0x3b8eea,
    skyMid: 0x86c8ff,
    skyBottom: 0xeaf6ff,
    fog: 0xd5ecfc,
    fogNear: 52,
    fogFar: 145,
    sunColor: 0xfff3d4,
    sunIntensity: 1.85,
    sunPos: [28, 34, 24],
    hemiSky: 0xd2eeff,
    hemiGround: 0x627d42,
    hemiIntensity: 0.78,
    rimColor: 0xffe4b5,
    rimIntensity: 0.45,
    lampsOn: false,
    windowGlow: 0.35,
    snowVisible: false,
    wetSheen: 0.04,
    iceTint: false,
    cloudTint: 0xffffff,
  },
  SUNSET: {
    skyTop: 0x2f285e,
    skyMid: 0xc26575,
    skyBottom: 0xffb16e,
    fog: 0xeb9872,
    fogNear: 46,
    fogFar: 132,
    sunColor: 0xff9d52,
    sunIntensity: 1.65,
    sunPos: [-36, 14, 22],
    hemiSky: 0xffb485,
    hemiGround: 0x4b332b,
    hemiIntensity: 0.65,
    rimColor: 0x7b68ee,
    rimIntensity: 0.4,
    lampsOn: true,
    windowGlow: 1.25,
    snowVisible: false,
    wetSheen: 0.08,
    iceTint: false,
    cloudTint: 0xffd0b0,
  },
  RAIN: {
    skyTop: 0x24334a,
    skyMid: 0x445975,
    skyBottom: 0x7a8fa6,
    fog: 0x566980,
    fogNear: 38,
    fogFar: 108,
    sunColor: 0xa4bdd8,
    sunIntensity: 0.65,
    sunPos: [14, 34, 16],
    hemiSky: 0x7c97b8,
    hemiGround: 0x2c3a32,
    hemiIntensity: 0.72,
    rimColor: 0x8bb4e0,
    rimIntensity: 0.35,
    lampsOn: true,
    windowGlow: 1.45,
    snowVisible: false,
    wetSheen: 0.72,
    iceTint: false,
    cloudTint: 0x8c9eb0,
  },
  SNOW: {
    skyTop: 0x3b5882,
    skyMid: 0x84a5c7,
    skyBottom: 0xe6eff7,
    fog: 0xcbdbe8,
    fogNear: 42,
    fogFar: 120,
    sunColor: 0xeef5ff,
    sunIntensity: 1.15,
    sunPos: [20, 28, 18],
    hemiSky: 0xcfe2f5,
    hemiGround: 0x7c96b0,
    hemiIntensity: 0.85,
    rimColor: 0xa8ccf0,
    rimIntensity: 0.38,
    lampsOn: true,
    windowGlow: 1.65,
    snowVisible: true,
    wetSheen: 0.14,
    iceTint: true,
    cloudTint: 0xeef5fc,
  },
};

export class ExteriorWorld {
  constructor(layout) {
    this.layout = layout;
    this.scene = new THREE.Scene();
    this.group = new THREE.Group();
    this.scene.add(this.group);

    this.houseObjects = new Map();
    this.benchObjects = new Map();
    this.lampObjects = [];
    this.snowMeshes = [];
    this.rainPuddles = [];
    this.treeCrowns = [];
    this.ducks = [];
    this.fishes = [];
    this.smokePuffs = [];
    this.fountainJets = [];
    this.waterRipples = [];
    this.mistPuffs = [];
    this.cloudSprites = [];
    this.doorRing = null;
    this.windmillBlades = null;
    this.waterfallTex = null;
    this.weatherParticles = null;
    this.weatherMode = 'DAY';
    this.elapsed = 0;

    this.cobbleSet = createCobbleSet(7);
    this.pathCobbleSet = createCobbleSet(2);
    this.stoneSet = createStoneWallSet('#a49b8f', 3, 2);
    this.waterSet = createWaterSet();
    this.woodSet = createWoodPlankSet('#8c5f36', 2, 4);
    this.roofCache = new Map();
    this.wallCache = new Map();
    this.textures = {
      grass: createGrassTexture(10),
      cloud: createCloudTexture(),
      glow: createGlowTexture('rgba(255,212,96,0.95)'),
      awning: createStripedAwningTexture('#c94536', '#f7efe0'),
    };

    this._buildSkyAndClouds();
    this._buildLights();
    this._buildIslandBase();
    this._buildPlazaAndPaths();
    this._buildFountain();
    this._buildWaterSystem();
    this._buildWaterfall();
    this._buildBridgesAndPier();
    this._buildFences();
    this._buildHouses();
    this._buildWindmill();
    this._buildDoorRing();
    this._buildBenches();
    this._buildLamps();
    this._buildTrees();
    this._buildFlowersAndGrass();
    this._buildDecorProps();
    this._buildSnowman();
    this._buildRainPuddles();
    this._buildResourceNodes();
    this._buildWeatherParticles();

    this.setWeather('DAY');
  }

  _buildSkyAndClouds() {
    const geo = new THREE.SphereGeometry(235, 32, 20);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: new THREE.Color(0x3b8eea) },
        midColor: { value: new THREE.Color(0x86c8ff) },
        bottomColor: { value: new THREE.Color(0xeaf6ff) },
      },
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 midColor;
        uniform vec3 bottomColor;
        varying vec3 vWorldPos;
        void main() {
          float h = clamp(normalize(vWorldPos).y * 1.1 + 0.18, 0.0, 1.0);
          vec3 col = h < 0.45
            ? mix(bottomColor, midColor, h / 0.45)
            : mix(midColor, topColor, (h - 0.45) / 0.55);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.skyMat = mat;
    this.scene.add(new THREE.Mesh(geo, mat));
    this.scene.fog = new THREE.Fog(0xd5ecfc, 68, 195);

    // Sea of volumetric painted cloud sprites floating BELOW & AROUND the island!
    const cloudMatBase = new THREE.SpriteMaterial({
      map: this.textures.cloud,
      color: 0xffffff,
      transparent: true,
      opacity: 0.86,
      depthWrite: false,
    });
    this.cloudMat = cloudMatBase;

    for (let i = 0; i < 42; i++) {
      const sp = new THREE.Sprite(cloudMatBase);
      const isHorizon = i < 24;
      const a = (i / (isHorizon ? 24 : 18)) * Math.PI * 2 + (i % 3) * 0.28;
      const dist = isHorizon ? 72 + (i % 4) * 11 : 22 + (i % 5) * 9;
      const y = isHorizon ? -2 + (i % 4) * 5.0 : -14.5 - (i % 3) * 3.0;
      sp.position.set(Math.cos(a) * dist, y, Math.sin(a) * dist);
      const scaleW = isHorizon ? 30 + (i % 4) * 9 : 34 + (i % 3) * 10;
      sp.scale.set(scaleW, scaleW * 0.56, 1);
      this.scene.add(sp);
      this.cloudSprites.push({ sp, baseAngle: a, dist, y, speed: 0.008 + (i % 4) * 0.003 });
    }
  }

  _buildLights() {
    this.hemiLight = new THREE.HemisphereLight(0xd2eeff, 0x627d42, 0.78);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff3d4, 1.85);
    this.sunLight.position.set(28, 34, 24);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 5;
    this.sunLight.shadow.camera.far = 160;
    const d = 66;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.04;
    this.scene.add(this.sunLight);

    // Subtle warm/cool back rim light to pop silhouettes like stylized art
    this.rimLight = new THREE.DirectionalLight(0xffe4b5, 0.45);
    this.rimLight.position.set(-28, 18, -24);
    this.scene.add(this.rimLight);
  }

  _buildIslandBase() {
    const r = this.layout.island.radius;

    // Lush painterly sunlit meadow disc
    const grassMat = new THREE.MeshStandardMaterial({
      map: this.textures.grass,
      roughness: 0.92,
      metalness: 0.02,
    });
    const topDisc = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 0.985, 0.95, 72), grassMat);
    topDisc.position.y = -0.475;
    topDisc.receiveShadow = true;
    this.group.add(topDisc);

    // Thick pillowy snow blanket (SNOW weather)
    const snowMat = new THREE.MeshStandardMaterial({ color: 0xf4f8fc, roughness: 0.88, transparent: true, opacity: 0.92 });
    const snowCap = new THREE.Mesh(new THREE.CylinderGeometry(r - 0.1, r - 0.1, 0.12, 64), snowMat);
    snowCap.position.y = 0.02;
    snowCap.receiveShadow = true;
    snowCap.visible = false;
    this.group.add(snowCap);
    this.snowMeshes.push(snowCap);

    // Earth & mossy cliff strata rim
    const earthMat = new THREE.MeshStandardMaterial({ color: 0x6f5239, roughness: 0.96, flatShading: true });
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.995, r * 0.88, 2.5, 48), earthMat);
    rim.position.y = -2.1;
    this.group.add(rim);

    // Tapered rocky floating island underside
    const rockMat = new THREE.MeshStandardMaterial({
      map: this.stoneSet.map,
      bumpMap: this.stoneSet.bumpMap,
      bumpScale: 0.12,
      color: 0x7c7974,
      roughness: 0.94,
      flatShading: true,
    });
    const underGeo = new THREE.ConeGeometry(r * 0.88, 15.5, 24, 5);
    underGeo.rotateX(Math.PI);
    const pos = underGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      if (y < -0.5) {
        const wobble = Math.sin(x * 0.25 + z * 0.21) * 1.4 + Math.cos(y * 0.4 + x * 0.17) * 0.95;
        pos.setX(i, x + wobble * 0.48);
        pos.setZ(i, z + wobble * 0.48);
      }
    }
    underGeo.computeVertexNormals();
    const under = new THREE.Mesh(underGeo, rockMat);
    under.position.y = -10.8;
    this.group.add(under);

    // Hanging mossy vine tufts along the cliff lip
    const vineMat = new THREE.MeshStandardMaterial({ color: 0x457d36, roughness: 0.9 });
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      const x = Math.cos(a) * (r - 0.15);
      const z = Math.sin(a) * (r - 0.15);
      const vLen = 0.9 + (i % 4) * 0.45;
      const vine = new THREE.Mesh(new THREE.ConeGeometry(0.45, vLen, 5), vineMat);
      vine.rotation.x = Math.PI;
      vine.position.set(x, -0.55 - vLen * 0.3, z);
      this.group.add(vine);
    }

    // Floating satellite rock chunks underneath
    const pebbleGeo = new THREE.DodecahedronGeometry(1, 0);
    const rockSimple = new THREE.MeshStandardMaterial({ color: 0x6f737b, roughness: 0.95, flatShading: true });
    const pebbleData = [
      [-18, -8.5, 20, 1.8],
      [22, -7.2, -16, 2.2],
      [-24, -10.5, -12, 1.4],
      [15, -12.5, 18, 1.9],
      [0, -15.5, -8, 1.6],
      [-9, -13.2, -23, 1.2],
    ];
    for (const [px, py, pz, s] of pebbleData) {
      const rock = new THREE.Mesh(pebbleGeo, rockSimple);
      rock.position.set(px, py, pz);
      rock.scale.set(s * 1.15, s * 0.72, s);
      rock.rotation.set(px, pz, 0.5);
      this.group.add(rock);
    }

    // Chunky sculpted perimeter stones & grass overhanging cliff edge
    const edgeStoneGeo = new THREE.DodecahedronGeometry(0.85, 0);
    const edgeStoneMat = new THREE.MeshStandardMaterial({
      color: 0x9b9287,
      roughness: 0.88,
      flatShading: true,
    });
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      const x = Math.cos(a) * (r - 0.75);
      const z = Math.sin(a) * (r - 0.75);
      if (Math.abs(z - 9.5) < 3.6 && x < -20) continue;
      if (Math.abs(z - 6.2) < 3.6 && x > 20) continue;
      const stone = new THREE.Mesh(edgeStoneGeo, edgeStoneMat);
      stone.position.set(x, 0.05, z);
      stone.scale.set(1.25 + (i % 3) * 0.25, 0.48 + (i % 2) * 0.25, 0.95);
      stone.rotation.y = a;
      stone.castShadow = true;
      stone.receiveShadow = true;
      this.group.add(stone);
    }
  }

  _buildPlazaAndPaths() {
    const plazaR = this.layout.plaza.radius;
    this.cobbleMat = new THREE.MeshStandardMaterial({
      map: this.cobbleSet.map,
      bumpMap: this.cobbleSet.bumpMap,
      bumpScale: 0.09,
      roughness: 0.78,
      metalness: 0.05,
    });
    const plaza = new THREE.Mesh(new THREE.CylinderGeometry(plazaR, plazaR + 0.18, 0.1, 56), this.cobbleMat);
    plaza.position.y = 0.035;
    plaza.receiveShadow = true;
    this.group.add(plaza);

    // Ornate carved stone curb rings
    const curbMat = new THREE.MeshStandardMaterial({
      map: this.stoneSet.map,
      bumpMap: this.stoneSet.bumpMap,
      bumpScale: 0.06,
      roughness: 0.85,
    });
    const outerCurb = new THREE.Mesh(new THREE.TorusGeometry(plazaR, 0.24, 8, 64), curbMat);
    outerCurb.rotation.x = Math.PI / 2;
    outerCurb.position.y = 0.08;
    outerCurb.receiveShadow = true;
    this.group.add(outerCurb);

    // Mosaic compass ring around fountain
    const innerRing = new THREE.Mesh(
      new THREE.RingGeometry(3.15, 3.65, 48),
      new THREE.MeshStandardMaterial({ color: 0xe6d3b3, roughness: 0.72 })
    );
    innerRing.rotation.x = -Math.PI / 2;
    innerRing.position.y = 0.088;
    innerRing.receiveShadow = true;
    this.group.add(innerRing);

    const midRing = new THREE.Mesh(
      new THREE.RingGeometry(5.1, 5.28, 48),
      new THREE.MeshStandardMaterial({ color: 0xbda788, roughness: 0.78 })
    );
    midRing.rotation.x = -Math.PI / 2;
    midRing.position.y = 0.088;
    midRing.receiveShadow = true;
    this.group.add(midRing);

    // Bump-mapped winding stone paths with curb stones
    this.pathMat = new THREE.MeshStandardMaterial({
      map: this.pathCobbleSet.map,
      bumpMap: this.pathCobbleSet.bumpMap,
      bumpScale: 0.08,
      roughness: 0.8,
      metalness: 0.05,
    });
    for (const segList of this.layout.paths || []) {
      for (let i = 0; i < segList.length - 1; i++) {
        const [ax, az] = segList[i];
        const [bx, bz] = segList[i + 1];
        const len = Math.hypot(bx - ax, bz - az);
        const angle = Math.atan2(bx - ax, bz - az);
        const strip = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.09, len + 0.75), this.pathMat);
        strip.position.set((ax + bx) / 2, 0.032, (az + bz) / 2);
        strip.rotation.y = angle;
        strip.receiveShadow = true;
        this.group.add(strip);
      }
    }
  }

  _buildFountain() {
    const fGroup = new THREE.Group();
    const stoneMat = new THREE.MeshStandardMaterial({
      map: this.stoneSet.map,
      bumpMap: this.stoneSet.bumpMap,
      bumpScale: 0.08,
      color: 0xd1c8bb,
      roughness: 0.74,
    });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0xe6ddd0, roughness: 0.62 });

    // Stepped octagonal stone base + carved lip
    const step = new THREE.Mesh(new THREE.CylinderGeometry(2.95, 3.15, 0.24, 32), stoneMat);
    step.position.y = 0.12;
    step.castShadow = true;
    step.receiveShadow = true;
    fGroup.add(step);

    const wall = new THREE.Mesh(new THREE.TorusGeometry(2.42, 0.34, 14, 36), trimMat);
    wall.rotation.x = Math.PI / 2;
    wall.position.y = 0.6;
    wall.castShadow = true;
    wall.receiveShadow = true;
    fGroup.add(wall);

    // Sparkling turquoise basin water
    const waterMat = new THREE.MeshStandardMaterial({
      map: this.waterSet.map,
      bumpMap: this.waterSet.bumpMap,
      bumpScale: 0.05,
      color: 0x3ec8eb,
      roughness: 0.08,
      metalness: 0.22,
      transparent: true,
      opacity: 0.88,
      emissive: 0x155d78,
      emissiveIntensity: 0.35,
    });
    const basinWater = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.3, 0.08, 32), waterMat);
    basinWater.position.y = 0.56;
    fGroup.add(basinWater);
    this.fountainWaterMat = waterMat;

    // Two sculpted upper tiers + floral ring accents
    const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.68, 1.65, 16), stoneMat);
    pedestal.position.y = 1.2;
    pedestal.castShadow = true;
    fGroup.add(pedestal);

    const bowl1 = new THREE.Mesh(new THREE.CylinderGeometry(1.32, 0.48, 0.36, 24), trimMat);
    bowl1.position.y = 1.92;
    bowl1.castShadow = true;
    fGroup.add(bowl1);
    const bowlWater = new THREE.Mesh(new THREE.CylinderGeometry(1.18, 1.18, 0.06, 24), waterMat);
    bowlWater.position.y = 2.09;
    fGroup.add(bowlWater);

    const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.35, 1.0, 12), stoneMat);
    spire.position.y = 2.52;
    spire.castShadow = true;
    fGroup.add(spire);
    const finial = new THREE.Mesh(new THREE.SphereGeometry(0.28, 14, 14), trimMat);
    finial.position.y = 3.08;
    fGroup.add(finial);

    // Subtle flower petals hugging fountain base
    const bushMat = new THREE.MeshStandardMaterial({ color: 0x4b8c3b, roughness: 0.85 });
    const petalCols = [0xff88aa, 0xffd166, 0x99ccff, 0xffffff];
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const b = new THREE.Mesh(new THREE.DodecahedronGeometry(0.24, 0), bushMat);
      b.position.set(Math.cos(a) * 2.9, 0.25, Math.sin(a) * 2.9);
      fGroup.add(b);
      const fl = new THREE.Mesh(
        new THREE.SphereGeometry(0.09, 6, 6),
        new THREE.MeshStandardMaterial({ color: petalCols[i % petalCols.length], roughness: 0.5 })
      );
      fl.position.set(Math.cos(a) * 2.94, 0.44, Math.sin(a) * 2.94);
      fGroup.add(fl);
    }

    // Lush animated fountain water jets & mist spray
    const dropGeo = new THREE.SphereGeometry(0.09, 8, 8);
    const dropMat = new THREE.MeshBasicMaterial({ color: 0xe6fbff, transparent: true, opacity: 0.9 });
    for (let i = 0; i < 24; i++) {
      const m = new THREE.Mesh(dropGeo, dropMat);
      fGroup.add(m);
      this.fountainJets.push({
        mesh: m,
        angle: (i / 24) * Math.PI * 2,
        phase: (i % 6) * 0.167,
        tier: i < 12 ? 1 : 0,
      });
    }

    // Soft blue pool glow inside fountain for rain/sunset sparkle
    this.fountainLight = new THREE.PointLight(0x6bd4ff, 0.9, 10, 2);
    this.fountainLight.position.y = 1.6;
    fGroup.add(this.fountainLight);

    this.group.add(fGroup);
  }

  _buildWaterSystem() {
    const waterCfg = this.layout.water;
    const pts = waterCfg.riverPoints.map(([x, z]) => new THREE.Vector3(x, -0.05, z));
    const curve = new THREE.CatmullRomCurve3(pts);

    const samples = 64;
    const halfW = waterCfg.riverHalfWidth;
    const makeRibbon = (width, yOffset) => {
      const positions = [];
      const uvs = [];
      const indices = [];
      for (let i = 0; i <= samples; i++) {
        const t = i / samples;
        const p = curve.getPoint(t);
        const tan = curve.getTangent(t);
        const nx = -tan.z;
        const nz = tan.x;
        const len = Math.hypot(nx, nz) || 1;
        const ox = (nx / len) * width;
        const oz = (nz / len) * width;
        positions.push(p.x - ox, yOffset, p.z - oz);
        positions.push(p.x + ox, yOffset, p.z + oz);
        uvs.push(0, t * 5, 1, t * 5);
        if (i < samples) {
          const base = i * 2;
          indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geo.setIndex(indices);
      geo.computeVertexNormals();
      return geo;
    };

    const bedMat = new THREE.MeshStandardMaterial({ color: 0x204b59, roughness: 0.95 });
    this.group.add(new THREE.Mesh(makeRibbon(halfW + 0.55, 0.015), bedMat));

    // White shoreline foam trim under water surface
    const foamMat = new THREE.MeshBasicMaterial({ color: 0xe6fbff, transparent: true, opacity: 0.42 });
    this.group.add(new THREE.Mesh(makeRibbon(halfW + 0.28, 0.062), foamMat));

    this.waterMat = new THREE.MeshStandardMaterial({
      map: this.waterSet.map,
      bumpMap: this.waterSet.bumpMap,
      bumpScale: 0.08,
      color: 0x35b6d6,
      roughness: 0.09,
      metalness: 0.24,
      transparent: true,
      opacity: 0.84,
      emissive: 0x0c3d4f,
      emissiveIntensity: 0.22,
    });
    const riverMesh = new THREE.Mesh(makeRibbon(halfW + 0.12, 0.072), this.waterMat);
    riverMesh.receiveShadow = true;
    this.group.add(riverMesh);

    // Sculpted mossy shoreline rocks + cattail reeds
    const bankGeo = new THREE.DodecahedronGeometry(0.62, 0);
    const bankMat = new THREE.MeshStandardMaterial({ color: 0x8f877b, roughness: 0.9, flatShading: true });
    const reedMat = new THREE.MeshStandardMaterial({ color: 0x4b7d39, roughness: 0.85 });
    const cattailMat = new THREE.MeshStandardMaterial({ color: 0x6b4528, roughness: 0.9 });
    for (let i = 0; i < 48; i++) {
      const t = i / 48;
      const p = curve.getPoint(t);
      const tan = curve.getTangent(t);
      const side = i % 2 === 0 ? 1 : -1;
      const ox = -tan.z * side * (halfW + 0.36);
      const oz = tan.x * side * (halfW + 0.36);
      const rock = new THREE.Mesh(bankGeo, bankMat);
      rock.position.set(p.x + ox, 0.12, p.z + oz);
      rock.scale.set(0.85 + (i % 3) * 0.35, 0.42 + (i % 2) * 0.26, 0.82);
      rock.rotation.y = i * 1.1;
      rock.castShadow = true;
      rock.receiveShadow = true;
      this.group.add(rock);

      // Reeds/cattails every 4th spot
      if (i % 4 === 1) {
        const rg = new THREE.Group();
        rg.position.set(p.x + ox * 0.92, 0.05, p.z + oz * 0.92);
        for (let r = 0; r < 3; r++) {
          const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.035, 1.05 + r * 0.18, 5), reedMat);
          stem.position.set((r - 1) * 0.14, 0.5, (r % 2) * 0.12);
          stem.rotation.z = (r - 1) * 0.12;
          rg.add(stem);
          if (r === 1) {
            const head = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.22, 6), cattailMat);
            head.position.set(0, 0.96, 0.12);
            rg.add(head);
          }
        }
        this.group.add(rg);
      }
    }

    // Pond ellipse with depth bed + shimmering water
    const pond = waterCfg.pond;
    const pondBed = new THREE.Mesh(new THREE.CircleGeometry(1, 36), bedMat);
    pondBed.rotation.x = -Math.PI / 2;
    pondBed.scale.set(pond.radiusX + 0.45, pond.radiusZ + 0.45, 1);
    pondBed.position.set(pond.center[0], 0.02, pond.center[1]);
    this.group.add(pondBed);

    const pondFoam = new THREE.Mesh(new THREE.CircleGeometry(1, 36), foamMat);
    pondFoam.rotation.x = -Math.PI / 2;
    pondFoam.scale.set(pond.radiusX + 0.18, pond.radiusZ + 0.18, 1);
    pondFoam.position.set(pond.center[0], 0.064, pond.center[1]);
    this.group.add(pondFoam);

    const pondSurface = new THREE.Mesh(new THREE.CircleGeometry(1, 36), this.waterMat);
    pondSurface.rotation.x = -Math.PI / 2;
    pondSurface.scale.set(pond.radiusX, pond.radiusZ, 1);
    pondSurface.position.set(pond.center[0], 0.075, pond.center[1]);
    pondSurface.receiveShadow = true;
    this.group.add(pondSurface);

    // Rain ripples
    const ripGeo = new THREE.RingGeometry(0.16, 0.24, 18);
    const ripMat = new THREE.MeshBasicMaterial({ color: 0xe6f9ff, transparent: true, opacity: 0.72 });
    for (let i = 0; i < 14; i++) {
      const m = new THREE.Mesh(ripGeo, ripMat.clone());
      m.rotation.x = -Math.PI / 2;
      m.position.set(
        pond.center[0] + Math.cos(i * 2.1) * (pond.radiusX * 0.62),
        0.098,
        pond.center[1] + Math.sin(i * 1.7) * (pond.radiusZ * 0.56)
      );
      m.visible = false;
      this.group.add(m);
      this.waterRipples.push({ mesh: m, phase: i * 0.27 });
    }

    // Multi-petal lotus blossoms on notched lily pads
    const padGeo = new THREE.CircleGeometry(0.46, 16, 0.25, Math.PI * 1.85);
    const padMat = new THREE.MeshStandardMaterial({ color: 0x459c46, roughness: 0.68 });
    const petalMat = new THREE.MeshStandardMaterial({ color: 0xffa6c4, roughness: 0.5 });
    const whitePetalMat = new THREE.MeshStandardMaterial({ color: 0xfff5f8, roughness: 0.5 });
    const lilySpots = [
      [13.4, 12.6], [17.8, 13.0], [18.6, 10.2], [14.2, 13.9],
      [16.5, 8.8], [-6.5, 14.5], [6.5, 13.4], [-15.8, 12.2],
    ];
    lilySpots.forEach(([lx, lz], idx) => {
      const pad = new THREE.Mesh(padGeo, padMat);
      pad.rotation.x = -Math.PI / 2;
      pad.rotation.z = idx * 1.2;
      pad.position.set(lx, 0.092, lz);
      const s = 0.78 + (idx % 3) * 0.22;
      pad.scale.set(s, s, 1);
      this.group.add(pad);
      if (idx % 2 === 0) {
        const lg = new THREE.Group();
        lg.position.set(lx, 0.14, lz);
        const pm = idx % 4 === 0 ? petalMat : whitePetalMat;
        for (let k = 0; k < 6; k++) {
          const pet = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.22, 4), pm);
          const a = (k / 6) * Math.PI * 2;
          pet.position.set(Math.cos(a) * 0.09, 0.04, Math.sin(a) * 0.09);
          pet.rotation.set(Math.sin(a) * 0.7, 0, -Math.cos(a) * 0.7);
          lg.add(pet);
        }
        const core = new THREE.Mesh(
          new THREE.SphereGeometry(0.06, 6, 6),
          new THREE.MeshBasicMaterial({ color: 0xffd166 })
        );
        lg.add(core);
        this.group.add(lg);
      }
    });

    // Ducks
    for (let i = 0; i < 3; i++) {
      const duck = new THREE.Group();
      const bodyCol = i === 0 ? 0xf7f2e7 : 0x6f553c;
      const body = new THREE.Mesh(
        new THREE.SphereGeometry(0.28, 12, 10),
        new THREE.MeshStandardMaterial({ color: bodyCol, roughness: 0.7 })
      );
      body.scale.set(0.9, 0.7, 1.38);
      body.position.y = 0.15;
      duck.add(body);
      const head = new THREE.Mesh(
        new THREE.SphereGeometry(0.16, 10, 8),
        new THREE.MeshStandardMaterial({ color: i === 0 ? 0xf7f2e7 : 0x267a52, roughness: 0.6 })
      );
      head.position.set(0, 0.36, 0.25);
      duck.add(head);
      const beak = new THREE.Mesh(
        new THREE.ConeGeometry(0.065, 0.18, 6),
        new THREE.MeshStandardMaterial({ color: 0xf29f38, roughness: 0.45 })
      );
      beak.rotation.x = Math.PI / 2;
      beak.position.set(0, 0.34, 0.42);
      duck.add(beak);
      this.group.add(duck);
      this.ducks.push({
        group: duck,
        cx: pond.center[0] + (i - 1) * 1.15,
        cz: pond.center[1] + (i % 2 ? 0.85 : -0.65),
        rx: 2.0 + i * 0.45,
        rz: 1.5 + i * 0.3,
        speed: 0.35 + i * 0.08,
        phase: i * 2.1,
      });
    }

    // Colorful koi fish
    const fishColors = [0xff6b35, 0xffd166, 0xff9f68, 0xf25c54];
    for (let i = 0; i < 5; i++) {
      const fg = new THREE.Group();
      const fBody = new THREE.Mesh(
        new THREE.SphereGeometry(0.16, 8, 6),
        new THREE.MeshStandardMaterial({ color: fishColors[i % fishColors.length], roughness: 0.35 })
      );
      fBody.scale.set(0.62, 0.58, 1.55);
      fg.add(fBody);
      const tail = new THREE.Mesh(
        new THREE.ConeGeometry(0.11, 0.22, 4),
        new THREE.MeshStandardMaterial({ color: fishColors[i % fishColors.length], roughness: 0.35 })
      );
      tail.rotation.x = -Math.PI / 2;
      tail.position.z = -0.26;
      fg.add(tail);
      fg.position.y = 0.052;
      this.group.add(fg);
      this.fishes.push({
        group: fg,
        cx: pond.center[0],
        cz: pond.center[1],
        rx: 3.2 - i * 0.3,
        rz: 2.25 - i * 0.18,
        speed: 0.58 + i * 0.12,
        phase: i * 1.25,
      });
    }
  }

  /** Dramatic cascading waterfall pouring off the east cliff edge into the clouds */
  _buildWaterfall() {
    const wfSet = createWaterSet();
    wfSet.map.repeat.set(1, 3);
    this.waterfallTex = wfSet.map;

    const wfMat = new THREE.MeshStandardMaterial({
      map: wfSet.map,
      color: 0x7ae2ff,
      emissive: 0x2685a8,
      emissiveIntensity: 0.38,
      transparent: true,
      opacity: 0.86,
      roughness: 0.12,
      side: THREE.DoubleSide,
    });
    const fall = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 15.0), wfMat);
    fall.position.set(62.8, -7.4, 10.0);
    fall.rotation.y = Math.PI / 2 - 0.16;
    this.group.add(fall);

    const crest = new THREE.Mesh(
      new THREE.CylinderGeometry(0.45, 0.45, 4.6, 8),
      new THREE.MeshBasicMaterial({ color: 0xebfaff, transparent: true, opacity: 0.78 })
    );
    crest.rotation.x = Math.PI / 2;
    crest.position.set(62.5, 0.04, 10.0);
    this.group.add(crest);

    const mistMat = new THREE.SpriteMaterial({
      map: this.textures.cloud,
      color: 0xe6fbff,
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
    });
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Sprite(mistMat);
      m.position.set(63.0, -14.0 + (i % 3) * 1.6, 8.2 + (i / 5) * 3.6);
      m.scale.set(6.5, 4.5, 1);
      this.group.add(m);
      this.mistPuffs.push({ mesh: m, baseY: -14.0, phase: i * 0.22 });
    }
  }

  _buildBridgesAndPier() {
    const woodMat = new THREE.MeshStandardMaterial({
      map: this.woodSet.map,
      bumpMap: this.woodSet.bumpMap,
      bumpScale: 0.06,
      roughness: 0.8,
    });
    const darkWoodMat = new THREE.MeshStandardMaterial({ color: 0x4f3420, roughness: 0.86 });
    const lanternGlow = new THREE.MeshStandardMaterial({
      color: 0xffefc4,
      emissive: 0xffae42,
      emissiveIntensity: 1.25,
    });

    for (const br of this.layout.bridges) {
      const bg = new THREE.Group();
      bg.position.set(br.position[0], 0, br.position[2]);
      bg.rotation.y = br.rotationY;

      const planks = 16;
      const plen = br.length / planks;
      for (let i = 0; i < planks; i++) {
        const z = -br.length / 2 + plen * (i + 0.5);
        const t = z / (br.length / 2);
        const archY = Math.max(0, Math.cos(t * Math.PI * 0.5) * 0.52);
        const plank = new THREE.Mesh(new THREE.BoxGeometry(br.width, 0.16, plen * 0.92), woodMat);
        plank.position.set(0, archY + 0.05, z);
        plank.castShadow = true;
        plank.receiveShadow = true;
        bg.add(plank);
      }

      for (const side of [-1, 1]) {
        const rx = side * (br.width / 2 - 0.12);
        const postZs = [-br.length / 2 + 0.35, -br.length / 6, br.length / 6, br.length / 2 - 0.35];
        postZs.forEach((pz, pIdx) => {
          const t = pz / (br.length / 2);
          const ay = Math.max(0, Math.cos(t * Math.PI * 0.5) * 0.52);
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.12, 0.18), darkWoodMat);
          post.position.set(rx, ay + 0.56, pz);
          post.castShadow = true;
          bg.add(post);
          // Warm mini lanterns on bridge corner posts
          if (pIdx === 0 || pIdx === postZs.length - 1) {
            const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.24, 0.2), lanternGlow);
            lamp.position.set(rx, ay + 1.24, pz);
            bg.add(lamp);
          }
        });
        const railCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(rx, 1.04, -br.length / 2 + 0.35),
          new THREE.Vector3(rx, 1.54, 0),
          new THREE.Vector3(rx, 1.04, br.length / 2 - 0.35),
        ]);
        bg.add(new THREE.Mesh(new THREE.TubeGeometry(railCurve, 16, 0.075, 6, false), darkWoodMat));
        const lowerCurve = railCurve.clone();
        const lowerTube = new THREE.Mesh(new THREE.TubeGeometry(lowerCurve, 16, 0.045, 6, false), darkWoodMat);
        lowerTube.position.y = -0.38;
        bg.add(lowerTube);
      }
      this.group.add(bg);
    }

    // Detailed Wooden Pier with fishing rod, bucket, lantern, rope bollard
    const pier = this.layout.water.pier;
    const pg = new THREE.Group();
    pg.position.set(pier.position[0], 0, pier.position[2]);
    pg.rotation.y = pier.rotationY;

    const deck = new THREE.Mesh(new THREE.BoxGeometry(pier.width, 0.2, pier.length), woodMat);
    deck.position.y = 0.14;
    deck.castShadow = true;
    deck.receiveShadow = true;
    pg.add(deck);

    for (const sx of [-pier.width / 2 + 0.2, pier.width / 2 - 0.2]) {
      for (const sz of [-pier.length / 2 + 0.35, 0, pier.length / 2 - 0.35]) {
        const pile = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 1.25, 8), darkWoodMat);
        pile.position.set(sx, 0.34, sz);
        pile.castShadow = true;
        pg.add(pile);
      }
    }
    // Fishing rod leaning off the pier
    const rod = new THREE.Mesh(
      new THREE.CylinderGeometry(0.015, 0.035, 3.0, 6),
      new THREE.MeshStandardMaterial({ color: 0x9c6e3b, roughness: 0.65 })
    );
    rod.position.set(0.8, 0.9, 2.2);
    rod.rotation.x = 0.85;
    pg.add(rod);
    // Wooden bucket + coiled rope
    const bucket = new THREE.Mesh(
      new THREE.CylinderGeometry(0.2, 0.16, 0.32, 10),
      new THREE.MeshStandardMaterial({ color: 0x805532, roughness: 0.85 })
    );
    bucket.position.set(-0.65, 0.4, 1.6);
    pg.add(bucket);
    const rope = new THREE.Mesh(
      new THREE.TorusGeometry(0.22, 0.055, 6, 12),
      new THREE.MeshStandardMaterial({ color: 0xd4b986, roughness: 0.92 })
    );
    rope.rotation.x = Math.PI / 2;
    rope.position.set(0.6, 0.29, 0.6);
    pg.add(rope);
    // Pier lantern
    const pLamp = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.28, 0.22), lanternGlow);
    pLamp.position.set(-pier.width / 2 + 0.2, 1.05, pier.length / 2 - 0.35);
    pg.add(pLamp);

    this.group.add(pg);

    // Curved rowboat with wooden oars
    const boat = new THREE.Group();
    const hullMat = new THREE.MeshStandardMaterial({ map: this.woodSet.map, color: 0x9c5e32, roughness: 0.72 });
    const hull = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.4, 2.4), hullMat);
    hull.position.y = 0.19;
    hull.castShadow = true;
    boat.add(hull);
    const inner = new THREE.Mesh(
      new THREE.BoxGeometry(0.95, 0.24, 2.0),
      new THREE.MeshStandardMaterial({ color: 0x4f3019, roughness: 0.9 })
    );
    inner.position.y = 0.33;
    boat.add(inner);
    for (const sz of [-0.45, 0.45]) {
      const seat = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.07, 0.28), woodMat);
      seat.position.set(0, 0.4, sz);
      boat.add(seat);
    }
    const prow = new THREE.Mesh(new THREE.ConeGeometry(0.72, 0.9, 4), hullMat);
    prow.rotation.x = Math.PI / 2;
    prow.rotation.y = Math.PI / 4;
    prow.scale.set(0.84, 0.45, 0.9);
    prow.position.set(0, 0.22, 1.44);
    boat.add(prow);
    const oar = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.85, 6), woodMat);
    oar.rotation.x = Math.PI / 2;
    oar.rotation.z = 0.28;
    oar.position.set(0.32, 0.48, 0.05);
    boat.add(oar);
    boat.position.set(pier.boatPosition[0], 0.1, pier.boatPosition[2]);
    boat.rotation.y = pier.boatRotationY;
    this.group.add(boat);
    this.boatMesh = boat;
  }

  /** Cozy wooden post-and-rail fences synced directly to layout.fences */
  _buildFences() {
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x7c5330, roughness: 0.85 });
    for (const fn of this.layout.fences || []) {
      const len = fn.length;
      const posts = fn.posts || 4;
      const fg = new THREE.Group();
      fg.position.set(fn.position[0], 0, fn.position[2]);
      fg.rotation.y = fn.rotationY;
      for (let i = 0; i < posts; i++) {
        const z = -len / 2 + (len / Math.max(1, posts - 1)) * i;
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.92, 0.14), woodMat);
        post.position.set(0, 0.46, z);
        post.castShadow = true;
        fg.add(post);
      }
      for (const ry of [0.36, 0.72]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.09, len), woodMat);
        rail.position.set(0, ry, 0);
        rail.castShadow = true;
        fg.add(rail);
      }
      this.group.add(fg);
    }
  }

  _buildHouses() {
    for (const h of this.layout.houses) {
      const hg = new THREE.Group();
      hg.position.set(h.position[0], 0, h.position[2]);
      hg.rotation.y = h.rotationY;

      const [w, wallH, d] = h.size;
      const c = h.colors;
      const roofType = h.roofType || 'gable';
      const facadeType = h.facadeType || 'plaster';
      if (!this.roofCache.has(c.roof)) {
        const rs = createRoofTileSet(c.roof, 4, 3);
        this.roofCache.set(c.roof, new THREE.MeshStandardMaterial({
          map: rs.map,
          bumpMap: rs.bumpMap,
          bumpScale: 0.14,
          roughness: 0.68,
        }));
      }
      const wallKey = `${c.wall}_${facadeType}`;
      if (!this.wallCache.has(wallKey)) {
        const wTex = facadeType === 'stone'
          ? createStoneWallSet(c.wall, 3, 2).map
          : facadeType === 'log' || facadeType === 'clapboard'
            ? createWoodPlankSet(c.wall, 3, 2).map
            : createPlasterTexture(c.wall, 2, 1);
        this.wallCache.set(wallKey, new THREE.MeshStandardMaterial({ map: wTex, roughness: 0.84 }));
      }
      const woodMat = new THREE.MeshStandardMaterial({ color: c.trim, roughness: 0.82 });
      const foundationMat = new THREE.MeshStandardMaterial({
        map: this.stoneSet.map,
        bumpMap: this.stoneSet.bumpMap,
        bumpScale: 0.08,
        roughness: 0.88,
      });
      const wallMat = this.wallCache.get(wallKey);
      const roofMat = this.roofCache.get(c.roof);
      const winGlassMat = new THREE.MeshStandardMaterial({
        color: 0xffe5a8,
        emissive: 0xffb347,
        emissiveIntensity: 0.35,
        roughness: 0.18,
        metalness: 0.25,
      });

      // Raised chunky stone foundation wainscoting
      const found = new THREE.Mesh(new THREE.BoxGeometry(w + 0.42, 0.72, d + 0.42), foundationMat);
      found.position.y = 0.36;
      found.castShadow = true;
      found.receiveShadow = true;
      hg.add(found);

      // Completely closed main plaster body
      const bodyH = wallH - 0.95;
      const body = new THREE.Mesh(new THREE.BoxGeometry(w, bodyH, d), wallMat);
      body.position.y = 0.72 + bodyH / 2;
      body.castShadow = true;
      body.receiveShadow = true;
      hg.add(body);

      // Half-timber corner posts, alternating 3D stone quoins & diagonal braces
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const beam = new THREE.Mesh(new THREE.BoxGeometry(0.3, bodyH + 0.12, 0.3), woodMat);
          beam.position.set(sx * (w / 2), 0.72 + bodyH / 2, sz * (d / 2));
          beam.castShadow = true;
          hg.add(beam);

          if (facadeType === 'stone' || h.style === 'cottage' || h.style === 'manor') {
            for (let q = 0; q < 4; q++) {
              const quoin = new THREE.Mesh(
                new THREE.BoxGeometry(0.36, 0.38, 0.36),
                foundationMat
              );
              quoin.position.set(sx * (w / 2 + 0.02), 0.95 + q * 0.95, sz * (d / 2 + 0.02));
              hg.add(quoin);
            }
          }
        }
        if (h.style !== 'modern') {
          const brace = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.45, 0.14), woodMat);
          brace.position.set(sx * (w * 0.42), 2.85, d / 2 + 0.04);
          brace.rotation.z = sx * 0.62;
          hg.add(brace);
        }
      }

      // Lush flowering hedge bushes hugging the house foundation sides
      const hedgeMat = new THREE.MeshStandardMaterial({ color: 0x458c38, roughness: 0.85 });
      for (const sx of [-w * 0.38, w * 0.38]) {
        const hedge = new THREE.Mesh(new THREE.DodecahedronGeometry(0.55, 1), hedgeMat);
        hedge.scale.set(1.3, 0.85, 0.9);
        hedge.position.set(sx, 0.42, d / 2 + 0.32);
        hedge.castShadow = true;
        hg.add(hedge);
      }

      const belt = new THREE.Mesh(new THREE.BoxGeometry(w + 0.22, 0.22, d + 0.22), woodMat);
      belt.position.y = h.style === 'manor' ? 3.7 : bodyH + 0.62;
      hg.add(belt);

      // Architectural roofs with overhanging eaves & ridge beam
      const roofY = 0.72 + bodyH;
      const roofSnowGroup = new THREE.Group();
      const snowMat = new THREE.MeshStandardMaterial({ color: 0xf4f8fc, roughness: 0.85 });

      if (roofType === 'hip' || roofType === 'pagoda') {
        const roofH = roofType === 'pagoda' ? 2.4 : 2.75;
        const hip = new THREE.Mesh(new THREE.ConeGeometry(Math.max(w, d) * 0.82, roofH, 4), roofMat);
        hip.rotation.y = Math.PI / 4;
        hip.scale.set(1.06, 1, (d / w) * 1.04);
        hip.position.y = roofY + roofH / 2 - 0.15;
        hip.castShadow = true;
        hg.add(hip);
        const snowHip = new THREE.Mesh(new THREE.ConeGeometry(Math.max(w, d) * 0.82, roofH * 0.96, 4), snowMat);
        snowHip.rotation.y = Math.PI / 4;
        snowHip.scale.set(1.04, 1, (d / w) * 1.02);
        snowHip.position.y = roofY + roofH / 2 + 0.1;
        roofSnowGroup.add(snowHip);

        if (h.style === 'manor' || h.style === 'arched' || h.style === 'inn') {
          const balcDeck = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.2, 1.3), woodMat);
          balcDeck.position.set(0, 3.72, d / 2 + 0.65);
          balcDeck.castShadow = true;
          hg.add(balcDeck);
          const rail = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.12, 0.16), woodMat);
          rail.position.set(0, 4.46, d / 2 + 1.24);
          hg.add(rail);
          for (let b = -4; b <= 4; b++) {
            const bal = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.68, 0.08), woodMat);
            bal.position.set(b * 0.4, 4.1, d / 2 + 1.24);
            hg.add(bal);
          }
        }
      } else if (roofType === 'tower') {
        const dome = new THREE.Mesh(new THREE.ConeGeometry(w * 0.56, 3.2, 12), roofMat);
        dome.position.y = roofY + 1.5;
        dome.castShadow = true;
        hg.add(dome);
        const turret = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.25, 2.5, 10), wallMat);
        turret.position.set(w * 0.32, roofY + 0.6, -d * 0.2);
        hg.add(turret);
        const turretCap = new THREE.Mesh(new THREE.ConeGeometry(1.38, 1.5, 10), roofMat);
        turretCap.position.set(w * 0.32, roofY + 2.55, -d * 0.2);
        hg.add(turretCap);
      } else if (roofType === 'flat_modern') {
        const parapet = new THREE.Mesh(new THREE.BoxGeometry(w + 0.45, 0.42, d + 0.45), woodMat);
        parapet.position.y = roofY + 0.2;
        hg.add(parapet);
        const deck = new THREE.Mesh(new THREE.BoxGeometry(w + 0.3, 0.14, d + 0.3), roofMat);
        deck.position.y = roofY + 0.42;
        hg.add(deck);
        const skylight = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.25, 1.8), winGlassMat);
        skylight.position.set(0, roofY + 0.56, 0);
        hg.add(skylight);
        const sFlat = new THREE.Mesh(new THREE.BoxGeometry(w + 0.35, 0.16, d + 0.35), snowMat);
        sFlat.position.y = roofY + 0.52;
        roofSnowGroup.add(sFlat);
      } else if (roofType === 'mansard') {
        const mans = new THREE.Mesh(new THREE.CylinderGeometry(w * 0.48, w * 0.78, 2.2, 4), roofMat);
        mans.rotation.y = Math.PI / 4;
        mans.scale.set(1.02, 1, d / w);
        mans.position.y = roofY + 1.05;
        mans.castShadow = true;
        hg.add(mans);
        const sMans = new THREE.Mesh(new THREE.CylinderGeometry(w * 0.49, w * 0.79, 0.25, 4), snowMat);
        sMans.rotation.y = Math.PI / 4;
        sMans.scale.set(1.02, 1, d / w);
        sMans.position.y = roofY + 2.2;
        roofSnowGroup.add(sMans);
      } else {
        const roofH = h.style === 'modern' ? 1.95 : 2.55;
        const over = 0.65;
        const shape = new THREE.Shape();
        shape.moveTo(-(w / 2 + over), 0);
        shape.lineTo(0, roofH);
        shape.lineTo(w / 2 + over, 0);
        shape.closePath();

        const roofGeo = new THREE.ExtrudeGeometry(shape, { depth: d + over * 2, bevelEnabled: false });
        roofGeo.translate(0, 0, -(d / 2 + over));
        const roofMesh = new THREE.Mesh(roofGeo, roofMat);
        roofMesh.position.y = roofY - 0.1;
        roofMesh.castShadow = true;
        roofMesh.receiveShadow = true;
        hg.add(roofMesh);

        // Carved ridge timber beam
        const ridge = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.28, d + over * 2 + 0.16), woodMat);
        ridge.position.set(0, roofY + roofH - 0.04, 0);
        hg.add(ridge);

        // Roof snow mantle
        const sShape = new THREE.Shape();
        sShape.moveTo(-(w / 2 + over + 0.08), 0.12);
        sShape.lineTo(0, roofH + 0.28);
        sShape.lineTo(w / 2 + over + 0.08, 0.12);
        sShape.lineTo(w / 2 + over - 0.22, -0.05);
        sShape.lineTo(0, roofH - 0.06);
        sShape.lineTo(-(w / 2 + over - 0.22), -0.05);
        sShape.closePath();
        const snowGeo = new THREE.ExtrudeGeometry(sShape, { depth: d + over * 2 + 0.12, bevelEnabled: false });
        snowGeo.translate(0, 0, -(d / 2 + over + 0.06));
        const snowMesh = new THREE.Mesh(snowGeo, snowMat);
        snowMesh.position.y = roofY;
        roofSnowGroup.add(snowMesh);

        if (h.style === 'cottage' || h.style === 'workshop') {
          const dorm = new THREE.Mesh(new THREE.BoxGeometry(1.75, 1.3, 1.55), wallMat);
          dorm.position.set(w * 0.22, roofY + 0.9, d * 0.18);
          dorm.castShadow = true;
          hg.add(dorm);
          const dormCap = new THREE.Mesh(new THREE.ConeGeometry(1.38, 0.85, 4), roofMat);
          dormCap.rotation.y = Math.PI / 4;
          dormCap.position.set(w * 0.22, roofY + 1.9, d * 0.18);
          hg.add(dormCap);
        }
      }
      roofSnowGroup.visible = false;
      hg.add(roofSnowGroup);
      this.snowMeshes.push(roofSnowGroup);

      // Tall rustic stone chimney
      const chimX = -w * 0.26;
      const chimZ = -d * 0.22;
      const chimH = wallH + 2.65;
      const chim = new THREE.Mesh(new THREE.BoxGeometry(1.05, chimH, 1.05), foundationMat);
      chim.position.set(chimX, chimH / 2 + 0.1, chimZ);
      chim.castShadow = true;
      hg.add(chim);
      const chimCap = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.24, 1.3), woodMat);
      chimCap.position.set(chimX, chimH + 0.18, chimZ);
      hg.add(chimCap);

      for (let s = 0; s < 4; s++) {
        const puff = new THREE.Mesh(
          new THREE.SphereGeometry(0.3, 8, 8),
          new THREE.MeshBasicMaterial({ color: 0xf0ece6, transparent: true, opacity: 0.42 })
        );
        puff.position.set(chimX, chimH + 0.65 + s * 0.65, chimZ);
        hg.add(puff);
        this.smokePuffs.push({ mesh: puff, baseX: chimX, baseY: chimH + 0.5, baseZ: chimZ, phase: s / 4 + h.position[0] * 0.08 });
      }

      // Porch steps + awning + glowing lantern light pool
      const porch = new THREE.Mesh(new THREE.BoxGeometry(2.85, 0.34, h.porchDepth + 0.1), foundationMat);
      porch.position.set(0, 0.17, d / 2 + h.porchDepth / 2);
      porch.receiveShadow = true;
      hg.add(porch);

      const awning = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.18, h.porchDepth + 0.32), roofMat);
      awning.position.set(0, 2.88, d / 2 + h.porchDepth / 2);
      awning.rotation.x = 0.22;
      awning.castShadow = true;
      hg.add(awning);

      for (const px of [-1.22, 1.22]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.55, 0.18), woodMat);
        post.position.set(px, 1.55, d / 2 + h.porchDepth - 0.15);
        post.castShadow = true;
        hg.add(post);
      }

      const porchLampMat = new THREE.MeshStandardMaterial({
        color: 0xffe8b0,
        emissive: 0xffb347,
        emissiveIntensity: 1.0,
      });
      const porchLamp = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.32, 0.24), porchLampMat);
      porchLamp.position.set(1.02, 2.42, d / 2 + 0.4);
      hg.add(porchLamp);

      const porchGlow = new THREE.PointLight(0xffb55c, 0.9, 8.5, 2);
      porchGlow.position.set(0, 2.3, d / 2 + 0.85);
      hg.add(porchGlow);

      // Door recess + frame + animated hinged door
      const doorBack = new THREE.Mesh(
        new THREE.PlaneGeometry(1.22, 2.2),
        new THREE.MeshBasicMaterial({ color: 0x1d120b })
      );
      doorBack.position.set(0, 1.62, d / 2 + 0.02);
      hg.add(doorBack);

      const frameTop = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.2, 0.24), woodMat);
      frameTop.position.set(0, 2.76, d / 2 + 0.05);
      hg.add(frameTop);
      for (const fx of [-0.68, 0.68]) {
        const side = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.3, 0.24), woodMat);
        side.position.set(fx, 1.62, d / 2 + 0.05);
        hg.add(side);
      }

      const doorPivot = new THREE.Group();
      doorPivot.position.set(-0.56, 0.52, d / 2 + 0.06);
      const doorLeaf = new THREE.Mesh(
        new THREE.BoxGeometry(1.16, 2.2, 0.11),
        new THREE.MeshStandardMaterial({ color: c.door, roughness: 0.68 })
      );
      doorLeaf.position.set(0.58, 1.1, 0);
      doorLeaf.castShadow = true;
      doorPivot.add(doorLeaf);
      const knob = new THREE.Mesh(
        new THREE.SphereGeometry(0.08, 8, 8),
        new THREE.MeshStandardMaterial({ color: 0xecc45c, metalness: 0.78, roughness: 0.2 })
      );
      knob.position.set(0.96, 1.04, 0.09);
      doorPivot.add(knob);
      hg.add(doorPivot);

      // Windows with shutters & lush colorful flower boxes
      const shutterMat = new THREE.MeshStandardMaterial({ color: c.accent, roughness: 0.8 });
      const addWindow = (wx, wy, wz, ry, ww = 1.15, wh = 1.1) => {
        const wg = new THREE.Group();
        wg.position.set(wx, wy, wz);
        wg.rotation.y = ry;
        wg.add(new THREE.Mesh(new THREE.BoxGeometry(ww + 0.24, wh + 0.24, 0.14), woodMat));
        const glass = new THREE.Mesh(new THREE.PlaneGeometry(ww, wh), winGlassMat);
        glass.position.z = 0.08;
        wg.add(glass);
        const mv = new THREE.Mesh(new THREE.BoxGeometry(0.08, wh, 0.05), woodMat);
        mv.position.z = 0.09;
        wg.add(mv);
        const mh = new THREE.Mesh(new THREE.BoxGeometry(ww, 0.08, 0.05), woodMat);
        mh.position.z = 0.09;
        wg.add(mh);

        // Wooden shutters flanking window
        for (const sx of [-1, 1]) {
          const shut = new THREE.Mesh(new THREE.BoxGeometry(0.32, wh + 0.04, 0.07), shutterMat);
          shut.position.set(sx * (ww / 2 + 0.26), 0, 0.09);
          wg.add(shut);
        }

        // Lush flower box
        const box = new THREE.Mesh(new THREE.BoxGeometry(ww + 0.14, 0.24, 0.3), woodMat);
        box.position.set(0, -wh / 2 - 0.15, 0.16);
        wg.add(box);
        const foliage = new THREE.Mesh(
          new THREE.BoxGeometry(ww, 0.2, 0.24),
          new THREE.MeshStandardMaterial({ color: 0x4b8f3c, roughness: 0.85 })
        );
        foliage.position.set(0, -wh / 2 + 0.04, 0.16);
        wg.add(foliage);
        const flCols = [0xff6f91, 0xffd166, 0xff8c66];
        for (let k = -1; k <= 1; k++) {
          const fl = new THREE.Mesh(
            new THREE.DodecahedronGeometry(0.11, 0),
            new THREE.MeshStandardMaterial({ color: flCols[k + 1], roughness: 0.6 })
          );
          fl.position.set(k * 0.34, -wh / 2 + 0.18, 0.2);
          wg.add(fl);
        }
        hg.add(wg);
      };

      const wy1 = 2.15;
      addWindow(-w * 0.3, wy1, d / 2 + 0.02, 0, h.style === 'modern' ? 1.55 : 1.08, 1.05);
      addWindow(w * 0.3, wy1, d / 2 + 0.02, 0, h.style === 'modern' ? 1.55 : 1.08, 1.05);
      addWindow(-w * 0.26, wy1, -d / 2 - 0.02, Math.PI, 1.15, 1.05);
      addWindow(w * 0.26, wy1, -d / 2 - 0.02, Math.PI, 1.15, 1.05);
      addWindow(-w / 2 - 0.02, wy1, 0, -Math.PI / 2, 1.25, 1.05);
      addWindow(w / 2 + 0.02, wy1, 0, Math.PI / 2, 1.25, 1.05);

      if (h.style === 'manor') {
        addWindow(-w * 0.3, 5.1, d / 2 + 0.02, 0, 1.1, 1.15);
        addWindow(w * 0.3, 5.1, d / 2 + 0.02, 0, 1.1, 1.15);
        addWindow(0, 5.1, d / 2 + 0.02, 0, 1.1, 1.25);
        addWindow(-w / 2 - 0.02, 5.1, 0, -Math.PI / 2, 1.1, 1.1);
        addWindow(w / 2 + 0.02, 5.1, 0, Math.PI / 2, 1.1, 1.1);
      }

      // Unique charming exterior accents per house!
      if (h.style === 'cottage') {
        // Red & cream striped market awning + fruit crates (like reference art!)
        const marketAwning = new THREE.Mesh(
          new THREE.BoxGeometry(2.6, 0.1, 1.25),
          new THREE.MeshStandardMaterial({ map: this.textures.awning, roughness: 0.78 })
        );
        marketAwning.position.set(-w * 0.3, 2.85, d / 2 + 0.68);
        marketAwning.rotation.x = 0.35;
        marketAwning.castShadow = true;
        hg.add(marketAwning);
        const crate = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.72, 0.65), woodMat);
        crate.position.set(-w * 0.3, 0.36, d / 2 + 0.62);
        crate.castShadow = true;
        hg.add(crate);
        for (let k = 0; k < 5; k++) {
          const fruit = new THREE.Mesh(
            new THREE.SphereGeometry(0.14, 7, 7),
            new THREE.MeshStandardMaterial({ color: k % 2 === 0 ? 0xf25c54 : 0xffb703, roughness: 0.5 })
          );
          fruit.position.set(-w * 0.3 - 0.6 + k * 0.3, 0.82, d / 2 + 0.62);
          hg.add(fruit);
        }
      } else if (h.style === 'fisherman') {
        const buoy = new THREE.Mesh(
          new THREE.TorusGeometry(0.3, 0.09, 8, 16),
          new THREE.MeshStandardMaterial({ color: 0xd94b3b, roughness: 0.55 })
        );
        buoy.position.set(w * 0.32, 1.55, d / 2 + 0.14);
        hg.add(buoy);
      } else if (h.style === 'workshop') {
        const sign = new THREE.Mesh(
          new THREE.BoxGeometry(1.15, 0.55, 0.09),
          new THREE.MeshStandardMaterial({ color: 0x8f6234, roughness: 0.75 })
        );
        sign.position.set(-1.95, 2.45, d / 2 + 0.55);
        hg.add(sign);
      }

      // Blooming potted shrubs flanking entrance
      const potMat = new THREE.MeshStandardMaterial({ color: 0xb86642, roughness: 0.82 });
      const bushMat = new THREE.MeshStandardMaterial({ color: 0x4b8f3c, roughness: 0.82 });
      const bloomMat = new THREE.MeshStandardMaterial({ color: c.accent, roughness: 0.65 });
      for (const sx of [-1.62, 1.62]) {
        const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.2, 0.38, 10), potMat);
        pot.position.set(sx, 0.19, d / 2 + 0.92);
        hg.add(pot);
        const bush = new THREE.Mesh(new THREE.DodecahedronGeometry(0.32, 0), bushMat);
        bush.position.set(sx, 0.56, d / 2 + 0.92);
        hg.add(bush);
        const fl = new THREE.Mesh(new THREE.SphereGeometry(0.12, 7, 7), bloomMat);
        fl.position.set(sx + 0.1, 0.78, d / 2 + 0.98);
        hg.add(fl);
      }

      this.group.add(hg);
      this.houseObjects.set(h.id, {
        group: hg,
        doorPivot,
        doorOpenAngle: 0,
        doorTarget: 0,
        doorTimer: 0,
        windowMat: winGlassMat,
        porchLamp,
        porchGlow,
      });
    }
  }

  _buildWindmill() {
    // Iconic European village windmill from layout.landmarks
    const wm = (this.layout.landmarks || []).find((l) => l.id === 'windmill_main');
    const wg = new THREE.Group();
    wg.position.set(wm ? wm.position[0] : 18.5, 0, wm ? wm.position[2] : -37.0);
    wg.rotation.y = wm ? wm.rotationY : -0.35;

    const stoneMat = new THREE.MeshStandardMaterial({
      map: this.stoneSet.map,
      bumpMap: this.stoneSet.bumpMap,
      bumpScale: 0.1,
      color: 0xd8cec2,
      roughness: 0.86,
    });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0xa64632, roughness: 0.7 });
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x5c3c24, roughness: 0.82 });
    const sailMat = new THREE.MeshStandardMaterial({ color: 0xf7eee0, roughness: 0.88, side: THREE.DoubleSide });

    const tower = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 2.55, 7.6, 12), stoneMat);
    tower.position.y = 3.8;
    tower.castShadow = true;
    wg.add(tower);

    const cap = new THREE.Mesh(new THREE.ConeGeometry(2.1, 2.4, 12), roofMat);
    cap.position.y = 8.6;
    cap.castShadow = true;
    wg.add(cap);

    const hub = new THREE.Group();
    hub.position.set(0, 6.8, 1.95);
    const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.8, 10), woodMat);
    axle.rotation.x = Math.PI / 2;
    hub.add(axle);

    for (let i = 0; i < 4; i++) {
      const blade = new THREE.Group();
      blade.rotation.z = (i * Math.PI) / 2;
      const spar = new THREE.Mesh(new THREE.BoxGeometry(0.16, 4.9, 0.12), woodMat);
      spar.position.y = 2.45;
      blade.add(spar);
      const canvas = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 3.65), sailMat);
      canvas.position.set(0.55, 2.75, 0.08);
      blade.add(canvas);
      hub.add(blade);
    }
    wg.add(hub);
    this.windmillBlades = hub;
    this.group.add(wg);
  }

  /** Glowing golden portal ring drawn on the ground when player stands near a house door */
  _buildDoorRing() {
    const rg = new THREE.Group();
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.72, 0.92, 32),
      new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.95, side: THREE.DoubleSide })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.08;
    rg.add(ring);
    const glow = new THREE.Mesh(
      new THREE.PlaneGeometry(2.6, 2.6),
      new THREE.MeshBasicMaterial({ map: this.textures.glow, transparent: true, opacity: 0.72, depthWrite: false })
    );
    glow.rotation.x = -Math.PI / 2;
    glow.position.y = 0.06;
    rg.add(glow);
    rg.visible = false;
    this.group.add(rg);
    this.doorRing = rg;
  }

  setActiveDoorMarker(houseId) {
    if (!this.doorRing) return;
    if (!houseId) {
      this.doorRing.visible = false;
      return;
    }
    const h = this.layout.houses.find((item) => item.id === houseId);
    if (!h) {
      this.doorRing.visible = false;
      return;
    }
    this.doorRing.position.set(h.doorTrigger[0], 0.02, h.doorTrigger[2]);
    this.doorRing.visible = true;
  }

  _buildBenches() {
    const woodMat = new THREE.MeshStandardMaterial({
      map: this.woodSet.map,
      color: 0x9b6536,
      roughness: 0.76,
    });
    const ironMat = new THREE.MeshStandardMaterial({ color: 0x262b30, metalness: 0.65, roughness: 0.4 });

    for (const b of this.layout.benches) {
      const bg = new THREE.Group();
      bg.position.set(b.position[0], 0, b.position[2]);
      bg.rotation.y = b.rotationY;

      const seat = new THREE.Mesh(new THREE.BoxGeometry(b.width, 0.11, 0.6), woodMat);
      seat.position.set(0, 0.5, 0);
      seat.castShadow = true;
      seat.receiveShadow = true;
      bg.add(seat);

      const back = new THREE.Mesh(new THREE.BoxGeometry(b.width, 0.44, 0.09), woodMat);
      back.position.set(0, 0.84, -0.26);
      back.rotation.x = -0.18;
      back.castShadow = true;
      bg.add(back);

      for (const lx of [-b.width / 2 + 0.25, b.width / 2 - 0.25]) {
        const legF = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.5, 0.5), ironMat);
        legF.position.set(lx, 0.25, 0);
        legF.castShadow = true;
        bg.add(legF);
        const arm = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.09, 0.58), ironMat);
        arm.position.set(lx, 0.7, -0.02);
        bg.add(arm);
      }

      this.group.add(bg);
      this.benchObjects.set(b.id, bg);
    }
  }

  _buildLamps() {
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x232930, metalness: 0.7, roughness: 0.35 });
    for (const l of this.layout.lamps) {
      const lg = new THREE.Group();
      lg.position.set(l.position[0], 0, l.position[2]);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.28, 0.38, 8), poleMat);
      base.position.y = 0.19;
      lg.add(base);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.1, 3.15, 8), poleMat);
      pole.position.y = 1.88;
      pole.castShadow = true;
      lg.add(pole);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.36, 0.3, 6), poleMat);
      cap.position.y = 3.68;
      lg.add(cap);
      const bulbMat = new THREE.MeshStandardMaterial({
        color: 0xfff3ca,
        emissive: 0xffb347,
        emissiveIntensity: 0.15,
        roughness: 0.18,
      });
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 12), bulbMat);
      bulb.position.y = 3.4;
      lg.add(bulb);
      const glow = new THREE.PointLight(0xffb85c, 0, 12.5, 1.8);
      glow.position.y = 3.35;
      lg.add(glow);

      this.group.add(lg);
      this.lampObjects.push({ bulbMat, glow });
    }
  }

  _buildTrees() {
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x614128, roughness: 0.92 });
    const snowMat = new THREE.MeshStandardMaterial({ color: 0xf4f8fc, roughness: 0.85 });

    for (const t of this.layout.trees) {
      const tg = new THREE.Group();
      tg.position.set(t.position[0], 0, t.position[2]);
      tg.scale.setScalar(t.scale);

      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.36, 2.0, 9), trunkMat);
      trunk.position.y = 1.0;
      trunk.castShadow = true;
      tg.add(trunk);

      const crown = new THREE.Group();
      if (t.type === 'pine') {
        const pMat = new THREE.MeshStandardMaterial({ color: 0x2a6642, roughness: 0.86, flatShading: true });
        for (let i = 0; i < 3; i++) {
          const cone = new THREE.Mesh(new THREE.ConeGeometry(1.52 - i * 0.34, 1.72, 9), pMat);
          cone.position.y = 2.05 + i * 0.98;
          cone.castShadow = true;
          crown.add(cone);
          const sc = new THREE.Mesh(new THREE.ConeGeometry(1.36 - i * 0.3, 0.78, 9), snowMat);
          sc.position.y = 2.58 + i * 0.98;
          sc.visible = false;
          crown.add(sc);
          this.snowMeshes.push(sc);
        }
      } else if (t.type === 'cypress') {
        const cMat = new THREE.MeshStandardMaterial({ color: 0x356e40, roughness: 0.86, flatShading: true });
        const spire = new THREE.Mesh(new THREE.ConeGeometry(0.9, 4.0, 8), cMat);
        spire.position.y = 3.1;
        spire.castShadow = true;
        crown.add(spire);
      } else {
        const cols = t.type === 'blossom' ? [0xf5a6c2, 0xffbdd4, 0xeba0b9] : [0x4c9436, 0x62ab40, 0x3e7e2c];
        const puffs = [
          [0, 2.85, 0, 1.42],
          [-0.82, 2.5, 0.48, 0.96],
          [0.78, 2.58, -0.38, 1.02],
          [0.24, 3.45, 0.35, 0.92],
          [-0.45, 3.15, -0.55, 0.85],
        ];
        puffs.forEach(([px, py, pz, r], idx) => {
          const m = new THREE.Mesh(
            new THREE.DodecahedronGeometry(r, 1),
            new THREE.MeshStandardMaterial({ color: cols[idx % cols.length], roughness: 0.82, flatShading: true })
          );
          m.position.set(px, py, pz);
          m.castShadow = true;
          crown.add(m);
        });
        const sCap = new THREE.Mesh(new THREE.SphereGeometry(1.42, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.46), snowMat);
        sCap.position.set(0, 3.05, 0);
        sCap.visible = false;
        crown.add(sCap);
        this.snowMeshes.push(sCap);
      }
      tg.add(crown);
      this.group.add(tg);
      this.treeCrowns.push({ crown, phase: t.position[0] * 0.3 + t.position[2] * 0.2 });
    }
  }

  _buildFlowersAndGrass() {
    const palettes = {
      spring: [0xffd166, 0xff7aa2, 0xffffff, 0xffb703],
      warm: [0xff7043, 0xffca28, 0xef5350, 0xffe0b2],
      lavender: [0xb388eb, 0x80c5ff, 0xf7d6f7, 0xffffff],
    };
    const curbMat = new THREE.MeshStandardMaterial({
      map: this.stoneSet.map,
      bumpMap: this.stoneSet.bumpMap,
      bumpScale: 0.08,
      roughness: 0.88,
    });
    const soilMat = new THREE.MeshStandardMaterial({ color: 0x523925, roughness: 0.95 });
    const flowerGeo = new THREE.DodecahedronGeometry(0.15, 0);

    for (const bed of this.layout.flowerBeds || []) {
      const bg = new THREE.Group();
      bg.position.set(bed.position[0], 0, bed.position[2]);
      const curb = new THREE.Mesh(new THREE.CylinderGeometry(bed.radius, bed.radius + 0.14, 0.34, 22), curbMat);
      curb.position.y = 0.17;
      curb.castShadow = true;
      curb.receiveShadow = true;
      bg.add(curb);
      const soil = new THREE.Mesh(new THREE.CylinderGeometry(bed.radius - 0.16, bed.radius - 0.16, 0.36, 20), soilMat);
      soil.position.y = 0.18;
      bg.add(soil);

      const cols = palettes[bed.palette] || palettes.spring;
      for (let i = 0; i < 18; i++) {
        const a = (i / 18) * Math.PI * 2;
        const dist = (i % 3 === 0 ? 0.25 : i % 3 === 1 ? 0.56 : 0.78) * bed.radius;
        const leaf = new THREE.Mesh(
          new THREE.DodecahedronGeometry(0.24, 0),
          new THREE.MeshStandardMaterial({ color: 0x458c38, roughness: 0.84 })
        );
        leaf.position.set(Math.cos(a) * dist, 0.38, Math.sin(a) * dist);
        bg.add(leaf);
        const blossom = new THREE.Mesh(
          flowerGeo,
          new THREE.MeshStandardMaterial({ color: cols[i % cols.length], roughness: 0.55 })
        );
        blossom.position.set(Math.cos(a) * dist, 0.58, Math.sin(a) * dist);
        bg.add(blossom);
      }
      this.group.add(bg);
    }

    // Dense instanced grass blades & wildflower dots across the sunlit meadow
    const tuftGeo = new THREE.ConeGeometry(0.11, 0.42, 4);
    const tuftMat = new THREE.MeshStandardMaterial({ color: 0x5aa33c, roughness: 0.9 });
    const count = 480;
    const inst = new THREE.InstancedMesh(tuftGeo, tuftMat, count);
    const wildGeo = new THREE.SphereGeometry(0.08, 5, 5);
    const wildMat = new THREE.MeshBasicMaterial({ color: 0xfff5c0 });
    const wildInst = new THREE.InstancedMesh(wildGeo, wildMat, 140);
    const dummy = new THREE.Object3D();
    let placed = 0;
    let wPlaced = 0;
    for (let i = 0; i < 1100 && placed < count; i++) {
      const a = i * 2.39996;
      const r = 9.8 + ((i * 19.7) % 21.8);
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (Math.abs(z - 12.5) < 4.5 && x > -25 && x < 25) continue;
      dummy.position.set(x, 0.18, z);
      dummy.rotation.y = a;
      const s = 0.72 + (i % 4) * 0.22;
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      inst.setMatrixAt(placed++, dummy.matrix);

      if (i % 4 === 0 && wPlaced < 140) {
        dummy.position.set(x + 0.15, 0.24, z - 0.1);
        dummy.scale.setScalar(0.85 + (i % 3) * 0.25);
        dummy.updateMatrix();
        wildInst.setMatrixAt(wPlaced++, dummy.matrix);
      }
    }
    inst.count = placed;
    inst.instanceMatrix.needsUpdate = true;
    wildInst.count = wPlaced;
    wildInst.instanceMatrix.needsUpdate = true;
    this.group.add(inst, wildInst);
  }

  _buildDecorProps() {
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x7c502b, roughness: 0.85 });
    const stoneMat = new THREE.MeshStandardMaterial({
      map: this.stoneSet.map,
      bumpMap: this.stoneSet.bumpMap,
      bumpScale: 0.08,
      roughness: 0.88,
    });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0xb85438, roughness: 0.72 });

    for (const d of this.layout.decorProps || []) {
      const g = new THREE.Group();
      g.position.set(d.position[0], 0, d.position[2]);
      if (d.type === 'barrel') {
        const b = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.31, 0.82, 12), woodMat);
        b.position.y = 0.41;
        b.castShadow = true;
        g.add(b);
      } else if (d.type === 'crate') {
        const c = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.8, 0.88), woodMat);
        c.position.y = 0.4;
        c.castShadow = true;
        g.add(c);
      } else if (d.type === 'signpost') {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 2.35, 8), woodMat);
        post.position.y = 1.175;
        post.castShadow = true;
        g.add(post);
        const s1 = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.3, 0.08), woodMat);
        s1.position.set(0.38, 1.95, 0);
        s1.rotation.y = 0.25;
        g.add(s1);
        const s2 = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.28, 0.08), woodMat);
        s2.position.set(-0.32, 1.54, 0);
        s2.rotation.y = -0.35;
        g.add(s2);
      } else if (d.type === 'well') {
        const base = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.96, 0.9, 16), stoneMat);
        base.position.y = 0.45;
        base.castShadow = true;
        g.add(base);
        for (const sx of [-0.74, 0.74]) {
          const p = new THREE.Mesh(new THREE.BoxGeometry(0.15, 1.55, 0.15), woodMat);
          p.position.set(sx, 1.48, 0);
          g.add(p);
        }
        const roof = new THREE.Mesh(new THREE.ConeGeometry(1.32, 0.88, 4), roofMat);
        roof.rotation.y = Math.PI / 4;
        roof.position.y = 2.52;
        roof.castShadow = true;
        g.add(roof);
      } else if (d.type === 'lookout_arch') {
        const arch = new THREE.Mesh(
          new THREE.TorusGeometry(1.75, 0.14, 8, 22, Math.PI),
          new THREE.MeshStandardMaterial({ color: 0xf4ece1, roughness: 0.68 })
        );
        arch.position.y = 1.75;
        arch.castShadow = true;
        g.add(arch);
        for (const sx of [-1.75, 1.75]) {
          const col = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.15, 1.8, 8), woodMat);
          col.position.set(sx, 0.9, 0);
          g.add(col);
        }
      }
      this.group.add(g);
    }

    // Charming wooden flower cart from layout.landmarks
    const fc = (this.layout.landmarks || []).find((l) => l.id === 'flower_cart_01');
    const cart = new THREE.Group();
    cart.position.set(fc ? fc.position[0] : 8.4, 0, fc ? fc.position[2] : -6.2);
    cart.rotation.y = fc ? fc.rotationY : -0.65;
    const bed = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.48, 1.05), woodMat);
    bed.position.y = 0.68;
    bed.castShadow = true;
    cart.add(bed);
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x4f321c, roughness: 0.85 });
    for (const wz of [-0.58, 0.58]) {
      const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.07, 6, 12), wheelMat);
      wheel.position.set(0, 0.42, wz);
      cart.add(wheel);
    }
    const cols = [0xff6b9d, 0xffd166, 0x89c2ff, 0xef5350];
    for (let i = 0; i < 8; i++) {
      const fl = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.22, 0),
        new THREE.MeshStandardMaterial({ color: cols[i % cols.length], roughness: 0.6 })
      );
      fl.position.set(-0.62 + (i % 4) * 0.42, 1.05, i < 4 ? -0.22 : 0.22);
      cart.add(fl);
    }
    this.group.add(cart);
  }

  /** Cute snowman that appears automatically in SNOW weather! */
  _buildSnowman() {
    const sm = new THREE.Group();
    sm.position.set(-7.5, 0, -14.2);
    const white = new THREE.MeshStandardMaterial({ color: 0xf6f9fc, roughness: 0.85 });
    const b1 = new THREE.Mesh(new THREE.SphereGeometry(0.68, 14, 12), white);
    b1.position.y = 0.58;
    b1.castShadow = true;
    sm.add(b1);
    const b2 = new THREE.Mesh(new THREE.SphereGeometry(0.48, 14, 12), white);
    b2.position.y = 1.42;
    sm.add(b2);
    const b3 = new THREE.Mesh(new THREE.SphereGeometry(0.34, 14, 12), white);
    b3.position.y = 2.08;
    sm.add(b3);
    const nose = new THREE.Mesh(
      new THREE.ConeGeometry(0.07, 0.34, 6),
      new THREE.MeshStandardMaterial({ color: 0xf27d32, roughness: 0.6 })
    );
    nose.rotation.x = Math.PI / 2;
    nose.position.set(0, 2.08, 0.42);
    sm.add(nose);
    const hat = new THREE.Mesh(
      new THREE.CylinderGeometry(0.26, 0.28, 0.46, 10),
      new THREE.MeshStandardMaterial({ color: 0x262930, roughness: 0.8 })
    );
    hat.position.y = 2.52;
    sm.add(hat);
    const scarf = new THREE.Mesh(
      new THREE.TorusGeometry(0.32, 0.08, 6, 14),
      new THREE.MeshStandardMaterial({ color: 0xd94848, roughness: 0.85 })
    );
    scarf.rotation.x = Math.PI / 2;
    scarf.position.y = 1.78;
    sm.add(scarf);
    sm.visible = false;
    this.group.add(sm);
    this.snowMeshes.push(sm);
  }

  /** Reflective rain puddles on the cobblestone plaza during RAIN weather */
  _buildRainPuddles() {
    const pMat = new THREE.MeshStandardMaterial({
      color: 0x7cb8db,
      roughness: 0.04,
      metalness: 0.88,
      transparent: true,
      opacity: 0.58,
    });
    const spots = [
      [-3.5, 2.2, 1.4],
      [3.8, -1.8, 1.65],
      [1.2, 4.8, 1.15],
      [-5.6, -2.2, 1.25],
      [6.2, 3.6, 1.3],
    ];
    for (const [x, z, r] of spots) {
      const p = new THREE.Mesh(new THREE.CircleGeometry(r, 18), pMat);
      p.rotation.x = -Math.PI / 2;
      p.scale.set(1.25, 0.82, 1);
      p.position.set(x, 0.092, z);
      p.visible = false;
      this.group.add(p);
      this.rainPuddles.push(p);
    }
  }

  /** Interactive resource nodes: chopping stumps, stone ore boulders, fishing floats */
  _buildResourceNodes() {
    const barkMat = new THREE.MeshStandardMaterial({ color: 0x6b4728, roughness: 0.9 });
    const cutMat = new THREE.MeshStandardMaterial({ color: 0xd9b37c, roughness: 0.8 });
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x7b8088, roughness: 0.85, flatShading: true });
    const oreMat = new THREE.MeshStandardMaterial({ color: 0x57b5a5, emissive: 0x1e5c52, emissiveIntensity: 0.45, roughness: 0.35 });

    for (const n of this.layout.resourceNodes || []) {
      const g = new THREE.Group();
      g.position.set(n.position[0], 0, n.position[2]);
      if (n.kind === 'wood') {
        const stump = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.46, 0.45, 9), barkMat);
        stump.position.y = 0.225;
        stump.castShadow = true;
        g.add(stump);
        const top = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.04, 9), cutMat);
        top.position.y = 0.46;
        g.add(top);
        for (let i = 0; i < 3; i++) {
          const log = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.85, 7), barkMat);
          log.rotation.z = Math.PI / 2;
          log.position.set(0.55, 0.14 + (i === 2 ? 0.18 : 0), i === 1 ? 0.24 : i === 0 ? -0.1 : 0.07);
          g.add(log);
        }
      } else if (n.kind === 'stone') {
        const boulder = new THREE.Mesh(new THREE.DodecahedronGeometry(0.65, 0), rockMat);
        boulder.position.y = 0.38;
        boulder.scale.set(1.2, 0.85, 1.0);
        boulder.castShadow = true;
        g.add(boulder);
        const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 0), oreMat);
        crystal.position.set(0.22, 0.72, 0.15);
        crystal.rotation.set(0.4, 0.2, 0.3);
        g.add(crystal);
      } else if (n.kind === 'fish') {
        const bobber = new THREE.Mesh(
          new THREE.SphereGeometry(0.12, 8, 8),
          new THREE.MeshBasicMaterial({ color: 0xe94d4d })
        );
        bobber.position.y = 0.12;
        g.add(bobber);
      }
      this.group.add(g);
    }
  }

  _buildWeatherParticles() {
    const count = 420;
    const positions = new Float32Array(count * 3);
    const velocities = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 68;
      positions[i * 3 + 1] = Math.random() * 24;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 68;
      velocities[i] = 0.6 + Math.random() * 0.95;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xffffff,
      size: 0.25,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    this.weatherParticles = {
      points: new THREE.Points(geo, mat),
      velocities,
    };
    this.scene.add(this.weatherParticles.points);
  }

  setWeather(mode) {
    const cfg = WEATHER_CONFIG[mode] || WEATHER_CONFIG.DAY;
    this.weatherMode = mode in WEATHER_CONFIG ? mode : 'DAY';

    this.skyMat.uniforms.topColor.value.setHex(cfg.skyTop);
    this.skyMat.uniforms.midColor.value.setHex(cfg.skyMid);
    this.skyMat.uniforms.bottomColor.value.setHex(cfg.skyBottom);
    this.scene.fog.color.setHex(cfg.fog);
    this.scene.fog.near = cfg.fogNear;
    this.scene.fog.far = cfg.fogFar;

    this.sunLight.color.setHex(cfg.sunColor);
    this.sunLight.intensity = cfg.sunIntensity;
    this.sunLight.position.set(...cfg.sunPos);
    this.hemiLight.color.setHex(cfg.hemiSky);
    this.hemiLight.groundColor.setHex(cfg.hemiGround);
    this.hemiLight.intensity = cfg.hemiIntensity;
    this.rimLight.color.setHex(cfg.rimColor);
    this.rimLight.intensity = cfg.rimIntensity;
    if (this.cloudMat) this.cloudMat.color.setHex(cfg.cloudTint);

    for (const lamp of this.lampObjects) {
      lamp.bulbMat.emissiveIntensity = cfg.lampsOn ? 1.85 : 0.12;
      lamp.glow.intensity = cfg.lampsOn ? 1.95 : 0;
    }
    for (const h of this.houseObjects.values()) {
      h.windowMat.emissiveIntensity = cfg.windowGlow;
      h.porchLamp.material.emissiveIntensity = cfg.lampsOn ? 1.9 : 0.35;
      h.porchGlow.intensity = cfg.lampsOn ? 1.85 : 0.55;
    }
    for (const s of this.snowMeshes) s.visible = cfg.snowVisible;
    for (const p of this.rainPuddles) p.visible = this.weatherMode === 'RAIN';

    if (this.cobbleMat) {
      this.cobbleMat.roughness = 0.8 - cfg.wetSheen * 0.68;
      this.cobbleMat.metalness = cfg.wetSheen * 0.45;
    }
    if (this.pathMat) {
      this.pathMat.roughness = 0.82 - cfg.wetSheen * 0.62;
    }
    if (this.waterMat) {
      this.waterMat.color.setHex(cfg.iceTint ? 0xb5e2f2 : 0x35b6d6);
      this.waterMat.roughness = cfg.iceTint ? 0.06 : 0.09;
      this.waterMat.opacity = cfg.iceTint ? 0.92 : 0.84;
    }
    if (this.fountainLight) {
      this.fountainLight.intensity = cfg.lampsOn ? 1.9 : 0.7;
    }

    if (this.weatherParticles) {
      const pMat = this.weatherParticles.points.material;
      if (this.weatherMode === 'RAIN') {
        pMat.color.setHex(0xcbe8ff);
        pMat.size = 0.24;
        pMat.opacity = 0.78;
      } else if (this.weatherMode === 'SNOW') {
        pMat.color.setHex(0xffffff);
        pMat.size = 0.36;
        pMat.opacity = 0.92;
      } else if (this.weatherMode === 'SUNSET') {
        pMat.color.setHex(0xffb454);
        pMat.size = 0.3;
        pMat.opacity = 0.78;
      } else {
        pMat.color.setHex(0xfff5b5);
        pMat.size = 0.25;
        pMat.opacity = 0.6;
      }
    }
    for (const rip of this.waterRipples) rip.mesh.visible = this.weatherMode === 'RAIN';
  }

  triggerDoor(houseId, open = true, autoCloseSec = 2.6) {
    const h = this.houseObjects.get(houseId);
    if (!h) return;
    h.doorTarget = open ? -1.45 : 0;
    h.doorTimer = open ? autoCloseSec : 0;
  }

  update(dt) {
    this.elapsed += dt;
    const t = this.elapsed;

    // Animated water & bump ripple scrolling
    if (this.waterSet.map) {
      const spd = this.weatherMode === 'SNOW' ? 0.02 : 0.16;
      this.waterSet.map.offset.y -= dt * spd;
      this.waterSet.map.offset.x = Math.sin(t * 0.4) * 0.03;
      this.waterSet.bumpMap.offset.y -= dt * spd * 1.25;
    }
    if (this.waterfallTex) {
      this.waterfallTex.offset.y += dt * (this.weatherMode === 'SNOW' ? 0.12 : 0.95);
    }

    // Spinning windmill sails
    if (this.windmillBlades) {
      this.windmillBlades.rotation.z -= dt * (this.weatherMode === 'RAIN' ? 0.75 : 0.38);
    }

    // Gently drifting sea of clouds
    for (const c of this.cloudSprites) {
      const a = c.baseAngle + t * c.speed;
      c.sp.position.x = Math.cos(a) * c.dist;
      c.sp.position.z = Math.sin(a) * c.dist;
      c.sp.position.y = c.y + Math.sin(t * 0.35 + c.baseAngle) * 0.4;
    }

    // Waterfall mist billowing
    for (const m of this.mistPuffs) {
      const p = (t * 0.45 + m.phase) % 1;
      m.mesh.position.y = m.baseY + p * 3.2;
      m.mesh.material.opacity = (1 - p) * 0.68;
      const s = 4.6 + p * 3.4;
      m.mesh.scale.set(s, s * 0.68, 1);
    }

    // Pulsing golden door ring marker
    if (this.doorRing && this.doorRing.visible) {
      const s = 0.96 + Math.sin(t * 5.0) * 0.1;
      this.doorRing.scale.set(s, 1, s);
    }

    // House doors smooth animation
    for (const h of this.houseObjects.values()) {
      if (h.doorTimer > 0) {
        h.doorTimer -= dt;
        if (h.doorTimer <= 0) h.doorTarget = 0;
      }
      h.doorOpenAngle += (h.doorTarget - h.doorOpenAngle) * Math.min(1, dt * 6.5);
      h.doorPivot.rotation.y = h.doorOpenAngle;
    }

    // Fountain water arcs
    for (const j of this.fountainJets) {
      const p = (t * 0.95 + j.phase) % 1;
      const startY = j.tier === 1 ? 2.1 : 3.05;
      const rad = j.tier === 1 ? 0.68 + p * 1.48 : 0.1 + p * 1.0;
      const y = startY + Math.sin(p * Math.PI) * (j.tier === 1 ? 0.78 : 0.6) - p * p * 1.5;
      j.mesh.position.set(Math.cos(j.angle) * rad, Math.max(0.58, y), Math.sin(j.angle) * rad);
    }

    // Ducks gently circling
    for (const d of this.ducks) {
      const a = t * d.speed + d.phase;
      const nx = d.cx + Math.cos(a) * d.rx;
      const nz = d.cz + Math.sin(a) * d.rz;
      const dx = -Math.sin(a) * d.rx;
      const dz = Math.cos(a) * d.rz;
      d.group.position.set(nx, Math.sin(t * 2.5 + d.phase) * 0.025, nz);
      d.group.rotation.y = Math.atan2(dx, dz);
    }

    // Koi fish swimming
    for (const f of this.fishes) {
      const a = -t * f.speed + f.phase;
      const nx = f.cx + Math.cos(a) * f.rx;
      const nz = f.cz + Math.sin(a) * f.rz;
      const dx = Math.sin(a) * f.rx;
      const dz = -Math.cos(a) * f.rz;
      f.group.position.set(nx, 0.052, nz);
      f.group.rotation.y = Math.atan2(dx, dz);
    }

    // Bobbing rowboat
    if (this.boatMesh) {
      this.boatMesh.rotation.z = Math.sin(t * 1.4) * 0.045;
      this.boatMesh.position.y = 0.095 + Math.sin(t * 1.9) * 0.028;
    }

    // Gentle tree sway
    for (const tc of this.treeCrowns) {
      tc.crown.rotation.z = Math.sin(t * 0.9 + tc.phase) * (this.weatherMode === 'RAIN' ? 0.045 : 0.018);
    }

    // Chimney smoke
    for (const sp of this.smokePuffs) {
      const p = (t * 0.28 + sp.phase) % 1;
      sp.mesh.position.set(
        sp.baseX + Math.sin(t + sp.phase * 6) * 0.28 + p * 1.0,
        sp.baseY + p * 3.8,
        sp.baseZ + Math.cos(t * 0.8 + sp.phase * 4) * 0.22
      );
      const s = 0.62 + p * 1.8;
      sp.mesh.scale.setScalar(s);
      sp.mesh.material.opacity = (1 - p) * 0.44;
    }

    // Rain ripples
    if (this.weatherMode === 'RAIN') {
      for (const rip of this.waterRipples) {
        const p = (t * 0.95 + rip.phase) % 1;
        const s = 0.6 + p * 3.4;
        rip.mesh.scale.set(s, s, 1);
        rip.mesh.material.opacity = (1 - p) * 0.7;
      }
    }

    // Weather particles
    if (this.weatherParticles) {
      const arr = this.weatherParticles.points.geometry.attributes.position.array;
      const vels = this.weatherParticles.velocities;
      const count = vels.length;
      for (let i = 0; i < count; i++) {
        const idx = i * 3;
        if (this.weatherMode === 'RAIN') {
          arr[idx + 1] -= dt * 24 * vels[i];
          arr[idx] -= dt * 2.8;
          if (arr[idx + 1] < 0) {
            arr[idx + 1] = 24;
            arr[idx] = (Math.random() - 0.5) * 68;
            arr[idx + 2] = (Math.random() - 0.5) * 68;
          }
        } else if (this.weatherMode === 'SNOW') {
          arr[idx + 1] -= dt * 3.2 * vels[i];
          arr[idx] += Math.sin(t + i) * dt * 0.85;
          if (arr[idx + 1] < 0) {
            arr[idx + 1] = 22;
            arr[idx] = (Math.random() - 0.5) * 64;
            arr[idx + 2] = (Math.random() - 0.5) * 64;
          }
        } else if (this.weatherMode === 'SUNSET') {
          arr[idx + 1] -= dt * 1.45 * vels[i];
          arr[idx] += Math.cos(t * 0.9 + i) * dt * 1.1;
          if (arr[idx + 1] < 0) {
            arr[idx + 1] = 16;
            arr[idx] = (Math.random() - 0.5) * 58;
            arr[idx + 2] = (Math.random() - 0.5) * 58;
          }
        } else {
          arr[idx + 1] += Math.sin(t * 1.2 + i) * dt * 0.55;
          arr[idx] += Math.cos(t * 0.7 + i * 0.3) * dt * 0.6;
          if (arr[idx + 1] > 10) arr[idx + 1] = 1.5;
          if (arr[idx + 1] < 0.8) arr[idx + 1] = 6.5;
        }
      }
      this.weatherParticles.points.geometry.attributes.position.needsUpdate = true;
    }
  }
}
