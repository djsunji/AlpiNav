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
  const pop = page => page.evaluate(() => { const p = document.querySelector('.maplibregl-popup-content, .mapcard > .pop'); return p ? p.innerText.replace(/\s+/g, ' ').trim() : null; });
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

    // ---------- Wetter für die Wanderung: Vorhersage mit Gewitter statt Turbulenz ----------
    await until(page, () => window.AlpiHikeWx && window.AlpiHikeWx.state().state === 'ready', null, 20000);
    const hw = await page.evaluate(() => ({ st: window.AlpiHikeWx.state(), x: document.getElementById('w-wx-x').textContent, xCls: (document.querySelector('#w-wx-x .wx-flag') || {}).className,
      box: document.getElementById('hikewx-box').innerText.replace(/\s+/g, ' ').trim(), cells: document.querySelectorAll('#hikewx-box .hw-h').length, days: document.querySelectorAll('#hikewx-box .hw-day').length,
      warn: (document.querySelector('#hikewx-box a.hw-warn') || {}).href, hint: (document.querySelector('#hikewx-box .hint-link') || {}).textContent}));
    console.log('        Wetter zu Fuss:', JSON.stringify(hw.st.head), hw.box.slice(0, 160));
    // Die Tests öffnen alle Abschnitte; hier zuklappen und schauen, ob das Gewitter im Titel sichtbar bleibt
    const pill = await page.evaluate(() => { const d = document.querySelector('details[data-sec="w-wx"]'), was = d.open; d.open = false; const r = document.getElementById('w-wx-x').getBoundingClientRect(); d.open = was; return r.width > 0 && r.height > 0; });
    check('Im Reiter «Wandern»: die Vorhersage, im zugeklappten Titel das Gewitter von morgen', pill && hw.x === 'Gewitter morgen' && /warn/.test(hw.xCls) && hw.st.head.level === 2 && /^Morgen Gewitter 1\d bis 1\d Uhr$/.test(hw.st.head.text), hw);
    check('Heute Stunde für Stunde, dazu drei Tage, der Weg zur Warnkarte von MeteoSchweiz und «Hinweise»', hw.cells >= 2 && hw.days === 3 && hw.warn === 'https://www.meteoschweiz.admin.ch/wetter/gefahren/warnkarte.html' && hw.hint === 'Hinweise' &&
      /Morgen Gewitter ab 1\d Uhr/.test(hw.box) && /keine amtliche Warnung/.test(hw.box), hw);
    check('Die Vorhersage kommt aus den Modellen von MeteoSchweiz, in einer einzigen Abfrage', log.requests.openmeteo >= 1 && (await page.evaluate(() => { const b = JSON.parse(localStorage.getItem('alpinav.hikewx') || 'null'); return !!(b && b.j && b.j.hourly && b.j.hourly.cape); })), log.requests);
    await page.evaluate(() => window.AlpiNavApp.setTab('wetter'));
    await page.waitForTimeout(300);
    const wxf = await page.evaluate(() => ({ turb: getComputedStyle(document.getElementById('wxlive-box')).display, hike: getComputedStyle(document.querySelector('details[data-sec="wx-hike"]')).display,
      x: document.getElementById('wx-hike-x').textContent, layer: window.AlpiNavApp.map.getLayer('turb-rotor') ? window.AlpiNavApp.map.getLayoutProperty('turb-rotor', 'visibility') : 'fehlt', card: !!document.querySelector('#wn-turb:not([hidden])') }));
    check('Im Reiter «Wetter» zu Fuss: keine Turbulenz, dafür die Vorhersage für die Wanderung', wxf.turb === 'none' && wxf.hike !== 'none' && wxf.x === 'Gewitter morgen' && wxf.layer !== 'visible' && !wxf.card, wxf);
    // Disclaimer: «Hinweise» öffnet ihn beim Thema
    await page.evaluate(() => window.AlpiNavApp.setTab('wandern'));
    await page.evaluate(() => { document.querySelector('details[data-sec="w-wx"]').open = true; });
    await page.click('#hikewx-box .hint-link');
    await page.waitForTimeout(400);
    const disc = await page.evaluate(() => ({ open: document.getElementById('disc').open, hit: (document.querySelector('#disc .hit') || {}).id, seen: (() => { const b = document.querySelector('#disc .disc-body'), t = document.getElementById('disc-wetterwandern'); return t.offsetTop - b.scrollTop < 80; })(),
      air: getComputedStyle(document.getElementById('disc-flugwetter')).display }));
    check('«Hinweise» öffnet den Disclaimer beim Thema «Wetter beim Wandern»; zu Fuss ohne die Themen der Luftfahrt', disc.open && disc.hit === 'disc-wetterwandern' && disc.seen && disc.air === 'none', disc);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    check('Escape schliesst den Disclaimer', !(await page.evaluate(() => document.getElementById('disc').open)), null);
    await page.click('#readout .disc-btn');
    await page.waitForTimeout(300);
    check('Ein Klick auf «Nicht für die Navigation» öffnet ihn von oben', await page.evaluate(() => document.getElementById('disc').open && document.querySelector('#disc .disc-body').scrollTop === 0 && !document.querySelector('#disc .hit')), null);
    await page.click('#disc-close');
    await page.waitForTimeout(200);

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
    const ui = () => page.evaluate(() => ({ x: document.getElementById('k-trails-x').textContent, note: document.getElementById('trails-note').textContent,
      kinds: Array.from(document.querySelectorAll('.hike-kinds input')).map(i => i.id.replace('trails-kind-', '') + ':' + i.checked).join(','),
      plan: document.getElementById('hike-box').innerText.replace(/\s+/g, ' ').trim() }));
    let u = await ui();
    check('Zu Fuss sind Wanderwege, alle drei Kategorien und Klettersteige an', s.hike && s.ferrata && s.kinds.join() === 'hiking,mountain_hiking,alpine_hiking' && u.x === 'alle Wege' &&
      u.kinds === 'hiking:true,mountain_hiking:true,alpine_hiking:true', [s, u]);
    check('Aus der Übersicht holt die Karte noch keine Vektorkacheln, der Hinweis sagt, ab wann es Wege gibt', !log.requests.vt && /erscheinen beim Heranzoomen/.test(u.note), [log.requests.vt, u.note]);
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
    check('Kein Kartenbild als Ersatz, der Hinweis sagt, was ein Tippen zeigt', !s.raster && (await vis(page, 'trails-hike')) !== 'visible' && /Einen Weg antippen zeigt Länge, Höhenmeter und Wanderzeit/.test(u.note), [s.raster, u.note]);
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

    // ---------- Beschriftung längs der Wege ----------
    await jump(page, { center: [8.0585, 46.650], zoom: 14.4, pitch: 0, bearing: 0 });
    const lbl = () => page.evaluate(() => { const m = window.AlpiNavApp.map, o = m.getLayersOrder(), q = l => Array.from(new Set(m.queryRenderedFeatures({ layers: [l] }).map(f => f.properties.name || f.properties.sac_scale))).sort().join();
      return { name: q('trails-vt-name'), kind: q('trails-vt-kind-lbl'), order: o.indexOf('trails-vt-alpine') < o.indexOf('trails-vt-kind-lbl') && o.indexOf('trails-vt-kind-lbl') < o.indexOf('trails-vt-name') && o.indexOf('trails-vt-name') < o.indexOf('places'),
        text: m.getLayoutProperty('trails-vt-kind-lbl', 'text-field'), place: m.getLayoutProperty('trails-vt-name', 'symbol-placement') }; });
    let lb = await lbl();
    check('Die Wege sind beschriftet: der Name von swisstopo längs der Linie, sonst die Kategorie in ihrer Farbe; die Strasse nicht; Ortsnamen gehen vor', lb.name === 'Bachläger-Weg,Bortweg' &&
      lb.kind.split(',').includes('hiking') && lb.kind.split(',').includes('mountain_hiking') && lb.order && lb.place === 'line' && JSON.stringify(lb.text).indexOf('"Bergwanderweg"') > 0, lb);
    await shot(page, 'f2-beschriftung');
    await page.evaluate(() => window.AlpiTrails.set('hike', false));
    await still(page);
    check('Wanderwege aus: die Beschriftung geht mit', (await vis(page, 'trails-vt-name')) === 'none' && (await vis(page, 'trails-vt-kind-lbl')) === 'none', null);
    await page.evaluate(() => window.AlpiTrails.set('hike', true));
    await still(page);

    // ---------- ein Abschnitt ----------
    await jump(page, { center: [8.0565, 46.655], zoom: 13, pitch: 0, bearing: 0 });
    const mB = mid(P.b1, P.b2), kmB = T.lengthKm([P.j1, P.b1, P.b2, P.first]);
    // alle Auskünfte zum angetippten Weg sind da (oder ausgefallen): Höhenmeter, Routen, Sperrungen, OpenStreetMap, Fotos, Schnee
    const infoDone = (keys, ms) => until(page, ks => { const s = window.AlpiTrails.state().section, i = s && s.info; return !!(s && s.m && i && ks.every(k => i.state[k])); }, keys || ['routes', 'closed', 'osm', 'photos', 'snow'], ms || 30000);
    const boxes = page => page.evaluate(() => { const o = {}; document.querySelectorAll('.mapcard .tinfo').forEach(b => { o[b.getAttribute('data-box')] = b.hidden ? null : { warn: b.classList.contains('warn'), text: b.innerText.replace(/\s+/g, ' ').trim() }; }); return o; });
    // wo die Enden eines Wegs im Bild stehen, der freie Teil der Karte neben dem Bedienfeld und die Karte am Rand mit der Auskunft
    const frame = (page, pts) => page.evaluate(ps => { const A = window.AlpiNavApp, m = A.map, c = m.getContainer(), q = ps.map(p => m.project(p)), xs = q.map(v => v.x), ys = q.map(v => v.y), pad = A.panelPadding();
      const n = document.querySelector('.mapcard'), r = n && n.getBoundingClientRect(), b = n && n.querySelector('.pop-scroll'), box = c.getBoundingClientRect();
      return { x0: Math.min.apply(null, xs), x1: Math.max.apply(null, xs), y0: Math.min.apply(null, ys), y1: Math.max.apply(null, ys), left: pad.left || 0, w: c.clientWidth, h: c.clientHeight, zoom: m.getZoom(), bearing: m.getBearing(), pitch: m.getPitch(),
        card: n ? { l: r.left - box.left, t: r.top - box.top, r: r.right - box.left, b: r.bottom - box.top, dock: getComputedStyle(n).getPropertyValue('--dock').trim(), scroll: b.scrollHeight - b.clientHeight, label: n.getAttribute('aria-label') } : null,
        free: A.cardFree(), framing: A.cam.framing() }; }, pts);
    // die Karte hat den Abschnitt eingepasst (rechnen, fahren, nachmessen) und steht
    const framed = async page => { await until(page, () => !window.AlpiNavApp.cam.framing(), null, 25000); await still(page); await until(page, () => !window.AlpiNavApp.cam.framing(), null, 25000); await still(page); };
    const secB = [P.j1, P.b1, P.b2, P.first], secD = [P.first, P.d1, P.grat];
    const before = await frame(page, secB);
    let p = await clickAt(page, mB);
    check('Der Punkt auf dem Bergwanderweg liegt rechts vom Bedienfeld', p.x > 470 && p.y > 60 && p.y < 860, p);
    await until(page, () => window.AlpiTrails.state().section && window.AlpiTrails.state().section.m, null, 25000);
    check('Die Auskünfte zum Weg kommen alle an: Routen, Sperrungen, OpenStreetMap, Fotos und Schneehöhe', await infoDone(), (await S(page)).section);
    await framed(page);
    s = await S(page);
    let txt = await pop(page);
    console.log('        Abschnitt:', txt);
    console.log('        gemessen:', JSON.stringify(s.section));
    check('Antippen zeigt den ganzen Weg: der Bergwanderweg endet an beiden Enden, wo die Kategorie wechselt; Länge wie nachgerechnet', s.section && s.section.kind === 'mountain_hiking' && Math.abs(s.section.km - kmB) < 0.02 &&
      /^Bergwanderweg T\d/.test(txt || '') && txt.indexOf('Länge ' + T.kmText(s.section.km)) >= 0 && /Der ganze Weg in dieser Kategorie, an Verzweigungen geradeaus weiter\. Zeit ohne Pausen\./.test(txt), [s.section, kmB, txt]);
    const I = s.section.info;
    check('Der Titel ist der Name des Wegs aus OpenStreetMap, davor das Zeichen der Kategorie mit der Schwierigkeit, darunter der Verlauf und die Wanderrouten von Wanderland Schweiz',
      I.title === 'Firstweg' && /^Bergwanderweg T3 Firstweg Berghaus Bort – Testhütte First 1 Via Alpina 38 ViaBerna \(Schynige Platte - Grindelwald, First\) Länge /.test(txt),
      [I.title, I.ends, txt.slice(0, 260)]);
    const head = await page.evaluate(() => { const c = document.querySelector('.mapcard'); return { sw: c.querySelector('.pop-head .kind .hk-sw.hk-mountain_hiking').getAttribute('aria-label'), sac: c.querySelector('.pop-head .tsac').textContent,
      chips: Array.from(c.querySelectorAll('.pop-head .troute-chip')).map(x => x.textContent).join('|'), tiles: Array.from(c.querySelectorAll('.tstat')).map(t => t.querySelector('.tk').textContent + (t.querySelector('svg.ic') ? '*' : '')).join('|'),
      order: Array.from(c.querySelector('.pop-scroll').children).map(n => n.className.split(' ')[0]).join('|') }; });
    check('Kopf und Kacheln: Zeichen weiss-rot-weiss, Schwierigkeit, Routen als Marken; sechs Kacheln mit Symbol, gleich darunter das Profil', head.sw === 'Zeichen weiss-rot-weiss' && head.sac === 'T3' &&
      head.chips === '1Via Alpina|38ViaBerna (Schynige Platte - Grindelwald, First)' && head.tiles === 'Länge*|Wanderzeit*|Aufstieg*|Abstieg*|Höchster Punkt*|Tiefster Punkt*' &&
      head.order === 'tstats-box|tprof|src|pop-extra', head);
    check('Die Abfragen gehen an den richtigen Ort: Routen an einer Stelle mitten auf dem Weg, Sperrungen und OpenStreetMap entlang des Wegs ohne die Enden', log.trail && log.trail.routes && log.trail.routes.n === 1 &&
      T.distToLine(log.trail.routes.mid, secB) < 3 && log.trail.closed.n >= 3 && T.distToLine(log.trail.closed.mid, secB) < 3 && /esriGeometryPolyline/.test(log.trail.closed.url) && /returnGeometry=false/.test(log.trail.closed.url) &&
      /way\(around:14,46\.6\d+,8\.05\d+/.test(log.trail.osm.query) && /rel\(bw\)\["route"~"\^\(hiking\|foot\)\$"\]/.test(log.trail.osm.query) && log.trail.commons.radius >= 400 && log.trail.commons.radius <= 2500 &&
      Math.abs(log.trail.commons.lat - 46.649) < 0.004 && /origin=\*/.test(log.trail.commons.url), log.trail);
    let bx = await boxes(page);
    console.log('        Kästen:', JSON.stringify(bx));
    check('Wanderrouten auf dem Weg: beide Routen von Wanderland mit Nummer, dazu die regionale Route aus OpenStreetMap, die doppelte nur einmal', bx.routes && !bx.routes.warn &&
      /^Wanderrouten auf diesem Weg 1 Via Alpina zeigen 38 ViaBerna \(Schynige Platte - Grindelwald, First\) zeigen In OpenStreetMap ausserdem: Bärentrek \(regional\)\.$/.test(bx.routes.text) &&
      I.routes.map(r => r.id).join() === '1.01,38.15' && I.osm.routes.join() === 'Bärentrek,Via Alpina', [bx.routes, I.routes, I.osm]);
    check('Keine Sperrung gemeldet: das steht da, mit Quelle und Uhrzeit, ohne Warnfarbe', bx.closed && !bx.closed.warn && /^Keine Sperrung oder Umleitung gemeldet \(SchweizMobil und Kantone, Stand \d\d:\d\d Uhr\)\.$/.test(bx.closed.text) &&
      I.closures.length === 0, [bx.closed, I.closures]);
    const m = s.section.m, sea = T.season(m.max, Date.now());
    check('Saison nach der Höhe des höchsten Punkts, mit der Schneehöhe aus dem Wettermodell und dem Hinweis auf die Faustregel', bx.season && bx.season.text.indexOf('Saison Höchster Punkt ' + m.max.toLocaleString('de-CH').replace(/[’\u2019']/g, '’')) === 0 &&
      bx.season.text.indexOf(sea.text) > 0 && (sea.open || /Jetzt, im [A-Zä][a-zä]+, ist dort mit Schnee zu rechnen\./.test(bx.season.text)) && /Ende Juni bis Anfang Oktober/.test(sea.text) &&
      /Laut Wettermodell liegt heute beim höchsten Punkt rund 40 cm Schnee \(Rasterwert, vor Ort kann es anders sein\)\./.test(bx.season.text) && /Faustregel nach der Höhe\. Im Winter werden Wanderwege nicht unterhalten\.$/.test(bx.season.text) &&
      I.snow === 0.42 && log.requests.openmeteo >= 1, [bx.season, sea, I.snow, m.max]);
    check('Anforderungen der Kategorie und was OpenStreetMap am Weg kennt: Sicherungen, Leiter, undeutliche Wegspur, Steinschlag; der kreuzende Weg zählt nicht', bx.hazard &&
      bx.hazard.text.indexOf('Anforderungen und Gefahren SAC-Wanderskala T3, anspruchsvolles Bergwandern (laut OpenStreetMap) ' + T.DEMANDS.mountain_hiking) === 0 &&
      /Laut OpenStreetMap auf diesem Weg: Sicherungen \(Ketten, Tritte\), Leiter, Wegspur stellenweise undeutlich, Steinschlag\.$/.test(bx.hazard.text) && !/Lawinenzug|gesperrt/.test(bx.hazard.text) &&
      I.osm.name === 'Firstweg' && I.osm.sac.join() === '3,3', [bx.hazard, I.osm]);
    let fr = await frame(page, secB);          // gemessen, bevor die Auskunft für die Fotos gerollt wird
    const lazy = await page.evaluate(() => Array.from(document.querySelectorAll('.mapcard .tphotos img')).map(i => i.loading + ':' + (i.complete && i.naturalWidth > 0)).join());
    await page.evaluate(() => document.querySelector('.mapcard .tphotos').scrollIntoView({ block: 'center' }));
    await until(page, () => Array.from(document.querySelectorAll('.mapcard .tphotos img')).every(i => i.complete && i.naturalWidth > 0), null, 15000);
    const ph = await page.evaluate(() => Array.from(document.querySelectorAll('.mapcard .tphotos a')).map(a => { const i = a.querySelector('img'); return { href: a.href, title: a.title, alt: i.alt, src: i.src, ok: i.complete && i.naturalWidth > 0,
      ref: i.referrerPolicy, h: Math.round(i.getBoundingClientRect().height), hidden: a.hidden, rel: a.rel, target: a.target }; }));
    check('Fotos vom Weg aus Wikimedia Commons: die zwei nahen, das nächste zuerst, mit Urheber und Lizenz und Verweis auf die Seite des Bilds', ph.length === 2 && ph[0].alt === 'Weg zur First' && ph[1].alt === 'Bort Blick zum Eiger' &&
      ph.every(x => x.ok && !x.hidden && x.h === 78 && x.ref === 'no-referrer' && x.target === '_blank' && /noopener/.test(x.rel) && /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/.test(x.href) && /^https:\/\/upload\.wikimedia\.org\//.test(x.src)) &&
      /Foto: A\. Muster · CC BY-SA 4\.0 · auf Wikimedia Commons öffnen$/.test(ph[0].title) && bx.photos && /Fotos: A\. Muster \(CC BY-SA 4\.0\); B\. Beispiel \(CC BY 2\.0\), über Wikimedia Commons\./.test(bx.photos.text) &&
      I.photos.length === 2 && I.photos[0].m < 45 && I.photos[1].m > 120 && I.photos[1].m < 190 && log.requests['commons-img'] === 2, [ph, bx.photos, I.photos, log.requests['commons-img'], lazy]);
    const stick = await page.evaluate(() => { const c = document.querySelector('.mapcard'), r = c.getBoundingClientRect(), h = c.querySelector('h4').getBoundingClientRect(), a = c.querySelector('.pop-actions').getBoundingClientRect(),
      b = c.querySelector('.pop-scroll'), x = c.querySelector('.mapcard-x').getBoundingClientRect();
      return { top: b.scrollTop, h: [h.top - r.top, h.bottom - r.top, h.right], a: [r.bottom - a.bottom, a.top - r.top], x: [x.left, x.top - r.top], title: c.querySelector('.pop-head h4').textContent }; });
    check('Beim Rollen bleiben der Name oben und die Knöpfe unten stehen, das Kreuz liegt neben dem Namen', stick.top > 100 && stick.title === 'Firstweg' && stick.h[0] >= 10 && stick.h[1] < 70 && stick.h[2] <= stick.x[0] &&
      Math.abs(stick.a[0]) < 14 && stick.a[1] > 200, stick);
    console.log('        Bild vorher und nachher:', JSON.stringify(before), JSON.stringify(fr));
    const cF = fr.card || {}, midX = (fr.left + 56 + cF.l - 36) / 2, midY = (96 + fr.h - 76) / 2;
    check('Die Auskunft steht als Karte am rechten Rand: ganz im Bild, unter der Leiste oben, neben den Knöpfen der Karte, und sie rollt, wenn sie zu lang ist', fr.card && cF.dock === 'side' && cF.l > fr.left + 300 && cF.r <= fr.w - 50 &&
      cF.t >= 60 && cF.b <= fr.h - 140 && Math.round(cF.r - cF.l) === 348 && cF.label === 'Auskunft zum Wanderweg' && !(await page.evaluate(() => !!document.querySelector('.maplibregl-popup'))), fr.card);
    check('Die Karte fährt auf den Weg: der ganze Abschnitt steht frei zwischen Bedienfeld und Auskunft, in der Mitte, Blickrichtung und Neigung bleiben', !fr.framing && fr.x0 > fr.left + 30 && fr.x1 < cF.l - 20 && fr.y0 > 70 && fr.y1 < fr.h - 60 &&
      Math.abs((fr.x0 + fr.x1) / 2 - midX) < 45 && Math.abs((fr.y0 + fr.y1) / 2 - midY) < 45 && Math.abs(fr.bearing) < 0.01 && Math.abs(fr.pitch) < 0.01 && fr.zoom > before.zoom - 0.01 && fr.zoom <= before.zoom + 1.5 + 0.25, [before, fr, midX, midY]);
    const cams = await page.evaluate(() => Array.from(document.querySelectorAll('.mapcard .pop-actions .btn')).map(b => b.textContent.trim()));
    console.log('        Knöpfe:', cams.join(' | '));
    check('Unten im Fenster: Start und Ziel für die Planung', cams.includes('Start hier') && cams.includes('Ziel hier'), cams);
    check('Höhenmeter aus dem Gelände: es geht von Bort hinauf zur First, vom tieferen Ende aus gesehen', m && m.up > 300 && m.up < 900 && m.down < m.up && m.max > 1900 && m.max < 2400 && m.min > 1300 && m.min < 1800, m);
    check('Wanderzeit nach DIN 33466 aus Länge und Höhenmetern, mit der Gegenrichtung', m && Math.abs(m.hours - T.walkHours(s.section.km, m.up, m.down)) < 1e-9 && Math.abs(m.back - T.walkHours(s.section.km, m.down, m.up)) < 1e-9 &&
      /Aufstieg [\d’]+ m Abstieg [\d’]+ m/.test(txt) && txt.indexOf('Wanderzeit ' + T.hoursText(m.hours) + ' zurück ' + T.hoursText(m.back)) >= 0, [m, txt]);
    const prof = await page.evaluate(() => { const f = document.querySelector('.mapcard figure.hike-prof'); return f ? { label: f.getAttribute('aria-label'), d: f.querySelector('.hp-line').getAttribute('d').split('L').length, cap: f.querySelector('figcaption').textContent } : null; });
    check('Im Fenster ein kleines Höhenprofil', prof && /^Höhenprofil: von /.test(prof.label) && prof.d > 20, prof);
    const halo = await page.evaluate(() => window.AlpiNavApp.map.getSource('trails-sel').serialize().data.features.length);
    check('Der Abschnitt ist auf der Karte hervorgehoben', halo === 1, halo);
    await shot(page, 'f3-abschnitt');

    // ---------- Planer: Start auf dem Bergwanderweg, Ziel auf dem Alpinwanderweg ----------
    await page.click('.mapcard .btn:text-is("Start hier")');
    await page.waitForTimeout(300);
    s = await S(page);
    check('«Start hier» setzt den Start, das Fenster geht zu, der Planer sagt, was noch fehlt', s.plan.a && !s.plan.b && !(await pop(page)) && /Jetzt einen Wanderweg beim Ziel antippen/.test((await ui()).plan), [s.plan, (await ui()).plan]);
    const mD = mid(P.d1, P.grat);
    // der Alpinwanderweg First – Grat: schräg von oben und gedreht angetippt, mit einer gemeldeten Sperrung
    await jump(page, { center: [8.0565, 46.660], zoom: 13.2, pitch: 40, bearing: 30 });
    const beforeD = await frame(page, secD);
    await clickAt(page, mD);
    await until(page, () => window.AlpiTrails.state().section, null, 15000);
    check('Auch zum Alpinwanderweg kommen alle Auskünfte an', await infoDone(), (await S(page)).section);
    await framed(page);
    txt = await pop(page);
    s = await S(page);
    const ID = s.section.info;
    console.log('        Alpinwanderweg:', txt);
    check('Antippen des Alpinwanderwegs: ohne eigenen Namen heisst er nach seinen Enden, die Schwierigkeit kommt aus OpenStreetMap', s.section.kind === 'alpine_hiking' &&
      /^Alpinwanderweg T4 Testhütte First – Biwak am Grat Länge /.test(txt || '') && ID.title === 'Testhütte First – Biwak am Grat' &&
      ID.routes.length === 0 && ID.osm.name === '', [txt, ID]);
    bx = await boxes(page);
    console.log('        Kästen:', JSON.stringify(bx));
    check('Die gemeldete Sperrung steht zuoberst und hervorgehoben: Art, Titel, Dauer, Grund, Text ohne HTML, wer sie meldet', bx.closed && bx.closed.warn &&
      /^Sperrung gemeldet Sperrung: First – Grat: im Winter gesperrt 01\.11\.2026 – 31\.05\.2027 · Grund: Lawinengefahr Der Alpinwanderweg ist im Winter gesperrt\. Bitte die Signalisation vor Ort beachten\. Gemeldet von Berner Wanderwege\. Mehr dazu Umleitung: Umleitung über die Alp bis auf Weiteres · Grund: Felssturz Die Umleitung ist signalisiert\. Gemeldet von Berner Wanderwege\.$/.test(bx.closed.text) &&
      ID.closures.map(c => c.type + ':' + c.closed).join() === 'Sperrung:true,Umleitung:false', [bx.closed, ID.closures]);
    const cLinks = await page.evaluate(() => Array.from(document.querySelectorAll('.mapcard .tinfo[data-box="closed"] a')).map(a => a.getAttribute('href') + '|' + a.target + '|' + a.rel));
    const order = await page.evaluate(() => Array.from(document.querySelectorAll('.mapcard .tinfo')).filter(b => !b.hidden).map(b => b.getAttribute('data-box')).join());
    check('Nur der sichere Verweis ist ein Link, der andere fällt weg; die Sperrung steht vor Saison und Gefahren', cLinks.join() === 'https://example.org/sperrung-first-grat|_blank|noopener noreferrer' && order === 'closed,season,hazard', [cLinks, order]);
    check('Gefahren am Alpinwanderweg: zuerst die SAC-Stufe laut OpenStreetMap, dann die Anforderungen der Kategorie, schlecht sichtbare Wegspur, nur im Sommer', bx.hazard && bx.hazard.text.indexOf('Anforderungen und Gefahren SAC-Wanderskala T4, Alpinwandern (laut OpenStreetMap) ' + T.DEMANDS.alpine_hiking) === 0 &&
      /Laut OpenStreetMap auf diesem Weg: Wegspur schlecht sichtbar\. Laut OpenStreetMap nur im Sommer\.$/.test(bx.hazard.text) && ID.osm.seasonal === 'nur im Sommer', [bx.hazard, ID.osm]);
    check('Ohne Route und ohne Foto bleiben diese Kästen weg', bx.routes === null && bx.photos === null && ID.photos.length === 0, [bx.routes, bx.photos, ID.photos]);
    fr = await frame(page, secD);
    console.log('        Bild vorher und nachher:', JSON.stringify(beforeD), JSON.stringify(fr));
    const cD = fr.card || {}, midDX = (fr.left + 56 + cD.l - 36) / 2, midDY = (96 + fr.h - 76) / 2;
    check('Schräg und gedreht über dem Gelände: der Abschnitt steht frei neben der Auskunft und in der Mitte, die Karte bleibt gedreht und geneigt und zoomt höchstens anderthalb Stufen hinein', !fr.framing && fr.card &&
      fr.x0 > fr.left + 30 && fr.x1 < cD.l - 20 && fr.y0 > 70 && fr.y1 < fr.h - 60 && Math.abs((fr.x0 + fr.x1) / 2 - midDX) < 45 && Math.abs((fr.y0 + fr.y1) / 2 - midDY) < 45 &&
      Math.abs(fr.bearing - 30) < 0.01 && Math.abs(fr.pitch - 40) < 0.01 && fr.zoom > beforeD.zoom && fr.zoom <= beforeD.zoom + 1.5 + 0.25, [beforeD, fr, midDX, midDY]);
    const nt = await page.evaluate(() => { const n = document.getElementById('notice'), r = n.getBoundingClientRect(); return { hidden: n.hidden, l: r.left, r: r.right, text: n.textContent }; });
    check('Der Hinweis zum Planen steht neben der Auskunft, nicht über ihr', !nt.hidden && /Start gesetzt/.test(nt.text) && nt.l > fr.left && nt.r < cD.l - 4, [nt, cD]);
    await shot(page, 'f3-alpinweg-sperrung');
    await page.click('.mapcard .btn:text-is("Ziel hier")');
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

    // ---------- der ganze Weg: über Verzweigungen hinweg und über die geladenen Kacheln hinaus ----------
    await page.evaluate(() => window.AlpiTrails.clearPlan());
    const kmAC = T.lengthKm(VTW.TRAILS.A.coords) + T.lengthKm(VTW.TRAILS.C.coords), pA = [P.a2[0] + (P.j1[0] - P.a2[0]) * 0.6, P.a2[1] + (P.j1[1] - P.a2[1]) * 0.6];
    await jump(page, { center: [8.0545, 46.6375], zoom: 16.8, pitch: 0, bearing: 0 });
    // was die Karte selbst geladen hat, reicht nicht für den ganzen Weg
    const seen0 = await page.evaluate(ll => { const T = window.AlpiTrails, g = T.net(), o = { kinds: T.state().kinds }, h = T.nearest(g, ll[0], ll[1], 30, o); return h ? T.trail(g, h, o).km : null; }, pA);
    const vt0 = log.requests.vt || 0;
    await clickAt(page, pA);
    await until(page, () => { const s = window.AlpiTrails.state().section; return !!(s && s.m && s.info); }, null, 25000);
    await framed(page);
    s = await S(page);
    txt = await pop(page);
    const whole = await page.evaluate(() => { const f = window.AlpiNavApp.map.getSource('trails-sel').serialize().data.features; return f.length === 1 ? f[0].geometry.coordinates : null; });
    const fw = await frame(page, [P.grindelwald, P.waldspitz]);
    console.log('        ganzer Weg:', JSON.stringify({ seen0, km: s.section.km, kmAC, n: whole && whole.length, vt: (log.requests.vt || 0) - vt0 }));
    check('Ein Stück Wanderweg angetippt, von dem die Karte nur einen Teil geladen hat: AlpiNav holt die Kacheln dahinter und zeigt den ganzen gelben Weg von Grindelwald über Bort und den Waldspitz-Abzweig bis Waldspitz',
      seen0 !== null && seen0 < kmAC - 0.5 && s.section.kind === 'hiking' && Math.abs(s.section.km - kmAC) < 0.03 && whole && Math.abs(T.lengthKm(whole) - s.section.km) < 0.001 &&
      txt.indexOf('Länge ' + T.kmText(s.section.km)) >= 0 && /Der ganze Weg in dieser Kategorie, an Verzweigungen geradeaus weiter/.test(txt), [seen0, s.section && s.section.km, kmAC, txt.slice(0, 200)]);
    check('Die Karte zeigt danach den ganzen Weg neben der Auskunft', !fw.framing && fw.card && fw.x0 > fw.left + 20 && fw.x1 < fw.card.l - 10 && fw.y0 > 60 && fw.y1 < fw.h - 50, fw);
    await shot(page, 'f3-ganzer-weg');
    await page.evaluate(() => window.AlpiNavApp.closePopup());
    await still(page);

    // ---------- Hütten ----------
    await page.evaluate(() => window.AlpiTrails.clearPlan());
    await jump(page, { center: [8.0565, 46.655], zoom: 13, pitch: 0, bearing: 0 });
    await until(page, () => window.AlpiHuts.state().state === 'ready', null, 20000);
    await still(page);
    const h = await page.evaluate(() => window.AlpiHuts.state());
    const names = await page.evaluate(() => window.AlpiHuts.list().map(x => x.name).sort().join('|'));
    check('Hütten aus der fest eingebauten Liste (OpenStreetMap), ohne Abfrage: SAC-Hütte, Berghaus, Biwak, ohne Hotel', h.on && h.state === 'ready' && !log.requests.huts && h.at === Date.parse('2026-12-01') && /Berghaus Bort/.test(names) && /Biwak am Grat/.test(names) && /Testhütte First/.test(names) && !/Hotel/.test(names), [h, names, log.requests.huts]);
    const list = await page.evaluate(() => ({ x: document.getElementById('w-huts-x').textContent, rows: Array.from(document.querySelectorAll('#huts-box .hut-row')).map(b => b.innerText.replace(/\s+/g, ' ').trim()),
      groups: Array.from(document.querySelectorAll('#huts-box .hut-group')).map(g => g.textContent).join('|') }));
    console.log('        Hütten in der Nähe:', JSON.stringify(list));
    check('Im Reiter: die Hütten in der Nähe nach Gruppen in ihren Farben, mit Höhe, Plätzen und Telefon', list.rows.some(r => /^Testhütte First 2’167 m · 40 Plätze · Telefon [\d,]+ km$/.test(r)) && list.rows.some(r => /^Biwak am Grat 2’380 m/.test(r)) &&
      list.groups === 'SAC-Hütten|Berghütten|Biwaks' && list.x === String(h.count), list);
    const cats = () => page.evaluate(() => ({ rows: Array.from(document.querySelectorAll('#huts-box .hc-row')).map(r => r.querySelector('.hc-t b').textContent + ':' + r.querySelector('.hc-n').textContent + ':' + r.querySelector('input').checked).join('|'),
      colors: Array.from(document.querySelectorAll('#huts-box .hc-row svg.hut-badge circle:nth-child(2)')).map(c => c.getAttribute('fill')).join(),
      x: document.getElementById('w-huts-x').textContent, groups: Array.from(document.querySelectorAll('#huts-box .hut-group')).map(g => g.textContent).join('|'),
      map: Array.from(new Set(window.AlpiNavApp.map.queryRenderedFeatures({ layers: ['huts-sym'] }).map(f => f.properties.cat))).sort().join() }));
    let c0 = await cats();
    check('Legende und Filter in einem: SAC-Hütten rot, Berghütten braun, Biwaks grau, mit Anzahl, alle an', /^SAC-Hütten:\d+:true\|Berghütten:\d+:true\|Biwaks:\d+:true$/.test(c0.rows) && c0.colors === '#c8102e,#8a5a2b,#475569' && c0.map === 'biwak,other,sac', c0);
    await page.click('#huts-box label.hc-row:has(#huts-cat-other)');
    await still(page);
    let c1 = await cats();
    check('Berghütten aus: weg von der Karte und aus der Liste, gezählt wird ohne sie, so gemerkt', c1.map === 'biwak,sac' && c1.groups === 'SAC-Hütten|Biwaks' && +c1.x < +c0.x &&
      JSON.stringify((await stored(page, 'huts')).cats) === '{"sac":true,"other":false,"biwak":true}' && (await page.evaluate(() => window.AlpiHuts.state().cats.other)) === false, [c1, await stored(page, 'huts')]);
    await page.click('#huts-box label.hc-row:has(#huts-cat-other)');
    await still(page);
    c1 = await cats();
    check('Wieder an: alle drei Gruppen', c1.map === 'biwak,other,sac' && c1.x === c0.x, c1);
    const hutsOn = await page.evaluate(() => Array.from(new Set(window.AlpiNavApp.map.queryRenderedFeatures({ layers: ['huts-sym'] }).map(f => f.properties.id))).sort());
    check('Die Hütten stehen als Zeichen auf der Karte', hutsOn.length >= 3 && hutsOn.includes('hn501') && hutsOn.includes('hn503'), hutsOn);

    // die Hütte auf der First liegt auf dem Treffpunkt von drei Wegen: die Hütte geht dem Weg vor
    await clickAt(page, [8.0549, 46.6594]);
    await until(page, () => document.querySelector('.maplibregl-popup-content') && /Testhütte/.test(document.querySelector('.maplibregl-popup-content').textContent), null, 8000);
    txt = await pop(page);
    console.log('        Hütte:', txt);
    const links = await page.evaluate(() => Array.from(document.querySelectorAll('.maplibregl-popup-content a')).map(a => a.textContent + ' ' + a.getAttribute('href') + (a.target ? ' ' + a.target : '') + (a.classList.contains('primary') ? ' *' : '')));
    check('Ein Klick auf die Hütte zeigt sie und nicht den Weg: SAC-Hütte mit Höhe, Hüttenwart, Plätzen, Winterraum, Öffnungszeit, Verpflegung, Reservation und Kontakt',
      /^SAC-Hütte Testhütte First/i.test(txt || '') && /Betreiber SAC Sektion Grindelwald/.test(txt) && /Hüttenwart Anna und Beat Muster/.test(txt) && /Schlafplätze 40/.test(txt) && /Winterraum ja/.test(txt) &&
      /Offen Juni bis Okt\./.test(txt) && /Preis auf der Website der Hütte/.test(txt) && /Verpflegung Frühstück, Abendessen/.test(txt) && /Bezahlen Karte, Twint/.test(txt) &&
      /Reservation nötig/.test(txt) && /Telefon \+41 33 853 12 84/.test(txt) && /E-Mail huette@example\.ch/.test(txt) && /OpenStreetMap, Stand 1\.12\./.test(txt), txt);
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
    check('Falsche Angaben werden nicht zu Links', /Kontakt nicht erfasst/.test(txt || '') && !bad.some(x => /^(tel|mailto|javascript):/i.test(x)), [txt, bad]);
    await page.evaluate(() => window.AlpiNavApp.closePopup());

    // ---------- die Auskunft schliessen; mittlere Breite ----------
    await jump(page, { center: [8.0565, 46.655], zoom: 13, pitch: 0, bearing: 0 });
    await clickAt(page, mB);
    await until(page, () => !!document.querySelector('.mapcard'), null, 15000);
    await framed(page);
    const selN = () => page.evaluate(() => ({ card: !!document.querySelector('.mapcard'), sel: window.AlpiNavApp.map.getSource('trails-sel').serialize().data.features.length, section: !!window.AlpiTrails.state().section }));
    const open1 = await selN();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    let gone = await selN();
    check('Esc schliesst die Auskunft, und die Hervorhebung des Wegs geht mit', open1.card && open1.sel === 1 && open1.section && !gone.card && gone.sel === 0 && !gone.section, [open1, gone]);
    await page.setViewportSize({ width: 1180, height: 820 });
    await still(page);
    await jump(page, { center: [8.0565, 46.655], zoom: 13, pitch: 0, bearing: 0 });
    await clickAt(page, mB);
    await infoDone();
    await framed(page);
    fr = await frame(page, secB);
    console.log('        mittlere Breite:', JSON.stringify(fr));
    check('Mittlere Breite mit offenem Bedienfeld: die Auskunft steht unten links neben dem Bedienfeld, der Weg frei darüber und in der Mitte', fr.card && fr.card.dock === 'low' && fr.card.l >= fr.left && fr.card.l < fr.left + 30 &&
      fr.card.b <= fr.h - 50 && fr.card.b - fr.card.t <= 0.42 * fr.h + 1 && fr.card.scroll > 0 && fr.y1 < fr.card.t - 15 && fr.y0 > 70 && fr.x0 > fr.left + 30 && fr.x1 < fr.w - 60 &&
      Math.abs((fr.x0 + fr.x1) / 2 - (fr.free.x0 + fr.free.x1) / 2) < 45 && Math.abs((fr.y0 + fr.y1) / 2 - (fr.free.y0 + fr.free.y1) / 2) < 45, fr);
    await shot(page, 'f3-abschnitt-mittel');
    await page.click('.mapcard-x');
    await page.waitForTimeout(250);
    gone = await selN();
    check('Das Kreuz schliesst die Auskunft samt Hervorhebung', !gone.card && gone.sel === 0 && !gone.section, gone);
    await page.setViewportSize({ width: 1440, height: 900 });
    await still(page);

    // ---------- vom Weg zur ganzen Wanderroute ----------
    await jump(page, { center: [8.0565, 46.655], zoom: 13, pitch: 0, bearing: 0 });
    await clickAt(page, mB);
    await until(page, () => !!document.querySelector('.mapcard .troute .linkbtn'), null, 20000);
    await page.click('.mapcard .troute:has-text("Via Alpina") .linkbtn');
    await until(page, () => { const r = window.AlpiTrails.state().route; return !!(r && r.id === '1.01'); }, null, 20000);
    await still(page);
    s = await S(page);
    check('«zeigen» bei einer Route im Fenster: das Fenster geht zu, die ganze Via Alpina steht auf der Karte', s.route && s.route.id === '1.01' && s.route.title === 'Via Alpina' && s.route.nr === '1' && !(await pop(page)) &&
      log.requests['wanderland-route'] >= 1, [s.route, await pop(page), log.requests['wanderland-route']]);
    await page.evaluate(() => window.AlpiTrails.hideRoute());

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

  /* ================= Die Auskünfte zum Weg fallen aus: das Fenster zeigt, was die Karte selbst weiss ================= */
  if (want('wege')) {
    const { browser, page, log } = await open({ mapterhorn: 'aws', store: FUSS, trailInfo: false, model: false });
    await still(page);
    await jump(page, { center: [8.0565, 46.655], zoom: 13, pitch: 0, bearing: 0 });
    await until(page, () => window.AlpiNavApp.vtState().ok, null, 20000);
    await until(page, () => window.AlpiHuts.state().state === 'ready', null, 20000);
    await still(page);
    await clickAt(page, mid(P.b1, P.b2));
    const done = await until(page, () => { const s = window.AlpiTrails.state().section, i = s && s.info; return !!(s && s.m && i && ['routes', 'closed', 'osm', 'photos', 'snow'].every(k => i.state[k])); }, null, 60000);
    await still(page);
    const s = await S(page), txt = await pop(page), I = s.section && s.section.info;
    console.log('        ohne Auskünfte:', txt);
    check('Fallen alle Dienste aus, melden sie es einzeln', done && I && ['routes', 'closed', 'osm', 'photos', 'snow'].every(k => I.state[k] === 'fail') && log.requests['trail-routes'] >= 1 && log.requests['trail-closed'] >= 1 &&
      log.requests['trail-osm'] >= 1 && log.requests.commons >= 1, [I && I.state, log.requests]);
    check('Das Fenster bleibt brauchbar: der Weg heisst nach seinen Enden, Kategorie, Länge, Höhenmeter und Wanderzeit stehen da', I && I.title === 'Berghaus Bort – Testhütte First' &&
      /^Bergwanderweg T2–T3 Berghaus Bort – Testhütte First Länge [\d,]+ km Wanderzeit [^A]+ Aufstieg [\d’]+ m Abstieg [\d’]+ m Höchster Punkt /.test(txt || ''), [I && I.title, txt]);
    const bx = await page.evaluate(() => { const o = {}; document.querySelectorAll('.mapcard .tinfo').forEach(b => { o[b.getAttribute('data-box')] = b.hidden ? null : b.innerText.replace(/\s+/g, ' ').trim(); }); return o; });
    check('Es steht da, dass die Sperrungen nicht abgefragt werden können, statt «keine gemeldet»', bx.closed === 'Ob eine Sperrung gemeldet ist, lässt sich im Moment nicht abfragen.', bx.closed);
    check('Saison nach der Höhe und die Anforderungen der Kategorie bleiben, ohne Schneehöhe, Routen und Fotos', /^Saison Höchster Punkt /.test(bx.season || '') && !/Wettermodell/.test(bx.season) &&
      bx.hazard === 'Anforderungen und Gefahren SAC-Wanderskala T2 bis T3 (für die Kategorie) ' + T.DEMANDS.mountain_hiking && bx.routes === null && bx.photos === null, bx);
    check('Der Abschnitt ist trotzdem hervorgehoben und Start und Ziel lassen sich setzen', (await page.evaluate(() => window.AlpiNavApp.map.getSource('trails-sel').serialize().data.features.length)) === 1 &&
      (await page.evaluate(() => Array.from(document.querySelectorAll('.mapcard .pop-actions .btn')).map(b => b.textContent.trim()).join())).indexOf('Start hier,Ziel hier') === 0, null);
    await shot(page, 'f3-abschnitt-ohne-auskunft');
    noErrors(log, 'Keine Fehler in der Konsole, wenn die Auskünfte ausfallen');
    await browser.close();
  }

  /* ================= Wanderweg am Handy: die Auskunft steht unten, der Weg frei darüber ================= */
  if (want('wege')) {
    const { browser, page, log } = await open({ mapterhorn: 'aws', store: FUSS, viewport: { width: 390, height: 844 }, touch: true, mobile: true, dpr: 2 });
    await still(page);
    await jump(page, { center: [8.0565, 46.655], zoom: 12.6, pitch: 0, bearing: 0 });
    await until(page, () => window.AlpiNavApp.vtState().ok, null, 20000);
    await until(page, () => window.AlpiHuts.state().state === 'ready', null, 20000);
    await still(page);
    const secB = [P.j1, P.b1, P.b2, P.first];
    const p = await at(page, mid(P.b1, P.b2));
    await page.touchscreen.tap(p.x, p.y);
    const done = await until(page, () => { const s = window.AlpiTrails.state().section, i = s && s.info; return !!(s && s.m && i && ['routes', 'closed', 'osm', 'photos', 'snow'].every(k => i.state[k])); }, null, 60000);
    await until(page, () => !window.AlpiNavApp.cam.framing(), null, 25000); await still(page); await until(page, () => !window.AlpiNavApp.cam.framing(), null, 25000); await still(page);
    const f = await page.evaluate(ps => { const A = window.AlpiNavApp, m = A.map, c = m.getContainer(), q = ps.map(v => m.project(v)), xs = q.map(v => v.x), ys = q.map(v => v.y);
      const n = document.querySelector('.mapcard'), r = n && n.getBoundingClientRect(), b = n && n.querySelector('.pop-scroll'), bar = document.querySelector('.rail').getBoundingClientRect(), top = document.querySelector('.topbar').getBoundingClientRect();
      return { x0: Math.min.apply(null, xs), x1: Math.max.apply(null, xs), y0: Math.min.apply(null, ys), y1: Math.max.apply(null, ys), w: c.clientWidth, h: c.clientHeight, zoom: m.getZoom(), bar: bar.top, top: top.bottom, free: A.cardFree(),
        card: n ? { l: r.left, t: r.top, r: r.right, b: r.bottom, dock: getComputedStyle(n).getPropertyValue('--dock').trim(), scroll: b.scrollHeight - b.clientHeight } : null, title: n ? n.querySelector('h4').textContent : '' }; }, secB);
    console.log('        Handy:', JSON.stringify(f));
    check('Am Handy kommen die Auskünfte an, die Karte am Rand steht unten über der Leiste, so breit wie das Bild, höchstens 38 % hoch, und sie rollt', done && f.card && f.card.dock === 'low' && f.title === 'Firstweg' &&
      f.card.l >= 6 && f.card.l <= 12 && f.card.r >= f.w - 12 && f.card.r <= f.w - 6 && f.card.b <= f.bar - 30 && f.card.b - f.card.t <= 0.38 * f.h + 1 && f.card.scroll > 0, f);
    check('Der ganze Abschnitt steht frei zwischen der Leiste oben und der Auskunft unten, in der Mitte', f.card && f.y1 < f.card.t - 15 && f.y0 > f.top + 10 && f.x0 > 20 && f.x1 < f.w - 40 &&
      Math.abs((f.x0 + f.x1) / 2 - (f.free.x0 + f.free.x1) / 2) < 45 && Math.abs((f.y0 + f.y1) / 2 - (f.free.y0 + f.free.y1) / 2) < 45, f);
    await shot(page, 'f3-abschnitt-handy');
    await page.tap('.mapcard .btn:text-is("Start hier")');
    await page.waitForTimeout(300);
    const after = await page.evaluate(() => ({ card: !!document.querySelector('.mapcard'), a: !!window.AlpiTrails.state().plan.a }));
    check('«Start hier» geht auch am Handy: der Start ist gesetzt, die Auskunft zu', after.a && !after.card, after);
    noErrors(log, 'Keine Fehler in der Konsole am Handy');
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
    const note = await page.evaluate(() => document.getElementById('trails-note').textContent);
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
    // OpenStreetMap antwortet nicht: die Klettersteige kommen aus den Vektordaten von swisstopo, mit Namen längs der Linie
    {
      const { browser, page, log } = await open({ mapterhorn: 'aws', ferrata: false, store: FUSS });
      await still(page);
      await jump(page, { center: [8.0625, 46.667], zoom: 15, pitch: 0, bearing: 0 });
      await until(page, () => window.AlpiTrails.state().state === 'error', null, 30000);
      await still(page);
      const f = await page.evaluate(() => { const m = window.AlpiNavApp.map, q = l => m.getLayer(l) ? (m.getLayoutProperty(l, 'visibility') || 'visible') + ':' + Array.from(new Set(m.queryRenderedFeatures({ layers: [l] }).map(x => x.properties.name || x.id))).sort().join() : 'fehlt';
        return { line: q('ferrata-vt-line'), name: q('ferrata-vt-name'), osm: q('ferrata-sym'), st: window.AlpiTrails.state().state }; });
      check('Klettersteige ohne OpenStreetMap: die Linie und der Name von swisstopo stehen auf der Karte', f.st === 'error' && f.line === 'visible:160' && f.name === 'visible:Klettersteig Schreckfeld' && /^visible:$/.test(f.osm), f);
      await shot(page, 'f5-klettersteig-ersatz');
      await page.evaluate(() => window.AlpiTrails.set('ferrata', false));
      await still(page);
      const off = await page.evaluate(() => ['ferrata-vt-line', 'ferrata-vt-name'].map(l => window.AlpiNavApp.map.getLayoutProperty(l, 'visibility')).join());
      check('Klettersteige aus: auch der Ersatz verschwindet', off === 'none,none', off);
      noErrors(log, 'Keine Fehler in der Konsole ohne Klettersteige von OpenStreetMap');
      await browser.close();
    }
  }

  /* ================= Flugplätze in 3D und Flugschulen ================= */
  if (want('flugplatz')) {
    const { browser, page, log } = await open({ mapterhorn: 'aws' });
    await still(page);
    check('In der Luft: Flugplätze in 3D sind an, noch nichts geladen', await page.evaluate(() => { const s = window.AlpiAirports3D.state(); return s.on && Object.keys(s.detail).length === 0; }) && !log.requests.vt, log.requests.vt);
    await jump(page, { center: [7.5005, 46.9135], zoom: 14.3, pitch: 0, bearing: 0 });
    await until(page, () => { const d = window.AlpiAirports3D.state().detail.LSZB; return d && d.state !== 'loading'; }, null, 25000);
    await until(page, () => { const d = window.AlpiAirports3D.state().detail.LSZB; return d && (d.osm === 'ready' || d.osm === 'error'); }, null, 25000);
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
    // ---------- Beläge, Markierungen und Namen ----------
    const skin = await page.evaluate(() => { const m = window.AlpiNavApp.map, pp = (l, k) => m.getPaintProperty(l, k);
      return { runway: pp('ap3d-runway', 'fill-pattern'), taxi: pp('ap3d-taxiway', 'fill-pattern'), apron: pp('ap3d-apron', 'fill-pattern'), grass: pp('ap3d-grass', 'fill-pattern'), bld: JSON.stringify(pp('ap3d-bld', 'fill-extrusion-pattern')),
        images: ['ap3d-asphalt', 'ap3d-tarmac', 'ap3d-concrete', 'ap3d-turf', 'ap3d-wall', 'ap3d-wall-hangar', 'ap3d-wall-glass', 'ap3d-wall-tower', 'ap3d-sign'].filter(n => !m.hasImage(n)), stacks: window.AlpiNavApp.drapeStacks() }; });
    check('Beläge statt blosser Farben: Asphalt auf der Piste, heller Asphalt auf dem Rollweg, Beton auf dem Vorfeld, Gras auf der Graspiste', skin.runway === 'ap3d-asphalt' && skin.taxi === 'ap3d-tarmac' && skin.apron === 'ap3d-concrete' && skin.grass === 'ap3d-turf' && skin.images.length === 0 && a.textures, skin);
    check('Die Flächen bleiben ein einziger Stapel auf dem Gelände', skin.stacks === 1, skin.stacks);
    const marks = await page.evaluate(() => { const o = {}; window.AlpiNavApp.map.queryRenderedFeatures({ layers: ['ap3d-bars'] }).forEach(f => { o[f.properties.kind] = (o[f.properties.kind] || 0) + 1; }); return o; });
    check('Auf der Piste: Schwellenstreifen an beiden Enden und Aufsetzpunkte', marks.threshold >= 12 && marks.aim >= 2, marks);
    check('Pistennummern so gross, wie die Piste breit ist', await page.evaluate(() => /"get","k"/.test(JSON.stringify(window.AlpiNavApp.map.getLayoutProperty('ap3d-labels', 'text-size')))), null);
    check('Name der Piste aus den Flugplatzdaten, die Graspiste mit ihren eigenen Nummern und ihrer Länge aus OpenStreetMap', JSON.stringify(d.rwyNames) === JSON.stringify(['Piste 14/32 · 1’730 m · Asphalt', 'Graspiste 14R/32L · 650 m']), d.rwyNames);
    const names = () => page.evaluate(() => window.AlpiNavApp.map.queryRenderedFeatures({ layers: ['ap3d-names'] }).map(f => ({ t: f.properties.t, r: Math.round(f.properties.r), a: f.properties.a })).filter((f, i, all) => all.findIndex(g => g.t === f.t) === i).sort((x, y) => x.t < y.t ? -1 : 1));
    const n0 = await names();
    console.log('        Namen der Pisten:', JSON.stringify(n0));
    check('Der Name liegt neben der Piste und liest sich entlang der Piste', n0.length === 2 && n0.every(f => f.r === 48 && (f.a === 'top' || f.a === 'bottom')), n0);
    // ---------- Rollwege und Namen aus OpenStreetMap ----------
    check('Rollweg A aus OpenStreetMap: Mittellinien und zwei Schilder', d.osm === 'ready' && d.taxi === 3 && JSON.stringify(d.signs) === JSON.stringify(['A', 'A']), d);
    const taxi = await page.evaluate(() => { const m = window.AlpiNavApp.map; return { line: m.queryRenderedFeatures({ layers: ['ap3d-taxi-line'] }).map(f => f.properties.ref), signs: m.queryRenderedFeatures({ layers: ['ap3d-signs'] }).map(f => f.properties.ref),
      icon: m.getLayoutProperty('ap3d-signs', 'icon-image'), color: m.getPaintProperty('ap3d-taxi-line', 'line-color') }; });
    check('Gelbe Mittellinie auf dem Rollweg, Schild «A» in Gelb auf Schwarz', taxi.line.includes('A') && taxi.signs.includes('A') && taxi.icon === 'ap3d-sign' && taxi.color === '#f2c21a', taxi);
    const shown = await page.evaluate(() => window.AlpiAirports3D.state().shownSigns);
    check('Schilder nur in der Nähe der Kartenmitte, höchstens 14', shown >= 1 && shown <= 14, shown);
    check('Namen aus OpenStreetMap: Tower, Terminal, Hangar 3 und Vorfeld Süd; was ausserhalb der Anlage liegt, fehlt', JSON.stringify(d.poi) === JSON.stringify(['Tower', 'Terminal', 'Hangar 3', 'Vorfeld Süd']), d.poi);
    check('Jedes Gebäude trägt seine Fassade: Hangar, Terminal und Tower', JSON.stringify(d.kinds) === JSON.stringify(['hangar', 'terminal', 'tower']) && /ap3d-wall-tower/.test(skin.bld) && /ap3d-wall-glass/.test(skin.bld), [d.kinds, skin.bld]);
    const tops = await page.evaluate(() => window.AlpiNavApp.map.queryRenderedFeatures({ layers: ['ap3d-top'] }).map(f => f.properties.c + ':' + f.properties.b + '-' + f.properties.h).filter((v, i, a) => a.indexOf(v) === i).sort());
    check('Glatte Dächer auf den Gebäuden, der Tower mit dunkler Kanzel; das Wohnhaus daneben bleibt flach', tops.length >= 4 && tops.includes('#3b5068:20.5-25.3') && d.buildings === 3, [tops, d.buildings]);
    const osm = await stored(page, 'ap3d-osm');
    check('Eine Abfrage bei OpenStreetMap im Umkreis des Flugplatzes, im Browser aufbewahrt', log.requests['ap-osm'] === 1 && /around:162[45],46\.91274,7\.49882/.test(log.apOsm || '') && osm && osm.items && osm.items.LSZB && osm.items.LSZB.taxi.length === 3 && osm.items.LSZB.names.length === 5, [log.requests['ap-osm'], log.apOsm, osm]);
    check('Quelle der Rollwege genannt', await page.evaluate(() => /Rollwege und Namen der Gebäude: © OpenStreetMap/.test(document.querySelector('.maplibregl-ctrl-attrib').textContent)), null);
    await shot(page, 'f5-flugplatz-oben');
    await jump(page, { center: [7.5005, 46.9135], zoom: 14.3, pitch: 0, bearing: 180 });
    const n1 = await names();
    check('Von der anderen Seite gesehen steht der Name nicht auf dem Kopf: gewendet, auf derselben Seite der Piste', n1.length === 2 && n1.every((f, i) => f.r === 228 && f.a !== n0[i].a), n1);
    await shot(page, 'f5-flugplatz-gegenrichtung');
    await jump(page, { center: [7.4926, 46.9193], zoom: 17, pitch: 0, bearing: 0 });
    await shot(page, 'f5-flugplatz-schwelle');
    await jump(page, { center: [7.5045, 46.9125], zoom: 15.5, pitch: 60, bearing: -40 });
    const poi = await page.evaluate(() => { const m = window.AlpiNavApp.map; return { t: m.queryRenderedFeatures({ layers: ['ap3d-poi'] }).map(f => f.properties.t + ':' + f.properties.hb).sort(), off: JSON.stringify(m.getLayoutProperty('ap3d-poi', 'text-offset')) }; });
    check('Namen über den Gebäuden, je nach Höhe gehoben; das Vorfeld am Boden', ['Hangar 3:1', 'Terminal:1', 'Tower:3', 'Vorfeld Süd:-1'].every(t => poi.t.includes(t)), poi);
    check('Steil von der Seite steht der Name der Piste aufrecht', await page.evaluate(() => window.AlpiNavApp.map.getLayoutProperty('ap3d-names', 'text-pitch-alignment')) === 'viewport', null);
    const bld = await page.evaluate(() => window.AlpiNavApp.map.queryRenderedFeatures({ layers: ['ap3d-bld'] }).map(f => f.properties.class + ':' + f.properties.h).sort());
    check('Gebäude stehen in 3D mit ihrer Höhe: Terminal, Hangar und Turm', bld.includes('building:14') && bld.includes('building:11') && bld.includes('tower:26'), bld);
    await page.waitForTimeout(300);
    const fac = await page.evaluate(() => { const m = window.AlpiNavApp.map; return { s: window.AlpiBld3D.stats(), on: window.AlpiAirports3D.state().facades,
      op: ['ap3d-bld', 'ap3d-top'].map(l => m.getPaintProperty(l, 'fill-extrusion-opacity')), order: m.getLayersOrder().filter(l => /^(ap3d-bld|ap3d-top|buildings-3d)$/.test(l)) }; });
    console.log('        Fassaden:', JSON.stringify(fac.s));
    check('Fassaden wie an echten Gebäuden in eigener 3D-Schicht (Fenster, Glas, Tore, Dächer); die Karte zeichnet die Gebäude dann nicht nochmals', fac.on && fac.s.attached && fac.s.enabled && !fac.s.error &&
      fac.s.buildings === 3 && fac.s.pending === 0 && Object.keys(fac.s.kinds).sort().join() === 'hangar,terminal,tower' && fac.s.draws > 0 && fac.s.tris > 0 && fac.op.every(o => o === 0) &&
      JSON.stringify(fac.order) === '["ap3d-bld","buildings-3d","ap3d-top"]', fac);
    const order = await page.evaluate(() => window.AlpiNavApp.map.getLayersOrder());
    const io = n => order.indexOf(n);
    // Flächen und Linien liegen im Stapel am Boden unter den Routen, Gebäude und Namen darüber (app.drapeBefore)
    check('Die Flächen liegen unter den Routen und den Zeichen der Flugplätze, Gebäude und Namen darüber', io('ap3d-runway') > 0 && io('ap3d-runway') < io('airports') && (io('route-glow') < 0 || (io('ap3d-center') < io('route-glow') && io('ap3d-bld') > io('route-glow'))) && io('ap3d-labels') > io('ap3d-center'), order.filter(l => /ap3d|airports|route-glow/.test(l)));
    await shot(page, 'f5-flugplatz-3d');
    await jump(page, { center: [7.5045, 46.9125], zoom: 13.5, pitch: 0, bearing: 0 });
    check('Weiter weg keine Schilder der Rollwege', await page.evaluate(() => window.AlpiAirports3D.state().shownSigns) === 0, null);
    await page.evaluate(() => window.AlpiAirports3D.set(false));
    await page.waitForTimeout(200);
    check('Ausschalten nimmt Pisten, Gebäude, Schilder und Namen weg und wird gemerkt', (await vis(page, 'ap3d-runway')) === 'none' && (await vis(page, 'ap3d-bld')) === 'none' && (await vis(page, 'ap3d-signs')) === 'none' && (await vis(page, 'ap3d-poi')) === 'none' && (await vis(page, 'ap3d-names')) === 'none' && (await vis(page, 'ap3d-taxi-line')) === 'none' && (await stored(page, 'ap3d')).on === false &&
      !(await page.evaluate(() => window.AlpiBld3D.stats().shown)), null);
    await page.evaluate(() => window.AlpiAirports3D.set(true));
    await page.evaluate(() => window.AlpiNavApp.setMode('fuss'));
    await page.waitForTimeout(300);
    check('Zu Fuss sind die Flugplätze in 3D weg', (await vis(page, 'ap3d-runway')) === 'none' && (await vis(page, 'ap3d-bld')) === 'none', null);
    await page.evaluate(() => window.AlpiNavApp.setMode('luft'));
    await page.waitForTimeout(300);
    check('In der Luft wieder da', (await vis(page, 'ap3d-runway')) === 'visible', null);

    // ---------- Flugschulen ----------
    await jump(page, { center: [7.4995, 46.914], zoom: 9, pitch: 0, bearing: 0 });
    await page.click('#tab-more'); await page.click('#more-menu [data-go="schulen"]');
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

    // ---------- OpenStreetMap fällt aus: die Flächen bleiben und heissen, was sie sind ----------
    {
      const { browser, page, log } = await open({ mapterhorn: 'aws', apOsm: false });
      await still(page);
      await jump(page, { center: [7.5005, 46.9135], zoom: 14.3, pitch: 0, bearing: 0 });
      await until(page, () => { const d = window.AlpiAirports3D.state().detail.LSZB; return d && (d.osm === 'ready' || d.osm === 'error'); }, null, 40000);
      await still(page);
      const d = (await page.evaluate(() => window.AlpiAirports3D.state())).detail.LSZB || {};
      console.log('        ohne OpenStreetMap:', JSON.stringify(d));
      check('Ohne OpenStreetMap: Pisten, Markierungen und Gebäude bleiben, die Flächen heissen «Rollweg» und «Vorfeld»', d.state === 'ready' && d.osm === 'error' && d.runways === 2 && d.buildings === 3 && d.taxi === 0 && d.signs.length === 0 && JSON.stringify(d.poi) === JSON.stringify(['Rollweg', 'Vorfeld']) && JSON.stringify(d.kinds) === JSON.stringify(['tower']), d);
      const r = await page.evaluate(() => { const m = window.AlpiNavApp.map; return { poi: m.queryRenderedFeatures({ layers: ['ap3d-poi'] }).map(f => f.properties.t).sort(), names: m.queryRenderedFeatures({ layers: ['ap3d-names'] }).length, bars: m.queryRenderedFeatures({ layers: ['ap3d-bars'] }).length }; });
      check('Beschriftung ohne OpenStreetMap auf der Karte', r.poi.includes('Rollweg') && r.poi.includes('Vorfeld') && r.names >= 2 && r.bars >= 14, r);
      const asked = log.requests['ap-osm'];
      await jump(page, { center: [7.5015, 46.9135], zoom: 14.4, pitch: 0, bearing: 0 });
      await page.waitForTimeout(600);
      check('Nach dem Ausfall wird nicht gleich wieder gefragt', asked === 3 && log.requests['ap-osm'] === 3, [asked, log.requests['ap-osm']]);
      await shot(page, 'f5-flugplatz-ohne-osm');
      noErrors(log, 'Keine Fehler in der Konsole, wenn OpenStreetMap ausfällt');
      await browser.close();
    }
  }

  console.log(fails.length ? '\n' + fails.length + ' FEHLER' : '\nalles ok');
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
