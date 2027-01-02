"""42 private houses + dispatcher for all buildings.

    generate_building(id) -> Building (CONTRACT §2, local coords)      site_info(id) -> {w,d,clear}
"""
import copy
import json
import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from furnish import Furnisher, Home, Theme  # noqa: E402
from plans import (EXT, FLOOR, NV, TEMPLATES, aabb, compile_spec, ext_rect, mirror_x, overlap, r3, room_side)  # noqa: E402

PI = math.pi

# ---------------------------------------------------------------- interiors
# walls per room type, floors, furniture theme
INTERIORS = {
    'warm': dict(walls=dict(living='#f0dcb8', kitchen='#f3e3c3', dining='#eed3a8', hall='#e9cfa6', corridor='#ecd8b4', bedroom_main='#e6cdb4', bedroom_2='#dfe0c4', study='#d9c19a', bath='#cfe3e4'),
                 floors=('wood', '#a86f3e', '#8f5c33'), th=dict(wood='#a9713f', wood2='#6f4526', fabric='#9a5b3f', fabric2='#e2b765', accent='#b8432f', kitchen='#e9d3a6', top='#7a5230', bed='#b8503b')),
    'rustic': dict(walls=dict(living='#c99c66', kitchen='#d2a873', dining='#c79a62', hall='#c0925c', corridor='#c99f6c', bedroom_main='#d3ab78', bedroom_2='#d8b689', study='#b98b58', bath='#d9cdb8'),
                   floors=('wood', '#8a5a33', '#6f4526'), th=dict(wood='#9a6334', wood2='#5b3a20', fabric='#7c5a44', fabric2='#c98d3d', accent='#a43a2a', kitchen='#b57d45', top='#4f3a2b', rug='#a8402f',
                                                                bed='#8e3f33')),
    'scandi': dict(walls=dict(living='#f2efe8', kitchen='#eef1ee', dining='#f3ead9', hall='#e8e6df', corridor='#efece4', bedroom_main='#dfe6e8', bedroom_2='#f0e2d6', study='#dbe2da', bath='#d9e8ea'),
                   floors=('wood', '#d2ae7c', '#c29c68'), th=dict(wood='#d8b482', wood2='#a98455', fabric='#7f97a3', fabric2='#e8c26a', accent='#4f7f91', kitchen='#f4f2ec', top='#c99f6b', bed='#87a6b5')),
    'modern': dict(walls=dict(living='#e4e2dd', kitchen='#d9dde0', dining='#e9e2d6', hall='#cfd3d6', corridor='#dedfdd', bedroom_main='#cfd6de', bedroom_2='#d8dccb', study='#c3cbd3', bath='#c9d8dd'),
                   floors=('parquet', '#9b8268', '#7f6a55'), th=dict(wood='#6d5545', wood2='#3b3734', fabric='#4d5866', fabric2='#e08a3c', accent='#e0703a', kitchen='#3f4a55', top='#d9d4ca', appliance='#c4c8cc',
                                                                  bed='#53708c', rug='#c9b79a')),
    'pastel': dict(walls=dict(living='#f6ddd3', kitchen='#dff0e3', dining='#fbe8c8', hall='#f3e2ee', corridor='#f0e6f0', bedroom_main='#f3d3dc', bedroom_2='#d5e6f5', study='#e5dcf3', bath='#d2eeea'),
                   floors=('wood', '#c79a6b', '#b58657'), th=dict(wood='#e6cfae', wood2='#b98d63', fabric='#d98a96', fabric2='#f3d98a', accent='#e07a8b', kitchen='#a9d3c0', top='#e8d3b0', bed='#e79bab')),
    'green': dict(walls=dict(living='#d6dfb8', kitchen='#eee6c0', dining='#e2dca8', hall='#ccd6ab', corridor='#dbe2c1', bedroom_main='#c9dcc0', bedroom_2='#f0e0b4', study='#bccba0', bath='#d3e8dd'),
                  floors=('wood', '#a2703f', '#885b32'), th=dict(wood='#b07a45', wood2='#6b4a2a', fabric='#5f7f4a', fabric2='#e6c05f', accent='#4e7d3a', kitchen='#8fae72', top='#8a5f38', bed='#6e9a5a')),
    'marine': dict(walls=dict(living='#d5e6ee', kitchen='#eef3f0', dining='#f2ead2', hall='#c5dbe6', corridor='#dfeaf0', bedroom_main='#bcd6e4', bedroom_2='#f3e6c6', study='#aecbdb', bath='#cbe7ee'),
                   floors=('wood', '#b98d5c', '#a27748'), th=dict(wood='#b88a57', wood2='#5c4a3a', fabric='#3f6e92', fabric2='#f1e2b8', accent='#c8463a', kitchen='#5f93b0', top='#cba774', bed='#3d749b')),
    'classic': dict(walls=dict(living='#b9524a', kitchen='#ead9b8', dining='#7f9a86', hall='#d8c39c', corridor='#dccba8', bedroom_main='#8aa0b8', bedroom_2='#d9b9a0', study='#6f8c78', bath='#dfe6df'),
                    floors=('parquet', '#8d5a34', '#74482a'), th=dict(wood='#7a4a2a', wood2='#4b2d1a', fabric='#3f5f55', fabric2='#d6a94f', accent='#8f2f2f', kitchen='#d8c398', top='#5a3a24', bed='#7a2f3a',
                                                                   rug='#8f2f2f')),
    'violet': dict(walls=dict(living='#cdbfe0', kitchen='#e6e0ee', dining='#e9d3c5', hall='#b9abd0', corridor='#d5cbe4', bedroom_main='#a99bcb', bedroom_2='#f0d9b8', study='#8f84b5', bath='#cfdcec'),
                   floors=('parquet', '#8a6650', '#6f5040'), th=dict(wood='#8a5f49', wood2='#43323f', fabric='#6a4f94', fabric2='#f0a24a', accent='#e2574c', kitchen='#5d5480', top='#d8c7b0', bed='#6b57a0',
                                                                  rug='#d9a441')),
}


def room_paint(iname, tileC='#d9d3c4'):
    it = INTERIORS[iname]
    fm, f0, f1 = it['floors']

    def f(t, key, L):
        w = it['walls'].get(t, it['walls']['hall'])
        if t == 'bath':
            return 'tile', '#e4ecec' if L else '#d7e2e4', w
        if t == 'kitchen':
            return ('checker' if iname in ('warm', 'pastel', 'classic', 'marine') else 'tile'), tileC, w
        if t == 'hall':
            return ('stone' if iname in ('rustic', 'green', 'warm') else fm), ('#b3a48e' if iname in ('rustic', 'green', 'warm') else f1), w
        if t in ('greenhouse', 'workshop', 'storage') and L == 0:
            return 'stone', '#a9a192', '#dfe3cf' if t == 'greenhouse' else '#d2c4a8'
        if t in ('bedroom_main', 'bedroom_2') and iname in ('pastel', 'modern', 'violet', 'marine'):
            return 'carpet', it['th'].get('rug', it['th']['fabric2']) if iname == 'violet' else '#d8cbb6', w
        return fm, f1 if L else f0, w
    return f


# ---------------------------------------------------------------- house table
H = {}


def house(n, **k):
    H[n] = k


def st(family, wall, base, wc, tc, roof, ridge, pitch, mat, rc, door, win, shut=None, over=.45, **k):
    return dict(family=family, wall=wall, wallBase=base, wallColor=wc, trimColor=tc, roof=roof, roofRidge=ridge, roofPitch=pitch, roofMat=mat, roofColor=rc, overhang=over,
                doorColor=door, shutters=bool(shut), shutterColor=shut or tc, windowStyle=win, **k)


def wing(room, side, f0, f1, depth, up=None, roof='gable', new=None, **k):
    return dict(k='wing', room=room, side=side, f0=f0, f1=f1, depth=depth, up=up, roof=roof, new=new, **k)


def tower(room, side, up, size=2.8, out=1.25, roof='pyramid', h=1.2):
    """corner tower: side is the corner 'left' or 'right' on the front"""
    return dict(k='tower', room=room, side=side, up=up, size=size, out=out, roof=roof, h=h)


P = dict  # porch params
house(1, tpl='central', W=11.6, D=9.4, name='Дом Анны', style=st('family', 'siding', 'stone', '#f2ead9', '#ffffff', 'crossgable', 'x', 38, 'slate', '#4f6f8f', '#2f6f8a', 'grid', '#3f7390'),
      ext=[wing('living', 'front', .12, .88, 1.3, up='bedroom_main')], porch=P(w=3.0, d=1.6, roof='gable', mat='wood', rails=1), chim=('roof', -.9, -1.6), flowers=1,
      inter='scandi', prof=dict(kids='teen', second_items=['guitar_stand'], put=dict(study=['bookshelf']), living='corner'), comfort=4)
house(2, tpl='side', W=11.2, D=9.0, mir=1, name='Дом Бориса', style=st('european', 'brick', 'stone', '#b5654a', '#efe3cc', 'gable', 'z', 42, 'tile', '#6b3f35', '#27445e', 'cross', '#27445e'),
      porch=P(w=2.6, d=1.5, roof='shed', mat='stone'), chim=('wall', 'living', 'front2'), balc=[dict(room='bedroom_main', w=2.6, d=1.15, mat='iron')], inter='classic',
      prof=dict(put=dict(living=['pet_bed', 'pet_bowl'], storage=['weights', 'treadmill'])), comfort=3)
house(3, tpl='central', W=11.0, D=9.2, mir=1, name='Дом Веры', style=st('european', 'timber', 'stone', '#f3e4c4', '#6b4326', 'crossgable', 'x', 48, 'tile', '#c0442f', '#7a3d22', 'cross', '#4f7a4a'),
      jetty=.45, bay=[('dining', 'front')], porch=P(w=2.2, d=1.2, roof='gable'), chim=('wall', 'living', 'left'), flowers=2, inter='warm',
      prof=dict(kids='small', fireplace=1, put=dict(study=['bookshelf', 'bookshelf'], corridor=['bookshelf'])), comfort=4)
house(4, tpl='wide', W=11.4, D=9.4, name='Дом Григория', style=st('country', 'stone', 'stone', '#b9a68a', '#6a4a30', 'halfhip', 'x', 40, 'tile', '#8c4a36', '#5a3a22', 'cross'),
      ext=[wing('living', 'left', .1, .95, 2.4, roof='shed')], garage=('right', 'back', 3.0, 4.6), porch=P(w=2.4, d=1.6, roof='shed', mat='stone'), chim=('roof', -2.6, .6), inter='rustic',
      prof=dict(kids='teen', fireplace=1, put=dict(study=['tool_cabinet'])), comfort=3, feats=[dict(kind='cellarhatch', side='back', at=.3)])
house(5, tpl='side', W=9.9, D=9.0, name='Дом Дарьи', style=st('cottage', 'plaster', 'brick', '#f4c9c0', '#ffffff', 'gambrel', 'z', 62, 'shingle', '#8a4b5c', '#d9665f', 'arched', '#ffffff'),
      porch=P(w=2.2, d=1.3, roof='arched'), balc=[dict(room='bedroom_main', w=2.4, d=1.1, mat='iron', flowers=True)], flowers=1, chim=('roof', 1.2, -2), inter='pastel',
      prof=dict(vanity=True, round=1, put=dict(storage=['sewing_table', 'wardrobe'])), comfort=3)
house(6, tpl='corner', W=11.8, D=9.6, name='Дом Егора', style=st('terrace', 'plaster', 'stone', '#f2c879', '#fff3dc', 'hip', 'x', 26, 'tile', '#c8613a', '#3f6f5a', 'arched', '#3f7f6a', over=.6),
      ext=[wing('kitchen', 'back', 0, 1, 1.9, roof='shed')], pergola=dict(side='front', room='living', w=5.0, d=2.4), porch=P(w=2.6, d=1.4, roof='flat', mat='stone'), chim=('roof', 1.4, -3.2), flowers=1,
      inter='warm', prof=dict(kitchen='I', winerack=1, put=dict(dining=['wine_rack'])), comfort=4)
house(7, tpl='wide', W=11.0, D=9.0, mir=1, name='Дом Александра', style=st('country', 'siding', 'brick', '#7f9a8c', '#efe6d2', 'gable', 'x', 36, 'metal', '#a2412f', '#c98a2e', 'grid', None),
      garage=('left', 'front', 3.3, 5.4), porch=P(w=5.6, d=1.7, roof='shed', np=4, c='entry-in', rails=1), chim=('roof', 1.8, -1.4), inter='rustic', feats=[dict(kind='vane', at=(.3, 0))],
      prof=dict(fireplace=1, put=dict(study=['workbench'], living=['aquarium'], hall=['crate'])), comfort=3)
house(8, tpl='corner', W=10.8, D=9.2, mir=1, name='Дом Михаила', style=st('cottage', 'siding', 'stone', '#4f86a8', '#fbf6ea', 'gable', 'z', 44, 'shingle', '#3c4f63', '#c8463a', 'cross', '#fbf6ea'),
      feats=[dict(kind='tower', base='roof', at=(-.28, .15), w=1.7, d=1.7, h=2.6, roof='cone', role='lighthouse')], porch=P(w=3.2, d=1.8, roof='gable', rails=1),
      balc=[dict(room='bedroom_main', w=3.4, d=1.4, mat='wood', posts=1)], chim=('roof', 1.6, -2.4), inter='marine',
      prof=dict(kids='small', put=dict(living=['aquarium', 'barrel'], study=['telescope'])), comfort=3)
house(9, tpl='central', W=10.6, D=8.6, name='Дом Зои', style=st('cottage', 'logs', 'stone', '#b07a48', '#f3e6c8', 'halfhip', 'x', 46, 'thatch', '#b8934f', '#4f7a8c', 'cross', '#5f93a8', over=.7),
      porch=P(w=6.4, d=1.8, roof='shed', np=4, rails=1), chim=('wall', 'living', 'left'), flowers=2, inter='rustic',
      prof=dict(fireplace=1, grandclock=1, plants=2, put=dict(living=['pet_bed', 'pet_bowl'], dining=['sewing_table'])), comfort=3)
house(10, tpl='side', W=12.5, D=10.4, name='Дом Игоря', style=st('modern', 'panel', 'stone', '#f1efe9', '#3a3f45', 'flat', 'x', 2, 'membrane', '#5a5f64', '#c0793a', 'panorama', over=.55),
      setback=(('bedroom_main', 'study'), 1.55, dict(room='bedroom_main', w='full', mat='glass')), garage=('right', 'front', 3.6, 5.8), porch=P(w=3.0, d=1.8, roof='flat', mat='stone'),
      feats=[dict(kind='solar', count=8, at=(-.1, -.25))], inter='modern', prof=dict(kids='teen', living='corner', island=True, put=dict(study=['bookshelf'], living=['piano'])), comfort=5)
house(11, tpl='cross', W=11.4, D=9.4, name='Дом Ксении', style=st('balcony', 'plaster', 'stone', '#9cc29a', '#6b4a2c', 'gable', 'z', 40, 'tile', '#b8512f', '#6b4a2c', 'cross', '#4f6f42'),
      balc=[dict(room='corridor', w=3.6, d=1.5, mat='wood', posts=1, flowers=True)], porch=P(w=3.6, d=1.7, roof='none'), chim=('roof', 2.4, -.8), flowers=1, inter='green',
      prof=dict(put=dict(living=['bookshelf'])), comfort=3)
house(12, tpl='corner', W=11.2, D=9.2, name='Дом Марии', style=st('country', 'timber', 'brick', '#f7e7bd', '#8a5a33', 'crossgable', 'x', 45, 'tile', '#c5502f', '#4f8a4a', 'grid', '#6fa35a'),
      ext=[wing('living', 'right', .15, .85, 2.7, roof='glass', new=('garden', 'greenhouse', 'Зимний сад', 'arch'))], pergola=dict(side='back', room='dining', w=3.0, d=2.2),
      porch=P(w=2.3, d=1.4, roof='gable'), chim=('roof', .8, -2.0), flowers=2, inter='green', prof=dict(plants=3, round=1, put=dict(living=['pet_bed', 'pet_bowl'])), comfort=4)
house(13, tpl='side', W=11.6, D=9.4, mir=1, name='Дом Леонида', style=st('country', 'siding', 'stone', '#b5382c', '#fbf3e2', 'gambrel', 'x', 60, 'shingle', '#4e4a48', '#fbf3e2', 'cross', '#fbf3e2'),
      porch=P(w=8.6, d=1.9, roof='shed', np=5, rails=1, c=0), chim=('wall', 'living', 'side'), feats=[dict(kind='vane', at=(0, 0)), dict(kind='annex', side='back', at=.75, w=2.4, d=1.5, h=2.1)], inter='rustic',
      prof=dict(kids='teen', fireplace=1, put=dict(living=['pet_bed', 'pet_bowl'], storage=['sewing_table'])), comfort=3)
house(14, tpl='cross', W=11.8, D=9.8, mir=1, name='Дом Нины', style=st('european', 'timber', 'stone', '#f0d6a4', '#5f3b22', 'halfhip', 'z', 50, 'tile', '#a84a2c', '#8c4a26', 'cross', '#a8452f'),
      ext=[wing('kitchen', 'left', .05, .8, 2.0, roof='gable')], bay=[('living', 'front')], porch=P(w=2.3, d=1.5, roof='gable'), chim=('wall', 'kitchenwing', 0), flowers=1, inter='warm',
      prof=dict(kids='teen', kitchen='L', island=True, put=dict(living=['bookshelf'])), comfort=4)
house(15, tpl='wide', W=11.8, D=8.8, name='Дом Олега', style=st('terrace', 'brick', 'none', '#c97b4a', '#f4ead6', 'shed', 'x', 16, 'metal', '#4d5a66', '#2f5d7c', 'plain'),
      ext=[wing('living', 'front', 0, .72, 2.1, roof='flat', deck='bedroom_main')], garage=('right', 'back', 3.4, 5.2), porch=P(w=2.4, d=1.5, roof='flat'), chim=('roof', 1, -2), inter='scandi',
      prof=dict(put=dict(study=['weights'])), comfort=3)
house(16, tpl='central', W=10.4, D=9.0, name='Дом Полины', style=st('balcony', 'plaster', 'stone', '#c3b1dc', '#fdf8f0', 'mansard', 'x', 68, 'slate', '#5b5f86', '#7a5aa0', 'arched', '#7a6aa8'),
      balc=[dict(room='corridor', w=2.8, d=1.3, mat='iron', flowers=True)], porch=P(w=2.8, d=1.4, roof='none'), ext=[wing('study', 'left', .08, .95, 2.3, roof='glass', new=('garden', 'greenhouse', 'Цветочная', 'arch'))],
      chim=('roof', 1.5, -2), flowers=2, inter='pastel', prof=dict(plants=3, vanity=True, put=dict(living=['pet_bed', 'pet_bowl'])), comfort=4)
house(17, tpl='corner', W=11.0, D=9.4, name='Дом Романа', style=st('modern', 'panel', 'none', '#33475e', '#e9e3d6', 'shed', 'z', 14, 'metal', '#2b3036', '#e0913a', 'panorama', over=.5),
      ext=[wing('living', 'front', 0, 1, 1.5, up='bedroom_main', roof='shed')], porch=P(w=2.5, d=1.5, roof='flat', mat='wood'), feats=[dict(kind='solar', count=6, at=(-.2, -.2))], inter='modern',
      prof=dict(living='corner', put=dict(study=['weights', 'treadmill'])), comfort=4)
house(18, tpl='side', W=11.4, D=9.4, name='Дом Светланы', style=st('family', 'siding', 'brick', '#e9f0ec', '#4f9a94', 'crossgable', 'z', 40, 'shingle', '#4a7f86', '#e0694f', 'grid', '#4f9a94'),
      ext=[wing('living', 'left', .05, .9, 1.6, roof='gable')], porch=P(w=3.0, d=1.6, roof='gable', rails=1), chim=('roof', -1, -2), flowers=1, inter='pastel',
      prof=dict(kids='small', put=dict(bedroom_2=['toys'])), comfort=4)
house(19, tpl='wide', W=10.4, D=8.6, name='Дом Петра', style=st('cottage', 'logs', 'stone', '#8f5c33', '#d9b27a', 'gable', 'x', 42, 'shingle', '#5d6b4a', '#3f5f3a', 'cross', '#3f6a45', over=.7),
      porch=P(w=4.8, d=1.9, roof='gable', np=3, rails=1, c='entry-in'), chim=('wall', 'living', 'left'), inter='rustic',
      prof=dict(fireplace=1, grandclock=1, put=dict(living=['pet_bed', 'pet_bowl', 'bookshelf'])), comfort=2, feats=[dict(kind='annex', side='right', at=.75, w=1.3, d=2.6, h=1.9)])
house(20, tpl='cross', W=11.6, D=9.2, name='Дом Тимура', style=st('modern', 'siding', 'stone', '#b98654', '#2f3438', 'butterfly', 'z', 12, 'metal', '#3d444a', '#2f3438', 'panorama', over=.6),
      garage=('left', 'front', 3.2, 5.0), porch=P(w=2.6, d=1.7, roof='flat', mat='stone'), balc=[dict(room='bedroom_main', w=3.6, d=1.4, mat='glass')], inter='modern',
      prof=dict(put=dict(living=['weights'])), comfort=3)
house(21, tpl='side', W=10.8, D=9.2, mir=1, name='Дом Ульяны', style=st('cottage', 'plaster', 'stone', '#5fb3b0', '#ffe9b8', 'crossgable', 'x', 50, 'tile', '#e0703a', '#d94f6a', 'cross', '#f2b43c'),
      ext=[wing('living', 'side', .05, .95, 2.8, roof='glass', new=('atelier', 'workshop', 'Мастерская', 'arch'))], porch=P(w=2.2, d=1.3, roof='arched'), balc=[dict(room='bedroom_main', w=2.6, d=1.2, mat='wood', flowers=True)],
      chim=('roof', -1.8, -2.2), inter='violet', prof=dict(workshop='art', put=dict(storage=['easel'])), comfort=3)
house(22, tpl='corner', W=11.6, D=9.4, mir=1, name='Дом Фёдора и Тамары', style=st('european', 'stone', 'stone', '#cbbb9c', '#7a5636', 'hip', 'x', 40, 'slate', '#56657a', '#6a3626', 'arched', '#7a3a2c'),
      ext=[tower('living', 'right', 'bedroom_main', 2.9, 1.3, 'cone', 1.4)], porch=P(w=2.4, d=1.5, roof='gable', mat='stone'), chim=('roof', 1.2, -2.4), inter='classic',
      prof=dict(fireplace=1, grandclock=1, put=dict(living=['bird_cage'], dining=['sewing_table'], study=['chess_table'])), comfort=4)
house(23, tpl='central', W=10.8, D=8.8, mir=1, name='Дом Харитона', style=st('cottage', 'stone', 'stone', '#a9a08c', '#5c6e3c', 'gable', 'x', 48, 'thatch', '#a88a4a', '#5c7a3c', 'cross', '#6b8a45', over=.75),
      ext=[wing('kitchen', 'side', .1, .95, 2.4, roof='glass', new=('garden', 'greenhouse', 'Теплица', 'door'))], porch=P(w=3.0, d=1.6, roof='gable'), chim=('wall', 'living', 'side'), flowers=2, inter='green',
      prof=dict(fireplace=1, plants=3), comfort=3)
house(24, tpl='wide', W=11.6, D=9.6, mir=1, name='Дом Цветаны', style=st('european', 'timber', 'brick', '#f5efe0', '#7c2f2a', 'crossgable', 'z', 52, 'slate', '#5e4a5e', '#7c2f2a', 'grid', '#7c2f2a'),
      ext=[tower('living', 'left', 'bedroom_main', 2.8, 1.2, 'pyramid', 1.6)], porch=P(w=2.4, d=1.6, roof='shed'), chim=('roof', -1.5, -2.2), inter='classic',
      prof=dict(put=dict(living=['bookshelf', 'bookshelf', 'pet_bed', 'pet_bowl'], study=['bookshelf', 'bookshelf', 'telescope'], corridor=['bookshelf'])), comfort=4)
house(25, tpl='central', W=12.2, D=9.8, name='Дом Эммы', style=st('balcony', 'timber', 'stone', '#efe0c6', '#5a3620', 'halfhip', 'z', 36, 'shingle', '#7a4a34', '#5a3620', 'grid', '#8c3f2c', over=.95),
      balc=[dict(room='corridor', w='wide', d=1.4, mat='wood', posts=1, flowers=True)], porch=P(w=3.2, d=1.8, roof='none'), chim=('wall', 'living', 'left'), flowers=1, inter='warm',
      prof=dict(fireplace=1, chandelier=1, winerack=1, put=dict(dining=['wine_rack'], study_2=['sewing_table'])), comfort=5)
house(26, tpl='wide', W=11.2, D=9.2, name='Дом Юлии', style=st('country', 'siding', 'brick', '#f0cf6a', '#ffffff', 'gambrel', 'z', 60, 'shingle', '#6f4a3a', '#4a7f9a', 'cross', '#ffffff'),
      porch=P(w=6.0, d=1.8, roof='shed', np=4, rails=1, c='entry-in'), chim=('roof', 1.5, -2), ext=[wing('dining', 'back', .05, .9, 1.7, roof='shed')], inter='warm',
      prof=dict(kids='small', put=dict(study=['sewing_table'])), comfort=3)
house(27, tpl='side', W=9.6, D=9.4, mir=1, name='Дом Якова', style=st('terrace', 'brick', 'brick', '#8f4b3c', '#e8dcc6', 'mansard', 'x', 70, 'slate', '#3f4a58', '#d8a13a', 'grid'),
      bay=[('living', 'front')], porch=P(w=2.0, d=1.2, roof='flat', mat='stone'), chim=('roof', 2, -1), balc=[dict(room='bedroom_2', side='back', w=2.4, d=1.2, mat='iron')], inter='scandi',
      prof=dict(put=dict(storage=['treadmill'])), comfort=2)
house(28, tpl='corner', W=10.4, D=8.8, name='Дом Кирилла', style=st('modern', 'panel', 'brick', '#e07b3f', '#3b3f44', 'butterfly', 'x', 13, 'metal', '#50585f', '#33383d', 'plain', over=.5),
      garage=('right', 'back', 3.2, 4.8), porch=P(w=2.3, d=1.4, roof='flat'), inter='modern', prof=dict(put=dict(living=['guitar_stand'], study=['workbench'])), comfort=2)
house(29, tpl='cross', W=11.2, D=9.0, name='Дом Лидии', style=st('cottage', 'timber', 'stone', '#f6d9c2', '#7a4a2a', 'gable', 'x', 50, 'thatch', '#c09a52', '#a8543a', 'cross', '#c0705a', over=.65),
      jetty=.4, porch=P(w=2.2, d=1.2, roof='none'), chim=('wall', 'kitchen', 'left'), flowers=2, inter='warm',
      prof=dict(round=1, plants=2, put=dict(living=['pet_bed', 'pet_bowl', 'sewing_table'])), comfort=3)
house(30, tpl='wide', W=11.4, D=9.2, name='Дом Максима', style=st('balcony', 'panel', 'brick', '#6b5a94', '#f3d9a0', 'shed', 'x', 18, 'metal', '#3a3550', '#f0a030', 'plain', over=.55),
      balc=[dict(room='bedroom_main', w=4.2, d=1.5, mat='glass', posts=1)], porch=P(w=2.4, d=1.5, roof='flat'), inter='violet',
      prof=dict(living='corner', put=dict(living=['piano', 'guitar_stand'], study=['guitar_stand', 'bookshelf'])), comfort=4)
# --- player homes
house(31, tpl='central', W=10.8, D=9.0, style=st('european', 'timber', 'stone', '#f4e3be', '#70462a', 'gable', 'x', 48, 'tile', '#c4452e', '#6b3f22', 'cross', '#b5452f'),
      dorm=2, porch=P(w=2.6, d=1.5, roof='gable'), chim=('wall', 'living', 'left'), flowers=2, inter='warm', prof=dict(fireplace=1), comfort=3)
house(32, tpl='side', W=10.8, D=9.0, style=st('european', 'timber', 'brick', '#dfe7ea', '#3f4f5f', 'crossgable', 'z', 48, 'slate', '#3f6288', '#2f4a66', 'grid', '#3f6288'),
      ext=[wing('living', 'front', 0, .5, 1.3, up='bedroom_main')], porch=P(w=2.6, d=1.5, roof='shed'), chim=('roof', 1, -2), flowers=1, inter='marine', prof=dict(put=dict(living=['aquarium'])), comfort=3)
house(33, tpl='corner', W=11.0, D=9.0, style=st('cottage', 'logs', 'stone', '#a86f3e', '#f0dfb8', 'crossgable', 'x', 44, 'shingle', '#7f3b2c', '#8a4a26', 'cross', '#a5402c', over=.65),
      porch=P(w=3.4, d=1.8, roof='gable', rails=1), chim=('roof', 1.2, -2.2), dorm=1, inter='rustic', prof=dict(fireplace=1), comfort=3)
house(34, tpl='wide', W=11.0, D=9.0, style=st('balcony', 'plaster', 'stone', '#f7ead2', '#7a4f2e', 'gable', 'z', 42, 'tile', '#3f6f9a', '#8a5a33', 'cross', '#3f6f9a'),
      balc=[dict(room='bedroom_main', w=3.8, d=1.4, mat='wood', posts=1, flowers=True)], porch=P(w=2.4, d=1.5, roof='shed'), chim=('wall', 'living', 'left'), flowers=1, inter='scandi',
      prof=dict(fireplace=1), comfort=3)
house(35, tpl='cross', W=11.4, D=9.2, style=st('family', 'plaster', 'brick', '#f2b98a', '#fff6e6', 'hip', 'x', 36, 'tile', '#a5432f', '#4f7f5a', 'arched', '#5f8f6a'),
      bay=[('living', 'front')], porch=P(w=2.4, d=1.6, roof='arched'), balc=[dict(room='corridor', w=2.0, d=1.1, mat='iron')], chim=('roof', 2, -1), inter='pastel', prof=dict(), comfort=3)
house(36, tpl='central', W=11.2, D=9.2, mir=1, style=st('country', 'siding', 'stone', '#8fb7c9', '#ffffff', 'gambrel', 'x', 60, 'shingle', '#5a5248', '#f0b63c', 'grid', '#ffffff'),
      porch=P(w=8.4, d=1.8, roof='shed', np=5, rails=1, c=0), chim=('roof', 1.6, -1.5), dorm=2, inter='marine', prof=dict(put=dict(study=['telescope'])), comfort=3)
house(37, tpl='side', W=11.2, D=9.2, mir=1, style=st('modern', 'panel', 'stone', '#ece7dc', '#8a5f3a', 'shed', 'x', 15, 'metal', '#454c52', '#8a5f3a', 'panorama', over=.6),
      ext=[wing('living', 'front', .02, .6, 1.8, roof='flat', deck='bedroom_main')], porch=P(w=2.6, d=1.6, roof='flat'), feats=[dict(kind='solar', count=6, at=(0, -.2))], inter='modern',
      prof=dict(living='corner'), comfort=3)
house(38, tpl='corner', W=11.0, D=9.4, mir=1, style=st('european', 'stone', 'stone', '#d6c6a4', '#5f4630', 'crossgable', 'z', 50, 'tile', '#b84a30', '#3f5a72', 'arched', '#3f5a72'),
      ext=[tower('living', 'left', 'bedroom_main', 2.7, 1.15, 'cone', 1.3)], porch=P(w=2.4, d=1.5, roof='gable', mat='stone'), chim=('roof', -1, -2.4), flowers=1, inter='classic', prof=dict(), comfort=3)
house(39, tpl='wide', W=10.8, D=8.8, mir=1, style=st('cottage', 'plaster', 'stone', '#cfe0b0', '#7d5531', 'halfhip', 'x', 48, 'thatch', '#b58f4c', '#7a4a8a', 'cross', '#8a5fa0', over=.7),
      bay=[('living', 'front')], porch=P(w=2.4, d=1.4, roof='gable'), chim=('wall', 'living', 'side'), flowers=2, inter='green', prof=dict(fireplace=1, plants=2), comfort=3)
house(40, tpl='cross', W=11.8, D=9.4, mir=1, style=st('balcony', 'brick', 'stone', '#a85a44', '#f0e4cc', 'gable', 'x', 44, 'slate', '#46505c', '#e8dcc0', 'grid', '#46505c'),
      balc=[dict(room='bedroom_main', w=4.0, d=1.4, mat='wood', posts=1)], porch=P(w=2.6, d=1.6, roof='shed'), chim=('roof', -2, -1), dorm=2, inter='classic', prof=dict(chandelier=1), comfort=3)
house(41, tpl='central', W=10.6, D=9.0, style=st('terrace', 'plaster', 'stone', '#e9a35f', '#fff0d2', 'hip', 'z', 28, 'tile', '#9a3f2a', '#2f6f73', 'arched', '#2f7f83', over=.6),
      ext=[wing('living', 'left', .05, .8, 2.3, roof='flat', deck='bedroom_main')], porch=P(w=3.0, d=1.6, roof='flat', mat='stone'), pergola=dict(side='front', room='dining', w=3.2, d=2.0), flowers=1,
      inter='warm', prof=dict(round=1), comfort=3)
house(42, tpl='side', W=11.4, D=9.4, style=st('family', 'siding', 'brick', '#d9e4c8', '#4f6b4a', 'crossgable', 'x', 46, 'shingle', '#4f6b4a', '#c0503a', 'cross', '#4f6b4a'),
      ext=[wing('living', 'left', .1, .95, 1.8, roof='gable')], porch=P(w=5.6, d=1.7, roof='shed', np=4, rails=1, c='left-of-entry'), dorm=2, chim=('roof', -2, -1.6), flowers=1, inter='green', prof=dict(), comfort=3)
# --- building plots: player homes that appear once the mayor permits the construction
house(43, tpl='wide', W=11.4, D=9.4, style=st('european', 'timber', 'stone', '#fbf0d8', '#2f5a56', 'gable', 'z', 54, 'tile', '#2f7a72', '#c98d2f', 'cross', '#d8a13a', over=.55),
      ext=[wing('dining', 'back', .1, .9, 1.6, roof='shed')], balc=[dict(room='bedroom_main', w=2.8, d=1.2, mat='wood', flowers=True)], porch=P(w=2.6, d=1.6, roof='gable'), chim=('wall', 'living', 'left'),
      flowers=2, inter='warm', prof=dict(fireplace=1), comfort=3)
house(44, tpl='corner', W=11.4, D=9.4, style=st('cottage', 'logs', 'brick', '#c08a52', '#4c3322', 'halfhip', 'z', 46, 'thatch', '#a98a4e', '#2f6a5a', 'grid', '#2f6a5a', over=.75),
      porch=P(w=4.4, d=1.9, roof='shed', np=3, rails=1, c='entry-in'), chim=('roof', 1.0, -2.2), feats=[dict(kind='annex', side='back', at=.75, w=2.2, d=1.3, h=2.0)], inter='rustic', prof=dict(fireplace=1, plants=2), comfort=3)
house(45, tpl='cross', W=11.6, D=9.4, style=st('modern', 'brick', 'none', '#e6ded0', '#3a4a44', 'butterfly', 'x', 12, 'metal', '#5a6b62', '#c9553d', 'panorama', over=.6),
      balc=[dict(room='bedroom_main', w=3.8, d=1.4, mat='glass')], porch=P(w=2.6, d=1.7, roof='flat', mat='wood'), feats=[dict(kind='solar', count=6, at=(.1, -.2))], inter='scandi', prof=dict(living='corner'), comfort=3)
house(46, tpl='side', W=11.4, D=9.4, mir=1, style=st('european', 'stone', 'brick', '#b9a78a', '#6e2f3a', 'mansard', 'x', 66, 'slate', '#7a3a4a', '#e6d2a0', 'arched', '#6e2f3a'),
      bay=[('living', 'front')], porch=P(w=2.4, d=1.5, roof='arched', mat='stone'), balc=[dict(room='bedroom_2', side='back', w=2.4, d=1.2, mat='iron', flowers=True)], chim=('roof', 1.8, -1.2), flowers=1, inter='classic',
      prof=dict(chandelier=1), comfort=3)
house(47, tpl='central', W=11.4, D=9.4, mir=1, style=st('country', 'siding', 'brick', '#f3b8b0', '#fffaf0', 'crossgable', 'x', 48, 'shingle', '#8a5a78', '#5a8fae', 'cross', '#fffaf0'),
      balc=[dict(room='corridor', w=2.8, d=1.3, mat='wood', posts=1, flowers=True)], porch=P(w=3.0, d=1.6, roof='none'), pergola=dict(side='front', room='dining', w=3.0, d=2.0), chim=('roof', 1.6, -1.8), flowers=2,
      inter='pastel', prof=dict(round=1, plants=2), comfort=3)
house(48, tpl='wide', W=11.6, D=9.6, mir=1, style=st('family', 'plaster', 'stone', '#8fae7c', '#f6ead0', 'hip', 'z', 38, 'tile', '#c8683a', '#7a3f2a', 'grid', '#f6ead0'),
      ext=[tower('living', 'left', 'bedroom_main', 2.8, 1.2, 'cone', 1.5)], porch=P(w=2.6, d=1.6, roof='gable', rails=1), chim=('roof', -1.4, -2.2), dorm=1, inter='marine', prof=dict(put=dict(living=['aquarium'])), comfort=3)
# Governor's residence: a detached villa for the city, not a house of the old quarter.
house(49, tpl='wide', W=15.2, D=12.0, name='Резиденция губернатора',
      style=st('european', 'stone', 'stone', '#e6d3a4', '#f7f1e4', 'hip', 'x', 30, 'slate', '#3f4c58', '#3a281c', 'arched', '#3d4a38', over=.55),
      ext=[wing('living', 'left', .08, .92, 2.4, roof='gable')],
      porch=P(w=5.4, d=2.2, roof='gable', mat='stone', rails=1, np=4),
      balc=[dict(room='bedroom_main', w=4.0, d=1.35, mat='iron', flowers=True)],
      chim=('wall', 'living', 'left'), flowers=2,
      inter='classic',
      prof=dict(fireplace=1, chandelier=1, grandclock=1, winerack=1, island=True, plants=2,
                put=dict(study=['bookshelf', 'bookshelf'], living=['piano'], dining=['wine_rack'])),
      comfort=5)

OPP = dict(left='right', right='left', front='front', back='back')


def build_house_spec(n):
    c = copy.deepcopy(H[n])
    bid = f'house_{n:02d}'
    W, D = c['W'], c['D']
    hx, hz = W / 2 - EXT / 2, D / 2 - EXT / 2
    tp = TEMPLATES[c['tpl']](W, D, c.get('opt', {}))
    r0, r1 = tp['rooms']
    d0, d1 = tp['doors']
    mir = bool(c.get('mir'))
    exts, names, balcs = [], {}, []

    def key1(room):
        return room
    if c.get('jetty'):
        for k, (t, rs) in r1.items():
            rs[:] = [(a, b, x, z + c['jetty'] if abs(z - hz) < .01 else z) for a, b, x, z in rs]
    if c.get('setback'):
        ks, dp, bl = c['setback']
        lo = min(r[0] for k in ks for r in r1[k][1] if abs(r[3] - hz) < .01)
        hi = max(r[2] for k in ks for r in r1[k][1] if abs(r[3] - hz) < .01)
        for k in ks:
            r1[k][1][:] = [(a, b, x, z - dp if abs(z - hz) < .01 else z) for a, b, x, z in r1[k][1]]
        balcs.append(dict(room=bl['room'], side='front', s=(r1[bl['room']][1][0][0] + r1[bl['room']][1][0][2]) / 2, w=hi - lo - .1 - EXT / 2, c=(lo + hi) / 2 - EXT / 4 - .05, d=dp, mat=bl['mat'], kind='terrace', dw=1.05))
    for e in c.get('ext', []):
        side = e['side']
        if side == 'side':
            side = 'left' if any(abs(r[0] + hx) < .01 for r in r0[e['room']][1]) else 'right'
        elif e['k'] == 'tower':          # on the front corner of its room
            side = 'left' if any(abs(r[0] + hx) < .01 and abs(r[3] - hz) < .01 for r in r0[e['room']][1]) else 'right'
        elif mir:
            side = OPP[side]
            # wings are described for the unmirrored template; keep the side the room really touches
            try:
                room_side(r0, e['room'], side, W, D)
            except ValueError:
                side = OPP[side]
        if e['k'] == 'wing':
            ln, lo, hi = room_side(r0, e['room'], side, W, D)
            if e.get('up'):
                l1 = room_side(r1, e['up'], side, W, D) if not c.get('jetty') else None
                a, b = lo + (hi - lo) * e['f0'], lo + (hi - lo) * e['f1']
                a, b = max(a, l1[1]), min(b, l1[2])
            else:
                a, b = lo + (hi - lo) * e['f0'], lo + (hi - lo) * e['f1']
            a, b = r3(a), r3(b)
            rect = ext_rect(ln, side, a, b, e['depth'])
            if e.get('new'):
                k, t, nm, conn = e['new']
                r0[k] = (t, [rect])
                names[k] = nm
                d0.append((e['room'], k, conn, 1.6 if conn == 'arch' else .95, (a + b) / 2, k if conn == 'door' else None))
            else:
                r0[e['room']][1].append(rect)
            if e.get('up'):
                r1[e['up']][1].append(rect)
            exts.append(dict(kind='wing', rect=rect, side=side, levels=2 if e.get('up') else 1, roof=e['roof'], room=e['new'][0] if e.get('new') else e['room'], roofRidge='z' if NV[side][1] else 'x',
                             pitch=e.get('pitch', c['style']['roofPitch'] if e['roof'] == 'gable' else 12)))
            if e.get('deck'):
                # walkable terrace on the wing roof
                l1 = room_side(r1, e['deck'], side, W, D)
                lo_, hi_ = max(a, l1[1]), min(b, l1[2])
                balcs.append(dict(room=e['deck'], side=side, s=(lo_ + hi_) / 2, c=(a + b) / 2, w=b - a + EXT, d=e['depth'], mat='iron' if c['style']['family'] != 'modern' else 'glass', kind='terrace', dw=1.0))
        else:
            sg = -1 if side == 'left' else 1
            o, sz = e['out'], e['size']
            x0, x1 = sorted((sg * (hx + o), sg * (hx + o - sz)))
            strip_f = (x0, hz, x1, hz + o)
            xs0, xs1 = sorted((sg * hx, sg * (hx + o)))
            strip_s = (xs0, hz + o - sz, xs1, hz)
            r0[e['room']][1].extend([strip_f, strip_s])
            r1[e['up']][1].extend([strip_f, strip_s])
            exts.append(dict(kind='tower', rect=(x0, hz + o - sz, x1, hz + o), side=side, levels=2, roof=e['roof'], room=e['room'], h=e['h'], base='ground', shape='square'))
    for b in c.get('balc', []):
        b = dict(b)
        side = b.setdefault('side', 'front')
        ln, lo, hi = room_side(r1, b['room'], side, W, D) if not c.get('jetty') else (hz,) + room_side({k: (t, [(a, z0, x, min(z, hz)) for a, z0, x, z in rs]) for k, (t, rs) in r1.items()}, b['room'], side, W, D)[1:]
        b['s'] = (lo + hi) / 2
        if b['w'] == 'wide':
            b['w'] = W - .6
            b['c'] = 0
        balcs.append(b)
    tp = dict(tp, rooms=(r0, r1), doors=(d0, d1))
    ex = tp['entry'][1]
    if mir:
        tp = mirror_x(tp)
        ex = -ex
        for f in exts:
            r = f['rect']
            f['rect'] = (-r[2], r[1], -r[0], r[3])
            f['side'] = OPP[f['side']]
        for b in balcs:
            if b['side'] in ('front', 'back'):
                b['s'] = -b['s']
                if 'c' in b:
                    b['c'] = -b['c']
            else:
                b['side'] = OPP[b['side']]
    r0, r1 = tp['rooms']
    feats = []
    for f in exts:
        r = f.pop('rect')
        h = EXT / 2
        f.update(x=(r[0] + r[2]) / 2, z=(r[1] + r[3]) / 2, w=r[2] - r[0] + 2 * h, d=r[3] - r[1] + 2 * h, y0=0.0, y1=6.0 if f['levels'] == 2 else 3.0)
        f['room'] = f'{bid}/' + f['room']
        feats.append(f)
    rng = random.Random(bid + '/f')

    def side_real(room, side):
        """facade side really touched by the room after mirroring"""
        for s in ([side, OPP[side]] if side in OPP else ['left', 'right']):
            try:
                return s, room_side(r0, room, s, W, D)
            except ValueError:
                pass
        for s in ('left', 'right', 'back', 'front'):
            try:
                return s, room_side(r0, room, s, W, D)
            except ValueError:
                pass
    fire_at = None
    ch = c.get('chim')
    if ch and ch[0] == 'roof':
        feats.append(dict(kind='chimney', mode='roof', x=float(-ch[1] if mir else ch[1]), z=float(ch[2]), w=.75, d=.75, h=.9, mat='brick' if c['style']['wall'] == 'brick' else 'stone'))
    elif ch:
        room = ch[1]
        if room == 'kitchenwing':
            wf = feats[0]
            s = wf['side']
            n_ = NV[s]
            feats.append(dict(kind='chimney', mode='wall', x=wf['x'] + n_[0] * (wf['w'] / 2 + .3), z=wf['z'], w=.6, d=1.1, h=.9, mat='stone', side=s))
        else:
            s, (ln, lo, hi) = side_real(room, 'left' if ch[2] != 'front2' else 'left')
            used = [f for f in feats if f.get('side') == s and f['kind'] == 'wing']
            zc = (lo + hi) / 2 + (.35 if hi - lo > 3 else 0)
            face = ln + (NV[s][0] or NV[s][1]) * (EXT / 2 + .3)
            if NV[s][0]:
                feats.append(dict(kind='chimney', mode='wall', x=face, z=zc, w=.6, d=1.2, h=.9, mat='stone', side=s))
            else:
                feats.append(dict(kind='chimney', mode='wall', x=zc, z=face, w=1.2, d=.6, h=.9, mat='stone', side=s))
            if room == 'living':
                fire_at = (feats[-1]['x'], feats[-1]['z'])
    if c.get('garage'):
        s, where, gw, gd = c['garage']
        if mir and c['tpl'] != 'wide':
            s = OPP[s]
        sg = NV[s][0]
        z = (D / 2 - gd / 2 - .35) if where == 'front' else (-D / 2 + gd / 2 + .2)
        feats.append(dict(kind='garagebox', x=sg * (W / 2 + gw / 2), z=z, w=gw, d=gd, h=2.55, side=s, rotY=0.0, roof='flat' if c['style']['family'] in ('modern', 'terrace') else 'gable',
                          doorColor=c['style']['doorColor'], pitch=30))
    if c.get('pergola'):
        g = c['pergola']
        ln, lo, hi = room_side(r0, g['room'], g['side'], W, D)
        sg = NV[g['side']][1]
        x, z = (lo + hi) / 2, sg * (D / 2 + g['d'] / 2)
        zo = sg * (D / 2 + g['d'] - .15)
        feats.append(dict(kind='pergola', x=x, z=z, w=g['w'], d=g['d'], h=2.6, side=g['side'], posts=[[r3(x - g['w'] / 2 + .15), r3(zo)], [r3(x + g['w'] / 2 - .15), r3(zo)]]))
    for f in c.get('feats', []):
        f = dict(f)
        k = f['kind']
        if k == 'vane':
            a = f.pop('at')
            f.update(x=a[0] * W / 2, z=a[1] * D / 2)
        elif k == 'solar':
            a = f.pop('at')
            f.update(x=a[0] * W, z=a[1] * D)
        elif k == 'tower':
            a = f.pop('at')
            f.update(x=(-a[0] if mir else a[0]) * W, z=a[1] * D, levels=0, shape='round')
        elif k == 'annex':
            s = f['side']
            t = f.pop('at')
            if s == 'back':
                f.update(x=(t - .5) * (W - f['w']), z=-D / 2 - f['d'] / 2)
            else:
                f.update(x=NV[s][0] * (W / 2 + f['w'] / 2), z=(.5 - t) * (D - f['d']))
            f.update(roof='shed', mat='wood')
        elif k == 'cellarhatch':
            t = f.pop('at')
            f.update(x=(t - .5) * W, z=-D / 2 - .65, w=1.3, d=1.3, rotY=PI)
        feats.append(f)
    for room, side in c.get('bay', []):
        ln, lo, hi = room_side(r0, room, side, W, D)
        bw = min(2.3, hi - lo - 1.0)
        feats.append(dict(kind='bay', x=(lo + hi) / 2, z=NV[side][1] * (D / 2 + .3), w=bw, d=.6, y0=.45, h=2.15, rotY=0.0 if side == 'front' else PI, side=side, roof='hip', level=0, room=f'{bid}/{room}'))
    if c.get('dorm'):
        nd = c['dorm']
        for i in range(nd):
            x = 0.0 if nd == 1 else (-1 if i == 0 else 1) * W * .24
            if c['style']['roofRidge'] == 'x':
                feats.append(dict(kind='dormer', x=x, z=D / 2 - 1.3, rotY=0.0, w=1.5, h=1.3, roof='gable', window='cross'))
            else:
                feats.append(dict(kind='dormer', x=(W / 2 - 1.3) * (-1 if i == 0 else 1), z=0.0, rotY=-PI / 2 if i == 0 else PI / 2, w=1.5, h=1.3, roof='gable', window='cross'))
    porch = dict(c['porch'])
    cc = porch.pop('c', None)
    if cc == 'entry-in':
        # long porch: reaches from the entry side towards the middle of the facade
        pw = porch['w']
        sgn = -1 if ex > 0 else 1
        porch['c'] = max(-W / 2 + pw / 2, min(W / 2 - pw / 2, ex + sgn * (pw / 2 - 1.2)))
    elif cc == 'left-of-entry':
        porch['c'] = ex - porch['w'] / 2 + 1.2
    elif cc is not None:
        porch['c'] = cc
    if porch.get('np', 2) > 2 and porch['w'] > W - .2:
        porch['w'] = W - .2
    # porch must stay inside of the free facade next to front wings
    pc, pw = porch.get('c', ex), porch['w']
    lo, hi = -W / 2, W / 2
    for f in feats:
        if f['kind'] in ('wing', 'tower', 'garagebox') and f['z'] + f['d'] / 2 > D / 2 + .3 and f.get('base') != 'roof':
            a, b = f['x'] - f['w'] / 2, f['x'] + f['w'] / 2
            if a > ex:
                hi = min(hi, a)
            elif b < ex:
                lo = max(lo, b)
    p0, p1 = max(lo + .02, pc - pw / 2), min(hi - .02, pc + pw / 2)
    porch['w'], porch['c'] = r3(p1 - p0), r3((p0 + p1) / 2)
    inter = c['inter']
    sp = dict(id=bid, W=W, D=D, rooms=(r0, r1), doors=tp['doors'], stair=tp['stair'], names=names, style=c['style'], pal=dict(room=room_paint(inter)), features=feats, balconies=balcs,
              entries=[dict(room='hall', x=ex, side='front', w=1.05, porch=porch, style='glass' if c['style']['family'] == 'modern' else 'plank' if c['style']['wall'] in ('logs', 'stone', 'timber') else 'panel')],
              flowerboxes=c.get('flowers', 0), innerDoor=INTERIORS[inter]['th']['wood'], win=c.get('win', {}))
    if any(f['kind'] == 'wing' and f['roof'] == 'glass' for f in feats):
        for f in feats:
            if f['kind'] == 'wing' and f['roof'] == 'glass':
                sp['win'][f['room'].split('/')[1], 0] = dict(w=1.5, h=1.45, sill=.8, n=2)
    prof = dict(c['prof'])
    prof['fire_at'] = fire_at
    return c, sp, prof


def build_house(n, attempts=14):
    best = None
    for seed in range(attempts):
        c, sp, prof = build_house_spec(n)
        ctx = compile_spec(sp)
        th = Theme(**INTERIORS[c['inter']]['th'], vshift=n)
        F = Furnisher(ctx, th, seed)
        Home(F, prof).run()
        F.finish()
        if best is None or len(F.errors) < len(best[1].errors):
            best = (ctx, F, c, seed)
        if not F.errors:
            break
    ctx, F, c, seed = best
    B = ctx.B
    fp = next((f for f in B['furniture'] if f['kind'] == 'fireplace'), None)
    for f in B['features']:
        if f['kind'] == 'chimney' and f['mode'] == 'roof' and fp:      # the flue goes straight up
            f['x'], f['z'] = fp['x'], fp['z']
    rng = random.Random(f'{B["id"]}/meta')
    player = 30 < n < 49
    ex = ctx.entries[0]
    exterior_lights(ctx)
    meta = dict(id=B['id'], number=n, address=f'Дом {n}', name=c.get('name', f'Дом {n}'), kind='house', access='private', owners=[], x=0, z=0, rotY=0, w=B['w'], d=B['d'], comfort=c.get('comfort', 3),
                rooms_count=sum(len(l['rooms']) for l in B['levels']), floors_count=2, condition=rng.randrange(74, 100), style=c['style'])
    if player:
        meta['playerHome'] = True
    if n == 49:
        meta['governorHome'] = True
        meta['condition'] = 98
    meta['initial'] = 'plot' if 42 < n < 49 else 'built'
    if c.get('jetty'):
        meta['style']['jetty'] = c['jetty']
    out = dict(meta, **{k: B[k] for k in ('levels', 'doors', 'stairs', 'features', 'furniture', 'lights', 'supports', 'colliders', 'interact')})
    return out, ctx, F


def exterior_lights(ctx):
    B = ctx.B
    for e in ctx.entries:
        n = e['n']
        for s in ((-1, 1) if e['w'] > 1.2 else (1,)):
            off = e['w'] / 2 + .32
            x = e['x'] + (s * off if n[1] else 0) + n[0] * (EXT / 2 + .1)
            z = e['z'] + (s * off if n[0] else 0) + n[1] * (EXT / 2 + .1)
            B['lights'].append(dict(id=f'{B["id"]}/light_{len(B["lights"]) + 1}', room=f'{B["id"]}/{e["spec"]["room"]}', level=0, x=r3(x), y=2.0, z=r3(z), kind='exterior', rotY=r3(math.atan2(*n))))


# ---------------------------------------------------------------- public API
_cache = {}

HOUSE_IDS = [f'house_{i:02d}' for i in range(1, 49)]
GOV_HOUSE_ID = 'house_49'
PUB_IDS = ['pub_shop', 'pub_cafe', 'pub_bakery', 'pub_clinic', 'pub_school', 'pub_garage', 'pub_police', 'pub_post', 'pub_farm', 'pub_flowers', 'pub_hall', 'pub_inn']
ALL_IDS = HOUSE_IDS + [GOV_HOUSE_ID] + PUB_IDS


def _full(bid):
    if bid not in _cache:
        if bid.startswith('house_'):
            _cache[bid] = build_house(int(bid[6:]))
        else:
            import public_buildings
            _cache[bid] = public_buildings.build(bid)
    return _cache[bid]


def generate_building(bid):
    """fresh copy of the Building record (local coordinates, x=z=rotY=0)"""
    return copy.deepcopy(_full(bid)[0])


def build_errors(bid):
    return list(_full(bid)[2].errors)


def context(bid):
    return _full(bid)[1]


def site_info(bid):
    """footprint of the main block and how far wings, porches, garages reach beyond it (+0.5 m roof overhang)"""
    B, ctx, F = _full(bid)
    x0, z0, x1, z1 = ctx.extent
    ov = min(1.0, B['style'].get('overhang', .45))
    return dict(w=B['w'], d=B['d'], clear=dict(front=r3(max(z1 - B['d'] / 2, ov)), back=r3(max(-B['d'] / 2 - z0, ov)), left=r3(max(-B['w'] / 2 - x0, ov)), right=r3(max(x1 - B['w'] / 2, ov))),
                extent=[r3(v) for v in ctx.extent])


def write_samples(ids=('house_07', 'house_08', 'pub_cafe')):
    root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    bs = []
    for i in ids:
        try:
            bs.append(generate_building(i))
        except Exception as e:      # public buildings may still be missing
            print('sample', i, 'failed:', e)
    with open(os.path.join(root, 'dev', 'sample-buildings.json'), 'w', encoding='utf8') as f:
        json.dump(dict(buildings=bs), f, ensure_ascii=False, separators=(',', ':'))


if __name__ == '__main__':
    import time
    ids = sys.argv[1:] or HOUSE_IDS
    if ids == ['samples']:
        write_samples()
        sys.exit()
    for i in ids:
        t = time.time()
        try:
            b = generate_building(i)
            print(i, 'ok' if not build_errors(i) else build_errors(i), len(b['furniture']), 'items', f'{time.time() - t:.1f}s')
        except Exception as e:
            import traceback
            print(i, 'FAILED', type(e).__name__, e)
            traceback.print_exc(limit=-2)
