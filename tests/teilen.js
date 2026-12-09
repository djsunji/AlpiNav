/* Live-Standort teilen und ansehen: node tests/teilen.js
 * Zwei Seiten im selben Browser, jede in einem eigenen Kontext: eine Person teilt ihren Standort (angemeldet, Standort freigegeben), eine
 * zweite öffnet den Link (ohne Konto, ohne Standort). Firebase ist nachgebaut (harness.js, mockFirebase): Anmeldung, Token und Firestore
 * mit den Regeln für shares/{id} aus account.js. Der Takt ist mit AlpiShare.tune() verkürzt, die Uhr mit skew verschoben. */
'use strict';
const path = require('path');
const { open, settle, FIREBASE } = require('./harness');
const OUT = path.join(__dirname, 'out');
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + '.png') });
const MAIL = 'wanderin@example.com', PW = 'Bergweg-2026', NAME = 'Mia';
const P1 = { latitude: 46.95, longitude: 7.45, accuracy: 8 }, P2 = { latitude: 46.953, longitude: 7.456, accuracy: 12 };
const FAST = { minGap: 400, moveGap: 700, beat: 4000, tick: 250 };

(async () => {
  const fails = [];
  const check = (name, cond, extra) => { if (!cond) { fails.push(name); console.log('FEHLER  ' + name, extra === undefined ? '' : extra); } else console.log('ok      ' + name); };
  const ignore = t => /Failed to load resource|net::ERR_FAILED|ERR_BLOCKED_BY_CLIENT/.test(t);
  const text = (page, sel) => page.evaluate(s => { const n = document.querySelector(s); return n ? n.textContent : null; }, sel);
  const st = page => page.evaluate(() => window.AlpiShare.state());
  const until = (page, fn, arg, ms) => page.waitForFunction(fn, arg, { timeout: ms || 10000 }).then(() => true, () => false);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const waitNode = async (fn, ms = 10000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await sleep(100); } return !!fn(); };
  const near = (a, b, tol) => !!a && !!b && Math.abs(a[0] - b[0]) < tol && Math.abs(a[1] - b[1]) < tol;
  const clock = ms => new Intl.DateTimeFormat('de-CH', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Europe/Zurich' }).format(new Date(ms));
  const msg = page => text(page, '#share-msg');
  const login = async (page, mail, pw, create) => {
    await page.evaluate(() => window.AlpiNavApp.setTab('konto'));
    await page.click(create ? '#acct-form .seg button:nth-child(2)' : '#acct-form .seg button:nth-child(1)');
    await page.fill('#acct-form input[name="email"]', mail);
    await page.fill('#acct-form input[name="password"]', pw);
    if (create) await page.fill('#acct-form input[name="password2"]', pw);
    await page.click('#acct-form button[type="submit"]');
    await until(page, () => !!window.AlpiAccount.user(), null, 8000);
    await page.evaluate(() => window.AlpiNavApp.setTab('wandern'));
  };
  const begin = async (page, dur) => {
    await page.selectOption('#share-dur', String(dur));
    await page.click('#share-start');
    return until(page, () => window.AlpiShare.state().sharing, null, 8000);
  };

  // ---------- wer teilt: Firebase-Projekt verbunden, noch nicht angemeldet ----------
  const A = await open({ mapterhorn: 'aws', geo: P1, store: { mode: { mode: 'fuss', ask: false }, firebase: { apiKey: FIREBASE.apiKey, projectId: FIREBASE.projectId } } });
  const F = A.log.firebase;
  await settle(A.page);
  await A.page.evaluate(() => window.AlpiNavApp.setTab('wandern'));          // ein Klick auf den Knopf des offenen Reiters schlösse das Bedienfeld
  check('Wandern: Abschnitt «Live-Standort teilen»', await A.page.evaluate(() => {
    const d = document.querySelector('details[data-sec="w-live"]');
    return !!d && d.open && /Live-Standort teilen/.test(d.querySelector('summary').textContent) && !!d.querySelector('#share-box #share-form');
  }));
  const dur = await A.page.evaluate(() => Array.from(document.querySelectorAll('#share-dur option')).map(o => [+o.value, o.textContent]));
  check('Dauer wählbar von 15 Minuten bis 12 Stunden, vorgewählt 4 Stunden', dur.length === 9 && dur[0][0] === 15 && dur[0][1] === '15 Minuten' && dur[8][0] === 720 && dur[8][1] === '12 Stunden'
    && dur.every(d => d[0] <= 720) && (await A.page.inputValue('#share-dur')) === '240', dur);
  const priv = await text(A.page, '#share-privacy');
  check('Hinweis zum Datenschutz: wer den Link hat, was gespeichert wird, Ende nach höchstens 12 Stunden, kein Notruf',
    /^Datenschutz/.test(priv) && /Wer den Link hat, sieht deinen genauen Standort/.test(priv) && /nur die letzte Position/.test(priv) && /Keine Spur/.test(priv)
    && /höchstens nach 12 Stunden/.test(priv) && /Rega 1414 oder 112/.test(priv), priv);
  check('Nicht angemeldet: Hinweis aufs Konto, Teilen gesperrt', await A.page.evaluate(() => !document.getElementById('share-need').hidden
    && /angemeldet/.test(document.getElementById('share-need').textContent) && document.getElementById('share-start').disabled));
  await A.page.click('#share-privacy [data-disc="live"]');
  check('Knopf «Hinweise» öffnet den Disclaimer beim Live-Standort', await until(A.page, () => document.getElementById('disc').open && document.getElementById('disc-live').classList.contains('hit')
    && /Rega \(1414\)/.test(document.getElementById('disc-live').textContent), null, 4000));
  await A.page.evaluate(() => window.AlpiNavApp.closeDisc());

  // ---------- anmelden, zustimmen, teilen ----------
  await login(A.page, MAIL, PW, true);
  const uid = F.users[MAIL].uid;
  check('Angemeldet: Hinweis weg, Teilen erst nach der Zustimmung', await A.page.evaluate(() => document.getElementById('share-need').hidden && document.getElementById('share-start').disabled
    && /Datenschutz/.test(document.getElementById('share-start').title)));
  await A.page.check('#share-ok');
  check('Nach der Zustimmung lässt sich teilen', await A.page.evaluate(() => !document.getElementById('share-start').disabled));
  await A.page.fill('#share-name', '  ' + NAME + '  ');
  await A.page.evaluate(o => window.AlpiShare.tune(o), FAST);
  const t0 = Date.now();
  check('Freigabe läuft', await begin(A.page, 60));
  let s = await st(A.page);
  let doc = F.share(s.id);
  check('Eintrag in der Datenbank: Kennung mit 128 Bit, eigene Person, Name, Ende nach 60 Minuten', /^[A-Za-z0-9_-]{22}$/.test(s.id) && !!doc && doc.owner === uid && doc.name === NAME
    && Math.abs(doc.until - (t0 + 3600000)) < 15000 && doc.until === s.until && Object.keys(F.shares).length === 1, doc);
  check('Position kommt an (6 Stellen, Genauigkeit)', await waitNode(() => { const d = F.share(s.id); return d && Math.abs(d.lat - P1.latitude) < 1e-6 && Math.abs(d.lon - P1.longitude) < 1e-6 && d.acc === 8; }, 15000), F.share(s.id));
  const POS = ['lat', 'lon', 'acc', 'alt', 'at', 'seen'], writes = () => F.shareLog.filter(x => /^(POST|PATCH|DELETE)$/.test(x.method));
  check('Geschrieben wird nur angemeldet, nachgeführt nur Position und Lebenszeichen', writes().length >= 1 && writes().every(x => x.auth)
    && writes().filter(x => x.method === 'PATCH').every(x => x.mask.length && x.mask.every(k => POS.indexOf(k) >= 0)), writes());
  const link = 'https://djsunji.github.io/AlpiNav/#live=' + FIREBASE.projectId + '/' + s.id + '/' + FIREBASE.apiKey;
  s = await st(A.page);
  check('Link zeigt auf die Online-Fassung mit Projekt, Kennung und Schlüssel', s.link === link && (await A.page.inputValue('#share-link')) === link, s.link);
  check('Anzeige: live bis, Zeile oben im Abschnitt', /^Live bis \d\d:\d\d Uhr, noch (59|60) min$|^Live bis \d\d:\d\d Uhr, noch 1 h$/.test((await text(A.page, '#share-state')).trim())
    && (await text(A.page, '#w-live-x')) === 'live bis ' + clock(s.until) && await A.page.evaluate(() => document.getElementById('share-form').hidden), [await text(A.page, '#share-state'), await text(A.page, '#w-live-x')]);
  check('Zuletzt gesendet mit Genauigkeit', await until(A.page, () => /^Zuletzt gesendet um \d\d:\d\d:\d\d Uhr, auf rund 8 m genau\.$/.test(document.getElementById('share-sub').textContent), null, 6000), await text(A.page, '#share-sub'));
  await A.page.evaluate(() => { window.__copied = null; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: t => { window.__copied = t; return Promise.resolve(); } } }); });
  await A.page.click('#share-copy');
  check('Link kopieren', await until(A.page, l => window.__copied === l && /Zwischenablage/.test(document.getElementById('share-msg').textContent), link, 4000));
  check('«Link senden» nur, wo der Browser teilen kann', await A.page.evaluate(() => document.getElementById('share-send').hidden === !navigator.share));
  await shot(A.page, '95-teilen-laeuft');

  // ---------- wer den Link öffnet: ohne Konto, ohne Standort, frischer Browser ----------
  const hash = '#live=' + FIREBASE.projectId + '/' + s.id + '/' + FIREBASE.apiKey;
  const B = await open({ browser: A.browser, mapterhorn: 'aws', firebaseState: F, hash, store: { mode: null }, ready: 'app', viewport: { width: 1100, height: 720 } });
  check('Link öffnet die Karte zu Fuss, ohne Startseite, der Link verschwindet aus der Adresszeile', await B.page.evaluate(() => document.documentElement.getAttribute('data-mode') === 'fuss'
    && !document.documentElement.hasAttribute('data-start') && !/live=/.test(location.hash) && !!sessionStorage.getItem('alpinav.live')));
  check('Position erscheint auf der Karte', await until(B.page, p => { const v = window.AlpiShare.state().view; return v.state === 'live' && v.marker && Math.abs(v.marker[0] - p.longitude) < 1e-5 && Math.abs(v.marker[1] - p.latitude) < 1e-5; }, P1, 15000),
    (await st(B.page)).view);
  check('Leiste oben: Name, Genauigkeit, Ende', (await text(B.page, '#lv-title')) === 'Live-Standort von ' + NAME
    && /^aktualisiert vor \d+ (s|min) · ±8 m · bis \d\d:\d\d Uhr$/.test(await text(B.page, '#lv-line')) && (await text(B.page, '#lv-line')).endsWith('bis ' + clock(s.until) + ' Uhr')
    && await B.page.evaluate(() => !!document.querySelector('#live-view .lv-dot.on') && document.querySelector('.lv-marker .lv-name').textContent === 'Mia'), await text(B.page, '#lv-line'));
  check('Kreis der Genauigkeit und Spur als Ebenen', await B.page.evaluate(() => { const m = window.AlpiNavApp.map; return !!m.getLayer('live-acc') && !!m.getLayer('live-trail') && !!m.getSource('live-share'); }));
  check('Karte fliegt hin (nah und schräg)', await until(B.page, p => { const m = window.AlpiNavApp.map, c = m.getCenter(); return !m.isMoving() && Math.abs(c.lng - p.longitude) < 0.004 && Math.abs(c.lat - p.latitude) < 0.004 && m.getZoom() >= 13.4 && m.getPitch() >= 44; }, P1, 20000),
    await B.page.evaluate(() => { const m = window.AlpiNavApp.map; return [m.getCenter(), m.getZoom(), m.getPitch()]; }));
  check('Leiste steht frei: nicht über den Knöpfen der Karte, ganz im Fenster', await B.page.evaluate(() => {
    const a = document.getElementById('live-view').getBoundingClientRect(), b = document.querySelector('.maplibregl-ctrl-top-right').getBoundingClientRect();
    const hit = a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    return !hit && a.left >= 0 && a.right <= innerWidth && a.height < 70;
  }));
  check('Ohne Konto: Hinweis, dass Teilen ein Firebase-Projekt braucht', await B.page.evaluate(() => /eigenem Firebase-Projekt/.test(document.getElementById('share-need').textContent)
    && !document.getElementById('share-need').hidden && document.getElementById('share-start').disabled && !window.AlpiShare.state().sharing));
  await settle(B.page, 30000);
  await shot(B.page, '96-live-ansehen');

  // ---------- unterwegs: neue Position, Lebenszeichen, alte Position ----------
  await B.page.evaluate(() => window.AlpiShare.tune({ poll: 600 }));
  await A.context.setGeolocation(P2);
  check('Neue Position geht hinaus, mit allen Feldern im Feldfilter', await waitNode(() => { const d = F.share(s.id); return d && Math.abs(d.lat - P2.latitude) < 1e-6 && d.acc === 12; }, 15000)
    && F.shareLog.some(x => x.method === 'PATCH' && POS.every(k => x.mask.indexOf(k) >= 0)), F.share(s.id));
  check('Wer zusieht, sieht sie, mit Spur', await until(B.page, p => { const v = window.AlpiShare.state().view; return v.marker && Math.abs(v.marker[0] - p.longitude) < 1e-5 && Math.abs(v.marker[1] - p.latitude) < 1e-5 && v.trail >= 2; }, P2, 20000),
    (await st(B.page)).view);
  check('Karte folgt', await until(B.page, p => { const c = window.AlpiNavApp.map.getCenter(); return Math.abs(c.lng - p.longitude) < 0.002 && Math.abs(c.lat - p.latitude) < 0.002; }, P2, 15000));
  await B.page.click('#lv-follow');
  check('«Folgen» lässt sich ausschalten', (await B.page.getAttribute('#lv-follow', 'aria-pressed')) === 'false' && !(await st(B.page)).view.follow);
  await B.page.click('#lv-follow');
  check('… und wieder ein', (await B.page.getAttribute('#lv-follow', 'aria-pressed')) === 'true');
  const at0 = F.share(s.id).at;
  // ohne Bewegung geht nur ein Lebenszeichen hinaus (seen), die Position bleibt; meldet das Gerät dieselbe Stelle neu, darf auch at nachrücken
  check('Lebenszeichen ohne Bewegung', await waitNode(() => { const d = F.share(s.id); return d && d.seen - at0 > 3000 && Math.abs(d.lat - P2.latitude) < 1e-6; }, 9000), F.share(s.id));
  console.log('        (Lebenszeichen: at ' + (F.share(s.id).at === at0 ? 'gleich' : 'nachgerückt') + ')');
  await B.page.evaluate(() => window.AlpiShare.tune({ skew: 200000 }));
  check('Kommt lange nichts, wird die Position als alt gezeigt', await until(B.page, () => !!document.querySelector('.lv-marker.old') && !!document.querySelector('#live-view .lv-dot.stale')
    && /^letzte Meldung vor \d+ min/.test(document.getElementById('lv-line').textContent), null, 8000), await text(B.page, '#lv-line'));
  await B.page.evaluate(() => window.AlpiShare.tune({ skew: 0 }));
  check('… und wieder frisch, sobald etwas kommt', await until(B.page, () => !document.querySelector('.lv-marker.old') && !!document.querySelector('#live-view .lv-dot.on'), null, 8000));
  // steht das Gerät still, meldet es keine neue Position, nur Lebenszeichen: dann sagt die Leiste, seit wann die Person am selben Ort ist
  F.shares[s.id].fields.at = { timestampValue: new Date(Date.now() - 10.5 * 60000).toISOString() };
  check('Lange am selben Ort: Hinweis in der Leiste', await until(B.page, () => /^aktualisiert vor \d+ s · seit 1[01] min am selben Ort · ±12 m/.test(document.getElementById('lv-line').textContent), null, 20000),
    [await text(B.page, '#lv-line'), F.share(s.id)]);

  // ---------- beenden ----------
  await A.page.click('#share-stop');
  check('Beenden löscht den Eintrag', await until(A.page, () => !window.AlpiShare.state().sharing, null, 8000) && !F.share(s.id) && /beendet und gelöscht/.test(await msg(A.page))
    && (await text(A.page, '#w-live-x')) === '' && await A.page.evaluate(() => !document.getElementById('share-form').hidden && document.getElementById('share-active').hidden), await msg(A.page));
  check('Wer zusieht, erfährt das Ende', await until(B.page, () => window.AlpiShare.state().view.state === 'ended', null, 8000)
    && (await text(B.page, '#lv-line')) === 'Die Freigabe ist beendet oder abgelaufen.' && await B.page.evaluate(() => !window.AlpiShare.state().view.marker && !document.querySelector('.lv-marker')
      && !!document.querySelector('#live-view .lv-dot.bad') && document.getElementById('lv-follow').hidden && !sessionStorage.getItem('alpinav.live')), await text(B.page, '#lv-line'));
  await shot(B.page, '97-live-beendet');
  await B.page.click('#lv-close');
  check('Leiste schliessen', await B.page.evaluate(() => document.getElementById('live-view').hidden && !window.AlpiShare.state().viewing));
  check('Ohne Fehler in der Konsole (wer zusieht)', B.log.errors.filter(t => !ignore(t)).length === 0, B.log.errors.filter(t => !ignore(t)));
  await B.context.close();

  // ---------- neu laden: die Freigabe läuft weiter, und sie läuft ab ----------
  check('Zweite Freigabe (15 Minuten)', await begin(A.page, 15));
  const id2 = (await st(A.page)).id;
  check('Ende nach 15 Minuten', Math.abs(F.share(id2).until - Date.now() - 900000) < 15000);
  await A.page.reload();
  // bereit ist die Seite, wenn share.js seine Bedienung gebaut hat (das geschieht, sobald die Karte steht)
  await A.page.waitForFunction(() => !!document.querySelector('#share-box #share-form') && document.getElementById('splash').hidden, null, { timeout: 120000 });
  await A.page.evaluate(o => window.AlpiShare.tune(o), FAST);
  check('Nach dem Neuladen läuft dieselbe Freigabe weiter', await until(A.page, id => { const x = window.AlpiShare.state(); return x.sharing && x.id === id && x.status === 'ok'; }, id2, 20000), await st(A.page));
  await A.page.evaluate(() => { window.AlpiNavApp.setPanel(true); window.AlpiNavApp.setTab('wandern'); });
  await A.page.evaluate(() => window.AlpiShare.tune({ skew: 15 * 60000 + 5000 }));
  check('Nach Ablauf endet die Freigabe von selbst und der Eintrag ist weg', await until(A.page, () => !window.AlpiShare.state().sharing, null, 8000) && !F.share(id2) && /abgelaufen/.test(await msg(A.page)), await msg(A.page));
  await A.page.evaluate(() => window.AlpiShare.tune({ skew: 0 }));

  // ---------- alte Regeln im Firebase-Projekt ----------
  F.shareRules = 'alt';
  await A.page.click('#share-start');
  check('Alte Regeln: verständliche Meldung, nichts läuft', await until(A.page, () => /Regeln aus der Anleitung/.test(document.getElementById('share-msg').textContent), null, 8000)
    && !(await st(A.page)).sharing && Object.keys(F.shares).length === 0, await msg(A.page));
  F.shareRules = 'neu';

  // ---------- kein Netz ----------
  check('Dritte Freigabe', await begin(A.page, 30));
  const id3 = (await st(A.page)).id;
  F.offline = true;
  await A.context.setGeolocation(P1);
  check('Ohne Netz: Hinweis, die App versucht es weiter', await until(A.page, () => /Keine Verbindung/.test(document.getElementById('share-sub').textContent) && document.getElementById('share-sub').classList.contains('bad'), null, 10000),
    await text(A.page, '#share-sub'));
  F.offline = false;
  check('Mit Netz geht die Position wieder hinaus', await waitNode(() => { const d = F.share(id3); return d && Math.abs(d.lat - P1.latitude) < 1e-6; }, 10000)
    && await until(A.page, () => /^Zuletzt gesendet/.test(document.getElementById('share-sub').textContent), null, 6000), await text(A.page, '#share-sub'));
  F.offline = true;
  await A.page.click('#share-stop');
  check('Beenden ohne Netz: beendet, gelöscht wird später', await until(A.page, () => !window.AlpiShare.state().sharing, null, 15000) && /erst mit Verbindung/.test(await msg(A.page)) && !!F.share(id3)
    && await A.page.evaluate(id => JSON.parse(localStorage.getItem('alpinav.share-del') || '[]').some(x => x.id === id), id3), await msg(A.page));
  F.offline = false;
  await A.page.evaluate(() => window.dispatchEvent(new Event('online')));
  check('… und sobald das Netz zurück ist, ist der Eintrag weg', await waitNode(() => !F.share(id3), 8000) && await until(A.page, () => localStorage.getItem('alpinav.share-del') === null, null, 4000));

  // ---------- abmelden, während geteilt wird ----------
  check('Vierte Freigabe', await begin(A.page, 15));
  const id4 = (await st(A.page)).id;
  await A.page.evaluate(() => window.AlpiNavApp.setTab('konto'));
  await A.page.click('#acct-out');
  await A.page.evaluate(() => window.AlpiNavApp.setTab('wandern'));
  check('Abmelden beendet die Freigabe auf dem Gerät', await until(A.page, () => !window.AlpiShare.state().sharing, null, 4000) && /Abgemeldet/.test(await msg(A.page)) && !!F.share(id4), await msg(A.page));
  await login(A.page, MAIL, PW, false);
  check('Nach dem Anmelden löscht die App den Eintrag', await waitNode(() => !F.share(id4), 8000) && await until(A.page, () => localStorage.getItem('alpinav.share-del') === null, null, 4000));
  check('Am Ende keine Freigabe mehr in der Datenbank', Object.keys(F.shares).length === 0, Object.keys(F.shares));

  // ---------- auf dem Handy: Leiste unter der Kopfzeile, neben den Knöpfen ----------
  check('Freigabe fürs Handy', await begin(A.page, 60));
  const id5 = (await st(A.page)).id;
  const C = await open({ browser: A.browser, mapterhorn: 'aws', firebaseState: F, store: { mode: null }, viewport: { width: 390, height: 844 }, touch: true, mobile: true, dpr: 2, ready: 'app',
    hash: '#live=' + FIREBASE.projectId + '/' + id5 + '/' + FIREBASE.apiKey });
  check('Handy: Position erscheint', await until(C.page, () => window.AlpiShare.state().view.state === 'live' && !!window.AlpiShare.state().view.marker, null, 15000));
  check('Handy: Leiste frei von den Knöpfen und im Fenster', await C.page.evaluate(() => {
    const a = document.getElementById('live-view').getBoundingClientRect(), b = document.querySelector('.maplibregl-ctrl-top-right').getBoundingClientRect();
    const hit = a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    return !hit && a.left >= 0 && a.right <= innerWidth && a.height < 80;
  }), await C.page.evaluate(() => [document.getElementById('live-view').getBoundingClientRect().toJSON(), document.querySelector('.maplibregl-ctrl-top-right').getBoundingClientRect().toJSON()]));
  await until(C.page, () => !window.AlpiNavApp.map.isMoving(), null, 20000);
  await settle(C.page, 30000);
  await shot(C.page, '98-live-handy');
  check('Ohne Fehler in der Konsole (Handy)', C.log.errors.filter(t => !ignore(t)).length === 0, C.log.errors.filter(t => !ignore(t)));
  await C.context.close();
  await A.page.evaluate(() => window.AlpiShare.stop());
  await waitNode(() => !F.share(id5), 8000);
  check('Ohne Fehler in der Konsole (wer teilt)', A.log.errors.filter(t => !ignore(t)).length === 0, A.log.errors.filter(t => !ignore(t)));

  await A.browser.close();
  console.log(fails.length ? '\n' + fails.length + ' FEHLER' : '\nalles ok');
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
