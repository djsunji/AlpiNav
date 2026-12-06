#!/usr/bin/env python3
"""Schreibt src/stations.js aus data-src/meteoschweiz_stationen.txt (Kürzel;Name;Länge;Breite;Höhe).

Aufruf: python3 -I tools/make_stations.py <projektordner>
"""
import json, os, sys

ROOT = sys.argv[1] if len(sys.argv) > 1 else '.'
rows = []
with open(os.path.join(ROOT, 'data-src', 'meteoschweiz_stationen.txt'), encoding='utf-8') as f:
    for line in f:
        line = line.strip()
        if not line or line.startswith('#'):
            continue
        k, name, lon, lat, h = line.split(';')
        rows.append([k, name, round(float(lon), 4), round(float(lat), 4), int(h)])
rows.sort(key=lambda r: r[0])
out = os.path.join(ROOT, 'src', 'stations.js')
with open(out, 'w', encoding='utf-8', newline='\n') as f:
    f.write('/* Messstationen von MeteoSchweiz: [Kürzel, Name, Länge, Breite, Höhe m]. Erzeugt von tools/make_stations.py. */\n')
    f.write('window.ALPINAV_STATIONS = ' + json.dumps(rows, ensure_ascii=False, separators=(',', ':')) + ';\n')
print('%s: %d Stationen' % (out, len(rows)))
