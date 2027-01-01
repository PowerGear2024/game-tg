# CLIENT: progress (1 January 2027)
Files: `frontend/js/{app,camera,interact,stream,blanks}.js`, `nature/*`, `perf/*`, `landmarks/far.js`, `ui/map.js`, `tools/preload.py`, `dev/camera-check.mjs`; small edits in other modules are noted in their PROGRESS files.
Look: server with `TOWN_WORLD=city DEV_MODE=1`, own `PORT` and `TOWN_DB_PATH`; `/?q=low|medium|high`; `__town.tp(x, z)`, `__town.app.stream.stats()`. Numbers: `docs/PERF.md`, tables 4-6.
## Done
- `stream.js`: 64 m chunks in two rings (view; solid = physics, doors, props) plus one opened storey section of a block, sliced work, teleport behind a veil, residents, landmarks, tree and fair. Memory level after repeated visits.
- Plants are drawn depth first: 1.2-1.7 ms of GPU in the garden (was 5.1). Lamps light only what they reach.
- Loading on the phone profile: 11-16 s from tap to walking, middle 13 s (was 34). Textures and tree shapes on a second thread (`perf/bake.js`), a preload list in `index.html`, chunks planned once the spawn is known, three.js minified.
- After the first step (`app._later`): far landmarks, creatures, holiday, board, 3D portraits. What belongs to a place comes when the player gets near it, at the latest after 110 s.
- Camera looks up to about 50 degrees in follow mode, -30 in free mode.
- Tall landmarks and the sheds stand on the horizon: one mesh, at most 800 triangles each.
- Mini-map of the city: paving, fountains, monument, Ferris wheel, stadiums, domes, crossings, tree, fair.
- TRANSPORT's hooks are in; without tram messages nothing changes. Two rides of about 170 m on real city servers (low): p50 21-23 ms, p95 44-46 ms, no errors; single long frames up to 0.9 s, partly from taking pictures.
## After adding or removing a js file
Run `python tools/preload.py` (`--check` only compares). Painters and shapes for the second thread: see the head of `perf/bake.js`.
## Not done
- 12 s is reached only in calm runs, 8 s not at all. Largest pieces left: bodies of residents, building the chunks around the player, shader programs.
- Trams: branches beside the road cover the picture while riding; trees do not fade.
- After the first step the first 3 s still have frames up to 100-200 ms on this PC.
- Name plates on block stairs (BUILDER's change) not looked at. A real phone, GPU memory, summer and rain in the city not checked.
