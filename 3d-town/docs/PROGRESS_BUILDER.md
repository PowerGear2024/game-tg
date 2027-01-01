# BUILDER: own houses, renovation, furniture (1 January 2027)

Files: backend/sim/{builder,mayor}.py, backend/world/lots.py, frontend/js/builder/*, tests/test_{builder,builder_flats,mayor,city_plots}.py

## Done
- Flats and houses: buy furniture, place, turn, move, store, sell; repaint walls and floors room by room with a live preview; helpers get the right from the owner.
- City plots: 253 of 254 can be bought and take every one of the 10 plans. Chain: buy (governor) -> design -> application -> permit -> construction -> move in -> furnish -> sell.
- A plot is a house "still to be built": lots.py (server) and lots.js (client) derive it from the world data, shared/world and worldHash are unchanged. Ids are house_NNN.
- Older saves: a plot bought as plot_NNN is renamed at load, a waiting application too.
- Proof in the real client: three houses in three districts (flat, 0.8 m slope, 5 m hill), restart, second player sees them and walks in; bought sofa, stove and bed are usable.
- Deputy: decides only his kinds of applications; building, board, taxes and grants are refused by the server. Board header follows the title Mayor/Governor.

## Measured on the dev machine
- 253 built player houses: simulation start 7-26 s (depends on load), about 1 GB, tick avg 3.2 ms, p99 6-13 ms, save 256 KB. Empty plots: tick avg 3.2-3.9 ms.

## Not done
- house_300: a campfire stands in the middle of the plot, so it is not for sale (CITY could move it).
- Goods groups `renovation` and `garden` are switched off: nothing in the world shows them yet. Fences, paths and trees of an own plot cannot be changed.
- A crowded template bedroom has no free wall for a third wardrobe; the editor then proposes a place in the room.

## Rules
- Heights in records are absolute: take the floor from `levels[].y`, never 0.2 / 3.2. After a change of plans or lots.py: `python -X utf8 tools/worldgen/farhouses.py`.
