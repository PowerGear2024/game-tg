"""Makes shared/townspeople.json: the light residents of the big city (backend/sim/townsfolk.py lives by it).

    python -X utf8 tools/townspeople.py [--count 450] [--seed 20270101] [--out FILE]

Reads shared/world/{index,c_*}.json. The same seed and world give the same file. Everybody gets a name, a face, clothes, a character, a home flat,
a job and a timetable with places a short walk from home (an hour of the game is two minutes, 228 m on foot).
Timetable: `week` and `rest` (working days, days off) = [[from, to, act, [places], chance]]; in between people are at home.
"""
from __future__ import annotations

import argparse
import json
import math
import random
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FLATS = {"A": ("three",), "B": ("two", "two"), "C": ("one", "one")}
# people per district: the more a player sees of it, the more live there
SHARE = {"freedom": 78, "centre": 56, "nauky_s": 34, "zalop": 30, "const": 28, "podil": 22, "saltivka": 70, "oleks": 8, "newhomesd": 8, "kloch": 6, "levadad": 6, "pavlpole": 6, "konny": 4, "bazhanov": 4}
MEN = "Александр Алексей Анатолий Андрей Богдан Борис Вадим Валентин Виктор Виталий Владислав Вячеслав Геннадий Георгий Глеб Григорий Денис Евгений Иван Константин Лев Леонтий Марк Матвей Назар Олег Остап Павел Платон Ростислав Руслан Святослав Семён Сергей Степан Тарас Тимофей Фёдор Юрий Ярослав".split()
WOMEN = "Александра Алина Алла Анастасия Ангелина Антонина Валентина Валерия Виктория Галина Дарина Диана Ева Екатерина Елена Жанна Злата Инна Ирина Карина Кира Кристина Лариса Леся Людмила Маргарита Марина Милана Надежда Наталья Оксана Олеся Ольга Полина Раиса Регина Снежана Софья Татьяна Эльвира".split()
STEMS = "Бондар Гончар Ковал Кравч Мельнич Ткач Шевч Савч Марч Лысен Павлен Петрен Сидорен Харчен Демчен Захарч Иванч Кирилен Коваленк Левчен Лукьянен Марчен Мирошничен Назарен Онищен Панасен Пономарен Руден Семенен Тимошен Федорен Черненк Яковен Шевченк Юрчен Ященк Гриценк Диденк Ефименк Зинченк".split()
SUR_OV = "Белов Воробьёв Гусев Ершов Журавлёв Климов Лебедев Морозов Орлов Рябов Соколов Титов Ушаков Фомин Чернов Щербаков Кузьмин Макаров Зайцев Быков".split()
SKIN = "#f3cdb0 #eebf9d #f6d3bb #dba77f #f8d9c4 #f0c6a5 #e8b48e #d99f76 #f3d2bd #f1cbae #efc3a1 #f7d2b6 #d49b70".split()
EYES = "#4d7a5a #6a4a32 #4a3a2a #5f8f8a #4a5a3a #6a5230 #7a4e2c #4f7fae #5b6b78 #3f86a8 #6b4b2a #3d5f8a".split()
HAIR = "#2b2320 #5a3422 #8a4b2c #3b2a20 #d98a3d #a8612d #4a2f1d #2f2a26 #7a3f22 #c9a26a #6b3a1e #e0bf86".split()
GREY = "#d9d5d0 #b9b3ab #8f8378 #6d665f #e6e2dc".split()
WARM = "#c8452f #d97a2b #d9a434 #a8432f #8a4b5a #c9a26a #7a5236".split()
COOL = "#3f5f8c #4f7fae #3d6b5a #5b6b78 #6a5a8a #4a7a6a #2f4a66".split()
CALM = "#f2e4c6 #e7e2d8 #a89a6a #8f9aa0 #6d665f #3f434b #b7a48a".split()
PANTS = "#3f5f8c #2f4a66 #3f434b #5a4a3a #a89a6a #6d665f #2b2f38".split()
SHOES = "#7a5236 #3f434b #2b2320 #f2efe8 #8a4b2c".split()
M_HAIR = ["short", "sidepart", "quiff", "buzz", "crop", "undercut", "messy", "slick", "curly"]
F_HAIR = ["bob", "bobfringe", "pixie", "long", "longfringe", "wavy", "curlylong", "ponytail", "highponytail", "braid", "bun", "topknot", "halfup", "shoulder"]
TRAITS = ["дружелюбный", "ворчливый", "болтливый", "замкнутый", "трудолюбивый", "ленивый", "романтичный", "вспыльчивый", "щедрый", "бережливый", "любопытный", "заботливый"]
AGAINST = {"дружелюбный": "ворчливый", "болтливый": "замкнутый", "трудолюбивый": "ленивый", "щедрый": "бережливый"}
STAFF = {"grocery": ("продавец", "продавщица"), "clothes": ("продавец одежды", "продавщица одежды"), "cafe": ("бариста", "бариста"), "bakery": ("пекарь", "пекарь"), "salon": ("парикмахер", "парикмахер"),
         "flowers": ("флорист", "флорист"), "furniture": ("продавец мебели", "продавщица мебели"), "workshop": ("автомеханик", "автомеханик"), "cinema": ("билетёр", "билетёрша"),
         "shop": ("продавец", "продавщица"), "garage": ("автомеханик", "автомеханик"), "post": ("почтальон", "почтальон"), "school": ("учитель", "учительница"), "clinic": ("врач", "врач"), "police": ("полицейский", "полицейская"), "inn": ("администратор гостиницы", "администратор гостиницы")}
OPEN = {"post": (8, 19), "school": (8, 17), "clinic": (8, 20), "police": (8, 22), "inn": (8, 22), "garage": (8, 20)}      # the others: `open` of the businesses in shared/economy.json
TRADES = {"street_cleaner": ("дворник", "дворник"), "musician": ("уличный музыкант", "уличная певица"), "photographer": ("фотограф", "фотограф"), "bus_guide": ("экскурсовод", "экскурсовод")}      # on the squares
JOBS = [("программист", "программистка"), ("инженер", "инженер"), ("учитель", "учительница"), ("бухгалтер", "бухгалтер"), ("журналист", "журналистка"), ("дизайнер", "дизайнер"), ("врач", "врач"),
        ("архитектор", "архитектор"), ("переводчик", "переводчица"), ("электрик", "швея"), ("водитель", "диспетчер"), ("юрист", "юрист")]
INTERESTS = ["книги", "музыка", "готовка", "природа", "футбол", "кино", "история", "путешествия", "погода", "мода", "шахматы", "велосипед", "театр", "рынок", "наука", "фотография"]
SMALL = {"книги": ["Читаю второй том, а за окном уже утро.", "В университетской библиотеке пахнет временем."], "музыка": ["Вчера у оперы играла скрипка, все стояли и слушали.", "Без наушников из дома не выхожу."],
         "готовка": ["Борщ на второй день вкуснее, проверено.", "Научили меня тесту на вергуны, пальчики оближешь."], "природа": ["В саду Шевченко белки совсем ручные.", "Каштаны в этом году раскидистые."], "футбол": ["Вчерашний матч видели? Вот это гол!", "Во дворе опять собираем команду."],
         "кино": ["В кино новый фильм, советуют брать места сзади.", "Старые комедии могу смотреть бесконечно."], "история": ["Госпром строили всего три года, представляете?", "Под площадью Конституции стояла настоящая крепость."], "путешествия": ["Мечтаю проехать всю страну на поезде.", "Вокзал люблю: пахнет дорогой."],
         "погода": ["Небо чистое, а колено ноет. К дождю.", "Ветер с Лопани, одевайтесь теплее."], "мода": ["Шарф цвета горчицы подходит ко всему.", "На Сумской сегодня одни длинные пальто."], "шахматы": ["В парке вечером обыграли меня в двенадцать ходов.", "Начинайте с королевской пешки, не ошибётесь."],
         "велосипед": ["По набережной до моста семь минут!", "Подкачал шины — и будто лето."], "театр": ["В опере дают премьеру, билеты разлетелись.", "Галёрка — лучшие места: всё видно и весело."], "рынок": ["За свежим — только с утра и только на рынок.", "Торговаться надо с улыбкой."],
         "наука": ["Здесь, в Харькове, впервые в стране расщепили атом.", "Студенты сегодня пошли любопытные, это хорошо."], "фотография": ["Самый красивый свет у нас в шесть вечера.", "Снимаю город каждый день, и он каждый день другой."]}
GREET = {"дружелюбный": ["Здравствуйте! Хорошего вам дня!", "Привет-привет!"], "ворчливый": ["Ну здравствуйте.", "Что вам?"], "болтливый": ["Ой, здравствуйте! А я как раз хотел поговорить!|Ой, здравствуйте! А я как раз хотела поговорить!"], "замкнутый": ["Здравствуйте…", "Добрый день."]}
GREET_ANY = ["Добрый день!", "Здравствуйте!", "Приветствую!", "День добрый!"]
BYE = ["Всего доброго!", "До встречи!", "Бывайте!", "Хорошего дня!", "Побегу, увидимся!"]
WORKING = {"grocery": ["Хлеб свежий, утренний привоз.", "Пакет нужен?"], "cafe": ["Кофе на вынос или посидите?", "Сегодня зёрна из новой обжарки."], "bakery": ["Осторожно, горячее!", "Булочки только из печи."], "salon": ["Подровняем или меняем образ?", "Присаживайтесь, сейчас будет красота."],
           "flowers": ["Пионы сегодня чудесные.", "Для кого букет? Подберём."], "clothes": ["Примерочная свободна.", "Этот цвет вам к лицу."], "furniture": ["Диван раскладывается, попробуйте.", "Доставка по городу за день."], "workshop": ["Свечи сменил, теперь послушаем мотор.", "Масло, фильтр — и как новая."], "cinema": ["Сеанс через десять минут!", "Попкорн справа."]}
JOKES = ["Идёт ёжик по Сумской и думает: «Одни иголки от моды».", "— Вы местный? — Нет, я с соседней остановки.", "Трамвай пришёл вовремя. Весь вагон не поверил и остался ждать следующий.", "Мой кот тоже работает удалённо: из-под одеяла."]


def sur(rng: random.Random, f: bool) -> str:
    if rng.random() < 0.3:
        s = rng.choice(SUR_OV)
        return s + "а" if f else s
    s = rng.choice(STEMS)
    if s.endswith("енк"):
        return s + "о"
    return s + ("ко" if s.endswith("ен") else rng.choice(("ук", "енко")) if s[-1] != "ч" else rng.choice(("ук", "енко")))


def look(rng: random.Random, f: bool, age: int, use: str) -> dict:
    kind = "child" if age < 13 else "teen" if age < 18 else "young" if age < 26 else "adult" if age < 62 else "senior"
    height = round(1.02 + (age - 5) * 0.045, 2) if age < 13 else round((1.62 if f else 1.72) + rng.uniform(-0.07, 0.08) - (0.1 if age < 16 else 0) - (0.03 if age > 65 else 0), 2)
    grey = age > 60 or age > 48 and rng.random() < 0.35
    style = rng.choice(["short", "bowl", "messy", "crop"] if not f else ["pigtails", "braids", "ponytail", "bob"]) if age < 13 else \
        rng.choice(["greybun", "bob", "pixie", "shoulder"] if f else ["short", "balding", "bald", "sidepart"]) if age > 62 else rng.choice(F_HAIR if f else M_HAIR)
    a, b, c = rng.choice(WARM + COOL), rng.choice(CALM), rng.choice(COOL if rng.random() < 0.6 else WARM)
    p1, p2, sh, lea = rng.choice(PANTS), rng.choice(PANTS), rng.choice(SHOES), rng.choice(SHOES[:3])
    glasses = rng.choice(("round", "square")) if rng.random() < (0.35 if age > 55 else 0.16) else "none"
    bag = rng.choice(("handbag", "messenger") if f and age > 17 else ("backpack", "messenger")) if rng.random() < 0.45 else "none"

    def o(top: str, tc: str, bottom: str, bc: str, shoes: str, hat: str = "none", hc: str = "", **k: object) -> dict:
        d = {"top": top, "topColor": tc, "topColor2": b, "pattern": "none", "bottom": bottom, "bottomColor": bc, "shoes": shoes, "shoesColor": sh, "hat": hat, "hatColor": hc or c, "glasses": glasses, "bag": bag,
             "bagColor": lea, "scarf": "none", "apron": "none", "gloves": False}
        d.update(k)
        return d
    old = age > 62
    if f:
        skirt = rng.random() < (0.55 if not old else 0.8)
        low = "skirt" if skirt else rng.choice(("jeans", "trousers"))
        dress = rng.random() < 0.45
        out = {"spring": o(rng.choice(("jacket", "sweater", "blouse", "coat")), a, low, p1, rng.choice(("shoes", "sneakers")), "headscarf" if old and rng.random() < 0.5 else "none"),
               "summer": o("dress" if dress else rng.choice(("blouse", "tshirt")), a, "none" if dress else rng.choice(("skirt", "shorts") if not old else ("skirt",)), p2, rng.choice(("sandals", "sneakers")),
                           "straw" if rng.random() < 0.25 else "none", b, pattern=rng.choice(("none", "dots", "stripes", "check"))),
               "autumn": o(rng.choice(("coat", "sweater", "jacket")), a, low, p1, "boots", rng.choice(("none", "none", "beret")) if not old else "headscarf", scarf=c if rng.random() < 0.4 else "none"),
               "winter": o("coat", a, "leggings" if skirt else "trousers", "#2b2f38" if skirt else p2, "boots", rng.choice(("beret", "beanie", "headscarf", "headscarf") if old else ("beret", "beret", "beanie", "earflap", "none")), scarf=c, gloves=True)}
    else:
        out = {"spring": o(rng.choice(("jacket", "hoodie", "shirt", "sweater") if not old else ("jacket", "vest")), a, rng.choice(("jeans", "trousers")), p1, rng.choice(("sneakers", "boots", "shoes")), "fedora" if old and rng.random() < 0.4 else "none"),
               "summer": o(rng.choice(("tshirt", "shirt")), a, rng.choice(("shorts", "jeans", "trousers") if not old else ("trousers",)), p2, rng.choice(("sandals", "sneakers")), rng.choice(("none", "none", "cap", "straw")), pattern=rng.choice(("none", "none", "logo", "check", "stripes"))),
               "autumn": o(rng.choice(("jacket", "coat", "hoodie") if not old else ("coat",)), a, rng.choice(("jeans", "trousers")), p1, rng.choice(("boots", "shoes")), rng.choice(("none", "cap", "beanie")) if not old else "fedora", scarf=c if rng.random() < 0.3 else "none"),
               "winter": o(rng.choice(("coat", "coat", "jacket")), a, "trousers", p2, "boots", rng.choice(("beanie", "beanie", "earflap", "earflap", "fedora" if old else "cap", "none")), scarf=c, gloves=True)}
    # `rain`, `home` and `sleep` are not worn where anybody sees them
    if use in ("grocery", "shop", "cafe", "bakery", "flowers"):
        out["work"] = o("uniform" if use == "bakery" else "shirt" if not f else "blouse", "#f7f4ec" if use == "bakery" else b, "trousers", p1, "shoes", "chef" if use == "bakery" else "none", "#f7f4ec", bag="none", apron=a)
    elif use == "police":
        out["work"] = o("uniform", "#2f4a66", "trousers", "#2b2f38", "boots", "police", "#2f4a66", bag="none")
    elif use == "clinic":
        out["work"] = o("uniform", "#f7f4ec", "trousers", "#8fb0b5", "shoes", bag="none")
    elif use in ("workshop", "garage"):
        out["work"] = o("overalls", "#3f5f8c", "trousers", "#2f4a66", "boots", "cap", bag="none")
    elif use in ("sweep", "street_cleaner"):
        out["work"] = o("vest", "#d97a2b", "trousers", "#3f434b", "boots", "cap", "#d97a2b", bag="none")
    elif use:
        out["work"] = o("shirt" if not f else "blouse", b, "trousers" if not f else "skirt", p1, "shoes", bag="none")
    beard = "none" if f or age < 20 or rng.random() < 0.6 else rng.choice(("full", "mustache", "stubble", "goatee", "short"))
    return {"body": rng.choice(("slim", "normal", "normal", "athletic") if age < 40 else ("normal", "stout", "slim")), "height": height, "age": kind, "gender": "f" if f else "m", "skin": rng.choice(SKIN),
            "face": {"shape": rng.choice(("round", "long", "oval", "square", "heart")), "eyes": rng.choice(EYES), "eyeShape": rng.choice(("almond", "almond", "sleepy", "wide", "round")), "brows": rng.choice(("thin", "arched", "flat") if f else ("thick", "flat", "thick")),
                     "nose": rng.choice(("button", "long", "small", "wide", "hook")), "mouth": rng.choice(("wide", "full", "small")), "freckles": rng.random() < 0.2, "wrinkles": round(max(0.0, (age - 38) / 45), 2), "blush": round(rng.uniform(0.15, 0.6), 2), "beard": beard},
            "hair": {"style": style, "color": rng.choice(GREY if grey else HAIR)}, "outfits": out}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--count", type=int, default=450, help="people besides the staff of the shops")
    ap.add_argument("--seed", type=int, default=20270101)
    ap.add_argument("--out", type=Path, default=ROOT / "shared" / "townspeople.json")
    a = ap.parse_args()
    shop_open = tuple(json.loads((ROOT / "shared" / "economy.json").read_text(encoding="utf8"))["business"]["open"])
    rng, W = random.Random(a.seed), ROOT / "shared" / "world"
    ix = json.loads((W / "index.json").read_text(encoding="utf8"))
    houses = [b for f in sorted(W.glob("c_*.json")) for b in json.loads(f.read_text(encoding="utf8")).get("buildings", ())]
    blocks = [b for b in houses if b.get("arch") == "block"]
    blocks.sort(key=lambda b: b["id"])
    pois = [p for p in ix["pois"] if p.get("access") != "closed"]
    dist = lambda p, q: math.hypot(p["x"] - q["x"], p["z"] - q["z"])
    pool: dict[str, list] = {}                              # flats that are not shops and not the free starter ones
    small_taken = {x["id"]: float(x.get("starter") or 0) for x in ix["blocks"]}
    for b in blocks:
        kinds, n, out = FLATS[b["type"]], 0, []
        for e in range(1, b["entrances"] + 1):
            for fl in range(b["floors"]):
                for t in kinds:
                    n += 1
                    if str(n) not in (b.get("shops") or {}) and not (t == "one" and small_taken.get(b["id"], 0)):
                        out.append((n, e, fl))
        rng.shuffle(out)
        pool[b["id"]] = out[:12]                             # neighbours are strangers to nobody: at most twelve in one house, the rest is for sale
    premises = [{"id": p["id"], "use": p["use"], "x": b["x"], "z": b["z"], "district": b["district"], "b": b["id"]} for b in blocks for p in b.get("premises", ())]
    # copies of the public buildings of the old quarter; the originals belong to the thirty residents
    premises += [{"id": b["id"], "use": b["arch"][4:], "x": b["x"], "z": b["z"], "district": b.get("district") or min(blocks, key=lambda q: dist(q, b))["district"], "b": b["id"]}
                 for b in sorted(houses, key=lambda b: b["id"]) if str(b.get("arch")).startswith("pub_") and b["id"] != b["arch"]]
    by_kind = defaultdict(list)
    for p in pois:
        by_kind[p["type"] if "type" in p else p["kind"]].append(p)
    lively = by_kind["square"] + by_kind["busstop"] + by_kind["metro"] + by_kind["landmark"]
    total = sum(SHARE.values())
    want = {d: max(1, round(a.count * n / total)) for d, n in SHARE.items()}
    want["freedom"] += a.count - sum(want.values())
    people, names, called = [], set(), []

    def near(kinds: tuple, at: dict, r: float, k: int) -> list[str]:
        c = sorted((dist(p, at), p["id"]) for t in kinds for p in by_kind[t])
        return [i for d, i in c if d <= r][:k]

    def shops(uses: tuple, at: dict, r: float, k: int) -> list[str]:
        c = sorted((dist(p, at), p["id"]) for p in premises if p["use"] in uses)
        return [i for d, i in c if d <= r][:k]

    for d, cnt in {**{p["district"]: 0 for p in [*premises, *blocks]}, **want}.items():
        here = [b for b in blocks if b["district"] == d]
        # shops people pass by most often get their staff first
        crowd = lambda p: sum(1 for q in lively if dist(p, q) < 140)
        jobs = sorted((p for p in premises if p["district"] == d), key=lambda p: (-crowd(p), p["id"]))
        hot = sorted(here, key=lambda b: (-crowd(b), b["id"]))[:max(6, cnt // 2)]
        jobs = [p for p in jobs for _ in (0, 1)]
        jobs += [{"id": p["id"], "use": j, "x": p["x"], "z": p["z"], "b": None} for p in pois for j in p.get("jobs") or () if j in TRADES and min(blocks, key=lambda b: dist(b, p))["district"] == d]
        n_staff = len(jobs)                                  # every shop has its two people behind the counter (CONTRACT §26)
        for k in range(n_staff + cnt):
            f = rng.random() < 0.52
            role = "staff" if k < n_staff else rng.choices(("retired", "student", "child", "parent", "office", "street"), (20, 18, 10, 12, 30, 8))[0]
            at = jobs[k] if role == "staff" else rng.choice(hot)
            homes = [b for b in here if pool[b["id"]] and dist(b, at) < 190] or sorted((b for b in blocks if pool[b["id"]]), key=lambda b: dist(b, at))[:3]
            home = rng.choice(sorted(homes, key=lambda b: (dist(b, at), b["id"]))[:7])
            n, ent, fl = pool[home["id"]].pop()
            age = {"staff": rng.randint(20, 58), "retired": rng.randint(63, 84), "student": rng.randint(17, 24), "child": rng.randint(7, 12), "parent": rng.randint(25, 42), "office": rng.randint(24, 58), "street": rng.randint(26, 60)}[role]
            while True:
                near_by = Counter(q for q, x, z in called if math.hypot(x - home["x"], z - home["z"]) < 260)      # namesakes do not live in one yard
                few = min(near_by[q] for q in (WOMEN if f else MEN))
                name, s = rng.choice([q for q in (WOMEN if f else MEN) if near_by[q] == few]), sur(rng, f)
                if (name, s) not in names:
                    names.add((name, s))
                    called.append((name, home["x"], home["z"]))
                    break
            tr = rng.sample(TRAITS, 2)
            while AGAINST.get(tr[0]) == tr[1] or AGAINST.get(tr[1]) == tr[0]:
                tr = rng.sample(TRAITS, 2)
            friendly = round(min(0.95, max(0.15, rng.gauss(0.55, 0.15) + (0.2 if "дружелюбный" in tr else 0) - (0.2 if "ворчливый" in tr or "замкнутый" in tr else 0))), 2)
            green = near(("park", "garden", "square", "playground", "chess"), home, 230, 6) or near(("park", "garden", "square", "playground"), home, 900, 1)
            squares = near(("square", "park", "landmark", "metro"), home, 330, 5) or green
            stops = near(("busstop", "metro"), home, 330, 3) or squares
            food, cafe = shops(("grocery", "bakery"), home, 260, 4) or green, shops(("cafe",), home, 280, 4) or squares
            other = shops(("clothes", "flowers", "furniture", "salon"), home, 260, 4) or food
            kids = near(("playground",), home, 320, 2) or green
            u = lambda x, w: round(x + rng.uniform(-w, w), 2)
            use, work, job = "", None, None
            eve = [[u(18.9, .5), u(20.4, .5), rng.choice(("stroll", "sit", "chat")), squares, 0.55], [u(20.9, .4), u(22.2, .5), rng.choice(("cafe", "stroll", "chat")), cafe if rng.random() < .5 else squares, 0.3]]
            if role == "staff":
                use, work = at["use"], at["id"]
                job = (TRADES.get(use) or STAFF[use])[f]
                o, c = OPEN.get(use, shop_open)
                o, c = (o, round((o + c) / 2, 1)) if k % 2 == 0 else (round((o + c) / 2, 1), c)      # two shifts
                if use in TRADES:
                    o, c = (7, 15) if use == "street_cleaner" else (11, 19)
                # every day: a closed shop is a shop without its person. The free half of the day is for errands and walks
                out = lambda h, w: [u(h, .4), u(h + w, .4), *rng.choice((("stroll", squares), ("sit", green), ("cafe", cafe), ("shop", food), ("chat", squares), ("shop", other))), .75]
                week = [[o, c, "work", [work], 1.0], *([out(c + 1.1, 1.6), out(c + 3.6, 1.8)] if k % 2 == 0 else [out(max(8.3, o - 5.2), 1.6), out(o - 2.9, 1.5)])]
                rest = week
            elif role == "retired":
                job = ("пенсионер", "пенсионерка")[f]
                week = [[u(7.8, .5), u(9, .4), "shop", food, .85], [u(9.8, .5), u(12, .5), rng.choice(("sit", "feed", "chat")), green, .95], [u(14.6, .6), u(17.6, .7), rng.choice(("sit", "chat", "stroll")), green + squares[:2], .9], [u(18.6, .4), u(20, .4), "stroll", squares, .5]]
                rest = week
            elif role == "student":
                job = ("студент", "студентка")[f]
                uni = [i for i in ("poi_karazin", "poi_pivn", "poi_sq_svobody_r") if d in ("freedom", "nauky_s", "shat")] or squares
                week = [[u(8.4, .4), u(12.2, .5), "study", uni, .9], [u(12.7, .3), u(14, .4), "cafe", cafe, .8], [u(14.6, .4), u(17.4, .8), rng.choice(("sit", "chat", "study")), squares + green[:2], .9], [u(18.6, .5), u(22.4, .7), rng.choice(("chat", "stroll", "cafe")), squares + cafe[:1], .8]]
                rest = [[u(11, .8), u(13, .5), "stroll", squares, .8], [u(14, .6), u(17, .7), rng.choice(("chat", "cafe")), cafe + squares[:2], .9], [u(18.5, .5), u(22.6, .6), "chat", squares, .8]]
            elif role == "child":
                job = ("школьник", "школьница")[f]
                week = [[u(12.8, .4), u(16.6, .8), "play", kids, .95], [u(17.2, .4), u(19.4, .5), "play", kids + green[:1], .7]]
                rest = [[u(10, .5), u(13, .6), "play", kids, .95], [u(14.5, .5), u(18.5, .7), "play", kids + green[:1], .95]]
            elif role == "parent":
                job = ("молодой папа", "молодая мама")[f]
                week = [[u(9, .5), u(9.9, .3), "shop", food, .8], [u(10.4, .4), u(13, .6), "sit", kids, .95], [u(15.5, .5), u(18.5, .7), rng.choice(("sit", "chat", "stroll")), kids + green[:1], .9], *eve[1:]]
                rest = week
            elif role == "office":
                job = rng.choice(JOBS)[f]
                week = [[u(7.7, .5), u(8.7, .4), "wait", stops, .7], [u(9.2, .3), u(10.2, .3), "cafe", cafe, .5], [u(11.8, .4), u(13.4, .5), rng.choice(("cafe", "stroll", "sit")), cafe + squares[:1], .85], [u(14.4, .5), u(15.8, .6), rng.choice(("shop", "stroll", "phone")), other + squares[:1], .6],
                        [u(17, .5), u(18.2, .4), "shop", food, .75], *eve]
                rest = [[u(10.5, .7), u(12, .5), "shop", other, .7], [u(12.8, .4), u(15.5, .7), rng.choice(("stroll", "sit", "jog")), squares + green[:2], .9], [u(16.5, .5), u(18, .4), "cafe", cafe, .6], *eve]
            else:
                kind = rng.choice(("sweep", "sweep", "music", "photo"))
                job = {"sweep": ("дворник", "дворник"), "music": ("уличный музыкант", "уличная певица"), "photo": ("фотограф", "фотограф")}[kind][f]
                use = "sweep" if kind == "sweep" else ""
                h = (6.3, 15) if kind == "sweep" else (12, 20.5)
                week = [[u(h[0], .3), u(h[0] + 3.6, .3), kind, squares, 1.0], [u(h[0] + 4.1, .2), u(h[0] + 5, .2), "cafe", cafe, .8], [u(h[0] + 5.4, .1), u(h[1], .3), kind, squares, 1.0], *([] if kind != "sweep" else eve[:1])]
                rest = week if kind != "sweep" else [[u(10, .8), u(12, .5), "shop", food, .9], [u(14, .5), u(17, .6), "sit", green, .9], *eve]
            topics = rng.sample(INTERESTS, 3)
            fix = lambda s: s if "|" not in s else s.split("|")[f]
            greet = [fix(s) for t in tr for s in GREET.get(t, ())] + rng.sample(GREET_ANY, 2)
            i = len(people) + 1
            people.append({"id": f"t{i:03d}", "n": 1000 + i, "name": name, "surname": s, "age": age, "gender": "f" if f else "m", "job": job, "role": role, "work": work, **({"post": use} if use in TRADES else {}), "house": home["id"], "flat": f"{home['id']}/{n}", "entrance": ent, "floor": fl,
                           "bed": f"{home['id']}/{n}/bed_main", "district": d, "character": tr, "friendliness": friendly, "interests": topics, "favPlaces": sorted(set(squares[:2] + green[:1])), "favFoods": [], "relations": [], "pets": [],
                           "money": rng.randint(150, 1400), "pace": round(rng.uniform(1.0, 1.25) if age < 60 else rng.uniform(0.75, 0.95), 2),
                           "voice": {"greet": greet[:3], "small": [{"topic": t, "text": rng.choice(SMALL[t])} for t in topics], "argue": ["Не мешайте мне!", "Полегче на поворотах."], "work": WORKING.get(use, ["Работа не волк, но кормит."]), "sun": ["Солнышко! Красота."],
                                     "bad": ["Ну и погодка…"], "night": ["Поздно уже, пора домой."], "bye": rng.sample(BYE, 2), "joke": [rng.choice(JOKES)]},
                           "schedule": {"wake": round(week[0][0] - 1.2, 2), "sleep": u(23.2, .5), "workDays": [1, 2, 3, 4, 5], "work": [week[0][0], week[0][1]]}, "week": clean(week), "rest": clean(rest), "look": look(rng, f, age, use)})
    doc = {"version": 1, "seed": a.seed, "world": ix["version"], "people": people}
    text = json.dumps(doc, ensure_ascii=False, separators=(",", ":")).replace('{"id":"t', '\n{"id":"t')
    a.out.write_text(text + "\n", encoding="utf8", newline="\n")
    print(len(people), "people,", len(text.encode()) // 1024, "KB;", dict(Counter(p["role"] for p in people)), "staffed shops", sum(1 for p in people if p["work"]), "houses", len({p["house"] for p in people}))


def clean(rows: list) -> list:
    """In order of time, at least half an hour long, a pause for the way between them."""
    out: list = []
    for h0, h1, act, places, p in sorted(rows, key=lambda r: r[0]):
        h0 = max(h0, out[-1][1] + 0.3) if out else h0
        h1 = min(h1, 23.6)
        if h1 - h0 >= 0.5 and places:
            out.append([round(h0, 2), round(h1, 2), act, list(dict.fromkeys(places)), p])
    return out


if __name__ == "__main__":
    main()
