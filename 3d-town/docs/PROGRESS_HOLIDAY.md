# HOLIDAY: progress (1 Jan 2027, later the same night)
Files: `backend/sim/holiday.py`, `shared/holiday.json` (place, stalls, poles, arches, snowmen, collisions), `frontend/js/holiday/*`, `dev/preview-holiday.html` (`?main=1&cam=m_front|m_side|m_near|m_far&q=`), `tests/test_holiday.py`.
## Done
- World `city`: main tree at (512, 6, -92), 17.5 m; the 11 m tree of the old quarter stays. One model for both (`TreeModel` once, `Tree` per place).
- Fair in the neck of the square: 4 stalls, 2 kiosks, 2 lit arches with the countdown (24 degrees beside the axis, so they do not hide the foot of the tree), 8 candy poles with strings of light, 4 snowmen. 3 m each side of the axis Sumska - round are free (tested).
- Collisions lie in nav/physics only while the holiday lasts (`nav.add_area('holiday')`, client `physics.addArea`), same file for both sides.
- Feast: two gatherings, the players are called to the main one; up to 80 townspeople from within 350 m (`for` of the event), the thirty stay at theirs. Voices, tea, cheers, fireworks follow the nearest tree; farther than 130 m the salute stands over the square.
- Server message `holiday` has `tree: {x, y, z, scale}` in the city only.
## Measured (triangles of one tree with bulbs and balls, without shadows)
high 79.7k (up to 53 m), medium 23.7k, low 8.3k, far 2.4k. Needles: narrow sprays with short needles, blue-green, caps of snow. Fair: 15k near, hidden beyond 150 m. Model: 133 pieces, 0.3 s in all, longest 11 ms; one house garland of the old quarter takes 60-95 ms (BUILD's `buildShell`), so it belongs behind the loading screen (`settle`).
- Seen live on the city server: evening with townspeople, staged Old New Year midnight with the crowd, countdown, salute. 22/22 tests.
## Wiring in app.js (CLIENT, done)
`this.mod.holiday?.mount({ props: this.mod.props, physics: this.physics }); await this.mod.holiday?.settle(6000);` and in the arrival film `app.mod.holiday?.near(s.x, s.z)` instead of the distance to (0, 0).
## Not done / next
- Stalls are scenery: no seller's counter to buy from (needs `interact` + goods: ECON, JOBS).
- Shadows of the tree add about 10k triangles on high and 6k on medium. Real phone not tried. GPU time not measured.
- CLIENT: in the big city the module loads after the first step when the tree is nearer than 420 m, otherwise 75 s later; before the first step only when the tree is nearer than 130 m.
