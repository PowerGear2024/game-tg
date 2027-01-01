# CITY: progress (data version 7, 1 Jan 2027)

Files: `tools/worldgen/city/*`, `shared/world/*`, `tests/test_city.py`, `docs/CITY.md`, `dev/preview-area.html`.
Build (from the root): `python tools/worldgen/city/world.py` (1-4 min), then `tools/worldgen/city/doc.py`, `tools/worldgen/city/area.py svobody`, `tests/test_city.py`.
Look: `python dev/serve.py 83xx`, `/dev/preview-area.html?area=svobody` (mock server, about 45 s to load).

## Done
- 1548 x 1288 m, 525 chunks (largest 14 KB gzip), index 190 KB gzip; `shared/world` 14.3 MB without the area files (23.7 MB, test only).
- 7902 flats in 28 districts, 254 building plots, 43 ready private houses, 57 landmarks and sheds, 24 new bridges, 3 trams, trolleybus, metro, cable car.
- Version 5: Freedom Square from LANDMARK's data (colliders, doors, trees, benches), parapets on the river side, trolleybus round the garden, PROPS' city kinds, 409 shop premises (50 bakeries, 25 furniture, 23 workshops, 27 flowers, 4 cinemas), index `far` and positions/style in `blocks`.
- Version 6: 40 real steps on «Каскадная лестница», path ends led into their street, two bridge railings cut back from street doors, no bushes inside houses.
- Version 7: 127 houses pushed apart (at most 0.56 m, no overlaps left), LANDMARK's export with stairs in `supports`, tram depot `pub_tramdepot`, two shop template corrections.
- `tests/test_city.py`: 15 of 15.

## Not checked
- Nobody walked the big city on a server; the area was only looked at in the preview, in winter, from three places.
- Shop interiors were checked by overlap and reachability only, not seen rendered. JOBS' bots have not run there.
- Facts marked M or V/M in CITY.md section 7 and the places listed at the end of section 6 have no source.
- Trees of the square in winter look noisy in the preview (NATURE).
- From NAV's list: no obstacle found at `pub_post`, `pub_bakery`, `pub_shop_8` back doors within 2 m, and nothing at `b_516`, but a neighbour stands about 2 m behind `pub_bakery` and `pub_shop_8`. Door leaves of `b_289, b_400, b_433, b_435` not looked at.

## Next
1. When a landmark module gets new `solids`, `doors` or `layout`: `node dev/export-landmarks.mjs 8411`, then rebuild.
2. Copies of village houses as public buildings on Sumska (flower shop, bakery) look too rural: move them into block premises.
3. No room for: gazebo and fishing spot at the Zhuravlivka hydropark.
