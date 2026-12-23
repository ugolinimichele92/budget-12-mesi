/**
 * Budget a 12 mesi: il "custode" dei dati di famiglia.
 *
 * Gira nel tuo account Google (Esegui come: Me) e tiene i budget come file nella
 * cartella "Budget di famiglia" del tuo Drive. I dati arrivano GIÀ CIFRATI dai
 * telefoni (cifratura end-to-end): il custode non ha le chiavi e non può leggerli.
 * Il suo compito è decidere chi può scaricare quale file cifrato:
 *   - solo le email invitate possono entrare (verifica dell'accesso Google);
 *   - ognuno riceve il proprio budget e quello comune; l'amministratore tutti;
 *   - solo l'amministratore consegna le chiavi, e solo a chiavi che ha approvato.
 *
 * Installazione: vedi README.md, sezione "Il custode su Google Apps Script".
 */

// === CONFIGURA QUI ===
// L'ID client OAuth della tua app (Google Cloud → Google Auth Platform → Client).
const CLIENT_ID = 'INCOLLA-QUI-IL-CLIENT-ID.apps.googleusercontent.com';
// Dopo quanti giorni di inattività bisogna rifare l'accesso con Google.
const SESSION_DAYS = 90;
// Avvisa via email ogni persona quando accede da un nuovo dispositivo.
const EMAIL_NEW_LOGIN = true;
// =====================

const FOLDER_NAME = 'Budget di famiglia';
const MAX_BODY = 4 * 1024 * 1024;
const MAX_ITEMS = 20000;
const LOG_KEEP = 500;

function doGet() {
  return out({ ok: true, app: 'budget-12-mesi', v: 2 });
}

function doPost(e) {
  if (!e || !e.postData || !e.postData.contents || e.postData.contents.length > MAX_BODY) return out({ ok: false, error: 'bad_request' });
  let req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return out({ ok: false, error: 'bad_request' }); }
  if (!req || typeof req !== 'object') return out({ ok: false, error: 'bad_request' });
  try { return out(handle(req)); }
  catch (err) {
    if (!err.code) console.error(err && err.stack || err);
    return out({ ok: false, error: err.code || 'server' });   // no internal details to the client
  }
}

function out(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
function fail(code) { const e = new Error(code); e.code = code; throw e; }
function props() { return PropertiesService.getScriptProperties(); }
function ownerEmail() { return Session.getEffectiveUser().getEmail().toLowerCase(); }
function str(v, max) { if (typeof v !== 'string' || v.length > max) fail('bad_input'); return v; }

function handle(req) {
  switch (req.action) {
    case 'login': return withLock(() => login(req));
    case 'sync': return withLock(() => sync(auth(req), req));
    case 'setVault': return withLock(() => setVault(auth(req), req));
    case 'invite': return withLock(() => invite(admin(auth(req)), req));
    case 'approve': return withLock(() => approve(admin(auth(req)), req));
    case 'revoke': return withLock(() => revoke(admin(auth(req)), req));
    case 'log': return readLog(admin(auth(req)));
    case 'logoutAll': return withLock(() => logoutAll(auth(req)));
    case 'logout': { const u = auth(req); props().deleteProperty('s_' + hash(req.session)); addLog(u.email, 'uscita', ''); return { ok: true }; }
  }
  fail('bad_action');
}

function withLock(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) fail('busy');
  try { return fn(); } finally { lock.releaseLock(); }
}

/* ---------- state ---------- */
function getState() { return JSON.parse(props().getProperty('state') || 'null'); }
function setState(s) { props().setProperty('state', JSON.stringify(s)); }
function getVault(email) { return JSON.parse(props().getProperty('v_' + email) || 'null'); }
function getWraps(id) { return JSON.parse(props().getProperty('k_' + id) || '{}'); }
function setWraps(id, w) { props().setProperty('k_' + id, JSON.stringify(w)); }

function readFile(id) {
  const t = DriveApp.getFileById(id).getBlob().getDataAsString();
  const d = t ? JSON.parse(t) : {};
  return { v: 2, items: Array.isArray(d.items) ? d.items : [] };
}
function writeFile(id, data) { DriveApp.getFileById(id).setContent(JSON.stringify(data)); }
function newFile(st, name) {
  const f = DriveApp.getFolderById(st.folder).createFile('Budget - ' + name + '.json', JSON.stringify({ v: 2, items: [] }), 'application/json');
  return f.getId();
}

function ensureState(ownerName) {
  let st = getState();
  if (st) return st;
  const folder = DriveApp.createFolder(FOLDER_NAME);
  st = { folder: folder.getId(), ownerName: ownerName, members: {} };
  st.common = newFile(st, 'Famiglia (comune)');
  st.ownerFile = newFile(st, ownerName);
  st.logFile = folder.createFile('Registro attività.json', '[]', 'application/json').getId();
  setState(st);
  addLog(ownerEmail(), 'creazione', 'budget di famiglia creato');
  return st;
}

/* ---------- activity log (a file in your Drive) ---------- */
function addLog(email, what, detail) {
  try {
    const st = getState();
    if (!st || !st.logFile) return;
    const f = DriveApp.getFileById(st.logFile);
    let list = [];
    try { list = JSON.parse(f.getBlob().getDataAsString() || '[]'); } catch (e) {}
    list.push({ t: Date.now(), e: email || '', a: what, d: String(detail || '').slice(0, 200) });
    if (list.length > LOG_KEEP) list = list.slice(-LOG_KEEP);
    f.setContent(JSON.stringify(list));
  } catch (e) { console.error(e); }
}
function readLog() {
  const st = getState();
  let list = [];
  try { list = JSON.parse(DriveApp.getFileById(st.logFile).getBlob().getDataAsString() || '[]'); } catch (e) {}
  return { ok: true, log: list.slice(-200).reverse() };
}

/* ---------- login & sessions ---------- */
function verify(idToken) {
  const r = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken), { muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) return null;
  const c = JSON.parse(r.getContentText());
  if (c.aud !== CLIENT_ID) return null;
  if (c.iss !== 'accounts.google.com' && c.iss !== 'https://accounts.google.com') return null;
  if (String(c.email_verified) !== 'true') return null;
  if (Number(c.exp) * 1000 < Date.now()) return null;
  return { email: String(c.email).toLowerCase(), name: String(c.given_name || c.name || String(c.email).split('@')[0]).slice(0, 40) };
}

function hash(s) {
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s), Utilities.Charset.UTF_8));
}

// Simple brake on guessing: after many failed logins, everyone waits 15 minutes.
function tooManyFailures() { return Number(CacheService.getScriptCache().get('fails') || 0) >= 30; }
function countFailure(email, why) {
  const c = CacheService.getScriptCache();
  c.put('fails', String(Number(c.get('fails') || 0) + 1), 900);
  addLog(email || '', 'accesso rifiutato', why);
}

function login(req) {
  if (tooManyFailures()) fail('busy');
  if (typeof req.idToken !== 'string' || req.idToken.length > 4096) fail('bad_token');
  const who = verify(req.idToken);
  if (!who) { countFailure('', 'token Google non valido'); fail('bad_token'); }
  const isOwner = who.email === ownerEmail();
  let st = getState();
  if (isOwner) st = ensureState(who.name);
  else if (!st || !st.members[who.email] || st.members[who.email].revoked) { countFailure(who.email, 'non invitato'); fail('not_invited'); }
  const token = Utilities.getUuid() + '-' + Utilities.getUuid();
  const dev = typeof req.device === 'string' ? req.device.slice(0, 80) : '';
  const rec = { email: who.email, name: isOwner ? who.name : st.members[who.email].name, exp: Date.now() + SESSION_DAYS * 864e5, dev: dev, at: Date.now() };
  props().setProperty('s_' + hash(token), JSON.stringify(rec));
  addLog(who.email, 'accesso', dev);
  if (EMAIL_NEW_LOGIN) {
    try {
      MailApp.sendEmail({ to: who.email, subject: 'Nuovo accesso al budget di famiglia',
        body: 'È stato fatto un accesso al budget di famiglia con il tuo account Google.\n\nDispositivo: ' + (dev || 'sconosciuto') + '\nData: ' + new Date().toLocaleString('it-IT', { timeZone: 'Europe/Rome' }) +
              '\n\nSe non sei stato tu, avvisa subito chi gestisce il budget di famiglia: con "Revoca accesso" scollega tutti i dispositivi.\nI dati restano protetti dal tuo PIN.' });
    } catch (e) { console.error(e); }
  }
  return { ok: true, session: token, me: me(rec), vault: getVault(who.email) };
}

function auth(req) {
  if (typeof req.session !== 'string' || req.session.length > 200) fail('session');
  const key = 's_' + hash(req.session);
  const raw = props().getProperty(key);
  if (!raw) fail('session');
  const rec = JSON.parse(raw);
  const st = getState();
  const ok = rec.exp > Date.now() && st && (rec.email === ownerEmail() || (st.members[rec.email] && !st.members[rec.email].revoked));
  if (!ok) { props().deleteProperty(key); fail('session'); }
  if (rec.exp - Date.now() < (SESSION_DAYS - 7) * 864e5) {   // sliding expiry, written at most weekly
    rec.exp = Date.now() + SESSION_DAYS * 864e5;
    props().setProperty(key, JSON.stringify(rec));
  }
  return rec;
}
function admin(user) { if (user.email !== ownerEmail()) fail('forbidden'); return user; }
function me(user) { return { email: user.email, name: user.name, admin: user.email === ownerEmail() }; }

function deleteSessions(email) {
  const all = props().getProperties();
  Object.keys(all).forEach(k => {
    if (k.indexOf('s_') === 0) {
      try { if (JSON.parse(all[k]).email === email) props().deleteProperty(k); } catch (e) {}
    }
  });
}
function logoutAll(user) {
  deleteSessions(user.email);
  addLog(user.email, 'uscita da tutti i dispositivi', '');
  return { ok: true };
}

/* ---------- personal key vault (sealed on the device, opaque here) ---------- */
function checkVault(v) {
  if (!v || typeof v !== 'object' || JSON.stringify(v).length > 4000) fail('bad_input');
  if (!v.pub || !v.pin || !v.rec || typeof v.fp !== 'string' || !/^[0-9A-Z]{10}$/.test(v.fp)) fail('bad_input');
  str(v.pub.x, 64); str(v.pub.y, 64);
}
function setVault(user, req) {
  checkVault(req.vault);
  const old = getVault(user.email);
  if (old && !req.replace) fail('exists');
  props().setProperty('v_' + user.email, JSON.stringify(req.vault));
  const changedKey = !old || old.fp !== req.vault.fp;
  if (changedKey) {
    // old wraps were for the old key: useless now. The admin must approve the new one.
    const st = getState();
    ledgersFor({ email: user.email }, st).forEach(l => {
      const w = getWraps(l.id);
      if (w[user.email]) { delete w[user.email]; setWraps(l.id, w); }
    });
    addLog(user.email, old ? 'nuova chiave (PIN reimpostato senza codice)' : 'chiave creata', 'codice ' + req.vault.fp);
    if (user.email !== ownerEmail()) {
      try {
        MailApp.sendEmail({ to: ownerEmail(), subject: user.name + ' aspetta la tua approvazione nel budget di famiglia',
          body: user.name + ' (' + user.email + ') ha ' + (old ? 'reimpostato la sua chiave' : 'attivato il suo accesso') + '.\n\n' +
                'Codice di sicurezza: ' + req.vault.fp.slice(0, 5) + '-' + req.vault.fp.slice(5) + '\n\n' +
                'Apri l\'app, scheda Famiglia, e approva solo se il codice coincide con quello che vede ' + user.name + ' sul suo telefono.\n' +
                'Se non te lo aspettavi, non approvare e revoca l\'accesso.' });
      } catch (e) { console.error(e); }
    }
  } else addLog(user.email, 'PIN cambiato', '');
  return { ok: true };
}

/* ---------- budgets ---------- */
function ledgersFor(user, st) {
  const owner = ownerEmail();
  const common = { id: st.common, kind: 'common', name: 'Famiglia', email: '' };
  const ownerL = { id: st.ownerFile, kind: 'member', name: st.ownerName || 'Amministratore', email: owner };
  if (user.email === owner) {
    const others = Object.keys(st.members).map(e => ({ id: st.members[e].file, kind: 'member', name: st.members[e].name, email: e, revoked: !!st.members[e].revoked }));
    return [ownerL, common].concat(others);
  }
  const m = st.members[user.email];
  return m ? [{ id: m.file, kind: 'member', name: m.name, email: user.email }, common] : [];
}
// Who may hold the key of a ledger.
function readersOf(l, st) {
  const owner = ownerEmail();
  if (l.kind === 'common') return [owner].concat(Object.keys(st.members).filter(e => !st.members[e].revoked));
  if (l.email === owner) return [owner];
  return st.members[l.email] && !st.members[l.email].revoked ? [owner, l.email] : [owner];
}

function checkItem(x) {
  if (!x || typeof x !== 'object') fail('bad_input');
  str(x.id, 64);
  if (typeof x.u !== 'number' || !isFinite(x.u)) fail('bad_input');
  if (x.del) return { id: x.id, u: x.u, del: 1 };
  str(x.c, 60000);
  return { id: x.id, u: x.u, c: x.c };
}
function mergeItems(a, b) {
  const m = {};
  a.concat(b).forEach(x => { const y = m[x.id]; if (!y || x.u > y.u) m[x.id] = x; });
  return Object.keys(m).map(k => m[k]);
}

function sync(user, req) {
  const st = getState();
  const list = ledgersFor(user, st);
  const byId = {};
  list.forEach(l => { byId[l.id] = l; });
  const isOwner = user.email === ownerEmail();

  (Array.isArray(req.changes) ? req.changes : []).forEach(ch => {
    const l = byId[ch && ch.id];
    if (!l || l.revoked) fail('forbidden');
    if (!Array.isArray(ch.items) || ch.items.length > MAX_ITEMS) fail('bad_input');
    const cur = readFile(l.id);
    const items = mergeItems(cur.items, ch.items.map(checkItem));
    if (items.length > MAX_ITEMS) fail('too_big');
    if (JSON.stringify(items) !== JSON.stringify(cur.items)) writeFile(l.id, { v: 2, items: items });
  });

  // Only the admin hands out keys, only to readers of that ledger, only for approved keys.
  (Array.isArray(req.wraps) ? req.wraps : []).forEach(w => {
    if (!isOwner) fail('forbidden');
    const l = byId[w && w.ledger];
    if (!l) fail('forbidden');
    const email = String(w.email || '').toLowerCase();
    if (readersOf(l, st).indexOf(email) < 0) fail('forbidden');
    const ok = email === ownerEmail() ? (getVault(email) || {}).fp : (st.members[email] || {}).fp;
    if (!w.wrap || w.wrap.fp !== ok || JSON.stringify(w.wrap).length > 1500) fail('forbidden');
    const all = getWraps(l.id);
    all[email] = w.wrap;
    setWraps(l.id, all);
  });

  const res = {
    ok: true, me: me(user), vault: getVault(user.email),
    ledgers: list.map(l => {
      const w = getWraps(l.id);
      const o = Object.assign({}, l, { data: readFile(l.id), key: w[user.email] || null });
      if (isOwner) {
        o.readers = readersOf(l, st);
        o.wrapped = {};
        Object.keys(w).forEach(e => { o.wrapped[e] = w[e].fp; });
      }
      return o;
    })
  };
  if (isOwner) {
    const ov = getVault(ownerEmail());
    res.ownerPub = ov ? ov.pub : null;
    res.members = Object.keys(st.members).map(e => {
      const v = getVault(e);
      return { email: e, name: st.members[e].name, revoked: !!st.members[e].revoked, approved: st.members[e].fp || '', fp: v ? v.fp : '', pub: v ? v.pub : null };
    });
  }
  return res;
}

/* ---------- family management (admin only) ---------- */
function invite(user, req) {
  const st = getState();
  const email = String(req.email || '').trim().toLowerCase();
  const name = String(req.name || '').trim().replace(/[\u0000-\u001f<>]/g, '').slice(0, 40);
  if (!name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 120) fail('bad_input');
  if (email === ownerEmail()) fail('bad_input');
  const m = st.members[email];
  if (m) { m.revoked = false; m.name = name; m.fp = ''; }
  else st.members[email] = { name: name, file: newFile(st, name), revoked: false, fp: '' };
  setState(st);
  addLog(user.email, 'invito', email);
  let mailed = false;
  if (typeof req.appUrl === 'string' && /^https:\/\/[^\s]+$/.test(req.appUrl) && req.appUrl.length < 300) {
    MailApp.sendEmail({
      to: email,
      subject: user.name + ' ti ha invitato nel budget di famiglia',
      body: 'Ciao ' + name + ',\n\n' + user.name + ' ti ha invitato nel budget di famiglia.\n\n' +
            '1. Apri l\'app da qui: ' + req.appUrl + '\n' +
            '2. Tocca "Accedi con Google" usando questo indirizzo (' + email + ').\n' +
            '3. Scegli un PIN e salva il codice di recupero in un posto sicuro.\n' +
            '4. Comunica a ' + user.name + ' il codice di sicurezza che vedi, perché approvi il tuo accesso.\n\n' +
            'Sul telefono puoi installarla: in Chrome menu ⋮ → "Installa app"; su iPhone, in Safari Condividi → "Aggiungi alla schermata Home".\n'
    });
    mailed = true;
  }
  return { ok: true, mailed: mailed };
}

function approve(user, req) {
  const st = getState();
  const email = String(req.email || '').toLowerCase();
  const m = st.members[email], v = getVault(email);
  if (!m || m.revoked || !v || v.fp !== req.fp) fail('bad_input');
  m.fp = v.fp;
  setState(st);
  addLog(user.email, 'approvazione', email + ' codice ' + v.fp);
  return { ok: true };
}

function revoke(user, req) {
  const st = getState();
  const email = String(req.email || '').toLowerCase();
  const m = st.members[email];
  if (!m) fail('bad_input');
  m.revoked = true; m.fp = '';
  setState(st);
  [st.common, m.file].forEach(id => { const w = getWraps(id); if (w[email]) { delete w[email]; setWraps(id, w); } });
  deleteSessions(email);
  addLog(user.email, 'revoca', email);
  return { ok: true };
}

/* Esegui questa funzione dall'editor una volta, per concedere i permessi. */
function autorizza() {
  Logger.log('Proprietario: ' + ownerEmail());
  Logger.log('Cartella Drive: ' + (getState() ? 'già creata' : 'verrà creata al tuo primo accesso dall\'app'));
}
