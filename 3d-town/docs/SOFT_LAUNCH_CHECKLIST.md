# Чек-лист Soft Launch — «Мій Харків» (30–50 живых игроков)

Практический runbook для вывода ветки `lunesko/soft-launch` (или объединённого `main`) на VPS с HTTPS, подключения `@myKharkiv_bot`, проверки на реальных телефонах и запуска тестовой оплаты Telegram Stars.

> **Важно:** никогда не коммитьте `.env`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` или `MAYOR_TG_ID` в git.

---

## 1. VPS и HTTPS (см. также `DEPLOY.md`)

1. Собрать фронтенд (на CI или сервере — если отдаём Vite `dist/`):
   ```bash
   cd /opt/game-tg/3d-town/frontend
   npm ci && npm run build
   ```
   *(Если `frontend/dist/index.html` присутствует, `backend/server.py` автоматически отдаёт Vite-бандл и `/bundle/` с `immutable` кэшем.)*
2. Настроить `/opt/3d-town/.env` (`chmod 600`):
   ```env
   DEV_MODE=0
   HOST=127.0.0.1
   PORT=8080
   TOWN_WORLD=city
   TOWN_DB_PATH=/var/lib/3d-town/town.db
   BACKUP_DIR=/var/backups/3d-town
   CITY_ID=kharkiv
   TELEGRAM_BOT_TOKEN=<токен от @BotFather>
   TELEGRAM_BOT_USERNAME=myKharkiv_bot
   TELEGRAM_APP_SHORT_NAME=<short_name>
   TELEGRAM_WEBHOOK_SECRET=<случайная строка 32+ символа>
   MAYOR_TG_ID=<числовой Telegram ID владельца>
   STARS_ENABLED=0
   ```
3. Запустить сервис и проверить health-эндпоинт:
   ```bash
   sudo systemctl daemon-reload && sudo systemctl enable --now 3d-town
   journalctl -u 3d-town -n 50        # дождаться "World ready", без Traceback и "NO GOVERNOR"
   curl -s http://127.0.0.1:8080/api/health
   # Ожидаем: {"status":"ok","devMode":false,...}
   ```
4. Проверить HTTPS через Nginx + Certbot (`https://<ДОМЕН>/api/health`), что `/studio` **НЕ** доступен (404 при `DEV_MODE=0`), а `/bundle/` отдаётся с `Cache-Control: public, max-age=31536000, immutable`.

---

## 2. Настройка `@myKharkiv_bot` и вебхука

1. В `@BotFather`: указать WebApp URL `https://<ДОМЕН>/` и проверить Menu Button.
2. Зарегистрировать webhook с `secret_token` (подставьте значения на сервере, не в чате!):
   ```bash
   curl -X POST "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/setWebhook" \
     -d "url=https://<ДОМЕН>/api/telegram/webhook" \
     -d "secret_token=${TELEGRAM_WEBHOOK_SECRET}" \
     -d 'allowed_updates=["message","pre_checkout_query"]'
   ```
3. Отправить `/start` боту `@myKharkiv_bot` → должна прийти кнопка открытия Mini App.
4. Зайти **первым** со своего аккаунта (`MAYOR_TG_ID`), создать персонажа, проверить титул «Губернатор» и доску объявлений.
5. Зайти со **второго** аккаунта Telegram → прав губернатора быть не должно; в обычном браузере без Telegram вход должен быть закрыт.

---

## 3. Полевой тест на реальных телефонах (обязательно перед рекламой)

### iPhone (Telegram iOS / WKWebView)
- [ ] Холодный старт на 4G (очистить кэш WebView) → цель **< 5 секунд** до первого шага.
- [ ] Автовыбор пресета `low`, `cap <= 1.15`, HDR post-processing отключён.
- [ ] Проверить в логе/инспекторе, что `window.app.stream.stats().workerHits > 0` (чанки грузятся в Web Worker).
- [ ] Проехать на трамвае и спуститься в 2–3 станции метро → нет OOM-краша / белых текстур.
- [ ] Свернуть Telegram на 30 сек → вернуться: нет `webglcontextlost` и зависшего экрана.
- [ ] Проверить `safeAreaInset` (вырез / Dynamic Island / нижний home-bar) и кнопку Back.

### Средний Android (Telegram Android)
- [ ] Холодный старт на 4G, плавность камеры и джойстика, отсутствие нагрева/вылетов за 15 минут.
- [ ] Работают двери магазинов, полки покупок, душ/туалет в квартире и чат с 2-м игроком.

---

## 4. Живой тест Telegram Stars (1 Star)

1. Включить `STARS_ENABLED=1` в `/opt/3d-town/.env` и перезапустить `3d-town`.
2. Проверить каталог: `GET https://<ДОМЕН>/api/stars/catalog`.
3. Нажать покупку тестовой позиции (1 Star) внутри Telegram:
   - [ ] открывается нативное окно `openInvoice`;
   - [ ] сервер отвечает `ok: true` на `pre_checkout_query`;
   - [ ] после `successful_payment` предмет появляется у игрока в инвентаре / доме;
   - [ ] повторный вызов / дубль `op`-ключа не выдаёт предмет дважды.
4. Проверить реферальную ссылку `https://t.me/myKharkiv_bot?startapp=inv_<no>`: новый игрок получает бонус и поселяется рядом.

---

## 5. Плавный запуск на 30–50 игроков

- [ ] Открыть доступ первой волне (30–50 человек из локальных харьковских чатов).
- [ ] Мониторить `/api/health` и `journalctl -u 3d-town` в первые 48 часов:
  - средний тик `< 15 мс`, нет спайков > 100 мс;
  - RAM процесса стабильна (нет линейной утечки);
  - бэкапы SQLite появляются в `BACKUP_DIR` (`python backend/backup.py now`).
- [ ] Собрать обратную связь и метрики D1 / D7 Retention перед масштабированием на 100+ CCU и второй город («Мій дім Україна»).
