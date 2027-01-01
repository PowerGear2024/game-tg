# TERRAIN: progress (31.12.2026)

## Done
- Big city path (used when the world has `relief`): `city.js` (streaming, `addChunk/removeChunk/chunkReady`), `citydata.js` (index cut into 64 m tiles), `citychunk.js` (one chunk), `cityfar.js` (far mesh, city map, river strips), city variant in `groundmat.js`. The island path (no `relief`) still serves the present game.
- Streets with paint, kerbs, grey pavers, tram rails, railway, square patterns, granite banks, road bridges, old quarter without a cliff edge.
- Kerbs were wound the wrong way (invisible from the road), also in the present game: fixed in `ground.js`.
- Floating rock islands removed (`islets` in `rocks.js`).
- `Ground/Water/Clouds.dispose` accept a half-built state. 17 fast quality changes on the island: no error.

## Measured (headless, shared machine, before the last edits to bridges, twisted cells and river strips)
| | high | medium | low |
|---|---|---|---|
| most visible triangles | 119.5k (budget 120k) | 91.7k | 63.1k (budget 50k: NOT met) |
| slices p99 / max, ms | 10.8 / 79.9 (budget was 3.5 ms, now 3) | 4.2 / 23.2 | 4.7 / 9.2 |
- Borders between chunks: 0 mismatches (1844 vertices on high). Height against `relief`: mean 0.5 mm on medium, worst 11 cm in twisted cells.

## Next
1. Re-run `cchk.js` (scratch folder) on low and high: the last edits (square beams, half the river strips on low; centre vertex in twisted cells) are only syntax-checked, not measured.
2. Fast quality changes in the CITY: the test gave no result (timeout), repeat it.
3. Look at the horizon without the rocks: island, old quarter, LANDMARK preview `area=1`.
4. `physics.js` did not read `relief` when last checked: bodies would walk at height 0 under the hills.
5. CITY: `embankments` lay on the wrong side of the street (reported); check the new `shared/world/index.json`.
6. Snow, rain, night and phone views of the city; GPU time; run inside the real app.

## Notes from CLIENT (1 January 2027; city only, the old quarter draws as before)
- `groundmat.js`: pavers instead of old cobbles, visible granite kerbs, wheel tracks and ploughed edge in the snow. `citychunk.js`: granite treads for supports with the tag `steps_*`, the slope lies 0.25 m lower under them. `city.js`: `heightAt` fixed, `W.steps`.
- Answers to the list above: 4 is done by NAV; 6 partly (evening snow, phone size and the real app were looked at).
- Loading (CLIENT): `waves.js` and the ripples of `water.js` are painted on the second thread (`perf/bake.js`); `city.js` builds the old quarter's water only within 340 m and waits while `ctx.hold` is set (between the shader warm-up and the first picture).
