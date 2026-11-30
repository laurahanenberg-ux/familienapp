-- Familienapp: Grundgerüst
-- Eine "Familie" hat bis zu zwei Mitglieder (Person a und b).
-- Alle Daten tragen eine family_id; Regeln (RLS) sorgen dafür,
-- dass jede:r nur die Daten der eigenen Familie sieht und ändert.

create table public.families (
  id uuid primary key default gen_random_uuid(),
  invite_code text unique not null default substr(md5(random()::text || clock_timestamp()::text), 1, 8),
  created_at timestamptz not null default now()
);

create table public.members (
  user_id uuid primary key references auth.users on delete cascade,
  family_id uuid not null references public.families on delete cascade,
  person text not null check (person in ('a','b')),
  name text not null check (char_length(name) between 1 and 30),
  created_at timestamptz not null default now(),
  unique (family_id, person)
);

-- Familie der angemeldeten Person
create or replace function public.my_family() returns uuid
language sql stable security definer set search_path = public as $$
  select family_id from public.members where user_id = auth.uid()
$$;

create or replace function public.create_family(p_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare f uuid;
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  if exists (select 1 from members where user_id = auth.uid()) then
    raise exception 'Du gehörst schon zu einer Familie';
  end if;
  insert into families default values returning id into f;
  insert into members (user_id, family_id, person, name) values (auth.uid(), f, 'a', trim(p_name));
  return f;
end $$;

create or replace function public.join_family(p_code text, p_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare f uuid;
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  if exists (select 1 from members where user_id = auth.uid()) then
    raise exception 'Du gehörst schon zu einer Familie';
  end if;
  select id into f from families where invite_code = lower(trim(p_code));
  if f is null then raise exception 'Diesen Einladungscode gibt es nicht'; end if;
  if (select count(*) from members where family_id = f) >= 2 then
    raise exception 'Diese Familie hat schon zwei Mitglieder';
  end if;
  insert into members (user_id, family_id, person, name)
  values (auth.uid(), f, case when exists (select 1 from members where family_id = f and person = 'a') then 'b' else 'a' end, trim(p_name));
  return f;
end $$;

revoke all on function public.create_family(text) from public, anon;
revoke all on function public.join_family(text, text) from public, anon;
grant execute on function public.create_family(text) to authenticated;
grant execute on function public.join_family(text, text) to authenticated;
grant execute on function public.my_family() to authenticated;

-- Termine
create table public.events (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null default public.my_family() references public.families on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  date date not null,
  end_date date,
  all_day boolean not null default false,
  start_time time,
  end_time time,
  who text not null default 'both' check (who in ('a','b','both')),
  cat text not null default 'termin',
  repeat text not null default 'none' check (repeat in ('none','weekly','biweekly','monthly','yearly')),
  until date,
  note text not null default '',
  reminders integer[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Einkaufsliste
create table public.shopping (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null default public.my_family() references public.families on delete cascade,
  text text not null check (char_length(text) between 1 and 200),
  done boolean not null default false,
  done_at timestamptz,
  created_at timestamptz not null default now()
);

-- Aufgaben
create table public.todos (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null default public.my_family() references public.families on delete cascade,
  text text not null check (char_length(text) between 1 and 200),
  who text not null default 'both' check (who in ('a','b','both')),
  due date,
  remind boolean not null default true,
  done boolean not null default false,
  done_at timestamptz,
  created_at timestamptz not null default now()
);

-- Push-Abos (ein Eintrag pro Gerät)
create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);

-- Merkt sich verschickte Erinnerungen (nur für den Server)
create table public.reminder_log (
  kind text not null,
  ref uuid not null,
  occ date not null,
  minutes integer not null,
  sent_at timestamptz not null default now(),
  primary key (kind, ref, occ, minutes)
);

-- Zugriffsregeln
alter table public.families enable row level security;
alter table public.members enable row level security;
alter table public.events enable row level security;
alter table public.shopping enable row level security;
alter table public.todos enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.reminder_log enable row level security;

create policy "eigene Familie lesen" on public.families for select to authenticated using (id = public.my_family());
create policy "Mitglieder lesen" on public.members for select to authenticated using (family_id = public.my_family());
create policy "eigenen Namen ändern" on public.members for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid() and family_id = public.my_family());

create policy "Familie: Termine" on public.events for all to authenticated
  using (family_id = public.my_family()) with check (family_id = public.my_family());
create policy "Familie: Einkauf" on public.shopping for all to authenticated
  using (family_id = public.my_family()) with check (family_id = public.my_family());
create policy "Familie: Aufgaben" on public.todos for all to authenticated
  using (family_id = public.my_family()) with check (family_id = public.my_family());
create policy "eigene Push-Abos" on public.push_subscriptions for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
-- reminder_log: keine Regel = kein Zugriff aus der App

-- Live-Aktualisierung
alter publication supabase_realtime add table public.events, public.shopping, public.todos, public.members;
