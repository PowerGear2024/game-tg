# Запуск «Мой Харьков» на сервере

Для того, кто разворачивает игру (человек или ИИ-помощник). Разворачивать **ветку `main`**, папку `3d-town/`. `npm`, `Vite` и сборка не нужны: сервер сам отдаёт игру.

## Что обязательно

1. **Губернатор.** Владелец игры управляет городом через свой Telegram ID. Числа нет в репозитории, он публичный. Владелец сам вписывает его на сервере: `MAYOR_TG_ID=число` в `/opt/3d-town/.env`. Без этого в городе **нет губернатора**: некому разрешать стройку, менять налоги и писать на доске. Тогда при запуске в журнале будет строка `THE TOWN HAS NO GOVERNOR`.
2. **Токен бота.** `TELEGRAM_BOT_TOKEN` владелец тоже вписывает сам на сервере. Токен и ID не присылать в чат, не писать в код и не отправлять в git.
3. **`DEV_MODE=0`.** При `DEV_MODE=1` войти можно без Telegram, в том числе губернатором, и работают команды разработчика.
4. **HTTPS.** Без него Telegram не откроет игру.
5. **База игроков.** Файл из `TOWN_DB_PATH` хранить вне папки с кодом и не удалять при обновлении: в нём персонажи, монеты и квартиры. Тестовую базу с компьютера владельца не переносить.

## Шаги (Ubuntu / Debian)

Проверено на Python 3.15; берите 3.12 или новее. Серверу нужно около 2 ГБ памяти. Зависимость одна: `aiohttp`.

```bash
sudo useradd --system --home /opt/3d-town --shell /usr/sbin/nologin town
sudo git clone https://github.com/PowerGear2024/game-tg /opt/game-tg
sudo ln -s /opt/game-tg/3d-town /opt/3d-town
sudo mkdir -p /var/lib/3d-town /var/backups/3d-town
sudo python3 -m venv /opt/town-venv
sudo /opt/town-venv/bin/pip install -r /opt/3d-town/backend/requirements.txt
sudo cp /opt/3d-town/.env.example /opt/3d-town/.env
sudo chmod 600 /opt/3d-town/.env
sudo chown -R town: /opt/game-tg /var/lib/3d-town /var/backups/3d-town
```

В `.env` заполнить `TELEGRAM_BOT_TOKEN`, `MAYOR_TG_ID`, `TELEGRAM_BOT_USERNAME`, `TELEGRAM_APP_SHORT_NAME`, оставить `DEV_MODE=0`, `TOWN_WORLD=city` и поставить `TOWN_DB_PATH=/var/lib/3d-town/town.db`.

`/etc/systemd/system/3d-town.service`:

```ini
[Unit]
Description=Moy Kharkov
After=network-online.target

[Service]
User=town
WorkingDirectory=/opt/3d-town
EnvironmentFile=/opt/3d-town/.env
ExecStart=/opt/town-venv/bin/python backend/server.py
Restart=always
RestartSec=3
TimeoutStopSec=30
LimitNOFILE=8192

[Install]
WantedBy=multi-user.target
```

Сервер сам `.env` не читает, его передаёт строка `EnvironmentFile`.

```bash
sudo systemctl daemon-reload && sudo systemctl enable --now 3d-town
```

Nginx и сертификат: `nginx/3d-town.conf`, в нём заменить `your-domain.example` (см. README). Затем в @BotFather указать адрес `https://домен` для Mini App.

## Проверка

```bash
journalctl -u 3d-town -n 50        # есть «World ready», нет «NO GOVERNOR» и Traceback; первый запуск до 2 минут
curl -s http://127.0.0.1:8080/api/health   # "status": "ok", "devMode": false
```

Потом владелец открывает игру из бота **первым**, создаёт персонажа и проверяет, что у него титул «Губернатор» и открывается доска объявлений. Второй человек заходит со своего Telegram: у него этих прав быть не должно. Открытая в обычном браузере игра пускать внутрь не должна.

## Обновление

```bash
cd /opt/game-tg && sudo -u town git pull --ff-only && sudo systemctl restart 3d-town
```

Копии базы сервер делает сам раз в час и раз в день в `BACKUP_DIR`. Перед большим обновлением: `python backend/backup.py now` с теми же переменными окружения.

## Чего пока никто не проверял

Вход через настоящего бота, приглашения друзей и игру на настоящем телефоне. Оплата Telegram Stars выключена (`STARS_ENABLED=0`), включать её только после проверки.
