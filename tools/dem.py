"""Kleiner Helfer: Höhen aus den offenen Terrarium-Kacheln (AWS Terrain Tiles) lesen. Nur für die Prüfung beim Bauen."""
import math, os, subprocess, time
import numpy as np
from PIL import Image

# Kacheln werden beim ersten Gebrauch geladen und in build/dem (oder in $DEM_CACHE) abgelegt
CACHE = os.environ.get('DEM_CACHE') or os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'build', 'dem')
os.makedirs(CACHE, exist_ok=True)
URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'
_tiles = {}


def tile_path(z, x, y):
    return os.path.join(CACHE, f'{z}_{x}_{y}.png')


def intact(p):
    """True, wenn die Kachel vollständig auf der Platte liegt (abgebrochene Übertragungen fallen hier auf)."""
    try:
        with Image.open(p) as im:
            im.load()
            return im.size == (256, 256)
    except Exception:
        return False


def fetch(z, x, y):
    p = tile_path(z, x, y)
    if os.path.exists(p) and intact(p):
        return p
    for attempt in range(5):
        r = subprocess.run(['curl', '-s', '-f', '-m', '90', '-o', p + '.part', URL.format(z=z, x=x, y=y)])
        if r.returncode == 0 and intact(p + '.part'):
            os.replace(p + '.part', p)
            return p
        time.sleep(2 + 3 * attempt)
    raise RuntimeError(f'Höhenkachel {z}/{x}/{y} konnte nicht geladen werden')


def load(z, x, y):
    k = (z, x, y)
    if k not in _tiles:
        im = np.asarray(Image.open(fetch(z, x, y)).convert('RGB')).astype(np.float64)
        _tiles[k] = im[:, :, 0] * 256 + im[:, :, 1] + im[:, :, 2] / 256 - 32768
    return _tiles[k]


def lonlat_to_tile(lon, lat, z):
    n = 2 ** z
    x = (lon + 180) / 360 * n
    y = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n
    return x, y


def elev(lat, lon, z=11):
    x, y = lonlat_to_tile(lon, lat, z)
    tx, ty = int(x), int(y)
    t = load(z, tx, ty)
    px = min(255, int((x - tx) * 256)); py = min(255, int((y - ty) * 256))
    return float(t[py, px])
