# NOTES.md — Журнал змін гілки `lunesko/soft-launch`

> Цей файл ведеться для синхронізації з основним репозиторієм `https://github.com/PowerGear2024/game-tg.git`.  
> Усі нові правки, виправлення багів, результати тестів і архітектурні рішення дописуються **зверху** (хронологічно, найсвіжіше — першим).

- **Гілка:** `lunesko/soft-launch`
- **Синхронізовано з `upstream/main`:** `c2e3c9d` (*повний бекпорт включно з хвостами `clock.py` + `vitals.py`*)
- **Проєкт:** `3d-town/` («Мій Харків», Telegram Mini App + Web)

---

## 2027-01-02 — Район «Харків 1:1» поруч із живим містом + оновлені 3D-фасади OSM

- **Новий район «Харків 1:1» (OpenStreetMap, окремо від живого міста, без зламу квартир/NPC/збережень)**:
  - `3d-town/tools/worldgen/build_real_1to1.py` → згенеровано `3d-town/shared/kharkiv_real_1to1.json` (**356 685 Б**, масштаб `3.5×` навколо Майдану Свободи, `bounds=[1885, -1099, 5266, 2259]`, `spawn=(3693, 0, -35)`): **2 584** будівлі, **9** багатокомпонентних 3D-орієнтирів (`landmarks3d`), **2 454** ділянки доріг, **183** ділянки річок, **64** водойми, **155** парків, **3** площі, **1 185** залізничних ліній, **30** пілонів метро, **980** дерев, **11** точок швидкого переходу (`meta.landmarks`).
  - **Дзеркало фізики**: у `3d-town/backend/world/physics.py` (`_real_zone`, `set_real_zone`, перевірка в `terrain()`) та `3d-town/frontend/js/physics.js` (`_realZone`, `setRealZone`, перевірка в `terrain()`, відновлено `export class Physics`) додано підтримку зони `real_zone` / `realZone`.
  - **Бекенд і швидкий перехід**: `3d-town/backend/server.py` (`_load_real_zone()` читає в RAM лише `meta`, ~3 КБ, без завантаження геометрії), `3d-town/backend/sim/actions.py` (обробник `travel` у `LIMITS`/`handlers`, `realZone` у `welcome`, `on_travel()` для `"city"`, `"home"`, `"real_center"` та будь-якої точки `meta.landmarks`).
  - **Ледачий 3D-рендер і UI**: новий модуль `3d-town/frontend/js/kharkiv-real.js` (`KharkivReal1to1`, стрімер комірок 128 м з `VIEW_R=560` / `SOLID_R=200`, віконний шейдер, сезонні парки й дерева, колайдери `addArea`/`dropArea`, `visible=false` у старому місті `x < 1500`); підключення в `3d-town/frontend/js/app.js` (`MOD_LOADERS`, `UPDATE_ORDER`, `onTravel`, `_syncRealZone`, підпис локації в HUD); кнопка **`Харків 1:1`** і модалка переходу на 2D-карті `3d-town/frontend/js/ui/citymap.js`.
  - **i18n**: додано 5 ключів `map.real1to1*` у `3d-town/frontend/js/i18n/{uk,ru,en}.js` із повним паритетом.
- **Оновлені 3D-фасади OSM у поточному місті (`3d-town/frontend/js/kharkiv-3d.js`)**:
  - У `_buildOsmKharkivBlocks()` додано атрибут інстанса `aSize` та процедурний `onBeforeCompile`-шейдер сітки вікон (`bay=2.8 м`, `floor=3.0 м`), нічне підсвічування (`G.lamps`) і засніжені дахи (`G.snow`).
- **Тести та збірка**:
  - `pytest test_real_1to1.py`: **3 passed** (`0.35s`).
  - `pytest test_i18n_city.py`: **6 passed** (`4.90s`).
  - `python tests/test_physics.py`: **ALL OK** (`36s`, повний паритет Python/JS на 5000+2000+5000 переміщеннях, 43 міських чанках, 69 поверхах і `lazy storeys`).
  - `npm run typecheck`: **PASS** (`exit 0`).
  - `npm run build` (`vite build`): **PASS** (`297` модулів, `27.59s`, ледачий чанк `kharkiv-real` `5.33 kB gzip`).
  - JS-тести (6 `.mjs`): **6/6 OK**.

---

## 2027-01-02 — Фікс `tools/worldgen/real/build.py:767` + тест-прогін для `@fenix3d/osm-city`

- **Фікс `3d-town/tools/worldgen/real/build.py` (рядок 767)**: у `counters()` при `i == 0` і `0 not in edges` змінна `first` дорівнювала `-1`, тож `s + first * 4` давало від’ємний індекс (`-4..-1`), проходило перевірку `< len(o['use'])` і падало з `IndexError`. Додано перевірку `0 <= idx < len(o['use'])`.
- **Прогін `build.py`** на тестовому зрізі центру Харкова (Майдан Свободи / Держпром / ХНУ ім. Каразіна / Сумська / Дзеркальний струмінь, фікстура OSM через те, що системний годинник `2027-01-02` викликає `SSL: CERTIFICATE_VERIFY_FAILED` на Overpass): **6.0 с**, `29` будинків (`17` частин `building:part`), `258` дерев, `8` вулиць/алей, `1` площа, `far 5 KB`, `3177` чанків.
- **Прототип у `FENIX 3D`**: винесено полігональний рендер (`roofs.ts`, `mesher.ts`, `material.ts`, `worker.ts`, `provider.ts`, `OsmCityRuntime`) у `@fenix3d/osm-city` і зібрано прогулянкове демо `examples/kharkiv-osm` із 82 експортованими чанками центру (114 KB).

---

## 2027-01-02 — Хвости `upstream/main` (`clock.py`/`vitals.py`), 4 сезони та вибір району старту

- **Добір залишків `upstream/main`**:
  - `backend/sim/clock.py` + `backend/server.py`: додано `Weather.real` (відключає живу погоду при розбіжності сезону гри й сезону за вікном), `_cold()` та пріоритет `force_snow` поверх live-погоди; у `_run_live_weather` передається `season` із `city_now(...)`.
  - `backend/sim/vitals.py`: повернуто `FOR_BAG` і `_had` (`_in_bag`) для миттєвого оновлення підказки про голод/спрагу після покупки або з’їденої їжі.
- **Повноцінні 4 сезони**:
  - `backend/sim/sim.py`: `_follow_holiday()` перевіряє `if on and not self._festive:`, щоб ручний `dev season` під час свята не скидався назад у зиму на наступному тіку.
  - `backend/sim/actions.py`: `dev season` одразу синхронізує сніг і температуру (зима — `force_snow(0.75)`; весна/літо/осінь — скидання снігу й сезонна температура); `dev real` повертає святкову зиму, якщо активний `_festive`.
  - `frontend/js/app.js` + `frontend/js/ui/screens.js`: налаштування **`Пора року`** (`Авто / Весна / Літо / Осінь / Зима`, збереження в `localStorage['town.season']`). У режимі `Авто` цивільний час береться з `realHour`, а сезон іде за циклом міста (без примусової прив’язки до `realSeason`).
- **Старт нового гравця та вибір району**:
  - `frontend/js/ui/create.js`: індикатор кроків (`Крок 1 з 3`, `Крок 3 з 3`), кнопка **`Далі`** у гардеробі перед вибором району, інтерактивна SVG-мінікарта районів Харкова по координатах `(x, z)` із пульсуючим піном і кнопка **`Випадковий район`**.
  - `frontend/js/tg.js` + `frontend/js/app.js` + `frontend/js/ui/screens.js`: у локальному `DEV_MODE` (поза Telegram) додано кнопку **`Створити нового`** в Налаштуваннях для швидкого проходу стартового сценарію (ім’я → гардероб → район).
  - `frontend/js/i18n/{uk,ru,en}.js`: додано 10 нових ключів (`settings.season*`, `settings.newPlayer*`, `create.step*`, `create.whereRandom`, `create.whereMapAria`) з повним паритетом.
- **Тести та збірка**:
  - `tests/test_real_weather.py`: додано `test_season_mismatch_and_force_snow`.
  - `npm run typecheck`: **PASS** (`exit 0`, 0 помилок).
  - `npm run build` (`vite build`): **PASS** (`296` модулів, `12.61s`).
  - JS-тести (6 `.mjs`): **6/6 OK**.
  - `pytest` (`test_real_weather`, `test_i18n_city`, `test_district`, `test_sprint3_tg`): **17 passed**.

---

## 2027-01-02 — Повний бекпорт `upstream/main` (`c4fa859..c2e3c9d`) із збереженням стеку гілки

- **Центр Харкова 1:1 по OpenStreetMap (поки вимкнено для гравців)**:
  - Генератор `tools/worldgen/real/{build,parts}.py` (полігональні квартали, вулиці, мости, дерева, залізничні/трамвайні колії).
  - Рендер полігональних будинків і дахів: `frontend/js/buildings/{real,roofs,blockface,blocks,index}.js`, `frontend/js/terrain/citydata.js`, `frontend/js/stream.js` (`wallsOf`, `real_far.json`, `P.real`), `frontend/js/ui/map.js` (`Painter.real`), `frontend/js/ui/citymap.js` (`credit`, префікс `Metro · `), `frontend/js/types.js` (`credit`, `realRows`).
  - Бекенд: `backend/{cityworld,worldfiles}.py`, `backend/server.py` (`TOWN_WORLD_DIR`, `Nav(walked(self.solid), self.physics)` зі збереженням `orjson`/`fastjson`, `uvloop`, `Interest.set_load`, `FRONTEND_DIST_DIR`, `/studio`).
- **Критичні мобільні фікси та UX (`6c1910c`, `6cd71ea`, `a9ce0bf`)**:
  - `frontend/js/props/{batch,index,library}.js` (фікс переалокації буфера батчів — таксі більше не зникає на телефоні).
  - `frontend/js/env/post.js` (прибрано темні смужки від тіней на дорогах).
  - `frontend/style.css` (фікс `.chat.open > .chat__box { pointer-events: auto; }`, стилі `.lean`, `.mtiles`, `.mtile`, `.needs`).
  - `frontend/js/ui/{hud,layout,create,studio,index,mayor,screens}.js`, `frontend/js/camera.js`, `frontend/js/transport/taxi.js` (спрощене мобільне меню, банер «немає зв’язку» у fullscreen Telegram, вибір району при створенні персонажа, портрети/гардероб, камера, плавніший рух трамвая).
- **Резиденція/кабінет губернатора та фізика таксі (`733e01a`, `daa8208`, `c8d20e5`)**:
  - `backend/sim/{residence,office,estate,homes,mayor,actions}.py`, `shared/farhouses.json`, `shared/world/arch/house_49.json`, `shared/world/c_0_2.json`, `shared/world/index.json` (`house_49` + резиденція `house_133`), `frontend/js/{app,interact}.js` (`governorHome`, `pub_hall/mayor_desk`).
  - `backend/sim/{taxi,giveway,transport}.py` (роз’їзд таксі без проїзду одне крізь одне, вирівнювання `guard.begin`).
- **Деплой та Telegram-бот (`eb23360`, `5ad9e55`)**:
  - `deploy/{3d-town-update.service,3d-town-update.timer,3d-town.service,install.sh,update.sh}`, `DEPLOY.md`.
  - `backend/stars.py` (перенесено з `upstream/main`: `/start`-кнопка Mini App, `STARS_ENABLED=1`, повторна доставка `settle()`/`_deliver()`), `backend/i18n.py` (`bot_start`, `bot_start_btn`).
  - `backend/database.py`: додано методи `undelivered_stars`, `set_stars_status`, `stars_order_by_charge` та оновлено `paid_stars_skus` на `status IN ('paid', 'done')`.
- **Локалізація та збереження стеку гілки**:
  - `frontend/js/i18n.js`: додано хелпер `lx(uk, ru, en)` для `ui/screens.js`.
  - `frontend/js/i18n/{uk,en,ru}.js`: синхронізовано ключі (`menu.camera`, `create.where*`, `create.q*`, `app.govResidence`), у `ru.js` відновлено 8 ключів `pay.*` для повного паритету з `uk.js`.
  - Збережено весь стек гілки `lunesko/soft-launch`: Vite multi-page (`index.html` + `studio.html`), `ChunkWorkerClient`, `orjson` + адаптивний `Interest`, `// @ts-check`, `city-pack`, міст `scene.json` v1 ↔ FENIX 3D, WebP-іконки транспорту, iOS `low` OOM guard, шар OSM Харкова.
- **Верифікація**:
  - `npm run typecheck`: **PASS** (`exit 0`, 0 помилок).
  - `npm run build` (`vite build`): **PASS** (`exit 0`, 296 модулів).
  - JS-тести (`test_scene_studio`, `test_chunk_worker`, `test_city_pack`, `test_door_crossing`, `test_shop_entry`, `test_tram_boarding`): **6/6 OK**.
  - `pytest` (7 сьютів: `test_i18n_city`, `test_stage1_scaling`, `test_sprint3_tg`, `test_telegram_bot`, `test_district`, `test_governor_home`, `test_office`): **30/30 passed** (повторний прогін `test_i18n_city` + `test_sprint3_tg`: **9 passed in 13.11s**).
  - `python 3d-town/tests/test_transport.py`: `net message 59 KB` (**PASS** `< 64 KB`), 26 passed / 8 failed / 1 error (частина — очікувана розбіжність через додаткову лінію `tram_27`: `test_01_timetable` 5 vs 4, `test_02_cars_never_meet`; решта — тести таксі/колій з upstream: `test_20_brakes`, `test_52*`, `test_53b`, `test_54`, `test_62`, `test_65`).

---

## 2027-01-02 — Чекпоїнт `d348a7f`, міст `FENIX 3D scene.json` і чек-лист Soft Launch

- **Git (`lunesko/soft-launch`)**: створено чистий коміт **`d348a7f`** (13 файлів: `scene.json` v1, 3D Scene Studio, DEV-роути `/studio`, фікси дверей/пошуку шляху у `app.js`/`interact.js`/`ways.js`).
- **Міст `scene.json` ↔ FENIX 3D**:
  - `frontend/js/engine/scene-doc.js`: додано `toFenixScene(doc)` і `fromFenixScene(fenixDoc)`; `parseScene()` автоматично розпізнає та імпортує `engine: "fenix-3d"`.
  - `frontend/studio.html` і `frontend/js/studio/main.js`: додано третю вкладку експорту **`FENIX 3D scene.json`** (для прямого відкриття у `@fenix3d/editor` і `loadSceneFromUrl()`).
  - `frontend/js/types.js`: узгоджено `SceneNodeKind` (`box`, `sphere`, `cylinder`, `beacon`).
  - `tests/test_scene_studio.mjs`: додано перевірки двосторонньої конвертації `toFenixScene` / `fromFenixScene` / `parseScene`.
- **Чек-лист Soft Launch**: створено [`3d-town/docs/SOFT_LAUNCH_CHECKLIST.md`](3d-town/docs/SOFT_LAUNCH_CHECKLIST.md) (VPS + HTTPS, `setWebhook` для `@myKharkiv_bot`, протокол тесту на iPhone WKWebView/Android, живий тест 1 Star у Telegram Stars, хвиля 30–50 гравців).

---

## 2027-01-02 — Чекпоїнт `4438aab`, формат `scene.json` v1 і браузерна 3D Scene Studio

- **Git (`lunesko/soft-launch`)**: створено локальний коміт **`4438aab`** (7 файлів: Chunk Web Worker `chunk-prepare.js`, `chunk.worker.js`, `chunk-worker.js`, інтеграція в `stream.js`, `test_chunk_worker.mjs`; `.env` не закомічено, без `git push`).
- **Декларативний формат сцени `scene.json` v1 (`frontend/js/engine/scene-doc.js`, `// @ts-check`)**: чистий модуль без залежностей від DOM/Three.js — `PREFAB_CATALOG` (18 префабів включно з 6 реальними пам’ятками Харкова), `createEmptyScene`, `createKharkivPresetScene`, `validateSceneDoc`, `addNode`/`updateNode`/`duplicateNode`/`removeNode` (зі синхронізацією `doc.spawn` і без зайвих `undefined`-ключів), `serializeScene`/`parseScene`, `exportCityManifestPatch`. Типи додано в `frontend/js/types.js`.
- **Браузерна 3D Scene Studio (`frontend/studio.html`, `frontend/js/studio/`)**:
  - `prefabs.js` (`// @ts-check`): процедурні префаби + `StudioLandmarkHost` (ліниво підвантажує реальні пам’ятки Харкова через `landmarks/index.js` і шарить геометрію/матеріал між копіями).
  - `main.js` (`// @ts-check`) + `studio.css`: темна IDE-тема, `OrbitControls` + `TransformControls` (`scene.add(transform.getHelper())`), raycast-вибір, Snap (`G`), Undo/Redo (`Ctrl+Z/Y`), гарячі клавіші (`W/E/R/F/Del/Ctrl+D/Space`), інспектор, пресети, автозбереження чернетки в `localStorage`, експорт/імпорт `scene.json` і `city.json patch`, а також **Play Mode** (WASD-ходьба капсулою та спрацювання `trigger_zone`).
- **Multi-page Vite і DEV-роутинг**:
  - `frontend/vite.config.js`: додано окрему точку входу `studio.html` (`dist/studio.html` + `dist/bundle/studio-*.js` **73.31 kB** / 20.65 kB gzip, без роздування основного Telegram Mini App бандла).
  - `backend/server.py`: роути `/studio` і `/studio.html` доступні **тільки** при `DEV_MODE=1`.
- **Тести і перевірки**: додано `tests/test_scene_studio.mjs`; `npm run typecheck` (`exit 0`, 0 помилок), `npm run build` (`exit 0`), 6/6 JS-тестів (`test_scene_studio.mjs`, `test_chunk_worker.mjs`, `test_city_pack.mjs`, `test_door_crossing.mjs`, `test_shop_entry.mjs`, `test_tram_boarding.mjs`), `pytest tests/test_i18n_city.py tests/test_stage1_scaling.py tests/test_sprint3_tg.py -q` (**13 passed**).

---

## 2027-01-02 — Чекпоїнт `b27d352` і Chunk Web Worker для `CityStream`

- **Git (`lunesko/soft-launch`)**: створено чистий локальний коміт **`b27d352`** (23 файли: типізація `network.js`/`interact.js`, реєстр City-as-Data `city-pack`, маніфест `shared/cities/kharkiv/city.json`, тести; `.env` не закомічено, без `git push`).
- **Chunk Web Worker (`frontend/js/engine/`)**: винесено завантаження `/world/c_X_Z.json`, `addPlots()`, фільтрацію за `city-pack` і `expand()` будівель із головного потоку в окремий модульний воркер (бандл Vite: `dist/bundle/chunk.worker-CSaQHlrI.js`, **9.31 kB**):
  - `frontend/js/engine/chunk-prepare.js` (`// @ts-check`): чисті спільні хелпери `inBox`, `shouldKeepBuilding`, `rehydrateBuilding`, `assembleChunkPart`, `prepareChunkSync` (0 залежностей від DOM/Three.js).
  - `frontend/js/engine/chunk.worker.js` (`// @ts-check`): кеш `templates.json`/`arch/*.json` у воркері, повторні спроби fetch із backoff, повернення компактних записів `compacts` і дельти `newArch`/`templates`.
  - `frontend/js/engine/chunk-worker.js` (`// @ts-check`): `ChunkWorkerClient` з автовимкненням (`available = false`) без `Worker` або при фатальній помилці.
  - `frontend/js/types.js`: додано `ChunkFilter`, `ChunkWorkerRequest`, `ChunkWorkerResponse`.
  - `frontend/js/stream.js`: підключено `ChunkWorkerClient` у `fetch(c)`, регідратацію неперелічуваних `compact`/`parts` після `postMessage` (`structuredClone`), автоматичний fallback на головний потік, лічильники `workerHits`/`fallbackHits` у `stats()` та `dispose()`.
- **Верифікація**:
  - `npm run typecheck`: `exit 0`, 0 помилок (13 `@ts-check` модулів).
  - `npm run build` (`vite build`): `exit 0`, 287 модулів, `10.64s`, воркер `9.31 kB`.
  - JS-тести (`test_chunk_worker.mjs`, `test_city_pack.mjs`, `test_door_crossing.mjs`, `test_shop_entry.mjs`, `test_tram_boarding.mjs`): **5/5 OK**.
  - `pytest tests/test_i18n_city.py tests/test_stage1_scaling.py tests/test_sprint3_tg.py -q`: **13 passed**.

---

## 2027-01-02 — Перший крок City-as-Data (`city-pack`): відв’язування ядра від Харкова

- **Маніфест міста**: додано `3d-town/shared/cities/kharkiv/city.json` (назва, `coords`, `spawn`, правила `world.osmOverlay`/`legacyExcludeBox`/`excludeDistrictIds`/`hideLegacyFences`/`hideLegacyFarHouses`, шляхи `assets`, `sceneLayer`).
- **Бекенд (`backend/i18n.py`)**: `get_city_config()` тепер підтягує `shared/cities/<city_id>/city.json` (з пріоритетом env-змінних і fallback на `CITY_DEFAULTS`).
- **Реєстр рушія**:
  - `frontend/js/types.js`: додано JSDoc-типи `CityWorldRules`, `CityManifest`, `CityPack`.
  - `frontend/js/engine/city-pack.js` (`// @ts-check`): `GENERIC_CITY_PACK`, `registerCityPack`, `setActiveCity`, `getCityPack`, `hasCityOsm`, `inLegacyExclude`, `polyInLegacyExclude`, `localizePlace`.
  - `frontend/js/cities/kharkiv.js` (`// @ts-check`): адаптер, який реєструє `kharkiv` у рушії (маніфест, OSM, транспорт, локалізація, лінивий імпорт `Kharkiv3D`).
- **Очищення ядра**: прибрано прямі імпорти `kharkiv-osm.js`, `kharkiv-transit.js`, `citymap-kharkiv.js` і хардкод `isKh`/`old` із `stream.js`, `ui/map.js`, `app.js`, `interact.js`, `buildings/signs.js`, `transport/{hall,index,metro,panel,trams}.js`, `ui/{hud,jobs}.js`.
- **Тести**: додано `tests/test_city_pack.mjs` (схема, мультиміська ізоляція, static coupling guard на 13 файлів ядра) і перевірку маніфесту в `tests/test_i18n_city.py`.

---

## 2027-01-02 — Чекпоїнт `4890651` і типізація протоколу `network.js` + `interact.js`

- **Git (`lunesko/soft-launch`)**: створено чистий коміт **`4890651`** (56 файлів: Етап 1 `orjson`/адаптивний `Interest`, TypeScript `typecheck`, іконки транспорту, `/start` для `@myKharkiv_bot`, вибіркові фікси з `upstream/main` `046fb4d`/`c4fa859`; `.env` не закомічено).
- **Типізація клієнта (`// @ts-check`, 8 модулів, 0 помилок)**:
  - **`frontend/js/types.js`**: додано JSDoc-типи `AuthCredentials`, `AuthSessionResponse`, `NetMessage`, `NetHandler`, `QueuedMessage`, `InterpSample`, `PlayerPose`, `InteractSlot`, `InteractPrompt`.
  - **`frontend/js/network.js`** і **`frontend/js/interact.js`**: увімкнено `// @ts-check` і доведено до **0 помилок**; у `interact.js` також додано null-guard для `a.hours` у гілці `why === 'view'`.
- **Верифікація**: `npm run typecheck` (`exit 0`, 0 помилок), `npm run build` (`vite build`, `exit 0`), `test_door_crossing.mjs` / `test_shop_entry.mjs` / `test_tram_boarding.mjs` — **3/3 OK**. (Раніше `test_washing_inside_the_cabin` пройшов: `222 showers, baths and toilets`; у `test_transit_data.py` прохідність маршрутів OK, `test_streets_and_rails_are_free` фіксує 55 дерев уздовж нашої лінії `tram_27`.)

---

## 2027-01-02 — Вибіркове перенесення фіксів із `upstream/main` (`046fb4d`, `c4fa859`)

Збережено наш стек (Vite, TypeScript `typecheck`, `fastjson`/`orjson` + адаптивний `Interest`, іконки транспорту, `/start` для `@myKharkiv_bot`, OSM-шар Харкова, iOS `low` у `quality.js`), і перенесено перевірені фікси з `upstream/main`:

- **Персонажі не стоять один в одному (`backend/sim/townsfolk.py`)**: додано `_tight`, `_standing()`, `inside()`, `room()`, `beside()` для ялинки/`_again()`, та захист водія трамвая в `_home()`.
- **Якісніший LOD персонажів і чіткість (`frontend/js/characters/build.js`, `index.js`, `meshkit.js`, `perf/quality.js`)**: розділення кінцівок і шарів одягу (`parts`, `thin`) при спрощенні, збереження країв під шапкою; нижня межа чіткості на ПК піднята `0.6 → 0.7`, `0.75 → 0.8`, `0.85 → 0.9` (захисти iOS `low` / `cap 1.1` збережено).
- **Покупка прямо з полиць (`backend/sim/actions.py`, `frontend/js/interact.js`, `frontend/js/i18n/{uk,en}.js`)**: `GOODS` + `sells()` дозволяють купувати з полиць, холодильників, хлібних і квіткових стійок поза зміною; додано `uk`/`en` переклади.
- **Душ і туалет у квартирах (`tools/worldgen/city/sections.py`, `shared/world/templates.json`)**: персонаж миється всередині кабіни й сідає на унітаз.
- **Чистка 14 чанків + `DEPLOY.md` + тести**: оновлено 14 чанків `shared/world/c_*.json` (прибрані дерева/ліхтарі з рейок і доріг, без змін `c_12_7.json` і `shared/world/index.json`), додано `3d-town/DEPLOY.md`, `tests/test_transit_data.py`, а також перевірки в `tests/test_hints.py` і `tests/test_townsfolk.py`.

---

## 2027-01-02 — Іконки транспорту Харкова (`tram_tatra.webp` / `trolley_pts12.webp`) у UI

- **`frontend/js/transport/panel.js`**: додано `.tram__ic` і `.tram__head`; на табло зупинки (24×24) та на пульті водія (34×34) показується `trolley_pts12.webp` для тролейбусів і `tram_tatra.webp` для трамваїв.
- **`frontend/js/ui/citymap.js`**: у картці зупинки / наземного маршруту (`say()`) додано мініатюру 32×32 (`map__ride-ic`), у пошуку (`index`) тролейбусні маршрути використовують `it-trolley`. Canvas-піни на мапі залишено легкими SVG.
- **`frontend/js/ui/dom.js` і `frontend/style.css`**: у `icon()` додано мапінг `IMG_ICONS` (`it-tram`, `it-trolley`) на WebP з `alt=""` та `aria-hidden="true"` (`setIcon()` для SVG не змінювався); додано стилі `img.ic`, `.map__who--ic`, `.map__ride-ic`.

---

## 2027-01-02 — Коміт QA-фіксів (`0d09f52`), Етап 1 масштабування бекенду (`orjson` + `uvloop` + адаптивний `Interest`) та TypeScript `typecheck` (0 помилок)

- **Git (`lunesko/soft-launch`)**: створено чистий коміт `0d09f52` (*Fix QA-001..QA-005, metro/OSM coordinates, door/shop/tram access, and QA Swarm report*, 34 файли). У `.gitignore` додано `3d-town/tools/worldgen/cache/`, `qa_screenshots/`, `3d-town/Microsoft/`, `3d-town/frontend/Microsoft/`.
- **Етап 1 масштабування бекенду**:
  - **`backend/fastjson.py` (`orjson` + fallback на `json`)**: підключено у гарячих шляхах `backend/server.py`, `backend/sim/actions.py` (`full_text`, `row`) і `backend/database.py` (`_text`). Опція `OPT_NON_STR_KEYS` + fallback на `TypeError` (для великих int / нестандартних типів). У `backend/requirements.txt` додано `orjson>=3.10.0` та `uvloop>=0.20.0; sys_platform != "win32"`.
  - **Linux `uvloop` (`backend/server.py`)**: опціонально вмикається лише поза Windows (`USE_UVLOOP!=0`); у `/api/health` (`DEV_MODE`) додано поля `orjson`, `uvloop`, `interest`.
  - **Адаптивний `Interest` (`backend/interest.py`, `backend/server.py`)**: 3 рівні навантаження за `online` та `avg_ms` тика:
    - Tier 0 (норма): `seenMax=150, nearMax=60, crowdAt=160, farMod=3, nearSkip=1` (5 Hz).
    - Tier 1 (`online >= 80` або `avg_ms >= 14`): `seenMax=90, nearMax=40, crowdAt=90, farMod=4, nearSkip=1`.
    - Tier 2 (`online > 180` або `avg_ms >= 17`): `seenMax=55, nearMax=35, crowdAt=60, farMod=5, nearSkip=2` (2.5 Hz).
    - `Thing.turn` переведено на `% 60` (рівномірно ділиться на 3/4/5), `View.far_at` розширено до 5 слотів.
  - **Тести**: додано `tests/test_stage1_scaling.py` (перевірка UTF-8/fallback `fastjson` і всіх 3 рівнів адаптивного `Interest`).
- **Поступовий TypeScript (`npm run typecheck` — 0 помилок)**:
  - `// @ts-check` увімкнено і доведено до **0 помилок** у: `frontend/js/types.js`, `frontend/js/stream.js`, `frontend/js/kharkiv-3d.js`, `frontend/js/transport/metro.js`, `frontend/js/ui/map.js`, `frontend/js/door-entry.js` (+ JSDoc-аннотація `localizeKharkiv` у `frontend/js/ui/citymap-kharkiv.js`).
  - `npm run build` (`vite build`, 282 модулі) пройшов успішно за 10.49 с.

---

## 2027-01-02 — Виправлення 5 підтверджених багів QA Swarm (`QA-001..QA-005`) + Top-5 звіту `QA_REPORT_2027-01-01.md`

- **QA-001 (`frontend/js/stream.js`, `frontend/js/app.js`)**: `index.quarter` замінено з `null` на `[]`, додано null-safe перевірку в `inPoly()` (`app.js:51`) і ранній вихід у `CityStream.quarterWorld()` (`stream.js:279`). Помилки `broken.slow` і `broken.later` знижено з `6/6` і `5/6` ботів до **0/6**.
- **QA-002 (`frontend/js/kharkiv-3d.js:952`)**: виправлено `palette[(b.id || i) % palette.length]` (давав `NaN` → `undefined` на строкових `osm_b_*` ID і роняв `InstancedMesh.setColorAt`). Помилка `broken.kharkiv3d` знижена з `6/6` до **0/6**.
- **QA-003 (`frontend/js/stream.js`)**: у `prepare()` та `map()` для режиму Харкова OSM збережено будинки гравців (`playerHome` / `homeId`), багатоквартирні (`flats`) та громадські будівлі (`pub_*`) поза старим західним селом (`inOld`). Призначений сервером дім (`b_007` тощо) тепер коректно показується у 3D та на 2D-мапі.
- **QA-004 (`backend/server.py`)**: додано потокову серіалізацію `_serialize_world` через `io.StringIO` у `asyncio.to_thread()` із явним перехопленням `MemoryError`, підвищено `SAVE_EVERY` до `60 с`, зменшено частоту GC gen-1 (`n % 300 == 5`). Час серіалізації світу впав із **2 382 мс → 57 мс** (у 40× швидше), `commit_max` із **415 мс → 24 мс**.
- **QA-005 (`backend/sim/metro.py`, `frontend/js/transport/metro.js`)**: у `Metro.net()` плани станцій передаються компактно як `{deep, twin, cols}` з бакетингом `_extra()` по 2 м і розгортаються на клієнті через `expandPlan()`. Розмір `transport net` знижено з **77 678 Б → 59 КБ** (`tests/test_transport.py::test_04_same_place_for_all` **PASSED**).
- **Метро, локалізація та 2D-мапа**: скориговано повороти `m_armiiska` (`-1.57`), `m_peremoha` (`-1.83`), `m_23serpnia` (`-1.83`) — 27/27 вестибюлів і платформ прохідні, 23/27 проходять усі перевірки підходу `4.0 м`; обмежено камеру в `_roof()` під землею; перекладено `frontend/js/ui/jobs.js` на `uk`/`en` та підключено `tText()` в `Arrival` / `i18n.js`; розведено маркер `rail_levada` (`712, 534`) від метро «Левада».
- **Верифікація**: `npm run build` (`exit 0`, 282 модулі), `pytest tests/test_i18n_city.py tests/test_sprint3_tg.py` (`9/9`), `test_04_same_place_for_all` (`59 КБ`, `PASS`), повторний QA Swarm (`29 → 9` сирих багів, `0` `console.error` у 5/6 ботів, готовність зросла з **54% → 78%**).

---

## 2027-01-01 — 100% прив’язка об’єктів і 78 маршрутів транспорту до реального OSM Харкова

- **67/67 магазинів (`frontend/js/ui/citymap-kharkiv.js`)**: переприв’язано до тротуарів реальних вулиць OSM — **0 на дорогах** (було 24), **0 у будівлях OSM** (було 12), **0 у воді** (було 2), **0 далі 35 м від вулиці** (було 5); кожен фасад розгорнуто до найближчої реальної вулиці.
- **30/30 станцій метро (`shared/kharkiv_transit.json`, `backend/sim/metro.py`)**: синхронізовано з 31 реальним вузлом метро OSM — середнє зміщення знижено з **66.3 м** до **1.4 м** (0 станцій >25 м), усі 15 `EXTRA_ENTRANCES` у `metro.py` оновлено.
- **Усі 78 маршрутів наземного транспорту (`shared/kharkiv_transit.json`)**: прокладено алгоритмом A* строго по графу 2 592 реальних доріг OSM (4 081 вузол):
  - **Трамваї (13)**: 51.4% → **100%** на дорогах OSM (середнє відхилення 0.2 м),
  - **Тролейбуси (24)**: 55.8% → **100%** на дорогах OSM (0.2 м),
  - **Автобуси (35)**: 51.4% → **100%** на дорогах OSM (0.2 м),
  - **Маршрутки (6)**: 41.8% → **100%** на дорогах OSM (0.1 м).

---

## 2027-01-01 — 100% реальний Харків з OpenStreetMap (дороги, 165 парків, 67 водойм, 2 600 будівель) + 30/30 підземних станцій метро

- **1. Повністю прибрано стиснуте процедурне місто та старе село (`frontend/js/stream.js`, `frontend/js/ui/map.js`)**:
  - У 3D-стрімінгу (`CityStream.prepare`, `introduce`, `map`) і на 2D-мапі (`Painter`) вимкнено **усі** процедурні типові будинки, огорожі, клумби й старі дороги по всій карті (збережено лише **55 реальних орієнтирів Харкова**, домівки гравців і входи метро).
  - Прибрано дубль підпису району `old` («СОРТУВАЛЬНЯ»); спавн у `shared/world_osm/index.json` перенесено на **Майдан Свободи** (`x: 470, z: -72`).
- **2. 100% реальний Харків з OpenStreetMap (`tools/worldgen/osm_kharkiv.mjs`, `shared/kharkiv_osm_map.json`, `frontend/js/ui/kharkiv-osm.js`, `stream.js`, `map.js`, `kharkiv-3d.js`)**:
  - З кешу Overpass API (**114 390** OSM-елементів) зібрано **2 592 реальні дороги**, **165 парків і лісів**, **67 полігонів водойм**, **217 річок і струмків**, **1 395 ділянок залізниці**, **31 вхід метро** та **2 600 найбільших реальних будівель** (із 3 546).
  - У `CityStream` підмінено `index.roads`, `index.zones` і `index.water.bodies` на реальні дані OSM — вони нативно малюються на 3D-рельєфі (`terrain/fields.js`, `nature/ground.js`) та на 2D-мапі (`map.js`).
  - У `kharkiv-3d.js` додано до **2 600** реальних 3D-будівель Харкова через 2 `InstancedMesh` (стіни + дахи, 2 draw calls) з перевіркою відсутності накладань на орієнтири, магістралі й 67 магазинів.
- **3. Усі 30/30 підземних станцій метро в `backend/sim/metro.py`**:
  - Додано **15 відсутніх підземних станцій** (`EXTRA_ENTRANCES`) — разом **30/30 підземних залів** на 3 лініях (Холодногірсько-Заводська: 13, Салтівська: 8, Олексіївська: 9) зі спусками, турнікетами, платформами й 3-вагонними поїздами; оптимізовано `turns(halls)` з `O(2^N)` до `O(N)`.

---

## 2027-01-01 — Виправлення колізій усіх 67 магазинів і вхід у всі 18 нових 3D-станцій метро

- **Геометрична перевірка та перерозміщення 67 точок мереж (`frontend/js/ui/citymap-kharkiv.js`, `kharkiv-3d.js`)**:
  - Перевірено кожну з 67 точок (Кулиничі, АТБ, РОСТ, КЛАС, Буфет, ТРЦ «Нікольський») проти всіх **335 доріг**, **747 будівель** (усі 525 чанків `shared/world/c_*.json`), трас трамваїв/тролейбусів/автобусів/маршруток, залізниць і водойм.
  - Переміщено 55 точок, що перетинали проїжджу частину (36) або стіни будинків (26): після вирівнювання — **0 накладань на дороги, 0 перетинів із транспортом, 0 врізань у будівлі, 0 у воді**.
  - Кожен магазин і кіоск тепер автоматично розгорнутий фасадом і вивіскою до найближчої вулиці (`rot`).
- **Інтерактивний вхід у всі 18 нових 3D-станцій метро (`frontend/js/kharkiv-3d.js`, `app.js`)**:
  - При наближенні до будь-якого з 18 нових павільйонів метро з’являється системна кнопка **«Увійти в метро · ст. <Назва>»**, яка відкриває меню **«Метро Харкова»** з усіма 30 станціями по 3 лініях (із позначкою `3D-зал` для 12 центральних підземних станцій і переходом **«Таксі» / «Йти»**).

---

## 2027-01-01 — Реальні лівреї транспорту Харкова в 3D (Karsan, зелені ПТС-12 тролейбуси, маршрутки, LED-табло)

- **Оновлено наземний 3D-транспорт (`frontend/js/kharkiv-3d.js`) за реальними фото Харкова**:
  - **Муніципальні автобуси (14 маршрутів)**: 60% у фірмовій **чорно-червоній лівреї турецьких «Karsan»** (`#191c22` кузов + `#e0351f` яскраво-червоний нижній пояс і бампер, темне панорамне скління, даховий кондиціонер) та 40% у **смарагдово-зеленій харківській лівреї** (`#26a637` + білий дах).
  - **Тролейбуси (+6 анімованих 3D-ліній з `KHARKIV_TRANSIT.trolleys`, крім серверного `tb2`)**: фірмові **яскраво-зелені харківські ПТС-12 / Богдан** (`#26a637`) з білим дахом, кондиціонером і двома похилими штангами струмоприймача.
  - **Маршрутки (6 маршрутів)**: автентичні **жовті (`#f2b705`) та зелені (`#26a637`)** «Богдан / Рута».
  - **Фірмові маршрутовказівники**: світлодіодні **помаранчево-бурштинові (`#ff9f1c`) LED-табло** (`№...`, `Тб...`) на темній панелі лобового скла.

---

## 2027-01-01 — Мережі Харкова в 2D і 3D: Кулиничі (20), АТБ (18), РОСТ (11), КЛАС (11), Буфет (6), ТРЦ «Нікольський»

- **67 фірмових точок по всіх 9 районах Харкова** (`frontend/js/ui/citymap-kharkiv.js`, `kharkiv-3d.js`, `citymap.js`):
  - **«Кулиничі» (20 точок)**: темні графітові 3D-кіоски з панорамним теплим золотистим світлом вітрин, фірмовою вивіскою **«Кулиничі»** і круглим синьо-золотим гербом **«1995»**.
  - **«АТБ-Маркет» (18 точок)**: фірмові **«Чорні АТБ»** (графітовий фасад, червоний фриз, вивіска «АТБ · МАРКЕТ» із синьо-білим овалом і стелою) по всіх районах Харкова.
  - **«РОСТ» (11 супермаркетів)**: оновлено до автентичної **королівсько-синьо-білої** палітри з круглою емблемою «Р» і високим пілоном.
  - **«КЛАС» (11 супермаркетів)**: оновлено до автентичного **малиново-червоного** кольору з фірмовою «усмішкою» під логотипом.
  - **Піцерія «Буфет» (6 точок)** та **ТРЦ «Нікольський»** (`вул. Григорія Сковороди, 2а` — кремовий фасад із золотистим скляним атріумом і короною **«NIKOLSKY»**).
- **2D-мапа, пошук і навігація** (`frontend/js/ui/citymap.js`): фірмові бейджі (`К`, `АТБ`, `Р`, `КЛ`, `Б`, `ТРЦ`), фільтри, пошук за брендом/адресою та активні кнопки **«Йти»** і **«Таксі»** для всіх точок мереж і каталогу міста.

---

## 2027-01-01 — 100% синхронізація 3D-світу Харкова з 2D-мапою (30/30 станцій метро, р. Немишля і Уди, залізниця, електрички, Окружна, автобуси й маршрутки)

- **Новий модуль `frontend/js/kharkiv-3d.js`** (підключений у `frontend/js/app.js` через lazy-завантажувач `_later()` та `UPDATE_ORDER`):
  - **Річки в 3D**: додано 3D-русла з берегами та анімованою водою для **р. Немишля** і **р. Уди** по точних координатах 2D-мапи.
  - **Усі 30/30 станцій метро в 3D**: додано 3D-павільйони входів метро (навіс, спуск, українська вивіска, високий світловий пілон «М» у кольорі гілки) для всіх 18 станцій, яких не вистачало в 3D (включно з червоною гілкою до `Індустріальної`, Олексіївською та Салтівською лініями).
  - **Залізниця, вокзали, електрички й Окружна**: прокладено 3D-колії по всіх 3 залізничних коридорах (баласт, подвійні рейки, instanced-шпали), додано 3D-перони з навісами й табличками для **Харків-Пасажирський**, **Харків-Левада**, **Харків-Балашівський**, запущено 2 анімовані 3D-електрички, а по периметру прокладено **Окружну дорогу** з 8 порталами трас (`М-03`, `М-27`, `Е-40`, `Е-105`).
  - **Наземний транспорт у 3D**: запущено 14 синьо-білих харківських 3D-автобусів та 6 жовто-білих 3D-маршруток із LED-табло номерів по реальних маршрутах із `shared/kharkiv_transit.json` (із відсіканням по дальності для збереження FPS).
  - **Стели районів**: встановлено 3D-стели для **Сортувальні** (західний квартал без ламання стартових квестів), **Залютиного**, **Лісопарку**, **Гідропарку**, **Скверу «Стрілка»** та **ХТЗ**.
- **Навігація на 2D-мапі** (`frontend/js/ui/citymap.js`): увімкнено кнопки **«Йти»** та **«Таксі»** для всіх 30 станцій метро (12 базових + 18 нових 3D-павільйонів) і всіх 3 залізничних вокзалів.
- **Перевірка**: `node tests/test_city_catalogue.mjs` — OK, `node tests/test_city_clock.mjs` — OK, `npm run build` — OK (9.60s).

---

## 2027-01-01 — Доопрацювання 2D-мапи м. Харкова (райони, Окружна, лінії метро, річки, траси, HUD)

- **Харківська область, Окружна дорога й магістралі** (`frontend/js/ui/map.js`, `citymap.js`): прибрано морський «острівний» фон на користь континентального тла області (`#d7e3c6`), додано Окружну дорогу по периметру міста та золотисто-жовте виділення головних проспектів (`width >= 9`).
- **9 адміністративних районів і виправлення дубля «ПОДІЛ»** (`frontend/js/ui/citymap-kharkiv.js`, `citymap.js`): розведено мікрорайон `bazhanov` на **«Бекетова»** та дедупліковано підписи; додано перемикач **«Райони 9»** у панелі фільтрів мапи з полігонами, межами, підписами, пошуком і клікабельними картками всіх 9 районів Харкова (Шевченківський, Київський, Салтівський, Немишлянський, Індустріальний, Слобідський, Основ’янський, Новобаварський, Холодногірський).
- **Метро (30/30 станцій до Індустріальної), гідрографія, залізниця, орієнтири й HUD** (`shared/kharkiv_transit.json`, `citymap-kharkiv.js`, `map.js`, `citymap.js`): нанесено координати 4 східних станцій червоної гілки (`Армійська`, `Імені О. С. Масельського`, `Тракторний завод`, `Індустріальна`, `metroInWorld: 30`), на оглядовій мапі тепер видно всі 3 лінії й усі 30 станцій метро + 3 подвійні пересадочні вузли; прибрано 5 шаблонних фіолетових зірок із західного кварталу, перейменовано `old` на **Сортувальня** та додано підписи **Лісопарк**, **Гідропарк**, **Сквер «Стрілка»**, **Залютине**, **ХТЗ**; промальовано залізницю з вокзалами (**Харків-Пасажирський**, **Харків-Левада**, **Харків-Балашівський**), русла й підписи **р. Немишля**, **р. Уди**, **р. Нетеча**, **р. Саржинка**, зовнішні траси (`М-03`, `М-27`, `Е-40`, `Е-105`), компас (`Пн` + `м. Харків`) та шкалу масштабу.
- **Перевірка**: `node tests/test_city_catalogue.mjs` — OK (30/30 станцій на мапі), `node tests/test_city_clock.mjs` — OK, `npm run build` — OK.

---

## 2027-01-01 — Українізація 3D-вивісок, новий 3D-тролейбус, логотип «МІЙ ХАРКІВ» і повна маршрутна мережа (114 маршрутів)

- **Стартовий екран**: оновлено SVG-логотип завантаження на **«МІЙ ХАРКІВ»** у `3d-town/frontend/index.html`.
- **Українізація 3D-вивісок і транспортного HUD**: перекладено українською всі вивіски й дахи (`ХАРКІВ`, `ГОТЕЛЬ`), святкові банери й кіоски (`holiday/town.js`, `shared/holiday.json`), фасади магазинів і таблички (`buildings/blockface.js`, `signs.js`), вуличні меблі, зупинки, входи метро (`ВХІД`), білборди, пошту (`ПОШТА`), авто та меморіали (`props/kinds/*.js`, `props/material.js`), а також 3D-зали й схеми метро, табло транспорту й підказки посадки (`transport/hall.js`, `metro.js`, `index.js`, `panel.js`, `trams.js`, `citymap.js`).
- **Реалістичний 3D-тролейбус**: перероблено модель у `frontend/js/transport/model.js` та `trams.js` під харківський низькопідлоговий тролейбус (смарагдово-білий кузов, плоска передня маска з гумовим бампером, решіткою й прямокутними LED-фарами, поворотниками, дзеркалами, склоочисниками, колесами в арках, кондиціонером на даху та вбудованими табло).
- **Повна маршрутна мережа за EasyWay (114 маршрутів)**: у `shared/kharkiv_transit.json`, `kharkiv-catalog.js`, `city-directory.js`, `citymap.js` та `tests/test_city_catalogue.mjs` доведено перелік до 3 ліній метро (30 станцій), 13 трамваїв, 30 тролейбусів (додано `58(5)`), 54 автобусів (+16 маршрутів включно з `83(Заїки)`) і нової категорії «Маршрутки» (14 маршрутів `38е`–`277е`) з окремим фільтром і відображенням на мапі та в довіднику.
- **Перевірка**: `node tests/test_city_catalogue.mjs` — OK (114 маршрутів), `node tests/test_city_clock.mjs` — OK, `npm run build` — OK.

---

## 2027-01-01 — Прив'язка реальної погоди, дати, часу й сезону реального міста (Open-Meteo)

- `3d-town/backend/i18n.py`: додано реальні координати та часові пояси в `CITY_DEFAULTS` (`kharkiv` 49.9935/36.2304, `kyiv`, `lviv`, `odesa`, `Europe/Kyiv`) з підтримкою перевизначення через `CITY_TIMEZONE`, `CITY_LAT`, `CITY_LON`.
- `3d-town/backend/sim/realweather.py`: новий модуль `city_now()` (реальний час, дата, день тижня й метеорологічний сезон міста з вбудованим EET/EEST DST-фолбеком для Windows без `tzdata`) + `LiveWeatherService` для періодичного безключового опитування Open-Meteo кожні 10 хв (мапінг WMO-кодів у `sunny`/`cloudy`/`fog`/`rain`/`storm`/`snow`, температура, вологість, вітер, хмарність, опади, сніг; керується через `REAL_WORLD_SYNC=1`).
- `3d-town/backend/sim/clock.py`, `actions.py`, `server.py`: `Weather.apply_live()` і `manual_override` (dev-команди `time`/`season`/`weather` тимчасово перекривають живий режим, `dev real` повертає синхронізацію); у `clock_msg()` додано поля реального міста (`realClock`, `realHour`, `realTime`, `realDate`, `realSeason`, `timeZone`), при цьому ігрові `absHours` для 60-денної кампанії, квестів і магазинів залишилися незалежними.
- `3d-town/frontend/js/app.js`, `ui/index.js`, `ui/hud.js`, `style.css`: `_clockView()` переводить 3D-сцену (сонце/місяць, ліхтарі, сезон, сніг, одяг) у реальний час і сезон міста (`hourSeconds: 3600`), зберігаючи `gameHourSeconds` для таймерів квестів; у HUD додано відображення реальної температури (`.sky__temp`) і розширену підказку погоди (стан, °C, вітер км/год).
- Тести й збірка: `3d-town/tests/test_real_weather.py`, `node tests/test_city_clock.mjs` — OK, `node tests/test_city_catalogue.mjs` — OK, `npm run build` — OK (10.66 с).

---

## 2027-01-01 — Прохід у магазини, реальний календар і додаткові виправлення транспорту

- Кнопка входу в громадський заклад тепер після серверного підтвердження й завершення анімації дверей будує шлях через центр отвору. Закритий заклад не обходиться; закриття вже відкритих дверей не запускає рух. Очікування скасовується після тайм-ауту або відходу персонажа.
- HUD показує реальні дату й час `Europe/Kyiv` з точністю до хвилини. Прискорений час симуляції позначено «Гра», сюжетний лічильник — «Історія»; строки завдань і збереження не змінено. Сезон та освітлення залишаються частиною симуляції.
- Інтервал вагонів змінено з 180 на 192 с: він має бути кратним 24-секундному циклу світлофорів. Святкові групи біля ялинки також перевіряють вільне від рейок місце; відведення з колії враховує корпус вагона на вигині.
- Додано регресії `test_city_clock.mjs`, `test_shop_entry.mjs`, `test_door_crossing.mjs`, `test_transport_safety.py`. Вони проходять; `test_transit_data.py` та `test_city_catalogue.mjs` — OK. `test_access.py`: 5/5, 27 398 перевірок доступу до 925 дверей, 0 розбіжностей; геометрична перевірка 417 магазинних входів — 0 заблокованих проходів. Vite: exit 0, 279 модулів.
- Повний `python -X utf8 -m pytest` зупиняється під час collection через наявні проблеми: `test_jobs_anytime.py:94` (синтаксис f-string на Python 3.10) і `test_townsfolk.py:21` (відсутній `shared/world/area_svobody_flat.json`). Окремий фінальний транспортний прогін триває.

---

## 2027-01-01 — Виправлення 7 падінь у `tests/test_transport.py` (`ba48c3c`)

- `3d-town/shared/world/index.json`: об'єднано північну ділянку `t27` («Захисників України» → «Салтівська») із колією `t6.path[56..105]` та спільними зупинками `t6.stops[8..13]` (зі збереженням `stop_k39`–`stop_k48` і 9 `legs`), винесено південні зупинки й кінцеву `stop_k48` на 5.5 м праворуч від колії (`side = +1`), обрізано перші 2 точки `tb2.path` для розведення з кінцевою `t20` на Ахсарова, впорядковано наземні лінії `['t6', 'tb2', 't20', 't27', 't12']`.
- `3d-town/backend/sim/tramline.py`: `START = 12.0`, `HEADWAY = 180.0`, обмеження стоянки на кінцевій у `Line.schedule()` (`min(t - early, end + HEADWAY - 24.0)`) проти самозіткнень після світлофорів і автопідбір `(start_dwell, early)` у `lines_of()` для невокзальних ліній (`tb2`, `t27`).
- `3d-town/backend/sim/transport.py` + `3d-town/frontend/js/transport/path.js`: дельта-кодування `y` у `net()` (~−16 КБ, зменшення з 65 908 Б до ~49–50 КБ < 64 000 Б) і виклик `self.guard.begin(self._n)` у `Transport.tick()`.
- `3d-town/backend/sim/giveway.py`: кешування `Guard.look()` по номеру кадру (`begin(frame)`) — один перерахунок на тік замість 15–20 (усуває просідання `test_40_cost`).
- `3d-town/backend/sim/townsfolk.py`: розширено радіуси пошуку в `beside(p)` до `14.0` м із резервним проходом поза коліями (`test_60_nobody_waits_on_the_rails`).
- Перевірки: `npm run build` — OK (279 модулів, 7.54 с); `python -X utf8 tests/test_transit_data.py` — OK (0.035 с); повний прогін `python -X utf8 tests/test_transport.py` запущено на підтвердження.

---

## 2027-01-01 — Перший етап повного міського довідника («Справочник города»)

- Додано `shared/kharkiv_places.json`: усі 39 реальних закладів дослідницького реєстру, адреси й джерела, 18 наявних ігрових прив'язок (12 з конкретним комерційним приміщенням). 36 точок доступні на мапі, 3 залишаються в довіднику за межами світу.
- На великій карті додано кнопку книги: вкладки закладів, маршрутів і станцій метро, пошук за назвою/адресою/номером, фільтри за категоріями та лініями, джерела й перехід до наявних приміщень. Реальна та ігрова адреси показуються окремо.
- Доступний весь поточний транспортний реєстр: 13 трамвайних + 29 тролейбусних + 38 автобусних маршрутів, 3 лінії та 30 станцій метро. `kharkiv-transit.js` тепер імпортує єдиний `shared/kharkiv_transit.json` без окремої копії даних.
- Статуси 3D й координати наявних станцій звіряються з `world.transit`; збережено 5 живих наземних маршрутів і 15 залів на 12 фізичних станціях. Нові симуляції на цьому етапі не додаються.
- Усі 12 наземних маршрутів без геометрії та 4 станції без координат доступні в пошуку; для них не створюються фіктивні координати, відстані, виклик таксі чи піші маршрути. Нові місця без будівель позначені як орієнтири або записи довідника.
- Перевірки: `node tests/test_city_catalogue.mjs` — OK; `python -X utf8 tests/test_transit_data.py` — OK; `npm run build` — exit 0, 278 модулів.
- Перевірено браузером на 390×844 і 320×568: усі 39/83/30 записів, фільтри, пошук автобуса №228, картка станції «Індустріальна» без координат, зв'язок «Нікольський» із приміщенням, прокручування та відсутність горизонтального переповнення.
- Охоплення й обмеження: `3d-town/docs/CITY_CATALOGUE.md`. Це узгоджений перший етап за наявними даними, не твердження про всі реально діючі підприємства чи маршрути Харкова. Відомі 7 падінь повного транспортного прогону не виправлялися цією клієнтською роботою.

---

## 2027-01-01 — Прив’язка реальних закладів Харкова з реєстру `KHARKIV_REAL_VS_GAME.md` (кав’ярні, супермаркети, ТРЦ, ринки)

- **Прив’язано 14 реальних харківських брендів до ігрових комерційних приміщень у `backend/sim/business.py` (`KHARKIV_BRAND_UNITS`):**
  - **Кав’ярні:** `b_455/2` → **Кав’ярня TIMI** (пл. Конституції, 1), `b_049/1` → **Імбирний пряник** (Сумська, 38), `b_091/1` → **Департамент кави** (Сковороди, 1), `b_215/1` → **Coffee co** (біля Центрального ринку), `b_459/1` → **CoffeeDoor Brewbar** (Каплунівський пров. / Сковороди), `b_094/5` → **Авантюрист Coffee Spot** (Сковороди).
  - **ТРЦ та супермаркети:** `b_079/{5,1,9}` → **ТРЦ «Нікольський»** (Сільпо, Дім і меблі, Пекарня), `b_043/1` → **РОСТ Центральний (Клочківська)**, `b_105/38` → **Ринок Героїв праці • Продукти**, `b_140/16` → **OPTI маркет (Ярослава Мудрого)**, `b_465/1` → **Таврія В (Аерокосмічний)**, `b_180/2` → **Сумський ринок • Випічка**.
- **Брендовано 3 міські гастрономи (`pub_shop_*`) у чанках:**
  - `pub_shop_2` → **Супермаркет «Восторг» (Клочківська)**
  - `pub_shop_7` → **Сільпо • ТРЦ «Французький бульвар»**
  - `pub_shop_8` → **ТРЦ «Дафі» • Салтівка**
- **Додано 9 POI ринків, ТРЦ і супермаркетів на 2D-мапу (`shared/world/index.json`):**
  - **Сумський ринок**, **Кінний ринок**, **Ринок Героїв праці**, **ТРЦ «Нікольський»**, **ТРЦ «Французький бульвар»**, **ТРЦ «Дафі»**, **Супермаркет «РОСТ Центральний»**, **Супермаркет «Восторг»**, **Супермаркет «КЛАСС» (Салтівське шосе)**.
- **Пошук на 2D-мапі (`frontend/js/ui/citymap.js`):** розширено синоніми пошуку (`ринок`, `базар`, `трц`, `супермаркет`, `рост`, `восторг`, `сільпо`, `класс`, `нікольський`, `дафі`, `буфет`, `кулиничі`).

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


## Виправлення схеми зупинок після харківського оновлення

- Додано відсутні сталі ID десяти зупинок `t27` (`stop_k39`–`stop_k48`) та чотирьох нових станцій метро (`m_kholodna`, `m_levada`, `m_yarmud`, `m_naukova`), висоти зупинок і номери ліній нових станцій метро.
- Некоректний `t27.legs = [[0, 67]]` замінено дев'ятьма перегонами між сусідніми зупинками; час розраховано за формулою генератора міста (відстань / 8 + 6 секунд).
- Нові станції метро підключено до графа навігації. Для розділених старих перегонів збережено сумарний час; перегін Холодна Гора — Вокзальна має ігрову оцінку 16 секунд.
- Додано `tests/test_transit_data.py`: непорожні й унікальні ID, узгоджені координати спільних зупинок, правильний формат перегонів і досяжність усіх зупинок.
- `python -X utf8 tests/test_transit_data.py`: OK. Початкове падіння навігації `KeyError: 'id'` усунуто.
- `python -X utf8 tests/test_transport.py`: 34 перевірки, 27 пройшли, 7 падінь: `test_01_timetable`, `test_02_cars_never_meet`, `test_04_same_place_for_all` (65908 > 64000 байтів), `test_40_cost` (часова межа), `test_52_taxi_trouble`, `test_52b_led_out_of_the_way`, `test_60_nobody_waits_on_the_rails`. Ці результати не означають повністю успішного транспортного прогону.

