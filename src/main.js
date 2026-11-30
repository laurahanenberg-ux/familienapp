import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_ANON_KEY, VAPID_PUBLIC_KEY } from './config.js';
import {
  isoOf, parse, addDays, todayIso, MONTHS, WD, fmtDay, fmtShort, isoWeek, holidayOn, ferienOn, occursOn
} from './dates.js';
import { budgetState, loadBudget, renderBudget } from './budget.js';
import './styles.css';

const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
const app = document.getElementById('app');
const $ = (s, root = document) => root.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- Konstanten ----------
const CATS = [
  ['termin', 'Termin'], ['geburtstag', 'Geburtstag'], ['besuch', 'Besuch'], ['arbeit', 'Arbeit'],
  ['arzt', 'Arzt & Gesundheit'], ['freizeit', 'Freizeit & Urlaub'], ['besonders', 'Besonderheit']
];
const CAT_LABEL = Object.fromEntries(CATS);
const REPEAT_LABEL = { weekly: 'jede Woche', biweekly: 'alle 2 Wochen', monthly: 'jeden Monat', yearly: 'jedes Jahr' };
const REM_TIMED = [[0, 'Zur Startzeit'], [15, '15 Min. vorher'], [60, '1 Std. vorher'], [180, '3 Std. vorher'], [1440, '1 Tag vorher'], [10080, '1 Woche vorher']];
const REM_ALLDAY = [[0, 'Am Tag, 8 Uhr'], [1440, 'Am Vortag, 8 Uhr'], [2880, '2 Tage vorher, 8 Uhr'], [10080, '1 Woche vorher, 8 Uhr']];
const VIEWS = ['kalender', 'einkauf', 'aufgaben', 'budget', 'einstellungen'];
const ICONS = {
  kalender: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  einkauf: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M5 7h14l-1.5 12h-11z"/><path d="M9 7a3 3 0 0 1 6 0"/></svg>',
  aufgaben: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8 12 3 3 5-6"/></svg>',
  budget: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><path d="M15.5 8.5a4 4 0 1 0 0 7M7 11h6M7 13.5h6"/></svg>',
  einstellungen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/></svg>'
};

// ---------- Zustand ----------
const state = {
  session: null, me: null, family: null, members: [],
  events: [], shopping: [], todos: [],
  view: VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'kalender',
  cursor: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  selected: todayIso(), filter: 'all', todoFilter: 'all', loaded: false, error: ''
};
let channel = null;

const people = () => {
  const p = { a: 'Person 1', b: 'Person 2' };
  for (const m of state.members) p[m.person] = m.name;
  return p;
};
const whoName = (w) => (w === 'both' ? 'Gemeinsam' : people()[w] || '');
const whoClass = (w) => (w === 'a' ? 'c-a' : w === 'b' ? 'c-b' : 'c-both');
const first = (s) => (String(s || '?').trim().charAt(0) || '?').toUpperCase();
const whoIni = (w) => (w === 'both' ? first(people().a) + first(people().b) : first(people()[w]));
const catOf = (e) => (CAT_LABEL[e.cat] ? e.cat : 'termin');

// Datenbank-Zeile <-> App-Objekt
const toEv = (r) => ({
  id: r.id, title: r.title, date: r.date, endDate: r.end_date || '', allDay: r.all_day,
  start: r.start_time ? r.start_time.slice(0, 5) : '', end: r.end_time ? r.end_time.slice(0, 5) : '',
  who: r.who, cat: r.cat, repeat: r.repeat, until: r.until || '', note: r.note || '', reminders: r.reminders || []
});
const fromEv = (e) => ({
  title: e.title, date: e.date, end_date: e.endDate || null, all_day: e.allDay,
  start_time: e.start || null, end_time: e.end || null, who: e.who, cat: e.cat, repeat: e.repeat,
  until: e.until || null, note: e.note, reminders: e.reminders, updated_at: new Date().toISOString()
});

function setError(msg) { state.error = msg || ''; const b = $('#banner'); if (b) { b.textContent = state.error; b.hidden = !state.error; } }
function errText(e) {
  const m = (e && (e.message || e.error_description)) || '';
  if (/Invalid login credentials/i.test(m)) return 'E-Mail oder Passwort stimmt nicht.';
  if (/already registered/i.test(m)) return 'Für diese E-Mail gibt es schon ein Konto. Bitte anmelden.';
  if (/Password should be/i.test(m)) return 'Das Passwort muss mindestens 6 Zeichen haben.';
  if (/Failed to fetch|NetworkError/i.test(m)) return 'Keine Verbindung. Prüfe das Internet und versuch es nochmal.';
  return m || 'Da ist etwas schiefgegangen. Bitte versuch es nochmal.';
}

// ---------- Start ----------
let booted = false;
function watchAuth() {
  sb.auth.onAuthStateChange((_ev, session) => {
    const changed = (session?.user?.id || null) !== (state.session?.user?.id || null);
    state.session = session;
    // Boot außerhalb des Callbacks, damit Supabase nicht blockiert
    if (changed || !booted) { booted = true; setTimeout(boot, 0); }
  });
}

async function boot() {
  if (channel) { sb.removeChannel(channel); channel = null; }
  if (!state.session) { renderAuth(); return; }
  const { data, error } = await sb.from('members').select('*').eq('user_id', state.session.user.id).maybeSingle();
  if (error) { app.innerHTML = `<div class="auth panel"><h2>Keine Verbindung</h2><p>${esc(errText(error))}</p><button class="btn primary" onclick="location.reload()">Neu laden</button></div>`; return; }
  if (!data) { renderOnboarding(); return; }
  state.me = data;
  renderShell();
  await loadAll();
  subscribe();
}

async function loadAll() {
  const [fam, mem, ev, sh, td] = await Promise.all([
    sb.from('families').select('*').maybeSingle(),
    sb.from('members').select('*'),
    sb.from('events').select('*'),
    sb.from('shopping').select('*'),
    sb.from('todos').select('*')
  ]);
  const berr = await loadBudget(sb);
  const err = [fam, mem, ev, sh, td].find((r) => r.error);
  if (err) setError('Daten konnten nicht geladen werden: ' + errText(err.error));
  else if (berr) setError('Budget konnte nicht geladen werden: ' + errText(berr));
  else setError('');
  state.family = fam.data; state.members = mem.data || [];
  state.events = (ev.data || []).map(toEv); state.shopping = sh.data || []; state.todos = td.data || [];
  state.loaded = true;
  render();
}
const reloadTimers = {};
function reload(table) {
  clearTimeout(reloadTimers[table]);
  reloadTimers[table] = setTimeout(async () => {
    if (table === 'budget') { await loadBudget(sb); render(); return; }
    const { data, error } = await sb.from(table).select('*');
    if (error) return;
    if (table === 'events') state.events = data.map(toEv); else state[table] = data;
    render();
  }, 250);
}
function subscribe() {
  const fam = state.me.family_id;
  channel = sb.channel('familie');
  for (const t of ['events', 'shopping', 'todos', 'members']) {
    channel.on('postgres_changes', { event: '*', schema: 'public', table: t, filter: `family_id=eq.${fam}` }, () => reload(t));
  }
  for (const t of ['budget_entries', 'budget_config']) {
    channel.on('postgres_changes', { event: '*', schema: 'public', table: t, filter: `family_id=eq.${fam}` }, () => reload('budget'));
  }
  channel.subscribe();
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.me && !state.demo) loadAll(); });
window.addEventListener('hashchange', () => { const v = location.hash.slice(1); if (VIEWS.includes(v)) { state.view = v; render(); } });

// ---------- Anmeldung ----------
function renderAuth(mode = 'login') {
  const reg = mode === 'register';
  app.innerHTML = `<div class="auth">
    <h1>Familienapp</h1>
    <p class="muted" style="margin:0">${reg ? 'Leg dein Konto an. Danach gründest du eure Familie oder trittst mit einem Code bei.' : 'Melde dich an, um euren Kalender zu sehen.'}</p>
    <form class="panel" style="padding:16px" id="auth-form">
      <div class="f"><label class="label" for="a-mail">E-Mail</label><input class="field" id="a-mail" type="email" autocomplete="email" required></div>
      <div class="f"><label class="label" for="a-pass">Passwort</label><input class="field" id="a-pass" type="password" autocomplete="${reg ? 'new-password' : 'current-password'}" minlength="6" required></div>
      <p class="err" id="a-err"></p>
      <button class="btn primary" type="submit">${reg ? 'Konto anlegen' : 'Anmelden'}</button>
      <button class="switch" type="button" id="a-switch">${reg ? 'Ich habe schon ein Konto' : 'Noch kein Konto? Jetzt anlegen'}</button>
    </form></div>`;
  $('#a-switch').onclick = () => renderAuth(reg ? 'login' : 'register');
  $('#auth-form').onsubmit = async (e) => {
    e.preventDefault();
    const email = $('#a-mail').value.trim(), password = $('#a-pass').value;
    const btn = e.submitter; btn.disabled = true; $('#a-err').textContent = '';
    const res = reg ? await sb.auth.signUp({ email, password }) : await sb.auth.signInWithPassword({ email, password });
    btn.disabled = false;
    if (res.error) { $('#a-err').textContent = errText(res.error); return; }
    if (reg && !res.data.session) $('#a-err').textContent = 'Bitte bestätige zuerst den Link in der E-Mail, die du gerade bekommen hast, und melde dich dann an.';
  };
}

function renderOnboarding() {
  app.innerHTML = `<div class="auth">
    <h1>Willkommen</h1>
    <form class="panel" style="padding:16px" id="ob-new">
      <h3>Neue Familie anlegen</h3>
      <p class="hint">Für die erste Person. Danach bekommst du einen Code für deinen Partner.</p>
      <div class="f"><label class="label" for="ob-name1">Dein Name</label><input class="field" id="ob-name1" maxlength="30" required></div>
      <button class="btn primary" type="submit">Familie anlegen</button>
    </form>
    <form class="panel" style="padding:16px" id="ob-join">
      <h3>Mit Einladungscode beitreten</h3>
      <div class="f"><label class="label" for="ob-code">Code</label><input class="field" id="ob-code" maxlength="12" autocomplete="off" required></div>
      <div class="f"><label class="label" for="ob-name2">Dein Name</label><input class="field" id="ob-name2" maxlength="30" required></div>
      <button class="btn" type="submit">Beitreten</button>
    </form>
    <p class="err" id="ob-err"></p>
    <button class="switch btn" id="ob-out" style="align-self:flex-start">Abmelden</button>
  </div>`;
  const go = async (fn, args) => {
    $('#ob-err').textContent = '';
    const { error } = await sb.rpc(fn, args);
    if (error) { $('#ob-err').textContent = errText(error); return; }
    boot();
  };
  $('#ob-new').onsubmit = (e) => { e.preventDefault(); go('create_family', { p_name: $('#ob-name1').value.trim() }); };
  $('#ob-join').onsubmit = (e) => { e.preventDefault(); go('join_family', { p_code: $('#ob-code').value.trim(), p_name: $('#ob-name2').value.trim() }); };
  $('#ob-out').onclick = () => sb.auth.signOut();
}

// ---------- App-Hülle ----------
function renderShell() {
  app.innerHTML = `<div class="wrap">
    <header class="top">
      <div style="display:flex;align-items:baseline;gap:12px;flex-wrap:wrap"><h1>Familienapp</h1><div class="legend" id="legend"></div></div>
      <nav class="tabs" id="tabs">
        ${[['kalender', 'Kalender'], ['einkauf', 'Einkauf'], ['aufgaben', 'Aufgaben'], ['budget', 'Budget'], ['einstellungen', 'Mehr']].map(([k, l]) =>
          `<button class="tab" data-view="${k}">${ICONS[k]}<span>${l}</span>${k === 'einkauf' || k === 'aufgaben' ? `<span class="count" id="cnt-${k}" hidden></span>` : ''}</button>`).join('')}
      </nav>
    </header>
    <div class="banner warn" id="banner" hidden></div>
    <main id="view"></main>
  </div>
  ${eventDialogHtml()}`;
  $('#tabs').onclick = (e) => { const b = e.target.closest('[data-view]'); if (b) { location.hash = b.dataset.view; } };
  wireEventDialog();
}

function render() {
  if (!$('#view')) return;
  document.querySelectorAll('.tab').forEach((t) => t.setAttribute('aria-current', t.dataset.view === state.view ? 'page' : 'false'));
  const cs = state.shopping.filter((x) => !x.done).length, ct = state.todos.filter((x) => !x.done).length;
  const s = $('#cnt-einkauf'), t = $('#cnt-aufgaben');
  s.textContent = cs; s.hidden = !cs; t.textContent = ct; t.hidden = !ct;
  $('#legend').innerHTML = ['a', 'b', 'both'].map((w) => `<span class="${whoClass(w)}"><b class="ini">${esc(whoIni(w))}</b>${esc(whoName(w))}</span>`).join('');
  if (state.view === 'kalender') renderCal();
  else if (state.view === 'einkauf') renderShop();
  else if (state.view === 'aufgaben') renderTodo();
  else if (state.view === 'budget') renderBudget($('#view'), { sb, esc, people, setError, errText, rerender: render });
  else renderSettings();
}

// ---------- Kalender ----------
function eventsOn(iso, f) {
  return state.events.filter((e) => occursOn(e, iso) && (f === 'all' || e.who === f || e.who === 'both'))
    .sort((x, y) => (x.allDay || !x.start ? 0 : 1) - (y.allDay || !y.start ? 0 : 1) || x.start.localeCompare(y.start) || x.title.localeCompare(y.title));
}
const timeLabel = (e) => (e.allDay || !e.start ? 'ganztägig' : e.start + (e.end ? '–' + e.end : '') + ' Uhr');
function filterChips(cur, attr) {
  const p = people();
  return [['all', 'Alle'], ['a', p.a], ['b', p.b]].map(([k, l]) =>
    `<button class="chipbtn ${k !== 'all' ? whoClass(k) : ''}" ${attr}="${k}" aria-pressed="${cur === k}">${k !== 'all' ? `<b class="ini">${esc(whoIni(k))}</b>` : ''}${esc(l)}</button>`).join('');
}
function evItem(e, iso) {
  const cat = catOf(e);
  const rep = e.repeat && e.repeat !== 'none' ? ' · ' + REPEAT_LABEL[e.repeat] : '';
  const multi = e.repeat === 'none' && e.endDate && e.endDate > e.date ? ' · bis ' + fmtShort(e.endDate) : '';
  let age = '';
  if (cat === 'geburtstag' && e.repeat === 'yearly' && iso) { const n = +iso.slice(0, 4) - +e.date.slice(0, 4); if (n > 0) age = ' (' + n + ')'; }
  const bell = e.reminders && e.reminders.length ? ' · 🔔' : '';
  return `<li><button class="item k-${cat} ${whoClass(e.who)}" data-ev="${esc(e.id)}"><span class="bar"></span><span>
    <div class="tt"><b class="ini">${esc(whoIni(e.who))}</b>${esc(e.title)}${esc(age)}</div>
    <div class="meta">${esc(CAT_LABEL[cat])} · ${esc(timeLabel(e))} · ${esc(whoName(e.who))}${esc(rep)}${esc(multi)}${bell}</div>
    ${e.note ? `<div class="meta">${esc(e.note)}</div>` : ''}</span></button></li>`;
}

function renderCal() {
  const v = $('#view');
  if (!$('#grid', v)) {
    v.innerHTML = `<section class="cal-layout">
      <div class="panel">
        <div class="cal-head"><h2><button class="month-btn" id="month-label" aria-label="Monat wählen"></button><input type="month" class="month-pick" id="month-pick" tabindex="-1" aria-hidden="true"></h2>
          <div class="cal-nav"><button class="btn icon" id="prev" aria-label="Vorheriger Monat">‹</button><button class="btn" id="today-btn">Heute</button><button class="btn icon" id="next" aria-label="Nächster Monat">›</button><button class="btn primary" id="add-ev">+ Termin</button></div></div>
        <div class="filters" id="filters"></div>
        <div class="grid" id="grid"></div>
        <ul class="month-notes" id="month-notes"></ul>
        <div class="cats">${CATS.map(([k, l]) => `<span class="k-${k}"><i class="sw"></i>${esc(l)}</span>`).join('')}<span><i class="sw fe"></i>Schulferien Thüringen</span></div>
      </div>
      <aside class="side">
        <div class="panel"><div class="side-head"><h3 id="day-label"></h3><button class="btn" id="add-ev-day">+ Termin</button></div>
          <div class="hol" id="day-hol" style="font-size:.8rem;white-space:normal"></div><ul class="agenda" id="day-list"></ul></div>
        <div class="panel"><div class="side-head"><h3>Nächste 14 Tage</h3></div><ul class="agenda" id="upcoming"></ul></div>
      </aside></section>`;
    $('#prev').onclick = () => { state.cursor = new Date(state.cursor.getFullYear(), state.cursor.getMonth() - 1, 1); render(); };
    $('#next').onclick = () => { state.cursor = new Date(state.cursor.getFullYear(), state.cursor.getMonth() + 1, 1); render(); };
    $('#today-btn').onclick = () => { const n = new Date(); state.cursor = new Date(n.getFullYear(), n.getMonth(), 1); state.selected = todayIso(); render(); };
    // Monat direkt wählen (Tipp auf den Monatsnamen) und Wischen links/rechts
    $('#month-label').onclick = () => {
      const p = $('#month-pick');
      p.value = `${state.cursor.getFullYear()}-${String(state.cursor.getMonth() + 1).padStart(2, '0')}`;
      try { p.showPicker(); } catch { p.focus(); p.click(); }
    };
    $('#month-pick').onchange = (e) => {
      const [y, mo] = (e.target.value || '').split('-').map(Number); if (!y) return;
      state.cursor = new Date(y, mo - 1, 1); render();
    };
    let tx = null, ty = null;
    $('#grid').addEventListener('touchstart', (e) => { tx = e.touches[0].clientX; ty = e.touches[0].clientY; }, { passive: true });
    $('#grid').addEventListener('touchend', (e) => {
      if (tx == null) return;
      const dx = e.changedTouches[0].clientX - tx, dy = e.changedTouches[0].clientY - ty; tx = null;
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        state.cursor = new Date(state.cursor.getFullYear(), state.cursor.getMonth() + (dx < 0 ? 1 : -1), 1); render();
      }
    }, { passive: true });
    $('#add-ev').onclick = () => openEvent(null, state.selected);
    $('#add-ev-day').onclick = () => openEvent(null, state.selected);
    $('#filters').onclick = (e) => { const b = e.target.closest('[data-f]'); if (b) { state.filter = b.dataset.f; render(); } };
    $('#grid').onclick = (e) => {
      const b = e.target.closest('[data-date]'); if (!b) return;
      if (state.selected === b.dataset.date && matchMedia('(min-width: 901px)').matches) { openEvent(null, b.dataset.date); return; }
      state.selected = b.dataset.date;
      const d = parse(state.selected);
      if (d.getMonth() !== state.cursor.getMonth()) state.cursor = new Date(d.getFullYear(), d.getMonth(), 1);
      render();
      if (!matchMedia('(min-width: 901px)').matches) $('#day-label').scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    v.addEventListener('click', (e) => { const it = e.target.closest('[data-ev]'); if (it) openEvent(it.dataset.ev); });
  }
  const c = state.cursor, y = c.getFullYear(), m = c.getMonth();
  $('#month-label').textContent = MONTHS[m] + ' ' + y;
  $('#filters').innerHTML = filterChips(state.filter, 'data-f');
  const offset = (c.getDay() + 6) % 7, dim = new Date(y, m + 1, 0).getDate();
  const weeks = Math.ceil((offset + dim) / 7), start = addDays(c, -offset), t = todayIso();
  let h = `<div class="gh kwh">KW</div>` + WD.map((w) => `<div class="gh">${w}</div>`).join('');
  for (let w = 0; w < weeks; w++) {
    h += `<div class="kw">${isoWeek(addDays(start, w * 7))}</div>`;
    for (let i = 0; i < 7; i++) {
      const d = addDays(start, w * 7 + i), iso = isoOf(d), evs = eventsOn(iso, state.filter), hol = holidayOn(iso), fe = ferienOn(iso);
      const cls = ['day', d.getMonth() !== m ? 'out' : '', iso === t ? 'today' : '', iso === state.selected ? 'sel' : '', i >= 5 || hol ? 'we' : '', hol ? 'hl' : '', fe ? 'fe' : ''].join(' ');
      const label = fmtDay(iso) + (hol ? ', ' + hol : '') + (fe ? ', ' + fe[2] : '') + (evs.length ? ', ' + evs.length + ' Termin' + (evs.length > 1 ? 'e' : '') : '');
      const feLabel = fe && (iso === fe[0] || i === 0 || d.getDate() === 1) ? `<span class="fer">${esc(fe[2])}</span>` : '';
      h += `<button class="${cls}" data-date="${iso}" aria-label="${esc(label)}"><span class="n">${d.getDate()}</span>${hol ? `<span class="hol">${esc(hol)}</span>` : ''}${feLabel}<span class="evs">` +
        evs.slice(0, 3).map((e) => `<span class="ev k-${catOf(e)} ${whoClass(e.who)}"><b class="ini">${esc(whoIni(e.who))}</b><span class="t">${e.allDay || !e.start ? '' : esc(e.start) + ' '}${esc(e.title)}</span></span>`).join('') +
        (evs.length > 3 ? `<span class="more">+${evs.length - 3} weitere</span>` : '') + `</span></button>`;
    }
  }
  $('#grid').innerHTML = h;
  // Feiertage und Ferien dieses Monats als Liste
  const notes = [], seenFe = new Set();
  for (let day = 1; day <= dim; day++) {
    const iso = isoOf(new Date(y, m, day)), hol = holidayOn(iso), fe = ferienOn(iso);
    if (hol) notes.push(`<li><span class="d">${fmtShort(iso)}</span><span class="h">${esc(hol)}</span></li>`);
    if (fe && !seenFe.has(fe[0])) { seenFe.add(fe[0]); notes.push(`<li><span class="d">${fmtShort(fe[0])}${fe[1] !== fe[0] ? '–' + fmtShort(fe[1]) : ''}</span><span class="fz">${esc(fe[2])} (Thüringen)</span></li>`); }
  }
  $('#month-notes').innerHTML = notes.join('');
  $('#month-notes').hidden = !notes.length;
  const s = state.selected, sev = eventsOn(s, state.filter), sfe = ferienOn(s);
  $('#day-label').textContent = s === t ? 'Heute, ' + fmtDay(s).split(', ')[1] : fmtDay(s);
  $('#day-hol').textContent = [holidayOn(s) ? 'Feiertag: ' + holidayOn(s) : '', sfe ? sfe[2] + ' (' + fmtShort(sfe[0]) + (sfe[1] !== sfe[0] ? '–' + fmtShort(sfe[1]) : '') + ')' : ''].filter(Boolean).join(' · ');
  $('#day-list').innerHTML = sev.length ? sev.map((e) => evItem(e, s)).join('') : `<li class="empty">Keine Termine an diesem Tag. Mit „+ Termin“ legst du einen an.</li>`;
  let up = '';
  for (let i = 0; i < 14; i++) {
    const iso = isoOf(addDays(new Date(), i)), evs = eventsOn(iso, state.filter);
    if (!evs.length) continue;
    up += `<li class="daygroup">${i === 0 ? 'Heute' : i === 1 ? 'Morgen' : esc(fmtDay(iso))}</li>` + evs.map((e) => evItem(e, iso)).join('');
  }
  $('#upcoming').innerHTML = up || `<li class="empty">${state.loaded ? 'In den nächsten zwei Wochen steht nichts an.' : 'Termine werden geladen …'}</li>`;
}

// ---------- Termin-Dialog ----------
function eventDialogHtml() {
  return `<div class="overlay" id="ev-overlay" hidden><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="ev-h">
    <h2 id="ev-h">Neuer Termin</h2>
    <form id="ev-form">
      <div class="f"><label class="label" for="ev-title">Was</label><input class="field" id="ev-title" maxlength="120" required autocomplete="off" placeholder="z. B. Zahnarzt"></div>
      <div class="f"><span class="label">Art</span><div class="seg cat" id="ev-cat"></div></div>
      <div class="f"><span class="label">Für wen</span><div class="seg" id="ev-who"></div></div>
      <div class="f2"><div class="f"><label class="label" for="ev-date">Datum</label><input class="field" id="ev-date" type="date" required></div>
        <div class="f"><label class="label" for="ev-enddate">Bis (mehrtägig)</label><input class="field" id="ev-enddate" type="date"></div></div>
      <label class="check"><input type="checkbox" id="ev-allday"> Ganztägig</label>
      <div class="f2" id="ev-times"><div class="f"><label class="label" for="ev-start">Von</label><input class="field" id="ev-start" type="time"></div>
        <div class="f"><label class="label" for="ev-end">Bis</label><input class="field" id="ev-end" type="time"></div></div>
      <div class="f"><label class="label" for="ev-repeat">Wiederholen</label><select class="field" id="ev-repeat">
        <option value="none">Nicht wiederholen</option><option value="weekly">Jede Woche</option><option value="biweekly">Alle 2 Wochen</option>
        <option value="monthly">Jeden Monat</option><option value="yearly">Jedes Jahr (z. B. Geburtstag)</option></select></div>
      <div class="f" id="ev-until-wrap" hidden><label class="label" for="ev-until">Wiederholen bis (optional)</label><input class="field" id="ev-until" type="date"></div>
      <div class="f"><span class="label">Erinnern</span><div class="seg" id="ev-rem"></div><p class="hint">Die Erinnerung geht an die Person(en), für die der Termin ist.</p></div>
      <div class="f"><label class="label" for="ev-note">Notiz</label><textarea class="field" id="ev-note" maxlength="1000" placeholder="Ort, Mitbringen, …"></textarea></div>
      <p class="hint" id="ev-series" hidden>Änderungen gelten für alle Wiederholungen dieses Termins.</p>
      <p class="err" id="ev-err"></p>
      <div class="actions"><button class="btn danger" type="button" id="ev-del" hidden>Löschen</button>
        <div class="r"><button class="btn" type="button" id="ev-cancel">Abbrechen</button><button class="btn primary" type="submit">Speichern</button></div></div>
    </form></div></div>`;
}
let editing = null, delArmed = false;
function remSeg(selected) {
  const opts = $('#ev-allday').checked ? REM_ALLDAY : REM_TIMED;
  $('#ev-rem').innerHTML = opts.map(([v, l]) => `<label><input type="checkbox" name="ev-rem" value="${v}" ${selected.includes(v) ? 'checked' : ''}>${l}</label>`).join('');
}
const remSelected = () => [...document.querySelectorAll('input[name="ev-rem"]:checked')].map((x) => +x.value);
function openEvent(id, date) {
  const e = id ? state.events.find((x) => x.id === id) : null;
  editing = e ? e.id : null; delArmed = false;
  $('#ev-h').textContent = e ? 'Termin bearbeiten' : 'Neuer Termin';
  $('#ev-title').value = e ? e.title : '';
  $('#ev-cat').innerHTML = CATS.map(([k, l]) => `<label class="k-${k}"><input type="radio" name="ev-cat" value="${k}" ${(e ? catOf(e) : 'termin') === k ? 'checked' : ''}><i class="sw"></i>${l}</label>`).join('');
  $('#ev-who').innerHTML = ['a', 'b', 'both'].map((w) => `<label class="${whoClass(w)}"><input type="radio" name="ev-who" value="${w}" ${(e ? e.who : 'both') === w ? 'checked' : ''}><b class="ini">${esc(whoIni(w))}</b>${esc(whoName(w))}</label>`).join('');
  $('#ev-date').value = e ? e.date : date || state.selected;
  $('#ev-enddate').value = e?.endDate || '';
  $('#ev-allday').checked = e ? e.allDay : false;
  $('#ev-start').value = e?.start || ''; $('#ev-end').value = e?.end || '';
  $('#ev-repeat').value = e ? e.repeat : 'none';
  $('#ev-until').value = e?.until || '';
  $('#ev-note').value = e?.note || '';
  remSeg(e ? e.reminders : [60]);
  $('#ev-del').hidden = !e; $('#ev-del').textContent = 'Löschen';
  $('#ev-series').hidden = !(e && e.repeat !== 'none');
  $('#ev-err').textContent = '';
  syncForm();
  $('#ev-overlay').hidden = false;
  setTimeout(() => $('#ev-title').focus(), 0);
}
function syncForm() {
  const rep = $('#ev-repeat').value;
  $('#ev-times').hidden = $('#ev-allday').checked;
  $('#ev-until-wrap').hidden = rep === 'none';
  $('#ev-enddate').disabled = rep !== 'none';
  if (rep !== 'none') $('#ev-enddate').value = '';
}
const closeEvent = () => { $('#ev-overlay').hidden = true; editing = null; };
function wireEventDialog() {
  $('#ev-allday').onchange = () => { const cur = remSelected(); remSeg(cur.length ? cur : [0]); syncForm(); };
  $('#ev-repeat').onchange = syncForm;
  $('#ev-cancel').onclick = closeEvent;
  $('#ev-overlay').onclick = (e) => { if (e.target.id === 'ev-overlay') closeEvent(); };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('#ev-overlay') && !$('#ev-overlay').hidden) closeEvent(); });
  $('#ev-cat').onchange = (e) => {
    if (e.target.value === 'geburtstag' && !editing && $('#ev-repeat').value === 'none') {
      $('#ev-repeat').value = 'yearly'; $('#ev-allday').checked = true; remSeg([0, 1440]); syncForm();
    }
  };
  $('#ev-del').onclick = async () => {
    if (!editing) return;
    if (!delArmed) { delArmed = true; $('#ev-del').textContent = 'Wirklich löschen?'; return; }
    const id = editing;
    const { error } = await sb.from('events').delete().eq('id', id);
    if (error) { $('#ev-err').textContent = errText(error); return; }
    state.events = state.events.filter((x) => x.id !== id); closeEvent(); render();
  };
  $('#ev-form').onsubmit = async (ev) => {
    ev.preventDefault();
    const title = $('#ev-title').value.trim(), date = $('#ev-date').value;
    if (!title || !date) return;
    const allDay = $('#ev-allday').checked, repeat = $('#ev-repeat').value;
    let endDate = $('#ev-enddate').value; if (repeat !== 'none' || !endDate || endDate <= date) endDate = '';
    let until = repeat !== 'none' ? $('#ev-until').value : ''; if (until && until < date) until = '';
    const obj = {
      title, date, endDate, allDay, start: allDay ? '' : $('#ev-start').value, end: allDay ? '' : $('#ev-end').value,
      who: $('input[name="ev-who"]:checked')?.value || 'both', cat: $('input[name="ev-cat"]:checked')?.value || 'termin',
      repeat, until, note: $('#ev-note').value.trim(), reminders: remSelected()
    };
    const btn = ev.submitter; if (btn) btn.disabled = true;
    const q = editing ? sb.from('events').update(fromEv(obj)).eq('id', editing).select().single() : sb.from('events').insert(fromEv(obj)).select().single();
    const { data, error } = await q;
    if (btn) btn.disabled = false;
    if (error) { $('#ev-err').textContent = errText(error); return; }
    const saved = toEv(data);
    state.events = state.events.filter((x) => x.id !== saved.id).concat(saved);
    state.selected = date; const d = parse(date); state.cursor = new Date(d.getFullYear(), d.getMonth(), 1);
    closeEvent(); render();
  };
}

// ---------- Listen ----------
function rowHtml(table, x, extra = '') {
  return `<li class="row${x.done ? ' done' : ''}"><input type="checkbox" id="chk-${x.id}" data-toggle="${table}" data-id="${x.id}" ${x.done ? 'checked' : ''} aria-label="Erledigt: ${esc(x.text)}">
    <label class="txt" for="chk-${x.id}">${esc(x.text)}</label>${extra}<button class="x" data-del="${table}" data-id="${x.id}" aria-label="Entfernen">×</button></li>`;
}
function wireListEvents(v) {
  v.addEventListener('change', async (e) => {
    const c = e.target.closest('[data-toggle]'); if (!c) return;
    const table = c.dataset.toggle, item = state[table].find((x) => x.id === c.dataset.id); if (!item) return;
    item.done = c.checked; item.done_at = c.checked ? new Date().toISOString() : null; render();
    const { error } = await sb.from(table).update({ done: item.done, done_at: item.done_at }).eq('id', item.id);
    if (error) { setError(errText(error)); reload(table); }
  });
  v.addEventListener('click', async (e) => {
    const x = e.target.closest('[data-del]'); if (!x) return;
    const table = x.dataset.del; state[table] = state[table].filter((r) => r.id !== x.dataset.id); render();
    const { error } = await sb.from(table).delete().eq('id', x.dataset.id);
    if (error) { setError(errText(error)); reload(table); }
  });
}
async function clearDone(table) {
  const ids = state[table].filter((x) => x.done).map((x) => x.id);
  if (!ids.length) return;
  state[table] = state[table].filter((x) => !x.done); render();
  const { error } = await sb.from(table).delete().in('id', ids);
  if (error) { setError(errText(error)); reload(table); }
}

function renderShop() {
  const v = $('#view');
  if (!$('#shop-open', v)) {
    v.innerHTML = `<section class="list-wrap">
      <div class="panel"><h2>Einkaufsliste</h2>
        <form class="add-row" id="shop-form"><input class="field grow" id="shop-input" placeholder="z. B. Milch, 2 kg Kartoffeln" autocomplete="off" maxlength="200" aria-label="Neuer Eintrag"><button class="btn primary" type="submit">Hinzufügen</button></form>
        <ul class="rows" id="shop-open"></ul></div>
      <div class="panel" id="shop-done-panel" hidden><div class="side-head"><span class="label">Im Korb</span><button class="btn" id="shop-clear">Erledigte entfernen</button></div><ul class="rows" id="shop-done"></ul></div>
    </section>`;
    $('#shop-form').onsubmit = async (e) => {
      e.preventDefault(); const text = $('#shop-input').value.trim(); if (!text) return;
      $('#shop-input').value = '';
      const { data, error } = await sb.from('shopping').insert({ text }).select().single();
      if (error) { setError(errText(error)); return; }
      state.shopping = state.shopping.filter((x) => x.id !== data.id).concat(data); render();
    };
    $('#shop-clear').onclick = () => clearDone('shopping');
    wireListEvents(v);
  }
  const open = state.shopping.filter((x) => !x.done).sort((a, b) => a.created_at.localeCompare(b.created_at));
  const done = state.shopping.filter((x) => x.done).sort((a, b) => (b.done_at || '').localeCompare(a.done_at || ''));
  $('#shop-open').innerHTML = open.length ? open.map((x) => rowHtml('shopping', x)).join('') : `<li class="empty">${state.loaded ? 'Die Liste ist leer. Tippe oben ein, was fehlt.' : 'Liste wird geladen …'}</li>`;
  $('#shop-done-panel').hidden = !done.length;
  $('#shop-done').innerHTML = done.map((x) => rowHtml('shopping', x)).join('');
}

function renderTodo() {
  const v = $('#view');
  if (!$('#todo-open', v)) {
    v.innerHTML = `<section class="list-wrap">
      <div class="panel"><h2>Aufgaben</h2>
        <form class="add-row" id="todo-form">
          <input class="field grow" id="todo-input" placeholder="z. B. Kita-Anmeldung abgeben" autocomplete="off" maxlength="200" aria-label="Neue Aufgabe">
          <select class="field" id="todo-who" aria-label="Wer"></select>
          <input class="field" type="date" id="todo-due" aria-label="Fällig am">
          <button class="btn primary" type="submit">Hinzufügen</button></form>
        <p class="hint">Aufgaben mit Datum erinnern am Fälligkeitstag um 8 Uhr.</p>
        <div class="filters" id="todo-filters" style="padding:0"></div>
        <ul class="rows" id="todo-open"></ul></div>
      <div class="panel" id="todo-done-panel" hidden><div class="side-head"><span class="label">Erledigt</span><button class="btn" id="todo-clear">Erledigte entfernen</button></div><ul class="rows" id="todo-done"></ul></div>
    </section>`;
    $('#todo-form').onsubmit = async (e) => {
      e.preventDefault(); const text = $('#todo-input').value.trim(); if (!text) return;
      const row = { text, who: $('#todo-who').value || 'both', due: $('#todo-due').value || null };
      $('#todo-input').value = ''; $('#todo-due').value = '';
      const { data, error } = await sb.from('todos').insert(row).select().single();
      if (error) { setError(errText(error)); return; }
      state.todos = state.todos.filter((x) => x.id !== data.id).concat(data); render();
    };
    $('#todo-filters').onclick = (e) => { const b = e.target.closest('[data-tf]'); if (b) { state.todoFilter = b.dataset.tf; render(); } };
    $('#todo-clear').onclick = () => clearDone('todos');
    wireListEvents(v);
  }
  const sel = $('#todo-who'), cur = sel.value || 'both';
  sel.innerHTML = ['both', 'a', 'b'].map((w) => `<option value="${w}">${esc(whoName(w))}</option>`).join('');
  sel.value = cur;
  $('#todo-filters').innerHTML = filterChips(state.todoFilter, 'data-tf');
  const t = todayIso(), f = state.todoFilter;
  const list = state.todos.filter((x) => f === 'all' || x.who === f || x.who === 'both');
  const open = list.filter((x) => !x.done).sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999') || a.created_at.localeCompare(b.created_at));
  const done = list.filter((x) => x.done).sort((a, b) => (b.done_at || '').localeCompare(a.done_at || ''));
  const extra = (x) => `<span class="pill ${whoClass(x.who)}"><b class="ini">${esc(whoIni(x.who))}</b>${esc(whoName(x.who))}</span>` +
    (x.due ? `<span class="due${!x.done && x.due < t ? ' late' : ''}">${x.due === t ? 'heute' : fmtShort(x.due)}</span>` : '');
  $('#todo-open').innerHTML = open.length ? open.map((x) => rowHtml('todos', x, extra(x))).join('') : `<li class="empty">${state.loaded ? 'Keine offenen Aufgaben.' : 'Aufgaben werden geladen …'}</li>`;
  $('#todo-done-panel').hidden = !done.length;
  $('#todo-done').innerHTML = done.map((x) => rowHtml('todos', x, extra(x))).join('');
}

// ---------- Einstellungen & Push ----------
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
function b64ToUint8(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
async function pushStatus() {
  if (!pushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = reg && (await reg.pushManager.getSubscription());
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}
async function enablePush() {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Mitteilungen wurden nicht erlaubt.');
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToUint8(VAPID_PUBLIC_KEY) }));
  const j = sub.toJSON();
  const { error } = await sb.from('push_subscriptions').upsert({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth }, { onConflict: 'endpoint' });
  if (error) throw error;
}

async function renderSettings() {
  const v = $('#view');
  const me = state.members.find((m) => m.user_id === state.session.user.id) || state.me;
  const partner = state.members.find((m) => m.user_id !== state.session.user.id);
  v.innerHTML = `<section class="settings">
    <div class="panel"><h2>Erinnerungen auf diesem Handy</h2><div id="push-box"><p class="muted">Wird geprüft …</p></div></div>
    <div class="panel"><h2>Dein Name</h2>
      <form class="add-row" id="name-form"><input class="field grow" id="my-name" maxlength="30" value="${esc(me?.name || '')}" required aria-label="Dein Name"><button class="btn" type="submit">Speichern</button></form></div>
    <div class="panel"><h2>Familie</h2>
      ${partner ? `<p style="margin:0">Ihr seid zu zweit: <b>${esc(me?.name)}</b> und <b>${esc(partner.name)}</b>.</p>`
        : `<p style="margin:0">Dein Partner tritt mit diesem Code bei. Er legt in der App ein eigenes Konto an und wählt „Mit Einladungscode beitreten“.</p>
           <div class="code">${esc(state.family?.invite_code || '…')}</div>`}
    </div>
    <div class="panel"><h2>App aufs Handy</h2>
      <p style="margin:0">In Chrome oben rechts auf <b>⋮</b> tippen und <b>„Zum Startbildschirm hinzufügen“</b> bzw. <b>„App installieren“</b> wählen. Danach öffnet sich die Familienapp wie jede andere App.</p></div>
    <div class="panel"><h2>Konto</h2><p class="muted" style="margin:0">Angemeldet als ${esc(state.session.user.email)}</p>
      <button class="btn" id="logout" style="align-self:flex-start">Abmelden</button></div>
  </section>`;
  $('#name-form').onsubmit = async (e) => {
    e.preventDefault(); const name = $('#my-name').value.trim(); if (!name) return;
    const { error } = await sb.from('members').update({ name }).eq('user_id', state.session.user.id);
    if (error) setError(errText(error)); else reload('members');
  };
  $('#logout').onclick = () => sb.auth.signOut();
  drawPush();
}
async function drawPush() {
  const box = $('#push-box'); if (!box) return;
  const st = await pushStatus();
  const txt = {
    unsupported: 'Dieses Gerät oder dieser Browser kann keine Mitteilungen empfangen. Öffne die App in Chrome auf Android und installiere sie.',
    denied: 'Mitteilungen sind für diese App blockiert. Erlaube sie in den Android-Einstellungen unter Apps › Chrome bzw. Familienapp › Benachrichtigungen und lade die App neu.',
    off: 'Noch nicht eingeschaltet. Schalte sie ein, damit dieses Handy an Termine erinnert.',
    on: '<span class="status-ok">Eingeschaltet.</span> Dieses Handy bekommt Erinnerungen zu deinen und euren gemeinsamen Terminen.'
  }[st];
  box.innerHTML = `<p style="margin:0">${txt}</p><div class="add-row" style="margin-top:10px">
    ${st === 'off' ? '<button class="btn primary" id="push-on">Erinnerungen einschalten</button>' : ''}
    ${st === 'on' ? '<button class="btn" id="push-test">Test-Mitteilung senden</button>' : ''}</div><p class="err" id="push-err"></p>`;
  const on = $('#push-on'), test = $('#push-test');
  if (on) on.onclick = async () => { on.disabled = true; try { await enablePush(); } catch (e) { $('#push-err').textContent = errText(e); } drawPush(); };
  if (test) test.onclick = async () => {
    test.disabled = true; $('#push-err').textContent = '';
    const { data, error } = await sb.functions.invoke('send-reminders', { body: { test: true } });
    test.disabled = false;
    if (error) $('#push-err').textContent = 'Senden fehlgeschlagen: ' + errText(error);
    else $('#push-err').textContent = data?.sent ? 'Gesendet. Die Mitteilung sollte gleich erscheinen.' : 'Kein Gerät gefunden. Schalte die Erinnerungen bitte neu ein.';
  };
}

// ---------- Service Worker ----------
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});

// Nur beim Entwickeln: Ansicht mit Beispieldaten ohne Anmeldung (http://localhost:5173/?demo)
if (import.meta.env.DEV && new URLSearchParams(location.search).has('demo')) {
  const t = todayIso(), m = t.slice(0, 7), uid = 'demo';
  state.demo = true;
  state.session = { user: { id: uid, email: 'demo@example.com' } };
  state.me = { user_id: uid, family_id: 'f', person: 'a', name: 'Anna' };
  state.members = [state.me, { user_id: 'x', family_id: 'f', person: 'b', name: 'Ben' }];
  state.family = { invite_code: 'abcd1234' };
  state.events = [
    { id: '1', title: 'Zahnarzt', date: t, endDate: '', allDay: false, start: '09:30', end: '10:15', who: 'a', cat: 'arzt', repeat: 'none', until: '', note: '', reminders: [60] },
    { id: '2', title: 'Oma', date: '1950-' + t.slice(5), endDate: '', allDay: true, start: '', end: '', who: 'both', cat: 'geburtstag', repeat: 'yearly', until: '', note: '', reminders: [0] },
    { id: '3', title: 'Spätdienst', date: t, endDate: '', allDay: false, start: '14:00', end: '22:00', who: 'b', cat: 'arbeit', repeat: 'weekly', until: '', note: '', reminders: [] }
  ];
  state.shopping = [{ id: 's1', text: 'Milch', done: false, created_at: '1' }];
  state.todos = [{ id: 't1', text: 'Kita-Anmeldung', who: 'both', due: t, done: false, created_at: '1' }];
  budgetState.config = { cats: [{ n: 'Lebensmittel', b: 400, c: '#3d8b5a' }, { n: 'Freizeit', b: 60, c: '#5aa39a' }, { n: 'Online', b: 0, c: '#56657a' }], frei: 460, note: '' };
  budgetState.entries = [{ id: 'e1', date: t, month: m, amt: 52.3, cat: 'Lebensmittel', pay: 'gemeinsam', note: 'Wocheneinkauf', created_at: '1' },
    { id: 'e2', date: t, month: m, amt: 19.9, cat: 'Online', pay: 'b', note: '', created_at: '2' }];
  state.loaded = true;
  renderShell(); render();
} else if (SUPABASE_URL.includes('DEIN-PROJEKT')) {
  app.innerHTML = '<div class="auth panel"><h2>Noch nicht eingerichtet</h2><p>In src/config.js fehlen die Supabase-Zugangsdaten.</p></div>';
} else {
  watchAuth();
}
