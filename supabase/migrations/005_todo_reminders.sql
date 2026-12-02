-- Aufgaben: Erinnerung zu einer bestimmten Uhrzeit und Anzeige im Kalender
alter table public.todos add column remind_time time;            -- leer = 8 Uhr
alter table public.todos add column in_cal boolean not null default false;
