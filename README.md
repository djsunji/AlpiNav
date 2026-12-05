# AlpiNav – VFR-Karte Schweiz in 3D

Erste Version einer VFR-Planungshilfe auf der Basis von swisstopo: die ganze Schweiz als 3D-Karte mit Flugplätzen,
Orten, Pässen, Gipfeln, den 27 GAFOR-Routen und 18 weiteren Passrouten.

**Nicht für die Navigation.** Massgebend sind die amtlichen Unterlagen (ICAO-Karte, VFR Manual, DABS, NOTAM) und das
aktuelle Flugwetter.

## Benutzen

`dist/AlpiNav.html` im Browser öffnen (Doppelklick). Die Datei enthält die ganze App. Karten, Luftbild und Gelände
werden beim Betrachten aus dem Internet geladen, es braucht also eine Verbindung.

- **Routen**: GAFOR-Routen mit Referenzhöhe, Länge und Geländeprofil. Den GAFOR-Text aus dem Briefing einfügen oder die
  Kategorien von Hand setzen. Eine freie Datenschnittstelle für den GAFOR gibt es nicht.
- **Karte**: Grundkarte (Landeskarte, Luftbild, ICAO-Karte, Segelflugkarte, Gefahrenzonenkarte, Karte grau, Relief),
  Luftraum-Ebenen des BAZL, Markierungen, Überhöhung, Meter oder Fuss.
- **Info**: Bedienung, Quellen und Lizenzen.

## Aufbau

| Ordner | Inhalt |
| --- | --- |
| `src/` | Seite (`index.html`), Gestaltung (`app.css`), Kartenlogik (`app.js`), GAFOR-Auswertung (`gafor.js`), erzeugte Daten (`data.js`, `glyphs.js`) |
| `data-src/` | Quelldaten: Namen, Koordinaten, Flugplätze, Routen, Tallinien, Seeumrisse |
| `tools/` | Skripte zum Aufbereiten der Daten, zum Bauen der einen Datei und der Artefakt-Fassung |
| `vendor/` | MapLibre GL JS 5.24.1, Schrift-Glyphen (Noto Sans), Lizenztexte |
| `tests/` | Tests für die GAFOR-Auswertung und Durchläufe im Browser |
| `dist/` | die fertige Datei `AlpiNav.html` |

## Bauen

```
python3 -I tools/build_data.py .     # data-src/ -> src/data.js (braucht numpy und Pillow, lädt Höhenkacheln nach build/dem)
python3 -I tools/build_html.py .     # src/ + vendor/ -> dist/AlpiNav.html
```

Nur wenn Routen in `data-src/routes.txt` geändert werden, vorher die Tallinien neu legen (braucht zusätzlich
scikit-image) und danach die Daten nochmals bauen:

```
python3 -I tools/build_data.py . && python3 -I tools/trace_routes.py . && python3 -I tools/build_data.py .
python3 -I tools/qa_routes.py .      # höchster Geländepunkt unter jeder Linie gegen die Referenzhöhe
```

## Artefakt-Fassung

Im Claude-Artefakt sind fremde Kartendienste gesperrt. Die Artefakt-Fassung bringt darum ihr Gelände als eigene Dateien
mit und zeigt die Schweiz als Relief. MapLibre GL JS lädt sie von cdnjs, gesichert mit einer Prüfsumme.

```
python3 -I tools/build_dem_tiles.py .    # einmalig: 265 Geländekacheln nach artifact/dem (rund 38 MB, braucht numpy und Pillow)
python3 -I tools/build_artifact.py .     # src/ -> artifact/ mit der Liste files.json zum Veröffentlichen
node tests/artifact.js                   # Durchlauf unter einer Inhaltsrichtlinie wie im Artefakt
```

## Testen

```
node tests/gafor.test.js                                   # GAFOR-Auswertung
node tests/e2e.js                                          # Durchlauf im Browser mit der Entwicklungsseite
ALPINAV_FILE=dist/AlpiNav.html node tests/e2e.js           # dasselbe mit der fertigen Datei
```

Die Browser-Durchläufe brauchen Playwright (`npm install playwright`); mit `CHROME_PATH` lässt sich ein vorhandenes Chrome angeben. Die swisstopo-Kacheln
werden in diesen Durchläufen durch Testkacheln ersetzt, damit sie auch ohne Zugang zu geo.admin.ch laufen.

## Quellen

- Karten, Luftbild, Namen, Höhen, Seeumrisse: Bundesamt für Landestopografie swisstopo, BAFU (geo.admin.ch)
- ICAO-Karte, Segelflugkarte, Lufträume, Landeplätze: Bundesamt für Zivilluftfahrt BAZL; Sperr- und Gefahrenzonenkarte: VBS
- Gelände in 3D: Mapterhorn (in der Schweiz aus swissALTI3D), Ersatz: Terrain Tiles (Mapzen, AWS Open Data)
- Flugplätze: OurAirports (Public Domain)
- GAFOR-Routen, Referenzhöhen und Kategorien: Angaben von skybriefing und MeteoSchweiz
- MapLibre GL JS (BSD-3-Clause), Noto Sans (SIL OFL 1.1)

Die Routenlinien folgen dem Talboden und dienen der Übersicht. Sie sind kein vorgeschriebener Flugweg.
