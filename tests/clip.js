/* Weisse Ränder der swisstopo-Kacheln: node tests/clip.js
 * Die Testkacheln sind ganz magenta. Ohne Zuschnitt wäre darum alles magenta, was eine geladene Kachel bedeckt. */
'use strict';
const path = require('path');
const fs = require('fs');
const { open, settle, colorsAt } = require('./harness');
const OUT = path.join(__dirname, 'out');
const MAGENTA = fs.readFileSync(path.join(__dirname, 'tile_magenta.png'));
const isMagenta = c => c && c[0] > 200 && c[1] < 90 && c[2] > 200;
const isWhite = c => c && c[0] > 240 && c[1] > 240 && c[2] > 240;

(async () => {
  const fails = [];
  const check = (name, cond, extra) => { if (!cond) { fails.push(name); console.log('FEHLER  ' + name, extra === undefined ? '' : JSON.stringify(extra)); } else console.log('ok      ' + name); };

  // Ansicht aus der Meldung: Luftbild, weit herausgezoomt, gekippt
  {
    const { browser, page, log } = await open({ mapterhorn: 'aws', tile: MAGENTA, hash: '#6.3/45.717/8.35/0/49' });
    await page.evaluate(() => {
      const app = window.AlpiNavApp, map = app.map;
      app.setBasemap('luftbild'); app.setPanel(false);
      app.setVeil(false);          // der Schleier über dem Ausland würde die Testkacheln abdunkeln
      // Linien und Markierungen aus, damit die Messpunkte nur die Grundkarte treffen
      map.getStyle().layers.filter(l => l.type === 'symbol' || l.type === 'line' || l.type === 'circle').forEach(l => map.setLayoutProperty(l.id, 'visibility', 'none'));
    });
    await settle(page);
    await page.screenshot({ path: path.join(OUT, '70-rand-luftbild.png') });
    const src = await page.evaluate(() => window.AlpiNavApp.map.getStyle().sources['bm-luftbild'].tiles[0]);
    check('Luftbild läuft über das Zuschneide-Protokoll', /^alpinav-st:\/\//.test(src), src);
    const pts = { mitte: [8.3, 46.8], innenWest: [5.35, 46.8], innenOst: [11.1, 46.6], aussenWest: [4.6, 46.8], aussenWest2: [3.6, 46.2], aussenOst: [11.9, 46.6], aussenOst2: [12.8, 46.4], aussenSued: [8.3, 45.2] };
    const cols = await colorsAt(page, Object.values(pts));
    const by = {}; Object.keys(pts).forEach((k, i) => { by[k] = cols[i]; });
    check('Mitte der Schweiz zeigt die Kachel', isMagenta(by.mitte), by.mitte);
    check('innen am Westrand zeigt die Kachel', isMagenta(by.innenWest), by.innenWest);
    check('innen am Ostrand zeigt die Kachel', isMagenta(by.innenOst), by.innenOst);
    for (const k of ['aussenWest', 'aussenWest2', 'aussenOst', 'aussenOst2', 'aussenSued'])
      check('ausserhalb des Kartenrechtecks keine Kachel: ' + k, by[k] && !isMagenta(by[k]) && !isWhite(by[k]), by[k]);
    check('keine Fehler in der Konsole', log.errors.length === 0, log.errors.slice(0, 3));
    await browser.close();
  }

  // Landeskarte hineingezoomt: ganz weisse Kacheln (ausserhalb der Kartenblätter) werden durch die gröbere Stufe ersetzt
  {
    const { browser, page, log } = await open({ mapterhorn: 'aws', tile: MAGENTA, whiteFrom: 12, hash: '#12.6/46.02/6.75/0/20' });
    await page.evaluate(() => { window.AlpiNavApp.setBasemap('karte'); window.AlpiNavApp.setPanel(false); window.AlpiNavApp.setVeil(false); });
    await settle(page);
    await page.waitForTimeout(1500);
    await settle(page);
    await page.screenshot({ path: path.join(OUT, '71-rand-weisse-kacheln.png') });
    const cols = await colorsAt(page, [[6.75, 46.02], [6.70, 46.04], [6.80, 46.0]]);
    check('weisse Kacheln sind ersetzt (Mitte)', isMagenta(cols[0]), cols[0]);
    check('weisse Kacheln sind ersetzt (links oben)', isMagenta(cols[1]), cols[1]);
    check('weisse Kacheln sind ersetzt (rechts unten)', isMagenta(cols[2]), cols[2]);
    check('keine Fehler in der Konsole', log.errors.length === 0, log.errors.slice(0, 3));
    await browser.close();
  }

  console.log(fails.length ? '\n' + fails.length + ' Fehler: ' + fails.join(', ') : '\nalles in Ordnung');
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
