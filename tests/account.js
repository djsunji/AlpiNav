/* Konto und Routenspeicher im Browser prüfen: node tests/account.js
 * Firebase ist durch einen Nachbau im Speicher des Tests ersetzt (siehe harness.js): Anmeldedienst, Token-Dienst und Firestore. */
'use strict';
const path = require('path');
const fs = require('fs');
const { open, settle, FIREBASE } = require('./harness');
const OUT = path.join(__dirname, 'out');
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + '.png') });
const MAIL = 'pilotin@example.com', PW = 'Alpenflug-2026';

(async () => {
  const fails = [];
  const check = (name, cond, extra) => { if (!cond) { fails.push(name); console.log('FEHLER  ' + name, extra === undefined ? '' : extra); } else console.log('ok      ' + name); };
  const ignore = t => /Failed to load resource|net::ERR_FAILED|ERR_BLOCKED_BY_CLIENT/.test(t);
  const text = (page, sel) => page.evaluate(s => { const n = document.querySelector(s); return n ? n.textContent : null; }, sel);
  const fb = page => text(page, '#acct-feedback');
  const waitFb = (page, re) => page.waitForFunction(src => new RegExp(src).test(document.getElementById('acct-feedback').textContent), re.source, { timeout: 8000 }).catch(() => {});
  const local = page => page.evaluate(() => window.AlpiAccount.routes.list().map(r => ({ id: r.id, name: r.name, cloud: r.cloud, n: r.wps.length })));
  const reloaded = page => page.waitForFunction(() => window.AlpiNavApp && window.AlpiNavApp.map && window.AlpiNavApp.map.loaded() && document.getElementById('splash').hidden, null, { timeout: 60000 });
  const saveRoute = async (page, name, wps) => {
    await page.evaluate(({ name, wps }) => { window.AlpiNavApp.setTab('plan'); window.AlpiPlan.set({ name, wps }, { fit: false }); }, { name, wps });
    await page.click('#plan-save');
    await page.waitForFunction(n => document.getElementById('plan-feedback').textContent.indexOf('«' + n + '» gespeichert') >= 0, name, { timeout: 8000 }).catch(() => {});
    return text(page, '#plan-feedback');
  };
  const A = [{ name: 'LSZB Bern-Belp', id: 'LSZB', kind: 'airport', lon: 7.4972, lat: 46.9141, elev_m: 510 }, { name: 'LSGS Sion', id: 'LSGS', kind: 'airport', lon: 7.3267, lat: 46.2196, elev_m: 482 }];
  const B = [{ name: 'LSZH Zürich', id: 'LSZH', kind: 'airport', lon: 8.5492, lat: 47.4647, elev_m: 432 }, { name: 'Gotthardpass', kind: 'pass', lon: 8.5676, lat: 46.5592, elev_m: 2106 }, { name: 'LSZA Lugano', id: 'LSZA', kind: 'airport', lon: 8.9106, lat: 46.004, elev_m: 279 }];
  const login = async (page, mail, pw, create) => {
    await page.click('#tab-more'); await page.click('#more-menu [data-go="konto"]').catch(() => {});
    await page.evaluate(() => window.AlpiNavApp.setTab('konto'));
    await page.click(create ? '#acct-form .seg button:nth-child(2)' : '#acct-form .seg button:nth-child(1)');
    await page.fill('#acct-form input[name="email"]', mail);
    await page.fill('#acct-form input[name="password"]', pw);
    if (create) await page.fill('#acct-form input[name="password2"]', pw);
    await page.click('#acct-form button[type="submit"]');
  };

  {
    const { browser, context, page, log } = await open({ mapterhorn: 'aws' });
    const F = log.firebase;
    await settle(page);

    // Ohne Konto: Routen auf dem Gerät
    const fb1 = await saveRoute(page, 'Bern Sion', A);
    check('Ohne Firebase: Route bleibt auf dem Gerät', /gespeichert auf diesem Gerät\.$/.test(fb1), fb1);
    await page.click('#tab-more'); await page.click('#more-menu [data-go="konto"]');
    let card = await text(page, '#acct-card');
    check('Konto-Bereich: Hinweis, dass alles auf dem Gerät liegt', /Routen auf diesem Gerät/.test(card) && /1 Route liegt in diesem Browser/.test(card), card);
    check('Anleitung zum Verbinden mit Firebase', await page.evaluate(() => !!document.querySelector('#acct-setup-fold') && document.querySelectorAll('#acct-setup .steps li').length === 5 && !document.querySelector('#acct-form')));
    await shot(page, '50-konto-ohne');
    // Die Sicherheitsregeln stehen in der Anleitung und lassen sich kopieren
    await page.click('#acct-setup-fold summary');
    const rules = await page.evaluate(() => document.getElementById('acct-rules').textContent);
    check('Anleitung zeigt die Sicherheitsregeln', /^rules_version = '2';\nservice cloud\.firestore \{/.test(rules) && /match \/users\/\{uid\}\/\{document=\*\*\} \{\n\s+allow read, write: if request\.auth != null && request\.auth\.uid == uid;/.test(rules) && /match \/shares\/\{id\} \{\n\s+function valid\(d\) \{/.test(rules) && /allow get: if resource\.data\.until > request\.time;/.test(rules) && !/allow (list|read)/.test(rules.split('match /shares/')[1]) && rules.split('\n').length === 20, rules);
    await page.evaluate(() => { window.__copied = null; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: t => { window.__copied = t; return Promise.resolve(); } } }); });
    await page.click('#acct-rules-copy');
    await page.waitForFunction(() => /Zwischenablage/.test(document.getElementById('acct-feedback').textContent), null, { timeout: 5000 }).catch(() => {});
    check('Regeln lassen sich kopieren', (await page.evaluate(() => window.__copied)) === rules && /Zwischenablage/.test(await text(page, '#acct-feedback')), await text(page, '#acct-feedback'));
    check('Anleitung passt in die Breite des Bedienfelds', await page.evaluate(() => { const f = document.getElementById('acct-setup'), p = document.getElementById('acct-rules'); return f.scrollWidth <= f.clientWidth + 1 && p.getBoundingClientRect().right <= f.getBoundingClientRect().right + 1; }));
    await shot(page, '50b-konto-anleitung');
    await page.click('#acct-setup-fold summary');

    // Verbindung eintragen
    await page.click('#acct-setup-fold summary');
    await page.fill('#acct-setup input[name="apiKey"]', 'zu kurz');
    await page.fill('#acct-setup input[name="projectId"]', FIREBASE.projectId);
    await page.click('#acct-setup button[type="submit"]');
    await waitFb(page, /sehen nicht richtig aus/);
    check('Unbrauchbare Angaben werden abgelehnt', /sehen nicht richtig aus/.test(await fb(page)), await fb(page));
    await page.fill('#acct-setup input[name="apiKey"]', 'nur-fuer-tests-falscher-schluessel-02');
    await page.click('#acct-setup button[type="submit"]');
    await waitFb(page, /API-Schlüssel ist nicht gültig/);
    check('Falscher Schlüssel: verständliche Meldung, nichts gespeichert', /API-Schlüssel ist nicht gültig/.test(await fb(page)) && await page.evaluate(() => localStorage.getItem('alpinav.firebase') === null), await fb(page));
    await page.fill('#acct-setup input[name="apiKey"]', FIREBASE.apiKey);
    await page.click('#acct-setup button[type="submit"]');
    await waitFb(page, /Verbunden/);
    check('Richtige Angaben: verbunden, Anmeldeformular erscheint', /Verbunden/.test(await fb(page)) && await page.evaluate(() => !!document.querySelector('#acct-form') && window.AlpiAccount.mode() === 'firebase'), await fb(page));
    card = await text(page, '#acct-card');
    check('Nicht angemeldet: Hinweis auf die Übernahme der Route', /Nicht angemeldet/.test(card) && /Beim Anmelden wird sie ins Konto übernommen/.test(card), card);

    // Konto erstellen
    await page.click('#acct-form .seg button:nth-child(2)');
    await page.fill('#acct-form input[name="email"]', 'keine-adresse');
    await page.fill('#acct-form input[name="password"]', PW);
    await page.fill('#acct-form input[name="password2"]', PW);
    await page.click('#acct-form button[type="submit"]');
    check('Ungültige E-Mail-Adresse wird vor dem Senden abgefangen', /gültige E-Mail-Adresse/.test(await fb(page)) && F.calls.indexOf('signUp') < 0, await fb(page));
    await page.fill('#acct-form input[name="email"]', MAIL);
    await page.fill('#acct-form input[name="password"]', 'kurz');
    await page.fill('#acct-form input[name="password2"]', 'kurz');
    await page.click('#acct-form button[type="submit"]');
    check('Zu kurzes Passwort wird abgefangen', /mindestens 8 Zeichen/.test(await fb(page)) && F.calls.indexOf('signUp') < 0, await fb(page));
    await page.fill('#acct-form input[name="password"]', PW);
    await page.fill('#acct-form input[name="password2"]', PW + 'x');
    await page.click('#acct-form button[type="submit"]');
    check('Abweichende Wiederholung wird abgefangen', /stimmen nicht überein/.test(await fb(page)) && F.calls.indexOf('signUp') < 0, await fb(page));
    await page.fill('#acct-form input[name="password2"]', PW);
    check('Passwortfelder sind als solche ausgezeichnet', await page.evaluate(() => { const i = document.querySelectorAll('#acct-form input[type="password"]'); return i.length === 2 && i[0].autocomplete === 'new-password' && document.querySelector('#acct-form input[name="email"]').autocomplete === 'username'; }));
    await shot(page, '51-konto-neu');
    await page.click('#acct-form button[type="submit"]');
    await waitFb(page, /Konto erstellt/);
    card = await text(page, '#acct-card');
    console.log('        Karte:', card, '|', await fb(page));
    check('Konto erstellt und angemeldet', /Konto erstellt\. Deine Routen sind abgeglichen\./.test(await fb(page)) && card.indexOf(MAIL) === 0 && /1 Route im Konto/.test(card) && /Zuletzt abgeglichen um \d\d:\d\d Uhr/.test(card), card);
    check('Vorhandene Route ins Konto übernommen', F.routesOf(MAIL).length === 1 && F.routesOf(MAIL)[0].name === 'Bern Sion' && F.routesOf(MAIL)[0].wps.length === 2, F.routesOf(MAIL));
    const sess = await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('alpinav.session')); return { keys: Object.keys(s).sort().join(','), all: JSON.stringify(localStorage) }; });
    check('Auf dem Gerät liegt nur das Erneuerungs-Token, kein Passwort', sess.keys === 'email,project,refreshToken,uid' && sess.all.indexOf(PW) < 0, sess.keys);
    check('Konto in Firestore unter dem eigenen Benutzer', Object.keys(F.docs).length === 1 && Object.keys(F.docs)[0] === F.users[MAIL].uid);
    await shot(page, '52-konto-angemeldet');

    // Speichern, während man angemeldet ist
    const fb2 = await saveRoute(page, 'Zürich Lugano', B);
    check('Angemeldet: Route liegt auch im Konto', /sie liegt auch in deinem Konto\.$/.test(fb2) && F.routesOf(MAIL).length === 2, fb2);
    let rows = await page.evaluate(() => Array.from(document.querySelectorAll('#plan-saved .saved-row')).map(r => r.textContent));
    check('Liste zeigt beide Routen mit dem Vermerk «Konto»', rows.length === 2 && rows.every(r => /Konto/.test(r)) && /Zürich Lugano/.test(rows[0]), rows);
    // Ändern und nochmals speichern: derselbe Eintrag wird ersetzt
    await page.fill('#plan-alt', '9500');
    await page.click('#plan-save');
    await page.waitForFunction(() => /gespeichert/.test(document.getElementById('plan-feedback').textContent), null, { timeout: 5000 });
    await page.waitForTimeout(300);
    const zl = F.routesOf(MAIL).filter(r => r.name === 'Zürich Lugano');
    check('Erneutes Speichern ersetzt den Eintrag', F.routesOf(MAIL).length === 2 && zl.length === 1 && zl[0].alt_ft === 9500, zl);

    // Löschen
    await page.click('#plan-saved .saved-row:nth-child(2) .icon-btn');
    await page.click('#plan-saved .saved-row:nth-child(2) .icon-btn');
    await page.waitForFunction(() => document.querySelectorAll('#plan-saved .saved-row').length === 1, null, { timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(300);
    check('Löschen entfernt die Route auch im Konto', F.routesOf(MAIL).length === 1 && F.routesOf(MAIL)[0].name === 'Zürich Lugano' && (await local(page)).length === 1, F.routesOf(MAIL).map(r => r.name));

    // Änderungen von einem anderen Gerät
    const other = { id: 'vomtablet1', name: 'Vom Tablet', tas: 110, burn: 28, alt_ft: 7500, wind: false, nm: 60, updated: Date.now() + 5000, wps: A };
    F.put(MAIL, other);
    const newer = Object.assign({}, F.routesOf(MAIL).find(r => r.name === 'Zürich Lugano'), { name: 'Zürich Lugano (Tablet)', updated: Date.now() + 9000 });
    F.put(MAIL, newer);
    await page.click('#tab-more'); await page.click('#more-menu [data-go="konto"]');
    await page.click('#acct-sync');
    await waitFb(page, /Abgeglichen/);
    let loc = await local(page);
    console.log('        Nach Abgleich:', JSON.stringify(loc));
    check('Abgleich holt die neue Route und den neueren Stand vom anderen Gerät', loc.length === 2 && loc.some(r => r.name === 'Vom Tablet' && r.cloud) && loc.some(r => r.name === 'Zürich Lugano (Tablet)') && !loc.some(r => r.name === 'Zürich Lugano'), loc);
    F.drop(MAIL, 'vomtablet1');
    await page.click('#acct-sync');
    await page.waitForFunction(() => window.AlpiAccount.routes.list().length === 1, null, { timeout: 5000 }).catch(() => {});
    loc = await local(page);
    check('Auf dem anderen Gerät gelöscht: verschwindet auch hier', loc.length === 1 && loc[0].name === 'Zürich Lugano (Tablet)', loc);

    // Ohne Verbindung speichern, später abgleichen
    F.offline = true;
    const fb3 = await saveRoute(page, 'Offline geplant', A);
    check('Ohne Verbindung: Route bleibt auf dem Gerät, Meldung nennt den Grund', /gespeichert auf diesem Gerät\. Der Abgleich ist fehlgeschlagen: Keine Verbindung/.test(fb3) && F.routesOf(MAIL).length === 1, fb3);
    loc = await local(page);
    check('Offline-Route ohne Vermerk «Konto»', loc.some(r => r.name === 'Offline geplant' && !r.cloud), loc);
    await page.click('#tab-more'); await page.click('#more-menu [data-go="konto"]');
    card = await text(page, '#acct-card');
    check('Karte zählt die noch nicht abgeglichene Route', /2 Routen, davon 1 noch nicht im Konto/.test(card), card);
    await page.click('#acct-sync');
    await waitFb(page, /keine Verbindung/);
    check('Abgleich ohne Verbindung: Hinweis statt Fehlerabbruch', /Kein Abgleich möglich: keine Verbindung/.test(await fb(page)), await fb(page));
    F.offline = false;
    await page.click('#acct-sync');
    await waitFb(page, /Abgeglichen/);
    check('Wieder online: Route nachträglich im Konto', F.routesOf(MAIL).length === 2 && (await local(page)).every(r => r.cloud), F.routesOf(MAIL).map(r => r.name));

    // Neu laden: Sitzung bleibt bestehen
    const callsBefore = F.calls.length;
    await page.reload(); await reloaded(page);
    await page.waitForFunction(() => window.AlpiAccount.user() && window.AlpiAccount.status().kind === 'ok', null, { timeout: 10000 }).catch(() => {});
    await page.evaluate(() => window.AlpiNavApp.setTab('konto'));
    card = await text(page, '#acct-card');
    check('Nach dem Neuladen noch angemeldet (Token erneuert, ohne Passwort)', card.indexOf(MAIL) === 0 && F.calls.slice(callsBefore).indexOf('token') >= 0 && F.calls.slice(callsBefore).indexOf('signInWithPassword') < 0, { card, calls: F.calls.slice(callsBefore) });

    // Abmelden
    await saveRoute(page, 'Nur hier', A);
    F.offline = true;
    await saveRoute(page, 'Nicht hochgeladen', B);
    F.offline = false;
    await page.evaluate(() => window.AlpiNavApp.setTab('konto'));
    await page.click('#acct-out');
    const out = await fb(page);
    loc = await local(page);
    console.log('        Abgemeldet:', out, JSON.stringify(loc));
    check('Abmelden: Routen aus dem Konto verlassen das Gerät, die nicht abgeglichene bleibt', /Abgemeldet/.test(out) && /1 Route, die noch nicht im Konto lag, bleibt auf dem Gerät/.test(out) && loc.length === 1 && loc[0].name === 'Nicht hochgeladen', { out, loc });
    check('Sitzung vom Gerät entfernt', await page.evaluate(() => localStorage.getItem('alpinav.session') === null && !window.AlpiAccount.user() && !!document.querySelector('#acct-form')));
    check('Im Konto bleiben die Routen erhalten', F.routesOf(MAIL).length === 3, F.routesOf(MAIL).map(r => r.name));

    // Anmelden mit falschem und richtigem Passwort
    await login(page, MAIL, 'falsches-passwort', false);
    await waitFb(page, /stimmen nicht/);
    check('Falsches Passwort: neutrale Meldung', await fb(page) === 'E-Mail-Adresse oder Passwort stimmen nicht.', await fb(page));
    check('Formular nach dem Fehler wieder bedienbar', await page.evaluate(() => !document.querySelector('#acct-form button[type="submit"]').disabled));
    await login(page, MAIL, PW, false);
    await waitFb(page, /Angemeldet/);
    loc = await local(page);
    check('Anmelden holt die Routen zurück und lädt die liegengebliebene hoch', /Angemeldet\. Deine Routen sind abgeglichen\./.test(await fb(page)) && loc.length === 4 && loc.every(r => r.cloud) && F.routesOf(MAIL).length === 4, { fb: await fb(page), loc });

    // Passwort zurücksetzen
    await page.click('#acct-out');
    await page.fill('#acct-form input[name="email"]', MAIL);
    await page.click('#acct-reset');
    await waitFb(page, /E-Mail mit einem Link/);
    check('Passwort vergessen: Firebase verschickt den Link, Sprache Deutsch', /Falls es zu dieser Adresse ein Konto gibt/.test(await fb(page)) && F.mails.length === 1 && F.mails[0].email === MAIL && F.mails[0].type === 'PASSWORD_RESET' && F.mails[0].locale === 'de', F.mails);

    // Sitzung läuft ab (zum Beispiel nach einem Passwortwechsel auf einem anderen Gerät)
    await login(page, MAIL, PW, false);
    await waitFb(page, /Angemeldet/);
    Object.keys(F.refresh).forEach(k => delete F.refresh[k]);
    await page.reload(); await reloaded(page);
    await page.waitForFunction(() => !window.AlpiAccount.user(), null, { timeout: 10000 }).catch(() => {});
    await page.evaluate(() => window.AlpiNavApp.setTab('konto'));
    card = await text(page, '#acct-card');
    loc = await local(page);
    check('Abgelaufene Sitzung: abgemeldet mit Hinweis, Routen bleiben auf dem Gerät', /Die Anmeldung ist abgelaufen/.test(card) && loc.length === 4 && await page.evaluate(() => !!document.querySelector('#acct-form') && localStorage.getItem('alpinav.session') === null), { card, n: loc.length });

    // Ein anderes Konto meldet sich auf demselben Gerät an: fremde Routen wandern nicht mit
    await login(page, 'zweiter@example.com', 'Zweites-Konto-9', true);
    await waitFb(page, /Konto erstellt/);
    loc = await local(page);
    check('Anderes Konto: Routen des ersten Kontos werden nicht übernommen', loc.length === 0 && F.routesOf('zweiter@example.com').length === 0 && F.routesOf(MAIL).length === 4, { loc, zweiter: F.routesOf('zweiter@example.com').length });
    await page.click('#acct-out');

    // Konto löschen
    await login(page, MAIL, PW, false);
    await waitFb(page, /Angemeldet/);
    await page.click('#acct-box details.fold summary');
    await page.fill('#acct-delete input[name="password"]', 'falsch-falsch');
    await page.click('#acct-delete button[type="submit"]');
    await waitFb(page, /stimmen nicht/);
    check('Konto löschen verlangt das richtige Passwort', /stimmen nicht/.test(await fb(page)) && !!F.users[MAIL] && F.routesOf(MAIL).length === 4, await fb(page));
    await shot(page, '53-konto-loeschen');
    await page.fill('#acct-delete input[name="password"]', PW);
    await page.click('#acct-delete button[type="submit"]');
    await waitFb(page, /sind gelöscht/);
    loc = await local(page);
    check('Konto und Routen im Konto gelöscht, Kopien bleiben auf dem Gerät', /Das Konto und die darin gespeicherten Routen sind gelöscht/.test(await fb(page)) && !F.users[MAIL] && Object.keys(F.docs).every(u => Object.keys(F.docs[u]).length === 0) && loc.length === 4 && loc.every(r => !r.cloud), { fb: await fb(page), users: Object.keys(F.users), loc });

    // Sicherung
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }), page.click('#acct-backup')]);
    const backup = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
    check('Sicherung als Datei mit allen Routen', /^alpinav-routen-\d{4}-\d\d-\d\d\.json$/.test(dl.suggestedFilename()) && backup.app === 'AlpiNav' && backup.routes.length === 4 && backup.routes.every(r => r.cloud === undefined), dl.suggestedFilename());
    await page.evaluate(() => { window.AlpiAccount.routes.list().forEach(r => window.AlpiAccount.routes.remove(r.id)); });
    await page.waitForFunction(() => window.AlpiAccount.routes.list().length === 0, null, { timeout: 3000 });
    const tmp = path.join(OUT, 'sicherung-test.json'); fs.writeFileSync(tmp, JSON.stringify(backup));
    await page.setInputFiles('#acct-restore', tmp);
    await waitFb(page, /neu/);
    check('Sicherung wieder eingelesen', /4 Routen neu, 0 aktualisiert/.test(await fb(page)) && (await local(page)).length === 4, await fb(page));
    const junk = path.join(OUT, 'sicherung-kaputt.json'); fs.writeFileSync(junk, '{"etwas":"anderes"}');
    await page.setInputFiles('#acct-restore', junk);
    await waitFb(page, /keine Routen/);
    check('Fremde Datei wird abgelehnt', /enthält keine Routen von AlpiNav/.test(await fb(page)) && (await local(page)).length === 4, await fb(page));

    // Verbindung entfernen
    await page.click('#acct-disconnect');
    check('Verbindung zum Projekt lässt sich entfernen', await page.evaluate(() => localStorage.getItem('alpinav.firebase') === null && window.AlpiAccount.mode() === 'local' && !!document.querySelector('#acct-setup-fold')) && (await local(page)).length === 4);

    const errs = log.errors.filter(e => !ignore(e));
    check('Keine Fehler in der Konsole', errs.length === 0, errs.slice(0, 6));
    await context.close(); await browser.close();
  }

  // Firebase-Projekt ohne Datenbank oder mit falschen Regeln: klare Meldung, Anmeldung bleibt bestehen
  for (const mode of ['missing', 'denied']) {
    const { browser, page, log } = await open({ mapterhorn: 'aws', firestore: mode });
    await page.evaluate(cfg => { localStorage.setItem('alpinav.firebase', JSON.stringify(cfg)); }, FIREBASE);
    await page.reload(); await reloaded(page);
    await saveRoute(page, 'Bern Sion', A);
    await login(page, MAIL, PW, true);
    await waitFb(page, /Konto erstellt/);
    const msg = await fb(page), card = await text(page, '#acct-card');
    console.log('        ' + mode + ':', msg);
    check(mode === 'missing' ? 'Fehlende Datenbank wird beim Namen genannt' : 'Verweigernde Regeln werden beim Namen genannt',
      (mode === 'missing' ? /fehlt die Firestore-Datenbank/ : /Sicherheitsregeln der Datenbank verweigern den Zugriff/).test(msg) && card.indexOf(MAIL) === 0 && /noch nicht im Konto/.test(card), { msg, card });
    check(mode + ': Route bleibt auf dem Gerät', (await local(page)).length === 1);
    await shot(page, mode === 'missing' ? '54-konto-ohne-datenbank' : '55-konto-regeln');
    const errs = log.errors.filter(e => !ignore(e));
    check(mode + ': keine Fehler in der Konsole', errs.length === 0, errs.slice(0, 6));
    await browser.close();
  }

  // Schmaler Bildschirm, dunkel
  {
    const { browser, page } = await open({ mapterhorn: 'aws', viewport: { width: 390, height: 780 }, dark: true });
    await page.evaluate(cfg => { localStorage.setItem('alpinav.firebase', JSON.stringify(cfg)); }, FIREBASE);
    await page.reload(); await reloaded(page);
    // Am Handy stehen Karte, Konto und Info hinter «Mehr»
    const railShows = await page.evaluate(() => ['konto', 'gafor'].map(t => getComputedStyle(document.getElementById('tabbtn-' + t)).display !== 'none'));
    check('Schmal: «Konto» steht nicht in der Leiste, sondern hinter «Mehr»', railShows[0] === false && railShows[1] === true && await page.isVisible('#tab-more'), JSON.stringify(railShows));
    await page.click('#tab-more');
    await page.click('#more-menu [data-go="konto"]');
    await page.waitForTimeout(400);
    check('Schmal: «Mehr» öffnet das Konto und klappt wieder zu', await page.evaluate(() => window.AlpiNavApp.settings.tab === 'konto' && document.getElementById('more-menu').hidden && !document.getElementById('panel').classList.contains('closed')));
    const over = await page.evaluate(() => { const b = document.getElementById('tab-konto'); return { sw: b.scrollWidth, cw: b.clientWidth, form: !!document.querySelector('#acct-form') }; });
    check('Schmal: Anmeldeformular ohne Querrollen', over.form && over.sw <= over.cw + 1, over);
    await shot(page, '56-konto-schmal-dunkel');
    await browser.close();
  }

  console.log(fails.length ? '\n' + fails.length + ' Prüfung(en) fehlgeschlagen:\n - ' + fails.join('\n - ') : '\nAlle Prüfungen bestanden.');
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
