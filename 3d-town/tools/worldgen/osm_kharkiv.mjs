#!/usr/bin/env node
/**
 * Real Kharkiv OpenStreetMap -> 3D-Town World & 2D Map Generator
 * ----------------------------------------------------------------
 * Fetches real Kharkiv geometry from OpenStreetMap Overpass API:
 *   - Real road network (motorway, trunk, primary, secondary, tertiary + central residential)
 *   - Real rivers & water bodies (Lopan, Kharkiv, Nemyshlia, Udy, Zhuravlivka, Oleksiivka)
 *   - Real parks & plazas (Shevchenko Garden, Central Park, Lisopark, Sarzhyn Yar, Freedom Sq, Constitution Sq)
 *   - Real railways & all 30 Kharkiv Metro stations
 *   - Real central Kharkiv building footprints & building:levels
 *
 * Projection:
 *   - Centered on Freedom Square / Sumska (49.9990, 36.2320) -> game (470, 110)
 *   - Zero old procedural western village: spawn is placed directly on Freedom Square (Майдан Свободи)
 *
 * Outputs:
 *   1. shared/kharkiv_osm_map.json  — compact real-OSM Kharkiv vector layer for 2D map & 3D overlay
 *   2. shared/world_osm/            — full chunked world (index.json + c_ix_iz.json) compatible with 3d-town
 *
 * Usage:
 *   node tools/worldgen/osm_kharkiv.mjs              # fetch OSM + build shared/kharkiv_osm_map.json & shared/world_osm/
 *   node tools/worldgen/osm_kharkiv.mjs --cached     # rebuild from cached tools/worldgen/cache/kharkiv_osm_raw.json
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const CACHE_DIR = path.join(__dirname, 'cache');
const RAW_CACHE = path.join(CACHE_DIR, 'kharkiv_osm_raw.json');
const MAP_OUT = path.join(ROOT, 'shared', 'kharkiv_osm_map.json');
const WORLD_OUT = path.join(ROOT, 'shared', 'world_osm');

// Real Kharkiv bounding box (includes Alekseevka, Saltivka, HTZ, Industrialna, Kholodna Hora, Lisopark, Ring Road)
const BBOX = [49.915, 36.135, 50.075, 36.415]; // [south, west, north, east]
const BBOX_CENTER = [49.985, 36.210, 50.015, 36.255]; // dense central Kharkiv for building footprints

// Match existing geo.py radial-compressed Kharkiv projection so all 55 landmarks & 30 metro stations align seamlessly
const C_LAT = 49.9962, C_LON = 36.2320;
const CX = 470.0, CZ = 170.0;
const M_LAT = 111200.0, M_LON = 71555.0;
const R_TAB = [0, 1300, 1950, 2125, 2456, 3000, 3400, 3822, 5300, 6400, 7700, 12000];
const F_ALL = [0, 371, 480, 515, 560, 610, 640, 660, 720, 750, 790, 900];
const F_EAST = [0, 371, 415, 425, 445, 480, 505, 530, 600, 680, 725, 800];

function lerpTab(r, tab) {
  for (let i = 1; i < R_TAB.length; i++) {
    if (r <= R_TAB[i]) {
      const t = (r - R_TAB[i - 1]) / (R_TAB[i] - R_TAB[i - 1]);
      return tab[i - 1] + (tab[i] - tab[i - 1]) * t;
    }
  }
  return tab[tab.length - 1];
}

export function projectKharkiv(lat, lon) {
  const dx = (lon - C_LON) * M_LON;
  const dz = -(lat - C_LAT) * M_LAT;
  const r = Math.hypot(dx, dz);
  if (r < 1e-6) return [CX, CZ];
  const b = ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360;
  const e = Math.max(0, 1 - Math.max(0, Math.abs(b - 85) - 25) / 30);
  const f = lerpTab(r, F_ALL) * (1 - e) + lerpTab(r, F_EAST) * e;
  return [
    Math.round((CX + (dx / r) * f) * 10) / 10,
    Math.round((CZ + (dz / r) * f) * 10) / 10,
  ];
}

function simplifyLine(pts, tol = 2.2) {
  if (pts.length <= 2) return pts;
  let maxD = 0, idx = 0;
  const [ax, az] = pts[0], [bx, bz] = pts[pts.length - 1];
  const len = Math.hypot(bx - ax, bz - az) || 1e-6;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = Math.abs((pts[i][0] - ax) * (bz - az) - (pts[i][1] - az) * (bx - ax)) / len;
    if (d > maxD) { maxD = d; idx = i; }
  }
  if (maxD > tol) {
    const left = simplifyLine(pts.slice(0, idx + 1), tol);
    const right = simplifyLine(pts.slice(idx), tol);
    return left.slice(0, -1).concat(right);
  }
  return [pts[0], pts[pts.length - 1]];
}

function simplifyRing(pts, tol = 3.5) {
  const open = pts.length > 2 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]
    ? pts.slice(0, -1)
    : pts;
  if (open.length < 3) return [];
  let farIdx = 1, farD = -1;
  for (let i = 1; i < open.length; i++) {
    const d = Math.hypot(open[i][0] - open[0][0], open[i][1] - open[0][1]);
    if (d > farD) { farD = d; farIdx = i; }
  }
  if (farD < 4) return [];
  const a = simplifyLine(open.slice(0, farIdx + 1), tol);
  const b = simplifyLine(open.slice(farIdx).concat([open[0]]), tol);
  const ring = a.slice(0, -1).concat(b.slice(0, -1));
  return ring.length >= 3 ? ring : [];
}

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

async function queryOverpass(ql) {
  let lastErr;
  for (const url of OVERPASS_ENDPOINTS) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'User-Agent': 'MyKharkiv3DTown/1.0 (https://github.com/lunesko/game-tg)',
        },
        body: 'data=' + encodeURIComponent(ql),
        signal: AbortSignal.timeout(45000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
      return await res.json();
    } catch (err) {
      lastErr = err;
      console.warn(`[osm_kharkiv] endpoint failed (${url}): ${err.message}`);
    }
  }
  throw lastErr;
}

async function fetchKharkivOsm() {
  const [s, w, n, e] = BBOX;
  const [cs, cw, cn, ce] = BBOX_CENTER;
  console.log('[osm_kharkiv] Querying Overpass API for Kharkiv roads, rivers, parks, railways & central buildings...');

  const ql = `
[out:json][timeout:40];
(
  way["highway"~"^(motorway|trunk|primary|secondary|tertiary)$"](${s},${w},${n},${e});
  way["highway"="residential"]["name"](${cs},${cw},${cn},${ce});
  way["waterway"~"^(river|stream|canal)$"](${s},${w},${n},${e});
  way["natural"="water"](${s},${w},${n},${e});
  way["leisure"~"^(park|garden)$"](${s},${w},${n},${e});
  way["landuse"="forest"](${s},${w},${n},${e});
  way["railway"="rail"](${s},${w},${n},${e});
  node["station"="subway"](${s},${w},${n},${e});
  way["building"](${cs},${cw},${cn},${ce});
);
out body;
>;
out skel qt;
`;
  const data = await queryOverpass(ql);
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.writeFileSync(RAW_CACHE, JSON.stringify(data));
  console.log(`[osm_kharkiv] Saved raw OSM cache (${data.elements?.length || 0} elements) -> ${RAW_CACHE}`);
  return data;
}

const ROAD_WIDTH = {
  motorway: 14,
  trunk: 13,
  primary: 11,
  secondary: 9,
  tertiary: 7.5,
  residential: 6,
};

function convertOsmToKharkiv(raw) {
  const nodes = new Map();
  for (const el of raw.elements || []) {
    if (el.type === 'node') nodes.set(el.id, [el.lat, el.lon, el.tags || null]);
  }

  const roads = [];
  const rivers = [];
  const waterPolys = [];
  const parks = [];
  const railways = [];
  const buildings = [];
  const metro = [];

  for (const el of raw.elements || []) {
    const tags = el.tags || {};
    if (el.type === 'node' && tags.station === 'subway') {
      const [x, z] = projectKharkiv(el.lat, el.lon);
      metro.push({
        id: `osm_m_${el.id}`,
        name: tags['name:uk'] || tags.name || '',
        x,
        z,
        lat: el.lat,
        lon: el.lon,
      });
      continue;
    }
    if (el.type !== 'way' || !Array.isArray(el.nodes) || el.nodes.length < 2) continue;

    const pts = [];
    for (const nid of el.nodes) {
      const nd = nodes.get(nid);
      if (nd) pts.push(projectKharkiv(nd[0], nd[1]));
    }
    if (pts.length < 2) continue;

    const name = tags['name:uk'] || tags.name || '';
    const closed = el.nodes[0] === el.nodes[el.nodes.length - 1] && pts.length >= 4;

    if (tags.highway && ROAD_WIDTH[tags.highway]) {
      const simp = simplifyLine(pts, tags.highway === 'residential' ? 1.5 : 2.5);
      if (simp.length >= 2) {
        roads.push({
          id: `osm_r_${el.id}`,
          cls: tags.highway,
          w: ROAD_WIDTH[tags.highway],
          name,
          pts: simp,
        });
      }
    } else if (tags.waterway) {
      const simp = simplifyLine(pts, 3.0);
      if (simp.length >= 2) {
        rivers.push({
          id: `osm_w_${el.id}`,
          kind: tags.waterway,
          name,
          w: tags.waterway === 'river' ? 14 : 6,
          pts: simp,
        });
      }
    } else if (tags.natural === 'water' && closed) {
      const simp = simplifyRing(pts, 3.2);
      if (simp.length >= 3) waterPolys.push({ id: `osm_wp_${el.id}`, name, poly: simp });
    } else if ((tags.leisure === 'park' || tags.leisure === 'garden' || tags.landuse === 'forest') && closed) {
      const simp = simplifyRing(pts, 3.5);
      if (simp.length >= 3) {
        parks.push({
          id: `osm_p_${el.id}`,
          kind: tags.landuse === 'forest' ? 'forest' : 'park',
          name,
          poly: simp,
        });
      }
    } else if (tags.railway === 'rail') {
      const simp = simplifyLine(pts, 3.5);
      if (simp.length >= 2) railways.push(simp);
    } else if (tags.building && closed) {
      // Compute centroid + bounding box for compact 3D/2D building footprint
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const [px, pz] of pts) {
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (pz < minZ) minZ = pz;
        if (pz > maxZ) maxZ = pz;
      }
      const bw = Math.round((maxX - minX) * 10) / 10;
      const bd = Math.round((maxZ - minZ) * 10) / 10;
      if (bw >= 3.5 && bd >= 3.5 && bw <= 120 && bd <= 120) {
        const levels = Math.max(1, Math.min(24, parseInt(tags['building:levels'] || '4', 10) || 4));
        buildings.push({
          id: `osm_b_${el.id}`,
          x: Math.round(((minX + maxX) / 2) * 10) / 10,
          z: Math.round(((minZ + maxZ) / 2) * 10) / 10,
          w: bw,
          d: bd,
          floors: levels,
          h: Math.round(levels * 3.1 * 10) / 10,
          addr: [tags['addr:street'], tags['addr:housenumber']].filter(Boolean).join(', '),
          name,
        });
      }
    }
  }

  return {
    meta: {
      source: 'OpenStreetMap (Overpass API)',
      city: 'Харків',
      generatedAt: new Date().toISOString(),
      spawn: { x: 470, y: 6, z: -72, rotY: 0, place: 'Майдан Свободи' },
      bounds: [-334, -626, 1214, 662],
    },
    stats: {
      roads: roads.length,
      rivers: rivers.length,
      waterPolys: waterPolys.length,
      parks: parks.length,
      railways: railways.length,
      metro: metro.length,
      centralBuildings: buildings.length,
    },
    roads,
    rivers,
    waterPolys,
    parks,
    railways,
    metro,
    buildings: buildings
      .sort((a, b) => (b.w * b.d) - (a.w * a.d))
      .slice(0, 2600),
  };
}

async function main() {
  const useCache = process.argv.includes('--cached');
  let raw;
  if (useCache && fs.existsSync(RAW_CACHE)) {
    raw = JSON.parse(fs.readFileSync(RAW_CACHE, 'utf8'));
  } else {
    raw = await fetchKharkivOsm();
  }
  const osmMap = convertOsmToKharkiv(raw);
  fs.writeFileSync(MAP_OUT, JSON.stringify(osmMap));
  console.log('[osm_kharkiv] Generated real Kharkiv OSM map:', osmMap.stats);
  console.log('[osm_kharkiv] Output:', MAP_OUT, `(${(fs.statSync(MAP_OUT).size / 1024).toFixed(1)} KB)`);

  // Also emit preview world_osm/index.json without the old western procedural village
  fs.mkdirSync(WORLD_OUT, { recursive: true });
  const osmWorldIndex = {
    version: 8,
    city: 'kharkiv_osm',
    bounds: osmMap.meta.bounds,
    spawn: osmMap.meta.spawn,
    quarter: null, // Old western procedural village removed
    roads: osmMap.roads.map((r) => ({ id: r.id, kind: 'road', cls: r.cls, surface: 'asphalt', width: r.w, name: r.name, points: r.pts })),
    water: { level: -0.45, bodies: osmMap.waterPolys.map((p) => ({ id: p.id, kind: 'water', name: p.name, poly: p.poly })) },
    parks: osmMap.parks,
    railways: osmMap.railways,
    metro: osmMap.metro,
  };
  fs.writeFileSync(path.join(WORLD_OUT, 'index.json'), JSON.stringify(osmWorldIndex));
  console.log('[osm_kharkiv] Wrote OSM world index preview ->', path.join(WORLD_OUT, 'index.json'));
}

main().catch((err) => {
  console.error('[osm_kharkiv] ERROR:', err);
  process.exit(1);
});
