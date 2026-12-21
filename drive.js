// Google Drive storage. Every budget ("ledger") is a JSON file in the owner's
// "Budget di famiglia" folder. Scope drive.file: the app sees only files it
// created, or that a person picked with Google's file picker.
window.Drive = (() => {
  const SCOPE = 'https://www.googleapis.com/auth/drive.file';
  const API = 'https://www.googleapis.com/drive/v3';
  const UP = 'https://www.googleapis.com/upload/drive/v3/files';
  const FIELDS = 'id,name,version,ownedByMe,appProperties,owners(emailAddress,displayName)';
  let client = null, token = null, exp = 0;
  let listener = () => {};

  try {
    const t = JSON.parse(localStorage.getItem('b12.token') || 'null');
    if (t && t.exp > Date.now()) { token = t.token; exp = t.exp; }
  } catch (e) {}

  const C = () => window.CONFIG || {};
  const configured = () => !!C().CLIENT_ID;
  const hasToken = () => !!token && Date.now() < exp;
  const wasSigned = () => { try { return localStorage.getItem('b12.signed') === '1'; } catch (e) { return false; } };

  function gisLoaded() {
    if (!configured() || !window.google?.accounts?.oauth2) { listener('noconfig'); return; }
    client = google.accounts.oauth2.initTokenClient({ client_id: C().CLIENT_ID, scope: SCOPE, callback: () => {} });
    listener('ready');
  }

  // Must be called from a click: it opens Google's window.
  function signIn() {
    return new Promise((resolve, reject) => {
      if (!client) return reject({ code: 'noconfig' });
      client.callback = r => {
        if (r.error) return reject({ code: 'auth', detail: r.error });
        token = r.access_token;
        exp = Date.now() + (Number(r.expires_in || 3600) - 60) * 1000;
        try {
          localStorage.setItem('b12.token', JSON.stringify({ token, exp }));
          localStorage.setItem('b12.signed', '1');
        } catch (e) {}
        resolve();
      };
      client.error_callback = e => reject({ code: 'auth', detail: e && e.type });
      client.requestAccessToken({ prompt: wasSigned() ? '' : 'consent' });
    });
  }

  function signOut() {
    if (token && window.google?.accounts?.oauth2) google.accounts.oauth2.revoke(token, () => {});
    token = null; exp = 0;
    try { localStorage.removeItem('b12.token'); localStorage.removeItem('b12.signed'); } catch (e) {}
  }

  async function api(url, opt = {}) {
    if (!hasToken()) throw { code: 'auth' };
    let r;
    try {
      r = await fetch(url, { ...opt, headers: { ...(opt.headers || {}), Authorization: 'Bearer ' + token } });
    } catch (e) { throw { code: 'offline' }; }
    if (r.status === 401) { token = null; throw { code: 'auth' }; }
    if (!r.ok) {
      let msg = '';
      try { msg = (await r.json()).error.message; } catch (e) {}
      throw { code: 'http', status: r.status, msg };
    }
    return r;
  }
  const json = async (url, opt) => (await api(url, opt)).json();

  const me = async () => (await json(`${API}/about?fields=user(emailAddress,displayName)`)).user;

  async function listLedgers() {
    const q = encodeURIComponent("appProperties has { key='b12' and value='ledger' } and trashed=false");
    let out = [], page = '';
    do {
      const j = await json(`${API}/files?q=${q}&spaces=drive&pageSize=100&fields=nextPageToken,files(${FIELDS})${page ? '&pageToken=' + page : ''}`);
      out = out.concat(j.files || []);
      page = j.nextPageToken || '';
    } while (page);
    return out;
  }

  const meta = id => json(`${API}/files/${id}?fields=${FIELDS}`);
  const read = async id => { const r = await api(`${API}/files/${id}?alt=media`); const t = await r.text(); return t ? JSON.parse(t) : null; };
  const write = (id, data) => api(`${UP}/${id}?uploadType=media`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  const setProps = (id, appProperties) => json(`${API}/files/${id}?fields=${FIELDS}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ appProperties }) });

  async function createFolder(name) {
    return json(`${API}/files?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder' }) });
  }

  async function create(name, folder, appProperties, data) {
    const m = { name, mimeType: 'application/json', appProperties, ...(folder ? { parents: [folder] } : {}) };
    const b = 'b12' + Math.random().toString(36).slice(2);
    const body = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(m)}\r\n` +
                 `--${b}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(data)}\r\n--${b}--`;
    return json(`${UP}?uploadType=multipart&fields=${FIELDS}`, { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + b }, body });
  }

  async function share(id, email, notify, message) {
    const p = new URLSearchParams({ sendNotificationEmail: notify ? 'true' : 'false' });
    if (notify && message) p.set('emailMessage', message);
    return json(`${API}/files/${id}/permissions?${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role: 'writer', type: 'user', emailAddress: email }) });
  }

  async function unshare(id, email) {
    const j = await json(`${API}/files/${id}/permissions?fields=permissions(id,emailAddress,role)`);
    for (const p of j.permissions || []) {
      if (p.role !== 'owner' && (p.emailAddress || '').toLowerCase() === email.toLowerCase()) {
        await api(`${API}/files/${id}/permissions/${p.id}`, { method: 'DELETE' });
      }
    }
  }

  // Google Picker: an invited person picks the files shared with them once,
  // which gives this app access to those files only.
  let pickerReady = null;
  function loadPicker() {
    pickerReady ??= new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'https://apis.google.com/js/api.js';
      s.onload = () => gapi.load('picker', { callback: res, onerror: rej });
      s.onerror = rej;
      document.head.appendChild(s);
    });
    return pickerReady;
  }
  async function pick() {
    if (!C().API_KEY || !C().APP_ID) throw { code: 'nopicker' };
    await loadPicker();
    return new Promise(resolve => {
      const P = google.picker;
      const view = new P.DocsView(P.ViewId.DOCS).setOwnedByMe(false).setMimeTypes('application/json').setMode(P.DocsViewMode.LIST);
      if (view.setQuery) view.setQuery('Budget');
      new P.PickerBuilder()
        .addView(view)
        .enableFeature(P.Feature.MULTISELECT_ENABLED)
        .setOAuthToken(token)
        .setDeveloperKey(C().API_KEY)
        .setAppId(String(C().APP_ID))
        .setLocale('it')
        .setTitle('Seleziona tutti i file "Budget" condivisi con te')
        .setCallback(d => {
          if (d[P.Response.ACTION] === P.Action.PICKED) resolve((d[P.Response.DOCUMENTS] || []).map(x => x[P.Document.ID]));
          else if (d[P.Response.ACTION] === P.Action.CANCEL) resolve([]);
        })
        .build().setVisible(true);
    });
  }

  return { gisLoaded, signIn, signOut, hasToken, wasSigned, configured, me, listLedgers, meta, read, write, setProps, createFolder, create, share, unshare, pick, onState: f => { listener = f; } };
})();
