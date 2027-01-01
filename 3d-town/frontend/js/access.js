/**
 * Who gets through a door: the client's copy of Doors.may_open (backend/sim/objects.py) and Homes.can_enter (backend/sim/homes.py).
 * Pure: no page, no three.js. tests/test_access.py asks both sides about every kind of door; change them together.
 */
const SHOP = /^([^/]+)\/door_shop~(\d+)$/;

/** 'b_012/17/door_flat', 'b_012/17/living' → 'b_012/17'; staircase, shop, street → null. */
export function flatOf(id) { const p = String(id || '').split('/'); return p.length > 2 && /^\d+$/.test(p[1]) ? `${p[0]}/${p[1]}` : null; }
/** 'b_172/door_shop~2' → 'b_172/2', 'b_172/sales~2' → 'b_172/2' when there is such a shop in the block. */
export function premiseOf(id, b) { const m = SHOP.exec(id || '') || /^([^/]+)\/[^/~]+~(\d+)$/.exec(id || ''), p = m && `${m[1]}/${m[2]}`; return (p && b?.premises?.find((q) => q.id === p)) || null; }
/** [from, to) of a public building or of a shop in a block; table = `welcome.hours`. */
export function hoursOf(table, place, use) { return (use ? table?.uses?.[use] || [8, 21] : table?.places?.[place] || table?.places?.[String(place).replace(/_\d+$/, '')]) || [0, 24]; }
const within = (h, [a, b]) => h == null || (a <= 0 && b >= 24) || (a <= h && h < b);

/**
 * q: { id, kind: 'entry'|'back'|'room', building: {id, access, premises}, at: {building, room}, home: 'house_31'|'b_012/17', keys, guest: ids, hour, hours, free(place) → nobody's }
 * → { may, zone: 'home'|'shop'|'public'|'stairs'|'inner', place, why: ''|'knock'|'hours'|'view', hours }
 */
export function doorAccess(q) {
  const b = q.building, has = (l, p) => Boolean(l && (l.has ? l.has(p) : l.includes(p))), out = { may: true, zone: 'inner', place: b.id, why: '', hours: null };
  const home = (place) => {
    out.zone = 'home'; out.place = place; if (q.home === place || has(q.keys, place) || has(q.guest, place)) return out;
    if (q.free(place)) { const v = q.hours?.view || [8, 22]; if (!within(q.hour, v)) { out.may = false; out.why = 'view'; out.hours = v; } return out; }
    out.may = false; out.why = 'knock'; return out;
  };
  const timed = (zone, place, use) => { out.zone = zone; out.place = place; out.hours = hoursOf(q.hours, place, use); if (!within(q.hour, out.hours) && !has(q.keys, place)) { out.may = false; out.why = 'hours'; } return out; };
  if (b.access === 'flats') {
    const flat = flatOf(q.id); if (flat) { if (flatOf(q.at?.room) === flat) { out.place = flat; return out; } return home(flat); }
    if (q.kind !== 'entry' && q.kind !== 'back') return out;
    const shop = premiseOf(q.id, b); if (q.at?.building === b.id) { out.zone = shop ? 'shop' : 'stairs'; return out; }
    if (shop) return timed('shop', shop.id, shop.use); out.zone = 'stairs'; return out;
  }
  if ((q.kind !== 'entry' && q.kind !== 'back') || q.at?.building === b.id) return out;
  return b.access === 'public' || b.id.startsWith('pub_') ? timed('public', b.id) : home(b.id);
}
