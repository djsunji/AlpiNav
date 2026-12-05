# Baut data-src/airports.json aus den OurAirports-CSV (Public Domain).
import csv, json, sys
src = sys.argv[1]; out = sys.argv[2]
keep_foreign = {'LFSB','EDNY','LOIH','LFLI','LIMW','LSXB'}
skip_words = ('Mountain Landing', 'Altiport', 'Altisurface')
rows = {}
for r in csv.DictReader(open(src + '/airports.csv', encoding='utf-8')):
    if r['type'] not in ('large_airport', 'medium_airport', 'small_airport'):
        continue
    if not (r['iso_country'] in ('CH', 'LI') or r['ident'] in keep_foreign):
        continue
    if any(w in r['name'] for w in skip_words):
        continue
    if not r['ident'].startswith(('LS', 'LF', 'ED', 'LO', 'LI')) or r['ident'].startswith('CH-'):
        continue
    rows[r['ident']] = r
rw = {}
for r in csv.DictReader(open(src + '/runways.csv', encoding='utf-8')):
    if r['airport_ident'] in rows and r.get('closed') != '1':
        try: L = int(float(r['length_ft'] or 0))
        except ValueError: L = 0
        cur = rw.get(r['airport_ident'])
        if not cur or L > cur['len_ft']:
            rw[r['airport_ident']] = {'len_ft': L, 'surface': r['surface'], 'le': r['le_ident'], 'he': r['he_ident'],
                                      'hdg': r['le_heading_degT']}
intl = {'LSZH', 'LSGG', 'LFSB'}
regional = {'LSZB','LSZA','LSGS','LSZR','LSZG','LSZS','LSGC','LSGL','LSGE','LSZF','LSZQ','LSZC','LSZL','EDNY'}
mil = {'LSMP','LSMM','LSME','LSMA','LSMD','LSML','LSGR'}
names = {
 'LSZH':'Zürich','LSGG':'Genève','LFSB':'Basel-Mulhouse','LSZB':'Bern-Belp','LSZA':'Lugano-Agno','LSGS':'Sion',
 'LSZR':'St. Gallen-Altenrhein','LSZG':'Grenchen','LSZS':'Samedan','LSGC':'Les Eplatures','LSGL':'Lausanne-La Blécherette',
 'LSGE':'Ecuvillens','LSZF':'Birrfeld','LSZQ':'Bressaucourt','LSZC':'Buochs','LSZL':'Locarno','LSMP':'Payerne','LSMM':'Meiringen',
 'LSME':'Emmen','LSMA':'Alpnach','LSMD':'Dübendorf','LSML':'Lodrino','LSGR':'Reichenbach','LSGB':'Bex','LSGK':'Saanen',
 'LSGN':'Neuchâtel','LSGP':'La Côte','LSGT':'Gruyères','LSGY':'Yverdon-les-Bains','LSPA':'Amlikon','LSPD':'Dittingen',
 'LSPF':'Schaffhausen','LSPG':'Kägiswil','LSPH':'Winterthur','LSPL':'Langenthal','LSPM':'Ambrì','LSPN':'Triengen','LSPO':'Olten',
 'LSPU':'Münster','LSPV':'Wangen-Lachen','LSTA':'Raron','LSTB':'Bellechasse','LSTO':'Môtiers','LSTR':'Montricher',
 'LSTS':'St. Stephan','LSTZ':'Zweisimmen','LSZE':'Bad Ragaz','LSZI':'Fricktal-Schupfart','LSZJ':'Courtelary','LSZK':'Speck-Fehraltorf',
 'LSZM':'Mollis','LSZN':'Hausen am Albis','LSZO':'Luzern-Beromünster','LSZP':'Biel-Kappelen','LSZT':'Lommis','LSZU':'Buttwil',
 'LSZV':'Sitterdorf','LSZW':'Thun','LSZX':'Schänis','EDNY':'Friedrichshafen','LOIH':'Hohenems-Dornbirn','LFLI':'Annemasse','LIMW':'Aosta',
}
res = []
for ident, r in sorted(rows.items()):
    cls = 'intl' if ident in intl else 'regional' if ident in regional else 'mil' if ident in mil else 'field'
    e = {'icao': ident, 'name': names.get(ident, r['name']), 'lat': round(float(r['latitude_deg']), 5),
         'lon': round(float(r['longitude_deg']), 5), 'elev_ft': int(float(r['elevation_ft'])) if r['elevation_ft'] else None,
         'cls': cls, 'cc': r['iso_country']}
    if ident in rw and rw[ident]['len_ft']:
        w = rw[ident]
        e['rwy'] = {'id': f"{w['le']}/{w['he']}", 'len_m': round(w['len_ft'] * 0.3048), 'surface': w['surface'],
                    'hdg': round(float(w['hdg'])) if w['hdg'] else None}
    res.append(e)
json.dump(res, open(out, 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
print(len(res), 'Flugplätze')
for e in res: print(e['icao'], e['cls'], e['name'], e['elev_ft'], e.get('rwy'))
