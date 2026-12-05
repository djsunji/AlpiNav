#!/usr/bin/env python3
"""Baut das mitgelieferte Gelände für das Artefakt.

Im Artefakt sind fremde Kartendienste gesperrt, darum bringt es sein Gelände als eigene Dateien mit:
512-Pixel-Kacheln in Terrarium-Kodierung, verlustfreies WebP, auf ganze Meter gerundet. Quelle sind die offenen
Terrain Tiles (Mapzen, AWS Open Data); jede Kachel entsteht aus vier 256er-Kacheln der nächsttieferen Zoomstufe.

Aufruf: python3 -I tools/build_dem_tiles.py <projektordner> [ausgabeordner]
Fertige Kacheln bleiben stehen, ein abgebrochener Lauf lässt sich also einfach wiederholen. JOBS=2 begrenzt die Prozesse.
"""
import json, math, os, sys
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
import numpy as np
from PIL import Image
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import dem

ROOT = sys.argv[1] if len(sys.argv) > 1 else '.'
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(ROOT, 'artifact', 'dem')
# Abdeckung je Zoomstufe als [x0, y0, x1, y1]: weit herum grob, über der Schweiz fein (Stufe 10 = rund 50 m je Bildpunkt)
RANGES = {5: [16, 10, 17, 11], 6: [32, 21, 34, 23], 7: [65, 43, 68, 46], 8: [131, 88, 136, 92],
          9: [264, 177, 271, 183], 10: [528, 356, 542, 365]}


def lon(x, z):
    return x / 2 ** z * 360 - 180


def lat(y, z):
    return math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / 2 ** z))))


def source(z, x, y):
    im = np.asarray(Image.open(dem.tile_path(z, x, y)).convert('RGB')).astype(np.int64)
    return im[:, :, 0] * 256 + im[:, :, 1] + im[:, :, 2] / 256.0 - 32768


def decode(path):
    """Höhen in ganzen Metern + 32768 aus einer fertigen Kachel, None wenn sie fehlt oder beschädigt ist."""
    try:
        back = np.asarray(Image.open(path).convert('RGB')).astype(np.int64)
    except Exception:
        return None
    if back.shape != (512, 512, 3) or back[:, :, 2].any():
        return None
    return back[:, :, 0] * 256 + back[:, :, 1]


def build(t):
    z, x, y = t
    elev = np.zeros((512, 512))
    for dx in (0, 1):
        for dy in (0, 1):
            elev[dy * 256:(dy + 1) * 256, dx * 256:(dx + 1) * 256] = source(z + 1, 2 * x + dx, 2 * y + dy)
    v = np.round(elev).astype(np.int64) + 32768
    path = os.path.join(OUT, str(z), str(x), f'{y}.webp')
    have = decode(path) if os.path.exists(path) else None
    if have is None or not np.array_equal(have, v):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        rgb = np.stack([v >> 8, v & 255, np.zeros_like(v)], axis=-1).astype(np.uint8)
        Image.fromarray(rgb, 'RGB').save(path + '.part', 'WEBP', lossless=True, quality=100, method=6)
        if not np.array_equal(decode(path + '.part'), v):
            raise RuntimeError(f'Kachel {z}/{x}/{y} kommt nicht verlustfrei zurück')
        os.replace(path + '.part', path)
    return os.path.getsize(path)


def main():
    targets = [(z, x, y) for z, r in sorted(RANGES.items())
               for x in range(r[0], r[2] + 1) for y in range(r[1], r[3] + 1)]
    need = sorted({(z + 1, 2 * x + dx, 2 * y + dy) for z, x, y in targets for dx in (0, 1) for dy in (0, 1)})
    missing = [t for t in need if not (os.path.exists(dem.tile_path(*t)) and dem.intact(dem.tile_path(*t)))]
    print(f'{len(targets)} Kacheln zu bauen, {len(need)} Quellkacheln, davon {len(missing)} noch zu laden', flush=True)
    with ThreadPoolExecutor(3) as pool:          # wenige Verbindungen gleichzeitig, sonst bricht die Übertragung ab
        for i, _ in enumerate(pool.map(lambda t: dem.fetch(*t), missing)):
            if i % 100 == 0:
                print(f'  geladen {i}/{len(missing)}', flush=True)

    total = 0
    jobs = int(os.environ.get('JOBS') or os.cpu_count() or 2)
    with ProcessPoolExecutor(jobs) as pool:      # das verlustfreie Packen braucht einige Sekunden je Kachel
        for n, size in enumerate(pool.map(build, targets, chunksize=4)):
            total += size
            if n % 40 == 0:
                print(f'  {n}/{len(targets)}  {total / 1e6:.1f} MB', flush=True)

    zs = sorted(RANGES)
    r = RANGES[zs[0]]
    bounds = [lon(r[0], zs[0]), lat(r[3] + 1, zs[0]), lon(r[2] + 1, zs[0]), lat(r[1], zs[0])]
    index = dict(base='dem/', ext='webp', tileSize=512, minzoom=zs[0], maxzoom=zs[-1],
                 bounds=[round(b, 5) for b in bounds], ranges={str(z): RANGES[z] for z in zs})
    with open(os.path.join(OUT, 'index.js'), 'w', encoding='utf-8', newline='\n') as f:
        f.write('/* Mitgeliefertes Gelände: Terrain Tiles (Mapzen, AWS Open Data), auf ganze Meter gerundet */\n'
                'window.ALPINAV_DEM = ' + json.dumps(index, separators=(',', ':')) + ';\n')
    print(f'{len(targets)} Kacheln, {total / 1e6:.1f} MB -> {OUT}')


if __name__ == '__main__':
    main()
