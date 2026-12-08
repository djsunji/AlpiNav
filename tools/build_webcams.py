#!/usr/bin/env python3
"""Baut aus data-src/webcams.json die fest eingebaute Liste der Webcams, src/webcams-data.js.

data-src/webcams.json ist die zusammengetragene Liste: je Kamera Name, Ort, Gebiet, Kanton, Art, Anbieter, Adresse, Bildadresse,
Koordinaten (oder null, solange der Standort nicht nachgeschlagen ist), Höhe, Genauigkeit (cam, site: der Ort der Kamera; area: nur
das Gebiet) und die Quelle der Koordinaten. In die App kommen die Kameras mit Koordinaten. Stehen mehrere am selben Punkt, rücken
sie auf einem kleinen Kreis auseinander, damit jede ihr Symbol bekommt.

Aufruf: python3 -I tools/build_webcams.py <projektordner> [Stand JJJJ-MM-TT]
"""
import datetime, json, math, os, re, sys, unicodedata

ROOT = sys.argv[1] if len(sys.argv) > 1 else '.'
STAND = sys.argv[2] if len(sys.argv) > 2 else datetime.date.today().isoformat()
URL = re.compile(r'^https://[^\s<>"\'`\\]+\.[^\s<>"\'`\\]+$')
KINDS = ('Flugplatz', 'Pass', 'Hütte', 'Gipfel', 'Bergbahn', 'Skigebiet', 'Aussichtspunkt', 'See', 'Ort', 'Hotel')

with open(os.path.join(ROOT, 'data-src', 'webcams.json'), encoding='utf-8') as f:
    src = json.load(f)

rows, seen = [], set()
for x in src:
    lat, lon, url, name = x.get('lat'), x.get('lon'), (x.get('url') or '').strip(), re.sub(r'\s+', ' ', x.get('name') or '').strip()
    if lat is None or lon is None or not name or not URL.match(url) or len(url) > 400:
        continue
    if not (45.6 <= lat <= 48.0 and 5.7 <= lon <= 10.7):
        raise SystemExit('ausserhalb der Karte: %s' % name)
    key = (re.sub(r'^https://(www\.)?', '', url).rstrip('/').lower(), name.lower())
    if key in seen:
        continue
    seen.add(key)
    img = (x.get('img') or '').strip()
    rows.append({'name': name[:70], 'lon': float(lon), 'lat': float(lat), 'url': url, 'kind': x.get('type') if x.get('type') in KINDS else '',
                 'ele': int(round(x['ele'])) if isinstance(x.get('ele'), (int, float)) and 100 < x['ele'] < 5000 else 0,
                 'approx': 0 if x.get('precision') in ('cam', 'site') else 1, 'img': img if URL.match(img) else ''})

def km(a, b):
    return math.hypot((a['lon'] - b['lon']) * 111.32 * math.cos(math.radians(a['lat'])), (a['lat'] - b['lat']) * 110.574)


def plain(t):
    t = unicodedata.normalize('NFKD', t.lower())
    return re.sub(r'[^a-z0-9]+', ' ', ''.join(c for c in t if not unicodedata.combining(c))).strip()


# Dieselbe Kamera aus zwei Quellen (gleicher Name, höchstens 1 km auseinander): die bessere bleibt. Besser ist die Adresse der Kamera
# selbst (Roundshot) vor der Seite eines Gebiets, dann ein eingemessener Standort, dann ein Bild.
def rank(r):
    return (0 if 'roundshot.' in r['url'] else 1, r['approx'], 0 if r['img'] else 1)


# Dieselbe Kamera unter zwei Namen: gleiche Adresse (ohne #...), höchstens 1 km auseinander, und entweder eine Adresse von Roundshot (eine
# Kamera je Adresse) oder, am selben Punkt, ein gemeinsames Wort von mindestens 6 Buchstaben, das sonst kein Eintrag dieser Adresse trägt. Eine Seite eines
# Gebiets mit mehreren Kameras («Lenzerheide Scharmoin», «Lenzerheide Alp Stätz») bleibt so getrennt.
def page(u):
    return re.sub(r'^https://(www\.)?', '', u.lower()).split('#')[0].rstrip('/')


def words(n):
    return {w for w in plain(n).split() if len(w) >= 6}


per_page = {}
for r in rows:
    per_page.setdefault(page(r['url']), []).append(words(r['name']))


def same_cam(q, r):
    if page(q['url']) != page(r['url']) or km(q, r) >= 1.0:
        return False
    if 'roundshot.' in r['url']:
        return True
    common = words(q['name']) & words(r['name'])          # auf der Seite eines Gebiets: am selben Punkt (300 m), «Disentis Gendusas» und «Disentis Lai Alv» bleiben zwei
    return km(q, r) < 0.3 and any(sum(1 for ws in per_page[page(r['url'])] if w in ws) == 2 for w in common)


kept = []
for r in sorted(rows, key=rank):
    if any((plain(q['name']) == plain(r['name']) and km(q, r) < 1.0) or same_cam(q, r) for q in kept):
        continue
    kept.append(r)
rows = kept

# Kameras am selben Punkt (bis 40 m) auf einen Kreis legen: 90 m, bei nur ungefähr bekanntem Standort 160 m
clusters = []
for r in sorted(rows, key=lambda r: (r['lat'], r['lon'], r['name'])):
    for c in clusters:
        if km(c[0], r) < 0.04:
            c.append(r)
            break
    else:
        clusters.append([r])
for g in clusters:
    if len(g) < 2:
        continue
    lat0, lon0 = g[0]['lat'], g[0]['lon']
    for k, r in enumerate(sorted(g, key=lambda r: r['name'])):
        rad = 160.0 if r['approx'] else 90.0
        a = 2 * math.pi * k / len(g)
        r['lat'] = lat0 + rad * math.cos(a) / 110574.0
        r['lon'] = lon0 + rad * math.sin(a) / (111320.0 * math.cos(math.radians(lat0)))

rows.sort(key=lambda r: (r['name'].lower(), r['lat']))
lines = [json.dumps([r['name'], round(r['lon'], 5), round(r['lat'], 5), r['url'], r['kind'], r['ele'], r['approx'], r['img']], ensure_ascii=False, separators=(',', ':')) for r in rows]
text = ('/* AlpiNav – fest eingebaute Webcams (ALPINAV_WEBCAMS). Erzeugt von tools/build_webcams.py aus data-src/webcams.json: nicht von Hand ändern.\n'
        ' * Kameras der Skigebiete, Bergbahnen, Hütten und Orte und Roundshot-Panoramen, von den Websites der Betreiber zusammengetragen.\n'
        ' * Je Zeile: Name, Länge, Breite, Adresse, Art, Höhe in m (0: nicht bekannt), 1 = Standort nur ungefähr (das Gebiet), Adresse des Bilds. */\n'
        '(function (root) {\n'
        "  var D = { checked: '%s', found: %d, cams: [\n%s\n  ] };\n"
        "  if (typeof module === 'object' && module.exports) module.exports = D; else root.ALPINAV_WEBCAMS = D;\n"
        "})(typeof self !== 'undefined' ? self : this);\n") % (STAND, len(src), ',\n'.join(lines))
if '</script' in text.lower() or '<!--' in text:
    raise SystemExit('Skript-Ende oder HTML-Kommentar in den Daten')
out = os.path.join(ROOT, 'src', 'webcams-data.js')
with open(out, 'w', encoding='utf-8', newline='\n') as f:
    f.write(text)
print('%s: %d von %d Webcams mit Standort, %d davon nur ungefähr, %.0f kB' % (out, len(rows), len(src), sum(r['approx'] for r in rows), os.path.getsize(out) / 1e3))
