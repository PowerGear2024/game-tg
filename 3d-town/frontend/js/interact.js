// @ts-check
/** Everything the player can do nearby: best target search, Russian prompts, access explanations, tap picking and tap-to-walk paths. */

/** @typedef {import('./types.js').InteractPrompt} InteractPrompt */
/** @typedef {import('./types.js').PlayerPose} PlayerPose */

import { doorAccess, flatOf, premiseOf } from './access.js';
import { getLang } from './i18n.js';
import { localizePlace } from './engine/city-pack.js';
import { guestName } from './ui/data.js';
const _il = (uk, ru, en) => { const l = getLang(); return l === 'uk' ? uk : l === 'en' ? en : ru; };
const _loc = (s) => (s ? localizePlace(null, s) : '');

const REACH = 1.55;          // client limit; the server allows 1.8 m
const TALK_REACH = 2.3;
const CELL = 4;
const key = (cx, cz) => cx * 8192 + cz;
const key2 = (o) => key(Math.floor(o.x / CELL), Math.floor(o.z / CELL));

/** kind → [icon, label, sound]. The first matching rule wins; Interact.label is the fallback. */
/** @type {Array<[RegExp, string, [string, string, string], string]>} */
const KINDS = [
  [/^quest_/, 'hand', ['Взяти', 'Взять', 'Take'], 'open'],
  [/^bed$|^bunk|crib|sleep/, 'bed', ['Лягти спати', 'Лечь спать', 'Sleep'], 'sit'],
  [/patient|hospital|exam/, 'health', ['Прилягти', 'Прилечь', 'Lie down'], 'sit'],
  [/chess/, 'star', ['Зіграти в шахи', 'Сыграть в шахматы', 'Play chess'], 'sit'],
  [/^swing/, 'smile', ['Гойдатися', 'Качаться', 'Swing'], 'sit'],
  [/^slide/, 'smile', ['З’їхати з гірки', 'Скатиться с горки', 'Slide'], 'jump'],
  [/seesaw|carousel|spring_horse|climber|trampoline|sandbox|toys/, 'smile', ['Гратися', 'Играть', 'Play'], 'jump'],
  [/^(sit|log|picnic|cafe|busstop|garden_set)$|sofa|chair|stool|bench|seat/, 'sit', ['Сісти', 'Сесть', 'Sit'], 'sit'],
  [/fridge/, 'basket', ['Відкрити холодильник', 'Открыть холодильник', 'Open fridge'], 'fridge'],
  [/stove|oven|grill|cook|bbq/, 'pot', ['Готувати', 'Готовить', 'Cook'], 'cook'],
  [/coffee/, 'pot', ['Зварити каву', 'Сварить кофе', 'Brew coffee'], 'cook'],
  [/^sink|^drink|vending/, 'thirst', ['Попити', 'Попить', 'Drink'], 'water'],
  [/wash_hands|washface/, 'hygiene', ['Умитися', 'Умыться', 'Wash up'], 'water'],
  [/shower|^bath/, 'hygiene', ['Помитися', 'Помыться', 'Shower'], 'water'],
  [/toilet/, 'hygiene', ['Туалет', 'Туалет', 'Toilet'], 'water'],
  [/washing|laundry/, 'hygiene', ['Попрати', 'Постирать', 'Laundry'], 'water'],
  [/^well/, 'thirst', ['Попити води', 'Попить воды', 'Drink water'], 'water'],
  [/fountain/, 'thirst', ['Освіжитися біля фонтану', 'Освежиться у фонтана', 'Refresh at fountain'], 'water'],
  [/^tv/, 'tv', ['Телевізор', 'Телевизор', 'TV'], 'switch'],
  [/computer/, 'tv', ['Комп’ютер', 'Компьютер', 'Computer'], 'switch'],
  [/^(light|lamp|switch)/, 'light', ['Увімкнути світло', 'Включить свет', 'Turn on light'], 'switch'],
  [/fire/, 'fire', ['Вогонь', 'Огонь', 'Fire'], 'switch'],
  [/wardrobe|dresser|mirror|vanity/, 'hanger', ['Перевдягтися', 'Переодеться', 'Change clothes'], 'open'],
  [/^chest|storage/, 'chest', ['Відкрити скриню', 'Открыть сундук', 'Open chest'], 'open'],
  [/book|library|read/, 'book', ['Почитати', 'Почитать', 'Read'], 'open'],
  [/piano|guitar|music|stage/, 'music', ['Зіграти музику', 'Сыграть музыку', 'Play music'], 'open'],
  [/easel|paint/, 'hand', ['Малювати', 'Рисовать', 'Paint'], 'open'],
  [/telescope|viewpoint|scope|statue/, 'eye', ['Подивитися', 'Посмотреть', 'Look'], 'open'],
  [/treadmill|weights/, 'energy', ['Потренуватися', 'Потренироваться', 'Work out'], 'open'],
  [/^fish|rod/, 'fish', ['Ловити рибу', 'Ловить рыбу', 'Fish'], 'water'],
  [/^garden|crop|water_|planter|greenhouse|^flowers/, 'leaf', ['Доглядати за рослинами', 'Ухаживать за растениями', 'Tend plants'], 'water'],
  [/berry|bush|apple|gather|pick|mushroom|^wood|coop|herb/, 'basket', ['Зібрати', 'Собрать', 'Gather'], 'open'],
  [/shop|cash|counter|stall|kiosk|buy|display/, 'bag', ['Купити', 'Купить', 'Buy'], 'open'],
  [/reception|clinic|doctor/, 'health', ['Звернутися по допомогу', 'Обратиться за помощью', 'Ask for help'], 'open'],
  [/notice|board/, 'scroll', ['Дошка оголошень', 'Доска объявлений', 'Notice board'], 'open'],
  [/mail|post|parcel/, 'mail', ['Пошта', 'Почта', 'Post'], 'open'],
  [/^bus/, 'clock', ['Чекати автобус', 'Ждать автобус', 'Wait for bus'], 'open'],
  [/memorial/, 'heart', ['Вшанувати пам’ять', 'Почтить память', 'Pay respects'], 'open'],
  [/^work|^field|repair|bench$|tool|hammer|site|scaffold|mixer|anvil/, 'hammer', ['Попрацювати', 'Поработать', 'Work'], 'hammer'],
  [/aquarium|bird_cage|pet_bowl|feed/, 'heart', ['Погодувати', 'Покормить', 'Feed'], 'open'],
  [/dance|bandstand/, 'dance', ['Танцювати', 'Танцевать', 'Dance'], 'open'],
];
const _kLbl = (v) => (Array.isArray(v) ? _il(v[0], v[1], v[2]) : v);
const style = (kind) => KINDS.find((k) => k[0].test(kind)) || [null, 'hand', null, 'open'];
const isLight = (k) => /^(light|lamp|switch|light_switch)$/.test(k);

/** shelves with goods: who is not on a shift buys from them (the same list: GOODS in backend/sim/actions.py) */
/** @type {Record<string, string>} */
const GOODS = { 'Раскладывать товар': 'Купить', 'Пополнить холодильник': 'Купить из холодильника', 'Раскладывать хлеб': 'Купить хлеб', 'Расставлять букеты': 'Купить цветы', 'Менять воду': 'Купить цветы' };

/** @type {Array<[RegExp, [string, string, string]]>} */
const OWN_WHY = [
  [/bed|sleep|bunk/, ['Спати можна лише у власному домі', 'Спать можно только в своём доме', 'You can only sleep at home']],
  [/shower|bath/, ['Митися можна лише у власному домі', 'Мыться можно только в своём доме', 'You can only wash at home']],
  [/wardrobe|dresser|vanity/, ['Перевдягатися можна лише у власному домі', 'Переодеваться можно только в своём доме', 'You can only change clothes at home']],
  [/fridge|chest/, ['Чуже брати не можна', 'Чужое брать нельзя', 'You cannot take others’ things']],
  [/stove/, ['Готувати можна на власній кухні або біля багаття', 'Готовить можно на своей кухне или у костра', 'You can only cook in your kitchen or at a campfire']],
];

export class Interactions {
  /**
   * @param {Record<string, any>} o - { world, physics, residents: Map id→resident, home(): {buildingId, unit, bed, owners}|null, keys(), guests() → ids, hour(), hours() → welcome.hours, doorState(id)→{open,locked}, object(id)→state,
   *      entities(): Map id→entity{x,y,z,kind,name,anim}, selfId() }
   */
  constructor(o) {
    /** @type {any} */ this.world = undefined;
    /** @type {any} */ this.physics = undefined;
    /** @type {Map<string, any>} */ this.residents = new Map();
    /** @type {() => any} */ this.home = () => null;
    /** @type {(() => string[]) | undefined} */ this.keys = undefined;
    /** @type {(() => any) | undefined} */ this.guests = undefined;
    /** @type {(() => number) | undefined} */ this.hour = undefined;
    /** @type {(() => any) | undefined} */ this.hours = undefined;
    /** @type {(id: string) => any} */ this.doorState = () => ({});
    /** @type {(id: string) => any} */ this.object = () => ({});
    /** @type {() => Map<string, any>} */ this.entities = () => new Map();
    /** @type {() => string} */ this.selfId = () => '';
    /** @type {(() => boolean) | undefined} */ this.boss = undefined;
    /** @type {(() => boolean) | undefined} */ this.working = undefined;
    /** @type {(() => string) | undefined} */ this.season = undefined;
    /** @type {((id: string) => any) | undefined} */ this.plotOf = undefined;
    Object.assign(this, o);
    /** @type {any[]} */ this.items = [];
    /** @type {Map<number, any[]>} */ this.grid = new Map();
    /** @type {Map<string, any>} */ this.byId = new Map();
    /** @type {Map<string, any>} */ this.doors = new Map();
    /** @type {Map<string, any>} */ this.rooms = new Map();
    /** @type {Map<string, any>} */ this.buildings = new Map();
    /** @type {Map<string, any>} */ this.taken = new Map();         // 'interactId#slot' → who
    /** @type {Set<string>} */ this.absent = new Set();        // empty plots and unfinished houses: no doors, nothing to use
    /** @type {Set<string>} */ this.hidden = new Set();
    /** @type {Map<string, any>} */ this.parts = new Map();
    const all = this.addPart('world', this.world, this.world.buildings || []); while (!all.next().done);
    /** @type {any} */ this.best = null;
    /** @type {InteractPrompt} */ this._prompt = {};
  }

  /** Generator, one building per step: things to use, doors and rooms of one piece of the map. The physics must know the piece already. */
  /** inner: the buildings are only opened storeys of houses that are here already. */
  *addPart(key, part, buildings, inner = false) {
    /** @type {{ items: any[], doors: any[], rooms: any[], buildings: any[] }} */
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
    /** @type {any} */ const o = {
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
    let list = this.grid.get(k);
    if (!list) this.grid.set(k, (list = []));
    list.push(o);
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
    if (this.home()?.buildingId === bid) return _il('Ваш дім', 'Ваш дом', 'Your home');
    if (b.access === 'public') return _loc(b.name || b.address || '');
    if (b.governorHome) return _il('Резиденція губернатора', 'Резиденция губернатора', "Governor's residence");
    const n = this.ownerNames(bid).map(guestName);
    return n.length ? `${_il('Господарі', 'Хозяева', 'Owners')}: ${n.join(', ')}` : _loc(b.address || b.name || '');
  }

  /** Reuses one object: {icon,label,hint,allowed,why,action:{...}} */
  describe(o, p) {
    if (!o) return null;
    const r = this._prompt;
    r.allowed = true; r.why = ''; r.hint = ''; r.sound = 'open'; r.target = o; r.send = null; r.payload = null; r.local = null; r.crossDoor = false; r.id = o.id;
    if (o.type === 'door') return this._door(o, p, r);
    if (o.type === 'use') return this._use(o, p, r);
    r.sound = 'click';
    if (o.kind === 'npc') {
      const asleep = o.anim === 'sleep';
      r.icon = asleep ? 'sleepy' : 'chat'; r.label = asleep ? `${o.name} ${_il('спить', 'спит', 'is asleep')}` : `${_il('Поговорити', 'Поговорить', 'Talk')}: ${o.name}`; r.hint = o.job || '';
      r.send = 'talk'; r.payload = { npc: o.id.replace(/^n:/, '') };
      if (asleep) { r.allowed = false; r.why = `${o.name} ${_il('спить. Приходьте вранці', 'спит. Приходите утром', 'is asleep. Come back in the morning')}`; }
    } else if (o.kind === 'pet') {
      r.icon = 'heart';
      r.label = `${_il('Погладити', 'Погладить', 'Pet')}: ${o.name}`; r.sound = /cat/.test(o.species || '') ? 'meow' : /parrot|bird/.test(o.species || '') ? 'parrot' : 'bark';
      r.send = 'use'; r.payload = { id: o.id };
    } else { r.icon = 'users'; r.label = guestName(o.name) || _il('Гравець', 'Игрок', 'Player'); r.hint = _il('Картка гравця', 'Карточка игрока', 'Player card'); r.local = 'player'; }
    return r;
  }

  _door(o, p, r) {
    const st = this.doorState(o.id), outer = o.d.kind === 'entry' || o.d.kind === 'back', inside = p.building === o.building, a = this.access(o, p), flat = a.zone === 'home' && o.b.access === 'flats', own = /\/door_flat$/.test(o.id) ? flatOf(o.id) : null, leaves = Boolean(own) && inside && flatOf(p.room) === own; // leaves: stands in the flat, at its front door
    r.icon = 'door'; r.sound = null; r.send = 'door'; r.payload = { id: o.id };
    if ((leaves || (outer && inside)) && !st.open) r.icon = 'exit';
    r.hint = (flat && !leaves) || (outer && !inside) ? this.placeTitle(o, a) : '';
    r.label = st.open ? _il('Зачинити двері', 'Закрыть дверь', 'Close door') : leaves ? _il('Вийти в під’їзд', 'Выйти в подъезд', 'Exit to hallway') : outer && inside ? _il('Вийти на вулицю', 'Выйти на улицу', 'Go outside') : outer || flat ? _il('Увійти', 'Войти', 'Enter') : _il('Відчинити двері', 'Открыть дверь', 'Open door');
    if (st.open) return r;
    if (a.why === 'hours' || (a.zone === 'public' && st.locked)) {
      r.icon = 'lock'; r.label = _il('Зачинено', 'Закрыто', 'Closed'); r.allowed = false; r.hint = a.hours ? _il(`Працює з ${a.hours[0]}:00 до ${a.hours[1]}:00`, `Работает с ${a.hours[0]}:00 до ${a.hours[1]}:00`, `Open ${a.hours[0]}:00–${a.hours[1]}:00`) : r.hint;
      r.why = `${this.placeTitle(o, a) || _il('Будівля', 'Здание', 'Building')}: ${_il('зараз зачинено', 'сейчас закрыто', 'closed now')}.${a.hours ? _il(` Відкриється о ${a.hours[0]}:00`, ` Откроется в ${a.hours[0]}:00`, ` Opens at ${a.hours[0]}:00`) : _il(' Приходьте в робочі години', ' Приходите в рабочие часы', ' Come back during open hours')}`;
    } else if (a.why === 'view') {
      r.icon = 'lock'; r.label = _il('Зачинено', 'Закрыто', 'Closed'); r.allowed = false; r.why = `${flat ? _il('Квартира вільна', 'Квартира свободна', 'Flat is free') : _il('Будинок вільний', 'Дом свободен', 'House is free')}${a.hours ? `. ${_il(`Огляд з ${a.hours[0]} до ${a.hours[1]} год`, `Осмотр с ${a.hours[0]} до ${a.hours[1]} часов`, `Viewing ${a.hours[0]}:00–${a.hours[1]}:00`)}` : ''}`;
    } else if (a.why === 'knock') {
      const names = this.ownerNames(a.place).map(guestName);
      r.icon = 'knock'; r.label = _il('Постукати', 'Постучать', 'Knock'); r.sound = 'knock'; r.send = 'knock'; r.payload = { buildingId: a.place };
      r.hint = names.length ? `${flat ? `${_il('Кв.', 'Кв.', 'Apt.')} ${a.place.split('/')[1]}` : _il('Дім', 'Дом', 'House')}: ${names.join(', ')}` : _loc(o.b.address) || _il('Чужий дім', 'Чужой дом', 'Someone’s home');
    } else if (a.zone === 'home' && this.isFree(a.place)) r.hint = flat ? _il(`Вільна квартира ${a.place.split('/')[1]}, можна оглянути`, `Свободная квартира ${a.place.split('/')[1]}, можно осмотреть`, `Free flat ${a.place.split('/')[1]}, open for viewing`) : _il('Вільний дім, можна оглянути', 'Свободный дом, можно осмотреть', 'Free house, open for viewing');
    r.crossDoor = r.allowed && outer && r.send === 'door' && ['shop', 'public', 'home', 'stairs'].includes(a.zone);
    return r;
  }
  /** The rule of access.js for one door and the person p {building, room}. */
  access(o, p) {
    const h = this.home();
    return doorAccess({ id: o.id, kind: o.d.kind, building: o.b, at: p, home: h?.unit || h?.buildingId, keys: this.keys?.(), guest: this.guests?.(), hour: this.hour?.(), hours: this.hours?.(), free: (place) => this.isFree(place) });
  }
  placeTitle(o, a) {
    if (a.zone === 'shop') return _loc(premiseOf(o.id, o.b)?.name || o.b.address || '');
    if (a.zone === 'stairs') { const n = /~e(\d+)/.exec(o.id); return `${_loc(o.b.address || '')}${n && o.b.entrances > 1 ? `, ${_il('під’їзд', 'подъезд', 'entrance')} ${n[1]}` : ''}`; }
    if (a.zone === 'home' && o.b.access === 'flats') { const no = a.place.split('/')[1], n = this.ownerNames(a.place).map(guestName); return this.home()?.unit === a.place ? _il('Ваша квартира', 'Ваша квартира', 'Your flat') : `${_il('Квартира', 'Квартира', 'Flat')} ${no}${n.length ? `: ${n.join(', ')}` : ''}`; }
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
    const [, icon, rawLabel, sound] = style(o.act), label = _kLbl(rawLabel), isBuy = Array.isArray(rawLabel) && rawLabel[1] === 'Купить', st = this.object(o.ref) || this.object(o.id) || {}, bed = o.act === 'bed';
    /** @type {Record<string, any>} */ const payload = { id: o.id };
    r.icon = icon; r.label = (bed ? label : _loc(o.label) || label) || _il('Використати', 'Использовать', 'Use'); r.sound = sound; r.send = 'use'; r.payload = payload;
    if (o.quest) { r.hint = _il('Завдання', 'Задание', 'Quest'); return r; }
    if (GOODS[o.label] && o.building && !this.working?.()) { r.icon = 'bag'; r.label = _loc(GOODS[o.label]); r.sound = 'open'; return r; }
    if (o.kind === 'well') r.label = _il('Попити води', 'Попить воды', 'Drink water'); else if (o.kind === 'busstop' && !/tram/.test(o.id)) r.label = _il('Посидіти на зупинці', 'Посидеть на остановке', 'Sit at stop'); else if (o.kind === 'stall' && (o.label === 'Торговый прилавок' || r.label === 'Торговый прилавок')) r.label = _il('Подивитися прилавок', 'Посмотреть прилавок', 'Browse stall'); // what the button really does
    if (o.kind === 'pick' && this.season?.() === 'winter') { r.allowed = false; r.icon = 'lock'; r.hint = _il('Узимку тут порожньо', 'Зимой здесь пусто', 'Empty in winter'); r.why = _il('Узимку тут нічого не росте. Приходьте навесні', 'Зимой здесь ничего не растёт. Приходите весной', 'Nothing grows here in winter. Come back in spring'); return r; }
    if (isBuy && /^pub_inn/.test(o.building || '')) { r.icon = 'eye'; r.label = _il('Оглянути', 'Осмотреть', 'Inspect'); } // a desk, nothing is sold here
    else if (isBuy && /^pub_post/.test(o.building || '')) { r.icon = 'mail'; r.label = _il('Листи', 'Письма', 'Mail'); r.hint = _il('Написати іншому гравцю', 'Написать другому игроку', 'Write to another player'); }
    else if (o.label === 'Заказать ремонт' || r.label === 'Заказать ремонт') r.label = _il('Купити інструменти', 'Купить инструменты', 'Buy tools'); // that is what a workshop sells
    const trade = o.building && premiseOf(o.id, this.buildings.get(o.building))?.use; if (isBuy && trade === 'salon') r.icon = 'it-scissors'; else if (isBuy && trade === 'cinema') r.icon = 'it-ticket'; // ui/leisure.js
    if (o.kind === 'tv' && o.tags.includes('cinema')) { r.icon = 'it-ticket'; r.label = _il('Афіша', 'Афиша', 'Showtimes'); r.hint = _il('Що й коли показують', 'Что и когда показывают', 'What is showing'); return r; }
    if (o.kind === 'site') { r.icon = st.work ? 'hammer' : 'scroll'; const own = st.work ? null : this.plotOf?.(String(o.id).slice(5)); r.label = own?.label || _loc(o.label) || _il('Ділянка', 'Участок', 'Plot'); r.hint = own?.hint || _loc(o.hint) || _il('Ділянка під будинок', 'Участок под дом', 'Building plot'); return r; }
    if (o.kind === 'board' || /^board_hall/.test(o.ref || '')) { r.icon = 'scroll'; r.label = _il('Дошка оголошень', 'Доска объявлений', 'Notice board'); r.hint = _il('Прочитати', 'Прочитать', 'Read'); return r; }
    if (o.id === 'pub_hall/mayor_desk' && this.boss?.()) { r.icon = 'crest'; r.label = _il('Прийом громадян', 'Приём граждан', "Governor's office"); r.hint = _il('Ваша робота', 'Ваша работа', 'Your work'); return r; }
    if (/^(apply|application|permit|townhall)/.test(o.kind) || o.id === 'pub_hall/reception_desk_1' || o.id === 'pub_hall/mayor_desk' || o.tags.includes('apply') || o.tags.includes('application')) { r.icon = 'scroll'; r.label = _il('Заяви до мерії', 'Заявления в мэрию', 'City hall applications'); r.hint = _il('Будівництво, знесення, фарбування', 'Стройка, снос, покраска', 'Build, demolish, paint'); return r; }
    const place = o.building ? this.placeOf(o.building, o.id) : null;
    if (place && o.indoor && this.isFree(place)) {
      const flat = place !== o.building;
      r.allowed = false; r.icon = 'lock'; r.label = flat ? _il('Вільна квартира', 'Свободная квартира', 'Free flat') : _il('Вільний дім', 'Свободный дом', 'Free house'); r.hint = _il('Можна лише оглянути', 'Можно только осмотреть', 'Viewing only'); r.why = `${flat ? _il('Квартира вільна', 'Квартира свободна', 'Flat is free') : _il('Будинок вільний', 'Дом свободен', 'House is free')}. ${_il('Можна оглянути, користуватися — після купівлі', 'Можно осмотреть, пользоваться можно после покупки', 'You can look around; use after purchase')}`;
      return r;
    }
    if (isLight(o.kind)) {
      r.send = 'light'; r.payload = { roomId: o.ref }; r.label = this.object(o.ref)?.on ? _il('Вимкнути світло', 'Выключить свет', 'Turn off light') : _il('Увімкнути світло', 'Включить свет', 'Turn on light');
    } else if (/^(tv|computer|fireplace)$/.test(o.kind)) {
      const thing = { tv: _il('телевізор', 'телевизор', 'TV'), computer: _il('комп’ютер', 'компьютер', 'computer'), fireplace: _il('камін', 'камин', 'fireplace') }[o.kind];
      r.label = st.on ? `${_il('Вимкнути', 'Выключить', 'Turn off')} ${thing}` : `${_il('Увімкнути', 'Включить', 'Turn on')} ${thing}`;
    }
    if (st.broken) { r.icon = 'hammer'; r.sound = 'hammer'; r.label = `${_il('Полагодити', 'Починить', 'Repair')}: ${(_loc(o.label) || _il('поломка', 'поломка', 'broken item')).toLowerCase()}`; r.hint = _il('Зламано', 'Сломано', 'Broken'); }
    if ((o.own || bed || /^(fridge|stove)$/.test(o.kind) && o.indoor && !this.working?.()) && !this.mine(place)) {
      const names = place ? this.ownerNames(place).map(guestName) : [], why = _kLbl((OWN_WHY.find((w) => w[0].test(o.act)) || [0, ['Цим користуються лише господарі', 'Этим пользуются только хозяева', 'Owners only']])[1]);
      r.allowed = false; r.icon = 'lock'; r.hint = _il('Лише для господарів', 'Только для хозяев', 'Owners only');
      r.why = bed && names.length ? `${_il('Тут сплять', 'Здесь спят', 'Occupied by')}: ${names.join(', ')}. ${why}` : why;
    }
    if (o.slots.length) {
      const i = this._nearSlot(o, p.x, p.z);
      if (i < 0 && isBuy) payload.slot = 0; // who works at a till does not shut it
      else if (i < 0) { r.allowed = false; r.why = _il('Тут уже зайнято', 'Здесь уже занято', 'Already occupied'); r.hint = _il('Зайнято', 'Занято', 'Occupied'); }
      else if (o.slots.length > 1) payload.slot = i;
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
      if (o.off || o.kind === 'metro' || Math.abs(o.x - p.x) + Math.abs(o.z - p.z) > 36 || (o.building && this.absent.has(o.building))) continue;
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
  doorsAround(x, y, z, r) {
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL), out = [];
    for (let i = cx - 1; i <= cx + 1; i++) for (let j = cz - 1; j <= cz + 1; j++) for (const o of this.grid.get(key(i, j)) || []) if (o.type === 'door' && Math.abs(o.y - y) < 1.45 && !this.absent.has(o.building) && Math.hypot(o.x - x, o.z - z) < r) out.push(o);
    return out.sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z));
  }
  doorNear(x, y, z, r = 0.75) {
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    let best = null, bd = r;
    for (let i = cx - 1; i <= cx + 1; i++) for (let j = cz - 1; j <= cz + 1; j++) for (const o of this.grid.get(key(i, j)) || []) {
      if (o.type !== 'door' || Math.abs(o.y - y) > 1.45 || this.absent.has(o.building)) continue;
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

export { findPath, pathSteps, doorAhead } from './ways.js';
