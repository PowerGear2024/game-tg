# CLIENT: progress (1 January 2027)
Files: `frontend/js/{app,camera,interact,stream,blanks}.js`, `nature/*`, `perf/index.js`, `ui/map.js`; small edits in `terrain/*`, `env/lights.js`, `props/index.js`, `lib/shared.js`, `ui/{hud,layout}.js`, `landmarks/square.js`.
Look: server with `TOWN_WORLD=city DEV_MODE=1`, own `PORT` and `TOWN_DB_PATH`; `/?q=low|medium|high`; `__town.tp(x, z)`, `__town.app.stream.stats()`.
## Done
- `stream.js`: 64 m chunks in two rings (view; solid = physics, doors, props) plus one opened storey section of a block. Work runs in slices; removal frees the GPU.
- Real server, medium 960x600: 1118 m from the old quarter to Freedom Square, no loading screen, 0 frames without ground, 0 holes, 52 fps, p95 37 ms.
- Teleport behind a veil, spawn in a flat, camera, mini-map, place names, landmarks, tree and fair, home messages of BUILDER.
- Residents: about 40 bodies near the player; at the tree none in the air, none in a wall. Numbers at the tree: 42 fps (1280x800 medium, 276k triangles), 69 fps (390x844 low on a PC, 97k).
- Four places visited four times, low and high: geometries, textures and memory stay level. Heap 148-175 MB low, about 260 MB high (stand-in server, no residents).
- Resolution steps on low do not reallocate: worst frame 17 ms (was 70-140).
- World `quarter`: same programs and matching pictures before and after on a stand-in server; runs on the real server.
## Not done
- Long frames: 188 over 50 ms in that walk, worst 405 ms. Only 42 frames had over 12 ms of script, so most of it is waiting for the GPU or other programs. Not measured on a quiet PC.
- The first frame after loading still has about 120-140 ms of script (shader programs).
- Leaf overdraw: shorter LOD distances gave no gain in an A/B test (21.5 against 22.3 ms a frame), so nothing was changed. Needs fewer or tighter leaf cards.
- Not checked: a real phone, memory on the GPU, bodies in walls away from the square, summer and rain in the city, a changed house (`home_build`).
## Next
1. A real phone in Telegram: fps, memory, heat. 2. Warm the remaining programs behind the splash. 3. Leaf cards.
4. Apartment stairs: the server's `locate` returns nothing 1.5-2.5 m above a floor; the client has a workaround, SERVER/NAV should check theirs.
5. ECONOMY: `transport_driver` still works at `pub_hall`; CITY suggests `pub_tramdepot`.
