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
const CATS = ['Casa', 'Bollette', 'Spesa', 'Trasporti', 'Auto', 'Salute', 'Svago', 'Abbonamenti', 'Assicurazioni', 'Tasse', 'Regali', 'Stipendio', 'Altro'];
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const COLS = ['acc', 'tx', 'rec'];

/* ---------- data ---------- */
const LS = 'b12.data';
let D = { v: 1, acc: [], tx: [], rec: [] };
try { const x = JSON.parse(localStorage.getItem(LS) || 'null'); if (x && x.v) D = { v: 1, acc: x.acc || [], tx: x.tx || [], rec: x.rec || [] }; } catch (e) {}
const live = c => D[c].filter(x => !x.del);
const sg = x => x.kind === 'in' ? +x.amount : -x.amount;
function saveLocal() { try { localStorage.setItem(LS, JSON.stringify(D)); } catch (e) {} }

function put(col, o) {
  o.u = Date.now();
  const a = D[col], i = a.findIndex(x => x.id === o.id);
  i < 0 ? a.push(o) : (a[i] = o);
  saveLocal(); render(); schedule();
}
function remove(col, id) {
  const o = D[col].find(x => x.id === id); if (!o) return;
  const before = { ...o };
  put(col, { id, del: true });
  toast('Eliminato', 'Annulla', () => put(col, before));
}

function merge(a, b) {
  const out = { v: 1 };
  for (const c of COLS) {
    const m = new Map();
    for (const x of [...(a[c] || []), ...(b[c] || [])]) {
      const y = m.get(x.id);
      if (!y || (x.u || 0) > (y.u || 0)) m.set(x.id, x);
    }
    out[c] = [...m.values()];
  }
  return out;
}
const canon = d => JSON.stringify(COLS.map(c => [...(d[c] || [])].sort((x, y) => x.id < y.id ? -1 : 1)));

/* ---------- sync with Google Drive ---------- */
let syncing = false, again = false, timer = 0;
function setSync(t, btn) {
  $('#syncTxt').textContent = t;
  const b = $('#btnAuth');
  b.hidden = !btn; if (btn) b.textContent = btn;
}
function schedule() { clearTimeout(timer); timer = setTimeout(sync, 1200); }
async function sync() {
  if (!Drive.configured()) { setSync('Solo su questo dispositivo'); return; }
  if (!Drive.hasToken()) { setSync(Drive.wasSigned() ? 'Da sincronizzare' : 'Non collegato', Drive.wasSigned() ? 'Riconnetti' : 'Accedi con Google'); return; }
  if (syncing) { again = true; return; }
  syncing = true; setSync('Sincronizzo…');
  try {
    const remote = await Drive.load();
    const merged = remote ? merge(D, remote) : D;
    const changed = !remote || canon(merged) !== canon(remote);
    D = merged; saveLocal(); render();
    if (changed) await Drive.save(D);
    const t = new Date();
    setSync('Salvato su Drive alle ' + pad(t.getHours()) + ':' + pad(t.getMinutes()));
  } catch (e) {
    if (e.code === 'auth') setSync('Accesso scaduto', 'Riconnetti');
    else if (e.code === 'offline') setSync('Offline: salvato sul dispositivo');
    else setSync('Errore Drive (' + (e.status || '?') + ')', 'Riprova');
  }
  syncing = false;
  if (again) { again = false; sync(); }
}
Drive.onState(s => {
  if (s === 'noconfig') { setSync('Solo su questo dispositivo'); renderData(); return; }
  sync();
});
$('#btnAuth').addEventListener('click', async () => {
  if (!Drive.configured()) { location.hash = '#conti'; return; }
  if (Drive.hasToken()) { sync(); return; }
  try { await Drive.signIn(); sync(); renderData(); }
  catch (e) { toast('Accesso a Google non riuscito'); }
});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Drive.hasToken()) sync(); });
addEventListener('online', () => sync());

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
  for (const x of live('tx')) if (x.rec) s.add(x.rec + '|' + x.occ);
  for (const r of live('rec')) for (const d of r.skip || []) s.add(r.id + '|' + d);
  return s;
}
function balanceNow(accId) {
  const T = today();
  const accs = live('acc').filter(a => !accId || a.id === accId);
  return accs.reduce((a, x) => a + (+x.initial || 0), 0) +
    live('tx').filter(x => x.date <= T && (!accId || x.acc === accId)).reduce((a, x) => a + sg(x), 0);
}
function forecast() {
  const T = today(), t = pd(T);
  const from = ymd(new Date(t.getFullYear(), t.getMonth(), 1));
  const to = ymd(new Date(t.getFullYear(), t.getMonth() + 12, 0));
  const done = doneSet(), ev = [];
  for (const x of live('tx')) if (x.date > T && x.date <= to) ev.push({ date: x.date, name: x.desc, amt: sg(x), cat: x.cat, tx: x.id });
  for (const r of live('rec')) {
    if (r.on === false) continue;
    for (const d of occ(r, from, to)) {
      if (done.has(r.id + '|' + d)) continue;
      ev.push({ date: d < T ? T : d, orig: d, late: d < T, name: r.name, amt: r.kind === 'in' ? +r.amount : -r.amount, cat: r.cat, rec: r.id });
    }
  }
  ev.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : b.amt - a.amt);
  const start = balanceNow();
  let bal = start;
  const months = [];
  for (let i = 0; i < 12; i++) {
    const y = t.getFullYear(), m = t.getMonth() + i;
    const k = ymd(new Date(y, m, 1)).slice(0, 7);
    const list = ev.filter(e => e.date.slice(0, 7) === k);
    const inc = list.filter(e => e.amt > 0).reduce((a, e) => a + e.amt, 0);
    const out = -list.filter(e => e.amt < 0).reduce((a, e) => a + e.amt, 0);
    let low = bal;
    for (const e of list) { bal += e.amt; low = Math.min(low, bal); }
    const d = new Date(y, m, 1);
    months.push({ k, label: MESI[d.getMonth()] + (d.getFullYear() !== t.getFullYear() ? ' ' + d.getFullYear() : ''), short: mShort(d.getMonth()), inc, out, close: bal, low, list });
  }
  return { start, months, ev };
}

/* ---------- render ---------- */
let view = 'previsione', mCursor = today().slice(0, 7);
const VIEWS = ['previsione', 'movimenti', 'ricorrenti', 'conti'];
function route() {
  const h = location.hash.slice(1);
  view = VIEWS.includes(h) ? h : 'previsione';
  for (const a of document.querySelectorAll('#tabs a')) { if (a.hash === '#' + view) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
  render();
}
addEventListener('hashchange', route);

function render() {
  const empty = !live('acc').length && !live('tx').length && !live('rec').length;
  $('#empty').hidden = !empty || view === 'conti';
  if (empty && view !== 'conti') { for (const v of VIEWS) $('#v-' + v).hidden = true; }
  else for (const v of VIEWS) $('#v-' + v).hidden = v !== view;
  $('#catList').innerHTML = [...new Set([...CATS, ...live('tx').map(x => x.cat), ...live('rec').map(x => x.cat)].filter(Boolean))].map(c => `<option value="${esc(c)}">`).join('');
  if (view === 'previsione') renderForecast();
  if (view === 'movimenti') renderTx();
  if (view === 'ricorrenti') renderRec();
  if (view === 'conti') { renderAcc(); renderData(); }
}

let F = null;
function renderForecast() {
  F = forecast();
  const { start, months } = F;
  const end = months[11].close;
  const lowM = months.reduce((a, m) => m.low < a.low ? m : a, months[0]);
  const neg = months.find(m => m.low < 0);
  const monthly = live('rec').filter(r => r.on !== false).reduce((a, r) => a + (r.kind === 'in' ? 1 : -1) * r.amount * (FREQ[r.freq] || FREQ.m)[1], 0);
  $('#finding').textContent = neg
    ? `A ${neg.label} rischi di andare sotto zero (${money0(neg.low)})`
    : end >= start
      ? `Tra 12 mesi dovresti avere circa ${money0(end)}`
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
  $('#months').innerHTML = months.map((m, i) => `
    <details class="m"${i === 0 ? ' open' : ''}>
      <summary>
        <span class="mname">${esc(m.label)}</span>
        <span class="flows"><span class="i">+${money0(m.inc)}</span><span class="o">−${money0(m.out)}</span></span>
        <span class="close ${m.close < 0 ? 'neg' : ''}">${money0(m.close)}</span>
        <span class="mbar"><i class="${m.close < 0 ? 'neg' : ''}" style="width:${Math.abs(m.close) / max * 100}%"></i></span>
      </summary>
      ${m.list.length ? m.list.map(e => `<div class="ev"><span class="tag">${dShort(e.orig || e.date)}</span><span>${esc(e.name)} <span class="tag">${esc(e.cat || '')}${e.tx ? ' · pianificata' : ''}</span>${e.late ? ' <span class="late">in ritardo</span>' : ''}</span><span class="amt ${e.amt > 0 ? 'in' : 'out'}">${e.amt > 0 ? '+' : '−'}${money(Math.abs(e.amt))}</span></div>`).join('') : '<p class="muted small">Nessun movimento previsto.</p>'}
    </details>`).join('');

  const lim = addDays(today(), 21);
  const due = F.ev.filter(e => e.rec && (e.orig || e.date) <= lim).slice(0, 8);
  $('#due').innerHTML = due.length ? due.map(e => `
    <div class="due">
      <span><b>${esc(e.name)}</b><br><span class="tag">${dShort(e.orig)}</span>${e.late ? ' <span class="late">in ritardo</span>' : ''}</span>
      <span class="amt ${e.amt > 0 ? 'in' : 'out'}">${e.amt > 0 ? '+' : '−'}${money(Math.abs(e.amt))}</span>
      <span class="acts"><button class="ghost" data-reg="${esc(e.rec)}|${esc(e.orig)}">Registra</button><button data-skip="${esc(e.rec)}|${esc(e.orig)}">Salta</button></span>
    </div>`).join('') : '<p class="muted small">Niente in scadenza.</p>';

  const recs = live('rec').sort((a, b) => b.amount * (FREQ[b.freq] || FREQ.m)[1] - a.amount * (FREQ[a.freq] || FREQ.m)[1]);
  $('#scenario').innerHTML = recs.length ? recs.map(r => `
    <label class="sw"><input type="checkbox" data-on="${esc(r.id)}"${r.on !== false ? ' checked' : ''}><span>${esc(r.name)}</span><span class="amt ${r.kind}">${r.kind === 'in' ? '+' : '−'}${money0(r.amount * (FREQ[r.freq] || FREQ.m)[1])}/mese</span></label>`).join('')
    : '<p class="muted small">Aggiungi delle voci ricorrenti per costruire lo scenario.</p>';
}

const svgNS = 'http://www.w3.org/2000/svg';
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

function renderTx() {
  const [yy, mm] = mCursor.split('-').map(Number);
  $('#mLabel').textContent = MESI[mm - 1] + ' ' + yy;
  const q = $('#q').value.trim().toLowerCase();
  const all = live('tx').filter(x => x.date.slice(0, 7) === mCursor);
  const list = all.filter(x => !q || (x.desc + ' ' + (x.cat || '')).toLowerCase().includes(q)).sort((a, b) => a.date < b.date ? 1 : -1);
  const inc = all.filter(x => x.kind === 'in').reduce((a, x) => a + +x.amount, 0);
  const out = all.filter(x => x.kind === 'out').reduce((a, x) => a + +x.amount, 0);
  $('#mSum').innerHTML = [['Entrate', '+' + money(inc)], ['Uscite', '−' + money(out)], ['Differenza', money(inc - out)]].map(([l, v]) => `<div><span>${l}</span><b>${esc(v)}</b></div>`).join('');
  const accName = id => (live('acc').find(a => a.id === id) || {}).name || '';
  const T = today();
  let html = '', last = '';
  for (const x of list) {
    if (x.date !== last) { html += `<div class="day">${esc(dayLabel(x.date))}</div>`; last = x.date; }
    html += `<button class="item" data-edit="tx" data-id="${esc(x.id)}"><span class="t">${esc(x.desc || x.cat || 'Movimento')}</span><span class="amt ${x.kind}">${x.kind === 'in' ? '+' : '−'}${money(+x.amount)}</span><span class="s">${esc([x.cat, accName(x.acc), x.date > T ? 'pianificato' : '', x.rec ? 'da ricorrente' : ''].filter(Boolean).join(' · '))}</span></button>`;
  }
  $('#txList').innerHTML = html || '<p class="muted">Nessun movimento in questo mese.</p>';
  const by = {};
  for (const x of all.filter(x => x.kind === 'out')) by[x.cat || 'Altro'] = (by[x.cat || 'Altro'] || 0) + +x.amount;
  const cats = Object.entries(by).sort((a, b) => b[1] - a[1]), top = cats[0] ? cats[0][1] : 1;
  $('#cats').innerHTML = cats.length ? cats.map(([c, v]) => `<div class="cat"><div class="l"><span>${esc(c)}</span><b>${money(v)}</b></div><div class="b"><i style="width:${v / top * 100}%"></i></div></div>`).join('') : '<p class="muted small">Nessuna uscita registrata.</p>';
}

function nextOcc(r) { const n = occ(r, today(), addDays(today(), 800))[0]; return n ? dShort(n) + ' ' + pd(n).getFullYear() : 'terminata'; }
function renderRec() {
  const recs = live('rec');
  const mo = r => +r.amount * (FREQ[r.freq] || FREQ.m)[1];
  const inc = recs.filter(r => r.kind === 'in' && r.on !== false).reduce((a, r) => a + mo(r), 0);
  const out = recs.filter(r => r.kind === 'out' && r.on !== false).reduce((a, r) => a + mo(r), 0);
  $('#rSum').innerHTML = [['Entrate fisse al mese', '+' + money(inc)], ['Spese fisse al mese', '−' + money(out)], ['Margine al mese', money(inc - out)]].map(([l, v]) => `<div><span>${l}</span><b>${esc(v)}</b></div>`).join('');
  const sorted = recs.sort((a, b) => (a.kind === b.kind ? mo(b) - mo(a) : a.kind === 'in' ? -1 : 1));
  $('#recList').innerHTML = sorted.length ? sorted.map(r => `<button class="item${r.on === false ? ' off' : ''}" data-edit="rec" data-id="${esc(r.id)}"><span class="t">${esc(r.name)}</span><span class="amt ${r.kind}">${r.kind === 'in' ? '+' : '−'}${money(+r.amount)}</span><span class="s">${esc([(FREQ[r.freq] || FREQ.m)[0], r.cat, 'prossima: ' + nextOcc(r), r.on === false ? 'esclusa dalla previsione' : ''].filter(Boolean).join(' · '))}</span><span class="s">${r.freq !== 'm' ? '≈ ' + money0(mo(r)) + '/mese' : ''}</span></button>`).join('') : '<p class="muted">Nessuna voce ricorrente. Aggiungi stipendio, affitto, bollette, abbonamenti…</p>';
}

function renderAcc() {
  const accs = live('acc');
  $('#accList').innerHTML = accs.length ? accs.map(a => `<button class="item" data-edit="acc" data-id="${esc(a.id)}"><span class="t">${esc(a.name)}</span><span class="amt">${money(balanceNow(a.id))}</span><span class="s">Saldo iniziale ${money(+a.initial || 0)}</span></button>`).join('') + `<div class="item" style="cursor:default"><span class="t">Totale</span><span class="amt">${money(balanceNow())}</span></div>` : '<p class="muted">Nessun conto. Creane uno con il saldo di oggi.</p>';
}
function renderData() {
  const el = $('#dataInfo'); if (!el) return;
  el.textContent = !Drive.configured()
    ? 'Google Drive non è ancora configurato (manca il Client ID in config.js): per ora i dati restano solo in questo browser.'
    : Drive.hasToken()
      ? 'I dati sono salvati nella cartella nascosta dell’app sul tuo Google Drive: solo tu, con questa app, puoi leggerli. Una copia resta anche su questo dispositivo per l’uso offline.'
      : 'Accedi con Google per salvare i dati sul tuo Drive e ritrovarli su tutti i dispositivi.';
  $('#btnOut').hidden = !Drive.hasToken();
}

/* ---------- forms ---------- */
const FORMS = {
  tx: { title: ['Nuovo movimento', 'Modifica movimento'], fields: ['kind', 'amount', 'desc', 'date', 'cat', 'acc'] },
  plan: { title: ['Spesa pianificata', 'Modifica'], fields: ['kind', 'amount', 'desc', 'date', 'cat', 'acc'] },
  rec: { title: ['Nuova voce ricorrente', 'Modifica ricorrente'], fields: ['kind', 'amount', 'name', 'freq', 'start', 'end', 'cat', 'acc', 'on'] },
  acc: { title: ['Nuovo conto', 'Modifica conto'], fields: ['name', 'initial'] }
};
let editing = null;
function field(f, o) {
  const v = k => esc(o[k] ?? '');
  switch (f) {
    case 'kind': return `<div class="seg" role="radiogroup" aria-label="Tipo"><label><input type="radio" name="kind" id="f-kind-out" value="out"${o.kind !== 'in' ? ' checked' : ''}><span>Uscita</span></label><label><input type="radio" name="kind" id="f-kind-in" value="in"${o.kind === 'in' ? ' checked' : ''}><span>Entrata</span></label></div>`;
    case 'amount': return `<label for="f-amount">Importo (€)</label><input id="f-amount" inputmode="decimal" required value="${o.amount != null ? esc(String(o.amount).replace('.', ',')) : ''}" placeholder="0,00">`;
    case 'initial': return `<label for="f-initial">Saldo di oggi (€)</label><input id="f-initial" inputmode="decimal" value="${o.initial != null ? esc(String(o.initial).replace('.', ',')) : ''}" placeholder="0,00">`;
    case 'desc': return `<label for="f-desc">Descrizione</label><input id="f-desc" value="${v('desc')}" placeholder="Es. Spesa al supermercato">`;
    case 'name': return `<label for="f-name">Nome</label><input id="f-name" required value="${v('name')}" placeholder="${editing.col === 'acc' ? 'Es. Conto corrente' : 'Es. Affitto'}">`;
    case 'date': return `<label for="f-date">Data</label><input id="f-date" type="date" required value="${v('date')}">`;
    case 'start': return `<div class="two"><div><label for="f-start">Prima scadenza</label><input id="f-start" type="date" required value="${v('start')}"></div><div><label for="f-end">Fine (facoltativa)</label><input id="f-end" type="date" value="${v('end')}"></div></div>`;
    case 'end': return '';
    case 'freq': return `<label for="f-freq">Frequenza</label><select id="f-freq">${Object.entries(FREQ).map(([k, [l]]) => `<option value="${k}"${(o.freq || 'm') === k ? ' selected' : ''}>${l}</option>`).join('')}</select>`;
    case 'cat': return `<label for="f-cat">Categoria</label><input id="f-cat" list="catList" value="${v('cat')}" placeholder="Es. Casa">`;
    case 'acc': {
      const accs = live('acc');
      return `<label for="f-acc">Conto</label><select id="f-acc">${accs.length ? accs.map(a => `<option value="${esc(a.id)}"${o.acc === a.id ? ' selected' : ''}>${esc(a.name)}</option>`).join('') : '<option value="__new">Conto principale (verrà creato)</option>'}</select>`;
    }
    case 'on': return `<label class="sw"><input type="checkbox" id="f-on"${o.on !== false ? ' checked' : ''}><span>Includi nella previsione</span></label>`;
  }
  return '';
}
function openForm(type, id, preset) {
  const col = type === 'plan' ? 'tx' : type;
  const o = id ? { ...D[col].find(x => x.id === id) } : { ...preset };
  if (!id) {
    if (type === 'tx') o.date ??= today();
    if (type === 'plan') o.date ??= addDays(today(), 30);
    if (type === 'rec') o.start ??= today();
    if (col !== 'acc' && live('acc')[0]) o.acc ??= live('acc')[0].id;
  }
  editing = { type, col, id, o };
  $('#dlgTitle').textContent = FORMS[type].title[id ? 1 : 0];
  $('#fields').innerHTML = FORMS[type].fields.map(f => field(f, o)).join('');
  $('#btnDel').hidden = !id;
  $('#dlg').showModal();
  setTimeout(() => (($('#f-amount') || $('#f-name'))).focus(), 30);
}
const num = s => { s = String(s || '').trim().replace(/\s|€/g, ''); if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); return Number(s); };
$('#frm').addEventListener('submit', e => {
  e.preventDefault();
  const { col, id, o } = editing;
  const g = k => { const el = $('#f-' + k); return el ? el.value.trim() : undefined; };
  const n = { ...o, id: id || uid() };
  delete n.del;
  if (col === 'acc') {
    n.name = g('name'); n.initial = num(g('initial')) || 0;
    if (!n.name) return toast('Dai un nome al conto');
  } else {
    n.kind = $('#f-kind-in').checked ? 'in' : 'out';
    n.amount = Math.abs(num(g('amount')));
    if (!n.amount) return toast('Inserisci un importo valido');
    n.cat = g('cat') || '';
    let acc = g('acc');
    if (acc === '__new') { acc = uid(); put('acc', { id: acc, name: 'Conto principale', initial: 0 }); }
    n.acc = acc;
    if (col === 'tx') { n.desc = g('desc'); n.date = g('date'); if (!n.date) return toast('Scegli una data'); }
    else {
      n.name = g('name'); n.freq = g('freq'); n.start = g('start'); n.end = g('end') || ''; n.on = $('#f-on').checked;
      if (!n.name) return toast('Dai un nome alla voce');
      if (!n.start) return toast('Scegli la prima scadenza');
      if (n.end && n.end < n.start) return toast('La fine è prima dell’inizio');
    }
  }
  put(col, n);
  $('#dlg').close();
});
$('#btnCancel').addEventListener('click', () => $('#dlg').close());
$('#btnDel').addEventListener('click', () => { const { col, id } = editing; $('#dlg').close(); remove(col, id); });

/* ---------- clicks ---------- */
document.addEventListener('click', e => {
  const t = e.target.closest('[data-add],[data-edit],[data-reg],[data-skip]');
  if (!t) return;
  if (t.dataset.add) openForm(t.dataset.add);
  else if (t.dataset.edit) openForm(t.dataset.edit, t.dataset.id);
  else {
    const [rid, d] = (t.dataset.reg || t.dataset.skip).split('|');
    const r = live('rec').find(x => x.id === rid); if (!r) return;
    if (t.dataset.skip) { put('rec', { ...r, skip: [...(r.skip || []), d] }); toast('Scadenza saltata', 'Annulla', () => { const c = live('rec').find(x => x.id === rid); put('rec', { ...c, skip: (c.skip || []).filter(x => x !== d) }); }); }
    else openForm('tx', null, { kind: r.kind, amount: r.amount, desc: r.name, cat: r.cat, acc: r.acc, date: d <= today() ? d : today(), rec: r.id, occ: d });
  }
});
document.addEventListener('change', e => {
  const id = e.target.dataset && e.target.dataset.on;
  if (id) { const r = live('rec').find(x => x.id === id); if (r) put('rec', { ...r, on: e.target.checked }); }
});
$('#q').addEventListener('input', renderTx);
const shiftM = n => { const [y, m] = mCursor.split('-').map(Number); mCursor = ymd(new Date(y, m - 1 + n, 1)).slice(0, 7); renderTx(); };
$('#mPrev').addEventListener('click', () => shiftM(-1));
$('#mNext').addEventListener('click', () => shiftM(1));

$('#btnSync').addEventListener('click', () => Drive.hasToken() ? sync() : $('#btnAuth').click());
$('#btnOut').addEventListener('click', () => { Drive.signOut(); sync(); renderData(); toast('Disconnesso da Google. I dati restano su questo dispositivo.'); });
$('#btnCopy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(JSON.stringify(D)); toast('Backup copiato negli appunti'); }
  catch (e) { $('#importBox').hidden = false; $('#importTxt').value = JSON.stringify(D); $('#importTxt').select(); toast('Copia il testo qui sotto'); }
});
$('#btnImport').addEventListener('click', () => { $('#importBox').hidden = !$('#importBox').hidden; $('#importTxt').value = ''; });
$('#btnDoImport').addEventListener('click', () => {
  try {
    const x = JSON.parse($('#importTxt').value);
    if (!x || !COLS.some(c => Array.isArray(x[c]))) throw 0;
    const now = Date.now();
    for (const c of COLS) for (const it of x[c] || []) if (it && it.id) { it.u = Math.max(it.u || 0, now); }
    D = merge(D, x); saveLocal(); render(); schedule();
    $('#importBox').hidden = true; toast('Backup importato');
  } catch (e) { toast('Il testo incollato non è un backup valido'); }
});

$('#btnSample').addEventListener('click', () => {
  const T = pd(today()), y = T.getFullYear(), m = T.getMonth();
  const d = (mo, day) => ymd(new Date(y, m + mo, day));
  const a1 = uid(), a2 = uid();
  const items = {
    acc: [{ id: a1, name: 'Conto corrente', initial: 2450 }, { id: a2, name: 'Risparmi', initial: 6000 }],
    rec: [
      ['Stipendio', 'in', 1850, 'm', d(0, 27), 'Stipendio'], ['Affitto', 'out', 650, 'm', d(1, 1), 'Casa'],
      ['Luce e gas', 'out', 115, '2m', d(1, 15), 'Bollette'], ['Internet', 'out', 29.9, 'm', d(0, 28), 'Bollette'],
      ['Spesa settimanale', 'out', 85, 'w', addDays(today(), 2), 'Spesa'], ['Palestra', 'out', 45, 'm', d(1, 5), 'Svago'],
      ['Assicurazione auto', 'out', 480, 'y', d(3, 10), 'Assicurazioni'], ['TARI', 'out', 140, '6m', d(2, 16), 'Tasse'],
      ['Tredicesima', 'in', 1700, 'y', ymd(new Date(T.getMonth() === 11 && T.getDate() > 15 ? y + 1 : y, 11, 15)), 'Stipendio']
    ].map(([name, kind, amount, freq, start, cat]) => ({ id: uid(), name, kind, amount, freq, start, end: '', cat, acc: a1, on: true })),
    tx: [
      ['Supermercato', 'out', 62.4, d(0, 3), 'Spesa'], ['Benzina', 'out', 55, d(0, 6), 'Auto'], ['Cena fuori', 'out', 38, d(0, 9), 'Svago'],
      ['Farmacia', 'out', 14.5, d(0, 11), 'Salute'], ['Regali di Natale', 'out', 180, d(0, 14), 'Regali'], ['Vacanze estive', 'out', 900, d(7, 20), 'Svago']
    ].filter(x => x[3] <= today() || x[0] === 'Vacanze estive').map(([desc, kind, amount, date, cat]) => ({ id: uid(), desc, kind, amount, date, cat, acc: a1 }))
  };
  for (const c of COLS) for (const it of items[c]) { it.u = Date.now(); it.sample = true; D[c].push(it); }
  saveLocal(); render(); schedule();
  toast('Dati di esempio caricati: modificali o eliminali quando vuoi');
});

/* ---------- toast ---------- */
let tt = 0;
function toast(msg, act, fn) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(msg)}</span>` + (act ? `<button type="button">${esc(act)}</button>` : '');
  el.hidden = false;
  if (act) el.querySelector('button').onclick = () => { el.hidden = true; fn(); };
  clearTimeout(tt); tt = setTimeout(() => { el.hidden = true; }, act ? 6000 : 3500);
}

/* ---------- start ---------- */
route();
sync();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}
