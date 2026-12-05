#!/usr/bin/env python3
"""Baut die Artefakt-Fassung nach artifact/: dieselbe App, aber mit eigenen Dateien neben der Seite.

Im Artefakt sind fremde Kartendienste gesperrt. Diese Fassung zeigt darum das Relief mit dem mitgelieferten Gelände
aus artifact/dem (vorher mit tools/build_dem_tiles.py bauen). Stylesheets, Skripte und Daten liegen als eigene
Dateien neben index.html, und ein kleines Skript schaltet die App in den Artefakt-Modus.

Aufruf: python3 -I tools/build_artifact.py <projektordner>
Am Ende steht artifact/files.json: die Liste aller Dateien zum Veröffentlichen (Pfad im Artefakt -> Datei).
"""
import base64, datetime, hashlib, json, os, re, shutil, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pagebuild as pb

ROOT = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else '.')
OUT = os.path.join(ROOT, 'artifact')
if not os.path.exists(os.path.join(OUT, 'dem', 'index.js')):
    raise SystemExit('artifact/dem fehlt: zuerst python3 -I tools/build_dem_tiles.py <projektordner> laufen lassen')

page = pb.read(ROOT, 'src', 'index.html')
own = []          # eigene Dateien neben der Seite
# MapLibre GL JS kommt im Artefakt von cdnjs (dort erlaubt), gesichert mit der Prüfsumme der Datei aus vendor/
CDN = 'https://cdnjs.cloudflare.com/ajax/libs/maplibre-gl/%s/'


def maplibre_version():
    with open(os.path.join(ROOT, 'vendor', 'maplibre-gl.js'), encoding='utf-8') as f:
        m = re.search(r'maplibre-gl-js/blob/v(\d+\.\d+\.\d+)/', f.read(600))
    if not m:
        raise SystemExit('Version von MapLibre GL JS nicht gefunden')
    return m.group(1)


def cdn(ref):
    """Adresse und Prüfsumme (Subresource Integrity) für eine Datei aus vendor/, sonst None."""
    name = os.path.basename(ref)
    if not name.startswith('maplibre-gl.'):
        return None
    with open(os.path.normpath(os.path.join(ROOT, 'src', ref)), 'rb') as f:
        digest = base64.b64encode(hashlib.sha384(f.read()).digest()).decode()
    return '"%s%s" integrity="sha384-%s" crossorigin="anonymous"' % (CDN % maplibre_version(), name, digest)


def take(ref):
    """Datei aus src/ flach nach artifact/ kopieren, Name bleibt."""
    name = os.path.basename(ref)
    if name in own:
        raise SystemExit('zwei Dateien heissen ' + name)
    shutil.copyfile(os.path.normpath(os.path.join(ROOT, 'src', ref)), os.path.join(OUT, name))
    own.append(name)
    return name


m = pb.block(page, 'css')
links = ['<link rel="stylesheet" href=%s>' % (cdn(href) or '"%s"' % take(href)) for href in pb.stylesheets(m)]
page = page[:m.start()] + '\n'.join(links) + page[m.end():]

m = pb.block(page, 'js')
tags = ["<script>window.ALPINAV_MODE = 'artifact';</script>", '<script src="dem/index.js"></script>']
tags += ['<script src=%s></script>' % (cdn(src) or '"%s"' % take(src)) for src in pb.scripts(m)]
page = page[:m.start()] + '\n'.join(tags) + page[m.end():]

page = pb.licenses(ROOT, page)
stamp = datetime.date.today().isoformat()
page = page.replace('<title>', '<meta name="generator" content="AlpiNav %s, Artefakt">\n<title>' % stamp, 1)
if re.search(r'(href|src)="\.\./[^"]*\.(css|js)"', page):
    raise SystemExit('es sind noch Verweise auf Dateien ausserhalb des Artefakts übrig')
for stale in ('maplibre-gl.js', 'maplibre-gl.css'):
    if os.path.exists(os.path.join(OUT, stale)):
        os.remove(os.path.join(OUT, stale))
with open(os.path.join(OUT, 'index.html'), 'w', encoding='utf-8', newline='\n') as f:
    f.write(page)

# Liste zum Veröffentlichen: zuerst die Seite, dann ihre Dateien, dann das Gelände von grob nach fein
files = [('index.html', os.path.join(OUT, 'index.html'))] + [(n, os.path.join(OUT, n)) for n in own]
files.append(('dem/index.js', os.path.join(OUT, 'dem', 'index.js')))
tiles = []
for dirpath, _, names in os.walk(os.path.join(OUT, 'dem')):
    for n in names:
        if n.endswith('.webp'):
            full = os.path.join(dirpath, n)
            rel = os.path.relpath(full, OUT).replace(os.sep, '/')
            z, x, y = rel[4:-5].split('/')
            tiles.append((int(z), int(x), int(y), rel, full))
files += [(t[3], t[4]) for t in sorted(tiles)]
with open(os.path.join(OUT, 'files.json'), 'w', encoding='utf-8') as f:
    json.dump([{'as': a, 'path': p} for a, p in files], f, indent=0)
total = sum(os.path.getsize(p) for _, p in files)
print('%s: %d Dateien, %.1f MB (davon %d Geländekacheln)' % (OUT, len(files), total / 1e6, len(tiles)))
