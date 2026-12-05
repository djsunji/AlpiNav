#!/usr/bin/env python3
"""Legt jede Routen-Teilstrecke (Kante zwischen zwei Wegpunkten) als Tallinie ins Gelände.

Verfahren: Wegpunkte (ausser Pässe) auf den tiefsten Punkt im Umkreis setzen, dann den günstigsten Weg über das
Höhenmodell suchen, wobei Höhe über dem Talboden teuer ist. Ergebnis: data-src/route_paths.json
Aufruf: python3 -I tools/trace_routes.py <projektordner>
"""
import json, math, os, sys
import numpy as np
from skimage.graph import route_through_array
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import dem

ROOT = sys.argv[1]
Z = 10
SCALE = float(sys.argv[2]) if len(sys.argv) > 2 else 40.0
edges = json.load(open(os.path.join(ROOT, 'build', 'route_edges.json'), encoding='utf-8'))

# Mosaik aufbauen
W, S, E, N = 5.85, 45.60, 10.65, 47.95
x0, y0 = map(int, dem.lonlat_to_tile(W, N, Z))
x1, y1 = map(int, dem.lonlat_to_tile(E, S, Z))
nx, ny = x1 - x0 + 1, y1 - y0 + 1
mos = np.zeros((ny * 256, nx * 256), dtype=np.float32)
for ty in range(y0, y1 + 1):
    for tx in range(x0, x1 + 1):
        mos[(ty - y0) * 256:(ty - y0 + 1) * 256, (tx - x0) * 256:(tx - x0 + 1) * 256] = dem.load(Z, tx, ty)
print('Mosaik', mos.shape, 'Kacheln', nx * ny)


def to_px(lat, lon):
    x, y = dem.lonlat_to_tile(lon, lat, Z)
    return (y - y0) * 256, (x - x0) * 256            # (row, col) als float


def to_ll(r, c):
    n = 2 ** Z
    lon = (c / 256 + x0) / n * 360 - 180
    lat = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * (r / 256 + y0) / n))))
    return lat, lon


M_PER_PX = 156543.03 * math.cos(math.radians(46.8)) / 2 ** Z      # ~105 m


def snap(lat, lon, radius_m=1200):
    r, c = to_px(lat, lon)
    R = int(radius_m / M_PER_PX)
    ri, ci = int(r), int(c)
    win = mos[ri - R:ri + R + 1, ci - R:ci + R + 1]
    yy, xx = np.mgrid[-R:R + 1, -R:R + 1]
    d2 = yy ** 2 + xx ** 2
    inside = d2 <= R * R
    lo = win[inside].min()
    cand = inside & (win <= lo + 2.0)
    k = np.argmin(np.where(cand, d2, 10 ** 9))
    return ri + int(yy.flat[k]), ci + int(xx.flat[k])


def seg_excess(a, b, limit):
    """Höchster Geländepunkt unter der Geraden a-b minus limit (in m)."""
    n = max(2, int(math.hypot(b[0] - a[0], b[1] - a[1]) * 2))
    worst = -1e9
    for i in range(n + 1):
        f = i / n
        r = int(a[0] + (b[0] - a[0]) * f); c = int(a[1] + (b[1] - a[1]) * f)
        worst = max(worst, float(mos[r, c]) - limit)
    return worst


def dp(points, tol, slack=18.0):
    """Douglas-Peucker auf Pixelkoordinaten, geländebewusst: eine Abkürzung ist nur erlaubt, wenn die Gerade
    nicht mehr als `slack` Meter über den höchsten Punkt des ursprünglichen Wegstücks steigt."""
    if len(points) < 3:
        return points
    a, b = np.array(points[0], float), np.array(points[-1], float)
    ab = b - a
    L = np.hypot(*ab) or 1e-9
    P = np.array(points, float)
    d = np.abs(ab[0] * (P[:, 1] - a[1]) - ab[1] * (P[:, 0] - a[0])) / L
    i = int(np.argmax(d))
    if d[i] > tol:
        return dp(points[:i + 1], tol, slack)[:-1] + dp(points[i:], tol, slack)
    raw_top = max(float(mos[int(r), int(c)]) for r, c in points)
    if seg_excess(points[0], points[-1], raw_top) > slack:
        if d[i] < 0.5:
            i = len(points) // 2
        if 0 < i < len(points) - 1:
            return dp(points[:i + 1], tol, slack)[:-1] + dp(points[i:], tol, slack)
    return [points[0], points[-1]]


def chaikin(pts, it=2):
    for _ in range(it):
        if len(pts) < 3:
            break
        out = [pts[0]]
        for p, q in zip(pts, pts[1:]):
            out.append((0.75 * p[0] + 0.25 * q[0], 0.75 * p[1] + 0.25 * q[1]))
            out.append((0.25 * p[0] + 0.75 * q[0], 0.25 * p[1] + 0.75 * q[1]))
        out.append(pts[-1])
        pts = out
    return pts


snapped = {}
paths = {}
for e in edges:
    ends = []
    for w in (e['a'], e['b']):
        if w['key'] not in snapped:
            if w.get('kind') == 'P':
                r, c = to_px(w['lat'], w['lon'])
                snapped[w['key']] = (int(r), int(c))
            else:
                snapped[w['key']] = snap(w['lat'], w['lon'])
        ends.append(snapped[w['key']])
    (ra, ca), (rb, cb) = ends
    dist = math.hypot(ra - rb, ca - cb)
    pad = int(max(2500 / M_PER_PX, 0.35 * dist))
    r_lo, r_hi = max(0, min(ra, rb) - pad), min(mos.shape[0], max(ra, rb) + pad + 1)
    c_lo, c_hi = max(0, min(ca, cb) - pad), min(mos.shape[1], max(ca, cb) + pad + 1)
    win = mos[r_lo:r_hi, c_lo:c_hi]
    h0 = float(win.min())
    cost = np.exp(np.clip(win - h0, 0, 4000) / SCALE)      # Höhe über dem Talboden wird exponentiell teuer
    idx, total = route_through_array(cost, (ra - r_lo, ca - c_lo), (rb - r_lo, cb - c_lo), fully_connected=True, geometric=True)
    pts = [(r + r_lo + 0.5, c + c_lo + 0.5) for r, c in idx]
    pts = chaikin(dp(pts, 2.6), 2)
    ll = [to_ll(r, c) for r, c in pts]
    paths[e['key']] = [[round(lon, 5), round(lat, 5)] for lat, lon in ll]
    top = max(float(mos[r, c]) for r, c in [(r + r_lo, c + c_lo) for r, c in idx])
    print(f"{e['key'][:60]:<60} {dist * M_PER_PX / 1000:5.1f} km  Pfad {len(idx) * M_PER_PX / 1000:5.1f} km  max {top:5.0f} m  {len(ll)} Punkte")

json.dump(paths, open(os.path.join(ROOT, 'data-src', 'route_paths.json'), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print(len(paths), 'Kanten')
