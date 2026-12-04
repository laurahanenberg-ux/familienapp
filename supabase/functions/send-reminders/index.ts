// Verschickt fällige Erinnerungen als Push-Mitteilung.
// Wird alle 5 Minuten von pg_cron aufgerufen (mit CRON_SECRET),
// und von der App für eine Test-Mitteilung (mit dem Login der Person).
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const TZ = "Europe/Berlin";
const LOOKBACK_MIN = 20; // verpasste Läufe nachholen
const MAX_LEAD_DAYS = 8;

const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
webpush.setVapidDetails(
  Deno.env.get("VAPID_SUBJECT") ?? "mailto:familienapp@example.com",
  Deno.env.get("VAPID_PUBLIC_KEY")!,
  Deno.env.get("VAPID_PRIVATE_KEY")!,
);

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

// ---------- Zeit ----------
function tzOffsetMin(ts: number): number {
  const p = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(ts));
  const g = (t: string) => +(p.find((x) => x.type === t)!.value);
  return Math.round((Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"), g("second")) - ts) / 60000);
}
function berlinToUtc(date: string, time: string): number {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  let utc = guess - tzOffsetMin(guess) * 60000;
  const off2 = tzOffsetMin(utc);
  utc = guess - off2 * 60000;
  return utc;
}
function berlinDate(ts: number): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: TZ }).format(new Date(ts)); // YYYY-MM-DD
}
const addDaysIso = (iso: string, n: number) => {
  const [y, m, d] = iso.split("-").map(Number);
  const x = new Date(Date.UTC(y, m - 1, d + n));
  return x.toISOString().slice(0, 10);
};
const dayDiff = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

// ---------- Wiederholungen (wie in der App) ----------
type Ev = {
  id: string; family_id: string; title: string; date: string; end_date: string | null; all_day: boolean;
  start_time: string | null; who: string; repeat: string; until: string | null; reminders: number[];
};
function occursOn(ev: Ev, iso: string): boolean {
  if (iso < ev.date) return false;
  if (ev.repeat === "none") return iso === ev.date; // mehrtägig: Erinnerung nur zum Beginn
  if (ev.until && iso > ev.until) return false;
  const [, sm, sd] = ev.date.split("-").map(Number);
  const [, m, d] = iso.split("-").map(Number);
  const wd = (s: string) => new Date(s + "T12:00:00Z").getUTCDay();
  if (ev.repeat === "weekly") return wd(iso) === wd(ev.date);
  if (ev.repeat === "biweekly") return dayDiff(ev.date, iso) % 14 === 0;
  if (ev.repeat === "monthly") return d === sd;
  if (ev.repeat === "yearly") return d === sd && m === sm;
  return false;
}

function whenLabel(occ: string, today: string, ev: Ev): string {
  const diff = dayDiff(today, occ);
  const day = diff === 0 ? "Heute" : diff === 1 ? "Morgen" : diff === 2 ? "Übermorgen"
    : new Intl.DateTimeFormat("de-DE", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(occ + "T12:00:00Z"));
  const time = ev.all_day || !ev.start_time ? "ganztägig" : ev.start_time.slice(0, 5) + " Uhr";
  return `${day}, ${time}`;
}

// ---------- Versand ----------
async function sendToUsers(userIds: string[], payload: Record<string, unknown>) {
  if (!userIds.length) return 0;
  const { data: subs } = await supabase.from("push_subscriptions").select("*").in("user_id", userIds);
  let ok = 0;
  for (const s of subs ?? []) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: 3600 });
      ok++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await supabase.from("push_subscriptions").delete().eq("id", s.id);
      else console.error("push failed", code, (e as Error).message);
    }
  }
  return ok;
}
async function claim(kind: string, ref: string, occ: string, minutes: number): Promise<boolean> {
  const { error } = await supabase.from("reminder_log").insert({ kind, ref, occ, minutes });
  return !error; // Duplikat = schon verschickt
}

async function runReminders() {
  const now = Date.now();
  const from = now - LOOKBACK_MIN * 60000;
  const today = berlinDate(now);

  const { data: members } = await supabase.from("members").select("user_id, family_id, person");
  const recipients = (fam: string, who: string) =>
    (members ?? []).filter((m) => m.family_id === fam && (who === "both" || m.person === who)).map((m) => m.user_id);

  let sent = 0;
  const { data: events } = await supabase.from("events").select("*").neq("reminders", "{}");
  for (const ev of (events ?? []) as Ev[]) {
    for (let i = -1; i <= MAX_LEAD_DAYS; i++) {
      const occ = addDaysIso(today, i);
      if (!occursOn(ev, occ)) continue;
      const base = berlinToUtc(occ, ev.all_day || !ev.start_time ? "08:00" : ev.start_time.slice(0, 5));
      for (const r of ev.reminders) {
        const fire = base - r * 60000;
        if (fire > now || fire <= from) continue;
        if (!(await claim("event", ev.id, occ, r))) continue;
        sent += await sendToUsers(recipients(ev.family_id, ev.who), {
          title: ev.title,
          body: whenLabel(occ, today, ev),
          tag: `ev-${ev.id}-${occ}`,
          url: "./#kalender",
        });
      }
    }
  }

  // Aufgaben: am Fälligkeitstag zur gewählten Uhrzeit (ohne Uhrzeit um 8 Uhr)
  const { data: todos } = await supabase.from("todos").select("*")
    .eq("done", false).eq("remind", true).gte("due", addDaysIso(today, -1)).lte("due", addDaysIso(today, 1));
  for (const t of todos ?? []) {
    const tm = t.remind_time ? String(t.remind_time).slice(0, 5) : "08:00";
    const fire = berlinToUtc(t.due, tm);
    if (fire > now || fire <= from) continue;
    const mins = +tm.slice(0, 2) * 60 + +tm.slice(3, 5);
    if (!(await claim("todo", t.id, t.due, mins))) continue;
    sent += await sendToUsers(recipients(t.family_id, t.who), {
      title: t.remind_time ? `Aufgabe · ${tm} Uhr` : "Aufgabe für heute", body: t.text, tag: `todo-${t.id}`, url: "./#aufgaben",
    });
  }
  return sent;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const auth = req.headers.get("Authorization") ?? "";
  const token = auth.replace(/^Bearer\s+/i, "");
  const body = await req.json().catch(() => ({}));

  // Test-Mitteilung für die angemeldete Person
  if (body?.test) {
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data?.user) return json({ error: "Nicht angemeldet" }, 401);
    const n = await sendToUsers([data.user.id], {
      title: "Test-Mitteilung", body: "Erinnerungen kommen auf diesem Gerät an.", tag: "test", url: "./",
    });
    return json({ sent: n });
  }

  // Neuer gemeinsamer Termin: die anderen Familienmitglieder benachrichtigen (nicht die Person, die ihn angelegt hat)
  if (body?.notifyNew) {
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data?.user) return json({ error: "Nicht angemeldet" }, 401);
    const uid = data.user.id;
    const { data: me } = await supabase.from("members").select("family_id, name").eq("user_id", uid).maybeSingle();
    const { data: ev } = await supabase.from("events").select("*").eq("id", String(body.notifyNew)).maybeSingle();
    if (!me || !ev || ev.family_id !== me.family_id || ev.who !== "both") return json({ sent: 0 });
    // höchstens einmal pro Termin, und nur kurz nach dem Anlegen
    if (Date.now() - Date.parse(ev.created_at) > 10 * 60000) return json({ sent: 0 });
    if (!(await claim("new", ev.id, ev.date, -1))) return json({ sent: 0 });
    const { data: others } = await supabase.from("members").select("user_id").eq("family_id", me.family_id).neq("user_id", uid);
    const n = await sendToUsers((others ?? []).map((m) => m.user_id), {
      title: `Neuer Termin von ${me.name}`,
      body: `${ev.title} · ${whenLabel(ev.date, berlinDate(Date.now()), ev as Ev)}`,
      tag: `new-${ev.id}`, url: "./#kalender",
    });
    return json({ sent: n });
  }

  // Regelmäßiger Lauf durch pg_cron
  if (!token || token !== Deno.env.get("CRON_SECRET")) return json({ error: "forbidden" }, 403);
  const sent = await runReminders();
  return json({ sent });
});
