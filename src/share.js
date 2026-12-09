/* AlpiNav – Live-Standort teilen (window.AlpiShare).
 *
 * Wer teilt, schickt seine Position laufend in die Firebase-Datenbank des eigenen Kontos (Firestore, Eintrag shares/{Kennung}).
 * Wer den Link mit der Kennung öffnet, sieht sie auf der Karte, ohne Konto. Die Kennung ist eine Zufallszahl mit 128 Bit: ohne den
 * Link findet niemand die Freigabe, und die Regeln der Datenbank lassen nur das Lesen einzelner Einträge zu, kein Auflisten.
 * Die Freigabe endet nach der gewählten Dauer, höchstens nach 12 Stunden: danach gibt die Datenbank nichts mehr heraus, und die App
 * löscht den Eintrag. Gespeichert ist immer nur die letzte Position, keine Spur.
 *
 * Der Link: https://djsunji.github.io/AlpiNav/#live=<Projekt>/<Kennung>/<Schlüssel>. Projekt und Schlüssel (öffentliche Kennungen
 * des Firebase-Projekts, siehe config.js) stehen darin, weil diese Einstellungen oft nur auf dem Gerät der teilenden Person liegen.
 * Beim Öffnen nimmt die App den Link aus der Adresszeile (die Karte schreibt dort ihre Lage hinein) und merkt ihn sich für diesen Tab.
 * In der Artefakt-Fassung gibt es das alles nicht: dort sind fremde Dienste gesperrt. */
(function () {
  'use strict';
  var L = window.AlpiLib, $ = L.$, el = L.el, clear = L.clear, store = L.store;
  var ARTIFACT = window.ALPINAV_MODE === 'artifact';
  var FS = 'https://firestore.googleapis.com/v1/projects/';
  var ONLINE = 'https://djsunji.github.io/AlpiNav/';
  var MAX_MIN = 720;
  var DURATIONS = [[15, '15 Minuten'], [30, '30 Minuten'], [60, '1 Stunde'], [120, '2 Stunden'], [180, '3 Stunden'], [240, '4 Stunden'],
    [360, '6 Stunden'], [480, '8 Stunden'], [720, '12 Stunden']];
  /* Takt in ms. Senden: frühestens nach minGap, bei Bewegung ab MOVE_M Metern nach moveGap, sonst ein Lebenszeichen nach beat.
   * Ansehen: alle poll; ohne Lebenszeichen seit stale gilt die Position als alt. Die Tests verkürzen das mit tune(). */
  var T = { minGap: 10000, moveGap: 15000, beat: 60000, poll: 15000, stale: 150000, tick: 5000 };
  var MOVE_M = 25, skew = 0;
  function now() { return Date.now() + skew; }
  var PROJECT_RE = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/, ID_RE = /^[A-Za-z0-9_-]{20,40}$/, KEY_RE = /^[A-Za-z0-9_-]{20,100}$/;
  var LINK_RE = /^#live=([a-z][a-z0-9-]{4,28}[a-z0-9])\/([A-Za-z0-9_-]{20,40})(?:\/([A-Za-z0-9_-]{20,100}))?$/;
  var app = null, map = null, ui = {};

  function has(v) { return v !== null && v !== undefined && v !== '' && isFinite(v); }
  function clock(ms, sec) {
    try { return new Intl.DateTimeFormat('de-CH', { hour: '2-digit', minute: '2-digit', second: sec ? '2-digit' : undefined, hour12: false, timeZone: 'Europe/Zurich' }).format(new Date(ms)); }
    catch (e) { var d = new Date(ms); return L.pad2(d.getHours()) + ':' + L.pad2(d.getMinutes()) + (sec ? ':' + L.pad2(d.getSeconds()) : ''); }
  }
  function ago(ms) {          // «vor 12 s», «vor 3 min», «vor 1 h 20 min»
    var s = Math.max(0, Math.round(ms / 1000));
    if (s < 60) return 'vor ' + s + ' s';
    var m = Math.round(s / 60);
    return m < 60 ? 'vor ' + m + ' min' : 'vor ' + Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '');
  }
  function left(ms) {        // «3 h 52 min», «12 min», «unter 1 min»
    var m = Math.floor(ms / 60000);
    if (m < 1) return 'unter 1 min';
    return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '');
  }

  /* ---------- Firestore ---------- */
  function stamp(ms) { return { timestampValue: new Date(ms).toISOString() }; }
  function dbl(v) { return { doubleValue: v }; }
  function value(f) {
    if (!f || typeof f !== 'object') return null;
    if ('doubleValue' in f) return +f.doubleValue;
    if ('integerValue' in f) return +f.integerValue;
    if ('stringValue' in f) return String(f.stringValue);
    if ('timestampValue' in f) { var t = Date.parse(f.timestampValue); return isFinite(t) ? t : null; }
    return null;
  }
  function newId() {          // 128 Bit aus dem Zufall des Browsers, als 22 Zeichen
    var b = new Uint8Array(16), s = '';
    window.crypto.getRandomValues(b);
    for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
    return window.btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function linkOf(s) {
    var base = /^https?:$/.test(window.location.protocol) && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname) ? window.location.origin + window.location.pathname : ONLINE;
    return base + '#live=' + s.project + '/' + s.id + '/' + s.key;
  }

  /* ---------- Eigene Freigabe ---------- */
  var prefs = store.get('share-prefs', {}) || {};
  function savePrefs() { store.set('share-prefs', { dur: prefs.dur, name: prefs.name, ok: !!prefs.ok, wake: prefs.wake !== false }); }
  function validShare(s) {
    return !!s && typeof s === 'object' && ID_RE.test(s.id) && PROJECT_RE.test(s.project) && KEY_RE.test(s.key) && typeof s.owner === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(s.owner) && has(s.until);
  }
  function readMine() {
    var s = store.get('share', null);
    return validShare(s) ? { id: s.id, project: s.project, key: s.key, owner: s.owner, until: +s.until, name: String(s.name || '').slice(0, 40) } : null;
  }
  var me = readMine();
  var run = { busy: false, ending: false, sentAt: 0, fixAt: 0, last: null, acc: null, status: '', err: '', timer: 0 };
  function account() { return window.AlpiAccount || null; }
  function firebase() { var a = account(); return a && a.firebase ? a.firebase() : null; }          // { projectId, apiKey, uid } oder null
  function need() {          // was zum Teilen fehlt: '' nichts, 'artifact', 'setup' (kein Firebase-Projekt), 'login'
    if (ARTIFACT) return 'artifact';
    var a = account();
    if (!a || !a.firebase || a.mode() !== 'firebase') return 'setup';
    return firebase() ? '' : 'login';
  }
  function gps() { var G = window.AlpiGps; return G && G.state ? G.state() : null; }
  function fixNow() {
    var s = gps(), f = s && s.status === 'fix' ? s.fix : null;
    return f && has(f.lat) && has(f.lon) ? f : null;
  }
  function ensureGps() {
    var G = window.AlpiGps, s = gps();
    if (G && s && (!s.on || s.status === 'off' || s.status === 'error' || s.status === 'unavailable')) G.start(true);
  }
  function posFields(f, t) {
    var o = { lat: dbl(+f.lat.toFixed(6)), lon: dbl(+f.lon.toFixed(6)), at: stamp(Math.min(f.time || t, t)), seen: stamp(t) };
    if (has(f.acc_m)) o.acc = dbl(Math.max(1, Math.round(f.acc_m)));
    if (has(f.alt_m)) o.alt = dbl(Math.round(f.alt_m));
    return o;
  }
  function errText(e) {
    if (e && e.status === 403) return 'Die Datenbank lässt das Teilen nicht zu. Setze im Firebase-Projekt die Regeln aus der Anleitung im Reiter «Konto» neu ein: sie enthalten jetzt auch den Live-Standort.';
    return e && e.message ? e.message : 'Das hat nicht geklappt.';
  }
  function say(kind, text) { if (!ui.msg) return; ui.msg.className = 'small share-msg' + (kind ? ' ' + kind : ''); ui.msg.textContent = text || ''; }

  function start() {
    if (me || run.busy) return;
    var f = firebase();
    if (!f) { render(); return; }
    if (!(window.crypto && window.crypto.getRandomValues)) { say('bad', 'Dieser Browser kann keine sichere Kennung erzeugen.'); return; }
    var dur = Math.min(MAX_MIN, Math.max(15, Math.round(+ui.dur.value) || 240)), name = ui.name.value.replace(/\s+/g, ' ').trim().slice(0, 40), t = now();
    prefs.dur = dur; prefs.name = name; savePrefs();
    var s = { id: newId(), project: f.projectId, key: f.apiKey, owner: f.uid, until: t + dur * 60000, name: name };
    var fields = { v: { integerValue: '1' }, owner: { stringValue: s.owner }, name: { stringValue: name }, until: stamp(s.until) }, fix = fixNow();
    if (fix) { var p = posFields(fix, t); Object.keys(p).forEach(function (k) { fields[k] = p[k]; }); }
    run.busy = true; say('', 'Die Freigabe wird eingerichtet …'); render();
    ensureGps();
    account().fsRequest('POST', 'shares?documentId=' + encodeURIComponent(s.id), { fields: fields }).then(function () {
      run.busy = false; me = s; store.set('share', s);
      run.sentAt = t; run.fixAt = fix ? fix.time : 0; run.last = fix ? [fix.lon, fix.lat] : null; run.acc = fix ? fix.acc_m : null;
      run.status = fix ? 'ok' : 'wait'; run.err = '';
      say('good', 'Die Freigabe läuft. Schick den Link an die Menschen, die dich sehen sollen.');
      begin(); render();
    }, function (e) { run.busy = false; say('bad', errText(e)); render(); });
  }
  function begin() {
    clearInterval(run.timer);
    run.timer = setInterval(tick, T.tick);
    wake(); tick();
  }
  function stopRun() { clearInterval(run.timer); run.timer = 0; run.busy = false; run.ending = false; run.sentAt = 0; run.fixAt = 0; run.last = null; run.acc = null; run.status = ''; run.err = ''; wake(); }
  function tick() {
    if (!me) return;
    if (now() >= me.until) { finish('expired'); return; }
    send(); renderState();
  }
  /* Senden, wenn es an der Zeit ist: neue Position (bewegt oder lange her) oder ein Lebenszeichen */
  function send() {
    if (!me || run.busy || run.ending) return;
    var t = now(), fix = fixNow(), fresh = !!fix && fix.time > run.fixAt;
    var moved = fresh && run.last ? L.hav(run.last, [fix.lon, fix.lat]) * 1000 : Infinity;
    // Lebenszeichen (nur seen) bloss, solange das Gerät einen Standort hat: ohne ihn soll die letzte Position bei den anderen alt aussehen
    var due = (fresh && t - run.sentAt >= T.minGap && (moved >= MOVE_M || t - run.sentAt >= T.moveGap)) || (!!fix && t - run.sentAt >= T.beat);
    if (!due) return;
    var fields = fresh ? posFields(fix, t) : { seen: stamp(t) }, s = me;
    // im Feldfilter stehen bei einer neuen Position alle Felder dazu: was in ihr fehlt (Genauigkeit, Höhe), löscht die Datenbank, statt den alten Wert zu behalten
    var mask = (fresh ? ['lat', 'lon', 'acc', 'alt', 'at', 'seen'] : ['seen']).map(function (k) { return 'updateMask.fieldPaths=' + k; }).join('&');
    run.busy = true;
    account().fsRequest('PATCH', 'shares/' + encodeURIComponent(s.id) + '?' + mask + '&currentDocument.exists=true', { fields: fields }).then(function () {
      run.busy = false;
      if (me !== s) return;
      run.sentAt = t; run.err = '';
      if (fresh) { run.fixAt = fix.time; run.last = [fix.lon, fix.lat]; run.acc = fix.acc_m; }
      run.status = run.fixAt ? 'ok' : 'wait';
      renderState();
    }, function (e) {
      run.busy = false;
      if (me !== s) return;
      if (e && (e.status === 403 || e.status === 404)) { if (now() >= s.until) finish('expired'); else gone(); return; }
      run.status = 'net';
      run.err = e && e.kind === 'net' ? 'Keine Verbindung: AlpiNav sendet wieder, sobald das Netz da ist.' : (e && e.message) || 'Senden hat nicht geklappt.';
      renderState();
    });
  }
  /* Ende: selber beendet oder abgelaufen. Der Eintrag wird gelöscht; geht das nicht (kein Netz), versucht es die App später wieder. */
  function finish(reason) {
    if (!me || run.ending) return;
    var s = me;
    run.ending = true; renderState();
    remove(s).then(function (ok) {
      me = null; store.remove('share'); stopRun();
      if (!ok) queue(s);
      if (reason === 'expired') say('good', 'Die Freigabe ist abgelaufen. Der Link zeigt nichts mehr.');
      else say(ok ? 'good' : 'warn', ok ? 'Die Freigabe ist beendet und gelöscht. Der Link zeigt nichts mehr.'
        : 'Beendet. Gelöscht wird der Eintrag erst mit Verbindung: bis dahin zeigt der Link die letzte Position, längstens bis ' + clock(s.until) + ' Uhr.');
      render();
    });
  }
  function gone() {          // den Eintrag gibt es nicht mehr, obwohl die Zeit noch läuft (zum Beispiel auf einem anderen Gerät beendet)
    me = null; store.remove('share'); stopRun();
    say('warn', 'Diese Freigabe gibt es nicht mehr. Sie wurde wohl anderswo beendet.');
    render();
  }
  function remove(s) {          // true: der Eintrag ist weg (oder nicht mehr zu erreichen, weil er schon weg ist)
    var a = account(), f = firebase();
    if (!a || !f || f.uid !== s.owner || f.projectId !== s.project) return Promise.resolve(false);
    return a.fsRequest('DELETE', 'shares/' + encodeURIComponent(s.id)).then(function () { return true; }, function (e) { return !!e && (e.status === 403 || e.status === 404); });
  }
  function queue(s) {
    var list = (store.get('share-del', []) || []).filter(validShare).filter(function (x) { return x.id !== s.id && now() - x.until < 7 * 86400000; });
    list.push({ id: s.id, project: s.project, key: s.key, owner: s.owner, until: s.until });
    store.set('share-del', list.slice(-20));
  }
  var retrying = false;
  function retryDeletes() {
    var list = (store.get('share-del', []) || []).filter(validShare), f = firebase();
    if (retrying || !list.length || !f) return;
    retrying = true;
    var mine = list.filter(function (x) { return x.owner === f.uid && x.project === f.projectId; });
    Promise.all(mine.map(function (x) { return remove(x).then(function (ok) { return ok ? x.id : null; }); })).then(function (done) {
      retrying = false;
      var rest = (store.get('share-del', []) || []).filter(validShare).filter(function (x) { return done.indexOf(x.id) < 0 && now() - x.until < 7 * 86400000; });
      if (rest.length) store.set('share-del', rest); else store.remove('share-del');
    });
  }

  /* Bildschirm anlassen, solange geteilt wird: ein gesperrtes Handy hält die Seite an */
  var lock = null;
  function wake() {
    var want = !!me && prefs.wake !== false && !document.hidden;
    if (want && !lock && navigator.wakeLock && navigator.wakeLock.request) {
      lock = 'pending';
      navigator.wakeLock.request('screen').then(function (l) {
        lock = l;
        l.addEventListener('release', function () { if (lock === l) lock = null; });
        if (!me || prefs.wake === false) release();
      }, function () { lock = null; });
    } else if (!want && lock && lock !== 'pending') release();
  }
  function release() { var l = lock; lock = null; if (l && l.release) l.release().catch(function () { /* schon frei */ }); }

  /* ---------- Bedienung im Reiter «Wandern» ---------- */
  function privacy() {
    return el('div', { class: 'note share-privacy', id: 'share-privacy' }, [
      el('strong', { text: 'Datenschutz' }),
      el('ul', null, [
        el('li', { text: 'Wer den Link hat, sieht deinen genauen Standort, bis die Freigabe endet. Schick ihn nur Menschen, denen du vertraust.' }),
        el('li', { text: 'Gespeichert wird nur die letzte Position mit Genauigkeit, Höhe und Uhrzeit, dazu der Name oben und das Ende der Freigabe. Keine Spur, keine E-Mail-Adresse. Die Daten liegen in der Firebase-Datenbank dieser App bei Google.' }),
        el('li', { text: 'Nach der gewählten Dauer, höchstens nach 12 Stunden, gibt die Datenbank nichts mehr heraus, und AlpiNav löscht den Eintrag. Beenden kannst du jederzeit.' }),
        el('li', { text: 'Gesendet wird nur, solange AlpiNav offen ist und das Gerät einen Standort hat. Das ersetzt keinen Notruf: im Notfall Rega 1414 oder 112.' })]),
      app && app.hintLink ? app.hintLink('live') : null]);
  }
  function build(host) {
    ui.box = host;
    ui.intro = el('p', { class: 'small share-intro', text: 'Schick einen Link, und wer ihn öffnet, sieht auf der Karte, wo du gerade bist. Die Freigabe endet von selbst.' });
    ui.needText = el('span');
    ui.needBtn = el('button', { type: 'button', class: 'btn small-btn', id: 'share-need-btn', text: 'Zum Konto' });
    ui.need = el('div', { class: 'note share-need', id: 'share-need', hidden: '' }, [ui.needText, ' ', ui.needBtn]);
    ui.dur = el('select', { id: 'share-dur', 'aria-label': 'Dauer der Freigabe' });
    DURATIONS.forEach(function (d) { ui.dur.appendChild(el('option', { value: String(d[0]), text: d[1] })); });
    ui.dur.value = String(DURATIONS.some(function (d) { return d[0] === prefs.dur; }) ? prefs.dur : 240);
    ui.name = el('input', { type: 'text', id: 'share-name', maxlength: '40', autocomplete: 'off', spellcheck: 'false', placeholder: 'dein Vorname', 'aria-label': 'Name auf der Karte' });
    ui.name.value = typeof prefs.name === 'string' ? prefs.name.slice(0, 40) : '';
    ui.ok = el('input', { type: 'checkbox', id: 'share-ok' });
    ui.ok.checked = !!prefs.ok;
    ui.start = el('button', { type: 'button', class: 'btn primary', id: 'share-start', text: 'Standort teilen' });
    ui.form = el('div', { class: 'share-form', id: 'share-form' }, [
      el('div', { class: 'fields' }, [
        el('label', null, [el('span', { text: 'Dauer' }), ui.dur]),
        el('label', null, [el('span', { text: 'Name auf der Karte' }), ui.name])]),
      privacy(),
      el('div', { class: 'checks share-ok' }, [el('label', null, [ui.ok, el('span', { text: 'Verstanden: Wer den Link hat, sieht meinen Standort.' })])]),
      el('div', { class: 'row' }, [ui.start])]);
    ui.state = el('p', { class: 'share-state', id: 'share-state' });
    ui.sub = el('p', { class: 'small muted share-sub', id: 'share-sub' });
    ui.link = el('input', { type: 'text', id: 'share-link', readonly: '', 'aria-label': 'Link zum Live-Standort', spellcheck: 'false' });
    ui.copy = el('button', { type: 'button', class: 'btn', id: 'share-copy', text: 'Link kopieren' });
    ui.send = el('button', { type: 'button', class: 'btn', id: 'share-send', text: 'Link senden …' });
    ui.wake = el('input', { type: 'checkbox', id: 'share-wake' });
    ui.wakeRow = el('div', { class: 'checks' }, [el('label', null, [ui.wake, el('span', { text: 'Bildschirm anlassen, solange ich teile' })])]);
    ui.stop = el('button', { type: 'button', class: 'btn danger', id: 'share-stop', text: 'Freigabe beenden' });
    ui.active = el('div', { class: 'share-active', id: 'share-active', hidden: '' }, [ui.state, ui.sub,
      el('div', { class: 'share-link' }, [ui.link]),
      el('div', { class: 'row' }, [ui.copy, ui.send]),
      ui.wakeRow,
      el('div', { class: 'row' }, [ui.stop]),
      el('p', { class: 'small muted', text: 'Der Link zeigt den Standort nur, solange die Freigabe läuft. Gesendet wird nur, solange AlpiNav offen ist.' })]);
    ui.msg = el('p', { class: 'small share-msg', id: 'share-msg', role: 'status' });
    [ui.intro, ui.need, ui.form, ui.active, ui.msg].forEach(function (n) { host.appendChild(n); });

    ui.needBtn.addEventListener('click', function () { app.setTab('konto'); });
    ui.ok.addEventListener('change', function () { prefs.ok = ui.ok.checked; savePrefs(); render(); });
    ui.dur.addEventListener('change', function () { prefs.dur = +ui.dur.value; savePrefs(); });
    ui.name.addEventListener('change', function () { prefs.name = ui.name.value.replace(/\s+/g, ' ').trim().slice(0, 40); savePrefs(); });
    ui.start.addEventListener('click', start);
    ui.stop.addEventListener('click', function () { finish('stop'); });
    ui.copy.addEventListener('click', function () {
      if (!me) return;
      L.copyText(linkOf(me)).then(function (ok) { say(ok ? 'good' : 'warn', ok ? 'Der Link ist in der Zwischenablage.' : 'Kopieren geht hier nicht. Markiere den Link von Hand.'); });
    });
    ui.link.addEventListener('focus', function () { try { ui.link.select(); } catch (e) { /* egal */ } });
    ui.send.addEventListener('click', function () {
      if (!me || !navigator.share) return;
      navigator.share({ title: 'Mein Live-Standort', text: 'Hier siehst du, wo ich gerade bin, bis ' + clock(me.until) + ' Uhr:', url: linkOf(me) }).catch(function () { /* abgebrochen */ });
    });
    ui.wake.addEventListener('change', function () { prefs.wake = ui.wake.checked; savePrefs(); wake(); });
  }
  function render() {
    if (!ui.box) { pill(); return; }
    var n = need(), active = !!me;
    ui.need.hidden = active || !n || n === 'artifact';
    ui.needText.textContent = n === 'login' ? 'Zum Teilen musst du in deinem Konto angemeldet sein.'
      : 'Zum Teilen braucht AlpiNav ein Konto mit eigenem Firebase-Projekt. Wie das geht, steht im Reiter «Konto».';
    ui.form.hidden = active;
    ui.start.disabled = !!n || !ui.ok.checked || run.busy;
    ui.start.title = n ? 'Dafür braucht es ein angemeldetes Konto.' : !ui.ok.checked ? 'Erst den Hinweis zum Datenschutz bestätigen.' : '';
    ui.active.hidden = !active;
    if (active) ui.link.value = linkOf(me);
    ui.send.hidden = !navigator.share;
    ui.wakeRow.hidden = !(navigator.wakeLock && navigator.wakeLock.request);
    ui.wake.checked = prefs.wake !== false;
    renderState();
  }
  function renderState() {
    pill();
    if (!me || !ui.box) return;
    var t = now(), g = gps(), dot = run.ending ? 'wait' : run.status === 'ok' ? 'on' : run.status === 'net' ? 'bad' : 'wait';
    clear(ui.state);
    ui.state.appendChild(el('span', { class: 'lv-dot ' + dot }));
    ui.state.appendChild(document.createTextNode(run.ending ? 'Die Freigabe wird beendet …' : 'Live bis ' + clock(me.until) + ' Uhr, noch ' + left(me.until - t)));
    ui.sub.className = 'small share-sub ' + (run.err || (g && g.status === 'denied') ? 'bad' : 'muted');
    ui.sub.textContent = run.err ? run.err
      : g && g.status === 'denied' ? 'Der Standort ist für AlpiNav gesperrt, so kommt nichts an. Gib ihn in den Einstellungen des Browsers frei.'
        : run.fixAt ? 'Zuletzt gesendet um ' + clock(run.sentAt, true) + ' Uhr' + (has(run.acc) ? ', auf rund ' + L.int(Math.max(1, Math.round(run.acc))) + ' m genau' : '') + '.'
          : 'Warte auf die erste Position …';
  }
  function pill() {
    var x = $('w-live-x'); if (!x) return;
    clear(x);
    if (me) x.appendChild(el('span', { class: 'wx-flag live' }, [el('span', { class: 'lv-dot on' }), 'live bis ' + clock(me.until)]));
  }

  /* ---------- Ansehen: ein Link zu einem Live-Standort ---------- */
  function readView() {
    if (ARTIFACT) return null;
    var m = LINK_RE.exec(window.location.hash || ''), v = null;
    if (m) {
      v = { project: m[1], id: m[2], key: m[3] || '' };
      try { window.sessionStorage.setItem('alpinav.live', JSON.stringify(v)); } catch (e) { /* ohne Speicher */ }
      // aus der Adresszeile nehmen: die Karte schreibt dort ihre Lage hinein, und der Link soll nicht beim Bildschirmteilen herumstehen
      try { window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search); } catch (e) { /* bleibt stehen */ }
      return v;
    }
    try { v = JSON.parse(window.sessionStorage.getItem('alpinav.live') || 'null'); } catch (e) { v = null; }
    return v && PROJECT_RE.test(v.project) && ID_RE.test(v.id) && (!v.key || KEY_RE.test(v.key)) ? { project: v.project, id: v.id, key: v.key || '' } : null;
  }
  var watch = readView();
  var V = { state: 'loading', d: null, timer: 0, ticker: 0, follow: true, marker: null, trail: [], fails: 0, shown: false, polls: 0 };
  var LIVE = '#c2185b', OLD = '#8a8f96';

  function poll() {
    clearTimeout(V.timer); V.timer = 0;
    if (!watch || document.hidden) return;          // im Hintergrund nicht: weiter beim Zurückkommen
    var w = watch, url = FS + encodeURIComponent(w.project) + '/databases/(default)/documents/shares/' + encodeURIComponent(w.id) + (w.key ? '?key=' + encodeURIComponent(w.key) : '');
    V.polls++;
    L.fetchJson(url, 12000).then(function (doc) {
      if (watch !== w) return;
      V.fails = 0; take(doc); later(T.poll);
    }, function (e) {
      if (watch !== w) return;
      if (e && (e.status === 403 || e.status === 404)) { ended(); return; }
      V.fails++;
      if (V.state !== 'ended') { V.state = 'net'; renderView(); }
      later(Math.min(60000, T.poll * Math.pow(2, Math.min(V.fails, 2))));
    });
  }
  function later(ms) { clearTimeout(V.timer); V.timer = setTimeout(poll, ms); }
  function take(doc) {
    var f = (doc && doc.fields) || {}, d = { name: String(value(f.name) || '').replace(/\s+/g, ' ').trim().slice(0, 40), lat: value(f.lat), lon: value(f.lon), acc: value(f.acc),
      alt: value(f.alt), at: value(f.at), seen: value(f.seen), until: value(f.until) };
    if (!has(d.until) || d.until <= now()) { ended(); return; }
    if (!(has(d.lat) && has(d.lon) && Math.abs(d.lat) <= 90 && Math.abs(d.lon) <= 180)) { d.lat = d.lon = null; }
    var prev = V.d;
    V.d = d;
    V.state = d.lat === null ? 'waiting' : 'live';
    if (d.lat !== null) {
      var last = V.trail[V.trail.length - 1];
      if (!last || L.hav(last, [d.lon, d.lat]) > 0.01) { V.trail.push([d.lon, d.lat]); if (V.trail.length > 500) V.trail.shift(); }
      draw();
      if (!V.shown) { V.shown = true; showFirst(d); }
      else if (V.follow && (!prev || prev.lat !== d.lat || prev.lon !== d.lon)) center(false);
    }
    renderView();
  }
  function ended() {
    clearTimeout(V.timer); V.timer = 0;
    V.state = 'ended'; V.d = null; V.trail = [];
    try { window.sessionStorage.removeItem('alpinav.live'); } catch (e) { /* ohne Speicher */ }
    draw(); renderView();
  }
  function closeView() {
    watch = null; clearTimeout(V.timer); clearInterval(V.ticker); V.timer = V.ticker = 0;
    try { window.sessionStorage.removeItem('alpinav.live'); } catch (e) { /* ohne Speicher */ }
    V.d = null; V.trail = []; draw();
    if (ui.view) ui.view.hidden = true;
  }
  function stale() { return !!V.d && has(V.d.seen) && now() - V.d.seen > T.stale; }
  function showFirst(d) {
    if (!map) return;
    try { if (window.AlpiGps && window.AlpiGps.state().follow !== 'off') window.AlpiGps.follow('off'); } catch (e) { /* ohne GPS */ }
    map.flyTo({ center: [d.lon, d.lat], zoom: Math.max(13.5, Math.min(map.getZoom(), 15)), pitch: Math.max(map.getPitch(), 45), duration: 1800, essential: true });
  }
  function center(now_) {
    if (!map || !V.d || V.d.lat === null) return;
    if (now_) map.flyTo({ center: [V.d.lon, V.d.lat], zoom: Math.max(map.getZoom(), 13), duration: 1200, essential: true });
    else map.easeTo({ center: [V.d.lon, V.d.lat], duration: 1200, essential: true });
  }

  /* Auf der Karte: Punkt mit Namen (als HTML-Marke, sie steht auf dem Gelände), dazu Kreis der Genauigkeit und die Spur seit dem Öffnen */
  function circle(lon, lat, m) {
    var pts = [], k = Math.cos(lat * Math.PI / 180);
    for (var i = 0; i <= 48; i++) { var a = i / 48 * 2 * Math.PI; pts.push([lon + Math.cos(a) * m / 111320 / k, lat + Math.sin(a) * m / 111320]); }
    return pts;
  }
  function geo() {
    var fs = [], d = V.d;
    if (d && d.lat !== null) {
      if (V.trail.length > 1) fs.push({ type: 'Feature', properties: { kind: 'trail' }, geometry: { type: 'LineString', coordinates: V.trail.slice() } });
      if (has(d.acc) && d.acc >= 5 && d.acc <= 5000) fs.push({ type: 'Feature', properties: { kind: 'acc' }, geometry: { type: 'Polygon', coordinates: [circle(d.lon, d.lat, d.acc)] } });
    }
    return { type: 'FeatureCollection', features: fs };
  }
  function addLayers() {
    if (!map || map.getSource('live-share')) return;
    map.addSource('live-share', { type: 'geojson', data: geo() });
    map.addLayer({ id: 'live-acc', type: 'fill', source: 'live-share', filter: ['==', ['get', 'kind'], 'acc'], paint: { 'fill-color': LIVE, 'fill-opacity': 0.14 } });
    map.addLayer({ id: 'live-acc-line', type: 'line', source: 'live-share', filter: ['==', ['get', 'kind'], 'acc'], paint: { 'line-color': LIVE, 'line-width': 1.2, 'line-opacity': 0.55 } });
    map.addLayer({ id: 'live-trail', type: 'line', source: 'live-share', filter: ['==', ['get', 'kind'], 'trail'], layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': LIVE, 'line-width': 3, 'line-opacity': 0.75, 'line-dasharray': [1.5, 1.2] } });
  }
  function draw() {
    if (!map) return;
    var src = map.getSource('live-share');
    if (src) src.setData(geo());
    var d = V.d;
    if (!d || d.lat === null) { if (V.marker) { V.marker.remove(); V.marker = null; } return; }
    if (!V.marker) {
      V.node = el('div', { class: 'lv-marker', title: 'Live-Standort' }, [el('span', { class: 'lv-pulse' }), el('span', { class: 'lv-core' }), V.label = el('span', { class: 'lv-name' })]);
      V.node.addEventListener('click', function (ev) { ev.stopPropagation(); center(true); });
      V.marker = new window.maplibregl.Marker({ element: V.node, anchor: 'center' }).setLngLat([d.lon, d.lat]).addTo(map);
    } else V.marker.setLngLat([d.lon, d.lat]);
    V.label.textContent = d.name || 'Live';
    V.label.hidden = false;
    V.node.classList.toggle('old', stale());
  }
  function buildView() {
    if (ui.view) { ui.view.hidden = false; return; }
    ui.vDot = el('span', { class: 'lv-dot wait' });
    ui.vTitle = el('strong', { id: 'lv-title', text: 'Live-Standort' });
    ui.vLine = el('span', { class: 'lv-line', id: 'lv-line' });
    ui.vFollow = el('button', { type: 'button', class: 'btn small-btn', id: 'lv-follow', 'aria-pressed': 'true', text: 'Folgen', title: 'Die Karte folgt der Person' });
    ui.vClose = el('button', { type: 'button', class: 'lv-x', id: 'lv-close', 'aria-label': 'Live-Standort nicht mehr ansehen', title: 'Nicht mehr ansehen', text: '×' });
    ui.view = el('div', { id: 'live-view', class: 'live-view', role: 'status' }, [ui.vDot, el('div', { class: 'lv-text' }, [ui.vTitle, ui.vLine]), ui.vFollow, ui.vClose]);
    var n = $('notice');
    if (n && n.parentNode) n.parentNode.insertBefore(ui.view, n); else document.body.appendChild(ui.view);
    ui.vFollow.addEventListener('click', function () { V.follow = !V.follow; if (V.follow) center(true); renderView(); });
    ui.vClose.addEventListener('click', closeView);
  }
  function renderView() {
    if (!ui.view || !watch && V.state !== 'ended') return;
    var d = V.d, t = now(), old = stale(), st = V.state === 'live' && old ? 'stale' : V.state;
    ui.vTitle.textContent = d && d.name ? 'Live-Standort von ' + d.name : 'Live-Standort';
    ui.vDot.className = 'lv-dot ' + (st === 'live' ? 'on' : st === 'stale' ? 'stale' : st === 'ended' || st === 'net' ? 'bad' : 'wait');
    var parts = [];
    if (st === 'loading') parts.push('Wird geladen …');
    else if (st === 'ended') parts.push('Die Freigabe ist beendet oder abgelaufen.');
    else if (st === 'waiting') parts.push('Noch keine Position. Sie kommt, sobald das Gerät seinen Standort hat.');
    else {
      if (st === 'net') parts.push('Keine Verbindung, neuer Versuch läuft');
      if (d && has(d.at)) {
        var last = Math.max(d.at, has(d.seen) ? d.seen : 0);
        parts.push((st === 'stale' ? 'letzte Meldung ' : 'aktualisiert ') + ago(t - last));
        if (st !== 'stale' && has(d.seen) && d.seen - d.at >= 300000) parts.push('seit ' + left(d.seen - d.at) + ' am selben Ort');
      }
      if (d && has(d.acc)) parts.push('±' + L.int(Math.round(d.acc)) + ' m');
      if (d && has(d.alt)) parts.push(L.int(Math.round(d.alt)) + ' m ü. M.');
    }
    if (d && has(d.until) && st !== 'ended') parts.push('bis ' + clock(d.until) + ' Uhr');
    ui.vLine.textContent = parts.join(' · ');
    ui.view.title = st === 'stale' ? 'Seit einer Weile kommt nichts Neues: AlpiNav ist dort vielleicht geschlossen, der Bildschirm gesperrt oder kein Empfang.' : '';
    ui.vFollow.hidden = !(d && d.lat !== null) || st === 'ended';
    ui.vFollow.setAttribute('aria-pressed', String(V.follow));
    if (V.node) V.node.classList.toggle('old', old);
  }
  function startView() {
    buildView();
    addLayers();
    map.on('styledata', function () { if (watch && !map.getSource('live-share')) { try { addLayers(); draw(); } catch (e) { /* Stil noch nicht bereit */ } } });
    map.on('dragstart', function (e) { if (V.follow && e && e.originalEvent) { V.follow = false; renderView(); } });
    V.ticker = setInterval(renderView, 5000);
    renderView(); poll();
  }

  /* ---------- Start ---------- */
  L.onApp(function (a) {
    app = a; map = a.map;
    if (ARTIFACT) return;
    var host = $('share-box');
    if (host) build(host);
    if (me) {
      var f = firebase();
      if (!f || f.uid !== me.owner || f.projectId !== me.project) { queue(me); me = null; store.remove('share'); }
      else if (now() >= me.until) finish('expired');
      else { run.status = 'wait'; ensureGps(); begin(); }
    }
    retryDeletes();
    render();
    L.on('account', function () {
      if (me) {
        var f = firebase();
        if (!f || f.uid !== me.owner) {
          var s = me; me = null; store.remove('share'); stopRun(); queue(s);
          say('warn', 'Abgemeldet: die Freigabe ist auf diesem Gerät beendet. Der Link zeigt die letzte Position längstens bis ' + clock(s.until) + ' Uhr.');
        }
      }
      retryDeletes(); render();
    });
    L.on('gps', function () { if (me) send(); });
    window.addEventListener('online', function () { retryDeletes(); if (me) send(); });
    document.addEventListener('visibilitychange', function () {
      if (me) { wake(); if (!document.hidden) tick(); }
      if (watch && !document.hidden && V.state !== 'ended') poll();
    });
    if (watch && map) startView();
  });

  window.AlpiShare = {
    state: function () {
      return { sharing: !!me, id: me ? me.id : null, until: me ? me.until : null, name: me ? me.name : null, link: me ? linkOf(me) : null, status: run.status, sentAt: run.sentAt,
        viewing: !!watch, view: { state: V.state, d: V.d, follow: V.follow, polls: V.polls, trail: V.trail.length, marker: V.marker ? V.marker.getLngLat().toArray() : null } };
    },
    stop: function () { finish('stop'); },
    linkOf: linkOf,
    /* für die Tests: kürzerer Takt und eine verschobene Uhr (skew in ms) */
    tune: function (o) {
      Object.keys(o || {}).forEach(function (k) { if (k === 'skew') skew = +o.skew || 0; else if (k in T) T[k] = +o[k]; });
      if (me) begin();
      if (watch) poll();
    }
  };
})();
