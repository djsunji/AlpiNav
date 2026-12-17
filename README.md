# AlpiNav – VFR-Karte Schweiz in 3D

VFR-Planungshilfe auf der Basis von swisstopo: die ganze Schweiz als 3D-Karte mit Flugplätzen, Orten, Pässen, Gipfeln,
den 27 GAFOR-Routen und 18 weiteren Passrouten. Dazu Lufträume und Wetter als Körper in 3D, Live-Wetter mit Hochnebel
und einer Schätzung der Turbulenz im Lee der Berge, die eigene Position, Webcams, Wanderwege und Klettersteige, ein
Suchfenster für alles, ein Routenplaner mit Export für ForeFlight, Garmin und andere Apps, ein Flugmodus zum Einprägen
des Geländes und ein Konto für die eigenen Routen.

**Nicht für die Navigation.** Massgebend sind die amtlichen Unterlagen (ICAO-Karte, VFR Manual, DABS, NOTAM) und das
aktuelle Flugwetter.

## Benutzen

- **Online:** <https://djsunji.github.io/AlpiNav/> (GitHub Pages, Zweig `gh-pages`).
- **Als Datei:** `dist/AlpiNav.html` im Browser öffnen (Doppelklick). Die Datei enthält die ganze App.

Karten, Luftbild, Gelände und Wetter werden beim Betrachten aus dem Internet geladen, es braucht also eine Verbindung.

| Reiter | Inhalt |
| --- | --- |
| **GAFOR** | Die Routen mit Referenzhöhe, Länge und Geländeprofil. Die Farben kommen aus dem eingefügten GAFOR-Bulletin oder aus einer Schätzung mit Modelldaten. In der 3D-Ansicht schwebt jede Route als Band auf ihrer Referenzhöhe, mit einem Vorhang bis zum Boden. Die Linien sind geglättet: Bögen statt Knicke, ohne Stichstrecken. Jede Route lässt sich abfliegen oder in den Routenplaner übernehmen. Bulletin einfügen, Beispiel laden und Zurücksetzen stehen im Menü «Bulletin und mehr». |
| **Wetter** | METAR und TAF der Flugplätze, im Klartext entschlüsselt, Flugplätze nach Flugwetter eingefärbt. Ebenen auf der Karte: Regenradar als Film, Messwerte von MeteoSchweiz, Höhenwind. Wetter in 3D, von Anfang an eingeschaltet: Wolken in drei Stockwerken und Niederschlag aus dem Modell ICON-CH1 als Körper über dem Gelände, mit Schatten am Boden und einem Zeitschieber für die nächsten sechs Stunden. Die Wolken ziehen leise mit dem Wind der Bergstationen und verändern dabei langsam ihre Form (still bei «Bewegung reduzieren» und nach drei Minuten ohne Bedienung). Hochnebel als Nebelmeer: die Obergrenze kommt aus den Messwerten der Stationen (Sonne, Feuchte, Temperatur), die Untergrenze aus den METAR. Turbulenz und Rotoren: aus dem Wind der Bergstationen und der Form des Geländes geschätzt, als Farbe im Lee der Kämme, mit Wirbelzeichen an steilen Leehängen und Windpfeilen an den Stationen. Beides sind Schätzungen und ersetzen kein Flugwetter. Rechner für Dichtehöhe, Seitenwind, Sonne und Dämmerung. |
| **Route** | Routenplaner: Start, Ziel und Zwischenpunkte über die Suche, per Klick in die Karte oder als Koordinaten. Punkte lassen sich mit Maus oder Finger ziehen: die Marke auf der Karte verschieben, den Griff in der Mitte eines Abschnitts herausziehen, um einen Punkt einzufügen, oder die Liste am Griff umsortieren. Flugdurchführungsplan mit Kursen, Missweisung, Wind, Zeit und Treibstoff. Jeder Abschnitt kann eine eigene Flughöhe bekommen (Höhenstufen): mit Steig- und Sinkrate entsteht daraus die Flugbahn, die in 3D über der Karte schwebt und im Höhenprofil über dem Gelände steht, gelb und rot, wo sie ihm zu nahe kommt. Lufträume entlang der Route. Export als Garmin FPL, GPX, KML (mit der Flugbahn in 3D für Google Earth) und Routentext, dazu ein Link, der die Route direkt in ForeFlight öffnet. Import von FPL, GPX, KML und der eigenen Sicherung. Für Jeppesen gibt es keinen eigenen Export mehr: Mobile FliteDeck (2024) und Mobile FliteDeck VFR (2020) sind eingestellt, Nachfolger ist ForeFlight Mobile. |
| **Flug** | Virtuell über das 3D-Gelände fliegen: frei ab Kartenmitte, über einem Flugplatz oder entlang einer Route mit Autopilot, der bei der eigenen Route die geplante Flugbahn mit ihren Höhenstufen abfliegt. Die Anzeige nennt markante Punkte links, voraus und rechts. |
| **Karte** | Grundkarte (Landeskarte, Luftbild, ICAO-Karte, Segelflugkarte, Gefahrenzonenkarte, Karte grau, Relief), Luftraum-Ebenen des BAZL, Lufträume in 3D (Kontrollzonen, Nahkontrollbezirke und Fluginformationszonen als Körper zwischen Unter- und Obergrenze), eigene Position, Webcams, Wandern und Klettern (Wanderwege von swisstopo und Klettersteige aus OpenStreetMap, beide zuerst ausgeschaltet), Markierungen, Überhöhung, Meter oder Fuss, Belegung der Maustasten, Tempo der Kamera (Ruhig, Normal, Zügig), hell oder dunkel. Ab der Landesgrenze ist die Karte stark abgedunkelt (abschaltbar). |
| **Konto** | Anmelden mit E-Mail und Passwort, gespeicherte Routen auf allen Geräten, Sicherung als Datei. |
| **Info** | Bedienung, Quellen und Lizenzen. |

Die Reiter sind in Abschnitte gegliedert, die sich auf- und zuklappen lassen. Im Titel steht, wie viele Schalter eines
Abschnitts an sind, und das Gerät merkt sich, was offen war. Die Leiste zeigt nur die Hauptbereiche (in der Luft GAFOR,
Wetter, Route und Flug, zu Fuss Wandern und Wetter); Flugschulen, Einstellungen (früher «Karte»), Konto, Info und Hell
oder dunkel liegen unter «Mehr», am Rechner wie am Handy. Aus der Übersicht zeigt die Karte dort nur die Routenlinien, die Wetterpunkte der
Flugplätze und die grossen Orte, alles Weitere erscheint beim Heranzoomen.

**Suchfenster** (oben): ein Feld für alles. Orte und Adressen von swisstopo, Flugplätze, Gipfel, Pässe, Seen, GAFOR- und
Passrouten, gespeicherte Routen, Wanderrouten von Wanderland Schweiz, Klettersteige, Webcams (auch mit dem Wort
«Roundshot»), Koordinaten (Grad oder LV95) und die Ebenen und Funktionen der App. Die Treffer stehen nach Art gruppiert,
die Knöpfe darüber schränken ein. Die Taste «/» oder Ctrl+K setzt die Eingabe ins Feld.

**Maus:** Die linke Taste dreht und neigt die Karte, die rechte Taste (oder Ctrl mit der linken) verschiebt sie. Der
Schalter «Maus» unter «Gelände und Ansicht» im Reiter «Karte» stellt auf die übliche Belegung zurück. Am Handy bleibt
alles wie gewohnt: ein Finger verschiebt, zwei Finger drehen und neigen.

Auf der Karte selbst stehen rechts oben die wichtigsten Knöpfe:

- **Ebenen** (Knopf mit den Ebenen): der eine Ort für alles, was auf der Karte steht. Zuoberst der Kartentyp, darunter
  Gruppen nach Themen, jede Zeile mit Schalter: Luftfahrt (Flugplätze, GAFOR-Routen, Passrouten, Routen und Pisten in 3D,
  Heliports, Gebirgslandeplätze), Lufträume (in 3D, CTR, TMA, CTA, FIZ mit Deckkraft), Wetter (Wolken in 3D, Hochnebel,
  Regenradar, Höhenwind, Messwerte, Turbulenz), Wandern (Wanderwege, Klettersteige, Hütten) und Karte (Orte, Gipfel, Pässe,
  Webcams, eigene Position, Ausland abdunkeln). Die Gruppen klappen auf und zu, ihr Kopf zählt, was an ist. Am Rechner
  bleibt das Fenster offen, während man die Karte bewegt, und verschwindet mit dem Knopf, dem Kreuz oder Escape; am Handy
  fährt es als Blatt von unten herein.

Die Gestaltung folgt Apples «Liquid Glass» (`src/glass.css`, die letzte Schicht über `app.css`): alles über der Karte ist
durchscheinendes Glas mit Lichtsaum, Knöpfe sind Kapseln, Schalter wie unter iOS. Bei «Transparenz reduzieren» werden die
Flächen fast deckend.
- **Eigene Position**: wird ohne Zutun angezeigt, sobald der Browser den Standort freigibt. Quelle ist der Standort des
  Geräts (Handy, Tablet, Rechner) oder ein GPS-Empfänger mit NMEA-Daten an einem seriellen Anschluss (USB oder Bluetooth,
  Web Serial in Chrome und Edge). Die Baudrate findet die App selber. In der Luft steht das Flugzeugsymbol auf seiner Höhe
  über der Karte, mit Lot zum Boden und einer Spur. Der Knopf setzt die Karte auf die Position, ein zweiter Klick dreht sie
  in Flugrichtung. Die Fusszeile zeigt Höhe, Geschwindigkeit und Kurs über Grund. Der Browser gibt den Standort nur auf
  einer sicheren Seite frei (https oder die Datei auf dem eigenen Rechner).
- **Webcams**: Kamerasymbole auf der Karte. Ein Klick öffnet ein Fenster mit dem aktuellen Bild, wo die Kamera eines
  liefert, und mit dem Knopf «Webcam öffnen». Flugplätze, Pässe und Gipfel mit einer Webcam in der Nähe tragen ein kleines
  Kamerazeichen und bieten sie in ihrem Fenster an. Panoramakameras von Roundshot tragen ein eigenes Symbol mit Ring:
  enthalten sind alle, die OpenStreetMap mit Standort und einer Adresse bei roundshot.com kennt. Ein offenes Verzeichnis
  des Herstellers gibt es nicht.
- **Wandern und Klettern**: Die Wanderwege (gelb Wanderweg, rot Bergwanderweg, blau Alpinwanderweg) erscheinen ab einer
  mittleren Zoomstufe. Klettersteige tragen ein eigenes Zeichen mit Name und Schwierigkeit (Hüsler-Skala K1 bis K6), ein
  Klick zeigt Länge und Quelle. Beide Ebenen sind aus, bis man sie einschaltet: im Reiter «Karte», in der Kartenauswahl
  oder über das Suchfenster.
- **Live-Standort teilen** (Reiter «Wandern»): Wer im Konto angemeldet ist, schickt einen Link, und wer ihn öffnet, sieht
  auf der Karte, wo die Person gerade ist, mit Genauigkeit, Höhe und dem Weg seit dem Öffnen. Die Dauer ist wählbar, von
  15 Minuten bis 12 Stunden; danach gibt die Datenbank nichts mehr heraus, und die App löscht den Eintrag. Gespeichert ist
  immer nur die letzte Position, keine Spur und keine E-Mail-Adresse. Vor dem ersten Teilen steht ein Hinweis zum
  Datenschutz, der bestätigt sein will. Gesendet wird, solange AlpiNav offen ist und das Gerät einen Standort hat; kommt
  länger nichts, zeigt die Karte die Position grau als alt. Der Link braucht kein Konto und öffnet die App zu Fuss. Das
  ist kein Notrufsystem. In der Artefakt-Fassung gibt es das nicht.

## Konto einrichten (Firebase)

Routen werden immer auf dem Gerät gespeichert. Für die Anmeldung, den Abgleich zwischen Geräten und das Teilen des
Live-Standorts braucht die App ein eigenes, kostenloses Firebase-Projekt. Die App spricht direkt mit den Diensten von Firebase, ein eigener Server ist
nicht nötig.

1. In der [Firebase-Konsole](https://console.firebase.google.com/) ein Projekt anlegen (Google Analytics braucht es nicht).
2. **Security > Authentication > Sign-in method**: den Anbieter **Email/Password** einschalten und speichern.
3. **Databases & Storage > Firestore > Create database**: Standort in Europa wählen (zum Beispiel `europe-west6`, Zürich),
   mit **Production mode** beginnen.
4. Im Reiter **Rules** der Datenbank diese Regeln eintragen und veröffentlichen. Damit sieht jede Person nur ihre eigenen
   Routen, und ein geteilter Live-Standort ist nur über seinen Link lesbar, solange die Freigabe läuft (einzeln lesen ja,
   auflisten nein). Die App zeigt dieselben Regeln im Reiter «Konto» zum Kopieren:

   ```
   rules_version = '2';
   service cloud.firestore {
     match /databases/{database}/documents {
       match /users/{uid}/{document=**} {
         allow read, write: if request.auth != null && request.auth.uid == uid;
       }
       match /shares/{id} {
         function valid(d) {
           return d.keys().hasOnly(['v', 'owner', 'name', 'lat', 'lon', 'acc', 'alt', 'at', 'seen', 'until'])
             && d.owner == request.auth.uid && d.name is string && d.name.size() <= 40 && d.until is timestamp;
         }
         allow get: if resource.data.until > request.time;
         allow create: if request.auth != null && valid(request.resource.data) && request.resource.data.until > request.time
           && request.resource.data.until < request.time + duration.value(725, 'm');
         allow update: if request.auth != null && resource.data.owner == request.auth.uid && resource.data.until > request.time
           && valid(request.resource.data) && request.resource.data.until == resource.data.until;
         allow delete: if request.auth != null && resource.data.owner == request.auth.uid;
       }
     }
   }
   ```
5. Für den Live-Standort (freiwillig, aber empfohlen): in der Google Cloud Console unter **Databases** die Datenbank
   wählen, dann **Time-to-live > Create Policy** mit der Sammlung `shares` und dem Zeitfeld `until`. Damit räumt Firestore
   Freigaben auf, die die App nicht selber löschen konnte (etwa weil das Handy vorher ausging), meist innerhalb von 24
   Stunden nach ihrem Ende. Lesbar sind solche Einträge schon vorher nicht mehr: das verhindern die Regeln aus Schritt 4.
6. **Project settings > General > Your apps**: eine Web-App hinzufügen. Die angezeigte Konfiguration enthält `apiKey` und `projectId`.
7. Die beiden Werte in `src/config.js` eintragen, neu bauen und veröffentlichen. Ohne Eintrag fragt die App im Reiter
   «Konto» danach und merkt sich die Werte nur auf diesem Gerät.

`apiKey` und `projectId` sind keine Geheimnisse: sie stehen bei jeder Web-App mit Firebase im Quelltext. Den Schutz der
Daten übernehmen die Regeln aus Schritt 4. Es lohnt sich trotzdem, den Schlüssel in der Google Cloud Console unter
**APIs & Services > Credentials** auf die Identity Toolkit API, die Token Service API und die Cloud Firestore API und
auf die eigene Adresse (`https://djsunji.github.io/*`) einzuschränken. Mit dieser Einschränkung funktioniert die
Anmeldung nur noch auf der Online-Fassung, nicht mehr in der Datei auf dem eigenen Rechner.

## Aufbau

| Ordner | Inhalt |
| --- | --- |
| `src/` | Seite (`index.html`), Gestaltung (`app.css`) und die Teile der App (siehe unten), erzeugte Daten (`data.js`, `glyphs.js`, `stations.js`, `border.js`) |
| `data-src/` | Quelldaten: Namen, Koordinaten, Flugplätze, Routen, Tallinien, Seeumrisse, Wetterstationen |
| `tools/` | Skripte zum Aufbereiten der Daten, zum Bauen der einen Datei, der Online-Fassung und der Artefakt-Fassung |
| `vendor/` | MapLibre GL JS 5.24.1, Schrift-Glyphen (Noto Sans), Lizenztexte |
| `tests/` | Tests für die Auswertung und Durchläufe im Browser |
| `dist/` | die fertige Datei `AlpiNav.html` |

| Datei in `src/` | Aufgabe |
| --- | --- |
| `lib.js` | Hilfen: Rechnen auf der Kugel, Koordinaten, Linien glätten, Speicher, Netz, Dateien sichern |
| `tiles.js` | Kacheln der Grundkarten auf das Gebiet der Kartenblätter begrenzen |
| `app.js` | Karte, Ebenen, Routenkarte mit ihren Schildern, Bedienfeld mit Abschnitten und Menüs, Kameraführung, Maustasten, dunkler Schleier über dem Ausland |
| `search.js` | Suchfenster: Orte, Flugplätze, Routen, Wanderrouten, Klettersteige, Webcams, Koordinaten, Ebenen und Funktionen |
| `gafor.js` | GAFOR-Bulletin lesen und auswerten |
| `metar.js` | METAR und TAF entschlüsseln |
| `aero.js` | Flugrechnungen: Dichtehöhe, Winddreieck, Missweisung, Tageslicht |
| `wx.js`, `wxui.js` | Wetterdaten holen und anzeigen; Modelldaten von Open-Meteo sparsam: aufbewahrt, gezählt, Pause nach einer Abweisung |
| `dem.js` | Geländehöhen aus den Höhenkacheln lesen |
| `route3d.js` | Routen in 3D: Bänder auf ihrer Höhe mit Vorhang bis zum Boden, als eigene Ebene der Karte (WebGL) |
| `mesh3d.js` | Körper in 3D: Flächen aus Dreiecken über dem Gelände (WebGL), für Lufträume, Wolken und Niederschlag |
| `airspace3d.js` | Lufträume in 3D: Umrisse und Grenzen des BAZL holen, als Körper bauen, beschriften, Auskunft beim Klick |
| `wx3d.js` | Wetter in 3D: Wolken und Niederschlag aus den Modelldaten, Nebelmeer, Schatten und Niederschlag als Bild am Boden |
| `fog.js` | Hochnebel: Obergrenze, Untergrenze und Ausdehnung aus den Messwerten der Stationen und den METAR |
| `turb.js`, `wxlive.js` | Turbulenz und Rotoren: Schätzung aus Bergwind und Gelände, Bild auf der Karte, Wirbelzeichen und Windpfeile |
| `gps.js` | Eigene Position: Standort des Geräts oder NMEA-Empfänger am seriellen Anschluss, Marke, Spur, Mitführen der Karte |
| `webcams.js` | Webcams: Standorte aus OpenStreetMap und von MeteoSchweiz, Symbole auf der Karte (Roundshot mit Ring), Fenster mit Bild und Link |
| `trails.js` | Wandern und Klettern: Wanderwege von swisstopo, Klettersteige aus OpenStreetMap, Wanderrouten von Wanderland Schweiz |
| `mapmenu.js` | Kartenauswahl auf der Karte: Kartentyp und Ebenen als Kacheln |
| `vpath.js` | Höhenverlauf der geplanten Route: Höhenstufen, Steig- und Sinkflug, Abstand zum Gelände |
| `airspace.js` | Lufträume an einem Punkt und entlang einer Linie (geo.admin.ch) |
| `exporter.js` | Routen als FPL, GPX, KML und Text schreiben, FPL und GPX lesen |
| `plan.js` | Routenplaner |
| `fly.js` | Flugmodus |
| `account.js`, `config.js` | Konto, Abgleich der Routen, Zugangsdaten zum Firebase-Projekt |
| `share.js` | Live-Standort teilen (Freigabe mit Dauer, Link, Position in Firestore) und über den Link ansehen (Leiste, Punkt, Genauigkeit, Spur) |

## Bauen

```
python3 -I tools/build_data.py .     # data-src/ -> src/data.js (braucht numpy und Pillow, lädt Höhenkacheln nach build/dem)
python3 -I tools/build_html.py .     # src/ + vendor/ -> dist/AlpiNav.html
```

Die Landesgrenze in `src/border.js` stammt von swisstopo, aufbereitet von Quattroshapes (CC BY) und Who's On First.
Neu erzeugen lässt sie sich aus deren Datei für die Schweiz (Adresse im Kopf des Skripts):

```
python3 -I tools/make_border.py . 85633051.geojson     # Umriss auf rund 20 m vereinfacht -> src/border.js
```

Nur wenn Routen in `data-src/routes.txt` geändert werden, vorher die Tallinien neu legen (braucht zusätzlich
scikit-image) und danach die Daten nochmals bauen:

```
python3 -I tools/build_data.py . && python3 -I tools/trace_routes.py . && python3 -I tools/build_data.py .
python3 -I tools/qa_routes.py .      # höchster Geländepunkt unter jeder Linie gegen die Referenzhöhe
```

## Online stellen

Die Online-Fassung ist die gebaute Datei als `index.html` im Zweig `gh-pages`. GitHub Pages liefert diesen Zweig aus.

```
python3 -I tools/build_html.py .
sh tools/publish_pages.sh            # legt dist/AlpiNav.html als index.html in den Zweig gh-pages und schiebt ihn hoch
```

## Artefakt-Fassung

Im Claude-Artefakt sind fremde Kartendienste gesperrt. Die Artefakt-Fassung bringt darum ihr Gelände als eigene Dateien
mit und zeigt die Schweiz als Relief, ohne Live-Wetter, ohne Lufträume und Wetter in 3D, ohne Webcams und ohne die eigene
Position. MapLibre GL JS lädt sie von cdnjs, gesichert mit einer Prüfsumme. Routen speichert sie im persönlichen Speicher
des Artefakts, Exporte kommen als ZIP-Datei.

```
python3 -I tools/build_dem_tiles.py .    # einmalig: 265 Geländekacheln nach artifact/dem (rund 38 MB, braucht numpy und Pillow)
python3 -I tools/build_artifact.py .     # src/ -> artifact/ mit der Liste files.json zum Veröffentlichen
node tests/artifact.js                   # Durchlauf unter einer Inhaltsrichtlinie wie im Artefakt
```

## Testen

```
node tests/gafor.test.js && node tests/metar.test.js && node tests/export.test.js && node tests/vpath.test.js     # Auswertung, ohne Browser
node tests/gps.test.js && node tests/webcams.test.js       # NMEA-Sätze lesen, Webcam-Einträge sichten, ohne Browser
node tests/fog.test.js && node tests/turb.test.js          # Hochnebel und Turbulenz aus Messwerten, ohne Browser
node tests/trails.test.js && node tests/smooth.test.js     # Klettersteige aufbereiten, Routenlinien glätten, ohne Browser
node tests/e2e.js                                          # Karte und Bedienung
node tests/wx.js                                           # Wetter
node tests/plan.js                                         # Routenplaner
node tests/route3d.js                                      # Routen in 3D, Höhenstufen und Flugbahn
node tests/karte3d.js                                      # Lufträume und Wetter in 3D, eigene Position, Webcams, Kartenauswahl
node tests/bedienung.js                                    # Abschnitte und Menüs, Maustasten, Suchfenster, Wandern und Klettern, Hochnebel, Turbulenz
node tests/account.js                                      # Konto und Abgleich, mit einem nachgebauten Firebase
node tests/teilen.js                                       # Live-Standort teilen und über den Link ansehen, zwei Seiten, nachgebautes Firebase
node tests/fly.js                                          # Flugmodus
ALPINAV_FILE=dist/AlpiNav.html node tests/e2e.js           # dasselbe mit der fertigen Datei
```

Die Browser-Durchläufe brauchen Playwright (`npm install playwright`); mit `CHROME_PATH` lässt sich ein vorhandenes
Chrome angeben. Kartendienste, Wetterdienste, die Lufträume, die Ortssuche, die Wanderrouten, die Listen der Webcams und
Klettersteige, der Standort des Geräts, der GPS-Empfänger und Firebase sind in diesen Durchläufen durch feste Antworten
ersetzt, damit sie auch ohne Zugang zu diesen Diensten laufen.

## Quellen

- Karten, Luftbild, Namen, Höhen, Seeumrisse: Bundesamt für Landestopografie swisstopo, BAFU (geo.admin.ch)
- ICAO-Karte, Segelflugkarte, Lufträume (auch die Umrisse und Grenzen für die Körper in 3D), Landeplätze: Bundesamt für
  Zivilluftfahrt BAZL über geo.admin.ch; Sperr- und Gefahrenzonenkarte: VBS
- Landesgrenze: swisstopo, aufbereitet von Quattroshapes (CC BY) und Who's On First
- Gelände in 3D: Mapterhorn (in der Schweiz aus swissALTI3D), Ersatz: Terrain Tiles (Mapzen, AWS Open Data)
- Flugplätze und Pisten: OurAirports (Public Domain)
- GAFOR-Routen, Referenzhöhen und Kategorien: Angaben von skybriefing und MeteoSchweiz
- METAR und TAF: MET Norway (api.met.no), Ersatzquelle VATSIM
- Messwerte der Wetterstationen: MeteoSchweiz (Open Data), auch für die Obergrenze des Hochnebels und den Bergwind der
  Turbulenz-Schätzung
- Modelldaten (ICON-CH1 von MeteoSchweiz, ICON des DWD), auch für das Wetter in 3D: Open-Meteo (CC BY 4.0). Open-Meteo ist
  ohne Schlüssel frei, begrenzt aber die Abfragen je Internetanschluss (600 je Minute, 5000 je Stunde, 10 000 je Tag, wobei
  jeder Ort eines Abrufs einzeln zählt). Die App holt die Modelldaten darum höchstens etwa einmal pro Stunde, bewahrt sie im
  Browser auf (auch über ein Neuladen der Seite), fragt nacheinander ab, zählt ihre Abfragen mit und bleibt knapp unter den
  Grenzen. Weist Open-Meteo trotzdem ab, pausiert sie und sagt, wann der nächste Versuch kommt.
- Webcams: Standorte und Adressen aus OpenStreetMap (© OpenStreetMap-Mitwirkende, ODbL), abgefragt über die Overpass API;
  dazu die Wetterkameras von MeteoSchweiz, soweit deren Liste auf geo.admin.ch abrufbar ist. Die Bilder gehören den
  Betreibern der Kameras und werden von deren Seite geladen.
- Wanderwege: Wanderwegnetz aus swissTLM3D von swisstopo (Kartenbild von geo.admin.ch); Wanderrouten: Wanderland Schweiz
  (ASTRA und SchweizMobil) über geo.admin.ch
- Klettersteige: OpenStreetMap (© OpenStreetMap-Mitwirkende, ODbL), abgefragt über die Overpass API
- Regenradar: RainViewer
- Missweisung: Weltmodell des Erdmagnetfelds WMM (NOAA/NCEI)
- MapLibre GL JS (BSD-3-Clause), Noto Sans (SIL OFL 1.1)

Die Routenlinien folgen dem Talboden und dienen der Übersicht. Sie sind kein vorgeschriebener Flugweg. Beim Start glättet
die App die Linien (Bögen statt Knicke) und nimmt Stichstrecken weg, auf denen die Linie hin und zurück läuft: das
verschiebt sie um höchstens rund 200 Meter. Hochnebel, Turbulenz und Rotoren sind Schätzungen aus Messwerten und
Gelände, keine Vorhersage.
