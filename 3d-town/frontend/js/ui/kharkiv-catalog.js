/** City directory: reference entries never acquire invented game coordinates. */
import places from '../../../shared/kharkiv_places.json' with { type: 'json' };
import transit from '../../../shared/kharkiv_transit.json' with { type: 'json' };

export const hasMapPosition = (p) => Number.isFinite(p?.x) && Number.isFinite(p?.z);
export const normalizeSearch = (s) => String(s ?? '').toLowerCase().replace(/ё/g, 'е').replace(/['’ʼ`]/g, '').replace(/[№«».,:()\-–—]/g, ' ').replace(/\s+/g, ' ').trim();
const WORDS = {
  market: 'ринок ринки рынок рынки базар market', mall: 'трц тц торговий торговый центр mall',
  grocery: 'продукти продукты супермаркет магазин крамниця grocery supermarket shop', cafe: 'кафе кавярня кофейня кава кофе cafe coffee',
  tram: 'трамвай трамваї трамваи tram транспорт', trolley: 'тролейбус троллейбус тролейбуси trolleybus транспорт',
  bus: 'автобус автобуси автобусы bus транспорт', marshrutka: 'маршрутка маршрутки маршрутне таксі маршрутное такси marshrutka minibus транспорт',
  metro: 'метро станція станция metro subway транспорт',
};
const ALIASES = { khv_nikolsky: 'никольский нікольський nikolsky', khv_dafi: 'дафи дафі dafi', khv_klass_salt: 'класс клас', khv_klass_295: 'класс клас', khv_silpo: 'сильпо сільпо silpo', khv_tavria: 'таврия таврія', khv_sumsky_market: 'сумской сумський', khv_central_market: 'центральный благовещенский благбаз', khv_kinny_market: 'конный кінний', khv_rost: 'рост рост центральный' };

export const catalogueSearchText = (p) => normalizeSearch([p.name, p.nameRu, p.address, p.game?.address, p.to, p.n, p.lineName, p.lineNameRu, p.transfer, WORDS[p.kind], ALIASES[p.id]].filter(Boolean).join(' '));

export function filterCatalogue(records, query = '', kind = '') {
  const tokens = normalizeSearch(query).split(' ').filter(Boolean);
  return records.filter((p) => {
    if (kind && p.kind !== kind) return false;
    const text = catalogueSearchText(p);
    return tokens.every((t) => /^\d+$/.test(t) ? new RegExp(`(^|\\D)${t}(\\D|$)`).test(text) : text.includes(t));
  });
}

export function makeCityCatalogue(world) {
  if (!(world.transit || []).some((r) => r.id === 'metro')) return { places: [], routes: [], stations: [] };
  const bounds = world.bounds, inside = (p) => hasMapPosition(p) && (!bounds || p.x >= bounds[0] && p.x <= bounds[2] && p.z >= bounds[1] && p.z <= bounds[3]);
  const venues = places.places.map((p) => {
    const position = p.game || p.map, mapped = inside(position);
    return { ...p, cat: p.kind === 'grocery' ? 'food' : p.kind, catalogPlace: true, approximate: !p.game, ...(mapped ? { x: position.x, z: position.z } : {}), mapped };
  });
  const live = new Map((world.transit || []).map((r) => [r.id, r]));
  const surface = [...transit.trams, ...transit.trolleys, ...transit.buses, ...(transit.marshrutkas || [])].map((r) => {
    const id = r.kind === 'tram' ? `t${r.n}` : r.kind === 'trolley' ? `tb${r.n}` : r.kind === 'marshrutka' ? `marsh_${r.n}` : `bus_${r.n}`;
    const game = live.get(id), pts = r.path || [], mid = pts[Math.floor(pts.length / 2)];
    return { ...r, cat: 'ride', khRoute: true, sim3d: Boolean(game), gameRouteId: game?.id, gameTo: game?.to, ...(mid ? { x: mid[0], z: mid[1] } : {}), mapped: pts.length >= 2 };
  });
  const gameMetro = new Map((live.get('metro')?.stops || []).map((s) => [s.id, s]));
  const transfers = { m_istmuz: 'm_konst', m_derzhprom: 'm_univer', m_metrobud: 'm_sport' };
  const stations = transit.metro.flatMap((line) => line.stations.map((st, order) => {
    const game = gameMetro.get(transfers[st.id] || st.id), position = game || st;
    return { ...st, ...(hasMapPosition(position) ? { x: position.x, z: position.z } : {}), kind: 'metro', cat: 'ride', metro: true, khMetro: true,
      sim3d: Boolean(game), mapped: inside(position), lineId: line.id, lineName: line.name, lineNameRu: line.nameRu, lineColor: line.color, order };
  }));
  const metro = transit.metro.map((line) => {
    const stops = stations.filter((s) => s.lineId === line.id), pts = stops.filter((s) => s.mapped).map((s) => [s.x, s.z]), mid = pts[Math.floor(pts.length / 2)];
    return { ...line, kind: 'metro', cat: 'ride', khRoute: true, metroLine: true, sim3d: false, path: pts, stationCount: stops.length,
      to: `${stops[0].name} — ${stops.at(-1).name}`, mapped: pts.length >= 2, ...(mid ? { x: mid[0], z: mid[1] } : {}) };
  });
  return { places: venues, routes: [...metro, ...surface], stations };
}
