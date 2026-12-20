// Google Drive storage: one JSON file in the hidden "appDataFolder".
// Only this app (with your Google login) can read or write it.
window.Drive = (() => {
  const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
  const FILE = 'budget-12-mesi.json';
  const API = 'https://www.googleapis.com/drive/v3/files';
  const UP = 'https://www.googleapis.com/upload/drive/v3/files';
  let client = null, token = null, exp = 0, fileId = null;
  let listener = () => {};

  try {
    const t = JSON.parse(localStorage.getItem('b12.token') || 'null');
    if (t && t.exp > Date.now()) { token = t.token; exp = t.exp; }
  } catch (e) {}

  const configured = () => !!(window.CONFIG && CONFIG.CLIENT_ID);
  const hasToken = () => !!token && Date.now() < exp;
  const wasSigned = () => { try { return localStorage.getItem('b12.signed') === '1'; } catch (e) { return false; } };

  function gisLoaded() {
    if (!configured() || !window.google?.accounts?.oauth2) { listener('noconfig'); return; }
    client = google.accounts.oauth2.initTokenClient({ client_id: CONFIG.CLIENT_ID, scope: SCOPE, callback: () => {} });
    listener('ready');
  }

  // Must be called from a click (opens Google's popup).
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
    token = null; exp = 0; fileId = null;
    try { localStorage.removeItem('b12.token'); localStorage.removeItem('b12.signed'); } catch (e) {}
  }

  async function api(url, opt = {}) {
    if (!hasToken()) throw { code: 'auth' };
    let r;
    try {
      r = await fetch(url, { ...opt, headers: { ...(opt.headers || {}), Authorization: 'Bearer ' + token } });
    } catch (e) { throw { code: 'offline' }; }
    if (r.status === 401) { token = null; throw { code: 'auth' }; }
    if (!r.ok) throw { code: 'http', status: r.status };
    return r;
  }

  async function find() {
    const q = encodeURIComponent(`name='${FILE}' and trashed=false`);
    const r = await api(`${API}?spaces=appDataFolder&q=${q}&fields=files(id)&pageSize=10`);
    const j = await r.json();
    fileId = (j.files && j.files[0] && j.files[0].id) || null;
    return fileId;
  }

  async function load() {
    if (!fileId) await find();
    if (!fileId) return null;
    try {
      const r = await api(`${API}/${fileId}?alt=media`);
      return await r.json();
    } catch (e) {
      if (e.status === 404) { fileId = null; return load(); }
      throw e;
    }
  }

  async function save(data) {
    const body = JSON.stringify(data);
    if (!fileId) await find();
    if (fileId) {
      await api(`${UP}/${fileId}?uploadType=media`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body });
      return;
    }
    const meta = { name: FILE, parents: ['appDataFolder'], mimeType: 'application/json' };
    const b = 'b12' + Math.random().toString(36).slice(2);
    const mp = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n` +
               `--${b}\r\nContent-Type: application/json\r\n\r\n${body}\r\n--${b}--`;
    const r = await api(`${UP}?uploadType=multipart&fields=id`, { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + b }, body: mp });
    fileId = (await r.json()).id;
  }

  return { gisLoaded, signIn, signOut, load, save, hasToken, wasSigned, configured, onState: f => { listener = f; } };
})();
