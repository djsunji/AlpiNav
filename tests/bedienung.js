/* Bedienung, Suchfenster, Wandern und Klettern, Hochnebel, Turbulenz und bewegte Wolken im Browser prüfen:
 *   node tests/bedienung.js [seite|suche|handy|wetter|metar|modell|wolken]
 * Alle Dienste sind durch feste Antworten ersetzt (siehe harness.js): die Ortssuche und die Wanderrouten von geo.admin.ch,
 * die Klettersteige und Webcams aus OpenStreetMap, die Messwerte der Stationen, die METAR und das Wettermodell.
 * Die Geländehöhen kommen von den offenen AWS-Kacheln. */
'use strict';
const path = require('path');
const { open, settle, colorsAt } = require('./harness');
const OUT = path.join(__dirname, 'out');
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + '.png') });

(async () => {
  const only = process.argv[2] || '';
  const want = n => !only || only.split(',').includes(n);
  const fails = [];
  const check = (name, cond, extra) => { if (!cond) { fails.push(name); console.log('FEHLER  ' + name, extra === undefined ? '' : extra); } else console.log('ok      ' + name); };
  const ignore = t => /Failed to load resource|net::ERR_FAILED|ERR_BLOCKED_BY_CLIENT|registered handler|willReadFrequently|GPU stall/.test(t);
  const noErrors = (log, name) => { const errs = log.errors.filter(e => !ignore(e)), warn = log.warnings.filter(w => /AlpiNav|GL_INVALID|WebGL: INVALID/.test(w)); check(name, errs.length === 0 && warn.length === 0, errs.concat(warn).slice(0, 6)); };
  const still = async page => { await settle(page); await page.waitForTimeout(700); await settle(page); };
  const jump = async (page, cam) => { await page.evaluate(c => window.AlpiNavApp.map.jumpTo(c), cam); await still(page); };
  const click = (page, sel) => page.evaluate(s => document.querySelector(s).click(), sel);          // auch für Schalter in einem Abschnitt, der gerade zu ist
  const stored = (page, key) => page.evaluate(k => JSON.parse(localStorage.getItem('alpinav.' + k) || 'null'), key);
  const pop = page => page.evaluate(() => { const p = document.querySelector('.maplibregl-popup-content'); return p ? p.innerText.replace(/\s+/g, ' ').trim() : null; });
  const stacks = page => page.evaluate(() => { const m = window.AlpiNavApp.map, r = m.painter.renderToTexture; return [window.AlpiNavApp.drapeStacks(), r ? r._stacks.length : 0].join(); });
  const cam = page => page.evaluate(() => { const m = window.AlpiNavApp.map; return { lng: m.getCenter().lng, lat: m.getCenter().lat, brg: m.getBearing(), pitch: m.getPitch() }; });
  const reloaded = page => page.waitForFunction(() => window.AlpiNavApp && window.AlpiNavApp.map && window.AlpiNavApp.map.loaded() && document.getElementById('splash').hidden, null, { timeout: 60000 });
  /* im Suchfeld tippen und warten, bis auch die Dienste geantwortet haben */
  const find = async (page, q) => {
    await page.fill('#search', q);
    await page.waitForTimeout(300);
    await page.waitForFunction(() => window.AlpiSearch.state().pending === 0, null, { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(80);
    return page.evaluate(() => { const s = window.AlpiSearch.state(); s.heads = Array.from(document.querySelectorAll('#search-results .r-head')).map(n => n.textContent); return s; });
  };
  const pick = (page, name) => page.click('#search-results li[role="option"]:has(.r-name:text-is("' + name + '"))');

  /* ================= Modelldaten von Open-Meteo: sparsam abfragen, Abweisung (HTTP 429) ================= */
  if (want('modell')) {
    {
      const { browser, page, log } = await open({ mapterhorn: 'aws', store: { wx3d: null }, model429: 'Daily API request limit exceeded. Please try again tomorrow.' });
      await still(page);
      await page.waitForFunction(() => window.AlpiWx3D.state().state === 'error' && window.AlpiWx.state.estErr, null, { timeout: 30000 }).catch(() => {});
      let st = await page.evaluate(() => ({ err: window.AlpiWx3D.state().error, est: window.AlpiWx.state.estErr, pause: JSON.parse(localStorage.getItem('alpinav.om-pause') || 'null') }));
      check('Open-Meteo weist ab (Tagesgrenze): eine einzige Anfrage, danach drei Stunden Pause', log.requests.openmeteo === 1 && st.pause && st.pause.kind === 'day' && st.pause.until - Date.now() > 2.9 * 3600000, [log.requests.openmeteo, st.pause]);
      check('Der Hinweis sagt, was los ist und wann der nächste Versuch kommt', /^Open-Meteo, der kostenlose Dienst für die Modelldaten, nimmt von diesem Internetanschluss im Moment keine Abfragen an \(zu viele Abfragen heute\)\. Neuer Versuch um \d\d:\d\d Uhr\.$/.test(st.err) && st.est === st.err, st);
      await page.evaluate(() => window.AlpiNavApp.setTab('wetter'));
      const note = await page.evaluate(() => document.getElementById('wx3d-box').innerText);
      check('Im Reiter «Wetter» steht derselbe Hinweis', /zu viele Abfragen heute/.test(note), note.slice(0, 300));
      await page.reload(); await reloaded(page); await still(page);
      await page.waitForTimeout(1500);
      st = await page.evaluate(() => ({ err: window.AlpiWx3D.state().error, est: window.AlpiWx.state.estErr }));
      check('Auch nach dem Neuladen fragt die App bis zum nächsten Versuch nicht mehr', log.requests.openmeteo === 1 && /zu viele Abfragen heute/.test(st.err) && /zu viele Abfragen heute/.test(st.est), [log.requests.openmeteo, st]);
      noErrors(log, 'Abweisung durch Open-Meteo: keine Fehler in der Konsole');
      await browser.close();
    }
    {
      const { browser, page, log } = await open({ mapterhorn: 'aws', store: { wx3d: null } });
      await still(page);
      await page.waitForFunction(() => window.AlpiWx3D.state().state === 'ready' && window.AlpiWx.state.est, null, { timeout: 60000 }).catch(() => {});
      const n0 = log.requests.openmeteo, book = await stored(page, 'om-book'), w = (book || []).reduce((a, x) => a + x[1], 0);
      const seq = (book || []).every((x, i, a) => i === 0 || x[0] >= a[i - 1][0]);
      check('Erstes Laden: Schätzung und Wetter in 3D zusammen unter der Minutengrenze, Abfragen nacheinander', n0 >= 4 && w > 300 && w <= 540 && seq, [n0, w, (book || []).length]);
      const est = await page.evaluate(() => window.AlpiWx.state.est && Object.keys(window.AlpiWx.state.est.routes).length);
      check('Die Schätzung der GAFOR-Routen ist da', est >= 20, est);
      await page.reload(); await reloaded(page); await still(page);
      await page.waitForTimeout(1500);
      const st = await page.evaluate(() => ({ wx: window.AlpiWx3D.state(), est: !!window.AlpiWx.state.est, gafor: window.AlpiNavApp.gafor.state().source }));
      check('Nach dem Neuladen kommen Wetter in 3D und Schätzung aus dem Browser, ohne neue Abfrage', log.requests.openmeteo === n0 && st.wx.state === 'ready' && st.wx.hours >= 1 && st.est && st.gafor === 'modell', [log.requests.openmeteo, n0, st.wx.state, st.wx.hours, st.est, st.gafor]);
      noErrors(log, 'Aufbewahrte Modelldaten: keine Fehler in der Konsole');
      await browser.close();
    }
  }

  /* ================= Abschnitte, Menüs, Maustasten, Schrift der Lufträume ================= */
  if (want('seite')) {
    const { browser, page, log } = await open({ mapterhorn: 'aws', store: { sections: null } });
    await still(page);
    const open0 = () => page.evaluate(() => Array.from(document.querySelectorAll('details.sec[data-sec]')).filter(d => d.open).map(d => d.getAttribute('data-sec')).sort().join());
    check('Abschnitte: beim Start sind alle zugeklappt', (await open0()) === '', await open0());
    const count = await page.evaluate(() => ({ all: document.querySelectorAll('details.sec[data-sec]').length, named: Array.from(document.querySelectorAll('details.sec[data-sec] > summary .sec-t')).every(n => n.textContent.trim().length > 2),
      icons: Array.from(document.querySelectorAll('details.sec[data-sec] > summary')).filter(s => { const u = s.querySelector(':scope > svg.sec-ic use'); return u && document.querySelector(u.getAttribute('href')); }).length }));
    check('Jeder Abschnitt hat einen Titel zum Aufklappen und davor ein Symbol', count.all >= 25 && count.named && count.icons === count.all, count);
    await page.evaluate(() => window.AlpiNavApp.setTab('karte'));
    await page.click('details[data-sec="k-view"] > summary');
    await page.waitForTimeout(250);
    let notes = await page.evaluate(() => ({ view: document.querySelector('details[data-sec="k-view"]').open, air: document.getElementById('k-air-x').textContent, marks: document.getElementById('k-marks-x').textContent, as3d: document.getElementById('k-as3d-x').textContent, trails: document.getElementById('k-trails-x').textContent }));
    check('Ein Klick auf den Titel klappt den Abschnitt auf, gemerkt wird das nicht', notes.view && !((await stored(page, 'sections')) || {})['k-view'], [notes, await stored(page, 'sections')]);
    check('Im Titel steht, wie viele Schalter des Abschnitts an sind', notes.air === 'aus' && /^[1-9] an$/.test(notes.marks) && /an$|^ein$/.test(notes.as3d) && notes.trails === 'alle Wege', notes);
    await click(page, '#overlays label:nth-child(1) input');
    await page.waitForFunction(() => document.getElementById('k-air-x').textContent !== 'aus', null, { timeout: 8000 }).catch(() => {});          // die Karte zeichnet nach dem Einschalten neu, das hält den Rechner hier kurz auf
    notes = await page.evaluate(() => document.getElementById('k-air-x').textContent);
    check('Die Angabe im Titel folgt den Schaltern, auch wenn der Abschnitt zu ist', notes === '1 an', notes);
    await click(page, '#overlays label:nth-child(1) input');
    await page.reload(); await reloaded(page); await still(page);
    check('Nach dem Neuladen ist wieder alles zugeklappt', (await open0()) === '', await open0());

    // ---------- Auswahlmenü ----------
    await page.evaluate(() => window.AlpiNavApp.setTab('gafor'));
    const menu = () => page.evaluate(() => ({ hidden: document.getElementById('g-menu').hidden, exp: document.getElementById('g-more').getAttribute('aria-expanded'), focus: document.activeElement ? document.activeElement.id : '' }));
    await page.click('#g-more');
    let m = await menu();
    check('Der Knopf «Bulletin und mehr» klappt ein Menü auf', !m.hidden && m.exp === 'true', m);
    await page.keyboard.press('Escape');
    m = await menu();
    check('Escape schliesst das Menü, der Knopf hat wieder den Fokus', m.hidden && m.exp === 'false' && m.focus === 'g-more', m);
    await page.click('#g-more');
    await page.click('#panel-title');
    m = await menu();
    check('Ein Klick daneben schliesst es ebenfalls', m.hidden && m.exp === 'false', m);
    await page.focus('#g-more');
    await page.keyboard.press('Enter');
    m = await menu();
    const first = m.focus;
    await page.keyboard.press('ArrowDown');
    m = await menu();
    check('Mit der Tastatur: Enter öffnet und setzt den Fokus auf den ersten Eintrag, die Pfeiltaste geht weiter', !m.hidden && first === 'g-paste-btn' && m.focus === 'g-example', [first, m]);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    m = await menu();
    check('Ein Eintrag führt aus und schliesst das Menü', m.hidden && await page.evaluate(() => window.AlpiNavApp.state().gafor.source === 'beispiel'), m);

    // ---------- Maustasten ----------
    const drag = async (button, dx, dy, mods) => {
      await jump(page, { center: [8.2, 46.8], zoom: 8.6, pitch: 30, bearing: 0 });
      const a = await cam(page);
      for (const k of mods || []) await page.keyboard.down(k);
      await page.mouse.move(900, 450); await page.mouse.down({ button }); await page.mouse.move(900 + dx, 450 + dy, { steps: 8 }); await page.mouse.up({ button });
      for (const k of mods || []) await page.keyboard.up(k);
      await page.waitForTimeout(1300); await settle(page);
      const b = await cam(page);
      return { turned: Math.abs(b.brg - a.brg), tilted: Math.abs(b.pitch - a.pitch), moved: Math.hypot((b.lng - a.lng) * 76, (b.lat - a.lat) * 111) };          // Grad, Grad, km
    };
    const mouse0 = await page.evaluate(() => ({ set: window.AlpiNavApp.settings.mouse, seg: Array.from(document.querySelectorAll('#mouse-seg button')).map(b => b.getAttribute('data-mouse') + ':' + b.getAttribute('aria-pressed')).join(), row: !document.getElementById('mouse-seg').parentNode.hidden }));
    check('Maus: «Links schiebt» ist die Vorgabe, der Schalter steht im Reiter «Karte»', mouse0.set === 'schieben' && mouse0.seg === 'schieben:true,drehen:false' && mouse0.row, mouse0);
    let d = await drag('left', -170, 60);
    console.log('        links ziehen:', JSON.stringify(d));
    check('Die linke Maustaste verschiebt die Karte, ohne sie zu drehen', d.moved > 8 && d.turned < 0.5 && d.tilted < 0.5, d);
    d = await drag('right', 150, -40);
    console.log('        rechts ziehen:', JSON.stringify(d));
    check('Die rechte Maustaste dreht und neigt die Karte, ohne sie zu verschieben', d.turned > 8 && d.tilted > 5 && d.moved < 4, d);
    d = await drag('left', 150, -40, ['Control']);
    check('Ctrl und die linke Taste drehen ebenfalls', d.turned > 8 && d.moved < 4, d);
    const menuKept = await page.evaluate(() => { const c = window.AlpiNavApp.map.getCanvasContainer(), ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }); c.dispatchEvent(ev); return ev.defaultPrevented; });
    check('Das Kontextmenü des Browsers bleibt auf der Karte weg', menuKept === true, menuKept);
    await click(page, '#mouse-seg button[data-mouse="drehen"]');
    d = await drag('left', 150, -40);
    const d2 = await drag('right', -170, 60), d3 = await drag('left', -170, 60, ['Control']);
    check('Schalter «Links dreht»: links dreht und neigt, rechts und Ctrl + links verschieben, und so gemerkt', d.turned > 8 && d.tilted > 5 && d.moved < 4 && d2.moved > 8 && d2.turned < 0.5 && d3.moved > 8 && d3.turned < 0.5 && (await stored(page, 'settings')).mouse === 'drehen', [d, d2, d3]);
    await page.reload(); await reloaded(page); await still(page);
    check('Die gewählte Belegung «Links dreht» gilt auch nach dem Neuladen', await page.evaluate(() => window.AlpiNavApp.settings.mouse) === 'drehen' && (await drag('left', 150, -40)).turned > 8);
    await click(page, '#mouse-seg button[data-mouse="schieben"]');
    check('Zurück auf «Links schiebt»', (await stored(page, 'settings')).mouse === 'schieben' && (await drag('left', -170, 60)).moved > 8);
    // Bis zum 7.12.2026 war «Links dreht» die Vorgabe und steht darum in vielen Browsern gespeichert, ohne dass es jemand gewählt hat
    await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('alpinav.settings')); s.mouse = 'drehen'; delete s.mouseV; localStorage.setItem('alpinav.settings', JSON.stringify(s)); });
    await page.reload(); await reloaded(page); await still(page);
    const old = await page.evaluate(() => ({ set: window.AlpiNavApp.settings.mouse, seg: Array.from(document.querySelectorAll('#mouse-seg button')).map(b => b.getAttribute('data-mouse') + ':' + b.getAttribute('aria-pressed')).join() }));
    check('Eine alte, nie gewählte Vorgabe «Links dreht» weicht der neuen: links verschiebt', old.set === 'schieben' && old.seg === 'schieben:true,drehen:false' && (await drag('left', -170, 60)).moved > 8, old);

    // ---------- Schrift der Lufträume ----------
    await jump(page, { center: [7.5, 46.91], zoom: 9.6, pitch: 55, bearing: -20 });
    const lab = await page.evaluate(() => {
      const A = window.AlpiAirspace3D, R = window.AlpiRoute3D, list = A.list(), box = window.AlpiNavApp.map.getContainer().getBoundingClientRect();
      const raw = JSON.parse(localStorage.getItem('alpinav.airspace3d-data') || '{"feats":[]}').feats;
      const inside = (ring, p) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { if ((ring[i][1] > p[1]) !== (ring[j][1] > p[1]) && p[0] < (ring[j][0] - ring[i][0]) * (p[1] - ring[i][1]) / (ring[j][1] - ring[i][1]) + ring[i][0]) c = !c; } return c; };
      return Array.from(document.querySelectorAll('.as-label:not([hidden])')).map(n => {
        const f = list[+n.getAttribute('data-i')], r = n.getBoundingClientRect(), p = R.project(f.at[0], f.at[1], f.labelAlt), cs = getComputedStyle(n), polys = (raw[f.i] || {}).p || [];
        return { name: f.cls + ' ' + f.name, text: n.querySelector('b').textContent + ' | ' + n.querySelector('span').textContent, dx: Math.round(r.left + r.width / 2 - p.x - box.left), dy: Math.round(r.top + r.height / 2 - p.y - box.top),
          inSector: polys.some(rings => inside(rings[0], f.at)), alt: Math.round(f.labelAlt), lo: f.lo_m === null ? null : Math.round(f.lo_m), hi: Math.round(f.hi_m),
          bg: cs.backgroundColor, border: cs.borderTopWidth, shadow: cs.boxShadow, halo: cs.textShadow !== 'none', color: cs.color };
      });
    });
    console.log('        Beschriftungen:', JSON.stringify(lab.map(l => [l.name, l.dx, l.dy, l.alt, l.inSector])));
    check('Lufträume: die Beschriftung ist reine Schrift ohne Kästchen, mit hellem Saum', lab.length >= 2 && lab.every(l => l.bg === 'rgba(0, 0, 0, 0)' && l.border === '0px' && l.shadow === 'none' && l.halo), lab.slice(0, 2));
    check('Sie sitzt im Sektor: über einem Punkt im Innern des Umrisses, zwischen Unter- und Obergrenze', lab.every(l => l.inSector && Math.abs(l.dx) <= 2 && Math.abs(l.dy) <= 2 && l.alt < l.hi && (l.lo === null || l.alt >= l.lo)), lab);
    check('Kontrollzone und Nahkontrollbezirk tragen die Farbe ihrer Klasse', lab.some(l => /^CTR/.test(l.name) && l.color === 'rgb(163, 19, 74)') && lab.some(l => /^TMA/.test(l.name) && l.color === 'rgb(28, 75, 181)'), lab.map(l => [l.name, l.color]));
    await shot(page, 'c1-luftraum-schrift');
    noErrors(log, 'Abschnitte, Menüs, Maustasten: keine Fehler in der Konsole');
    await browser.close();
  }

  /* ================= Suchfenster, Wandern und Klettern ================= */
  if (want('suche')) {
    const { browser, page, log } = await open({ mapterhorn: 'aws' });
    await still(page);
    const T = () => page.evaluate(() => { const m = window.AlpiNavApp.map, src = id => (m.getSource(id) ? m.getSource(id).serialize().data.features.length : -1);
      return { st: window.AlpiTrails.state(), note: document.getElementById('trails-note').textContent, boxes: [document.getElementById('trails-hike').checked, document.getElementById('trails-ferrata').checked],
        hike: m.getLayer('trails-hike') ? m.getLayoutProperty('trails-hike', 'visibility') || 'visible' : 'fehlt', vt: m.getLayer('trails-vt-hiking') ? m.getLayoutProperty('trails-vt-hiking', 'visibility') || 'visible' : 'fehlt',
        lines: src('ferrata'), pts: src('ferrata-pt'), route: src('trails-route'),
        row: (() => { const r = document.querySelector('#trails-box .trail-route'); return r.hidden ? null : r.innerText.replace(/\s+/g, ' ').trim(); })() }; });
    let t = await T();
    check('Wanderwege und Klettersteige sind eingeschaltet, holen in der Luft aber nichts', t.st.hike && t.st.ferrata && t.boxes[0] && t.boxes[1] && t.hike === 'fehlt' && t.vt === 'fehlt' && t.lines === -1 &&
      !log.requests.hike && !log.requests.ferrata && !log.requests.vt && !log.requests.huts, [t, log.requests]);

    // ---------- Suchfenster ----------
    await page.click('#search');
    await page.waitForTimeout(250);
    let s = await find(page, '');
    const cats = () => page.evaluate(() => Array.from(document.querySelectorAll('#search-cats button')).filter(b => !b.hidden).map(b => b.textContent + (b.getAttribute('aria-pressed') === 'true' ? '*' : '')).join('|'));
    check('Ein Klick ins Suchfeld öffnet das Fenster mit den Arten von Treffern, in der Luft ohne Wandern', s.open && await page.isVisible('#search-win') && (await cats()) === 'Alles*|Orte|Flugplätze|Gipfel, Pässe, Seen|Flugrouten|Webcams|Karte und App', await cats());
    check('Ohne Eingabe stehen Anregungen fürs Fliegen da', s.heads.join() === 'Zum Ausprobieren' && s.options.map(o => o.name).join('|') === 'LSZB|Gotthard|Säntis|Luftbild|46.5 8.2', s.options.map(o => o.name));
    await pick(page, 'Gotthard');
    s = await find(page, await page.inputValue('#search'));
    const by = cat => s.options.filter(o => o.cat === cat).map(o => o.name);
    console.log('        «Gotthard»:', JSON.stringify(s.options.map(o => o.cat + ':' + o.name)));
    check('Eine Anregung füllt das Suchfeld; «Gotthard» findet den Pass, die Flugrouten und den Ort von swisstopo, nach Art gruppiert', (await page.inputValue('#search')) === 'Gotthard' && by('berg').includes('Gotthardpass') && by('route').some(n => /Gotthard/.test(n)) &&
      s.options.some(o => o.cat === 'ort' && o.name === 'Testalp' && /swisstopo/.test(o.sub)) && ['Gipfel, Pässe und Seen', 'Flugrouten', 'Orte'].every(h => s.heads.some(x => x.indexOf(h) === 0)), [s.heads, s.options.map(o => o.cat + ':' + o.name)]);
    await page.click('#search-cats button[data-cat="route"]');
    s = await page.evaluate(() => window.AlpiSearch.state());
    check('Der Knopf «Flugrouten» schränkt auf diese Art ein', s.cat === 'route' && s.options.length >= 1 && s.options.every(o => o.cat === 'route'), s.options.map(o => o.cat + ':' + o.name));
    await page.click('#search-cats button[data-cat="all"]');
    await shot(page, 'c2-suche');

    s = await find(page, '2600000 1200000');
    check('Koordinaten in LV95 werden erkannt', s.options[0] && /^Koordinaten · LV95 2600000 \/ 1200000$/.test(s.options[0].sub) && /^46°57/.test(s.options[0].name), s.options[0]);
    s = await find(page, '46.5 8.2');
    await page.keyboard.press('Enter');
    await still(page);
    let p = await pop(page);
    const at = await cam(page);
    check('Koordinaten in Grad: Enter führt hin und öffnet die Auskunft zum Ort', /^Koordinaten/.test(s.options[0].sub) && Math.abs(at.lng - 8.2) < 0.05 && Math.abs(at.lat - 46.5) < 0.05 && /Gesuchter Punkt/i.test(p || '') && /LV95/.test(p) && !(await page.evaluate(() => window.AlpiSearch.state().open)), [s.options[0], at, p]);
    await page.evaluate(() => window.AlpiNavApp.closePopup());

    // in der Luft gibt es keine Schalter fürs Wandern
    s = await find(page, 'wander');
    check('In der Luft findet «wander» keinen Schalter der Wanderwege', !s.options.some(o => o.cat === 'app' && o.name === 'Wanderwege'), s.options.map(o => o.cat + ':' + o.name));
    await page.keyboard.press('Escape');

    // ---------- zu Fuss ----------
    await page.evaluate(() => window.AlpiNavApp.setMode('fuss'));
    await page.waitForFunction(() => window.AlpiTrails.state().state === 'ready', null, { timeout: 20000 }).catch(() => {});
    await page.click('#search');
    await page.waitForTimeout(250);
    s = await find(page, '');
    check('Zu Fuss: Wandern statt Flugplätzen und Flugrouten, Anregungen fürs Wandern', (await cats()) === 'Alles*|Orte|Gipfel, Pässe, Seen|Wandern|Webcams|Karte und App' &&
      s.options.slice(-7).map(o => o.name).join('|') === 'Säntis|Gotthard|Via Alpina|Hütte|Klettersteig|Luftbild|46.5 8.2', [await cats(), s.options.map(o => o.name)]);
    // Schalter der Karte im Suchfenster (aus der Übersicht, damit die Wanderwege zu weit weg sind)
    await jump(page, { center: [8.2, 46.8], zoom: 7.6, pitch: 0, bearing: 0 });
    s = await find(page, 'wander');
    check('«wander» findet den Schalter der Wanderwege, er steht auf «ein»', s.options.some(o => o.cat === 'app' && o.name === 'Wanderwege'), s.options.map(o => o.cat + ':' + o.name));
    const state = name => page.evaluate(n => { const li = Array.from(document.querySelectorAll('#search-results li[role="option"]')).find(x => x.querySelector('.r-name').textContent === n), st = li && li.querySelector('.r-state'); return st ? st.textContent + (st.classList.contains('on') ? '*' : '') : null; }, name);
    const before = await state('Wanderwege');
    await pick(page, 'Wanderwege');
    await page.waitForTimeout(300);
    t = await T();
    const off = await state('Wanderwege');
    check('Ein Klick schaltet die Ebene aus, das Fenster bleibt offen und zeigt den neuen Stand', before === 'ein*' && off === 'aus' && !t.st.hike && !t.boxes[0] && t.vt === 'none' && (await page.evaluate(() => window.AlpiSearch.state().open)), [before, off, t.st, t.vt]);
    await pick(page, 'Wanderwege');
    await page.waitForTimeout(300);
    t = await T();
    check('Noch ein Klick schaltet sie wieder ein', (await state('Wanderwege')) === 'ein*' && t.st.hike && t.boxes[0] && t.vt === 'visible', [await state('Wanderwege'), t.st, t.vt]);
    const hint = await page.evaluate(() => ({ text: document.getElementById('notice').hidden ? '' : document.getElementById('notice-text').textContent, kind: window.AlpiNavApp.noticeKind() }));
    check('Zu weit weg für die Wanderwege: nach dem Einschalten sagt es ein Hinweis', /Wanderwege erscheinen, sobald man näher heranzoomt/.test(hint.text) && hint.kind === 'trails' && /erscheinen beim Heranzoomen/.test(t.note), [hint, t.note]);

    // Wanderroute von Wanderland Schweiz
    s = await find(page, 'via');
    console.log('        «via»:', JSON.stringify(s.options.map(o => o.cat + ':' + o.name + ' (' + o.sub + ')')));
    const weg = s.options.filter(o => o.cat === 'weg');
    check('«via» findet Wanderrouten von Wanderland Schweiz und einen Klettersteig', weg.map(o => o.name).join('|') === 'Via Alpina|Via Gottardo|Via ferrata de la Tour d’Aï' && /^Wanderroute 1 · Wanderland Schweiz$/.test(weg[0].sub) && /^Klettersteig · Schwierigkeit K3/.test(weg[2].sub) &&
      log.requests.wanderland >= 1 && log.requests.ferrata === 1, [weg, log.requests]);
    await pick(page, 'Via Alpina');
    await page.waitForFunction(() => window.AlpiTrails.state().route, null, { timeout: 15000 }).catch(() => {});
    await still(page);
    t = await T();
    const fit = await page.evaluate(() => { const b = window.AlpiNavApp.map.getBounds(); return b.contains([9.5, 47.05]) && b.contains([7.2, 46.4]); });
    check('Die Wanderroute erscheint als Linie, die Karte zeigt sie ganz', t.st.route && t.st.route.id === '1.01' && t.st.route.title === 'Via Alpina' && t.st.route.nr === '1' && t.st.route.km > 170 && t.st.route.km < 230 && t.route === 1 && fit && log.requests['wanderland-route'] === 1, [t.st.route, t.route, fit]);
    check('Im Reiter «Wandern» steht sie mit Länge und lässt sich ausblenden', /^Via Alpina\s*Wanderroute 1, \d+ km(, ca\. [\d’]+ m Aufstieg, \d+ h( \d+ min)?)?\s*Zeigen\s*Ausblenden$/.test(t.row || ''), t.row);
    check('Mit Wanderwegen und Wanderroute: alle Ebenen am Boden in einem Stapel', (await stacks(page)) === '1,1', await stacks(page));
    await shot(page, 'c3-wanderroute');
    await click(page, '#trails-box .trail-route .btn.ghost');
    t = await T();
    check('«Ausblenden» nimmt die Route wieder weg', !t.st.route && t.route === 0 && t.row === null, [t.st.route, t.route]);

    // Wanderwege aus der Nähe
    await jump(page, { center: [8.05, 46.62], zoom: 10.4, pitch: 0, bearing: 0 });
    t = await T();
    const hint2 = await page.evaluate(() => ({ shown: !document.getElementById('notice').hidden, kind: window.AlpiNavApp.noticeKind() }));
    check('Aus der Nähe lädt die Karte das Wanderwegnetz von swisstopo als Vektordaten, der Hinweis ist weg', log.requests.vt >= 2 && !log.requests.hike && /Einen Weg antippen zeigt Länge, Höhenmeter und Wanderzeit/.test(t.note) && !(hint2.shown && hint2.kind === 'trails') && !t.st.raster && !t.st.wms,
      [log.requests, t.note, hint2]);
    await click(page, '#trails-hike');
    t = await T();
    check('Schalter aus: die Wanderwege sind weg, und so gemerkt', !t.st.hike && t.vt === 'none' && (await stored(page, 'trails')).hike === false, [t.st, t.vt]);

    // Klettersteige
    s = await find(page, 'klettersteig');
    const vf = s.options.filter(o => o.cat === 'weg');
    check('«Klettersteig» listet alle Klettersteige mit Namen', vf.map(o => o.name).join('|') === 'Klettersteig Fürenwand|Via ferrata de la Tour d’Aï' && /^Klettersteig · Schwierigkeit K4 · 0,\d km$/.test(vf[0].sub) && log.requests.ferrata === 1, vf);
    await pick(page, 'Klettersteig Fürenwand');
    await page.waitForFunction(() => document.querySelector('.maplibregl-popup-content'), null, { timeout: 15000 }).catch(() => {});
    await still(page);
    p = await pop(page);
    t = await T();
    const osm = await page.evaluate(() => { const a = document.querySelector('.maplibregl-popup-content a.btn'); return a ? [a.getAttribute('href'), a.target, a.rel] : null; });
    check('Ein Klettersteig aus der Suche: die Ebene geht an, die Karte fährt hin und zeigt Schwierigkeit und Länge', t.st.ferrata && t.boxes[1] && /^KLETTERSTEIG Klettersteig Fürenwand/i.test(p || '') && /Schwierigkeit K4 \(Hüsler-Skala K1 bis K6\)/.test(p) && /Länge des Steigs \d{3} m/.test(p) && /Zustand und Sperrungen vor Ort prüfen/.test(p) &&
      osm && osm[0] === 'https://www.openstreetmap.org/way/201' && osm[1] === '_blank' && /noopener/.test(osm[2]), [p, osm]);
    check('Drei Klettersteige aus vier Wegen; Linien am Boden, Zeichen und Namen zuoberst, vor Gipfeln und Orten', t.st.count === 3 && t.lines === 4 && t.pts === 3 && /^3 Klettersteige, Stand \d+\.\d+\.(?!\.)/.test(t.note) && (await stacks(page)) === '1,1' &&
      await page.evaluate(() => { const m = window.AlpiNavApp.map, o = m.getLayersOrder(); return o.indexOf('ferrata-line') > 0 && o.indexOf('ferrata-line') < o.indexOf('route-glow') && o.indexOf('ferrata-sym') > o.indexOf('route-wps') &&
        o.indexOf('ferrata-sym') > o.indexOf('peaks') && o.indexOf('ferrata-sym') > o.indexOf('places') && m.getLayoutProperty('ferrata-sym', 'text-variable-anchor').length === 4 && m.getLayoutProperty('ferrata-sym', 'icon-allow-overlap') === true; }), [t.st, t.lines, t.pts, t.note]);
    await page.evaluate(() => window.AlpiNavApp.closePopup());
    await still(page);
    const sym = await page.evaluate(() => { const map = window.AlpiNavApp.map, f = map.queryRenderedFeatures({ layers: ['ferrata-sym'] })[0]; if (!f) return null; const q = map.project(f.geometry.coordinates), r = map.getContainer().getBoundingClientRect(); return [q.x + r.left, q.y + r.top, f.properties.label]; });
    if (sym) await page.mouse.click(sym[0], sym[1]);
    await page.waitForTimeout(500);
    p = await pop(page);
    check('Das Zeichen auf der Karte trägt Namen und Schwierigkeit und öffnet dieselbe Auskunft', sym && sym[2] === 'Klettersteig Fürenwand (K4)' && /^KLETTERSTEIG Klettersteig Fürenwand/i.test(p || ''), [sym, p]);
    await shot(page, 'c4-klettersteig');
    await page.evaluate(() => window.AlpiNavApp.closePopup());
    const cache = await stored(page, 'ferrata-data');
    check('Die Klettersteige bleiben im Browser liegen', cache && cache.list.length === 3 && cache.at > Date.now() - 600000, cache && cache.list.length);

    // Roundshot
    s = await find(page, 'roundshot');
    const rs = s.options.filter(o => o.cat === 'cam');
    check('«Roundshot» listet die Panoramakameras', rs.length === 1 && rs[0].name === 'Grindelwald First' && rs[0].sub === 'Roundshot · 360°-Panorama', s.options.map(o => o.cat + ':' + o.name + ' (' + o.sub + ')'));
    await pick(page, 'Grindelwald First');
    await page.waitForFunction(() => { const n = document.querySelector('.maplibregl-popup-content'); return n && /Grindelwald First/.test(n.textContent); }, null, { timeout: 15000 }).catch(() => {});
    await still(page);
    const camPop = await page.evaluate(() => { const n = document.querySelector('.maplibregl-popup-content'); if (!n) return null; const a = n.querySelector('a.cam-open'); return { text: n.innerText.replace(/\s+/g, ' ').trim(), href: a && a.getAttribute('href') }; });
    const camOn = () => { const map = window.AlpiNavApp.map; return map.queryRenderedFeatures({ layers: ['webcams', 'webcams-badge'] }).find(x => x.properties.id === 'osm/node/112'); };
    await page.waitForFunction(camOn, null, { timeout: 20000 }).catch(() => {});          // die Karte fährt gemächlich hin, das Zeichen steht erst am Ziel
    const camSym = await page.evaluate(() => { const map = window.AlpiNavApp.map, all = map.queryRenderedFeatures({ layers: ['webcams', 'webcams-badge'] }), f = all.find(x => x.properties.id === 'osm/node/112');
      const q = map.project([8.0540, 46.6610]), pp = document.querySelector('.maplibregl-popup'), r = pp ? pp.getBoundingClientRect() : null, box = map.getContainer().getBoundingClientRect();
      return { rs: f ? f.properties.rs : null, img: map.hasImage('webcam-rs'), icon: JSON.stringify(map.getLayoutProperty('webcams', 'icon-image')), zoom: Math.round(map.getZoom() * 10) / 10, at: [map.getCenter().lng.toFixed(3), map.getCenter().lat.toFixed(3)].join(), moving: map.isMoving(), seen: all.map(x => x.properties.id).join(),
        sym: [Math.round(q.x + box.left), Math.round(q.y + box.top)], tip: r ? [Math.round((r.left + r.right) / 2), Math.round(r.bottom)] : null, vis: map.getLayoutProperty('webcams', 'visibility') || 'visible', n: map.querySourceFeatures('webcams').length }; });
    await shot(page, 'c5-roundshot');
    check('Die Roundshot-Kamera öffnet sich mit dem Vermerk «360°-Panorama» und ihrer Adresse', camPop && /Grindelwald First/.test(camPop.text) && /Kamera Roundshot, 360°-Panorama/.test(camPop.text) && camPop.href === 'https://first.roundshot.com/', camPop);
    check('Auf der Karte trägt sie das Kamerasymbol mit Ring', camSym.rs === 1 && camSym.img && /webcam-rs/.test(camSym.icon), camSym);
    check('Das Fenster zeigt mit seiner Spitze auf die Kamera, auch in geneigter Ansicht über dem Gelände', camSym.tip && Math.abs(camSym.tip[0] - camSym.sym[0]) < 6 && camSym.tip[1] <= camSym.sym[1] + 2 && camSym.sym[1] - camSym.tip[1] < 34, [camSym.sym, camSym.tip]);
    await shot(page, 'c5-roundshot');
    await page.evaluate(() => window.AlpiNavApp.closePopup());

    // zuletzt gesucht, Tastatur
    await page.evaluate(() => document.activeElement && document.activeElement.blur());
    await page.keyboard.press('/');
    await page.waitForTimeout(250);
    s = await find(page, '');
    check('Die Taste «/» öffnet die Suche; oben stehen die letzten Treffer', s.open && s.heads[0] === 'Zuletzt gesucht' && s.options[0].name === 'Grindelwald First' && s.options[1].name === 'Klettersteig Fürenwand', [s.heads, s.options.slice(0, 3)]);
    await page.keyboard.press('Escape');
    check('Escape schliesst das Suchfenster', !(await page.evaluate(() => window.AlpiSearch.state().open)) && !(await page.isVisible('#search-win')));
    s = await find(page, 'xyzzy-gibt-es-nicht');
    const empty = await page.evaluate(() => document.querySelector('#search-results .r-empty') ? document.querySelector('#search-results .r-empty').textContent : null);
    check('Ohne Treffer sagt es das Fenster (der Ort von swisstopo aus dem Test zählt nicht)', s.options.filter(o => o.cat !== 'ort').length === 0 && (empty === null || /Nichts gefunden/.test(empty)), [s.options, empty]);
    await page.keyboard.press('Escape');
    noErrors(log, 'Suche, Wandern und Klettern: keine Fehler in der Konsole');
    console.log('        Anfragen:', JSON.stringify(log.requests));
    await browser.close();

    // Dienste fallen aus
    {
      const { browser, page, log } = await open({ mapterhorn: 'aws', ferrata: false, wanderlandRoute: false, hikeWmts: false, vt: false, store: { mode: { mode: 'fuss', ask: false } } });
      await still(page);
      await page.waitForFunction(() => window.AlpiTrails.state().state === 'error', null, { timeout: 30000 }).catch(() => {});
      let t = await page.evaluate(() => ({ st: window.AlpiTrails.state(), note: document.getElementById('trails-note').textContent, cls: document.getElementById('trails-note').className }));
      check('Klettersteige nicht abrufbar: die Karte läuft, der Hinweis sagt es', t.st.ferrata && t.st.state === 'error' && t.st.count === 0 && /Die Klettersteige sind im Moment nicht abrufbar/.test(t.note) && /bad/.test(t.cls), t);
      const ok = await page.evaluate(() => window.AlpiTrails.showRoute('1.01', 'Via Alpina', '1'));
      const note = await page.evaluate(() => (document.getElementById('notice').hidden ? '' : document.getElementById('notice-text').textContent));
      check('Wanderroute nicht abrufbar: ein Hinweis statt einer Linie', ok === false && /Die Wanderroute ist im Moment nicht abrufbar/.test(note), [ok, note]);
      await page.evaluate(() => window.AlpiNavApp.notice(''));
      await jump(page, { center: [8.05, 46.62], zoom: 10.4, pitch: 0, bearing: 0 });
      await page.waitForFunction(() => window.AlpiTrails.state().wms, null, { timeout: 30000 }).catch(() => {});
      await still(page);
      t = await page.evaluate(() => window.AlpiTrails.state());
      check('Ohne Vektordaten das Kartenbild; fällt auch dessen Kacheldienst aus, liefert der Kartendienst (WMS) dieselbe Ebene', t.raster && t.wms && log.requests.vt >= 6 && log.requests.hike >= 6 && log.requests.wms >= 4, [t, log.requests]);
      noErrors(log, 'Ausfall der Dienste: keine Fehler ausser den abgewiesenen Abfragen');
      await browser.close();
    }
  }

  /* ================= am Handy ================= */
  if (want('handy')) {
    const { browser, page, log } = await open({ mapterhorn: 'aws', viewport: { width: 390, height: 844 }, touch: true, mobile: true, dpr: 2 });
    await still(page);
    const rail = await page.evaluate(() => { const vis = n => !!n && getComputedStyle(n).display !== 'none' && n.getBoundingClientRect().width > 0;
      return { tabs: Array.from(document.querySelectorAll('.rail .tabs button')).filter(vis).map(b => b.getAttribute('data-tab')).join(), more: vis(document.getElementById('tab-more')), strip: vis(document.getElementById('strip')) && document.getElementById('strip').classList.contains('open'),
        toggle: vis(document.getElementById('strip-toggle')), mini: document.getElementById('st-utc-mini').textContent, panel: document.getElementById('panel').classList.contains('closed') }; });
    check('Handy: unten vier Reiter und «Mehr», das Bedienfeld ist zu', rail.tabs === 'gafor,wetter,plan,flug' && rail.more && rail.panel, rail);
    check('Handy: das Lagebild ist eingeklappt, im Suchfeld steht nur die Uhrzeit', !rail.strip && rail.toggle && /^\d\d:\d\dZ$/.test(rail.mini), rail);
    await page.tap('#strip-toggle');
    await page.waitForTimeout(350);
    let strip = await page.evaluate(() => { const s = document.getElementById('strip'), r = s.getBoundingClientRect(); return { open: s.classList.contains('open'), exp: document.getElementById('strip-toggle').getAttribute('aria-expanded'), in: r.left >= 0 && r.right <= window.innerWidth + 1 && r.height > 30, cells: s.querySelectorAll('.cell').length, text: s.innerText.replace(/\s+/g, ' ') }; });
    check('Handy: ein Tipp auf die Uhrzeit klappt das Lagebild auf: Zeit, Sonne, QNH, Föhn, Wetter', strip.open && strip.exp === 'true' && strip.in && strip.cells === 6 && /UTC/.test(strip.text) && /QNH/.test(strip.text) && /Föhn/i.test(strip.text), strip);
    await shot(page, 'c6-handy-lagebild');
    await page.touchscreen.tap(195, 520);
    await page.waitForTimeout(350);
    strip = await page.evaluate(() => document.getElementById('strip').classList.contains('open'));
    check('Handy: ein Tipp daneben klappt es wieder zu', strip === false);
    await page.evaluate(() => window.AlpiNavApp.closePopup());
    await page.tap('#tab-more');
    await page.waitForTimeout(250);
    const more = await page.evaluate(() => { const m = document.getElementById('more-menu'), r = m.getBoundingClientRect(); return { hidden: m.hidden, items: Array.from(m.querySelectorAll('[role="menuitem"]')).map(b => b.textContent.trim()).join('|'), in: r.left >= 0 && r.right <= window.innerWidth && r.bottom <= document.querySelector('.rail').getBoundingClientRect().top + 1 }; });
    check('Handy: «Mehr» zeigt Flugschulen, Einstellungen, Konto, Info und die Darstellung, über der Leiste', !more.hidden && more.items === 'Flugschulen|Einstellungen|Konto und gespeicherte Routen|Info und Quellen|Hell oder dunkel' && more.in, more);
    await page.tap('#more-menu [data-go="karte"]');
    await page.waitForTimeout(400);
    const tab = await page.evaluate(() => ({ tab: window.AlpiNavApp.settings.tab, panel: !document.getElementById('panel').classList.contains('closed'), menu: document.getElementById('more-menu').hidden, on: document.getElementById('tab-more').classList.contains('on'),
      over: document.getElementById('tab-karte').scrollWidth <= document.getElementById('tab-karte').clientWidth + 1 }));
    check('Handy: der Eintrag öffnet die Einstellungen, «Mehr» ist markiert, nichts ragt seitlich hinaus', tab.tab === 'karte' && tab.panel && tab.menu && tab.on && tab.over, tab);
    await shot(page, 'c7-handy-karte');
    await page.evaluate(() => window.AlpiNavApp.setPanel(false));
    await page.waitForTimeout(400);

    // Suche am Handy: das Fenster füllt den Bildschirm
    await page.tap('#search');
    await page.waitForTimeout(350);
    await page.fill('#search', 'Säntis');
    await page.waitForTimeout(400);
    await page.waitForFunction(() => window.AlpiSearch.state().pending === 0, null, { timeout: 20000 }).catch(() => {});
    const win = await page.evaluate(() => { const w = document.getElementById('search-win').getBoundingClientRect(), b = document.getElementById('searchbox');
      return { open: window.AlpiSearch.state().open, cls: b.classList.contains('open'), back: !document.getElementById('search-back').hidden, rect: [Math.round(w.left), Math.round(w.right), Math.round(w.bottom)], W: window.innerWidth, H: window.innerHeight,
        names: window.AlpiSearch.state().options.map(o => o.cat + ':' + o.name) }; });
    check('Handy: das Suchfenster füllt den Bildschirm, mit einem Knopf zurück', win.open && win.cls && win.back && win.rect[0] <= 1 && win.rect[1] >= win.W - 1 && win.rect[2] >= win.H - 80 && win.names.some(n => /^berg:Säntis/.test(n)), win);
    await shot(page, 'c8-handy-suche');
    await page.tap('#search-results li[role="option"]:has(.r-name:text-is("Säntis"))');
    await page.waitForFunction(() => document.querySelector('.maplibregl-popup-content'), null, { timeout: 15000 }).catch(() => {});
    await still(page);
    const after = await page.evaluate(() => ({ open: window.AlpiSearch.state().open, cls: document.getElementById('searchbox').classList.contains('open'), pop: (document.querySelector('.maplibregl-popup-content') || { innerText: '' }).innerText.replace(/\s+/g, ' ').trim(), c: window.AlpiNavApp.map.getCenter() }));
    check('Handy: ein Treffer schliesst das Fenster und führt zum Säntis', !after.open && !after.cls && /Säntis/.test(after.pop) && Math.abs(after.c.lng - 9.343) < 0.08 && Math.abs(after.c.lat - 47.249) < 0.08, after);
    await page.evaluate(() => window.AlpiNavApp.closePopup());
    await page.tap('#search');
    await page.waitForTimeout(300);
    await page.tap('#search-back');
    await page.waitForTimeout(300);
    check('Handy: der Knopf zurück schliesst die Suche', !(await page.evaluate(() => window.AlpiSearch.state().open)));
    const calm = await page.evaluate(() => ({ y: window.scrollY, high: document.documentElement.scrollHeight - window.innerHeight, wide: document.documentElement.scrollWidth - window.innerWidth }));
    check('Handy: die Seite selbst rollt nie', calm.y === 0 && calm.high <= 0 && calm.wide <= 0, calm);
    noErrors(log, 'Handy: keine Fehler in der Konsole');
    await browser.close();
  }

  /* ================= Hochnebel und Turbulenz ================= */
  if (want('wetter')) {
    // Nebelmeer mit Obergrenze 1100 m über der Alpennordseite, Nordwestwind mit Böen an den Bergstationen; die Vorgaben der App gelten
    const { browser, page, log } = await open({ mapterhorn: 'aws', fog: { top: 1100 }, wind: { dir: 300, kt: 24, gust: 34 }, store: { wx3d: null, wxlive: null } });
    await still(page);
    await page.waitForFunction(() => window.AlpiWx3D.state().state === 'ready' && window.AlpiWx3D.state().decks.length && window.AlpiWxLive.state().terrain === 'ready' && window.AlpiWxLive.state().shown, null, { timeout: 90000 }).catch(() => {});
    await still(page);
    const W = () => page.evaluate(() => { const m = window.AlpiNavApp.map, vis = l => (m.getLayer(l) ? m.getLayoutProperty(l, 'visibility') || 'visible' : 'fehlt'), txt = id => { const n = document.getElementById(id); return n && !n.hidden ? n.innerText.replace(/\s+/g, ' ').trim() : null; };
      return { wx: window.AlpiWx3D.state(), live: window.AlpiWxLive.state(), mesh: window.AlpiMesh3D.stats().groups, now: !document.getElementById('wx-now').hidden, fogCard: txt('wn-fog'), turbCard: txt('wn-turb'), turbCls: (document.getElementById('wn-turb') || {}).className,
        boxes: ['wx3d-on', 'wx3d-fog', 'wxlive-turb'].map(id => document.getElementById(id).checked), legend: !document.getElementById('turb-legend').hidden, note3d: document.querySelector('#wx3d-box > p').textContent, noteLive: document.querySelector('#wxlive-box > p').textContent,
        layers: { turb: vis('turb'), wind: vis('turb-wind'), rotor: vis('turb-rotor'), ground: vis('wx3d-ground') }, src: ['turb-wind', 'turb-rotor'].map(id => (m.getSource(id) ? m.getSource(id).serialize().data.features.length : -1)) }; });
    let w = await W();
    console.log('        Hochnebel:', JSON.stringify(w.wx.decks), '| Turbulenz:', JSON.stringify({ level: w.live.level, count: w.live.count, rotors: w.live.rotors, zones: w.live.zones, stations: w.live.stations }));
    check('Wetter in 3D, Hochnebel und Turbulenz sind von Anfang an eingeschaltet', w.wx.on && w.wx.fog && w.live.turb && w.boxes.join() === 'true,true,true', [w.wx.on, w.wx.fog, w.live.turb, w.boxes]);
    const deck = w.wx.decks[0];
    check('Hochnebel: aus den Messwerten folgt eine Decke über der Alpennordseite, Obergrenze um 1100 m, bestätigt durch METAR', w.wx.decks.length === 1 && deck.id === 'nord' && deck.top >= 1050 && deck.top <= 1180 && deck.base >= 550 && deck.base < deck.top - 80 && deck.confirm === 'metar' && deck.under >= 3 && deck.above >= 2 && w.wx.fogStations > 20, w.wx.decks);
    check('Das Nebelmeer ist als Körper gebaut, zusammen mit den Wolken des Modells', w.wx.meshes.fog === 3 && w.mesh.fog && w.mesh.fog.tris > 500 && w.wx.meshes.ground && w.layers.ground === 'visible', [w.wx.meshes, w.mesh.fog]);
    const fogAt = await page.evaluate(() => ({ zh: window.AlpiWx3D.fogAt(8.55, 47.38), be: window.AlpiWx3D.fogAt(7.45, 46.95), lugano: window.AlpiWx3D.fogAt(8.96, 46.0), sion: window.AlpiWx3D.fogAt(7.36, 46.23), engadin: window.AlpiWx3D.fogAt(9.88, 46.53) }));
    check('Es liegt über dem Mittelland, nicht im Tessin, im Wallis und im Engadin', fogAt.zh.cover > 0.8 && fogAt.be.cover > 0.8 && Math.abs(fogAt.zh.top - deck.top) < 60 && fogAt.lugano.cover < 0.05 && fogAt.sion.cover < 0.05 && fogAt.engadin.cover < 0.05, fogAt);
    check('Im Reiter «Wetter» steht die Lage in Worten', w.now && /^Hochnebel\s*Alpennordseite: Obergrenze um 1[01]\d0 m \(3[4-9]00 ft\), Untergrenze um \d+ m \(\d+ ft\)\s*Aus den Messwerten von \d\d:\d\d Uhr, bestätigt durch METAR\.$/.test(w.fogCard || ''), w.fogCard);
    check('Der Hinweis ist kurz, die Herkunft steht im Disclaimer', /Hochnebel aus den Messwerten\. Hinweise$/.test(w.note3d) && !/Massgebend/.test(w.note3d) &&
      (await page.evaluate(() => /Messwerten von MeteoSchweiz/.test(document.getElementById('disc-hochnebel').textContent))), w.note3d);
    // Farbe: das Mittelland ist unter dem Nebel deutlich heller als ohne
    await jump(page, { center: [8.3, 47.25], zoom: 8.4, pitch: 45, bearing: 0 });
    await shot(page, 'c9-hochnebel');
    check('Mit Nebelmeer, Wolken, Turbulenzbild und Bodenbild: alle Ebenen am Boden in einem Stapel', (await stacks(page)) === '1,1', await stacks(page));

    // ---------- Turbulenz ----------
    check('Turbulenz: Wind von 30 Bergstationen, starker Wind an den Kämmen ergibt die Stufe «stark» mit Leehängen und Rotoren', w.live.stations === 30 && w.live.level === 2 && w.live.terrain === 'ready' && w.live.count[1] + w.live.count[2] > 2000 && w.live.rotors > 20 && w.live.zones > 5 && w.live.zones <= 90, w.live);
    check('Auf der Karte: das Bild der Turbulenz am Boden, Windpfeile und Wirbelzeichen', w.layers.turb === 'visible' && w.layers.wind === 'visible' && w.layers.rotor === 'visible' && w.src[0] === 30 && w.src[1] === w.live.zones && w.legend, [w.layers, w.src]);
    check('Die Lage in Worten, mit Stufe und Stand', /^Turbulenz\s*Starker Wind an den Kämmen, bis 24 kt aus Nordwest, Böen 34 kt \([^)]+\): im Lee starke Turbulenz, an steilen Leehängen Rotoren möglich\.\s*Stand \d\d:\d\d Uhr\. Hinweise$/.test(w.turbCard || '') && /lv2/.test(w.turbCls) && /Stand \d\d:\d\d Uhr\. Hinweise$/.test(w.noteLive) && !/Massgebend/.test(w.noteLive), [w.turbCard, w.turbCls, w.noteLive]);
    const zone = await page.evaluate(() => { const L = window.AlpiWxLive, z = L.zones().slice().sort((a, b) => b.level - a.level || b.n - a.n)[0], here = L.at(z.lon, z.lat); return { z, here, order: (() => { const o = window.AlpiNavApp.map.getLayersOrder(); return o.indexOf('turb') > 0 && o.indexOf('turb') < o.indexOf('route-glow') && o.indexOf('turb-rotor') > o.indexOf('route-wps'); })() }; });
    console.log('        grösste Zone:', JSON.stringify(zone.z));
    check('Eine Rotorzone liegt im Lee: unter dem Kamm, auf der windabgewandten Seite, das Bild liegt bei den Ebenen am Boden', zone.z.crest - zone.z.alt >= 300 && zone.z.kt >= 22 && Math.abs(zone.z.dir - 300) < 25 && zone.here && zone.here.level >= 1 && zone.order, zone);
    await jump(page, { center: [zone.z.lon, zone.z.lat], zoom: 10.2, pitch: 0, bearing: 0 });
    const hit = await page.evaluate(z => { const map = window.AlpiNavApp.map, fs = map.queryRenderedFeatures({ layers: ['turb-rotor'] }), q = map.project([z.lon, z.lat]), r = map.getContainer().getBoundingClientRect();
      let best = null; fs.forEach(f => { const p = map.project(f.geometry.coordinates), d = Math.hypot(p.x - q.x, p.y - q.y); if (!best || d < best.d) best = { d, x: p.x + r.left, y: p.y + r.top, icon: f.properties.icon }; }); return best; }, zone.z);
    if (hit) await page.mouse.click(hit.x, hit.y);
    await page.waitForTimeout(500);
    let p = await pop(page);
    check('Ein Klick auf das Wirbelzeichen öffnet die Auskunft: Lage, Wind am Kamm, Stufe', hit && /^turb-rotor-[123]$/.test(hit.icon) && /^TURBULENZ Rotoren möglich/i.test(p || '') && /Leehang auf/.test(p) && /unter dem Kamm/.test(p) && /Wind am Kamm aus (Nordwest|West|Nord)/.test(p) && /Rotoren möglich/.test(p) && /Schätzung, Stand/.test(p) && !/Schichtung der Luft/.test(p) &&
      (await page.evaluate(() => /Schichtung der Luft und Leewellen in der Höhe sind nicht berücksichtigt/.test(document.getElementById('disc').textContent))), [hit, p]);
    await shot(page, 'd1-turbulenz');
    await page.evaluate(() => window.AlpiNavApp.closePopup());
    // zu einer Bergstation fahren: bei der Rotorzone steht nicht immer eine im Bild
    const stn = await page.evaluate(() => { const w = window.AlpiWxLive.winds()[0]; return w ? [w.lon, w.lat] : null; });
    if (stn) await jump(page, { center: stn, zoom: 9.6, pitch: 0, bearing: 0 });
    const wind = await page.evaluate(c => { const map = window.AlpiNavApp.map, fs = map.queryRenderedFeatures({ layers: ['turb-wind'] }), r = map.getContainer().getBoundingClientRect(), q0 = c ? map.project(c) : null;
      let best = null; fs.forEach(f => { const q = map.project(f.geometry.coordinates), d = q0 ? Math.hypot(q.x - q0.x, q.y - q0.y) : 0; if (!best || d < best.d) best = { d, x: q.x + r.left, y: q.y + r.top, label: f.properties.label, rot: f.properties.rot, icon: f.properties.icon }; }); return best; }, stn);
    if (wind) await page.mouse.click(wind.x, wind.y);
    await page.waitForTimeout(500);
    p = await pop(page);
    check('Der Windpfeil einer Bergstation zeigt mit dem Wind und nennt Mittel und Böen', wind && wind.icon === 'turb-arrow' && wind.label === '24 G34' && wind.rot === 120 && /^BERGWIND/i.test(p || '') && /Wind aus Nordwest \(300°\) mit 24 kt/.test(p) && /Böenspitze 34 kt/.test(p) && /Im Lee der Kämme starke Turbulenz möglich/.test(p) && /MeteoSchweiz, Messung von \d\d:\d\d Uhr/.test(p), [wind, p]);
    await page.evaluate(() => window.AlpiNavApp.closePopup());

    // ---------- Schalter ----------
    await click(page, '#wxlive-turb');
    await page.waitForTimeout(400);
    w = await W();
    check('Turbulenz aus: Bild, Pfeile und Wirbelzeichen sind weg; die Lage bleibt im Reiter «Wetter» stehen', !w.live.turb && !w.live.shown && w.layers.turb === 'none' && w.layers.wind === 'none' && w.layers.rotor === 'none' && !w.legend && (await stored(page, 'wxlive')).turb === false && /Auf der Karte ausgeschaltet\.\s*Hinweise$/.test(w.turbCard || ''), [w.live, w.layers, w.turbCard]);
    await click(page, '#wxlive-turb');
    await page.waitForFunction(() => window.AlpiWxLive.state().shown, null, { timeout: 20000 }).catch(() => {});
    w = await W();
    check('Wieder an: die Zeichen kommen zurück', w.live.shown && w.layers.turb === 'visible' && w.src[1] === w.live.zones, [w.live.shown, w.layers]);
    await page.evaluate(() => { const r = document.getElementById('wx3d-t'); r.value = '3'; r.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.waitForTimeout(300);
    w = await W();
    check('Bei einer Stunde der Vorhersage ist der gemessene Hochnebel ausgeblendet, und der Hinweis sagt es', w.wx.hour === 3 && w.wx.meshes.fog === 0 && /Die Karte zeigt gerade eine Stunde der Vorhersage\.$/.test(w.fogCard || '') && /Hochnebel nur für jetzt\./.test(w.note3d), [w.wx.meshes, w.fogCard]);
    await page.evaluate(() => { const r = document.getElementById('wx3d-t'); r.value = '0'; r.dispatchEvent(new Event('input', { bubbles: true })); });
    await click(page, '#wx3d-fog');
    await page.waitForTimeout(300);
    w = await W();
    check('Hochnebel einzeln abschaltbar, und so gemerkt', !w.wx.fog && w.wx.meshes.fog === 0 && w.wx.meshes.clouds > 0 && (await stored(page, 'wx3d')).fog === false && /Auf der Karte ausgeschaltet\.$/.test(w.fogCard || ''), [w.wx.meshes, w.fogCard]);
    await click(page, '#wx3d-fog');
    // Kacheln der Kartenauswahl
    await page.click('.mm-btn');
    const tiles = () => page.evaluate(() => Array.from(document.querySelectorAll('.mm-tile')).reduce((o, n) => { o[n.getAttribute('data-id')] = n.getAttribute('aria-pressed') === 'true'; return o; }, {}));
    let ti = await tiles();
    check('Kartenauswahl: die Kacheln «Wetter in 3D», «Hochnebel» und «Turbulenz» sind an', ti.wx3d && ti.fog && ti.turb, ti);
    await page.click('.mm-tile[data-id="fog"]');
    await page.click('.mm-tile[data-id="turb"]');
    await page.waitForTimeout(400);
    ti = await tiles();
    w = await W();
    check('Die Kacheln schalten Hochnebel und Turbulenz aus, die Schalter im Reiter ziehen mit', !ti.fog && !ti.turb && !w.wx.fog && !w.live.turb && w.boxes.join() === 'true,false,false', [ti, w.boxes]);
    await page.keyboard.press('Escape');
    noErrors(log, 'Hochnebel und Turbulenz: keine Fehler in der Konsole, keine Warnung der Grafik');
    await browser.close();

    // schwacher Wind, kein Nebel
    {
      const { browser, page, log } = await open({ mapterhorn: 'aws', wind: { dir: 240, kt: 6, gust: 9 }, store: { wx3d: null, wxlive: null } });
      await still(page);
      await page.waitForFunction(() => window.AlpiWx3D.state().state === 'ready' && window.AlpiWxLive.state().terrain === 'ready' && window.AlpiWxLive.state().at > 0, null, { timeout: 90000 }).catch(() => {});
      await still(page);
      const s = await page.evaluate(() => ({ wx: window.AlpiWx3D.state(), live: window.AlpiWxLive.state(), now: document.getElementById('wx-now').hidden, fog: document.getElementById('wn-fog') ? document.getElementById('wn-fog').hidden : true, turb: document.getElementById('wn-turb') ? document.getElementById('wn-turb').hidden : true,
        note3d: document.querySelector('#wx3d-box > p').textContent, noteLive: document.querySelector('#wxlive-box > p').textContent, rotors: window.AlpiNavApp.map.getSource('turb-rotor') ? window.AlpiNavApp.map.getSource('turb-rotor').serialize().data.features.length : 0 }));
      check('Ohne Nebellage: keine Decke, kein Nebelmeer, und der Hinweis sagt es', s.wx.decks.length === 0 && s.wx.meshes.fog === 0 && s.fog && /Kein Hochnebel gemessen/.test(s.note3d), [s.wx.decks, s.wx.meshes, s.note3d]);
      const mw = await page.evaluate(() => window.AlpiMesh3D.stats().motion.wind);
      check('Schwacher Wind aus Südwest: die Wolken ziehen langsam nach Nordosten', Math.abs(mw[0] - 0.039) < 0.002 && Math.abs(mw[1] - 0.0225) < 0.002, mw);
      check('Schwacher Wind: keine Turbulenz eingezeichnet, die Karte bleibt frei', s.live.level === 0 && s.live.rotors === 0 && s.live.zones === 0 && s.rotors === 0 && s.turb && s.now && /im Lee ist kaum Turbulenz zu erwarten/.test(s.noteLive), [s.live, s.noteLive]);
      noErrors(log, 'Ruhige Lage: keine Fehler in der Konsole');
      await browser.close();
    }
    // Messwerte fallen aus
    {
      const { browser, page, log } = await open({ mapterhorn: 'aws', weather: false, store: { wx3d: null, wxlive: null } });
      await still(page);
      await page.waitForFunction(() => window.AlpiWx3D.state().state !== 'loading', null, { timeout: 60000 }).catch(() => {});
      const s = await page.evaluate(() => ({ wx: window.AlpiWx3D.state(), live: window.AlpiWxLive.state(), splash: document.getElementById('splash').hidden, noteLive: document.querySelector('#wxlive-box > p').textContent, now: document.getElementById('wx-now').hidden }));
      check('Ohne Wetterdienste: die Karte läuft, kein Nebelmeer, keine Turbulenz', s.splash && s.wx.decks.length === 0 && s.wx.meshes.fog === 0 && !s.live.shown && s.live.level === 0 && s.now, [s.wx.state, s.live, s.noteLive]);
      const errs = log.errors.filter(e => !ignore(e));
      check('Ohne Wetterdienste: keine Fehler ausser den abgewiesenen Abfragen', errs.length === 0, errs.slice(0, 5));
      await browser.close();
    }
  }

  /* ================= Gemeldete Wolken: Sion meldet OVC006, die Decke liegt im Tal ================= */
  if (want('metar')) {
    const { browser, page, log } = await open({ mapterhorn: 'aws', metar: { LSGS: 'LSGS {z} VRB03KT 9999 OVC006 00/M01 Q1037' }, store: { wx3d: null, wxlive: null } });
    await still(page);
    await page.waitForFunction(() => window.AlpiWx3D.state().state === 'ready' && window.AlpiWx3D.state().metar.some(a => a.id === 'LSGS'), null, { timeout: 90000 }).catch(() => {});
    const S = () => page.evaluate(() => ({ wx: window.AlpiWx3D.state(), mesh: window.AlpiMesh3D.stats().groups.metar || null, note: document.querySelector('#wx3d-box > p').textContent,
      small: document.querySelector('label:has(#wx3d-clouds) small').textContent,
      sion: window.AlpiWx3D.metarAt(7.327, 46.219), sierre: window.AlpiWx3D.metarAt(7.53, 46.29), brig: window.AlpiWx3D.metarAt(7.99, 46.32), model: window.AlpiWx3D.sample(7.327, 46.219) }));
    let s = await S();
    const sion = s.wx.metar.find(a => a.id === 'LSGS');
    console.log('        Gemeldet:', JSON.stringify(s.wx.metar));
    check('Sion meldet OVC006: eine geschlossene Decke 600 ft über dem Platz, rund 665 m ü. M.', !!sion && sion.layers.length === 1 && sion.layers[0].amt === 'OVC' && Math.abs(sion.layers[0].base - 665) <= 10 && sion.layers[0].top >= sion.layers[0].base + 200, sion);
    check('Die Decke ist als Körper gebaut, in einer eigenen Gruppe unter den Wolken des Modells', s.wx.meshes.metar >= 3 && !!s.mesh && s.mesh.tris > 100 && s.wx.meshes.clouds > 0, [s.wx.meshes, s.mesh]);
    check('Über Sion voll, gegen Sierre auslaufend, in Brig nichts mehr', s.sion && s.sion.cover > 0.95 && s.sierre.cover < s.sion.cover && s.brig.cover === 0, [s.sion, s.sierre, s.brig]);
    check('Andere Plätze melden ihre Schichten ebenso: Genf BKN012, Bern Nebel (VV002), Samedan SCT030 und BKN045', ['LSGG:BKN', 'LSZB:VV', 'LSZS:SCT,BKN'].every(x => s.wx.metar.some(a => a.id + ':' + a.layers.map(l => l.amt).join() === x)), s.wx.metar.map(a => a.id + ':' + a.layers.map(l => l.amt).join()));
    check('Zürich meldet FEW040 BKN070: nur FEW040 liegt als Decke da, darüber zeigt das Modell die Wolken', s.wx.metar.some(a => a.id === 'LSZH' && a.layers.map(l => l.amt).join() === 'FEW'), s.wx.metar.find(a => a.id === 'LSZH'));
    check('Der Hinweis nennt die gemeldeten Wolken, der Schalter auch', /Was die Flugplätze im METAR melden, liegt als Decke auf der gemeldeten Höhe um den Platz \([^)]*LSGS OVC 600 ft/.test(s.note) && s.small === 'gemeldet im METAR und aus dem Modell', [s.note, s.small]);
    // im Bild: von schräg oben ins Rhonetal, die Decke liegt über dem Talboden
    await jump(page, { center: [7.36, 46.23], zoom: 12.2, pitch: 55, bearing: 65 });
    await page.waitForTimeout(800);
    const P = [[7.30, 46.205, 760], [7.35, 46.225, 760], [7.39, 46.24, 760]];
    const lum = c => (c ? 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] : NaN);
    const on = await colorsAt(page, P);
    await shot(page, 'metar-sion');
    await click(page, '#wx3d-clouds');
    await still(page);
    s = await S();
    const off = await colorsAt(page, P);
    console.log('        Helligkeit mit, ohne:', on.map(lum).map(Math.round).join(), '|', off.map(lum).map(Math.round).join());
    check('Im Bild ist das Tal bei Sion unter der Decke deutlich heller', on.filter((c, i) => lum(c) > lum(off[i]) + 25).length >= 2, [on, off]);
    check('Mit dem Schalter «Wolken» geht die gemeldete Decke weg', s.wx.meshes.metar === 0 && s.wx.metar.length === 0 && !(s.mesh && s.mesh.meshes), [s.wx.meshes, s.mesh]);
    await click(page, '#wx3d-clouds');
    await still(page);
    await page.evaluate(() => { const r = document.getElementById('wx3d-t'); r.value = '2'; r.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.waitForTimeout(300);
    s = await S();
    check('Bei einer Stunde der Vorhersage sind die gemeldeten Wolken ausgeblendet, das Modell bleibt', s.wx.hour === 2 && s.wx.meshes.metar === 0 && s.wx.meshes.clouds > 0, s.wx.meshes);
    noErrors(log, 'Gemeldete Wolken: keine Fehler in der Konsole, keine Warnung der Grafik');
    await browser.close();
  }

  /* ================= Wolken: ziehen leise mit dem Wind und verändern langsam ihre Form ================= */
  if (want('wolken')) {
    const { browser, page, log } = await open({ mapterhorn: 'aws', wind: { dir: 270, kt: 20, gust: 26 }, store: { wx3d: null, wxlive: null } });
    await still(page);
    await page.waitForFunction(() => window.AlpiWx3D.state().state === 'ready' && window.AlpiWx3D.state().meshes.clouds > 0 && window.AlpiWxLive.state().at > 0, null, { timeout: 90000 }).catch(() => {});
    await jump(page, { center: [8.3, 46.8], zoom: 9, pitch: 45, bearing: 0 });
    const S = () => page.evaluate(() => { const s = window.AlpiMesh3D.stats(), m = window.AlpiNavApp.map; return { m: s.motion, f: s.frames, clouds: s.groups.clouds, fog: s.groups.fog, rain: s.groups.rain, lat: m.getCenter().lat, zoom: m.getZoom() }; });
    // die Bewegung über eine Weile messen: Zug in km und Verformung je Sekunde der Uhr
    const measure = async ms => { const a = await S(); await page.waitForTimeout(ms); const b = await S(), dt = b.m.clock - a.m.clock, per = i => (dt > 0 ? (b.m.flow[i] - a.m.flow[i]) / dt : 0); return { a, b, dt, vx: per(0), vy: per(1), evo: per(2) }; };
    let s = await S();
    check('Zug der Wolken aus dem Wind der Bergstationen: 20 kt aus West ergibt 0,15 km/s nach Osten', Math.abs(s.m.wind[0] - 0.15) < 0.002 && Math.abs(s.m.wind[1]) < 0.002, s.m);
    check('Wolken und Nebel brauchen nur wenige Bilder je Sekunde, der Niederschlag mehr', s.clouds && s.clouds.moving === 160 && s.fog && s.fog.moving === 240 && (!s.rain || !s.rain.meshes || s.rain.moving === 90), [s.clouds, s.fog, s.rain]);
    let r = await measure(2500);
    const k = Math.max(0.4, Math.min(2.4, Math.sqrt(40075016.686 * Math.cos(r.b.lat * Math.PI / 180) / (512 * Math.pow(2, r.b.zoom)) / 100)));
    console.log('        Bewegung:', JSON.stringify({ dt: +r.dt.toFixed(2), vx: +r.vx.toFixed(4), vy: +r.vy.toFixed(4), evo: +r.evo.toFixed(4), k: +k.toFixed(3), bilder: r.b.f - r.a.f }));
    check('Die Uhr läuft, solange die Karte offen ist', r.b.m.live && r.b.m.ticking && r.dt > 0.4, [r.dt, r.b.m]);
    check('Die Wolken ziehen nach Osten, bei Zoom 9 mit rund 0,15 km je Sekunde, und verändern langsam ihre Form', Math.abs(r.vx - 0.15 * k) < 0.003 && Math.abs(r.vy) < 0.002 && Math.abs(r.evo - 0.006) < 0.0005 && Math.abs(k - 1.02) < 0.05, [r.vx, r.vy, r.evo, k]);
    // «Bewegung reduzieren» im System
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForTimeout(300);
    const cPause = (await S()).m.clock;
    r = await measure(1500);
    check('«Bewegung reduzieren» im System: die Wolken stehen still', r.b.m.calm && !r.b.m.live && !r.b.m.ticking && r.dt === 0 && r.b.m.flow.join() === r.a.m.flow.join(), r.b.m);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.waitForTimeout(300);
    r = await measure(1500);
    check('Ohne diese Einstellung ziehen sie weiter, ohne Sprung', !r.b.m.calm && r.b.m.live && r.dt > 0.2 && r.b.m.clock - cPause < 2.6, [r.dt, r.b.m.clock - cPause]);
    // drei Minuten ohne Bedienung: die Uhr der Seite vorstellen
    await page.evaluate(() => { window.__realNow = Date.now; Date.now = () => window.__realNow.call(Date) + 240000; });
    await page.waitForTimeout(700);
    s = await S();
    const c0 = s.m.clock, slept = s.m.asleep && !s.m.ticking;
    await page.waitForTimeout(800);
    s = await S();
    check('Drei Minuten ohne Bedienung: die Bewegung hält an und schont den Akku', slept && s.m.asleep && s.m.clock === c0, [slept, s.m]);
    await page.mouse.move(700, 450); await page.mouse.move(730, 470);
    await page.waitForTimeout(700);
    s = await S();
    check('Eine Bewegung der Maus weckt sie wieder, ohne Sprung', !s.m.asleep && s.m.ticking && s.m.clock > c0 && s.m.clock - c0 < 1.2, [c0, s.m]);
    await page.evaluate(() => { Date.now = window.__realNow; });
    // für Bildschirmfotos und Tests
    await page.evaluate(() => window.AlpiMesh3D.animate(false));
    s = await S();
    check('Angehalten für Bildschirmfotos: Uhr und Zug stehen am Anfang', !s.m.live && !s.m.ticking && s.m.clock === 0 && s.m.flow.join() === '0,0,0', s.m);
    await page.evaluate(() => window.AlpiMesh3D.animate(true));
    await page.waitForTimeout(600);
    s = await S();
    check('Und wieder frei: sie ziehen weiter', s.m.live && s.m.ticking && s.m.clock > 0, s.m);
    noErrors(log, 'Bewegte Wolken: keine Fehler in der Konsole, keine Warnung der Grafik');
    await browser.close();
  }

  console.log(fails.length ? '\n' + fails.length + ' Prüfung(en) fehlgeschlagen:\n - ' + fails.join('\n - ') : '\nAlle Prüfungen bestanden.');
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
