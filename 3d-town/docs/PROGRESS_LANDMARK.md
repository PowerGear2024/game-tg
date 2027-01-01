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

## Next
Constitution Square (`shpil`, `horsovet`, `pratsi`, `fountain_k`), park (`colonnade`, turning `wheel`, cable car along `transit` id `cable`), then chimera, synagogue, mosque, circus, Metalist, the rest of CITY.md §7.

Note from CLIENT (1 January 2027): `square.js`, paving mesh of Freedom Square raised from 0.02 to 0.038: near the camera the city ground (1.4 cm higher) showed through and a straight seam ran across the picture.
