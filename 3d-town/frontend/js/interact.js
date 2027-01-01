/** Everything the player can do nearby: best target search, Russian prompts, access explanations, tap picking and tap-to-walk paths. */

import { doorAccess, flatOf, premiseOf } from './access.js';

const REACH = 1.55;          // client limit; the server allows 1.8 m
const TALK_REACH = 2.3;
const CELL = 4;
const key = (cx, cz) => cx * 8192 + cz;
const key2 = (o) => key(Math.floor(o.x / CELL), Math.floor(o.z / CELL));

/** kind → [icon, label, sound]. The first matching rule wins; Interact.label is the fallback. */
const KINDS = [
  [/^quest_/, 'hand', 'Взять', 'open'],
  [/^bed$|^bunk|crib|sleep/, 'bed', 'Лечь спать', 'sit'],
  [/patient|hospital|exam/, 'health', 'Прилечь', 'sit'],
  [/chess/, 'star', 'Сыграть в шахматы', 'sit'],
  [/^swing/, 'smile', 'Качаться', 'sit'],
  [/^slide/, 'smile', 'Скатиться с горки', 'jump'],
  [/seesaw|carousel|spring_horse|climber|trampoline|sandbox|toys/, 'smile', 'Играть', 'jump'],
  [/^(sit|log|picnic|cafe|busstop|garden_set)$|sofa|chair|stool|bench|seat/, 'sit', 'Сесть', 'sit'],
  [/fridge/, 'basket', 'Открыть холодильник', 'fridge'],
  [/stove|oven|grill|cook|bbq/, 'pot', 'Готовить', 'cook'],
  [/coffee/, 'pot', 'Сварить кофе', 'cook'],
  [/^sink|^drink|vending/, 'thirst', 'Попить', 'water'],
  [/wash_hands|washface/, 'hygiene', 'Умыться', 'water'],
  [/shower|^bath/, 'hygiene', 'Помыться', 'water'],
  [/toilet/, 'hygiene', 'Туалет', 'water'],
  [/washing|laundry/, 'hygiene', 'Постирать', 'water'],
  [/^well/, 'thirst', 'Попить воды', 'water'],
  [/fountain/, 'thirst', 'Освежиться у фонтана', 'water'],
  [/^tv/, 'tv', 'Телевизор', 'switch'],
  [/computer/, 'tv', 'Компьютер', 'switch'],
  [/^(light|lamp|switch)/, 'light', 'Включить свет', 'switch'],
  [/fire/, 'fire', 'Огонь', 'switch'],
  [/wardrobe|dresser|mirror|vanity/, 'hanger', 'Переодеться', 'open'],
  [/^chest|storage/, 'chest', 'Открыть сундук', 'open'],
  [/book|library|read/, 'book', 'Почитать', 'open'],
  [/piano|guitar|music|stage/, 'music', 'Сыграть музыку', 'open'],
  [/easel|paint/, 'hand', 'Рисовать', 'open'],
  [/telescope|viewpoint|scope|statue/, 'eye', 'Посмотреть', 'open'],
  [/treadmill|weights/, 'energy', 'Потренироваться', 'open'],
  [/^fish|rod/, 'fish', 'Ловить рыбу', 'water'],
  [/^garden|crop|water_|planter|greenhouse|^flowers/, 'leaf', 'Ухаживать за растениями', 'water'],
  [/berry|bush|apple|gather|pick|mushroom|^wood|coop|herb/, 'basket', 'Собрать', 'open'],
  [/shop|cash|counter|stall|kiosk|buy|display/, 'bag', 'Купить', 'open'],
  [/reception|clinic|doctor/, 'health', 'Обратиться за помощью', 'open'],
  [/notice|board/, 'scroll', 'Доска объявлений', 'open'],
  [/mail|post|parcel/, 'mail', 'Почта', 'open'],
  [/^bus/, 'clock', 'Ждать автобус', 'open'],
  [/memorial/, 'heart', 'Почтить память', 'open'],
  [/^work|^field|repair|bench$|tool|hammer|site|scaffold|mixer|anvil/, 'hammer', 'Поработать', 'hammer'],
  [/aquarium|bird_cage|pet_bowl|feed/, 'heart', 'Покормить', 'open'],
  [/dance|bandstand/, 'dance', 'Танцевать', 'open'],
];
const style = (kind) => KINDS.find((k) => k[0].test(kind)) || [null, 'hand', null, 'open'];
const isLight = (k) => /^(light|lamp|switch|light_switch)$/.test(k);

const OWN_WHY = [
  [/bed|sleep|bunk/, 'Спать можно только в своём доме'],
  [/shower|bath/, 'Мыться можно только в своём доме'],
  [/wardrobe|dresser|vanity/, 'Переодеваться можно только в своём доме'],
  [/fridge|chest/, 'Чужое брать нельзя'],
];

export class Interactions {
  /**
   * o: { world, physics, residents: Map id→resident, home(): {buildingId, unit, bed, owners}|null, keys(), guests() → ids, hour(), hours() → welcome.hours, doorState(id)→{open,locked}, object(id)→state,
   *      entities(): Map id→entity{x,y,z,kind,name,anim}, selfId() }
   */
  constructor(o) {
    Object.assign(this, o);
    this.items = [];
    this.grid = new Map();
    this.byId = new Map();
    this.doors = new Map();
    this.rooms = new Map();
    this.buildings = new Map();
    this.taken = new Map();         // 'interactId#slot' → who
    this.absent = new Set();        // empty plots and unfinished houses: no doors, nothing to use
    this.hidden = new Set(); this.parts = new Map();
    const all = this.addPart('world', this.world, this.world.buildings || []); while (!all.next().done);
    this.best = null;
    this._prompt = {};
  }

  /** Generator, one building per step: things to use, doors and rooms of one piece of the map. The physics must know the piece already. */
  /** inner: the buildings are only opened storeys of houses that are here already. */
  *addPart(key, part, buildings, inner = false) {
    const own = { items: [], doors: [], rooms: [], buildings: inner ? [] : buildings.map((b) => b.id) }; this.parts.set(key, own);
    const take = (n) => { for (let i = n; i < this.items.length; i++) { const o = this.items[i]; own.items.push(o); this._cell(o, o.x, o.z); } };
    if (!inner) for (const b of buildings) this.buildings.set(b.id, b);
    let n = this.items.length; for (const it of part.interact || []) this._add(it, null); take(n); yield;
    for (const b of buildings) yield* this._house(b, own, take);
  }
  *_house(b, own, take) {
    const c = Math.cos(b.rotY || 0), s = Math.sin(b.rotY || 0), n = this.items.length;
    for (const L of b.levels || []) for (const r of L.rooms || []) if (!this.rooms.has(r.id)) { this.rooms.set(r.id, { ...r, building: b, level: L.level }); own.rooms.push(r.id); }
    for (const it of b.interact || []) this._add(it, b);
    take(n); yield; const n1 = this.items.length;
    for (const _ of this._switches(b)) yield; take(n1); yield;
    for (const d of b.doors || []) {
      const r = (d.rotY || 0) + (b.rotY || 0), o = { type: 'door', id: d.id, d, b, building: b.id, level: d.level || 0, x: b.x + d.x * c + d.z * s, y: d.y, z: b.z - d.x * s + d.z * c, rotY: r, cos: Math.cos(r), sin: Math.sin(r), w: d.w };
      this.doors.set(d.id, o); own.doors.push(o); this._cell(o, o.x, o.z);
    }
  }
  removePart(key) {
    const own = this.parts.get(key); if (!own) return; this.parts.delete(key);
    const gone = new Set([...own.items, ...own.doors]);
    for (const o of gone) { const k = key2(o), l = this.grid.get(k); if (l) { const q = l.filter((e) => !gone.has(e)); if (q.length) this.grid.set(k, q); else this.grid.delete(k); } }
    this.items = this.items.filter((o) => !gone.has(o));
    for (const o of own.items) if (this.byId.get(o.id) === o) this.byId.delete(o.id);
    for (const d of own.doors) this.doors.delete(d.id); for (const id of own.rooms) this.rooms.delete(id); for (const id of own.buildings) this.buildings.delete(id);
    if (gone.has(this.best)) this.best = null;
  }

  _add(it, b) {
    const c = b ? Math.cos(b.rotY || 0) : 1, s = b ? Math.sin(b.rotY || 0) : 0, X = b ? b.x : 0, Z = b ? b.z : 0, R = b ? b.rotY || 0 : 0;
    const wx = (x, z) => X + x * c + z * s, wz = (x, z) => Z - x * s + z * c;
    const o = {
      type: 'use', id: it.id, kind: it.kind || '', label: it.label, ref: it.ref, building: it.b || b?.id || null, level: it.level || 0,
      own: (it.tags || []).includes('own'), tags: it.tags || [], act: (it.tags || []).includes('bed') ? 'bed' : (it.tags || []).includes('patient') ? 'patient' : it.kind || '', x: wx(it.x, it.z), y: it.y || 0, z: wz(it.x, it.z), rotY: (it.rotY || 0) + R, slots: [],
    };
    for (const q of it.slots || []) {
      const hasA = q.ax != null && q.az != null;
      o.slots.push({ x: wx(q.x, q.z), y: q.y ?? o.y, z: wz(q.x, q.z), rotY: (q.rotY || 0) + R, pose: q.pose, ax: hasA ? wx(q.ax, q.az) : o.x, az: hasA ? wz(q.ax, q.az) : o.z });
    }
    // The thing itself: what the eye (and a finger) aims at.
    const s0 = o.slots[0];
    o.ox = s0 ? s0.x : o.x + Math.sin(o.rotY) * 0.55; o.oz = s0 ? s0.z : o.z + Math.cos(o.rotY) * 0.55;
    // `b` is also set for things in the yard; only what really stands inside is private and storey-bound.
    o.indoor = Boolean(b) || Boolean(o.building && this.buildings.has(o.building) && this.physics.locate(o.x, o.y + 0.05, o.z)[0] === o.building);
    o.off = this.hidden.has(o.ref);
    this.items.push(o); this.byId.set(o.id, o);
    return o;
  }
  /** Houses have lamps but no switch objects: put a virtual one beside the first door of every such room. */
  *_switches(b) {
    const have = new Set((b.interact || []).filter((i) => isLight(i.kind)).map((i) => i.ref)), lit = new Set((b.lights || []).filter((l) => l.kind !== 'exterior').map((l) => l.room));
    const put = (room, x, y, z, level) => { if (!lit.has(room) || have.has(room)) return; have.add(room); this._add({ id: `light:${room}`, kind: 'light', ref: room, level, x, y, z, rotY: 0, tags: [] }, b); };
    for (const d of b.doors || []) for (const side of [1, -1]) {
      const c = Math.cos(d.rotY || 0), s = Math.sin(d.rotY || 0), lx = d.x + s * side * 0.7 + c * 0.35, lz = d.z + c * side * 0.7 - s * 0.35;
      const [wx, wz] = this.physics.toWorld ? this.physics.toWorld(b.id, lx, lz) : [0, 0], room = this.physics.locate(wx, d.y + 0.05, wz)[2];
      if (room) put(room, lx, d.y, lz, d.level || 0);
      if (side < 0) yield;
    }
    for (const l of b.lights || []) if (l.room) put(l.room, l.x, b.levels?.find((q) => q.level === l.level)?.y ?? 0.2, l.z, l.level || 0);
  }
  /** Quest things appear and vanish at run time: object messages with ids 'q:...'. Returns true when the set changed. */
  setDynamic(id, st, pid) {
    const old = this.byId.get(id), on = !st.gone && st.x != null && (!st.players || st.players.some((q) => [].concat(pid).some((v) => String(v) === String(q).replace(/^p:/, ''))));
    if (old) {
      if (on && old.x === st.x && old.z === st.z && old.label === st.label) return false;
      this.byId.delete(id); this.items.splice(this.items.indexOf(old), 1);
      for (const l of this.grid.values()) { const i = l.indexOf(old); if (i >= 0) l.splice(i, 1); }
    }
    if (on) { const o = this._add({ id, kind: st.kind || `quest_${st.dyn || 'spot'}`, label: st.label, x: st.x, y: st.y || 0, z: st.z, rotY: st.rotY || 0, ref: id, tags: st.kind ? [] : ['quest'] }, null); o.quest = !st.kind; if (st.kind) o.hint = st.hint || ''; o.ox = o.x; o.oz = o.z; this._cell(o, o.x, o.z); }
    return on || Boolean(old);
  }
  /** A thing that is not there for now (the fountain under the New Year tree) offers nothing. */
  hideRef(ref, on) { if (on) this.hidden.add(ref); else this.hidden.delete(ref); for (const o of this.items) if (o.ref === ref) o.off = on; }
  _cell(o, x, z) {
    const k = key(Math.floor(x / CELL), Math.floor(z / CELL));
    if (!this.grid.has(k)) this.grid.set(k, []);
    this.grid.get(k).push(o);
  }

  // ---- slots ----
  setSlot(id, slot, who) { this.freeOf(who); this.taken.set(`${id}#${slot}`, who); }
  freeOf(who) { for (const [k, w] of this.taken) if (w === who) this.taken.delete(k); }
  clearSlots() { this.taken.clear(); }
  isTaken(id, i) { const w = this.taken.get(`${id}#${i}`); return Boolean(w && w !== this.selfId()); }
  _nearSlot(o, x, z) {
    let best = -1, bd = Infinity;
    for (let i = 0; i < o.slots.length; i++) {
      if (this.isTaken(o.id, i)) continue;
      const s = o.slots[i], d = Math.min(Math.hypot(s.ax - x, s.az - z), Math.hypot(s.x - x, s.z - z));
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  // ---- search ----
  /** p: {x,y,z,rot,building,level}. Returns the best candidate or null. */
  find(p) {
    const fx = Math.sin(p.rot), fz = Math.cos(p.rot);
    let best = null, bs = Infinity;
    const rate = (o, d, ox, oz, bias, reach) => {
      const vx = ox - p.x, vz = oz - p.z, l = Math.hypot(vx, vz), face = l > 0.15 ? (vx * fx + vz * fz) / l : 1;
      if (face < -0.35 && d > 0.7) return;
      const s = d / reach + (1 - face) * 0.42 + bias - (o === this.best ? 0.12 : 0); // the current one is sticky, no flicker
      if (s < bs && this._reachable(p, o, ox, oz)) { bs = s; best = o; }
    };
    const cx = Math.floor(p.x / CELL), cz = Math.floor(p.z / CELL);
    for (let i = cx - 1; i <= cx + 1; i++) for (let j = cz - 1; j <= cz + 1; j++) {
      const list = this.grid.get(key(i, j));
      if (list) for (const o of list) {
        if (o.off || o.kind === 'metro' || Math.abs(o.y - p.y) > 1.1 || (o.building && this.absent.has(o.building))) continue;
        if (o.type === 'door') {
          const d = Math.hypot(o.x - p.x, o.z - p.z);
          if (d < REACH + 0.1) rate(o, d, o.x, o.z, this.doorState(o.id).open ? 0.75 : -0.06, REACH);
        } else {
          let d = Math.hypot(o.x - p.x, o.z - p.z), tx = o.ox, tz = o.oz;
          for (const s of o.slots) {
            const ds = Math.min(Math.hypot(s.ax - p.x, s.az - p.z), Math.hypot(s.x - p.x, s.z - p.z));
            if (ds < d) { d = ds; tx = s.x; tz = s.z; }
          }
          if (d < REACH) rate(o, d, tx, tz, isLight(o.kind) ? 0.34 : o.quest ? -0.7 : 0, REACH);
        }
      }
    }
    const me = this.selfId();
    for (const e of this.entities().values()) {
      if (e.id === me || e.kind === 'car' || Math.abs(e.y - p.y) > 1.2) continue;
      const d = Math.hypot(e.x - p.x, e.z - p.z), r = e.kind === 'pet' ? 1.7 : TALK_REACH;
      if (d < r) rate(e, d, e.x, e.z, e.kind === 'npc' ? -0.05 : e.kind === 'pet' ? 0.12 : 0.22, r);
    }
    this.best = best;
    return best;
  }

  /** No reaching through walls. */
  _reachable(p, o, ox, oz) {
    if (o.type === 'door') return true;
    if (o.type === 'use' && (o.indoor ? o.building !== p.building : Boolean(p.building) && Math.hypot(o.x - p.x, o.z - p.z) > 0.6)) return false;
    const L = Math.hypot(ox - p.x, oz - p.z);
    if (L < 0.5) return true;
    // Aim at the free approach point for objects (they may stand in their own collider), at the body for people.
    let tx = o.type === 'use' ? o.x : ox, tz = o.type === 'use' ? o.z : oz;
    if (o.type === 'use') for (const s of o.slots) if (Math.hypot(s.ax - p.x, s.az - p.z) < Math.hypot(tx - p.x, tz - p.z)) { tx = s.ax; tz = s.az; }
    const y = p.y + 1.25;
    return this.physics.lineClear(p.x, y, p.z, tx, y, tz, 0);
  }

  // ---- prompts ----
  ownerNames(bid) {
    const names = this.home()?.owners?.[bid];
    if (names?.length) return names;
    return (this.buildings.get(bid)?.owners || []).map((id) => this.residents.get(id)?.name || id);
  }
  houseTitle(bid) {
    const b = this.buildings.get(bid);
    if (!b) return '';
    if (this.home()?.buildingId === bid) return 'Ваш дом';
    if (b.access === 'public') return b.name || b.address || '';
    const n = this.ownerNames(bid);
    return n.length ? `Хозяева: ${n.join(', ')}` : b.address || b.name || '';
  }

  /** Reuses one object: {icon,label,hint,allowed,why,action:{...}} */
  describe(o, p) {
    if (!o) return null;
    const r = this._prompt;
    r.allowed = true; r.why = ''; r.hint = ''; r.sound = 'open'; r.target = o; r.send = null; r.payload = null; r.local = null; r.id = o.id;
    if (o.type === 'door') return this._door(o, p, r);
    if (o.type === 'use') return this._use(o, p, r);
    r.sound = 'click';
    if (o.kind === 'npc') {
      const asleep = o.anim === 'sleep';
      r.icon = asleep ? 'sleepy' : 'chat'; r.label = asleep ? `${o.name} спит` : `Поговорить: ${o.name}`; r.hint = o.job || '';
      r.send = 'talk'; r.payload = { npc: o.id.replace(/^n:/, '') };
      if (asleep) { r.allowed = false; r.why = `${o.name} спит. Приходите утром`; }
    } else if (o.kind === 'pet') {
      r.icon = 'heart';
      r.label = `Погладить: ${o.name}`; r.sound = /cat/.test(o.species || '') ? 'meow' : /parrot|bird/.test(o.species || '') ? 'parrot' : 'bark';
      r.send = 'use'; r.payload = { id: o.id };
    } else { r.icon = 'users'; r.label = o.name || 'Игрок'; r.hint = 'Карточка игрока'; r.local = 'player'; }
    return r;
  }

  _door(o, p, r) {
    const st = this.doorState(o.id), outer = o.d.kind === 'entry' || o.d.kind === 'back', inside = p.building === o.building, a = this.access(o, p), flat = a.zone === 'home' && o.b.access === 'flats', own = /\/door_flat$/.test(o.id) ? flatOf(o.id) : null, leaves = Boolean(own) && inside && flatOf(p.room) === own; // leaves: stands in the flat, at its front door
    r.icon = 'door'; r.sound = null; r.send = 'door'; r.payload = { id: o.id };
    if ((leaves || (outer && inside)) && !st.open) r.icon = 'exit';
    r.hint = (flat && !leaves) || (outer && !inside) ? this.placeTitle(o, a) : '';
    r.label = st.open ? 'Закрыть дверь' : leaves ? 'Выйти в подъезд' : outer && inside ? 'Выйти на улицу' : outer || flat ? 'Войти' : 'Открыть дверь';
    if (st.open) return r;
    if (a.why === 'hours' || (a.zone === 'public' && st.locked)) {
      r.icon = 'lock'; r.label = 'Закрыто'; r.allowed = false; r.hint = a.hours ? `Работает с ${a.hours[0]}:00 до ${a.hours[1]}:00` : r.hint;
      r.why = `${this.placeTitle(o, a) || 'Здание'}: сейчас закрыто.${a.hours ? ` Откроется в ${a.hours[0]}:00` : ' Приходите в рабочие часы'}`;
    } else if (a.why === 'view') {
      r.icon = 'lock'; r.label = 'Закрыто'; r.allowed = false; r.why = `${flat ? 'Квартира свободна' : 'Дом свободен'}. Осмотр с ${a.hours[0]} до ${a.hours[1]} часов`;
    } else if (a.why === 'knock') {
      const names = this.ownerNames(a.place);
      r.icon = 'knock'; r.label = 'Постучать'; r.sound = 'knock'; r.send = 'knock'; r.payload = { buildingId: a.place };
      r.hint = names.length ? `${flat ? `Кв. ${a.place.split('/')[1]}` : 'Дом'}: ${names.join(', ')}` : o.b.address || 'Чужой дом';
    } else if (a.zone === 'home' && this.isFree(a.place)) r.hint = flat ? `Свободная квартира ${a.place.split('/')[1]}, можно осмотреть` : 'Свободный дом, можно осмотреть';
    return r;
  }
  /** The rule of access.js for one door and the person p {building, room}. */
  access(o, p) {
    const h = this.home();
    return doorAccess({ id: o.id, kind: o.d.kind, building: o.b, at: p, home: h?.unit || h?.buildingId, keys: this.keys?.(), guest: this.guests?.(), hour: this.hour?.(), hours: this.hours?.(), free: (place) => this.isFree(place) });
  }
  placeTitle(o, a) {
    if (a.zone === 'shop') return premiseOf(o.id, o.b)?.name || o.b.address || '';
    if (a.zone === 'stairs') { const n = /~e(\d+)/.exec(o.id); return `${o.b.address || ''}${n && o.b.entrances > 1 ? `, подъезд ${n[1]}` : ''}`; }
    if (a.zone === 'home' && o.b.access === 'flats') { const no = a.place.split('/')[1], n = this.ownerNames(a.place); return this.home()?.unit === a.place ? 'Ваша квартира' : `Квартира ${no}${n.length ? `: ${n.join(', ')}` : ''}`; }
    return this.houseTitle(o.building);
  }
  /** The home a thing, room or door belongs to: a flat of a block, else the house itself. */
  placeOf(bid, id) { return (this.buildings.get(bid)?.access === 'flats' && flatOf(id)) || bid; }
  mine(place) { const h = this.home(); return Boolean(place) && ((h?.unit || h?.buildingId) === place || Boolean(this.keys?.()?.includes(place))); }
  /** Built, nobody's: anyone may walk in and look around by day, nothing inside may be used. */
  isFree(place) {
    const [bid, no] = place.split('/'), b = this.buildings.get(bid);
    return Boolean(b) && (no ? b.access === 'flats' && !b.shops?.[no] : b.access !== 'public' && /^house_/.test(bid)) && !this.absent.has(bid) && !this.mine(place) && !this.ownerNames(place).length;
  }
  /** The shut door between the person and a point on the map; null = he may walk there. */
  barrier(at, room, p) {
    const b = this.buildings.get(at); if (!b) return null; const flat = b.access === 'flats' && flatOf(room), shop = b.access === 'flats' && premiseOf(room, b);
    const o = flat ? this.doors.get(`${flat}/door_flat`) : shop ? this.doors.get(`${at}/door_shop~${shop.id.split('/')[1]}`) : b.access === 'flats' ? null : [...this.doors.values()].find((d) => d.building === at && d.d.kind === 'entry');
    return o && !this.passable(o, p) ? o : null;
  }

  _use(o, p, r) {
    const [, icon, label, sound] = style(o.act), st = this.object(o.ref) || this.object(o.id) || {}, bed = o.act === 'bed';
    r.icon = icon; r.label = (bed ? label : o.label || label) || 'Использовать'; r.sound = sound; r.send = 'use'; r.payload = { id: o.id };
    if (o.quest) { r.hint = 'Задание'; return r; }
    if (label === 'Купить' && o.building && (/^pub_(inn|post)/.test(o.building) || premiseOf(o.id, this.buildings.get(o.building))?.use === 'salon')) { r.icon = 'eye'; r.label = 'Осмотреть'; } // a desk, nothing is sold here
    if (o.kind === 'site') { r.icon = st.work ? 'hammer' : 'scroll'; r.label = o.label || 'Участок'; r.hint = o.hint || 'Участок под дом'; return r; }
    if (o.kind === 'board' || /^board_hall/.test(o.ref || '')) { r.icon = 'scroll'; r.label = 'Доска объявлений'; r.hint = 'Прочитать'; return r; }
    if (/^(apply|application|permit|townhall)/.test(o.kind) || o.id === 'pub_hall/reception_desk_1' || o.id === 'pub_hall/mayor_desk' || o.tags.includes('apply') || o.tags.includes('application')) { r.icon = 'scroll'; r.label = 'Заявления мэру'; r.hint = 'Стройка, снос, покраска'; return r; }
    const place = o.building ? this.placeOf(o.building, o.id) : null;
    if (place && o.indoor && this.isFree(place)) {
      const flat = place !== o.building;
      r.allowed = false; r.icon = 'lock'; r.label = flat ? 'Свободная квартира' : 'Свободный дом'; r.hint = 'Можно только осмотреть'; r.why = `${flat ? 'Квартира свободна' : 'Дом свободен'}. Можно осмотреть, пользоваться можно после покупки`;
      return r;
    }
    if (isLight(o.kind)) {
      r.send = 'light'; r.payload = { roomId: o.ref }; r.label = this.object(o.ref)?.on ? 'Выключить свет' : 'Включить свет';
    } else if (/^(tv|computer|fireplace)$/.test(o.kind)) {
      const thing = { tv: 'телевизор', computer: 'компьютер', fireplace: 'камин' }[o.kind];
      r.label = st.on ? `Выключить ${thing}` : `Включить ${thing}`;
    }
    if (st.broken) { r.icon = 'hammer'; r.sound = 'hammer'; r.label = `Починить: ${(o.label || 'поломка').toLowerCase()}`; r.hint = 'Сломано'; }
    if ((o.own || bed) && !this.mine(place)) {
      const names = place ? this.ownerNames(place) : [], why = (OWN_WHY.find((w) => w[0].test(o.act)) || [0, 'Этим пользуются только хозяева'])[1];
      r.allowed = false; r.icon = 'lock'; r.hint = 'Только для хозяев';
      r.why = bed && names.length ? `Здесь спят: ${names.join(', ')}. ${why}` : why;
    }
    if (o.slots.length) {
      const i = this._nearSlot(o, p.x, p.z);
      if (i < 0) { r.allowed = false; r.why = 'Здесь уже занято'; r.hint = 'Занято'; }
      else if (o.slots.length > 1) r.payload.slot = i;
    }
    return r;
  }


  // ---- tapping ----
  /** Nearest target to a screen point. cam = THREE camera, v = scratch Vector3, view = {building, level}. */
  pickScreen(px, py, w, h, cam, v, p, view, radius) {
    let best = null, bs = radius;
    const test = (o, x, y, z, bonus) => {
      v.set(x, y, z).project(cam);
      if (v.z > 1) return;
      const d = Math.hypot((v.x * 0.5 + 0.5) * w - px, (-v.y * 0.5 + 0.5) * h - py) - bonus;
      if (d < bs) { bs = d; best = o; }
    };
    const vb = view?.buildingId || null;
    for (const o of this.items) {
      if (o.off || Math.abs(o.x - p.x) + Math.abs(o.z - p.z) > 36 || (o.building && this.absent.has(o.building))) continue;
      if (o.indoor && (o.building !== vb || o.level !== view.level)) continue;
      if (!o.slots.length) test(o, o.ox, o.y + 0.7, o.oz, 0);
      else for (const s of o.slots) test(o, s.x, s.y + 0.35, s.z, 0);
    }
    for (const o of this.doors.values()) {
      if (Math.abs(o.x - p.x) + Math.abs(o.z - p.z) > 36 || this.absent.has(o.building)) continue;
      if (o.d.kind !== 'entry' && o.d.kind !== 'back' && (o.building !== vb || o.level !== view.level)) continue;
      test(o, o.x, o.y + 1.1, o.z, 10);
    }
    return best;
  }

  /** Where to stand to use a target. */
  standFor(o, p) {
    if (o.type === 'door') { // the side of the leaf the player is on
      const side = (p.x - o.x) * o.sin + (p.z - o.z) * o.cos >= 0 ? 1 : -1;
      return { x: o.x + o.sin * side * 0.75, y: o.y, z: o.z + o.cos * side * 0.75, face: o };
    }
    if (o.type === 'use') {
      const s = o.slots[Math.max(0, this._nearSlot(o, p.x, p.z))];
      return { x: s ? s.ax : o.x, y: o.y, z: s ? s.az : o.z, face: { x: s ? s.x : o.ox, z: s ? s.z : o.oz } };
    }
    const dx = p.x - o.x, dz = p.z - o.z, l = Math.hypot(dx, dz) || 1, k = o.kind === 'pet' ? 0.75 : 1.1;
    return { x: o.x + (dx / l) * k, y: o.y, z: o.z + (dz / l) * k, face: o };
  }

  /** Closed doors that may be opened do not block a path. */
  doorNear(x, y, z, r = 0.75) {
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    let best = null, bd = r;
    for (let i = cx - 1; i <= cx + 1; i++) for (let j = cz - 1; j <= cz + 1; j++) for (const o of this.grid.get(key(i, j)) || []) {
      if (o.type !== 'door' || Math.abs(o.y - y) > 1 || this.absent.has(o.building)) continue;
      const d = Math.hypot(o.x - x, o.z - z);
      if (d < bd) { bd = d; best = o; }
    }
    return best;
  }
  passable(o, p) {
    const st = this.doorState(o.id); if (st.open) return true;
    const a = this.access(o, p); return a.may && !(a.zone === 'public' && st.locked);
  }
}

// ---------------------------------------------------------------- tap-to-walk
const G = 0.3;
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

/** Small weighted A* on the collision world. Returns [[x,y,z]...] to the goal or to the closest place reached; null = no way. */
export function findPath(...a) { const it = pathSteps(...a); let r; do r = it.next(); while (!r.done); return r.value; }
/** The same in small parts (< 1 ms each), so a long way never holds up a frame. */
export function* pathSteps(physics, inter, me, goal) {
  const from = { x: me.x, y: me.y, z: me.z, building: me.building };
  const a = yield* search(physics, inter, from, goal, G, 0.27, 5000);
  if (a.full) return a.path;
  // Between a bed and a wardrobe the gap is narrower than the coarse grid can see.
  if (!physics.locate(from.x, from.y + 0.05, from.z)[0] && !physics.locate(goal.x, (goal.y || 0) + 0.05, goal.z)[0]) return a.path;
  const b = yield* search(physics, inter, from, goal, 0.13, 0.252, 24000);
  return b.full || b.rest < a.rest - 0.3 ? b.path : a.path;
}
function* search(physics, inter, from, goal, G, R, limit) {
  const g = physics.ground(goal.x, goal.z, goal.y + 0.2);
  const gy = g ?? goal.y;
  const nodes = [], open = [], seen = new Map(), cells = new Map();
  const id = (i, j, y) => `${i},${j},${Math.round(y / 1.3)}`;
  const h = (x, y, z) => Math.hypot(x - goal.x, z - goal.z) + Math.abs(y - gy) * 2.5;
  const push = (n) => { let i = open.push(n) - 1; while (i) { const p = (i - 1) >> 1; if (open[p].f <= n.f) break; open[i] = open[p]; i = p; } open[i] = n; };
  const pop = () => {
    const top = open[0], n = open.pop();
    if (open.length) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= open.length) break; if (c + 1 < open.length && open[c + 1].f < open[c].f) c++; if (open[c].f >= n.f) break; open[i] = open[c]; i = c; } open[i] = n; }
    return top;
  };
  const start = { x: from.x, y: from.y, z: from.z, i: Math.round(from.x / G), j: Math.round(from.z / G), g: 0, f: 0, p: null };
  push(start); seen.set(id(start.i, start.j, start.y), 0);
  let best = start, bh = h(start.x, start.y, start.z), n = 0;
  while (open.length && n++ < limit) {
    if (!(n & 15)) yield;
    const c = pop();
    if (c.dead) continue;
    const hc = h(c.x, c.y, c.z);
    if (hc < bh) { bh = hc; best = c; if (hc < 0.32) break; }
    for (const [di, dj] of DIRS) {
      const i = c.i + di, j = c.j + dj, x = i * G, z = j * G;
      // A cell is asked for by up to eight neighbours at much the same height: test it once.
      const ck = (i + 4096) * 67108864 + (j + 4096) * 8192 + Math.round(c.y * 12) + 512;
      let q = cells.get(ck);
      if (q === undefined) { const gy0 = physics.ground(x, z, c.y); q = gy0 == null ? null : { y: gy0, free: physics.canStand(x, z, gy0, R) }; cells.set(ck, q); }
      if (!q) continue;
      const y = q.y;
      if (c.y - y > 0.55) continue;
      let cost = di && dj ? 1.414 * G : G;
      if (!q.free) {
        const d = inter?.doorNear(x, y, z);
        if (!d || inter.doorState(d.id).open || !inter.passable(d, from)) continue;
        const dx = x - d.x, dz = z - d.z, off = Math.abs(dx * d.cos - dz * d.sin);
        if (off > d.w / 2 - 0.24) continue;
        cost += 0.8;
      }
      const k = id(i, j, y), ng = c.g + cost, old = seen.get(k);
      if (old !== undefined && old <= ng) continue;
      seen.set(k, ng);
      push({ x, y, z, i, j, g: ng, f: ng + h(x, y, z) * 1.25, p: c });
    }
  }
  const full = bh < 0.4;
  if (best === start) return { full, rest: bh, path: full ? [] : null };
  for (let c = best; c; c = c.p) nodes.push(c);
  nodes.reverse();
  // String pulling: drop nodes that can be skipped in a straight walk.
  const out = [];
  let a = nodes[0];
  for (let i = 1; i < nodes.length;) {
    let j = i;
    while (j + 1 < nodes.length && j - i < 60 && straight(physics, a, nodes[j + 1])) j++;
    a = nodes[j]; out.push([a.x, a.y, a.z]); i = j + 1; yield;
  }
  if (bh < 0.32 && g != null && physics.canStand(goal.x, goal.z, gy, 0.26)) out.push([goal.x, gy, goal.z]);
  return { full, rest: bh, path: out };
}

function straight(physics, a, b) {
  const d = Math.hypot(b.x - a.x, b.z - a.z), n = Math.ceil(d / 0.2);
  let y = a.y;
  for (let i = 1; i <= n; i++) {
    const x = a.x + ((b.x - a.x) * i) / n, z = a.z + ((b.z - a.z) * i) / n, g = physics.ground(x, z, y);
    if (g == null || y - g > 0.5 || !physics.canStand(x, z, g, 0.29)) return false;
    y = g;
  }
  return Math.abs(y - b.y) < 0.3;
}

