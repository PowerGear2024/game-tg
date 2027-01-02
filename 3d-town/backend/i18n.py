"""Multi-city shard identity and backend localization (uk / ru / en).

Legacy clients and automated tests omit `lang` and default to "ru" so existing
backend test assertions stay green. Browser/TMA clients default to "uk" and pass
their active language in /api/auth/session, /ws?lang=..., and {"type":"lang"}.
"""
from __future__ import annotations

import json
import os
import re
from typing import Any, Dict, List, Optional, Tuple

SUPPORTED_LANGS: Tuple[str, ...] = ("uk", "ru", "en")
DEFAULT_CLIENT_LANG = "uk"
DEFAULT_BACKEND_LANG = "ru"

CITY_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{1,31}$")
CITY_DEFAULTS: Dict[str, Dict[str, Any]] = {
    "kharkiv": {"uk": "Мій Харків", "ru": "Мой Харьков", "en": "My Kharkiv", "timeZone": "Europe/Kyiv", "lat": 49.9935, "lon": 36.2304},
    "kyiv": {"uk": "Мій Київ", "ru": "Мой Киев", "en": "My Kyiv", "timeZone": "Europe/Kyiv", "lat": 50.4501, "lon": 30.5234},
    "lviv": {"uk": "Мій Львів", "ru": "Мой Львов", "en": "My Lviv", "timeZone": "Europe/Kyiv", "lat": 49.8397, "lon": 24.0297},
    "odesa": {"uk": "Моя Одеса", "ru": "Моя Одесса", "en": "My Odesa", "timeZone": "Europe/Kyiv", "lat": 46.4825, "lon": 30.7233},
}


def normalize_lang(val: Any, default: str = DEFAULT_BACKEND_LANG) -> str:
    if not isinstance(val, str):
        return default
    code = val.strip().lower().replace("_", "-").split("-", 1)[0]
    return code if code in SUPPORTED_LANGS else default


def _env_float(name: str, default: float) -> float:
    raw = (os.environ.get(name) or "").strip()
    if not raw:
        return default
    try:
        return float(raw)
    except ValueError:
        return default


_SHARED_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "shared")


def _load_city_manifest(city_id: str) -> Optional[Dict[str, Any]]:
    path = os.path.join(_SHARED_DIR, "cities", city_id, "city.json")
    if not os.path.isfile(path):
        return None
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else None
    except (OSError, ValueError):
        return None


def get_city_config() -> Dict[str, Any]:
    raw = (os.environ.get("CITY_ID") or "kharkiv").strip().lower()
    if not CITY_ID_RE.match(raw):
        raise SystemExit(f"CITY_ID={raw!r}: must match ^[a-z0-9][a-z0-9_-]{{1,31}}$")
    base = CITY_DEFAULTS.get(raw)
    manifest = _load_city_manifest(raw)
    m_name = manifest.get("name") if manifest and isinstance(manifest.get("name"), dict) else {}
    m_coords = manifest.get("coords") if manifest and isinstance(manifest.get("coords"), dict) else {}
    fallback_title = raw.replace("_", " ").replace("-", " ").title()
    out: Dict[str, Any] = {
        "id": raw,
        "name": {
            "uk": (os.environ.get("CITY_NAME_UK") or m_name.get("uk") or (base["uk"] if base else fallback_title)).strip(),
            "ru": (os.environ.get("CITY_NAME_RU") or m_name.get("ru") or (base["ru"] if base else fallback_title)).strip(),
            "en": (os.environ.get("CITY_NAME_EN") or m_name.get("en") or (base["en"] if base else fallback_title)).strip(),
        },
        "timeZone": (os.environ.get("CITY_TIMEZONE") or (manifest.get("timeZone") if manifest else None) or (base["timeZone"] if base else "Europe/Kyiv")).strip(),
        "lat": _env_float("CITY_LAT", float(m_coords.get("lat") if m_coords.get("lat") is not None else (base["lat"] if base else 49.9935))),
        "lon": _env_float("CITY_LON", float(m_coords.get("lon") if m_coords.get("lon") is not None else (base["lon"] if base else 36.2304))),
    }
    if manifest:
        for k in ("spawn", "world", "assets"):
            if k in manifest:
                out[k] = manifest[k]
    return out


SYS_MSG: Dict[str, Dict[str, str]] = {
    # Auth / HTTP / Session
    "rate_limit": {
        "uk": "Забагато спроб, зачекайте хвилину",
        "ru": "Слишком много попыток, подождите минуту",
        "en": "Too many attempts, please wait a minute",
    },
    "telegram_only": {
        "uk": "Відкрийте гру через бота в Telegram",
        "ru": "Откройте игру через бота в Telegram",
        "en": "Open the game through the Telegram bot",
    },
    "banned": {
        "uk": "Доступ до міста закрито адміністрацією",
        "ru": "Доступ в городок закрыт администрацией",
        "en": "Access to the town is restricted by administration",
    },
    "ban_kick": {
        "uk": "Доступ до міста закрито адміністрацією",
        "ru": "Доступ в городок закрыт администрацией",
        "en": "Access to the town is restricted by administration",
    },
    "player_not_found": {
        "uk": "Мешканця з таким ID не знайдено",
        "ru": "Житель с таким ID не найден",
        "en": "Resident with this ID was not found",
    },
    "internal_error": {
        "uk": "Внутрішня помилка",
        "ru": "Внутренняя ошибка",
        "en": "Internal error",
    },
    "replaced": {
        "uk": "Гру відкрито в іншому вікні",
        "ru": "Игра открыта в другом окне",
        "en": "The game is open in another window",
    },
    "away": {
        "uk": "Ви відійшли. Персонаж спить удома. Натисніть, щоб повернутися",
        "ru": "Вы отошли. Персонаж спит дома. Нажмите, чтобы вернуться",
        "en": "You went away. Your character is sleeping at home. Tap to return",
    },
    # Nicknames & creation
    "nick_short": {
        "uk": "Занадто короткий нік: потрібно щонайменше {min} символи",
        "ru": "Слишком короткий ник: нужно хотя бы {min} символа",
        "en": "Nickname is too short: at least {min} characters required",
    },
    "nick_short_plain": {
        "uk": "Занадто короткий нік",
        "ru": "Слишком короткий ник",
        "en": "Nickname is too short",
    },
    "nick_long": {
        "uk": "Занадто довгий нік: не більше {max} символів",
        "ru": "Слишком длинный ник: не больше {max} символов",
        "en": "Nickname is too long: at most {max} characters allowed",
    },
    "nick_chars": {
        "uk": "Можна лише літери, цифри, пробіл, «_» та «-»",
        "ru": "Можно только буквы, цифры, пробел, «_» и «-»",
        "en": "Only letters, digits, space, '_' and '-' are allowed",
    },
    "nick_letter": {
        "uk": "У ніку має бути хоча б одна літера",
        "ru": "В нике должна быть хотя бы одна буква",
        "en": "Nickname must contain at least one letter",
    },
    "nick_reserved": {
        "uk": "Цей нік зайнято містом, оберіть інший",
        "ru": "Этот ник занят городом, выберите другой",
        "en": "This nickname is reserved by the town, choose another",
    },
    "nick_bad": {
        "uk": "Такий нік не підійде, придумайте інший",
        "ru": "Такой ник не подойдёт, придумайте другой",
        "en": "This nickname is not allowed, choose another",
    },
    "nick_taken": {
        "uk": "Цей нік уже зайнято",
        "ru": "Этот ник уже занят",
        "en": "This nickname is already taken",
    },
    "nick_first": {
        "uk": "Спочатку оберіть нік",
        "ru": "Сначала выберите ник",
        "en": "Choose a nickname first",
    },
    "default_neighbor": {
        "uk": "Сусід",
        "ru": "Сосед",
        "en": "Neighbor",
    },
    "citizen_prefix": {
        "uk": "Містянин",
        "ru": "Горожанин",
        "en": "Citizen",
    },
    # Rename
    "nick_current": {
        "uk": "Це ваш теперішній нік",
        "ru": "Это ваш нынешний ник",
        "en": "This is your current nickname",
    },
    "nick_cooldown": {
        "uk": "Нік можна змінювати раз на 30 днів. Залишилось: {days} дн.",
        "ru": "Ник можно менять раз в 30 дней. Осталось: {days} дн.",
        "en": "Nickname can be changed once every 30 days. Remaining: {days} d.",
    },
    "nick_price": {
        "uk": "Зміна ніка коштує {price} монет",
        "ru": "Смена ника стоит {price} монет",
        "en": "Changing nickname costs {price} coins",
    },
    "nick_changed": {
        "uk": "Тепер вас звуть {name}",
        "ru": "Теперь вас зовут {name}",
        "en": "Your name is now {name}",
    },
    # Campaign runtime
    "sleep_wait": {
        "uk": "Ви виспалися. Новий день сюжету відкриється через {mins} хв",
        "ru": "Вы выспались. Новый день сюжета откроется через {mins} мин",
        "en": "You are well rested. The next story day unlocks in {mins} min",
    },
    "diary_page_title": {
        "uk": "Сторінка щоденника {n} із {total}. {title}",
        "ru": "Страница дневника {n} из {total}. {title}",
        "en": "Diary page {n} of {total}. {title}",
    },
    "diary_complete": {
        "uk": "Щоденник Аріни зібрано цілком!",
        "ru": "Дневник Арины собран целиком!",
        "en": "Arina's diary is complete!",
    },
    "diary_next_hint": {
        "uk": "Далі сторінки немає. Але в каталозі є підказка. {hint}",
        "ru": "Дальше страницы нет. Но в каталоге есть подсказка. {hint}",
        "en": "There is no page yet. Check the catalog hint. {hint}",
    },
    "diary_page_read": {
        "uk": "Сторінка {n}, «{title}». {text}",
        "ru": "Страница {n}, «{title}». {text}",
        "en": "Page {n}, \"{title}\". {text}",
    },
    "diary_reread_opt": {
        "uk": "Перечитати щоденник Аріни",
        "ru": "Перечитать дневник Арины",
        "en": "Reread Arina's diary",
    },
    "diary_empty": {
        "uk": "Сторінок поки немає",
        "ru": "Страниц пока нет",
        "en": "No pages yet",
    },
    "give_opt": {
        "uk": "Віддати: {name}",
        "ru": "Отдать: {name}",
        "en": "Give: {name}",
    },
    "donate_opt": {
        "uk": "Внести {amount} монет",
        "ru": "Внести {amount} монет",
        "en": "Donate {amount} coins",
    },
    "already_done": {
        "uk": "Це вже зроблено",
        "ru": "Это уже сделано",
        "en": "Already done",
    },
    "already_decided": {
        "uk": "Це вже вирішено",
        "ru": "Это уже решено",
        "en": "Already decided",
    },
    "thanks_default": {
        "uk": "Дякую вам!",
        "ru": "Спасибо вам!",
        "en": "Thank you!",
    },
    "no_money": {
        "uk": "У вас із собою немає грошей",
        "ru": "У вас с собой нет денег",
        "en": "You have no money with you",
    },
    "no_item": {
        "uk": "Цієї речі у вас немає",
        "ru": "Этой вещи у вас нет",
        "en": "You do not have this item",
    },
    "week_goal_done": {
        "uk": "Місто впоралося: {text}",
        "ru": "Город справился: {text}",
        "en": "Town goal completed: {text}",
    },
    "task_done": {
        "uk": "Готово: {text}",
        "ru": "Готово: {text}",
        "en": "Done: {text}",
    },
    "main_task_done": {
        "uk": "Головну справу дня зроблено! Виспіться вдома, і почнеться новий день.",
        "ru": "Главное дело дня готово! Выспитесь дома, и начнётся новый день.",
        "en": "Main task done! Sleep at home to start the next day.",
    },
    "unlocked": {
        "uk": "Відкрито: {text}",
        "ru": "Открыто: {text}",
        "en": "Unlocked: {text}",
    },
    "day_started": {
        "uk": "День {day}. {title}",
        "ru": "День {day}. {title}",
        "en": "Day {day}. {title}",
    },
    "sleeping_morning": {
        "uk": "Ви спите, скоро ранок",
        "ru": "Вы спите, скоро утро",
        "en": "You are sleeping, morning soon",
    },
    "care_thirst": {
        "uk": "Спочатку попийте",
        "ru": "Сначала попейте",
        "en": "Have a drink first",
    },
    "care_hunger": {
        "uk": "Спочатку поїжте",
        "ru": "Сначала поешьте",
        "en": "Eat something first",
    },
    "home_fridge": {
        "uk": "Холодильник",
        "ru": "Холодильник",
        "en": "Fridge",
    },
    "home_stove": {
        "uk": "Плита",
        "ru": "Плита",
        "en": "Stove",
    },
    "home_tap": {
        "uk": "Кран",
        "ru": "Кран",
        "en": "Tap",
    },
    "home_chest": {
        "uk": "Скриня",
        "ru": "Сундук",
        "en": "Chest",
    },
    "home_bed": {
        "uk": "Ваше ліжко",
        "ru": "Ваша кровать",
        "en": "Your bed",
    },
    "home_house": {
        "uk": "Ваш дім",
        "ru": "Ваш дом",
        "en": "Your home",
    },
    # Telegram bot /start (private chat)
    "bot_start": {
        "uk": "Вітаємо у «{city}»! 🏙 Натисніть кнопку нижче, щоб відкрити 3D-місто прямо в Telegram.",
        "ru": "Добро пожаловать в «{city}»! 🏙 Нажмите кнопку ниже, чтобы открыть 3D-город прямо в Telegram.",
        "en": "Welcome to “{city}”! 🏙 Tap the button below to open the 3D city right in Telegram.",
    },
    "bot_start_btn": {
        "uk": "🏙 Відкрити «{city}»",
        "ru": "🏙 Открыть «{city}»",
        "en": "🏙 Open “{city}”",
    },
    "map_address": {
        "uk": "адреса на мапі",
        "ru": "адрес на карте",
        "en": "address on the map",
    },
}


def t_sys(key: str, lang: str = DEFAULT_BACKEND_LANG, **kw: Any) -> str:
    L = normalize_lang(lang, DEFAULT_BACKEND_LANG)
    entry = SYS_MSG.get(key)
    if not entry:
        return key
    text = entry.get(L) or entry.get("ru") or entry.get("uk") or key
    return text.format(**kw) if kw else text


# Exact action/system toast translations from Russian source strings -> uk / en.
TOAST_EXACT: Dict[str, Tuple[str, str]] = {
    "Дом свободен. Можно осмотреть, пользоваться можно после покупки": (
        "Будинок вільний. Можна оглянути, користуватися можна після купівлі",
        "This house is vacant. You can look around; use it after buying",
    ),
    "Подойдите ближе": ("Підійдіть ближче", "Move closer"),
    "Закрыто": ("Зачинено", "Closed"),
    "Пить пока не хочется": ("Пити поки не хочеться", "You are not thirsty right now"),
    "Переодеться можно только у себя дома": (
        "Переодягнутися можна лише в себе вдома",
        "You can change clothes only at home",
    ),
    "Свои вещи ждут вас дома": ("Ваші речі чекають на вас удома", "Your belongings are waiting at home"),
    "У вас нет зонта. Его продают в магазине": (
        "У вас немає парасолі. Її продають у крамниці",
        "You have no umbrella. You can buy one at the shop",
    ),
    "Руки заняты": ("Руки зайняті", "Your hands are full"),
    "Подойдите к двери": ("Підійдіть до дверей", "Move closer to the door"),
    "Выключатель в другой комнате": ("Вимикач в іншій кімнаті", "The switch is in another room"),
    "В доме нет электричества": ("У будинку немає електрики", "There is no power in this building"),
    "Этого у вас нет": ("Цього у вас немає", "You do not have this"),
    "Это нельзя съесть": ("Це не можна їсти", "This cannot be eaten"),
    "Здесь такого не продают": ("Тут такого не продають", "This is not sold here"),
    "Неверное количество": ("Неправильна кількість", "Invalid quantity"),
    "Подойдите к прилавку": ("Підійдіть до прилавка", "Move closer to the counter"),
    "Подойдите к плите": ("Підійдіть до плити", "Move closer to the stove"),
    "Подойдите ближе к рабочему месту": (
        "Підійдіть ближче до робочого місця",
        "Move closer to the workplace",
    ),
    "Подойдите к своему сундуку или холодильнику": (
        "Підійдіть до своєї скрині або холодильника",
        "Move closer to your chest or fridge",
    ),
    "Готовить можно на своей кухне или у костра": (
        "Готувати можна на своїй кухні або біля багаття",
        "You can cook in your kitchen or at a campfire",
    ),
    "Неизвестный рецепт": ("Невідомий рецепт", "Unknown recipe"),
    "Плита занята": ("Плита зайнята", "The stove is busy"),
    "Это кухня хозяев": ("Це кухня господарів", "This is the owners' kitchen"),
    "Костёр горит: можно греться и готовить": (
        "Багаття горить: можна грітися й готувати",
        "The campfire is lit: you can warm up and cook",
    ),
    "Чашка домашнего кофе бодрит": (
        "Філіжанка домашньої кави бадьорить",
        "A cup of homemade coffee wakes you up",
    ),
    "Прилавок пуст. Ярмарка бывает по особым дням": (
        "Прилавок порожній. Ярмарок буває в особливі дні",
        "The stall is empty. The fair runs on special days",
    ),
    "За прилавком сейчас никого. Ярмарка торгует с 9 до 23 часов, а продавцом можете стать и вы": (
        "За прилавком зараз нікого. Ярмарок працює з 9 до 23 години, а продавцем можете стати й ви",
        "Nobody is behind the stall right now. The fair runs 9–23, and you can work as a vendor too",
    ),
    "Здесь ничего нет": ("Тут нічого немає", "There is nothing here"),
    "Поймали рыбу! (+6 XP)": ("Впіймали рибу! (+6 XP)", "Caught a fish! (+6 XP)"),
    "Сорвалась…": ("Зірвалася…", "It got away…"),
    "Починено! (+8 XP)": ("Полагоджено! (+8 XP)", "Repaired! (+8 XP)"),
    "Вы уже состоите в семье": ("Ви вже в сім'ї", "You are already in a family"),
    "Сначала создайте семью": ("Спочатку створіть сім'ю", "Create a family first"),
    "Игрок не в сети": ("Гравець не в мережі", "Player is offline"),
    "Игрок уже состоит в другой семье": (
        "Гравець уже в іншій сім'ї",
        "Player is already in another family",
    ),
    "Приглашение устарело": ("Запрошення застаріло", "The invitation has expired"),
    "Вы покинули семью": ("Ви залишили сім'ю", "You left the family"),
    "Вы это уже писали": ("Ви це вже писали", "You already wrote this"),
    "Житель с таким ID не найден": (
        "Мешканця з таким ID не знайдено",
        "Resident with this ID was not found",
    ),
    "Этот ник не подходит или занят": (
        "Цей нік не підходить або зайнятий",
        "This nickname is invalid or taken",
    ),
    "Это поручение, а не подарок. Поговорите с адресатом": (
        "Це доручення, а не подарунок. Поговоріть з адресатом",
        "This is a quest item, not a gift. Talk to the recipient",
    ),
    "Не получилось": ("Не вийшло", "Could not do that"),
    "Доступ в городок закрыт администрацией": (
        "Доступ до міста закрито адміністрацією",
        "Access to the town is restricted by administration",
    ),
    "Вы вышли из здания": ("Ви вийшли з будівлі", "You left the building"),
}

TOAST_PATTERNS: List[Tuple[re.Pattern[str], str, str]] = [
    (re.compile(r"^Куплено: (.+?) · (\d+) монет$"), r"Куплено: \1 · \2 монет", r"Bought: \1 · \2 coins"),
    (re.compile(r"^Продано: (.+?) · (\d+) монет$"), r"Продано: \1 · \2 монет", r"Sold: \1 · \2 coins"),
    (re.compile(r"^Готово: (.+)$"), r"Готово: \1", r"Done: \1"),
    (re.compile(r"^Выброшено: (.+)$"), r"Викинуто: \1", r"Dropped: \1"),
    (re.compile(r"^Лимонад · (\d+) монет$"), r"Лимонад · \1 монет", r"Lemonade · \1 coins"),
    (re.compile(r"^Лимонад стоит (\d+) монет$"), r"Лимонад коштує \1 монет", r"Lemonade costs \1 coins"),
    (re.compile(r"^Не хватает: (.+)$"), r"Не вистачає: \1", r"Missing: \1"),
    (re.compile(r"^Вы ещё не знаете этот рецепт$"), "Ви ще не знаєте цього рецепта", "You don't know this recipe yet"),
    (re.compile(r"^(.+) спит\. Приходите утром$"), r"\1 спить. Приходьте вранці", r"\1 is sleeping. Come back in the morning"),
    (re.compile(r"^(.+) спит$"), r"\1 спить", r"\1 is sleeping"),
    (re.compile(r"^Вам запрещено писать ещё (\d+) ч$"), r"Вам заборонено писати ще \1 год", r"You are muted for \1 more h"),
    (re.compile(r"^Вам запрещено писать в чат: (.+) ч$"), r"Вам заборонено писати в чат: \1 год", r"You are muted in chat for \1 h"),
    (re.compile(r"^Вы снова можете писать в чат$"), "Ви знову можете писати в чат", "You can chat again"),
    (re.compile(r"^Смена началась: (.+?), (\d+) монет в час\. Отойдите, чтобы закончить$"),
     r"Зміна почалася: \1, \2 монет за годину. Відійдіть, щоб завершити",
     r"Shift started: \1, \2 coins/hour. Step away to finish"),
    (re.compile(r"^Приглашение отправлено: (.+)$"), r"Запрошення надіслано: \1", r"Invitation sent to: \1"),
    (re.compile(r"^Создана семья «(.+)»!$"), r"Створено сім'ю «\1»!", r"Family \"\1\" created!"),
    (re.compile(r"^Теперь вас зовут (.+)$"), r"Тепер вас звуть \1", r"Your name is now \1"),
    (re.compile(r"^Семейный очаг улучшен до уровня (\d+)!$"), r"Сімейне вогнище покращено до рівня \1!", r"Family hearth upgraded to level \1!"),
    (re.compile(r"^(.+) теперь в семье!$"), r"\1 тепер у сім'ї!", r"\1 joined the family!"),
    (re.compile(r"^Нужно: (.+)$"), r"Потрібно: \1", r"Needed: \1"),
    (re.compile(r"^Открыто: (.+)$"), r"Відкрито: \1", r"Unlocked: \1"),
    (re.compile(r"^День (\d+)\. (.+)$"), r"День \1. \2", r"Day \1. \2"),
    (re.compile(r"^Главное дело дня готово! Выспитесь дома, и начнётся новый день\.$"),
     "Головну справу дня зроблено! Виспіться вдома, і почнеться новий день.",
     "Main task done! Sleep at home to start the next day."),
    (re.compile(r"^Город справился: (.+)$"), r"Місто впоралося: \1", r"Town goal completed: \1"),
    (re.compile(r"^Дневник Арины собран целиком!$"), "Щоденник Аріни зібрано цілком!", "Arina's diary is complete!"),
    (re.compile(r"^Вы выспались\. Новий день сюжету откроется через (\d+) мин$"),
     r"Ви виспалися. Новий день сюжету відкриється через \1 хв",
     r"You are well rested. Next story day unlocks in \1 min"),
    (re.compile(r"^Вы выспались\. Новый день сюжета откроется через (\d+) мин$"),
     r"Ви виспалися. Новий день сюжету відкриється через \1 хв",
     r"You are well rested. Next story day unlocks in \1 min"),
    (re.compile(r"^Администрация сменила ваш ник на «(.+)»\. Новый можно выбрать в профиле$"),
     r"Адміністрація змінила ваш нік на «\1». Новий можна обрати у профілі",
     r"Administration changed your nickname to \"\1\". You can pick a new one in your profile"),
]


def tr_toast(text: str, lang: str = DEFAULT_BACKEND_LANG) -> str:
    if not text:
        return text
    L = normalize_lang(lang, DEFAULT_BACKEND_LANG)
    if L == "ru":
        return text
    idx = 0 if L == "uk" else 1
    exact = TOAST_EXACT.get(text)
    if exact:
        return exact[idx]
    for rx, uk_rep, en_rep in TOAST_PATTERNS:
        if rx.match(text):
            return rx.sub(uk_rep if idx == 0 else en_rep, text)
    return text
