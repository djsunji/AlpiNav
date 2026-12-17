#!/usr/bin/env python3
"""Vorschaubilder der Grundkarten für die Kartenauswahl: je ein Ausschnitt am Thunersee (Thun, See, Niesen, Interlaken),
aus vier Kacheln von swisstopo, BAZL und VBS zusammengesetzt, verkleinert und als JPEG in src/thumbs.js eingebettet.
So zeigt die Auswahl echte Kartenbilder, sofort und auch ohne Verbindung.

Aufruf: python3 -I tools/make_thumbs.py <projektordner>
"""
import base64, io, os, sys, urllib.request
from PIL import Image

ROOT = sys.argv[1] if len(sys.argv) > 1 else '.'
Z, X, Y = 11, 1067, 722          # zwei mal zwei Kacheln ab hier: Thunersee mit Spiez, Niesen und Interlaken
LAYERS = {
    'karte': ('ch.swisstopo.pixelkarte-farbe', 'jpeg', Z),
    'luftbild': ('ch.swisstopo.swissimage', 'jpeg', Z),
    'icao': ('ch.bazl.luftfahrtkarten-icao', 'png', 10),
    'segelflug': ('ch.bazl.segelflugkarte', 'png', 10),
    'gefahr': ('ch.vbs.sperr-gefahrenzonenkarte', 'png', 10),
    'grau': ('ch.swisstopo.pixelkarte-grau', 'jpeg', Z),
}

def tile(layer, ext, z, x, y):
    url = 'https://wmts.geo.admin.ch/1.0.0/%s/default/current/3857/%d/%d/%d.%s' % (layer, z, x, y, ext)
    req = urllib.request.Request(url, headers={'User-Agent': 'AlpiNav-build'})
    with urllib.request.urlopen(req, timeout=30) as r:
        return Image.open(io.BytesIO(r.read())).convert('RGBA')

out = {}
for bid, (layer, ext, z) in LAYERS.items():
    x, y = (X, Y) if z == Z else (X // 2, Y // 2)
    img = Image.new('RGBA', (512, 512), (255, 255, 255, 255))
    if z == Z:
        for dx in (0, 1):
            for dy in (0, 1):
                img.paste(tile(layer, ext, z, x + dx, y + dy), (dx * 256, dy * 256))
    else:          # BAZL-Karten haben ihre Schrift für Zoom 10 gemacht: eine Kachel, vergrössert
        t = tile(layer, ext, z, x, y)
        bg = Image.new('RGBA', t.size, (255, 255, 255, 255)); bg.alpha_composite(t)
        img = bg.resize((512, 512), Image.LANCZOS)
    img = img.convert('RGB').resize((144, 144), Image.LANCZOS)
    buf = io.BytesIO(); img.save(buf, 'JPEG', quality=82, optimize=True, progressive=True)
    out[bid] = 'data:image/jpeg;base64,' + base64.b64encode(buf.getvalue()).decode()
    print(bid, len(buf.getvalue()), 'Bytes')

# Relief: wie in der App eingefärbt und schattiert, aus den Höhenkacheln (Terrain Tiles, Mapzen, AWS Open Data)
import numpy as np
dem = np.zeros((512, 512))
for dx in (0, 1):
    for dy in (0, 1):
        url = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/%d/%d/%d.png' % (Z, X + dx, Y + dy)
        with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'AlpiNav-build'}), timeout=30) as r:
            a = np.asarray(Image.open(io.BytesIO(r.read())).convert('RGB')).astype(float)
        dem[dy * 256:(dy + 1) * 256, dx * 256:(dx + 1) * 256] = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
stops = [(150, '#a9c99b'), (400, '#bfd7a6'), (700, '#d6e0ae'), (1100, '#e7e1b3'), (1600, '#dccb9f'), (2100, '#c9b08f'),
         (2600, '#bca896'), (3000, '#c9c4c0'), (3400, '#e9e9ec'), (4200, '#ffffff')]
hx = lambda c: [int(c[i:i + 2], 16) for i in (1, 3, 5)]
col = np.stack([np.interp(dem, [h for h, _ in stops], [hx(c)[k] for _, c in stops]) for k in range(3)], -1)
px = 40075016.0 * np.cos(np.radians(46.7)) / (256 * 2 ** Z)          # Meter pro Bildpunkt
gy, gx = np.gradient(dem, px)
az, alt = np.radians(315), np.radians(45)
slope = np.arctan(1.6 * np.hypot(gx, gy)); aspect = np.arctan2(-gx, gy)
shade = np.clip(np.sin(alt) * np.cos(slope) + np.cos(alt) * np.sin(slope) * np.cos(az - aspect - np.pi / 2), 0, 1)
rgb = np.clip(col * (0.55 + 0.6 * shade[..., None]), 0, 255).astype(np.uint8)
img = Image.fromarray(rgb).resize((144, 144), Image.LANCZOS)
buf = io.BytesIO(); img.save(buf, 'JPEG', quality=82, optimize=True, progressive=True)
out['relief'] = 'data:image/jpeg;base64,' + base64.b64encode(buf.getvalue()).decode()
print('relief', len(buf.getvalue()), 'Bytes')

js = ('/* Vorschaubilder der Grundkarten (tools/make_thumbs.py): Ausschnitt am Thunersee. Karten: swisstopo, BAZL, VBS; Relief aus Terrain Tiles. */\n'
      'window.AlpiThumbs = {\n' + ',\n'.join('  %s: "%s"' % (k, v) for k, v in out.items()) + '\n};\n')
with open(os.path.join(ROOT, 'src', 'thumbs.js'), 'w', encoding='utf-8', newline='\n') as f:
    f.write(js)
print('src/thumbs.js', len(js), 'Zeichen')
