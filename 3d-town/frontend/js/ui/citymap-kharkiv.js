/**
 * Kharkiv 2D map helper for frontend/js/ui/citymap.js:
 * - Draws circular WebP landmark/park medallions from /assets/ui/toponyms-icons.webp (8x8 = 64 icons)
 * - Localizes district, metro, landmark, square, and park names to Ukrainian (uk)
 */
import { getLang } from '../i18n.js';
import { DEFAULT_ICON_ATLAS, KHARKIV_UK } from './toponyms.js';

const ATLAS_URL = '/assets/ui/toponyms-icons.webp';

export const KHARKIV_MAP_UK = {
  ...KHARKIV_UK,
  // Districts (by Russian name fallback when area id is absent)
  'Старый квартал': 'Старий квартал',
  'Алексеевка': 'Олексіївка',
  'Павлово Поле': 'Павлове Поле',
  'Шатиловка': 'Шатилівка',
  'Шишковка': 'Шишківка',
  'Большая Даниловка': 'Велика Данилівка',
  'Ивановка': 'Іванівка',
  'Клочковская': 'Клочківська',
  'Панасовка': 'Панасівка',
  'Холодная Гора': 'Холодна Гора',
  'Гончаровка': 'Гончарівка',
  'Вокзал': 'Вокзал',
  'Залопань': 'Залопань',
  'Центр': 'Центр',
  'Нагорный район': 'Нагірний район',
  'Сумская': 'Сумська',
  'Площадь Свободы': 'Майдан Свободи',
  'Подол и Журавлёвка': 'Поділ і Журавлівка',
  'Подол': 'Поділ',
  'Журавлёвка': 'Журавлівка',
  'Крепость': 'Фортеця',
  'Левада и Цирк': 'Левада і Цирк',
  'Конный рынок': 'Кінний ринок',
  'Салтовка': 'Салтівка',
  'Немышля': 'Немишля',
  'Новые Дома': 'Нові Будинки',
  'Индустриальный район': 'Індустріальний район',
  'Барабашово': 'Барабашово',
  'Москалёвка': 'Москалівка',
  'Сокольники': 'Сокільники',
  'Лесопарк': 'Лісопарк',
  'Частный сектор': 'Приватний сектор',
};

let _atlas = null;
let _loading = false;
const _waiters = new Set();

function ensureAtlas(redraw) {
  if (_atlas) return _atlas;
  if (typeof redraw === 'function') _waiters.add(redraw);
  if (_loading) return null;
  _loading = true;
  const img = new Image();
  img.decoding = 'async';
  img.onload = () => {
    _atlas = img;
    for (const fn of _waiters) {
      try { fn(); } catch { /* ignore */ }
    }
    _waiters.clear();
  };
  img.onerror = () => { _waiters.clear(); };
  img.src = ATLAS_URL;
  return null;
}

/**
 * Localizes a Kharkiv district, metro station, landmark, or park name.
 */
export function localizeKharkiv(id, fallback, lang = getLang()) {
  if (lang === 'uk') {
    if (id && KHARKIV_MAP_UK[id]) return KHARKIV_MAP_UK[id];
    if (id && KHARKIV_MAP_UK[`d_${id}`]) return KHARKIV_MAP_UK[`d_${id}`];
    if (fallback && KHARKIV_MAP_UK[fallback]) return KHARKIV_MAP_UK[fallback];
  }
  return fallback || id || '';
}

/**
 * Draws a circular WebP medallion from toponyms-icons.webp if the POI has an icon slot.
 * Returns true if drawn, false if caller should fall back to standard SVG sign().
 */
export function drawAtlasPin(g, poi, px, py, size, rimColor, redraw) {
  const slot = DEFAULT_ICON_ATLAS.icons[poi?.id] || (poi?.ref && DEFAULT_ICON_ATLAS.icons[poi.ref]);
  if (!slot) return false;
  const img = ensureAtlas(redraw);
  if (!img) return false;

  const r = size / 2;
  const cell = DEFAULT_ICON_ATLAS.cell || 128;
  const outerR = Math.max(1, r - 0.8);
  const outerW = Math.max(1.6, size * 0.085);
  const innerW = Math.max(1.3, size * 0.068);
  const innerR = Math.max(1, outerR - outerW * 0.65);
  const clipR = Math.max(1, innerR - innerW * 0.45);
  const pad = Math.max(1.0, clipR * 0.08);
  const drawR = clipR - pad;

  // Soft drop-shadow + warm ivory backing disc
  g.save();
  g.shadowColor = 'rgba(28, 18, 10, 0.36)';
  g.shadowBlur = Math.max(3, size * 0.2);
  g.shadowOffsetX = 0;
  g.shadowOffsetY = Math.max(1.2, size * 0.08);
  g.beginPath();
  g.arc(px, py, outerR, 0, Math.PI * 2);
  g.fillStyle = '#fff7e6';
  g.fill();
  g.restore();

  // Deep slate-navy medallion backdrop + padded isometric icon crop
  g.save();
  g.beginPath();
  g.arc(px, py, clipR, 0, Math.PI * 2);
  const bg = g.createRadialGradient(px - clipR * 0.2, py - clipR * 0.28, clipR * 0.1, px, py, clipR);
  bg.addColorStop(0, '#22324a');
  bg.addColorStop(1, '#0d1522');
  g.fillStyle = bg;
  g.fill();
  g.clip();
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(
    img,
    slot[0] * cell, slot[1] * cell, cell, cell,
    px - drawR, py - drawR, drawR * 2, drawR * 2,
  );

  // Subtle top glass sheen highlight
  const sheen = g.createLinearGradient(px, py - clipR, px, py + clipR * 0.15);
  sheen.addColorStop(0, 'rgba(255, 250, 236, 0.26)');
  sheen.addColorStop(0.5, 'rgba(255, 250, 236, 0.07)');
  sheen.addColorStop(1, 'rgba(255, 250, 236, 0)');
  g.beginPath();
  g.ellipse(px, py - clipR * 0.38, clipR * 0.86, clipR * 0.52, 0, 0, Math.PI * 2);
  g.fillStyle = sheen;
  g.fill();
  g.restore();

  // Crisp double rim: warm ivory outer ring + tinted category/gold inner ring
  g.save();
  g.beginPath();
  g.arc(px, py, outerR, 0, Math.PI * 2);
  g.strokeStyle = '#fff7e6';
  g.lineWidth = outerW;
  g.stroke();

  g.beginPath();
  g.arc(px, py, innerR, 0, Math.PI * 2);
  g.strokeStyle = rimColor || '#e0b050';
  g.lineWidth = innerW;
  g.stroke();
  g.restore();
  return true;
}
