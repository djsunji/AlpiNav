/* Routenplaner im Browser prüfen: node tests/plan.js
 * Kartendienste, Wetter und Lufträume sind durch feste Antworten ersetzt (siehe harness.js). */
'use strict';
const path = require('path');
const fs = require('fs');
const { open, settle } = require('./harness');
const OUT = path.join(__dirname, 'out');
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + '.png') });

(async () => {
  const fails = [];
  const check = (name, cond, extra) => { if (!cond) { fails.push(name); console.log('FEHLER  ' + name, extra === undefined ? '' : extra); } else console.log('ok      ' + name); };
  const ignore = t => /Failed to load resource|net::ERR_FAILED|ERR_BLOCKED_BY_CLIENT|registered handler/.test(t);
  const plan = page => page.evaluate(() => { const p = window.AlpiPlan.get(), c = window.AlpiPlan.calc(); return { id: p.id, name: p.name, alt: p.alt_ft, tas: p.tas, wps: p.wps.map(w => ({ name: w.name, id: w.id, kind: w.kind, lon: +w.lon.toFixed(4), lat: +w.lat.toFixed(4), elev: w.elev_m })),
    nm: c.nm, min: c.min, fuel: c.fuel, tmax: c.terrainMax, legs: c.legs.map(g => ({ nm: g.nm, tc: g.tc, mc: g.mc, mh: g.mh, gs: g.gs, terrain: g.terrain, wind: g.wind ? g.wind.dir + '/' + Math.round(g.wind.kt) : null })), wind: c.windUsed, profile: c.profile ? c.profile.elev.length : 0 }; });
  const addBySearch = async (page, text, expectKind) => {
    await page.fill('#plan-search', text);
    await page.waitForFunction(k => { const ul = document.getElementById('plan-results'), li = ul.querySelector('li[role="option"]'); return !ul.hidden && li && (!k || li.querySelector('.r-kind').textContent === k); }, expectKind || null, { timeout: 20000 });          // während einer Kamerafahrt antwortet die Seite ohne Grafikkarte träge
    await page.press('#plan-search', 'Enter');
    await page.waitForTimeout(150);
  };
  const waitCalc = page => page.waitForFunction(() => { const c = window.AlpiPlan.calc(); return c.legs.length && c.legs.every(g => g.terrain !== null) && c.profile; }, null, { timeout: 60000 }).catch(() => {});
  const text = (page, sel) => page.evaluate(s => { const n = document.querySelector(s); return n ? n.textContent : null; }, sel);

  {
    const { browser, page, log } = await open({ mapterhorn: 'aws' });
    await settle(page);
    await page.click('#tabbtn-plan');
    check('Routenplaner offen, noch ohne Punkte', await page.evaluate(() => !document.getElementById('tab-plan').hidden && !document.getElementById('plan-empty').hidden && document.getElementById('plan-card').hidden));

    // Wegpunkte über die Suche
    await addBySearch(page, 'LSZB', 'Flugplatz');
    await addBySearch(page, 'Grimselpass', 'Pass');
    await addBySearch(page, 'LSZS', 'Flugplatz');
    let p = await plan(page);
    console.log('        Wegpunkte:', p.wps.map(w => w.name).join(' | '));
    check('Drei Wegpunkte gesetzt: Bern, Grimselpass, Samedan', p.wps.length === 3 && p.wps[0].id === 'LSZB' && /Grimsel/.test(p.wps[1].name) && p.wps[2].id === 'LSZS', p.wps);
    check('Nummerierte Marken auf der Karte', await page.evaluate(() => Array.from(document.querySelectorAll('.wp-marker')).map(n => n.textContent).join('')) === '123');
    check('Die Kurslinie liegt bei den Ebenen am Boden: ein einziger Stapel', (await page.evaluate(() => { const m = window.AlpiNavApp.map, r = m.painter.renderToTexture; return [window.AlpiNavApp.drapeStacks(), r ? r._stacks.length : 0]; })).join() === '1,1');
    check('Kurslinie auf der Karte', await page.evaluate(() => { const d = window.AlpiNavApp.map.getSource('plan').serialize().data; return d.features.filter(f => f.properties.kind === 'line').length === 1 && d.features.filter(f => f.properties.kind === 'leg').length === 2; }));
    await waitCalc(page);
    p = await plan(page);
    console.log('        Rechnung:', JSON.stringify({ nm: +p.nm.toFixed(1), min: +p.min.toFixed(1), fuel: +p.fuel.toFixed(1), tmax: Math.round(p.tmax), legs: p.legs.map(g => [+g.nm.toFixed(1), Math.round(g.tc), Math.round(g.mc), Math.round(g.terrain)]) }));
    check('Distanz Bern–Grimsel–Samedan rund 105 NM', p.nm > 103 && p.nm < 107, p.nm);
    check('Flugzeit mit 100 kt rund 1:03', Math.abs(p.min - p.nm / 100 * 60) < 0.01 && p.min > 61 && p.min < 65, p.min);
    check('Treibstoff mit 30 l/h', Math.abs(p.fuel - p.min / 60 * 30) < 0.01, p.fuel);
    check('Kurs Bern–Grimsel rund 121° rechtweisend, missweisend rund 3° weniger', p.legs[0].tc > 118 && p.legs[0].tc < 124 && p.legs[0].tc - p.legs[0].mc > 2 && p.legs[0].tc - p.legs[0].mc < 5, p.legs[0]);
    check('Gelände im Streifen über 2700 m', p.tmax > 2700 && p.tmax < 4300, p.tmax);
    check('Höhenprofil gerechnet', p.profile > 100, p.profile);
    const sum = await page.evaluate(() => Array.from(document.querySelectorAll('#plan-sum > div')).map(d => d.querySelector('.k').textContent + '=' + d.querySelector('.v').textContent + ' (' + d.querySelector('.s').textContent + ')|' + d.querySelector('.v').className));
    console.log('        Übersicht:', sum.join('  '));
    check('Übersicht zeigt Distanz, Zeit und Treibstoff', /^Distanz=10[3-7]NM \(19\d km\)/.test(sum[0]) && /^Flugzeit=1:0\d /.test(sum[1]) && /^Treibstoff=3[12]l \(\+ 15 l Reserve\)/.test(sum[2]) && /^Gelände bis=1\d’\d{3}ft \(3’\d{3} m\)/.test(sum[3]), sum);
    check('Abstand zum Gelände rot markiert (6500 ft sind zu tief)', /bad/.test(sum[4]) && /^Abstand=−\d’\d{3}ft \(Gelände höher\)/.test(sum[4]), sum[4]);
    check('Tageslicht am Ziel angegeben', /^Tag bis=\d\d:\d\d/.test(sum[5]), sum[5]);
    const warn = await text(page, '#plan-warn');
    check('Warnung: Gelände zu hoch', /Gelände zu hoch für 6’500 ft/.test(warn) && /LSZB nach Grimselpass/.test(warn), warn);
    const legs = await page.evaluate(() => Array.from(document.querySelectorAll('#plan-legs .leg')).map(r => r.textContent));
    check('Flugdurchführungsplan mit zwei Strecken und Total', legs.length === 4 && /Grimselpass/.test(legs[1]) && /LSZS/.test(legs[2]) && /^Total/.test(legs[3]), legs);
    check('Hinweis zur Missweisung', /Missweisung rund \d,\d° Ost/.test(await text(page, '#plan-legs')), await text(page, '#plan-legs p'));

    // Karte mit Höhenprofil
    const card = await page.evaluate(() => { const c = document.getElementById('plan-card'); return { hidden: c.hidden, head: c.querySelector('h3') ? c.querySelector('h3').textContent : '', paths: c.querySelectorAll('svg path').length, hit: !!c.querySelector('.p-hit'), ref: c.querySelector('.p-reftext') ? c.querySelector('.p-reftext').textContent : '', facts: c.querySelector('.rc-facts').textContent }; });
    console.log('        Profilkarte:', JSON.stringify(card));
    check('Profilkarte mit Geländeschnitt und Flughöhe', !card.hidden && card.paths >= 3 && card.hit && /Flughöhe 6’500 ft/.test(card.ref), card);
    check('Vorgabename der Route aus Start und Ziel', /LSZB/.test(card.head) && /LSZS/.test(card.head), card.head);
    await settle(page);
    await shot(page, '40-plan-route');

    // Lufträume entlang der Strecke
    await page.waitForFunction(() => document.querySelectorAll('#plan-airspace .as-row').length > 0, null, { timeout: 8000 }).catch(() => {});
    const asp = await page.evaluate(() => Array.from(document.querySelectorAll('#plan-airspace .as-row')).map(r => r.textContent.replace(/\s+/g, ' ').trim() + (r.classList.contains('hit') ? ' [HIT]' : '')));
    console.log('        Lufträume:', asp.join(' || '));
    check('Vier Lufträume entlang der Strecke', asp.length === 4, asp);
    check('TMA Bern auf 6500 ft betroffen, CTR Bern (bis 5500 ft) nicht', asp.some(a => /TMA.*Bern.*\[HIT\]/.test(a)) && asp.some(a => /CTR.*Bern/.test(a) && !/\[HIT\]/.test(a)), asp);
    check('Warnung nennt die TMA auf Flughöhe', /Auf 6’500 ft führt die Kurslinie durch: TMA Bern Sector 2/.test(await text(page, '#plan-warn')), await text(page, '#plan-warn'));

    // Flughöhe anheben
    await page.fill('#plan-alt', '13500');
    await page.waitForFunction(() => !/Gelände zu hoch/.test(document.getElementById('plan-warn').textContent), null, { timeout: 5000 }).catch(() => {});
    const sum2 = await page.evaluate(() => Array.from(document.querySelectorAll('#plan-sum > div')).map(d => d.querySelector('.v').textContent + '|' + d.querySelector('.v').className));
    check('Auf 13500 ft reicht der Abstand (grün), keine Geländewarnung', /good/.test(sum2[4]) && !/Gelände zu hoch/.test(await text(page, '#plan-warn')), sum2[4]);
    check('Lufträume neu bewertet: TMA Bern (bis FL100) nicht mehr betroffen', await page.evaluate(() => !Array.from(document.querySelectorAll('#plan-airspace .as-row')).some(r => /Bern/.test(r.textContent) && r.classList.contains('hit'))));
    await page.fill('#plan-alt', '6500');

    // Höhenwind
    await page.check('#plan-wind');
    await page.waitForFunction(() => window.AlpiPlan.calc().windUsed, null, { timeout: 10000 }).catch(() => {});
    p = await plan(page);
    console.log('        Mit Wind:', JSON.stringify(p.legs.map(g => ({ wind: g.wind, mc: Math.round(g.mc), mh: Math.round(g.mh), gs: Math.round(g.gs) }))));
    check('Höhenwind eingerechnet: Steuerkurs und Geschwindigkeit über Grund ändern sich', p.wind && p.legs.every(g => g.wind && Math.abs(g.gs - 100) > 1) && p.legs.some(g => Math.abs(g.mh - g.mc) > 1), p.legs);
    check('Plan zeigt MH, Wind und GS', /MH/.test(await text(page, '#plan-legs .leg.head')) && /Wind \d{3}°\/\d+ kt · GS \d+ kt/.test(await text(page, '#plan-legs')), await text(page, '#plan-legs'));
    check('Beschriftung der Kurslinie nennt den Steuerkurs', await page.evaluate(() => { const c = window.AlpiPlan.calc(), d = window.AlpiNavApp.map.getSource('plan').serialize().data; const want = ('00' + (Math.round(c.legs[0].mh) % 360 || 360)).slice(-3) + '°'; return d.features.some(f => f.properties.kind === 'leg' && f.properties.label.indexOf(want) === 0); }));
    await page.uncheck('#plan-wind');
    await page.waitForFunction(() => !window.AlpiPlan.calc().windUsed, null, { timeout: 5000 }).catch(() => {});

    // Reihenfolge ändern, umkehren, löschen
    await page.click('#plan-wps .wp:nth-child(1) button[title="Nach unten"]');
    p = await plan(page);
    check('«Nach unten» tauscht die ersten beiden Punkte', /Grimsel/.test(p.wps[0].name) && p.wps[1].id === 'LSZB', p.wps.map(w => w.name));
    await page.click('#plan-wps .wp:nth-child(2) button[title="Nach oben"]');
    await page.click('#plan-reverse');
    p = await plan(page);
    check('«Umkehren» dreht die Route', p.wps[0].id === 'LSZS' && p.wps[2].id === 'LSZB', p.wps.map(w => w.name));
    await page.click('#plan-reverse');
    await page.click('#plan-wps .wp:nth-child(2) button[title="Entfernen"]');
    p = await plan(page);
    check('Zwischenpunkt entfernt', p.wps.length === 2 && p.wps[0].id === 'LSZB' && p.wps[1].id === 'LSZS', p.wps.map(w => w.name));

    // Punkt auf der Karte wählen
    await page.click('#plan-pick');
    check('Auswahl auf der Karte eingeschaltet', await page.evaluate(() => document.body.classList.contains('picking') && document.getElementById('plan-pick').getAttribute('aria-pressed') === 'true'));
    const spot = await page.evaluate(() => { const m = window.AlpiNavApp.map, q = m.project([8.6, 46.72]), b = m.getContainer().getBoundingClientRect(); return { x: q.x + b.left, y: q.y + b.top }; });
    await page.mouse.click(spot.x, spot.y);
    await page.waitForTimeout(300);
    p = await plan(page);
    check('Klick auf die Karte setzt einen Wegpunkt am Ende', p.wps.length === 3 && Math.abs(p.wps[2].lon - 8.6) < 0.02 && Math.abs(p.wps[2].lat - 46.72) < 0.02, p.wps[2]);
    check('Kein Fenster der Karte beim Setzen', await page.evaluate(() => !document.querySelector('.maplibregl-popup')));
    await page.keyboard.press('Escape');
    check('Esc beendet die Auswahl', await page.evaluate(() => !document.body.classList.contains('picking')));
    await page.click('#plan-wps .wp:nth-child(3) button[title="Nach oben"]');
    p = await plan(page);
    check('Gesetzter Punkt als Zwischenpunkt eingereiht', p.wps.length === 3 && p.wps[2].id === 'LSZS' && Math.abs(p.wps[1].lon - 8.6) < 0.02, p.wps.map(w => w.name));

    // Wegpunkt anklicken und ziehen
    const mk = await page.evaluate(() => { const r = document.querySelectorAll('.wp-marker')[1].getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await page.mouse.click(mk.x, mk.y);
    await page.waitForSelector('.maplibregl-popup', { timeout: 3000 }).catch(() => {});
    const pop = await text(page, '.maplibregl-popup');
    check('Klick auf eine Marke zeigt den Wegpunkt', /Wegpunkt 2 der Route/.test(pop || '') && /Aus der Route entfernen/.test(pop || ''), pop);
    await page.evaluate(() => window.AlpiNavApp.closePopup());
    const before = (await plan(page)).wps[1];
    await page.mouse.move(mk.x, mk.y); await page.mouse.down(); await page.mouse.move(mk.x + 20, mk.y - 10, { steps: 4 }); await page.mouse.move(mk.x + 60, mk.y - 40, { steps: 6 }); await page.mouse.up();
    await page.waitForTimeout(500);
    const after = (await plan(page)).wps[1];
    check('Ziehen verschiebt den Wegpunkt', Math.abs(after.lon - before.lon) > 0.005 || Math.abs(after.lat - before.lat) > 0.005, { before, after });
    check('Nach dem Ziehen öffnet sich kein Fenster', await page.evaluate(() => !document.querySelector('.maplibregl-popup')));

    // Griff in der Mitte eines Abschnitts: ziehen fügt dort einen Wegpunkt ein
    await settle(page);
    const midAt = () => page.evaluate(() => Array.from(document.querySelectorAll('.wp-mid')).map(n => { const r = n.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
      return { leg: +n.getAttribute('data-leg'), off: n.classList.contains('off'), x, y, w: Math.round(r.width), top: document.elementFromPoint(x, y) === n }; }));
    let mids = await midAt();
    check('Jeder Abschnitt trägt in seiner Mitte einen Griff zum Ziehen', mids.length === 2 && mids.every(m => !m.off && m.w >= 12) && mids[0].top, mids);
    check('Hinweis zum Ziehen steht unter der Liste', await page.evaluate(() => { const h = document.getElementById('plan-drag-hint'); return !h.hidden && /ziehen/i.test(h.textContent); }), await text(page, '#plan-drag-hint'));
    const p3 = await plan(page), h0 = mids[0];
    await page.mouse.click(h0.x, h0.y);
    await page.waitForTimeout(300);
    check('Griff nur angeklickt: kein neuer Punkt und kein Fenster', (await plan(page)).wps.length === 3 && await page.evaluate(() => !document.querySelector('.maplibregl-popup')));
    await page.mouse.move(h0.x, h0.y); await page.mouse.down(); await page.mouse.move(h0.x + 8, h0.y + 14, { steps: 4 }); await page.mouse.move(h0.x + 30, h0.y + 70, { steps: 8 });
    const live = await page.evaluate(() => { const f = window.AlpiNavApp.map.getSource('plan').serialize().data.features; return [f.length, f[0].geometry.coordinates.length, document.querySelector('.wp-mid.dragging') ? 1 : 0]; });
    await page.mouse.up();
    await page.waitForTimeout(600);
    p = await plan(page);
    check('Beim Ziehen des Griffs läuft die Kurslinie schon über den neuen Punkt', live.join() === '1,4,1', live);
    check('Losgelassen: ein neuer Wegpunkt zwischen Start und dem bisherigen zweiten Punkt', p.wps.length === 4 && p.wps[0].id === 'LSZB' && p.wps[3].id === 'LSZS' && p.wps[2].lon === p3.wps[1].lon && p.wps[2].lat === p3.wps[1].lat &&
      p.wps[1].lat < (p3.wps[0].lat + p3.wps[1].lat) / 2 - 0.01 && Math.abs(p.wps[1].lon - (p3.wps[0].lon + p3.wps[1].lon) / 2) < 0.3, p.wps);
    check('Die Marken sind neu nummeriert, jeder der drei Abschnitte hat seinen Griff', await page.evaluate(() => Array.from(document.querySelectorAll('.wp-marker')).map(n => n.textContent).join('') === '1234' && document.querySelectorAll('.wp-mid').length === 3) &&
      await page.evaluate(() => !document.querySelector('.maplibregl-popup')));

    // Liste am Griff umsortieren
    const rows = () => page.evaluate(() => Array.from(document.querySelectorAll('#plan-wps li.wp')).map(li => { const g = li.querySelector('.wp-grip').getBoundingClientRect(), r = li.getBoundingClientRect(); return { x: g.left + g.width / 2, y: g.top + g.height / 2, mid: r.top + r.height / 2, h: r.height, name: li.querySelector('.wp-name').value }; }));
    await page.evaluate(() => document.querySelector('#plan-wps li.wp').scrollIntoView({ block: 'center' }));
    let rw = await rows();
    const newName = rw[1].name;
    await page.mouse.move(rw[1].x, rw[1].y); await page.mouse.down(); await page.mouse.move(rw[1].x, rw[1].y + 12, { steps: 3 }); await page.mouse.move(rw[1].x, rw[2].mid + 8, { steps: 8 });
    const sorting = await page.evaluate(() => [document.body.classList.contains('sorting-wps'), !!document.querySelector('#plan-wps li.wp.sorting'), Array.from(document.querySelectorAll('#plan-wps li.wp .wp-name')).map(n => n.value)]);
    await page.mouse.up();
    await page.waitForTimeout(400);
    p = await plan(page);
    check('Zeile am Griff nach unten gezogen: die Nachbarzeile rückt schon beim Ziehen nach', sorting[0] && sorting[1] && sorting[2][2] === newName, sorting);
    check('Losgelassen: die Reihenfolge der Route ist geändert, Liste und Marken stimmen überein', p.wps.length === 4 && p.wps[2].name === newName && p.wps[1].lon === p3.wps[1].lon && p.wps[0].id === 'LSZB' && p.wps[3].id === 'LSZS' &&
      await page.evaluate(() => !document.body.classList.contains('sorting-wps') && !document.querySelector('#plan-wps li.wp.sorting') && Array.from(document.querySelectorAll('#plan-wps li.wp')).map(li => li.getAttribute('data-i')).join('') === '0123'), p.wps.map(w => w.name));
    rw = await rows();
    await page.mouse.move(rw[2].x, rw[2].y); await page.mouse.down(); await page.mouse.move(rw[2].x, rw[2].y - 12, { steps: 3 }); await page.mouse.move(rw[2].x, rw[1].mid - 8, { steps: 8 }); await page.mouse.up();
    await page.waitForTimeout(400);
    p = await plan(page);
    check('Und wieder nach oben gezogen', p.wps[1].name === newName && p.wps[2].lon === p3.wps[1].lon, p.wps.map(w => w.name));
    rw = await rows();
    await page.mouse.move(rw[0].x, rw[0].y); await page.mouse.down(); await page.mouse.up();
    await page.waitForTimeout(200);
    check('Griff nur angeklickt: die Reihenfolge bleibt', (await plan(page)).wps.map(w => w.name).join('|') === p.wps.map(w => w.name).join('|'));
    await page.click('#plan-wps .wp:nth-child(2) button[title="Entfernen"]');          // der eingefügte Punkt geht wieder, die Route ist wie zuvor
    p = await plan(page);
    check('Der eingefügte Punkt lässt sich wieder entfernen', p.wps.length === 3 && p.wps[1].lon === p3.wps[1].lon && p.wps[1].lat === p3.wps[1].lat, p.wps.map(w => w.name));

    // Knopf im Fenster eines Flugplatzes
    await page.evaluate(() => { const a = window.AlpiNavApp.data.airports.find(x => x.icao === 'LSZG'); window.AlpiNavApp.openAirport(a); });
    await page.waitForSelector('.maplibregl-popup .pop-actions button', { timeout: 10000 });
    const btnText = await page.evaluate(() => Array.from(document.querySelectorAll('.maplibregl-popup .pop-actions button')).map(b => b.textContent));
    await page.evaluate(() => Array.from(document.querySelectorAll('.maplibregl-popup .pop-actions button')).find(b => /Zur Route/.test(b.textContent)).click());
    p = await plan(page);
    check('«Zur Route hinzufügen» im Flugplatz-Fenster', btnText.some(t => /Zur Route hinzufügen/.test(t)) && p.wps.length === 4 && p.wps[3].id === 'LSZG', { btnText, wps: p.wps.map(w => w.name) });
    await page.evaluate(() => window.AlpiNavApp.closePopup());
    check('Wetterfarbe am Wegpunkt mit METAR', await page.evaluate(() => { const c = document.querySelector('#plan-wps .wp:nth-child(1) .cat'); return !!c && c.getAttribute('data-c') === 'X'; }));

    // Koordinaten
    const coords = await page.evaluate(() => { const P = window.AlpiPlan.parseCoord, f = c => c ? [+c.lon.toFixed(3), +c.lat.toFixed(3)] : null; return [f(P('4634N00820E')), f(P('2600000 1200000')), f(P('46°34\'12"N 8°20\'00"E')), f(P('46.57, 8.33')), f(P('8.33 46.57')), f(P('Grimsel'))]; });
    console.log('        Koordinaten:', JSON.stringify(coords));
    check('Koordinaten in vier Schreibweisen', coords[0][0] === 8.333 && coords[0][1] === 46.567 && Math.abs(coords[1][0] - 7.439) < 0.002 && Math.abs(coords[1][1] - 46.951) < 0.002 && coords[2][1] === 46.57 && coords[3][0] === 8.33 && coords[4][1] === 46.57 && coords[5] === null, coords);
    await addBySearch(page, '4634N00820E', 'Koordinate');
    p = await plan(page);
    check('Koordinate über das Suchfeld als Wegpunkt', p.wps.length === 5 && Math.abs(p.wps[4].lon - 8.3333) < 0.001 && Math.abs(p.wps[4].lat - 46.5667) < 0.001, p.wps[4]);
    await addBySearch(page, 'Testalp');
    p = await plan(page);
    check('Treffer von swisstopo als Wegpunkt', p.wps.length === 6 && p.wps[5].name === 'Testalp', p.wps[5]);
    await page.click('#plan-wps .wp:nth-child(6) button[title="Entfernen"]');
    await page.click('#plan-wps .wp:nth-child(5) button[title="Entfernen"]');

    // Speichern, neu, laden, löschen
    await page.fill('#plan-name', 'Engadin über die Alpen');
    await page.click('#plan-save');
    await page.waitForFunction(() => /gespeichert/.test(document.getElementById('plan-feedback').textContent), null, { timeout: 5000 }).catch(() => {});
    const saved = await page.evaluate(() => ({ fb: document.getElementById('plan-feedback').textContent, rows: Array.from(document.querySelectorAll('#plan-saved .saved-row')).map(r => r.textContent + (r.classList.contains('current') ? ' [AKTIV]' : '')), store: JSON.parse(localStorage.getItem('alpinav.routes') || '[]').length }));
    console.log('        Gespeichert:', JSON.stringify(saved));
    check('Route gespeichert und in der Liste', /«Engadin über die Alpen» gespeichert auf diesem Gerät/.test(saved.fb) && saved.rows.length === 1 && /Engadin über die Alpen/.test(saved.rows[0]) && /4 Punkte/.test(saved.rows[0]) && /\[AKTIV\]/.test(saved.rows[0]) && saved.store === 1, saved);
    await page.click('#plan-new');
    p = await plan(page);
    check('«Neu» leert den Planer, Einstellungen des Flugzeugs bleiben', p.wps.length === 0 && p.tas === 100 && await page.evaluate(() => document.getElementById('plan-card').hidden), p);
    await page.click('#plan-saved .saved-row .pick');
    await page.waitForTimeout(300);
    p = await plan(page);
    check('Gespeicherte Route wieder geladen', p.wps.length === 4 && p.name === 'Engadin über die Alpen' && p.wps[3].id === 'LSZG', p.wps.map(w => w.name));
    await waitCalc(page);

    // Export
    const grab = async (sel) => { const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }), page.click(sel)]); return { name: dl.suggestedFilename(), body: fs.readFileSync(await dl.path(), 'utf8') }; };
    const fpl = await grab('#plan-export [data-format="fpl"]');
    check('Export Garmin FPL', /\.fpl$/.test(fpl.name) && /<flight-plan xmlns="http:\/\/www8\.garmin\.com\/xmlschemas\/FlightPlan\/v1">/.test(fpl.body) && (fpl.body.match(/<route-point>/g) || []).length === 4 && /<identifier>LSZB<\/identifier>/.test(fpl.body), fpl.name);
    const gpx = await grab('#plan-export [data-format="gpx"]');
    check('Export GPX mit Route', /\.gpx$/.test(gpx.name) && /<rte>/.test(gpx.body) && (gpx.body.match(/<rtept /g) || []).length === 4, gpx.name);
    const kml = await grab('#plan-export [data-format="kml"]');
    check('Export KML', /\.kml$/.test(kml.name) && /<LineString>/.test(kml.body), kml.name);
    const jsn = await grab('#plan-export [data-format="json"]');
    check('Export JSON', /\.json$/.test(jsn.name) && JSON.parse(jsn.body).wps.length === 4, jsn.name);
    check('Rückmeldung nach dem Export', /Datei .*\.json erstellt/.test(await text(page, '#plan-feedback')), await text(page, '#plan-feedback'));
    const ff = await page.evaluate(() => { const a = document.getElementById('plan-foreflight'); a.addEventListener('click', e => e.preventDefault()); a.click(); return a.href; });
    check('ForeFlight-Link mit der Route', /^foreflightmobile:\/\/maps\/search\?q=LSZB/.test(ff) && /LSZG/.test(ff), ff);
    await page.click('#plan-copy');
    await page.waitForFunction(() => /Routentext/.test(document.getElementById('plan-feedback').textContent), null, { timeout: 3000 }).catch(() => {});
    check('Routentext für Flugplan und andere Apps', /Routentext.*LSZB .*LSZS .*LSZG/.test(await text(page, '#plan-feedback')), await text(page, '#plan-feedback'));

    // Import
    await page.click('#plan-new');
    const tmp = path.join(OUT, 'import-test.gpx'); fs.writeFileSync(tmp, gpx.body);
    await page.setInputFiles('#plan-import', tmp);
    await page.waitForFunction(() => window.AlpiPlan.get().wps.length === 4, null, { timeout: 5000 }).catch(() => {});
    p = await plan(page);
    check('GPX wieder eingelesen', p.wps.length === 4 && p.wps[0].id === 'LSZB' && /eingelesen/.test(await text(page, '#plan-feedback')), { wps: p.wps.map(w => w.name), fb: await text(page, '#plan-feedback') });
    const tmp2 = path.join(OUT, 'import-test.fpl'); fs.writeFileSync(tmp2, fpl.body);
    await page.click('#plan-new');
    await page.setInputFiles('#plan-import', tmp2);
    await page.waitForFunction(() => window.AlpiPlan.get().wps.length === 4, null, { timeout: 5000 }).catch(() => {});
    check('Garmin FPL wieder eingelesen', (await plan(page)).wps.length === 4);
    const bad = path.join(OUT, 'import-test.txt'); fs.writeFileSync(bad, 'kein Routenformat');
    await page.setInputFiles('#plan-import', bad);
    await page.waitForTimeout(400);
    check('Unlesbare Datei wird abgelehnt, die Route bleibt', /feedback bad/.test(await page.evaluate(() => document.getElementById('plan-feedback').className)) && (await plan(page)).wps.length === 4, await text(page, '#plan-feedback'));

    // Route löschen (zweimal klicken)
    await page.click('#plan-saved .saved-row .icon-btn');
    check('Löschen fragt nach', /Löschen\?/.test(await text(page, '#plan-saved .saved-row .icon-btn')));
    await page.click('#plan-saved .saved-row .icon-btn');
    await page.waitForFunction(() => !document.querySelector('#plan-saved .saved-row'), null, { timeout: 3000 }).catch(() => {});
    check('Gespeicherte Route gelöscht', await page.evaluate(() => !document.querySelector('#plan-saved .saved-row') && JSON.parse(localStorage.getItem('alpinav.routes') || '[]').length === 0));

    // GAFOR-Route in den Planer übernehmen
    await page.click('#tabbtn-gafor');
    await page.evaluate(() => window.AlpiNavApp.selectRoute('43', { fly: false }));
    check('Bei gewählter GAFOR-Route tritt die Profilkarte des Plans zurück', await page.evaluate(() => document.getElementById('plan-card').hidden && !document.getElementById('route-card').hidden));
    await page.evaluate(() => Array.from(document.querySelectorAll('#route-card .rc-actions button')).find(b => /Routenplaner/.test(b.textContent)).click());
    await page.waitForTimeout(400);
    p = await plan(page);
    const r43 = await page.evaluate(() => { const r = window.AlpiNavApp.routeById['43']; return { n: r.wps.length, ref: r.ref_ft, name: r.name, sel: window.AlpiNavApp.selectedRoute() }; });
    console.log('        GAFOR 43:', JSON.stringify({ name: p.name, alt: p.alt, wps: p.wps.map(w => w.name) }));
    check('GAFOR-Route 43 im Planer: Wegpunkte, Name und Höhe über der Referenzhöhe', p.wps.length === r43.n && p.name.indexOf('43 ') === 0 && p.alt >= r43.ref + 1000 && p.alt < r43.ref + 1600 && await page.evaluate(() => !document.getElementById('tab-plan').hidden), { p, r43 });
    check('Eigene Route hat Vorrang: GAFOR-Auswahl aufgehoben, Profilkarte des Plans sichtbar', r43.sel === null && await page.evaluate(() => !document.getElementById('plan-card').hidden && document.getElementById('route-card').hidden));
    await waitCalc(page);
    await settle(page);
    await shot(page, '41-plan-gafor');

    // Der Entwurf übersteht das Neuladen
    await page.waitForTimeout(500);
    await page.reload();
    await page.waitForFunction(() => window.AlpiNavApp && window.AlpiNavApp.map && window.AlpiNavApp.map.loaded() && document.getElementById('splash').hidden, null, { timeout: 60000 });
    await page.waitForFunction(() => window.AlpiPlan && window.AlpiPlan.get().wps.length > 0, null, { timeout: 5000 }).catch(() => {});
    const again = await plan(page);
    check('Entwurf nach dem Neuladen wieder da', again.wps.length === p.wps.length && again.name === p.name && await page.evaluate(() => document.querySelectorAll('.wp-marker').length) === p.wps.length, again.wps.length);

    const errs = log.errors.filter(e => !ignore(e));
    check('Keine Fehler in der Konsole', errs.length === 0, errs.slice(0, 6));
    await browser.close();
  }

  // Schmaler Bildschirm: Punkt wählen schliesst das Blatt und öffnet es danach wieder
  {
    const { browser, page, log } = await open({ mapterhorn: 'aws', viewport: { width: 390, height: 780 }, touch: true });
    await settle(page);
    await page.click('#tabbtn-plan');
    await page.waitForTimeout(350);
    await addBySearch(page, 'LSZH', 'Flugplatz');
    await page.click('#plan-pick');
    await page.waitForTimeout(400);
    check('Schmal: Blatt zu, Hinweis sichtbar', await page.evaluate(() => document.getElementById('panel').classList.contains('closed') && !document.getElementById('notice').hidden && /Tippe auf die Karte/.test(document.getElementById('notice-text').textContent)));
    await page.touchscreen.tap(195, 330);
    await page.waitForTimeout(600);
    const st = await page.evaluate(() => ({ n: window.AlpiPlan.get().wps.length, open: !document.getElementById('panel').classList.contains('closed'), tab: !document.getElementById('tab-plan').hidden, notice: document.getElementById('notice').hidden, pick: document.body.classList.contains('picking') }));
    check('Schmal: Tipp setzt den Punkt und das Blatt kommt zurück', st.n === 2 && st.open && st.tab && st.notice && !st.pick, st);
    await page.evaluate(() => window.AlpiNavApp.setPanel(false));
    await page.waitForFunction(() => window.AlpiPlan.calc().profile, null, { timeout: 60000 }).catch(() => {});
    await settle(page);
    const fit = await page.evaluate(() => { const c = document.getElementById('plan-card').getBoundingClientRect(); return { l: c.left, r: c.right, w: window.innerWidth, hidden: document.getElementById('plan-card').hidden, over: document.documentElement.scrollWidth > window.innerWidth }; });
    check('Schmal: Profilkarte passt in die Breite', !fit.hidden && fit.l >= 0 && fit.r <= fit.w && !fit.over, fit);
    await shot(page, '42-plan-schmal');
    await page.click('#tabbtn-plan');
    await page.waitForTimeout(400);
    const over = await page.evaluate(() => { const b = document.getElementById('tab-plan'); return { sw: b.scrollWidth, cw: b.clientWidth }; });
    check('Schmal: Planer ohne Querrollen', over.sw <= over.cw + 1, over);
    await shot(page, '43-plan-schmal-blatt');
    const errs = log.errors.filter(e => !ignore(e));
    check('Schmal: keine Fehler in der Konsole', errs.length === 0, errs.slice(0, 6));
    await browser.close();
  }

  // Dunkle Darstellung
  {
    const { browser, page } = await open({ mapterhorn: 'aws', dark: true });
    await settle(page);
    await page.click('#tabbtn-plan');
    await addBySearch(page, 'LSGS', 'Flugplatz');
    await addBySearch(page, 'Simplonpass', 'Pass');
    await addBySearch(page, 'LSZL', 'Flugplatz');
    await waitCalc(page);
    await settle(page);
    await shot(page, '44-plan-dunkel');
    check('Dunkel: Route gerechnet', (await plan(page)).legs.length === 2);
    await browser.close();
  }

  console.log(fails.length ? '\n' + fails.length + ' Prüfung(en) fehlgeschlagen:\n - ' + fails.join('\n - ') : '\nAlle Prüfungen bestanden.');
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
