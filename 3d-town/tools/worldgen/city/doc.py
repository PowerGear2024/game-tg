"""Writes docs/CITY.md from the plan, the real coordinates and the generated world.   python tools/worldgen/city/doc.py [world folder]"""
import json
import math
import os
import sys
from urllib.parse import quote

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.dirname(HERE))
import geo  # noqa: E402
import plan  # noqa: E402

ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
DIR = {0: 'S', 45: 'SE', 90: 'E', 135: 'NE', 180: 'N', 225: 'NW', 270: 'W', 315: 'SW'}
# landmark: (state of the facts: V = from the linked article, M = general knowledge, not checked against a source; text)
FACTS = {
    'derzhprom': ('V', 'Constructivist giant, 1926-28, monolithic reinforced concrete, plain light grey cement skin, granite plinth. 13 storeys, 63 m (108 m with the TV mast of 1955). Three stepped blocks on a curve around the round square, joined by glazed bridges at upper storeys (longest 26 m). About 4500 windows in long horizontal and vertical bands, flat roofs, no ornament. Main facade looks east over the square. Silhouette: towers of 6 / 9 / 13 storeys stepping up towards the two gaps under the bridges; two streets run through the gaps.'),
    'karazin': ('V/M', 'University main building (former House of Projects), constructivist core of 1930-33 rebuilt after 1950 in Stalinist style: stepped symmetrical tower with a central high part, light ceramic-tile facade, tall vertical window strips, small spire-like top. South-west side of the round part. Storeys and tile colour: M.'),
    'pivn': ('V/M', 'Northern building of the university (former Military academy): mirror partner of the main building on the north side of the round part, 1930s constructivist mass with later Stalinist cladding, lower than Karazin. Details: M.'),
    'hotel': ('V', 'Hotel «Харьков» (former «International»), 1932-36, architect Yanovytsky: long constructivist slab with later classical dressing, about 9-11 storeys with stepped ends, light ochre plaster, rows of balconies, high ground floor. North side of the square.'),
    'oda': ('V/M', 'Regional administration, 1951-54, Stalinist: solid symmetrical block of 6 high storeys, rusticated ground floor, giant pilasters or columns in the middle part, heavy cornice, light beige stone and plaster. East side of the neck of the square, on Sumska 64. In the game: GOVERNOR\'S OFFICE, flag on the roof, balcony over the entrance.'),
    'palace_h': ('V', 'Modern hotel (2012), 11 storeys, mirrored blue glass facade with light stone frame, flat top. No brand name on the building: only «Гостиница».'),
    'opera': ('V/M', 'Opera and ballet theatre, Sumska 25, late Soviet modernism (opened 1991): huge heavy box in light grey-beige stone, flat roof overhanging blind side volumes, tall recessed glazed foyer, wide stairs and terrace to Sumska with a sunken square and fountain. West side of Sumska.'),
    'mirror': ('V', '«Зеркальная струя» (Glass Stream), 1947, Sumska 34, east side opposite the opera: small round white rotunda-pavilion open on all sides, columns carrying a semi-dome / vaulted canopy, inside a smooth curved step over which water runs as an unbroken mirror film into a round basin. In front a small pond with granite edge and flower beds.'),
    'shevchenko': ('V', 'Taras Shevchenko monument, 1935, sculptor Manizer, Sumska 35, 16.5 m in total: standing dark bronze figure (about 5.5 m) on a tall tapered triangular pylon of dark grey labradorite; around it a rising spiral of stepped plinths with 16 bronze figures. Faces Sumska (east), the garden behind.'),
    'concert': ('M', 'Concert hall in Shevchenko Garden, 1963: a pavilion under a concrete saddle roof hung on cables. Position and roof V, glazed front M.'),
    'zoo': ('V/M', 'Zoo, founded 1896: entrance on the west side of the garden; small historic gate house, stone walls, animal houses behind. Reopened after rebuilding in 2021.'),
    'history': ('V/M', 'Historical museum: former city pawn house, 1908, architect Kornienko: brick returned to a golden colour (fb.ru), ornate old front of 3 storeys on Universytetska; towards the square a glass case in a metal frame on concrete supports shaped like trees; tanks and stone figures outside are NOT shown (no war imagery).'),
    'pokrov': ('V', 'Intercession Cathedral, 1689, the oldest stone building of the city: Ukrainian baroque, three pear-shaped domes in a row (east-west) on tall octagonal drums, white walls (historical colour), domes gilded in recent years (objectiv.tv), green roofs M, two storeys with an arcade around the lower one, attached tiered bell tower on the west.'),
    'uspen': ('V', 'Assumption Cathedral: free-standing stone bell tower 89.5 m (stone part 68 m), four tiers narrowing upwards, late classicism, white and pale yellow, columns on every tier, gilded dome with spire, clock dials 3.7 m. The church stands apart to the east, about 27.5 x 25 m, cross-shaped, five gilded domes, baroque and neoclassical. The tallest old silhouette of the city, visible from the Lopan and from the station street.'),
    'university_old': ('V/M', 'Former governor-general\'s palace, 1767-77, later the first university building: two-storey classical palace, yellow walls, white pilasters, low hipped roof. In the game: GOVERNOR\'S RESIDENCE, wrought gate, flag, small front garden above the slope to the Lopan.'),
    'horsovet': ('V/M', 'City council on Constitution Square: old city duma, rebuilt after 1945 in Stalinist style; 5-6 storeys, corner tower part with a small dome and clock, light facade, columns.'),
    'pratsi': ('V/M', 'Palace of Labour (former insurance company «Russia»), 1914-16: huge neoclassical apartment block with three inner courts and tall arched passages from the square through to the river side; 6-7 storeys, grey-beige, giant half-columns.'),
    'shpil': ('V/M', '«House with a spire», 1950s Stalinist high-rise at the corner of the square: 8-11 storeys stepping up to a square turret with a thin metal spire; light ceramic cladding.'),
    'puppet': ('V/M', 'Puppet theatre (former Volga-Kama bank), 1907, architects Beketov and others: heavy early-modern bank palace, 4 storeys, dark grey stone, large arched windows, sculptural attic.'),
    'synagogue': ('V', 'Choral synagogue, 1913, Pushkinska / Skovoroda 12: the largest in Ukraine, brick, one great flattened dome about 30 m high on a high drum, tall arched portal with a horseshoe arch, Moorish-Romanesque details, reddish walls, silver-grey dome.'),
    'derzhbank': ('V', 'State Bank, 1897-1900, Sumska / Theatre Square, by R. Golenishchev; two storeys added in 1932 (A. Beketov, V. Petya): four storeys, Florentine neo-Renaissance, large rustication; straight windows on storeys 1 and 4, arched on 2 and 3, balustrade with a cartouche above the second, name on the top. Colour not confirmed.'),
    'shev_theatre': ('V', 'Shevchenko drama theatre, Sumska 9, west side, 1841 / 1893: neo-Renaissance facade, 3 storeys, light yellow and white, three arched central doors, balcony with columns, small dome.'),
    'gorny': ('V', 'House of the Mining Congress, Sumska 18, 1902-06: with No. 20 a pair of almost equal four-storey houses facing each other across Hoholia street, corner domes, rich modern / Renaissance decoration, light plaster.'),
    'gorny2': ('V', 'House of the Mining Congress, Sumska 20: see No. 18, mirror image on the north corner of Hoholia street.'),
    'salamandra': ('V', '«Salamandra», Sumska 17, 1914-15, N. Veryovkin: revenue house, six storeys, neoclassicism with Ionic pilasters, sculpture and medallions; court of honour open to Sumska with the old salamander fountain; in the game a passage leads through to the back.'),
    'drama': ('V/M', 'Drama theatre in Chernyshevska / Hoholia area: club of the printers of 1927, restored in 2003; facade M: compact, 2-3 high storeys, light plaster.'),
    'scientists': ('V/M', 'House of Scientists, 1897-99, architect Beketov\'s own mansion: small two-storey neo-Renaissance palazzo, pale yellow, balustrades, corner loggia, garden.'),
    'chimera': ('V/M', 'House with chimeras, 1912-14: six storeys of red brick, Art Nouveau with English Gothic; on the fourth storey two crouching figures carry tall thin columns, shields, chimeras, salamanders, busts under the balcony.'),
    'slovo': ('V', 'House «Slovo», 1929, cooperative house of writers: 5 storeys, plan like the letter C, plain light brown brick and plaster, corner windows and round stair windows.'),
    'law': ('V/M', 'Law university, 1893 (technology era): long brick Renaissance block, 3-4 storeys, light, with portico.'),
    'khpi': ('V/M', 'Polytechnic institute, 1870s-1885: red-brick campus houses with light stone bands in a park behind an iron fence, 2-3 storeys, arched windows.'),
    'blagovest': ('V', 'Annunciation Cathedral, 1888-1901, architect Lovtsov: neo-Byzantine, red brick striped with bands of light cream brick, five domes (centre about 59 m), 80 m tiered bell tower with a neo-Gothic tent roof on the west end above the main entrance, facade 34 m wide. Dark grey-green domes with gold crosses. Main view: from the Lopan bridge and across the river from the east, and from the square in the west / south.'),
    'market': ('V/M', 'Central market (Blahovishchenskyi bazar): long iron-and-glass market halls with gabled roofs, rows of stalls, arch at the entrance.'),
    'mosque': ('V', 'Cathedral mosque on the Lopan bank, rebuilt 1999-2006 after the old one of 1906: white-beige cube with a green dome and one slim minaret.'),
    'station': ('V', 'Main railway station «Харьков-Пассажирский», rebuilt 1952: long symmetrical Stalinist palace with a high central hall, two square towers flanking it (clock on them), giant portico with columns, light yellow-beige with white trim, statues and stars replaced by neutral ornaments. 9 platforms behind it; facade looks east to the round fountain of Привокзальная площадь.'),
    'post': ('V', 'Main post office, 1929, architect Mordvinov: constructivist, glazed vertical stair tower in the middle, long ribbon windows, four balconies, light grey plaster; north side of the station square.'),
    'railadm': ('V/M', 'Railway administration, 1912-14, Dmitriev and Rakitin: neoclassical, five storeys on a high granite basement with iron grilles, corners drawn as a smooth curve; south side of the station square. Columns and colour not confirmed.'),
    'circus': ('V/M', 'State circus, 1970-74: concrete cylinder of four floors, lobby below and a round foyer with a panoramic view above it, saddle-shaped roof on a net of cables.'),
    'fountain_k': ('V/M', 'Independence monument on Constitution Square, 2012: about 16 m, slender column, gilded winged woman (Nike) on a globe, light stone plinth.'),
    'wheel': ('V', 'Ferris wheel of Central Park, 55 m real height (31 m in the game), white steel, closed cabins, evening lights.'),
    'park_fountain': ('V', 'Round fountain on the main alley of Central Park: granite basin 11 m, bowl in the middle, ring of jets, curved flower beds.'),
    'colonnade': ('V', 'Entrance colonnade of Central Park, 1952, renewed 2006: white semi-open double colonnade with entablature, wide free passage, flower beds, Sumska 81.'),
    'cable_p': ('V', 'Cable car station «Парк»: 1971 line, 1387 m, over Sarzhyn Yar to Pavlove Pole; two-seat open cabins of bright colours; light steel pylons.'),
    'cable_pp': ('V', 'Cable car station «Павлово Поле»: twin of the park station.'),
    'kids_st': ('V/M', 'Children\'s railway station «Парк», 1940, line to Лесопарк: small one-storey pavilion with a carved wooden porch, narrow-gauge train.'),
    'dynamo': ('V/M', 'Stadium «Dynamo»: green field with low stands on the long sides, colonnade entrance.'),
    'spring': ('V/M', 'Spring of Sarzhyn Yar, about 1960: star-shaped concrete pavilion on three pillars, wall with water spouts, bathing pool beside it, forested ravine.'),
    'tv': ('V/M', 'TV tower, 240 m in reality (92 m here): lattice steel mast, red and white bands, four legs.'),
    'bot_gh': ('M', 'Greenhouse of the botanical garden: low glass house with a curved roof.'),
    'metalist': ('V', 'Stadium «Metalist», rebuilt 2009: oval bowl, 40 000 seats, continuous white roof ring on slanted lattice supports, blue-and-yellow seats.'),
    'levada_st': ('V/M', 'Railway station Levada: small Stalinist building, light plaster, arched centre.'),
    'hh_church': ('V/M', 'Ozeryanska church on Kholodna Hora, 1892-1901: bare red brick, Byzantine-Russian, square main volume with a light drum and a round dome, three-sided apses, slim bell tower of four tiers above the west porch.'),
    'foma': ('V/M', 'Barabashovo market: endless rows of low metal stalls with coloured awnings.'),
    'workshops': ('M', 'Factory workshops of the industrial district: saw-tooth roofs, brick, big glass bands.'),
    'dk_zal': ('V', 'Railwaymen\'s Palace of Culture, 1927-32, architect Dmitriev: constructivist, the front is a row of concave walls like the bellows of an accordion. Colour not confirmed.'),
}


def link(src):
    l, t = src.split(':', 1)
    t = t.split(' / ')[0]
    return f'https://{l}.wikipedia.org/wiki/{quote(t.replace(" ", "_"), safe="()_,")}'


def main():
    folder = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'shared', 'world')
    w = json.load(open(os.path.join(folder, 'index.json'), encoding='utf8'))
    lms = {}
    size = {}
    for f in os.listdir(folder):
        if f.startswith('c_'):
            d = json.load(open(os.path.join(folder, f), encoding='utf8'))
            for l in d.get('landmarks', ()):
                lms[l['id'][3:]] = l
    out = []
    p = out.append
    text = open(os.path.join(HERE, 'city_doc.txt'), encoding='utf8').read()
    D = w['districts']
    dist = ['| id | name | type | flats | free plots | houses |', '|---|---|---|---|---|---|'] + [f"| {d['id']} | {d['name']} | {d['type']} | {d['flats']} | {d['plots']} | {d['houses']} |" for d in D]
    dist.append(f"| **all** | | | **{sum(d['flats'] for d in D)}** | **{sum(d['plots'] for d in D)}** | **{sum(d['houses'] for d in D)}** |")
    pos = ['| place | real lat, lon | game x, z | true projection | off by | scale | source |', '|---|---|---|---|---|---|---|']
    names = {l['id']: l for l in plan.L}
    seen = set()
    for i, k in plan.GEO.items():
        la, lo, src = geo.P[k]
        seen.add(k)
        l = lms.get(i)
        if not l:
            continue
        x, z = geo.g(la, lo)
        pos.append(f"| {l['name']} (`lm_{i}`) | {la}, {lo} | {l['x']:.0f}, {l['z']:.0f} | {x:.0f}, {z:.0f} | {math.hypot(l['x'] - x, l['z'] - z):.0f} m | 1:{geo.scale(la, lo)} | [{src}]({link(src)}) |")
    oth = [f"| {k} | {la}, {lo} | {geo.g(la, lo)[0]:.0f}, {geo.g(la, lo)[1]:.0f} | 1:{geo.scale(la, lo)} | [{src}]({link(src)}) |" for k, (la, lo, src) in geo.P.items() if k not in seen]
    fact = []
    for l in plan.L:
        i = l['id']
        q = lms.get(i)
        if not q or i not in FACTS:
            continue
        deg = math.degrees(q['rotY']) % 360
        st, t = FACTS[i]
        foot = ', foot = sectors, see record' if 'foot' in q else ', round' if l.get('round') else ''
        fact.append(f"- **{q['name']}** `lm_{i}` ({st}): x {q['x']}, z {q['z']}, y {q['y']}, rotY {q['rotY']} (front to {DIR[int(((deg + 22.5) % 360) // 45) * 45]}), footprint {q['w']} x {q['d']} m, height {q['h']} m{foot}. {t}")
    tr = [f"- `{t['id']}` {t['name']} {t.get('to', '')}: " + ' - '.join(s['name'] for s in t['stops']) for t in w['transit']]
    su = sorted(((lms[i]['z'], n, 'W' if n % 2 else 'E', lms[i]['name']) for i, n in plan.SUMSKA_NO.items() if i in lms), reverse=True)
    for k, v in dict(DISTRICTS='\n'.join(dist), REAL='\n'.join(pos), OTHER='\n'.join(oth), FACTS='\n'.join(fact), TRANSIT='\n'.join(tr), SUMSKA=', '.join(f'{n} {name} ({s})' for _, n, s, name in su),
                     FLATS=str(sum(d['flats'] for d in D)), PLOTS=str(sum(d['plots'] for d in D)), BRIDGES=str(len([b for b in w['bridges'] if b['id'].startswith('br_')]))).items():
        text = text.replace('{{' + k + '}}', v)
    with open(os.path.join(ROOT, 'docs', 'CITY.md'), 'w', encoding='utf8') as f:
        f.write(text)
    print('docs/CITY.md', len(text), 'chars')


if __name__ == '__main__':
    main()
