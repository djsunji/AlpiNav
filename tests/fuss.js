/* Startseite, Wandern, Hütten, Flugplätze in 3D und Flugschulen im Browser prüfen:
 *   node tests/fuss.js [start|wege|ersatz|flugplatz]
 * Die Vektorkacheln von swisstopo kommen aus der Testwelt (vtworld.js): ein kleines Wanderwegnetz oberhalb von Grindelwald und der
 * Flugplatz Bern-Belp mit Pisten und Gebäuden. Die Hütten kommen aus den festen Antworten in harness.js, die Geländehöhen von den
 * offenen AWS-Kacheln. Länge und Netz rechnet die Prüfung zum Vergleich unter Node mit denselben Linien nach. */
'use strict';
const path = require('path');
const { open, settle } = require('./harness');
const T = require('../src/trails.js');
const VTW = require('./vtworld.js');
const P = VTW.P;
const OUT = path.join(__dirname, 'out');
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + '.png') });
const FUSS = { mode: { mode: 'fuss', ask: false } };
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

(async () => {
  const only = process.argv[2] || '';
  const want = n => !only || only.split(',').includes(n);
  const fails = [];
  const check = (name, cond, extra) => { if (!cond) { fails.push(name); console.log('FEHLER  ' + name, extra === undefined ? '' : JSON.stringify(extra)); } else console.log('ok      ' + name); };
  const ignore = t => /Failed to load resource|net::ERR_FAILED|ERR_BLOCKED_BY_CLIENT|registered handler|willReadFrequently|GPU stall/.test(t);
  const noErrors = (log, name) => { const errs = log.errors.filter(e => !ignore(e)), warn = log.warnings.filter(w => /AlpiNav|GL_INVALID|WebGL: INVALID/.test(w)); check(name, errs.length === 0 && warn.length === 0, errs.concat(warn).slice(0, 6)); };
  const still = async page => { await settle(page); await page.waitForTimeout(700); await settle(page); };
  const jump = async (page, cam) => { await page.evaluate(c => window.AlpiNavApp.map.jumpTo(c), cam); await still(page); };
  const click = (page, sel) => page.evaluate(s => document.querySelector(s).click(), sel);
  const stored = (page, key) => page.evaluate(k => JSON.parse(localStorage.getItem('alpinav.' + k) || 'null'), key);
  const pop = page => page.evaluate(() => { const p = document.querySelector('.maplibregl-popup-content'); return p ? p.innerText.replace(/\s+/g, ' ').trim() : null; });
  const until = (page, fn, arg, ms) => page.waitForFunction(fn, arg, { timeout: ms || 20000 }).then(() => true, () => false);
  const vis = (page, id) => page.evaluate(i => { const m = window.AlpiNavApp.map; return m.getLayer(i) ? (m.getLayoutProperty(i, 'visibility') || 'visible') : 'fehlt'; }, id);
  const tabs = page => page.evaluate(() => Array.from(document.querySelectorAll('.tabs [data-tab]')).filter(b => !b.hidden).map(b => b.getAttribute('data-tab')).join(','));
  // auf die Karte klicken, dort wo ein Ort liegt (die Maus wie ein Mensch, damit der ganze Weg über die Karte läuft)
  const at = (page, ll) => page.evaluate(c => { const m = window.AlpiNavApp.map, p = m.project(c), r = m.getCanvas().getBoundingClientRect(); return { x: r.left + p.x, y: r.top + p.y }; }, ll);
  const clickAt = async (page, ll) => { const p = await at(page, ll); await page.mouse.click(p.x, p.y); return p; };
  const rendered = (page, layers) => page.evaluate(ls => { const m = window.AlpiNavApp.map, ids = {}; ls.forEach(l => { ids[l] = m.getLayer(l) ? Array.from(new Set(m.queryRenderedFeatures({ layers: [l] }).map(f => f.id))).sort() : null; }); return ids; }, layers);
  const S = page => page.evaluate(() => window.AlpiTrails.state());

  /* ================= Startseite: zu Fuss oder in der Luft ================= */
  if (want('start')) {
    const { browser, page, log } = await open({ mapterhorn: 'aws', store: { mode: null } });
    await still(page);
    const st = () => page.evaluate(() => ({ start: document.documentElement.getAttribute('data-start'), mode: document.documentElement.getAttribute('data-mode'), app: window.AlpiNavApp.mode(),
      pressed: Array.from(document.querySelectorAll('#start [data-pick]')).map(b => b.getAttribute('data-pick') + ':' + b.getAttribute('aria-pressed')).join(','),
      focus: document.activeElement ? document.activeElement.getAttribute('data-pick') || document.activeElement.id : '', chip: document.getElementById('mode-btn-text').textContent,
      tab: window.AlpiNavApp.settings.tab, title: document.getElementById('panel-title').textContent }));
    let s = await st();
    check('Beim ersten Start fragt die Startseite: in der Luft oder zu Fuss', s.start === 'open' && await page.isVisible('#start .start-card') && s.pressed === 'luft:true,fuss:false' && s.focus === 'luft', s);
    check('Die Karte lädt dahinter schon', await page.evaluate(() => !!window.AlpiNavApp.map.loaded()), null);
    await shot(page, 'f1-startseite');
    await page.click('#start [data-pick="fuss"]');
    await until(page, () => window.AlpiHuts.state().state === 'ready', null, 20000);
    await still(page);
    s = await st();
    check('«Zu Fuss»: die Startseite geht zu, die App ist zu Fuss und merkt es sich, fragt aber beim nächsten Start wieder', !s.start && s.mode === 'fuss' && s.app === 'fuss' && s.chip === 'Zu Fuss' &&
      JSON.stringify(await stored(page, 'mode')) === '{"mode":"fuss","ask":true}', [s, await stored(page, 'mode')]);
    let t = await tabs(page);
    check('Zu Fuss: Reiter «Wandern» offen, die Reiter fürs Fliegen sind weg', t === 'wandern,wetter,karte,konto,info' && s.tab === 'wandern' && s.title === 'Wandern', [t, s.tab, s.title]);
    let v = { airports: await vis(page, 'airports'), route: await vis(page, 'route-line-gafor'), hike: await vis(page, 'trails-vt-hiking'), huts: await vis(page, 'huts-sym') };
    check('Zu Fuss: keine Flugplätze und Flugrouten auf der Karte, dafür Wanderwege und Hütten', v.airports === 'none' && v.route === 'none' && v.hike === 'visible' && v.huts === 'visible', v);

    await page.click('#mode-btn');
    await page.waitForTimeout(300);
    s = await st();
    check('Der Knopf mit dem Modus öffnet die Startseite wieder, «Zu Fuss» ist gewählt', s.start === 'open' && s.pressed === 'luft:false,fuss:true' && s.focus === 'fuss', s);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    s = await st();
    check('Escape schliesst sie, ohne etwas zu ändern', !s.start && s.app === 'fuss', s);
    await page.click('#mode-btn');
    await page.waitForTimeout(200);
    await page.check('#start-skip');
    await page.click('#start [data-pick="luft"]');
    await still(page);
    s = await st();
    t = await tabs(page);
    v = { airports: await vis(page, 'airports'), hike: await vis(page, 'trails-vt-hiking'), huts: await vis(page, 'huts-sym') };
    check('«In der Luft» mit «nicht mehr fragen»: Flugplätze statt Wanderwege, Reiter fürs Fliegen, gemerkt', !s.start && s.app === 'luft' && s.chip === 'In der Luft' && v.airports === 'visible' && v.hike === 'none' && v.huts === 'none' &&
      t === 'gafor,wetter,plan,flug,schulen,karte,konto,info' && s.tab === 'gafor' && JSON.stringify(await stored(page, 'mode')) === '{"mode":"luft","ask":false}', [s, t, v]);
    await page.reload();
    await page.waitForFunction(() => window.AlpiNavApp && window.AlpiNavApp.map, null, { timeout: 60000 });
    await still(page);
    s = await st();
    check('Nach dem Neuladen: keine Startseite, gleich in der Luft', !s.start && s.app === 'luft' && s.mode === 'luft', s);
    noErrors(log, 'Keine Fehler in der Konsole');
    await browser.close();
  }

  /* ================= Wandern: Wegnetz, Abschnitt, Planer, Hütten ================= */
  if (want('wege')) {
    const { browser, page, log } = await open({ mapterhorn: 'aws', store: FUSS });
    await still(page);
    let s = await S(page);
    const ui = () => page.evaluate(() => ({ x: document.getElementById('k-trails-x').textContent, note: document.querySelector('#trails-box p').textContent,
      kinds: Array.from(document.querySelectorAll('.hike-kinds input')).map(i => i.id.replace('trails-kind-', '') + ':' + i.checked).join(','),
      plan: document.getElementById('hike-box').innerText.replace(/\s+/g, ' ').trim() }));
    let u = await ui();
    check('Zu Fuss sind Wanderwege, alle drei Kategorien und Klettersteige an', s.hike && s.ferrata && s.kinds.join() === 'hiking,mountain_hiking,alpine_hiking' && u.x === 'alle Wege' &&
      u.kinds === 'hiking:true,mountain_hiking:true,alpine_hiking:true', [s, u]);
    check('Aus der Übersicht holt die Karte noch keine Vektorkacheln, der Hinweis sagt, ab wann es Wege gibt', !log.requests.vt && /erscheinen, sobald man näher heranzoomt/.test(u.note), [log.requests.vt, u.note]);
    check('Der Planer erklärt, wie es geht', /^Wanderung planen Tippe auf der Karte einen Wanderweg an und wähle «Start hier»/.test(u.plan), u.plan);

    // ---------- das Wegnetz aus der Nähe ----------
    await jump(page, { center: [8.0565, 46.648], zoom: 12.6, pitch: 0, bearing: 0 });
    await until(page, () => window.AlpiNavApp.vtState().ok, null, 20000);
    await still(page);
    const ids = await rendered(page, ['trails-vt-hiking', 'trails-vt-mountain', 'trails-vt-alpine', 'trails-vt-casing']);
    console.log('        gezeichnet:', JSON.stringify(ids));
    check('Die Wanderwege kommen als Vektordaten: gelb, rot und blau je nach Kategorie, die Strasse nicht', log.requests.vt > 0 && ids['trails-vt-hiking'].join() === '101,103,105,106,107' &&
      ids['trails-vt-mountain'].join() === '102' && ids['trails-vt-alpine'].join() === '104' && !ids['trails-vt-casing'].includes(150), ids);
    s = await S(page); u = await ui();
    check('Kein Kartenbild als Ersatz, der Hinweis sagt, was ein Tippen zeigt', !s.raster && (await vis(page, 'trails-hike')) !== 'visible' && /einen Weg antippen zeigt Länge, Höhenmeter und Wanderzeit/.test(u.note), [s.raster, u.note]);
    await shot(page, 'f2-wegnetz');

    // ---------- Kategorien ----------
    await page.click('label.hk-row:has(#trails-kind-alpine_hiking)');
    await still(page);
    let r = await rendered(page, ['trails-vt-hiking', 'trails-vt-mountain', 'trails-vt-alpine']);
    u = await ui();
    check('Alpinwanderwege aus: die blaue Linie ist weg, so gemerkt und im Titel gezählt', (r['trails-vt-alpine'] || []).length === 0 && r['trails-vt-mountain'].join() === '102' && u.x === '2 von 3 Kategorien' &&
      (await stored(page, 'trails')).kinds.alpine_hiking === false, [r, u.x, await stored(page, 'trails')]);
    await page.click('label.hk-row:has(#trails-kind-alpine_hiking)');
    await still(page);
    u = await ui();
    check('Wieder an: alle Wege', u.x === 'alle Wege' && (await rendered(page, ['trails-vt-alpine']))['trails-vt-alpine'].join() === '104', u.x);

    // ---------- ein Abschnitt ----------
    await jump(page, { center: [8.0565, 46.655], zoom: 13, pitch: 0, bearing: 0 });
    const mB = mid(P.b1, P.b2), kmB = T.lengthKm([P.j1, P.b1, P.b2, P.first]);
    let p = await clickAt(page, mB);
    check('Der Punkt auf dem Bergwanderweg liegt rechts vom Bedienfeld', p.x > 470 && p.y > 60 && p.y < 860, p);
    await until(page, () => window.AlpiTrails.state().section && window.AlpiTrails.state().section.m, null, 25000);
    s = await S(page);
    let txt = await pop(page);
    console.log('        Abschnitt:', txt);
    console.log('        gemessen:', JSON.stringify(s.section));
    check('Antippen zeigt den Abschnitt bis zur nächsten Verzweigung: Bergwanderweg, Länge wie nachgerechnet', s.section && s.section.kind === 'mountain_hiking' && Math.abs(s.section.km - kmB) < 0.02 &&
      /^Wanderweg-Abschnitt Bergwanderweg/i.test(txt || '') && /Schwierigkeit SAC-Wanderskala T2 bis T3/.test(txt) && txt.indexOf('Länge ' + T.kmText(s.section.km)) >= 0, [s.section, kmB, txt]);
    const m = s.section.m;
    check('Höhenmeter aus dem Gelände: es geht von Bort hinauf zur First, vom tieferen Ende aus gesehen', m && m.up > 300 && m.up < 900 && m.down < m.up && m.max > 1900 && m.max < 2400 && m.min > 1300 && m.min < 1800, m);
    check('Wanderzeit nach DIN 33466 aus Länge und Höhenmetern, mit der Gegenrichtung', m && Math.abs(m.hours - T.walkHours(s.section.km, m.up, m.down)) < 1e-9 && Math.abs(m.back - T.walkHours(s.section.km, m.down, m.up)) < 1e-9 &&
      /Aufstieg \/ Abstieg [\d’]+ m \/ [\d’]+ m/.test(txt) && txt.indexOf('Wanderzeit ' + T.hoursText(m.hours)) >= 0, [m, txt]);
    const prof = await page.evaluate(() => { const f = document.querySelector('.maplibregl-popup-content figure.hike-prof'); return f ? { label: f.getAttribute('aria-label'), d: f.querySelector('.hp-line').getAttribute('d').split('L').length, cap: f.querySelector('figcaption').textContent } : null; });
    check('Im Fenster ein kleines Höhenprofil', prof && /^Höhenprofil: von /.test(prof.label) && prof.d > 20, prof);
    const halo = await page.evaluate(() => window.AlpiNavApp.map.getSource('trails-sel').serialize().data.features.length);
    check('Der Abschnitt ist auf der Karte hervorgehoben', halo === 1, halo);
    await shot(page, 'f3-abschnitt');

    // ---------- Planer: Start auf dem Bergwanderweg, Ziel auf dem Alpinwanderweg ----------
    await page.click('.maplibregl-popup-content .btn:text-is("Start hier")');
    await page.waitForTimeout(300);
    s = await S(page);
    check('«Start hier» setzt den Start, das Fenster geht zu, der Planer sagt, was noch fehlt', s.plan.a && !s.plan.b && !(await pop(page)) && /Jetzt einen Wanderweg beim Ziel antippen/.test((await ui()).plan), [s.plan, (await ui()).plan]);
    const mD = mid(P.d1, P.grat);
    await clickAt(page, mD);
    await until(page, () => window.AlpiTrails.state().section, null, 15000);
    txt = await pop(page);
    check('Antippen des Alpinwanderwegs: T4 bis T6', /Alpinwanderweg/.test(txt || '') && /T4 bis T6/.test(txt), txt);
    await page.click('.maplibregl-popup-content .btn:text-is("Ziel hier")');
    await until(page, () => { const p = window.AlpiTrails.state().plan; return p.res || p.err; }, null, 30000);
    await still(page);
    s = await S(page);
    const kmPlan = T.lengthKm([mB, P.b2, P.first]) + T.lengthKm([P.first, P.d1, mD]);
    console.log('        Planung:', JSON.stringify(s.plan));
    check('Der kürzeste Weg: über die First, erst Bergwanderweg, dann Alpinwanderweg, Länge wie nachgerechnet', s.plan.res && Math.abs(s.plan.res.km - kmPlan) < 0.05 &&
      s.plan.res.parts.map(x => x.kind).join() === 'mountain_hiking,alpine_hiking', [s.plan, kmPlan]);
    const pm = s.plan.res && s.plan.res.m;
    check('Höhenmeter und Zeit der Wanderung: hinauf zum Grat', pm && pm.up > 200 && pm.max > 2100 && Math.abs(pm.hours - T.walkHours(s.plan.res.km, pm.up, pm.down)) < 1e-9, pm);
    u = await ui();
    const box = await page.evaluate(() => ({ facts: Array.from(document.querySelectorAll('#hike-box .hike-facts dt')).map(n => n.textContent).join('|'), badge: (document.querySelector('#hike-box .hike-head .badge') || {}).textContent,
      bar: document.querySelectorAll('#hike-box .hike-kinds-bar span').length, legend: (document.querySelector('#hike-box .hike-kinds-legend') || {}).textContent, prof: !!document.querySelector('#hike-box .hike-prof.big'),
      ends: Array.from(document.querySelectorAll('#hike-box .hp-end')).map(n => n.innerText.replace(/\s+/g, ' ').trim()) }));
    check('Im Reiter: Länge, Zeit, Auf- und Abstieg, höchster Punkt, Gegenrichtung, die Anteile der Kategorien und das Profil', box.facts === 'Länge|Wanderzeit|Aufstieg|Abstieg|Höchster Punkt|Gegenrichtung' &&
      box.badge === T.hoursText(pm.hours) && box.bar === 2 && /^Bergwanderweg [\d,]+ (k?m)Alpinwanderweg [\d,]+ (k?m)$/.test(box.legend) && box.prof && box.ends.length === 2, box);
    const line = await page.evaluate(() => { const m = window.AlpiNavApp.map, f = id => (m.getSource(id) ? m.getSource(id).serialize().data.features : []);
      return f('trails-plan').map(x => x.geometry.type + ':' + x.geometry.coordinates.length).concat(f('trails-plan-pt').map(x => x.geometry.type + ':' + x.properties.l)).join(','); });
    const drawn = await rendered(page, ['trails-plan-line', 'trails-plan-pts']);
    check('Auf der Karte: die Linie der Wanderung mit Start A und Ziel B', /^LineString:\d+,Point:A,Point:B$/.test(line) && drawn['trails-plan-line'] && drawn['trails-plan-line'].length === 1 && drawn['trails-plan-pts'] && drawn['trails-plan-pts'].length === 1, [line, drawn]);
    const keep = await stored(page, 'hike-plan');
    check('Start und Ziel bleiben gespeichert', keep && keep.a && keep.b && Math.abs(keep.a.lon - s.plan.a.lon) < 1e-9, keep);
    await shot(page, 'f4-planer');
    await page.click('#hike-box .btn:text-is("Umkehren")');
    await page.waitForTimeout(300);
    const s2 = await S(page);
    check('«Umkehren»: Start und Ziel tauschen, Auf- und Abstieg auch', s2.plan.a.lon === s.plan.b.lon && s2.plan.res.m.up === pm.down && s2.plan.res.m.down === pm.up && s2.plan.res.parts[0].kind === 'alpine_hiking', s2.plan);

    // ---------- Planer und Kategorien: ohne Bergwanderwege führt der Weg aussen herum ----------
    await page.evaluate(([a, b]) => { window.AlpiTrails.clearPlan(); window.AlpiTrails.planEnd('a', { lng: a[0], lat: a[1], name: 'Grindelwald' }); window.AlpiTrails.planEnd('b', { lng: b[0], lat: b[1], name: 'First' }); }, [P.grindelwald, P.first]);
    await until(page, () => { const p = window.AlpiTrails.state().plan; return !p.busy && (p.res || p.err); }, null, 30000);
    s = await S(page);
    const kmAB = T.lengthKm(VTW.TRAILS.A.coords) + T.lengthKm(VTW.TRAILS.B.coords);
    check('Grindelwald – First mit allen Wegen: gelb, dann rot', s.plan.res && s.plan.res.parts.map(x => x.kind).join() === 'hiking,mountain_hiking' && Math.abs(s.plan.res.km - kmAB) < 0.03, [s.plan.res, kmAB]);
    await page.click('label.hk-row:has(#trails-kind-mountain_hiking)');
    await until(page, () => { const p = window.AlpiTrails.state().plan; return !p.busy && (p.res || p.err); }, null, 30000);
    s = await S(page);
    const kmACE = T.lengthKm(VTW.TRAILS.A.coords) + T.lengthKm([P.j1, P.c1, P.j2]) + T.lengthKm(VTW.TRAILS.E.coords);
    check('Ohne Bergwanderwege: nur gelbe Wege, über Waldspitz-Abzweig, länger', s.plan.res && s.plan.res.parts.map(x => x.kind).join() === 'hiking' && Math.abs(s.plan.res.km - kmACE) < 0.03, [s.plan.res, kmACE]);
    await page.click('label.hk-row:has(#trails-kind-mountain_hiking)');
    await until(page, () => { const p = window.AlpiTrails.state().plan; return !p.busy && (p.res || p.err); }, null, 30000);

    // ---------- Hütten ----------
    await page.evaluate(() => window.AlpiTrails.clearPlan());
    await jump(page, { center: [8.0565, 46.655], zoom: 13, pitch: 0, bearing: 0 });
    await until(page, () => window.AlpiHuts.state().state === 'ready', null, 20000);
    await still(page);
    const h = await page.evaluate(() => window.AlpiHuts.state());
    const names = await page.evaluate(() => window.AlpiHuts.list().map(x => x.name).sort().join('|'));
    check('Hütten aus OpenStreetMap: SAC-Hütte, Berghaus, Biwak, ohne Hotel', h.on && h.state === 'ready' && log.requests.huts === 1 && /Berghaus Bort/.test(names) && /Biwak am Grat/.test(names) && /Testhütte First/.test(names) && !/Hotel/.test(names), [h, names, log.requests.huts]);
    const list = await page.evaluate(() => ({ x: document.getElementById('w-huts-x').textContent, rows: Array.from(document.querySelectorAll('#huts-box .hut-row')).map(b => b.innerText.replace(/\s+/g, ' ').trim()) }));
    console.log('        Hütten in der Nähe:', JSON.stringify(list));
    check('Im Reiter: die Hütten in der Nähe mit Art, Höhe, Plätzen und Telefon', list.rows.some(r => /^Testhütte First SAC-Hütte · 2’167 m · 40 Plätze · Telefon [\d,]+ km$/.test(r)) && list.rows.some(r => /^Biwak am Grat Biwak · 2’380 m/.test(r)) && list.x === String(h.count), list);
    const hutsOn = await page.evaluate(() => Array.from(new Set(window.AlpiNavApp.map.queryRenderedFeatures({ layers: ['huts-sym'] }).map(f => f.properties.id))).sort());
    check('Die Hütten stehen als Zeichen auf der Karte', hutsOn.length >= 3 && hutsOn.includes('hn501') && hutsOn.includes('hn503'), hutsOn);

    // die Hütte auf der First liegt auf dem Treffpunkt von drei Wegen: die Hütte geht dem Weg vor
    await clickAt(page, [8.0549, 46.6594]);
    await until(page, () => document.querySelector('.maplibregl-popup-content') && /Testhütte/.test(document.querySelector('.maplibregl-popup-content').textContent), null, 8000);
    txt = await pop(page);
    console.log('        Hütte:', txt);
    const links = await page.evaluate(() => Array.from(document.querySelectorAll('.maplibregl-popup-content a')).map(a => a.textContent + ' ' + a.getAttribute('href') + (a.target ? ' ' + a.target : '') + (a.classList.contains('primary') ? ' *' : '')));
    check('Ein Klick auf die Hütte zeigt sie und nicht den Weg: SAC-Hütte mit Höhe, Plätzen, Winterraum, Reservation und Kontakt',
      /^SAC-Hütte Testhütte First/i.test(txt || '') && /Betreiber SAC Sektion Grindelwald/.test(txt) && /Schlafplätze 40/.test(txt) && /Winterraum ja/.test(txt) && /Reservation nötig/.test(txt) && /Telefon \+41 33 853 12 84/.test(txt) && /E-Mail huette@example\.ch/.test(txt), txt);
    check('Anrufen, E-Mail und Website als Knöpfe, Anrufen zuerst', links[0] === 'Anrufen tel:+41338531284 *' && links.includes('E-Mail mailto:huette@example.ch') && links.includes('Website https://example.ch/huette _blank'), links);
    const camNear = await page.evaluate(() => Array.from(document.querySelectorAll('.maplibregl-popup-content .cam-near')).map(b => b.textContent));
    check('Die Webcam auf der First steht als Knopf im Fenster der Hütte', camNear.length === 1 && camNear[0] === 'Webcam', camNear);
    await page.click('.maplibregl-popup-content .btn:text-is("Weg hierher planen")');
    await page.waitForTimeout(300);
    s = await S(page);
    check('«Weg hierher planen» setzt die Hütte als Ziel', s.plan.b && s.plan.b.name === 'Testhütte First' && !s.plan.a && !(await pop(page)), s.plan);
    await page.evaluate(() => window.AlpiHuts.open('hw502'));
    await page.waitForTimeout(400);
    const bort = await page.evaluate(() => Array.from(document.querySelectorAll('.maplibregl-popup-content a')).map(a => a.getAttribute('href')));
    txt = await pop(page);
    check('Berghaus: Telefon mit Vorwahl, Website mit https', /^Berghütte Berghaus Bort/i.test(txt || '') && bort.includes('tel:+41338530000') && bort.includes('https://www.example.org'), [txt, bort]);
    await page.evaluate(() => window.AlpiHuts.open('hn505'));
    await page.waitForTimeout(400);
    const bad = await page.evaluate(() => Array.from(document.querySelectorAll('.maplibregl-popup-content a')).map(a => a.getAttribute('href')));
    txt = await pop(page);
    check('Falsche Angaben werden nicht zu Links', /Kontakt in OpenStreetMap nicht erfasst/.test(txt || '') && !bad.some(x => /^(tel|mailto|javascript):/i.test(x)), [txt, bad]);
    await page.evaluate(() => window.AlpiNavApp.closePopup());

    // ---------- in der Luft ----------
    await page.evaluate(() => window.AlpiNavApp.setMode('luft'));
    await still(page);
    const air = { hike: await vis(page, 'trails-vt-hiking'), plan: await vis(page, 'trails-plan-line'), huts: await vis(page, 'huts-sym'), tabs: await tabs(page) };
    check('In der Luft: keine Wanderwege, keine Wanderung, keine Hütten', air.hike === 'none' && air.huts === 'none' && air.plan !== 'visible' && !/wandern/.test(air.tabs), air);
    await page.evaluate(() => window.AlpiNavApp.setMode('fuss'));
    await still(page);
    check('Wieder zu Fuss: alles wieder da', (await vis(page, 'trails-vt-hiking')) === 'visible' && (await vis(page, 'huts-sym')) === 'visible', null);
    noErrors(log, 'Keine Fehler in der Konsole');
    await browser.close();
  }

  /* ================= Ersatz: der Vektordienst antwortet nicht ================= */
  if (want('ersatz')) {
    const { browser, page, log } = await open({ mapterhorn: 'aws', vt: false, store: FUSS });
    await still(page);
    await jump(page, { center: [8.0565, 46.6475], zoom: 12.5, pitch: 0, bearing: 0 });
    await until(page, () => window.AlpiNavApp.vtState().failed, null, 20000);
    await still(page);
    const s = await S(page);
    const note = await page.evaluate(() => document.querySelector('#trails-box p').textContent);
    check('Ohne Vektordaten zeigt das Kartenbild der Wanderwege das Netz, der Hinweis sagt es', s.raster && (await vis(page, 'trails-hike')) === 'visible' && log.requests.hike > 0 && /Kartenbild der Wanderwege, ohne Antippen und Planen/.test(note), [s.raster, note, log.requests]);
    check('Die Kategorien lassen sich dann nicht wählen', await page.evaluate(() => Array.from(document.querySelectorAll('.hike-kinds input')).every(i => i.disabled)), null);
    await page.evaluate(([a, b]) => { window.AlpiTrails.planEnd('a', { lng: a[0], lat: a[1] }); window.AlpiTrails.planEnd('b', { lng: b[0], lat: b[1] }); }, [P.grindelwald, P.first]);
    await until(page, () => { const p = window.AlpiTrails.state().plan; return !p.busy && (p.res || p.err); }, null, 20000);
    const pl = (await S(page)).plan;
    check('Der Planer sagt, dass das Wegnetz fehlt', !pl.res && /Wegnetz von swisstopo ist im Moment nicht abrufbar/.test(pl.err), pl);
    await page.evaluate(() => window.AlpiNavApp.setMode('luft'));
    await jump(page, { center: [7.4995, 46.914], zoom: 14, pitch: 0, bearing: 0 });
    const ap = await page.evaluate(() => window.AlpiAirports3D.state());
    check('In der Luft: ohne Vektordaten keine Flugplätze in 3D, die Karte bleibt wie bisher', (await vis(page, 'ap3d-runway')) !== 'visible' && Object.keys(ap.detail).length === 0, ap);
    noErrors(log, 'Keine Fehler in der Konsole');
    await browser.close();
  }

  /* ================= Flugplätze in 3D und Flugschulen ================= */
  if (want('flugplatz')) {
    const { browser, page, log } = await open({ mapterhorn: 'aws' });
    await still(page);
    check('In der Luft: Flugplätze in 3D sind an, noch nichts geladen', await page.evaluate(() => { const s = window.AlpiAirports3D.state(); return s.on && Object.keys(s.detail).length === 0; }) && !log.requests.vt, log.requests.vt);
    await jump(page, { center: [7.5005, 46.9135], zoom: 14.3, pitch: 0, bearing: 0 });
    await until(page, () => { const d = window.AlpiAirports3D.state().detail.LSZB; return d && d.state !== 'loading'; }, null, 25000);
    await still(page);
    let a = await page.evaluate(() => window.AlpiAirports3D.state());
    console.log('        Bern-Belp:', JSON.stringify(a.detail));
    const d = a.detail.LSZB || {};
    check('Bern-Belp: Pisten aus den Vektordaten erkannt, Gebäude der Anlage gefunden', d.state === 'ready' && d.runways === 2 && d.buildings === 3, d);
    check('Pistennummern wie auf der Piste: 14 und 32', (d.names || []).includes('14') && (d.names || []).includes('32'), d.names);
    const r = await rendered(page, ['ap3d-runway', 'ap3d-grass', 'ap3d-taxiway', 'ap3d-apron', 'ap3d-center', 'ap3d-labels', 'ap3d-bars', 'ap3d-bld']);
    console.log('        gezeichnet:', JSON.stringify(r));
    check('Piste, Graspiste, Rollweg und Vorfeld als Flächen, Mittellinie, Schwellen und Nummern darauf', r['ap3d-runway'].includes(201) && r['ap3d-grass'].includes(202) && r['ap3d-taxiway'].includes(203) && r['ap3d-apron'].includes(204) &&
      (await page.evaluate(() => window.AlpiNavApp.map.queryRenderedFeatures({ layers: ['ap3d-center'] }).length)) > 0 && (await page.evaluate(() => window.AlpiNavApp.map.queryRenderedFeatures({ layers: ['ap3d-labels'] }).length)) >= 2, r);
    await jump(page, { center: [7.5045, 46.9125], zoom: 15.5, pitch: 60, bearing: -40 });
    const bld = await page.evaluate(() => window.AlpiNavApp.map.queryRenderedFeatures({ layers: ['ap3d-bld'] }).map(f => f.properties.class + ':' + f.properties.h).sort());
    check('Gebäude stehen in 3D mit ihrer Höhe: Terminal, Hangar und Turm', bld.includes('building:14') && bld.includes('building:11') && bld.includes('tower:26'), bld);
    const order = await page.evaluate(() => window.AlpiNavApp.map.getLayersOrder());
    const io = n => order.indexOf(n);
    // Flächen und Linien liegen im Stapel am Boden unter den Routen, Gebäude und Namen darüber (app.drapeBefore)
    check('Die Flächen liegen unter den Routen und den Zeichen der Flugplätze, Gebäude und Namen darüber', io('ap3d-runway') > 0 && io('ap3d-runway') < io('airports') && (io('route-glow') < 0 || (io('ap3d-center') < io('route-glow') && io('ap3d-bld') > io('route-glow'))) && io('ap3d-labels') > io('ap3d-center'), order.filter(l => /ap3d|airports|route-glow/.test(l)));
    await shot(page, 'f5-flugplatz-3d');
    await page.evaluate(() => window.AlpiAirports3D.set(false));
    await page.waitForTimeout(200);
    check('Ausschalten nimmt Pisten und Gebäude weg und wird gemerkt', (await vis(page, 'ap3d-runway')) === 'none' && (await vis(page, 'ap3d-bld')) === 'none' && (await stored(page, 'ap3d')).on === false, null);
    await page.evaluate(() => window.AlpiAirports3D.set(true));
    await page.evaluate(() => window.AlpiNavApp.setMode('fuss'));
    await page.waitForTimeout(300);
    check('Zu Fuss sind die Flugplätze in 3D weg', (await vis(page, 'ap3d-runway')) === 'none' && (await vis(page, 'ap3d-bld')) === 'none', null);
    await page.evaluate(() => window.AlpiNavApp.setMode('luft'));
    await page.waitForTimeout(300);
    check('In der Luft wieder da', (await vis(page, 'ap3d-runway')) === 'visible', null);

    // ---------- Flugschulen ----------
    await jump(page, { center: [7.4995, 46.914], zoom: 9, pitch: 0, bearing: 0 });
    await page.click('#tabbtn-schulen');
    await page.waitForTimeout(300);
    const sch = () => page.evaluate(() => ({ chips: Array.from(document.querySelectorAll('#schools-box .chip')).map(b => b.querySelector('b').textContent + (b.getAttribute('aria-pressed') === 'true' ? '*' : '')),
      title: document.querySelector('#schools-box .school-ap').textContent, count: document.querySelector('#schools-box .school-ap-head .badge').textContent,
      cards: Array.from(document.querySelectorAll('#schools-box article.school h3')).map(h => h.textContent) }));
    let c = await sch();
    const want10 = await page.evaluate(() => window.AlpiSchools.airports());
    console.log('        Schulen:', JSON.stringify(c));
    check('Rubrik «Schulen»: alle Flugplätze mit Flugschulen, der nächste zuerst und gewählt', c.chips.length === want10.length && c.chips[0] === 'LSZB*' && /^LSZB\s+/.test(c.title) && c.count === '2 Schulen' && c.cards.length === 2, [c, want10]);
    await page.click('#schools-box .chip[data-icao="LSZF"]');
    await page.waitForTimeout(200);
    c = await sch();
    const card = await page.evaluate(() => { const a = document.querySelector('#schools-box article.school'); return { rows: Array.from(a.querySelectorAll('table.school-fleet tbody tr')).map(tr => tr.innerText.replace(/\s+/g, ' ').trim()),
      prices: Array.from(a.querySelectorAll('dl.school-prices div')).map(n => n.innerText.replace(/\s+/g, ' ').trim()), src: a.querySelector('.school-src').innerText, links: Array.from(a.querySelectorAll('.school-src a')).map(x => x.getAttribute('href')) }; });
    const data = await page.evaluate(() => window.ALPINAV_SCHOOLS.schools.filter(s => s.icao.includes('LSZF')));
    console.log('        Birrfeld:', JSON.stringify(card));
    check('Birrfeld: eine Schule, Flugzeuge mit Kennzeichen und Preisen genau wie veröffentlicht', c.cards.length === data.length && card.rows.length === data[0].fleet.length && data[0].fleet.every((f, i) => card.rows[i].indexOf(f.type) === 0 && (!f.price || card.rows[i].endsWith(f.price))), [c, card.rows]);
    check('Preise der Ausbildung und Quelle mit Datum', card.prices.length === (data[0].prices || []).length && /Abgerufen am 6\.12\.2026\./.test(card.src) && card.links.length >= 1 && card.links.every(x => /^https:\/\//.test(x)), card);
    check('Der gewählte Flugplatz wird gemerkt', (await stored(page, 'schools')).icao === 'LSZF', await stored(page, 'schools'));
    await shot(page, 'f6-flugschulen');
    // aus dem Fenster eines Flugplatzes
    await page.evaluate(() => window.AlpiNavApp.setTab('gafor'));
    await page.evaluate(() => { const A = window.AlpiNavApp; A.openAirport(A.data.airports.find(a => a.icao === 'LSZB')); });
    await page.waitForTimeout(300);
    const btn = await page.evaluate(() => Array.from(document.querySelectorAll('.maplibregl-popup-content .btn')).map(b => b.textContent));
    check('Im Fenster von Bern-Belp: «Flugschulen (2)»', btn.includes('Flugschulen (2)'), btn);
    await page.click('.maplibregl-popup-content .btn:text-is("Flugschulen (2)")');
    await page.waitForTimeout(300);
    c = await sch();
    check('Der Knopf öffnet die Rubrik bei diesem Flugplatz', (await page.evaluate(() => window.AlpiNavApp.settings.tab)) === 'schulen' && /^LSZB/.test(c.title) && c.cards.length === 2 && !(await pop(page)), c);
    await page.evaluate(() => { const A = window.AlpiNavApp; A.openAirport(A.data.airports.find(a => a.icao === 'LSZS')); });
    await page.waitForTimeout(300);
    const none = await page.evaluate(() => Array.from(document.querySelectorAll('.maplibregl-popup-content .btn')).map(b => b.textContent));
    check('Ein Flugplatz ohne erfasste Schule hat keinen solchen Knopf', !none.some(t => /Flugschulen/.test(t)), none);
    noErrors(log, 'Keine Fehler in der Konsole');
    await browser.close();
  }

  console.log(fails.length ? '\n' + fails.length + ' FEHLER' : '\nalles ok');
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
