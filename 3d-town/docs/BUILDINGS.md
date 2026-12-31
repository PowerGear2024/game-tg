# Здания: точный формат данных (дополнение к CONTRACT §2)

Generators: `tools/worldgen/houses.py` (`generate_building(id)`, `site_info(id)`, `ALL_IDS`), `public_buildings.py`, `plans.py`, `furnish.py`,
checks: `python tools/worldgen/validate_buildings.py`. Example data: `dev/sample-buildings.json` (`{"buildings":[...]}`).
All coordinates are LOCAL to the building (origin = centre of the main block, front = +z, metres), `y*` are absolute heights (terrain is 0).

## Geometry conventions
- **rooms[].rects** go from wall centre line to wall centre line and tile the whole level without gaps. A room can have several rects (L/T shapes, wings, towers, vestibules).
- **outline** = outer faces of the outer walls (wings and towers included), simple rectilinear polygon; the level-1 outline can be smaller (one-storey wings, set-back terraces) or
  larger (jetty) than level 0. `w,d` is only the main block; `site_info(id).clear` tells how far wings, porches, garages reach beyond it.
- **walls**: a→b is the centre line, always along +x or +z. Outer walls are split per room (collinear neighbours touch end to end); ends meet on the corner point, so extend a corner by
  `th/2`. Extra fields: outer `side:'front'|'back'|'left'|'right'`, `nx,nz` outward normal; inner `room2` = the room on the other side. Wall height = level `y`…`y+h` (h = 2.8, slab above = 0.2).
- **openings**: `t` = distance from a to the centre, `sill` above the floor. `kind:'arch'` = free passage without a leaf, h 2.1. Windows never touch inner walls.
- **holes** (level 1) = stairwell in the slab of that level and in the ceiling of level 0.
- **doors**: (x,z) = centre of the opening, `rotY` = normal of the wall (entry/back/balcony doors: pointing outside). In door space (x along the wall, z = forward of rotY):
  the leaf hangs on the jamb `x = hinge*w/2`, closed it spans the opening, open it is turned 100° towards `z*swing`. `style:'double'` = two leaves of w/2.
- **stairs**: `type:'U'|'L'|'LL'`; `parts` in walking order; a flight rises from `y` at local z=-hd to `y1` at z=+hd (rotY = climbing direction), a landing is flat. 16 steps in total, distribute by height
  (rise 0.1875). `rails[]`: hand-rail base lines (add ~0.9 m); rails with `ay=by=3.2` are the guard rail around the stairwell on level 1. The space below flights is closed (cupboard under the stairs).
- **supports** of a building carry `level` (0/1; stairs belong to 0). Tags: `floor stair landing porch step balcony`.
- **colliders** tags: `wall_ext wall rail stair post chimney garagebox annex bay cellarhatch` or the furniture kind (id = `<furniture id>#c`).

## style
`roofPitch` is in **degrees** (gambrel/mansard: angle of the lower, steep part). `overhang` metres. `windowStyle`: cross, grid, plain, arched, panorama. Extra: `jetty` = how far level 1 projects over the
front (already contained in the level-1 outline; draw brackets/beams under it). `roofRidge` = axis of the main ridge; the main roof covers the main block `w×d` (+jetty / minus `terrace` set-back: use the level-1
outline), wings and towers have their own roofs. Eaves: top of the walls is y = 6.0 on two-storey parts, 3.0 on one-storey ones.

## features — every kind and its params
Common: `x,z` = centre of the footprint, `w` = size along local X of the BUILDING, `d` = size along Z (outer sizes), `side`, `rotY` = outward direction.

| kind | params | meaning |
|---|---|---|
| `wing` | x,z,w,d, side, levels 1\|2, y0=0, y1 (wall top 3.0\|6.0), roof `gable\|shed\|flat\|glass`, roofRidge, pitch(deg), room | Part of the outline with its own roof. Walls/windows are normal `walls`. `glass` = greenhouse/studio roof of glass on timber ribs. `flat` one-storey wings with a `terrace` feature above are walkable (the terrace brings floor and rails) |
| `tower` base `ground` | x,z,w,d, side, levels 2, y1=6.0, h, roof `cone\|pyramid`, shape `square` | corner tower on both levels (walls are normal `walls`); raise its walls by `h` above 6.0 and put a steep spire on top |
| `tower` base `roof` | x,z,w,d,h, roof, shape `round`, role `lighthouse`? | small turret standing on the roof (visual only); lighthouse = lantern room that glows at night |
| `bay` | x,z,w,d, y0, h, level, rotY, roof `hip`, room | glazed box in front of the window(s) behind it, from y0 to y0+h above the floor; the inner wall opening stays a normal window |
| `porch` | x,z,w,d, y (deck height 0.2), rotY, roof `none\|gable\|shed\|flat\|arched`, roofY (beam height), posts [[x,z]], rails [[ax,az,bx,bz]], steps {x,z,w,d,rotY}, mat, door | deck in front of a door |
| `veranda` | same as porch, w > 4.2 | long porch |
| `balcony` | x,z,w,d, y=3.2 (deck top), level 1, rotY, rails, posts [[x,z]] (to the ground, may be empty → brackets), mat `wood\|iron\|glass`, flowers:bool, door, room | walkable |
| `terrace` | same as balcony | walkable roof deck above a one-storey part |
| `dormer` | x,z = centre of its front face in plan, rotY, w, h, roof `gable`, window | roof window house, visual only |
| `chimney` mode `roof` | x,z,w,d,h (above the roof surface/ridge), mat | |
| `chimney` mode `wall` | x,z,w,d,side,h,mat | big external stack from the ground along the wall, through the eaves, up to ridge + h |
| `garagebox` | x,z,w,d,h, side, rotY (gate faces it), roof `flat\|gable`, pitch, doorColor | closed box, solid |
| `annex` | x,z,w,d,h, side, roof `shed`, mat | lean-to for firewood/tools, solid |
| `pergola` | x,z,w,d,h, side, posts | beams with vines, walk under it |
| `flowerbox` | x,y,z (top centre of the box, outside), rotY, w, window (opening id) | |
| `solar` | x,z,count | panels on the roof around this plan point |
| `cellarhatch` | x,z,w,d,rotY | sloped double hatch at the wall, 0.5 high |
| `vane` | x,z | weather vane on the ridge above this plan point |
| `canopy` | x,z,w,d,y,side | fabric awning above a shop window (colours in style.awning) |
| `signboard` | x,y,z,rotY,w,h,text | shop sign on the facade |
| `flag` | x,y,z,rotY,color | flag on the facade |
| `belltower` | x,z,w,d,h,roof | small tower on the roof (town hall: clock, school: bell), `clock:bool` |

## furniture
`x,z` = centre, `y` = bottom, `rotY` = front direction; `w,d,h` normally equal the catalog. **rug, curtains, picture, mirror may have other sizes — use the record's w/d/h.**
Objects standing on others have `y` > floor (tv, table_lamp, computer, plant_small, coffee_machine, globe). `kitchen_corner`: back walls are local -z and -x (`mirror`: -z and +x).
`sofa_corner`: back along -z, the long arm at local +x, `mirror` → at -x. Chairs near tables and stools near pianos have front = towards the table.
Not solid: rug, picture, mirror, curtains, clock_wall, towel_rail, kitchen_wall, hood, lamps on ceilings, tv, table_lamp, computer, plant_small, coffee_machine, globe, toys, pet_bed, pet_bowl.

## lights
`kind:'exterior'` = wall lantern beside a door (with `rotY` = outward). `ref` = furniture id of the lamp. y = bulb height.

## interact
`id` = `ref` = furniture id. x,z,rotY = free approach point. Extra: `room`. Kinds: sit lie fridge stove sink tv computer wardrobe shower toilet bookshelf chest fireplace piano guitar easel telescope chess washing
aquarium bird_cage treadmill weights sew toys vending pet_bowl work shop.
- `slots[].y`: **sit** = height of the seat surface, `rotY` = where the sitting person looks (away from the backrest). **lie** = top of the mattress, (x,z) = middle of the lying body,
  `rotY` = direction from head to feet (the head is on the pillow at the −forward end). **stand** = floor.
- `slots[].ax,az` = own approach point of that slot when it differs from the common one.
- computer, piano and sew use the chair/stool in front of them as slot (that chair has no `sit` record of its own); chess has two seats.
- tags: `own` (only the owner), `bed`, `cook`, `drink`, `wash`, `read`, `music`, `paint`, `sport`, `kids`, `chess`, `pet`, `food`, `patient`.
- `<house>/bed_main` has 2 slots, `<house>/bed_2` one; guest beds `pub_inn/bed_1..8` one each (tags `own`, `guest`).
- Work stations: kind `work`, tags `work`, `job:<job>` (doctor nurse police teacher waiter cook mechanic driver entrepreneur postman courier seller farmer baker florist librarian innkeeper clerk), `anim:<anim>`.
  Customer side of a till: kind `shop`, tags `shop`, `shop:<building id>`; school desks: kind `sit`, tags `pupil`; café tables: `sit`, tags `cafe`.
- Player homes (`house_31..42`): `playerHome:true`.

## Notes for consumers
- `sofa_corner` has two box colliders `<id>#c0` (back row) and `<id>#c1` (long arm); `round_table` has one circle collider.
- Chairs and stools may stand up to 12 cm under their table; everything else never overlaps.
- Customer interacts of public buildings are `pub_x/shop_N` (kind `shop`), their `ref` is their own id. Work stations have `ref` = the furniture id and the tag of the job.
- Every house has `initial`: `built`, or `plot` for `house_43..48` (full data, but the house appears only after the mayor's permit). `house_31..48` have `playerHome: true`.
- Every house has two own beds `<b>/bed_main` (2 slots) and `<b>/bed_2` (1 slot) and one own `chest`.
- No room is empty: `furnish.DENSITY` gives per room type the minimum share of floor under furniture and the largest bare circle. `Furnisher.topup()` fills up, `validate_buildings.py` checks it.
