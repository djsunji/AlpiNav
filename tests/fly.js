/* Flugmodus im Browser prüfen: node tests/fly.js
 * Kartendienste und Wetter sind durch feste Antworten ersetzt (siehe harness.js), die Geländehöhen kommen von den offenen AWS-Kacheln.
 * Die Flugzeit wird von Hand vorgestellt (AlpiFly.advance), in kleinen Stücken, damit die Höhenkacheln dazwischen nachladen können. */
'use strict';
const path = require('path');
const { open, settle } = require('./harness');
const OUT = path.join(__dirname, 'out');
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + '.png') });
const M2FT = 3.28084;

(async () => {
  const only = process.argv[2] || '';             // node tests/fly.js frei | route | handy: nur diesen Teil prüfen
  const want = n => !only || only.split(',').includes(n);
  const fails = [];
  const check = (name, cond, extra) => { if (!cond) { fails.push(name); console.log('FEHLER  ' + name, extra === undefined ? '' : extra); } else console.log('ok      ' + name); };
  const ignore = t => /Failed to load resource|net::ERR_FAILED|ERR_BLOCKED_BY_CLIENT|registered handler/.test(t);
  const state = page => page.evaluate(() => window.AlpiFly.state());
  const text = (page, sel) => page.evaluate(s => { const n = document.querySelector(s); return n ? n.textContent : null; }, sel);
  const running = page => page.waitForFunction(() => window.AlpiFly.running(), null, { timeout: 30000 });
  const cam = page => page.evaluate(() => { const m = window.AlpiNavApp.map, t = m.getTerrain(); return { zoom: m.getZoom(), pitch: m.getPitch(), bearing: m.getBearing(), roll: m.getRoll(), fov: m.getVerticalFieldOfView(), maxPitch: m.getMaxPitch(),
    exag: t ? t.exaggeration : null, center: [m.getCenter().lng, m.getCenter().lat], pan: m.dragPan.isEnabled(), zoomH: m.scrollZoom.isEnabled(), keyb: m.keyboard.isEnabled(), rot: m.dragRotate.isEnabled(),
    w: JSON.stringify(m.getPaintProperty('route-line-gafor', 'line-width')), flying: document.body.classList.contains('flying'), hud: !document.getElementById('hud').hidden }; });
  /* seconds Flugzeit vorstellen; each(state) nach jedem Stück. Hält an, wenn ein Dialog erscheint oder der Flug endet. */
  const flyFor = async (page, seconds, each, chunk = 4) => {
    let st = null;
    for (let t = 0; t < seconds; t += chunk) {
      st = await page.evaluate(c => { window.AlpiFly.advance(c); return window.AlpiFly.state(); }, Math.min(chunk, seconds - t));
      if (!st) return null;
      if (each) each(st);
      if (st.shade) return st;
      await page.waitForTimeout(20);
    }
    return st;
  };
  const key = async (page, k, hold) => { await page.keyboard.down(k); if (hold) await hold(); await page.keyboard.up(k); };
  const tab = (page, id) => page.evaluate(t => window.AlpiNavApp.setTab(t), id);          // ein Klick auf den offenen Reiter würde das Bedienfeld zuklappen
  const SMALL = { width: 560, height: 420 }, BIG = { width: 1280, height: 800 };          // lange Flüge im kleinen Fenster: das Zeichnen ohne Grafikkarte ist langsam

  /* ---------- 1. Freier Flug ab Kartenmitte, Tasten, Pause, Blick, Zeitraffer, Gelände, Ende ---------- */
  if (want('frei') || want('route')) {
    const { browser, page, log } = await open({ mapterhorn: 'aws', viewport: { width: 1280, height: 800 } });
    await settle(page);
    let st, c;
    if (want('frei')) {
    await page.evaluate(() => window.AlpiNavApp.map.jumpTo({ center: [7.62, 46.74], zoom: 10.6, bearing: 135, pitch: 45 }));
    await settle(page);
    const before = await cam(page);
    await page.click('#tabbtn-flug');
    const hashBefore = await page.evaluate(() => { return new Promise(res => setTimeout(() => res(location.hash), 600)); });
    check('Bedienfeld «Flug»: drei Startarten, Flugplätze und Routen zur Wahl', await page.evaluate(() => document.querySelectorAll('#fly-from input[type="radio"]').length === 3
      && document.querySelectorAll('#fly-airport option').length === window.AlpiNavApp.data.airports.length && document.querySelectorAll('#fly-route option').length === window.AlpiNavApp.data.routes.length + 1
      && document.querySelector('#fly-from input[value="map"]').checked));
    check('Ohne geplante Route sagt die Auswahl, dass der Planer leer ist', /Planer ist leer/.test(await text(page, '#fly-route option[value="plan"]')));
    await page.fill('#fly-alt', '7500'); await page.fill('#fly-speed', '120');
    await page.click('#fly-start');
    await running(page);
    const firstNote = await text(page, '.hud-info .next');
    st = await state(page); c = await cam(page);
    console.log('        Start:', JSON.stringify({ lon: +st.lon.toFixed(4), lat: +st.lat.toFixed(4), ft: Math.round(st.alt * M2FT), hdg: st.hdg, spd: st.spd, ground: st.ground && Math.round(st.ground) }), JSON.stringify(c));
    check('Flug gestartet: Kartenmitte, Blickrichtung, gewählte Höhe und Fahrt', Math.abs(st.lon - 7.62) < 0.02 && Math.abs(st.lat - 46.74) < 0.02 && Math.abs(st.alt * M2FT - 7500) < 5 && Math.abs(st.hdg - 135) < 0.5 && st.spd === 120 && !st.route && !st.ap, st);
    check('Geländehöhe am Start bekannt (Thunersee, rund 560 m)', st.ground !== null && st.ground > 500 && st.ground < 700, st.ground);
    check('Oberfläche im Flug: Bedienfeld, Leiste und Kartenknöpfe weg, Anzeige da', c.flying && c.hud && await page.evaluate(() => ['.rail', '.panel', '.topbar', '.dock', '.readout'].every(s => { const n = document.querySelector(s); return !n || getComputedStyle(n).display === 'none'; })));
    check('Karte im Flug: keine Mausbedienung, Gelände ohne Überhöhung, flacher Blick von hinten', !c.pan && !c.zoomH && !c.keyb && !c.rot && c.exag === 1 && Math.abs(c.pitch - 82) < 0.01 && Math.abs(c.fov - 50) < 0.01 && Math.abs(c.bearing - 135) < 0.5, c);
    check('Routenlinien im Flug schmaler', c.w !== before.w, c.w);
    check('Anzeige: Kurs, Fahrt, Höhe, Höhe über Grund', /^135°$/.test(await text(page, '.hud-tape svg > text')) && (await text(page, '.hud-spd b')) === '120' && (await text(page, '.hud-alt b')) === '7’500'
      && /ft über Grund/.test(await text(page, '.hud-alt')) && /222 km\/h/.test(await text(page, '.hud-spd')), [await text(page, '.hud-tape svg > text'), await text(page, '.hud-spd'), await text(page, '.hud-alt')]);
    check('Markante Punkte ringsum: links Interlaken, voraus Spiez, rechts Stockhorn', st.cues && st.cues.l && st.cues.l.name === 'Interlaken' && st.cues.a && st.cues.a.name === 'Spiez' && st.cues.r && st.cues.r.name === 'Stockhorn'
      && /Interlaken/.test(await text(page, '.hud-info .cues')) && /Spiez/.test(await text(page, '.hud-info .cues .ahead')), st.cues);
    check('Hinweiszeile erklärt zuerst die Steuerung', /Pfeiltasten steuern/.test(firstNote), firstNote);
    check('Kein Autopilot-Knopf im freien Flug', await page.evaluate(() => document.getElementById('hud-ap').hidden));

    // Kurven
    await key(page, 'ArrowRight', () => flyFor(page, 3, null, 1));
    let s2 = await state(page), c2 = await cam(page);
    check('Pfeil rechts: Rechtskurve mit 30° Querlage, Kurs nimmt zu', s2.hdg > st.hdg + 5 && s2.hdg < st.hdg + 40, [st.hdg, s2.hdg, s2.bank]);
    await page.keyboard.down('ArrowRight'); await flyFor(page, 1.5, null, 0.5);
    s2 = await state(page); c2 = await cam(page);
    check('Querlage rechts: Kamera neigt sich mit (Horizont steigt rechts an), das Flugzeug zeigt den Rest', Math.abs(s2.bank - 30) < 0.5 && Math.abs(c2.roll - 10.5) < 0.3
      && /rotate\(19\.5deg\)/.test(await page.evaluate(() => document.querySelector('.hud-plane').style.transform)), [s2.bank, c2.roll, await page.evaluate(() => document.querySelector('.hud-plane').style.transform)]);
    await page.keyboard.up('ArrowRight'); await flyFor(page, 2, null, 0.5);
    s2 = await state(page);
    check('Taste los: das Flugzeug richtet sich wieder auf', Math.abs(s2.bank) < 0.5, s2.bank);
    const hdgR = s2.hdg;
    await key(page, 'ArrowLeft', () => flyFor(page, 3, null, 1)); await flyFor(page, 1, null, 0.5);
    s2 = await state(page);
    check('Pfeil links: Linkskurve, Kurs nimmt ab', s2.hdg < hdgR - 5, [hdgR, s2.hdg]);

    // Steigen und Sinken
    const alt0 = s2.alt;
    await key(page, 'ArrowDown', () => flyFor(page, 6, null, 1));
    s2 = await state(page);
    check('Pfeil nach unten (ziehen): Steigen', s2.alt > alt0 + 20 && s2.vs > 5, [alt0, s2.alt, s2.vs]);
    check('Anzeige zeigt das Steigen', /↑/.test(await text(page, '.hud-alt')), await text(page, '.hud-alt'));
    await flyFor(page, 3, null, 1);
    const alt1 = (await state(page)).alt;
    await key(page, 'ArrowUp', () => flyFor(page, 6, null, 1));
    s2 = await state(page);
    check('Pfeil nach oben (drücken): Sinken', s2.alt < alt1 - 20 && s2.vs < -5, [alt1, s2.alt, s2.vs]);
    await flyFor(page, 3, null, 1);

    // Fahrt
    await page.keyboard.press('+'); await page.keyboard.press('+');
    check('Plus: schneller', (await state(page)).spd === 130);
    await page.keyboard.press('-');
    check('Minus: langsamer', (await state(page)).spd === 125);
    await page.click('#hud-slow');
    check('Knopf «langsamer»: auf Zehner gerundet', (await state(page)).spd === 115, (await state(page)).spd);

    // Pause
    await page.keyboard.press(' ');
    s2 = await state(page);
    await page.waitForTimeout(700);
    let s3 = await state(page);
    check('Leertaste: Pause, das Flugzeug bleibt stehen', s2.paused && s3.paused && s3.lon === s2.lon && s3.lat === s2.lat && s3.flown === s2.flown, [s2.flown, s3.flown]);
    check('Anzeige «PAUSE»', (await text(page, '.hud-alert')) === 'PAUSE' && await page.evaluate(() => !document.querySelector('.hud-alert').hidden && document.getElementById('hud-pause').getAttribute('aria-pressed') === 'true'));
    await settle(page, 20000);
    await shot(page, '80-flug-aussen');

    // Blick
    await page.keyboard.press('c');
    await page.waitForTimeout(300);
    c2 = await cam(page); s2 = await state(page);
    check('Taste C: Blick aus dem Cockpit', s2.view === 'cockpit' && Math.abs(c2.pitch - 86) < 0.01 && await page.evaluate(() => document.querySelector('.hud-plane').classList.contains('cockpit') && document.getElementById('hud-view').textContent === 'Aussen'), [s2.view, c2.pitch]);
    await settle(page, 20000);
    await shot(page, '81-flug-cockpit');
    check('Der gewählte Blick bleibt für den nächsten Flug gemerkt', await page.evaluate(() => (JSON.parse(localStorage.getItem('alpinav.fly') || '{}')).view === 'cockpit' && document.querySelector('#fly-view button[data-view="cockpit"]').getAttribute('aria-pressed') === 'true'));
    await page.click('#hud-view');
    check('Knopf «Aussen»: zurück hinter das Flugzeug', (await state(page)).view === 'chase');
    await page.keyboard.press(' ');
    check('Leertaste: weiter', !(await state(page)).paused);

    // Zeitraffer
    await page.keyboard.press('t');
    check('Taste T: Zeitraffer 2-fach', (await state(page)).warp === 2 && (await text(page, '#hud-warp')) === '2×');
    await page.click('#hud-warp'); await page.click('#hud-warp');
    check('Zeitraffer bis 8-fach', (await state(page)).warp === 8);
    await page.waitForTimeout(400);
    check('Anzeige nennt den Zeitraffer', /Zeitraffer 8×/.test(await text(page, '.hud-spd')), await text(page, '.hud-spd'));
    await page.click('#hud-warp');
    check('Danach wieder normale Zeit', (await state(page)).warp === 1);

    // Gelände: das Flugzeug kommt nie tiefer als 45 m über Grund
    await page.evaluate(() => window.AlpiFly.set({ lon: 7.62, lat: 46.70, alt: 300, hdg: 180, bank: 0 }));
    let low = 1e9;
    await flyFor(page, 40, s => { if (s.ground !== null) low = Math.min(low, s.alt - s.ground); }, 1);
    s2 = await state(page);
    console.log('        tiefster Abstand zum Gelände:', low.toFixed(1), 'm; Höhe', Math.round(s2.alt), 'm, Grund', Math.round(s2.ground), 'm');
    check('Unter dem Gelände gestartet: das Flugzeug bleibt 45 m über Grund', low > 44 && low < 80, low);
    check('Warnung «GELÄNDE» und rote Höhe über Grund', (await text(page, '.hud-alert')) === 'GELÄNDE' && await page.evaluate(() => document.querySelector('.hud-alt .sub.bad') !== null), await text(page, '.hud-alert'));

    // Adresszeile bleibt im Flug in Ruhe
    check('Adresszeile bleibt im Flug, wie sie war', await page.evaluate(() => location.hash) === hashBefore && /^#10\.6\//.test(hashBefore), [hashBefore, await page.evaluate(() => location.hash)]);

    // Ende
    const last = await state(page);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !window.AlpiFly.running());
    c = await cam(page);
    console.log('        nach dem Flug:', JSON.stringify(c));
    check('Esc beendet den Flug: Oberfläche wieder da', !c.flying && !c.hud && await page.evaluate(() => getComputedStyle(document.querySelector('.rail')).display !== 'none' && getComputedStyle(document.querySelector('.panel')).display !== 'none'));
    check('Karte wieder wie vorher bedienbar', c.pan && c.zoomH && c.keyb && c.rot && c.exag === before.exag && Math.abs(c.fov - before.fov) < 0.01 && c.maxPitch === before.maxPitch && Math.abs(c.roll) < 0.01 && c.pitch <= 60.01 && c.w === before.w, [c, before.exag, before.fov, before.maxPitch]);
    check('Die Karte zeigt die Stelle, an der der Flug endete', await page.evaluate(p => { const m = window.AlpiNavApp.map, q = m.project(p), b = m.getContainer().getBoundingClientRect(); return q.x > 0 && q.y > 0 && q.x < b.width && q.y < b.height; }, [last.lon, last.lat]));
    check('Meldung mit der geflogenen Strecke', /Flug beendet nach \d+,\d NM\./.test(await text(page, '#fly-feedback')), await text(page, '#fly-feedback'));
    await page.evaluate(() => window.AlpiNavApp.map.panBy([40, 0], { animate: false }));
    await page.waitForTimeout(700);
    check('Adresszeile folgt der Karte wieder', /^#\d/.test(await page.evaluate(() => location.hash)) && await page.evaluate(() => location.hash) !== hashBefore, await page.evaluate(() => location.hash));
    check('Pfeiltasten bewegen nach dem Flug kein Flugzeug mehr', await page.evaluate(() => window.AlpiFly.state()) === null);

    /* ---------- 2. Start über einem Flugplatz ---------- */
    await page.check('#fly-from input[value="airport"]');
    await page.selectOption('#fly-airport', 'LSZS');
    check('Starthöhe ist nur für den Start ab Kartenmitte nötig', await page.evaluate(() => document.getElementById('fly-alt').disabled));
    await page.click('#fly-start');
    await running(page);
    st = await state(page);
    console.log('        über Samedan:', JSON.stringify({ ft: Math.round(st.alt * M2FT), hdg: st.hdg, ground: st.ground && Math.round(st.ground), view: st.view }));
    check('Start über Samedan: 1500 ft über dem Platz, in Pistenrichtung', Math.abs(st.lon - 9.884) < 0.01 && Math.abs(st.lat - 46.534) < 0.01 && Math.abs(st.alt * M2FT - 7100) < 60 && Math.abs(st.hdg - 29) < 0.5, st);
    check('Der zuletzt gewählte Blick gilt wieder', st.view === 'chase');
    // Rand des Fluggebiets
    await page.evaluate(() => window.AlpiFly.set({ lon: 11.27, lat: 46.9, alt: 3800, hdg: 90 }));
    st = await flyFor(page, 120, null, 3);
    check('Am Rand des Fluggebiets erscheint ein Hinweis', st && st.shade === 'edge' && /Rand der Karte/.test(await text(page, '.hud-shade h2')), st && st.shade);
    await shot(page, '82-flug-rand');
    await page.click('.hud-shade .btn.primary', { timeout: 120000 });          // wie unten: ohne Grafikkarte braucht der Klick am Ziel im Gebirge lange
    st = await state(page);
    check('«Umkehren»: Gegenkurs, der Flug geht weiter', st && !st.shade && Math.abs(st.hdg - 270) < 1 && st.lon < 11.3, st && [st.hdg, st.lon]);
    await flyFor(page, 8, null, 2);
    check('Nach dem Umkehren fliegt das Flugzeug vom Rand weg', (await state(page)).lon < 11.29 && !(await state(page)).shade);
    await page.click('#hud-exit');
    await page.waitForFunction(() => !window.AlpiFly.running());
    }

    /* ---------- 3. Geplante Route mit Autopilot abfliegen ---------- */
    if (want('route')) {
    await page.evaluate(() => {
      const d = window.AlpiNavApp.data, ap = id => d.airports.find(a => a.icao === id), pass = d.passes.find(p => p.name === 'Grimselpass');
      const wp = a => ({ name: a.name, id: a.icao, kind: 'airport', lon: a.lon, lat: a.lat, elev_m: a.elev_ft / 3.28084 });
      // kräftig steigen, damit die geplante Höhe vor dem Pass erreicht ist: die Flugbahn beginnt am Boden in Meiringen
      window.AlpiPlan.set({ name: 'Probeflug Grimsel', tas: 120, burn: 30, alt_ft: 8500, climb: 1500, sink: 1000, wps: [wp(ap('LSMM')), { name: pass.name, kind: 'pass', lon: pass.lon, lat: pass.lat, elev_m: pass.elev_m }, wp(ap('LSPU'))] });
    });
    check('Die Auswahl nennt jetzt die geplante Route', /Meine Route: Probeflug Grimsel/.test(await text(page, '#fly-route option[value="plan"]')), await text(page, '#fly-route option[value="plan"]'));
    await tab(page, 'plan');
    await page.click('#plan-fly');
    await running(page);
    st = await state(page);
    console.log('        Routenflug:', JSON.stringify({ route: st.route, len: +st.len.toFixed(1), ft: Math.round(st.alt * M2FT), ground: st.ground && Math.round(st.ground), bahn: st.path && Math.round(st.path), hdg: Math.round(st.hdg), spd: st.spd, ap: st.ap }));
    check('«Abfliegen» im Routenplaner startet am Boden des ersten Platzes mit Autopilot', st.route === 'Probeflug Grimsel' && st.ap && st.spd === 120 && Math.abs(st.lon - 8.109) < 0.01 && Math.abs(st.len - 37.5) < 3
      && st.ground !== null && Math.abs(st.alt - st.ground - 45) < 15 && st.path !== null && Math.abs(st.path - 1895 / M2FT) < 12, st);
    check('Am Platz gibt es keine Warnung wegen der Bodennähe', await page.evaluate(() => document.querySelector('.hud-alert').hidden), await text(page, '.hud-alert'));
    check('Kurs zeigt zum Grimselpass', Math.abs(st.hdg - 139) < 4, st.hdg);
    check('Autopilot-Knopf sichtbar und eingeschaltet', await page.evaluate(() => { const b = document.getElementById('hud-ap'); return !b.hidden && b.getAttribute('aria-pressed') === 'true'; }));
    await flyFor(page, 8, null, 2);
    check('Hinweiszeile: nächster Wegpunkt mit Distanz und Zeit', /→ Grimselpass · \d+(,\d)? NM · 0:\d\d/.test(await page.evaluate(() => { window.AlpiFly.advance(0.1); return new Promise(r => setTimeout(() => r(document.querySelector('.hud-info .next').textContent), 7600)); })), await text(page, '.hud-info .next'));
    check('Marke im Kursband zeigt zum Wegpunkt', await page.evaluate(() => document.querySelector('.hud-tape .bug').style.display !== 'none'));
    // Von Hand eingreifen und zurück zum Autopiloten
    await page.keyboard.down('ArrowLeft');
    const apNote = await page.evaluate(() => { window.AlpiFly.advance(0.2); return document.querySelector('.hud-info .next').textContent; });
    await flyFor(page, 6, null, 2); await page.keyboard.up('ArrowLeft');
    st = await state(page);
    check('Pfeiltaste übernimmt: Autopilot aus', st.ap === false && /Autopilot aus/.test(apNote) && await page.evaluate(() => document.getElementById('hud-ap').getAttribute('aria-pressed') === 'false'), [st.ap, apNote]);
    await flyFor(page, 10, null, 2);
    const offManual = (await state(page)).off;
    check('Von Hand neben der Route', offManual > 0.15, offManual);
    await page.keyboard.press('a');
    check('Taste A: Autopilot wieder ein', (await state(page)).ap === true);
    let maxOff = 0, minAgl = 1e9, top = 0, n = 0, endState = null, wasRaised = false;
    await page.setViewportSize(SMALL);
    endState = await flyFor(page, 1200, s => {
      n++; if (n > 8) maxOff = Math.max(maxOff, s.off);
      if (s.ground !== null && !s.near) minAgl = Math.min(minAgl, s.alt - s.ground);          // am Platz ist die Bahn mit Absicht tief
      top = Math.max(top, s.alt);
      if (s.raised) wasRaised = true;
    }, 8);
    await page.setViewportSize(BIG);
    console.log('        Autopilot: grösste Ablage', maxOff.toFixed(2), 'km, kleinster Abstand zum Gelände', Math.round(minAgl), 'm, höchste Höhe', Math.round(top * M2FT), 'ft, ausgewichen', wasRaised,
      '; am Ziel', endState && Math.round(endState.alt), 'm, Bahn', endState && Math.round(endState.path), 'm');
    check('Der Autopilot findet zurück und hält die Route (Ablage unter 400 m)', maxOff < 0.4, maxOff);
    check('Im Gebirge steigt er über die geplante Flugbahn, wo das Gelände zu nahe kommt, und bleibt über dem Boden', top * M2FT > 8490 && wasRaised && minAgl > 44, [top * M2FT, wasRaised, minAgl]);          // die Gerade führt über eine Felswand: steiler als der Steigflug, darum bis an den Mindestabstand von 45 m
    check('Zum Ziel hin sinkt er wieder', endState && endState.alt < top - 300, [endState && endState.alt, top]);
    check('Am Ziel hält der Flug an: «Ziel erreicht»', endState && endState.shade === 'end' && endState.done && Math.abs(endState.km - endState.len) < 0.2 && /Ziel erreicht/.test(await text(page, '.hud-shade h2'))
      && /LSPU.*Probeflug Grimsel.*20 NM/.test(await text(page, '.hud-shade p')), [endState && endState.shade, await text(page, '.hud-shade p')]);
    check('Drei Möglichkeiten am Ziel', (await page.evaluate(() => Array.from(document.querySelectorAll('.hud-shade .btn')).map(b => b.textContent).join('|'))) === 'Nochmals abfliegen|Frei weiterfliegen|Flug beenden');
    await settle(page, 15000);
    await shot(page, '83-flug-ziel');
    await page.click('.hud-shade .btn:nth-child(2)', { timeout: 120000 });          // am Ziel im Gebirge zeichnet der Browser ohne Grafikkarte sehr langsam: der Klick braucht hier bis zu einer halben Minute
    st = await state(page);
    check('«Frei weiterfliegen»: ohne Route und Autopilot weiter', st && !st.shade && st.route === null && !st.ap && await page.evaluate(() => document.getElementById('hud-ap').hidden), st && [st.shade, st.route, st.ap]);
    const flown0 = st.flown;
    await flyFor(page, 6, null, 2);
    check('Das Flugzeug fliegt weiter', (await state(page)).flown > flown0 + 0.2);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !window.AlpiFly.running());

    /* ---------- 4. Zu tief geplante Route: der Autopilot steigt wegen des Geländes ---------- */
    await page.evaluate(() => { const p = window.AlpiPlan.get(); window.AlpiPlan.set({ name: p.name, tas: 100, burn: p.burn, alt_ft: 4500, wps: p.wps.slice(1) }); });
    await tab(page, 'plan');
    await page.click('#plan-fly');
    await running(page);
    st = await state(page);
    console.log('        Start am Pass:', JSON.stringify({ ft: Math.round(st.alt * M2FT), ground: st.ground && Math.round(st.ground), hdg: Math.round(st.hdg) }));
    check('Geplante Höhe liegt unter dem Gelände: Start gut 500 ft über dem Pass', st.ground !== null && st.alt - st.ground > 150 && st.alt - st.ground < 185, st.ground !== null && st.alt - st.ground);
    let sawRaised = false; minAgl = 1e9;
    await page.setViewportSize(SMALL);
    endState = await flyFor(page, 500, s => { if (s.ground !== null && s.km < s.len - 3) minAgl = Math.min(minAgl, s.alt - s.ground); if (s.raised) sawRaised = true; }, 8);
    console.log('        zu tief geplant: kleinster Abstand zum Gelände', Math.round(minAgl), 'm');
    check('Der Autopilot bleibt über dem Gelände und kommt ans Ziel', endState && endState.shade === 'end' && minAgl > 120 && sawRaised, [endState && endState.shade, minAgl, sawRaised]);
    await page.click('.hud-shade .btn.primary', { timeout: 120000 });          // wie unten: ohne Grafikkarte braucht der Klick am Ziel im Gebirge lange
    await page.waitForFunction(() => { const s = window.AlpiFly.state(); return s && !s.shade && s.km < 1 && s.ap; }, null, { timeout: 30000 });
    st = await state(page);
    check('«Nochmals abfliegen»: wieder am Start der Route', st.route === 'Probeflug Grimsel' && st.km < 1 && st.flown < 1, [st.km, st.flown]);
    await flyFor(page, 4, null, 2);
    check('Hinweis, wenn der Autopilot wegen des Geländes höher fliegt', /Autopilot steigt wegen des Geländes/.test(await page.evaluate(() => new Promise(r => setTimeout(() => { window.AlpiFly.advance(0.1); r(document.querySelector('.hud-info .next').textContent); }, 7600)))), await text(page, '.hud-info .next'));
    await page.click('#hud-exit');
    await page.waitForFunction(() => !window.AlpiFly.running());

    /* ---------- 4b. Höhenstufen im Mittelland: der Autopilot fliegt die geplante Flugbahn ---------- */
    await page.evaluate(() => {
      const d = window.AlpiNavApp.data, ap = id => d.airports.find(a => a.icao === id);
      const wp = (a, alt) => ({ name: a.name, id: a.icao, kind: 'airport', lon: a.lon, lat: a.lat, elev_m: a.elev_ft / 3.28084, alt_ft: alt });
      window.AlpiPlan.set({ name: 'Stufen im Mittelland', tas: 100, burn: 30, alt_ft: 5500, climb: 700, sink: 1000,
        wps: [wp(ap('LSZB'), 4000), { name: 'Aarberg', kind: 'place', lon: 7.277, lat: 47.044, elev_m: 450 }, wp(ap('LSZG'))] });
    });
    await tab(page, 'plan');
    await page.waitForFunction(() => { const c = window.AlpiPlan.calc(); return c.vpath && c.legs.length === 2; }, null, { timeout: 30000 });
    await page.click('#plan-fly');
    await running(page);
    let dev = 0, climbs = 0, sinks = 0, at4000 = 0, at5500 = 0, dodged = false; n = 0;
    await page.setViewportSize(SMALL);
    endState = await flyFor(page, 1300, s => {
      n++; if (s.raised) dodged = true;
      if (n < 4 || s.path === null || s.raise >= 1) return;
      dev = Math.max(dev, Math.abs(s.alt - s.path));
      if (s.vs > 2) climbs++; if (s.vs < -2) sinks++;
      if (Math.abs(s.path * M2FT - 4000) < 3 && Math.abs(s.alt - s.path) < 15) at4000++;
      if (Math.abs(s.path * M2FT - 5500) < 3 && Math.abs(s.alt - s.path) < 15) at5500++;
    }, 4);
    await page.setViewportSize(BIG);
    console.log('        Stufenflug: grösste Abweichung von der Flugbahn', Math.round(dev), 'm; im Steigflug', climbs, ', auf 4000 ft', at4000, ', auf 5500 ft', at5500, ', im Sinkflug', sinks, '; ausgewichen', dodged,
      '; am Ziel', endState && Math.round(endState.alt), 'm über', endState && endState.ground !== null && Math.round(endState.ground), 'm');
    check('Der Autopilot fliegt die geplante Flugbahn ab: Steigflug, Stufe auf 4000 ft, Stufe auf 5500 ft, Sinkflug', dev < 25 && climbs >= 5 && at4000 >= 3 && at5500 >= 3 && sinks >= 5, [dev, climbs, at4000, at5500, sinks]);
    check('Am Ende sinkt er bis zum Zielplatz und hält dort an', endState && endState.shade === 'end' && endState.ground !== null && endState.alt - endState.ground < 90, [endState && endState.shade, endState && endState.alt - endState.ground]);          // über den Hügeln bei Bern hebt er die Bahn kurz an: das zählt oben nicht mit
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !window.AlpiFly.running(), null, { timeout: 15000 });
    await page.setViewportSize(BIG);

    /* ---------- 5. Passroute aus der Liste abfliegen ---------- */
    await page.evaluate(() => window.AlpiNavApp.selectRoute('FU'));
    await page.waitForSelector('#route-card:not([hidden]) .rc-actions .btn');
    check('Die Flugauswahl übernimmt die angeklickte Route', await page.evaluate(() => document.getElementById('fly-route').value) === 'FU');
    await page.click('#route-card .rc-actions .btn:first-child');
    await running(page);
    st = await state(page);
    console.log('        Furkaroute:', JSON.stringify({ route: st.route, len: +st.len.toFixed(1), ft: Math.round(st.alt * M2FT), ground: st.ground && Math.round(st.ground), hdg: Math.round(st.hdg), spd: st.spd }));
    check('«Abfliegen» in der Routenkarte: Start in Gletsch, 1500 ft über dem Talboden', /^FU Furkapass/.test(st.route) && st.ap && Math.abs(st.lon - 8.361) < 0.01 && st.ground !== null && Math.abs(st.alt - st.ground - 457) < 30 && Math.abs(st.len - 20.2) < 1, st);
    maxOff = 0; minAgl = 1e9; let maxAgl = 0; const seen = [];
    await page.setViewportSize(SMALL);
    endState = await flyFor(page, 700, s => { maxOff = Math.max(maxOff, s.off); if (s.ground !== null) { minAgl = Math.min(minAgl, s.alt - s.ground); maxAgl = Math.max(maxAgl, s.alt - s.ground); } if (s.cues && s.cues.near && seen.indexOf(s.cues.near.name) < 0) seen.push(s.cues.near.name); }, 6);
    await page.setViewportSize(BIG);
    console.log('        Furka: grösste Ablage', maxOff.toFixed(2), 'km, Abstand zum Gelände', Math.round(minAgl), 'bis', Math.round(maxAgl), 'm; vorbei an', seen.join(', '));
    check('Der Autopilot folgt dem Tal (Ablage unter 300 m) und bleibt über dem Gelände', maxOff < 0.3 && minAgl > 200 && maxAgl < 1500, [maxOff, minAgl, maxAgl]);
    check('Unterwegs am Furkapass vorbei', seen.indexOf('Furkapass') >= 0, seen);
    check('Ziel Hospental erreicht', endState && endState.shade === 'end' && /Hospental/.test(await text(page, '.hud-shade p')), await text(page, '.hud-shade p'));
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !window.AlpiFly.running());
    check('Esc im Dialog beendet den Flug', !(await cam(page)).flying);
    }

    console.log('        Konsole:', log.errors.filter(e => !ignore(e)).slice(0, 5));
    check('Keine Fehler in der Konsole', log.errors.filter(e => !ignore(e)).length === 0, log.errors.filter(e => !ignore(e)).slice(0, 5));
    await browser.close();
  }

  /* ---------- 6. Schmaler Touchscreen, dunkel ---------- */
  if (want('handy')) {
    const { browser, page, log } = await open({ mapterhorn: 'aws', viewport: { width: 390, height: 844 }, touch: true, mobile: true, dark: true, dpr: 2 });
    await settle(page);
    await page.click('#tabbtn-flug');
    await page.check('#fly-from input[value="airport"]');
    await page.selectOption('#fly-airport', 'LSZW');
    await page.click('#fly-start');
    await running(page);
    let st = await state(page);
    check('Handy: Flug über Thun gestartet', st && Math.abs(st.lon - 7.601) < 0.01, st);
    const pads = await page.evaluate(() => Array.from(document.querySelectorAll('.hud-pad')).map(p => getComputedStyle(p).display + ':' + p.querySelectorAll('button').length).join(' '));
    check('Steuerflächen für den Touchscreen sichtbar', pads === 'flex:2 flex:2', pads);
    check('Anzeige passt in die Breite', await page.evaluate(() => Array.from(document.querySelectorAll('.hud-tape, .hud-box, .hud-info, .hud-bar, .hud-pad')).every(n => { const r = n.getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth + 0.5 && r.width > 0; })),
      await page.evaluate(() => Array.from(document.querySelectorAll('.hud-tape, .hud-box, .hud-info, .hud-bar, .hud-pad')).map(n => { const r = n.getBoundingClientRect(); return n.className + ' ' + Math.round(r.left) + '–' + Math.round(r.right); })));
    check('Nichts überdeckt sich: Leiste, Steuerflächen und Hinweise', await page.evaluate(() => {
      const box = s => Array.from(document.querySelectorAll(s)).map(n => n.getBoundingClientRect());
      const all = box('.hud-info').concat(box('.hud-bar'), box('.hud-pad'), box('.hud-box'), box('.hud-tape'));
      for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) { const a = all[i], b = all[j]; if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) return false; }
      return true;
    }));
    const right = page.locator('.hud-pad.left button').nth(1);
    await right.dispatchEvent('pointerdown');
    await flyFor(page, 3, null, 1);
    st = await state(page);
    check('Steuerfläche «Kurve rechts» gedrückt: Querlage rechts', st.bank > 25 && await right.evaluate(n => n.classList.contains('on')), st.bank);
    await right.dispatchEvent('pointerup');
    await flyFor(page, 2, null, 0.5);
    check('Losgelassen: wieder gerade', Math.abs((await state(page)).bank) < 0.5, (await state(page)).bank);
    const up = page.locator('.hud-pad.right button').nth(1);
    const a0 = (await state(page)).alt;
    await up.dispatchEvent('pointerdown'); await flyFor(page, 5, null, 1); await up.dispatchEvent('pointerup');
    check('Steuerfläche «Steigen»', (await state(page)).alt > a0 + 15, [(await state(page)).alt, a0]);
    await page.click('#hud-pause');
    await settle(page, 20000);
    await shot(page, '84-flug-handy');
    await page.click('#hud-exit');
    await page.waitForFunction(() => !window.AlpiFly.running());
    check('Handy: Flug beendet, Leiste unten wieder da', await page.evaluate(() => !document.body.classList.contains('flying') && getComputedStyle(document.querySelector('.rail')).display !== 'none'));
    check('Handy: keine Fehler in der Konsole', log.errors.filter(e => !ignore(e)).length === 0, log.errors.filter(e => !ignore(e)).slice(0, 5));
    await browser.close();
  }

  console.log(fails.length ? '\n' + fails.length + ' Prüfung(en) fehlgeschlagen:\n  ' + fails.join('\n  ') : '\nAlle Prüfungen bestanden.');
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error('TEST ABGEBROCHEN', e); process.exit(2); });
