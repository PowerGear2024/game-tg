# NAV: navigation and physics (1 Jan 2027, 02:20)
Files: backend/world/{arch,areas,physics,nav}.py, frontend/js/physics.js, tests/test_nav.py, tests/test_physics.py. All live.

## Done
- `areas.load('shared/world')` -> one world; houses are lazy `arch.House`. `Physics(world)`, `Nav(world, physics, cache=...)`: relief, building `y`, interiors put up and packed by storey.
- City (760 houses, 1.5 x 1.3 km): cached start about 5 s and 550 MB; after a small edit about 13 s; without a cache 70-90 s CPU and 885 MB (above the 700 MB goal: build the cache, then restart).
- Three-level routes, rides (`request(..., ride=True)`), open staircases and shops, closed foreign flats, `nav.busy`.
- Browser physics = server within 1e-6 m (43 chunks, 69 storeys). `addAreaSteps`, `dropAreaSteps`, storeys with `building`.
- City check: 10371 stair flights walkable, 1648 of 1660 outer doors passable; the rest was sent to CITY.
- Flats furnished by players: `block['over']` (format in arch.py) + `nav.refit(block_id, number)`: 1-3 ms a call, the grid (25-40 ms of work) is made in slices
  when a path needs it. 3000 flats at start: 22 ms, 9.6 ms at most per 4 ms tick while it catches up (collector off). Equal to a build from nothing (test_flats).
- Fixed: a rebuilt house got its old storeys back after drop_area + add_area. `locate` had a hole from 1.5 to 2.5 m above every floor (half landings were "street"): now the lower storey, server and browser.
- Load, 500 players + 150 residents, 0.1 s ticks, private script without the game server, CPU about 87 % busy with other work:
  7 routes/s asked: nav slice p50 3.5, p95 4.8, p99 11.2, max 327 ms; route answer p50 0.2 s, p95 4.4 s; 671 MB.
  Limit about 11-13 routes/s; above that the queue grows (all 650 asking within 20 s: answers after 10-36 s).

## Not done / known
- The 5 ms goal holds for about 95 % of the slices, not for all. Part of the peaks is garbage collection and other programs; not separated. Repeat on a free machine.
- About 16 of 530-700 trips in the load run got stuck for a moment (open door leaves, other causes not looked at).
- Browser: about 2 % of addAreaSteps steps take over 2.5 ms, single ones 15-28 ms on this machine.
- After a house is removed and put back, 1-5 narrow cells behind it may stay closed (4 of 40 houses); no door was among them.
- City mode was run only through Physics/Nav, not by me through the real server. tests/test_server.py was not run to the end by me; test_sim.py hit my time limit after 6 clean days.

## Next
1. Load run through the real server on a free machine. 2. Cheaper long routes (`_far`, indoor string pulling). 3. Recheck doors and bushes after CITY's next world.
