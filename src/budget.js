// Budget-Bereich (Nachfolger von "Budgetblick")
import { MONTHS, isoOf } from './dates.js';

const DEFAULT_CATS = [
  { n: 'Lebensmittel & Drogerie', b: 0, c: '#3d8b5a' },
  { n: 'Haushalt & Kleidung', b: 0, c: '#9c5bb5' },
  { n: 'Freizeit & Restaurants', b: 0, c: '#5aa39a' },
  { n: 'Sonstiges', b: 0, c: '#56657a' }
];
const PALETTE = ['#4f86c6', '#c2577a', '#6f9c3d', '#a04848', '#56657a', '#3b9ec7', '#b9a23b', '#8a6d4f'];
const fmt = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
const fmt0 = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const eur = (v) => fmt.format(v), eur0 = (v) => fmt0.format(v);
const curMonth = () => isoOf(new Date()).slice(0, 7);
const addM = (m, n) => { let [y, mm] = m.split('-').map(Number); mm += n; y += Math.floor((mm - 1) / 12); mm = (((mm - 1) % 12) + 12) % 12 + 1; return y + '-' + String(mm).padStart(2, '0'); };
const mLong = (m) => { const [y, mm] = m.split('-'); return MONTHS[+mm - 1] + ' ' + y; };
const daysIn = (m) => { const [y, mm] = m.split('-').map(Number); return new Date(y, mm, 0).getDate(); };
function parseAmt(s) { s = String(s || '').replace(/[€\s]/g, ''); if (!s) return NaN; if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); return Math.round(parseFloat(s) * 100) / 100; }
const safeColor = (c) => (/^#[0-9a-f]{3,8}$/i.test(c) ? c : '#888888');

export const budgetState = { config: null, entries: [], month: curMonth(), sel: null, pay: 'gemeinsam', tab: 'home', draft: null, freiDraft: null };

export async function loadBudget(sb) {
  const from = addM(curMonth(), -7);
  const [c, e] = await Promise.all([
    sb.from('budget_config').select('*').maybeSingle(),
    sb.from('budget_entries').select('*').gte('month', from)
  ]);
  if (!c.error) budgetState.config = c.data;
  if (!e.error) budgetState.entries = (e.data || []).map((x) => ({ ...x, amt: +x.amt }));
  return c.error || e.error || null;
}

export function renderBudget(v, ctx) {
  const { sb, esc, people, setError, errText, rerender } = ctx;
  const B = budgetState;
  const cats = () => (B.config?.cats?.length ? B.config.cats.map((x) => ({ n: String(x.n), b: +x.b || 0, c: safeColor(String(x.c)) })) : DEFAULT_CATS);
  const frei = () => (B.config ? +B.config.frei : 0);
  const p = people();
  const PAYERS = [['gemeinsam', 'Gemeinschaftskonto'], ['a', p.a + ' privat'], ['b', p.b + ' privat']];
  const payName = (k) => (PAYERS.find((x) => x[0] === k) || PAYERS[0])[1];

  // ---------- Berechnung ----------
  const monthEntries = (m) => B.entries.filter((e) => e.month === m);
  function stats(m) {
    const cs = cats(), all = monthEntries(m), es = all.filter((e) => e.pay === 'gemeinsam');
    const byCat = {}; for (const c of cs) byCat[c.n] = { v: 0, n: 0, items: [], priv: 0 };
    const fb = cs.some((c) => c.n === 'Sonstiges') ? 'Sonstiges' : cs[cs.length - 1].n;
    for (const e of all) {
      const k = byCat[e.cat] ? e.cat : fb;
      if (e.pay === 'gemeinsam') { byCat[k].v += e.amt; byCat[k].n++; byCat[k].items.push(e); } else byCat[k].priv += e.amt;
    }
    const total = es.reduce((s, e) => s + e.amt, 0);
    const priv = { a: 0, b: 0 }; for (const e of all) if (e.pay !== 'gemeinsam') priv[e.pay] += e.amt;
    const budget = cs.reduce((s, c) => s + c.b, 0), dim = daysIn(m), cm = curMonth();
    const day = m < cm ? dim : m > cm ? 0 : new Date().getDate();
    return { byCat, total, priv, budget, dim, day, frac: day / dim, past: m < cm };
  }
  function history(cat, m, n) {
    const out = []; for (let i = 1; i <= n; i++) { const mm = addM(m, -i); const es = B.entries.filter((e) => e.month === mm && e.cat === cat && e.pay === 'gemeinsam'); out.push({ v: es.reduce((s, e) => s + e.amt, 0), items: es }); }
    return out;
  }
  function status(spent, budget, frac, past) {
    if (!budget) return spent > 0 ? 'bad' : 'ok';
    if (past) return spent > budget * 1.02 ? 'bad' : spent > budget * 0.95 ? 'warn' : 'ok';
    const exp = budget * Math.max(frac, 0.05);
    if (spent > budget) return 'bad';
    if (spent > exp * 1.15 && frac >= 0.2) return 'bad';
    if (spent > exp && frac >= 0.2) return 'warn';
    return 'ok';
  }
  const forecast = (spent, st) => (st.past ? spent : st.day < 7 ? null : (spent / st.day) * st.dim);

  // ---------- Gerüst ----------
  if (!v.querySelector('#bud-root')) {
    v.innerHTML = `<section class="budget" id="bud-root">
      <div class="bud-head"><h2>Budget</h2><div class="cal-nav"><button class="btn icon" id="b-prev" aria-label="Vormonat">‹</button><span id="b-mlabel" class="b-mlabel"></span><button class="btn icon" id="b-next" aria-label="Folgemonat">›</button></div></div>
      <div class="panel b-card" id="b-total"></div>
      <div class="seg b-tabs" id="b-tabs">${[['home', 'Übersicht'], ['list', 'Einträge'], ['set', 'Budgets']].map(([k, l]) => `<label><input type="radio" name="b-tab" value="${k}">${l}</label>`).join('')}</div>
      <div id="b-home">
        <div class="panel b-card" id="b-add">
          <h3>Ausgabe eintragen</h3>
          <input class="field b-amt" id="b-amt" type="text" inputmode="decimal" placeholder="0,00 €" autocomplete="off" aria-label="Betrag">
          <span class="label">Kategorie</span><div class="seg" id="b-cats"></div>
          <span class="label">Wer zahlt?</span><div class="seg" id="b-pay"></div>
          <p class="b-hint" id="b-hint" aria-live="polite"></p>
          <div class="add-row"><input class="field grow" id="b-note" maxlength="80" placeholder="Notiz oder Geschäft (optional)" aria-label="Notiz"><input class="field" type="date" id="b-date" aria-label="Datum"></div>
          <div class="add-row"><button class="btn primary" id="b-save">Speichern</button><span class="muted small" id="b-st"></span></div>
        </div>
        <div class="panel b-card" id="b-flags-card"><h3>Auffällig</h3><div id="b-flags"></div></div>
        <div class="panel b-card"><h3>Kategorien</h3><div id="b-catlist"></div></div>
      </div>
      <div id="b-list" hidden><div class="panel b-card">
        <div class="add-row"><select class="field" id="b-fcat" aria-label="Kategorie filtern"></select><select class="field" id="b-fpay" aria-label="Zahler filtern"></select></div>
        <div id="b-entries"></div></div></div>
      <div id="b-set" hidden>
        <div class="panel b-card"><h3>Monatsbudgets</h3>
          <p class="hint">Gilt für jeden Monat, bis ihr es ändert. Nur Ausgaben vom Gemeinschaftskonto zählen. „Ø bisher“ zeigt den Schnitt der letzten Monate.</p>
          <div class="add-row"><label for="b-frei" class="small">Frei für den Alltag pro Monat (€)</label><input class="field" type="number" id="b-frei" min="0" step="10" style="width:120px;text-align:right"></div>
          <div class="tblwrap"><table class="b-table" id="b-table"></table></div>
          <div class="add-row"><input class="field grow" id="b-newcat" maxlength="40" placeholder="Neue Kategorie" aria-label="Neue Kategorie"><button class="btn" id="b-addcat">Hinzufügen</button></div>
          <div class="f"><label class="label" for="b-notein">Notiz (z. B. wie sich der Betrag zusammensetzt)</label><textarea class="field" id="b-notein" maxlength="2000" rows="6"></textarea></div>
          <div class="add-row"><button class="btn primary" id="b-savebud">Budgets speichern</button><span class="muted small" id="b-budst"></span></div>
        </div>
      </div>
    </section>`;
    const $ = (s) => v.querySelector(s);
    $('#b-prev').onclick = () => { B.month = addM(B.month, -1); rerender(); };
    $('#b-next').onclick = () => { if (B.month < curMonth()) { B.month = addM(B.month, 1); rerender(); } };
    $('#b-tabs').onchange = (e) => { B.tab = e.target.value; B.draft = null; B.freiDraft = null; rerender(); };
    $('#b-cats').onclick = (e) => { const b = e.target.closest('[data-c]'); if (b) { B.sel = b.dataset.c; rerender(); } };
    $('#b-pay').onclick = (e) => { const b = e.target.closest('[data-p]'); if (b) { B.pay = b.dataset.p; rerender(); } };
    $('#b-amt').oninput = () => updHint();
    $('#b-date').onchange = () => updHint();
    $('#b-amt').onkeydown = (e) => { if (e.key === 'Enter') $('#b-save').click(); };
    $('#b-save').onclick = async () => {
      const amt = parseAmt($('#b-amt').value);
      if (!(amt > 0)) { $('#b-amt').focus(); $('#b-st').textContent = 'Bitte einen Betrag eingeben.'; return; }
      const date = $('#b-date').value || isoOf(new Date());
      const row = { date, month: date.slice(0, 7), amt, cat: B.sel, pay: B.pay, note: $('#b-note').value.trim() };
      $('#b-save').disabled = true;
      const { data, error } = await sb.from('budget_entries').insert(row).select().single();
      $('#b-save').disabled = false;
      if (error) { $('#b-st').textContent = errText(error); return; }
      B.entries = B.entries.filter((x) => x.id !== data.id).concat({ ...data, amt: +data.amt });
      $('#b-amt').value = ''; $('#b-note').value = '';
      $('#b-st').textContent = `${eur(amt)} gespeichert${B.pay !== 'gemeinsam' ? ` (${payName(B.pay)})` : ''}.`;
      B.pay = 'gemeinsam'; if (row.month !== B.month && row.month <= curMonth()) B.month = row.month;
      rerender();
    };
    $('#b-fcat').onchange = () => rerender(); $('#b-fpay').onchange = () => rerender();
    $('#b-entries').onclick = async (e) => {
      const d = e.target.closest('[data-del]'); if (!d) return;
      if (d.dataset.armed !== '1') { d.dataset.armed = '1'; d.textContent = 'Löschen?'; d.classList.add('armed'); return; }
      const id = d.dataset.del;
      const { error } = await sb.from('budget_entries').delete().eq('id', id);
      if (error) { setError(errText(error)); return; }
      B.entries = B.entries.filter((x) => x.id !== id); rerender();
    };
    $('#b-frei').oninput = (e) => { B.freiDraft = Math.max(0, +e.target.value || 0); };
    $('#b-frei').onchange = () => rerender();
    $('#b-table').oninput = (e) => { const i = e.target.dataset.bi; if (i != null) B.draft[+i].b = Math.max(0, +e.target.value || 0); };
    $('#b-table').onchange = () => rerender();
    $('#b-table').onclick = (e) => { const i = e.target.dataset.rm; if (i != null) { B.draft.splice(+i, 1); rerender(); } };
    $('#b-addcat').onclick = () => { const n = $('#b-newcat').value.trim(); if (!n || B.draft.some((c) => c.n === n)) return; B.draft.push({ n, b: 0, c: PALETTE[B.draft.length % PALETTE.length] }); $('#b-newcat').value = ''; rerender(); };
    $('#b-savebud').onclick = async () => {
      $('#b-savebud').disabled = true;
      const row = { cats: B.draft, frei: B.freiDraft ?? frei(), note: $('#b-notein').value, updated_at: new Date().toISOString() };
      const { data, error } = await sb.from('budget_config').upsert(row, { onConflict: 'family_id' }).select().single();
      $('#b-savebud').disabled = false;
      if (error) { $('#b-budst').textContent = errText(error); return; }
      B.config = data; B.draft = null; B.freiDraft = null; $('#b-budst').textContent = 'Gespeichert.'; rerender();
    };
  }
  const $ = (s) => v.querySelector(s);

  // ---------- Rendern ----------
  const m = B.month, st = stats(m), cs = cats();
  $('#b-mlabel').textContent = mLong(m);
  $('#b-next').disabled = m >= curMonth();
  v.querySelectorAll('input[name="b-tab"]').forEach((r) => { r.checked = r.value === B.tab; });
  $('#b-home').hidden = B.tab !== 'home'; $('#b-list').hidden = B.tab !== 'list'; $('#b-set').hidden = B.tab !== 'set';

  const ts = status(st.total, st.budget, st.frac, st.past), fc = forecast(st.total, st);
  const left = st.budget - st.total;
  $('#b-total').innerHTML = `<div class="add-row" style="justify-content:space-between"><span class="muted small">Frei für den Alltag · Gemeinschaftskonto</span><span class="muted small">${st.past ? 'abgeschlossen' : `Tag ${st.day} von ${st.dim}`}</span></div>
    <div class="b-big">${eur(st.total)} <span class="muted" style="font-size:1rem">von ${eur0(st.budget)}</span></div>
    <div class="b-bar ${ts}"><i style="width:${Math.min(100, st.budget ? (st.total / st.budget) * 100 : 0)}%"></i>${st.past ? '' : `<b style="left:${st.frac * 100}%"></b>`}</div>
    <div class="small">${st.past ? (left >= 0 ? `<span class="good">${eur(left)} unter Budget</span>` : `<span class="bad">${eur(-left)} über Budget</span>`)
      : fc == null ? `Noch <b>${eur(left)}</b> übrig. <span class="muted">Prognose ab dem 7. Tag.</span>`
      : `Noch <b>${eur(Math.max(0, left))}</b> übrig${st.dim - st.day > 0 ? `, etwa ${eur(Math.max(0, left) / (st.dim - st.day + 1))} pro Tag` : ''}. Bei diesem Tempo landet ihr bei <b>${eur(fc)}</b> ${fc > st.budget ? `<span class="bad">(${eur(fc - st.budget)} drüber)</span>` : `<span class="good">(${eur(st.budget - fc)} Luft)</span>`}.`}</div>
    ${st.priv.a || st.priv.b ? `<div class="small muted">Privat übernommen: ${esc(p.a)} ${eur(st.priv.a)} · ${esc(p.b)} ${eur(st.priv.b)}</div>` : ''}
    ${B.config && Math.abs(st.budget - frei()) >= 1 ? `<div class="small warnc">Eure Budgets ergeben ${eur0(st.budget)}, frei sind aber ${eur0(frei())}.</div>` : ''}
    ${!B.config ? `<div class="small warnc">Noch keine Budgets festgelegt. Unter „Budgets“ legt ihr sie an.</div>` : ''}`;

  if (B.tab === 'home') {
    if (!B.sel || !cs.some((c) => c.n === B.sel)) B.sel = cs[0].n;
    $('#b-cats').innerHTML = cs.map((c) => `<label data-c="${esc(c.n)}" style="--c:${c.c}"><input type="radio" name="b-cat" ${c.n === B.sel ? 'checked' : ''}>${esc(c.n)}</label>`).join('');
    $('#b-pay').innerHTML = PAYERS.map(([k, l]) => `<label data-p="${k}"><input type="radio" name="b-pay" ${k === B.pay ? 'checked' : ''}>${esc(l)}</label>`).join('');
    if (!$('#b-date').value) $('#b-date').value = isoOf(new Date());
    updHint();
    $('#b-catlist').innerHTML = cs.map((c) => {
      const x = st.byCat[c.n] || { v: 0, n: 0, priv: 0 }, s = status(x.v, c.b, st.frac, st.past), f = forecast(x.v, st);
      const label = !c.b ? (x.v > 0 ? 'sollte privat sein' : 'privat geplant') : { ok: 'im Plan', warn: 'knapp', bad: x.v > c.b ? 'überschritten' : 'zu schnell' }[s];
      return `<div class="b-cat"><div class="b-cattop"><span><b>${esc(c.n)}</b> <span class="b-pill ${!c.b && !x.v ? 'priv' : s}">${label}</span></span><span class="b-vals">${eur(x.v)} <span class="muted small">/ ${eur0(c.b)}</span></span></div>
        <div class="b-bar ${s}"><i style="width:${Math.min(100, c.b ? (x.v / c.b) * 100 : x.v ? 100 : 0)}%;${s === 'ok' ? `background:${c.c}` : ''}"></i>${st.past ? '' : `<b style="left:${st.frac * 100}%"></b>`}</div>
        <div class="small muted">${x.n} Einträge${f != null && !st.past && c.b ? ` · Prognose ${eur(f)}` : ''}${c.b - x.v > 0 ? ` · noch ${eur(c.b - x.v)}` : ''}${x.priv ? ` · privat bezahlt ${eur(x.priv)}` : ''}</div></div>`;
    }).join('');
    // Auffälliges
    const fl = [];
    for (const c of cs) {
      const x = st.byCat[c.n]; if (!x) continue;
      const hist = history(c.n, m, 6).filter((y) => y.v > 0), avg = hist.length ? hist.reduce((s, y) => s + y.v, 0) / hist.length : 0;
      if (!c.b && x.v > 0) fl.push(['bad', `${c.n}: ${eur(x.v)} vom Gemeinschaftskonto, geplant war privat.`]);
      if (!st.past && st.frac >= 0.2 && c.b && x.v > c.b * st.frac * 1.15 && x.v <= c.b) fl.push(['warn', `${c.n} läuft schneller als geplant: ${eur(x.v)} nach ${st.day} Tagen, eingeplant wären bis heute etwa ${eur(c.b * st.frac)}.`]);
      if (c.b && x.v > c.b) fl.push(['bad', `${c.n} ist über Budget: ${eur(x.v)} von ${eur(c.b)}.`]);
      if (avg > 0 && hist.length >= 2) { const comp = st.past ? x.v : st.frac >= 0.3 ? x.v / st.frac : null; if (comp != null && comp > avg * 1.3 && comp - avg > 30) fl.push(['warn', `${c.n} liegt ${st.past ? '' : 'hochgerechnet '}bei ${eur(comp)}, sonst im Schnitt ${eur(avg)}.`]); }
      const past = hist.flatMap((y) => y.items).map((e) => e.amt).sort((a, b) => a - b), med = past.length >= 5 ? past[Math.floor(past.length / 2)] : null;
      for (const e of x.items) if ((med != null && e.amt > med * 3 && e.amt > 25) || (c.b && e.amt > c.b * 0.35 && e.amt > 40))
        fl.push(['warn', `Großer Einzelposten: ${eur(e.amt)} ${e.note || ''} am ${e.date.slice(8, 10)}.${e.date.slice(5, 7)}. (${c.n}${med != null ? `, sonst typisch ${eur(med)}` : ''}).`]);
    }
    $('#b-flags-card').hidden = !fl.length;
    $('#b-flags').innerHTML = fl.map(([l, t]) => `<div class="b-flag ${l}">${esc(t)}</div>`).join('');
  }

  if (B.tab === 'list') {
    const fcat = $('#b-fcat'), fpay = $('#b-fpay'), cv = fcat.value, pv = fpay.value;
    fcat.innerHTML = `<option value="">Alle Kategorien</option>` + cs.map((c) => `<option>${esc(c.n)}</option>`).join(''); fcat.value = cv;
    fpay.innerHTML = `<option value="">Alle Zahler</option>` + PAYERS.map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join(''); fpay.value = pv;
    const list = monthEntries(m).filter((e) => (!fcat.value || e.cat === fcat.value) && (!fpay.value || e.pay === fpay.value))
      .sort((a, b) => (b.date + b.created_at).localeCompare(a.date + a.created_at));
    const shared = list.filter((e) => e.pay === 'gemeinsam').reduce((s, e) => s + e.amt, 0);
    $('#b-entries').innerHTML = list.length ? list.map((e) => `<div class="b-entry"><div class="muted small" style="width:44px">${e.date.slice(8, 10)}.${e.date.slice(5, 7)}.</div>
      <div style="flex:1;min-width:0"><div>${esc(e.note || e.cat)}${e.pay !== 'gemeinsam' ? ` <span class="b-pill priv">${esc(payName(e.pay))}</span>` : ''}</div><div class="small muted">${esc(e.cat)}</div></div>
      <div class="b-vals"><b>${eur(e.amt)}</b></div><button class="x" data-del="${e.id}" aria-label="Löschen">×</button></div>`).join('') +
      `<div class="add-row small" style="justify-content:space-between;padding-top:8px"><span class="muted">${list.length} Einträge</span><span>Gemeinschaftskonto <b>${eur(shared)}</b></span></div>`
      : '<p class="muted">Noch keine Einträge in diesem Monat.</p>';
  }

  if (B.tab === 'set') {
    if (!B.draft) B.draft = cs.map((c) => ({ ...c }));
    const fd = B.freiDraft ?? frei();
    const fi = $('#b-frei'); if (document.activeElement !== fi) fi.value = fd;
    const ni = $('#b-notein'); if (document.activeElement !== ni && !ni.dataset.touched) ni.value = B.config?.note || '';
    ni.oninput = () => { ni.dataset.touched = '1'; };
    const avgOf = (n) => { const hs = history(n, curMonth(), 6).filter((y) => y.v > 0); return hs.length ? hs.reduce((s, y) => s + y.v, 0) / hs.length : null; };
    const sum = B.draft.reduce((s, c) => s + (+c.b || 0), 0);
    $('#b-table').innerHTML = `<tr><th>Kategorie</th><th class="num">Budget €</th><th class="num">Ø bisher</th><th></th></tr>` +
      B.draft.map((c, i) => { const a = avgOf(c.n); return `<tr><td><span class="sw" style="--k:${safeColor(c.c)}"></span> ${esc(c.n)}</td>
        <td class="num"><input class="field" type="number" min="0" step="10" data-bi="${i}" value="${c.b}" style="width:90px;text-align:right" aria-label="Budget ${esc(c.n)}"></td>
        <td class="num muted">${a != null ? eur0(a) : '–'}</td><td>${B.draft.length > 1 ? `<button class="x" data-rm="${i}" aria-label="Entfernen">×</button>` : ''}</td></tr>`; }).join('') +
      `<tr><td><b>Summe</b></td><td class="num"><b>${eur0(sum)}</b></td><td class="num small ${Math.abs(sum - fd) < 1 ? 'good' : 'warnc'}">${Math.abs(sum - fd) < 1 ? 'passt' : sum > fd ? eur0(sum - fd) + ' zu viel' : eur0(fd - sum) + ' Luft'}</td><td></td></tr>`;
  }

  function updHint() {
    const el = $('#b-hint'), amt = parseAmt($('#b-amt').value), cat = cats().find((c) => c.n === B.sel);
    if (!cat) { el.className = 'b-hint'; el.textContent = ''; return; }
    const d = $('#b-date').value || isoOf(new Date()), s2 = stats(d.slice(0, 7)), x = s2.byCat[cat.n] || { v: 0 };
    const l = cat.b - x.v, la = s2.budget - s2.total;
    if (B.pay !== 'gemeinsam') { el.className = 'b-hint priv'; el.textContent = `${payName(B.pay)}: zählt nicht ins gemeinsame Budget, wird aber festgehalten.`; return; }
    if (!(amt > 0)) { el.className = 'b-hint'; el.textContent = cat.b ? `In „${cat.n}“ sind noch ${eur(Math.max(0, l))} frei${l < 0 ? ` (schon ${eur(-l)} drüber)` : ''}.` : `„${cat.n}“ ist als privat geplant (Budget 0 €).`; return; }
    if (!cat.b) { el.className = 'b-hint bad'; el.textContent = `„${cat.n}“ sollte privat bezahlt werden. Wer übernimmt das? Wähle oben, wer privat zahlt.`; return; }
    if (amt <= l) { el.className = 'b-hint ok'; el.textContent = `Passt: Danach sind in „${cat.n}“ noch ${eur(l - amt)} frei${la - amt < 0 ? `, aber das Gesamtbudget ist dann ${eur(amt - la)} überschritten` : ''}.`; return; }
    el.className = 'b-hint bad'; el.textContent = `Passt nicht mehr: „${cat.n}“ wäre ${eur(amt - Math.max(0, l))} über Budget. Wählt, wer privat zahlt, oder nehmt es bewusst vom Gemeinschaftskonto.`;
  }
}
