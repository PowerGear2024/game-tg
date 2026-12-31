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
Правила: docs/CONTRACT.md (§11–§22).
