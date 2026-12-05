#!/usr/bin/env python3
"""Packt die Schrift-Glyphen (PBF) als Base64 in src/glyphs.js, damit die Karte ohne Schriftserver beschriften kann.

Aufruf: python3 -I tools/make_glyphs.py <projektordner>
"""
import base64, json, os, re, sys

ROOT = sys.argv[1]
FONTS = os.path.join(ROOT, 'vendor', 'fonts')
out = {}
for fn in sorted(os.listdir(FONTS)):
    m = re.match(r'(KlokanTech_Noto_Sans_(?:Regular|Bold))_(\d+-\d+)\.pbf$', fn)
    if not m:
        continue
    stack = m.group(1).replace('_', ' ')
    out[f'{stack}/{m.group(2)}'] = base64.b64encode(open(os.path.join(FONTS, fn), 'rb').read()).decode('ascii')
js = '/* Noto Sans (KlokanTech-Glyphen), SIL Open Font License 1.1 */\nwindow.ALPINAV_GLYPHS = ' + json.dumps(out, separators=(',', ':')) + ';\n'
open(os.path.join(ROOT, 'src', 'glyphs.js'), 'w', encoding='utf-8').write(js)
print(len(out), 'Glyphenbereiche,', len(js) // 1024, 'KB')
