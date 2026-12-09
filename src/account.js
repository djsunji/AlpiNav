/* AlpiNav – Konto und Routenspeicher (window.AlpiAccount).
 *
 * Gespeicherte Routen liegen immer auf dem Gerät. Mit einem Konto werden sie zusätzlich abgeglichen:
 *  - Online-Fassung und Datei: E-Mail-Login über Firebase Authentication, Routen in Cloud Firestore.
 *    Beides läuft über die REST-Schnittstellen von Google, ohne zusätzliche Bibliothek.
 *  - Artefakt auf claude.ai: persönlicher Speicher des Artefakts (Freigaben «db» und «user»), ohne eigenes Login.
 *
 * Das Passwort geht nur an den Anmeldedienst von Firebase und wird von der App nie gespeichert. Auf dem Gerät bleibt
 * einzig das Erneuerungs-Token der Sitzung, so wie es auch das Firebase-SDK hält. */
(function () {
  'use strict';
  var L = window.AlpiLib, $ = L.$, el = L.el, clear = L.clear, store = L.store, int = L.int;
  var ARTIFACT = window.ALPINAV_MODE === 'artifact';
  var IDT = 'https://identitytoolkit.googleapis.com/v1/accounts:';
  var STS = 'https://securetoken.googleapis.com/v1/token';
  var FS = 'https://firestore.googleapis.com/v1/projects/';
  var MAX_ROUTES = 200, TIMEOUT = 15000;
  var ID_RE = /^[A-Za-z0-9_-]{1,40}$/;

  /* ---------- Routen auf dem Gerät ---------- */
  function num(v, lo, hi, fallback) { var n = Number(v); return v !== null && v !== '' && v !== undefined && isFinite(n) && n >= lo && n <= hi ? n : fallback; }
  /* Route prüfen und in die feste Form bringen. cloud: Kennung des Kontos, in dem dieser Stand liegt, sonst leer. */
  function cleanRoute(o) {
    if (!o || typeof o !== 'object' || !Array.isArray(o.wps)) return null;
    var wps = [];
    o.wps.slice(0, 60).forEach(function (w) {
      if (!w || typeof w !== 'object' || w.lon === null || w.lat === null || !isFinite(w.lon) || !isFinite(w.lat) || Math.abs(+w.lat) > 90 || Math.abs(+w.lon) > 180) return;
      var p = { name: String(w.name || 'Wegpunkt').slice(0, 60), lon: +w.lon, lat: +w.lat, elev_m: (w.elev_m !== null && w.elev_m !== undefined && isFinite(w.elev_m)) ? +w.elev_m : null };
      if (typeof w.id === 'string' && /^[A-Z]{4}$/.test(w.id)) p.id = w.id;
      if (typeof w.kind === 'string' && /^[a-z]{1,12}$/.test(w.kind)) p.kind = w.kind;
      var alt = num(w.alt_ft, 500, 19500, null);          // eigene Flughöhe für den Abschnitt ab diesem Punkt (Höhenstufe)
      if (alt !== null) p.alt_ft = Math.round(alt);
      wps.push(p);
    });
    if (wps.length < 2) return null;
    delete wps[wps.length - 1].alt_ft;
    return { id: typeof o.id === 'string' && ID_RE.test(o.id) ? o.id : L.uid(), name: String(o.name || 'Route').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Route',
      tas: Math.round(num(o.tas, 40, 400, 100)), burn: num(o.burn, 0, 500, 30), alt_ft: Math.round(num(o.alt_ft, 500, 19500, 6500)),
      climb: Math.round(num(o.climb, 100, 3000, 500)), sink: Math.round(num(o.sink, 100, 3000, 500)), wind: !!o.wind, wps: wps,
      nm: Math.round(num(o.nm, 0, 99999, 0)), updated: Math.round(num(o.updated, 1, 9e12, Date.now())), cloud: typeof o.cloud === 'string' ? o.cloud.slice(0, 128) : '' };
  }
  function plain(r) { var c = JSON.parse(JSON.stringify(r)); delete c.cloud; return c; }
  function readRoutes() {
    var a = store.get('routes', []), seen = {}, out = [];
    (Array.isArray(a) ? a : []).forEach(function (o) { var r = cleanRoute(o); if (r && !seen[r.id]) { seen[r.id] = true; out.push(r); } });
    return out.slice(0, MAX_ROUTES);
  }
  function readGone() {          // gelöschte Routen, die im Konto noch zu löschen sind: { id: { uid, at } }
    var g = store.get('gone', {}), out = {}, now = Date.now();
    if (g && typeof g === 'object') Object.keys(g).forEach(function (id) {
      var x = g[id]; if (ID_RE.test(id) && x && typeof x.uid === 'string' && isFinite(x.at) && now - x.at < 180 * 86400000) out[id] = { uid: x.uid, at: +x.at };
    });
    return out;
  }
  var routes = readRoutes(), gone = readGone();
  function persist() { store.set('routes', routes); L.emit('routes-changed'); }
  function find(id) { for (var i = 0; i < routes.length; i++) if (routes[i].id === id) return i; return -1; }

  /* ---------- Fehler und Netz ---------- */
  function fail(kind, text) { var e = new Error(text); e.kind = kind; return e; }
  function textOf(e) { return e && e.message ? e.message : 'Unbekannter Fehler.'; }
  function parse(t) { try { return t ? JSON.parse(t) : {}; } catch (e) { return {}; } }
  /* Abruf, der auch bei einer Fehlerantwort den Inhalt liefert: { ok, status, body }. Ohne jede Antwort: Fehler der Art «net». */
  function request(url, opts) {
    return L.fetchRaw(url, TIMEOUT, opts).then(function (r) {
      return r.text().then(function (t) { return { ok: true, status: r.status, body: parse(t) || {} }; });
    }, function (e) {
      if (e && e.response) {
        return e.response.text().then(function (t) { return { ok: false, status: e.status, body: parse(t) || {} }; }, function () { return { ok: false, status: e.status, body: {} }; });
      }
      throw fail('net', 'Keine Verbindung. Prüfe die Internetverbindung und versuche es nochmals.');
    });
  }
  var EXPIRED = 'Die Anmeldung ist abgelaufen. Bitte melde dich neu an.';
  var WRONG = 'E-Mail-Adresse oder Passwort stimmen nicht.';
  var NO_PASSWORD_LOGIN = 'Im Firebase-Projekt ist die Anmeldung mit E-Mail und Passwort nicht eingeschaltet (Authentication, Anmeldemethode).';
  var AUTH_TEXT = {
    EMAIL_EXISTS: 'Zu dieser E-Mail-Adresse gibt es schon ein Konto. Melde dich an oder setze das Passwort zurück.',
    EMAIL_NOT_FOUND: WRONG, INVALID_PASSWORD: WRONG, INVALID_LOGIN_CREDENTIALS: WRONG,
    INVALID_EMAIL: 'Die E-Mail-Adresse ist nicht gültig.',
    MISSING_EMAIL: 'Bitte die E-Mail-Adresse eingeben.',
    MISSING_PASSWORD: 'Bitte das Passwort eingeben.',
    WEAK_PASSWORD: 'Das Passwort ist zu schwach. Es braucht mindestens 8 Zeichen.',
    PASSWORD_DOES_NOT_MEET_REQUIREMENTS: 'Das Passwort erfüllt die Vorgaben des Firebase-Projekts nicht.',
    USER_DISABLED: 'Dieses Konto ist gesperrt.',
    TOO_MANY_ATTEMPTS_TRY_LATER: 'Zu viele Versuche. Bitte später nochmals probieren.',
    OPERATION_NOT_ALLOWED: NO_PASSWORD_LOGIN, PASSWORD_LOGIN_DISABLED: NO_PASSWORD_LOGIN,
    CONFIGURATION_NOT_FOUND: 'Im Firebase-Projekt ist Authentication noch nicht eingerichtet (Authentication, «Jetzt starten»).',
    ADMIN_ONLY_OPERATION: 'Im Firebase-Projekt ist das Erstellen neuer Konten gesperrt.',
    CREDENTIAL_TOO_OLD_LOGIN_AGAIN: 'Bitte melde dich neu an und versuche es nochmals.',
    TOKEN_EXPIRED: EXPIRED, INVALID_ID_TOKEN: EXPIRED, USER_NOT_FOUND: EXPIRED, INVALID_REFRESH_TOKEN: EXPIRED
  };
  function authCode(r) { return String(((r.body && r.body.error) || {}).message || '').split(':')[0].trim(); }
  function authText(r) {
    var msg = String(((r.body && r.body.error) || {}).message || ''), code = authCode(r);
    if (AUTH_TEXT[code]) return AUTH_TEXT[code];
    if (/API key not valid|API_KEY_INVALID/i.test(msg)) return 'Der API-Schlüssel ist nicht gültig. Prüfe die Angaben aus der Firebase-Konsole.';
    if (r.status === 403 || /referer|referrer|are blocked/i.test(msg)) return 'Der API-Schlüssel lässt Anfragen von dieser Adresse nicht zu. Prüfe die Einschränkungen des Schlüssels in der Google Cloud Console.';
    if (r.status >= 500) return 'Der Anmeldedienst ist im Moment nicht erreichbar. Bitte später nochmals probieren.';
    return 'Der Anmeldedienst meldet einen Fehler' + (/^[A-Z_]{3,60}$/.test(code) ? ' (' + code + ')' : '') + '.';
  }
  function storeText(r) {
    var e = (r.body && r.body.error) || {}, msg = String(e.message || ''), st = String(e.status || '');
    if (/does not exist|has not been used|is disabled/i.test(msg)) return 'Im Firebase-Projekt fehlt die Firestore-Datenbank (Firestore Database, «Datenbank erstellen»).';
    if (st === 'PERMISSION_DENIED' || r.status === 403) return 'Die Sicherheitsregeln der Datenbank verweigern den Zugriff. Setze die Regeln aus der Anleitung ein.';
    if (st === 'NOT_FOUND' || r.status === 404) return 'Das Firebase-Projekt oder seine Datenbank wurde nicht gefunden. Prüfe die Projekt-ID.';
    if (st === 'UNAUTHENTICATED' || r.status === 401) return 'Die Datenbank nimmt die Anmeldung nicht an. Gehören API-Schlüssel und Projekt-ID zum selben Firebase-Projekt?';
    if (st === 'RESOURCE_EXHAUSTED' || r.status === 429) return 'Das kostenlose Kontingent der Datenbank ist für heute aufgebraucht.';
    if (r.status >= 500) return 'Die Datenbank ist im Moment nicht erreichbar.';
    return 'Die Datenbank meldet einen Fehler' + (/^[A-Z_]{3,40}$/.test(st) ? ' (' + st + ')' : ' (HTTP ' + r.status + ')') + '.';
  }

  /* ---------- Firebase: Verbindung, Sitzung, Token ---------- */
  function validConfig(c) {
    return !!c && typeof c.apiKey === 'string' && /^[A-Za-z0-9_-]{20,100}$/.test(c.apiKey) &&
      typeof c.projectId === 'string' && /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(c.projectId);
  }
  function readConfig() {
    if (ARTIFACT) return null;
    var c = (window.ALPINAV_CONFIG && window.ALPINAV_CONFIG.firebase) || null;
    if (validConfig(c)) return { apiKey: c.apiKey, projectId: c.projectId, source: 'file' };
    var d = store.get('firebase', null);
    if (validConfig(d)) return { apiKey: d.apiKey, projectId: d.projectId, source: 'device' };
    return null;
  }
  function readSession() {
    var s = cfg ? store.get('session', null) : null;
    return s && typeof s.uid === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(s.uid) && typeof s.refreshToken === 'string' && s.refreshToken &&
      s.project === cfg.projectId ? { uid: s.uid, email: String(s.email || ''), refreshToken: s.refreshToken, project: s.project } : null;
  }
  var cfg = readConfig(), session = readSession();
  var idToken = '', idExp = 0, refreshing = null;
  var remote = null;                       // aktiver Online-Speicher: { kind, uid, where, tag, list(), put(route), del(id) }
  var status = { kind: 'idle', text: '', at: 0 };
  var keyParam = function () { return '?key=' + encodeURIComponent(cfg.apiKey); };
  var JSON_HEAD = { 'Content-Type': 'application/json' };

  function setToken(tok, expiresIn) { idToken = tok; idExp = Date.now() + (parseInt(expiresIn, 10) || 3600) * 1000 - 90000; }
  /* Sitzung ist nicht mehr gültig (Passwort geändert, Konto gesperrt oder gelöscht): abmelden, Routen bleiben auf dem Gerät */
  function expire() {
    session = null; idToken = ''; idExp = 0; remote = null; store.remove('session');
    status = { kind: 'warn', text: EXPIRED, at: Date.now() };
    render(); L.emit('routes-changed'); L.emit('account');
  }
  function token(force) {
    if (!session || !cfg) return Promise.reject(fail('signedout', 'Nicht angemeldet.'));
    if (!force && idToken && Date.now() < idExp) return Promise.resolve(idToken);
    if (refreshing) return refreshing;
    var mine = session;
    refreshing = request(STS + keyParam(), { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(mine.refreshToken) }).then(function (r) {
      refreshing = null;
      if (session !== mine) throw fail('signedout', 'Nicht angemeldet.');
      if (!r.ok) {
        if (/^(TOKEN_EXPIRED|USER_DISABLED|USER_NOT_FOUND|INVALID_REFRESH_TOKEN|MISSING_REFRESH_TOKEN|PROJECT_NUMBER_MISMATCH)$/.test(authCode(r))) { expire(); throw fail('expired', EXPIRED); }
        throw fail('auth', authText(r));
      }
      if (!r.body.id_token) throw fail('auth', 'Unerwartete Antwort des Anmeldedienstes.');
      setToken(r.body.id_token, r.body.expires_in);
      if (r.body.refresh_token && r.body.refresh_token !== mine.refreshToken) { mine.refreshToken = r.body.refresh_token; store.set('session', mine); }
      return idToken;
    }, function (e) { refreshing = null; throw e; });
    return refreshing;
  }

  /* ---------- Firebase: Routen in Firestore unter users/{uid}/routes/{id} ---------- */
  function docsUrl(tail) {
    return FS + encodeURIComponent(cfg.projectId) + '/databases/(default)/documents/users/' + encodeURIComponent(session.uid) + '/routes' + (tail || '');
  }
  function fsCall(method, tail, body, retried) {
    return token(retried).then(function (t) {
      var head = { Authorization: 'Bearer ' + t };
      if (body) head['Content-Type'] = 'application/json';
      return request(docsUrl(tail), { method: method, headers: head, body: body ? JSON.stringify(body) : undefined });
    }).then(function (r) {
      if (r.ok) return r.body;
      if (r.status === 401 && !retried) return fsCall(method, tail, body, true);      // Token frisch holen und einmal wiederholen
      throw fail('store', storeText(r));
    });
  }
  /* Ein Aufruf der Datenbank mit der Anmeldung dieses Kontos, für andere Teile der App (Live-Standort, share.js).
   * path: der Teil nach documents/. Fehler tragen kind und, bei einer Antwort, status. */
  function fsRequest(method, path, body, retried) {
    if (!session || !cfg) return Promise.reject(fail('signedout', 'Nicht angemeldet.'));
    return token(retried).then(function (t) {
      var head = { Authorization: 'Bearer ' + t };
      if (body) head['Content-Type'] = 'application/json';
      return request(FS + encodeURIComponent(cfg.projectId) + '/databases/(default)/documents/' + path, { method: method, headers: head, body: body ? JSON.stringify(body) : undefined });
    }).then(function (r) {
      if (r.ok) return r.body;
      if (r.status === 401 && !retried) return fsRequest(method, path, body, true);
      var e = fail('store', storeText(r)); e.status = r.status; throw e;
    });
  }
  function firebaseBackend(s) {
    return { kind: 'firebase', uid: s.uid, where: 'in deinem Konto', tag: 'Konto',
      list: function () {
        var out = [];
        var page = function (tok, n) {
          return fsCall('GET', '?pageSize=300' + (tok ? '&pageToken=' + encodeURIComponent(tok) : '')).then(function (b) {
            (b.documents || []).forEach(function (d) {
              var id = String(d.name || '').split('/').pop(), f = d.fields || {};
              var r = cleanRoute(parse(f.json && f.json.stringValue));
              if (!r || !ID_RE.test(id)) return;
              r.id = id; if (f.updated && isFinite(f.updated.integerValue)) r.updated = Math.round(+f.updated.integerValue);
              out.push(r);
            });
            if (b.nextPageToken && n < 6) return page(b.nextPageToken, n + 1);
            return out;
          });
        };
        return page('', 0);
      },
      put: function (r) {
        return fsCall('PATCH', '/' + encodeURIComponent(r.id), { fields: { name: { stringValue: r.name }, updated: { integerValue: String(r.updated) }, json: { stringValue: JSON.stringify(plain(r)) } } });
      },
      del: function (id) { return fsCall('DELETE', '/' + encodeURIComponent(id)); } };
  }

  /* ---------- Artefakt: persönlicher Speicher ---------- */
  var artifactState = ARTIFACT ? 'wait' : 'off';      // wait | on | off
  function dbText(e) {
    var c = e && e.code;
    if (c === 'quota_exceeded') return 'Der Speicher des Artefakts ist voll.';
    if (c === 'invalid_argument') return 'Dir fehlt in diesem Artefakt das Schreibrecht, darum bleibt die Route nur in diesem Fenster.';
    return 'Der Speicher des Artefakts ist im Moment nicht erreichbar.';
  }
  function limited(promise, ms) {
    return new Promise(function (resolve, reject) {
      var t = setTimeout(function () { reject({ code: 'unavailable' }); }, ms);
      promise.then(function (v) { clearTimeout(t); resolve(v); }, function (e) { clearTimeout(t); reject(e); });
    });
  }
  function artifactBackend(db, uid) {
    var col = db.collection('data/users/' + uid);
    var wrap = function (p) { return limited(p, 12000).then(null, function (e) { throw fail('store', dbText(e)); }); };
    return { kind: 'artifact', uid: 'a:' + uid, where: 'in deinem persönlichen Speicher dieses Artefakts', tag: 'Gesichert',
      list: function () {
        return wrap(col.limit(1000).get()).then(function (snap) {
          var out = [];
          (snap.docs || []).forEach(function (d) {
            if (!d.exists || d.id.slice(0, 2) !== 'r-') return;
            var b = d.data() || {}, r = cleanRoute(b.route);
            if (!r || !ID_RE.test(d.id.slice(2))) return;
            r.id = d.id.slice(2); if (isFinite(b.updated)) r.updated = Math.round(+b.updated);
            out.push(r);
          });
          return out;
        });
      },
      put: function (r) { return wrap(col.doc('r-' + r.id).set({ v: 1, name: r.name, updated: r.updated, route: plain(r) })); },
      del: function (id) { return wrap(col.doc('r-' + id).delete()); } };
  }
  function connectArtifact() {
    var c = window.claude;
    if (!c || typeof c.use !== 'function') { artifactState = 'off'; render(); return; }
    Promise.all([c.use('db'), c.use('user')]).then(function (res) {
      var db = res[0], user = res[1];
      if (!db || !user) return null;
      return user.id().then(function (id) { return id && /^[A-Za-z0-9_.~:@+-]{1,180}$/.test(id) ? artifactBackend(db, id) : null; });
    }).then(function (be) {
      artifactState = be ? 'on' : 'off';
      remote = be; render(); L.emit('account');
      if (be) sync();
    }, function () { artifactState = 'off'; render(); });
  }

  /* ---------- Abgleich zwischen Gerät und Online-Speicher ---------- */
  var syncing = null, again = false;
  function setStatus(kind, text) { status = { kind: kind, text: text || '', at: Date.now() }; card(); }
  function sync() {
    if (!remote) return Promise.resolve(false);
    if (syncing) { again = true; return syncing; }
    var be = remote, errors = [];
    setStatus('busy', 'Abgleich läuft …');
    syncing = be.list().then(function (docs) {
      if (remote !== be) return false;
      var cloud = {}, jobs = [], dirty = false;
      docs.forEach(function (d) { cloud[d.id] = d; });
      // 1. Auf diesem Gerät gelöscht: auch online löschen, ausser die Route wurde dort seither geändert
      Object.keys(gone).forEach(function (id) {
        var g = gone[id]; if (g.uid !== be.uid) return;
        var d = cloud[id];
        if (!d || d.updated > g.at) { delete gone[id]; return; }
        delete cloud[id];
        jobs.push(function () { return be.del(id).then(function () { delete gone[id]; }, function (e) { errors.push(textOf(e)); }); });
      });
      // 2. Beide Seiten vergleichen: der neuere Stand gilt
      var here = {};
      routes.forEach(function (r) { here[r.id] = r; });
      Object.keys(cloud).forEach(function (id) {
        var d = cloud[id], loc = here[id];
        d.cloud = be.uid;
        if (!loc) { if (routes.length < MAX_ROUTES) { routes.push(d); dirty = true; } return; }
        if (d.updated > loc.updated) { routes[find(id)] = d; dirty = true; }
        else if (d.updated === loc.updated) { if (loc.cloud !== be.uid) { loc.cloud = be.uid; dirty = true; } }
        else jobs.push(upload(loc));
      });
      routes.slice().forEach(function (r) {
        if (cloud[r.id] || docs.some(function (d) { return d.id === r.id; })) return;
        if (r.cloud === be.uid) { routes.splice(find(r.id), 1); dirty = true; }       // auf einem anderen Gerät gelöscht
        else jobs.push(upload(r));                                                      // neu auf diesem Gerät
      });
      function upload(r) {
        return function () {
          var stamp = r.updated;
          return be.put(r).then(function () { var i = find(r.id); if (remote === be && i >= 0 && routes[i].updated === stamp) { routes[i].cloud = be.uid; dirty = true; } },
            function (e) { errors.push(textOf(e)); });
        };
      }
      return jobs.reduce(function (chain, job) { return chain.then(function () { return remote === be ? job() : null; }); }, Promise.resolve()).then(function () {
        store.set('gone', gone);
        if (dirty) persist();
        if (remote !== be) return false;
        if (errors.length) setStatus('warn', 'Der Abgleich ist unvollständig: ' + errors[0]);
        else setStatus('ok', '');
        return !errors.length;
      });
    }).then(function (ok) { syncing = null; if (again) { again = false; return sync(); } return ok; },
      function (e) {
        syncing = null; again = false;
        if (remote === be) setStatus('warn', e && e.kind === 'net' ? 'Kein Abgleich möglich: keine Verbindung. Die Routen bleiben auf dem Gerät und werden später abgeglichen.' : 'Der Abgleich ist fehlgeschlagen: ' + textOf(e));
        return false;
      });
    return syncing;
  }

  /* ---------- Routen: Liste, Speichern, Löschen ---------- */
  function listRoutes() {
    return routes.slice().sort(function (a, b) { return b.updated - a.updated; }).map(function (r) {
      var c = plain(r); c.cloud = !!(remote && r.cloud === remote.uid); return c;
    });
  }
  function saveRoute(o) {
    var r = cleanRoute(o);
    if (!r) return Promise.reject(new Error('Die Route ist unvollständig.'));
    r.updated = Date.now(); r.cloud = '';
    var i = find(r.id);
    if (i < 0 && routes.length >= MAX_ROUTES) return Promise.reject(new Error('Mehr als ' + MAX_ROUTES + ' Routen lassen sich nicht speichern. Lösche zuerst alte Routen.'));
    if (i >= 0) routes[i] = r; else routes.push(r);
    delete gone[r.id]; store.set('gone', gone);
    persist(); card();
    if (!remote) return Promise.resolve({ cloud: false, error: '', where: '' });
    var be = remote;
    return be.put(r).then(function () {
      var k = find(r.id);
      if (remote === be && k >= 0 && routes[k].updated === r.updated) { routes[k].cloud = be.uid; persist(); card(); }
      return { cloud: true, error: '', where: be.where };
    }, function (e) { return { cloud: false, error: textOf(e), where: be.where }; });
  }
  function removeRoute(id) {
    var i = find(id);
    if (i < 0) return Promise.resolve();
    var r = routes.splice(i, 1)[0];
    if (r.cloud) { gone[id] = { uid: r.cloud, at: Date.now() }; store.set('gone', gone); }
    persist(); card();
    if (!remote || r.cloud !== remote.uid) return Promise.resolve();
    var be = remote;
    return be.del(id).then(function () { delete gone[id]; store.set('gone', gone); }, function () { /* bleibt vorgemerkt und wird beim nächsten Abgleich gelöscht */ });
  }

  /* ---------- Firebase: Anmelden, Abmelden, Passwort, Löschen ---------- */
  function begin(b, fallbackEmail) {
    if (!b.localId || !b.refreshToken || !b.idToken) throw fail('auth', 'Unerwartete Antwort des Anmeldedienstes.');
    session = { uid: String(b.localId), email: String(b.email || fallbackEmail || ''), refreshToken: String(b.refreshToken), project: cfg.projectId };
    store.set('session', session);
    setToken(b.idToken, b.expiresIn);
    // Routen eines anderen Kontos gehören nicht auf dieses Gerät, sie liegen dort im Konto
    var mine = routes.filter(function (r) { return !r.cloud || r.cloud === session.uid; });
    if (mine.length !== routes.length) { routes = mine; persist(); }
    remote = firebaseBackend(session);
    status = { kind: 'busy', text: 'Abgleich läuft …', at: Date.now() };
    L.emit('account');
  }
  function credentials(name, email, password) {
    return request(IDT + name + keyParam(), { method: 'POST', headers: JSON_HEAD, body: JSON.stringify({ email: email, password: password, returnSecureToken: true }) })
      .then(function (r) { if (!r.ok) throw fail('auth', authText(r)); return r.body; });
  }
  function signIn(email, password, create) {
    if (!cfg) return Promise.reject(fail('config', 'Es ist kein Firebase-Projekt verbunden.'));
    return credentials(create ? 'signUp' : 'signInWithPassword', email, password).then(function (b) {
      begin(b, email);
      return sync().then(function () { return session; });
    });
  }
  function signOut() {
    var kept = routes.filter(function (r) { return !r.cloud; }), removed = routes.length - kept.length;
    session = null; idToken = ''; idExp = 0; remote = null; store.remove('session');
    routes = kept; status = { kind: 'idle', text: '', at: 0 };
    persist(); L.emit('account');
    return { removed: removed, kept: kept.length };
  }
  function resetPassword(email) {
    if (!cfg) return Promise.reject(fail('config', 'Es ist kein Firebase-Projekt verbunden.'));
    return request(IDT + 'sendOobCode' + keyParam(), { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Firebase-Locale': 'de' },
      body: JSON.stringify({ requestType: 'PASSWORD_RESET', email: email }) }).then(function (r) {
      if (r.ok || authCode(r) === 'EMAIL_NOT_FOUND') return true;       // nicht verraten, ob es die Adresse gibt
      throw fail('auth', authText(r));
    });
  }
  /* Konto samt Routen im Konto löschen. Das Passwort wird nochmals verlangt, die Kopien auf dem Gerät bleiben. */
  function deleteAccount(password) {
    if (!session) return Promise.reject(fail('signedout', 'Nicht angemeldet.'));
    var me = session, be = remote;
    return credentials('signInWithPassword', me.email, password).then(function (b) {
      if (String(b.localId) !== me.uid || session !== me) throw fail('auth', 'Die Anmeldung passt nicht zu diesem Konto.');
      setToken(b.idToken, b.expiresIn);
      return be.list().then(function (docs) {
        return docs.reduce(function (chain, d) { return chain.then(function () { return be.del(d.id); }); }, Promise.resolve());
      }).then(function () {
        return request(IDT + 'delete' + keyParam(), { method: 'POST', headers: JSON_HEAD, body: JSON.stringify({ idToken: b.idToken }) });
      }).then(function (r) {
        if (!r.ok) throw fail('auth', authText(r));
        routes.forEach(function (x) { if (x.cloud === me.uid) x.cloud = ''; });
        Object.keys(gone).forEach(function (id) { if (gone[id].uid === me.uid) delete gone[id]; });
        store.set('gone', gone);
        session = null; idToken = ''; idExp = 0; remote = null; store.remove('session');
        status = { kind: 'idle', text: '', at: 0 };
        persist(); L.emit('account');
        return true;
      });
    });
  }
  function connect(apiKey, projectId) {        // Angaben aus der Firebase-Konsole auf diesem Gerät merken
    var c = { apiKey: String(apiKey || '').trim(), projectId: String(projectId || '').trim() };
    if (!validConfig(c)) return Promise.reject(fail('config', 'Die Angaben sehen nicht richtig aus. Der API-Schlüssel beginnt meist mit «AIza», die Projekt-ID besteht aus Kleinbuchstaben, Ziffern und Bindestrichen.'));
    // Probe: eine Anmeldung, die es nicht gibt. Ein gültiger Schlüssel antwortet mit «unbekannt», ein falscher mit einem Schlüsselfehler.
    return request(IDT + 'signInWithPassword?key=' + encodeURIComponent(c.apiKey), { method: 'POST', headers: JSON_HEAD,
      body: JSON.stringify({ email: 'verbindungstest@alpinav.invalid', password: 'x'.repeat(12), returnSecureToken: false }) }).then(function (r) {
      var code = authCode(r);
      if (r.ok || !/^(EMAIL_NOT_FOUND|INVALID_PASSWORD|INVALID_LOGIN_CREDENTIALS|INVALID_EMAIL|TOO_MANY_ATTEMPTS_TRY_LATER)$/.test(code)) throw fail('config', r.ok ? 'Unerwartete Antwort des Anmeldedienstes.' : authText(r));
      store.set('firebase', c);
      cfg = { apiKey: c.apiKey, projectId: c.projectId, source: 'device' };
      session = null; remote = null; L.emit('account');
      return true;
    });
  }
  function disconnect() {
    if (session) signOut();
    store.remove('firebase'); cfg = readConfig(); session = null; remote = null; L.emit('account');
  }

  /* ---------- Sicherung als Datei ---------- */
  function backupText() {
    return JSON.stringify({ app: 'AlpiNav', kind: 'routes', version: 1, exported: new Date().toISOString(), routes: routes.map(plain) }, null, 1);
  }
  function restore(text) {             // Sicherung einlesen: neuere Stände gewinnen, nichts wird gelöscht
    var j = parse(text), list = Array.isArray(j) ? j : (j && Array.isArray(j.routes) ? j.routes : (j && Array.isArray(j.wps) ? [j] : null));
    if (!list) throw new Error('Die Datei enthält keine Routen von AlpiNav.');
    var added = 0, updated = 0, skipped = 0;
    list.slice(0, 500).forEach(function (o) {
      var r = cleanRoute(o); if (!r) { skipped++; return; }
      r.cloud = '';
      var i = find(r.id);
      if (i < 0) { if (routes.length >= MAX_ROUTES) { skipped++; return; } routes.push(r); added++; }
      else if (r.updated > routes[i].updated) { routes[i] = r; updated++; }
    });
    if (added || updated) { persist(); card(); if (remote) sync(); }
    return { added: added, updated: updated, skipped: skipped };
  }

  /* ---------- Bedienfeld «Konto» ---------- */
  var ui = { mode: 'in', busy: false };
  function say(kind, text) {
    var f = $('acct-feedback'); if (!f) return;
    if (!text) { f.hidden = true; f.textContent = ''; return; }
    f.hidden = false; f.className = 'feedback' + (kind ? ' ' + kind : ''); f.textContent = text;
  }
  function plural(n, one, many) { return int(n) + ' ' + (n === 1 ? one : many); }
  function card() {
    var c = $('acct-card'); if (!c) return;
    clear(c);
    var n = routes.length, open = remote ? routes.filter(function (r) { return r.cloud !== remote.uid; }).length : 0;
    var title, lines = [];
    if (ARTIFACT) {
      title = 'Persönlicher Speicher';
      if (artifactState === 'wait') lines.push('Der Speicher wird verbunden …');
      else if (artifactState === 'on') lines.push('Deine Routen liegen in deinem persönlichen Speicher dieses Artefakts. Er gehört zu deinem Konto bei claude.ai, andere sehen ihn nicht.');
      else lines.push('Hier bleiben Routen nur in diesem Browserfenster. Die Online-Fassung von AlpiNav bietet ein Konto mit E-Mail-Login.');
      lines.push(plural(n, 'Route', 'Routen') + ' gespeichert.');
    } else if (!cfg) {
      title = 'Routen auf diesem Gerät';
      lines.push(plural(n, 'Route liegt', 'Routen liegen') + ' in diesem Browser. Für ein Konto mit E-Mail-Login und den Abgleich zwischen deinen Geräten braucht AlpiNav ein kostenloses Firebase-Projekt.');
    } else if (!session) {
      title = 'Nicht angemeldet';
      lines.push('Mit einem Konto liegen deine Routen auch online und sind auf allen deinen Geräten da.');
      if (n) lines.push(plural(n, 'Route liegt', 'Routen liegen') + ' auf diesem Gerät. Beim Anmelden ' + (n === 1 ? 'wird sie' : 'werden sie') + ' ins Konto übernommen.');
    } else {
      title = session.email || 'Angemeldet';
      lines.push(plural(n, 'Route', 'Routen') + (open ? ', davon ' + int(open) + ' noch nicht im Konto' : ' im Konto') + '.');
    }
    if (remote || status.kind === 'warn') {
      if (status.kind === 'busy') lines.push(status.text);
      else if (status.kind === 'warn') lines.push(status.text);
      else if (status.kind === 'ok') lines.push('Zuletzt abgeglichen um ' + L.localClock(status.at) + ' Uhr.');
    }
    c.appendChild(el('strong', { text: title }));
    lines.forEach(function (t, i) { c.appendChild(el('p', { class: i === lines.length - 1 && status.kind === 'warn' && (remote || !session) ? 'bad' : null, text: t })); });
  }
  function field(label, input, hint) { return el('label', null, [label, input, hint ? el('small', { class: 'muted', text: hint }) : null]); }
  function busy(form, on) {
    ui.busy = on;
    Array.prototype.forEach.call(form.querySelectorAll('button, input'), function (n) { n.disabled = on; });
  }
  function run(form, promise, done) {
    busy(form, true); say('', 'Einen Moment …');
    promise.then(function (v) { busy(form, false); done(v); }, function (e) { busy(form, false); say('bad', textOf(e)); });
  }
  function loginForm() {
    var create = ui.mode === 'new';
    var mail = el('input', { type: 'email', name: 'email', autocomplete: 'username', required: '', maxlength: '200', inputmode: 'email', spellcheck: 'false', autocapitalize: 'off' });
    var pw = el('input', { type: 'password', name: 'password', autocomplete: create ? 'new-password' : 'current-password', required: '', maxlength: '200' });
    var pw2 = create ? el('input', { type: 'password', name: 'password2', autocomplete: 'new-password', required: '', maxlength: '200' }) : null;
    var seg = el('div', { class: 'seg compact', role: 'group', 'aria-label': 'Anmelden oder Konto erstellen' }, [
      el('button', { type: 'button', 'aria-pressed': String(!create), text: 'Anmelden', onclick: function () { if (ui.mode !== 'in') { ui.mode = 'in'; render(); } } }),
      el('button', { type: 'button', 'aria-pressed': String(create), text: 'Neues Konto', onclick: function () { if (ui.mode !== 'new') { ui.mode = 'new'; render(); } } })]);
    var form = el('form', { class: 'auth', id: 'acct-form', novalidate: '' }, [seg,
      field('E-Mail-Adresse', mail), field('Passwort', pw, create ? 'Mindestens 8 Zeichen. Nimm eines, das du sonst nirgends brauchst.' : null),
      pw2 ? field('Passwort wiederholen', pw2) : null,
      el('div', { class: 'row' }, [el('button', { class: 'btn primary', type: 'submit', text: create ? 'Konto erstellen' : 'Anmelden' }),
        create ? null : el('button', { class: 'btn ghost', type: 'button', id: 'acct-reset', text: 'Passwort vergessen?' })])]);
    form.addEventListener('submit', function (ev) {
      ev.preventDefault(); if (ui.busy) return;
      var e = mail.value.trim(), p = pw.value;
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) { say('warn', 'Bitte eine gültige E-Mail-Adresse eingeben.'); mail.focus(); return; }
      if (!p) { say('warn', 'Bitte das Passwort eingeben.'); pw.focus(); return; }
      if (create && p.length < 8) { say('warn', 'Das Passwort braucht mindestens 8 Zeichen.'); pw.focus(); return; }
      if (create && p !== pw2.value) { say('warn', 'Die beiden Passwörter stimmen nicht überein.'); pw2.focus(); return; }
      run(form, signIn(e, p, create), function () {
        ui.mode = 'in'; render();
        say(status.kind === 'warn' ? 'warn' : 'good', (create ? 'Konto erstellt. ' : 'Angemeldet. ') + (status.kind === 'warn' ? status.text : 'Deine Routen sind abgeglichen.'));
      });
    });
    var reset = form.querySelector('#acct-reset');
    if (reset) reset.addEventListener('click', function () {
      var e = mail.value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) { say('warn', 'Gib oben deine E-Mail-Adresse ein, dann schickt dir Firebase einen Link zum Zurücksetzen.'); mail.focus(); return; }
      run(form, resetPassword(e), function () { say('good', 'Falls es zu dieser Adresse ein Konto gibt, ist eine E-Mail mit einem Link zum Zurücksetzen unterwegs. Schau auch im Spam-Ordner nach.'); });
    });
    return form;
  }
  function sessionBox() {
    var box = el('div', { class: 'auth' });
    box.appendChild(el('div', { class: 'row', style: 'margin-top:0' }, [
      el('button', { class: 'btn', type: 'button', id: 'acct-sync', text: 'Jetzt abgleichen', onclick: function () {
        say('', ''); sync().then(function (ok) { say(ok ? 'good' : 'warn', ok ? 'Abgeglichen.' : status.text); });
      } }),
      el('button', { class: 'btn', type: 'button', id: 'acct-out', text: 'Abmelden', onclick: function () {
        var res = signOut(); render();
        say('', 'Abgemeldet. Die Routen aus dem Konto sind von diesem Gerät entfernt und beim nächsten Anmelden wieder da.' +
          (res.kept ? ' ' + plural(res.kept, 'Route, die noch nicht im Konto lag, bleibt', 'Routen, die noch nicht im Konto lagen, bleiben') + ' auf dem Gerät.' : ''));
      } })]));
    var pw = el('input', { type: 'password', name: 'password', autocomplete: 'current-password', maxlength: '200' });
    var form = el('form', { class: 'auth', id: 'acct-delete', novalidate: '' }, [
      el('p', { class: 'small', style: 'margin:0', text: 'Löscht das Konto und alle Routen, die darin gespeichert sind. Das lässt sich nicht rückgängig machen. Die Kopien auf diesem Gerät bleiben erhalten.' }),
      field('Passwort zur Bestätigung', pw),
      el('div', { class: 'row', style: 'margin-top:0' }, [el('button', { class: 'btn danger', type: 'submit', text: 'Konto endgültig löschen' })])]);
    form.addEventListener('submit', function (ev) {
      ev.preventDefault(); if (ui.busy) return;
      if (!pw.value) { say('warn', 'Bitte das Passwort eingeben.'); pw.focus(); return; }
      run(form, deleteAccount(pw.value), function () { render(); say('good', 'Das Konto und die darin gespeicherten Routen sind gelöscht. Die Routen bleiben als Kopie auf diesem Gerät.'); });
    });
    box.appendChild(el('details', { class: 'fold' }, [el('summary', { text: 'Konto löschen' }), form]));
    return box;
  }
  /* Sicherheitsregeln für Firestore: jede Person liest und schreibt nur unter ihrer eigenen Kennung */
  /* Regeln: eigene Routen nur für die eigene Person; ein geteilter Live-Standort (shares/{Kennung}) ist ohne Anmeldung lesbar, aber nur
   * einzeln mit seiner Kennung und nur bis zu seinem Ende; schreiben darf ihn nur, wer ihn angelegt hat, mit einem Ende in höchstens 12 Stunden */
  var RULES = ["rules_version = '2';", 'service cloud.firestore {', '  match /databases/{database}/documents {', '    match /users/{uid}/{document=**} {',
    '      allow read, write: if request.auth != null && request.auth.uid == uid;', '    }',
    '    match /shares/{id} {',
    '      function valid(d) {',
    "        return d.keys().hasOnly(['v', 'owner', 'name', 'lat', 'lon', 'acc', 'alt', 'at', 'seen', 'until'])",
    '          && d.owner == request.auth.uid && d.name is string && d.name.size() <= 40 && d.until is timestamp;',
    '      }',
    '      allow get: if resource.data.until > request.time;',
    '      allow create: if request.auth != null && valid(request.resource.data) && request.resource.data.until > request.time',
    "        && request.resource.data.until < request.time + duration.value(725, 'm');",
    '      allow update: if request.auth != null && resource.data.owner == request.auth.uid && resource.data.until > request.time',
    '        && valid(request.resource.data) && request.resource.data.until == resource.data.until;',
    '      allow delete: if request.auth != null && resource.data.owner == request.auth.uid;',
    '    }',
    '  }', '}'].join('\n');
  function setupBox() {
    var key = el('input', { type: 'text', name: 'apiKey', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', maxlength: '100', placeholder: 'AIza…' });
    var pid = el('input', { type: 'text', name: 'projectId', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', maxlength: '30', placeholder: 'mein-projekt-12345' });
    var form = el('form', { class: 'auth', id: 'acct-setup', novalidate: '' }, [
      el('ol', { class: 'steps' }, [
        el('li', null, ['In der ', el('a', { href: 'https://console.firebase.google.com/', target: '_blank', rel: 'noopener', text: 'Firebase-Konsole' }), ' ein Projekt anlegen. Der kostenlose Tarif genügt, Google Analytics braucht es nicht.']),
        el('li', { text: 'Unter «Authentication» (im Bereich «Security») im Register «Sign-in method» den Anbieter «Email/Password» einschalten und speichern.' }),
        el('li', { text: 'Unter «Firestore» (im Bereich «Databases & Storage») eine Datenbank erstellen: Standort in Europa, zum Beispiel europe-west6 (Zürich), und «Production mode».' }),
        el('li', null, ['Im Register «Rules» der Datenbank diese Regeln einsetzen und veröffentlichen. Damit sieht jede Person nur ihre eigenen Routen, und ein geteilter Live-Standort ist nur über seinen Link lesbar, solange die Freigabe läuft.',
          el('pre', { class: 'rules', id: 'acct-rules', tabindex: '0', text: RULES }),
          el('button', { class: 'btn', type: 'button', id: 'acct-rules-copy', text: 'Regeln kopieren', onclick: function () {
            L.copyText(RULES).then(function (ok) { say(ok ? 'good' : 'warn', ok ? 'Die Regeln sind in der Zwischenablage.' : 'Kopieren ist hier nicht möglich. Markiere die Regeln von Hand.'); });
          } })]),
        el('li', { text: 'In den Projekteinstellungen («Project settings», Abschnitt «Your apps») eine Web-App hinzufügen und von dort «apiKey» und «projectId» hier eintragen.' })]),
      field('API-Schlüssel (apiKey)', key), field('Projekt-ID (projectId)', pid),
      el('p', { class: 'small muted', style: 'margin:0', text: 'Beide Angaben sind öffentliche Kennungen und kein Passwort. Sie werden nur in diesem Browser gespeichert.' }),
      el('div', { class: 'row', style: 'margin-top:0' }, [el('button', { class: 'btn primary', type: 'submit', text: 'Verbindung prüfen und speichern' })])]);
    form.addEventListener('submit', function (ev) {
      ev.preventDefault(); if (ui.busy) return;
      run(form, connect(key.value, pid.value), function () { render(); say('good', 'Verbunden. Jetzt kannst du ein Konto erstellen oder dich anmelden.'); });
    });
    return el('details', { class: 'fold', id: 'acct-setup-fold' }, [el('summary', { text: 'Firebase-Projekt verbinden' }), form]);
  }
  function backupBox() {
    var file = el('input', { type: 'file', id: 'acct-restore', class: 'visually-hidden', accept: '.json,application/json' });
    file.addEventListener('change', function () {
      var f = file.files && file.files[0]; if (!f) return;
      if (f.size > 5 * 1024 * 1024) { say('bad', 'Die Datei ist zu gross für eine Sicherung.'); file.value = ''; return; }
      var rd = new FileReader();
      rd.onload = function () {
        try {
          var res = restore(String(rd.result || ''));
          say(res.added || res.updated ? 'good' : '', res.added || res.updated ? plural(res.added, 'Route', 'Routen') + ' neu, ' + int(res.updated) + ' aktualisiert' + (res.skipped ? ', ' + int(res.skipped) + ' übersprungen' : '') + '.'
            : 'Die Sicherung enthält nichts Neues.');
        } catch (e) { say('bad', textOf(e)); }
        file.value = '';
      };
      rd.onerror = function () { say('bad', 'Die Datei konnte nicht gelesen werden.'); file.value = ''; };
      rd.readAsText(f);
    });
    return el('div', null, [
      el('h2', { text: 'Sicherung' }),
      el('p', { class: 'small', text: 'Alle gespeicherten Routen in eine Datei schreiben oder aus einer Sicherung zurückholen. Beim Einlesen wird nichts gelöscht.' }),
      el('div', { class: 'row' }, [
        el('button', { class: 'btn', type: 'button', id: 'acct-backup', text: 'Routen sichern', onclick: function () {
          if (!routes.length) { say('warn', 'Es gibt noch keine gespeicherte Route.'); return; }
          var name = 'alpinav-routen-' + new Date().toISOString().slice(0, 10) + '.json';
          L.saveFile(name, backupText(), 'application/json').then(function (saved) { say(saved ? 'good' : 'bad', saved ? 'Sicherung ' + saved + ' erstellt.' : 'Die Datei konnte nicht gespeichert werden.'); });
        } }),
        file, el('label', { class: 'btn', for: 'acct-restore', text: 'Sicherung einlesen' })])]);
  }
  function render() {
    var box = $('acct-box'); if (!box) return;
    clear(box);
    box.appendChild(el('div', { class: 'acct-card', id: 'acct-card' }));
    var body = el('div', { style: 'margin-top:12px' });
    if (!ARTIFACT) {
      if (!cfg) body.appendChild(setupBox());
      else if (!session) body.appendChild(loginForm());
      else body.appendChild(sessionBox());
    }
    box.appendChild(body);
    box.appendChild(el('div', { class: 'feedback', id: 'acct-feedback', role: 'status', hidden: '' }));
    box.appendChild(backupBox());
    var notes = el('div', null, [el('h2', { text: 'Was wo gespeichert wird' })]);
    if (ARTIFACT) {
      notes.appendChild(el('p', { class: 'small', text: 'Routen liegen im Speicher dieses Artefakts bei claude.ai, in einem Bereich, den nur du lesen kannst. Die App selber sammelt keine Daten.' }));
    } else {
      notes.appendChild(el('p', { class: 'small', text: 'Ohne Konto bleibt alles in diesem Browser. Mit einem Konto speichert Firebase (Google) deine E-Mail-Adresse und ein verschlüsseltes Abbild des Passworts, deine Routen liegen in der Datenbank des Projekts und sind durch die Sicherheitsregeln nur für dich lesbar. AlpiNav selber sieht dein Passwort nie im Klartext gespeichert und sammelt keine Daten.' }));
      if (cfg) notes.appendChild(el('p', { class: 'small muted', text: 'Verbunden mit dem Firebase-Projekt ' + cfg.projectId + (cfg.source === 'device' ? ' (auf diesem Gerät eingetragen).' : '.') }));
      if (cfg && cfg.source === 'device') {
        notes.appendChild(el('div', { class: 'row', style: 'margin-top:0' }, [el('button', { class: 'btn ghost', type: 'button', id: 'acct-disconnect', text: 'Verbindung zum Projekt entfernen', onclick: function () {
          disconnect(); render(); say('', 'Die Verbindung ist entfernt. Routen, die nur auf diesem Gerät lagen, sind noch da.');
        } })]));
      }
    }
    box.appendChild(notes);
    card();
  }

  /* ---------- Start ---------- */
  function start() {
    render();
    L.on('routes-changed', card);
    if (ARTIFACT) { connectArtifact(); return; }
    if (session) { remote = firebaseBackend(session); L.emit('account'); sync(); }
    var last = function () { return Date.now() - status.at; };
    window.addEventListener('online', function () { if (remote) sync(); });
    document.addEventListener('visibilitychange', function () { if (!document.hidden && remote && last() > 5 * 60000) sync(); });
    L.on('tab', function (id) { if (id === 'konto' && remote && !syncing && last() > 60000) sync(); });
    // Ein zweites Fenster der App hat etwas geändert: Stand neu lesen
    window.addEventListener('storage', function (ev) {
      if (ev.key === 'alpinav.routes') { routes = readRoutes(); gone = readGone(); L.emit('routes-changed'); }
      else if (ev.key === 'alpinav.session' || ev.key === 'alpinav.firebase') {
        var before = session ? session.uid : '';
        cfg = readConfig(); session = readSession(); idToken = ''; idExp = 0;
        remote = session ? firebaseBackend(session) : null;
        if ((session ? session.uid : '') !== before) { status = { kind: 'idle', text: '', at: 0 }; routes = readRoutes(); render(); L.emit('routes-changed'); L.emit('account'); }
      }
    });
  }
  L.onApp(start);

  window.AlpiAccount = {
    user: function () { return session ? { uid: session.uid, email: session.email } : (remote && remote.kind === 'artifact' ? { uid: remote.uid, email: '' } : null); },
    mode: function () { return ARTIFACT ? 'artifact' : (cfg ? 'firebase' : 'local'); },
    tag: function () { return remote ? remote.tag : 'Konto'; },
    status: function () { return { kind: status.kind, text: status.text, at: status.at }; },
    routes: { list: listRoutes, save: saveRoute, remove: removeRoute },
    sync: sync, signIn: signIn, signOut: signOut, resetPassword: resetPassword, backupText: backupText, restore: restore,
    /* für den Live-Standort (share.js): Projekt, Schlüssel und Person dieses Kontos, und ein angemeldeter Aufruf der Datenbank */
    firebase: function () { return cfg && session ? { projectId: cfg.projectId, apiKey: cfg.apiKey, uid: session.uid } : null; },
    fsRequest: fsRequest
  };
})();
