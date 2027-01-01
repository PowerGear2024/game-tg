# Транспорт: состояние работ

Владелец: TRANSPORT. Этап 1 (трамвай) готов, все врезки стоят в проекте, поездка на линии 6 проверена в самом проекте. Запущенный раньше сервер нужно перезапустить. Этап 2 (такси) готов, в проекте, без коммита (ниже). Этап 3 (метро) не начат.

## Этап 2, такси: готово, в проекте, без коммита
- Файлы: `backend/sim/roadnet.py` (сеть улиц, маршруты, светофоры на них), `backend/sim/taxi.py` (7 машин, цена, вызов, оплата, возврат, посадка, смена таксиста, бот), `frontend/js/transport/taxi.js` (место в машине, знак на крыше, карточки, пульт), врезки в мои `transport.py` и `transport/index.js`. Чужих врезок нет: машины идут через `sim.vehicles`, пассажир через врезки трамвая. Запущенный раньше сервер нужно перезапустить.
- Деньги: 25 + 3 за каждые начатые 100 м, в казну. Отмена в пути, обрыв связи до посадки, нет проезда, перезапуск сервера: всё назад, один раз. Не пришёл за 90 с или отменил, когда машина уже ждёт: остаётся 25. Работа `taxi_driver`: платит город, 78 в час и чаевые.
- Для карты и телефона: `app.transport.taxi.open() / to(x, z, имя) / toPlace(id) / state / cars()`.
- Трамваи стоят на красный: ожидание заложено в расписание (`Line.see`, `_way`), на остановке двери при этом открыты; опоздавший вагон смотрит на светофор сам. Часы светофоров: круг 24 с по времени сервера, лампы у игрока идут по его часам.
- Проверки: `tests/test_transport.py` 24, из них такси 50..54, светофоры 55. В проекте видели: смена таксиста с жителем и выплата. В копии: поездка пассажиром, телефон, трамвай на красном.
- Ограничения: машина сама держит маршрут, водитель управляет только газом и тормозом. У игрока с неверными часами телефона лампы не совпадут с движением (правка в `props/kinds/city.js`, брать время сервера). Снег виден и на сиденьях внутри машины (модель и шейдер не мои).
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
