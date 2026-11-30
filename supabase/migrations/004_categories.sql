-- Eigene Kategorien mit Farben (pro Familie)

create table public.categories (
  family_id uuid not null default public.my_family() references public.families on delete cascade,
  key text not null check (char_length(key) between 1 and 40),
  name text not null check (char_length(trim(name)) between 1 and 30),
  color text not null check (color ~ '^#[0-9a-fA-F]{6}$'),
  sort integer not null default 0,
  primary key (family_id, key)
);

alter table public.categories enable row level security;
create policy "Familie: Kategorien" on public.categories for all to authenticated
  using (family_id = public.my_family()) with check (family_id = public.my_family());
grant select, insert, update, delete on public.categories to authenticated;
alter publication supabase_realtime add table public.categories;

-- Standard-Kategorien für eine Familie anlegen
create or replace function public.seed_categories(f uuid) returns void
language sql security definer set search_path = public as $$
  insert into categories (family_id, key, name, color, sort) values
    (f, 'termin',     'Termin',            '#607D8B', 1),
    (f, 'geburtstag', 'Geburtstag',        '#D6409F', 2),
    (f, 'besuch',     'Besuch',            '#EF7D22', 3),
    (f, 'arbeit',     'Arbeit',            '#6A5ACD', 4),
    (f, 'arzt',       'Arzt & Gesundheit', '#D9383A', 5),
    (f, 'freizeit',   'Freizeit & Urlaub', '#2E9D5B', 6),
    (f, 'besonders',  'Besonderheit',      '#C9A100', 7)
  on conflict do nothing;
$$;
revoke all on function public.seed_categories(uuid) from public, anon, authenticated;

-- Neue Familien bekommen die Standard-Kategorien automatisch
create or replace function public.families_seed_trigger() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform seed_categories(new.id);
  return new;
end $$;
revoke all on function public.families_seed_trigger() from public, anon, authenticated;
create trigger families_seed_categories after insert on public.families
  for each row execute function public.families_seed_trigger();

-- Bestehende Familien
select public.seed_categories(id) from public.families;
