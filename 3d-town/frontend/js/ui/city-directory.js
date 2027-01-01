import { h, icon, clear } from './dom.js';
import { getLang } from '../i18n.js';
import { filterCatalogue, hasMapPosition } from './kharkiv-catalog.js';

const ml = (uk, ru, en) => getLang() === 'uk' ? uk : getLang() === 'en' ? en : ru;
export const catalogueStatus = (p) => p.catalogPlace
  ? p.game?.unit ? ml('Є приміщення в місті', 'Есть помещение в городе', 'Premises in town')
    : p.game ? ml('Об’єкт у місті', 'Объект в городе', 'Place in town')
      : p.mapped ? ml('Орієнтир на мапі', 'Ориентир на карте', 'Approximate map location') : ml('У довіднику', 'В справочнике', 'Directory entry')
  : p.sim3d ? ml('Є в 3D', 'Есть в 3D', 'Live in 3D') : p.mapped ? ml('На мапі', 'На карте', 'On the map') : ml('У довіднику', 'В справочнике', 'Directory entry');

export function openCityDirectory(map, initial = 'places', initialKind = '') {
  const choices = [
    ['places', ml('Заклади', 'Заведения', 'Places'), map.catalogue.places],
    ['routes', ml('Маршрути', 'Маршруты', 'Routes'), map.catalogue.routes],
    ['stations', ml('Станції метро', 'Станции метро', 'Metro stations'), map.catalogue.stations],
  ];
  let tab = initial, kind = initialKind;
  const input = h('input', { type: 'search', placeholder: ml('Назва, адреса або номер', 'Название, адрес или номер', 'Name, address or number'), 'aria-label': ml('Пошук у довіднику', 'Поиск в справочнике', 'Search directory'), on: { input: () => render(), keydown: (e) => { e.stopPropagation(); if (e.key === 'Escape') map._hideFind(); } } });
  const tabs = h('div.citydir__tabs', { role: 'tablist' }), filters = h('div.citydir__filters'), count = h('p.citydir__count', { role: 'status', 'aria-live': 'polite' }), list = h('div.citydir__list.scroll');
  const kinds = {
    places: [['', ml('Усі заклади', 'Все заведения', 'All places')], ['market', ml('Ринки', 'Рынки', 'Markets')], ['cafe', ml('Кафе', 'Кафе', 'Cafes')], ['grocery', ml('Магазини', 'Магазины', 'Shops')], ['mall', ml('ТРЦ', 'ТРЦ', 'Malls')]],
    routes: [['', ml('Увесь транспорт', 'Весь транспорт', 'All transit')], ['metro', ml('Метро', 'Метро', 'Metro')], ['tram', ml('Трамваї', 'Трамваи', 'Trams')], ['trolley', ml('Тролейбуси', 'Троллейбусы', 'Trolleybuses')], ['bus', ml('Автобуси', 'Автобусы', 'Buses')], ['marshrutka', ml('Маршрутки', 'Маршрутки', 'Marshrutkas')]],
    stations: [['', ml('Усі лінії', 'Все линии', 'All lines')], ...map.catalogue.routes.filter((r) => r.metroLine).map((r) => [r.id, r.name])],
  };
  const render = () => {
    const source = choices.find(([id]) => id === tab)[2], result = filterCatalogue(source, input.value, tab === 'stations' ? '' : kind).filter((p) => tab !== 'stations' || !kind || p.lineId === kind);
    count.textContent = `${result.length} / ${source.length}`;
    clear(list, result.length ? result.map((p) => h('button.citydir__item', { click: () => { map._hideFind(); map.selectCatalogue(p); } },
      icon(p.kind === 'metro' ? 'metro' : p.catalogPlace ? p.kind === 'cafe' ? 'it-coffee' : 'basket' : 'it-tram'),
      h('span.grow', h('b', p.name), h('small', p.catalogPlace ? p.address : p.khMetro ? p.lineName : p.to), h('span.citydir__status', catalogueStatus(p))), icon(hasMapPosition(p) ? 'pin' : 'info')))
      : h('p.citydir__empty', ml('Нічого не знайдено', 'Ничего не найдено', 'No matches')));
  };
  const controls = () => {
    clear(tabs, choices.map(([id, label, records]) => h('button', { role: 'tab', 'aria-selected': String(tab === id), cls: tab === id ? 'on' : '', click: () => { tab = id; kind = ''; input.value = ''; controls(); render(); list.scrollTop = 0; } }, `${label} · ${records.length}`)));
    clear(filters, h('select', { 'aria-label': ml('Тип або лінія', 'Тип или линия', 'Type or line'), on: { change: (e) => { kind = e.target.value; render(); list.scrollTop = 0; } } }, kinds[tab].map(([value, label]) => h('option', { value, selected: value === kind }, label))));
  };
  map._again = render;
  clear(map.find, h('div.citydir', h('div.citydir__head', h('b', ml('Харків · довідник', 'Харьков · справочник', 'Kharkiv directory')), h('button.x', { 'aria-label': ml('Закрити', 'Закрыть', 'Close'), click: () => map._hideFind() }, icon('close'))), tabs, h('div.citydir__tools', input, filters), count, list,
    h('p.citydir__note', ml('Заклади: 01.01.2027. Транспорт: 12.2026; схеми умовні. Актуальну роботу й рух уточнюйте у закладу або перевізника.', 'Заведения: 01.01.2027. Транспорт: 12.2026; схемы условные. Актуальную работу и движение уточняйте у заведения или перевозчика.', 'Places: Jan 2027. Transit: Dec 2026; schematic routes. Check current service with the venue or operator.'))));
  map.find.hidden = false; clear(map.tip); controls(); render(); input.focus();
}
