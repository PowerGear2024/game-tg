"""House plans that players choose from: python tools/worldgen/plansets.py [ids] -> shared/plans/index.json + shared/plans/<plan>.json

Every plan is a complete two-storey house of houses.py, compiled, furnished and proved by validate_buildings.py once with every porch.
A file holds the record without a place: ids start with '@/' instead of '<building>/', `porches` holds what each porch adds.
What a player may choose freely (roof, walls, colours) changes no wall and no collider, so nothing has to be proved again.
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import houses  # noqa: E402
from houses import H, P, house, st, tower, wing  # noqa: E402
from validate_buildings import validate  # noqa: E402

OUT = os.path.join(houses.os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), 'shared', 'plans')
S = st('european', 'plaster', 'stone', '#f7e7bd', '#6b4a2c', 'gable', 'x', 42, 'tile', '#c8462f', '#7a3f2a', 'cross', '#4f7a4a', over=.5)
PORCH = dict(canopy=P(w=2.2, d=1.2, roof='shed'), gable=P(w=2.8, d=1.6, roof='gable', rails=1), veranda=P(w=5.4, d=1.8, roof='shed', np=4, rails=1, c='entry-in'))
PORCH_NAME = dict(canopy='Козырёк', gable='Крыльцо с крышей', veranda='Веранда')
LISTS = ('levels', 'doors', 'stairs', 'features', 'furniture', 'lights', 'supports', 'colliders', 'interact')
FIRST = 901

PLANS = [
    ('compact', 'Компактный', 'Небольшой дом с большой гостиной и кладовой наверху.', dict(tpl='side', W=9.6, D=8.8, inter='scandi', chim=('roof', 1.2, -2), prof=dict(living='corner'))),
    ('family', 'Семейный', 'Гостиная и столовая по обе стороны прихожей, наверху кабинет.', dict(tpl='central', W=10.6, D=9.0, inter='warm', chim=('wall', 'living', 'left'), prof=dict(fireplace=1), ridge='x')),
    ('spacious', 'Просторный', 'Широкие комнаты и выступ на два этажа с большой спальней.', dict(tpl='central', W=12.0, D=9.6, inter='classic', chim=('roof', -1, -1.6), prof=dict(),
                                                                                                         ext=[wing('living', 'front', .12, .88, 1.3, up='bedroom_main')])),
    ('sunny', 'Солнечный', 'Боковая терраса на крыше гостиной и четыре комнаты наверху.', dict(tpl='side', W=11.4, D=9.2, inter='pastel', chim=('roof', 1, -2), prof=dict(round=1),
                                                                                                           ext=[wing('living', 'left', .05, .9, 1.6, roof='flat', deck='bedroom_main')])),
    ('corner', 'Угловой', 'Светлая гостиная с эркером-башенкой, столовая за ней.', dict(tpl='corner', W=11.0, D=9.2, inter='marine', chim=('roof', 1.2, -2.2), prof=dict(put=dict(living=['aquarium'])),
                                                                                                    ext=[tower('living', 'right', 'bedroom_main', 2.7, 1.15, 'cone', 1.3)])),
    ('balcony', 'С балконом', 'Главная спальня с балконом, кабинет рядом с ней.', dict(tpl='corner', W=10.6, D=9.0, inter='green', chim=('roof', 1.2, -2.2), prof=dict(plants=2), mir=1,
                                                                                                   balc=[dict(room='bedroom_main', w=3.0, d=1.2, mat='wood', flowers=True)])),
    ('wide', 'Широкий', 'Гостиная во всю ширину и лестница у окна.', dict(tpl='wide', W=11.2, D=9.0, inter='rustic', chim=('wall', 'living', 'left'), prof=dict(fireplace=1))),
    ('veranda', 'С зимним садом', 'Стеклянная пристройка для растений рядом со столовой.', dict(tpl='central', W=10.8, D=8.8, mir=1, inter='green', chim=('roof', -1.6, -1.6), prof=dict(plants=3),
                                                                                                          ext=[wing('dining', 'side', .1, .95, 2.0, roof='glass', new=('garden', 'greenhouse', 'Зимний сад', 'door'))])),
    ('cross', 'Крестовый', 'Всего две спальни, зато самые большие.', dict(tpl='cross', W=11.4, D=9.4, inter='modern', chim=('roof', 2, -1), prof=dict(living='corner'),
                                                                                      balc=[dict(room='bedroom_main', w=3.4, d=1.3, mat='glass')])),
    ('workshop', 'С большой кухней', 'Кухня с пристройкой, где поместится вся семья.', dict(tpl='wide', W=11.0, D=9.0, mir=1, inter='warm', chim=('roof', -1.4, -2.2), prof=dict(round=1),
                                                                                                    ext=[wing('dining', 'back', .1, .9, 1.6, roof='shed')])),
]

ROOFS = [('gable', 'Двускатная', 42), ('hip', 'Вальмовая', 32), ('halfhip', 'Полувальмовая', 44), ('gambrel', 'Ломаная', 60), ('mansard', 'Мансардная', 68), ('flat', 'Плоская', 2)]
ROOF_MAT = [('tile', 'Черепица'), ('slate', 'Сланец'), ('shingle', 'Дранка'), ('metal', 'Металл'), ('thatch', 'Камыш')]
WALLS = [('plaster', 'Штукатурка'), ('brick', 'Кирпич'), ('siding', 'Доска'), ('timber', 'Фахверк'), ('logs', 'Бревно'), ('stone', 'Камень'), ('panel', 'Панели')]


def drawing(rec):
    """The floor plan for the picture on the card: per storey [room type, x0, z0, x1, z1]."""
    return [[[r['type'], *(round(v, 2) for v in q)] for r in lv['rooms'] for q in r['rects']] for lv in rec['levels']]


def rounded(v):
    if isinstance(v, float):
        v = round(v, 3)
        return int(v) if v == int(v) else v
    if isinstance(v, dict):
        return {k: rounded(q) for k, q in v.items()}
    return [rounded(q) for q in v] if isinstance(v, (list, tuple)) else v


def make(n, key, spec):
    """-> (record without a place, {porch: extra things}, extents, errors)"""
    recs, ext, errors = {}, {}, []
    for pk, porch in PORCH.items():
        k = dict(spec)
        style = dict(S, roofRidge=k.pop('ridge', 'z' if k['tpl'] in ('side', 'cross') else 'x'))
        H.pop(n, None)
        houses._cache.pop(f'house_{n}', None)
        house(n, style=style, porch=dict(porch), comfort=3, **k)
        B = houses.generate_building(f'house_{n}')
        err, _ = validate(B)
        errors += [f'{pk}: {e}' for e in houses.build_errors(f'house_{n}') + err]
        recs[pk] = json.loads(json.dumps(rounded(B), ensure_ascii=False).replace(f'"house_{n}/', '"@/').replace(f'"house_{n}"', '"@"'))
        ext[pk] = houses.site_info(f'house_{n}')['extent']
    first = recs['canopy']
    out = {k: first[k] for k in ('w', 'd', 'comfort', 'rooms_count', 'floors_count', 'style')}
    extra = {pk: {} for pk in PORCH}
    for l in LISTS:
        if len({json.dumps(r[l], sort_keys=True) for r in recs.values()}) == 1:
            out[l] = first[l]
            continue
        if l in ('levels', 'doors', 'stairs', 'furniture'):
            errors.append(f'{l} depend on the porch')
        # what all have is the house, the rest is the porch; names are given anew so that the common part stays common
        bare = lambda o: json.dumps({k: v for k, v in o.items() if k != 'id'}, sort_keys=True, ensure_ascii=False)
        common = set.intersection(*({bare(o) for o in r[l]} for r in recs.values()))
        out[l] = [o for o in first[l] if bare(o) in common]
        for pk, r in recs.items():
            add = [dict(o) for o in r[l] if bare(o) not in common]
            for i, o in enumerate(add):
                if 'id' in o:
                    o['id'] = f'@/porch_{l[0]}{i + 1}'
            extra[pk][l] = add
    return out, extra, ext, errors


def main(only=()):
    os.makedirs(OUT, exist_ok=True)
    index, bad = [], 0
    for i, (key, name, text, spec) in enumerate(PLANS):
        if only and key not in only:
            continue
        rec, extra, ext, err = make(FIRST + i, key, spec)
        print(f'{key:10s}', 'OK ' if not err else 'BAD', len(rec['furniture']), 'pieces', {k: sum(map(len, v.values())) for k, v in extra.items()}, ext['veranda'])
        for e in err[:10]:
            print('     -', e)
        bad += bool(err)
        data = json.dumps(dict(id=key, **rec, porches=extra), ensure_ascii=False, separators=(',', ':'))
        with open(os.path.join(OUT, key + '.json'), 'w', encoding='utf8', newline='\n') as f:
            f.write(data)
        index.append(dict(id=key, name=name, text=text, w=rec['w'], d=rec['d'], m2=round(rec['w'] * rec['d'] * 2), rooms=rec['rooms_count'], extent=ext, draw=drawing(rec)))
    if not only and not bad:
        data = dict(plans=index, porches=[dict(id=k, name=v) for k, v in PORCH_NAME.items()], roofs=[dict(id=a, name=b, pitch=c) for a, b, c in ROOFS],
                    roofMats=[dict(id=a, name=b) for a, b in ROOF_MAT], walls=[dict(id=a, name=b) for a, b in WALLS])
        with open(os.path.join(OUT, 'index.json'), 'w', encoding='utf8', newline='\n') as f:
            json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
    return bad


if __name__ == '__main__':
    sys.exit(1 if main(sys.argv[1:]) else 0)
