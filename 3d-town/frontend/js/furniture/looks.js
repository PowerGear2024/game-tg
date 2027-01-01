/**
 * World colours → model colours. The generator writes a generic pair (often wood + dark wood) for every kind;
 * here each kind says what the pair means for it. Anything not taken falls back to the kind's own palette by variant.
 * look(kind, variant, color, color2) → {c, c2, w}: c main, c2 accent, w visible wood.
 */
const own = () => ({});
const both = (v, a, b) => ({ c: a, c2: b });
const wood = (v, a) => ({ c: a, w: a });
const bed = (v, a, b) => ({ c: b, w: a });
const cab = (v, a) => (woody(a) ? { c: a, w: a } : { c: a });
const mod = (n, ...st) => { st.n = n; return (v, a) => (st.includes(v % n) ? { w: a } : { c: a, w: a }); };
/** Brown enough to be drawn as wood grain instead of paint. */
export function woody(c) { const n = parseInt(c.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255; return r > g && g > b && r - b > 70 && r - b < 125 && r < 215 && g / r < .8; }

const M = {
  sofa: (v, a, b) => ({ c: a, c2: b }), sofa_corner: both, armchair: both, rug: both, curtains: both, towel_rail: both, toy_chest: both, fireplace: both,
  bed_double: bed, bed_single: bed, bunk_bed: bed, crib: own,
  floor_lamp: (v, a) => ({ w: a }), table_lamp: (v, a) => ({ w: a }), pendant: own, chandelier: own, ceiling_lamp: own, bar_stool: (v, a) => ({ w: a }), office_chair: (v, a, b) => ({ c: b }),
  plant_big: (v, a, b) => ({ c: b }), plant_small: (v, a, b) => ({ c: b }), mirror: mod(3, 1, 2), nightstand: mod(3, 1), dresser: mod(3, 1), vanity: mod(3, 0, 2), wardrobe: mod(4, 1, 3),
  kitchen_base: cab, kitchen_corner: cab, kitchen_sink: cab, kitchen_wall: cab, kitchen_island: cab, oven_tall: own,
  fridge: (v, a) => (v % 4 === 1 ? {} : { c: a }), stove: (v, a) => (v % 4 === 1 ? {} : { c: a }), hood: (v, a) => ({ c: a }), washing_machine: (v, a) => ({ c: a }), toilet: (v, a) => ({ c: a }),
};
for (const k of ['tv', 'computer', 'piano', 'guitar_stand', 'bird_cage', 'telescope', 'statue_small', 'pet_bed', 'pet_bowl', 'weights', 'treadmill', 'umbrella_stand', 'coffee_machine', 'bath_sink', 'bathtub', 'shower', 'sink_utility',
  'laundry_basket', 'toys', 'shop_fridge', 'bakery_oven', 'hospital_bed', 'exam_table', 'medicine_cabinet', 'iv_stand', 'locker', 'vending', 'parcel_shelf', 'car_lift', 'tram_cab', 'route_board', 'tool_cabinet', 'tire_stack', 'anvil', 'hay_bale', 'feed_sack',
  'flower_bucket', 'jail_bars', 'globe', 'aquarium']) M[k] = own;
M.aquarium = wood;
export const look = (kind, v, a, b) => (a || b ? (M[kind] || wood)(v, a || undefined, b || undefined) : {});
