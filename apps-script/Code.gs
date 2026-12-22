/**
 * Budget a 12 mesi: il "custode" dei dati di famiglia.
 *
 * Gira nel tuo account Google (Esegui come: Me). Tiene i budget come file JSON
 * nella cartella "Budget di famiglia" del tuo Drive e li passa all'app solo a chi
 * hai invitato: ognuno riceve il proprio budget e quello comune, tu vedi tutto.
 *
 * Installazione: vedi README.md, sezione "Il custode su Google Apps Script".
 */

// === CONFIGURA QUI ===
// L'ID client OAuth della tua app (Google Cloud → Google Auth Platform → Client).
const CLIENT_ID = 'INCOLLA-QUI-IL-CLIENT-ID.apps.googleusercontent.com';
// Dopo quanti giorni di inattività bisogna rifare l'accesso con Google.
const SESSION_DAYS = 180;
const FOLDER_NAME = 'Budget di famiglia';
// =====================

const COLS = ['acc', 'tx', 'rec'];

function doGet() {
  return out({ ok: true, app: 'budget-12-mesi' });
}

function doPost(e) {
  let req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return out({ ok: false, error: 'bad_request' }); }
  try { return out(handle(req)); }
  catch (err) { return out({ ok: false, error: err.code || 'server', msg: String(err && err.message || err) }); }
}

function out(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
function fail(code) { const e = new Error(code); e.code = code; throw e; }
function props() { return PropertiesService.getScriptProperties(); }
function ownerEmail() { return Session.getEffectiveUser().getEmail().toLowerCase(); }

function handle(req) {
  switch (req.action) {
    case 'login': return withLock(() => login(req));
    case 'sync': return withLock(() => sync(auth(req), req));
    case 'invite': return withLock(() => invite(admin(auth(req)), req));
    case 'revoke': return withLock(() => revoke(admin(auth(req)), req));
    case 'logout': { auth(req); props().deleteProperty('s_' + hash(req.session)); return { ok: true }; }
  }
  fail('bad_action');
}

function withLock(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try { return fn(); } finally { lock.releaseLock(); }
}

/* ---------- state: folder, common file, members ---------- */
function getState() { return JSON.parse(props().getProperty('state') || 'null'); }
function setState(s) { props().setProperty('state', JSON.stringify(s)); }

function blank() { return { v: 1, acc: [], tx: [], rec: [] }; }
function readFile(id) {
  const t = DriveApp.getFileById(id).getBlob().getDataAsString();
  const d = t ? JSON.parse(t) : {};
  return { v: 1, acc: d.acc || [], tx: d.tx || [], rec: d.rec || [] };
}
function writeFile(id, data) { DriveApp.getFileById(id).setContent(JSON.stringify(data)); }
function newFile(st, name) {
  const f = DriveApp.getFolderById(st.folder).createFile('Budget - ' + name + '.json', JSON.stringify(blank()), 'application/json');
  return f.getId();
}

function ensureState(ownerName) {
  let st = getState();
  if (st) return st;
  const folder = DriveApp.createFolder(FOLDER_NAME);
  st = { folder: folder.getId(), common: '', ownerFile: '', ownerName: ownerName, members: {} };
  st.common = newFile(st, 'Famiglia (comune)');
  st.ownerFile = newFile(st, ownerName);
  setState(st);
  return st;
}

/* ---------- login & sessions ---------- */
function verify(idToken) {
  if (!idToken) fail('bad_token');
  const r = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken), { muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) fail('bad_token');
  const c = JSON.parse(r.getContentText());
  if (c.aud !== CLIENT_ID) fail('bad_token');
  if (c.iss !== 'accounts.google.com' && c.iss !== 'https://accounts.google.com') fail('bad_token');
  if (String(c.email_verified) !== 'true') fail('bad_token');
  if (Number(c.exp) * 1000 < Date.now()) fail('bad_token');
  return { email: String(c.email).toLowerCase(), name: c.given_name || c.name || String(c.email).split('@')[0] };
}

function hash(s) {
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s), Utilities.Charset.UTF_8));
}

function login(req) {
  const who = verify(req.idToken);
  const isOwner = who.email === ownerEmail();
  let st = getState();
  if (isOwner) st = ensureState(who.name);
  else if (!st || !st.members[who.email] || st.members[who.email].revoked) fail('not_invited');
  const token = Utilities.getUuid() + Utilities.getUuid();
  const rec = { email: who.email, name: isOwner ? who.name : st.members[who.email].name, exp: Date.now() + SESSION_DAYS * 864e5 };
  props().setProperty('s_' + hash(token), JSON.stringify(rec));
  return { ok: true, session: token, me: me(rec) };
}

function auth(req) {
  if (!req.session) fail('session');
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

/* ---------- budgets ---------- */
function ledgersFor(user, st) {
  const common = { id: st.common, kind: 'common', name: 'Famiglia', email: '' };
  const ownerL = { id: st.ownerFile, kind: 'member', name: st.ownerName || 'Amministratore', email: ownerEmail() };
  if (user.email === ownerEmail()) {
    const others = Object.keys(st.members).map(e => ({ id: st.members[e].file, kind: 'member', name: st.members[e].name, email: e, revoked: !!st.members[e].revoked }));
    return [ownerL, common].concat(others);
  }
  const m = st.members[user.email];
  return [{ id: m.file, kind: 'member', name: m.name, email: user.email }, common];
}

function merge(a, b) {
  const res = { v: 1 };
  COLS.forEach(c => {
    const m = {};
    (a[c] || []).concat(b[c] || []).forEach(x => {
      if (!x || !x.id) return;
      const y = m[x.id];
      if (!y || (x.u || 0) > (y.u || 0)) m[x.id] = x;
    });
    res[c] = Object.keys(m).map(k => m[k]);
  });
  return res;
}

function sync(user, req) {
  const st = getState();
  const list = ledgersFor(user, st);
  const ids = {};
  list.forEach(l => { ids[l.id] = true; });
  (req.changes || []).forEach(ch => {
    if (!ids[ch.id]) fail('forbidden');
    const cur = readFile(ch.id);
    const merged = merge(cur, ch.data || {});
    if (JSON.stringify(merged) !== JSON.stringify(cur)) writeFile(ch.id, merged);
  });
  const res = { ok: true, me: me(user), ledgers: list.map(l => Object.assign({}, l, { data: readFile(l.id) })) };
  if (user.email === ownerEmail()) res.members = Object.keys(st.members).map(e => ({ email: e, name: st.members[e].name, revoked: !!st.members[e].revoked }));
  return res;
}

/* ---------- invitations ---------- */
function invite(user, req) {
  const st = getState();
  const email = String(req.email || '').trim().toLowerCase();
  const name = String(req.name || '').trim().slice(0, 40);
  if (!name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail('bad_input');
  if (email === ownerEmail()) fail('bad_input');
  const m = st.members[email];
  if (m) { m.revoked = false; m.name = name; }
  else st.members[email] = { name: name, file: newFile(st, name), revoked: false };
  setState(st);
  let mailed = false;
  if (req.appUrl && /^https:\/\//.test(req.appUrl)) {
    MailApp.sendEmail({
      to: email,
      subject: user.name + ' ti ha invitato nel budget di famiglia',
      body: 'Ciao ' + name + ',\n\n' + user.name + ' ti ha invitato nel budget di famiglia.\n\n' +
            'Apri l\'app da qui e tocca "Accedi con Google" usando questo indirizzo (' + email + '):\n' + req.appUrl + '\n\n' +
            'Sul telefono puoi installarla: in Chrome menu ⋮ → "Installa app"; su iPhone, in Safari Condividi → "Aggiungi alla schermata Home".\n'
    });
    mailed = true;
  }
  return { ok: true, mailed: mailed };
}

function revoke(user, req) {
  const st = getState();
  const email = String(req.email || '').toLowerCase();
  if (!st.members[email]) fail('bad_input');
  st.members[email].revoked = true;
  setState(st);
  const all = props().getProperties();
  Object.keys(all).forEach(k => {
    if (k.indexOf('s_') === 0) {
      try { if (JSON.parse(all[k]).email === email) props().deleteProperty(k); } catch (e) {}
    }
  });
  return { ok: true };
}

/* Esegui questa funzione dall'editor una volta, per concedere i permessi. */
function autorizza() {
  Logger.log('Proprietario: ' + ownerEmail());
  Logger.log('Cartella Drive: ' + (getState() ? 'già creata' : 'verrà creata al tuo primo accesso dall\'app'));
}
