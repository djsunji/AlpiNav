#!/usr/bin/env python3
"""Baut aus src/index.html eine einzige, eigenständige Datei dist/AlpiNav.html.

Stylesheets und Skripte zwischen den Marken <!-- build:css --> und <!-- build:js --> werden eingebettet,
die Lizenztexte von MapLibre GL JS und Noto Sans kommen in den Info-Reiter.

Aufruf: python3 -I tools/build_html.py <projektordner>
"""
import datetime, html, os, re, sys

ROOT = sys.argv[1] if len(sys.argv) > 1 else '.'
SRC = os.path.join(ROOT, 'src')


def read(*parts):
    return open(os.path.join(ROOT, *parts), encoding='utf-8').read()


page = read('src', 'index.html')


def block(name):
    m = re.search(r'<!-- build:%s -->(.*?)<!-- endbuild:%s -->' % (name, name), page, re.S)
    if not m:
        raise SystemExit('Marke build:%s fehlt' % name)
    return m


# ---- Stylesheets
m = block('css')
css = []
for href in re.findall(r'<link rel="stylesheet" href="([^"]+)">', m.group(1)):
    text = read('src', href)
    if '</style' in text.lower():
        raise SystemExit('</style in ' + href)
    css.append('/* %s */\n%s' % (os.path.basename(href), text.strip()))
page = page[:m.start()] + '<style>\n' + '\n'.join(css) + '\n</style>' + page[m.end():]

# ---- Skripte
m = block('js')
js = []
for src in re.findall(r'<script src="([^"]+)"></script>', m.group(1)):
    text = read('src', src)
    low = text.lower()
    if '</script' in low or '<!--' in text:
        raise SystemExit('Skript-Ende oder HTML-Kommentar in ' + src)
    js.append('<script>\n/* %s */\n%s\n</script>' % (os.path.basename(src), text.strip()))
page = page[:m.start()] + '\n'.join(js) + page[m.end():]

# ---- Lizenzen (sichtbar im Info-Reiter)
lic = [('MapLibre GL JS (Kartendarstellung), BSD-3-Clause', read('vendor', 'maplibre-LICENSE.txt')),
       ('Schrift Noto Sans (Glyphen von KlokanTech), SIL Open Font License 1.1', read('vendor', 'NotoSans-OFL.txt'))]
parts = ['<details class="licenses"><summary>Lizenzen der eingebauten Software und Schrift</summary>']
for title, text in lic:
    parts.append('<h3>%s</h3>\n<pre>%s</pre>' % (html.escape(title), html.escape(text.strip())))
parts.append('</details>')
marker = '<!-- build:licenses -->'
if marker not in page:
    raise SystemExit('Marke build:licenses fehlt')
page = page.replace(marker, '\n'.join(parts), 1)

# ---- Kopf
stamp = datetime.date.today().isoformat()
head = ('<!--\n  AlpiNav – VFR-Karte Schweiz in 3D. Eigenständige Datei, gebaut am %s.\n'
        '  Nicht für die Navigation. Karten und Daten: swisstopo, BAZL, VBS, BAFU (geo.admin.ch); Gelände: Mapterhorn.\n'
        '  Enthält MapLibre GL JS (BSD-3-Clause) und Noto Sans (SIL OFL 1.1), Lizenztexte im Info-Reiter.\n-->\n') % stamp
page = page.replace('<html lang="de">\n', '<html lang="de">\n' + head, 1)
page = page.replace('<title>', '<meta name="generator" content="AlpiNav %s">\n<title>' % stamp, 1)

if re.search(r'<link rel="stylesheet"|<script src=', page):
    raise SystemExit('es sind noch externe Verweise übrig')
out = os.path.join(ROOT, 'dist', 'AlpiNav.html')
os.makedirs(os.path.dirname(out), exist_ok=True)
open(out, 'w', encoding='utf-8', newline='\n').write(page)
print('%s: %.2f MB' % (out, os.path.getsize(out) / 1e6))
