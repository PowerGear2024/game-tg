# NOTES.md — Журнал змін гілки `lunesko/soft-launch`

> Цей файл ведеться для синхронізації з основним репозиторієм `https://github.com/PowerGear2024/game-tg.git`.  
> Усі нові правки, виправлення багів, результати тестів і архітектурні рішення дописуються **зверху** (хронологічно, найсвіжіше — першим).

- **Гілка:** `lunesko/soft-launch`
- **Синхронізовано з `upstream/main`:** `001cfe5` (*Посадка в такси, душ и туалет, пропадавшие заборы, плавный бег, логика заданий*)
- **Проєкт:** `3d-town/` («Мій Харків», Telegram Mini App + Web)

---

## 2027-01-01 — Апгрейд автентичності Харкова: декомунізація, 3D-трамвай №27, 12 станцій метро, «Кулиничі» та «Буфет», новий splash

- **1. Дочищено старі назви вулиць у `shared/world/` (`index.json` + чанки):**
  - `Тобольская улица` → `Улица Вартових Неба` (рішення 29.04.2024), включно із зупинкою `tb2` та POI.
  - `Улица Державинская` → `Улица Дмитрия Коцюбайло` (рішення 13.06.2023).
  - Виправлено помилкове маркування `Улица Веснина` на Північній Салтівці (`x > 1000` у чанках `c_16..18_-4` → `Улица Нескорених`; кінцева `t6` → `Метро «Салтовская»`). Центральні `вул. Весніна` та `вул. Матюшенка` збережено як чинні.
- **2. Оживлено 3D-трамвай №27 (`t27`, Новожанове — Салтівська):**
  - Додано згладжений маршрут у `shared/world/index.json` (68 точок, 10 реальних зупинок, максимальний згин на 3 м = `0.417 рад < 0.6 рад`, розмір `net` ~13.2 КБ < 64 КБ).
  - У `shared/kharkiv_transit.json` та `frontend/js/ui/kharkiv-transit.js` для `tram_27` встановлено `sim3d: true`.
  - У `tests/test_transport.py` оновлено очікувану кількість 3D-ліній з `4` до `5` (`t6`, `t20`, `t12`, `tb2`, `t27`).
- **3. Розширено 3D-метро Харкова з 8 до 12 фізичних станцій (15 залів із пересадками):**
  - Додано 4 нові 3D-павільйони `metro_entrance_k9..k12` у чанках, `index.json` (`transit.metro.stops` + `pois`) та `backend/sim/metro.py` (`LINES`): **Холодна Гора** (L1), **Левада** (L1), **Ярослава Мудрого** (L2) та **Наукова** (L3).
  - Оновлено `sim3d: true` і `metroSim3d: 15` у `kharkiv_transit.json`/`.js`, додано українські підписи у `citymap-kharkiv.js`.
- **4. Додано харківські мережі «Кулиничі» та піцерії «Буфет»:**
  - Брендовано 3 пекарні **«Кулиничі»** (Сумська, Салтівка, Холодна Гора) та 3 піцерії **«Буфет»** (Левада, Шишківка, Іванівка) у чанках + додано 6 POI на 2D-мапу (`bakery`/`cafe`).
  - У `shared/items.json` додано 5 фірмових харківських позицій: `Піца з «Буфету»`, `Окрошка з «Буфету»`, `Круасан «Кулиничі»`, `Пиріжок «Кулиничі»`, `Кава «Кулиничі»`.
- **5. Оновлено стартовий екран завантаження під Харків (`3d-town/assets/splash/` + `frontend/index.html`):**
  - Згенеровано 4 нові ілюстрації панорами Харкова (Держпром, Дзеркальний струмінь, Благовіщенський і Успенський собори, Південний вокзал, телевежа) для літнього й зимового режимів у альбомній та портретній орієнтації (`sl-back.webp`, `sp-back.webp`, `wl-back.webp`, `wp-back.webp`).
  - Замінено старі сільські `*-mid.webp` на прозорий шар (34 Б), щоб вони не перекривали силует Харкова, та оновлено inline `LQ` base64-прев'ю й кадрування в `frontend/index.html`.
- **Перевірки:** `npm run build` (`3d-town/frontend`, Vite 6.4.6) — **exit 0**.

---

## 2027-01-01 — Злиття `upstream/main` (`001cfe5`) у гілку `lunesko/soft-launch`

- **Що влито з `upstream/main` (`9cdb931` + `001cfe5`):**
  - **Кінотеатр та 46 перукарень** (`backend/sim/leisure.py`, `shared/cinema.json`, `frontend/js/leisure/`, `frontend/js/ui/leisure.js`) — прибрано наші тимчасові заглушки «Скоро відкриється» у `interact.js` та фільтр `HIDDEN_KINDS` у `citymap.js`, тепер кіно, афіша, пошта та перукарні повністю активні й видимі на 2D-мапі.
  - **Анти-наїзд транспорту та посадка** (`backend/sim/giveway.py`, `frontend/js/transport/guard.js`) — трамваї, тролейбуси, таксі й автобуси завчасно гальмують перед гравцями; виправлено посадку на сидіння.
  - **Плавний біг та оптимізація** (`perf/`, `terrain/citychunk.js`, `holiday/tree.js`, фікс зникнення парканів/ліхтарів на `low`).
  - **Побут і квести** — безкоштовні обіди в їдальнях, душ/ванна/туалет, виправлення таймерів і логіки завдань (`campaign.py`, `quests.py`, `vitals.py`).
- **Як вирішено 18 конфліктів (збережено всі наші доробки):**
  - **Бекенд (`server.py`, `actions.py`, `campaign.py`):** залишено пріоритет Vite-білду (`FRONTEND_DIST_DIR`), жорсткий prod CSP (без jsdelivr при `DEV_MODE=0`), `DEV_MODE=0` захист `/api/stars/dev-complete` та українську локалізацію `t_sys(...)` (включно з локалізованим fallback порожньої сумки).
  - **Збірка та воркери (`index.html`, `perf/bake.js`, `perf/bake.worker.js`, `perf/index.js`, `perf/quality.js`):** збережено Vite Module Worker (без runtime `importmap`/Blob URLs) і додано статичну реєстрацію `holiday/tree.js:treeData` та `terrain/citychunk.js:chunkJob` у `PAINTERS` + API `thread()`/`once()` для плавного бігу; об'єднано iOS WKWebView memory guards (`trimT`, `cap`) із мобільним `low`/`PHONE = 0.75` та `raw`/`rest`.
  - **Ядро та UI (`app.js`, `interact.js`, `ui/{away,citymap,data,hud,index,screens,wardrobe}.js`, `style.css`):** об'єднано `Stars` (`stars_ok`) + `Leisure` (`fun`), `tram_walk` + `meal`, `taskLine()` + `i18n` (`uk`/`ru`/`en`), збережено реальну мережу транспорту Харкова (`kharkiv-transit.js`) і живий 3D-тролейбус №2 (`tb2`).
- **Перевірки:**
  - `0` маркерів конфліктів у `3d-town/`.
  - `npm run build` (`3d-town/frontend`, Vite 6.4.6): **exit 0** (274 модулі).

---

## 2027-01-01 — Оживлено 3D-тролейбус №2 (пр. Перемоги — пр. Науки — Сумська — Театр Шевченка)

- **Що зроблено:**
  - Підключено реальний маршрут **Тролейбус №2 (`tb2`)** із `shared/world/index.json` (70 точок маршруту, 11 фізичних 3D-зупинок, контактна мережа без трамвайних рейок на Сумській і пр. Науки) до живої 3D-симуляції `backend/sim/transport.py` — повна посадка/висадка, місця, зміна водія, світлофори та роз'їзди (`zones_of`).
  - Додано окрему 3D-модель харківського зелено-кремового тролейбуса (`#257a44` / `#f2ebd8`) з подвійними струмоприймачами (штангами) до контактної мережі.
- **Зміни:**
  - `3d-town/backend/sim/tramline.py` — `Line.kind` (`tram` | `trolley`), `lines_of()` завантажує як `tram`, так і `trolley` (тепер **4 живі 3D-лінії**: `t6`, `t20`, `t12`, `tb2`).
  - `3d-town/backend/sim/transport.py` — передає `kind` у повідомленні `net`.
  - `3d-town/frontend/js/transport/model.js` — додано пресет `DRESS.trolley` (зелено-кремовий корпус + подвійні тролейбусні штанги замість пантографа).
  - `3d-town/frontend/js/transport/path.js` — збереження `Line.kind`.
  - `3d-town/frontend/js/transport/index.js` — окремий `trolleyView` для рендеру тролейбусів, коректні підписи HUD і промптів («Войти в троллейбус 2», «Вести троллейбус», «Троллейбус 2 · остановка: …»).
  - `3d-town/frontend/js/ui/citymap.js`, `3d-town/frontend/js/ui/kharkiv-transit.js`, `3d-town/shared/kharkiv_transit.json` — `trolley_2` позначено як `sim3d: true`, живі машини тролейбуса №2 відображаються на 2D-мапі зеленим маркером із бейджем `Тб2` у фільтрах «Усі» та «Тролейбуси».
  - `3d-town/tests/test_transport.py` — оновлено `test_01_timetable` (`4` лінії) і `test_02_cars_never_meet` (4 зсуви фаз `[0, 30, 60, 90]`).
- **Перевірки:**
  - Геометрія `tb2`: `maxTurn = 0.432 < 0.6`, сторони платформ кінцевих (`stop_k25: -1`, `stop_k38: +1`) збігаються з `tramline.py`.
  - `npm run build` (`3d-town/frontend`): exit 0.

---

## 2027-01-01 — Реальна маршрутна мережа Харкова на 2D-мапі (метро, трамваї, тролейбуси, автобуси)

- **Що додано (актуальна мережа Харкова з деколонізованими назвами 2024–2026 рр.):**
  - **Метро (3 лінії, 30 станцій; 26 нанесені в координатах нашого 3D-світу, 11 3D-залів на 8 фізичних павільйонах):**
    - Холодногірсько-Заводська (`#c8402f`, 13 станцій: від *Холодної гори* до *Індустріальної*, включно з *Вокзальною*, *Левадою*, *Заводською*, *Турбоатомом*).
    - Салтівська (`#2f6fb0`, 8 станцій: від *Історичного музею* до *Салтівської*, включно з *Ярослава Мудрого*).
    - Олексіївська (`#3f8f4f`, 9 станцій: від *Перемоги* до *Метробудівників*).
  - **Трамваї:** 13 активних маршрутів (`1, 3, 5, 6, 7, 8, 12, 16, 16-А, 20, 23, 27, 30`) — усі **13/13** прокладені по реальній вуличній сітці з `tools/worldgen/city/plan.py`.
  - **Тролейбуси:** 29 активних маршрутів (`1, 2, 3, 6, 7, 11, 12, 13, 18, 19, 20, 24, 25, 27, 31, 34, 35, 40, 45, 46, 49, 51, 53, 54, 55, 56, 57, 58, 59`) — **23/29** прокладені в межах нашої 3D-карти, ще 6 зовнішніх східних маршрутів доступні в пошуку з позначкою «поза межами 3D-зони».
  - **Муніципальні автобуси:** 38 активних маршрутів (`22, 29, 31, 32, 33, 41, 47, 48, 52, 57, 58, 62, 63, 64, 67, 68, 72, 77, 81, 83, 96, 102, 107, 109, 110, 123, 128, 140, 204, 206, 208, 228, 243, 249, 260, 272, 273, 280`) — **32/38** прокладені на мапі, 6 зовнішніх доступні в пошуку.
- **Зміни:**
  - `3d-town/shared/kharkiv_transit.json` — канонічний JSON-довідник реальної транспортної мережі Харкова (лінії, станції, координати, полілінії вулиць) для бекенду, worldgen і документації.
  - `3d-town/frontend/js/ui/kharkiv-transit.js` — ES-модуль (`KHARKIV_TRANSIT`) для фронтенду.
  - `3d-town/frontend/js/ui/citymap.js`:
    - У фільтрі **Транспорт** додано підфільтри **Усі / Метро (3) / Трамваї (13) / Тролейбуси (29) / Автобуси (38)** на існуючому стилі `.map__f` без нових `backdrop-filter`.
    - Відмальовуються всі 3 лінії метро, 18 додаткових станцій на мапі (поверх 8 фізичних 3D-станцій), маршрутні лінії трамваїв/тролейбусів/автобусів із клікабельними бейджами (`Т27`, `Тб40`, `А62`) та підсвіткою вибраного маршруту.
    - Усі 30 станцій метро та 80 маршрутів проіндексовані в пошуку (`uk`/`ru`/`en` за номером і кінцевими зупинками).
- **Сумісність без регресій:** 3D-симуляція живих трамваїв (`t6`, `t12`, `t20` у `shared/world/index.json` + `backend/sim/transport.py`) та 8 фізичних 3D-станцій метро (`backend/sim/metro.py`) не змінювались — жоден колайдер і тест фізики не зачеплено.
- **Перевірки:**
  - `npm run build` (`3d-town/frontend`): exit 0 (`✓ built in 14.13s`).

---

## 2027-01-01 — Виправлено вхід у метро та посадку в трамвай (тап, промпти, бекенд-перевірки)

- **Знайдені причини, чому гравець не міг зайти в метро або сісти в трамвай:**
  1. `frontend/js/interact.js` — `find()` ігнорував старий об'єкт `kind === 'metro'`, але `pickScreen()` — ні. Клік/тап по павільйону метро (`w/metro_entrance_k8`) слав `use` на сервер, де `actions.py:on_use` запускав фіктивну анімацію `examine` (2 с) замість входу в метро.
  2. `frontend/js/transport/metro.js` — підказка «Спуститься в метро» з'являлася лише у вузькому секторі перед дверима (`|x|<=2.4, 0.5<=z<=6.5`), а з боків біля скляних стін або з тилу павільйону не було ані кнопки, ані реакції на тап. Також у турнікеті була занадто жорстка перевірка кута погляду (`> 0.2`), а між дверима поїзда — мертві зони.
  3. `frontend/js/transport/index.js` та `app.js` — по трамваях, поїздах метро й турнікетах не працював клік/тап (ні hover-курсор, ні автопідхід/посадка), між дверима трамвая були мертві зони по `1.35 м`, а з протилежного боку чи біля закритих дверей не показувалось жодної підказки.
- **Зміни:**
  - `3d-town/backend/sim/actions.py` (`on_use`): якщо `it.kind == "metro"` і метро ініціалізоване, перенаправляє дію у `sim.transport.metro.handle(s.pid, {"do": "down"})` замість `examine`.
  - `3d-town/backend/sim/metro.py` (`handle`): збільшено радіус `do: "down"` з `12` до `18 м`.
  - `3d-town/backend/sim/transport.py` (`board`): розширено допуск біля відкритих дверей трамвая/поїзда (`WIDTH - 0.35`, дистанція `3.4 м`, `|dy| < 1.6 м`).
  - `3d-town/frontend/js/interact.js` (`pickScreen`): пропуск застарілого `o.kind === 'metro'`.
  - `3d-town/frontend/js/transport/metro.js`: підказка «Спуститься в метро» з усіх боків павільйону (ховається лише при виході вгору сходами), ширша зона турнікета (`|z| < 2.0`, кут `> -0.35`), вибір найближчих дверей поїзда без мертвих зон (`out 0.85..3.6`, `|z|<=6.2`), додано `pick(...)` і `tap(...)` для павільйонів, турнікетів і поїздів метро.
  - `3d-town/frontend/js/transport/index.js`: вибір найближчих дверей трамвая без мертвих зон (`out W-0.35..W+3.0`), додано підказки «Обойти к дверям» (з іншого боку) та «Двери закрыты» (коли стоїть із закритими), додано `pickHover(...)` і `tap(...)` для трамваїв і метро.
  - `3d-town/frontend/js/app.js`: підключено `transport.tap(...)`, `transport.pickHover(...)`, `tram_walk`, хелпер `_finishTarget(...)` (цілі `board`, `metro_down`, `metro_gate`) і перевірку закриття дверей / ранньої посадки у `_autoSteer(...)`.
- **Перевірки:**
  - `npm run build` (`3d-town/frontend`): exit 0 (`268 modules transformed`).
  - `python tests/test_transport.py`: 31/31 OK (30/31 при паралельному навантаженні, `test_40_cost` ізольовано: `OK`, `median 0.627 ms`, `20 players: 0.805 ms`).
  - `pytest tests/test_i18n_city.py tests/test_sprint3_tg.py -q`: `9 passed`.
  - `node tests/walks.mjs "j:\мета верс\game-tg\3d-town" 60`: `73/73 ok`, `arrowsApart: 0`.
  - Node smoke-тест (`Metro.prompt` з усіх боків павільйону + турнікет боком + `Interact.pickScreen` ігнорує `kind='metro'`): OK.

---

## 2027-01-01 — Очищення топоніміки Харкова та 100% українська локалізація 2D-карти

- **Декомунізація та прибирання дублікатів у `3d-town/shared/world/*.json`** (оновлено **24 файли** — `index.json` та чанки `c_*.json`, **122 заміни** у `name`/`address`/`text`, геометрія/ID/координати **не чіпались**, залишків `LEFTOVERS: {}`):
  - `Плехановская улица` → `Улица Георгия Тарасенко`
  - `Спуск Пассионарии` → `Клочковский спуск`
  - `Улица Героев Труда` → `Улица Нескоренных`
  - `Улица Маршала Рыбалко` → `Улица Бригады «Хартия»`
  - `Улица Мельникова` → `Куликовская улица`
  - `Улица Маяковского` → `Улица Николая Хвылевого`
  - `Улица Танкопия` → `Улица Леонида Каденюка`
  - `Улица Льва Толстого` → `Светлановская улица`
  - Прибрано дубльовані назви зупинок: `Клочковская улица — Клочковская улица` → `Клочковская улица`, `Улица Академика Павлова — Улица Академика Павлова` → `Улица Академика Павлова`.
- **100% покриття українською в `3d-town/frontend/js/ui/citymap-kharkiv.js` та `citymap.js`**:
  - Додано відповідності для всіх оновлених назв вулиць і 12 відсутніх ключів (`Центральная площадь`, `Фонтан в парке`, `Мастерские`, `Зоопарк`, `Саржин Яр`, `Лес`, `Парк`, `Розарий`, `Канатка`, `Озеро`, `Школа`, `ферма`).
  - `localizeKharkiv(...)` тепер також автоматично перекладає зупинки (`Остановка «...»` → `Зупинка «...»`), підписи метро (`Метро «...»`) та адреси (`Вулиця, номер`).
  - У `citymap.js` адреси в `_address()` та пошуковому індексі `get index()` обгорнуто в `localizeKharkiv(...)` (оригінальна назва залишається в `extra` для пошуку обома мовами).
- **Перевірки:**
  - Автоматичний скрипт покриття по `shared/world/index.json`: `MISSING ROADS: []` (191/191), `MISSING DISTRICTS: []` (28/28), `MISSING POIS: []`, `MISSING STOPS: []`.
  - `npm run build` (`3d-town/frontend`): exit 0 (`268 modules transformed`, `10.07s`).
  - `python tests/test_i18n_city.py`: `6/6 OK`.
  - `python tests/test_sprint3_tg.py`: `3/3 OK`.
  - `node tests/walks.mjs "J:\мета верс\game-tg\3d-town" 60`: `73/73 ok`, `arrowsApart: 0`.
- **Залишаються відомими (потребують перебудови геометрії чанків, поза цим кроком):**
  - Вигаданий «Старий квартал» у `(0,0)` розриває р. Лопань і зміщує Карпівський сад на північ від Вокзалу.
  - Дворець праці й Будинок зі шпилем зміщені на ~120 м південніше Майдану Конституції; Старий університет (УІПА) південніше Успенського собору.
  - Ботанічний сад та метро «Ботанічний сад» зміщені відносно Саржиного Яру; вигаданий «Василівський острів».
  - У метро 8 із 30 станцій, у `transit` порожня геометрія ліній (`pts: 0`).

---

## 2027-01-01 — Візуальний апдейт (4 дизайнери паралельно)

Паралельно оновлено 4 напрямки (строго без конфліктів файлів). Обмеження дотримано: **0 нових `backdrop-filter`**, **0 нових `WebGLRenderTarget`**, **без зростання VRAM / shadow-map**, сумісність із CSP inline-хешами та iOS WKWebView, **без правок `i18n/*.js`** і нових неперекладених ключів.

### 1. Mobile UI/UX (`style.css`, `stars.js`, `people.js`)
- `3d-town/frontend/style.css` — посилено контраст і глибину HUD-пілюль (`.pill`, `.round`, `.me`, `.vit`, `.track`, `.chat__box`, `.prompt`: тепла верхня кромка `--night-rim`, вертикальний градіент, тінь заземлення `--night-shadow`, tactile `:active`). Покращено ієрархію вікон, кнопок (`.btn`, `.btn--quiet`, `.btn--danger`), вкладок (`.tabs`) і сегментів (`.seg`). Повна адаптація під `360×640` (`.stars-grid` в 1 колонку). Правило `#ui[data-open] .knock--calm` збережено.
- `3d-town/frontend/js/ui/stars.js` — картку мецената (`supporter_kharkiv`) виділено класом `is-supporter` (золотистий градіент, подвійна рамка, бейдж `t('stars.badge')`), пілюлі цін `.star-price`, бейджі іконок і статусу володіння `.star-card__own`.
- `3d-town/frontend/js/ui/people.js` — оновлено картку запрошення друзів `.ref-card` у вкладці «Друзі»: квадратний бейдж іконки, контрастні пілюлі бонусів `.ref-chip--you` (`+150`) та `.ref-chip--friend` (`+120`), прогрес-бар `.ref-card__bar`.

### 2. 2D-карта та 3D-топоніми Харкова (`map.js`, `citymap-kharkiv.js`, `toponyms.js`)
- `3d-town/frontend/js/ui/map.js` — уточнено теплу ілюстровану палітру `COL`, зони парків/скверів/води/доріг, контраст берегової лінії та мілководдя, двошарові м'які тіні під дахами і деревами, світліший акцент по коньку даху, деталізовані орієнтири (`MARK` і `dome`: фонтани, пам'ятник, колесо огляду, стадіони, цирк, телевежа, куполи).
- `3d-town/frontend/js/ui/citymap-kharkiv.js` — `drawAtlasPin(...)`: м'яка тінь під кругом, подвійний обідок (тепла слонова кістка + колір категорії/золото `#e0b050`), внутрішній відступ для ізометричних іконок, `imageSmoothingQuality = 'high'` та легкий верхній блік. Усі експорти й сигнатури збережено.
- `3d-town/frontend/js/ui/toponyms.js` — покращено `drawBadge(...)` (градієнти, м'яка тінь, верхній блік, зовнішній контур і золото для орієнтирів, товстіший кант лінії метро, читабельний `font-weight: 700`). iOS-ліміти пам'яті (`COLS=8`, `ROWS=16`, `CELL_W=256`, `CELL_H=64`, масштаб `0.5` на `low`) збережено.

### 3. 3D-атмосфера та освітлення (`env/timeline.js`, `env/sky.js`, `env/lights.js`)
- `3d-town/frontend/js/env/timeline.js` — тепліша золота година (кремово-янтарний горизонт + лавандово-блакитні тіні), глибший і читабельний синій час/ніч (індиго-сланець, щоб теплі вікна й ліхтарі яскраво виділялися), корекція відбитого світла від снігу взимку (`_win`, без пересвіту в чисто-білий).
- `3d-town/frontend/js/env/sky.js` — плавніший градіент зеніту/горизонту без бендингу (захист від `pow(0, …)` NaN на WebGL), багатошарове Mie-розсіювання навколо сонця/місяця, спокійніше двогармонійне мерехтіння зірок.
- `3d-town/frontend/js/env/lights.js` — піднята читабельність дворів/перевулків (`GAIN: 1.9 → 2.15`, `GAIN_IN: 1.35 → 1.48`), гладкий спад lamp map (`smoothstep`), двошаровий теплий ореол ліхтарів і м'якші відблиски на мокрій брусчатці. `post.js` не змінювався.

### 4. Splash-екран та онбординг (`index.html`, `ui/splash.js`, `ui/create.js`)
- `3d-town/frontend/index.html` — глибше сезонне віньєтування `.bs-shade`, золотисте світіння логотипа `.bs-logo` та гірлянди `.bs-gar`, статус `.bs-st` у контрастній капсулі з індикатором і бейджем відсотків, синхронізація `<meta name="theme-color">` під сезон. Усі ID/класи та inline-only CSS збережено.
- `3d-town/frontend/js/ui/splash.js` — додано локалізовані атмосферні підказки про Харків (`KHARKIV_TIPS` для `uk`/`ru`/`en`), плавніший прогрес і імпульс `.hit` на лампочках гірлянди, очистка таймера `clearTipSwap` при помилках. Воркер `new Worker(new URL('./splash-fx.js', import.meta.url), { type: 'module' })` збережено.
- `3d-town/frontend/js/ui/create.js` — ізольовані стилі `<style id="create-polish">`: латунна табличка `.plate` з гвинтами, перемикач мови `UK / RU / EN` у верхньому правому куті `.create__lang`, читабельні статусні стани `is-ok` / `is-bad` / `is-wait`, тактильні чипи пропозицій ніку. Автоочищення `Гость|Гість|Guest` і контракти `this.plate` / `this.input` / `this.go` збережено.

---

## 2027-01-01 — Sprint 3 (`startapp`-рефералка, Telegram Stars `XTR`, локалізація підказок)

Коміт у базі: `2886277`.

- **Конфіг:**
  - `3d-town/.env.example`: додано `TELEGRAM_BOT_USERNAME`, `TELEGRAM_APP_SHORT_NAME`, `TELEGRAM_WEBHOOK_SECRET`.
  - `3d-town/shared/stars.json`: 5 суто косметичних позицій (`currency: "XTR"`, без Pay-to-Win: `cosmetic_cat`, `cosmetic_dog`, `furniture_cozy`, `named_bench`, `supporter_kharkiv`).
- **Бекенд:**
  - `3d-town/backend/auth.py`: витягнення `start_param` із HMAC-підписаного `initData`.
  - `3d-town/backend/database.py`: додано колонку `users.supporter`, таблиці `referrals` і `stars_orders`, атомарні методи `record_referral`, `pending_inviter`, `claim_referral`, `referral_count`, `set_supporter`, `create_stars_order`, `get_stars_order`, `mark_stars_order_paid`, `paid_stars_skus`.
  - `3d-town/backend/stars.py`: сервіс `StarsService` (`createInvoiceLink`, `DEV_MODE` confirmation, fail-closed перевірка `X-Telegram-Bot-Api-Secret-Token`, `pre_checkout_query`, ідемпотентний `successful_payment` по `order_id` і `tg_charge_id`).
  - `3d-town/backend/sim/estate.py`, `3d-town/backend/sim/homes.py`: поселення новачка в той самий або найближчий вільний будинок до запросившого (`near_building`).
  - `3d-town/backend/friends.py`, `3d-town/backend/sim/actions.py`, `3d-town/backend/server.py`: авто-дружба, нарахування бонусів через ledger (`+150` запросившому до 20 друзів, `+120` новачку), захист від само-рефералки; маршрути `GET /api/stars/catalog`, `POST /api/stars/invoice`, `POST /api/stars/dev-complete` (`403` у проді), `POST /api/telegram/webhook`. `/api/health` **не змінювався** (перевірка allowlist у `test_security.py`).
- **Фронтенд:**
  - `3d-town/frontend/js/tg.js`: `getStartParam()`, `shareLink()` (`t.me/share/url`), `openInvoice()`.
  - `3d-town/frontend/js/network.js`, `app.js`: передача `startParam`, виклики API Stars, обробка WS `stars_ok`.
  - `3d-town/frontend/js/ui/stars.js`, `index.js`, `people.js`, `screens.js`, `goods.js`, `style.css`, `i18n/{uk,ru,en}.js`.
  - `3d-town/frontend/js/interact.js`: локалізовано підказки для прихованих сервісів (`salon` / `cinema`).
- **Тести:** додано `3d-town/tests/test_sprint3_tg.py`.

---

## 2027-01-01 — Sprint 2 (Multi-city `CITY_ID`, `i18n` `uk`/`ru`/`en`, 2D/3D топоніми Харкова)

Коміт у базі: `2886277`.

- `3d-town/backend/i18n.py`, `accounts.py`, `server.py`, `sim/actions.py`, `sim/campaign.py`: підтримка `CITY_ID` / `CITY_NAME_UK/RU/EN` (за замовчуванням `kharkiv` / «Мій Харків»), мовний оверлей 60-денної кампанії (`shared/i18n/campaign_uk.json`, `campaign_en.json`), живе перемикання мови по WS і REST.
- `3d-town/frontend/js/i18n.js` + `i18n/{uk,ru,en}.js`: Node-safe i18n із повним паритетом ключів (`test_i18n_city.py`).
- `3d-town/frontend/js/ui/toponyms.js` + `3d-town/assets/ui/toponyms-icons.{webp,json}` (та копія у `frontend/assets/ui/`): атлас іконок пам'яток/метро Харкова з LOD.
- `3d-town/frontend/js/ui/citymap-kharkiv.js` + інтеграція в `citymap.js`: круглі WebP-медальйони на 2D-карті з фолбеком на SVG і українська локалізація районів, метро, парків та орієнтирів (пошук працює українською та російською).
- `3d-town/tests/test_security.py`: allowlist `/api/health` оновлено з урахуванням `cityId` та `city`.

---

## 2027-01-01 — Sprint 1 (Vite 6, локальний `three@0.170.0`, iOS WKWebView захист VRAM)

Коміт у базі: `2886277`.

- Переведено фронтенд на **Vite 6.4.6** (`frontend/package.json`, `vite.config.js`), `three@0.170.0` перенесено локально (прибрано CDN `jsdelivr` із `index.html` та CSP у `server.py`).
- `bake.js` / `bake.worker.js` та `splash.js` переведено на модульні воркери Vite (`new URL(..., import.meta.url)`).
- `server.py` роздає зібраний `frontend/dist` + `/bundle/` із `Cache-Control: public, max-age=31536000, immutable`.
- Оптимізації iOS WKWebView: профіль `low` за замовчуванням для iOS (`quality.js`), захист пам'яті без `performance.memory` (`perf/index.js`), зменшені процедурні атласи, прибрані зайві `Float` / 2-й WebGL-контекст (`studio.js`, `characters/meshkit.js`, `characters/build.js`).
- Приховано недопрацьовані сервіси кінотеатру і перукарні (`interact.js`, `citymap.js`).

---

## Збірка та перевірки

```powershell
# Збірка фронтенду
cd 3d-town\frontend
npm run build

# Тести (окремими запусками, бо test_sim.py підміняє time.time глобально в процесі)
cd ..
python tests/test_i18n_city.py      # 6/6 OK
python tests/test_sprint3_tg.py     # 3/3 OK
python tests/test_security.py       # 93/93 OK (після Sprint 3)
python tests/test_newbie.py         # 8/8 OK (після Sprint 3)
node tests/walks.mjs "J:\мета верс\game-tg\3d-town" 60   # 73/73 ok, arrowsApart: 0
```

**Результати після дизайн-апдейту (2027-01-01):**
- `npm run build` (`3d-town/frontend`): exit 0, `268 modules transformed`, `9.20s`.
- `python tests/test_i18n_city.py`: `6/6 OK`.
- `python tests/test_sprint3_tg.py`: `3/3 OK`.
- `node tests/walks.mjs "J:\мета верс\game-tg\3d-town" 60`: `73/73 ok`, `arrowsApart: 0`.
- Локальний сервер (`DEV_MODE=1`, `http://127.0.0.1:8080/api/health`): `status: "ok"`, `overruns: 0`, `errors: {}`, тик `p50: 2.4 ms`, `p95: 9.2 ms`.

## Примітки для мержу / рев'ю
- Відомі старі нюанси поза цією гілкою: `tests/test_jobs_anytime.py:94` має синтаксис Python 3.12+ (nested quotes у f-string) на Python 3.10; `tests/test_townsfolk.py:21` посилається на відсутній `area_svobody_flat.json`.
- Перед продом у `.env` потрібно задати: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `TELEGRAM_APP_SHORT_NAME`, `TELEGRAM_WEBHOOK_SECRET`, `MAYOR_TG_ID`, і зареєструвати Telegram webhook на `POST /api/telegram/webhook` із тим самим `secret_token`.
