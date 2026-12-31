# Состояние на 31.12.2026 (пауза: лимит, сброс в 20:10)
Готово: TOWN, HOUSES (60/60), FURN, ENV, CREATURES, NATURE; почти: UI, PROPS, TERRAIN (доработки ниже).
На паузе, продолжить через SendMessage (контекст сохранён):
- NAV a0aab8965bfe65177 · SIM a54dbef90dc39777b · QUEST acc72301eeea4d997 (сначала packs-loader + docs/SCENARIOS.md) · SERVER a63f8c865f139c61b · CORE af288622186109656
- CHAR a71b024f2ec8784f2 (эмоции, образ мэра) · BUILD ab442577a5364d42a · TERRAIN a1fe592965c4fbd72 (облегчить шейдер земли) · PROPS a712becc97a27b6df (hidden, память, атлас табличек)
- UI a20b5c6aec7633e19 (плитки мэра, 60 дней) · HOLIDAY acf031b26d0b2ce65 · MAYOR a25fd7faaaf0cb1e3 · LIFE a7bb787a1777cb055 (60 дней)
- SCEN_A a26a7d85af6011071 · SCEN_B af0b76e3cb50c7b48 · SCEN_C a027f0b9efcb6f47a · SCEN_D a4007285619d563d7 · JOBS aa04541dc46f311a0
Порядок после сброса, чтобы не съесть лимит разом: 1) QUEST, SERVER, SIM, NAV, CORE, MAYOR, HOLIDAY 2) CHAR, BUILD, TERRAIN, PROPS, UI, LIFE 3) JOBS и SCEN_* после docs/SCENARIOS.md. Затем сборка, удаление старых файлов v2, 8 тестов, 19 критериев, скорость.
Новое: CONTRACT §13 — реалистичные ходьба, бег, прыжок, руки (CHAR анимация и IK; NAV прыжок в физике Python+JS; CORE кнопка и ввод; SERVER проверка; SIM; UI кнопка прыжка). Передать им при возобновлении, раньше сценариев.
Правила: docs/CONTRACT.md (§11, §11.1, §12, §13).
