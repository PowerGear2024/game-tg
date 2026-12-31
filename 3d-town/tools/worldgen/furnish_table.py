"""What a player may put into a home and how it works there: python tools/worldgen/furnish_table.py -> shared/furnish.json

kinds.<kind>: name, group, w/d/h, on (floor | rug | wall | ceiling | top: lies on a table, a shelf or the floor), y (height of wall and ceiling things),
  parts [[x, z, w, d]] of the footprint, act {kind, label, tags}, slots [[x, z, y above the piece, turn, pose]], ap [[x, z]] where one may stand to use it.
Sizes, slots and approach points are those of furnish.py, so a placed piece works exactly like one of the town's own houses.
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import furnish as F  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
GROUPS = [
    ('sofa', 'Гостиная', dict(sofa='Диван', sofa_corner='Угловой диван', armchair='Кресло', coffee_table='Журнальный столик', tv_stand='Тумба под телевизор', tv='Телевизор', fireplace='Камин', bookshelf='Книжный шкаф',
                              rug='Ковёр', aquarium='Аквариум', piano='Пианино', chess_table='Шахматный столик', clock_grandfather='Напольные часы', statue_small='Статуэтка', wine_rack='Винный шкаф')),
    ('bed', 'Спальня', dict(bed_double='Двуспальная кровать', bed_single='Кровать', bunk_bed='Двухъярусная кровать', crib='Детская кроватка', nightstand='Тумбочка', dresser='Комод', vanity='Туалетный столик',
                            wardrobe='Шкаф', chest='Сундук', toy_chest='Ящик для игрушек', toys='Игрушки')),
    ('kitchen', 'Кухня', dict(kitchen_base='Кухонная тумба', kitchen_sink='Мойка', kitchen_corner='Угловая тумба', kitchen_wall='Навесной шкаф', stove='Плита', oven_tall='Духовой шкаф', hood='Вытяжка', fridge='Холодильник',
                              kitchen_island='Кухонный остров', dining_table='Обеденный стол', round_table='Круглый стол', chair='Стул', stool='Табурет', bar_stool='Барный стул')),
    ('bath', 'Ванная', dict(toilet='Унитаз', bath_sink='Раковина', bathtub='Ванна', shower='Душевая кабина', washing_machine='Стиральная машина', towel_rail='Полотенцесушитель', laundry_basket='Корзина для белья')),
    ('lamp', 'Свет', dict(floor_lamp='Торшер', table_lamp='Настольная лампа', pendant='Подвесной светильник', chandelier='Люстра', ceiling_lamp='Потолочная лампа')),
    ('decor', 'Декор', dict(plant_big='Большое растение', plant_small='Цветок в горшке', picture='Картина', mirror='Зеркало', curtains='Шторы', clock_wall='Настенные часы', globe='Глобус', bird_cage='Клетка с попугаем',
                            pet_bed='Лежанка', pet_bowl='Миска питомца')),
    ('desk', 'Дело и отдых', dict(desk='Письменный стол', computer='Компьютер', office_chair='Рабочее кресло', reading_table='Большой стол', sewing_table='Швейный столик', easel='Мольберт', guitar_stand='Гитара',
                                  telescope='Телескоп', weights='Гантели', treadmill='Беговая дорожка', workbench='Верстак')),
    ('hall', 'Прихожая', dict(coat_rack='Вешалка', shoe_rack='Полка для обуви', console='Консоль', umbrella_stand='Подставка для зонтов')),
]
# stands in some houses of the town and may be moved there, but is not sold
OLD = dict(highchair='Детский стульчик', tool_cabinet='Шкаф для инструментов', planter_table='Стол с рассадой', coffee_machine='Кофемашина', bench_indoor='Скамья', barrel='Бочка', flower_bucket='Ведро с цветами', crate='Ящик')
WALL = dict(picture=1.45, mirror=.35, curtains=.35, clock_wall=1.75, towel_rail=.9, kitchen_wall=1.45, hood=1.55)
CEIL = dict(pendant=2.05, chandelier=2.1, ceiling_lamp=2.6)
TOP = ('coffee_machine', 'table_lamp', 'computer', 'plant_small', 'globe', 'tv')
LIGHT = dict(ceiling_lamp='ceiling', pendant='ceiling', chandelier='ceiling', floor_lamp='floor', table_lamp='table')
WOOD, FAB, WHITE = ['#a9713f', '#7d4f2b'], ['#8a6f5a', '#d9b36c'], ['#f7f7f4', '#9fc6d4']
COLORS = dict(sofa=FAB, sofa_corner=FAB, armchair=FAB, office_chair=['#3d4350', '#c9553d'], kitchen_base=['#e8dcc2', '#8b6a4a'], kitchen_sink=['#e8dcc2', '#8b6a4a'], kitchen_corner=['#e8dcc2', '#8b6a4a'],
              kitchen_wall=['#e8dcc2', '#8b6a4a'], kitchen_island=['#e8dcc2', '#8b6a4a'], fridge=['#e9e6df', '#4a4d52'], stove=['#e9e6df', '#4a4d52'], oven_tall=['#e9e6df', '#4a4d52'], hood=['#e9e6df', '#4a4d52'],
              washing_machine=['#e9e6df', '#4a4d52'], toilet=WHITE, bath_sink=WHITE, bathtub=WHITE, shower=WHITE, bed_double=['#a9713f', '#c9553d'], bed_single=['#a9713f', '#d9b36c'], bunk_bed=['#a9713f', '#c9553d'],
              crib=['#a9713f', '#d9b36c'], rug=['#c9553d', '#d9b36c'], curtains=['#d9b36c', '#c9553d'], towel_rail=['#d9b36c', '#c9553d'], plant_big=['#4f8a3f', '#c0693f'], plant_small=['#4f8a3f', '#6f8fa8'],
              picture=['#7d4f2b', '#7fb0c9'], floor_lamp=['#7d4f2b', '#ffe2a6'], table_lamp=['#7d4f2b', '#ffe2a6'], pendant=['#7d4f2b', '#ffe2a6'], chandelier=['#7d4f2b', '#ffe2a6'], ceiling_lamp=['#7d4f2b', '#ffe2a6'],
              mirror=['#7d4f2b', '#dfeaf0'], clock_wall=['#7d4f2b', '#dfeaf0'], tv=['#23262c', '#6fb7e6'], computer=['#23262c', '#6fb7e6'], fireplace=['#9a948a', '#7d4f2b'], toys=['#e85d5d', '#4aa3df'],
              toy_chest=['#e85d5d', '#4aa3df'])
# the colour a player chooses paints the cloth of soft things (second colour of a bed) and the body of the others
TINT2 = ('bed_double', 'bed_single', 'bunk_bed', 'crib', 'plant_big', 'plant_small', 'picture')
TINT = ['#8a6f5a', '#5f7d8c', '#55775a', '#a34a3f', '#d9b36c', '#6d5a86', '#3d4350', '#e9e2d2', '#a9713f', '#5a3a24', '#c98a94', '#2f6f8a']

WALLS = [('paint', 'Краска', 'simple'), ('plaster', 'Штукатурка', 'simple'), ('wallpaper', 'Обои с узором', 'good'), ('wainscot', 'Панели и краска', 'good'), ('tile', 'Плитка', 'good'), ('brick', 'Кирпич', 'premium'),
         ('wood', 'Дерево', 'premium')]
FLOORS = [('wood', 'Доска', 'simple'), ('carpet', 'Ковролин', 'simple'), ('tile', 'Плитка', 'good'), ('checker', 'Шахматная плитка', 'good'), ('parquet', 'Паркет', 'good'), ('stone', 'Камень', 'premium')]
WALL_COLORS = ['#f4efe4', '#f0dcb8', '#e9cfa6', '#e8c4b0', '#d99f86', '#c9736b', '#cfe3e4', '#9dc0cc', '#6f93ab', '#cfdcc0', '#9db58a', '#6f8a6a', '#d8cbe0', '#a894b8', '#c9c4ba', '#8d8a86', '#5b4a3f', '#33414f']
FLOOR_COLORS = ['#d8b98a', '#b98654', '#a86f3e', '#7d4f2b', '#55371f', '#d9d3c4', '#b3a48e', '#8d8a86', '#4f5358', '#d7e2e4', '#9db0a2', '#a34a3f']


def main():
    kinds = {}
    for g, _, items in [*GROUPS, (None, '', OLD)]:
        for k, name in items.items():
            it = F.Item(k, 0, 0)
            on = 'wall' if k in WALL else 'ceiling' if k in CEIL else 'top' if k in TOP else 'rug' if k in F.NO_COLLIDE else 'floor'
            r = dict(name=name, group=g, w=it.w, d=it.d, h=it.h, on=on, colors=COLORS.get(k, WOOD))
            if k in WALL or k in CEIL:
                r['y'] = {**WALL, **CEIL}[k]
            if k == 'sofa_corner':
                r['parts'] = F.corner_parts(False)
            if k in TINT2:
                r['tint2'] = 1
            if k in F.SURF_OF:
                r['surf'] = F.SURF_OF[k]
            if k in LIGHT:
                r['light'] = LIGHT[k]
            a = F.ACT.get(k)
            if a:
                class Q:       # only the two pure functions of the room solver are needed
                    pass
                r['act'] = dict(kind=a[0], label=a[1], tags=a[2])
                r['slots'] = [[round(v, 3) if not isinstance(v, str) else v for v in s] for s in F_ROOM.slot_defs(Q, it)]
                r['ap'] = [[round(p[2], 3), round(p[3], 3)] for p in F_ROOM.approaches(Q, it)]
            kinds[k] = r
    # one sits down in front of these; without a seat of their own the player stands
    kinds['computer']['slots'] = [[0, .67, -.27, 3.142, 'sit']]
    kinds['piano']['slots'], kinds['sewing_table']['slots'] = [[0, .52, .6, 3.142, 'sit']], [[0, .4, .6, 3.142, 'sit']]
    kinds['bunk_bed'].update(act=dict(kind='lie', label='Лечь', tags=['bed', 'own']), slots=[[0, .08, .5, 0, 'lie']], ap=kinds['bed_single']['ap'])
    data = dict(groups=[dict(id=g, name=n) for g, n, _ in GROUPS], kinds=kinds, tint=TINT,
                walls=[dict(id=a, name=b, tier=c) for a, b, c in WALLS], floors=[dict(id=a, name=b, tier=c) for a, b, c in FLOORS], wallColors=WALL_COLORS, floorColors=FLOOR_COLORS,
                limits=dict(placed=80, total=260, helpers=6))
    sold = set(json.load(open(os.path.join(ROOT, 'shared', 'economy.json'), encoding='utf8'))['goods']['furniture'])
    assert sold == set(kinds) - set(OLD), sold ^ set(kinds)
    with open(os.path.join(ROOT, 'shared', 'furnish.json'), 'w', encoding='utf8', newline='\n') as f:
        json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
    print(len(kinds), 'kinds')


F_ROOM = next(c for c in vars(F).values() if isinstance(c, type) and hasattr(c, 'slot_defs'))
if __name__ == '__main__':
    main()
