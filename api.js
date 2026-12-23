// Talks to the family's Apps Script "custodian", which keeps the data in the
// owner's Google Drive. Sign in with Google once; the custodian then gives this
// device its own long-lived session, so there is no hourly reconnect.
window.Api = (() => {
  const C = () => window.CONFIG || {};
  const KEY = 'b12.session';
  let session = null, listener = () => {};
  try { session = localStorage.getItem(KEY); } catch (e) {}

  const configured = () => !!(C().CLIENT_ID && C().API_URL);
  const signedIn = () => !!session;

  async function call(action, body = {}) {
    let r;
    try {
      // text/plain keeps this a "simple" request: Apps Script answers without CORS preflight.
      r = await fetch(C().API_URL, { method: 'POST', body: JSON.stringify({ ...body, action, session }), redirect: 'follow' });
    } catch (e) { throw { code: 'offline' }; }
    let j;
    try { j = await r.json(); } catch (e) { throw { code: 'server', msg: 'Risposta non valida (' + r.status + ')' }; }
    if (!j.ok) {
      if (j.error === 'session') { session = null; try { localStorage.removeItem(KEY); } catch (e) {} }
      throw { code: j.error || 'server', msg: j.msg || '' };
    }
    return j;
  }

  function device() {
    const u = navigator.userAgent;
    const os = /Android/.test(u) ? 'Android' : /iPhone|iPad/.test(u) ? 'iPhone/iPad' : /Windows/.test(u) ? 'Windows' : /Mac/.test(u) ? 'Mac' : /Linux/.test(u) ? 'Linux' : 'altro';
    const br = /Edg\//.test(u) ? 'Edge' : /Chrome\//.test(u) ? 'Chrome' : /Firefox\//.test(u) ? 'Firefox' : /Safari\//.test(u) ? 'Safari' : 'browser';
    return br + ' su ' + os;
  }
  async function loginWith(idToken) {
    const j = await call('login', { idToken, device: device() });
    session = j.session;
    try { localStorage.setItem(KEY, session); } catch (e) {}
    return j;
  }

  // Google's own "Sign in with Google" button, drawn into el.
  let gisReady = false, pending = null;
  function gisLoaded() {
    if (!configured() || !window.google?.accounts?.id) { listener('noconfig'); return; }
    google.accounts.id.initialize({
      client_id: C().CLIENT_ID,
      callback: async resp => {
        try { const j = await loginWith(resp.credential); listener('login', j); }
        catch (e) { listener('loginerror', e); }
      },
      auto_select: false,
      use_fedcm_for_prompt: true
    });
    gisReady = true;
    if (pending) { renderButton(pending); pending = null; }
    listener('ready');
  }
  function renderButton(el) {
    if (!gisReady) { pending = el; return; }
    el.innerHTML = '';
    google.accounts.id.renderButton(el, { type: 'standard', theme: 'filled_black', size: 'large', shape: 'pill', text: 'signin_with', locale: 'it' });
  }

  async function logout() {
    try { if (session) await call('logout'); } catch (e) {}
    forget();
  }
  function forget() {
    session = null;
    try { localStorage.removeItem(KEY); } catch (e) {}
    if (window.google?.accounts?.id) google.accounts.id.disableAutoSelect();
  }
  // The Google library is loaded without an inline handler (blocked by the CSP): wait for it.
  const wait = setInterval(() => { if (window.google?.accounts?.id) { clearInterval(wait); gisLoaded(); } }, 100);
  setTimeout(() => { clearInterval(wait); if (!gisReady) listener('noconfig'); }, 20000);

  return {
    configured, signedIn, renderButton, logout, forget,
    sync: (changes, wraps) => call('sync', { changes, wraps }),
    setVault: (vault, replace) => call('setVault', { vault, replace: !!replace }),
    approve: (email, fp) => call('approve', { email, fp }),
    log: () => call('log'),
    logoutAll: () => call('logoutAll'),
    invite: (name, email, appUrl) => call('invite', { name, email, appUrl }),
    revoke: email => call('revoke', { email }),
    onState: f => { listener = f; }
  };
})();
