{
'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const pd = s => { const [a, b, c] = s.split('-').map(Number); return new Date(a, b - 1, c); };
const today = () => ymd(new Date());
const addDays = (s, n) => { const d = pd(s); d.setDate(d.getDate() + n); return ymd(d); };
const eur = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR', useGrouping: 'always' });
const eur0 = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0, useGrouping: 'always' });
const money = n => eur.format(n);
const money0 = n => eur0.format(Math.round(n));
const MESI = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const mShort = i => MESI[i].slice(0, 3);
const dayLabel = s => pd(s).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
const dShort = s => { const d = pd(s); return d.getDate() + ' ' + mShort(d.getMonth()); };
const FREQ = { w: ['Settimanale', 52 / 12], m: ['Mensile', 1], '2m': ['Bimestrale', 1 / 2], '3m': ['Trimestrale', 1 / 3], '6m': ['Semestrale', 1 / 6], y: ['Annuale', 1 / 12] };
const CATS = ['Casa', 'Bollette', 'Spesa', 'Trasporti', 'Auto', 'Salute', 'Scuola', 'Svago', 'Abbonamenti', 'Assicurazioni', 'Tasse', 'Regali', 'Stipendio', 'Paghetta', 'Altro'];
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const COLS = ['acc', 'tx', 'rec'];
const blank = () => ({ v: 1, acc: [], tx: [], rec: [] });
const fix = d => ({ v: 1, acc: (d && d.acc) || [], tx: (d && d.tx) || [], rec: (d && d.rec) || [] });
const APP_URL = location.origin + location.pathname;

/* ---------- state ----------
   L: budgets on screen, decrypted in memory only:
      { id, kind: 'local'|'member'|'common', name, email, revoked, data: {acc,tx,rec}, dk }
   E: the same budgets as the server keeps them, encrypted (this is what is cached on the device):
      { id: { id, kind, name, email, revoked, items: {itemId: {id,u,c}|{id,u,del}}, key, readers, wrapped } }
   P: local changes not yet confirmed by the server, encrypted: { ledgerId: { itemId: item } }
   cur: id of the budget on screen, or 'all' for everything together. */
let L = [], E = {}, P = {}, WR = [], cur = 'all', ME = null, ADM = null, VAULT = null, PRIV = null, mode = 'boot';
const DEC = new Map();   // decrypted records by ledger|id|u
const ls = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? d; } catch (e) { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  del: k => { try { localStorage.removeItem(k); } catch (e) {} }
};
function saveCache() {
  if (mode === 'local') { ls.set('b12.data', L[0].data); return; }
  if (ME) ls.set('b12.enc', { ME, VAULT, cur, E, P, WR });
}
const active = () => L.filter(l => !l.revoked && l.dk);
const isAdmin = () => !!(ME && ME.admin);
const curL = () => L.find(l => l.id === cur);
const shown = () => cur === 'all' ? active() : L.filter(l => l.id === cur && (l.dk || mode === 'local'));
const mine = l => ME && l.email && l.email === ME.email;
const lname = l => l.kind === 'common' ? 'Famiglia' : l.kind === 'local' ? 'Personale' : mine(l) ? 'Io' : l.name;
const items = c => shown().flatMap(l => l.data[c].map(x => ({ ...x, _lid: l.id })));
const sg = x => x.kind === 'in' ? +x.amount : -x.amount;
const myLedger = () => L.find(l => l.kind === 'local') || L.find(l => mine(l) && l.dk) || active()[0];
const fpShow = fp => fp ? fp.slice(0, 5) + '-' + fp.slice(5) : '—';

function put(col, o, lid) {
  const l = L.find(x => x.id === (lid || o._lid || cur)) || myLedger();
  if (!l || (mode !== 'local' && !l.dk)) return toast('Questo budget non è ancora sbloccato');
  const n = { ...o, u: Date.now() };
  delete n._lid;
  for (const c of COLS) l.data[c] = l.data[c].filter(x => x.id !== n.id);
  if (!n.del) l.data[col].push(n);
  render();
  if (mode === 'local') { saveCache(); return; }
  encQueue = encQueue.then(async () => {
    const { id, u, del, ...rest } = n;
    const it = del ? { id, u, del: 1 } : { id, u, c: await E2E.encItem(l.dk, l.id, id, u, { ...rest, t: col }) };
    if (E[l.id]) E[l.id].items[id] = it;
    (P[l.id] ||= {})[id] = it;
    saveCache(); schedule();
  }).catch(() => toast('Errore di cifratura: modifica non salvata'));
}
let encQueue = Promise.resolve();
function remove(col, o) {
  const before = { ...o };
  put(col, { id: o.id, del: true }, o._lid);
  toast('Eliminato', 'Annulla', () => put(col, before, before._lid));
}

/* ---------- decryption ---------- */
const blankData = () => ({ acc: [], tx: [], rec: [] });
async function openKey(e, l) {
  let w = e.key;
  if (!w) { const p = WR.find(x => x.ledger === e.id && x.email === ME.email); w = p && p.wrap; }   // own key not yet uploaded
  if (!w) { l.dk = null; l.kiv = ''; return; }
  if (l.dk && l.kiv === w.iv) return;
  try { l.dk = await E2E.unwrap(w, PRIV, VAULT.fp, e.id); l.kiv = w.iv; }
  catch (err) { l.dk = null; l.kiv = ''; }
}
async function decryptLedger(l) {
  const e = E[l.id], data = blankData();
  if (!e || !l.dk) { l.data = data; return; }
  for (const it of Object.values(e.items)) {
    if (it.del || !it.c) continue;
    const k = l.id + '|' + it.id + '|' + it.u;
    let x = DEC.get(k);
    if (!x) {
      try { x = await E2E.decItem(l.dk, l.id, it.id, it.u, it.c); } catch (err) { continue; }   // tampered or foreign: ignored
      DEC.set(k, x);
    }
    const { t, ...rest } = x;
    if (data[t]) data[t].push({ ...rest, id: it.id, u: it.u });
  }
  l.data = data;
}
async function rebuild() {
  if (!PRIV) return;
  const next = [];
  for (const e of Object.values(E)) {
    const l = L.find(x => x.id === e.id) || { id: e.id, data: blankData(), dk: null };
    Object.assign(l, { kind: e.kind, name: e.name, email: e.email, revoked: !!e.revoked });
    await openKey(e, l);
    await decryptLedger(l);
    next.push(l);
  }
  const order = l => l.kind === 'member' && mine(l) ? 0 : l.kind === 'common' ? 1 : 2;
  L = next.sort((a, b) => order(a) - order(b));
}

/* ---------- keys: the admin's device hands them out ---------- */
async function adminKeys() {
  if (!PRIV || !isAdmin() || !ADM) return false;
  let added = false;
  const push = async (lid, email, pub, dk) => {
    const wrap = await E2E.wrap(dk, pub, lid);
    WR = WR.filter(x => !(x.ledger === lid && x.email === email));
    WR.push({ ledger: lid, email, wrap });
    added = true;
  };
  for (const e of Object.values(E)) {
    if (e.revoked && e.kind === 'member') continue;
    const l = L.find(x => x.id === e.id);
    if (!l) continue;
    if (!l.dk) {
      // a brand-new budget: nobody has a key yet, so the admin creates it
      if (Object.keys(e.wrapped || {}).length || WR.some(x => x.ledger === e.id)) continue;
      l.dk = await E2E.newKey();
      await push(e.id, ME.email, VAULT.pub, l.dk);
      l.kiv = WR[WR.length - 1].wrap.iv;
      continue;
    }
    for (const email of e.readers || []) {
      let pub, fp;
      if (email === ME.email) { pub = VAULT.pub; fp = VAULT.fp; }
      else {
        const m = (ADM.members || []).find(x => x.email === email);
        if (!m || m.revoked || !m.approved || m.fp !== m.approved || !m.pub) continue;   // only approved keys
        pub = m.pub; fp = m.fp;
      }
      const has = (e.wrapped || {})[email] || (WR.find(x => x.ledger === e.id && x.email === email) || {}).wrap?.fp;
      if (has !== fp) await push(e.id, email, pub, l.dk);
    }
  }
  if (added) saveCache();
  return added;
}

/* ---------- sync with the family custodian (Apps Script) ---------- */
let syncing = false, again = false, timer = 0;
function setSync(t, btn) {
  $('#syncTxt').textContent = t;
  const b = $('#btnAuth');
  b.hidden = !btn; if (btn) b.textContent = btn;
}
function schedule() { clearTimeout(timer); timer = setTimeout(sync, 1200); }

async function sync() {
  if (mode === 'local' || mode === 'boot') return;
  if (!Api.signedIn()) { gate('signin'); return; }
  if (syncing) { again = true; return; }
  syncing = true; if (PRIV) setSync('Sincronizzo…');
  await encQueue;
  const changes = Object.entries(P).filter(([, m]) => Object.keys(m).length).map(([id, m]) => ({ id, items: Object.values(m) }));
  const wraps = WR.slice();
  try {
    const r = await Api.sync(changes, wraps);
    ME = r.me; VAULT = r.vault || VAULT;
    ADM = r.me.admin ? { members: r.members || [], ownerPub: r.ownerPub } : null;
    for (const ch of changes) for (const it of ch.items) {   // confirmed unless edited again meanwhile
      const p = P[ch.id]; if (p && p[it.id] && p[it.id].u === it.u) delete p[it.id];
    }
    WR = WR.filter(w => !wraps.includes(w));
    const nextE = {};
    for (const s of r.ledgers) {
      const itemsMap = {};
      for (const it of s.data.items || []) itemsMap[it.id] = it;
      for (const it of Object.values(P[s.id] || {})) if (!itemsMap[it.id] || itemsMap[it.id].u < it.u) itemsMap[it.id] = it;
      nextE[s.id] = { id: s.id, kind: s.kind, name: s.name, email: s.email, revoked: !!s.revoked, items: itemsMap, key: s.key, readers: s.readers, wrapped: s.wrapped };
    }
    E = nextE;
    for (const k of Object.keys(P)) if (!E[k]) delete P[k];
    saveCache();
    if (PRIV) {
      await rebuild();
      const more = await adminKeys();
      if (more) await rebuild();
      afterUnlockGate();
      const t = new Date();
      setSync('Salvato alle ' + pad(t.getHours()) + ':' + pad(t.getMinutes()));
      if (more || WR.length || Object.values(P).some(m => Object.keys(m).length)) schedule();
    } else if (!VAULT) gate('setup');
  } catch (e) {
    if (e.code === 'session') wipeDevice('signin');
    else if (e.code === 'offline') setSync('Offline: salvato sul dispositivo', 'Riprova');
    else setSync('Errore di salvataggio', 'Riprova');
  }
  syncing = false;
  if (again) { again = false; sync(); }
}
function afterUnlockGate() {
  if (!PRIV) return;
  if (!active().length) gate('waiting');
  else { if (!$('#gate').hidden) gate(null); render(); }
}

Api.onState((s, x) => {
  if (s === 'noconfig') { if (!Api.configured()) startLocal(); return; }
  if (s === 'ready' && !$('#gate').hidden) renderGateButton();
  if (s === 'login') {
    ME = x.me; VAULT = x.vault; mode = 'online'; E = {}; P = {}; WR = [];
    saveCache();
    gate(VAULT ? 'pin' : 'setup');
    sync();
  }
  if (s === 'loginerror') {
    if (x && x.code === 'not_invited') gate('denied');
    else toast(x && x.code === 'offline' ? 'Sei offline: riprova quando hai connessione' : x && x.code === 'busy' ? 'Troppi tentativi: riprova tra 15 minuti' : 'Accesso non riuscito, riprova');
  }
});
$('#btnAuth').addEventListener('click', () => sync());
addEventListener('online', () => { if (mode === 'online') sync(); });
const poll = setInterval(() => { if (document.visibilityState === 'visible' && mode === 'online') sync(); }, 60000);

function startLocal() {
  mode = 'local';
  L = [{ id: 'local', kind: 'local', name: 'Personale', data: fix(ls.get('b12.data', null)) }];
  cur = 'local';
  gate(null); setSync('Solo su questo dispositivo'); render();
}
// Data typed in "only this device" mode moves, encrypted, into your own budget.
function migrateLocal() {
  const old = ls.get('b12.data', null), l = L.find(x => mine(x) && x.dk);
  if (!old || !l || !COLS.some(c => (old[c] || []).length)) return;
  for (const c of COLS) for (const x of old[c] || []) if (x && x.id && !x.del) put(c, x, l.id);
  ls.del('b12.data');
  toast('I dati di questo dispositivo sono stati spostati, cifrati, nel tuo budget');
}

/* ---------- lock & unlock ---------- */
const LOCK_AFTER = 3 * 60e3;          // in background for 3 minutes
const IDLE_AFTER = 10 * 60e3;         // or untouched for 10 minutes
let hiddenAt = 0, lastTouch = Date.now();
function lock() {
  if (!PRIV) return;
  PRIV = null; DEC.clear();
  for (const l of L) { l.dk = null; l.data = blankData(); }
  L = []; F = null;
  if ($('#dlg').open) $('#dlg').close();
  wipeDom();
  gate('pin');
}
// Nothing decrypted may stay in the page once it is locked.
function wipeDom() {
  for (const id of ['finding', 'kpis', 'chart', 'months', 'due', 'scenario', 'mSum', 'txList', 'cats', 'rSum', 'recList', 'accList', 'famBody', 'ledgers', 'fields', 'catList', 'dataInfo']) { const el = document.getElementById(id); if (el) el.innerHTML = ''; }
  for (const id of ['importTxt', 'q']) { const el = document.getElementById(id); if (el) el.value = ''; }
  $('#toast').hidden = true;
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
  if (PRIV && hiddenAt && Date.now() - hiddenAt > LOCK_AFTER) lock();
  if (mode === 'online') sync();
});
for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => { lastTouch = Date.now(); }, true);
const idleCheck = setInterval(() => { if (PRIV && Date.now() - lastTouch > IDLE_AFTER) lock(); }, 30e3);

async function unlocked(priv) {
  PRIV = priv;
  ls.del('b12.fails');
  await rebuild();
  if (await adminKeys()) await rebuild();
  afterUnlockGate();
  migrateLocal();
  sync();
}
function weakPin(p) {
  if (p.length < 6) return 'Il PIN deve avere almeno 6 caratteri';
  if (/^(.)\1+$/.test(p)) return 'Il PIN non può essere una sola cifra ripetuta';
  if ('01234567890123456789'.includes(p) || '98765432109876543210'.includes(p)) return 'Il PIN non può essere una sequenza';
  return '';
}
async function failedPin() {
  const n = (ls.get('b12.fails', 0) || 0) + 1;
  ls.set('b12.fails', n);
  if (n >= 10) { await wipeDevice('signin'); toast('Troppi PIN errati: questo dispositivo è stato scollegato'); return; }
  toast(`PIN errato (${n} di 10 tentativi)`);
}
async function wipeDevice(next) {
  try { await Api.logout(); } catch (e) {}
  Api.forget();
  ls.del('b12.enc'); ls.del('b12.fails');
  PRIV = null; VAULT = null; ME = null; ADM = null; L = []; E = {}; P = {}; WR = []; DEC.clear(); wipeDom();
  mode = 'online';
  gate(next || 'signin');
}

/* ---------- access screens ---------- */
let pendingVault = null;
function gate(kind) {
  const on = !!kind;
  $('#gate').hidden = !on;
  $('#tabs').hidden = on; $('#ledgers').hidden = on;
  if (on) { for (const v of VIEWS) $('#v-' + v).hidden = true; $('#empty').hidden = true; }
  if (!on) return;
  const box = $('#gateActs'), T = (t, p) => { $('#gateTitle').textContent = t; $('#gateText').textContent = p; };
  setSync(PRIV ? '' : kind === 'pin' ? 'Bloccato' : '');
  if (kind === 'signin' || kind === 'denied') {
    T(kind === 'signin' ? 'Il budget di famiglia' : 'Non sei ancora stato invitato',
      kind === 'signin' ? 'Accedi con il tuo account Google: basta farlo una volta su questo dispositivo. I dati sono cifrati sul telefono e restano nel Google Drive di chi gestisce la famiglia.'
                        : 'Questo account Google non è nella lista della famiglia. Chiedi a chi gestisce il budget di invitarti con questa email, poi accedi di nuovo.');
    box.innerHTML = '<div id="gbtn"></div>';
    renderGateButton();
  } else if (kind === 'setup') {
    T('Scegli il tuo PIN', `Il PIN cifra i tuoi dati su questo telefono: nemmeno Google o chi gestisce l’app può leggerli. Ti servirà ogni volta che apri l’app. Accesso come ${ME ? ME.email : ''}.`);
    box.innerHTML = `<form class="pinf" id="gForm"><label for="pin1">Nuovo PIN (almeno 6 caratteri)</label><input id="pin1" type="password" inputmode="numeric" autocomplete="new-password" required>
      <label for="pin2">Ripeti il PIN</label><input id="pin2" type="password" inputmode="numeric" autocomplete="new-password" required>
      <button class="primary" type="submit">Continua</button></form>`;
    $('#gForm').onsubmit = async e => {
      e.preventDefault();
      const a = $('#pin1').value, b = $('#pin2').value, w = weakPin(a);
      if (w) return toast(w);
      if (a !== b) return toast('I due PIN non coincidono');
      busy(true); pendingVault = await E2E.createVault(a); busy(false);
      gate('recovery');
    };
  } else if (kind === 'recovery') {
    T('Salva il codice di recupero', 'Se dimentichi il PIN, questo codice è l’unico modo per riaprire i tuoi dati. Scrivilo su carta o salvalo in un gestore di password. Non condividerlo con nessuno.');
    box.innerHTML = `<div class="code">${esc(pendingVault.code)}</div>
      <div class="row wrapgap"><button class="ghost" type="button" id="cpCode">Copia codice</button></div>
      <form class="pinf" id="gForm"><label for="chk">Per conferma, scrivi l’ultimo gruppo di 5 caratteri</label><input id="chk" autocomplete="off" autocapitalize="characters" required>
      <button class="primary" type="submit">Ho salvato il codice</button></form>`;
    $('#cpCode').onclick = () => copy(pendingVault.code, 'Codice copiato: salvalo in un posto sicuro');
    $('#gForm').onsubmit = async e => {
      e.preventDefault();
      if (E2E.normCode($('#chk').value) !== pendingVault.code.slice(-5)) return toast('Il codice non coincide: controlla di averlo salvato bene');
      try {
        busy(true);
        await Api.setVault(pendingVault.vault, !!VAULT);
        VAULT = pendingVault.vault; const priv = pendingVault.priv; pendingVault = null;
        saveCache(); busy(false);
        await unlocked(priv);
      } catch (err) { busy(false); toast(err.code === 'exists' ? 'Su questo account c’è già una chiave: usa il tuo PIN' : 'Salvataggio non riuscito, riprova'); }
    };
  } else if (kind === 'pin') {
    T('Inserisci il PIN', `Accesso come ${ME ? ME.email : ''}. L’app si blocca da sola quando non la usi per qualche minuto.`);
    box.innerHTML = `<form class="pinf" id="gForm"><label for="pin">PIN</label><input id="pin" type="password" inputmode="numeric" autocomplete="current-password" required>
      <button class="primary" type="submit">Sblocca</button></form>
      <div class="row wrapgap"><button class="ghost" type="button" id="gForgot">Ho dimenticato il PIN</button><button type="button" id="gOut">Esci da questo dispositivo</button></div>`;
    setTimeout(() => $('#pin') && $('#pin').focus(), 50);
    $('#gForm').onsubmit = async e => {
      e.preventDefault();
      if (!VAULT) return toast('Connettiti a internet per il primo sblocco');
      busy(true);
      let priv = null;
      try { priv = await E2E.openVault(VAULT, $('#pin').value); } catch (err) {}
      busy(false);
      if (!priv) { $('#pin').value = ''; return failedPin(); }
      await unlocked(priv);
    };
    $('#gForgot').onclick = () => gate('forgot');
    $('#gOut').onclick = () => wipeDevice('signin');
  } else if (kind === 'forgot') {
    T('Recupera con il codice', 'Inserisci il codice di recupero che hai salvato quando hai scelto il PIN, poi scegli un nuovo PIN.');
    box.innerHTML = `<form class="pinf" id="gForm"><label for="rc">Codice di recupero</label><input id="rc" autocomplete="off" autocapitalize="characters" placeholder="XXXXX-XXXXX-XXXXX-XXXXX-XXXXX" required>
      <label for="pin1">Nuovo PIN</label><input id="pin1" type="password" inputmode="numeric" autocomplete="new-password" required>
      <button class="primary" type="submit">Recupera</button></form>
      <div class="row wrapgap"><button class="ghost" type="button" id="gBack">Indietro</button><button class="danger" type="button" id="gLost">Non ho nemmeno il codice</button></div>`;
    $('#gForm').onsubmit = async e => {
      e.preventDefault();
      const w = weakPin($('#pin1').value); if (w) return toast(w);
      busy(true);
      try {
        const r = await E2E.resetPin(VAULT, $('#rc').value, $('#pin1').value);
        await Api.setVault(r.vault, true);
        VAULT = r.vault; saveCache(); busy(false);
        toast('Nuovo PIN impostato');
        await unlocked(r.priv);
      } catch (err) { busy(false); toast(err && err.code ? 'Salvataggio non riuscito, riprova' : 'Codice di recupero errato'); }
    };
    $('#gBack').onclick = () => gate('pin');
    $('#gLost').onclick = () => gate('reset');
  } else if (kind === 'reset') {
    const adm = isAdmin();
    T('Crea una nuova chiave', adm
      ? 'Attenzione: sei l’amministratore. Senza PIN né codice di recupero i dati cifrati con la tua chiave (il tuo budget, quello comune e quelli dei familiari) non si possono più leggere. Procedi solo se li hai persi davvero.'
      : 'Creerai una nuova chiave. Chi gestisce la famiglia dovrà approvarla: poi ritroverai i tuoi dati, perché anche lui ne ha una copia cifrata.');
    box.innerHTML = `<div class="row wrapgap"><button class="danger" type="button" id="gNew">Crea una nuova chiave</button><button class="ghost" type="button" id="gBack">Indietro</button></div>`;
    $('#gNew').onclick = () => { VAULT_REPLACE = true; gate('setup'); };
    $('#gBack').onclick = () => gate('pin');
  } else if (kind === 'waiting') {
    T('In attesa di approvazione', `Chi gestisce il budget di famiglia deve approvare il tuo accesso. Comunicagli a voce o al telefono il tuo codice di sicurezza: deve vedere lo stesso codice nella sua app.`);
    box.innerHTML = `<div class="code">${esc(fpShow(VAULT && VAULT.fp))}</div><p class="muted small">Questa pagina si aggiorna da sola ogni minuto.</p>
      <div class="row wrapgap"><button class="ghost" type="button" id="gRe">Controlla ora</button><button type="button" id="gOut">Esci da questo dispositivo</button></div>`;
    $('#gRe').onclick = () => sync();
    $('#gOut').onclick = () => wipeDevice('signin');
  }
}
let VAULT_REPLACE = false;
function busy(on) { document.body.classList.toggle('busy', on); for (const b of document.querySelectorAll('#gate button')) b.disabled = on; }
function renderGateButton() { const el = $('#gbtn'); if (el) Api.renderButton(el); }
async function signOut() { await wipeDevice('signin'); }

/* ---------- family (admin) ---------- */
async function invite(name, email) {
  email = String(email || '').trim().toLowerCase(); name = String(name || '').trim();
  if (!name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return toast('Scrivi nome ed email Google del familiare');
  try {
    setSync('Invio l’invito…');
    const r = await Api.invite(name, email, APP_URL);
    toast(r.mailed ? `Invito inviato a ${email}` : `${name} è stato aggiunto`);
    const a = $('#invName'), b = $('#invEmail'); if (a) a.value = ''; if (b) b.value = '';
    sync();
  } catch (e) { toast(e.code === 'offline' ? 'Sei offline' : 'Invito non riuscito'); setSync('Errore', 'Riprova'); }
}
async function revoke(id) {
  const l = L.find(x => x.id === id) || Object.values(E).find(x => x.id === id);
  if (!l) return;
  try {
    await Api.revoke(l.email);
    toast(`${l.name} non ha più accesso e tutti i suoi dispositivi sono scollegati.`);
    sync();
  } catch (e) { toast('Revoca non riuscita'); }
}
async function approve(email, fp) {
  try { await Api.approve(email, fp); toast('Approvato: invio le chiavi…'); sync(); }
  catch (e) { toast('Approvazione non riuscita: il codice è cambiato, aggiorna e ricontrolla'); sync(); }
}

/* ---------- recurring occurrences & forecast ---------- */
function occ(r, from, to) {
  const out = [], s = pd(r.start), e = r.end ? pd(r.end) : null, f = pd(from), T = pd(to);
  if (r.freq === 'w') {
    const d = new Date(s);
    if (d < f) d.setDate(d.getDate() + 7 * Math.ceil(Math.round((f - d) / 864e5) / 7));
    for (; d <= T && (!e || d <= e); d.setDate(d.getDate() + 7)) out.push(ymd(d));
  } else {
    const n = { m: 1, '2m': 2, '3m': 3, '6m': 6, y: 12 }[r.freq] || 1;
    for (let k = 0; k < 2000; k++) {
      const y = s.getFullYear(), m = s.getMonth() + k * n;
      const d = new Date(y, m, Math.min(s.getDate(), new Date(y, m + 1, 0).getDate()));
      if (d > T || (e && d > e)) break;
      if (d >= f) out.push(ymd(d));
    }
  }
  return out;
}
function doneSet() {
  const s = new Set();
  for (const x of items('tx')) if (x.rec) s.add(x.rec + '|' + x.occ);
  for (const r of items('rec')) for (const d of r.skip || []) s.add(r.id + '|' + d);
  return s;
}
function balanceNow(accId) {
  const T = today();
  return items('acc').filter(a => !accId || a.id === accId).reduce((a, x) => a + (+x.initial || 0), 0) +
    items('tx').filter(x => x.date <= T && (!accId || x.acc === accId)).reduce((a, x) => a + sg(x), 0);
}
function forecast() {
  const T = today(), t = pd(T);
  const from = ymd(new Date(t.getFullYear(), t.getMonth(), 1));
  const to = ymd(new Date(t.getFullYear(), t.getMonth() + 12, 0));
  const done = doneSet(), ev = [];
  for (const x of items('tx')) if (x.date > T && x.date <= to) ev.push({ date: x.date, name: x.desc, amt: sg(x), cat: x.cat, tx: x.id, lid: x._lid });
  for (const r of items('rec')) {
    if (r.on === false) continue;
    for (const d of occ(r, from, to)) {
      if (done.has(r.id + '|' + d)) continue;
      ev.push({ date: d < T ? T : d, orig: d, late: d < T, name: r.name, amt: r.kind === 'in' ? +r.amount : -r.amount, cat: r.cat, rec: r.id, lid: r._lid });
    }
  }
  ev.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : b.amt - a.amt);
  const start = balanceNow();
  let bal = start;
  const months = [];
  for (let i = 0; i < 12; i++) {
    const y = t.getFullYear(), m = t.getMonth() + i;
    const d = new Date(y, m, 1), k = ymd(d).slice(0, 7);
    const list = ev.filter(e => e.date.slice(0, 7) === k);
    const inc = list.filter(e => e.amt > 0).reduce((a, e) => a + e.amt, 0);
    const out = -list.filter(e => e.amt < 0).reduce((a, e) => a + e.amt, 0);
    let low = bal;
    for (const e of list) { bal += e.amt; low = Math.min(low, bal); }
    months.push({ k, label: MESI[d.getMonth()] + (d.getFullYear() !== t.getFullYear() ? ' ' + d.getFullYear() : ''), short: mShort(d.getMonth()), inc, out, close: bal, low, list });
  }
  return { start, months, ev };
}

/* ---------- render ---------- */
let view = 'previsione', mCursor = today().slice(0, 7);
const VIEWS = ['previsione', 'movimenti', 'ricorrenti', 'conti', 'famiglia'];
function route() {
  const h = location.hash.slice(1);
  view = VIEWS.includes(h) ? h : 'previsione';
  for (const a of document.querySelectorAll('#tabs a')) { if (a.hash === '#' + view) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
  render();
}
addEventListener('hashchange', route);

const tagL = x => cur === 'all' && active().length > 1 ? lname(L.find(l => l.id === x._lid) || {}) : '';
const byWho = x => x.by && ME && x.by !== ME.email ? 'inserito da ' + (x.byName || x.by) : '';

function render() {
  if (!$('#gate').hidden || !L.length) return;
  const multi = active().length > 1;
  $('a[href="#famiglia"]').hidden = mode === 'local';
  $('#ledgers').innerHTML = multi ? [['all', 'Tutto']].concat(active().map(l => [l.id, lname(l)])).map(([id, n]) => `<button type="button" data-lg="${esc(id)}" aria-pressed="${cur === id}">${esc(n)}</button>`).join('') : '';
  if (!multi && cur === 'all' && active()[0]) cur = active()[0].id;
  const empty = !items('acc').length && !items('tx').length && !items('rec').length;
  const showEmpty = empty && (view === 'previsione' || view === 'movimenti');
  $('#empty').hidden = !showEmpty;
  $('#btnSample').hidden = mode !== 'local';
  $('#emptyTxt').textContent = cur === 'all' || curL()?.kind !== 'common'
    ? 'Crea un conto con il saldo di oggi, poi aggiungi entrate e spese ricorrenti (stipendio, affitto, bollette…). La previsione a 12 mesi si costruisce da sola.'
    : 'Questo è il budget comune della famiglia: aggiungi un conto comune e le spese condivise (affitto, bollette, spesa). Tutti i familiari invitati lo vedono.';
  for (const v of VIEWS) $('#v-' + v).hidden = v !== view || showEmpty;
  const cats = new Set([...CATS, ...items('tx').map(x => x.cat), ...items('rec').map(x => x.cat)].filter(Boolean));
  $('#catList').innerHTML = [...cats].map(c => `<option value="${esc(c)}">`).join('');
  if (showEmpty) return;
  if (view === 'previsione') renderForecast();
  if (view === 'movimenti') renderTx();
  if (view === 'ricorrenti') renderRec();
  if (view === 'conti') { renderAcc(); renderData(); }
  if (view === 'famiglia') renderFam();
}

let F = null;
function renderForecast() {
  F = forecast();
  const { start, months } = F;
  const end = months[11].close;
  const lowM = months.reduce((a, m) => m.low < a.low ? m : a, months[0]);
  const neg = months.find(m => m.low < 0);
  const monthly = items('rec').filter(r => r.on !== false).reduce((a, r) => a + (r.kind === 'in' ? 1 : -1) * r.amount * (FREQ[r.freq] || FREQ.m)[1], 0);
  const who = cur === 'all' ? '' : curL()?.kind === 'common' ? 'La famiglia' : '';
  $('#finding').textContent = neg
    ? `A ${neg.label} rischi di andare sotto zero (${money0(neg.low)})`
    : end >= start
      ? `Tra 12 mesi ${who ? who + ' dovrebbe avere' : 'dovresti avere'} circa ${money0(end)}`
      : `Nei prossimi 12 mesi il saldo scende a circa ${money0(end)}`;
  const diff = end - start;
  $('#kpis').innerHTML = [
    ['Saldo oggi', money(start), ''],
    [`Fine ${months[11].label}`, money0(end), (diff >= 0 ? '+' : '') + money0(diff)],
    ['Punto più basso', money0(lowM.low), lowM.label, lowM.low < 0 ? 'hot' : ''],
    ['Ricorrenti, netto al mese', (monthly >= 0 ? '+' : '') + money0(monthly), '']
  ].map(([l, v, s, c]) => `<div class="kpi ${c || ''}"><b>${esc(v)}</b><span>${esc(l)}${s ? ' · ' + esc(s) : ''}</span></div>`).join('');
  drawChart();

  const max = Math.max(1, ...months.map(m => Math.abs(m.close)));
  const lt = e => cur === 'all' && active().length > 1 ? ' · ' + lname(L.find(l => l.id === e.lid) || {}) : '';
  $('#months').innerHTML = months.map((m, i) => `
    <details class="m"${i === 0 ? ' open' : ''}>
      <summary>
        <span class="mname">${esc(m.label)}</span>
        <span class="flows"><span class="i">+${money0(m.inc)}</span><span class="o">−${money0(m.out)}</span></span>
        <span class="close ${m.close < 0 ? 'neg' : ''}">${money0(m.close)}</span>
        <span class="mbar"><i class="${m.close < 0 ? 'neg' : ''}" style="width:${Math.abs(m.close) / max * 100}%"></i></span>
      </summary>
      ${m.list.length ? m.list.map(e => `<div class="ev"><span class="tag">${dShort(e.orig || e.date)}</span><span>${esc(e.name)} <span class="tag">${esc((e.cat || '') + (e.tx ? ' · pianificata' : '') + lt(e))}</span>${e.late ? ' <span class="late">in ritardo</span>' : ''}</span><span class="amt ${e.amt > 0 ? 'in' : 'out'}">${e.amt > 0 ? '+' : '−'}${money(Math.abs(e.amt))}</span></div>`).join('') : '<p class="muted small">Nessun movimento previsto.</p>'}
    </details>`).join('');

  const lim = addDays(today(), 21);
  const due = F.ev.filter(e => e.rec && (e.orig || e.date) <= lim).slice(0, 8);
  $('#due').innerHTML = due.length ? due.map(e => `
    <div class="due">
      <span><b>${esc(e.name)}</b><br><span class="tag">${esc(dShort(e.orig) + lt(e))}</span>${e.late ? ' <span class="late">in ritardo</span>' : ''}</span>
      <span class="amt ${e.amt > 0 ? 'in' : 'out'}">${e.amt > 0 ? '+' : '−'}${money(Math.abs(e.amt))}</span>
      <span class="acts"><button class="ghost" data-reg="${esc(e.lid)}|${esc(e.rec)}|${esc(e.orig)}">Registra</button><button data-skip="${esc(e.lid)}|${esc(e.rec)}|${esc(e.orig)}">Salta</button></span>
    </div>`).join('') : '<p class="muted small">Niente in scadenza.</p>';

  const mo = r => r.amount * (FREQ[r.freq] || FREQ.m)[1];
  const recs = items('rec').sort((a, b) => mo(b) - mo(a));
  $('#scenario').innerHTML = recs.length ? recs.map(r => `
    <label class="sw"><input type="checkbox" data-on="${esc(r._lid)}|${esc(r.id)}"${r.on !== false ? ' checked' : ''}><span>${esc(r.name)}${tagL(r) ? ` <span class="who">${esc(tagL(r))}</span>` : ''}</span><span class="amt ${r.kind}">${r.kind === 'in' ? '+' : '−'}${money0(mo(r))}/mese</span></label>`).join('')
    : '<p class="muted small">Aggiungi delle voci ricorrenti per costruire lo scenario.</p>';
}

function drawChart() {
  const svg = $('#chart'); if (!F || svg.closest('[hidden]')) return;
  const W = svg.clientWidth || 600, H = svg.clientHeight || 240;
  const pts = [{ v: F.start, l: 'oggi' }, ...F.months.map(m => ({ v: m.close, l: m.short }))];
  const vals = pts.map(p => p.v), lo = Math.min(0, ...vals), hi = Math.max(...vals, 1);
  const padX = Math.max(16, W * .04), top = 34, bot = 30;
  const x = i => padX + i * (W - 2 * padX) / (pts.length - 1);
  const y = v => top + (hi - v) / ((hi - lo) || 1) * (H - top - bot);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
  const area = line + `L${x(pts.length - 1)},${H}L${x(0)},${H}Z`;
  const minI = vals.indexOf(Math.min(...vals));
  const step = W < 480 ? 2 : 1;
  let s = `<path d="${area}" fill="var(--land)"/>`;
  if (lo < 0) s += `<line x1="0" x2="${W}" y1="${y(0)}" y2="${y(0)}" stroke="var(--hot)" stroke-dasharray="4 4"/><text x="${W - 8}" y="${y(0) - 6}" text-anchor="end" style="fill:var(--hot)">0 €</text>`;
  s += `<path d="${line}" fill="none" stroke="var(--ink)" stroke-width="2.5" stroke-linejoin="round"/>`;
  s += pts.map((p, i) => `<circle cx="${x(i)}" cy="${y(p.v)}" r="${i === minI ? 6 : 3.5}" fill="${i === minI ? 'var(--hot)' : 'var(--ink)'}"/>` +
    (i % step === 0 || i === pts.length - 1 ? `<text x="${x(i)}" y="${H - 9}" text-anchor="middle">${esc(p.l)}</text>` : '')).join('');
  const lx = Math.min(Math.max(x(minI), 60), W - 60);
  s += `<text x="${lx}" y="${Math.max(16, y(vals[minI]) - 12)}" text-anchor="middle" style="font-weight:800;fill:var(--hot)">min ${esc(money0(vals[minI]))}</text>`;
  const ex = Math.min(x(pts.length - 1), W - 60);
  if (pts.length - 1 !== minI) s += `<text x="${ex}" y="${Math.max(16, y(vals[pts.length - 1]) - 12)}" text-anchor="middle" style="font-weight:800">${esc(money0(vals[pts.length - 1]))}</text>`;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.innerHTML = s;
}
const chartObs = new ResizeObserver(() => drawChart());
chartObs.observe($('#chart'));

const accName = id => (items('acc').find(a => a.id === id) || {}).name || '';
function renderTx() {
  const [yy, mm] = mCursor.split('-').map(Number);
  $('#mLabel').textContent = MESI[mm - 1] + ' ' + yy;
  const q = $('#q').value.trim().toLowerCase();
  const all = items('tx').filter(x => x.date.slice(0, 7) === mCursor);
  const list = all.filter(x => !q || ((x.desc || '') + ' ' + (x.cat || '') + ' ' + (x.byName || '')).toLowerCase().includes(q)).sort((a, b) => a.date < b.date ? 1 : -1);
  const inc = all.filter(x => x.kind === 'in').reduce((a, x) => a + +x.amount, 0);
  const out = all.filter(x => x.kind === 'out').reduce((a, x) => a + +x.amount, 0);
  $('#mSum').innerHTML = [['Entrate', '+' + money(inc)], ['Uscite', '−' + money(out)], ['Differenza', money(inc - out)]].map(([l, v]) => `<div><span>${l}</span><b>${esc(v)}</b></div>`).join('');
  const T = today();
  let html = '', last = '';
  for (const x of list) {
    if (x.date !== last) { html += `<div class="day">${esc(dayLabel(x.date))}</div>`; last = x.date; }
    html += `<button class="item" data-edit="tx" data-lid="${esc(x._lid)}" data-id="${esc(x.id)}"><span class="t">${esc(x.desc || x.cat || 'Movimento')}</span><span class="amt ${x.kind}">${x.kind === 'in' ? '+' : '−'}${money(+x.amount)}</span><span class="s">${esc([x.cat, accName(x.acc), tagL(x), byWho(x), x.date > T ? 'pianificato' : '', x.rec ? 'da ricorrente' : ''].filter(Boolean).join(' · '))}</span></button>`;
  }
  $('#txList').innerHTML = html || '<p class="muted">Nessun movimento in questo mese.</p>';
  const by = {};
  for (const x of all.filter(x => x.kind === 'out')) by[x.cat || 'Altro'] = (by[x.cat || 'Altro'] || 0) + +x.amount;
  const cats = Object.entries(by).sort((a, b) => b[1] - a[1]), top = cats[0] ? cats[0][1] : 1;
  $('#cats').innerHTML = cats.length ? cats.map(([c, v]) => `<div class="cat"><div class="l"><span>${esc(c)}</span><b>${money(v)}</b></div><div class="b"><i style="width:${v / top * 100}%"></i></div></div>`).join('') : '<p class="muted small">Nessuna uscita registrata.</p>';
}

function nextOcc(r) { const n = occ(r, today(), addDays(today(), 800))[0]; return n ? dShort(n) + ' ' + pd(n).getFullYear() : 'terminata'; }
function renderRec() {
  const recs = items('rec');
  const mo = r => +r.amount * (FREQ[r.freq] || FREQ.m)[1];
  const inc = recs.filter(r => r.kind === 'in' && r.on !== false).reduce((a, r) => a + mo(r), 0);
  const out = recs.filter(r => r.kind === 'out' && r.on !== false).reduce((a, r) => a + mo(r), 0);
  $('#rSum').innerHTML = [['Entrate fisse al mese', '+' + money(inc)], ['Spese fisse al mese', '−' + money(out)], ['Margine al mese', money(inc - out)]].map(([l, v]) => `<div><span>${l}</span><b>${esc(v)}</b></div>`).join('');
  const sorted = recs.sort((a, b) => (a.kind === b.kind ? mo(b) - mo(a) : a.kind === 'in' ? -1 : 1));
  $('#recList').innerHTML = sorted.length ? sorted.map(r => `<button class="item${r.on === false ? ' off' : ''}" data-edit="rec" data-lid="${esc(r._lid)}" data-id="${esc(r.id)}"><span class="t">${esc(r.name)}</span><span class="amt ${r.kind}">${r.kind === 'in' ? '+' : '−'}${money(+r.amount)}</span><span class="s">${esc([(FREQ[r.freq] || FREQ.m)[0], r.cat, tagL(r), 'prossima: ' + nextOcc(r), r.on === false ? 'esclusa dalla previsione' : ''].filter(Boolean).join(' · '))}</span><span class="s">${r.freq !== 'm' ? '≈ ' + money0(mo(r)) + '/mese' : ''}</span></button>`).join('') : '<p class="muted">Nessuna voce ricorrente. Aggiungi stipendio, affitto, bollette, abbonamenti…</p>';
}

function renderAcc() {
  const accs = items('acc');
  $('#accList').innerHTML = accs.length ? accs.map(a => `<button class="item" data-edit="acc" data-lid="${esc(a._lid)}" data-id="${esc(a.id)}"><span class="t">${esc(a.name)}</span><span class="amt">${money(balanceNow(a.id))}</span><span class="s">${esc(['Saldo iniziale ' + money(+a.initial || 0), tagL(a)].filter(Boolean).join(' · '))}</span></button>`).join('') + `<div class="item" style="cursor:default"><span class="t">Totale</span><span class="amt">${money(balanceNow())}</span></div>` : '<p class="muted">Nessun conto. Creane uno con il saldo di oggi.</p>';
}
function renderData() {
  const local = mode === 'local';
  $('#dataInfo').textContent = local
    ? 'L’app non è ancora collegata al custode di famiglia (mancano CLIENT_ID e API_URL in config.js): per ora i dati restano solo in questo browser, non cifrati.'
    : `Accesso come ${ME ? ME.email : '—'}. I dati sono cifrati su questo dispositivo con la tua chiave (codice di sicurezza ${fpShow(VAULT && VAULT.fp)}) e salvati nella cartella “Budget di famiglia” del Google Drive di chi gestisce la famiglia. Né Google né il custode possono leggerli.`;
  for (const id of ['btnOut', 'btnLock', 'btnPin', 'btnOutAll']) { const el = $('#' + id); if (el) el.hidden = local; }
}

function renderFam() {
  const box = $('#famBody');
  if (mode === 'local') { box.innerHTML = '<p class="muted">Collega il custode di famiglia per condividere il budget (vedi README).</p>'; return; }
  const myCode = `<div class="note">Il tuo codice di sicurezza: <b>${esc(fpShow(VAULT && VAULT.fp))}</b>. Se qualcuno ti chiede di confrontarlo, deve vedere lo stesso codice.</div>`;
  if (!isAdmin()) {
    box.innerHTML = `<h2>Famiglia</h2><p>Vedi il tuo budget personale e quello comune della famiglia. Gli altri familiari non vedono il tuo budget personale; chi gestisce la famiglia vede tutti i budget.</p>${myCode}`;
    return;
  }
  const mem = (ADM && ADM.members) || [];
  const state = m => m.revoked ? ['revocato', 'late'] : !m.fp ? ['invitato, non ha ancora fatto l’accesso', 'who'] : m.fp !== m.approved ? ['da approvare', 'late'] : ['attivo', 'ok'];
  box.innerHTML = `
    <h2>Invita un familiare</h2>
    <p class="muted">Avrà il suo budget personale (lo vedete solo lui e tu) e potrà vedere e modificare il budget comune. Riceverà un’email dal tuo Gmail con il link all’app; dopo il primo accesso dovrai approvarlo confrontando un codice.</p>
    <form class="inv" id="invForm">
      <div><label for="invName">Nome</label><input id="invName" autocomplete="off" maxlength="40" placeholder="Es. Giulia"></div>
      <div><label for="invEmail">Email Google</label><input id="invEmail" type="email" autocomplete="off" maxlength="120" placeholder="nome@gmail.com"></div>
      <button class="primary" type="submit">Invita</button>
    </form>
    <h2 class="mt">Membri</h2>
    <div class="mem"><span><b>${esc(ME.name)}</b> (tu, amministratore)<br><span class="who">${esc(ME.email)}</span></span><span class="tag">${esc(fpShow(VAULT && VAULT.fp))}</span></div>
    ${mem.map(m => { const [st, cls] = state(m); const l = Object.values(E).find(x => x.kind === 'member' && x.email === m.email);
      return `<div class="mem"><span><b>${esc(m.name)}</b> <span class="${cls}">${esc(st)}</span><br><span class="who">${esc(m.email)}</span>${m.fp && m.fp !== m.approved && !m.revoked ? `<br><span class="who">Codice da confrontare: <b>${esc(fpShow(m.fp))}</b></span>` : ''}</span>
      <span class="acts">${m.revoked ? `<button class="ghost" type="button" data-reinv="${esc(m.email)}">Invita di nuovo</button>`
        : `${m.fp && m.fp !== m.approved ? `<button class="primary" type="button" data-approve="${esc(m.email)}">Approva</button>` : ''}<button class="ghost" type="button" data-copy="1">Copia link app</button>${l ? `<button class="danger" type="button" data-revoke="${esc(l.id)}">Revoca accesso</button>` : ''}`}</span></div>`; }).join('') || '<p class="muted">Nessun familiare invitato.</p>'}
    ${myCode}
    <h2 class="mt">Registro attività</h2>
    <p class="muted small">Accessi, inviti, approvazioni, revoche e tentativi rifiutati. È salvato anche come file nella cartella del tuo Drive.</p>
    <button class="ghost" type="button" id="btnLog">Mostra registro</button>
    <div id="logList"></div>`;
  $('#invForm').onsubmit = e => { e.preventDefault(); invite($('#invName').value, $('#invEmail').value); };
  $('#btnLog').onclick = async () => {
    try {
      const r = await Api.log();
      $('#logList').innerHTML = r.log.length ? r.log.map(x => `<div class="ev"><span class="tag">${esc(new Date(x.t).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' }))}<br>${esc(new Date(x.t).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }))}</span><span><b>${esc(x.a)}</b> <span class="tag">${esc(x.e)}</span><br><span class="tag">${esc(x.d)}</span></span><span></span></div>`).join('') : '<p class="muted small">Registro vuoto.</p>';
    } catch (e) { toast('Registro non disponibile'); }
  };
}

/* ---------- forms ---------- */
const FORMS = {
  tx: { title: ['Nuovo movimento', 'Modifica movimento'], fields: ['lg', 'kind', 'amount', 'desc', 'date', 'cat', 'acc'] },
  plan: { title: ['Spesa pianificata', 'Modifica'], fields: ['lg', 'kind', 'amount', 'desc', 'date', 'cat', 'acc'] },
  rec: { title: ['Nuova voce ricorrente', 'Modifica ricorrente'], fields: ['lg', 'kind', 'amount', 'name', 'freq', 'start', 'cat', 'acc', 'on'] },
  acc: { title: ['Nuovo conto', 'Modifica conto'], fields: ['lg', 'name', 'initial'] }
};
let editing = null;
function field(f, o) {
  const v = k => esc(o[k] ?? '');
  switch (f) {
    case 'lg': {
      const ls_ = active();
      if (ls_.length < 2) return '';
      return `<label for="f-lg">Budget</label><select id="f-lg"${editing.id ? ' disabled' : ''}>${ls_.map(l => `<option value="${esc(l.id)}"${o._lid === l.id ? ' selected' : ''}>${esc(lname(l))}</option>`).join('')}</select>`;
    }
    case 'kind': return `<div class="seg" role="radiogroup" aria-label="Tipo"><label><input type="radio" name="kind" id="f-kind-out" value="out"${o.kind !== 'in' ? ' checked' : ''}><span>Uscita</span></label><label><input type="radio" name="kind" id="f-kind-in" value="in"${o.kind === 'in' ? ' checked' : ''}><span>Entrata</span></label></div>`;
    case 'amount': return `<label for="f-amount">Importo (€)</label><input id="f-amount" inputmode="decimal" required value="${o.amount != null ? esc(String(o.amount).replace('.', ',')) : ''}" placeholder="0,00">`;
    case 'initial': return `<label for="f-initial">Saldo di oggi (€)</label><input id="f-initial" inputmode="decimal" value="${o.initial != null ? esc(String(o.initial).replace('.', ',')) : ''}" placeholder="0,00">`;
    case 'desc': return `<label for="f-desc">Descrizione</label><input id="f-desc" value="${v('desc')}" placeholder="Es. Spesa al supermercato">`;
    case 'name': return `<label for="f-name">Nome</label><input id="f-name" required value="${v('name')}" placeholder="${editing.col === 'acc' ? 'Es. Conto corrente' : 'Es. Affitto'}">`;
    case 'date': return `<label for="f-date">Data</label><input id="f-date" type="date" required value="${v('date')}">`;
    case 'start': return `<div class="two"><div><label for="f-start">Prima scadenza</label><input id="f-start" type="date" required value="${v('start')}"></div><div><label for="f-end">Fine (facoltativa)</label><input id="f-end" type="date" value="${v('end')}"></div></div>`;
    case 'freq': return `<label for="f-freq">Frequenza</label><select id="f-freq">${Object.entries(FREQ).map(([k, [l]]) => `<option value="${k}"${(o.freq || 'm') === k ? ' selected' : ''}>${l}</option>`).join('')}</select>`;
    case 'cat': return `<label for="f-cat">Categoria</label><input id="f-cat" list="catList" value="${v('cat')}" placeholder="Es. Casa">`;
    case 'acc': return `<label for="f-acc">Conto</label><select id="f-acc"></select>`;
    case 'on': return `<label class="sw"><input type="checkbox" id="f-on"${o.on !== false ? ' checked' : ''}><span>Includi nella previsione</span></label>`;
  }
  return '';
}
function fillAcc() {
  const sel = $('#f-acc'); if (!sel) return;
  const lid = $('#f-lg') ? $('#f-lg').value : editing.o._lid;
  const l = L.find(x => x.id === lid);
  const accs = l ? l.data.acc.filter(a => !a.del) : [];
  const want = editing.o.acc;
  sel.innerHTML = accs.length ? accs.map(a => `<option value="${esc(a.id)}"${want === a.id ? ' selected' : ''}>${esc(a.name)}</option>`).join('') : `<option value="__new">${l && l.kind === 'common' ? 'Conto comune' : 'Conto principale'} (verrà creato)</option>`;
}
function openForm(type, lid, id, preset) {
  const col = type === 'plan' ? 'tx' : type;
  const defL = cur !== 'all' ? cur : (myLedger() || {}).id;
  lid = lid || defL;
  const l = L.find(x => x.id === lid);
  const o = id && l ? { ...l.data[col].find(x => x.id === id), _lid: lid } : { ...preset, _lid: lid };
  if (!id) {
    if (type === 'tx') o.date ??= today();
    if (type === 'plan') o.date ??= addDays(today(), 30);
    if (type === 'rec') o.start ??= today();
  }
  editing = { type, col, id, o };
  $('#dlgTitle').textContent = FORMS[type].title[id ? 1 : 0];
  $('#fields').innerHTML = FORMS[type].fields.map(f => field(f, o)).join('');
  fillAcc();
  if ($('#f-lg')) $('#f-lg').onchange = fillAcc;
  $('#btnDel').hidden = !id;
  $('#dlg').showModal();
  const first = $('#f-amount') || $('#f-name'); if (first) first.focus();
}
const num = s => { s = String(s || '').trim().replace(/\s|€/g, ''); if (s.includes(',') || /^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '').replace(',', '.'); return Number(s); };
$('#frm').addEventListener('submit', e => {
  e.preventDefault();
  const { col, id, o } = editing;
  const g = k => { const el = $('#f-' + k); return el ? el.value.trim() : undefined; };
  const lid = g('lg') || o._lid;
  const l = L.find(x => x.id === lid);
  if (!l) return toast('Scegli un budget');
  const n = { ...o, id: id || uid() };
  delete n.del; delete n._lid;
  if (!id && ME) { n.by = ME.email; n.byName = ME.name; }
  if (col === 'acc') {
    n.name = g('name'); n.initial = num(g('initial')) || 0;
    if (!n.name) return toast('Dai un nome al conto');
  } else {
    n.kind = $('#f-kind-in').checked ? 'in' : 'out';
    n.amount = Math.abs(num(g('amount')));
    if (!n.amount) return toast('Inserisci un importo valido');
    n.cat = g('cat') || '';
    let acc = g('acc');
    if (acc === '__new') { acc = uid(); put('acc', { id: acc, name: l.kind === 'common' ? 'Conto comune' : 'Conto principale', initial: 0 }, lid); }
    n.acc = acc;
    if (col === 'tx') { n.desc = g('desc'); n.date = g('date'); if (!n.date) return toast('Scegli una data'); }
    else {
      n.name = g('name'); n.freq = g('freq'); n.start = g('start'); n.end = g('end') || ''; n.on = $('#f-on').checked;
      if (!n.name) return toast('Dai un nome alla voce');
      if (!n.start) return toast('Scegli la prima scadenza');
      if (n.end && n.end < n.start) return toast('La fine è prima dell’inizio');
    }
  }
  put(col, n, lid);
  $('#dlg').close();
});
$('#btnCancel').addEventListener('click', () => $('#dlg').close());
$('#btnDel').addEventListener('click', () => { const { col, o } = editing; $('#dlg').close(); remove(col, o); });

/* ---------- clicks ---------- */
const findIn = (lid, col, id) => { const l = L.find(x => x.id === lid); const o = l && l.data[col].find(x => x.id === id); return o ? { ...o, _lid: lid } : null; };
document.addEventListener('click', e => {
  const t = e.target.closest('[data-add],[data-edit],[data-reg],[data-skip],[data-lg],[data-revoke],[data-reinv],[data-copy],[data-approve]');
  if (!t) return;
  const d = t.dataset;
  if (d.lg) { cur = d.lg; saveCache(); render(); }
  else if (d.add) openForm(d.add);
  else if (d.edit) openForm(d.edit, d.lid, d.id);
  else if (d.revoke) { const l = L.find(x => x.id === d.revoke) || E[d.revoke]; confirmBox(`Revocare l’accesso a ${l.name}? Tutti i suoi dispositivi vengono scollegati e non riceverà più le chiavi. I dati restano nel tuo Drive.`, 'Revoca', () => revoke(d.revoke)); }
  else if (d.reinv) { const m = ADM.members.find(x => x.email === d.reinv); invite(m.name, m.email); }
  else if (d.approve) { const m = ADM.members.find(x => x.email === d.approve); confirmBox(`Approva ${m.name} solo se sul suo telefono vede esattamente questo codice: ${fpShow(m.fp)}. Confrontatelo a voce o al telefono, non per messaggio.`, 'Approva', () => approve(m.email, m.fp)); }
  else if (d.copy) copy(APP_URL, 'Link dell’app copiato');
  else {
    const [lid, rid, day] = (d.reg || d.skip).split('|');
    const r = findIn(lid, 'rec', rid); if (!r) return;
    if (d.skip) {
      put('rec', { ...r, skip: [...(r.skip || []), day] }, lid);
      toast('Scadenza saltata', 'Annulla', () => { const c = findIn(lid, 'rec', rid); put('rec', { ...c, skip: (c.skip || []).filter(x => x !== day) }, lid); });
    } else openForm('tx', lid, null, { kind: r.kind, amount: r.amount, desc: r.name, cat: r.cat, acc: r.acc, date: day <= today() ? day : today(), rec: r.id, occ: day });
  }
});
document.addEventListener('change', e => {
  const k = e.target.dataset && e.target.dataset.on;
  if (k) { const [lid, id] = k.split('|'); const r = findIn(lid, 'rec', id); if (r) put('rec', { ...r, on: e.target.checked }, lid); }
});
$('#q').addEventListener('input', renderTx);
const shiftM = n => { const [y, m] = mCursor.split('-').map(Number); mCursor = ymd(new Date(y, m - 1 + n, 1)).slice(0, 7); renderTx(); };
$('#mPrev').addEventListener('click', () => shiftM(-1));
$('#mNext').addEventListener('click', () => shiftM(1));

async function copy(text, ok) {
  try { await navigator.clipboard.writeText(text); toast(ok); }
  catch (e) { $('#importBox').hidden = false; $('#importTxt').value = text; $('#importTxt').select(); location.hash = '#conti'; toast('Copia il testo selezionato'); }
}
$('#btnSync').addEventListener('click', () => sync());
$('#btnOut').addEventListener('click', () => { signOut(); toast('Sei uscito da questo dispositivo'); });
$('#btnCopy').addEventListener('click', () => confirmBox('Il backup è un testo NON cifrato con tutti i dati del budget mostrato. Incollalo solo in un posto sicuro (per esempio un gestore di password) e cancellalo dagli appunti dopo l’uso.', 'Copia', () => copy(JSON.stringify(cur === 'all' ? myLedger().data : curL().data), 'Backup copiato negli appunti')));
$('#btnImport').addEventListener('click', () => { $('#importBox').hidden = !$('#importBox').hidden; $('#importTxt').value = ''; });
$('#btnDoImport').addEventListener('click', () => {
  const l = cur === 'all' ? myLedger() : curL();
  if (!l) return;
  try {
    const x = JSON.parse($('#importTxt').value);
    if (!x || !COLS.some(c => Array.isArray(x[c]))) throw 0;
    let n = 0;
    for (const c of COLS) for (const it of x[c] || []) if (it && typeof it.id === 'string' && !it.del) { put(c, it, l.id); n++; }
    $('#importBox').hidden = true; $('#importTxt').value = '';
    toast(`${n} voci importate in: ${lname(l)}`);
  } catch (e) { toast('Il testo incollato non è un backup valido'); }
});
$('#btnLock').addEventListener('click', () => lock());
$('#btnOutAll').addEventListener('click', () => confirmBox('Scollegare tutti i tuoi dispositivi, compreso questo? Su ognuno dovrai rifare l’accesso con Google e inserire il PIN.', 'Esci ovunque', async () => {
  try { await Api.logoutAll(); } catch (e) {}
  await wipeDevice('signin'); toast('Tutti i tuoi dispositivi sono stati scollegati');
}));
$('#btnPin').addEventListener('click', () => {
  editing = null;
  $('#dlgTitle').textContent = 'Cambia PIN';
  $('#fields').innerHTML = '<label for="op">PIN attuale</label><input id="op" type="password" inputmode="numeric" autocomplete="current-password"><label for="np">Nuovo PIN</label><input id="np" type="password" inputmode="numeric" autocomplete="new-password"><label for="np2">Ripeti il nuovo PIN</label><input id="np2" type="password" inputmode="numeric" autocomplete="new-password">';
  $('#btnDel').hidden = true;
  const f = $('#frm');
  const handler = async e => {
    e.preventDefault(); e.stopImmediatePropagation();
    const w = weakPin($('#np').value); if (w) return toast(w);
    if ($('#np').value !== $('#np2').value) return toast('I due PIN non coincidono');
    try {
      const nv = await E2E.changePin(VAULT, $('#op').value, $('#np').value);
      await Api.setVault(nv, true); VAULT = nv; saveCache();
      $('#dlg').close(); toast('PIN cambiato');
    } catch (err) { toast(err && err.code ? 'Salvataggio non riuscito' : 'PIN attuale errato'); }
  };
  f.addEventListener('submit', handler, { capture: true });
  $('#dlg').addEventListener('close', () => f.removeEventListener('submit', handler, { capture: true }), { once: true });
  $('#dlg').showModal();
});

$('#btnSample').addEventListener('click', () => {
  const l = myLedger(); if (!l) return;
  const T = pd(today()), y = T.getFullYear(), m = T.getMonth();
  const d = (mo, day) => ymd(new Date(y, m + mo, day));
  const a1 = uid(), a2 = uid();
  const s = {
    acc: [{ id: a1, name: 'Conto corrente', initial: 2450 }, { id: a2, name: 'Risparmi', initial: 6000 }],
    rec: [
      ['Stipendio', 'in', 1850, 'm', d(0, 27), 'Stipendio'], ['Affitto', 'out', 650, 'm', d(1, 1), 'Casa'],
      ['Luce e gas', 'out', 115, '2m', d(1, 15), 'Bollette'], ['Internet', 'out', 29.9, 'm', d(0, 28), 'Bollette'],
      ['Spesa settimanale', 'out', 85, 'w', addDays(today(), 2), 'Spesa'], ['Palestra', 'out', 45, 'm', d(1, 5), 'Svago'],
      ['Assicurazione auto', 'out', 480, 'y', d(3, 10), 'Assicurazioni'], ['TARI', 'out', 140, '6m', d(2, 16), 'Tasse']
    ].map(([name, kind, amount, freq, start, cat]) => ({ id: uid(), name, kind, amount, freq, start, end: '', cat, acc: a1, on: true })),
    tx: [
      ['Supermercato', 'out', 62.4, d(0, 3), 'Spesa'], ['Benzina', 'out', 55, d(0, 6), 'Auto'], ['Cena fuori', 'out', 38, d(0, 9), 'Svago'],
      ['Farmacia', 'out', 14.5, d(0, 11), 'Salute'], ['Regali di Natale', 'out', 180, d(0, 14), 'Regali'], ['Vacanze estive', 'out', 900, d(7, 20), 'Svago']
    ].filter(x => x[3] <= today() || x[0] === 'Vacanze estive').map(([desc, kind, amount, date, cat]) => ({ id: uid(), desc, kind, amount, date, cat, acc: a1 }))
  };
  for (const c of COLS) for (const it of s[c]) { it.u = Date.now(); l.data[c].push(it); }
  saveCache(); render(); schedule();
  toast('Dati di esempio caricati: modificali o eliminali quando vuoi');
});

/* ---------- small dialogs ---------- */
let tt = 0;
function toast(msg, act, fn) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(msg)}</span>` + (act ? `<button type="button">${esc(act)}</button>` : '');
  el.hidden = false;
  if (act) el.querySelector('button').onclick = () => { el.hidden = true; fn(); };
  clearTimeout(tt); tt = setTimeout(() => { el.hidden = true; }, act ? 6000 : 4000);
}
function confirmBox(text, ok, fn) {
  editing = null;
  $('#dlgTitle').textContent = 'Sei sicuro?';
  $('#fields').innerHTML = `<p>${esc(text)}</p>`;
  $('#btnDel').hidden = true;
  const f = $('#frm'), prev = f.onsubmit;
  const sub = f.querySelector('[type=submit]'); sub.textContent = ok;
  const handler = e => { e.preventDefault(); e.stopImmediatePropagation(); $('#dlg').close(); fn(); };
  f.addEventListener('submit', handler, { capture: true, once: true });
  $('#dlg').addEventListener('close', () => { sub.textContent = 'Salva'; f.removeEventListener('submit', handler, { capture: true }); }, { once: true });
  $('#dlg').showModal();
}

/* ---------- start ---------- */
if (top !== self) { document.body.innerHTML = ''; throw new Error('framed'); }   // no clickjacking
route();
if (!Api.configured()) startLocal();
else {
  const c = ls.get('b12.enc', null);
  if (Api.signedIn() && c && c.ME) { ME = c.ME; VAULT = c.VAULT; E = c.E || {}; P = c.P || {}; WR = c.WR || []; cur = c.cur || 'all'; }
  if (Api.signedIn()) { mode = 'online'; gate(VAULT ? 'pin' : 'setup'); sync(); }
  else gate('signin');
}
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}
