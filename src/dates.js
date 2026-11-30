// Datums-Helfer, Feiertage (Bund + Thüringen), Schulferien Thüringen, Wiederholungen

export const pad = (n) => String(n).padStart(2, '0');
export const isoOf = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
export const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const addDays = (d, n) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() + n); return x; };
export const daysBetween = (a, b) => Math.round((parse(b) - parse(a)) / 864e5);
export const todayIso = () => isoOf(new Date());

export const MONTHS = ['Januar','Februar','März','April','Mai','Juni','Juli','August','September','Oktober','November','Dezember'];
export const WD = ['Mo','Di','Mi','Do','Fr','Sa','So'];
export const WDL = ['Sonntag','Montag','Dienstag','Mittwoch','Donnerstag','Freitag','Samstag'];
export const fmtDay = (iso) => { const d = parse(iso); return WDL[d.getDay()] + ', ' + d.getDate() + '. ' + MONTHS[d.getMonth()]; };
export const fmtShort = (iso) => { const d = parse(iso); return pad(d.getDate()) + '.' + pad(d.getMonth() + 1) + '.'; };

export function isoWeek(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - day);
  const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t - y0) / 864e5 + 1) / 7);
}

// ---------- Feiertage ----------
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25),
    g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4,
    l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451),
    mo = Math.floor((h + l - 7 * m + 114) / 31), da = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(y, mo - 1, da);
}
const holCache = {};
function holidays(y) {
  if (holCache[y]) return holCache[y];
  const e = easter(y), map = {};
  const put = (d, n) => { map[isoOf(d)] = n; };
  put(new Date(y, 0, 1), 'Neujahr'); put(addDays(e, -2), 'Karfreitag'); put(addDays(e, 1), 'Ostermontag');
  put(new Date(y, 4, 1), 'Tag der Arbeit'); put(addDays(e, 39), 'Christi Himmelfahrt'); put(addDays(e, 50), 'Pfingstmontag');
  put(new Date(y, 9, 3), 'Tag der Deutschen Einheit'); put(new Date(y, 11, 25), '1. Weihnachtstag'); put(new Date(y, 11, 26), '2. Weihnachtstag');
  if (y >= 2019) put(new Date(y, 8, 20), 'Weltkindertag (TH)');
  put(new Date(y, 9, 31), 'Reformationstag (TH)');
  return (holCache[y] = map);
}
export const holidayOn = (iso) => holidays(+iso.slice(0, 4))[iso] || '';

// ---------- Schulferien Thüringen (Ende = letzter Ferientag) ----------
// Quelle: Ferienübersichten (kalenderpedia.de u. a.); Weihnachten 2027/28 bitte prüfen.
const FERIEN = [
  ['2026-02-16','2026-02-21','Winterferien'],
  ['2026-04-07','2026-04-17','Osterferien'],
  ['2026-05-15','2026-05-15','Ferientag'],
  ['2026-07-04','2026-08-14','Sommerferien'],
  ['2026-10-12','2026-10-24','Herbstferien'],
  ['2026-12-23','2027-01-02','Weihnachtsferien'],
  ['2027-02-01','2027-02-06','Winterferien'],
  ['2027-03-22','2027-04-03','Osterferien'],
  ['2027-05-07','2027-05-07','Ferientag'],
  ['2027-07-10','2027-08-20','Sommerferien'],
  ['2027-10-09','2027-10-23','Herbstferien'],
  ['2027-12-23','2027-12-31','Weihnachtsferien']
];
export const ferienOn = (iso) => FERIEN.find((f) => iso >= f[0] && iso <= f[1]) || null;

// ---------- Wiederholungen ----------
// Dauer in Tagen (0 = eintägig)
export const spanOf = (ev) => (ev.endDate && ev.endDate > ev.date ? daysBetween(ev.date, ev.endDate) : 0);

// Liegt am Tag iso irgendein Vorkommen dieses Termins (auch mehrtägig, auch wiederholt)?
export function occursOn(ev, iso) {
  return occStart(ev, iso) !== null;
}
// Startdatum des Vorkommens, das am Tag iso läuft (oder null)
export function occStart(ev, iso) {
  if (!ev.date || iso < ev.date) return null;
  const dur = spanOf(ev);
  for (let k = 0; k <= dur; k++) {
    const s = k ? isoOf(addDays(parse(iso), -k)) : iso;
    if (startsOn(ev, s)) return s;
  }
  return null;
}
// Beginnt an diesem Tag ein Vorkommen?
export function startsOn(ev, iso) {
  if (!ev.date || iso < ev.date) return false;
  const r = ev.repeat || 'none';
  if (r === 'none') return iso === ev.date;
  if (ev.until && iso > ev.until) return false;
  const d = parse(iso), s = parse(ev.date);
  if (r === 'weekly') return d.getDay() === s.getDay();
  if (r === 'biweekly') return daysBetween(ev.date, iso) % 14 === 0;
  if (r === 'monthly') return d.getDate() === s.getDate();
  if (r === 'yearly') return d.getDate() === s.getDate() && d.getMonth() === s.getMonth();
  return false;
}
