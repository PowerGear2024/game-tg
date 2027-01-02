import assert from 'node:assert/strict';
import { Interactions } from '../frontend/js/interact.js';

let state = { open: false, locked: false }, hour = 12;
const inter = new Interactions({ world: { buildings: [] }, home: () => null, keys: () => [], guests: () => [], hour: () => hour,
  hours: () => ({ uses: { grocery: [8, 21] } }), doorState: () => state, object: () => null, residents: new Map(), entities: () => new Map(), selfId: () => 'p:1' });
const building = { id: 'b_shop', access: 'flats', premises: [{ id: 'b_shop/1', use: 'grocery', name: 'Shop' }] };
const door = { type: 'door', id: 'b_shop/door_shop~1', building: building.id, b: building, d: { kind: 'entry' }, x: 10, y: 6.2, z: 20, rotY: 0, sin: 0, cos: 1 };
const outside = { x: 10.5, y: 6.2, z: 21, building: null };
assert.equal(inter.describe(door, outside).crossDoor, true, 'Enter must request walking through the doorway after it opens');
state = { open: true, locked: false };
assert.equal(inter.describe(door, outside).crossDoor, false, 'Closing a door must not start walking');
state.open = false; hour = 23;
const shut = inter.describe(door, outside);
assert.equal(shut.allowed, false);
assert.equal(shut.crossDoor, false, 'A closed shop must not schedule an entry');
console.log('OK: shop entry intent respects open/close state and opening hours.');
const stair = { ...door, id: 'b_shop/door_entry~e1f0' }; hour = 12; assert.equal(inter.describe(stair, outside).crossDoor, true, 'Residential entry must also guide through the doorway');
