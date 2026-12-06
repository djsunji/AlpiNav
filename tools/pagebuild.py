"""Gemeinsame Teile der beiden Bauskripte (build_html.py und build_artifact.py)."""
import html, os, re


def read(root, *parts):
    with open(os.path.join(root, *parts), encoding='utf-8') as f:
        return f.read()


def block(page, name):
    """Der Abschnitt zwischen <!-- build:name --> und <!-- endbuild:name -->."""
    m = re.search(r'<!-- build:%s -->(.*?)<!-- endbuild:%s -->' % (name, name), page, re.S)
    if not m:
        raise SystemExit('Marke build:%s fehlt' % name)
    return m


def stylesheets(m):
    return re.findall(r'<link rel="stylesheet" href="([^"]+)">', m.group(1))


def scripts(m):
    return re.findall(r'<script src="([^"]+)"></script>', m.group(1))


def licenses(root, page):
    """Lizenztexte der eingebauten Software sichtbar in den Info-Reiter setzen."""
    lic = [('MapLibre GL JS (Kartendarstellung), BSD-3-Clause', read(root, 'vendor', 'maplibre-LICENSE.txt')),
           ('Schrift Noto Sans (Glyphen von KlokanTech), SIL Open Font License 1.1', read(root, 'vendor', 'NotoSans-OFL.txt')),
           ('Schrift Plus Jakarta Sans, SIL Open Font License 1.1', read(root, 'vendor', 'PlusJakartaSans-OFL.txt'))]
    parts = ['<details class="licenses"><summary>Lizenzen der eingebauten Software und Schrift</summary>']
    for title, text in lic:
        parts.append('<h3>%s</h3>\n<pre>%s</pre>' % (html.escape(title), html.escape(text.strip())))
    parts.append('</details>')
    marker = '<!-- build:licenses -->'
    if marker not in page:
        raise SystemExit('Marke build:licenses fehlt')
    return page.replace(marker, '\n'.join(parts), 1)
