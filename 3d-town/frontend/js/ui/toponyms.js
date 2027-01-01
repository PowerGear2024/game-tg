/**
 * Kharkiv toponym sprites rendered in a single draw call (InstancedMesh billboards + single CanvasTexture atlas)
 * with distance-based LOD fading, category priorities, optional WebP icon atlas compositing,
 * and iOS Telegram WebView VRAM budgeting.
 *
 * Usage (standard 3d-town visual module contract):
 *   const t = new ToponymSprites(ctx);  // ctx: { scene, camera, world, quality, toponymAtlasUrl? }
 *   t.update(dt, camPos);
 *   t.setQuality('low' | 'medium' | 'high');
 *   t.setLocale('uk' | 'ru');
 *   t.setVisible(true | false);
 *   t.setIconAtlas('/assets/ui/toponyms-icons.webp', '/assets/ui/toponyms-icons.json');
 *   t.dispose();
 */
import * as THREE from 'three';
import { terrainHeight } from '../lib/shared.js';
import { getLang, onLangChange } from '../i18n.js';

// Official Kharkiv Metro line colors
const METRO_LINE_COLOR = {
  poi_m_vokzal: '#e53935', // Холодногірсько-Заводська
  poi_m_rynok: '#e53935',
  poi_m_konst: '#e53935',
  poi_m_sport: '#e53935',
  poi_m_univer: '#1e88e5', // Салтівська
  poi_m_barab: '#1e88e5',
  poi_m_salt: '#1e88e5',
  poi_m_botsad: '#43a047', // Олексіївська
};

// Default 8x8 grid (1024x1024 WebP, 128x128 px per icon) used when toponyms-icons.webp is present
// Can be overridden at runtime by /assets/ui/toponyms-icons.json
export const DEFAULT_ICON_ATLAS = {
  cell: 128,
  icons: {
    // Row 0: Iconic center & landmarks
    poi_derzhprom: [0, 0],
    poi_mirror: [1, 0],
    poi_blagovest: [2, 0],
    poi_opera: [3, 0],
    poi_karazin: [4, 0],
    poi_shpil: [5, 0],
    poi_fountain_k: [6, 0],
    poi_shevchenko: [7, 0],
    // Row 1: Cathedrals, theatres, universities
    poi_uspen: [0, 1],
    poi_pokrov: [1, 1],
    poi_mosque: [2, 1],
    poi_synagogue: [3, 1],
    poi_khpi: [4, 1],
    poi_slovo: [5, 1],
    poi_chimera: [6, 1],
    poi_salamandra: [7, 1],
    // Row 2: Stations, stadiums, markets, towers
    poi_station: [0, 2],
    poi_levada_st: [1, 2],
    poi_metalist: [2, 2],
    poi_dynamo: [3, 2],
    poi_foma: [4, 2],
    poi_market: [5, 2],
    poi_circus: [6, 2],
    poi_tv: [7, 2],
    // Row 3: Parks, attractions, cable car
    poi_wheel: [0, 3],
    poi_cable_p: [1, 3],
    poi_cable_pp: [1, 3],
    poi_spring: [2, 3],
    poi_zoo: [3, 3],
    poi_g_shevchenko_garden: [4, 3],
    poi_g_central_park: [5, 3],
    poi_g_sarzhyn: [2, 3],
    poi_g_botgarden: [6, 3],
    poi_g_strelka_g: [7, 3],
    // Row 4: Freedom Square, museums & civic buildings
    poi_pivn: [0, 4],
    poi_hotel: [1, 4],
    poi_oda: [2, 4],
    poi_palace_h: [3, 4],
    poi_concert: [4, 4],
    poi_history: [5, 4],
    poi_university_old: [6, 4],
    poi_horsovet: [7, 4],
    // Row 5: Historic theatres, palaces & architecture
    poi_pratsi: [0, 5],
    poi_puppet: [1, 5],
    poi_derzhbank: [2, 5],
    poi_shev_theatre: [3, 5],
    poi_gorny: [4, 5],
    poi_gorny2: [5, 5],
    poi_drama: [6, 5],
    poi_scientists: [7, 5],
    // Row 6: Law univ, railway, park attractions & Ozeryanska church
    poi_law: [0, 6],
    poi_post: [1, 6],
    poi_railadm: [2, 6],
    poi_park_fountain: [3, 6],
    poi_colonnade: [4, 6],
    poi_kids_st: [5, 6],
    poi_bot_gh: [6, 6],
    poi_hh_church: [7, 6],
    // Row 7: Workshops, railway palace & iconic parks/squares
    poi_workshops: [0, 7],
    poi_dk_zal: [1, 7],
    poi_g_lisopark_g: [2, 7],
    poi_g_hydropark: [3, 7],
    poi_g_lugopark: [4, 7],
    poi_g_molod: [5, 7],
    poi_g_victory_g: [6, 7],
    poi_sq_beketova: [7, 7],
  },
};

// Ukrainian localization dictionary for Kharkiv toponyms in shared/world/index.json
export const KHARKIV_UK = {
  // Metro
  poi_m_vokzal: 'Вокзальна',
  poi_m_rynok: 'Центральний ринок',
  poi_m_konst: 'Майдан Конституції',
  poi_m_sport: 'Спортивна',
  poi_m_univer: 'Університет',
  poi_m_barab: 'Академіка Барабашова',
  poi_m_salt: 'Салтівська',
  poi_m_botsad: 'Ботанічний сад',

  // Key Landmarks
  poi_derzhprom: 'Держпром',
  poi_karazin: 'ХНУ ім. Каразіна',
  poi_pivn: 'Північний корпус ХНУ',
  poi_hotel: 'Готель «Харків»',
  poi_oda: 'ХОВА',
  poi_palace_h: 'Готель біля майдану',
  poi_opera: 'ХНАТОБ (Опера)',
  poi_mirror: 'Дзеркальний струмінь',
  poi_shevchenko: 'Пам’ятник Шевченку',
  poi_concert: 'ККЗ «Україна»',
  poi_zoo: 'Зоопарк',
  poi_history: 'Історичний музей',
  poi_pokrov: 'Покровський собор',
  poi_uspen: 'Успенський собор',
  poi_university_old: 'Губернаторський палац',
  poi_horsovet: 'Міська рада',
  poi_pratsi: 'Палац праці',
  poi_shpil: 'Будинок зі шпилем',
  poi_puppet: 'Театр ляльок',
  poi_synagogue: 'Хоральна синагога',
  poi_derzhbank: 'Держбанк',
  poi_shev_theatre: 'Театр ім. Шевченка',
  poi_salamandra: 'Будинок «Саламандра»',
  poi_drama: 'Драматичний театр',
  poi_scientists: 'Будинок вчених',
  poi_chimera: 'Будинок з химерами',
  poi_slovo: 'Будинок «Слово»',
  poi_law: 'Юридичний університет',
  poi_khpi: 'ХПІ',
  poi_blagovest: 'Благовіщенський собор',
  poi_market: 'Центральний ринок',
  poi_mosque: 'Соборна мечеть',
  poi_station: 'Південний вокзал',
  poi_post: 'Головпоштамт',
  poi_railadm: 'Управління залізниці',
  poi_circus: 'Цирк',
  poi_fountain_k: 'Монумент Незалежності',
  poi_wheel: 'Колесо огляду',
  poi_colonnade: 'Колонада парку',
  poi_cable_p: 'Канатка «Парк»',
  poi_cable_pp: 'Канатка «Павлове Поле»',
  poi_kids_st: 'Дитяча залізниця',
  poi_dynamo: 'Стадіон «Динамо»',
  poi_spring: 'Саржин Яр (Джерело)',
  poi_tv: 'Телевежа',
  poi_bot_gh: 'Оранжерея Ботсаду',
  poi_metalist: 'Стадіон «Металіст»',
  poi_levada_st: 'Вокзал «Левада»',
  poi_hh_church: 'Озерянський храм',
  poi_foma: 'Барабашово',
  poi_dk_zal: 'ПК залізничників',

  // Squares
  poi_sq_svobody: 'Майдан Свободи',
  poi_sq_konst: 'Майдан Конституції',
  poi_sq_vokzal: 'Привокзальна площа',
  poi_sq_pavl: 'Павлівська площа',
  poi_sq_blag: 'Благовіщенська площа',
  poi_sq_rozy: 'Майдан Захисників України',
  poi_sq_opera: 'Площа біля Опери',
  poi_sq_peremoga: 'Сквер Перемоги',
  poi_sq_beketova: 'Площа арх. Бекетова',
  poi_sq_park_ent: 'Вхід у Центральний парк',
  poi_sq_stad: 'Площа біля стадіону',

  // Parks & Forests
  poi_g_shevchenko_garden: 'Сад Шевченка',
  poi_g_central_park: 'Центральний парк',
  poi_g_sarzhyn: 'Саржин Яр',
  poi_g_botgarden: 'Ботанічний сад',
  poi_g_lisopark_g: 'Лісопарк',
  poi_g_strelka_g: 'Сквер «Стрілка»',
  poi_g_victory_g: 'Сквер Перемоги',
  poi_g_theatre_g: 'Театральний сквер',
  poi_g_hydropark: 'Журавлівський гідропарк',
  poi_g_lugopark: 'Олексіївський лугопарк',
  poi_g_mash_g: 'Парк Машинобудівників',
  poi_g_molod: 'Молодіжний парк',
  poi_g_karp: 'Карпівський сад',
  poi_g_pasion_g: 'Соснова Гірка',

  // Districts
  d_centre: 'Сумська та Нагірний',
  d_const: 'Майдан Конституції',
  d_freedom: 'Майдан Свободи',
  d_shat: 'Шатилівка',
  d_kloch: 'Клочківська',
  d_podil: 'Поділ',
  d_zalop: 'Залопань',
  d_stationd: 'Вокзал',
  d_levadad: 'Левада',
  d_pavlpole: 'Павлове Поле',
  d_oleks: 'Олексіївка',
  d_saltivka: 'Салтівка',
  d_newhomesd: 'Нові Доми',
  d_industry: 'Індустріальний район',
  d_konny: 'Кінний ринок',
  d_ivanivka: 'Іванівка',
  d_shyshkivka: 'Шишківка',
  d_zhuravl: 'Журавлівка',
  d_danylivka: 'Велика Данилівка',
  d_nemyshlia: 'Немишля',
  d_panasivka: 'Панасівка',
  d_honcharivka: 'Гончарівка',
  d_khgora: 'Холодна Гора',
};

// Distance LOD rules per category
const LOD_RULES = {
  metro:    { min: 6,  inD: 12, outD: 150, max: 210, yOff: 9.5,  w: 6.4, prio: 0.55 },
  landmark: { min: 14, inD: 26, outD: 170, max: 240, yOff: 18.0, w: 7.4, prio: 0.70 },
  square:   { min: 18, inD: 32, outD: 140, max: 195, yOff: 11.5, w: 6.6, prio: 0.85 },
  park:     { min: 22, inD: 40, outD: 160, max: 220, yOff: 12.0, w: 6.6, prio: 0.90 },
  district: { min: 65, inD: 110, outD: 310, max: 420, yOff: 30.0, w: 11.0, prio: 1.05 },
  busstop:  { min: 5,  inD: 9,  outD: 42,  max: 58,  yOff: 5.2,  w: 4.8, prio: 1.35 },
};

const MAX_VISIBLE = { low: 8, medium: 14, high: 22 };
const COLS = 8;
const ROWS = 16;
const MAX_SLOTS = COLS * ROWS; // 128 badges in 1 single CanvasTexture atlas
const CELL_W = 256;
const CELL_H = 64;
const FONT = '"Segoe UI", "Roboto", system-ui, sans-serif';
const DEFAULT_ATLAS_URL = '/assets/ui/toponyms-icons.webp';
const DEFAULT_MANIFEST_URL = '/assets/ui/toponyms-icons.json';

const VERT = /* glsl */ `
attribute vec4 aUvRect;
attribute float aAlpha;
varying vec2 vUv;
varying float vAlpha;

void main() {
  vAlpha = aAlpha;
  vUv = aUvRect.xy + uv * aUvRect.zw;

  if (aAlpha <= 0.005) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  vec3 center = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
  float sx = length(vec3(instanceMatrix[0][0], instanceMatrix[0][1], instanceMatrix[0][2]));
  float sy = length(vec3(instanceMatrix[1][0], instanceMatrix[1][1], instanceMatrix[1][2]));

  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);

  float camDist = length(cameraPosition - center);
  float distScale = clamp(0.65 + camDist * 0.011, 0.75, 3.2);

  vec3 worldPos = center + right * (position.x * sx * distScale) + up * (position.y * sy * distScale);
  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

const FRAG = /* glsl */ `
uniform sampler2D uAtlas;
varying vec2 vUv;
varying float vAlpha;

void main() {
  vec4 tex = texture2D(uAtlas, vUv);
  float a = tex.a * vAlpha;
  if (a < 0.02) discard;
  gl_FragColor = vec4(tex.rgb, a);
}
`;

function polyCentroid(poly) {
  if (!poly?.length) return null;
  let sx = 0, sz = 0;
  for (let i = 0; i < poly.length; i++) {
    sx += poly[i][0];
    sz += poly[i][1];
  }
  return [sx / poly.length, sz / poly.length];
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** Resolve source rectangle {sx, sy, sw, sh} in the loaded WebP icon atlas, or null if not mapped. */
function resolveIconRect(iconAtlas, item) {
  if (!iconAtlas?.img || !iconAtlas.manifest?.icons) return null;
  const { icons, cell = 128 } = iconAtlas.manifest;
  const spec = icons[item.id] || icons[item.ref];
  if (!spec) return null;
  if (Array.isArray(spec)) {
    return { sx: spec[0] * cell, sy: spec[1] * cell, sw: cell, sh: cell };
  }
  if (typeof spec === 'object' && Number.isFinite(spec.x) && Number.isFinite(spec.y)) {
    return { sx: spec.x, sy: spec.y, sw: spec.w || cell, sh: spec.h || cell };
  }
  return null;
}

/** Load WebP image off-main-thread via createImageBitmap when supported (fallback to HTMLImageElement). */
async function loadBitmap(url) {
  const res = await fetch(url);
  if (!res.ok) return null;
  const blob = await res.blob();
  if (typeof createImageBitmap === 'function') {
    return createImageBitmap(blob);
  }
  return new Promise((resolve, reject) => {
    const objUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(objUrl); resolve(img); };
    img.onerror = (e) => { URL.revokeObjectURL(objUrl); reject(e); };
    img.src = objUrl;
  });
}

function drawBadge(g, x, y, w, h, item, iconAtlas) {
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  g.clearRect(x, y, w, h);

  const pad = 5;
  const bx = x + pad, by = y + pad, bw = w - pad * 2, bh = h - pad * 2;
  const rad = item.kind === 'district' ? 12 : bh / 2;

  let bgTop = 'rgba(28, 41, 62, 0.94)';
  let bgBot = 'rgba(14, 21, 34, 0.96)';
  let border = 'rgba(232, 190, 98, 0.96)';
  let innerRim = 'rgba(255, 246, 222, 0.20)';
  let fg = '#fff9ee';
  let accent = '#e8be62';
  let isLandmark = item.kind === 'landmark';

  if (item.kind === 'metro') {
    bgTop = 'rgba(26, 33, 48, 0.96)';
    bgBot = 'rgba(12, 16, 26, 0.98)';
    accent = METRO_LINE_COLOR[item.id] || '#1e88e5';
    border = accent;
    innerRim = 'rgba(255, 255, 255, 0.24)';
  } else if (item.kind === 'park') {
    bgTop = 'rgba(26, 66, 42, 0.94)';
    bgBot = 'rgba(14, 42, 26, 0.96)';
    border = '#86d69d';
    accent = '#86d69d';
    innerRim = 'rgba(220, 250, 228, 0.18)';
  } else if (item.kind === 'square') {
    bgTop = 'rgba(58, 43, 30, 0.94)';
    bgBot = 'rgba(34, 24, 16, 0.96)';
    border = '#f2c66d';
    accent = '#f2c66d';
    innerRim = 'rgba(255, 242, 210, 0.18)';
  } else if (item.kind === 'district') {
    bgTop = 'rgba(20, 28, 42, 0.80)';
    bgBot = 'rgba(12, 17, 26, 0.84)';
    border = 'rgba(255, 246, 224, 0.34)';
    accent = '#a8cbff';
    innerRim = 'rgba(255, 255, 255, 0.10)';
  } else if (item.kind === 'busstop') {
    bgTop = 'rgba(26, 56, 94, 0.93)';
    bgBot = 'rgba(14, 34, 62, 0.95)';
    border = '#78beff';
    accent = '#78beff';
    innerRim = 'rgba(220, 240, 255, 0.18)';
  }

  // Subtle soft drop shadow inside cell margin
  g.save();
  g.shadowColor = 'rgba(10, 14, 22, 0.42)';
  g.shadowBlur = 3.5;
  g.shadowOffsetX = 0;
  g.shadowOffsetY = 1.5;
  roundRect(g, bx, by, bw, bh, rad);
  const bgGrad = g.createLinearGradient(0, by, 0, by + bh);
  bgGrad.addColorStop(0, bgTop);
  bgGrad.addColorStop(1, bgBot);
  g.fillStyle = bgGrad;
  g.fill();
  g.restore();

  // Subtle top sheen highlight inside pill
  g.save();
  roundRect(g, bx + 1.5, by + 1.5, bw - 3, bh - 3, Math.max(1, rad - 1.5));
  g.clip();
  const gloss = g.createLinearGradient(0, by, 0, by + bh * 0.55);
  gloss.addColorStop(0, 'rgba(255, 252, 242, 0.14)');
  gloss.addColorStop(1, 'rgba(255, 252, 242, 0)');
  g.fillStyle = gloss;
  g.fillRect(bx, by, bw, bh * 0.55);
  g.restore();

  // Crisp inner hairline rim + main accent border
  roundRect(g, bx + 1.5, by + 1.5, bw - 3, bh - 3, Math.max(1, rad - 1.5));
  g.lineWidth = 1;
  g.strokeStyle = innerRim;
  g.stroke();

  if (isLandmark) {
    // Subtle outer dark edge for crisp contrast over sunlit roofs & sky
    roundRect(g, bx - 0.5, by - 0.5, bw + 1, bh + 1, rad + 0.5);
    g.lineWidth = 1;
    g.strokeStyle = 'rgba(26, 18, 8, 0.45)';
    g.stroke();
  }

  roundRect(g, bx, by, bw, bh, rad);
  g.lineWidth = item.kind === 'metro' ? 3.2 : isLandmark ? 2.4 : item.kind === 'district' ? 1.5 : 2;
  g.strokeStyle = border;
  g.stroke();

  let textLeft = bx + 16;
  const cy = by + bh / 2;

  if (item.kind !== 'district') {
    const iconRect = resolveIconRect(iconAtlas, item);
    const icx = bx + bh * 0.52;
    const ir = iconRect ? bh * 0.41 : bh * 0.34;

    if (iconRect) {
      // Composite WebP icon medallion with gentle padding inside a circular clip + double rim
      const iconPad = Math.max(1.2, ir * 0.08);
      const drawR = ir - iconPad;
      g.save();
      g.beginPath();
      g.arc(icx, cy, ir, 0, Math.PI * 2);
      const iconBg = g.createRadialGradient(icx - ir * 0.2, cy - ir * 0.25, ir * 0.1, icx, cy, ir);
      iconBg.addColorStop(0, '#fff6e2');
      iconBg.addColorStop(1, '#d9c79c');
      g.fillStyle = iconBg;
      g.fill();
      g.clip();
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = 'high';
      g.drawImage(
        iconAtlas.img,
        iconRect.sx, iconRect.sy, iconRect.sw, iconRect.sh,
        icx - drawR, cy - drawR, drawR * 2, drawR * 2,
      );
      g.restore();

      g.beginPath();
      g.arc(icx, cy, ir + 0.6, 0, Math.PI * 2);
      g.lineWidth = 0.9;
      g.strokeStyle = 'rgba(255, 248, 232, 0.55)';
      g.stroke();

      g.beginPath();
      g.arc(icx, cy, ir, 0, Math.PI * 2);
      g.lineWidth = 2.1;
      g.strokeStyle = border;
      g.stroke();
    } else {
      // Procedural vector glyph fallback (0 external assets required)
      g.beginPath();
      g.arc(icx, cy, ir, 0, Math.PI * 2);
      g.fillStyle = accent;
      g.fill();
      g.lineWidth = 1.4;
      g.strokeStyle = item.kind === 'metro' ? 'rgba(255, 255, 255, 0.72)' : 'rgba(255, 248, 228, 0.45)';
      g.stroke();

      g.fillStyle = item.kind === 'metro' ? '#ffffff' : '#141a24';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      const glyph =
        item.kind === 'metro' ? 'M' :
        item.kind === 'landmark' ? '★' :
        item.kind === 'park' ? '♣' :
        item.kind === 'square' ? '◆' : 'T';
      g.font = `800 ${Math.round(ir * 1.24)}px ${FONT}`;
      g.fillText(glyph, icx, cy + 0.8);
    }
    textLeft = bx + bh + 5;
  }

  // Fitted label text with crisp outdoor weight & subtle shadow
  const label = item.kind === 'district' ? item.label.toUpperCase() : item.label;
  const maxTextW = bx + bw - textLeft - 15;
  let size = item.kind === 'district' ? 20 : 21;
  g.font = `700 ${size}px ${FONT}`;
  const measured = g.measureText(label).width;
  if (measured > maxTextW && measured > 0) {
    size = Math.max(12, Math.floor(size * (maxTextW / measured)));
    g.font = `700 ${size}px ${FONT}`;
  }

  g.save();
  g.shadowColor = 'rgba(0, 0, 0, 0.48)';
  g.shadowBlur = 2;
  g.shadowOffsetX = 0;
  g.shadowOffsetY = 1;
  g.fillStyle = fg;
  g.textAlign = item.kind === 'district' ? 'center' : 'left';
  g.textBaseline = 'middle';
  const tx = item.kind === 'district' ? bx + bw / 2 : textLeft;
  g.fillText(label, tx, cy + 0.5);
  g.restore();

  g.restore();
}

export class ToponymSprites {
  constructor(ctx) {
    this.ctx = ctx;
    this.world = ctx.world;
    this.quality = ctx.quality || 'high';
    this.locale = ctx.locale || getLang() || 'ru';
    this.visible = true;
    this._unsubLang = onLangChange((lang) => this.setLocale(lang));
    this.group = new THREE.Group();
    this.group.name = 'toponyms';
    this._items = [];
    this._mesh = null;
    this._texture = null;
    this._canvas = null;
    this._iconAtlas = null;
    this._atlasLoadId = 0;
    this._disposed = false;
    this._alphaAttr = null;
    this._alphas = null;
    this._targets = null;
    this._nextSort = 0;
    this._dirtyAlpha = false;
    this._frustum = new THREE.Frustum();
    this._projScreen = new THREE.Matrix4();
    this._tmpV = new THREE.Vector3();

    this._collectItems();
    if (this._items.length) {
      this._buildAtlas();
      this._buildMesh();
      ctx.scene?.add(this.group);

      // Progressive non-blocking WebP icon atlas load (falls back silently if file not present yet)
      if (ctx.toponymAtlasUrl !== false) {
        this.setIconAtlas(
          ctx.toponymAtlasUrl || DEFAULT_ATLAS_URL,
          ctx.toponymManifestUrl || DEFAULT_MANIFEST_URL,
        );
      }
    }
  }

  _resolveLabel(id, fallback) {
    if (this.locale === 'uk' && KHARKIV_UK[id]) return KHARKIV_UK[id];
    return String(fallback || id)
      .replace(/^Метро\s*[«"]?([^»"]+)[»"]?$/i, '$1')
      .replace(/^Остановка\s*[«"]?([^»"]+)[»"]?$/i, '$1');
  }

  _collectItems() {
    const world = this.world;
    if (!world) return;
    const seen = new Set();
    const out = [];

    const push = (id, kind, rawName, x, z, ref = null) => {
      if (!LOD_RULES[kind] || !Number.isFinite(x) || !Number.isFinite(z)) return;
      const label = this._resolveLabel(id, rawName);
      const dedupeKey = `${kind}:${label}`;
      if (seen.has(dedupeKey)) return;
      seen.add(dedupeKey);

      const rule = LOD_RULES[kind];
      const groundY = terrainHeight(world, x, z) || 0;
      out.push({
        id,
        ref,
        kind,
        rawName,
        label,
        x,
        y: groundY + rule.yOff,
        z,
        rule,
        slot: -1,
        score: Infinity,
      });
    };

    const pois = world.pois || [];
    const order = ['metro', 'landmark', 'square', 'park', 'forest', 'busstop'];
    for (const wanted of order) {
      for (const p of pois) {
        if (p.kind !== wanted || !p.name) continue;
        if (/^poi_(yard_|park$|plaza$|square$|forest$|busstop_\d+$)/.test(p.id)) continue;
        const kind = wanted === 'forest' ? 'park' : wanted;
        push(p.id, kind, p.name, p.x, p.z, p.ref || null);
        if (out.length >= MAX_SLOTS - 26 && kind === 'busstop') break;
      }
    }

    for (const d of world.districts || []) {
      if (!d.id || d.id === 'old' || !d.poly?.length) continue;
      const c = polyCentroid(d.poly);
      if (c) push(`d_${d.id}`, 'district', d.name, c[0], c[1]);
    }

    this._items = out.slice(0, MAX_SLOTS);
    for (let i = 0; i < this._items.length; i++) this._items[i].slot = i;
  }

  /**
   * Load or swap a WebP icon sprite sheet (+ optional JSON manifest or inline manifest object)
   * and repaint the single CanvasTexture atlas once decoded.
   */
  async setIconAtlas(imageUrl, manifestOrUrl = null) {
    const loadId = ++this._atlasLoadId;
    if (!imageUrl) {
      this._releaseIconAtlas();
      if (this._items.length) this._buildAtlas();
      return false;
    }

    try {
      const manifestPromise =
        manifestOrUrl && typeof manifestOrUrl === 'object'
          ? Promise.resolve(manifestOrUrl)
          : typeof manifestOrUrl === 'string'
            ? fetch(manifestOrUrl).then((r) => (r.ok ? r.json() : null)).catch(() => null)
            : Promise.resolve(null);

      const [img, customManifest] = await Promise.all([
        loadBitmap(imageUrl).catch(() => null),
        manifestPromise,
      ]);

      if (this._disposed || loadId !== this._atlasLoadId) {
        img?.close?.();
        return false;
      }
      if (!img) return false;

      this._releaseIconAtlas();
      this._iconAtlas = {
        img,
        manifest: customManifest?.icons ? customManifest : DEFAULT_ICON_ATLAS,
      };
      if (this._items.length) this._buildAtlas();
      return true;
    } catch {
      return false;
    }
  }

  _releaseIconAtlas() {
    if (this._iconAtlas?.img?.close) {
      try { this._iconAtlas.img.close(); } catch { /* ignore */ }
    }
    this._iconAtlas = null;
  }

  _buildAtlas() {
    const low = this.quality === 'low';
    const scale = low ? 0.5 : 1; // 1024x512 on low (~2 MB VRAM), 2048x1024 on med/high (~8 MB)
    const W = COLS * CELL_W;
    const H = ROWS * CELL_H;

    if (!this._canvas) this._canvas = document.createElement('canvas');
    this._canvas.width = Math.round(W * scale);
    this._canvas.height = Math.round(H * scale);

    const g = this._canvas.getContext('2d');
    g.setTransform(scale, 0, 0, scale, 0, 0);
    g.clearRect(0, 0, W, H);

    for (const item of this._items) {
      const col = item.slot % COLS;
      const row = Math.floor(item.slot / COLS);
      drawBadge(g, col * CELL_W, row * CELL_H, CELL_W, CELL_H, item, this._iconAtlas);
    }

    if (!this._texture) {
      this._texture = new THREE.CanvasTexture(this._canvas);
      this._texture.colorSpace = THREE.SRGBColorSpace;
      this._texture.minFilter = THREE.LinearMipmapLinearFilter;
      this._texture.magFilter = THREE.LinearFilter;
      this._texture.generateMipmaps = true;
    }
    this._texture.needsUpdate = true;
  }

  _buildMesh() {
    const n = this._items.length;
    const geo = new THREE.PlaneGeometry(1, 1);
    const uvRects = new Float32Array(n * 4);
    const alphas = new Float32Array(n);
    const targets = new Float32Array(n);

    const du = 1 / COLS;
    const dv = 1 / ROWS;
    const mat4 = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scl = new THREE.Vector3();

    for (let i = 0; i < n; i++) {
      const item = this._items[i];
      const col = item.slot % COLS;
      const row = Math.floor(item.slot / COLS);
      uvRects[i * 4 + 0] = col * du;
      uvRects[i * 4 + 1] = 1 - (row + 1) * dv;
      uvRects[i * 4 + 2] = du;
      uvRects[i * 4 + 3] = dv;
      alphas[i] = 0;
      targets[i] = 0;
    }

    geo.setAttribute('aUvRect', new THREE.InstancedBufferAttribute(uvRects, 4));
    this._alphaAttr = new THREE.InstancedBufferAttribute(alphas, 1);
    this._alphaAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aAlpha', this._alphaAttr);

    const mat = new THREE.ShaderMaterial({
      uniforms: { uAtlas: { value: this._texture } },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
    });

    const mesh = new THREE.InstancedMesh(geo, mat, n);
    mesh.name = 'toponyms_instanced';
    mesh.frustumCulled = false;
    mesh.renderOrder = 10;

    const aspect = CELL_H / CELL_W;
    for (let i = 0; i < n; i++) {
      const item = this._items[i];
      pos.set(item.x, item.y, item.z);
      scl.set(item.rule.w, item.rule.w * aspect, 1);
      mat4.compose(pos, quat, scl);
      mesh.setMatrixAt(i, mat4);
    }
    mesh.instanceMatrix.needsUpdate = true;

    this._alphas = alphas;
    this._targets = targets;
    this._mesh = mesh;
    this.group.add(mesh);
  }

  _lodAlpha(dist, r) {
    if (dist <= r.min || dist >= r.max) return 0;
    if (dist < r.inD) return (dist - r.min) / Math.max(0.01, r.inD - r.min);
    if (dist > r.outD) return (r.max - dist) / Math.max(0.01, r.max - r.outD);
    return 1;
  }

  setQuality(q) {
    const prevLow = this.quality === 'low';
    this.quality = q || 'high';
    if (prevLow !== (this.quality === 'low') && this._items.length) {
      this._buildAtlas();
    }
  }

  setLocale(locale) {
    if (!locale || locale === this.locale) return;
    this.locale = locale;
    for (const item of this._items) {
      item.label = this._resolveLabel(item.id, item.rawName);
    }
    if (this._items.length) this._buildAtlas();
  }

  setVisible(on) {
    this.visible = Boolean(on);
    this.group.visible = this.visible;
  }

  update(dt, camPos) {
    if (!this.visible || !this._mesh) return;
    const cam = this.ctx.camera;
    const cp = camPos || cam?.position;
    if (!cp) return;

    const now = performance.now();
    if (now >= this._nextSort) {
      this._nextSort = now + 120;
      const cap = MAX_VISIBLE[this.quality] || MAX_VISIBLE.high;
      const skipStops = this.quality === 'low';

      if (cam) {
        this._projScreen.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
        this._frustum.setFromProjectionMatrix(this._projScreen);
      }

      const candidates = [];
      for (let i = 0; i < this._items.length; i++) {
        const it = this._items[i];
        this._targets[i] = 0;
        if (skipStops && it.kind === 'busstop') continue;

        const dx = it.x - cp.x;
        const dz = it.z - cp.z;
        const dist = Math.hypot(dx, dz);
        const a = this._lodAlpha(dist, it.rule);
        if (a <= 0.01) continue;

        if (cam) {
          this._tmpV.set(it.x, it.y, it.z);
          if (!this._frustum.containsPoint(this._tmpV)) continue;
        }

        it.score = dist * it.rule.prio;
        candidates.push({ idx: i, a, score: it.score });
      }

      candidates.sort((a, b) => a.score - b.score);
      const count = Math.min(cap, candidates.length);
      for (let k = 0; k < count; k++) {
        this._targets[candidates[k].idx] = candidates[k].a;
      }
      this._dirtyAlpha = true;
    }

    if (this._dirtyAlpha) {
      const k = 1 - Math.exp(-Math.min(dt || 0.016, 0.1) * 9);
      let anyMoving = false;
      for (let i = 0; i < this._alphas.length; i++) {
        const cur = this._alphas[i];
        const tgt = this._targets[i];
        const diff = tgt - cur;
        if (Math.abs(diff) > 0.004) {
          this._alphas[i] = cur + diff * k;
          anyMoving = true;
        } else if (cur !== tgt) {
          this._alphas[i] = tgt;
        }
      }
      this._alphaAttr.needsUpdate = true;
      this._dirtyAlpha = anyMoving;
    }
  }

  dispose() {
    this._disposed = true;
    this._unsubLang?.();
    this._unsubLang = null;
    this._atlasLoadId++;
    this._releaseIconAtlas();
    if (this._mesh) {
      this.group.remove(this._mesh);
      this._mesh.geometry.dispose();
      this._mesh.material.dispose();
      this._mesh = null;
    }
    if (this._texture) {
      this._texture.dispose();
      this._texture = null;
    }
    this._canvas = null;
    this._items.length = 0;
    this.group.parent?.remove(this.group);
  }
}
