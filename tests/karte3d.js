/* Lufträume und Wetter in 3D, eigene Position, Webcams, Kartenmenü und Kartenbild im Browser prüfen:
 *   node tests/karte3d.js [raum|zeiger|gps|menue|handy|kameras]
 * Alle Dienste sind durch feste Antworten ersetzt (siehe harness.js): die Lufträume des BAZL, die Liste der Webcams aus
 * OpenStreetMap und von MeteoSchweiz, das Wettermodell, der Standort des Geräts und ein GPS-Empfänger an einem seriellen
 * Anschluss. Die Geländehöhen kommen von den offenen AWS-Kacheln. */
'use strict';
const path = require('path');
const { open, settle, colorsAt } = require('./harness');
const OUT = path.join(__dirname, 'out');
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + '.png') });

/* NMEA-Satz mit Prüfsumme */
const nmea = body => { let s = 0; for (const ch of body) s ^= ch.charCodeAt(0); return '$' + body + '*' + s.toString(16).toUpperCase().padStart(2, '0'); };

(async () => {
  const only = process.argv[2] || '';
  const want = n => !only || only.split(',').includes(n);
  const fails = [];
  const check = (name, cond, extra) => { if (!cond) { fails.push(name); console.log('FEHLER  ' + name, extra === undefined ? '' : extra); } else console.log('ok      ' + name); };
  const ignore = t => /Failed to load resource|net::ERR_FAILED|ERR_BLOCKED_BY_CLIENT|registered handler|willReadFrequently|GPU stall/.test(t);
  const still = async page => { await settle(page); await page.waitForTimeout(700); await settle(page); };
  const jump = async (page, cam) => { await page.evaluate(c => window.AlpiNavApp.map.jumpTo(c), cam); await still(page); };
  const click = (page, sel) => page.evaluate(s => document.querySelector(s).click(), sel);          // auch für Schalter in einem Reiter, der gerade nicht offen ist
  const stored = (page, key) => page.evaluate(k => JSON.parse(localStorage.getItem('alpinav.' + k) || 'null'), key);
  const pop = page => page.evaluate(() => { const p = document.querySelector('.maplibregl-popup-content'); return p ? p.innerText.replace(/\s+/g, ' ').trim() : null; });
  const sum = c => c[0] + c[1] + c[2];
  const stacks = page => page.evaluate(() => { const m = window.AlpiNavApp.map, r = m.painter.renderToTexture; return [window.AlpiNavApp.drapeStacks(), r ? r._stacks.length : 0]; });          // Stapel der Ebenen am Boden: nach der App und nach MapLibre selbst
  const noErrors = (log, name) => { const errs = log.errors.filter(e => !ignore(e)), warn = log.warnings.filter(w => /AlpiNav|GL_INVALID|WebGL: INVALID/.test(w)); check(name, errs.length === 0 && warn.length === 0, errs.concat(warn).slice(0, 6)); };

  /* ================= Lufträume und Wetter in 3D ================= */
  if (want('raum')) {
    const { browser, page, log } = await open({ mapterhorn: 'aws' });
    await still(page);
    const A = () => page.evaluate(() => ({ st: window.AlpiAirspace3D.state(), list: window.AlpiAirspace3D.list(), mesh: window.AlpiMesh3D.stats(), r3: window.AlpiRoute3D.stats().groups.airspace,
      order: window.AlpiNavApp.map.getLayersOrder(), note: document.querySelector('#airspace3d-box p').textContent }));
    let a = await A();
    console.log('        Lufträume:', JSON.stringify(a.list.map(f => [f.cls, f.name, f.range, f.shown])));
    check('Lufträume in 3D sind beim Start an und geladen: 8 Lufträume des BAZL, 7 davon mit Untergrenze unter 10 000 ft', a.st.on && a.st.state === 'ready' && a.st.count === 8 && a.st.shown === 7 && a.st.max === 10000, a.st);
    check('Je Ebene des BAZL eine Abfrage mit Umriss', log.requests.airspace3d === 3, log.requests);
    const by = name => a.list.find(f => f.cls + ' ' + f.name === name);
    const bern = by('CTR Bern'), tma1 = by('TMA Bern Sektor 1'), zh4 = by('TMA Zurich Sektor 4'), zh14 = by('TMA Zurich Sektor 14'), fiz = by('FIZ Samedan');
    check('Kontrollzone Bern: vom Boden bis 5500 ft, Namen gut lesbar geschrieben', bern && bern.lo_m === null && Math.abs(bern.hi_m - 5500 / 3.28084) < 1 && bern.range === 'Boden – 5’500 ft' && bern.id === 'LSZB', bern);
    check('Nahkontrollbezirk Bern: 3500 ft bis Flugfläche 100', tma1 && Math.abs(tma1.lo_m - 3500 / 3.28084) < 1 && Math.abs(tma1.hi_m - 10000 / 3.28084) < 1 && tma1.range === '3’500 ft – FL100', tma1);
    check('Untergrenze über Grund: 1000 ft über dem Gelände in der Mitte des Luftraums', zh4 && zh4.lo_m > 305 + 330 && zh4.lo_m < 305 + 760 && zh4.range.indexOf('1’000 ft über Grund') === 0, zh4);
    check('Ein Luftraum mit Untergrenze über 10 000 ft bleibt vorerst weg, einer ohne Umriss wird übergangen', zh14 && !zh14.shown && !a.list.some(f => /Ohne Umriss/i.test(f.name)), zh14);
    check('Fluginformationszone Samedan dabei', fiz && fiz.shown && fiz.range === 'Boden – 13’000 ft', fiz);
    const g = a.mesh.groups.airspace;
    check('Die Körper sind gezeichnet: Flächen und Wände als Dreiecke, Kanten als Linien', a.mesh.attached && a.mesh.enabled && !a.mesh.error && g && g.tris > 1200 && a.r3 && a.r3.paths >= 10, { g, r3: a.r3, err: a.mesh.error });
    check('Der Umriss mit 480 Punkten ist ausgedünnt', g.verts < 2600, g.verts);
    const io = n => a.order.indexOf(n);
    check('Körper liegen über der Karte, unter den Bändern der Routen und unter den Beschriftungen', io('meshes-3d') > io('veil') && io('meshes-3d') < io('routes-3d') && io('routes-3d') < io('route-wps') && io('airspace-foot') > 0, a.order.filter(l => /mesh|routes-3d|route-wps$|airspace|veil$/.test(l)));
    check('Hinweis nennt Quelle und Stand, der Vorbehalt steht im Disclaimer', /^7 von 8 Lufträumen des BAZL, Stand \d+\.\d+\. Hinweise$/.test(a.note) && !/Massgebend/.test(a.note) &&
      (await page.evaluate(() => /Massgebend sind ICAO-Karte, VFR Manual und DABS/.test(document.getElementById('disc-luftraeume').textContent) && document.querySelector('#airspace3d-box p .hint-link').getAttribute('data-disc') === 'luftraeume')), a.note);
    const cache = await stored(page, 'airspace3d-data');
    check('Die Lufträume bleiben im Browser liegen, bis sie veraltet sind', cache && cache.feats.length === 8 && cache.at > Date.now() - 600000 && cache.feats[0].p[0][0].length <= 150, cache && [cache.feats.length, cache.feats[0].p[0][0].length]);

    // aus der Nähe: Beschriftung, Farbe, Auskunft
    await jump(page, { center: [7.5, 46.91], zoom: 9.6, pitch: 55, bearing: -20 });
    const labels = await page.evaluate(() => Array.from(document.querySelectorAll('.as-label:not([hidden])')).map(n => [n.querySelector('b').textContent, n.querySelector('span').textContent, n.className]));
    check('Aus der Nähe trägt der Körper seinen Namen und seine Grenzen', labels.some(l => l[0] === 'CTR Bern' && l[1] === 'Boden – 5’500 ft' && /ctr/.test(l[2])), labels);
    // drei Punkte auf dem Deckel der Kontrollzone, an denen kein Schild, keine Beschriftung und keine Markierung liegt (die decken das Bild ab)
    const spot = await page.evaluate(() => {
      const m = window.AlpiNavApp.map, R = window.AlpiRoute3D, layers = m.getStyle().layers.filter(l => l.type === 'symbol' || l.type === 'circle').map(l => l.id);
      const cand = [], k = Math.cos(46.914 * Math.PI / 180);
      [6, 4.5].forEach(km => { for (let deg = 15; deg < 360; deg += 30) cand.push([7.499 + Math.cos(deg * Math.PI / 180) * km / 111.32 / k, 46.914 + Math.sin(deg * Math.PI / 180) * km / 111.32]); });          // Ringe um den Flugplatz Bern-Belp
      return cand.map(c => [c[0], c[1], 1676]).filter(p => { const q = R.project(p[0], p[1], p[2]); return q && !m.queryRenderedFeatures([[q.x - 10, q.y - 10], [q.x + 10, q.y + 10]], { layers }).length; }).slice(0, 3);
    });
    check('Drei freie Punkte auf dem Deckel der Kontrollzone gefunden', spot.length === 3, spot);
    const withAs = await colorsAt(page, spot);
    await shot(page, 'a1-luftraum-bern');
    await click(page, '.as-label');
    await page.waitForTimeout(400);
    let p = await pop(page);
    check('Klick auf die Beschriftung: Auskunft mit Unter- und Obergrenze und Kennung', /^LUFTRAUM CTR CTR Bern/i.test(p) && /Untergrenze Boden/.test(p) && /Obergrenze 5’500 ft \(1’676 m\)/.test(p) && /Kennung LSZB/.test(p) && /BAZL über geo\.admin\.ch/.test(p), p);
    await page.evaluate(() => window.AlpiNavApp.closePopup());
    // ein Punkt auf der Oberkante der Kontrollzone, an dem weder eine Route noch eine Markierung liegt (die gingen beim Klick vor)
    const edge = await page.evaluate(() => {
      const m = window.AlpiNavApp.map, R = window.AlpiRoute3D, k = Math.cos(46.91 * Math.PI / 180), box = m.getContainer().getBoundingClientRect();
      const layers = ['airports', 'peaks', 'passes', 'places-major', 'places', 'route-shield-gafor', 'route-shield-pass', 'route-line-gafor', 'route-line-pass', 'webcams', 'webcams-badge'].filter(l => m.getLayer(l));
      for (let deg = 200; deg < 560; deg += 10) {
        const a = deg * Math.PI / 180, q = R.project(7.50 + Math.cos(a) * 9 / 111.32 / k, 46.91 + Math.sin(a) * 9 / 111.32, 1676);
        if (!q || q.x < 40 || q.y < 90 || q.x > box.width - 90 || q.y > box.height - 90) continue;
        if (m.queryRenderedFeatures([[q.x - 12, q.y - 12], [q.x + 12, q.y + 12]], { layers }).length || R.hit({ x: q.x, y: q.y }, { groups: ['sel', 'gafor'] })) continue;
        const h = window.AlpiAirspace3D.hitAt({ x: q.x, y: q.y });
        if (h) return { x: q.x + box.left, y: q.y + box.top, deg: deg % 360, hit: h.cls + ' ' + h.name };
      }
      return { hit: null };
    });
    check('Die Kante eines Körpers ist anklickbar', /^(CTR|TMA) Bern/.test(edge.hit || ''), edge);
    await page.mouse.click(edge.x, edge.y);
    await page.waitForTimeout(500);
    p = await pop(page);
    check('Klick auf die Kante öffnet die Auskunft zum Luftraum', /^LUFTRAUM (CTR|TMA)/i.test(p || ''), p);
    await page.evaluate(() => window.AlpiNavApp.closePopup());

    // Schalter
    await click(page, '#airspace3d-box button[data-max="99999"]');
    a = await A();
    check('«alle»: auch der hohe Luftraum erscheint', a.st.shown === 8 && a.st.max === 99999 && (await stored(page, 'airspace3d')).max === 99999, a.st);
    await click(page, '#airspace3d-box button[data-max="10000"]');
    await click(page, '#airspace3d-box input[data-cls="tma"]');
    a = await A();
    check('Nahkontrollbezirke ausgeblendet: es bleiben drei Kontrollzonen und die Fluginformationszone', a.st.shown === 4 && a.mesh.groups.airspace.tris < g.tris, [a.st.shown, a.mesh.groups.airspace.tris]);
    await click(page, '#airspace3d-box input[data-cls="tma"]');
    await click(page, '#as3d-on');
    await still(page);
    a = await A();
    const without = await colorsAt(page, spot);
    const tint = spot.map((s, i) => Math.abs(withAs[i][0] - without[i][0]) + Math.abs(withAs[i][1] - without[i][1]) + Math.abs(withAs[i][2] - without[i][2]));      // Deckel der Kontrollzone und die Platten des Nahkontrollbezirks darüber
    console.log('        Farbe auf dem Deckel mit und ohne Luftraum:', JSON.stringify(withAs.map(c => c.slice(0, 3))), JSON.stringify(without.map(c => c.slice(0, 3))));
    check('Der Körper färbt das Kartenbild sichtbar', tint.filter(t => t >= 60).length >= 2 && tint.every(t => t >= 15), tint);
    check('Schalter aus: keine Körper, keine Kanten, keine Beschriftung, und so gemerkt', !a.st.on && a.mesh.groups.airspace.tris === 0 && a.r3.paths === 0 && a.st.labels === 0 && (await stored(page, 'airspace3d')).on === false &&
      await page.evaluate(() => window.AlpiNavApp.map.getSource('airspace-foot').serialize().data.features.length === 0), a.st);
    await click(page, '#as3d-on');
    a = await A();
    check('Wieder an: die Körper kommen ohne neue Abfrage aus dem Speicher', a.st.on && a.st.shown === 7 && a.mesh.groups.airspace.tris === g.tris && log.requests.airspace3d === 3, [a.st, log.requests.airspace3d]);

    // ---------- nahe am Boden: nichts hängt dicht vor der Kamera ----------
    // Die Kontrollzone Zürich reicht vom Boden bis 4500 ft. Wer an den Flugplatz heranzoomt, sitzt mit der Kamera knapp über ihrem Deckel:
    // er stünde riesig vergrössert, verschoben und abgeschnitten quer im Bild. Darum verblasst er dort, samt Kanten und Beschriftung.
    await click(page, '#airspace3d-box input[data-cls="tma"]');          // nur die Kontrollzone: die Platte des Nahkontrollbezirks liegt tiefer und bleibt zu Recht sichtbar
    const diff = (x, y) => x.map((c, i) => Math.abs(c[0] - y[i][0]) + Math.abs(c[1] - y[i][1]) + Math.abs(c[2] - y[i][2]));
    // vier Punkte rund um den Flugplatz, an denen weder eine Markierung noch eine Schrift noch eine Linie oder ein Band liegt
    const freeSpots = kms => page.evaluate(kms => {
      const m = window.AlpiNavApp.map, R = window.AlpiRoute3D, k = Math.cos(47.458 * Math.PI / 180), box = m.getContainer().getBoundingClientRect(), out = [];
      const layers = m.getStyle().layers.filter(l => l.type !== 'raster' && l.type !== 'background' && l.type !== 'hillshade' && l.type !== 'color-relief' && l.type !== 'custom' && l.id !== 'veil').map(l => l.id);
      kms.forEach(km => { for (let deg = 10; deg < 370 && out.length < 4; deg += 40) {
        const c = [8.548 + Math.cos(deg * Math.PI / 180) * km / 111.32 / k, 47.458 + Math.sin(deg * Math.PI / 180) * km / 111.32], q = m.project(c);
        if (q.x < 520 || q.y < 100 || q.x > box.width - 110 || q.y > box.height - 110) continue;
        if (m.queryRenderedFeatures([[q.x - 12, q.y - 12], [q.x + 12, q.y + 12]], { layers }).length || R.hit({ x: q.x, y: q.y }, { tol: 16 })) continue;
        out.push(c);
      } });
      return out;
    }, kms);
    const onOff = async pts => { const on = await colorsAt(page, pts); await click(page, '#as3d-on'); await still(page); const off = await colorsAt(page, pts); await click(page, '#as3d-on'); await still(page); return diff(on, off); };
    const nearInfo = () => page.evaluate(() => { const R = window.AlpiRoute3D, r = R.stats(), lid = R.project(8.548, 47.458, 4500 / 3.28084);
      return { fade: r.fade.map(Math.round), lidW: Math.round(lid.w), front: lid.front, gafor: r.groups.gafor.opacity, labels: Array.from(document.querySelectorAll('.as-label:not([hidden]) b')).map(n => n.textContent) }; });
    await jump(page, { center: [8.548, 47.458], zoom: 13, pitch: 0, bearing: 0 });
    const farSpots = await freeSpots([1.6, 2.2, 1.1]), far = await nearInfo(), farTint = await onOff(farSpots);
    check('Von weiter oben: der Deckel der Kontrollzone Zürich färbt das Bild, die Bänder des Netzes sind da', farSpots.length === 4 && far.lidW > far.fade[1] && farTint.every(t => t >= 15) && far.gafor === 1 && far.labels.includes('CTR Zurich'), { far, farTint, farSpots });
    await jump(page, { center: [8.548, 47.458], zoom: 15.5, pitch: 0, bearing: 0 });
    const closeSpots = await freeSpots([0.2, 0.28, 0.14]), close = await nearInfo(), closeTint = await onOff(closeSpots);
    await shot(page, 'a1b-luftraum-nah');
    check('Nahe am Boden liegt der Deckel dicht vor der Kamera', closeSpots.length === 4 && close.front && close.lidW > 0 && close.lidW < close.fade[0], { close, closeSpots });
    check('Dort verblasst er ganz: das Bild ist dasselbe wie ohne Lufträume', closeTint.every(t => t <= 6), closeTint);
    check('Die Bänder des ganzen Netzes sind dort ausgeblendet, die Linien am Boden bleiben', close.gafor === 0 && await page.evaluate(() => { const m = window.AlpiNavApp.map; return m.getPaintProperty('route-line-gafor', 'line-opacity') === 1 && m.getLayoutProperty('route-line-gafor', 'visibility') !== 'none'; }), close);
    await jump(page, { center: [8.548, 47.458], zoom: 15.5, pitch: 55, bearing: 30 });
    const tilted = await onOff(await freeSpots([0.2, 0.28, 0.14]));
    check('Auch schräg von nahe färbt nichts mehr das Bild über dem Flugplatz', tilted.length === 4 && tilted.every(t => t <= 6), tilted);
    await jump(page, { center: [8.548, 47.458], zoom: 16.3, pitch: 0, bearing: 0 });
    const closer = await nearInfo();
    check('Noch näher hängt auch keine Beschriftung mehr vor der Kamera', !closer.labels.includes('CTR Zurich'), closer);
    await jump(page, { center: [8.548, 47.458], zoom: 13, pitch: 0, bearing: 0 });
    check('Wieder weiter oben sind die Bänder des Netzes zurück', (await nearInfo()).gafor === 1);
    await click(page, '#airspace3d-box input[data-cls="tma"]');

    // ---------- Wetter in 3D ----------
    const W3 = () => page.evaluate(() => ({ st: window.AlpiWx3D.state(), mesh: window.AlpiMesh3D.stats().groups, on: document.getElementById('wx3d-on').checked, ctl: !document.getElementById('wx3d-ctl').hidden,
      out: document.getElementById('wx3d-out').textContent, note: document.querySelector('#wx3d-box > p').textContent,
      ground: (() => { const m = window.AlpiNavApp.map; return m.getLayer('wx3d-ground') ? m.getLayoutProperty('wx3d-ground', 'visibility') || 'visible' : 'fehlt'; })() }));
    let w = await W3();
    const before = log.requests.openmeteo;
    check('Wetter in 3D ist beim Start aus und holt nichts', !w.st.on && !w.on && w.st.state === 'idle' && !w.ctl && w.ground === 'fehlt', w.st);
    await jump(page, { center: [8.6, 47.4], zoom: 8.6, pitch: 50, bearing: 0 });
    const cloudSpots = [[8.6, 47.4], [8.2, 47.45], [8.75, 47.3], [8.45, 47.55], [8.9, 47.42]];
    const clear = await colorsAt(page, cloudSpots);
    await page.evaluate(() => { window.AlpiNavApp.setTab('wetter'); window.AlpiMesh3D.animate(false); });
    await click(page, '#wx3d-on');
    await page.waitForFunction(() => window.AlpiWx3D.state().state === 'ready', null, { timeout: 30000 }).catch(() => {});
    await still(page);
    w = await W3();
    check('Eingeschaltet: Modelldaten für 252 Rasterpunkte in drei Abfragen, sieben Stunden', w.st.on && w.st.state === 'ready' && w.st.hours === 7 && log.requests.openmeteo - before === 3, [w.st, log.requests.openmeteo - before]);
    check('Auch mit Lufträumen, Wolken und dem Bild am Boden: alle Ebenen am Boden in einem Stapel', (await stacks(page)).join() === '1,1', await stacks(page));
    check('Wolken, Niederschlag und das Bild am Boden sind gebaut', w.st.meshes.clouds >= 6 && w.st.meshes.rain >= 1 && w.st.meshes.ground && w.mesh.clouds.tris > 1500 && w.mesh.rain.tris > 300 && w.ground === 'visible', [w.st.meshes, w.mesh.clouds, w.mesh.rain, w.ground]);
    const smp = await page.evaluate(() => ({ zh: window.AlpiWx3D.sample(8.55, 47.45), be: window.AlpiWx3D.sample(7.45, 46.95), ti: window.AlpiWx3D.sample(8.95, 46.1) }));
    console.log('        Modellwerte:', JSON.stringify(smp, (k, v) => typeof v === 'number' ? +v.toFixed(2) : v));
    check('Im Norden eine tiefe Decke auf rund 950 m mit Regen, über den Voralpen mittelhohe Wolken, im Süden nur hohe', Math.abs(smp.zh.low - 0.9) < 0.02 && Math.abs(smp.zh.lowAlt - 950) < 80 && smp.zh.rain > 2 &&
      Math.abs(smp.be.mid - 0.7) < 0.02 && smp.be.rain === 0 && smp.ti.low < 0.1 && smp.ti.high > 0.5, smp);
    check('Zeit und Stand stehen dabei, Modell und Vorbehalt im Disclaimer', /^jetzt, \d\d:00 Uhr$/.test(w.out) && w.ctl && /^Stand \d\d:\d\d Uhr\..* Hinweise$/.test(w.note) && !/ICON-CH1|Massgebend/.test(w.note) &&
      (await page.evaluate(() => { const t = document.getElementById('disc-wetter3d').textContent; return /ICON-CH1 von MeteoSchweiz über Open-Meteo/.test(t) && /kein Messwert/.test(t); })), [w.out, w.note]);
    const cloudy = await colorsAt(page, cloudSpots);
    const brighter = cloudSpots.map((s, i) => sum(cloudy[i]) - sum(clear[i]));
    console.log('        Helligkeit über dem Mittelland mit Wolken gegenüber ohne:', JSON.stringify(brighter));
    check('Die Wolkendecke ist im Kartenbild zu sehen: helle Kuppen, dazwischen ihr Schatten auf dem Gelände', brighter.filter(d => d > 45).length >= 2 && brighter.some(d => d < -20) && brighter.filter(d => Math.abs(d) > 25).length >= 3, brighter);
    await shot(page, 'a2-wetter3d-nord');
    await jump(page, { center: [8.9, 47.3], zoom: 9.3, pitch: 72, bearing: 35 });
    await shot(page, 'a3-wetter3d-schraeg');
    await page.evaluate(() => { const r = document.getElementById('wx3d-t'); r.value = '4'; r.dispatchEvent(new Event('input', { bubbles: true })); });
    w = await W3();
    check('Zeitschieber: in vier Stunden ist es trocken, die Wolken bleiben', w.st.hour === 4 && /^\+4 h, \d\d:00 Uhr$/.test(w.out) && w.st.meshes.rain === 0 && w.mesh.rain.tris === 0 && w.st.meshes.clouds >= 6, [w.st, w.out]);
    await click(page, '#wx3d-clouds');
    w = await W3();
    check('Wolken einzeln abschaltbar', w.st.meshes.clouds === 0 && w.mesh.clouds.tris === 0 && (await stored(page, 'wx3d')).clouds === false, w.st.meshes);
    await click(page, '#wx3d-clouds');
    await click(page, '#wx3d-on');
    w = await W3();
    check('Schalter aus: Wolken, Niederschlag und Bodenbild sind weg', !w.st.on && w.mesh.clouds.tris === 0 && w.mesh.rain.tris === 0 && w.ground === 'none' && (await stored(page, 'wx3d')).on === false, [w.st, w.ground]);
    noErrors(log, 'Lufträume und Wetter in 3D: keine Fehler in der Konsole, keine Warnung der Grafik');
    await browser.close();

    // Dienste fallen aus
    {
      const { browser, page, log } = await open({ mapterhorn: 'aws', airspace3d: false, model: false, webcams: false, store: { wx3d: { on: true } } });
      await still(page);
      await page.waitForFunction(() => window.AlpiWx3D.state().state !== 'loading' && window.AlpiWebcams.state().state !== 'loading' && window.AlpiAirspace3D.state().state !== 'loading', null, { timeout: 60000 }).catch(() => {});
      const s = await page.evaluate(() => ({ as: window.AlpiAirspace3D.state(), asNote: document.querySelector('#airspace3d-box p').textContent, asCls: document.querySelector('#airspace3d-box p').className,
        wx: window.AlpiWx3D.state(), wxNote: document.querySelector('#wx3d-box > p').textContent, cam: window.AlpiWebcams.state(), camNote: document.querySelector('#webcams-box p').textContent,
        mesh: window.AlpiMesh3D.stats(), cams: window.AlpiNavApp.map.getSource('webcams') ? window.AlpiNavApp.map.getSource('webcams').serialize().data.features.length : 0, splash: document.getElementById('splash').hidden }));
      check('Lufträume nicht abrufbar: die Karte läuft, der Hinweis sagt es', s.splash && s.as.state === 'error' && /Lufträume sind im Moment nicht abrufbar/.test(s.asNote) && /bad/.test(s.asCls) && !s.mesh.error, [s.as, s.asNote]);
      check('Wettermodell nicht abrufbar: Wetter in 3D meldet es und zeigt nichts', s.wx.on && s.wx.state === 'error' && /Modelldaten für das Wetter in 3D sind im Moment nicht abrufbar/.test(s.wxNote) && s.wx.meshes.clouds === 0, [s.wx, s.wxNote]);
      check('Webcam-Dienste nicht erreichbar: alle drei versucht, Hinweis statt Symbolen', s.cam.state === 'error' && s.cams === 0 && /Liste der Webcams ist im Moment nicht abrufbar/.test(s.camNote) && log.requests.overpass === 1 && log.requests['overpass-2'] === 2, [s.cam, log.requests]);
      noErrors(log, 'Ausfall der Dienste: keine Fehler ausser den abgewiesenen Abfragen');
      await browser.close();
    }
    // ohne 3D-Gelände
    {
      const { browser, page, log } = await open({ aws: false });
      await still(page);
      const s = await page.evaluate(() => ({ dem: window.AlpiNavApp.dem(), as: window.AlpiAirspace3D.state(), note: document.querySelector('#airspace3d-box p').textContent, wxNote: document.querySelector('#wx3d-box > p').textContent,
        mesh: window.AlpiMesh3D.stats().groups, splash: document.getElementById('splash').hidden }));
      check('Ohne 3D-Gelände: keine Körper, der Hinweis erklärt es', s.splash && !s.dem && /Ohne 3D-Gelände werden die Lufträume nicht als Körper gezeigt/.test(s.note) && /Ohne 3D-Gelände/.test(s.wxNote) && (!s.mesh.airspace || s.mesh.airspace.tris === 0), s);
      noErrors(log, 'Ohne 3D-Gelände: keine Fehler in der Konsole');
      await browser.close();
    }
  }

  /* ================= Eigene Position ================= */
  /* ================= Zeiger über der Karte: wenige Abfragen der Grafikkarte ================= */
  if (want('zeiger')) {
    // Mit Gelände liest die Karte den Ort unter einem Bildpunkt aus einem Hilfsbild, und jede Abfrage wartet auf die Grafikkarte. Früher
    // waren das rund fünfzig je Mausbewegung: die Karte stockte, sobald sich der Zeiger über ihr bewegte.
    const { browser, page, log } = await open({ mapterhorn: 'aws' });
    await still(page);
    await jump(page, { center: [7.62, 46.74], zoom: 10.2, pitch: 45, bearing: 15 });
    const P = () => page.evaluate(() => Object.assign({}, window.AlpiNavApp.pickStats()));
    const box = await page.evaluate(() => { const r = document.getElementById('map').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
    const cx = box.x + box.w * 0.66, cy = box.y + box.h * 0.5;
    check('Das Gelände hat das Gedächtnis für Orte unter Bildpunkten', await page.evaluate(() => { const m = window.AlpiNavApp.map; return !!(m.terrain && m.terrain.__alpiPick && m.painter.__alpiGen); }));
    // dieselben Antworten wie ohne Gedächtnis: zweimal fragen, dann das Hilfsbild als veraltet melden und nochmals fragen
    const same = await page.evaluate(() => {
      const m = window.AlpiNavApp.map, pts = [[900, 300], [1000, 450], [820, 620], [1250, 380], [700, 500]], S = window.AlpiNavApp.pickStats();
      const ask = () => pts.map(p => { const l = m.unproject(p); return [l.lng, l.lat]; });
      const r0 = S.read, a = ask(), r1 = S.read, b = ask(), r2 = S.read;
      m.painter.terrainFacilitator.depthDirty = true;
      const c = ask(), r3 = S.read;
      const d = (x, y) => Math.max(...x.map((v, i) => Math.max(Math.abs(v[0] - y[i][0]), Math.abs(v[1] - y[i][1]))));
      return { first: r1 - r0, second: r2 - r1, third: r3 - r2, ab: d(a, b), ac: d(a, c), land: a.every(v => v[0] > 5.9 && v[0] < 10.5 && v[1] > 45.8 && v[1] < 47.9) };
    });
    check('Zweimal derselbe Bildpunkt: beim zweiten Mal aus dem Gedächtnis, mit derselben Antwort', same.first === 5 && same.second === 0 && same.ab === 0 && same.land, same);
    check('Als veraltet gemeldet: es wird neu gelesen, und der Ort ist derselbe', same.third === 5 && same.ac < 1e-9, same);
    // nach einem Sprung der Kamera gilt das alte Gedächtnis nicht mehr: der Bildpunkt der Kartenmitte liegt wieder auf der Kartenmitte
    const moved = await page.evaluate(async () => {
      const m = window.AlpiNavApp.map, mid = () => { const c = m.project(m.getCenter()), l = m.unproject(c), g = m.getCenter(); return Math.max(Math.abs(l.lng - g.lng), Math.abs(l.lat - g.lat)); };
      const a = mid(); m.jumpTo({ center: [7.9, 46.6], zoom: 11 }); const b = mid(); m.jumpTo({ center: [7.62, 46.74], zoom: 10.2 }); const c = mid();
      return { a, b, c };
    });
    check('Nach einem Sprung der Kamera stimmt der Ort unter einem Bildpunkt sofort wieder', moved.a < 2e-3 && moved.b < 2e-3 && moved.c < 2e-3, moved);
    await still(page);
    // Zeiger bewegen: wenige Abfragen, und die Suche nach Anklickbarem läuft nur ab und zu
    let p0 = await P();
    const t0 = Date.now();
    for (let i = 0; i < 40; i++) { await page.mouse.move(cx + Math.cos(i / 6) * 200, cy + Math.sin(i / 5) * 150); await page.waitForTimeout(25); }
    await page.waitForTimeout(250);
    const ms = Date.now() - t0;
    let p1 = await P();
    const hover = { read: p1.read - p0.read, memo: p1.memo - p0.memo, tests: p1.tests - p0.tests, ms };
    console.log('        40 Mausbewegungen in', ms, 'ms:', JSON.stringify(hover));
    check('40 Mausbewegungen: höchstens fünf Abfragen der Grafikkarte je Bewegung statt rund fünfzig', hover.read > 0 && hover.read <= 200 && hover.memo > hover.read, hover);
    check('Die Suche unter dem Zeiger läuft höchstens alle 90 ms', hover.tests >= 2 && hover.tests <= Math.ceil(ms / 90) + 2, hover);
    check('Ort und Höhe unter dem Zeiger folgen weiter', /°|\d{3}/.test(await page.evaluate(() => document.getElementById('ro-pos').textContent)) && /Gelände ca\./.test(await page.evaluate(() => document.getElementById('ro-elev').textContent)));
    // über einer Markierung wird der Zeiger zur Hand, daneben wieder zum Pfeil
    const mark = await page.evaluate(() => { const m = window.AlpiNavApp.map, b = m.getContainer().getBoundingClientRect();
      // nur Markierungen, die an ihrem errechneten Bildpunkt wirklich liegen (was hinter der Kamera liegt, rechnet sich sonst ins Bild)
      const f = m.queryRenderedFeatures({ layers: ['airports'] }).map(f => m.project(f.geometry.coordinates)).filter(q => q.x > 520 && q.y > 100 && q.x < b.width - 100 && q.y < b.height - 100 &&
        m.queryRenderedFeatures([[q.x - 3, q.y - 3], [q.x + 3, q.y + 3]], { layers: ['airports'] }).length && document.elementFromPoint(q.x + b.left, q.y + b.top) === m.getCanvas())[0];          // und über denen keine Beschriftung eines Luftraums steht
      return f ? { x: f.x + b.left, y: f.y + b.top } : null; });
    check('Ein Flugplatz liegt im Bild', !!mark, mark);
    if (mark) {
      await page.mouse.move(mark.x - 30, mark.y - 30); await page.mouse.move(mark.x, mark.y, { steps: 3 });
      await page.waitForFunction(() => window.AlpiNavApp.map.getCanvas().style.cursor === 'pointer', null, { timeout: 3000 }).catch(() => {});
      check('Über einem Flugplatz wird der Zeiger zur Hand', await page.evaluate(() => window.AlpiNavApp.map.getCanvas().style.cursor) === 'pointer');
      await page.mouse.move(cx + 3, cy + 211, { steps: 3 });
      await page.waitForFunction(() => window.AlpiNavApp.map.getCanvas().style.cursor === '', null, { timeout: 3000 }).catch(() => {});
    }
    // beim Schieben sucht niemand unter dem Zeiger
    await page.mouse.move(cx, cy); await page.waitForTimeout(400);
    p0 = await P();
    await page.mouse.down();
    const pd = await P();
    for (let i = 1; i <= 12; i++) { await page.mouse.move(cx - i * 12, cy + i * 5); await page.waitForTimeout(25); }
    p1 = await P();
    await page.mouse.up();
    check('Solange die Maustaste gedrückt ist, läuft keine Suche unter dem Zeiger', p1.tests === p0.tests, [p0.tests, p1.tests]);
    // Früher lasen die beiden Massstabsbalken bei jedem Bild einer Bewegung die Grafikkarte aus (zwei Abfragen je Bild). Jetzt rechnen sie.
    console.log('        Schieben mit 12 Bewegungen:', JSON.stringify({ read: p1.read - pd.read, flat: p1.flat - pd.flat }));
    check('Beim Schieben wird die Grafikkarte nicht mehr bei jedem Bild ausgelesen: die Massstabsbalken rechnen', p1.read - pd.read <= 2 && p1.flat - pd.flat >= 4, [pd, p1]);
    await still(page);
    // eine Fahrt der Kamera (Drehen, Zoomen): ebenfalls ohne Abfragen. Der Zeiger liegt dabei neben der Karte.
    await page.mouse.move(box.x + 30, box.y + box.h - 10); await page.waitForTimeout(300);
    const ride = await page.evaluate(() => new Promise(res => { const m = window.AlpiNavApp.map, S = window.AlpiNavApp.pickStats(), a = Object.assign({}, S); let n = 0; const count = () => n++;
      m.on('move', count); m.once('moveend', () => { m.off('move', count); res({ read: S.read - a.read, flat: S.flat - a.flat, moves: n }); });
      m.easeTo({ bearing: m.getBearing() + 25, zoom: m.getZoom() + 0.3, duration: 900 }); }));
    check('Eine Fahrt der Kamera liest die Grafikkarte nicht aus', ride.moves >= 2 && ride.read === 0 && ride.flat >= ride.moves, ride);
    await still(page);
    const mark2 = await page.evaluate(() => { const m = window.AlpiNavApp.map, b = m.getContainer().getBoundingClientRect();          // die Karte ist verschoben: die Markierung neu suchen
      const f = m.queryRenderedFeatures({ layers: ['airports'] }).map(f => m.project(f.geometry.coordinates)).filter(q => q.x > 520 && q.y > 100 && q.x < b.width - 100 && q.y < b.height - 100 &&
        m.queryRenderedFeatures([[q.x - 3, q.y - 3], [q.x + 3, q.y + 3]], { layers: ['airports'] }).length && document.elementFromPoint(q.x + b.left, q.y + b.top) === m.getCanvas())[0];
      return f ? { x: f.x + b.left, y: f.y + b.top } : null; });
    if (mark2) await page.mouse.click(mark2.x, mark2.y);
    await page.waitForTimeout(500);
    const popText = await pop(page);
    check('Ein Klick auf die Markierung öffnet weiter das Fenster des Flugplatzes', !!mark2 && /Flugplatz|Flugfeld|Landesflughafen|Militär/i.test(popText || ''), popText);
    // der Massstab stimmt weiter: Länge des Balkens gegen Meter je Bildpunkt aus Zoom und Breite, senkrecht von oben
    await page.keyboard.press('Escape');
    await jump(page, { center: [8.2, 46.9], zoom: 9, pitch: 0, bearing: 0 });
    const sc = await page.evaluate(() => { const m = window.AlpiNavApp.map, e = document.querySelector('.scale-km'), t = e.textContent.replace(/\u00a0/g, ' ').trim(), w = parseFloat(e.style.width);
      const mpp = 40075016.686 * Math.cos(m.getCenter().lat * Math.PI / 180) / (512 * Math.pow(2, m.getZoom()));
      return { t, w, mpp, shown: parseFloat(t) * (/km/.test(t) ? 1000 : 1) / w }; });
    check('Der Massstabsbalken stimmt mit Zoom und Breite überein', sc.w > 20 && Math.abs(sc.shown / sc.mpp - 1) < 0.03, sc);
    noErrors(log, 'Zeiger: keine Fehler in der Konsole');
    await browser.close();
  }

  if (want('gps')) {
    const { browser, context, page, log } = await open({ mapterhorn: 'aws', geo: { latitude: 46.95, longitude: 7.45, accuracy: 25 } });
    await still(page);
    const G = () => page.evaluate(() => { const g = window.AlpiGps.state(), plane = document.querySelector('.gps-plane'), edge = document.querySelector('.gps-edge'), ro = document.getElementById('ro-gps'), btn = document.querySelector('.gps-btn'), m = window.AlpiNavApp.map;
      return { g, chip: document.getElementById('ro-gps-text').textContent, chipCls: ro.className, chipHidden: ro.hidden, plane: { hidden: plane.hidden, cls: plane.className, tf: plane.style.transform }, edge: { hidden: edge.hidden, text: edge.textContent },
        btn: { cls: btn.className, pressed: btn.getAttribute('aria-pressed'), w: btn.getBoundingClientRect().width }, box: document.getElementById('gps-state').textContent,
        feats: m.getSource('gps').serialize().data.features.map(f => f.properties.kind + (f.properties.air ? '+' : '')), r3: window.AlpiRoute3D.peek('gps').map(p => p.id),
        cam: [+m.getCenter().lng.toFixed(3), +m.getCenter().lat.toFixed(3), +m.getZoom().toFixed(1), Math.round(m.getBearing())] }; });
    let s = await G();
    check('Die eigene Position erscheint ohne Zutun: Standort des Geräts, Anzeige in der Fusszeile', s.g.on && s.g.source === 'device' && s.g.status === 'fix' && s.g.fix.lon === 7.45 && s.g.fix.lat === 46.95 && !s.chipHidden && /g-fix/.test(s.chipCls) && s.chip === 'GPS ±25 m', [s.g, s.chip, s.chipCls]);
    check('Der Kreis der Genauigkeit liegt bei den Ebenen am Boden, der Punkt darüber: ein Stapel', (await stacks(page)).join() === '1,1' &&
      await page.evaluate(() => { const o = window.AlpiNavApp.map.getLayersOrder(); return o.indexOf('gps-acc') < o.indexOf('plan-casing') && o.indexOf('plan-line') < o.indexOf('gps-dot') && o.indexOf('gps-dot') < o.indexOf('route-wps'); }), await stacks(page));
    check('Im Stand ein Punkt mit Kreis für die Genauigkeit', !s.plane.hidden && /still/.test(s.plane.cls) && s.feats.join() === 'acc,dot', [s.plane, s.feats]);
    check('Der Knopf am Kartenrand ist ein gewöhnlicher Knopf', s.btn.w > 28 && s.btn.w <= 44 && /g-fix/.test(s.btn.cls) && s.btn.pressed === 'false', s.btn);
    await page.waitForTimeout(1300);
    await context.setGeolocation({ latitude: 46.95, longitude: 7.454, accuracy: 20 });
    await page.waitForFunction(() => window.AlpiGps.state().fix.lon === 7.454, null, { timeout: 8000 }).catch(() => {});
    s = await G();
    check('Aus zwei Positionen werden Geschwindigkeit und Kurs: nach Osten', s.g.fix.spd_ms > 5 && Math.abs(s.g.fix.trk_deg - 90) < 1 && /^\d+ kt · 090°$/.test(s.chip) && !/still/.test(s.plane.cls) && /rotate\(90(\.0)?deg\)/.test(s.plane.tf), [s.g.fix, s.chip, s.plane]);
    // in der Luft: Höhe vom Empfänger, Lot zum Boden und Spur
    await page.evaluate(() => window.AlpiGps.take({ lon: 7.50, lat: 46.93, alt_m: 1900, acc_m: 8, spd_ms: 52, trk_deg: 70, sats: 11, msl: true }, 'device'));
    s = await G();
    check('In der Luft: Höhe, Geschwindigkeit und Kurs über Grund in der Fusszeile', s.chip === '1’900 m · 101 kt · 070°' && /auf rund 8 m genau, 11 Satelliten/.test(s.box), [s.chip, s.box]);
    check('Das Flugzeug steht auf seiner Höhe über der Karte, mit Lot zum Boden und Spur', s.r3.indexOf('gps-post') >= 0 && s.r3.indexOf('gps-trail') >= 0 && s.feats.join() === 'dot+' && s.g.trail >= 3, [s.r3, s.feats, s.g.trail]);
    const liftAt = () => page.evaluate(() => { const R = window.AlpiRoute3D, m = window.AlpiNavApp.map, a = R.project(7.5, 46.93, 1900), g = m.project([7.5, 46.93]), n = document.querySelector('.gps-plane').style.transform.match(/translate\(([\d.]+)px, ([\d.]+)px\)/); return { air: [a.x, a.y], ground: [g.x, g.y], node: n ? [+n[1], +n[2]] : null }; });
    // Beim Start zeigt die Karte die Schweiz von oben: da sitzt die Marke auf dem Punkt am Boden. In der Schrägansicht steht sie darüber.
    let lift = await liftAt();
    check('Von oben gesehen sitzt die Marke auf dem Punkt am Boden', lift.node && Math.abs(lift.node[0] - lift.ground[0]) < 1.5 && Math.abs(lift.node[1] - lift.ground[1]) < 1.5, lift);
    await jump(page, { center: [7.5, 46.93], zoom: 10, pitch: 55, bearing: 0 });
    lift = await liftAt();
    check('Die Marke sitzt am Ort in der Luft, über dem Punkt am Boden', lift.node && Math.abs(lift.node[0] - lift.air[0]) < 1.5 && Math.abs(lift.node[1] - lift.air[1]) < 1.5 && lift.ground[1] - lift.air[1] > 10, lift);
    await click(page, '#unit-seg button[data-unit="ft"]');
    s = await G();
    check('Einheit Fuss gilt auch für die Position', s.chip === '6’230 ft · 101 kt · 070°', s.chip);
    await click(page, '#unit-seg button[data-unit="m"]');
    // Karte folgt
    await page.click('.gps-btn');
    await page.waitForFunction(() => { const m = window.AlpiNavApp.map; return !m.isMoving() && Math.abs(m.getCenter().lng - 7.5) < 0.004; }, null, { timeout: 15000 }).catch(() => {});
    s = await G();
    check('Knopf: die Karte setzt sich auf die Position und folgt ihr', s.g.follow === 'center' && Math.abs(s.cam[0] - 7.5) < 0.004 && Math.abs(s.cam[1] - 46.93) < 0.004 && s.cam[2] >= 11 && s.btn.pressed === 'true' && /follow/.test(s.chipCls), [s.g.follow, s.cam, s.btn]);
    await page.click('.gps-btn');
    await page.waitForFunction(() => { const m = window.AlpiNavApp.map; return !m.isMoving() && Math.abs(m.getBearing() - 70) < 1; }, null, { timeout: 15000 }).catch(() => {});
    s = await G();
    check('Nochmals: die Karte dreht in Flugrichtung', s.g.follow === 'track' && s.cam[3] === 70 && /track/.test(s.btn.cls), [s.g.follow, s.cam, s.btn]);
    await still(page);
    await shot(page, 'a4-gps-folgt');
    await page.evaluate(() => window.AlpiGps.take({ lon: 7.52, lat: 46.936, alt_m: 1950, acc_m: 8, spd_ms: 52, trk_deg: 70, sats: 11, msl: true }, 'device'));
    await page.waitForFunction(() => { const m = window.AlpiNavApp.map; return !m.isMoving() && Math.abs(m.getCenter().lng - 7.52) < 0.003; }, null, { timeout: 15000 }).catch(() => {});
    s = await G();
    check('Mit der nächsten Meldung läuft die Karte mit', Math.abs(s.cam[0] - 7.52) < 0.003 && Math.abs(s.cam[1] - 46.936) < 0.003, s.cam);
    // von Hand verschieben löst die Karte von der Position
    const box = await page.evaluate(() => { const r = window.AlpiNavApp.map.getContainer().getBoundingClientRect(); return [r.left + r.width * 0.62, r.top + r.height * 0.5]; });
    // Die rechte Taste dreht und neigt die Karte: dabei bleibt sie an der Position
    await page.mouse.move(box[0], box[1]); await page.mouse.down({ button: 'right' }); await page.mouse.move(box[0] - 90, box[1] + 30, { steps: 6 }); await page.mouse.up({ button: 'right' });
    await page.waitForTimeout(400);
    s = await G();
    check('Wer die Karte mit der rechten Taste dreht, behält die Position in der Mitte', s.g.follow !== 'off' && Math.abs(s.cam[0] - 7.52) < 0.004 && Math.abs(s.cam[1] - 46.936) < 0.004, [s.g.follow, s.cam]);
    // Die linke Taste verschiebt
    await page.mouse.move(box[0], box[1]); await page.mouse.down(); await page.mouse.move(box[0] - 120, box[1] + 60, { steps: 6 }); await page.mouse.up();
    await page.waitForTimeout(400);
    s = await G();
    check('Wer die Karte von Hand verschiebt (linke Taste), löst sie von der Position', s.g.follow === 'off' && s.btn.pressed === 'false', s.g.follow);
    // ausserhalb des Ausschnitts: Pfeil am Rand
    await jump(page, { center: [8.55, 47.42], zoom: 9.3, pitch: 55, bearing: 0 });
    s = await G();
    check('Liegt die Position ausserhalb des Bildes, zeigt ein Pfeil am Rand Richtung und Entfernung', s.plane.hidden && !s.edge.hidden && /^5\d NM$/.test(s.edge.text), [s.plane, s.edge]);
    await shot(page, 'a5-gps-pfeil');
    await page.click('.gps-edge');
    await page.waitForFunction(() => { const m = window.AlpiNavApp.map; return !m.isMoving() && Math.abs(m.getCenter().lng - 7.52) < 0.004; }, null, { timeout: 20000 }).catch(() => {});
    s = await G();
    check('Ein Klick auf den Pfeil holt die Karte zur Position', s.g.follow === 'center' && Math.abs(s.cam[0] - 7.52) < 0.004 && s.edge.hidden && !s.plane.hidden, [s.g.follow, s.cam, s.edge]);
    // Spur und Schalter
    await click(page, '#gps-trail');
    s = await G();
    check('Spur abschaltbar', s.r3.indexOf('gps-trail') < 0 && s.g.trail === 0 && (await stored(page, 'gps')).trail === false, [s.r3, s.g.trail]);
    await click(page, '#gps-on');
    s = await G();
    check('Ausgeschaltet: keine Marke, kein Lot, Anzeige «GPS aus», so gemerkt', !s.g.on && s.g.status === 'off' && s.plane.hidden && s.edge.hidden && s.feats.length === 0 && s.r3.length === 0 && s.chip === 'GPS aus' && /g-off/.test(s.chipCls) && (await stored(page, 'gps')).on === false, [s.g, s.chip]);
    await click(page, '#ro-gps');
    await page.waitForFunction(() => window.AlpiGps.state().status === 'fix', null, { timeout: 8000 }).catch(() => {});
    s = await G();
    check('Ein Klick auf die Anzeige schaltet die Position wieder ein', s.g.on && s.g.status === 'fix' && !s.plane.hidden, [s.g.status, s.plane]);
    noErrors(log, 'Eigene Position: keine Fehler in der Konsole');
    await browser.close();

    // GPS-Empfänger mit NMEA über einen seriellen Anschluss, 4800 Baud
    {
      const lines = [nmea('GPGGA,120000,4656.0000,N,00727.0000,E,1,09,0.9,545.4,M,48.0,M,,'), nmea('GPRMC,120000,A,4656.0000,N,00727.0000,E,098.0,084.0,061226,,,A'), nmea('GPGSA,A,3,04,05,09,12,,,,,,,,,1.6,0.9,1.3')];
      const { browser, page, log } = await open({ mapterhorn: 'aws', serial: { baud: 4800, lines }, store: { gps: { on: true, source: 'serial' } } });
      // GGA bringt Ort und Höhe, der RMC-Satz gleich danach Geschwindigkeit und Kurs: auf beide warten
      await page.waitForFunction(() => { const g = window.AlpiGps.state(); return g.status === 'fix' && g.fix && g.fix.spd_ms !== null && g.fix.spd_ms !== undefined; }, null, { timeout: 20000 }).catch(() => {});
      const s = await page.evaluate(() => ({ g: window.AlpiGps.state(), chip: document.getElementById('ro-gps-text').textContent, box: document.getElementById('gps-state').textContent, ser: window.__serial,
        seg: Array.from(document.querySelectorAll('#gps-box .seg button')).map(b => b.getAttribute('data-src') + ':' + b.getAttribute('aria-pressed')), pick: !document.getElementById('gps-pick').hidden, title: document.getElementById('ro-gps').title }));
      check('Empfänger am seriellen Anschluss: die Geschwindigkeit des Anschlusses wird selber gefunden', s.g.status === 'fix' && s.g.baud === 4800 && s.ser.opens[0] === 9600 && s.ser.opens[1] === 4800 && s.ser.requested === 0, [s.g.status, s.g.baud, s.ser]);
      check('Position, Höhe über Meer, Geschwindigkeit und Kurs aus den NMEA-Sätzen', s.g.fix.source === 'serial' && Math.abs(s.g.fix.lat - 46.9333) < 0.0002 && Math.abs(s.g.fix.lon - 7.45) < 0.0002 && s.g.fix.alt_m === 545.4 && s.g.fix.sats === 9 && s.chip === '545 m · 98 kt · 084°', [s.g.fix, s.chip]);
      check('Die Einstellungen nennen Quelle, Satelliten und Baudrate', s.seg.join() === 'device:false,serial:true' && s.pick && /9 Satelliten \(Empfänger mit 4800 Baud\)/.test(s.box) && /vom GPS-Empfänger/.test(s.title), [s.seg, s.box, s.title]);
      await click(page, '#gps-box .seg button[data-src="device"]');
      await page.waitForFunction(() => window.__serial.closed >= 2, null, { timeout: 8000 }).catch(() => {});
      const t = await page.evaluate(() => ({ g: window.AlpiGps.state(), closed: window.__serial.closed, chip: document.getElementById('ro-gps-text').textContent }));
      check('Wechsel auf «Gerät»: der Anschluss wird freigegeben; ohne Freigabe des Standorts sagt es die Anzeige', t.closed >= 2 && t.g.source === 'device' && t.g.status === 'denied' && t.chip === 'GPS gesperrt', t);
      noErrors(log, 'GPS-Empfänger: keine Fehler in der Konsole');
      await browser.close();
    }
  }

  /* ================= Kartenmenü, Webcams, Kartenbild, Kamera ================= */
  if (want('menue')) {
    const { browser, page, log } = await open({ mapterhorn: 'aws' });
    await still(page);
    const M = () => page.evaluate(() => { const p = document.getElementById('mapmenu'), b = document.querySelector('.mm-btn'), r = p && !p.hidden ? p.getBoundingClientRect() : null;
      return { open: window.AlpiMapMenu.isOpen(), hidden: !p || p.hidden, exp: b.getAttribute('aria-expanded'), rect: r ? [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)] : null,
        types: Array.from(document.querySelectorAll('.mm-type')).map(n => n.getAttribute('data-bm') + ':' + n.getAttribute('aria-checked')), tiles: Array.from(document.querySelectorAll('.mm-tile')).reduce((o, n) => { o[n.getAttribute('data-id')] = n.getAttribute('aria-pressed') === 'true'; return o; }, {}),
        names: Array.from(document.querySelectorAll('.mm-type .mm-name')).map(n => [n.textContent, n.scrollWidth <= n.clientWidth + 1, n.getBoundingClientRect().height]), focus: document.activeElement ? document.activeElement.className || document.activeElement.id : '' }; });
    const gps0 = await page.evaluate(() => ({ g: window.AlpiGps.state(), chip: document.getElementById('ro-gps-text').textContent, cls: document.getElementById('ro-gps').className }));
    check('Ohne Freigabe des Standorts: die Anzeige sagt «GPS gesperrt», nichts bricht', gps0.g.status === 'denied' && gps0.chip === 'GPS gesperrt' && /g-bad/.test(gps0.cls), gps0);
    const col = await page.evaluate(() => ['.ctrl-layers', '.ctrl-nav', '.ctrl-view', '.ctrl-gps', '.ctrl-full'].map(s => { const n = document.querySelector('.maplibregl-ctrl-top-right ' + s); if (!n) return null; const r = n.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.width), Math.round(r.right)]; }));
    check('Rechts auf der Karte: zuoberst die Kartenauswahl, darunter Zoom, Ansicht und Position, alle gleich breit', col.every(Boolean) && col[0][0] < col[1][0] && col[1][0] < col[2][0] && col[2][0] < col[3][0] && col.every(c => c[1] === col[0][1] && c[1] >= 36 && c[1] <= 48 && c[2] === col[0][2]), col);
    await page.click('.mm-btn');
    let m = await M();
    check('Ein Klick öffnet die Auswahl neben dem Knopf', m.open && !m.hidden && m.exp === 'true' && m.rect && m.rect[2] < col[0][2] - 30 && m.rect[0] > 600 && m.rect[1] >= 56 && m.rect[3] <= 900, m);
    check('Zuoberst der Kartentyp mit sieben Karten, die Landeskarte ist gewählt', m.types.length === 7 && m.types[0] === 'karte:true' && m.types.filter(t => /:true$/.test(t)).length === 1, m.types);
    check('Die Namen der Karten haben Platz auf einer Zeile', m.names.every(n => n[1] && n[2] < 22), m.names);
    check('Darunter die Ebenen nach Themen: Luftfahrt, Lufträume, Wetter, Wandern, Karte', Object.keys(m.tiles).join() === 'poi-airports,poi-gafor,poi-passroutes,routes3d,ap3d,ov-heli,ov-glp,as3d,ov-ctr,ov-tma,ov-cta,ov-fiz,wx3d,fog,wx-radar,wx-wind,wx-obs,turb,hike,ferrata,huts,poi-places,poi-peaks,poi-passes,webcams,gps,veil' &&
      m.tiles.as3d && m.tiles.routes3d && !m.tiles.wx3d && !m.tiles.fog && m.tiles.ap3d && !m.tiles['wx-radar'] && !m.tiles.turb && m.tiles.webcams && m.tiles.gps && m.tiles.hike && m.tiles.ferrata && m.tiles.huts && m.tiles.veil, m.tiles);
    const heads = await page.evaluate(() => Array.from(document.querySelectorAll('#mapmenu .mm-gt')).filter(n => !n.closest('h3').hidden).map(n => n.textContent.trim()));
    check('In der Luft stehen die Ebenen unter vier Überschriften, Wandern ist ausgeblendet', heads.join() === 'Luftfahrt,Lufträume,Wetter,Karte', heads);
    const counts = await page.evaluate(() => Array.from(document.querySelectorAll('#mapmenu .mm-group-h')).filter(n => !n.hidden).map(n => n.getAttribute('data-group') + ':' + (n.querySelector('.mm-count').hidden ? 0 : +n.querySelector('.mm-count').textContent)));
    check('Der Kopf jeder Gruppe zählt, was an ist', counts.join() === 'air:5,space:1,wx:0,marks:6', counts);
    await page.click('.mm-gh[aria-controls="mm-g-space"]');
    const fold = await page.evaluate(() => ({ grid: getComputedStyle(document.getElementById('mm-g-space')).display, exp: document.querySelector('.mm-gh[aria-controls="mm-g-space"]').getAttribute('aria-expanded'), kept: JSON.parse(localStorage.getItem('alpinav.mmfold') || '{}').space }));
    await page.click('.mm-gh[aria-controls="mm-g-space"]');
    check('Eine Gruppe klappt zu und wieder auf, das Gerät merkt es sich', fold.grid === 'none' && fold.exp === 'false' && fold.kept === true, fold);
    await page.waitForTimeout(450);          // das Einblenden abwarten
    await shot(page, 'a6-kartenmenue');
    await page.click('.mm-type[data-bm="luftbild"]');
    m = await M();
    let st = await page.evaluate(() => { const map = window.AlpiNavApp.map; return { bm: window.AlpiNavApp.settings.basemap, vis: [map.getLayoutProperty('bm-luftbild', 'visibility'), map.getLayoutProperty('bm-karte', 'visibility')], radio: document.querySelector('#basemaps input[value="luftbild"]').checked }; });
    check('Kartentyp wählen: das Luftbild erscheint, der Reiter «Karte» zieht mit', st.bm === 'luftbild' && st.vis.join() === 'visible,none' && st.radio && m.types.indexOf('luftbild:true') >= 0 && m.types.indexOf('karte:false') >= 0 && m.open, [st, m.types]);
    await page.click('.mm-type[data-bm="karte"]');
    const flip = async (id, read) => { const a = await page.evaluate(read); await page.click('.mm-tile[data-id="' + id + '"]'); await page.waitForTimeout(250); const b = await page.evaluate(read); const mid = (await M()).tiles[id]; await page.click('.mm-tile[data-id="' + id + '"]'); await page.waitForTimeout(250); const c = await page.evaluate(read); return { a, b, c, mid, end: (await M()).tiles[id] }; };
    let f = await flip('as3d', () => [window.AlpiAirspace3D.state().on, document.getElementById('as3d-on').checked, window.AlpiMesh3D.stats().groups.airspace.tris > 0]);
    check('Kachel «Lufträume» schaltet die Körper aus und wieder ein', f.a.join() === 'true,true,true' && f.b.join() === 'false,false,false' && f.c.join() === 'true,true,true' && f.mid === false && f.end === true, f);
    f = await flip('routes3d', () => [window.AlpiNavApp.settings.routes3d, document.getElementById('routes3d').checked, window.AlpiRoute3D.stats().groups.gafor.paths > 0]);
    check('Kachel «Routen» schaltet die Bänder in der Luft', f.a.join() === 'true,true,true' && f.b.join() === 'false,false,false' && f.c.join() === 'true,true,true' && f.mid === false, f);
    f = await flip('wx-radar', () => [!!window.AlpiWxUi.ui.layers.radar, document.getElementById('wx-l-radar').checked]);
    check('Mit dem Regenradar bleiben die Ebenen am Boden in einem Stapel', (await stacks(page)).join() === '1,1', await stacks(page));
    check('Kachel «Regenradar» schaltet die Wetter-Ebene', f.a.join() === 'false,false' && f.b.join() === 'true,true' && f.c.join() === 'false,false' && f.mid === true, f);
    f = await flip('poi-peaks', () => [window.AlpiNavApp.settings.show.peaks, document.querySelector('#poi-toggles input[data-poi="peaks"]').checked, window.AlpiNavApp.map.getLayoutProperty('peaks', 'visibility')]);
    check('Kachel «Berggipfel» blendet die Markierungen aus und ein', f.a.join() === 'true,true,visible' && f.b.join() === 'false,false,none' && f.c.join() === 'true,true,visible', f);
    f = await flip('webcams', () => [window.AlpiWebcams.state().on, document.getElementById('webcams-on').checked, window.AlpiNavApp.map.getSource('webcams').serialize().data.features.length]);
    check('Kachel «Webcams» blendet die Kamerasymbole aus und ein', f.a.join() === 'true,true,10' && f.b.join() === 'false,false,0' && f.c.join() === 'true,true,10', f);
    await page.evaluate(() => window.AlpiNavApp.setVeil(false));
    m = await M();
    check('Umgekehrt: wird umgeschaltet, zieht der Schalter mit', m.tiles.veil === false && m.open, m.tiles.veil);
    await page.evaluate(() => window.AlpiNavApp.setVeil(true));
    await page.keyboard.press('Escape');
    m = await M();
    check('Escape schliesst die Auswahl, der Knopf hat wieder den Fokus', !m.open && m.hidden && m.exp === 'false' && /mm-btn/.test(m.focus), m);
    await page.click('.mm-btn');
    await page.mouse.click(700, 500);
    m = await M();
    check('Am Rechner bleibt sie offen, während man in die Karte klickt', m.open && !m.hidden, m.open);
    await page.click('.mm-btn');
    m = await M();
    check('Der Knopf blendet sie wieder aus', !m.open && m.hidden && m.exp === 'false', m.open);
    await page.evaluate(() => { window.AlpiNavApp.closePopup(); window.AlpiNavApp.setPanel(false); });
    await page.click('.mm-btn');
    await page.click('#mapmenu .mm-foot button');
    st = await page.evaluate(() => ({ open: window.AlpiMapMenu.isOpen(), panel: window.AlpiNavApp.settings.panel, tab: window.AlpiNavApp.settings.tab }));
    check('Der Verweis unten führt zu den Einstellungen', !st.open && st.panel && st.tab === 'karte', st);

    // ---------- Kartenbild: Schilder der Routen ----------
    await page.evaluate(() => window.AlpiNavApp.setTab('gafor'));
    await still(page);                       // das Panel schiebt die Karte noch zur Seite; erst danach messen
    const shields = () => page.evaluate(() => { const map = window.AlpiNavApp.map, f = map.queryRenderedFeatures({ layers: ['route-shield-gafor'] }), imgs = map.listImages().filter(i => i.indexOf('rs|') === 0), one = f.find(x => x.properties.id === '52') || f[0], im = one ? map.getImage(one.properties.img) : null;
      return { n: f.length, zoom: +map.getZoom().toFixed(2), imgs: imgs.length, kinds: imgs.map(i => i.split('|')[4]).filter((v, i, a) => a.indexOf(v) === i).sort().join(''), props: one ? [one.properties.id, one.properties.status, one.properties.imgT, one.properties.img, one.properties.imgL] : null,
        size: im ? [im.data.width, im.data.height, im.pixelRatio] : null, period: window.AlpiNavApp.gafor.state().period }; });
    let sh = await shields();
    console.log('        Schilder:', JSON.stringify(sh));
    check('Jede GAFOR-Route trägt ein Schild; ihr Bild beschreibt Nummer, Kategorien und Zeit', sh.n >= 25 && sh.props && new RegExp('^rs\\|' + sh.props[0] + '\\|[ODMX-]{3}\\|' + sh.period + '\\|s$').test(sh.props[3]) && /\|t$/.test(sh.props[2]) && /\|l$/.test(sh.props[4]), sh);
    check('Herausgezoomt die kleinen Schilder mit Nummer und Kategorie, scharf auch auf dichten Bildschirmen', /s/.test(sh.kinds) && sh.size && sh.size[2] === 3 && sh.size[0] / 3 > 28 && sh.size[0] / 3 < 60 && sh.size[1] / 3 === 24, sh);
    const white = await page.evaluate(() => { const map = window.AlpiNavApp.map, f = map.queryRenderedFeatures({ layers: ['route-shield-gafor'] }).filter(x => { const p = map.project(x.geometry.coordinates); return p.x > 520 && p.x < 1300 && p.y > 150 && p.y < 780; }).sort((a, b) => String(a.properties.status || '').replace(/-/g, '').length - String(b.properties.status || '').replace(/-/g, '').length)[0]; const p = map.project(f.geometry.coordinates); return { id: f.properties.id, st: f.properties.status, x: p.x, y: p.y }; });
    const png = await page.screenshot({ clip: { x: Math.round(white.x) - 24, y: Math.round(white.y) - 10, width: 48, height: 20 } });
    const tone = await page.evaluate(async b64 => { const bmp = await createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob()), c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height; const g = c.getContext('2d'); g.drawImage(bmp, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data; let w = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 243 && d[i + 1] > 243 && d[i + 2] > 243) w++; return w / (d.length / 4); }, png.toString('base64'));
    check('Die Schilder sind weisse Kästchen wie auf der GAFOR-Karte', tone > 0.22, [white, tone]);
    await page.click('#g-periods button:nth-child(2)');
    await still(page);
    const sh2 = await shields();
    check('Anderes Zeitfenster: die Schilder zeigen die Kategorie dieser Zeit', sh2.period === 1 && new RegExp('\\|1\\|s$').test(sh2.props[3]), sh2);
    await page.click('#g-periods button:nth-child(1)');
    await jump(page, { center: [8.25, 46.85], zoom: 9.3, pitch: 0, bearing: 0 });
    sh = await shields();
    check('Aus der Nähe die grossen Schilder mit allen drei Zeiten und der Referenzhöhe', /l/.test(sh.kinds) && sh.n >= 3, sh);
    await shot(page, 'a7-schilder-nah');
    await page.waitForTimeout(6500);
    const swept = await page.evaluate(() => window.AlpiNavApp.map.listImages().filter(i => i.indexOf('rs|') === 0 && i.split('|')[3] === '1').length);
    check('Schilder früherer Zeitfenster werden wieder weggeräumt', swept === 0, swept);

    // ---------- Webcams ----------
    const cams = await page.evaluate(() => ({ st: window.AlpiWebcams.state(), list: window.AlpiWebcams.list().map(c => [c.id, c.name, c.kind, c.b, c.img ? 1 : 0]), note: document.querySelector('#webcams-box p').textContent,
      layers: ['webcams', 'webcams-badge'].map(l => !!window.AlpiNavApp.map.getLayer(l)) }));
    console.log('        Webcams:', JSON.stringify(cams.list));
    check('Webcams aus OpenStreetMap und von MeteoSchweiz: zehn Standorte, Unbrauchbares ist aussortiert', cams.st.on && cams.st.state === 'ready' && cams.st.count === 10 && cams.layers.join() === 'true,true' && log.requests.overpass === 1 && log.requests['webcams-mch'] === 1 &&
      !cams.list.some(c => /Ohne Adresse|Böse Adresse|Berlin|Belp Turm|Ohne Link/.test(c[1])), [cams.st, log.requests]);
    check('Hinweis kurz: Anzahl, die Roundshot-Panoramen und der Stand', /^10 Webcams, davon 1 Roundshot-Panorama \(Symbol mit Ring\), Stand \d+\.\d+\.$/.test(cams.note), cams.note);
    // eine Webcam abseits der Flugplätze: eigenes Symbol
    await jump(page, { center: [8.541, 47.377], zoom: 11.2, pitch: 0, bearing: 0 });
    let sym = await page.evaluate(() => { const map = window.AlpiNavApp.map, f = map.queryRenderedFeatures({ layers: ['webcams'] }).filter(x => x.properties.id === 'osm/node/104')[0]; if (!f) return null; const p = map.project(f.geometry.coordinates), r = map.getContainer().getBoundingClientRect(); return [p.x + r.left, p.y + r.top]; });
    check('Kamerasymbol auf der Karte (Zürich Seebecken)', !!sym, sym);
    if (sym) await page.mouse.click(sym[0], sym[1]);
    await page.waitForTimeout(600);
    let pw = await page.evaluate(() => { const p = document.querySelector('.maplibregl-popup-content'); if (!p) return null; const a = p.querySelector('a.cam-open'), fr = p.querySelector('.cam-frame'); return { text: p.innerText.replace(/\s+/g, ' ').trim(), href: a && a.getAttribute('href'), target: a && a.target, rel: a && a.rel, ref: a && a.getAttribute('referrerpolicy'), frame: !!fr }; });
    check('Ein Klick auf das Symbol öffnet das Fenster der Webcam mit dem Knopf «Webcam öffnen»', pw && /^WEBCAM Zürich Seebecken/i.test(pw.text) && /Blick SO \(135°\)/.test(pw.text) && /Webcam öffnen/.test(pw.text) && pw.href === 'https://cams.example.org/zuerich' && pw.target === '_blank' && /noopener/.test(pw.rel) && /noreferrer/.test(pw.rel) && pw.ref === 'no-referrer' && !pw.frame, pw);
    // am Furkapass: Abzeichen neben der Markierung des Passes, mit Bild
    await jump(page, { center: [8.415, 46.572], zoom: 11.2, pitch: 0, bearing: 0 });
    sym = await page.evaluate(() => { const map = window.AlpiNavApp.map, f = map.queryRenderedFeatures({ layers: ['webcams-badge'] }).filter(x => x.properties.id === 'osm/node/102')[0]; if (!f) return null; const p = map.project(f.geometry.coordinates), r = map.getContainer().getBoundingClientRect();
      const size = map.getLayoutProperty('webcams-badge', 'icon-size'), off = map.getLayoutProperty('webcams-badge', 'icon-offset'); return { at: [p.x + r.left + off[0] * size, p.y + r.top + off[1] * size], pass: [p.x + r.left, p.y + r.top] }; });
    check('Am Pass sitzt das Kamerasymbol als Abzeichen neben der Markierung', !!sym, sym);
    if (sym) await page.mouse.click(sym.at[0], sym.at[1]);
    await page.waitForFunction(() => { const i = document.querySelector('.maplibregl-popup-content .cam-img'); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 8000 }).catch(() => {});
    pw = await page.evaluate(() => { const p = document.querySelector('.maplibregl-popup-content'); if (!p) return null; const i = p.querySelector('.cam-img'), fr = p.querySelector('.cam-frame'); return { text: p.innerText.replace(/\s+/g, ' ').trim(), src: i && i.src, ok: i && i.naturalWidth > 0, loading: fr && fr.classList.contains('loading'), href: fr && fr.getAttribute('href') }; });
    check('Abzeichen angeklickt: das aktuelle Bild erscheint gleich im Fenster', pw && /^WEBCAM · PASS Furkapass/i.test(pw.text) && /Blick NO \(045°\)/.test(pw.text) && pw.src === 'https://www.foto-webcam.eu/webcam/furka/current/720.jpg' && pw.ok && !pw.loading && pw.href === 'https://www.foto-webcam.eu/webcam/furka/', pw);
    await still(page);          // die Karte rückt das Fenster ins Bild
    const camPop = await page.evaluate(() => { const r = document.querySelector('.maplibregl-popup').getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom), window.innerWidth, window.innerHeight]; });
    check('Das Fenster mit dem Bild steht ganz im sichtbaren Teil der Karte', camPop[0] >= 440 && camPop[1] >= 56 && camPop[2] <= camPop[4] - 50 && camPop[3] <= camPop[5] - 40, camPop);
    await shot(page, 'a8-webcam-furka');
    if (sym) {          // das Fenster hat die Karte ein Stück geschoben: den Ort des Passes neu bestimmen
      await page.evaluate(() => window.AlpiNavApp.closePopup());
      await still(page);
      const at = await page.evaluate(() => { const app = window.AlpiNavApp, ps = app.data.passes.find(x => /^Furkapass/.test(x.name)), p = app.map.project([ps.lon, ps.lat]), r = app.map.getContainer().getBoundingClientRect(); return [p.x + r.left, p.y + r.top]; });
      await page.mouse.click(at[0], at[1]);
      await page.waitForTimeout(500);
    }
    pw = await page.evaluate(() => { const p = document.querySelector('.maplibregl-popup-content'); return p ? { text: p.innerText.replace(/\s+/g, ' ').trim(), near: Array.from(p.querySelectorAll('.cam-near')).map(b => b.textContent) } : null; });
    check('Der Pass selbst bleibt anklickbar und bietet seine Webcam als Knopf an', pw && /^PASS Furkapass/i.test(pw.text) && pw.near.join() === 'Webcam', pw);
    // Flugplatz: Knopf im Fenster
    await page.evaluate(() => { const app = window.AlpiNavApp; app.openAirport(app.data.airports.find(a => a.icao === 'LSZB')); });
    await page.waitForTimeout(500);
    const near = await page.evaluate(() => Array.from(document.querySelectorAll('.maplibregl-popup-content .cam-near')).map(b => b.textContent + '|' + b.title));
    check('Im Fenster des Flugplatzes Bern: ein Knopf für die Webcam am Platz', near.length === 1 && /^Webcam\|Webcam Flughafen Bern-Belp zeigen$/.test(near[0]), near);
    await page.click('.maplibregl-popup-content .cam-near');
    await page.waitForTimeout(600);
    p0: {
      const t = await pop(page);
      check('Der Knopf zeigt die Webcam des Flugplatzes', /^WEBCAM · FLUGPLATZ Flughafen Bern-Belp/i.test(t || '') && /510 m \(1’670 ft\)/.test(t), t);
    }
    // Bild nicht ladbar, Kamera von MeteoSchweiz
    await page.evaluate(() => window.AlpiWebcams.open('osm/node/105'));
    await page.waitForFunction(() => { const n = document.querySelector('.maplibregl-popup-content .cam-note'); return n && !n.hidden; }, null, { timeout: 8000 }).catch(() => {});
    pw = await page.evaluate(() => { const p = document.querySelector('.maplibregl-popup-content'), fr = p.querySelector('.cam-frame'), n = p.querySelector('.cam-note'); return { frame: fr && fr.hidden, note: n && !n.hidden && n.textContent, btn: !!p.querySelector('a.cam-open') }; });
    check('Lässt sich das Bild nicht laden, bleibt der Knopf und ein Hinweis', pw.frame === true && /Das Bild lässt sich hier nicht anzeigen/.test(pw.note || '') && pw.btn, pw);
    await page.evaluate(() => window.AlpiWebcams.open('mch/SAE'));
    await page.waitForTimeout(500);
    pw = await page.evaluate(() => { const p = document.querySelector('.maplibregl-popup-content'), i = p.querySelector('.cam-img'), a = p.querySelector('a.cam-open'); return { text: p.innerText.replace(/\s+/g, ' ').trim(), src: i && i.src, href: a && a.getAttribute('href') }; });
    check('Wetterkamera von MeteoSchweiz mit Bild und Link aus deren Liste', /^WEBCAM · WETTERKAMERA Säntis/i.test(pw.text) && /2’501 m/.test(pw.text) && /Quelle: MeteoSchweiz/.test(pw.text) && pw.src === 'https://cams.example.org/mch/SAE.jpg' && pw.href === 'https://www.meteoschweiz.admin.ch/kamera/SAE', pw);
    await page.evaluate(() => window.AlpiNavApp.closePopup());
    const camCache = await stored(page, 'webcams-data');
    await click(page, '#webcams-reload');
    await page.waitForFunction(() => window.AlpiWebcams.state().state === 'ready', null, { timeout: 15000 }).catch(() => {});
    check('Die Liste bleibt eine Woche im Browser; «Liste neu laden» fragt die Dienste erneut', camCache && camCache.cams.length === 10 && log.requests.overpass === 2, [camCache && camCache.cams.length, log.requests.overpass]);

    // ---------- Kameraführung ----------
    const camState = await page.evaluate(() => ({ cam: window.AlpiNavApp.settings.cam, seg: Array.from(document.querySelectorAll('#cam-seg button')).map(b => b.getAttribute('data-cam') + ':' + b.getAttribute('aria-pressed')).join(), pace: window.AlpiNavApp.cam.pace(), ms: window.AlpiNavApp.cam.ms(1000) }));
    check('Kamera: «Ruhig» ist die Vorgabe, Fahrten dauern anderthalbmal so lang', camState.cam === 'ruhig' && camState.seg === 'ruhig:true,normal:false,schnell:false' && camState.ms === 1500, camState);
    // Dauer und Verlauf, die die App für eine Fahrt verlangt (die wirkliche Dauer hängt hier vom langsamen Zeichnen ohne Grafikkarte ab)
    const ride = () => page.evaluate(() => new Promise(res => { const app = window.AlpiNavApp, map = app.map; map.jumpTo({ center: [7.6, 46.6], zoom: 7.6, pitch: 30, bearing: 40 });
      const orig = map.flyTo; let asked = null;
      map.flyTo = function (o) { asked = { duration: o.duration, essential: o.essential, ease: typeof o.easing === 'function' ? [o.easing(0), o.easing(0.25), o.easing(0.5), o.easing(0.75), o.easing(1)] : null }; return orig.apply(map, arguments); };
      app.goHome(true);          // rechnet zuerst die Ansicht aus (mit Sprüngen der Kamera) und fährt dann los: erst danach zuhören
      map.flyTo = orig;
      const t0 = performance.now(); let frames = 0; const tick = () => { frames++; }; map.on('move', tick);
      map.once('moveend', () => { map.off('move', tick); res({ asked, ms: Math.round(performance.now() - t0), frames, zoom: +map.getZoom().toFixed(2), pitch: Math.round(map.getPitch()) }); }); }));
    const slow = await ride();
    await click(page, '#cam-seg button[data-cam="schnell"]');
    const fast = await ride();
    await click(page, '#cam-seg button[data-cam="normal"]');
    const mid = await ride();
    console.log('        Fahrt zur Übersicht: ruhig', JSON.stringify(slow), 'zügig', JSON.stringify(fast), 'normal', JSON.stringify(mid));
    check('Die Fahrt zur Übersicht dauert ruhig 3 Sekunden, normal 2, zügig 1,3', slow.asked && fast.asked && mid.asked && slow.asked.duration === 3000 && mid.asked.duration === 2000 && fast.asked.duration === 1300 &&
      slow.ms >= 2950 && fast.ms >= 1250 && (await stored(page, 'settings')).cam === 'normal', [slow, fast, mid]);
    check('Jede Fahrt fährt weich an und bremst weich ab', slow.asked && slow.asked.ease && slow.asked.ease[0] === 0 && slow.asked.ease[4] === 1 && slow.asked.ease[2] === 0.5 && slow.asked.ease[1] < 0.1 && slow.asked.ease[3] > 0.9, slow.asked && slow.asked.ease);
    check('Die Fahrt kommt in der Übersicht an', slow.zoom < 7.4 && slow.pitch === 50 && fast.zoom === slow.zoom, [slow.zoom, slow.pitch, fast.zoom]);
    // Das Einpassen rechnet die Ansicht aus und fliegt dann hin (flyTo), früher über fitBounds: beides zählt, solange das Tempo stimmt
    const paced = await page.evaluate(() => { const app = window.AlpiNavApp, map = app.map, calls = []; const keep = { flyTo: map.flyTo, easeTo: map.easeTo, fitBounds: map.fitBounds };
      ['flyTo', 'easeTo', 'fitBounds'].forEach(k => { map[k] = function (a, b) { const o = k === 'fitBounds' ? b : a; calls.push(k + ':' + (o && o.duration)); return map; }; });
      app.setCamPace('ruhig'); app.cam.ease({ zoom: 9 }); app.cam.fit([[7, 46], [8, 47]]); app.cam.fly({ center: [8.9, 46.9], zoom: 10 });
      const calm = calls.splice(0); app.setCamPace('schnell'); app.cam.ease({ zoom: 9 }); app.cam.fit([[7, 46], [8, 47]]);
      Object.keys(keep).forEach(k => { map[k] = keep[k]; }); return { calm, quick: calls }; });
    const flyMs = /^flyTo:/.test(paced.calm[2] || '') ? +paced.calm[2].split(':')[1] : NaN;
    check('Auch Schwenks und das Einpassen einer Route richten sich nach dem Tempo', paced.calm[0] === 'easeTo:1650' && /^(flyTo|fitBounds):2850$/.test(paced.calm[1] || '') && flyMs >= 1800 && flyMs <= 5700 &&
      paced.quick[0] === 'easeTo:715' && /^(flyTo|fitBounds):1235$/.test(paced.quick[1] || ''), paced);
    await click(page, '#cam-seg button[data-cam="ruhig"]');
    const wheel = async () => { await jump(page, { center: [8.2, 46.8], zoom: 8, pitch: 0, bearing: 0 }); await page.mouse.move(900, 450); for (let i = 0; i < 3; i++) { await page.mouse.wheel(0, -100); await page.waitForTimeout(60); } await page.waitForTimeout(900); return page.evaluate(() => +window.AlpiNavApp.map.getZoom().toFixed(3)); };
    const zCalm = await wheel();
    await click(page, '#cam-seg button[data-cam="schnell"]');
    const zFast = await wheel();
    await click(page, '#cam-seg button[data-cam="ruhig"]');
    console.log('        Zoom nach drei Schritten am Mausrad: ruhig', zCalm, 'zügig', zFast);
    check('Das Mausrad zoomt ruhig in kleineren Schritten als zügig', zCalm > 8.05 && zFast > zCalm + 0.15, [zCalm, zFast]);
    noErrors(log, 'Kartenmenü, Webcams und Kartenbild: keine Fehler in der Konsole');
    await browser.close();

    // der erste Webcam-Dienst fällt aus: der zweite springt ein
    {
      const { browser, page, log } = await open({ mapterhorn: 'aws', overpassFirst: false, webcamsMch: false });
      await page.waitForFunction(() => window.AlpiWebcams.state().state !== 'loading' && window.AlpiWebcams.state().state !== 'idle', null, { timeout: 30000 }).catch(() => {});
      const s = await page.evaluate(() => window.AlpiWebcams.state());
      check('Fällt der erste Dienst aus, antwortet der zweite; ohne die Liste von MeteoSchweiz bleiben die acht aus OpenStreetMap', s.state === 'ready' && s.count === 8 && log.requests.overpass === 1 && log.requests['overpass-2'] === 1, [s, log.requests]);
      await browser.close();
    }
  }

  /* ================= Webcams: die fest eingebaute Liste ================= */
  if (want('kameras')) {
    const C = require('../src/webcams.js');
    const camState = page => page.evaluate(() => ({ st: window.AlpiWebcams.state(), ids: window.AlpiWebcams.list().map(c => c.id), note: document.querySelector('#webcams-box p').textContent,
      src: (window.AlpiNavApp.map.getSource('webcams') ? window.AlpiNavApp.map.getSource('webcams').serialize().data.features.length : -1) }));
    const ready = page => page.waitForFunction(() => window.AlpiWebcams.state().state !== 'loading' && window.AlpiWebcams.state().state !== 'idle', null, { timeout: 30000 }).catch(() => {});
    {
      const { browser, page, log } = await open({ mapterhorn: 'aws', webcamList: 'test' });
      await ready(page); await still(page);
      let c = await camState(page);
      check('Die eingebaute Liste kommt zu den Webcams der Dienste: zwölf statt zehn; was OpenStreetMap schon kennt oder unbrauchbar ist, fehlt', c.st.state === 'ready' && c.st.count === 12 && c.st.builtin === 2 && c.st.roundshot === 2 &&
        c.ids.includes('lst/0') && c.ids.includes('lst/1') && !c.ids.includes('lst/2') && !c.ids.includes('lst/3') && c.src === 12, c);
      check('Der Hinweis zählt sie mit', /^12 Webcams, davon 2 Roundshot-Panoramen \(Symbol mit Ring\), Stand /.test(c.note), c.note);
      const cache = await stored(page, 'webcams-data');
      check('Im Browser bleibt nur, was die Dienste geliefert haben', cache && cache.cams.length === 10 && !cache.cams.some(x => /^lst\//.test(x.id)), cache && cache.cams.map(x => x.id));
      await jump(page, { center: [9.685, 46.775], zoom: 12.2, pitch: 0, bearing: 0 });
      const drawn = await page.evaluate(() => { const map = window.AlpiNavApp.map, r = map.getContainer().getBoundingClientRect(); return map.queryRenderedFeatures({ layers: ['webcams'] }).filter(f => /^lst\//.test(f.properties.id))
        .map(f => { const p = map.project(f.geometry.coordinates); return { id: f.properties.id, rs: f.properties.rs, x: p.x + r.left, y: p.y + r.top }; }); });
      check('Beide stehen als Kamerasymbol auf der Karte, das Panorama mit Ring', drawn.length === 2 && drawn.find(d => d.id === 'lst/0').rs === 0 && drawn.find(d => d.id === 'lst/1').rs === 1, drawn);
      const d0 = drawn.find(d => d.id === 'lst/0');
      if (d0) await page.mouse.click(d0.x, d0.y);
      await page.waitForFunction(() => { const i = document.querySelector('.maplibregl-popup-content .cam-img'); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 15000 }).catch(() => {});
      let txt = await pop(page);
      console.log('        Fenster:', txt);
      check('Ein Klick öffnet die Kamera: Art, Name, Höhe, Adresse und woher die Angaben stammen', /^Webcam · Skigebiet Testgebiet Hörnli Höhe 2’511 m \(8’240 ft\) Adresse example\.org Standort und Adresse: von AlpiNav zusammengetragen, Stand 7\.12\. Das Bild stammt vom Betreiber der Webcam\./.test(txt || '') &&
        !/ungefähr/.test(txt), txt);
      const pic = await page.evaluate(() => { const i = document.querySelector('.maplibregl-popup-content .cam-img'), a = document.querySelector('.maplibregl-popup-content .cam-open'); return { src: i && i.src, ok: !!(i && i.complete && i.naturalWidth > 0),
        href: a && a.href, text: a && a.textContent.trim(), rel: a && a.rel, target: a && a.target }; });
      check('Das Bild aus der Liste erscheint im Fenster, der Knopf öffnet die Seite der Webcam', pic.ok && pic.src === 'https://cams.example.org/hoernli/aktuell.jpg' && pic.href === 'https://www.example.org/webcams/hoernli' &&
        pic.text === 'Webcam öffnen' && /noopener/.test(pic.rel) && pic.target === '_blank', pic);
      await page.evaluate(() => window.AlpiWebcams.open('lst/1'));
      await page.waitForTimeout(400);
      txt = await pop(page);
      const btn = await page.evaluate(() => { const a = document.querySelector('.maplibregl-popup-content .cam-open'); return a ? a.textContent.trim() + ' ' + a.href : null; });
      check('Ist nur das Gebiet bekannt, sagt es das Fenster; ein Roundshot-Panorama heisst auch so', /^Webcam · Ort Testgebiet Tal Kamera Roundshot, 360°-Panorama Adresse testgebiet\.roundshot\.com Standort ungefähr: bekannt ist nur das Gebiet /.test(txt || '') &&
        btn === 'Panorama öffnen https://testgebiet.roundshot.com/tal/', [txt, btn]);
      await shot(page, 'k1-eingebaute-webcam');
      noErrors(log, 'Eingebaute Webcams: keine Fehler in der Konsole');
      await browser.close();
    }
    // die Dienste fallen aus: die eingebaute Liste ist trotzdem da
    {
      const { browser, page, log } = await open({ mapterhorn: 'aws', webcamList: 'test', webcams: false });
      await ready(page); await still(page);
      const c = await camState(page);
      console.log('        ohne Dienste:', c.note);
      check('Antworten OpenStreetMap und MeteoSchweiz nicht, zeigt die Karte die eingebaute Liste, und der Hinweis sagt es', c.st.state === 'ready' && c.st.count === 3 && c.st.builtin === 3 && c.st.at === 0 && c.src === 3 &&
        /^3 Webcams, davon 2 Roundshot-Panoramen \(Symbol mit Ring\)\. .*OpenStreetMap ist im Moment nicht abrufbar \(.+\): gezeigt wird die eingebaute Liste\.$/.test(c.note) &&
        log.requests.overpass >= 1 && (await stored(page, 'webcams-data')) === null, [c, log.requests]);
      check('«Liste neu laden» bleibt als Knopf da', await page.evaluate(() => !document.getElementById('webcams-reload').hidden), null);
      await browser.close();
    }
    // nur OpenStreetMap fällt aus: die Wetterkameras von MeteoSchweiz bleiben
    {
      const { browser, page } = await open({ mapterhorn: 'aws', webcamList: 'test', overpassAll: false });
      await ready(page); await still(page);
      const c = await camState(page);
      console.log('        ohne OpenStreetMap:', c.note);
      check('Fällt nur OpenStreetMap aus, bleiben die Wetterkameras von MeteoSchweiz und die eingebaute Liste', c.st.state === 'ready' && c.st.count === 5 && c.st.builtin === 3 && c.ids.filter(i => /^mch\//.test(i)).length === 2 &&
        /OpenStreetMap ist im Moment nicht abrufbar \(.+\): gezeigt werden die Wetterkameras von MeteoSchweiz und die eingebaute Liste\.$/.test(c.note) && (await stored(page, 'webcams-data')) === null, c);
      await browser.close();
    }
    // die echte Liste
    {
      const D = require('../src/webcams-data.js'), real = C.fromList(D), all = C.addList(C.merge(C.normalize(require('./harness').webcamElements()), C.meteoswiss(require('./harness').webcamsMch())), real);
      const { browser, page, log } = await open({ mapterhorn: 'aws', webcamList: 'real' });
      await ready(page); await still(page);
      const c = await camState(page);
      console.log('        echte Liste:', JSON.stringify(c.st), 'erwartet', all.length);
      check('Die echte Liste lädt ganz: über 300 Kameras zusätzlich, so viele wie nachgerechnet', c.st.state === 'ready' && c.st.builtin >= 300 && c.st.count === all.length && c.st.builtin === all.length - 10 && c.src === all.length, [c.st, all.length]);
      await jump(page, { center: [7.5084, 47.2541], zoom: 12.5, pitch: 0, bearing: 0 });
      const ws = await page.evaluate(() => window.AlpiNavApp.map.queryRenderedFeatures({ layers: ['webcams', 'webcams-badge'] }).map(f => f.properties.name + ':' + f.properties.rs));
      check('Auf dem Weissenstein steht das Roundshot-Panorama der Seilbahn', ws.includes('Seilbahn Weissenstein:1'), ws);
      noErrors(log, 'Echte Liste: keine Fehler in der Konsole');
      await browser.close();
    }
  }

  /* ================= am Handy ================= */
  if (want('handy')) {
    const { browser, page, log } = await open({ mapterhorn: 'aws', viewport: { width: 390, height: 844 }, touch: true, mobile: true, dpr: 2, geo: { latitude: 46.95, longitude: 7.45, accuracy: 12 } });
    await still(page);
    const v = await page.evaluate(() => { const map = window.AlpiNavApp.map, W = window.innerWidth, H = window.innerHeight;
      const ext = [[5.956, 46.13], [6.87, 47.5], [7.56, 47.6], [8.57, 47.808], [9.67, 47.55], [10.492, 46.61], [10.13, 46.22], [9.02, 45.818], [7.04, 45.87], [6.14, 46.2]].map(c => map.project(c));
      const vis = s => { const n = document.querySelector(s); return !!n && getComputedStyle(n).display !== 'none' && n.getBoundingClientRect().width > 0; };
      const rect = s => { const n = document.querySelector(s); if (!n) return null; const r = n.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]; };
      return { W, H, zoom: +map.getZoom().toFixed(2), x: [Math.round(Math.min(...ext.map(p => p.x))), Math.round(Math.max(...ext.map(p => p.x)))], y: [Math.round(Math.min(...ext.map(p => p.y))), Math.round(Math.max(...ext.map(p => p.y)))],
        zoomBtn: vis('.maplibregl-ctrl-zoom-in'), compass: vis('.maplibregl-ctrl-compass'), layers: vis('.mm-btn'), gps: vis('.gps-btn'), btn: rect('.mm-btn'), chip: rect('#ro-gps'), readout: rect('#readout'), attrib: rect('.maplibregl-ctrl-attrib'), bar: rect('.rail'),
        kinds: map.listImages().filter(i => i.indexOf('rs|') === 0).map(i => i.split('|')[4]).filter((k, i, a) => a.indexOf(k) === i).join(''), over: document.documentElement.scrollWidth > W, chipText: document.getElementById('ro-gps-text').textContent }; });
    console.log('        Handy:', JSON.stringify(v));
    check('Handy: die ganze Schweiz hat in der Breite Platz', v.x[0] >= 0 && v.x[1] <= v.W && v.x[1] - v.x[0] > v.W * 0.9 && v.y[0] > 150 && v.y[1] < v.H - 150, v);
    // Übersicht ohne Kleinkram: erst näher kommen Schilder, Flugplätze, Gipfel und Pässe dazu
    // queryRenderedFeatures liefert auch Objekte einer Ebene, die beim jetzigen Zoom gar nicht gezeichnet wird (aus Kacheln einer höheren
    // Stufe, wie sie in der Schrägansicht nahe der Kamera geladen sind). Gezählt wird nur, was MapLibre auch zeichnet.
    const seen = () => page.evaluate(() => { const map = window.AlpiNavApp.map, z = map.getZoom(),
      n = l => { const L = map.getLayer(l); if (!L) return -1; if (z < L.minzoom || z >= L.maxzoom || map.getLayoutProperty(l, 'visibility') === 'none') return 0; return map.queryRenderedFeatures({ layers: [l] }).length; };
      return { zoom: +map.getZoom().toFixed(2), shields: n('route-shield-gafor'), airports: n('airports'), peaks: n('peaks'), passes: n('passes'), lines: n('route-line-gafor'), passLines: n('route-line-pass'), cities: n('places-major'), wx: n('wx-ap'),
        kinds: map.listImages().filter(i => i.indexOf('rs|') === 0).map(i => i.split('|')[4]).filter((k, i, a) => a.indexOf(k) === i).join('') }; });
    const lean = await seen();
    console.log('        Übersicht:', JSON.stringify(lean));
    check('Handy: in der Übersicht stehen nur die Routenlinien, die Wetterpunkte der Flugplätze und die grossen Orte', lean.zoom < 6.3 && lean.shields === 0 && lean.airports === 0 && lean.peaks === 0 && lean.passes === 0 && lean.passLines === 0 && lean.lines >= 20 && lean.cities >= 8 && lean.wx >= 3 && lean.kinds === '', lean);
    check('Handy: Knöpfe gross genug für den Finger; Zoomknöpfe und Kompass weichen, solange die Karte nach Norden zeigt', v.layers && v.gps && !v.compass && !v.zoomBtn && v.btn[2] - v.btn[0] >= 36 && v.btn[3] - v.btn[1] >= 36, v);
    await page.evaluate(() => window.AlpiNavApp.map.setBearing(35));
    await page.waitForTimeout(300);
    const compass = () => page.evaluate(() => { const n = document.querySelector('.maplibregl-ctrl-compass'); return !!n && getComputedStyle(n).display !== 'none' && n.getBoundingClientRect().width > 0; });
    check('Handy: ist die Karte gedreht, erscheint der Kompass', await compass());
    await page.evaluate(() => window.AlpiNavApp.map.setBearing(0));
    await page.waitForTimeout(300);
    check('Handy: zeigt sie wieder nach Norden, weicht er', !(await compass()));
    await jump(page, { center: [8.2, 46.8], zoom: 6.4, pitch: 0, bearing: 0 });
    const closer = await seen();
    console.log('        etwas näher:', JSON.stringify(closer));
    check('Handy: etwas näher erscheinen die Schilder mit der Nummer, die Flugplätze und die Gipfel', closer.shields >= 8 && closer.airports >= 8 && closer.peaks >= 3 && closer.kinds === 't', closer);
    await page.evaluate(() => window.AlpiNavApp.goHome(false));
    await still(page);
    check('Handy: Position und Hinweiszeile liegen übereinander, nichts ragt hinaus oder verdeckt sich', !v.over && v.chip && v.readout && v.chip[3] <= v.readout[1] && v.readout[3] <= v.bar[1] && v.readout[2] <= v.W && v.chipText === 'GPS ±12 m', v);
    await page.tap('.mm-btn');
    await page.waitForTimeout(500);
    const sheet = await page.evaluate(() => { const p = document.getElementById('mapmenu'), r = p.getBoundingClientRect(), sh = document.querySelector('.mm-shade'), names = Array.from(p.querySelectorAll('.mm-type .mm-name'));
      return { open: window.AlpiMapMenu.isOpen(), rect: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)], W: window.innerWidth, H: window.innerHeight, shade: !sh.hidden && getComputedStyle(sh).display !== 'none', fit: names.every(n => n.scrollWidth <= n.clientWidth + 1),
        tile: (() => { const t = p.querySelector('.mm-tile').getBoundingClientRect(); return [Math.round(t.width), Math.round(t.height)]; })() }; });
    check('Handy: die Kartenauswahl fährt von unten herein, über die ganze Breite', sheet.open && sheet.rect[0] === 0 && sheet.rect[2] === sheet.W && sheet.rect[3] === sheet.H && sheet.rect[1] > 120 && sheet.shade && sheet.fit && sheet.tile[0] >= 60, sheet);
    await shot(page, 'a9-kartenmenue-handy');
    await page.tap('.mm-type[data-bm="relief"]');
    await page.touchscreen.tap(195, 80);
    await page.waitForTimeout(400);
    const after = await page.evaluate(() => ({ open: window.AlpiMapMenu.isOpen(), bm: window.AlpiNavApp.settings.basemap, shade: document.querySelector('.mm-shade').hidden }));
    check('Handy: Karte gewählt, ein Tipp daneben schliesst die Auswahl', !after.open && after.bm === 'relief' && after.shade, after);
    await still(page);
    await shot(page, 'b1-start-handy');
    const r2 = await page.evaluate(() => { const m = window.AlpiNavApp.map, c = m.getCanvas(); return { dpr: window.devicePixelRatio, ratio: m.getPixelRatio(), w: c.width, css: c.clientWidth }; });
    check('Handy mit doppelt dichtem Bildschirm: die Karte zeichnet in voller Schärfe', r2.dpr === 2 && r2.ratio === 2 && Math.abs(r2.w - r2.css * 2) <= 2, r2);
    noErrors(log, 'Handy: keine Fehler in der Konsole');
    await browser.close();
    // sehr dichter Bildschirm (dreifach): die Karte zeichnet doppelt, das spart mehr als die Hälfte der Bildpunkte
    {
      const { browser, page, log } = await open({ mapterhorn: 'aws', viewport: { width: 390, height: 844 }, touch: true, mobile: true, dpr: 3 });
      await still(page);
      const r3 = await page.evaluate(() => { const m = window.AlpiNavApp.map, c = m.getCanvas(), p = m.project(m.getCenter()), q = m.project(m.unproject(p));
        return { dpr: window.devicePixelRatio, ratio: m.getPixelRatio(), w: c.width, css: c.clientWidth, off: Math.hypot(q.x - p.x, q.y - p.y), r3d: window.AlpiRoute3D.stats().error, m3d: window.AlpiMesh3D.stats().error }; });
      check('Handy mit dreifach dichtem Bildschirm: die Karte zeichnet mit zwei Bildpunkten je Punkt', r3.dpr === 3 && r3.ratio === 2 && Math.abs(r3.w - r3.css * 2) <= 2, r3);
      // das Hilfsbild des Geländes ist dann gröber (ein Bildpunkt für anderthalb Punkte des Bildschirms): der Ort stimmt auf rund zwei Punkte
      check('Dabei stimmt der Ort unter einem Bildpunkt, und die 3D-Schichten zeichnen ohne Fehler', r3.off < 2.6 && !r3.r3d && !r3.m3d, r3);
      noErrors(log, 'Handy dreifach: keine Fehler in der Konsole');
      await browser.close();
    }
  }

  console.log(fails.length ? '\n' + fails.length + ' Prüfung(en) fehlgeschlagen:\n - ' + fails.join('\n - ') : '\nAlle Prüfungen bestanden.');
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
