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
    for (const id of ['relief-color', 'relief-shade', 'lakes', 'veil', 'veil-edge', 'lake-labels', 'route-line-gafor', 'airports', 'peaks', 'passes', 'places'])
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
    check('Hinweis verlinkt die Online-Fassung', await page.evaluate(() => { const a = document.querySelector('.only-artifact a'); return !!a && /^https:\/\/[a-z0-9-]+\.github\.io\/AlpiNav\/$/.test(a.href) && a.target === '_blank'; }));
    await page.screenshot({ path: path.join(OUT, '61-artefakt-karte.png') });

    // Was fremde Dienste oder den Standort braucht, fehlt im Artefakt ganz: Lufträume und Wetter in 3D, Webcams, eigene Position
    const neu = await page.evaluate(() => {
      const vis = s => { const n = document.querySelector(s); return !!n && n.getBoundingClientRect().width > 0; }, map = window.AlpiNavApp.map;
      return { as: window.AlpiAirspace3D.state(), wx: window.AlpiWx3D.state(), cam: window.AlpiWebcams.state(), gps: window.AlpiGps.state(),
        seen: ['#airspace3d-box', '#gps-box', '#webcams-box', '#wx3d-box', '#ro-gps', '.gps-btn'].filter(vis), menu: vis('.mm-btn'), pace: vis('#cam-seg'),
        mesh: window.AlpiMesh3D.stats().groups, layers: ['webcams', 'webcams-badge', 'wx3d-ground', 'airspace-foot'].filter(l => map.getLayer(l) && map.getSource(l) && map.getSource(l).serialize().data && map.getSource(l).serialize().data.features.length),
        shields: map.listImages().filter(i => i.indexOf('rs|') === 0).length };
    });
    check('Im Artefakt: keine Lufträume in 3D, kein Wetter in 3D, keine Webcams, keine eigene Position',
      neu.as.state !== 'ready' && neu.as.count === 0 && !neu.wx.usable && neu.wx.meshes.clouds === 0 && neu.cam.count === 0 && neu.cam.state !== 'ready' && !neu.gps.fix && neu.gps.status !== 'fix' &&
      Object.keys(neu.mesh).every(k => neu.mesh[k].tris === 0) && neu.layers.length === 0, JSON.stringify(neu));
    check('Im Artefakt: ihre Schalter und Anzeigen sind ausgeblendet, die Wahl des Kameratempos bleibt', neu.seen.length === 0 && neu.pace, neu.seen);
    check('Im Artefakt: die Routen tragen ihre Schilder als Bilder', neu.shields >= 27, neu.shields);
    // die Kartenauswahl auf der Karte bietet nur an, was es hier gibt
    await page.click('.mm-btn');
    await page.waitForTimeout(400);
    const mm = await page.evaluate(() => ({ open: window.AlpiMapMenu.isOpen(), types: document.querySelectorAll('#mapmenu .mm-type').length, heads: Array.from(document.querySelectorAll('#mapmenu .mm-gt')).filter(h => !h.closest('h3').hidden).map(h => h.textContent),
      tiles: Array.from(document.querySelectorAll('#mapmenu .mm-tile')).map(t => t.getAttribute('data-id')) }));
    check('Im Artefakt: die Kartenauswahl bietet die Routen in 3D und die Markierungen an, aber keine fremden Dienste', neu.menu && mm.open && mm.types === 0 && mm.tiles.indexOf('routes3d') > 0 &&
      !mm.tiles.some(t => /^(as3d|wx3d|wx-|webcams|gps)/.test(t)) && mm.tiles.some(t => /^poi-/.test(t)) && mm.tiles.indexOf('veil') > 0 && mm.heads.join('|') === 'Luftfahrt|Karte', JSON.stringify(mm));
    await page.screenshot({ path: path.join(OUT, '61b-artefakt-kartenauswahl.png') });
    await page.keyboard.press('Escape');
    check('Im Artefakt: Escape schliesst die Kartenauswahl', await page.evaluate(() => !window.AlpiMapMenu.isOpen()));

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
  // Persönlicher Speicher, Dateiablage und Flugmodus mit der nachgebauten Laufzeit des Artefakts
  let stored = null;
  {
    const { browser, page, log } = await open({ url: server.url, claude: { user: 'viewer-1' } });
    await settle(page);
    const txt = sel => page.evaluate(q => { const n = document.querySelector(q); return n ? n.textContent : null; }, sel);
    await page.evaluate(() => window.AlpiNavApp.setTab('konto'));
    await page.waitForFunction(() => /persönlichen Speicher dieses Artefakts/.test(document.getElementById('acct-card').textContent), null, { timeout: 15000 }).catch(() => {});
    check('Konto-Reiter: persönlicher Speicher verbunden', /Persönlicher Speicher/.test(await txt('#acct-card')) && /0 Routen gespeichert/.test(await txt('#acct-card')), await txt('#acct-card'));
    check('kein Anmeldeformular im Artefakt', (await page.locator('#acct-form, #acct-setup').count()) === 0);
    await page.screenshot({ path: path.join(OUT, '65-artefakt-konto.png') });

    await page.evaluate(() => {
      const d = window.AlpiNavApp.data, ap = id => d.airports.find(a => a.icao === id);
      const wp = a => ({ name: a.name, id: a.icao, kind: 'airport', lon: a.lon, lat: a.lat, elev_m: a.elev_ft / 3.28084 });
      window.AlpiPlan.set({ name: 'Artefakt-Probe', tas: 110, burn: 30, alt_ft: 9500, wps: [wp(ap('LSZB')), wp(ap('LSMM')), wp(ap('LSZS'))] });
      window.AlpiNavApp.setTab('plan');
    });
    await page.waitForFunction(() => { const c = window.AlpiPlan.calc(); return c.legs.length === 2 && c.legs.every(g => g.terrain !== null); }, null, { timeout: 60000 }).catch(() => {});
    const calc = await page.evaluate(() => { const c = window.AlpiPlan.calc(); return { nm: c.nm, tmax: c.terrainMax, legs: c.legs.length }; });
    check('Routenplaner rechnet mit dem mitgelieferten Gelände', calc.legs === 2 && calc.nm > 80 && calc.tmax > 2500 && calc.tmax < 4300, JSON.stringify(calc));
    await page.click('#plan-save');
    await page.waitForFunction(() => Object.keys(window.__claude.docs).length === 1, null, { timeout: 8000 }).catch(() => {});
    stored = await page.evaluate(() => window.__claude.docs);
    const keys = Object.keys(stored), doc = stored[keys[0]] || {};
    check('Route liegt im persönlichen Bereich des Speichers', keys.length === 1 && /^data\/users\/viewer-1\/r-[A-Za-z0-9_-]+$/.test(keys[0]) && doc.v === 1 && doc.name === 'Artefakt-Probe' && doc.route && doc.route.wps.length === 3 && !('cloud' in doc.route), JSON.stringify(stored).slice(0, 300));
    check('Rückmeldung nennt den Speicher des Artefakts', /persönlichen Speicher dieses Artefakts/.test(await txt('#plan-feedback')), await txt('#plan-feedback'));
    check('Gespeicherte Route als gesichert markiert', /Gesichert/.test(await txt('#plan-saved .saved-row')), await txt('#plan-saved .saved-row'));

    // Dateien: GPX, FPL und KML kommen im Artefakt als ZIP, die eigene Sicherung direkt
    await page.click('#plan-export [data-format="gpx"]');
    await page.waitForFunction(() => window.__claude.saved.length === 1, null, { timeout: 5000 }).catch(() => {});
    await page.click('#plan-export [data-format="json"]');
    await page.waitForFunction(() => window.__claude.saved.length === 2, null, { timeout: 5000 }).catch(() => {});
    const saved = await page.evaluate(() => window.__claude.saved);
    check('GPX als ZIP-Archiv über die Dateiablage des Artefakts', saved[0] && /\.gpx\.zip$/.test(saved[0].filename) && saved[0].head === '504b0304' && saved[0].size > 400, JSON.stringify(saved[0]));
    check('Sicherung direkt als JSON', saved[1] && /\.json$/.test(saved[1].filename) && saved[1].size > 200, JSON.stringify(saved[1]));
    check('Rückmeldung nennt die Datei', /\.json erstellt/.test(await txt('#plan-feedback')), await txt('#plan-feedback'));
    check('kein Link mit eigenem Schema im Artefakt (ForeFlight)', (await page.locator('#plan-foreflight').count()) === 0);

    // Flugmodus über dem mitgelieferten Gelände
    await page.click('#plan-fly');
    await page.waitForFunction(() => window.AlpiFly.running(), null, { timeout: 30000 });
    let fl = await page.evaluate(() => window.AlpiFly.state());
    check('Flugmodus startet im Artefakt auf der geplanten Route', fl.route === 'Artefakt-Probe' && fl.ap && fl.ground !== null && fl.ground > 400 && fl.ground < 700, JSON.stringify({ route: fl.route, ground: fl.ground }));
    for (let i = 0; i < 12; i++) { await page.evaluate(() => window.AlpiFly.advance(5)); await page.waitForTimeout(30); }
    fl = await page.evaluate(() => window.AlpiFly.state());
    check('Der Autopilot fliegt die Route ab', fl.km > 3 && fl.off < 0.3 && fl.ground !== null, JSON.stringify({ km: fl.km, off: fl.off, ground: fl.ground }));
    await page.click('#hud-pause');
    await settle(page, 20000);
    await page.screenshot({ path: path.join(OUT, '66-artefakt-flug.png') });
    await page.click('#hud-exit');
    await page.waitForFunction(() => !window.AlpiFly.running());

    // Löschen entfernt die Route auch aus dem Speicher
    await page.evaluate(() => window.AlpiNavApp.setTab('plan'));
    await settle(page, 20000);              // nach dem Flug fährt die Kamera zurück; erst wenn sie steht, klicken (das Löschen wartet nur 3.5 s auf den zweiten Klick)
    await page.click('#plan-saved .saved-row .icon-btn');
    await page.waitForFunction(() => /Löschen\?/.test((document.querySelector('#plan-saved .saved-row .icon-btn') || {}).textContent || ''), null, { timeout: 3000 }).catch(() => {});
    await page.click('#plan-saved .saved-row .icon-btn');
    await page.waitForFunction(() => Object.keys(window.__claude.docs).length === 0, null, { timeout: 8000 }).catch(() => {});
    check('Löschen entfernt die Route aus dem Speicher', await page.evaluate(() => Object.keys(window.__claude.docs).length === 0 && !document.querySelector('#plan-saved .saved-row')),
      await page.evaluate(() => ({ docs: Object.keys(window.__claude.docs), rows: Array.from(document.querySelectorAll('#plan-saved .saved-row')).map(r => r.innerText.replace(/\s+/g, ' ')), fb: document.getElementById('plan-feedback').textContent, tab: window.AlpiNavApp.state().settings.tab, panel: window.AlpiNavApp.state().settings.panel })));

    const csp = await page.evaluate(() => window.__csp || []);
    check('Speicher und Flug: nichts Fremdes angefragt', log.external.length === 0, log.external.slice(0, 5).join(' '));
    check('Speicher und Flug: keine Verstösse gegen die Inhaltsrichtlinie', csp.length === 0, csp.slice(0, 5).join(' | '));
    check('Speicher und Flug: keine Konsolenfehler', log.errors.length === 0, log.errors.slice(0, 5).join(' | '));
    await browser.close();
  }
  // Anderes Gerät derselben Person: die Route kommt aus dem Speicher
  {
    const { browser, page, log } = await open({ url: server.url, claude: { user: 'viewer-1', docs: stored || {} } });
    await settle(page);
    await page.evaluate(() => window.AlpiNavApp.setTab('plan'));
    await page.waitForFunction(() => document.querySelector('#plan-saved .saved-row'), null, { timeout: 15000 }).catch(() => {});
    const row = await page.evaluate(() => { const n = document.querySelector('#plan-saved .saved-row'); return n ? n.textContent : null; });
    check('Anderes Gerät: die Route kommt aus dem persönlichen Speicher', row !== null && /Artefakt-Probe/.test(row) && /Gesichert/.test(row), row);
    check('Anderes Gerät: keine Konsolenfehler', log.errors.length === 0, log.errors.slice(0, 5).join(' | '));
    await browser.close();
  }
  // Ohne Speicher (nicht angemeldet oder nicht freigegeben): die App läuft weiter, Routen bleiben im Browser
  {
    const { browser, page, log } = await open({ url: server.url, claude: { absent: ['db', 'user', 'downloads'] } });
    await settle(page);
    await page.evaluate(() => window.AlpiNavApp.setTab('konto'));
    await page.waitForFunction(() => /nur in diesem Browserfenster/.test(document.getElementById('acct-card').textContent), null, { timeout: 15000 }).catch(() => {});
    check('Ohne Speicher: Hinweis im Konto-Reiter', /nur in diesem Browserfenster/.test(await page.evaluate(() => document.getElementById('acct-card').textContent)));
    await page.evaluate(() => {
      const d = window.AlpiNavApp.data, ap = id => d.airports.find(a => a.icao === id);
      const wp = a => ({ name: a.name, id: a.icao, kind: 'airport', lon: a.lon, lat: a.lat, elev_m: a.elev_ft / 3.28084 });
      window.AlpiPlan.set({ name: 'Ohne Ablage', tas: 110, burn: 30, alt_ft: 6500, wps: [wp(ap('LSZB')), wp(ap('LSZG'))] });
      window.AlpiNavApp.setTab('plan');
    });
    await page.click('#plan-export [data-format="gpx"]');
    await page.waitForFunction(() => /nicht gespeichert/.test(document.getElementById('plan-feedback').textContent), null, { timeout: 5000 }).catch(() => {});
    check('Ohne Dateiablage: ehrliche Meldung statt eines stillen Fehlschlags', /konnte nicht gespeichert werden/.test(await page.evaluate(() => document.getElementById('plan-feedback').textContent)), await page.evaluate(() => document.getElementById('plan-feedback').textContent));
    await page.click('#plan-save');
    await page.waitForFunction(() => /gespeichert/.test(document.getElementById('plan-feedback').textContent) && document.querySelector('#plan-saved .saved-row'), null, { timeout: 5000 }).catch(() => {});
    check('Ohne Speicher: die Route bleibt im Browser', await page.evaluate(() => JSON.parse(localStorage.getItem('alpinav.routes') || '[]').length === 1 && !/Gesichert/.test(document.querySelector('#plan-saved .saved-row').textContent)));
    check('Ohne Speicher: keine Konsolenfehler', log.errors.length === 0, log.errors.slice(0, 5).join(' | '));
    await browser.close();
  }
  await server.close();
  console.log(fails.length ? `\n${fails.length} Prüfung(en) fehlgeschlagen` : '\nalle Prüfungen bestanden');
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
