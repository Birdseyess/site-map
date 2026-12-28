-- Site map: database setup for Supabase.
-- Paste this whole file into Supabase > SQL Editor > New query, change the two codes
-- at the bottom, and press Run. Safe to run once on a fresh project.

-- ---------- tables ----------
create table public.sites (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  center_lat double precision,
  center_lng double precision,
  zoom int,
  created_at timestamptz not null default now()
);

create table public.members (
  user_id uuid primary key references auth.users on delete cascade,
  name text not null,
  role text not null default 'crew' check (role in ('crew', 'admin')),
  joined_at timestamptz not null default now()
);

create table public.areas (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites on delete cascade,
  name text not null,
  status text,
  color text,                        -- own fill colour, e.g. per person; null = use status colour; 'none' = outline only
  notes text,
  is_total boolean not null default false,   -- true = the whole-site boundary ("total area"); one per site
  geom jsonb not null,               -- GeoJSON Polygon / MultiPolygon
  updated_by text,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create unique index areas_one_total_per_site on public.areas (site_id) where is_total;

create table public.records (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites on delete cascade,
  work_date date not null,
  person text not null,
  area_ids uuid[] not null default '{}',
  area_label text,
  hours numeric,
  tools text,
  comments text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index on public.records (site_id, work_date);

create table public.tracks (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites on delete cascade,
  name text,
  person text,
  track_date date,
  geom jsonb not null,               -- GeoJSON LineString / MultiLineString
  record_id uuid references public.records on delete set null,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);

create table public.edit_requests (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites on delete cascade,
  area_id uuid references public.areas on delete cascade,   -- null = a new area
  proposed jsonb not null,           -- {name, status, notes, geom}
  note text,
  requested_by text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);

-- Join codes. No policies, so nobody can read this table from the app.
-- The check stops the script if the example codes at the bottom haven't been changed.
create table public.app_secrets (
  key text primary key,
  value text not null constraint change_the_example_codes check (value not like 'change-me%' and value = trim(value) and length(value) >= 6)
);

-- ---------- helper functions ----------
create function public.is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where user_id = auth.uid())
$$;

create function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where user_id = auth.uid() and role = 'admin')
$$;

-- Called by the app when someone types their name and the crew code.
create function public.join_crew(p_name text, p_code text) returns text
language plpgsql security definer set search_path = public as $$
declare r text;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Name is required'; end if;
  perform pg_sleep(0.5);  -- slows down guessing
  if p_code = (select value from app_secrets where key = 'admin_code') then r := 'admin';
  elsif p_code = (select value from app_secrets where key = 'crew_code') then r := 'crew';
  else raise exception 'Wrong crew code';
  end if;
  insert into members (user_id, name, role) values (auth.uid(), trim(p_name), r)
  on conflict (user_id) do update
    set name = excluded.name,
        role = case when members.role = 'admin' then 'admin' else excluded.role end;
  return (select role from members where user_id = auth.uid());
end $$;
revoke execute on function public.join_crew(text, text) from public, anon;
grant execute on function public.join_crew(text, text) to authenticated;

-- ---------- app access ----------
-- New Supabase projects give the app no access to tables unless it is granted here.
-- The row level security rules below still decide who can see and change what.
grant usage on schema public to authenticated;
grant select, insert, update, delete on
  public.sites, public.members, public.areas, public.records, public.tracks, public.edit_requests
  to authenticated;
revoke all on public.app_secrets from anon, authenticated;

-- ---------- row level security ----------
alter table public.sites enable row level security;
alter table public.members enable row level security;
alter table public.areas enable row level security;
alter table public.records enable row level security;
alter table public.tracks enable row level security;
alter table public.edit_requests enable row level security;
alter table public.app_secrets enable row level security;

-- Sites and areas: everyone in the crew reads, only admins change.
create policy "crew read sites" on public.sites for select to authenticated using (is_member());
create policy "admin write sites" on public.sites for all to authenticated using (is_admin()) with check (is_admin());
create policy "crew read areas" on public.areas for select to authenticated using (is_member());
create policy "admin write areas" on public.areas for all to authenticated using (is_admin()) with check (is_admin());

-- Members: crew see each other; admins can promote or remove.
create policy "crew read members" on public.members for select to authenticated using (is_member());
create policy "admin update members" on public.members for update to authenticated using (is_admin() or user_id = auth.uid()) with check (is_admin() or (user_id = auth.uid() and role = 'crew'));
create policy "admin delete members" on public.members for delete to authenticated using (is_admin());

-- Records and tracks: crew add their own and fix their own; admins fix anything.
create policy "crew read records" on public.records for select to authenticated using (is_member());
create policy "crew add records" on public.records for insert to authenticated with check (is_member() and created_by = auth.uid());
create policy "own or admin edit records" on public.records for update to authenticated using (created_by = auth.uid() or is_admin()) with check (is_member());
create policy "own or admin delete records" on public.records for delete to authenticated using (created_by = auth.uid() or is_admin());

create policy "crew read tracks" on public.tracks for select to authenticated using (is_member());
create policy "crew add tracks" on public.tracks for insert to authenticated with check (is_member() and created_by = auth.uid());
create policy "own or admin edit tracks" on public.tracks for update to authenticated using (created_by = auth.uid() or is_admin()) with check (is_member());
create policy "own or admin delete tracks" on public.tracks for delete to authenticated using (created_by = auth.uid() or is_admin());

-- Edit requests: crew suggest, admins decide.
create policy "crew read requests" on public.edit_requests for select to authenticated using (is_member());
create policy "crew add requests" on public.edit_requests for insert to authenticated with check (is_member() and created_by = auth.uid() and status = 'pending');
create policy "admin decide requests" on public.edit_requests for update to authenticated using (is_admin()) with check (is_admin());
create policy "admin delete requests" on public.edit_requests for delete to authenticated using (is_admin());

-- ---------- live updates ----------
alter publication supabase_realtime add table public.sites, public.members, public.areas, public.records, public.tracks, public.edit_requests;

-- ---------- starting data: CHANGE THESE TWO CODES ----------
-- At least 6 characters each, and different from each other. Make the admin code long and hard to guess.
insert into public.app_secrets (key, value) values
  ('crew_code',  'change-me-crew-code'),
  ('admin_code', 'change-me-admin-code');

insert into public.sites (name, center_lat, center_lng, zoom) values
  ('Dalarwen', null, null, null);
-- More Tywi sites: add them in the app (Menu > Add a site here) once you are an admin.
