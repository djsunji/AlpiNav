/* Durchlauf durch die wichtigsten Funktionen mit Bildschirmfotos: node tests/e2e.js */
'use strict';
const path = require('path');
const assert = require('assert');
const { open, settle, colorsAt } = require('./harness');
const OUT = path.join(__dirname, 'out');
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + '.png') });
const only = process.argv[2] || '';
const want = n => !only || only.split(',').includes(n);
// Ein Eintrag in einem aufklappenden Menü: zuerst der Knopf, dann der Eintrag
const menu = async (page, btn, item) => { await page.click(btn); await page.click(item); };

(async () => {
  const fails = [];
  const check = (name, cond, extra) => { if (!cond) { fails.push(name); console.log('FEHLER  ' + name, extra || ''); } else console.log('ok      ' + name); };

  if (want('main')) {
    const { browser, page, log } = await open({ mapterhorn: 'aws' });
    await settle(page);
    await shot(page, '01-start');
    const st = await page.evaluate(() => window.AlpiNavApp.state());
    check('Gelände gewählt: mapterhorn', st.dem === 'mapterhorn', st.dem);
    check('swisstopo erreichbar erkannt', st.swisstopo === true);
    const layers = await page.evaluate(() => window.AlpiNavApp.map.getStyle().layers.map(l => l.id));
    for (const id of ['relief-color', 'relief-shade', 'lakes', 'lake-labels', 'bm-karte', 'bm-luftbild', 'bm-icao', 'ov-ctr', 'route-line-gafor', 'route-line-pass', 'airports', 'peaks', 'passes', 'places', 'places-major', 'route-shield-gafor'])
      check('Ebene vorhanden: ' + id, layers.includes(id));
    // Alle Ebenen, die auf dem Gelände liegen, stehen vor den übrigen: nur so behält MapLibre das Bild jeder Geländekachel von Bild zu Bild.
    // Eine Kreis- oder Symbolebene dazwischen kostet in jedem Bild ein Vielfaches an Zeit.
    const stacks = await page.evaluate(() => { const m = window.AlpiNavApp.map, r = m.painter.renderToTexture; return [window.AlpiNavApp.drapeStacks(), r ? r._stacks.length : 0]; });
    check('Ebenen am Boden in einem einzigen Stapel (flüssiges Zeichnen mit Gelände)', stacks[0] === 1 && stacks[1] === 1, stacks);
    const frame = await page.evaluate(() => new Promise(res => { const m = window.AlpiNavApp.map; let k = 0, t0 = 0; const on = () => { if (k === 1) t0 = performance.now(); if (++k > 6) { m.off('render', on); res(Math.round((performance.now() - t0) / 5)); } else m.triggerRepaint(); }; m.on('render', on); m.triggerRepaint(); }));
    console.log('        Zeit je Bild im Stand:', frame, 'ms');
    check('Ein Bild der ruhenden Karte ist rasch gezeichnet', frame < 700, frame);
    const counts = await page.evaluate(() => {
      const m = window.AlpiNavApp.map;
      return { routes: m.querySourceFeatures('routes').length, air: m.queryRenderedFeatures({ layers: ['airports'] }).length,
        peaks: m.queryRenderedFeatures({ layers: ['peaks'] }).length, shields: m.queryRenderedFeatures({ layers: ['route-shield-gafor'] }).length,
        cities: m.queryRenderedFeatures({ layers: ['places-major'] }).length };
    });
    console.log('        sichtbar:', JSON.stringify(counts));
    check('Flugplätze sichtbar', counts.air > 30, counts.air);
    check('GAFOR-Schilder sichtbar', counts.shields >= 25, counts.shields);
    check('Städte sichtbar', counts.cities >= 14, counts.cities);

    // Ausland: ab der Landesgrenze sehr dunkel, die Schweiz unverändert. Gemessen wird an denselben Bildpunkten mit und ohne Schleier.
    {
      const abroad = [[6.45, 47.3], [9.85, 47.3], [8.75, 45.82], [7.9, 47.75], [6.6, 46.0]], home = [[8.1, 47.15], [7.3, 46.75], [9.3, 46.75], [8.6, 46.35]];
      const veil = await page.evaluate(() => { const m = window.AlpiNavApp.map, ids = m.getStyle().layers.map(l => l.id);
        return { layer: !!m.getLayer('veil'), vis: m.getLayoutProperty('veil', 'visibility'), below: ids.indexOf('veil') > ids.indexOf('bm-karte') && ids.indexOf('veil') < ids.indexOf('ov-ctr') && ids.indexOf('veil') < ids.indexOf('route-glow'),
          box: document.getElementById('veil').checked, rings: window.ALPINAV_BORDER.rings.map(r => r.length / 2) }; });
      check('Schleier über dem Ausland: Ebene liegt über der Grundkarte und unter Lufträumen und Routen, Schalter ist an', veil.layer && veil.vis === 'visible' && veil.below && veil.box && veil.rings[0] > 3000, JSON.stringify(veil));
      const light = c => (c ? Math.max(c[0], c[1], c[2]) : -1);
      const on = await colorsAt(page, abroad.concat(home));
      await page.evaluate(() => window.AlpiNavApp.setVeil(false));
      await settle(page);
      const off = await colorsAt(page, abroad.concat(home));
      const gain = abroad.map((p, i) => light(on[i]) - light(off[i])), same = home.map((p, i) => Math.abs(light(on[abroad.length + i]) - light(off[abroad.length + i])));
      const dark = abroad.map((p, i) => light(on[i]));
      check('Ausland ist mit Schleier sehr dunkel: jeder Messpunkt verliert mehr als die Hälfte seiner Helligkeit und bleibt unter 90 von 255', gain.every(g => g < -80) && dark.every(d => d >= 0 && d < 90) && abroad.every((p, i) => light(on[i]) < light(off[i]) * 0.5),
        JSON.stringify({ gain, on: on.slice(0, 5), off: off.slice(0, 5) }));
      const paint = await page.evaluate(() => { const m = window.AlpiNavApp.map; return { color: m.getPaintProperty('veil', 'fill-color'), edge: m.getPaintProperty('veil-edge', 'line-color') }; });
      check('Der Schleier ist fast schwarz, die Landesgrenze eine helle Linie', paint.color === '#070c12' && paint.edge === '#f4f7fa', JSON.stringify(paint));
      check('Die Schweiz bleibt, wie sie ist', Math.max(...same) <= 6, JSON.stringify(same));
      const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('alpinav.settings') || '{}').veil);
      check('Schleier aus ist gemerkt', stored === false, String(stored));
      await page.evaluate(() => window.AlpiNavApp.setVeil(true));
      await settle(page);
    }

    // Route wählen -> Karte + Höhenprofil
    await page.click('.route-row[data-id="72"] .pick');
    await settle(page);
    await shot(page, '02-route72');
    check('Routenkarte sichtbar', await page.isVisible('#route-card'));
    check('Höhenprofil gezeichnet', (await page.locator('#route-card svg path.p-line').count()) === 1);
    const cardText = await page.locator('#route-card').innerText();
    check('Referenzhöhe in der Routenkarte', /7.?200 ft/.test(cardText), cardText.slice(0, 200));
    // Profil überfahren -> Punkt auf der Karte
    const box = await page.locator('#route-card svg').boundingBox();
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5);
    await page.waitForTimeout(300);
    check('Profil-Zeiger zeigt Höhe', /km \d/.test(await page.locator('.p-tip').innerText()));
    check('Punkt auf der Karte', (await page.locator('.dot-marker').count()) === 1);
    await shot(page, '03-profil');
    await page.mouse.move(box.x - 50, box.y - 200);

    // GAFOR-Beispiel
    await menu(page, '#g-more', '#g-example');
    await settle(page);
    const g = await page.evaluate(() => window.AlpiNavApp.state());
    check('Beispiel: 27 Routen', Object.keys(g.gafor.cats).length === 27);
    check('Beispiel als Beispiel markiert', g.gafor.source === 'beispiel' && /Beispiel/.test(await page.locator('#g-badge').innerText()));
    await shot(page, '04-gafor-beispiel');
    await page.click('#g-periods button:nth-child(1)');          // welches Fenster die App von sich aus zeigt, hängt von der Uhrzeit ab
    await page.waitForTimeout(400);
    const colors = await page.evaluate(() => {
      const m = window.AlpiNavApp.map; const out = {};
      m.querySourceFeatures('routes').forEach(f => { out[f.properties.id] = f.properties.status; });
      return out;
    });
    check('Route 72 im ersten Fenster geschlossen', colors['72'] === 'X', JSON.stringify(colors['72']));
    check('Passroute ohne Status', colors['FU'] === '');
    // Zeitfenster wechseln
    await page.click('#g-periods button:nth-child(3)');
    await page.waitForTimeout(400);
    const c3 = await page.evaluate(() => { const o = {}; window.AlpiNavApp.map.querySourceFeatures('routes').forEach(f => { o[f.properties.id] = f.properties.status; }); return o; });
    check('Route 72 im dritten Fenster kritisch', c3['72'] === 'M', c3['72']);
    // von Hand ändern
    await page.click('.route-row[data-id="01"] .cells button:nth-child(3)');
    await page.waitForTimeout(300);
    const man = await page.evaluate(() => window.AlpiNavApp.state().gafor.cats['01']);
    check('Feld von Hand weitergeschaltet (O -> D)', man[2] === 'D', JSON.stringify(man));
    // Leeren
    await menu(page, '#g-more', '#g-clear');
    await page.waitForTimeout(300);
    check('Leeren entfernt alle Angaben', Object.keys((await page.evaluate(() => window.AlpiNavApp.state())).gafor.cats).length === 0);
    // Einfügen
    await menu(page, '#g-more', '#g-paste-btn');
    await page.fill('#g-text', 'GAFOR SWITZERLAND VALID 12-18 UTC\n01 OOO 02 OOD\n72 Goldau-Gotthardpass-Biasca X M D\n99 quatsch');
    await page.click('#g-apply');
    await page.waitForTimeout(400);
    const pasted = await page.evaluate(() => window.AlpiNavApp.state().gafor);
    check('Einfügen: 3 Routen, Gültigkeit 12', Object.keys(pasted.cats).length === 3 && pasted.validFrom === 12, JSON.stringify(pasted));
    check('Rückmeldung nennt die Anzahl', /3 von 27/.test(await page.locator('#g-feedback').innerText()));
    await shot(page, '05-gafor-eingefuegt');
    await page.click('#route-card .icon-btn');

    // Ebenen auf der Karte (Kartentyp, BAZL-Ebenen, Schleier) und Einstellungen
    await page.click('.mm-btn');
    await page.waitForTimeout(200);
    await page.click('.mm-tile[data-id="ov-ctr"]');
    await page.click('.mm-type[data-bm="luftbild"]');
    await page.waitForTimeout(300);
    const vis = await page.evaluate(() => { const m = window.AlpiNavApp.map; return { luft: m.getLayoutProperty('bm-luftbild', 'visibility'), karte: m.getLayoutProperty('bm-karte', 'visibility'), ctr: m.getLayoutProperty('ov-ctr', 'visibility') }; });
    check('Grundkarte umgeschaltet', vis.luft === 'visible' && vis.karte === 'none', JSON.stringify(vis));
    check('Überlagerung eingeschaltet', vis.ctr === 'visible');
    check('Seenamen über dem Luftbild sichtbar', (await page.evaluate(() => window.AlpiNavApp.map.getLayoutProperty('lake-labels', 'visibility'))) === 'visible');
    await page.click('.mm-type[data-bm="karte"]');
    check('Seenamen auf der Landeskarte ausgeblendet', (await page.evaluate(() => window.AlpiNavApp.map.getLayoutProperty('lake-labels', 'visibility'))) === 'none');
    await page.click('.mm-type[data-bm="relief"]');
    await page.click('.mm-tile[data-id="veil"]');
    const veilOff = await page.evaluate(() => ({ vis: window.AlpiNavApp.map.getLayoutProperty('veil', 'visibility'), edge: window.AlpiNavApp.map.getLayoutProperty('veil-edge', 'visibility'), set: window.AlpiNavApp.settings.veil }));
    await page.click('.mm-tile[data-id="veil"]');
    const veilOn = await page.evaluate(() => ({ vis: window.AlpiNavApp.map.getLayoutProperty('veil', 'visibility'), set: window.AlpiNavApp.settings.veil }));
    check('Schalter «Ausland abdunkeln» in den Ebenen schaltet den Schleier', (await page.locator('.mm-tile[data-id="veil"] .mm-name').innerText()).trim() === 'Ausland abdunkeln' && veilOff.vis === 'none' && veilOff.edge === 'none' && veilOff.set === false && veilOn.vis === 'visible' && veilOn.set === true, JSON.stringify([veilOff, veilOn]));
    await page.keyboard.press('Escape');
    await page.click('#tab-more'); await page.click('#more-menu [data-go="karte"]');
    await page.waitForTimeout(200);
    await page.click('#unit-seg button[data-unit="ft"]');
    await page.click('#view-home');
    await settle(page);
    await shot(page, '06-karte-tab-relief');
    check('Seenamen im Relief sichtbar', (await page.evaluate(() => window.AlpiNavApp.map.getLayoutProperty('lake-labels', 'visibility'))) === 'visible');
    const peakField = await page.evaluate(() => JSON.stringify(window.AlpiNavApp.map.getLayoutProperty('peaks', 'text-field')));
    check('Gipfelhöhen in Fuss', peakField.includes('"ef"'));
    await page.click('#unit-seg button[data-unit="m"]');
    await page.click('#tab-more'); await page.click('#more-menu [data-go="info"]');
    await page.waitForTimeout(200);
    await shot(page, '07-info');

    // Suche (lokal + swisstopo-Antwort aus dem Test)
    await page.fill('#search', 'gott');
    await page.waitForTimeout(700);
    const res = await page.locator('#search-results li').allInnerTexts();
    check('Suche findet Gotthardpass', res.some(t => /Gotthardpass/.test(t)), JSON.stringify(res));
    check('Suche zeigt swisstopo-Treffer', res.some(t => /Testalp/.test(t)), JSON.stringify(res));
    await shot(page, '08-suche');
    await page.fill('#search', 'walens');
    await page.waitForTimeout(700);
    const resLake = await page.locator('#search-results li').allInnerTexts();
    check('Suche findet den Walensee', resLake.some(t => /See/.test(t) && /Walensee/.test(t)), JSON.stringify(resLake));
    await page.fill('#search', 'gott');
    await page.waitForTimeout(700);
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
    await settle(page);
    check('Popup nach Suche', (await page.locator('.maplibregl-popup').count()) === 1);
    await shot(page, '09-suche-ziel');
    await page.keyboard.press('Escape');

    // Klick auf einen Flugplatz und ins Gelände
    const apPt = await page.evaluate(() => { const m = window.AlpiNavApp.map; const a = window.ALPINAV_DATA.airports.find(x => x.icao === 'LSZS'); m.jumpTo({ center: [a.lon, a.lat], zoom: 11, pitch: 45 }); return null; });
    await settle(page);
    const pos = await page.evaluate(() => { const m = window.AlpiNavApp.map; const a = window.ALPINAV_DATA.airports.find(x => x.icao === 'LSZS'); const p = m.project([a.lon, a.lat]); return { x: p.x, y: p.y }; });
    await page.mouse.click(pos.x, pos.y);
    await page.waitForTimeout(500);
    const popText = (await page.locator('.maplibregl-popup').count()) ? await page.locator('.maplibregl-popup').innerText() : '';
    check('Flugplatz-Popup Samedan', /LSZS/.test(popText) && /ft/.test(popText), popText.slice(0, 120));
    await shot(page, '10-flugplatz');
    await page.mouse.click(pos.x + 180, pos.y - 140);
    await page.waitForFunction(() => { const n = document.querySelector('.maplibregl-popup'); return n && /LV95/.test(n.textContent) && /swisstopo/.test(n.textContent); }, null, { timeout: 8000 }).catch(() => {});
    const posText = (await page.locator('.maplibregl-popup').count()) ? await page.locator('.maplibregl-popup').innerText() : '';
    check('Positions-Popup mit swisstopo-Höhe', /1.?235 m/.test(posText) && /LV95/.test(posText), posText.slice(0, 200));
    check('Positions-Popup nennt die Lufträume über dem Punkt', /CTR\s+Bern/.test(posText) && /GND bis 5.?500 ft/.test(posText), posText.slice(0, 400));
    await page.mouse.move(pos.x + 100, pos.y + 100);
    await page.waitForTimeout(300);
    const ro = await page.locator('#readout').innerText();
    check('Anzeige unten zeigt Koordinaten und Höhe', /°/.test(ro) && /Gelände ca\./.test(ro), ro);
    await shot(page, '11-position');

    check('keine Fehler in der Konsole', log.errors.length === 0, JSON.stringify(log.errors.slice(0, 6)));
    console.log('        Anfragen:', JSON.stringify(log.requests));
    await browser.close();
  }

  if (want('noswiss')) {
    const { browser, page, log } = await open({ mapterhorn: 'none', swisstopo: false });
    await settle(page);
    const st = await page.evaluate(() => window.AlpiNavApp.state());
    check('ohne swisstopo: Gelände von AWS', st.dem === 'aws', st.dem);
    check('ohne swisstopo: Relief als Grundkarte', st.settings.basemap === 'relief' && st.swisstopo === false);
    check('ohne swisstopo: Hinweis sichtbar', await page.isVisible('#notice'));
    await shot(page, '20-ohne-swisstopo');
    await browser.close();
  }

  if (want('recover')) {
    // swisstopo antwortet beim Start nicht und kommt später zurück: die App soll von selbst zur Landeskarte wechseln
    const opts = { mapterhorn: 'aws', swisstopo: false };
    const { browser, page, log } = await open(opts);
    await settle(page);
    const before = await page.evaluate(() => window.AlpiNavApp.state());
    check('Rückkehr: zuerst Relief', before.swisstopo === false && before.settings.basemap === 'relief');
    const n0 = log.requests.wmts || 0;
    opts.swisstopo = true;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.waitForFunction(() => window.AlpiNavApp.state().swisstopo === true, null, { timeout: 20000 }).catch(() => {});
    await settle(page);
    const after = await page.evaluate(() => { const m = window.AlpiNavApp.map; const st = window.AlpiNavApp.state();
      return { swisstopo: st.swisstopo, basemap: st.settings.basemap, vis: m.getLayoutProperty('bm-karte', 'visibility'), lakes: m.getLayoutProperty('lake-labels', 'visibility'),
        radio: document.querySelector('#basemaps input[value="karte"]').checked, notice: !document.getElementById('notice').hidden,
        stored: JSON.parse(localStorage.getItem('alpinav.settings') || '{}').basemap || null }; });
    check('Rückkehr: Landeskarte wieder aktiv', after.swisstopo && after.basemap === 'karte' && after.vis === 'visible' && after.radio, JSON.stringify(after));
    check('Rückkehr: Hinweis weg, Seenamen aus', !after.notice && after.lakes === 'none', JSON.stringify(after));
    check('Rückkehr: Kacheln der Landeskarte geladen', (log.requests.wmts || 0) - n0 > 10, n0 + ' -> ' + JSON.stringify(log.requests));
    await shot(page, '22-swisstopo-zurueck');
    await browser.close();
  }

  if (want('nodem')) {
    const { browser, page, log } = await open({ mapterhorn: 'none', aws: false });
    await settle(page);
    const st = await page.evaluate(() => window.AlpiNavApp.state());
    check('ohne Gelände: flach, Karte läuft', st.dem === null && st.settings.basemap === 'karte');
    check('ohne Gelände: Hinweis sichtbar', await page.isVisible('#notice'));
    const real = log.errors.filter(t => !/Failed to load resource/.test(t));      // abgebrochene Erreichbarkeitsprüfungen meldet der Browser selbst
    check('ohne Gelände: keine Konsolenfehler', real.length === 0, JSON.stringify(real.slice(0, 4)));
    await shot(page, '21-ohne-gelaende');
    await browser.close();
  }

  if (want('mobile')) {
    const { browser, page, log } = await open({ mapterhorn: 'aws', viewport: { width: 390, height: 780 }, dpr: 2, touch: true });
    await settle(page);
    await shot(page, '30-mobil-start');
    check('mobil: Bedienfeld zu, Leiste mit den Reitern unten über die ganze Breite', await page.evaluate(() => { const rail = document.querySelector('.rail'), r = rail.getBoundingClientRect();
      return document.getElementById('panel').classList.contains('closed') && getComputedStyle(rail).display !== 'none' && r.bottom >= window.innerHeight - 12 && r.bottom <= window.innerHeight && r.width >= window.innerWidth - 20; }));          // die Leiste schwebt als Pille knapp über dem Rand
    await page.click('#tabbtn-gafor');
    await page.waitForTimeout(400);
    check('mobil: ein Reiter öffnet das Bedienfeld', await page.evaluate(() => !document.getElementById('panel').classList.contains('closed')));
    await shot(page, '31-mobil-panel');
    await page.click('.route-row[data-id="44"] .pick');
    await settle(page);
    await shot(page, '32-mobil-route');
    check('mobil: Routenkarte sichtbar', await page.isVisible('#route-card'));
    const mob = await page.evaluate(() => { const m = window.AlpiNavApp.map; const r = window.ALPINAV_DATA.routes.find(x => x.id === '44'); const b = m.getBounds();
      return { zoom: m.getZoom(), in: b.contains([r.bbox[0], r.bbox[1]]) && b.contains([r.bbox[2], r.bbox[3]]), panel: document.getElementById('panel').classList.contains('closed') || document.getElementById('panel').hidden }; });
    check('mobil: Karte zeigt die ganze gewählte Route', mob.in && mob.zoom > 7.5, JSON.stringify(mob));

    // Die Seite selbst darf nie rollen. Früher rutschte die ganze App nach oben weg, wenn man bei geschlossenem Bedienfeld
    // eine Route auf der Karte wählte: die Zeile in der Liste wurde in Sicht gerollt und nahm die Seite mit.
    await page.evaluate(() => { window.AlpiNavApp.selectRoute(null); window.AlpiNavApp.setPanel(false); });
    await page.waitForFunction(() => getComputedStyle(document.getElementById('panel')).visibility === 'hidden', null, { timeout: 8000 }).catch(() => {});
    const calm = () => page.evaluate(() => { const rail = document.querySelector('.rail').getBoundingClientRect();
      return { y: window.scrollY, body: document.body.scrollTop, high: document.documentElement.scrollHeight - window.innerHeight, rail: Math.round(rail.bottom), inner: window.innerHeight }; });
    let c = await calm();
    check('mobil: geschlossenes Bedienfeld vergrössert die Seite nicht', c.high <= 0 && c.y === 0, JSON.stringify(c));
    check('mobil: geschlossenes Bedienfeld ist aus der Tabulatorfolge', await page.evaluate(() => getComputedStyle(document.getElementById('panel')).visibility === 'hidden'));
    await page.evaluate(() => { const a = window.AlpiNavApp; a.setTab('gafor'); a.selectRoute('93', { fly: false, reveal: true }); });      // wie ein Tipp auf die Route in der Karte
    await page.waitForTimeout(900);
    c = await calm();
    check('mobil: Route auf der Karte gewählt, die Seite bleibt stehen', c.y === 0 && c.body === 0 && c.high <= 0 && c.rail >= c.inner - 12 && c.rail <= c.inner, JSON.stringify(c));
    const rowIn = sel => page.evaluate(sel => { const r = document.querySelector(sel).getBoundingClientRect(), t = document.getElementById('tab-gafor').getBoundingClientRect(); return r.top >= t.top - 1 && r.bottom <= t.bottom + 1; }, sel);
    check('mobil: die gewählte Route steht in der Liste im Blick', await rowIn('.route-row[data-id="93"]'));
    await page.evaluate(() => window.AlpiNavApp.selectRoute('01', { fly: false, reveal: true }));
    check('mobil: eine Route weiter oben wird ebenfalls in Sicht gerollt', await rowIn('.route-row[data-id="01"]'));
    // Unsichtbare Dateifelder (Import, Sicherung) dürfen die Seite beim Fokus nicht verschieben
    await page.evaluate(() => { window.AlpiNavApp.setTab('plan'); document.getElementById('plan-import').focus(); });
    c = await calm();
    check('mobil: Fokus auf dem Import-Feld verschiebt die Seite nicht', c.y === 0 && c.body === 0 && c.high <= 0, JSON.stringify(c));
    await page.evaluate(() => { window.AlpiNavApp.setTab('konto'); const f = document.getElementById('acct-restore'); if (f) f.focus(); });
    c = await calm();
    check('mobil: Fokus auf dem Sicherungs-Feld verschiebt die Seite nicht', c.y === 0 && c.body === 0 && c.high <= 0, JSON.stringify(c));
    check('mobil: keine Konsolenfehler', log.errors.length === 0, JSON.stringify(log.errors.slice(0, 4)));
    await browser.close();
  }

  if (want('dark')) {
    const { browser, page } = await open({ mapterhorn: 'aws', dark: true });
    await settle(page);
    await menu(page, '#g-more', '#g-example');
    await page.click('.route-row[data-id="92"] .pick');
    await settle(page);
    await shot(page, '35-dunkel');
    await browser.close();
  }

  console.log(fails.length ? '\n' + fails.length + ' Prüfungen fehlgeschlagen: ' + fails.join(' | ') : '\nalle Prüfungen bestanden');
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
