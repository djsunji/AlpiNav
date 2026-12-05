#!/usr/bin/env python3
"""Prüft die gezeichneten Routen gegen das Gelände: höchster Geländepunkt unter der Linie vs. Referenzhöhe / Passhöhe."""
import json, math, sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import dem

ROOT = sys.argv[1]
only = set(sys.argv[2:])
routes = json.load(open(os.path.join(ROOT, 'build', 'routes_qa.json'), encoding='utf-8'))


def hav(a, b):
    r = math.radians
    h = math.sin(r(b[0] - a[0]) / 2) ** 2 + math.cos(r(a[0])) * math.cos(r(b[0])) * math.sin(r(b[1] - a[1]) / 2) ** 2
    return 12742 * math.asin(math.sqrt(h))


for r in routes:
    if only and r['id'] not in only:
        continue
    line = [(p[1], p[0]) for p in r['line']]
    samples = []
    dist = 0.0
    for a, b in zip(line, line[1:]):
        d = hav(a, b)
        n = max(1, int(d / 0.12))
        for i in range(n):
            f = i / n
            lat = a[0] + (b[0] - a[0]) * f; lon = a[1] + (b[1] - a[1]) * f
            samples.append((dist + d * f, lat, lon, dem.elev(lat, lon)))
        dist += d
    top = max(samples, key=lambda s: s[3])
    ref_m = r['ref_ft'] * 0.3048 if r['ref_ft'] else None
    flag = ''
    if ref_m is not None and top[3] > ref_m:
        flag = f"  !!! über Referenzhöhe um {top[3] - ref_m:.0f} m"
    print(f"{r['id']:>2}: max {top[3]:5.0f} m ({top[3] / 0.3048:5.0f} ft) bei km {top[0]:5.1f} [{top[1]:.4f},{top[2]:.4f}]"
          + (f"  Ref {r['ref_ft']} ft ({ref_m:.0f} m)" if ref_m else '') + flag)
    if only:
        # Profil grob ausgeben: je Wegpunkt-Abschnitt das Maximum
        wp = r['wp']
        # nächstgelegener Sample-Index je Wegpunkt
        idx = []
        for w in wp:
            idx.append(min(range(len(samples)), key=lambda i: (samples[i][1] - w[0]) ** 2 + ((samples[i][2] - w[1]) * 0.68) ** 2))
        for (a, ia), (b, ib) in zip(zip(wp, idx), zip(wp[1:], idx[1:])):
            seg = samples[min(ia, ib): max(ia, ib) + 1] or [samples[ia]]
            m = max(seg, key=lambda s: s[3])
            print(f"      {str(a[2] or '·'):>22} -> {str(b[2] or '·'):<22} max {m[3]:5.0f} m bei [{m[1]:.4f},{m[2]:.4f}]  Start {samples[ia][3]:5.0f} m")
