#!/usr/bin/env python3
"""Schreibt src/border.js: die Landesgrenze der Schweiz als vereinfachter Umriss.

Quelle ist der Datensatz 85633051 (Schweiz) von Who's On First, dessen Geometrie über Quattroshapes von swisstopo stammt:
https://raw.githubusercontent.com/whosonfirst-data/whosonfirst-data-admin-ch/master/data/856/330/51/85633051.geojson
Die Datei ist rund 1,4 MB gross und liegt darum nicht im Projekt: herunterladen und den Pfad angeben.

Der Umriss wird auf rund 20 m genau vereinfacht (Douglas-Peucker). Abgelegt sind ganze Zahlen in 1e-5 Grad, der erste
Punkt ganz, alle weiteren als Differenz zum Vorgänger. Der erste Ring ist die Schweiz, die weiteren sind die Enklaven
im Landesinnern (Campione d'Italia und Büsingen am Hochrhein).

Aufruf: python3 -I tools/make_border.py <projektordner> <85633051.geojson> [Toleranz in Metern]
"""
import json, math, os, sys

ROOT = sys.argv[1] if len(sys.argv) > 1 else '.'
if len(sys.argv) < 3:
    raise SystemExit(__doc__)
TOL = float(sys.argv[3]) if len(sys.argv) > 3 else 20.0
SCALE = 100000
K = math.cos(math.radians(46.8))


def xy(p):
    return (p[0] * 111320.0 * K, p[1] * 110574.0)


def douglas_peucker(pts, tol):
    """Offene Linie vereinfachen, ohne Rekursion."""
    n = len(pts)
    keep = [False] * n
    keep[0] = keep[-1] = True
    flat = [xy(p) for p in pts]
    stack = [(0, n - 1)]
    while stack:
        a, b = stack.pop()
        if b - a < 2:
            continue
        ax, ay = flat[a]
        dx, dy = flat[b][0] - ax, flat[b][1] - ay
        l2 = dx * dx + dy * dy
        best, at = -1.0, -1
        for i in range(a + 1, b):
            px, py = flat[i]
            t = 0.0 if l2 == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / l2))
            d = math.hypot(px - (ax + t * dx), py - (ay + t * dy))
            if d > best:
                best, at = d, i
        if best > tol:
            keep[at] = True
            stack.append((a, at))
            stack.append((at, b))
    return [p for p, k in zip(pts, keep) if k]


def simplify_ring(ring, tol):
    """Geschlossenen Ring vereinfachen: am fernsten Punkt teilen, beide Hälften einzeln."""
    if ring[0] == ring[-1]:
        ring = ring[:-1]
    x0, y0 = xy(ring[0])
    far = max(range(len(ring)), key=lambda i: (xy(ring[i])[0] - x0) ** 2 + (xy(ring[i])[1] - y0) ** 2)
    a = douglas_peucker(ring[:far + 1], tol)
    b = douglas_peucker(ring[far:] + [ring[0]], tol)
    return a + b[1:-1]


def area(ring):
    return sum(ring[i][0] * ring[(i + 1) % len(ring)][1] - ring[(i + 1) % len(ring)][0] * ring[i][1] for i in range(len(ring))) / 2


def encode(ring):
    out, px, py = [], 0, 0
    for lon, lat in ring:
        x, y = round(lon * SCALE), round(lat * SCALE)
        if out and x == px and y == py:
            continue
        out += [x - px, y - py]
        px, py = x, y
    return out


with open(sys.argv[2], encoding='utf-8') as f:
    feature = json.load(f)
geom = feature['geometry']
polys = geom['coordinates'] if geom['type'] == 'MultiPolygon' else [geom['coordinates']]
polys.sort(key=lambda poly: -abs(area(poly[0])))
main = polys[0]
rings = [simplify_ring([p[:2] for p in main[0]], TOL)]
for hole in main[1:]:
    rings.append(simplify_ring([p[:2] for p in hole], min(TOL, 8.0)))
lon = [p[0] for p in rings[0]]
lat = [p[1] for p in rings[0]]
if not (5.9 < min(lon) < 6.0 and 10.4 < max(lon) < 10.6 and 45.8 < min(lat) < 45.9 and 47.7 < max(lat) < 47.9):
    raise SystemExit('Der Umriss passt nicht zur Schweiz: %s' % [min(lon), min(lat), max(lon), max(lat)])

out = os.path.join(ROOT, 'src', 'border.js')
with open(out, 'w', encoding='utf-8', newline='\n') as f:
    f.write('/* Landesgrenze der Schweiz, auf rund %d m vereinfacht. Quelle: swisstopo über Quattroshapes (CC BY) und Who\'s On First.\n' % round(TOL))
    f.write(' * rings: zuerst die Schweiz, dann die Enklaven im Landesinnern. Ganze Zahlen in 1e-5 Grad, ab dem zweiten Punkt Differenzen.\n')
    f.write(' * Erzeugt von tools/make_border.py. */\n')
    f.write('window.ALPINAV_BORDER = ' + json.dumps({'scale': SCALE, 'rings': [encode(r) for r in rings]}, separators=(',', ':')) + ';\n')
print('%s: %s Punkte, %.1f kB' % (out, ' + '.join(str(len(r)) for r in rings), os.path.getsize(out) / 1e3))
