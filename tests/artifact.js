/* Prüft die Artefakt-Fassung (artifact/) unter einer Inhaltsrichtlinie wie im Artefakt: node tests/artifact.js */
'use strict';
const path = require('path');
const { open, settle, ROOT } = require('./harness');
const { serve } = require('./serve');
const OUT = path.join(__dirname, 'out');

(async () => {
  const fails = [];
  const check = (name, cond, extra) => { if (!cond) { fails.push(name); console.log('FEHLER  ' + name, extra === undefined ? '' : extra); } else console.log('ok      ' + name); };
  const server = await serve(path.join(ROOT, 'artifact'));
  const elevAt = (page, lon, lat, zoom) => page.evaluate(async ([lon, lat, zoom]) => {
    const map = window.AlpiNavApp.map;
    map.jumpTo({ center: [lon, lat], zoom, pitch: 0 });
    await new Promise(r => { map.once('idle', r); map.triggerRepaint(); setTimeout(r, 30000); });
    const t = map.getTerrain();
    const h = map.queryTerrainElevation([lon, lat]);
    return h === null ? null : Math.round(h / (t ? t.exaggeration : 1));
  }, [lon, lat, zoom]);

  {
    const { browser, page, log } = await open({ url: server.url });
    await settle(page);
    await page.screenshot({ path: path.join(OUT, '60-artefakt-start.png') });
    const st = await page.evaluate(() => window.AlpiNavApp.state());
    check('mitgeliefertes Gelände gewählt', st.dem === 'eigen', st.dem);
    check('Grundkarte ist das Relief', st.settings.basemap === 'relief', st.settings.basemap);
    const layers = await page.evaluate(() => window.AlpiNavApp.map.getStyle().layers.map(l => l.id));
    for (const id of ['relief-color', 'relief-shade', 'lakes', 'lake-labels', 'route-line-gafor', 'airports', 'peaks', 'passes', 'places'])
      check('Ebene vorhanden: ' + id, layers.includes(id));
    check('keine swisstopo-Ebenen', !layers.some(id => /^(bm|ov)-/.test(id)), layers.filter(id => /^(bm|ov)-/.test(id)).join(','));
    check('Hinweis zum Artefakt sichtbar', /Artefakt/.test(await page.locator('#notice-text').innerText()));
    const tiles = Object.keys(server.hits).filter(k => /^\/dem\/\d+\//.test(k));
    check('Geländekacheln als eigene Dateien geladen', tiles.length >= 4, tiles.length);
    check('keine fehlende Datei', !Object.keys(server.hits).some(k => k.startsWith('404')), Object.keys(server.hits).filter(k => k.startsWith('404')).join(' '));

    // Karte-Reiter: Auswahl der swisstopo-Karten ist ausgeblendet, dafür steht der Hinweis da
    await page.evaluate(() => { window.AlpiNavApp.setPanel(true); window.AlpiNavApp.setTab('karte'); });
    await page.waitForTimeout(300);
    check('Kartenauswahl ausgeblendet', !(await page.isVisible('#basemaps')));
    check('Hinweis im Karte-Reiter', await page.isVisible('.only-artifact'));
    await page.screenshot({ path: path.join(OUT, '61-artefakt-karte.png') });

    // Höhen aus dem mitgelieferten Gelände (Stufe 10, rund 50 m je Bildpunkt: Gipfel fallen etwas zu tief aus)
    const spots = [['Matterhorn', 7.6586, 45.9764, 4478, 280], ['Säntis', 9.3432, 47.2494, 2502, 120], ['Zürichsee', 8.65, 47.26, 406, 12],
      ['Lago Maggiore', 8.72, 46.05, 193, 12], ['Bern', 7.4474, 46.948, 540, 40]];
    for (const [name, lon, lat, want, tol] of spots) {
      const h = await elevAt(page, lon, lat, 12);
      check(`Höhe ${name}: ${h} m (soll ${want} ± ${tol})`, h !== null && Math.abs(h - want) <= tol, h);
    }
    // Ausserhalb der feinen Abdeckung nimmt die Karte die gröbere Stufe (Barre des Écrins, 4102 m, nur bis Stufe 8 dabei)
    const ecrins = await elevAt(page, 6.359, 44.922, 11.5);
    check(`Höhe Écrins aus grober Stufe: ${ecrins} m`, ecrins !== null && ecrins > 3300 && ecrins < 4150, ecrins);
    await page.evaluate(() => window.AlpiNavApp.map.jumpTo({ center: [6.359, 44.922], zoom: 10.5, pitch: 55 }));
    await settle(page);
    await page.screenshot({ path: path.join(OUT, '62-artefakt-ecrins.png') });

    // Route wählen, Profil und Suche laufen ohne fremde Dienste
    await page.evaluate(() => window.AlpiNavApp.setTab('gafor'));
    await page.click('.route-row[data-id="72"] .pick');
    await settle(page);
    check('Routenkarte sichtbar', await page.isVisible('#route-card'));
    await page.screenshot({ path: path.join(OUT, '63-artefakt-route.png') });
    await page.fill('#search', 'Säntis');
    await page.waitForTimeout(900);
    check('Suche findet den Säntis', /Säntis/.test(await page.locator('#search-results').innerText()));
    await page.keyboard.press('Enter');
    await settle(page);

    const csp = await page.evaluate(() => window.__csp || []);
    check('nichts Fremdes angefragt', log.external.length === 0, log.external.slice(0, 5).join(' '));
    check('keine Verstösse gegen die Inhaltsrichtlinie', csp.length === 0, csp.slice(0, 5).join(' | '));
    check('keine Konsolenfehler', log.errors.length === 0, log.errors.slice(0, 5).join(' | '));
    await browser.close();
  }
  {
    const { browser, page, log } = await open({ url: server.url, viewport: { width: 390, height: 780 }, dpr: 2, touch: true });
    await settle(page);
    await page.screenshot({ path: path.join(OUT, '64-artefakt-mobil.png') });
    check('mobil: Karte geladen', await page.evaluate(() => window.AlpiNavApp.map.loaded()));
    check('mobil: keine Konsolenfehler', log.errors.length === 0, log.errors.slice(0, 5).join(' | '));
    check('mobil: nichts Fremdes angefragt', log.external.length === 0, log.external.slice(0, 5).join(' '));
    await browser.close();
  }
  await server.close();
  console.log(fails.length ? `\n${fails.length} Prüfung(en) fehlgeschlagen` : '\nalle Prüfungen bestanden');
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
