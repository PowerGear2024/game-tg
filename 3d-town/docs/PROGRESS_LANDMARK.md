# LANDMARK: progress

Files: `frontend/js/landmarks/*`, `dev/preview-landmarks.html`, `dev/export-landmarks.mjs`.
Look: `python dev/serve.py 8410`, then `/dev/preview-landmarks.html?h=18&s=winter&snow=0.15&ids=opera` (camera `&p=x,y,z&t=x,y,z`, world coordinates; flat ground at y = 0); `&area=1&R=190` = real surroundings of the square only; `&q=low`.

## Done (15)
- Freedom Square set (7): Derzhprom, Karazin, northern building, hotel (new crisp sign), chancellery, hotel by the square, the square (hedges, lawns, paving turn white at snow 0.02..0.15).
- New (8): `shevchenko`, `mirror`, `opera`, `shev_theatre`, `blagovest`, `uspen`, `pokrov`, `station`. Each seen rendered: summer day and winter evening.
- Shared parts: `classic.js` (arches, domes, crosses, beds), `figures.js` (people), `letters.js` (signs), `water.js` (pool, film, jets; ice in winter).

## Measured (preview, this PC)
- Near triangles, medium: opera 6.7k, mirror 6.4k, shevchenko 7.8k, pokrov 6.9k, uspen 11.8k, shev_theatre 4.8k, blagovest 9.2k, station 11.8k. 1 draw call each, mirror 2.
- Low near: 1.9k..4.8k, except shevchenko 5.03k and uspen 6.2k (above the 5k target).
- Longest build slice 1..5 ms, Derzhprom 6.6 ms; single runs reached more on the busy PC. `dispose()` frees all landmark meshes and shared textures.

## Facts
- From articles: pylon with 16 figures climbing counter-clockwise from Kateryna, pose of the poet; opera = slab of Artik tuff on six piers; Annunciation 5 domes, 80 m tiered tower, striped rows; Assumption plan, 5 domes, 3.7 m dials, 89.5 / 68 m; Intercession 3 domes, gallery, tent bell tower; station ten-column portico, 42 m towers, clock on the southern one; mirror: white pavilion with a spire.
- From general knowledge: facade of `shev_theatre` (no description found), number of columns and the dome of `mirror`, folded panels and stairs of `opera`, tier details and colours of the churches, lanterns, wings and hipped roof of the station. No photo was compared.
- On purpose: soldiers, flag and rifle of the last monument groups are plain townspeople; no emblems.

## Not checked
- The game itself, relief, frame rate on a phone, rain, walking up the stairs, the 8 new ones among their real neighbours.
- `setQuality` at run time does not rebuild: coarse geometry is chosen when a landmark is built.

## Wiring
- API in the head of `index.js`; new: `supports(id)` (stairs and terraces), in the world data since version 7 (CITY).
- After any change here: `node dev/export-landmarks.mjs 8411` rewrites `landmark_data.json` and warns about doors that cannot be reached; then CITY regenerates `shared/world`.
- After an export tell CITY, who rebuilds the world. HOLIDAY: tree at (512, -92).

## Second part (1 January 2027): Constitution Square and Central Park (11 new, 26 in all)
- Square: `shpil`, `pratsi` (passage through the court), `horsovet`, `fountain_k` (file `nike.js`), `puppet`, `history`. Shared: `house.js` (street fronts).
- Park: `colonnade`, `wheel` (turns, 24 cabins), `cable_p` + `cable_pp` (file `cable.js`: each station draws its half of the 223 m line, 9 pylons, 38 cabins placed by the clock), `park_fountain` (new record, replaces the prop `fountain_main_k3`). Shared: `park_common.js`, `mover.js` (moving parts with the same levels of detail; painted cabins = instance colours).
- Triangles far / mid / near (high, still part): shpil 668/6086/15194, pratsi 816/5816/12708, horsovet 784/3672/8956, fountain_k 790/1584/2336, puppet 336/3058/5996, history 232/3068/4354, colonnade 754/5536/8354, wheel 306/936/1232, cable_p 758/2050/3666, cable_pp 768/2076/4160, park_fountain 824/4016/5536. Moving parts come on top and are not in these numbers.
- Building work goes through `ctx.perf.slice('landmarks')` in `index.js`. Longest slices in the game 1.8..5.9 ms, pratsi 10.9 before it was cut finer (6.6 in the preview after): the 4 ms target is not met everywhere.
- Walked in the game: colonnade, platforms of the wheel and both stations, passage of pratsi both ways, steps of horsovet and history, round the fountain.
- Generator: `park_fountain`, path `park_4` led round the wheel, new path `park_7` to the wheel, `clear` of the colonnade (two maples in front of the sign left out). `supports` may have their own `rot`. `export-landmarks.mjs --add file.json` = records the world does not have yet.
- After every world rebuild: `python -X utf8 tools/townspeople.py` (SIM), then tests city, physics, nav, townsfolk.
- From articles: shpil (7 storeys, 11-storey tower, spire, arch), pratsi (rounded trapezoid, courts), horsovet (5 storeys, 2 projecting bays, clock tower with obelisks), monument (sizes), colonnade 1952 / 2006, wheel 55 m 2012 closed cabins, cable car two-seat cabins in 4 colours and a mosaic at Pavlove Pole.
- From general knowledge, not confirmed: colours and decoration of all fronts, look of the colonnade, of the wheel cabins and lights, of the park station; puppet and history fronts. The mosaic is our own drawing. Signs are in Ukrainian.
- Not checked: a real phone, rain, summer inside the game (`setSeason` left my pictures in winter; summer seen in the preview only), riding the cable car (the ride follows `transit.cable`, not the cabins).
- Known: landmarks beyond the view ring are not drawn at all, so the spire and the wheel are not seen from afar.

## Third part (1 January 2027): every remaining place of CITY.md §7 has its own model (30 new, 56 in all, and the 3 factory sheds)
- City: `synagogue`, `derzhbank`, `gorny` + `gorny2` (file `gorny_pair.js`), `salamandra` (court and passage open), `drama`, `concert`, `zoo` (arch open), `scientists`, `chimera`, `slovo`, `law`, `khpi`, `university_old` (residence; two gate arches open), `post`, `railadm`, `dk_zal`, `mosque`, `circus`, `market` (walk through the nave), `levada_st`, `hh_church`.
- Far places: `metalist` (both end gates lead to the pitch), `dynamo`, `tv`, `bot_gh`, `spring` (pool with water), `kids_st`, `foma` (covers, containers, gate; the 90 stalls stay props), `workshops` and `shed_k1..3` (file `hall.js`, one builder for any size; `shed.js` takes its walls from the generator).
- Shared additions in `house.js`: `rect, hip, archFace` (wall with one big arch, horseshoe or pointed), `quoins, archRow, corbels, gothic` (pointed window), `teeth`. `MAXL` in `material.js` is 64 light slots now (62 in use when everything is loaded).
- Generator: `world.py make_landmarks` puts the stalls of a `market` landmark also when the module has its own walls. Nothing else in the plan changed.
- Corrections (sources: fb.ru article on the museum, telegraf.com.ua on the Palace of Labour, objectiv.tv on the Intercession cathedral, uk.wikipedia on the fountain): `history` rebuilt (golden brick, glass hall on concrete trees towards the square, old front at the back), `pratsi` figures with shield and anchor, `pokrov` gilded domes, `mirror` pure white with arches and plaster heads on the keystones.
- World regenerated last at 05:05 (only colliders, doors and supports of landmarks differ), then townspeople.py, farhouses.py, doc.py; tests city, physics, nav, expand, townsfolk, farhouses pass. `index.js colliders()` adds the body of every landing (flat support 0.42..2 m), so nobody walks in under it.
- Slices: `index.js` begins a step only within the first 1.6 ms; `pratsi` and `history` cut finer.

## Next
Walks through the passages in the game, pictures in the evening and at 390x844.

Note from CLIENT (1 January 2027): `square.js`, paving mesh of Freedom Square raised from 0.02 to 0.038: near the camera the city ground (1.4 cm higher) showed through and a straight seam ran across the picture.

Note from CLIENT (1 January 2027): `landmarks/far.js` (new) + `setFar(rows)` in `index.js`: tall landmarks (20 m and more) and the three sheds stand on the horizon, at most 800 triangles each, one mesh with your material; each hides when its real model is loaded. A new landmark needs nothing extra.
