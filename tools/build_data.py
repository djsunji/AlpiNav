#!/usr/bin/env python3
"""Baut src/data.js aus den Quelldateien in data-src/.

  names.txt      kuratierte Liste (Gipfel, Pässe, Orte, Wegpunkte) mit Näherungskoordinaten
  geocode.txt    Ergebnis der swisstopo-Abfrage (swissNAMES3D-Koordinaten + swissALTI3D-Höhe)
  airports.json  Flugplätze (OurAirports, Public Domain)
  routes.txt     GAFOR-Routen und weitere Passrouten als Wegpunktfolgen

Aufruf: python3 -I tools/build_data.py <projektordner>
"""
import json, math, sys, os, datetime
import sys as _sys, os as _os
_sys.path.insert(0, _os.path.dirname(_os.path.abspath(__file__)))
import dem

ROOT = sys.argv[1] if len(sys.argv) > 1 else '.'
SRC = os.path.join(ROOT, 'data-src')


def hav(lat1, lon1, lat2, lon2):
    r = math.radians
    h = math.sin(r(lat2 - lat1) / 2) ** 2 + math.cos(r(lat1)) * math.cos(r(lat2)) * math.sin(r(lon2 - lon1) / 2) ** 2
    return 12742 * math.asin(math.sqrt(h))


# ---------------------------------------------------------------- Namen + Geocoding
names = []
for line in open(os.path.join(SRC, 'names.txt'), encoding='utf-8'):
    line = line.rstrip('\n')
    if not line.strip() or line.startswith('#'):
        continue
    k, disp, search, lat, lon, elev, rank = line.split('|')
    names.append(dict(k=k, name=disp, hint=(float(lat), float(lon)), elev=int(elev) if elev else None,
                      rank=int(rank) if rank else 3, show=(rank != '0')))
geo = {}
for line in open(os.path.join(SRC, 'geocode.txt'), encoding='utf-8'):
    if line.startswith('#') or not line.strip():
        continue
    i, lat, lon, h = line.strip().split('|')
    geo[int(i)] = (float(lat), float(lon), int(h) if h else None)
assert len(geo) == len(names), (len(geo), len(names))

warn = []
for i, n in enumerate(names):
    lat, lon, h = geo[i]
    d = hav(n['hint'][0], n['hint'][1], lat, lon)
    if d > 3.5:
        warn.append(f"Distanz {d:.1f} km: {n['name']}")
    n['lat'], n['lon'], n['dem'] = lat, lon, h
    if n['k'] in 'GP':
        mine = n['elev']
        # Regel: bekannte offizielle Höhe verwenden, wenn sie zur swissALTI3D-Höhe passt, sonst swissALTI3D.
        tol_lo, tol_hi = (-2, 8) if n['k'] == 'G' else (-30, 30)
        if mine is not None and h is not None and tol_lo <= mine - h <= tol_hi:
            n['elev_m'] = mine
        else:
            n['elev_m'] = h
            if mine is not None and h is not None:
                warn.append(f"Höhe {n['name']}: Liste {mine}, swissALTI3D {h} -> {h}")
    else:
        n['elev_m'] = h

byname = {}
for n in names:
    if n['name'] in byname:
        raise SystemExit('doppelter Name: ' + n['name'])
    byname[n['name']] = n

# Orte/Gipfel ausserhalb der Schweiz (Koordinaten von Hand, ohne swisstopo-Abgleich)
FOREIGN_PLACES = [
    ('Domodossola', 46.1160, 8.2925, 2), ('Chiavenna', 46.3211, 9.3983, 2), ('Luino', 46.0020, 8.7450, 3),
    ('Menaggio', 46.0205, 9.2390, 3), ('Aosta', 45.7370, 7.3150, 2), ('Tirano', 46.2160, 10.1690, 3),
    ('Como', 45.8100, 9.0840, 2), ('Konstanz', 47.6630, 9.1750, 2), ('Bregenz', 47.5030, 9.7470, 2),
    ('Friedrichshafen', 47.6540, 9.4790, 3), ('Chamonix', 45.9237, 6.8694, 3),
]
FOREIGN_PEAKS = [('Mont Blanc', 45.8326, 6.8652, 4806, 1)]

peaks = [dict(name=n['name'], lat=n['lat'], lon=n['lon'], elev_m=n['elev_m'], rank=n['rank']) for n in names if n['k'] == 'G' and n['show']]
peaks += [dict(name=a, lat=b, lon=c, elev_m=d, rank=e, foreign=1) for a, b, c, d, e in FOREIGN_PEAKS]
passes = [dict(name=n['name'], lat=n['lat'], lon=n['lon'], elev_m=n['elev_m'], rank=n['rank']) for n in names if n['k'] == 'P' and n['show']]
places = [dict(name=n['name'], lat=n['lat'], lon=n['lon'], elev_m=n['elev_m'], rank=n['rank']) for n in names if n['k'] == 'O' and n['show']]
places += [dict(name=a, lat=b, lon=c, elev_m=None, rank=d, foreign=1) for a, b, c, d in FOREIGN_PLACES]

# ---------------------------------------------------------------- Flugplätze
airports = json.load(open(os.path.join(SRC, 'airports.json'), encoding='utf-8'))
SURF = {'ASP': 'Asphalt', 'ASPH': 'Asphalt', 'ASPHALT': 'Asphalt', 'CON': 'Beton', 'CONC': 'Beton', 'CONCRETE': 'Beton',
        'GRASS': 'Gras', 'GRS': 'Gras'}
CLS_FIX = {'LSGR': 'field', 'LSML': 'field'}
for a in airports:
    a['cls'] = CLS_FIX.get(a['icao'], a['cls'])
    if 'rwy' in a:
        a['rwy']['surface'] = SURF.get((a['rwy']['surface'] or '').upper(), '')
apt = {a['icao']: a for a in airports}

# ---------------------------------------------------------------- Routen


def resolve(tok):
    tok = tok.strip()
    if '@' in tok:
        nm, ll = tok.split('@')
        lat, lon = map(float, ll.split(','))
        return dict(name=nm or None, lat=lat, lon=lon, key=nm or f'@{lat:.4f},{lon:.4f}')
    if tok in apt:
        a = apt[tok]
        return dict(name=a['name'], lat=a['lat'], lon=a['lon'], key=tok, icao=tok)
    if tok in byname:
        n = byname[tok]
        return dict(name=n['name'], lat=n['lat'], lon=n['lon'], key=tok, kind=n['k'], elev_m=n['elev_m'])
    raise SystemExit('unbekannter Wegpunkt: ' + tok)


def catmull(pts, step_km=0.6):
    """Zentripetaler Catmull-Rom-Spline durch pts [(lat, lon)]; liefert Punkte und Index je Stützpunkt."""
    lat0 = sum(p[0] for p in pts) / len(pts)
    kx, ky = 111.32 * math.cos(math.radians(lat0)), 110.574
    P = [(p[1] * kx, p[0] * ky) for p in pts]
    out, idx = [], []
    n = len(P)

    def tj(ti, a, b):
        return ti + max(math.hypot(b[0] - a[0], b[1] - a[1]), 1e-9) ** 0.5

    for i in range(n - 1):
        p1, p2 = P[i], P[i + 1]
        p0 = P[i - 1] if i > 0 else (2 * p1[0] - p2[0], 2 * p1[1] - p2[1])
        p3 = P[i + 2] if i + 2 < n else (2 * p2[0] - p1[0], 2 * p2[1] - p1[1])
        t0 = 0.0
        t1 = tj(t0, p0, p1)
        t2 = tj(t1, p1, p2)
        t3 = tj(t2, p2, p3)
        seg = math.hypot(p2[0] - p1[0], p2[1] - p1[1])
        m = max(1, math.ceil(seg / step_km))
        idx.append(len(out))
        for s in range(m):
            t = t1 + (t2 - t1) * s / m

            def lerp(a, b, ta, tb):
                w = (t - ta) / (tb - ta)
                return (a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w)
            a1 = lerp(p0, p1, t0, t1); a2 = lerp(p1, p2, t1, t2); a3 = lerp(p2, p3, t2, t3)
            b1 = lerp(a1, a2, t0, t2); b2 = lerp(a2, a3, t1, t3)
            c = lerp(b1, b2, t1, t2)
            out.append((c[1] / ky, c[0] / kx))
    idx.append(len(out))
    out.append(pts[-1])
    return out, idx


routes = []
for line in open(os.path.join(SRC, 'routes.txt'), encoding='utf-8'):
    line = line.rstrip('\n')
    if not line.strip() or line.startswith('#'):
        continue
    rid, kind, name, ref, wps = line.split('|')
    wp = [resolve(t) for t in wps.split(';')]
    routes.append(dict(id=rid, kind=kind, name=name, ref_ft=int(ref) if ref else None, wp=wp))

# gemeinsame Abschnitte (Kanten) finden -> Spuren, damit sich überlagernde Routen nebeneinander liegen
edges = {}
for r in routes:
    for a, b in zip(r['wp'], r['wp'][1:]):
        edges.setdefault(frozenset((a['key'], b['key'])), []).append(r['id'])
for k in edges:
    edges[k] = sorted(set(edges[k]))

# Kantenliste für die Tallinien-Suche (tools/trace_routes.py)
uniq = {}
for r in routes:
    for a, b in zip(r['wp'], r['wp'][1:]):
        lo, hi = (a, b) if a['key'] <= b['key'] else (b, a)
        uniq.setdefault(lo['key'] + '|' + hi['key'], dict(key=lo['key'] + '|' + hi['key'],
                        a={k: lo.get(k) for k in ('key', 'lat', 'lon', 'kind')},
                        b={k: hi.get(k) for k in ('key', 'lat', 'lon', 'kind')}))
os.makedirs(os.path.join(ROOT, 'build'), exist_ok=True)
json.dump(list(uniq.values()), open(os.path.join(ROOT, 'build', 'route_edges.json'), 'w', encoding='utf-8'), ensure_ascii=False)
PATHS_FILE = os.path.join(SRC, 'route_paths.json')
traced = json.load(open(PATHS_FILE, encoding='utf-8')) if os.path.exists(PATHS_FILE) else {}
missing = [k for k in uniq if k not in traced]
if missing:
    print(f'ACHTUNG: {len(missing)} Kanten ohne Tallinie (Spline als Ersatz) -> tools/trace_routes.py ausführen')

for r in routes:
    # je Kante die Linie holen (Tallinie aus route_paths.json, sonst Spline), in Routenrichtung
    segs, lanes = [], []
    for a, b in zip(r['wp'], r['wp'][1:]):
        fwd = a['key'] <= b['key']
        key = (a['key'] + '|' + b['key']) if fwd else (b['key'] + '|' + a['key'])
        if key in traced:
            c = traced[key] if fwd else traced[key][::-1]
            seg = [(p[1], p[0]) for p in c]
        else:
            seg, _ = catmull([(a['lat'], a['lon']), (b['lat'], b['lon'])])
        segs.append(seg)
        lst = edges[frozenset((a['key'], b['key']))]
        lane = lst.index(r['id']) - (len(lst) - 1) / 2
        lanes.append(lane if fwd else -lane)      # Spur bezieht sich auf die kanonische Richtung der Kante
    parts, start = [], 0
    for i in range(1, len(lanes) + 1):
        if i == len(lanes) or lanes[i] != lanes[start]:
            pts = []
            for s in segs[start:i]:
                pts += s if not pts else s[1:]
            parts.append(dict(lane=lanes[start], c=[[round(p[1], 5), round(p[0], 5)] for p in pts]))
            start = i
    sm = []
    for s in segs:
        sm += s if not sm else s[1:]
    length = sum(hav(a[0], a[1], b[0], b[1]) for a, b in zip(sm, sm[1:]))
    hi = [w for w in r['wp'] if w.get('kind') == 'P']
    top = max(hi, key=lambda w: w['elev_m']) if hi else None
    named = [w['name'] for w in r['wp'] if w['name']]
    # Mittelpunkt entlang der Linie (für das Nummernschild)
    half, acc, mid = length / 2, 0.0, sm[len(sm) // 2]
    for a, b in zip(sm, sm[1:]):
        d = hav(a[0], a[1], b[0], b[1])
        if acc + d >= half:
            f = (half - acc) / d if d else 0
            mid = (a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f)
            break
        acc += d
    # benannte Wegpunkte, auf die gezeichnete Linie gesetzt (Knoten zwischen den Teilstrecken)
    nodes = [s[0] for s in segs] + [segs[-1][-1]]
    wps = [[round(n[1], 5), round(n[0], 5), w['name']] for w, n in zip(r['wp'], nodes) if w['name']]
    # Geländeprofil entlang der Linie: alle ~150 m abtasten, je Abschnitt das Maximum behalten
    samples, acc = [], 0.0
    for a, b in zip(sm, sm[1:]):
        d = hav(a[0], a[1], b[0], b[1])
        n = max(1, int(d / 0.15))
        for i in range(n):
            f = i / n
            samples.append((acc + d * f, dem.elev(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f)))
        acc += d
    samples.append((length, dem.elev(sm[-1][0], sm[-1][1])))
    nb = max(40, min(220, int(round(length / 0.5))))
    prof = [None] * nb
    for dist, h in samples:
        k = min(nb - 1, int(dist / length * nb)) if length else 0
        prof[k] = h if prof[k] is None else max(prof[k], h)
    for k in range(nb):
        if prof[k] is None:
            prof[k] = prof[k - 1] if k else samples[0][1]
    prof = [int(round(h)) for h in prof]
    r.update(wps=wps, prof=prof, max_m=max(prof), _segs=segs,
             _shared=[len(edges[frozenset((a['key'], b['key']))]) > 1 for a, b in zip(r['wp'], r['wp'][1:])])
    r.update(len_km=round(length, 1), parts=parts, via=named, mid=[round(mid[1], 5), round(mid[0], 5)], line=sm,
             top=dict(name=top['name'], elev_m=top['elev_m']) if top else None,
             bbox=[round(min(p[1] for p in sm), 4), round(min(p[0] for p in sm), 4),
                   round(max(p[1] for p in sm), 4), round(max(p[0] for p in sm), 4)])

# Nummernschilder platzieren: möglichst in der Routenmitte, aber nicht auf Städten, Flugplätzen, anderen Schildern
# und nicht auf Abschnitten, die sich mehrere Routen teilen (dort wäre unklar, zu welcher Linie das Schild gehört).
obstacles = [(p['lat'], p['lon'], 1.0 if p['rank'] == 1 else 0.6) for p in places if p['rank'] in (1, 2)]
obstacles += [(a['lat'], a['lon'], 0.9 if a['cls'] != 'field' else 0.5) for a in airports]
placed = []


def along(line, dist):
    acc = 0.0
    for a, b in zip(line, line[1:]):
        d = hav(a[0], a[1], b[0], b[1])
        if acc + d >= dist and d > 0:
            f = (dist - acc) / d
            return (a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f)
        acc += d
    return line[-1]


for r in sorted(routes, key=lambda r: (r['kind'] != 'gafor', r['len_km'])):      # kurze Routen zuerst, sie haben am wenigsten Auswahl
    seg_len = [sum(hav(a[0], a[1], b[0], b[1]) for a, b in zip(sg, sg[1:])) for sg in r['_segs']]
    total = sum(seg_len)
    best, best_score = None, -1e9
    for i in range(20, 81):
        f = i / 100.0
        dist = f * total
        acc, shared = 0.0, False
        for L, sh in zip(seg_len, r['_shared']):
            if acc + L >= dist:
                shared = sh
                break
            acc += L
        pt = along(r['line'], dist)
        clear = min([hav(pt[0], pt[1], o[0], o[1]) / o[2] for o in obstacles] +
                    [hav(pt[0], pt[1], q[0], q[1]) / 1.4 for q in placed] + [14.0])
        score = min(clear, 14.0) - 12.0 * abs(f - 0.5) - (30.0 if shared else 0.0)
        if score > best_score:
            best, best_score = pt, score
    placed.append(best)
    r['mid'] = [round(best[1], 5), round(best[0], 5)]

out_routes = [dict(id=r['id'], kind=r['kind'], name=r['name'], ref_ft=r['ref_ft'], len_km=r['len_km'], via=r['via'],
                   top=r['top'], max_m=r['max_m'], mid=r['mid'], bbox=r['bbox'], wps=r['wps'], prof=r['prof'],
                   parts=r['parts']) for r in routes]

# ---------------------------------------------------------------- Seen
# lakes_0 bis lakes_3: Umrisse aus ch.bafu.vec25-seen (BAFU/swisstopo, VECTOR25), Seen ab 1,5 km², vereinfacht.
# lakes_4 und lakes_5: Seen im Grenzgebiet und im nahen Ausland aus ch.swisstopo.vec200-landcover (swissTLMRegio);
# gleichnamige Einträge (Bodensee, Lago Maggiore) ersetzen die an der Landesgrenze abgeschnittenen VECTOR25-Umrisse.
# Zeilenformat: Name;Fläche km²;LabelLon,LabelLat;lon lat dlon dlat ...  (ganze Zahlen = Grad × 10 000, ab dem 2. Paar Differenzen)
LAKE_NAMES = {'Le Léman': 'Lac Léman', 'Thuner See': 'Thunersee', 'Bieler See': 'Bielersee', 'Zuger See': 'Zugersee',
              'Brienzer See': 'Brienzersee', 'Sempacher See': 'Sempachersee', 'Hallwiler See': 'Hallwilersee',
              'Baldegger See': 'Baldeggersee', 'Wägitaler See': 'Wägitalersee', 'Klöntaler See': 'Klöntalersee',
              'Lauerzer See': 'Lauerzersee', 'Lac de Morat': 'Murtensee', 'Lej da Segl': 'Silsersee',
              'Lej da Silvaplauna': 'Silvaplanersee', 'Stausee Mattmark': 'Mattmarksee'}
lakes_by_name = {}
for i in range(99):
    f = os.path.join(SRC, f'lakes_{i}.txt')
    if not os.path.exists(f):
        break
    for line in open(f, encoding='utf-8'):
        line = line.strip()
        if not line:
            continue
        nm, area, lab, nums = line.split(';')
        v = [int(t) for t in nums.split()]
        assert len(v) % 2 == 0 and len(v) >= 8, nm
        x, y, ring = 0, 0, []
        for j in range(0, len(v), 2):
            x, y = (v[j], v[j + 1]) if j == 0 else (x + v[j], y + v[j + 1])
            ring.append([x / 1e4, y / 1e4])
        if ring[0] != ring[-1]:
            ring.append(ring[0])
        lon, lat = map(float, lab.split(','))
        nm = LAKE_NAMES.get(nm, nm)
        lakes_by_name[nm] = dict(name=nm, area=float(area), label=[lon, lat], ring=ring)
lakes = sorted(lakes_by_name.values(), key=lambda l: -l['area'])

GROUPS = [
    ('00', 'Basel – Schaffhausen – Altenrhein', ['01', '02']),
    ('10', 'Genève – Grenchen – Zürich – Altenrhein', ['11', '12', '13']),
    ('20', 'Montreux – Bern – Zürich', ['21', '22']),
    ('30', 'Spiez – Meiringen – Brünig – Goldau', ['32', '33']),
    ('40', 'Genève – Simplonpass – Domodossola – Lugano', ['41', '42', '43', '44', '45']),
    ('50', 'Basel – Gemmipass – Sion', ['51', '52', '53']),
    ('70', 'Zürich – Gotthardpass – Lugano', ['71', '72', '73']),
    ('80', 'Zürich – Lukmanierpass – Biasca', ['81', '82', '83']),
    ('90', 'Altenrhein – Julierpass – Malojapass – Lugano', ['91', '92', '93']),
]

data = dict(
    generated=datetime.date.today().isoformat(),
    airports=airports, peaks=peaks, passes=passes, places=places, lakes=lakes, routes=out_routes,
    groups=[dict(id=a, name=b, routes=c) for a, b, c in GROUPS],
)
js = 'window.ALPINAV_DATA = ' + json.dumps(data, ensure_ascii=False, separators=(',', ':')) + ';\n'
os.makedirs(os.path.join(ROOT, 'src'), exist_ok=True)
open(os.path.join(ROOT, 'src', 'data.js'), 'w', encoding='utf-8').write(js)
# Zwischenstand für die Qualitätsprüfung (Geländeprofil)
json.dump([dict(id=r['id'], ref_ft=r['ref_ft'], wp=[[w['lat'], w['lon'], w['name']] for w in r['wp']],
                line=[[round(p[1], 5), round(p[0], 5)] for p in r['line']]) for r in routes],
          open(os.path.join(ROOT, 'build', 'routes_qa.json'), 'w', encoding='utf-8'), ensure_ascii=False)

print(f"{len(airports)} Flugplätze, {len(peaks)} Gipfel, {len(passes)} Pässe, {len(places)} Orte, {len(lakes)} Seen, {len(routes)} Routen")
print(f"data.js: {len(js) / 1024:.0f} KB")
shared = {tuple(sorted(k)): v for k, v in edges.items() if len(v) > 1}
print(f"{len(shared)} gemeinsame Abschnitte:", sorted({'+'.join(v) for v in shared.values()}))
for r in routes:
    print(f"  {r['id']:>2} {r['len_km']:6.1f} km  {r['name']}" + (f"  [höchster Pass: {r['top']['name']} {r['top']['elev_m']} m]" if r['top'] else ''))
print('--- Hinweise ---')
for w in warn:
    print('  ' + w)
