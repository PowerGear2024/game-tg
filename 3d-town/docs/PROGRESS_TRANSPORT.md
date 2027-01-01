# Транспорт: состояние работ

Владелец: TRANSPORT. Этап 1 (трамвай) готов, все врезки стоят в проекте, поездка на линии 6 проверена в самом проекте. Запущенный раньше сервер нужно перезапустить. Этап 2 (такси) готов, в проекте, без коммита (ниже). Этап 3 (метро) не начат.

## Исправление пробок (проверка выпуска, дефекты 2 и 8): готово, в проекте, без коммита
Причины: 1) вагону на остановке нужно 7 м, а звонок и отвод человека работали с 5 м, человек между 5 и 7 м держал вагон вечно. 2) «Вокзал» (25; 345): последние 61 м там один путь на три линии, правил для него не было. Опоздавший вагон въезжал, когда другой хотел выехать, и они ждали друг друга, а следом вставал весь город. То же возможно на концах линий и на двух пересечениях.
Что сделано:
- `tramline.zones_of` находит общие участки пути сам (4 конца и 2 пересечения); `Transport._zones`: при опоздании въезжает только тот, кто участок занял; `_unlock`: кольцо ожидающих размыкается, последнее средство после 60 с стоянки без причины.
- Отвод с путей: через 8 с, у опоздавшего вагона через 4 с, вернувшегося за 90 с через 1,5 с; сразу всех перед вагоном. Жители отходят сами и не выбирают место на путях (`on_rails`, `townsfolk.beside`).
- Догон: короче стоянки, до +18 % хода; `_dispatch` переставляет вагон на его место, только если игроков нет в 260 м от обоих мест и внутри нет игрока; линия, опоздавшая целиком на интервал (120 с), берёт следующий рейс.
- `taxi.spot` без земли под точкой; `vehicles.tick`: ошибка одной машины не останавливает остальные; такси уезжает с путей, если ждёт вместе с трамваем.
- Табло: время стоящего вагона не растёт.
Долгая проверка: `TRAM_MINUTES=60 TRAM_SEED=1 python -X utf8 tests/test_transport.py Trams.test_65_crowd_on_the_rails` (2 минуты = 1 час города).
Следующий шаг: этап 3 (метро), только после слова координатора; сначала короткий план с нужными данными мира.

## Этап 2, такси: готово, в проекте, без коммита
- Файлы: `backend/sim/roadnet.py` (сеть улиц, маршруты, светофоры на них), `backend/sim/taxi.py` (7 машин, цена, вызов, оплата, возврат, посадка, смена таксиста, бот), `frontend/js/transport/taxi.js` (место в машине, знак на крыше, карточки, пульт), врезки в мои `transport.py` и `transport/index.js`. Чужих врезок нет: машины идут через `sim.vehicles`, пассажир через врезки трамвая. Запущенный раньше сервер нужно перезапустить.
- Деньги: 25 + 3 за каждые начатые 100 м, в казну. Отмена в пути, обрыв связи до посадки, нет проезда, перезапуск сервера: всё назад, один раз. Не пришёл за 90 с или отменил, когда машина уже ждёт: остаётся 25. Работа `taxi_driver`: платит город, 78 в час и чаевые.
- Для карты и телефона: `app.transport.taxi.open() / to(x, z, имя) / toPlace(id) / state / cars()`.
- Трамваи стоят на красный: ожидание заложено в расписание (`Line.see`, `_way`), на остановке двери при этом открыты; опоздавший вагон смотрит на светофор сам. Часы светофоров: круг 24 с по времени сервера, лампы у игрока идут по его часам.
- Проверки: `tests/test_transport.py` 24, из них такси 50..54, светофоры 55. В проекте видели: смена таксиста с жителем и выплата. В копии: поездка пассажиром, телефон, трамвай на красном.
- Ограничения: машина сама держит маршрут, водитель управляет только газом и тормозом. Лампы по времени сервера и снег в салоне исправлены (PROGRESS_POLISH).
- Копия: `C:/Users/vaz33/AppData/Local/Temp/claude/s/758214164759/scratchpad/transport/w`; `sync.sh` обновляет её без `backend/dev-data`, `srv.sh` запускает сервер на 8460. `test_server` в копии даёт один отказ «production auth»: там нарочно нет `mayor_id.txt`.
- Дальше: кнопка на доске работ «путь к ближайшему такси» (WORK), потом этап 3, метро: сначала план с нужными данными мира.

## Файлы
- `backend/sim/tramline.py` – рельсы (повороты скруглены в дуги), линия, расписание, положение как функция времени.
- `backend/sim/transport.py` – вагоны, торможение перед людьми, посадка и билет, пассажиры, смена водителя, сообщения.
- `backend/sim/tramfolk.py` – жители, которым по пути, ездят; житель-водитель сидит в кабине.
- `frontend/js/transport/` – `path.js` (та же арифметика, что `tramline.py`), `model.js`, `trams.js`, `index.js`, `panel.js`, `sound.js`.
- `tests/test_transport.py` – 24 проверки, в том числе совпадение рельсов сервера и браузера (нужен node).

## Правила
- Линии 6, 20, 12; 20 вагонов; на каждой линии вагон каждые 120 с; круг 840, 720, 840 с; стоянка 8,5 с.
- Вагон идёт по своим часам `tau`. Человек на рельсах замедляет часы, потом вагон нагоняет расписание. Все считают место по одной формуле.
- Билет 6 монет на 5 минут, с пересадкой; списывается один раз через `economy.run`. Билеты хранятся в сохранении.
- Связь пропала: пассажир едет дальше и возвращается в тот же вагон. Вышел из игры насовсем: стоит у рельсов, потом дома.
- Смерть в вагоне: тело остаётся в вагоне до новой жизни, за пульт садится бот, пройденные остановки оплачены.
- Смена: работа `transport_driver`, оплата `economy.pay_shift`; долг за квартиру удерживается как с любой зарплаты.
- Перерыв сервера (`sim.advance`) вагоны не двигает: расписание считается от времени.

## Сообщения (`type: "transport"`)
От клиента: `hello`; `board {car, door}`; `off {door}`; `sit {seat}`; `stand`; `drive`; `ctl {t: -1|0|1}`; `doors`; `bell`; `leave`; `stop {id}`.

От сервера:
- `net {fare, ticket, t, lines: [{id, n, name, color, period, turn, stops: [{id, name, s, x, z}], calls: [[arr, dep, stop, dir, side]], ...}], cars: [[no, line]], c: [row]}` – один раз после `hello`.
- `cars {t, c: [row]}`; строка бота `[no, tau мс, ход x1000, опоздание с]`, строка игрока-водителя `[no, -1, s см, v см/с, dir, двери, pid]`.
- `riders {car, r: [[id, x, z, r]]}`, `ride {...}`, `off {pos, rot, why}`, `drive {...}`, `shift_end {stops, net, tax, debt}`, `bell {car}`.
- `stop {id, next: [{line, name, color, to, sec, car}]}` – ответ на `stop {id}`, до шести ближайших вагонов.

Для карты: `app.transport.lines[i]` (`n, name, color, stops, x[], z[]`), `app.transport.cars[i]` (`x, z, line, dir`), `app.transport.arrivals(id)`.

## Не сделано
- Такси и метро.
- Вагоны не останавливаются на светофорах.
- Ночью трамваи ходят так же, как днём.
- Камера пассажира может проходить сквозь ветки деревьев у дороги.

## Врезки в чужие файлы (уже стоят)
```diff
--- a/backend/sim/sim.py
+++ b/backend/sim/sim.py
@@ -36 +36 @@
-SYSTEMS = ("economy", "quests", "events", "homes", "vitals", "campaign", "mayor", "holiday", "careers", "folk")
+SYSTEMS = ("economy", "quests", "events", "homes", "vitals", "campaign", "mayor", "holiday", "careers", "folk", "transport")
@@ -122,0 +123 @@
+        self.transport = self._make("transport", "Transport")          # trams: economy and careers are there already
--- a/backend/sim/vehicles.py
+++ b/backend/sim/vehicles.py
@@ -189 +189,2 @@
-        return [p for v in self.values() for p in v.parts]
+        t = getattr(self.sim, "transport", None)
+        return [p for v in self.values() for p in v.parts] + (t.parts() if t is not None else [])
--- a/backend/sim/actions.py
+++ b/backend/sim/actions.py
@@ -843,0 +844,2 @@
+        if getattr(b, "tramcar", None) is not None and self.sim.transport.take(s.pid, kind, d):      # aboard a tram (transport.py)
+            return
--- a/frontend/js/app.js
+++ b/frontend/js/app.js
@@ -15,0 +16 @@
+import { Transport } from './transport/index.js';
@@ -259 +260 @@
-      this._bindNet();
+      this._bindNet(); if (this.world.transit?.length && this.world.relief) this.transport = new Transport(this);
@@ -1113 +1114 @@
-  _mayJump() { return !this.me.seat && !this.dead && !this.creating && !this.arrival && this.rig.mode !== 'free' && !(this.vitals && this.vitals.energy <= 0); }
+  _mayJump() { return !this.me.seat && !this.transport?.ride && !this.dead && !this.creating && !this.arrival && this.rig.mode !== 'free' && !(this.vitals && this.vitals.energy <= 0); }
@@ -1414,0 +1416 @@
+    if (this.transport) n = this.transport.bodies(b, n);
@@ -1433 +1435 @@
-      b.sample(now, dt);
+      b.sample(now, dt); this.transport?.carry(e, b, dt);
@@ -1462 +1464 @@
-    if (this.rig.mode === 'follow' && !this.dead && !me.seat && !this.creating && !this.arrival) r = this.inter.describe(this.inter.find(me), me);
+    if (this.rig.mode === 'follow' && !this.dead && !me.seat && !this.creating && !this.arrival) { r = this.transport?.prompt(me); if (r === undefined) r = this.inter.describe(this.inter.find(me), me); }
@@ -1489,0 +1492 @@
+    const tram = this.transport?.place(); if (tram) return tram;
@@ -1537 +1540,2 @@
-    this._updateSelf(dt);
+    if (this.transport) try { this.transport.update(dt); } catch (e) { this._complain('transport', e); }
+    if (this.transport?.ride) this.transport.self(dt); else this._updateSelf(dt);
@@ -1545,0 +1550 @@
+    if (this.transport) try { this.transport.draw(dt); } catch (e) { this._complain('transport', e); }
--- a/frontend/js/stream.js
+++ b/frontend/js/stream.js
@@ -83 +83 @@
-    const { app } = this, R = RING[app.ctx?.quality] || RING.medium, me = app.me, f = app.rig.mode === 'follow' && !app.arrival ? me : app.rig.focus, yaw = app.rig.yaw, vx = -Math.sin(yaw), vz = -Math.cos(yaw);
+    const { app } = this, R = RING[app.ctx?.quality] || RING.medium, me = app.transport?.ahead() || app.me, f = app.rig.mode === 'follow' && !app.arrival ? me : app.rig.focus, yaw = app.rig.yaw, vx = -Math.sin(yaw), vz = -Math.cos(yaw);
--- a/frontend/js/terrain/citydata.js
+++ b/frontend/js/terrain/citydata.js
@@ -6,0 +7 @@
+import { rail, crossings } from '../transport/path.js';
@@ -81 +82 @@
-    for (const t of this.world.transit || []) if (t.kind === 'tram' && t.path?.length > 1) { yield; add(dense(roundCorners(t.path, false, 5, 3), 4), 'tram', t.tracks || 2); }
+    for (const t of this.world.transit || []) if (t.kind === 'tram' && t.path?.length > 1) { yield; add(dense(rail(t.path), 2.5), 'tram', t.tracks || 2); if (t.stops?.length > 1) for (const p of crossings(t)) add(p, 'tramx', 1); }
--- a/frontend/js/terrain/citychunk.js
+++ b/frontend/js/terrain/citychunk.js
@@ -98 +98 @@
-    if (n++ % 6 === 0) yield; const tram = t.kind === 'tram', g = t.kind === 'kids' ? 0.36 : 0.76, off = t.tracks < 2 ? [0] : tram ? [-1.5, 1.5] : [-2.1, 2.1], A = (o) => [t.a[0] + t.na[0] * o, t.a[1] + t.na[1] * o], B = (o) => [t.b[0] + t.nb[0] * o, t.b[1] + t.nb[1] * o];
+    if (n++ % 6 === 0) yield; const tram = t.kind.startsWith('tram'), g = t.kind === 'kids' ? 0.36 : 0.76, off = t.tracks < 2 ? [0] : tram ? [-1.5, 1.5] : [-2.1, 2.1], A = (o) => [t.a[0] + t.na[0] * o, t.a[1] + t.na[1] * o], B = (o) => [t.b[0] + t.nb[0] * o, t.b[1] + t.nb[1] * o];
--- a/frontend/js/props/index.js
+++ b/frontend/js/props/index.js
@@ -22,0 +23 @@
+import { rail } from '../transport/path.js';
@@ -77 +78 @@
-    const S = []; for (const t of list || []) if (t.kind === 'tram' || t.kind === 'trolley') for (let i = 1; i < (t.path || []).length; i++) {
+    const S = []; for (const t of (list || []).map((q) => (q.kind === 'tram' && q.path?.length > 2 ? { ...q, path: rail(q.path) } : q))) if (t.kind === 'tram' || t.kind === 'trolley') for (let i = 1; i < (t.path || []).length; i++) {
```


## Stage 3: metro

Files
- `backend/sim/metro.py`: plan of a station (`plan()`: solids, steps, columns), halls, trains (a pure function of `time.monotonic()`, nothing is stored), turnstile, rescue from a tunnel, `Passers` (residents). Price: `shared/economy.json` `metro_ride` 10 (tram 6).
- `frontend/js/transport/metro.js` (trains, what is drawn, light below, camera under roofs, prompts), `hall.js` (pictures of stations, `LOOKS` per hall, built in parts in the job queue), `ways.js` (the same arithmetic as the server), `hole.js` (cuts the hole for the stairs into a built piece of ground).
- `tests/test_metro.py`: 17 tests.

Rules
- 8 stations, 11 halls, 3 lines, two ways each, 3 trains per way, every 80 s, 16 s at the platform, up to 72 km/h. Platform 9.2 m below the street (Салтовская 12.7 m).
- Pay once at the turnstile, changes inside are free, going out is free. The free ride of a newcomer stays with the tram; `metro_boarded` does not count for the tram task.
- Nobody reaches the rails: edge walls are solids on both sides. Lost connection: he rides on, comes back into the same car; at the last stop everybody gets off. Restart in a tunnel: `_rescue` puts him on the nearest platform.
- Residents: only near players, first those whose way saves 250 m, then by day people who are free at home. They wait, get on, ride, get off and climb the stairs.
- shared/world is not changed: the solids come from `physics.add_area` on both sides.

Hooks in files of others
- `backend/sim/vitals.py` `_indoors` (warm and dry below), `shared/economy.json` `metro_ride`.
- `app.js`: `transport.render(env)` instead of `env.render()`, `transport.apart(e)` (people on the other side of the earth), `labelPos`, `audio.indoor`.
- `camera.js`: `rig.below` (0 street, 1 pavilion, stairs and halls, 2 in the train), `rig.roof(pos, focus)`.
- `physics.js`: `physics.skip(collider)`; `interact.js`: points of kind `metro` are left to transport; `props/kinds/city.js`: `metro_entrance` is an open pavilion.

Trap: `app._psig = ''` does not clear a prompt (the empty prompt has the same mark); use `null`.

## Running player and moving tram (after commit a87f829; installed, not committed)
Reported by the user: a tram does not stop for a running player, and there is a glitch. Reproduced in the real client on a87f829 (390x844, 150 ms each way, send stutters
of 400 ms): 9 of 17 runs with the tram drawn inside the body (up to 1.34 m), 15 corrections (thrown back), lowest speed of the tram 6-7 m/s.
Causes: (1) `_look` saw only who already was within 1.6 m of the track's middle, at his present place; (2) at less than 0.25 m `_shove` teleported the player, and the
messages under way then led to a chain of corrections; (3) the server checked the player's steps against its own hulls, which are some metres away from the drawn ones;
(4) the drawn tram went on with the old speed until the next message, and a player who stood still had no collision at all.
Now:
- `backend/sim/giveway.py` (new), used by tram, taxi and bus/van: `meet` = will he be in the lane when the vehicle is there; `Guard.lead` = step sideways out of the lane,
  6.5 m/s, for who is closer than 0.35 s; `Car.room` / `before` = the vehicle does not drive into a body meanwhile. Gap to a person about 2 m, bell from 4 m + 2.2 s on,
  7 m/s while somebody runs right beside the rails.
- `frontend/js/transport/guard.js` (new): the same for the own player without the delay of the network; `Car.move(now, dt, lim)` brakes (9 m/s²) and starts smoothly.
- Who stands on the rails for long: message `aside` {pos}, his own client walks him off; only if nothing comes of it after 2.5 s (sleeping tab) the old `_shove`.
- `_shove`: takes the height of the street (in the middle of a step off a kerb no place was good enough, trams waited over 100 s) and never puts anybody on the other track.
- Hooks in files of others: `actions.py` `bodies_near` (hulls of vehicles are left to the client), `on_move` (+`b.pushed` to the budget of steps).
Stuck taxi (test_54, test_64): a taxi and a tram waited for each other for ever, because the tram waited for another tram. `taxi.py` `_clear`: after 8 s the taxi drives out of the ring.
Tests: `tests/test_running.py` (240 random crossings with trams, 60 with taxi and bus; fails on a87f829: 21 overlaps and 83 throws in 320 runs). `test_55` leaves out the first
2 s: the test itself sets the cars down at full speed, sometimes a metre before a red light (60 of 60 red crossings were within 0.6 s of that).
Trap: a measuring script that delays messages must keep their order, otherwise it makes corrections by itself.
Left: a player may still be corrected by about half a metre if a resident stands in his way at another place on the server (seen 2 times in 17 runs with the bad connection).

## Metro terminus (release check 2; installed, not committed)
Only one track of a last station is for getting on. `frontend/js/transport/metro.js`: `terminus(hall)`, `edge(way, hall)` ('слева' / 'справа' for who comes from the stairs).
On the arrival track the prompt says «Дальше не идёт, посадка слева» with the time of the next train; doors shut 7 s after the arrival, later if somebody is still aboard (`full`).
The list of trains names the track («Вокзальная, путь слева»); the board in the hall says «Поезд дальше не идёт, посадки нет» for that side.

State: running player, stuck taxi and terminus are done. Nothing is half-finished. Not done in the metro: a board with the next train in the 3D hall, richer sound.
