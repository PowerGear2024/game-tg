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
  g.save();
  g.beginPath();
  g.arc(px, py, r - 1, 0, Math.PI * 2);
  g.fillStyle = '#0e1726';
  g.fill();
  g.clip();
  g.drawImage(img, slot[0] * cell, slot[1] * cell, cell, cell, px - r, py - r, size, size);
  g.restore();

  g.beginPath();
  g.arc(px, py, r - 1, 0, Math.PI * 2);
  g.strokeStyle = rimColor || '#fff6e2';
  g.lineWidth = Math.max(1.8, size / 13);
  g.stroke();
  return true;
}
