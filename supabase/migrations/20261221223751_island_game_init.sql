create extension if not exists pgcrypto with schema extensions;
create table public.islands (id uuid primary key default gen_random_uuid(), world text not null, slot int not null, name text not null, data jsonb not null default '{}'::jsonb, updated_at timestamptz not null default now(), unique (world, slot));
create unique index islands_world_name on public.islands (world, lower(name));
create table public.island_secrets (island_id uuid primary key references public.islands(id) on delete cascade, pass_hash text not null);
alter table public.islands enable row level security;
alter table public.island_secrets enable row level security;
create policy "anyone can view islands" on public.islands for select using (true);
create or replace function public.claim_island(p_world text, p_name text, p_pass text) returns public.islands language plpgsql security definer set search_path = public, extensions as $$
declare r public.islands; h text; s int;
begin
  p_world := lower(trim(p_world)); p_name := trim(p_name);
  if length(p_world) not between 1 and 24 or length(p_name) not between 2 and 18 then raise exception 'Name must be 2-18 characters and world code 1-24'; end if;
  if length(p_pass) not between 4 and 64 then raise exception 'Passcode must be at least 4 characters'; end if;
  perform pg_advisory_xact_lock(hashtext(p_world));
  select * into r from islands where world = p_world and lower(name) = lower(p_name);
  if found then
    select pass_hash into h from island_secrets where island_id = r.id;
    if h <> crypt(p_pass, h) then raise exception 'That name is taken and the passcode does not match'; end if;
    return r;
  end if;
  if (select count(*) from islands) >= 500 then raise exception 'The game is full'; end if;
  select coalesce(min(g), -1) into s from generate_series(0, 47) g where not exists (select 1 from islands where world = p_world and slot = g);
  if s < 0 then raise exception 'This world is full (48 islands)'; end if;
  insert into islands (world, slot, name) values (p_world, s, p_name) returning * into r;
  insert into island_secrets values (r.id, crypt(p_pass, gen_salt('bf', 8)));
  return r;
end $$;
create or replace function public.save_island(p_id uuid, p_pass text, p_data jsonb) returns timestamptz language plpgsql security definer set search_path = public, extensions as $$
declare h text; t timestamptz := now();
begin
  select pass_hash into h from island_secrets where island_id = p_id;
  if h is null or h <> crypt(p_pass, h) then raise exception 'Not your island'; end if;
  if octet_length(p_data::text) > 1500000 then raise exception 'Island is too big to save (1.5 MB max). Remove some detailed models.'; end if;
  update islands set data = p_data, updated_at = t where id = p_id;
  return t;
end $$;
revoke all on function public.claim_island(text,text,text) from public;
revoke all on function public.save_island(uuid,text,jsonb) from public;
grant execute on function public.claim_island(text,text,text) to anon, authenticated;
grant execute on function public.save_island(uuid,text,jsonb) to anon, authenticated;