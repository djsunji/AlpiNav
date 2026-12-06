#!/usr/bin/env python3
"""Baut aus src/index.html eine einzige, eigenständige Datei dist/AlpiNav.html.

Stylesheets und Skripte zwischen den Marken <!-- build:css --> und <!-- build:js --> werden eingebettet,
die Lizenztexte von MapLibre GL JS und Noto Sans kommen in den Info-Reiter.

Aufruf: python3 -I tools/build_html.py <projektordner>
"""
import datetime, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pagebuild as pb

ROOT = sys.argv[1] if len(sys.argv) > 1 else '.'
page = pb.read(ROOT, 'src', 'index.html')

# ---- Stylesheets
m = pb.block(page, 'css')
css = []
for href in pb.stylesheets(m):
    text = pb.read(ROOT, 'src', href)
    if '</style' in text.lower():
        raise SystemExit('</style in ' + href)
    css.append('/* %s */\n%s' % (os.path.basename(href), text.strip()))
page = page[:m.start()] + '<style>\n' + '\n'.join(css) + '\n</style>' + page[m.end():]

# ---- Skripte
m = pb.block(page, 'js')
js = []
for src in pb.scripts(m):
    text = pb.read(ROOT, 'src', src)
    if '</script' in text.lower() or '<!--' in text:
        raise SystemExit('Skript-Ende oder HTML-Kommentar in ' + src)
    js.append('<script>\n/* %s */\n%s\n</script>' % (os.path.basename(src), text.strip()))
page = page[:m.start()] + '\n'.join(js) + page[m.end():]

page = pb.licenses(ROOT, page)

# ---- Kopf
stamp = datetime.date.today().isoformat()
head = ('<!--\n  AlpiNav – VFR-Karte Schweiz in 3D. Eigenständige Datei, gebaut am %s.\n'
        '  Nicht für die Navigation. Karten und Daten: swisstopo, BAZL, VBS, BAFU (geo.admin.ch); Gelände: Mapterhorn.\n'
        '  Enthält MapLibre GL JS (BSD-3-Clause), Noto Sans und Plus Jakarta Sans (SIL OFL 1.1), Lizenztexte im Info-Reiter.\n-->\n') % stamp
page = page.replace('<html lang="de">\n', '<html lang="de">\n' + head, 1)
page = page.replace('<title>', '<meta name="generator" content="AlpiNav %s">\n<title>' % stamp, 1)

if re.search(r'<link rel="stylesheet"|<script src=', page):
    raise SystemExit('es sind noch externe Verweise übrig')
out = os.path.join(ROOT, 'dist', 'AlpiNav.html')
os.makedirs(os.path.dirname(out), exist_ok=True)
with open(out, 'w', encoding='utf-8', newline='\n') as f:
    f.write(page)
print('%s: %.2f MB' % (out, os.path.getsize(out) / 1e6))
