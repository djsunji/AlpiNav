/* Routen in 3D, Höhenstufen und Flugbahn im Browser prüfen: node tests/route3d.js [gafor|plan|handy]
 * Kartendienste und Wetter sind durch feste Antworten ersetzt (siehe harness.js), die Geländehöhen kommen von den offenen AWS-Kacheln. */
'use strict';
const path = require('path');
const fs = require('fs');
const { open, settle, colorsAt } = require('./harness');
const OUT = path.join(__dirname, 'out');
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + '.png') });
const M2FT = 3.28084;

(async () => {
  const only = process.argv[2] || '';
  const want = n => !only || only.split(',').includes(n);
  const fails = [];
  const check = (name, cond, extra) => { if (!cond) { fails.push(name); console.log('FEHLER  ' + name, extra === undefined ? '' : extra); } else console.log('ok      ' + name); };
  const ignore = t => /Failed to load resource|net::ERR_FAILED|ERR_BLOCKED_BY_CLIENT|registered handler/.test(t);
  const text = (page, sel) => page.evaluate(s => { const n = document.querySelector(s); return n ? n.textContent : null; }, sel);
  const stats = page => page.evaluate(() => window.AlpiRoute3D.stats());
  const rgb = hex => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
  const far = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
  const still = async page => { await settle(page); await page.waitForTimeout(900); await settle(page); };
  const waitCalc = page => page.waitForFunction(() => { const c = window.AlpiPlan.calc(); return c.legs.length && c.legs.every(g => g.terrain !== null) && c.profile && c.clear; }, null, { timeout: 90000 }).catch(() => {});
  /* Eine gut sichtbare Stelle auf einem durchgezogenen Band suchen: hoch über dem Tal, ohne Markierung oder Beschriftung darüber */
  const findRibbon = page => page.evaluate(() => {
    const R = window.AlpiRoute3D, map = window.AlpiNavApp.map, W = map.getContainer().clientWidth, H = map.getContainer().clientHeight, ex = map.getTerrain().exaggeration;
    const over = map.getStyle().layers.filter(l => l.type === 'symbol' || l.type === 'circle').map(l => l.id), dashed = {}, color = {};
    R.peek('gafor').forEach(p => { if (p.dash) dashed[p.id] = true; color[p.id] = p.color; });
    const found = [];
    for (let y = 170; y < H - 170; y += 10) for (let x = 130; x < W - 130; x += 10) {
      const h = R.hit({ x, y }, { groups: ['gafor'], tol: 5 });
      if (!h || h.lane || dashed[h.id]) continue;
      const g = map.queryTerrainElevation([h.lon, h.lat]) / ex, agl = h.alt - g;
      if (!(agl > 250)) continue;
      const s = R.project(h.lon, h.lat, h.alt), gs = R.project(h.lon, h.lat, g);
      if (map.queryRenderedFeatures([[s.x - 10, s.y - 10], [s.x + 10, s.y + 10]], { layers: over }).length) continue;
      found.push({ id: h.id, color: color[h.id], alt: h.alt, agl, lift: gs.y - s.y, pt: [h.lon, h.lat, h.alt] });
    }
    found.sort((a, b) => b.agl - a.agl);
    return { n: found.length, best: found[0] || null };
  });
  const planState = page => page.evaluate(() => {
    const p = window.AlpiPlan.get(), c = window.AlpiPlan.calc(), vp = c.vpath, R = window.AlpiRoute3D;
    return { alt: p.alt_ft, climb: p.climb, sink: p.sink, wps: p.wps.map(w => ({ name: w.name, alt: w.alt_ft })), legs: c.legs.map(g => ({ alt: g.alt_ft, set: g.set })),
      vp: vp ? { len: vp.len, start: vp.start_m, end: vp.end_m, first: vp.alt[0], last: vp.alt[vp.alt.length - 1], top: Math.max.apply(null, vp.alt), toc: vp.toc, tod: vp.tod, surplus: vp.surplus_m,
        bounds: vp.bounds.slice(), atWp: vp.bounds.map(b => vp.at(b)), mid: vp.bounds.slice(1).map((b, i) => vp.at((b + vp.bounds[i]) / 2)), kinks: vp.pts.length } : null,
      worst: c.clear ? c.clear.worst : null, plan3d: R.peek('plan').map(q => ({ id: q.id, color: q.color, n: q.n, pick: q.pick, first: q.first, mid: q.mid, last: q.last })),
      lineOpacity: window.AlpiNavApp.map.getPaintProperty('plan-line', 'line-opacity') };
  });

  /* ---------- 1. GAFOR- und Passrouten als Bänder auf ihrer Höhe ---------- */
  if (want('gafor')) {
    const { browser, page, log } = await open({ mapterhorn: 'aws', viewport: { width: 1280, height: 800 } });
    await settle(page);
    let st = await stats(page);
    console.log('        Ebene:', JSON.stringify(st));
    check('Ebene für die Routen in 3D ist da und zeichnet ohne Fehler', st.attached && st.enabled && !st.error && st.frames > 0 && st.draws > 0, st);
    check('Alle 89 Teilstücke der 45 Routen liegen als Bänder vor', st.groups.gafor && st.groups.gafor.paths === 89 && st.groups.gafor.segs > 5000, st.groups.gafor);
    const ui = await page.evaluate(() => { const b = document.getElementById('routes3d'); return { box: !!b, checked: b && b.checked, off: b && b.disabled, in3d: window.AlpiNavApp.in3d(), label: b ? b.closest('label').textContent : '',
      order: window.AlpiNavApp.map.getLayersOrder() }; });
    check('Schalter «Routen in 3D auf ihrer Höhe» im Reiter «Karte», eingeschaltet', ui.box && ui.checked && !ui.off && ui.in3d && /Routen in 3D auf ihrer Höhe/.test(ui.label), ui.label);
    check('Die Bänder liegen über den Linien am Boden und unter den Markierungen', ui.order.indexOf('routes-3d') > ui.order.indexOf('route-line-gafor') && ui.order.indexOf('routes-3d') < ui.order.indexOf('airports'), ui.order.filter(id => /route|airports/.test(id)));

    // Schrägansicht über dem Gotthard
    await page.evaluate(() => { const app = window.AlpiNavApp; app.setPanel(false); app.map.jumpTo({ center: [8.56, 46.66], zoom: 10.2, pitch: 62, bearing: 20 }); });
    await still(page);
    const view = await page.evaluate(() => {
      const R = window.AlpiRoute3D, app = window.AlpiNavApp, map = app.map, W = map.getContainer().clientWidth, H = map.getContainer().clientHeight, ex = map.getTerrain().exaggeration;
      // dieselbe Rechnung wie das Gelände: ein Punkt auf Bodenhöhe landet dort, wo ihn die Karte zeichnet
      const proj = [[8.56, 46.66], [8.6, 46.7], [8.45, 46.6], [8.7, 46.75], [8.5, 46.72]].map(p => { const a = R.project(p[0], p[1], map.queryTerrainElevation(p) / ex), b = map.project(p); return Math.hypot(a.x - b.x, a.y - b.y); });
      return { ex, proj, ref: app.routeAltFt(app.routeById['72']), ref72: app.routeById['72'].ref_ft };
    });
    const spots = await findRibbon(page);
    console.log('        Abweichung zur Karte in Bildpunkten:', view.proj.map(d => d.toFixed(2)).join(' '), '· Überhöhung', view.ex, '· freie Stellen auf Bändern:', spots.n);
    check('Die Bänder rechnen wie das Gelände: Punkte am Boden treffen die Karte auf den Bildpunkt genau', view.proj.every(d => d < 1.5), view.proj);
    check('Route 72 liegt auf ihrer amtlichen Referenzhöhe', view.ref === view.ref72 && view.ref72 > 3000, [view.ref, view.ref72]);
    const high = spots.best;
    check('Im Bild schwebt ein Band deutlich über dem Tal', !!high && high.lift > 12, spots);
    if (high) {
      console.log('        Band der Route', high.id, 'auf', Math.round(high.alt), 'm,', Math.round(high.agl), 'm über Grund,', Math.round(high.lift), 'Bildpunkte über seiner Linie am Boden, Farbe', high.color);
      const on = (await colorsAt(page, [high.pt]))[0];
      check('Das Band hat an dieser Stelle die Farbe der Route', far(on, rgb(high.color)) < 45, [on, high.color]);
      // ausschalten: das Band verschwindet, die Linie am Boden wird wieder kräftig
      await page.evaluate(() => { window.AlpiNavApp.setPanel(true); window.AlpiNavApp.setTab('karte'); });
      const dim = await page.evaluate(() => window.AlpiNavApp.map.getPaintProperty('route-line-gafor', 'line-opacity'));
      await page.uncheck('#routes3d');
      await page.evaluate(() => window.AlpiNavApp.setPanel(false));
      await still(page);
      st = await stats(page);
      const off = (await colorsAt(page, [high.pt]))[0];
      const full = await page.evaluate(() => ({ op: window.AlpiNavApp.map.getPaintProperty('route-line-gafor', 'line-opacity'), in3d: window.AlpiNavApp.in3d(), saved: JSON.parse(localStorage.getItem('alpinav.settings') || '{}').routes3d }));
      // die Ebene selbst bleibt an, weil auch die eigene Position und die Lufträume damit zeichnen: nur die Bänder der Routen gehen
      check('Schalter aus: kein Band mehr in der Luft, die Einstellung ist gemerkt', st.enabled && st.groups.gafor.paths === 0 && st.groups.sel.paths === 0 && !full.in3d && full.saved === false && far(off, rgb(high.color)) > 60, { groups: st.groups, full, off });
      check('Mit Bändern tritt die Linie am Boden zurück, ohne sie ist sie wieder kräftig', JSON.stringify(dim) !== JSON.stringify(full.op), { dim, full: full.op });
      await page.evaluate(() => { window.AlpiNavApp.setPanel(true); });
      await page.check('#routes3d');
      await page.evaluate(() => window.AlpiNavApp.setPanel(false));
      await still(page);
      st = await stats(page);
      check('Schalter wieder ein: die Bänder sind zurück', st.enabled && st.groups.gafor.paths > 0 && far((await colorsAt(page, [high.pt]))[0], rgb(high.color)) < 45, st.groups.gafor);

      // Klick auf das Band wählt die Route. Markierungen liegen über den Bändern und haben beim Klick Vorrang: darum eine freie Stelle.
      const again = (await findRibbon(page)).best || high;
      const at = await page.evaluate(pt => { const s = window.AlpiRoute3D.project(pt[0], pt[1], pt[2]), b = window.AlpiNavApp.map.getContainer().getBoundingClientRect(); return { x: b.left + s.x, y: b.top + s.y }; }, again.pt);
      await page.mouse.move(at.x - 40, at.y - 60); await page.mouse.move(at.x, at.y, { steps: 4 });
      await page.waitForFunction(() => window.AlpiNavApp.map.getCanvas().style.cursor === 'pointer', null, { timeout: 3000 }).catch(() => {});          // die Suche unter dem Zeiger läuft höchstens alle 90 ms
      const hover = await page.evaluate(() => window.AlpiNavApp.map.getCanvas().style.cursor);
      check('Über dem Band wird der Zeiger zur Hand', hover === 'pointer', hover);
      await page.mouse.click(at.x, at.y);
      await page.waitForFunction(() => window.AlpiNavApp.selectedRoute(), null, { timeout: 5000 }).catch(() => {});
      await still(page);
      const sel = await page.evaluate(() => ({ id: (window.AlpiNavApp.selectedRoute() || {}).id, card: !document.getElementById('route-card').hidden, st: window.AlpiRoute3D.stats().groups, peek: window.AlpiRoute3D.peek('sel').map(p => [p.id, p.pick, p.ghost]) }));
      console.log('        gewählt:', JSON.stringify(sel));
      check('Ein Klick auf das Band wählt die Route und öffnet ihre Karte', String(sel.id) === String(again.id) && sel.card, sel);
      check('Die gewählte Route ist hervorgehoben, die anderen treten zurück', sel.st.sel.paths > 0 && sel.st.gafor.opacity < 0.6 && sel.peek.some(p => String(p[0]) === String(again.id) && p[2] > 0), sel);
      check('Stangen verbinden die Wegpunkte der gewählten Route mit dem Boden', sel.peek.some(p => p[1] === false), sel.peek);
      await shot(page, '90-routen-3d');
      await page.evaluate(() => window.AlpiNavApp.selectRoute(null));
      await still(page);
      const back = await page.evaluate(() => window.AlpiRoute3D.stats().groups);
      check('Auswahl aufgehoben: alle Bänder wieder gleich kräftig', back.sel.paths === 0 && back.gafor.opacity === 1, back);
    }

    // Passroute ohne amtliche Referenzhöhe: Band auf der Höhe ihres höchsten Punkts
    const pass = await page.evaluate(() => {
      const app = window.AlpiNavApp, r = app.routeById.FU, ft = app.routeAltFt(r), top = Math.max(r.max_m, r.top ? r.top.elev_m : 0);
      app.selectRoute('FU', { fly: false });
      return { ft, top, ref: r.ref_ft, facts: document.querySelector('#route-card .rc-facts') ? document.querySelector('#route-card .rc-facts').textContent : '' };
    });
    console.log('        Furkaroute:', JSON.stringify(pass));
    check('Passroute: Band auf der Höhe ihres höchsten Punkts, auf 100 ft aufgerundet', !pass.ref && pass.ft >= pass.top * M2FT && pass.ft < pass.top * M2FT + 100 && pass.ft % 100 === 0, pass);
    check('Die Routenkarte nennt diese Höhe', /Band in 3D auf/.test(pass.facts), pass.facts);
    await page.evaluate(() => window.AlpiNavApp.selectRoute(null));

    // Hinter dem Berg: ein Band im Innern des Aletschgebiets ist verdeckt, als durchscheinende Linie bleibt es sichtbar
    await page.evaluate(() => {
      window.AlpiNavApp.map.jumpTo({ center: [8.0, 46.52], zoom: 10.6, pitch: 55, bearing: 0 });
      window.AlpiRoute3D.set('probe', [{ id: 'innen', pts: [[7.9, 46.537, 1500, null], [8.1, 46.537, 1500, null]], color: '#ff00ff', width: 3, casing: 0, ghost: 0 }]);
    });
    await still(page);
    const inside = await page.evaluate(() => { const R = window.AlpiRoute3D, map = window.AlpiNavApp.map, s = R.project(8.0, 46.537, 1500), ex = map.getTerrain().exaggeration;
      return { x: s.x, y: s.y, front: s.front, ground: map.queryTerrainElevation([8.0, 46.537]) / ex, hit: R.hit({ x: s.x, y: s.y }, { groups: ['probe'] }) }; });
    const hidden = (await colorsAt(page, [[8.0, 46.537, 1500]]))[0];
    await page.evaluate(() => window.AlpiRoute3D.set('probe', [{ id: 'innen', pts: [[7.9, 46.537, 1500, null], [8.1, 46.537, 1500, null]], color: '#ff00ff', width: 3, casing: 0, ghost: 1 }]));
    await still(page);
    const ghost = (await colorsAt(page, [[8.0, 46.537, 1500]]))[0];
    console.log('        im Berg:', JSON.stringify({ boden: Math.round(inside.ground), verdeckt: hidden.slice(0, 3), durchscheinend: ghost.slice(0, 3), hit: inside.hit }));
    check('Ein Band im Berg (Gelände ' + Math.round(inside.ground) + ' m, Band 1500 m) ist verdeckt und nicht anklickbar', inside.front && inside.ground > 2300 && far(hidden, [255, 0, 255]) > 90 && inside.hit === null, { inside, hidden });
    check('Als durchscheinende Linie bleibt es hinter dem Gelände sichtbar', far(ghost, hidden) > 25 && ghost[1] < hidden[1], { ghost, hidden });
    await page.evaluate(() => window.AlpiRoute3D.clear('probe'));
    const camera = await page.evaluate(() => { const c = window.AlpiRoute3D.camera(), tr = window.AlpiNavApp.map.transform, m = tr.getCameraLngLat(); return { c, m: [m.lng, m.lat, tr.getCameraAltitude() / window.AlpiNavApp.map.getTerrain().exaggeration],
      above: window.AlpiRoute3D.hidden(8.0, 46.537, 4600) }; });
    check('Der Sehstrahl geht vom Standort der Kamera aus, ein Punkt hoch über dem Grat ist frei', Math.abs(camera.c.lon - camera.m[0]) < 1e-6 && Math.abs(camera.c.lat - camera.m[1]) < 1e-6 && Math.abs(camera.c.alt_m - camera.m[2]) < 2 && camera.above === false, camera);

    // Klick ins Gelände direkt nach einem Kamerasprung: der Ort liegt am Hang unter dem Zeiger, nicht auf Meereshöhe dahinter
    await page.evaluate(() => { window.__pos = null; window.AlpiLib.on('popup-position', o => { window.__pos = { lon: o.lon, lat: o.lat }; }); window.AlpiNavApp.setPanel(false); window.AlpiNavApp.map.jumpTo({ center: [8.03, 46.5], zoom: 10.8, pitch: 58, bearing: 15 }); });
    await still(page);
    const spot = await page.evaluate(() => {          // eine Stelle ohne Route, Markierung oder Beschriftung
      const R = window.AlpiRoute3D, map = window.AlpiNavApp.map, b = map.getContainer().getBoundingClientRect();
      const layers = map.getStyle().layers.filter(l => l.type === 'symbol' || l.type === 'circle' || /^route-|^plan-/.test(l.id)).map(l => l.id);
      for (let y = 300; y < 520; y += 20) for (let x = 520; x < 900; x += 20) {
        if (R.hit({ x, y }, { tol: 14 }) || map.queryRenderedFeatures([[x - 12, y - 12], [x + 12, y + 12]], { layers }).length) continue;
        return { x: b.left + x, y: b.top + y };
      }
      return { x: b.left + 700, y: b.top + 330 };
    });
    await page.mouse.click(spot.x, spot.y);
    await page.waitForFunction(() => window.__pos, null, { timeout: 5000 }).catch(() => {});
    const clicked = await page.evaluate(({ x, y }) => { const o = window.__pos; if (!o) return null; const map = window.AlpiNavApp.map, b = map.getContainer().getBoundingClientRect(), e = map.queryTerrainElevation([o.lon, o.lat]) / map.getTerrain().exaggeration;
      const s = window.AlpiRoute3D.project(o.lon, o.lat, e), f = map.transform.screenPointToMercatorCoordinateAtZ(new maplibregl.Point(x - b.left, y - b.top)).toLngLat();
      return { lon: o.lon, lat: o.lat, elev: Math.round(e), px: Math.hypot(s.x - (x - b.left), s.y - (y - b.top)), flatKm: Math.hypot((o.lon - f.lng) * 76, (o.lat - f.lat) * 111) }; }, spot);
    console.log('        Klick ins Gelände:', JSON.stringify(clicked));
    // Spielraum: das gezeichnete Gelände ist ein gröberes Netz als die Höhendaten, an steilen Stellen macht das einige Bildpunkte aus
    check('Klick ins Gelände nach einem Kamerasprung trifft den Hang unter dem Zeiger', clicked && clicked.px < 15 && clicked.flatKm > 0.5 && clicked.elev > 400, clicked);
    await page.evaluate(() => window.AlpiNavApp.closePopup());

    // Routen ausblenden: die Bänder gehen mit
    await page.evaluate(() => { window.AlpiNavApp.setPanel(true); window.AlpiNavApp.setTab('karte'); });
    await page.uncheck('#poi-toggles input[data-poi="passroutes"]');
    st = await stats(page);
    check('Passrouten ausgeblendet: ihre Bänder sind weg, die GAFOR-Routen bleiben', st.groups.gafor.paths > 40 && st.groups.gafor.paths < 89, st.groups.gafor);
    await page.check('#poi-toggles input[data-poi="passroutes"]');
    st = await stats(page);
    check('Wieder eingeblendet', st.groups.gafor.paths === 89, st.groups.gafor);

    // Ohne Überhöhung und mit doppelter: die Bänder rechnen mit
    const ex2 = await page.evaluate(async () => {
      const app = window.AlpiNavApp, map = app.map, R = window.AlpiRoute3D, p = [8.56, 46.66], out = [];
      for (const e of [1, 2]) {
        const slider = document.getElementById('exag'); slider.value = String(e); slider.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise(r => { map.once('idle', r); map.triggerRepaint(); setTimeout(r, 15000); });
        const a = R.project(p[0], p[1], map.queryTerrainElevation(p) / map.getTerrain().exaggeration), b = map.project(p);
        out.push([map.getTerrain().exaggeration, +Math.hypot(a.x - b.x, a.y - b.y).toFixed(2), R.stats().exag]);
      }
      return out;
    }).catch(e => String(e));
    console.log('        Überhöhung:', JSON.stringify(ex2));
    check('Überhöhung 1 und 2: die Bänder bleiben auf dem Gelände', Array.isArray(ex2) && ex2.every(e => e[1] < 1.5), ex2);

    const errs = log.errors.filter(e => !ignore(e));
    check('Keine Fehler in der Konsole', errs.length === 0 && !log.warnings.some(w => /3D-Routen/.test(w)), errs.slice(0, 6).concat(log.warnings.filter(w => /3D-Routen/.test(w))));
    await browser.close();
  }

  /* ---------- 2. Geplante Route: Höhenstufen, Flugbahn, Profil, Speichern, Export ---------- */
  if (want('plan')) {
    const { browser, page, log } = await open({ mapterhorn: 'aws', viewport: { width: 1280, height: 800 } });
    await settle(page);
    await page.evaluate(() => {
      const app = window.AlpiNavApp, ap = id => { const a = app.data.airports.find(x => x.icao === id); return { name: a.icao + ' ' + a.name, id: a.icao, kind: 'airport', lon: a.lon, lat: a.lat, elev_m: a.elev_ft / 3.28084 }; };
      window.AlpiPlan.set({ name: 'Stufenflug', tas: 100, burn: 30, alt_ft: 5500, wps: [ap('LSZB'), { name: 'Thun', kind: 'place', lon: 7.628, lat: 46.757, elev_m: 560 }, { name: 'Brienz', kind: 'place', lon: 8.03, lat: 46.75, elev_m: 566 }, ap('LSMM')] });
      app.setTab('plan');
    });
    await waitCalc(page);
    let p = await planState(page);
    console.log('        ohne Stufen:', JSON.stringify({ legs: p.legs, vp: p.vp && { start: Math.round(p.vp.start), end: Math.round(p.vp.end), top: Math.round(p.vp.top * M2FT), toc: p.vp.toc && +p.vp.toc.km.toFixed(1), tod: p.vp.tod && +p.vp.tod.km.toFixed(1), kinks: p.vp.kinks } }));
    check('Felder für Steigen und Sinken, Vorgabe 500 ft/min', p.climb === 500 && p.sink === 500 && await page.evaluate(() => document.getElementById('plan-climb').value === '500' && document.getElementById('plan-sink').value === '500'));
    check('Die Flugbahn beginnt auf dem Startplatz und endet auf dem Zielplatz', p.vp && Math.abs(p.vp.first - 1673 / M2FT) < 8 && Math.abs(p.vp.last - 1895 / M2FT) < 8 && p.vp.surplus < 1, p.vp);
    check('Dazwischen steigt sie auf die Flughöhe von 5500 ft und sinkt wieder', p.vp && Math.abs(p.vp.top * M2FT - 5500) < 2 && p.vp.toc && !p.vp.toc.open && p.vp.tod && p.vp.tod.km > p.vp.toc.km, p.vp);
    check('Steigflug mit 500 ft/min bei 100 kt: 300 ft je Seemeile', p.vp && p.vp.toc && Math.abs(p.vp.toc.km / 1.852 - (5500 - 1673) / 300) < 0.25, p.vp && p.vp.toc);
    let ribbon = p.plan3d.filter(q => q.id === 'plan'), posts = p.plan3d.filter(q => q.id === 'post');
    check('Das Band in 3D beginnt am Boden in Bern und endet am Boden in Meiringen', ribbon.length > 0 && Math.abs(ribbon[0].first[2] - 1673 / M2FT) < 8 && Math.abs(ribbon[ribbon.length - 1].last[2] - 1895 / M2FT) < 8, ribbon.map(q => [q.first[2], q.last[2]]));
    check('Stangen an den beiden Wegpunkten in der Luft, nicht anklickbar', posts.length === 2 && posts.every(q => !q.pick && q.last[2] - q.first[2] > 200), posts);
    const rows = await page.evaluate(() => Array.from(document.querySelectorAll('#plan-legs .leg-alt')).map(i => ({ v: i.value, ph: i.placeholder, set: i.classList.contains('set'), label: i.getAttribute('aria-label') })));
    check('Jeder Abschnitt hat ein Feld für seine Höhe, leer gilt die allgemeine Flughöhe', rows.length === 3 && rows.every(r => r.v === '' && r.ph === '5500' && !r.set) && /von LSZB nach Thun/.test(rows[0].label), rows);

    // Höhenstufe eintippen
    await page.fill('#plan-legs .leg-alt[data-leg="1"]', '7500');
    await page.press('#plan-legs .leg-alt[data-leg="1"]', 'Enter');
    await page.waitForFunction(() => window.AlpiPlan.calc().legs[1].alt_ft === 7500 && window.AlpiPlan.calc().clear, null, { timeout: 20000 }).catch(() => {});
    p = await planState(page);
    console.log('        mit Stufe:', JSON.stringify({ wps: p.wps, legs: p.legs, atWp: p.vp.atWp.map(a => Math.round(a * M2FT)), mid: p.vp.mid.map(a => Math.round(a * M2FT)), toc: p.vp.toc, tod: p.vp.tod }));
    check('7500 ft für Thun–Brienz: die Höhe hängt am Wegpunkt, an dem der Abschnitt beginnt', p.wps[1].alt === 7500 && p.wps[0].alt === undefined && p.legs[1].alt === 7500 && p.legs[1].set && p.legs[0].alt === 5500 && !p.legs[0].set, p);
    check('Mit 500 ft/min erreicht die Flugbahn die 7500 ft erst zwischen Thun und Brienz und hält sie bis Brienz', Math.abs(p.vp.top * M2FT - 7500) < 2 && Math.abs(p.vp.atWp[2] * M2FT - 7500) < 2
      && p.vp.toc && p.vp.toc.km > p.vp.bounds[1] + 1 && p.vp.toc.km < p.vp.bounds[2] - 1 && p.vp.atWp[1] * M2FT < 7000, p.vp);
    check('Das Feld ist als gesetzt markiert', await page.evaluate(() => { const i = document.querySelector('#plan-legs .leg-alt[data-leg="1"]'); return i.value === '7500' && i.classList.contains('set'); }));
    let warn = await text(page, '#plan-warn');
    check('Hinweis: der Steigflug mit 500 ft/min reicht nicht bis Thun', /Der Steigflug mit 500 ft\/min reicht nicht bis Thun \(dort erst \d’\d00 statt 7’500 ft\)/.test(warn), warn);
    const card = await page.evaluate(() => { const c = document.getElementById('plan-card'); return { hidden: c.hidden, facts: c.querySelector('.rc-facts').textContent, path: c.querySelectorAll('svg path.p-path').length, d: c.querySelector('svg path.p-path') ? c.querySelector('svg path.p-path').getAttribute('d') : '',
      labels: Array.from(c.querySelectorAll('.p-reftext')).map(t => t.textContent), cap: c.querySelector('.profile-cap').textContent }; });
    console.log('        Profilkarte:', JSON.stringify({ facts: card.facts, labels: card.labels, knicke: (card.d.match(/L/g) || []).length }));
    check('Profilkarte: Flugbahn mit Steigflug, Stufe und Sinkflug über dem Gelände', !card.hidden && card.path === 1 && (card.d.match(/L/g) || []).length >= 4 && card.labels.some(t => /7’500 ft/.test(t)), card);
    check('Kennzahlen nennen den Höhenbereich, das Ende des Steigflugs und den Beginn des Sinkflugs', /Flughöhe 5’500 bis 7’500 ft/.test(card.facts) && /Steigflug bis \d+ NM/.test(card.facts) && /Sinkflug ab \d+ NM/.test(card.facts), card.facts);
    check('Die Kurslinie nennt die Höhe je Abschnitt', await page.evaluate(() => { const d = window.AlpiNavApp.map.getSource('plan').serialize().data; const l = d.features.filter(f => f.properties.kind === 'leg').map(f => f.properties.label); return l.length === 3 && /5’500 ft$/.test(l[0]) && /7’500 ft$/.test(l[1]); }));

    // Flugbahn in 3D
    check('Die Flugbahn liegt als Band in 3D über der Karte, die Linie am Boden tritt zurück', p.plan3d.some(q => q.id === 'plan') && p.lineOpacity === 0.5, { n: p.plan3d.length, op: p.lineOpacity });
    ribbon = p.plan3d.filter(q => q.id === 'plan'); posts = p.plan3d.filter(q => q.id === 'post');
    check('Die gesetzte Stufe hält den Sinkflug auf: das Band endet hoch über Meiringen, mit Hinweis und einer Stange am Ziel', Math.abs(ribbon[0].first[2] - 1673 / M2FT) < 8 && ribbon[ribbon.length - 1].last[2] - 1895 / M2FT > 1000 && p.vp.surplus > 1000
      && Math.abs(ribbon[ribbon.length - 1].last[2] - p.vp.last) < 1 && posts.length === 3 && /Über dem Ziel ist die Flugbahn noch [\d’]+ ft über dem Platz/.test(warn), { enden: ribbon.map(q => [q.first[2], q.last[2]]), surplus: p.vp.surplus, posts: posts.length });
    const colors = ribbon.map(q => q.color).filter((c, i, a) => a.indexOf(c) === i);
    console.log('        Farben des Bands:', colors.join(' '), '· schlechtester Zustand', p.worst, '· Hinweise:', warn.replace(/\s+/g, ' ').slice(0, 400));
    check('Hinter dem Platz Bern steigt die Flugbahn in den Belpberg: rot im Band und im Profil, mit Hinweis', p.worst === 3 && colors.includes('#d6202f') && /Im Steig- oder Sinkflug führt die Flugbahn ins Gelände: LSZB nach Thun/.test(warn)
      && await page.evaluate(() => !!document.querySelector('#plan-card .p-hit')), { worst: p.worst, colors });
    // Stelle mit dem grössten Abstand zum Boden auf einem Stück in der Farbe der Kurslinie (über dem Brienzersee)
    const high = ribbon.filter(q => q.color === '#b5127a' && q.mid[3] !== null).sort((a, b) => (b.mid[2] - b.mid[3]) - (a.mid[2] - a.mid[3]))[0];
    await page.evaluate(c => { window.AlpiNavApp.setPanel(false); window.AlpiNavApp.map.jumpTo({ center: c, zoom: 11, pitch: 60, bearing: 0 }); }, high ? [high.mid[0], high.mid[1]] : [8.07, 46.746]);
    await still(page);
    const mid = high ? await page.evaluate(pt => { const s = window.AlpiRoute3D.project(pt[0], pt[1], pt[2]), g = window.AlpiNavApp.map.project([pt[0], pt[1]]);
      return { pt: pt.slice(0, 3), agl: pt[2] - pt[3], lift: g.y - s.y, hit: window.AlpiRoute3D.hit({ x: s.x, y: s.y }, { groups: ['plan'] }) }; }, high.mid) : null;
    const pix = mid ? (await colorsAt(page, [mid.pt]))[0] : [0, 0, 0];
    console.log('        Band über dem Tal:', JSON.stringify({ farbe: pix.slice(0, 3), abstand: mid && Math.round(mid.agl), hebung: mid && Math.round(mid.lift), hit: mid && mid.hit && mid.hit.id }));
    check('Über dem Tal schwebt das Band in der Farbe der Kurslinie hoch über seiner Linie am Boden', mid && mid.agl > 800 && mid.lift > 40 && far(pix, rgb('#b5127a')) < 45 && mid.hit && mid.hit.id === 'plan', { mid, pix });
    await shot(page, '91-flugbahn-3d');
    await page.evaluate(() => window.AlpiNavApp.setPanel(true));

    // Kräftiger steigen: die Stufe ist vor Thun erreicht
    await page.fill('#plan-climb', '1200');
    await page.waitForFunction(() => window.AlpiPlan.get().climb === 1200 && !/reicht nicht bis/.test(document.getElementById('plan-warn').textContent), null, { timeout: 20000 }).catch(() => {});
    p = await planState(page);
    warn = await text(page, '#plan-warn');
    check('Mit 1200 ft/min ist die Stufe schon über Thun erreicht (gestiegen wird vor dem Wegpunkt)', p.climb === 1200 && Math.abs(p.vp.atWp[1] * M2FT - 7500) < 2 && !/reicht nicht bis/.test(warn), { at: p.vp.atWp.map(a => Math.round(a * M2FT)), warn });
    check('Gesunken wird erst nach dem Wegpunkt: über Brienz noch 7500 ft', Math.abs(p.vp.atWp[2] * M2FT - 7500) < 2, p.vp.atWp.map(a => Math.round(a * M2FT)));
    await page.fill('#plan-sink', '99999');
    await page.dispatchEvent('#plan-sink', 'change');
    check('Unsinnige Raten werden nicht übernommen', (await planState(page)).sink === 500 && await page.evaluate(() => document.getElementById('plan-sink').value === '500'));

    // Eingabe prüfen, Pfeiltasten, löschen
    await page.fill('#plan-legs .leg-alt[data-leg="0"]', '99');
    await page.press('#plan-legs .leg-alt[data-leg="0"]', 'Enter');
    await page.waitForTimeout(250);
    check('Zu tiefe Höhe wird abgelehnt', (await planState(page)).wps[0].alt === undefined && /zwischen 500 und 19’500 ft/.test(await text(page, '#plan-feedback')), await text(page, '#plan-feedback'));
    await page.focus('#plan-legs .leg-alt[data-leg="0"]');
    await page.keyboard.press('ArrowUp');
    const stepUp = await page.evaluate(() => document.querySelector('#plan-legs .leg-alt[data-leg="0"]').value);
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.AlpiPlan.get().wps[0].alt_ft === 6500, null, { timeout: 5000 }).catch(() => {});
    p = await planState(page);
    check('Pfeiltasten stellen die Höhe in Schritten von 500 ft', stepUp === '6000' && p.wps[0].alt === 6500 && p.legs[0].set, { stepUp, wps: p.wps });

    // Umkehren: die Höhen wandern mit ihren Abschnitten
    await page.click('#plan-reverse');
    p = await planState(page);
    check('«Umkehren»: Brienz–Thun bleibt auf 7500 ft, Thun–Bern auf 6500 ft', p.wps[0].name.indexOf('LSMM') === 0 && p.wps[0].alt === undefined && p.wps[1].alt === 7500 && p.wps[2].alt === 6500 && p.wps[3].alt === undefined, p.wps);
    await page.click('#plan-reverse');
    p = await planState(page);
    check('Nochmals umkehren stellt die Stufen wieder her', p.wps[0].alt === 6500 && p.wps[1].alt === 7500 && p.wps[2].alt === undefined, p.wps);

    // Speichern und laden
    await page.click('#plan-save');
    await page.waitForFunction(() => /gespeichert/.test(document.getElementById('plan-feedback').textContent), null, { timeout: 5000 }).catch(() => {});
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('alpinav.routes') || '[]')[0]);
    check('Gespeicherte Route enthält Stufen und Raten', stored && stored.climb === 1200 && stored.sink === 500 && stored.wps[0].alt_ft === 6500 && stored.wps[1].alt_ft === 7500 && stored.wps[3].alt_ft === undefined, stored && { climb: stored.climb, sink: stored.sink, wps: stored.wps.map(w => w.alt_ft) });
    await page.click('#plan-new');
    check('«Neu» behält die Raten des Flugzeugs', (await planState(page)).climb === 1200 && (await stats(page)).groups.plan.paths === 0);
    await page.click('#plan-saved .saved-row .pick');
    await page.waitForFunction(() => window.AlpiPlan.get().wps.length === 4, null, { timeout: 5000 }).catch(() => {});
    p = await planState(page);
    check('Geladene Route hat ihre Stufen wieder', p.wps[0].alt === 6500 && p.wps[1].alt === 7500 && p.legs[1].set && p.climb === 1200, p.wps);
    await waitCalc(page);

    // Export
    const grab = async sel => { const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }), page.click(sel)]); return { name: dl.suggestedFilename(), body: fs.readFileSync(await dl.path(), 'utf8') }; };
    const kml = await grab('#plan-export [data-format="kml"]');
    const coords = ((kml.body.match(/<LineString>[\s\S]*?<coordinates>([\s\S]*?)<\/coordinates>/) || [])[1] || '').trim().split(/\s+/).map(t => t.split(',').map(Number));
    console.log('        KML:', coords.length, 'Punkte, Höhen', coords.map(c => c[2]).join(' '));
    p = await planState(page);
    check('KML: Flugbahn in 3D mit Vorhang, vom Platz über die Stufen bis zum Ende der Flugbahn', /<extrude>1<\/extrude><altitudeMode>absolute<\/altitudeMode>/.test(kml.body) && coords.length >= 5 && Math.abs(coords[0][2] - 510) < 8
      && Math.abs(Math.max.apply(null, coords.map(c => c[2])) - 2286) < 2 && Math.abs(coords[coords.length - 1][2] - p.vp.last) < 2 && coords.some(c => Math.abs(c[2] - 6500 / M2FT) < 2), coords);
    const jsn = JSON.parse((await grab('#plan-export [data-format="json"]')).body);
    check('AlpiNav-Datei mit Stufen und Raten', jsn.climb === 1200 && jsn.sink === 500 && jsn.alt_ft === 5500 && jsn.wps[0].alt_ft === 6500 && jsn.wps[1].alt_ft === 7500 && jsn.wps[2].alt_ft === undefined, jsn);
    const ff = await page.evaluate(() => { const a = document.getElementById('plan-foreflight'); a.addEventListener('click', e => e.preventDefault()); a.click(); return a.href; });
    check('ForeFlight-Link nennt die höchste Stufe', /\+100kts\+7500ft$/.test(ff), ff);
    await page.click('#plan-new');
    const tmp = path.join(OUT, 'import-stufen.json'); fs.writeFileSync(tmp, JSON.stringify(jsn));
    await page.setInputFiles('#plan-import', tmp);
    await page.waitForFunction(() => window.AlpiPlan.get().wps.length === 4, null, { timeout: 5000 }).catch(() => {});
    p = await planState(page);
    check('Wieder eingelesen: Stufen und Raten sind da', p.wps[0].alt === 6500 && p.wps[1].alt === 7500 && p.climb === 1200, p);

    // Stufe löschen, Lufträume und Schalter
    await page.fill('#plan-legs .leg-alt[data-leg="0"]', '');
    await page.press('#plan-legs .leg-alt[data-leg="0"]', 'Enter');
    await page.waitForFunction(() => window.AlpiPlan.get().wps[0].alt_ft === undefined, null, { timeout: 5000 }).catch(() => {});
    p = await planState(page);
    check('Leeres Feld: der Abschnitt fliegt wieder auf der allgemeinen Flughöhe', p.wps[0].alt === undefined && p.legs[0].alt === 5500 && !p.legs[0].set, p.legs);
    await page.waitForFunction(() => document.querySelectorAll('#plan-airspace .as-row').length > 0, null, { timeout: 8000 }).catch(() => {});
    const asp = await text(page, '#plan-airspace');
    check('Lufträume werden gegen alle geplanten Höhen geprüft', /eine der geplanten Flughöhen \(5’500 bis 7’500 ft\)/.test(asp), asp && asp.slice(-260));
    await page.evaluate(() => window.AlpiNavApp.setTab('karte'));
    await page.uncheck('#routes3d');
    p = await planState(page);
    check('Schalter aus: die Flugbahn verschwindet aus der Luft, die Kurslinie ist wieder kräftig', p.plan3d.length === 0 && p.lineOpacity === 1, { n: p.plan3d.length, op: p.lineOpacity });
    await page.check('#routes3d');
    p = await planState(page);
    check('Schalter ein: die Flugbahn ist zurück', p.plan3d.length > 0 && p.lineOpacity === 0.5);

    // Der Entwurf übersteht das Neuladen mit seinen Stufen
    await page.waitForTimeout(500);
    await page.reload();
    await page.waitForFunction(() => window.AlpiNavApp && window.AlpiNavApp.map && window.AlpiNavApp.map.loaded() && document.getElementById('splash').hidden, null, { timeout: 60000 });
    await page.waitForFunction(() => window.AlpiPlan && window.AlpiPlan.get().wps.length === 4 && window.AlpiRoute3D.peek('plan').length > 0, null, { timeout: 20000 }).catch(() => {});
    p = await planState(page);
    check('Nach dem Neuladen: Stufen, Raten und die Flugbahn in 3D sind wieder da', p.wps[1].alt === 7500 && p.climb === 1200 && p.plan3d.length > 0, { wps: p.wps, climb: p.climb, n: p.plan3d.length });

    // Route ohne Flugplätze: sie beginnt und endet in der Luft
    await page.evaluate(() => window.AlpiPlan.set({ name: 'In der Luft', tas: 100, burn: 30, alt_ft: 6500, wps: [{ name: 'Thun', kind: 'place', lon: 7.628, lat: 46.757, elev_m: 560 }, { name: 'Interlaken', kind: 'place', lon: 7.86, lat: 46.685, elev_m: 566, alt_ft: 8500 }, { name: 'Brienz', kind: 'place', lon: 8.03, lat: 46.75, elev_m: 566 }] }, { fit: false }));
    await waitCalc(page);
    p = await planState(page);
    console.log('        ohne Plätze:', JSON.stringify({ atWp: p.vp.atWp.map(a => Math.round(a * M2FT)), toc: p.vp.toc, tod: p.vp.tod }));
    check('Ohne Flugplätze beginnt die Flugbahn auf der Flughöhe, steigt vor Interlaken auf die Stufe und endet in der Luft', p.vp.start === null && p.vp.end === null && Math.abs(p.vp.first * M2FT - 6500) < 2 && Math.abs(p.vp.atWp[1] * M2FT - 8500) < 2
      && Math.abs(p.vp.last * M2FT - 8500) < 2 && p.vp.toc === null && p.vp.tod === null, p.vp);

    const errs = log.errors.filter(e => !ignore(e));
    check('Keine Fehler in der Konsole', errs.length === 0 && !log.warnings.some(w => /3D-Routen/.test(w)), errs.slice(0, 6));
    await browser.close();
  }

  /* ---------- 3. Schmaler Touchscreen, dunkel ---------- */
  if (want('handy')) {
    const { browser, page, log } = await open({ mapterhorn: 'aws', viewport: { width: 390, height: 844 }, touch: true, mobile: true, dark: true, dpr: 2 });
    await settle(page);
    const st = await stats(page), z = await page.evaluate(() => window.AlpiNavApp.map.getZoom());
    // in der Übersicht (unter Zoom 6.6) nur das amtliche Netz: die 69 Teilstücke der GAFOR-Routen, ohne die 20 der Passrouten
    check('Handy: die Bänder zeichnen ohne Fehler, in der Übersicht nur die GAFOR-Routen', st.attached && st.enabled && !st.error && z < 6.6 && st.groups.gafor.paths === 69, { z, st });
    await page.evaluate(() => window.AlpiNavApp.map.jumpTo({ zoom: 7 }));
    await settle(page);
    check('Handy: näher dazu auch die Passrouten', (await stats(page)).groups.gafor.paths === 89, (await stats(page)).groups.gafor);
    await page.evaluate(() => {
      const app = window.AlpiNavApp, ap = id => { const a = app.data.airports.find(x => x.icao === id); return { name: a.icao + ' ' + a.name, id: a.icao, kind: 'airport', lon: a.lon, lat: a.lat, elev_m: a.elev_ft / 3.28084 }; };
      window.AlpiPlan.set({ name: 'Stufenflug', tas: 100, burn: 30, alt_ft: 5500, wps: [ap('LSZB'), { name: 'Thun', kind: 'place', lon: 7.628, lat: 46.757, elev_m: 560, alt_ft: 7500 }, { name: 'Brienz', kind: 'place', lon: 8.03, lat: 46.75, elev_m: 566 }, ap('LSMM')] });
      app.setTab('plan');
    });
    await waitCalc(page);
    await page.evaluate(() => document.querySelector('#plan-legs .leg-alt').scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(300);
    const m = await page.evaluate(() => { const b = document.getElementById('tab-plan'), i = document.querySelector('#plan-legs .leg-alt[data-leg="1"]'), r = i.getBoundingClientRect(), cs = getComputedStyle(i);
      return { sw: b.scrollWidth, cw: b.clientWidth, w: r.width, h: r.height, font: parseFloat(cs.fontSize), value: i.value, right: r.right, vw: window.innerWidth }; });
    console.log('        Feld auf dem Handy:', JSON.stringify(m));
    check('Handy: Höhenfelder gross genug zum Tippen, Schrift 16 px (kein Zoom beim Antippen), nichts ragt hinaus', m.w >= 64 && m.h >= 30 && m.font >= 16 && m.value === '7500' && m.right <= m.vw && m.sw <= m.cw + 1, m);
    await shot(page, '92-stufen-handy');
    await page.evaluate(() => window.AlpiNavApp.setPanel(false));
    await still(page);
    const card = await page.evaluate(() => { const c = document.getElementById('plan-card'), r = c.getBoundingClientRect(); return { hidden: c.hidden, l: r.left, r: r.right, vw: window.innerWidth, path: !!c.querySelector('.p-path'), over: document.documentElement.scrollWidth > window.innerWidth }; });
    check('Handy: Profilkarte mit Flugbahn passt in die Breite', !card.hidden && card.path && card.l >= 0 && card.r <= card.vw && !card.over, card);
    await shot(page, '93-flugbahn-handy');
    const errs = log.errors.filter(e => !ignore(e));
    check('Handy: keine Fehler in der Konsole', errs.length === 0 && !log.warnings.some(w => /3D-Routen/.test(w)), errs.slice(0, 6));
    await browser.close();
  }

  console.log(fails.length ? '\n' + fails.length + ' Prüfung(en) fehlgeschlagen:\n - ' + fails.join('\n - ') : '\nAlle Prüfungen bestanden.');
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
