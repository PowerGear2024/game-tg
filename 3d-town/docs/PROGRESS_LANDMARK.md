# LANDMARK: progress

Files: `frontend/js/landmarks/*`, `dev/preview-landmarks.html`.
Look: `python dev/serve.py 8350`, then `/dev/preview-landmarks.html?h=18&s=winter&snow=1`; `&area=1&R=190` = real surroundings from `shared/world/area_svobody_flat.json` (loads for about 50 s), `&tree=1` = New Year tree, `&q=low`, `&ids=karazin`.

## Done: Freedom Square set
- Derzhprom, Karazin main building, northern building, hotel «Харьков», regional administration (governor's chancellery), hotel by the square, the round square itself (`lm_svobody`: paving, lawns, hedges, flowers, benches, two kinds of lamps, flat fountain with jets, winter deer in a golden ring, glazed metro pavilion, New Year tree spot).
- Seen rendered: summer day and winter evening, eye level and air, with and without the real surroundings, no script errors.
- Measured from the square: high 50.7k triangles, low 20.2k, 8 draw calls.
- `colliders(id)` and `doors(id)` return data for all of them; nobody walked through them yet.

## Not checked
- In the game itself: `app.js` does not create `Landmarks` yet. Relief (y about 6) not tried, preview is flat.
- Frame rate on a phone. Longest build slice was 8.5 ms on a busy machine against the 5 ms target.
- Night after 21:00, rain, close looks at the hotel by the square, the chancellery and the fountain/deer.

## Wiring for others
- APP: `import { Landmarks } from './landmarks/index.js'`; `new Landmarks(ctx)`, `await load()` (one world) or `addChunk(part.id, part)` / `removeChunk(id)`; `setClock`, `setHoliday(active)`, `setQuality`, `update(dt, camera.position)`.
- `lm_svobody` is added by the module together with `lm_derzhprom`.
- CITY: `layout(rec)` in `square.js` gives trees, bushes, benches, lamps, lawns (`forbid`) and `treeSpot` (512, -92). Inside the round (r 51 at 428, -138) and the neck `sq_svobody` remove own trees, bushes, beds, `fountain_main`, kiosk, statue, street lamps. Replace the solid boxes with `landmarks.colliders(id)`.
- CITY: Derzhprom street gaps are at +-16.45 degrees from the axis; `foot` sectors: 158..178.5, 186..211, 218.5..239 (r 61..92).
- HOLIDAY: tree position (512, -92).

## Next
1. `LANDMARKS.md` with facts and sources; the "not checked" list above.
2. Shevchenko monument and garden entrance.
3. Mirror Stream, Opera, Shevchenko theatre, Annunciation / Assumption / Pokrovsky cathedrals, railway station, Constitution Square, house with the spire, house with chimeras, Central Park and Ferris wheel, cable car, Metalist, Barabashovo, circus, choral synagogue, mosque.
