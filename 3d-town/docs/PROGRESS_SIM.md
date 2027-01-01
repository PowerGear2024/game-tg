# SIM: residents and townspeople

Done
1. Townspeople of the big city (TOWN_WORLD=city): `shared/townspeople.json`, 1406 people with face, clothes, character, flat, job, timetable. Made by `python -X utf8 tools/townspeople.py`; the same world and seed give the same file.
2. Every shop (409) and every numbered public building (43) has two people in two shifts; every trade of the 13 squares has one (`post` = key in careers.json). The 12 old public buildings stay with the 30 residents.
3. `backend/sim/townsfolk.py` (`sim.folk`): a place is a function of seed, day and hour. A body exists only within 120 m of a player (60 m inside shops), about 40 around one player (50 at most measured), 150 in all, fewer with more than 100 players online.
4. New Year holidays: in the evening people of the centre stand in circles around the tree (512, -92). An event with `for` (ids) leads exactly these people to it.
5. Talk, gift, card and orders (goto, follow) work with them; no message format changed. `sim.everybody()` = the thirty + bodies near players, `sim.resident(id)` finds either.
6. Work: `on_duty(place)`, `workers`, `relieve`, `assign`; `sim.work.duty()` is read at 4:00 and on `bot_shift`.
7. Blocks of flats: people get into shops and entrances (NAV's rule); strangers' flats stay closed.
8. Fixed in the town of thirty: crash of wish() after the feast, hop without height, guests at work invited to dinner, a child frozen at home, bodies in furniture after a talk, stale door leaves after a restart, a dog swaying in a lobby.
9. Fixed by weeks on seeds 11-14: bodies far from players went through a leaf that had closed again; pets lay down where a front door swings or on the other side of the owner's wall; every second hop was refused; a friend stood like a post for 45 s; a repairman called into somebody's house had no right to enter.
10. Sellers of the fair: `poi_fair_*` = stands exactly at the point, faces `rotY`, sells.

Checks
- `tests/test_townsfolk.py` (30 s). `tests/test_sim.py --seed N` (a week, 3-4 min); new there: errors hidden by the guard.
- Tests changed on purpose: door check follows the walked line, 1.2 m around doors are not "a wall", a garden party may wait for the rain to end; at 23:48 at least 25 (was 31) of the town sleep, and nobody whose bedtime passed 40 min ago is up, except on a call.

Open
1. Single long ticks (100-250 ms of wall time, hardly any CPU time in them) were seen while many programs ran; pauses of the garbage collector not measured; measure again on the real server.
2. The generator must run again after every change of shared/world (flats and shops are read from it); tests/test_townsfolk.py tells when it is needed.
3. Not tested: 500 real connections with townspeople, a week in the city, picnic, birthday, flats as homes of the thirty.
4. Ideas: townspeople as passengers of trams and metro, pairs and families walking together, umbrellas are there but no rain clothes.
