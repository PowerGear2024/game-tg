# Состояние на 31.12.2026 (пауза: лимит, сброс в 20:10)
Готово: TOWN, HOUSES (60/60), FURN, ENV, CREATURES, NATURE; почти: UI, PROPS, TERRAIN (доработки ниже).
На паузе, продолжить через SendMessage (контекст сохранён):
- NAV a0aab8965bfe65177 · SIM a54dbef90dc39777b · QUEST acc72301eeea4d997 (сначала packs-loader + docs/SCENARIOS.md) · SERVER a63f8c865f139c61b · CORE af288622186109656
- CHAR a71b024f2ec8784f2 (эмоции, образ мэра) · BUILD ab442577a5364d42a · TERRAIN a1fe592965c4fbd72 (облегчить шейдер земли) · PROPS a712becc97a27b6df (hidden, память, атлас табличек)
- UI a20b5c6aec7633e19 (плитки мэра, 60 дней) · HOLIDAY acf031b26d0b2ce65 · MAYOR a25fd7faaaf0cb1e3 · LIFE a7bb787a1777cb055 (60 дней)
- SCEN_A a26a7d85af6011071 · SCEN_B af0b76e3cb50c7b48 · SCEN_C a027f0b9efcb6f47a · SCEN_D a4007285619d563d7 · JOBS aa04541dc46f311a0
Порядок после сброса, чтобы не съесть лимит разом: 1) QUEST, SERVER, SIM, NAV, CORE, MAYOR, HOLIDAY 2) CHAR, BUILD, TERRAIN, PROPS, UI, LIFE 3) JOBS и SCEN_* после docs/SCENARIOS.md. Затем сборка, удаление старых файлов v2, 8 тестов, 19 критериев, скорость.
Новое: CONTRACT §13 — реалистичные ходьба, бег, прыжок, руки (CHAR анимация и IK; NAV прыжок в физике Python+JS; CORE кнопка и ввод; SERVER проверка; SIM; UI кнопка прыжка). Передать им при возобновлении, раньше сценариев.
Новое: CONTRACT §14 — адаптация под любые экраны Telegram (UI, CORE; баг docs/bugs/hud-overlap-835.png чинить первым) и новый субагент OPT (оптимизация, фризы): создать через Agent при возобновлении, сначала замеры и инструменты, правки чужих модулей после их завершения.
Код: github.com/PowerGear2024/game-tg (публичный, main); друг lunesko — соавтор, перед push делать fetch.
Новое: CONTRACT §15 — свой номер ID у каждого игрока, Telegram ID не покидает сервер (SERVER первым, затем MAYOR, LIFE, UI, CORE).
Новое: CONTRACT §16 — защита от взлома и накрутки монет; новый субагент SEC (создать при возобновлении, атаки только на локальный сервер), после QUEST/SERVER.
Новое: CONTRACT §17 — первый вход: ник и создание персонажа (SERVER, UI, CORE, CHAR, LIFE).
Новое: CONTRACT §18 — полное сохранение в базе сервера, резервные копии, тест с внезапным выключением (SERVER, все модули с to_state).
Новое: CONTRACT §19 — город на 500+ игроков в стиле Харькова, квартиры и участки, стройка и ремонт игроками. Порядок: основа под большой мир → сборка текущего квартала (первая играбельная версия) → центр Харькова → стройка/ремонт → районы → нагрузка 500 ботов. Новые субагенты CITY, LANDMARK, BUILDER, SCALE.
Новое: CONTRACT §20 — рынок жилья за монеты (estate.py, LIFE, UI, PROPS), после квартир из §19.
Новое: CONTRACT §21 — экономика города, магазины, службы, налоги, бюджет, подтверждение покупок губернатором; см. §22: всё ведёт ECON.
Новое: CONTRACT §22 — квартира и 1000 монет новичку, дом от 5000; новый субагент ECON владеет всей экономикой: создать в первой волне вместе с QUEST, чтобы JOBS и SCEN брали цены из shared/economy.json.
СРОЧНО для CHAR (первая волна): CONTRACT §13.1 — кривые руки, разрыв в локте, руки в голове; кадры docs/bugs/arm-*.png.
Новое: CONTRACT §20.1 — в свободные дома можно зайти и смотреть, пользоваться нельзя (SERVER, ECON, UI).
20:13 запущена волна 1: CHAR, UI, SERVER, NAV, CORE, QUEST, SIM, ECON (a600b89efd3a42cd3). Дальше волна 2: HOLIDAY, MAYOR, BUILD, LIFE, PROPS, TERRAIN; волна 3: JOBS, SCEN_A..D, SEC, OPT; затем SCALE, CITY, LANDMARK, BUILDER.
20:24 CORE готов; запущены ещё JOBS, NATURE (зимние клумбы), LIFE, HOLIDAY, MAYOR, OPT (новый), TERRAIN. Осталось запустить: PROPS, BUILD, SCEN_A..D (после docs/SCENARIOS.md), SEC, затем SCALE, CITY, LANDMARK, BUILDER.
Новое: SPLASH — новая кинематографичная заставка из настоящей 3D-графики (старую пользователь забраковал).
Новое: CONTRACT §19.1 — карта ~1400×1100 м, субагент CITY (план и генератор), затем SCALE (подгрузка кусками), LANDMARK.
20:40 готовы: CHAR (доделывает усы, LOD), ECON (доделывает траты), QUEST, NATURE; запущены SCEN_A..D, BUILD, PROPS. Осталось: SEC, SCALE, LANDMARK, BUILDER.
20:48 готовы: LIFE, PROPS. CORE (af288622186109656) возобновлён: подключает модули в app.js. План Харькова v3 показан пользователю (черновик). Образ губернатора: «на твоё усмотрение, чтобы дорого смотрелось».
20:55 NAV: прыжок, set_building, области готовы; делает навигацию большого города.
20:57 JOBS: 30 из 33 работ готовы (careers.py), доделывает опыт, защиту, 3 работы.
21:03 Название игры: «Мой Харьков» (§23). Черновики заставки показаны, направление принято («продолжай»).
21:12 MAYOR готов (17 тестов), теперь он же BUILDER: проект дома, ремонт, мебель. Осталось создать: SEC, SCALE, LANDMARK.
21:20 UI (вход, HUD, 1562 проверки), BUILD, JOBS (все 33, защита) готовы. UI делает рынок жилья, друзей, страницы сюжета. Осталось создать: SEC, SCALE, LANDMARK.
21:30 залито на GitHub. Живая игра: 8–9 к/с на занятом ПК, главная проблема производительность (OPT).
21:35 TERRAIN: земля вдвое легче; делает куски большого города (площадь Свободы, Сумская).
21:40 SCEN_B готов: 180 сценариев, все пройдены ботом; план Харькова plan.png принят, ждём docs/CITY.md → запустить LANDMARK.
21:45 HOLIDAY готов (18 тестов). ДО 22:30 стабильная версия, к 23:15 сервер для встречи полуночи (порт 8090). LANDMARK запущен (acf3189a28fd46d11), SCEN_A готов (148).
21:50 SCEN_C готов (143 из 143). Напоминание 22:33: проверка, GitHub, перезапуск 8090.
22:00 пользователь: «ничего страшного что не успеем, главное качество» — срок к полуночи снят. ECON готов; товары продаются только после goods.enable (BUILDER, CHAR, SIM).
22:05 LIFE: сюжет переписан под Харьков (60/60 тестов); делает права на квартиры.
22:20 660 сценариев написаны (экзамен у QUEST); docs/CITY.md + shared/world/ готовы, CITY делает area_svobody.json.
21:52 ПРАВИЛО ПОЛЬЗОВАТЕЛЯ: работать без остановки до конца игры; на 98 % лимита пауза, после обновления (01:10) продолжать. Лимит виден через get_usage. Напоминание 01:14.
Работают: CORE af288622186109656, SERVER a63f8c865f139c61b, UI a20b5c6aec7633e19, SIM a54dbef90dc39777b, OPT aa3df46b300740155, NAV a0aab8965bfe65177, CITY a0c0afb49a75e9c23, LANDMARK acf3189a28fd46d11, TERRAIN a1fe592965c4fbd72, PROPS a712becc97a27b6df, BUILDER a25fd7faaaf0cb1e3, LIFE a7bb787a1777cb055, QUEST acc72301eeea4d997, ECON a600b89efd3a42cd3, SPLASH a4d6f47854534caca. Готовы: SCEN_A..D, JOBS, CHAR, BUILD, HOLIDAY, NATURE. Создать позже: SEC, SCALE.
Правила: docs/CONTRACT.md (§11–§22).

### После паузы: скорость, по владельцам (docs/PERF.md)
OPT готов: площадь 11 → 29–31 к/с (dpr 0.60), смена разрешения 235 → 2 мс. Не достигнуто: загрузка < 8 с (ПК 11,6; телефон 20–47), память телефона 440 МБ (цель 350).
NATURE ae7cac0f8278d5cf7: перекрытие листвы. TERRAIN: дальние LOD (243k). CREATURES ab124955471a36b4e: 3,3 мс js. CHAR a71b024f2ec8784f2: 5,5 мс js при сборке, meshkit ~50 МБ. BUILD ab442577a5364d42a / PROPS: 5 мс js. HOLIDAY acf031b26d0b2ce65: LOD ёлки (134k). Все текстуры через ctx.jobs, время брать из ctx.perf.slice. SERVER/CITY: разбить world.json (734 КБ gzip).
PROPS готов: kinds/city.js, следы trace(); CITY расставляет, CORE подключает _pickup.
CORE готов (21:52), заметки docs/PROGRESS_CORE.md. После паузы: CORE — довести смену до зарплаты, trace(), рывки на свободном ПК; TERRAIN — Ground.dispose падает (ground.js:167). 21:54 залито на GitHub 23599a0; сервер 8090 работает на новой версии для встречи полуночи.
UI на паузе, заметки docs/PROGRESS_UI.md: живые проверки покупки дома/вклада/друзей; CORE пробросить friends, friend_request, gift_ok, gift_in, home_invite; JOBS иконки scissors/projector/tram/ticket.
ECON готов: город 7614 квартир, 212 участков + 42 готовых свободных дома (= 254), 413 магазинов; цены по районам. После паузы: SERVER/CORE грузят shared/world (blocks, plots, districts из index.json, buildings/lots из кусков); CITY — пекарни, мастерские, мебельные, кино из 413; UI — biz постранично; PROPS — табличка с именем и готовые городские проекты.
QUEST готов: по отчёту экзамен 660/660, 886 исходов, 3 набора; моя перепроверка первый раз не успела.
22:12 приложение перезапускалось, все субагенты остановились. Возобновлены LANDMARK и CORE. После 01:14 возобновить: SERVER, SIM, NAV, LIFE, BUILDER, TERRAIN, CITY, SPLASH, PROPS (модели wood_bundle, sled).
22:15 экзамен перепроверен мной: 660/660, 886 исходов, 0 ошибок (--exam 6 1234: первое число = процессы, теперь не больше 12).
22:17 LANDMARK: площадь Свободы нарисована (docs/PROGRESS_LANDMARK.md), картинки показаны пользователю. Дальше: APP/CORE подключить Landmarks; CITY убрать своё внутри круга, взять layout(rec) и colliders(id); HOLIDAY место ёлки (512,-92); LANDMARK снег на живых изгородях, вывеска «Харьков», затем памятник Шевченко и сад.
Моё замечание: на снимке сверху в небе видны летающие камни/островки старой версии — убрать (ENV a5033886b2f626822 / TERRAIN).
22:22 CORE: друзья/подарки до экрана, trace(), смена баристы до зарплаты (179 монет); открыто: 70-140 мс при смене чёткости на low (с OPT), замок качества 23:58, передача заказа однажды зависла на 2 мин.
TERRAIN: островки убраны, Ground.dispose, бордюры видны; куски города не готовы (docs/PROGRESS_TERRAIN.md). Важно: physics.js не читает relief (NAV/CORE), CITY проверить embankments.
22:26 ПАУЗА на 96 %: субагенты не работают, проверка лимита отключена (после 01:14 поставить снова). GitHub 9bacc57. Живая игра 34–37 к/с на medium (1280x800). test_quests зелёный; полные test_server и test_sim идут в фоне, итог в scratchpad show/test_server.txt и show/test_sim.txt.
В 01:14 по порядку: SERVER (красные тесты, §16, загрузка shared/world), NAV+CORE (relief, большой город), CITY+TERRAIN+LANDMARK (площадь в игре), BUILDER (ремонт, мебель), SIM, LIFE, SPLASH, PROPS; затем SEC и SCALE.
22:26 тесты целиком: test_server 262/262 ЗЕЛЁНЫЙ. test_sim 69 ок, 4 красных для SIM a54dbef90dc39777b: «a resident jumps and lands» (0.00 m), «dinner guests come» (пришли 2 из 4), «garden_party begins», «nobody frozen 45 s» (alisa, play, house_18). Полный вывод: scratchpad show/test_sim.txt.
01:20 ПЛАН: один 5-часовой лимит ≈ 13 % недельного, недельный занят на 56 % (сброс 6 января 03:00) → около 3 окон. Волна 1: NAV, CITY, SERVER, CLIENT, BUILD, SIM (CONTRACT §24). Волна 2: BUILDER, LANDMARK, UI, затем SEC, SCALE. Новые агенты вместо старых с огромным контекстом, если есть PROGRESS_*.md.
01:25 работают: NAV a0aab8965bfe65177, CITY a0c0afb49a75e9c23 (старые), SERVER a0cfb4c73649d6695, CLIENT a45b2ebb357c260b0 (вместо CORE), BUILD a4c0ccc3da40a5243, SIM a19e50b85d74bea12 (новые). Порты 8370-8409. На паузе: TERRAIN, LANDMARK, BUILDER, LIFE, SPLASH, PROPS, UI.
Ночью в живой игре 00:30 падал тик в social.wish() после конца праздника (SIM чинит, SERVER ставит защиту на каждую подсистему).
