-- Geography Notes, part 2: islands, everything on them, and who may do what.
--
-- Roles, weakest to strongest:
--   0 none      cannot even see the island
--   1 visitor   may walk around and read
--   2 editor    may also write text
--   3 builder   may also place, change and remove objects and shape the land
--   4 coowner   may also rename the island, set who can visit, and manage the roles below their own
--   5 owner     everything, including removing the island

create table public.gn_islands (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'private' check (kind in ('private', 'main')),
  owner uuid references public.gn_profiles (id) on delete cascade,
  name text not null constraint gn_island_name check (char_length(btrim(name)) between 1 and 48 and name = btrim(name) and name !~ '[[:cntrl:]]'),
  config jsonb,
  visit text not null default 'private' check (visit in ('private', 'friends', 'public')),
  create_key uuid,
  version bigint not null default 1,
  thumb timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  removed_at timestamptz,
  constraint gn_island_once unique (owner, create_key),
  constraint gn_island_owned check ((kind = 'main') = (owner is null)),
  -- A check passes when it evaluates to null, so missing fields have to be turned into a refusal.
  constraint gn_island_config check (kind = 'main' or coalesce(
    jsonb_typeof(config) = 'object' and config ->> 'v' = '1'
    and jsonb_typeof(config -> 'seed') = 'number' and (config ->> 'seed')::numeric between 0 and 4294967295 and (config ->> 'seed')::numeric % 1 = 0
    and config ->> 'biome' in ('meadow', 'pine', 'tropic', 'autumn', 'dune', 'frost')
    and config ->> 'size' in ('s', 'm', 'l') and config ->> 'water' in ('none', 'lake', 'stream')
    and jsonb_typeof(config -> 'relief') = 'number' and (config ->> 'relief')::numeric between 0 and 1, false))
);
create unique index gn_islands_one_main on public.gn_islands (kind) where kind = 'main';
create index gn_islands_public on public.gn_islands (updated_at desc) where visit = 'public' and removed_at is null;

create table public.gn_members (
  island_id uuid not null references public.gn_islands (id) on delete cascade,
  user_id uuid not null references public.gn_profiles (id) on delete cascade,
  role text not null check (role in ('visitor', 'editor', 'builder', 'coowner', 'banned')),
  granted_by uuid references public.gn_profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (island_id, user_id)
);
create index gn_members_user on public.gn_members (user_id);

create function gn_private.within(p double precision[], lo double precision, hi double precision) returns boolean language sql immutable set search_path = '' as $$
  select coalesce(cardinality(p) = 3 and p[1] between lo and hi and p[2] between lo and hi and p[3] between lo and hi, false);
$$;

create table public.gn_objects (
  island_id uuid not null references public.gn_islands (id) on delete cascade,
  id uuid not null,
  kind text not null check (kind ~ '^[a-z][a-z0-9_]{1,31}$'),
  pos double precision[] not null check (gn_private.within(pos, -1000, 1000)),
  rot double precision[] not null check (gn_private.within(rot, -7, 7)),
  scale double precision[] not null check (gn_private.within(scale, 0.1, 12)),
  a text not null check (a ~* '^#[0-9a-f]{6}$'),
  b text not null check (b ~* '^#[0-9a-f]{6}$'),
  finish smallint not null default 0 check (finish between 0 and 4),
  props jsonb not null default '{}' check (jsonb_typeof(props) = 'object' and char_length(props::text) <= 6000),
  made_by uuid references public.gn_profiles (id) on delete set null,
  updated_by uuid references public.gn_profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (island_id, id)
);

-- What is written on an object. `doc` is the readable document, `state` the merge history that lets
-- several people edit at once. Kept when an object is taken away, so undo brings the words back.
create table public.gn_texts (
  island_id uuid not null references public.gn_islands (id) on delete cascade,
  object_id uuid not null,
  doc jsonb not null check (coalesce(doc ->> 'type' = 'doc' and jsonb_typeof(doc -> 'content') = 'array' and char_length(doc::text) <= 400000, false)),
  state text check (state is null or char_length(state) <= 1600000),
  version bigint not null default 1,
  updated_by uuid references public.gn_profiles (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (island_id, object_id)
);

-- Differences from the generated land, so an untouched island costs nothing to store.
create table public.gn_lands (
  island_id uuid primary key references public.gn_islands (id) on delete cascade,
  data jsonb not null,
  updated_by uuid references public.gn_profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);

-- An editor tab. Closing one sets open = false; the island is untouched.
create table public.gn_tabs (
  user_id uuid not null references public.gn_profiles (id) on delete cascade,
  island_id uuid not null references public.gn_islands (id) on delete cascade,
  position int not null default 0,
  open boolean not null default true,
  opened_at timestamptz not null default now(),
  primary key (user_id, island_id)
);

create table public.gn_snapshots (
  id bigint generated always as identity primary key,
  island_id uuid not null references public.gn_islands (id) on delete cascade,
  label text not null default '' check (char_length(label) <= 60),
  auto boolean not null default true,
  objects int not null,
  data jsonb not null,
  made_by uuid references public.gn_profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index gn_snapshots_island on public.gn_snapshots (island_id, created_at desc);

-- Defined here because roles depend on them; the functions that manage them are in part 3.
create table public.gn_friends (
  a uuid not null references public.gn_profiles (id) on delete cascade,
  b uuid not null references public.gn_profiles (id) on delete cascade,
  asked_by uuid not null references public.gn_profiles (id) on delete cascade,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (a, b),
  constraint gn_friends_order check (a < b),
  constraint gn_friends_asker check (asked_by in (a, b))
);
create index gn_friends_b on public.gn_friends (b);
create table public.gn_blocks (
  user_id uuid not null references public.gn_profiles (id) on delete cascade,
  blocked uuid not null references public.gn_profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, blocked),
  constraint gn_blocks_not_self check (user_id <> blocked)
);

-- ---- Permissions ----------------------------------------------------------------------------

create function gn_private.are_friends(p_x uuid, p_y uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.gn_friends f where f.a = least(p_x, p_y) and f.b = greatest(p_x, p_y) and f.accepted_at is not null);
$$;
create function gn_private.blocked(p_by uuid, p_who uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.gn_blocks b where b.user_id = p_by and b.blocked = p_who);
$$;

/* The single place that decides what a person may do on an island. */
create function gn_private.rank(p_island uuid, p_user uuid) returns int language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case
      when i.owner = p_user then 5
      when i.removed_at is not null then 0
      when i.kind = 'main' then 1
      when m.role = 'banned' then 0
      when p_user is not null and gn_private.blocked(i.owner, p_user) then 0
      when m.role = 'coowner' then 4
      when m.role = 'builder' then 3
      when m.role = 'editor' then 2
      when m.role = 'visitor' then 1
      when i.visit = 'public' then 1
      when i.visit = 'friends' and p_user is not null and gn_private.are_friends(i.owner, p_user) then 1
      else 0 end
    from public.gn_islands i left join public.gn_members m on m.island_id = i.id and m.user_id = p_user
    where i.id = p_island), 0);
$$;
create function gn_private.role_name(p_rank int) returns text language sql immutable set search_path = '' as $$
  select (array['none', 'visitor', 'editor', 'builder', 'coowner', 'owner'])[p_rank + 1];
$$;

/* Mirrors PUBLIC_PLOTS in shared/world/mainLayout.ts; a unit test compares the two. */
create function gn_private.in_public_plot(p_x double precision, p_z double precision) returns boolean language sql immutable set search_path = '' as $$
  select exists (select 1 from (values (176, 64), (216, 64), (228, 16)) as q (x, z) where abs(p_x - q.x) <= 15 and abs(p_z - q.z) <= 15);
$$;

-- Boards on the public island that every signed-in player may write on. Filled from shared/world/community.ts.
create table gn_private.community_boards (object_id uuid primary key, name text not null);
insert into gn_private.community_boards (object_id, name) values
  ('00000000-0000-4000-85ba-5245b6b7365b', 'wall-1'),
  ('00000000-0000-4000-85ca-525ee6b7365c', 'wall-2'),
  ('00000000-0000-4000-85da-527816b7365c', 'wall-3'),
  ('00000000-0000-4000-85ea-529146b7365d', 'wall-4'),
  ('00000000-0000-4000-836b-e2630b70d172', 'note-chess');

create function gn_private.may_write(p_island uuid, p_object uuid, p_user uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select case when (select kind from public.gn_islands where id = p_island) = 'main'
    then p_user is not null and (
      exists (select 1 from gn_private.community_boards c where c.object_id = p_object)
      or exists (select 1 from public.gn_objects o where o.island_id = p_island and o.id = p_object and o.made_by = p_user)
      or gn_private.is_moderator(p_user))
    else gn_private.rank(p_island, p_user) >= 2 end;
$$;

-- ---- Creating and managing islands ----------------------------------------------------------

/* Safe to repeat: the same key always returns the same island, so a retry never makes a second one. */
create function public.gn_create_island(p_key uuid, p_name text, p_config jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me(); r public.gn_islands; n int;
begin
  if p_key is null then perform gn_private.fail('invalid', 'The island could not be created.'); end if;
  perform pg_advisory_xact_lock(hashtextextended('gn_create:' || u::text, 0));
  select * into r from public.gn_islands where owner = u and create_key = p_key;
  if not found then
    perform gn_private.hit(u, 'create_island', 12, interval '1 hour');
    select count(*) into n from public.gn_islands where owner = u and removed_at is null;
    if n >= 40 then perform gn_private.fail('island_limit', 'You have 40 islands, which is the most an account can hold. Remove one to make room.'); end if;
    begin
      insert into public.gn_islands (owner, name, config, create_key) values (u, btrim(p_name), p_config, p_key) returning * into r;
    exception when check_violation or not_null_violation or invalid_text_representation then
      perform gn_private.fail('invalid', 'Give the island a name of 1 to 48 characters.');
    end;
    insert into public.gn_tabs (user_id, island_id, position) values (u, r.id, coalesce((select max(t.position) + 1 from public.gn_tabs t where t.user_id = u and t.open), 0));
  end if;
  return to_jsonb(r) - 'create_key';
end $$;

create function public.gn_update_island(p_island uuid, p_patch jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me(); r public.gn_islands;
begin
  if gn_private.rank(p_island, u) < 4 then perform gn_private.fail('not_allowed', 'Only the owner and co-owners can change this.'); end if;
  perform gn_private.hit(u, 'update_island', 120, interval '10 minutes');
  begin
    update public.gn_islands i set
      name = case when p_patch ? 'name' then btrim(p_patch ->> 'name') else i.name end,
      visit = coalesce(p_patch ->> 'visit', i.visit),
      version = i.version + 1, updated_at = now()
    where i.id = p_island and i.kind = 'private' returning * into r;
  exception when check_violation or not_null_violation then perform gn_private.fail('invalid', 'Island names are 1 to 48 characters.'); end;
  if r.id is null then perform gn_private.fail('not_allowed', 'This island cannot be changed.'); end if;
  return to_jsonb(r) - 'create_key';
end $$;

/* Removing keeps everything for 30 days; the owner can bring it back until then. */
create function public.gn_remove_island(p_island uuid, p_remove boolean) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me();
begin
  if gn_private.rank(p_island, u) < 5 then perform gn_private.fail('not_allowed', 'Only the owner can remove an island.'); end if;
  if not p_remove and (select count(*) from public.gn_islands where owner = u and removed_at is null) >= 40 then perform gn_private.fail('island_limit', 'You already have 40 islands.'); end if;
  update public.gn_islands set removed_at = case when p_remove then coalesce(removed_at, now()) end, updated_at = now() where id = p_island;
  update public.gn_tabs set open = false where island_id = p_island;
  delete from public.gn_islands where owner = u and removed_at < now() - interval '30 days';
end $$;

/* Every island this player can call up from the list, with its tab. */
create function public.gn_my_islands() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := gn_private.me();
begin
  return coalesce((select jsonb_agg(x order by x.updated_at desc) from (
    select i.id, i.name, i.visit, i.config, i.version, i.thumb, i.created_at, i.updated_at, i.removed_at,
      gn_private.role_name(gn_private.rank(i.id, u)) as role, i.owner, p.name as owner_name,
      coalesce(t.open, false) as open, t.position, t.opened_at,
      (select count(*) from public.gn_objects o where o.island_id = i.id) as objects
    from public.gn_islands i join public.gn_profiles p on p.id = i.owner
      left join public.gn_members m on m.island_id = i.id and m.user_id = u
      left join public.gn_tabs t on t.island_id = i.id and t.user_id = u
    where i.kind = 'private' and gn_private.rank(i.id, u) > 0
      and (i.owner = u or m.role is not null or t.open)) x), '[]'::jsonb);
end $$;

/* Store which tabs are open and in what order. Islands left out are closed, never deleted. */
create function public.gn_save_tabs(p_open uuid[]) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me();
begin
  if cardinality(p_open) > 60 then perform gn_private.fail('invalid', 'That is too many open tabs.'); end if;
  perform gn_private.hit(u, 'tabs', 300, interval '10 minutes');
  update public.gn_tabs set open = false where user_id = u and open and island_id <> all (p_open);
  insert into public.gn_tabs (user_id, island_id, position)
    select u, q.id, min(q.n)::int from unnest(p_open) with ordinality as q (id, n) where gn_private.rank(q.id, u) > 0 group by q.id
  on conflict (user_id, island_id) do update set position = excluded.position, opened_at = case when gn_tabs.open then gn_tabs.opened_at else now() end, open = true;
end $$;

create function public.gn_set_member(p_island uuid, p_user uuid, p_role text) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me(); mine int := gn_private.rank(p_island, u); had text;
begin
  if (select kind from public.gn_islands where id = p_island) is distinct from 'private' or mine < 4 then perform gn_private.fail('not_allowed', 'Only the owner and co-owners manage who can do what.'); end if;
  if p_user = u or p_user = (select owner from public.gn_islands where id = p_island) then perform gn_private.fail('not_allowed', 'That role cannot be changed.'); end if;
  select role into had from public.gn_members where island_id = p_island and user_id = p_user;
  if mine < 5 and (p_role = 'coowner' or had = 'coowner') then perform gn_private.fail('not_allowed', 'Only the owner can appoint or remove co-owners.'); end if;
  if p_role is null then delete from public.gn_members where island_id = p_island and user_id = p_user; return; end if;
  if p_role not in ('visitor', 'editor', 'builder', 'coowner', 'banned') then perform gn_private.fail('invalid', 'There is no such role.'); end if;
  if not exists (select 1 from public.gn_profiles where id = p_user) then perform gn_private.fail('not_found', 'That player no longer exists.'); end if;
  perform gn_private.hit(u, 'members', 120, interval '1 hour');
  if had is null and (select count(*) from public.gn_members where island_id = p_island) >= 200 then perform gn_private.fail('member_limit', 'An island can have 200 people on its list.'); end if;
  insert into public.gn_members (island_id, user_id, role, granted_by) values (p_island, p_user, p_role, u)
    on conflict (island_id, user_id) do update set role = excluded.role, granted_by = excluded.granted_by;
end $$;

/* Give up a role on somebody else's island. */
create function public.gn_leave_island(p_island uuid) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me();
begin
  delete from public.gn_members where island_id = p_island and user_id = u and role <> 'banned';
  delete from public.gn_tabs where island_id = p_island and user_id = u and (select owner from public.gn_islands where id = p_island) is distinct from u;
end $$;

-- ---- Loading and saving ---------------------------------------------------------------------

/* What the caller may do here. Used by the game server to admit people and to notice revoked rights. */
create function public.gn_island_access(p_island uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := auth.uid(); k int := gn_private.rank(p_island, u); r public.gn_islands;
begin
  if k = 0 then return jsonb_build_object('role', 'none'); end if;
  select * into r from public.gn_islands where id = p_island;
  return jsonb_build_object('role', gn_private.role_name(k), 'moderator', gn_private.is_moderator(u), 'island', to_jsonb(r) - 'create_key',
    'owner_name', (select p.name from public.gn_profiles p where p.id = r.owner));
end $$;

create function public.gn_load_island(p_island uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if gn_private.rank(p_island, auth.uid()) < 1 then perform gn_private.fail('no_access', 'This island is private.'); end if;
  return jsonb_build_object(
    'land', (select l.data from public.gn_lands l where l.island_id = p_island),
    'objects', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'kind', o.kind, 'pos', o.pos, 'rot', o.rot, 'scale', o.scale, 'a', o.a, 'b', o.b, 'finish', o.finish, 'props', o.props, 'by', o.made_by)) from public.gn_objects o where o.island_id = p_island), '[]'::jsonb),
    'texts', coalesce((select jsonb_agg(jsonb_build_object('id', t.object_id, 'doc', t.doc, 'version', t.version)) from public.gn_texts t where t.island_id = p_island), '[]'::jsonb));
end $$;

create function public.gn_text_state(p_island uuid, p_object uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if gn_private.rank(p_island, auth.uid()) < 1 then perform gn_private.fail('no_access', 'This island is private.'); end if;
  return (select jsonb_build_object('state', t.state, 'doc', t.doc, 'version', t.version) from public.gn_texts t where t.island_id = p_island and t.object_id = p_object);
end $$;

create function gn_private.touch(p_island uuid) returns bigint language sql security definer set search_path = '' as $$
  update public.gn_islands set version = version + 1, updated_at = now() where id = p_island returning version;
$$;

/* Store a batch of placed, changed and removed objects. Rights are checked again here, whatever the game server decided. */
create function public.gn_save_objects(p_island uuid, p_set jsonb, p_remove uuid[]) returns bigint language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me(); k text; n int;
begin
  perform gn_private.hit(u, 'save', 1500, interval '10 minutes');
  select kind into k from public.gn_islands where id = p_island and removed_at is null for update;
  if k is null then perform gn_private.fail('no_access', 'This island no longer exists.'); end if;
  if jsonb_typeof(p_set) <> 'array' or jsonb_array_length(p_set) > 500 or cardinality(p_remove) > 500 then perform gn_private.fail('invalid', 'Too many changes in one go.'); end if;
  if k = 'main' then
    if exists (select 1 from jsonb_array_elements(p_set) o where not gn_private.in_public_plot((o -> 'pos' ->> 0)::float8, (o -> 'pos' ->> 2)::float8)) then perform gn_private.fail('not_allowed', 'On the public island you can only build inside the plots.'); end if;
    if not gn_private.is_moderator(u) and exists (select 1 from public.gn_objects o where o.island_id = p_island and o.made_by is distinct from u
        and (o.id = any (p_remove) or o.id in (select (s ->> 'id')::uuid from jsonb_array_elements(p_set) s))) then perform gn_private.fail('not_allowed', 'That belongs to somebody else.'); end if;
  elsif gn_private.rank(p_island, u) < 3 then perform gn_private.fail('not_allowed', 'You need to be a builder here.');
  end if;
  delete from public.gn_objects where island_id = p_island and id = any (p_remove);
  begin
    insert into public.gn_objects as t (island_id, id, kind, pos, rot, scale, a, b, finish, props, made_by, updated_by)
      select p_island, o.id, o.kind, o.pos, o.rot, o.scale, o.a, o.b, coalesce(o.finish, 0), coalesce(o.props, '{}'::jsonb), u, u
      from jsonb_to_recordset(p_set) as o (id uuid, kind text, pos float8[], rot float8[], scale float8[], a text, b text, finish smallint, props jsonb)
    on conflict (island_id, id) do update set kind = excluded.kind, pos = excluded.pos, rot = excluded.rot, scale = excluded.scale, a = excluded.a, b = excluded.b,
      finish = excluded.finish, props = excluded.props, updated_by = excluded.updated_by, updated_at = now();
  exception when check_violation or not_null_violation or invalid_text_representation then perform gn_private.fail('invalid', 'One of the objects is not valid.'); end;
  select count(*) into n from public.gn_objects where island_id = p_island and (k = 'private' or made_by = u);
  if n > (case when k = 'main' then 150 else 4000 end) then perform gn_private.fail('island_full', case when k = 'main' then 'You have 150 objects on the public plots, which is the most one player can place.' else 'This island is full: 4000 objects is the limit.' end); end if;
  return gn_private.touch(p_island);
end $$;

create function public.gn_save_text(p_island uuid, p_object uuid, p_doc jsonb, p_state text) returns bigint language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me(); v bigint;
begin
  perform gn_private.hit(u, 'save', 1500, interval '10 minutes');
  if not gn_private.may_write(p_island, p_object, u) then perform gn_private.fail('not_allowed', 'You need to be an editor to write here.'); end if;
  begin
    insert into public.gn_texts as t (island_id, object_id, doc, state, updated_by) values (p_island, p_object, p_doc, p_state, u)
    on conflict (island_id, object_id) do update set doc = excluded.doc, state = excluded.state, updated_by = u, updated_at = now(), version = t.version + 1 returning t.version into v;
  exception when check_violation or not_null_violation then perform gn_private.fail('text_too_long', 'This text is too long to save.'); end;
  perform gn_private.touch(p_island);
  return v;
end $$;

create function public.gn_save_land(p_island uuid, p_land jsonb) returns bigint language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me();
begin
  perform gn_private.hit(u, 'save', 1500, interval '10 minutes');
  if gn_private.rank(p_island, u) < 3 then perform gn_private.fail('not_allowed', 'You need to be a builder here.'); end if;
  if coalesce(p_land ->> 'v' <> '1' or jsonb_typeof(p_land -> 'h') <> 'array' or jsonb_typeof(p_land -> 'g') <> 'array' or jsonb_typeof(p_land -> 'c') <> 'array'
      or jsonb_array_length(p_land -> 'h') > 33282 or jsonb_array_length(p_land -> 'g') > 33282 or jsonb_array_length(p_land -> 'c') > 16641
      or p_land - array['v', 'h', 'g', 'c'] <> '{}'::jsonb, true) then perform gn_private.fail('invalid', 'The land could not be saved.'); end if;
  -- Strict, because the default mode looks inside nested arrays and would call them numbers.
  if jsonb_path_exists(p_land - 'v', 'strict $.*[*] ? (@.type() != "number")') then perform gn_private.fail('invalid', 'The land could not be saved.'); end if;
  insert into public.gn_lands (island_id, data, updated_by) values (p_island, p_land, u) on conflict (island_id) do update set data = excluded.data, updated_by = u, updated_at = now();
  return gn_private.touch(p_island);
end $$;

/* Record that a new picture of the island was uploaded to storage. */
create function public.gn_touch_thumb(p_island uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  if gn_private.rank(p_island, gn_private.me()) < 3 then perform gn_private.fail('not_allowed', 'You need to be a builder here.'); end if;
  update public.gn_islands set thumb = now() where id = p_island and kind = 'private';
end $$;

-- ---- History --------------------------------------------------------------------------------

create function gn_private.snapshot(p_island uuid, p_user uuid, p_label text, p_auto boolean) returns bigint language plpgsql security definer set search_path = '' as $$
declare r bigint;
begin
  insert into public.gn_snapshots (island_id, label, auto, objects, made_by, data)
  select p_island, coalesce(btrim(p_label), ''), p_auto, (select count(*) from public.gn_objects where island_id = p_island), p_user, jsonb_build_object(
    'objects', coalesce((select jsonb_agg(to_jsonb(o) - 'island_id') from public.gn_objects o where o.island_id = p_island), '[]'::jsonb),
    'texts', coalesce((select jsonb_agg(to_jsonb(t) - 'island_id') from public.gn_texts t where t.island_id = p_island), '[]'::jsonb),
    'land', (select l.data from public.gn_lands l where l.island_id = p_island)) returning id into r;
  delete from public.gn_snapshots s where s.island_id = p_island and s.id not in (
    (select id from public.gn_snapshots where island_id = p_island and auto order by id desc limit 10) union all
    (select id from public.gn_snapshots where island_id = p_island and not auto order by id desc limit 10));
  return r;
end $$;

/* Automatic ones are taken by the game server before the first change of a session, at most every ten minutes. */
create function public.gn_take_snapshot(p_island uuid, p_label text default null) returns bigint language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me(); r bigint;
begin
  if gn_private.rank(p_island, u) < 3 or (select kind from public.gn_islands where id = p_island) <> 'private' then perform gn_private.fail('not_allowed', 'You need to be a builder here.'); end if;
  if p_label is null then select id into r from public.gn_snapshots where island_id = p_island and auto and created_at > now() - interval '10 minutes' order by id desc limit 1; if r is not null then return r; end if;
  else perform gn_private.hit(u, 'snapshot', 20, interval '1 hour'); end if;
  return gn_private.snapshot(p_island, u, p_label, p_label is null);
exception when check_violation then perform gn_private.fail('invalid', 'Labels are at most 60 characters.'); return null;
end $$;

/* Go back to an earlier version. The present one is kept first, so this can be undone as well. */
create function public.gn_restore_snapshot(p_id bigint) returns uuid language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me(); s public.gn_snapshots;
begin
  select * into s from public.gn_snapshots where id = p_id;
  if not found or gn_private.rank(s.island_id, u) < 4 then perform gn_private.fail('not_allowed', 'Only the owner and co-owners can go back to an earlier version.'); end if;
  perform 1 from public.gn_islands where id = s.island_id for update;
  perform gn_private.snapshot(s.island_id, u, 'Before going back', true);
  delete from public.gn_objects where island_id = s.island_id;
  delete from public.gn_texts where island_id = s.island_id;
  delete from public.gn_lands where island_id = s.island_id;
  insert into public.gn_objects (island_id, id, kind, pos, rot, scale, a, b, finish, props, made_by, updated_by, created_at, updated_at)
    select s.island_id, o.id, o.kind, o.pos, o.rot, o.scale, o.a, o.b, o.finish, o.props, p.id, u, o.created_at, now()
    from jsonb_to_recordset(s.data -> 'objects') as o (id uuid, kind text, pos float8[], rot float8[], scale float8[], a text, b text, finish smallint, props jsonb, made_by uuid, created_at timestamptz)
    left join public.gn_profiles p on p.id = o.made_by;
  insert into public.gn_texts (island_id, object_id, doc, state, version, updated_by) select s.island_id, t.object_id, t.doc, t.state, t.version + 1, u
    from jsonb_to_recordset(s.data -> 'texts') as t (object_id uuid, doc jsonb, state text, version bigint);
  if jsonb_typeof(s.data -> 'land') = 'object' then insert into public.gn_lands (island_id, data, updated_by) values (s.island_id, s.data -> 'land', u); end if;
  perform gn_private.touch(s.island_id);
  return s.island_id;
end $$;

-- ---- Travel ---------------------------------------------------------------------------------

/* Islands anyone may visit, most recently worked on first. */
create function public.gn_public_islands(p_search text default '', p_limit int default 24) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x), '[]'::jsonb) from (
    select i.id, i.name, i.config ->> 'biome' as biome, i.thumb, i.updated_at, i.owner, p.name as owner_name,
      (select count(*) from public.gn_objects o where o.island_id = i.id) as objects
    from public.gn_islands i join public.gn_profiles p on p.id = i.owner
    where i.kind = 'private' and i.visit = 'public' and i.removed_at is null
      and (auth.uid() is null or gn_private.rank(i.id, auth.uid()) > 0)
      and (coalesce(p_search, '') = '' or strpos(lower(i.name), lower(p_search)) > 0 or strpos(p.name_key, lower(p_search)) > 0)
    order by i.updated_at desc limit least(greatest(p_limit, 1), 60)) x;
$$;

insert into public.gn_islands (id, kind, name, visit) values ('00000000-0000-4000-8000-000000000001', 'main', 'Main island', 'public');

-- ---- Reading --------------------------------------------------------------------------------

alter table public.gn_islands enable row level security;
alter table public.gn_members enable row level security;
alter table public.gn_objects enable row level security;
alter table public.gn_texts enable row level security;
alter table public.gn_lands enable row level security;
alter table public.gn_tabs enable row level security;
alter table public.gn_snapshots enable row level security;
alter table public.gn_friends enable row level security;
alter table public.gn_blocks enable row level security;
alter table gn_private.community_boards enable row level security;

revoke all on public.gn_islands, public.gn_members, public.gn_objects, public.gn_texts, public.gn_lands, public.gn_tabs, public.gn_snapshots, public.gn_friends, public.gn_blocks from anon, authenticated;
grant select (id, kind, owner, name, config, visit, version, thumb, created_at, updated_at, removed_at) on public.gn_islands to authenticated;
grant select on public.gn_members, public.gn_objects, public.gn_texts, public.gn_lands, public.gn_tabs, public.gn_friends, public.gn_blocks to authenticated;
-- The contents of a snapshot stay on the server; the list is all a client needs.
grant select (id, island_id, label, auto, objects, made_by, created_at) on public.gn_snapshots to authenticated;

create policy gn_islands_read on public.gn_islands for select to authenticated using (gn_private.rank(id, (select auth.uid())) > 0);
create policy gn_members_read on public.gn_members for select to authenticated using (user_id = (select auth.uid()) or gn_private.rank(island_id, (select auth.uid())) >= 4);
create policy gn_objects_read on public.gn_objects for select to authenticated using (gn_private.rank(island_id, (select auth.uid())) > 0);
create policy gn_texts_read on public.gn_texts for select to authenticated using (gn_private.rank(island_id, (select auth.uid())) > 0);
create policy gn_lands_read on public.gn_lands for select to authenticated using (gn_private.rank(island_id, (select auth.uid())) > 0);
create policy gn_tabs_read on public.gn_tabs for select to authenticated using (user_id = (select auth.uid()));
create policy gn_snapshots_read on public.gn_snapshots for select to authenticated using (gn_private.rank(island_id, (select auth.uid())) >= 3);
create policy gn_friends_read on public.gn_friends for select to authenticated using ((select auth.uid()) in (a, b));
create policy gn_blocks_read on public.gn_blocks for select to authenticated using (user_id = (select auth.uid()));

revoke execute on all functions in schema gn_private from public;
grant execute on function gn_private.rank(uuid, uuid) to anon, authenticated;
do $$
declare f text;
begin
  foreach f in array array['gn_create_island(uuid, text, jsonb)', 'gn_update_island(uuid, jsonb)', 'gn_remove_island(uuid, boolean)', 'gn_my_islands()', 'gn_save_tabs(uuid[])',
    'gn_set_member(uuid, uuid, text)', 'gn_leave_island(uuid)', 'gn_save_objects(uuid, jsonb, uuid[])', 'gn_save_text(uuid, uuid, jsonb, text)', 'gn_save_land(uuid, jsonb)',
    'gn_touch_thumb(uuid)', 'gn_take_snapshot(uuid, text)', 'gn_restore_snapshot(bigint)'] loop
    execute format('revoke execute on function public.%s from public, anon', f); execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  -- People who are only looking around may load the public island and public islands.
  foreach f in array array['gn_island_access(uuid)', 'gn_load_island(uuid)', 'gn_text_state(uuid, uuid)', 'gn_public_islands(text, int)'] loop
    execute format('revoke execute on function public.%s from public', f); execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;
