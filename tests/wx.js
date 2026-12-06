/* Wetterteil im Browser prüfen: node tests/wx.js
 * Die Wetterdienste sind durch feste Antworten ersetzt (siehe harness.js), die Zeiten passen zur jetzigen Uhrzeit. */
'use strict';
const path = require('path');
const { open, settle } = require('./harness');
const OUT = path.join(__dirname, 'out');
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + '.png') });

(async () => {
  const fails = [];
  const check = (name, cond, extra) => { if (!cond) { fails.push(name); console.log('FEHLER  ' + name, extra === undefined ? '' : extra); } else console.log('ok      ' + name); };
  const ignore = t => /Failed to load resource|net::ERR_FAILED|ERR_BLOCKED_BY_CLIENT/.test(t);

  {
    const { browser, page, log } = await open({ mapterhorn: 'aws' });
    await page.waitForFunction(() => window.AlpiWx && window.AlpiWx.state.metarAt && window.AlpiWx.state.obsAt && window.AlpiWx.state.est, null, { timeout: 30000 }).catch(() => {});
    await settle(page);
    const st = await page.evaluate(() => { const S = window.AlpiWx.state; return { metars: Object.keys(S.metar).length, tafs: Object.keys(S.taf).length, src: S.metarSrc, obs: Object.keys(S.obs).length, est: S.est ? Object.keys(S.est.routes).length : 0, estAp: S.est ? Object.keys(S.est.airports).length : 0, err: [S.metarErr, S.obsErr, S.estErr] }; });
    console.log('        Stand:', JSON.stringify(st));
    check('METAR geladen (MET Norway)', st.metars === 12 && st.src === 'MET Norway', st);
    check('TAF geladen', st.tafs === 3, st.tafs);
    check('Messwerte MeteoSchweiz geladen', st.obs === 12, st.obs);
    check('Modellschätzung für alle 27 GAFOR-Routen', st.est === 27, st.est);
    check('Modellschätzung für Flugplätze', st.estAp >= 60, st.estAp);

    // Farben der Flugplätze
    const ap = await page.evaluate(() => {
      const d = window.AlpiNavApp.map.getSource('wx-ap').serialize().data, o = {};
      d.features.forEach(f => { o[f.properties.icao] = f.properties.cat + (f.properties.est ? '*' : ''); });
      return o;
    });
    check('Zürich offen', ap.LSZH === 'O', ap.LSZH);
    check('Genf kritisch (Sicht 3500 m, Basis 1200 ft)', ap.LSGG === 'M', ap.LSGG);
    check('Bern geschlossen (Nebel)', ap.LSZB === 'X', ap.LSZB);
    check('Sitten schwierig (Sicht 6 km, Basis 1800 ft)', ap.LSGS === 'D', ap.LSGS);
    check('Lugano offen (CAVOK)', ap.LSZA === 'O', ap.LSZA);
    check('Platz ohne METAR bekommt eine Schätzung', /^[ODMX]\*$/.test(ap.LSPV || ''), ap.LSPV);
    check('Ebene der Wetterfarben sichtbar', await page.evaluate(() => window.AlpiNavApp.map.getLayoutProperty('wx-ap', 'visibility') === 'visible'));
    const drawn = await page.evaluate(() => window.AlpiNavApp.map.queryRenderedFeatures({ layers: ['wx-ap'] }).length);
    check('Wetterkreise auf der Karte gezeichnet', drawn > 30, drawn);

    // GAFOR aus der Schätzung
    const g = await page.evaluate(() => { const s = window.AlpiNavApp.state(); return { source: s.gafor.source, n: Object.keys(s.gafor.cats).length, c01: s.gafor.cats['01'], c72: s.gafor.cats['72'], badge: document.getElementById('g-badge').textContent }; });
    console.log('        GAFOR:', JSON.stringify(g));
    check('GAFOR-Routen aus dem Modell eingefärbt', g.source === 'modell' && g.n === 27, g);
    check('Route 01 im Norden schlechter als offen', g.c01 && g.c01[0] !== 'O' && g.c01[0] !== '', g.c01);
    check('Kennzeichnung als Schätzung', /Schätzung/.test(g.badge), g.badge);
    await shot(page, '20-wetter-start');

    // Lagebild
    const strip = await page.evaluate(() => ({ qnh: document.getElementById('st-qnh').textContent, qk: document.getElementById('st-qnh-k').textContent, foehn: document.getElementById('st-foehn').textContent,
      fcls: document.getElementById('st-foehn').className, wx: document.getElementById('st-wx').textContent, utc: document.getElementById('st-utc').textContent, sun: document.getElementById('st-sun').textContent }));
    console.log('        Lagebild:', JSON.stringify(strip));
    check('QNH im Lagebild', /^10\d\d$/.test(strip.qnh) && /QNH LS/.test(strip.qk), strip);
    check('Föhn-Anzeige: Lugano minus Kloten = −8,5 hPa, Nordföhn', /^−8,5$/.test(strip.foehn) && /bad/.test(strip.fcls), strip);
    check('Wetterstand im Lagebild', /^\d\d:\d\dZ$/.test(strip.wx), strip.wx);
    check('Uhr und Sonnenzeiten', /^\d\d:\d\dZ$/.test(strip.utc) && /\d\d:\d\d–\d\d:\d\d/.test(strip.sun), strip);

    // Bereich Wetter
    await page.click('#tabbtn-wetter');
    await page.waitForTimeout(400);
    check('Bereich Wetter offen', await page.isVisible('#tab-wetter'));
    const head = await page.locator('#wx-state').innerText();
    check('Zustand: Live-Wetter', /Live-Wetter/.test(head), head);
    const rows = await page.locator('#wx-list > .wx-row').count();
    check('Liste: 12 Plätze mit METAR', rows === 12, rows);
    const more = await page.locator('#wx-list details .wx-row').count();
    check('Liste: weitere Plätze mit Schätzung', more > 40, more);
    const rowText = await page.locator('#wx-list > .wx-row', { hasText: 'LSGG' }).innerText();
    check('Zeile Genf mit Kurzfassung', /3500 m/.test(rowText) && /Basis 1200 ft/.test(rowText), rowText);
    await shot(page, '21-wetter-liste');

    // Flugplatz-Fenster
    await page.locator('#wx-list > .wx-row', { hasText: 'LSZH' }).click();
    await settle(page);
    const pop = await page.locator('.maplibregl-popup .pop').innerText();
    check('Fenster Zürich: entschlüsseltes METAR', /METAR: offen · VFR/.test(pop) && /aus 240° mit 8 kt/.test(pop) && /QNH/.test(pop) && /1021 hPa/.test(pop), pop.slice(0, 500));
    check('Fenster Zürich: Seitenwind auf der Piste', /Piste (16|34|28|10|14|32): Gegenwind \d+ kt, Seitenwind \d+ kt/.test(pop), pop);
    check('Fenster Zürich: Dichtehöhe', /Dichtehöhe\s+1.136 ft \(Platz 1.417 ft, ISA −1 °C\)/.test(pop), pop);
    check('Fenster Zürich: Rohmeldung', /LSZH \d{6}Z 24008KT/.test(pop));
    check('Fenster Zürich: TAF zusammengefasst', /TAF nächste 6 Stunden: bis kritisch/.test(pop.replace(/\s+/g, ' ')), pop.replace(/\s+/g, ' ').slice(-300));
    await page.click('.maplibregl-popup details.fold summary');
    const taf = await page.locator('.maplibregl-popup .taf').innerText();
    check('TAF aufgeklappt: Gruppen im Klartext', /Grundzustand/.test(taf) && /Zeitweise/.test(taf) && /Übergang zu/.test(taf) && /Regen/.test(taf) && /CAVOK/.test(taf), taf);
    await page.waitForTimeout(900);
    const fit = await page.evaluate(() => { const r = document.querySelector('.maplibregl-popup').getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), h: window.innerHeight, w: window.innerWidth }; });
    check('Fenster liegt ganz im sichtbaren Kartenbereich', fit.top >= 56 && fit.bottom <= fit.h - 40 && fit.left >= 440 && fit.right <= fit.w - 40, fit);
    const over = await page.evaluate(() => { const b = document.getElementById('tab-wetter'); return b.scrollWidth - b.clientWidth; });
    check('Bereich Wetter läuft nicht in die Breite über', over === 0, over);
    await shot(page, '22-flugplatz-zuerich');

    // Platz ohne METAR
    await page.evaluate(() => { const a = window.AlpiNavApp.data.airports.find(x => x.icao === 'LSPV'); window.AlpiNavApp.openAirport(a); });
    await page.waitForTimeout(300);
    const pop2 = await page.locator('.maplibregl-popup .pop').innerText();
    check('Platz ohne METAR: Schätzung und nächstes METAR', /Schätzung: /.test(pop2) && /Nächstes METAR: LS/.test(pop2), pop2);
    await shot(page, '23-flugplatz-schaetzung');
    await page.evaluate(() => window.AlpiNavApp.closePopup());

    // Entschlüsseln von Hand
    await page.fill('#wx-raw', 'METAR LSZH 051320Z 24015G28KT 4000 -SHRA BKN014 BKN030CB 08/06 Q0998 TEMPO 1500 +TSRA\nTAF LSGG 051125Z 0512/0618 23010KT 9999 SCT040 TEMPO 0514/0518 4000 SHRA BKN012 PROB30 0516/0520 TSRA');
    await page.click('#wx-decode');
    const dec = await page.locator('#wx-decoded').innerText();
    check('Entschlüsseln: METAR mit Böen, Schauer und Trend', /Böen 28 kt/.test(dec) && /Regenschauer \(leicht\)/.test(dec) && /Gewitterwolken \(CB\)/.test(dec) && /zeitweise/.test(dec) && /998 hPa/.test(dec), dec.slice(0, 600));
    check('Entschlüsseln: TAF mit Gruppen', /TAF LSGG/.test(dec) && /Mit 30 % Wahrscheinlichkeit/.test(dec) && /Gewitter mit Regen/.test(dec), dec.slice(-500));
    await page.locator('#wx-decoded').scrollIntoViewIfNeeded();
    await shot(page, '24-entschluesseln');

    // Rechner
    await page.locator('details.tool', { hasText: 'Dichtehöhe' }).locator('summary').click();
    await page.fill('#da-elev', '5600'); await page.fill('#da-qnh', '1013'); await page.fill('#da-temp', '25');
    const da = await page.locator('#da-out').innerText();
    check('Dichtehöhe Samedan im Sommer rund 8000 ft', /Dichtehöhe 7.9\d\d ft|Dichtehöhe 8.0\d\d ft/.test(da), da);
    await page.selectOption('#da-ap', 'LSZS');
    const da2 = await page.locator('#da-out').innerText();
    check('Dichtehöhe mit Werten des METAR von Samedan', (await page.inputValue('#da-elev')) === '5600' && (await page.inputValue('#da-temp')) === '-5' && /Dichtehöhe/.test(da2), da2);
    await page.locator('details.tool', { hasText: 'Seitenwind' }).locator('summary').click();
    await page.fill('#xw-rwy', '280'); await page.fill('#xw-dir', '240'); await page.fill('#xw-spd', '20'); await page.fill('#xw-gust', '30');
    const xw = await page.locator('#xw-out').innerText();
    check('Seitenwind: 20 kt aus 240° auf Piste 28', /Piste 28: Gegenwind 15 kt, Seitenwind 13 kt von links/.test(xw) && /In Böen: Gegenwind 23 kt, Seitenwind 19 kt/.test(xw), xw);
    await page.locator('details.tool', { hasText: 'Sonne' }).locator('summary').click();
    await page.fill('#sun-date', '2026-06-21');
    const sun = await page.locator('#sun-out').innerText();
    check('Sonnenzeiten am 21. Juni', /Aufgang 05:[23]\d/.test(sun) && /Untergang 21:[23]\d/.test(sun) && /Bürgerliche Dämmerung/.test(sun), sun);
    await shot(page, '25-rechner');

    // Ebenen: Messwerte, Höhenwind, Radar
    await page.evaluate(() => document.querySelector('#tab-wetter').scrollTo(0, 0));
    await page.evaluate(() => window.AlpiNavApp.goHome(false));
    await page.check('#wx-l-obs');
    await settle(page);
    const obs = await page.evaluate(() => window.AlpiNavApp.map.queryRenderedFeatures({ layers: ['wx-obs'] }).map(f => f.properties.id + ' ' + f.properties.label + ' ' + f.properties.icon));
    console.log('        Stationen:', obs.join(' | '));
    check('Messwerte: Windpfeile der Stationen', obs.length >= 8 && obs.some(o => /^KLO 8G14 wx-arrow$/.test(o)) && obs.some(o => /^JUN 30G45/.test(o)) && obs.some(o => /^BER 0 wx-calm$/.test(o)), obs.length);
    await shot(page, '26-messwerte-wind');
    await page.click('#wx-obs-seg button:nth-child(2)');
    await settle(page);
    const temp = await page.evaluate(() => window.AlpiNavApp.map.querySourceFeatures('wx-obs').map(f => f.properties.id + ' ' + f.properties.label));
    check('Messwerte: Temperatur', temp.some(o => o === 'JUN –14,2°') && temp.some(o => o === 'KLO 11,8°'), temp.join(' | '));
    await shot(page, '26b-messwerte-temperatur');
    await page.click('#wx-obs-seg button:nth-child(3)');
    await settle(page);
    const spread = await page.evaluate(() => window.AlpiNavApp.map.querySourceFeatures('wx-obs').map(f => f.properties.id + ' ' + f.properties.label + ' ' + f.properties.col));
    check('Messwerte: Spread, Nebelgefahr rot', spread.some(o => /^BER 0,1° #b3261e$/.test(o)), spread.join(' | '));
    // Klick auf eine Station
    await page.click('#wx-obs-seg button:nth-child(1)');
    await settle(page);
    const pos = await page.evaluate(() => { const p = window.AlpiNavApp.map.project([9.8789, 46.5264]); const b = window.AlpiNavApp.map.getContainer().getBoundingClientRect(); return [p.x + b.left, p.y + b.top]; });
    const samPos = await page.evaluate(() => { const s = window.ALPINAV_STATIONS.find(x => x[0] === 'SAM'); const p = window.AlpiNavApp.map.project([s[2], s[3]]); const b = window.AlpiNavApp.map.getContainer().getBoundingClientRect(); return [p.x + b.left, p.y + b.top]; });
    void pos;
    await page.evaluate(() => window.AlpiWxUi.openStation('SAM'));
    await page.waitForTimeout(200);
    const stPop = await page.locator('.maplibregl-popup .pop').innerText();
    check('Fenster einer Wetterstation', /Wetterstation/i.test(stPop) && /Samedan/.test(stPop) && /−4,8 °C/.test(stPop) && /aus 220° mit 12 kt \(22 km\/h\)/.test(stPop) && /MeteoSchweiz/.test(stPop), stPop);
    await shot(page, '27-station');
    await page.evaluate(() => window.AlpiNavApp.closePopup());
    void samPos;
    await page.uncheck('#wx-l-obs');

    await page.check('#wx-l-wind');
    await page.waitForFunction(() => window.AlpiWx.state.winds && (window.AlpiWxUi.windGround() || []).length === 54, null, { timeout: 30000 }).catch(() => {});
    await settle(page);
    const wind = await page.evaluate(() => ({ n: window.AlpiNavApp.map.getSource('wx-wind').serialize().data.features.length, all: window.AlpiWx.state.winds ? window.AlpiWx.state.winds.length : 0, ctl: !document.getElementById('wx-wind-ctl').hidden }));
    console.log('        Höhenwind:', JSON.stringify(wind));
    check('Höhenwind auf 5000 ft: Punkte im Hochgebirge fehlen', wind.all === 54 && wind.n > 15 && wind.n < 50 && wind.ctl, wind);
    await page.click('#wx-wind-seg button:nth-child(4)');
    await settle(page);
    const wind2 = await page.evaluate(() => { const f = window.AlpiNavApp.map.getSource('wx-wind').serialize().data.features; return { n: f.length, kt: f[0] && f[0].properties.kt, t: f[0] && f[0].properties.t }; });
    check('Höhenwind auf FL100: mehr Punkte als auf 5000 ft, Temperatur dabei', wind2.n > wind.n && wind2.t === '–8°', wind2);
    await shot(page, '28-hoehenwind');
    await page.uncheck('#wx-l-wind');

    await page.check('#wx-l-radar');
    await page.waitForFunction(() => window.AlpiWx.state.radar, null, { timeout: 15000 }).catch(() => {});
    await settle(page);
    const rad = await page.evaluate(() => { const m = window.AlpiNavApp.map; const ids = m.getStyle().layers.filter(l => /^wx-radar-/.test(l.id)); return { layers: ids.length, on: ids.filter(l => m.getPaintProperty(l.id, 'raster-opacity') > 0).length, out: document.getElementById('wx-radar-out').textContent, max: document.getElementById('wx-radar-t').max, val: document.getElementById('wx-radar-t').value }; });
    console.log('        Radar:', JSON.stringify(rad));
    check('Radar: neuestes Bild sichtbar', rad.layers === 1 && rad.on === 1 && /^\d\d:\d\d Uhr$/.test(rad.out) && rad.max === '12' && rad.val === '12', rad);
    await page.click('#wx-radar-play');
    await page.waitForTimeout(1500);
    const rad2 = await page.evaluate(() => { const m = window.AlpiNavApp.map; const ids = m.getStyle().layers.filter(l => /^wx-radar-/.test(l.id)); return { layers: ids.length, on: ids.filter(l => m.getPaintProperty(l.id, 'raster-opacity') > 0).length, label: document.getElementById('wx-radar-play').title }; });
    check('Radarfilm: alle 13 Bilder geladen, eines sichtbar', rad2.layers === 13 && rad2.on === 1 && rad2.label === 'Anhalten', rad2);
    await shot(page, '29-radar');
    await page.click('#wx-radar-play');
    await page.uncheck('#wx-l-radar');
    await page.waitForTimeout(200);
    const rad3 = await page.evaluate(() => window.AlpiNavApp.map.getStyle().layers.filter(l => /^wx-radar-/.test(l.id)).length);
    check('Radar aus: Ebenen entfernt', rad3 === 0, rad3);

    // Lufträume im Fenster eines Punkts
    await page.evaluate(() => window.AlpiNavApp.openPosition({ lng: 7.5, lat: 46.91 }));
    await page.waitForFunction(() => /CTR/.test((document.querySelector('.maplibregl-popup .asp') || {}).textContent || ''), null, { timeout: 8000 }).catch(() => {});
    const asp = await page.locator('.maplibregl-popup .asp').innerText();
    check('Lufträume über einem Punkt', /Lufträume über diesem Punkt/i.test(asp) && /CTR/.test(asp) && /Bern/.test(asp) && /GND bis 5.500 ft/.test(asp) && /5.500 ft bis FL100/.test(asp), asp);
    await shot(page, '30-luftraum-punkt');

    const errs = log.errors.filter(e => !ignore(e));
    check('keine Fehler in der Konsole', errs.length === 0, errs.slice(0, 6));
    await browser.close();
  }

  // Ausfall von MET Norway: VATSIM springt ein
  {
    const { browser, page } = await open({ mapterhorn: 'aws', metno: false });
    await page.waitForFunction(() => window.AlpiWx && (window.AlpiWx.state.metarAt || window.AlpiWx.state.metarErr), null, { timeout: 30000 }).catch(() => {});
    const st = await page.evaluate(() => { const S = window.AlpiWx.state; return { n: Object.keys(S.metar).length, src: S.metarSrc, taf: Object.keys(S.taf).length }; });
    check('Ersatzquelle VATSIM liefert die METAR', st.n === 12 && st.src === 'VATSIM' && st.taf === 0, st);
    await browser.close();
  }

  // Alle Wetterdienste fallen aus: die App läuft weiter und sagt es
  {
    const { browser, page, log } = await open({ mapterhorn: 'aws', weather: false });
    await page.waitForFunction(() => window.AlpiWx && window.AlpiWx.state.metarErr && window.AlpiWx.state.obsErr && window.AlpiWx.state.estErr, null, { timeout: 40000 }).catch(() => {});
    await page.click('#tabbtn-wetter');
    await page.waitForTimeout(300);
    const t = await page.evaluate(() => ({ state: document.getElementById('wx-state').textContent, line: document.getElementById('wx-line').textContent, cell: document.getElementById('st-wx').textContent, ap: window.AlpiNavApp.map.getSource('wx-ap').serialize().data.features.length, gafor: window.AlpiNavApp.state().gafor.source }));
    check('Ausfall: Meldung statt Wetter', /nicht erreichbar/.test(t.state) && /METAR-Dienste antworten nicht/.test(t.line) && t.cell === 'aus' && t.ap === 0 && !t.gafor, t);
    await shot(page, '31-wetter-ausfall');
    const errs = log.errors.filter(e => !ignore(e));
    check('Ausfall: keine Fehler in der Konsole', errs.length === 0, errs.slice(0, 6));
    await browser.close();
  }

  console.log(fails.length ? '\n' + fails.length + ' Prüfung(en) fehlgeschlagen:\n- ' + fails.join('\n- ') : '\nWetter: alles in Ordnung');
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
