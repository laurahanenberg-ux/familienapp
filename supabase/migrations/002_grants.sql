-- Neue Supabase-Projekte geben Tabellen nicht mehr automatisch für die App frei.
-- Angemeldete Personen bekommen hier Zugriff; was sie davon sehen und ändern dürfen,
-- regeln weiterhin die RLS-Regeln aus 001_init.sql (nur die eigene Familie).
grant usage on schema public to authenticated;
grant select on public.families to authenticated;
grant select, update (name) on public.members to authenticated;
grant select, insert, update, delete on public.events to authenticated;
grant select, insert, update, delete on public.shopping to authenticated;
grant select, insert, update, delete on public.todos to authenticated;
grant select, insert, update, delete on public.push_subscriptions to authenticated;
-- reminder_log bleibt nur für den Server (service_role)
grant all on public.reminder_log to service_role;
grant select, delete on public.push_subscriptions to service_role;
grant select on public.events, public.todos, public.members to service_role;
