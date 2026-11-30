# Familienapp

Gemeinsamer Kalender mit Push-Erinnerungen, Einkaufsliste und Aufgaben (Budget folgt) für zwei Personen.
Installierbar auf Android über Chrome („App installieren“).

## Aufbau
- `index.html`, `src/` – die App (Vite, reines JavaScript)
- `public/sw.js` – Service Worker: zeigt Push-Mitteilungen an
- `supabase/migrations/001_init.sql` – Tabellen und Zugriffsregeln
- `supabase/functions/send-reminders/` – Erinnerungsdienst (läuft alle 5 Minuten per pg_cron)
- `supabase/cron.sql.template` – Zeitplan für den Erinnerungsdienst
- `.github/workflows/deploy.yml` – veröffentlicht die App auf GitHub Pages bei jedem Push auf `main`

## Lokal starten
```
npm install
npm run dev
```

## Werte
- `src/config.js`: Supabase-URL, öffentlicher anon-Schlüssel, öffentlicher VAPID-Schlüssel (alles öffentlich).
- Geheim, nur als Supabase-Secrets: `VAPID_PRIVATE_KEY`, `VAPID_PUBLIC_KEY`, `VAPID_SUBJECT`, `CRON_SECRET`.
