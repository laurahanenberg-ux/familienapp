-- Budget (aus "Budgetblick" übernommen)

create table public.budget_config (
  family_id uuid primary key default public.my_family() references public.families on delete cascade,
  cats jsonb not null default '[]'::jsonb,   -- [{n: Name, b: Budget €, c: Farbe}]
  frei numeric(10,2) not null default 0,     -- frei für den Alltag pro Monat
  note text not null default '',             -- eigene Notiz, z. B. wie sich der Betrag zusammensetzt
  updated_at timestamptz not null default now()
);

create table public.budget_entries (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null default public.my_family() references public.families on delete cascade,
  date date not null,
  month text not null,                       -- YYYY-MM
  amt numeric(10,2) not null check (amt > 0),
  cat text not null,
  pay text not null default 'gemeinsam' check (pay in ('gemeinsam','a','b')),
  note text not null default '',
  by uuid default auth.uid(),
  src text not null default 'manuell',
  created_at timestamptz not null default now()
);
create index budget_entries_family_month on public.budget_entries (family_id, month);

alter table public.budget_config enable row level security;
alter table public.budget_entries enable row level security;
create policy "Familie: Budget-Einstellungen" on public.budget_config for all to authenticated
  using (family_id = public.my_family()) with check (family_id = public.my_family());
create policy "Familie: Budget-Einträge" on public.budget_entries for all to authenticated
  using (family_id = public.my_family()) with check (family_id = public.my_family());

grant select, insert, update, delete on public.budget_config to authenticated;
grant select, insert, update, delete on public.budget_entries to authenticated;

alter publication supabase_realtime add table public.budget_config, public.budget_entries;
