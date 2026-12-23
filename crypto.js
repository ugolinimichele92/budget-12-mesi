// End-to-end encryption, with the browser's own WebCrypto only.
//
// - Every person has an ECDH P-256 key pair. The private key never leaves the
//   device unencrypted: it is stored on the server sealed with a key derived
//   from the person's PIN (PBKDF2-SHA256, 600k rounds) and, separately, with a
//   random recovery code.
// - Every budget ("ledger") has its own random AES-256-GCM data key. The admin
//   wraps it for each person allowed to read that budget (ECIES: ephemeral
//   ECDH + HKDF + AES-GCM).
// - Every record is encrypted on its own with AES-GCM; ledger id, record id and
//   timestamp are bound as additional data, so the server cannot move, swap or
//   roll back records without the decryption failing.
window.E2E = (() => {
  const S = crypto.subtle, te = new TextEncoder(), td = new TextDecoder();
  const ITER = 600000;
  const EC = { name: 'ECDH', namedCurve: 'P-256' };

  const b64 = buf => { const a = new Uint8Array(buf); let s = ''; for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000)); return btoa(s); };
  const ub64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const rnd = n => crypto.getRandomValues(new Uint8Array(n));
  const pubOnly = j => ({ kty: 'EC', crv: 'P-256', x: j.x, y: j.y });

  async function kek(secret, salt, iter) {
    const base = await S.importKey('raw', te.encode(secret.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
    return S.deriveKey({ name: 'PBKDF2', salt, iterations: iter || ITER, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function seal(key, bytes, aad) {
    const iv = rnd(12);
    const ct = await S.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(aad) }, key, bytes);
    return { iv: b64(iv), ct: b64(ct) };
  }
  async function unseal(key, o, aad) {
    return new Uint8Array(await S.decrypt({ name: 'AES-GCM', iv: ub64(o.iv), additionalData: te.encode(aad) }, key, ub64(o.ct)));
  }

  async function fingerprint(pub) {
    const h = new Uint8Array(await S.digest('SHA-256', te.encode('b12|' + pub.x + '|' + pub.y)));
    const A = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';   // Crockford base32
    let s = ''; for (let i = 0; i < 10; i++) s += A[h[i] & 31];
    return s;                                       // 50 bits, shown as XXXXX-XXXXX
  }
  function recoveryCode() {
    const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';     // 32 symbols: no bias from 256 % 32
    const r = rnd(25); let s = '';
    for (let i = 0; i < 25; i++) s += A[r[i] % 32];
    return s.match(/.{5}/g).join('-');               // 125 bits
  }
  const normCode = c => String(c).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const importPriv = jwk => S.importKey('jwk', jwk, EC, false, ['deriveBits']);

  // New person: key pair + vault sealed with PIN and with recovery code.
  async function createVault(pin) {
    const kp = await S.generateKey(EC, true, ['deriveBits']);
    const pub = pubOnly(await S.exportKey('jwk', kp.publicKey));
    const privJwk = await S.exportKey('jwk', kp.privateKey);
    const bytes = te.encode(JSON.stringify(privJwk));
    const code = recoveryCode();
    const salt = rnd(16), rsalt = rnd(16);
    const v = { ver: 1, iter: ITER, pub, fp: await fingerprint(pub), salt: b64(salt), rsalt: b64(rsalt) };
    v.pin = await seal(await kek(pin, salt), bytes, 'vault-pin|' + v.fp);
    v.rec = await seal(await kek(normCode(code), rsalt), bytes, 'vault-rec|' + v.fp);
    bytes.fill(0);
    return { vault: v, code, priv: await importPriv(privJwk) };
  }

  async function openVault(v, pin) {
    const bytes = await unseal(await kek(pin, ub64(v.salt), v.iter), v.pin, 'vault-pin|' + v.fp);
    const priv = await importPriv(JSON.parse(td.decode(bytes)));
    bytes.fill(0);
    return priv;
  }

  // Forgotten PIN: open with the recovery code and seal again with a new PIN (same keys).
  async function resetPin(v, code, newPin) {
    const bytes = await unseal(await kek(normCode(code), ub64(v.rsalt), v.iter), v.rec, 'vault-rec|' + v.fp);
    const salt = rnd(16);
    const nv = { ...v, salt: b64(salt), iter: ITER };
    nv.pin = await seal(await kek(newPin, salt), bytes, 'vault-pin|' + v.fp);
    const priv = await importPriv(JSON.parse(td.decode(bytes)));
    bytes.fill(0);
    return { vault: nv, priv };
  }
  async function changePin(v, oldPin, newPin) {
    const bytes = await unseal(await kek(oldPin, ub64(v.salt), v.iter), v.pin, 'vault-pin|' + v.fp);
    const salt = rnd(16);
    const nv = { ...v, salt: b64(salt), iter: ITER };
    nv.pin = await seal(await kek(newPin, salt), bytes, 'vault-pin|' + v.fp);
    bytes.fill(0);
    return nv;
  }

  async function shared(priv, pub, info) {
    const pk = await S.importKey('jwk', pubOnly(pub), EC, false, []);
    const bits = await S.deriveBits({ name: 'ECDH', public: pk }, priv, 256);
    const hk = await S.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
    return S.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: te.encode(info) }, hk, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  async function newKey() {
    const raw = rnd(32);
    return { raw, key: await S.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']) };
  }
  // Seal a ledger key for one recipient's public key.
  async function wrap(dk, pub, ledgerId) {
    const eph = await S.generateKey(EC, true, ['deriveBits']);
    const epk = pubOnly(await S.exportKey('jwk', eph.publicKey));
    const fp = await fingerprint(pub);
    const k = await shared(eph.privateKey, pub, 'b12-wrap|' + ledgerId + '|' + fp);
    return { epk, fp, ...(await seal(k, dk.raw, 'dek|' + ledgerId)) };
  }
  async function unwrap(w, priv, myFp, ledgerId) {
    const k = await shared(priv, w.epk, 'b12-wrap|' + ledgerId + '|' + myFp);
    const raw = await unseal(k, w, 'dek|' + ledgerId);
    return { raw, key: await S.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']) };
  }

  const aadOf = (lid, id, u) => 'item|' + lid + '|' + id + '|' + u;
  async function encItem(dk, lid, id, u, obj) {
    const o = await seal(dk.key, te.encode(JSON.stringify(obj)), aadOf(lid, id, u));
    return o.iv + '.' + o.ct;
  }
  async function decItem(dk, lid, id, u, c) {
    const [iv, ct] = String(c).split('.');
    return JSON.parse(td.decode(await unseal(dk.key, { iv, ct }, aadOf(lid, id, u))));
  }

  return { createVault, openVault, resetPin, changePin, newKey, wrap, unwrap, encItem, decItem, fingerprint, normCode };
})();
