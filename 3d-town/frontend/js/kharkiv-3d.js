/**
 * Kharkiv 3D World Sync Layer:
 * Brings every Kharkiv 2D map feature into the 3D scene with lightweight geometry & distance culling:
 *  1. 3D Rivers (Nemyshlia & Udy) with sandy banks and animated water surface
 *  2. All 30/30 Metro stations in 3D (adds 3D entrance pavilions + glowing "M" pylons for all 18 non-sim3d stations)
 *  3. Animated 3D Kharkiv surface transit: black-red Karsan & emerald-green buses, emerald-green PTS-12 trolleybuses with poles, and yellow/green marshrutkas
 *  4. 3D Railways (ballast, twin rails, instanced sleepers), 3 railway station platforms & 2 animated electric trains
 *  5. 3D Ring Road (Окружна дорога) perimeter ribbon, 8 highway portal signs (М-03 / М-27 / Е-40 / Е-105) & district steles
 */
import * as THREE from 'three';
import { terrainHeight } from './lib/shared.js';
import { KHARKIV_TRANSIT } from './ui/kharkiv-transit.js';
import {
  KHARKIV_EXTRA_RIVERS,
  KHARKIV_RAILWAYS,
  KHARKIV_RAIL_STATIONS,
  KHARKIV_HIGHWAYS,
  KHARKIV_MAP_LABELS,
  KHARKIV_RETAIL_SPOTS,
} from './ui/citymap-kharkiv.js';

const MAX_BUSES = 14;
const MAX_TROLLEYS = 6;
const MAX_MARSHRUTKAS = 6;
const TRAIN_CULL_SQ = 380 * 380;

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

function worldBounds(world) {
  let minX = -318, maxX = 1202, minZ = -618, maxZ = 618;
  const edge = world?.edge;
  if (Array.isArray(edge) && edge.length >= 3) {
    minX = Infinity; maxX = -Infinity; minZ = Infinity; maxZ = -Infinity;
    for (const [x, z] of edge) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
  }
  return { minX, maxX, minZ, maxZ };
}

/** Subdivides a 2D polyline so every segment is at most `maxStep` meters long. */
function subdividePath(pts, maxStep = 16) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, z0] = pts[i], [x1, z1] = pts[i + 1];
    const dist = Math.hypot(x1 - x0, z1 - z0);
    const steps = Math.max(1, Math.ceil(dist / maxStep));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      out.push([x0 + (x1 - x0) * t, z0 + (z1 - z0) * t]);
    }
  }
  if (pts.length) out.push(pts[pts.length - 1]);
  return out;
}

/** Builds a terrain-hugging flat ribbon BufferGeometry along a 2D polyline. */
function buildRibbonGeo(pts, width, yOffset, world, lateralOffset = 0) {
  const sub = subdividePath(pts, 14);
  if (sub.length < 2) return null;
  const half = width * 0.5;
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  let accLen = 0;

  for (let i = 0; i < sub.length; i++) {
    const [x, z] = sub[i];
    const prev = sub[Math.max(0, i - 1)];
    const next = sub[Math.min(sub.length - 1, i + 1)];
    let dx = next[0] - prev[0], dz = next[1] - prev[1];
    const len = Math.hypot(dx, dz) || 1;
    dx /= len; dz /= len;
    const nx = -dz, nz = dx; // perpendicular in XZ
    if (i > 0) accLen += Math.hypot(x - sub[i - 1][0], z - sub[i - 1][1]);

    const cx = x + nx * lateralOffset;
    const cz = z + nz * lateralOffset;
    const lx = cx - nx * half, lz = cz - nz * half;
    const rx = cx + nx * half, rz = cz + nz * half;
    const ly = terrainHeight(world, lx, lz) + yOffset;
    const ry = terrainHeight(world, rx, rz) + yOffset;
    const cy = terrainHeight(world, cx, cz) + yOffset;
    const yL = Math.max(ly, cy - 0.15);
    const yR = Math.max(ry, cy - 0.15);

    positions.push(lx, yL, lz, rx, yR, rz);
    normals.push(0, 1, 0, 0, 1, 0);
    uvs.push(0, accLen * 0.08, 1, accLen * 0.08);
    if (i > 0) {
      const base = (i - 1) * 2;
      indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

/** Precomputes cumulative distances along a 2D polyline for smooth vehicle motion. */
function makeTrack(pts) {
  const clean = [];
  for (const p of pts || []) {
    if (!Array.isArray(p) || p.length < 2) continue;
    const x = Number(p[0]), z = Number(p[1]);
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
    if (clean.length && Math.hypot(x - clean[clean.length - 1][0], z - clean[clean.length - 1][1]) < 0.5) continue;
    clean.push([x, z]);
  }
  if (clean.length < 2) return null;
  const cum = [0];
  let total = 0;
  for (let i = 1; i < clean.length; i++) {
    total += Math.hypot(clean[i][0] - clean[i - 1][0], clean[i][1] - clean[i - 1][1]);
    cum.push(total);
  }
  if (total < 10) return null;
  return { pts: clean, cum, total };
}

/** Samples position & yaw along a track at distance `d` (0..total). */
function sampleTrack(track, d, forward = true) {
  const dist = clamp(d, 0, track.total);
  const { pts, cum } = track;
  let lo = 0, hi = cum.length - 2;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid + 1] < dist) lo = mid + 1; else hi = mid;
  }
  const segLen = (cum[lo + 1] - cum[lo]) || 1;
  const t = (dist - cum[lo]) / segLen;
  const x0 = pts[lo][0], z0 = pts[lo][1];
  const x1 = pts[lo + 1][0], z1 = pts[lo + 1][1];
  const dx = forward ? (x1 - x0) : (x0 - x1);
  const dz = forward ? (z1 - z0) : (z0 - z1);
  return {
    x: x0 + (x1 - x0) * t,
    z: z0 + (z1 - z0) * t,
    yaw: Math.atan2(dx, dz),
    dx: dx / (Math.hypot(dx, dz) || 1),
    dz: dz / (Math.hypot(dx, dz) || 1),
  };
}

/** Creates a crisp CanvasTexture for signs, pylons, and vehicle route boards. */
function makeSignTexture(w, h, drawFn) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const g = cv.getContext('2d');
  drawFn(g, w, h);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 2;
  return tex;
}

export class Kharkiv3D {
  constructor(ctx) {
    this.ctx = ctx;
    this.world = ctx?.world;
    this.group = new THREE.Group();
    this.group.name = 'kharkiv3d';
    this._disposables = [];
    this._waterMats = [];
    this._trains = [];
    this._vehicles = [];
    this._retailMeshes = [];
    this._t = 0;
    this._cullSq = ctx?.quality === 'low' ? 150 * 150 : 250 * 250;
    this._retailCullSq = ctx?.quality === 'low' ? 180 * 180 : 320 * 320;

    // Activate only in the Kharkiv city world
    const isKharkiv = Boolean(
      (this.world?.transit || []).some((r) => r.id === 'metro')
      || (this.world?.pois || []).some((p) => p.id === 'poi_derzhprom' || p.id === 'poi_m_konst')
    );
    if (!isKharkiv) return;

    this._bounds = worldBounds(this.world);
    this._shared = this._makeSharedResources();

    this._buildExtraRivers();
    this._buildRailwaysAndStations();
    this._buildRingRoadAndHighways();
    this._buildMetroPavilions();
    this._buildDistrictSteles();
    this._buildRetailNetworks();
    this._buildSurfaceTransit();
  }

  _track(obj) {
    if (obj) this._disposables.push(obj);
    return obj;
  }

  _makeSharedResources() {
    const t = (o) => this._track(o);
    return {
      // Materials
      granite: t(new THREE.MeshStandardMaterial({ color: '#c4bfb4', roughness: 0.85 })),
      darkSteel: t(new THREE.MeshStandardMaterial({ color: '#2b3440', roughness: 0.55, metalness: 0.35 })),
      glass: t(new THREE.MeshStandardMaterial({ color: '#8ac2e8', roughness: 0.15, metalness: 0.25, transparent: true, opacity: 0.62 })),
      stairDark: t(new THREE.MeshStandardMaterial({ color: '#1b2028', roughness: 0.95 })),
      yellowSafety: t(new THREE.MeshStandardMaterial({ color: '#f2c12e', roughness: 0.7 })),
      concrete: t(new THREE.MeshStandardMaterial({ color: '#d5d0c5', roughness: 0.9 })),
      karsanBlack: t(new THREE.MeshStandardMaterial({ color: '#191c22', roughness: 0.35, metalness: 0.25 })),
      karsanRed: t(new THREE.MeshStandardMaterial({ color: '#e0351f', roughness: 0.4, metalness: 0.12 })),
      kharkivGreen: t(new THREE.MeshStandardMaterial({ color: '#26a637', roughness: 0.42, metalness: 0.1 })),
      busWhite: t(new THREE.MeshStandardMaterial({ color: '#f4f6f9', roughness: 0.5 })),
      marshYellow: t(new THREE.MeshStandardMaterial({ color: '#f2b705', roughness: 0.48 })),
      windowDark: t(new THREE.MeshStandardMaterial({ color: '#18222e', roughness: 0.18, metalness: 0.45 })),
      tire: t(new THREE.MeshStandardMaterial({ color: '#1d1f22', roughness: 0.9 })),
      headlight: t(new THREE.MeshStandardMaterial({ color: '#fff4c2', emissive: '#ffdf85', emissiveIntensity: 0.9 })),
      taillight: t(new THREE.MeshStandardMaterial({ color: '#d93829', emissive: '#c4241a', emissiveIntensity: 0.7 })),
      trainBlue: t(new THREE.MeshStandardMaterial({ color: '#1f5ea8', roughness: 0.45, metalness: 0.2 })),
      trainSilver: t(new THREE.MeshStandardMaterial({ color: '#cfd6de', roughness: 0.4, metalness: 0.35 })),
      uaBlue: t(new THREE.MeshStandardMaterial({ color: '#005bbb', roughness: 0.5 })),
      uaYellow: t(new THREE.MeshStandardMaterial({ color: '#ffd500', roughness: 0.5 })),

      // Reusable geometries
      wheelBus: t(new THREE.CylinderGeometry(0.46, 0.46, 0.3, 10).rotateZ(Math.PI / 2)),
      wheelMini: t(new THREE.CylinderGeometry(0.36, 0.36, 0.24, 10).rotateZ(Math.PI / 2)),
      busBody: t(new THREE.BoxGeometry(2.5, 2.35, 9.6)),
      busSkirt: t(new THREE.BoxGeometry(2.54, 0.72, 9.64)),
      busRoof: t(new THREE.BoxGeometry(2.35, 0.28, 9.2)),
      roofAc: t(new THREE.BoxGeometry(1.55, 0.26, 2.3)),
      trolleyPole: t(new THREE.CylinderGeometry(0.032, 0.04, 3.6, 6)),
      busGlass: t(new THREE.BoxGeometry(2.54, 0.98, 8.3)),
      miniBody: t(new THREE.BoxGeometry(2.05, 1.95, 6.1)),
      miniRoof: t(new THREE.BoxGeometry(1.9, 0.22, 5.7)),
      miniGlass: t(new THREE.BoxGeometry(2.09, 0.78, 4.9)),
      lampBox: t(new THREE.BoxGeometry(0.32, 0.18, 0.08)),
    };
  }

  // ── 1. 3D RIVERS: Nemyshlia & Udy ──────────────────────────────────────────
  _buildExtraRivers() {
    const bankMat = this._track(new THREE.MeshStandardMaterial({ color: '#b4a889', roughness: 0.95 }));
    const waterMat = this._track(new THREE.MeshStandardMaterial({
      color: '#3486c2',
      emissive: '#0e3554',
      emissiveIntensity: 0.22,
      roughness: 0.22,
      metalness: 0.18,
      transparent: true,
      opacity: 0.92,
    }));
    this._waterMats.push(waterMat);

    for (const rv of KHARKIV_EXTRA_RIVERS) {
      const clamped = rv.pts.map(([x, z]) => [
        clamp(x, this._bounds.minX + 1, this._bounds.maxX - 1),
        clamp(z, this._bounds.minZ + 1, this._bounds.maxZ - 1),
      ]);
      const bankGeo = buildRibbonGeo(clamped, rv.width + 3.0, 0.06, this.world);
      const waterGeo = buildRibbonGeo(clamped, rv.width, 0.15, this.world);
      if (bankGeo) {
        this._track(bankGeo);
        const m = new THREE.Mesh(bankGeo, bankMat);
        m.receiveShadow = true;
        this.group.add(m);
      }
      if (waterGeo) {
        this._track(waterGeo);
        const m = new THREE.Mesh(waterGeo, waterMat);
        m.receiveShadow = true;
        this.group.add(m);
      }
    }
  }

  // ── 2. 3D RAILWAYS, STATIONS & 2 ANIMATED COMMUTER TRAINS ──────────────────
  _buildRailwaysAndStations() {
    const ballastMat = this._track(new THREE.MeshStandardMaterial({ color: '#6b655c', roughness: 0.96 }));
    const railMat = this._track(new THREE.MeshStandardMaterial({ color: '#8a94a0', roughness: 0.35, metalness: 0.65 }));
    const sleeperMat = this._track(new THREE.MeshStandardMaterial({ color: '#4c3e32', roughness: 0.92 }));
    const sleeperMatrices = [];
    const dummy = new THREE.Object3D();

    const tracks = [];
    for (const line of KHARKIV_RAILWAYS) {
      const clamped = line.map(([x, z]) => [
        clamp(x, this._bounds.minX + 2, this._bounds.maxX - 2),
        clamp(z, this._bounds.minZ + 2, this._bounds.maxZ - 2),
      ]);
      const ballastGeo = buildRibbonGeo(clamped, 4.4, 0.08, this.world);
      const railL = buildRibbonGeo(clamped, 0.18, 0.22, this.world, -0.76);
      const railR = buildRibbonGeo(clamped, 0.18, 0.22, this.world, 0.76);
      for (const [geo, mat] of [[ballastGeo, ballastMat], [railL, railMat], [railR, railMat]]) {
        if (!geo) continue;
        this._track(geo);
        const m = new THREE.Mesh(geo, mat);
        m.receiveShadow = true;
        this.group.add(m);
      }

      const tr = makeTrack(clamped);
      if (tr) {
        tracks.push(tr);
        for (let d = 1.5; d < tr.total - 1.5; d += 2.6) {
          const s = sampleTrack(tr, d, true);
          const y = terrainHeight(this.world, s.x, s.z);
          dummy.position.set(s.x, y + 0.15, s.z);
          dummy.rotation.set(0, s.yaw, 0);
          dummy.updateMatrix();
          sleeperMatrices.push(dummy.matrix.clone());
        }
      }
    }

    if (sleeperMatrices.length) {
      const sleeperGeo = this._track(new THREE.BoxGeometry(2.3, 0.11, 0.34));
      const inst = new THREE.InstancedMesh(sleeperGeo, sleeperMat, sleeperMatrices.length);
      for (let i = 0; i < sleeperMatrices.length; i++) inst.setMatrixAt(i, sleeperMatrices[i]);
      inst.instanceMatrix.needsUpdate = true;
      inst.frustumCulled = false;
      this.group.add(inst);
    }

    // 3D platforms + canopies + Ukrainian signs for all 3 railway stations
    for (const rs of KHARKIV_RAIL_STATIONS) {
      const x = clamp(rs.x, this._bounds.minX + 12, this._bounds.maxX - 12);
      const z = clamp(rs.z, this._bounds.minZ + 12, this._bounds.maxZ - 12);
      const y = terrainHeight(this.world, x, z);
      const st = new THREE.Group();
      st.position.set(x, y, z);
      // Orient roughly along the local rail corridor
      st.rotation.y = rs.id === 'rail_pasazhyrskyi' ? 0.18 : -0.22;

      const platGeo = this._track(new THREE.BoxGeometry(5.2, 0.9, 28));
      const plat = new THREE.Mesh(platGeo, this._shared.concrete);
      plat.position.set(4.8, 0.45, 0);
      plat.receiveShadow = true;
      st.add(plat);

      const edgeGeo = this._track(new THREE.BoxGeometry(0.35, 0.92, 28));
      const edge = new THREE.Mesh(edgeGeo, this._shared.yellowSafety);
      edge.position.set(2.4, 0.46, 0);
      st.add(edge);

      const roofGeo = this._track(new THREE.BoxGeometry(4.4, 0.25, 22));
      const roof = new THREE.Mesh(roofGeo, this._shared.darkSteel);
      roof.position.set(5.1, 4.1, 0);
      st.add(roof);

      const postGeo = this._track(new THREE.CylinderGeometry(0.14, 0.14, 3.3, 8));
      for (const pz of [-9, -3, 3, 9]) {
        const post = new THREE.Mesh(postGeo, this._shared.darkSteel);
        post.position.set(5.1, 2.45, pz);
        st.add(post);
      }

      const signTex = this._track(makeSignTexture(512, 112, (g, W, H) => {
        g.fillStyle = '#1b3d6e';
        g.fillRect(0, 0, W, H);
        g.fillStyle = '#ffd500';
        g.fillRect(0, H - 10, W, 10);
        g.strokeStyle = '#ffffff';
        g.lineWidth = 4;
        g.strokeRect(4, 4, W - 8, H - 8);
        g.fillStyle = '#ffffff';
        g.font = 'bold 34px system-ui, sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(`ЗД · ${rs.name[0]}`, W / 2, H / 2 - 4);
      }));
      const signMat = this._track(new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.45 }));
      const signGeo = this._track(new THREE.BoxGeometry(0.18, 1.05, 5.2));
      const sign = new THREE.Mesh(signGeo, signMat);
      sign.position.set(2.95, 3.9, 0);
      st.add(sign);

      this.group.add(st);
    }

    // 2 Animated 3D Suburban Commuter Trains (Електрички) on main corridors
    const trainSpecs = [
      { track: tracks[0], speed: 15.5, phase: 0.25 }, // Sortyrovka <-> Kharkiv-Pasazhyrskyi <-> Merefa
      { track: tracks[2], speed: 14.0, phase: 0.55 }, // Osnova <-> Levada <-> Balashivskyi <-> Loseve
    ];
    for (const spec of trainSpecs) {
      if (!spec.track) continue;
      const cars = [];
      for (let c = 0; c < 3; c++) {
        const car = this._makeTrainCar(c === 0 || c === 2);
        this.group.add(car);
        cars.push(car);
      }
      this._trains.push({
        track: spec.track,
        cars,
        dist: spec.track.total * spec.phase,
        dir: 1,
        speed: spec.speed,
        spacing: 14.8,
      });
    }
  }

  _makeTrainCar(isHead) {
    const g = new THREE.Group();
    const bodyGeo = this._track(new THREE.BoxGeometry(3.0, 2.8, 13.6));
    const body = new THREE.Mesh(bodyGeo, this._shared.trainSilver);
    body.position.y = 1.95;
    g.add(body);

    const stripeGeo = this._track(new THREE.BoxGeometry(3.06, 0.85, 13.65));
    const stripe = new THREE.Mesh(stripeGeo, this._shared.trainBlue);
    stripe.position.y = 1.2;
    g.add(stripe);

    const bandGeo = this._track(new THREE.BoxGeometry(3.08, 0.22, 13.68));
    const band = new THREE.Mesh(bandGeo, this._shared.uaYellow);
    band.position.y = 1.72;
    g.add(band);

    const winGeo = this._track(new THREE.BoxGeometry(3.05, 0.88, 11.8));
    const win = new THREE.Mesh(winGeo, this._shared.windowDark);
    win.position.y = 2.45;
    g.add(win);

    const bogieGeo = this._track(new THREE.BoxGeometry(2.5, 0.55, 11.6));
    const bogie = new THREE.Mesh(bogieGeo, this._shared.darkSteel);
    bogie.position.y = 0.5;
    g.add(bogie);

    if (isHead) {
      const lamp = new THREE.Mesh(this._shared.lampBox, this._shared.headlight);
      lamp.scale.set(2.4, 1.5, 1);
      lamp.position.set(0, 1.4, 6.82);
      g.add(lamp);
      const lampB = new THREE.Mesh(this._shared.lampBox, this._shared.headlight);
      lampB.scale.set(2.4, 1.5, 1);
      lampB.position.set(0, 1.4, -6.82);
      g.add(lampB);
    }
    return g;
  }

  // ── 3. 3D RING ROAD (ОКРУЖНА ДОРОГА) & 8 HIGHWAY PORTALS ───────────────────
  _buildRingRoadAndHighways() {
    const { minX, maxX, minZ, maxZ } = this._bounds;
    const pad = 6;
    const ringPts = [
      [minX + pad, minZ + pad],
      [maxX - pad, minZ + pad],
      [maxX - pad, maxZ - pad],
      [minX + pad, maxZ - pad],
      [minX + pad, minZ + pad],
    ];
    const asphaltMat = this._track(new THREE.MeshStandardMaterial({ color: '#454a52', roughness: 0.9 }));
    const lineMat = this._track(new THREE.MeshStandardMaterial({ color: '#e8e2d0', roughness: 0.8 }));

    const roadGeo = buildRibbonGeo(ringPts, 9.5, 0.08, this.world);
    const centerGeo = buildRibbonGeo(ringPts, 0.32, 0.12, this.world);
    if (roadGeo) {
      this._track(roadGeo);
      const m = new THREE.Mesh(roadGeo, asphaltMat);
      m.receiveShadow = true;
      this.group.add(m);
    }
    if (centerGeo) {
      this._track(centerGeo);
      this.group.add(new THREE.Mesh(centerGeo, lineMat));
    }

    // 8 Highway overhead gantry portals (clamped inside playable border)
    const poleGeo = this._track(new THREE.CylinderGeometry(0.18, 0.22, 6.4, 8));
    const beamGeo = this._track(new THREE.BoxGeometry(9.2, 0.28, 0.28));
    const boardGeo = this._track(new THREE.BoxGeometry(6.6, 1.65, 0.2));

    for (const hw of KHARKIV_HIGHWAYS) {
      const x = clamp(hw.x, minX + 12, maxX - 12);
      const z = clamp(hw.z, minZ + 12, maxZ - 12);
      const y = terrainHeight(this.world, x, z);
      const g = new THREE.Group();
      g.position.set(x, y, z);
      // Face inward toward city center
      g.rotation.y = Math.atan2(440 - x, 60 - z);

      const pL = new THREE.Mesh(poleGeo, this._shared.darkSteel);
      pL.position.set(-4.4, 3.2, 0);
      const pR = new THREE.Mesh(poleGeo, this._shared.darkSteel);
      pR.position.set(4.4, 3.2, 0);
      const beam = new THREE.Mesh(beamGeo, this._shared.darkSteel);
      beam.position.set(0, 6.2, 0);

      const isE = hw.badge.startsWith('Е');
      const bg = isE ? '#247533' : '#185ba0';
      const tex = this._track(makeSignTexture(512, 128, (ctx2, W, H) => {
        ctx2.fillStyle = bg;
        ctx2.fillRect(0, 0, W, H);
        ctx2.strokeStyle = '#ffffff';
        ctx2.lineWidth = 6;
        ctx2.strokeRect(5, 5, W - 10, H - 10);
        ctx2.fillStyle = '#ffffff';
        ctx2.font = 'bold 42px system-ui, sans-serif';
        ctx2.textAlign = 'left';
        ctx2.textBaseline = 'middle';
        ctx2.fillText(hw.badge, 26, H / 2);
        ctx2.font = 'bold 26px system-ui, sans-serif';
        ctx2.textAlign = 'right';
        ctx2.fillText(hw.label[0], W - 24, H / 2);
      }));
      const boardMat = this._track(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.45 }));
      const board = new THREE.Mesh(boardGeo, boardMat);
      board.position.set(0, 5.5, 0);

      g.add(pL, pR, beam, board);
      this.group.add(g);
    }
  }

  // ── 4. ALL 30/30 KHARKIV METRO STATIONS IN 3D ──────────────────────────────
  _buildMetroPavilions() {
    const existing = (this.world?.pois || [])
      .filter((p) => p.kind === 'metro')
      .map((p) => ({ x: p.x, z: p.z }));
    const placed = [...existing];

    const baseGeo = this._track(new THREE.BoxGeometry(7.6, 0.45, 5.4));
    const stairGeo = this._track(new THREE.BoxGeometry(4.4, 0.48, 3.4));
    const wallBackGeo = this._track(new THREE.BoxGeometry(7.4, 3.2, 0.35));
    const glassSideGeo = this._track(new THREE.BoxGeometry(0.18, 3.0, 4.8));
    const roofGeo = this._track(new THREE.BoxGeometry(8.2, 0.45, 6.0));
    const stripeGeo = this._track(new THREE.BoxGeometry(8.26, 0.24, 6.06));
    const pylonPostGeo = this._track(new THREE.BoxGeometry(0.45, 5.4, 0.45));
    const pylonHeadGeo = this._track(new THREE.BoxGeometry(1.55, 1.55, 0.36));
    const nameBoardGeo = this._track(new THREE.BoxGeometry(5.6, 0.78, 0.16));

    // Cache line accent materials & "M" emblem textures by line color
    const lineMatCache = new Map();
    const mTexCache = new Map();

    const getLineMat = (hex) => {
      if (!lineMatCache.has(hex)) {
        lineMatCache.set(hex, this._track(new THREE.MeshStandardMaterial({
          color: hex,
          emissive: hex,
          emissiveIntensity: 0.28,
          roughness: 0.4,
        })));
      }
      return lineMatCache.get(hex);
    };

    const getMTex = (hex) => {
      if (!mTexCache.has(hex)) {
        mTexCache.set(hex, this._track(makeSignTexture(128, 128, (g, W, H) => {
          g.fillStyle = '#fff9ec';
          g.fillRect(0, 0, W, H);
          g.strokeStyle = hex;
          g.lineWidth = 14;
          g.strokeRect(7, 7, W - 14, H - 14);
          g.fillStyle = hex;
          g.font = '900 84px system-ui, sans-serif';
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          g.fillText('М', W / 2, H / 2 + 4);
        })));
      }
      return mTexCache.get(hex);
    };

    for (const line of KHARKIV_TRANSIT.metro || []) {
      const hex = line.color || '#d93829';
      const lineMat = getLineMat(hex);
      const mMat = this._track(new THREE.MeshStandardMaterial({
        map: getMTex(hex),
        emissive: hex,
        emissiveIntensity: 0.22,
        roughness: 0.35,
      }));

      for (const st of line.stations || []) {
        if (!Array.isArray(st.at) || st.at.length < 2) continue;
        const x = clamp(st.at[0], this._bounds.minX + 10, this._bounds.maxX - 10);
        const z = clamp(st.at[1], this._bounds.minZ + 10, this._bounds.maxZ - 10);

        // Skip stations already represented by a full 3D metro hall or already placed at this hub
        if (placed.some((p) => Math.hypot(p.x - x, p.z - z) < 32)) continue;
        placed.push({ x, z });

        const y = terrainHeight(this.world, x, z);
        const pav = new THREE.Group();
        pav.position.set(x, y, z);

        const base = new THREE.Mesh(baseGeo, this._shared.granite);
        base.position.y = 0.22;
        base.receiveShadow = true;

        const stair = new THREE.Mesh(stairGeo, this._shared.stairDark);
        stair.position.set(0, 0.24, 0.45);

        const back = new THREE.Mesh(wallBackGeo, this._shared.granite);
        back.position.set(0, 1.85, -2.45);

        const sideL = new THREE.Mesh(glassSideGeo, this._shared.glass);
        sideL.position.set(-3.65, 1.75, 0);
        const sideR = new THREE.Mesh(glassSideGeo, this._shared.glass);
        sideR.position.set(3.65, 1.75, 0);

        const roof = new THREE.Mesh(roofGeo, this._shared.darkSteel);
        roof.position.set(0, 3.55, 0);

        const stripe = new THREE.Mesh(stripeGeo, lineMat);
        stripe.position.set(0, 3.72, 0);

        // Tall illuminated "M" pylon beside entrance
        const pylonPost = new THREE.Mesh(pylonPostGeo, this._shared.darkSteel);
        pylonPost.position.set(4.9, 2.7, 1.9);
        const pylonHead = new THREE.Mesh(pylonHeadGeo, mMat);
        pylonHead.position.set(4.9, 5.7, 1.9);

        // Ukrainian station nameplate on canopy front
        const nameTex = this._track(makeSignTexture(512, 80, (g, W, H) => {
          g.fillStyle = '#1d2430';
          g.fillRect(0, 0, W, H);
          g.fillStyle = hex;
          g.fillRect(0, 0, W, 10);
          g.fillStyle = '#ffffff';
          g.font = 'bold 34px system-ui, sans-serif';
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          g.fillText(`М · ${st.name}`, W / 2, H / 2 + 4);
        }));
        const nameMat = this._track(new THREE.MeshStandardMaterial({ map: nameTex, roughness: 0.4 }));
        const nameBoard = new THREE.Mesh(nameBoardGeo, nameMat);
        nameBoard.position.set(0, 3.55, 3.05);

        pav.add(base, stair, back, sideL, sideR, roof, stripe, pylonPost, pylonHead, nameBoard);
        this.group.add(pav);
      }
    }
  }

  // ── 5. 3D DISTRICT STELES (Сортувальня, Залютине, Лісопарк, ХТЗ…) ──────────
  _buildDistrictSteles() {
    const plinthGeo = this._track(new THREE.BoxGeometry(5.6, 0.7, 1.4));
    const pillarGeo = this._track(new THREE.BoxGeometry(4.8, 3.4, 0.55));
    const stripeBGeo = this._track(new THREE.BoxGeometry(4.86, 0.24, 0.6));
    const stripeYGeo = this._track(new THREE.BoxGeometry(4.86, 0.24, 0.6));
    const faceGeo = this._track(new THREE.PlaneGeometry(4.5, 1.35));

    for (const lb of KHARKIV_MAP_LABELS) {
      const x = clamp(lb.x, this._bounds.minX + 12, this._bounds.maxX - 12);
      const z = clamp(lb.z, this._bounds.minZ + 12, this._bounds.maxZ - 12);
      const y = terrainHeight(this.world, x, z);

      const g = new THREE.Group();
      g.position.set(x, y, z);
      g.rotation.y = Math.atan2(440 - x, 60 - z);

      const plinth = new THREE.Mesh(plinthGeo, this._shared.granite);
      plinth.position.y = 0.35;
      const pillar = new THREE.Mesh(pillarGeo, this._shared.concrete);
      pillar.position.y = 2.4;
      const sB = new THREE.Mesh(stripeBGeo, this._shared.uaBlue);
      sB.position.y = 3.85;
      const sY = new THREE.Mesh(stripeYGeo, this._shared.uaYellow);
      sY.position.y = 3.6;

      const tex = this._track(makeSignTexture(512, 152, (ctx2, W, H) => {
        ctx2.fillStyle = lb.kind === 'park' ? '#24582a' : '#26384d';
        ctx2.fillRect(0, 0, W, H);
        ctx2.strokeStyle = '#fff5dc';
        ctx2.lineWidth = 6;
        ctx2.strokeRect(6, 6, W - 12, H - 12);
        ctx2.fillStyle = '#ffffff';
        ctx2.font = 'bold 46px system-ui, sans-serif';
        ctx2.textAlign = 'center';
        ctx2.textBaseline = 'middle';
        ctx2.fillText(lb.name[0].toUpperCase(), W / 2, H / 2);
      }));
      const faceMat = this._track(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.45 }));
      const front = new THREE.Mesh(faceGeo, faceMat);
      front.position.set(0, 2.25, 0.29);
      const back = new THREE.Mesh(faceGeo, faceMat);
      back.position.set(0, 2.25, -0.29);
      back.rotation.y = Math.PI;

      g.add(plinth, pillar, sB, sY, front, back);
      this.group.add(g);
    }
  }

  // ── 5B. 3D KHARKIV RETAIL NETWORKS (Кулиничі, РОСТ, КЛАС, Буфет, АТБ, Нікольський) ──
  _buildRetailNetworks() {
    const t = (o) => this._track(o);
    const kulDark = t(new THREE.MeshStandardMaterial({ color: '#2b2522', roughness: 0.72 }));
    const kulWarmGlass = t(new THREE.MeshStandardMaterial({ color: '#f5d28c', emissive: '#ffbe55', emissiveIntensity: 0.42, roughness: 0.2, metalness: 0.15 }));
    const marketWall = t(new THREE.MeshStandardMaterial({ color: '#e6e9ee', roughness: 0.78 }));
    const atbBlack = t(new THREE.MeshStandardMaterial({ color: '#1b1e24', roughness: 0.65, metalness: 0.15 }));
    const atbRed = t(new THREE.MeshStandardMaterial({ color: '#e31e24', emissive: '#a01015', emissiveIntensity: 0.28, roughness: 0.4 }));
    const rostBlue = t(new THREE.MeshStandardMaterial({ color: '#0057b8', emissive: '#003a80', emissiveIntensity: 0.24, roughness: 0.4 }));
    const klassCrimson = t(new THREE.MeshStandardMaterial({ color: '#c8102e', emissive: '#82081b', emissiveIntensity: 0.24, roughness: 0.42 }));
    const bufetRed = t(new THREE.MeshStandardMaterial({ color: '#c92a2a', roughness: 0.5 }));
    const bufetYellow = t(new THREE.MeshStandardMaterial({ color: '#ffd43b', emissive: '#e0a800', emissiveIntensity: 0.25, roughness: 0.45 }));
    const nikStone = t(new THREE.MeshStandardMaterial({ color: '#dfd6c5', roughness: 0.65 }));
    const nikGold = t(new THREE.MeshStandardMaterial({ color: '#d4a64a', emissive: '#c4912c', emissiveIntensity: 0.32, roughness: 0.3, metalness: 0.45 }));

    const kulFasciaTex = t(makeSignTexture(512, 112, (g, W, H) => {
      g.fillStyle = '#25201d'; g.fillRect(0, 0, W, H);
      for (const cx of [64, W - 64]) {
        g.beginPath(); g.arc(cx, H / 2, 38, 0, Math.PI * 2); g.fillStyle = '#242b6b'; g.fill();
        g.lineWidth = 4; g.strokeStyle = '#e8c468'; g.stroke();
        g.fillStyle = '#f5d98a'; g.font = 'bold 14px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText('1995', cx, H / 2 + 16);
        g.font = 'bold 20px serif'; g.fillText('♛', cx, H / 2 - 6);
      }
      g.fillStyle = '#ffffff'; g.font = 'italic bold 54px Georgia, serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('Кулиничі', W / 2, H / 2 + 2);
    }));
    const kulFasciaMat = t(new THREE.MeshStandardMaterial({ map: kulFasciaTex, emissive: '#ffffff', emissiveMap: kulFasciaTex, emissiveIntensity: 0.28, roughness: 0.4 }));

    // Authentic Royal Blue & White РОСТ sign with round blue "Р" emblem
    const rostSignTex = t(makeSignTexture(512, 128, (g, W, H) => {
      g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
      g.strokeStyle = '#0057b8'; g.lineWidth = 10; g.strokeRect(5, 5, W - 10, H - 10);
      g.beginPath(); g.arc(74, H / 2, 40, 0, Math.PI * 2); g.fillStyle = '#0057b8'; g.fill();
      g.fillStyle = '#ffffff'; g.font = '900 46px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('Р', 74, H / 2 + 2);
      g.fillStyle = '#0057b8'; g.font = '900 58px system-ui, sans-serif';
      g.fillText('РОСТ', W / 2 + 34, H / 2 - 12);
      g.font = 'bold 21px system-ui, sans-serif';
      g.fillText('СУПЕРМАРКЕТ', W / 2 + 34, H / 2 + 34);
    }));
    const rostSignMat = t(new THREE.MeshStandardMaterial({ map: rostSignTex, emissive: '#ffffff', emissiveMap: rostSignTex, emissiveIntensity: 0.24, roughness: 0.4 }));

    // Authentic Crimson Red КЛАС sign with signature curved smile underline
    const klassSignTex = t(makeSignTexture(512, 128, (g, W, H) => {
      g.fillStyle = '#c8102e'; g.fillRect(0, 0, W, H);
      g.fillStyle = '#ffffff'; g.font = '900 60px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('КЛАС', W / 2, H / 2 - 14);
      g.beginPath(); g.moveTo(150, 92); g.quadraticCurveTo(W / 2, 118, W - 150, 92);
      g.strokeStyle = '#ffffff'; g.lineWidth = 7; g.lineCap = 'round'; g.stroke();
    }));
    const klassSignMat = t(new THREE.MeshStandardMaterial({ map: klassSignTex, emissive: '#ffffff', emissiveMap: klassSignTex, emissiveIntensity: 0.24, roughness: 0.4 }));

    // Authentic Black АТБ-Маркет sign (charcoal panel + bright red italic АТБ + blue-red oval)
    const atbSignTex = t(makeSignTexture(512, 128, (g, W, H) => {
      g.fillStyle = '#1b1e24'; g.fillRect(0, 0, W, H);
      g.fillStyle = '#e31e24'; g.fillRect(0, H - 8, W, 8);
      g.beginPath(); g.ellipse(90, H / 2, 54, 38, 0, 0, Math.PI * 2); g.fillStyle = '#0057b8'; g.fill();
      g.lineWidth = 5; g.strokeStyle = '#ffffff'; g.stroke();
      g.fillStyle = '#ffffff'; g.font = 'italic 900 34px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('АТБ', 90, H / 2 + 2);
      g.fillStyle = '#e31e24'; g.font = 'italic 900 68px system-ui, sans-serif';
      g.fillText('АТБ', W / 2 + 30, H / 2 - 10);
      g.fillStyle = '#ffffff'; g.font = 'bold 20px system-ui, sans-serif';
      g.fillText('МАРКЕТ', W / 2 + 30, H / 2 + 36);
    }));
    const atbSignMat = t(new THREE.MeshStandardMaterial({ map: atbSignTex, emissive: '#ffffff', emissiveMap: atbSignTex, emissiveIntensity: 0.3, roughness: 0.35 }));

    const bufetSignTex = t(makeSignTexture(512, 128, (g, W, H) => {
      g.fillStyle = '#c92a2a'; g.fillRect(0, 0, W, H);
      g.fillStyle = '#ffd43b'; g.fillRect(0, 0, W, 12); g.fillRect(0, H - 12, W, 12);
      g.fillStyle = '#fff9db'; g.font = '900 54px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('БУФЕТ · ПІЦА', W / 2, H / 2);
    }));
    const bufetSignMat = t(new THREE.MeshStandardMaterial({ map: bufetSignTex, emissive: '#ffffff', emissiveMap: bufetSignTex, emissiveIntensity: 0.26, roughness: 0.4 }));

    const nikSignTex = t(makeSignTexture(512, 112, (g, W, H) => {
      g.fillStyle = '#23201c'; g.fillRect(0, 0, W, H);
      g.strokeStyle = '#d4a64a'; g.lineWidth = 6; g.strokeRect(4, 4, W - 8, H - 8);
      g.fillStyle = '#f5d98a'; g.font = 'bold 48px Georgia, serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('NIKOLSKY', W / 2, H / 2 - 6);
      g.fillStyle = '#ffffff'; g.font = 'bold 16px system-ui, sans-serif';
      g.fillText('ТРЦ · НІКОЛЬСЬКИЙ', W / 2, H / 2 + 32);
    }));
    const nikSignMat = t(new THREE.MeshStandardMaterial({ map: nikSignTex, emissive: '#f5d98a', emissiveMap: nikSignTex, emissiveIntensity: 0.35, roughness: 0.35 }));

    const kulBodyGeo = t(new THREE.BoxGeometry(6.4, 2.75, 4.1));
    const kulGlassGeo = t(new THREE.BoxGeometry(5.6, 1.85, 4.16));
    const kulRoofGeo = t(new THREE.BoxGeometry(6.8, 0.85, 4.5));
    const kulSignGeo = t(new THREE.PlaneGeometry(6.4, 0.82));
    const supBodyGeo = t(new THREE.BoxGeometry(13.6, 4.6, 9.2));
    const supGlassGeo = t(new THREE.BoxGeometry(9.2, 2.7, 9.28));
    const supFriezeGeo = t(new THREE.BoxGeometry(14.1, 1.15, 9.7));
    const supSignGeo = t(new THREE.PlaneGeometry(7.2, 1.65));
    const atbBodyGeo = t(new THREE.BoxGeometry(11.8, 4.1, 8.2));
    const atbGlassGeo = t(new THREE.BoxGeometry(7.8, 2.5, 8.28));
    const atbFriezeGeo = t(new THREE.BoxGeometry(12.2, 0.85, 8.6));
    const atbSignGeo = t(new THREE.PlaneGeometry(6.2, 1.45));
    const pylonPostGeo = t(new THREE.BoxGeometry(0.65, 6.2, 0.65));
    const pylonTopGeo = t(new THREE.BoxGeometry(3.2, 1.35, 0.42));
    const bufBodyGeo = t(new THREE.BoxGeometry(7.2, 3.1, 5.2));
    const bufRoofGeo = t(new THREE.BoxGeometry(7.6, 0.72, 5.6));
    const bufSignGeo = t(new THREE.PlaneGeometry(6.2, 1.1));
    const nikBodyGeo = t(new THREE.BoxGeometry(20, 12.5, 14));
    const nikAtriumGeo = t(new THREE.BoxGeometry(12.5, 11.2, 14.3));
    const nikCrownGeo = t(new THREE.BoxGeometry(20.6, 1.1, 14.6));
    const nikSignGeo = t(new THREE.PlaneGeometry(10.5, 2.2));

    for (const sp of KHARKIV_RETAIL_SPOTS) {
      const x = clamp(sp.x, this._bounds.minX + 10, this._bounds.maxX - 10);
      const z = clamp(sp.z, this._bounds.minZ + 10, this._bounds.maxZ - 10);
      const y = terrainHeight(this.world, x, z);
      const g = new THREE.Group();
      g.position.set(x, y, z);
      g.rotation.y = Math.atan2(440 - x, 60 - z);

      if (sp.brand === 'kulynychi') {
        const body = new THREE.Mesh(kulBodyGeo, kulDark); body.position.y = 1.38;
        const glass = new THREE.Mesh(kulGlassGeo, kulWarmGlass); glass.position.y = 1.45;
        const roof = new THREE.Mesh(kulRoofGeo, kulDark); roof.position.y = 3.15;
        const signF = new THREE.Mesh(kulSignGeo, kulFasciaMat); signF.position.set(0, 3.15, 2.27);
        const signB = new THREE.Mesh(kulSignGeo, kulFasciaMat); signB.position.set(0, 3.15, -2.27); signB.rotation.y = Math.PI;
        g.add(body, glass, roof, signF, signB);
      } else if (sp.brand === 'atb') {
        const body = new THREE.Mesh(atbBodyGeo, atbBlack); body.position.y = 2.05;
        const glass = new THREE.Mesh(atbGlassGeo, kulWarmGlass); glass.position.y = 1.35;
        const frieze = new THREE.Mesh(atbFriezeGeo, atbRed); frieze.position.y = 4.35;
        const signF = new THREE.Mesh(atbSignGeo, atbSignMat); signF.position.set(0, 3.7, 4.16);
        const signB = new THREE.Mesh(atbSignGeo, atbSignMat); signB.position.set(0, 3.7, -4.16); signB.rotation.y = Math.PI;
        const post = new THREE.Mesh(pylonPostGeo, atbBlack); post.position.set(7.2, 3.1, 3.6);
        const top = new THREE.Mesh(pylonTopGeo, atbSignMat); top.position.set(7.2, 6.1, 3.6);
        g.add(body, glass, frieze, signF, signB, post, top);
      } else if (sp.brand === 'rost' || sp.brand === 'klass') {
        const isRost = sp.brand === 'rost';
        const body = new THREE.Mesh(supBodyGeo, marketWall); body.position.y = 2.3;
        const glass = new THREE.Mesh(supGlassGeo, this._shared.glass); glass.position.y = 1.4;
        const frieze = new THREE.Mesh(supFriezeGeo, isRost ? rostBlue : klassCrimson); frieze.position.y = 5.1;
        const signF = new THREE.Mesh(supSignGeo, isRost ? rostSignMat : klassSignMat); signF.position.set(0, 5.1, 4.88);
        const signB = new THREE.Mesh(supSignGeo, isRost ? rostSignMat : klassSignMat); signB.position.set(0, 5.1, -4.88); signB.rotation.y = Math.PI;
        const post = new THREE.Mesh(pylonPostGeo, this._shared.darkSteel); post.position.set(8.2, 3.1, 4.2);
        const top = new THREE.Mesh(pylonTopGeo, isRost ? rostSignMat : klassSignMat); top.position.set(8.2, 6.2, 4.2);
        g.add(body, glass, frieze, signF, signB, post, top);
      } else if (sp.brand === 'bufet') {
        if (!sp.existing3d) {
          const body = new THREE.Mesh(bufBodyGeo, bufetRed); body.position.y = 1.55;
          const glass = new THREE.Mesh(kulGlassGeo, kulWarmGlass); glass.position.y = 1.45;
          const roof = new THREE.Mesh(bufRoofGeo, bufetYellow); roof.position.y = 3.45;
          const signF = new THREE.Mesh(bufSignGeo, bufetSignMat); signF.position.set(0, 3.45, 2.83);
          g.add(body, glass, roof, signF);
        }
        const post = new THREE.Mesh(pylonPostGeo, this._shared.darkSteel); post.position.set(4.8, 3.0, 2.8);
        const top = new THREE.Mesh(pylonTopGeo, bufetSignMat); top.position.set(4.8, 5.9, 2.8);
        g.add(post, top);
      } else if (sp.brand === 'nikolsky') {
        const body = new THREE.Mesh(nikBodyGeo, nikStone); body.position.y = 6.25;
        const atrium = new THREE.Mesh(nikAtriumGeo, kulWarmGlass); atrium.position.y = 5.8;
        const crown = new THREE.Mesh(nikCrownGeo, nikGold); crown.position.y = 12.8;
        const signF = new THREE.Mesh(nikSignGeo, nikSignMat); signF.position.set(0, 11.4, 7.25);
        const signB = new THREE.Mesh(nikSignGeo, nikSignMat); signB.position.set(0, 11.4, -7.25); signB.rotation.y = Math.PI;
        g.add(body, atrium, crown, signF, signB);
      }
      this.group.add(g);
      this._retailMeshes.push({ mesh: g, x, z });
    }
  }

  // ── 6. ANIMATED 3D KHARKIV BUSES, TROLLEYBUSES & MARSHRUTKAS ───────────────
  _buildSurfaceTransit() {
    const mappedBuses = (KHARKIV_TRANSIT.buses || [])
      .filter((r) => Array.isArray(r.path) && r.path.length >= 2)
      .slice(0, MAX_BUSES);
    // Skip trolleybus #2 (already simulated on the server as tb2)
    const mappedTrolleys = (KHARKIV_TRANSIT.trolleys || [])
      .filter((r) => Array.isArray(r.path) && r.path.length >= 2 && r.id !== 'tb2' && String(r.n) !== '2')
      .slice(0, MAX_TROLLEYS);
    const mappedMarsh = (KHARKIV_TRANSIT.marshrutkas || [])
      .filter((r) => Array.isArray(r.path) && r.path.length >= 2)
      .slice(0, MAX_MARSHRUTKAS);

    const spawn = (route, kind, idx) => {
      const tr = makeTrack(route.path);
      if (!tr) return;
      const mesh = this._makeTransitVehicle(route.n, kind, idx);
      this.group.add(mesh);
      this._vehicles.push({
        track: tr,
        mesh,
        dist: (tr.total * ((idx * 0.37) % 1)),
        dir: idx % 2 === 0 ? 1 : -1,
        speed: kind === 'marsh' ? 11.2 : kind === 'trolley' ? 8.6 : 9.6,
        laneOffset: 2.1,
      });
    };

    mappedBuses.forEach((r, i) => spawn(r, 'bus', i));
    mappedTrolleys.forEach((r, i) => spawn(r, 'trolley', i + 2));
    mappedMarsh.forEach((r, i) => spawn(r, 'marsh', i + 1));
  }

  _makeTransitVehicle(routeNum, kind, variantIdx = 0) {
    const g = new THREE.Group();
    const s = this._shared;
    const isMarsh = kind === 'marsh';
    const isTrolley = kind === 'trolley';

    if (isMarsh) {
      // Authentic Kharkiv yellow (#f2b705) & emerald-green (#26a637) Bohdan / Ruta minibuses
      const bodyMat = variantIdx % 3 === 0 ? s.kharkivGreen : s.marshYellow;
      const body = new THREE.Mesh(s.miniBody, bodyMat);
      body.position.y = 1.32;
      const roof = new THREE.Mesh(s.miniRoof, s.busWhite);
      roof.position.y = 2.38;
      const glass = new THREE.Mesh(s.miniGlass, s.windowDark);
      glass.position.y = 1.65;
      g.add(body, roof, glass);
      for (const [wx, wz] of [[-0.98, 1.85], [0.98, 1.85], [-0.98, -1.85], [0.98, -1.85]]) {
        const w = new THREE.Mesh(s.wheelMini, s.tire);
        w.position.set(wx, 0.36, wz);
        g.add(w);
      }
      const hlL = new THREE.Mesh(s.lampBox, s.headlight); hlL.position.set(-0.68, 0.72, 3.07);
      const hlR = new THREE.Mesh(s.lampBox, s.headlight); hlR.position.set(0.68, 0.72, 3.07);
      const tlL = new THREE.Mesh(s.lampBox, s.taillight); tlL.position.set(-0.68, 0.78, -3.07);
      const tlR = new THREE.Mesh(s.lampBox, s.taillight); tlR.position.set(0.68, 0.78, -3.07);
      g.add(hlL, hlR, tlL, tlR);
    } else if (isTrolley) {
      // Iconic Kharkiv bright emerald-green PTS-12 / Bohdan trolleybus with white roof, AC pod & twin collector poles
      const body = new THREE.Mesh(s.busBody, s.kharkivGreen);
      body.position.y = 1.62;
      const roof = new THREE.Mesh(s.busRoof, s.busWhite);
      roof.position.y = 2.9;
      const ac = new THREE.Mesh(s.roofAc, s.busWhite);
      ac.position.set(0, 3.14, 1.0);
      const glass = new THREE.Mesh(s.busGlass, s.windowDark);
      glass.position.y = 2.02;
      g.add(body, roof, ac, glass);
      for (const px of [-0.32, 0.32]) {
        const pole = new THREE.Mesh(s.trolleyPole, s.darkSteel);
        pole.position.set(px, 4.15, -1.9);
        pole.rotation.x = -0.62;
        g.add(pole);
      }
      for (const [wx, wz] of [[-1.18, 3.1], [1.18, 3.1], [-1.18, -3.1], [1.18, -3.1]]) {
        const w = new THREE.Mesh(s.wheelBus, s.tire);
        w.position.set(wx, 0.46, wz);
        g.add(w);
      }
      const hlL = new THREE.Mesh(s.lampBox, s.headlight); hlL.position.set(-0.85, 0.86, 4.82);
      const hlR = new THREE.Mesh(s.lampBox, s.headlight); hlR.position.set(0.85, 0.86, 4.82);
      const tlL = new THREE.Mesh(s.lampBox, s.taillight); tlL.position.set(-0.85, 0.92, -4.82);
      const tlR = new THREE.Mesh(s.lampBox, s.taillight); tlR.position.set(0.85, 0.92, -4.82);
      g.add(hlL, hlR, tlL, tlR);
    } else {
      // 60% iconic Kharkiv black-and-red Turkish Karsan municipal buses, 40% Kharkiv emerald-green municipal buses
      const isKarsan = (variantIdx % 5) < 3;
      const body = new THREE.Mesh(s.busBody, isKarsan ? s.karsanBlack : s.kharkivGreen);
      body.position.y = 1.62;
      const roof = new THREE.Mesh(s.busRoof, isKarsan ? s.karsanBlack : s.busWhite);
      roof.position.y = 2.9;
      const ac = new THREE.Mesh(s.roofAc, isKarsan ? s.karsanBlack : s.busWhite);
      ac.position.set(0, 3.12, 0.6);
      const glass = new THREE.Mesh(s.busGlass, s.windowDark);
      glass.position.y = 2.02;
      g.add(body, roof, ac, glass);
      if (isKarsan) {
        const skirt = new THREE.Mesh(s.busSkirt, s.karsanRed);
        skirt.position.y = 0.82;
        g.add(skirt);
      }
      for (const [wx, wz] of [[-1.18, 3.1], [1.18, 3.1], [-1.18, -3.1], [1.18, -3.1]]) {
        const w = new THREE.Mesh(s.wheelBus, s.tire);
        w.position.set(wx, 0.46, wz);
        g.add(w);
      }
      const hlL = new THREE.Mesh(s.lampBox, s.headlight); hlL.position.set(-0.85, 0.86, 4.82);
      const hlR = new THREE.Mesh(s.lampBox, s.headlight); hlR.position.set(0.85, 0.86, 4.82);
      const tlL = new THREE.Mesh(s.lampBox, s.taillight); tlL.position.set(-0.85, 0.92, -4.82);
      const tlR = new THREE.Mesh(s.lampBox, s.taillight); tlR.position.set(0.85, 0.92, -4.82);
      g.add(hlL, hlR, tlL, tlR);
    }

    // Authentic glowing orange-amber (#ff9f1c) Kharkiv LED route display on front windshield header
    const labelText = isTrolley ? `Тб${routeNum}` : `№${routeNum}`;
    const tex = this._track(makeSignTexture(128, 48, (ctx2, W, H) => {
      ctx2.fillStyle = '#0d1117';
      ctx2.fillRect(0, 0, W, H);
      ctx2.fillStyle = '#ff9f1c';
      ctx2.font = 'bold 28px system-ui, sans-serif';
      ctx2.textAlign = 'center';
      ctx2.textBaseline = 'middle';
      ctx2.fillText(labelText, W / 2, H / 2 + 1);
    }));
    const boardMat = this._track(new THREE.MeshStandardMaterial({ map: tex, emissive: '#ff9f1c', emissiveMap: tex, emissiveIntensity: 0.65 }));
    const boardGeo = this._track(new THREE.PlaneGeometry(isMarsh ? 1.15 : 1.55, 0.36));
    const board = new THREE.Mesh(boardGeo, boardMat);
    board.position.set(0, isMarsh ? 2.15 : 2.62, isMarsh ? 3.07 : 4.83);
    g.add(board);
    return g;
  }

  setQuality(q) {
    this._cullSq = q === 'low' ? 140 * 140 : q === 'medium' ? 220 * 220 : 280 * 280;
    this._retailCullSq = q === 'low' ? 180 * 180 : q === 'medium' ? 270 * 270 : 350 * 350;
  }

  update(dt) {
    if (!this.world || (!this._trains.length && !this._vehicles.length && !this._waterMats.length)) return;
    const step = Math.min(Math.max(dt || 0, 0), 0.1);
    this._t += step;

    // Gentle water shimmer on Nemyshlia & Udy
    if (this._waterMats.length) {
      const glow = 0.2 + Math.sin(this._t * 1.4) * 0.05;
      for (const m of this._waterMats) m.emissiveIntensity = glow;
    }

    const cam = this.ctx?.camera?.position;
    const cx = cam ? cam.x : 440;
    const cz = cam ? cam.z : 60;

    // Advance suburban trains
    for (const tr of this._trains) {
      tr.dist += tr.dir * tr.speed * step;
      const margin = tr.spacing * 2.2;
      if (tr.dist >= tr.track.total - margin) { tr.dist = tr.track.total - margin; tr.dir = -1; }
      else if (tr.dist <= margin) { tr.dist = margin; tr.dir = 1; }

      const head = sampleTrack(tr.track, tr.dist, tr.dir > 0);
      const dSq = (head.x - cx) ** 2 + (head.z - cz) ** 2;
      const vis = dSq < TRAIN_CULL_SQ;
      for (let i = 0; i < tr.cars.length; i++) {
        const car = tr.cars[i];
        car.visible = vis;
        if (!vis) continue;
        const cd = tr.dist - tr.dir * i * tr.spacing;
        const s = sampleTrack(tr.track, cd, tr.dir > 0);
        const y = terrainHeight(this.world, s.x, s.z);
        car.position.set(s.x, y + 0.16, s.z);
        car.rotation.y = s.yaw;
      }
    }

    // Advance 3D municipal buses & marshrutkas
    const cullSq = this._cullSq;
    for (const v of this._vehicles) {
      v.dist += v.dir * v.speed * step;
      if (v.dist >= v.track.total - 2) { v.dist = v.track.total - 2; v.dir = -1; }
      else if (v.dist <= 2) { v.dist = 2; v.dir = 1; }

      const s = sampleTrack(v.track, v.dist, v.dir > 0);
      // Right-hand lane offset relative to travel direction
      const rx = s.x - s.dz * v.laneOffset;
      const rz = s.z + s.dx * v.laneOffset;
      const dSq = (rx - cx) ** 2 + (rz - cz) ** 2;
      v.mesh.visible = dSq < cullSq;
      if (!v.mesh.visible) continue;
      const y = terrainHeight(this.world, rx, rz);
      v.mesh.position.set(rx, y + 0.04, rz);
      v.mesh.rotation.y = s.yaw;
    }

    const rCullSq = this._retailCullSq;
    for (const r of this._retailMeshes) {
      r.mesh.visible = ((r.x - cx) ** 2 + (r.z - cz) ** 2) < rCullSq;
    }
  }

  dispose() {
    if (this.group.parent) this.group.parent.remove(this.group);
    for (const d of this._disposables) {
      try { d.dispose?.(); } catch { /* ignore */ }
    }
    this._disposables.length = 0;
  }
}
