-- Geography Notes, part 5: game server tickets, developers and the creation library. Additive only.
--
-- A ticket is a short-lived statement, signed by the database, of who somebody is and what they may do on
-- one island. The game server checks the signature with the shared secret, so it needs neither the
-- service key nor a round trip to Supabase, and a client cannot invent a role for itself.

create table gn_private.settings (key text primary key, value text not null);
alter table gn_private.settings enable row level security;
-- Read it as the project owner and give it to the game server as GN_TICKET_SECRET:
--   select value from gn_private.settings where key = 'ticket_secret';
insert into gn_private.settings (key, value) values ('ticket_secret', encode(extensions.gen_random_bytes(32), 'hex'));

-- Developers are appointed by the project owner in the SQL editor:
--   insert into gn_private.developers select id from public.gn_profiles where name_key = 'their name';
create table gn_private.developers (
  user_id uuid primary key references public.gn_profiles (id) on delete cascade,
  since timestamptz not null default now()
);
alter table gn_private.developers enable row level security;
create table gn_private.dev_log (
  id bigint generated always as identity primary key,
  user_id uuid references public.gn_profiles (id) on delete set null,
  action text not null check (char_length(action) <= 60),
  detail jsonb not null default '{}' check (char_length(detail::text) <= 2000),
  at timestamptz not null default now()
);
alter table gn_private.dev_log enable row level security;

create function gn_private.is_developer(p_user uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from gn_private.developers d where d.user_id = p_user);
$$;
create function public.gn_am_developer() returns boolean language sql stable security definer set search_path = '' as $$
  select gn_private.is_developer(auth.uid());
$$;
create function public.gn_dev_log(p_action text, p_detail jsonb default '{}') returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me();
begin
  if not gn_private.is_developer(u) then perform gn_private.fail('not_allowed', 'Only developers can do that.'); end if;
  perform gn_private.hit(u, 'dev_log', 300, interval '10 minutes');
  insert into gn_private.dev_log (user_id, action, detail) values (u, left(p_action, 60), coalesce(p_detail, '{}'));
end $$;

/* i island, u user (null for a guest), n name, l look, k rank, m moderator, d developer, q muted,
   o main island, s who may see them online, f friends, e expiry in unix seconds. */
create function public.gn_ticket(p_island uuid) returns text language plpgsql volatile security definer set search_path = '' as $$
declare u uuid := auth.uid(); k int; p public.gn_profiles; body text; secret text;
begin
  if u is not null and exists (select 1 from public.gn_profiles where id = u) then
    u := gn_private.me();
    perform gn_private.hit(u, 'ticket', 200, interval '10 minutes');
    select * into p from public.gn_profiles where id = u;
  else u := null; end if;
  k := gn_private.rank(p_island, u);
  if k < 1 then perform gn_private.fail('no_access', 'This island is private.'); end if;
  body := jsonb_build_object('i', p_island, 'u', u, 'n', p.name, 'l', coalesce(p.look, '{}'::jsonb), 'k', k,
    'm', gn_private.is_moderator(u), 'd', gn_private.is_developer(u), 'o', (select i.kind = 'main' from public.gn_islands i where i.id = p_island),
    'q', exists (select 1 from public.gn_sanctions s where s.user_id = u and s.kind = 'mute' and s.until > now()),
    's', coalesce(p.seen_by, 'everyone'),
    'f', coalesce((select jsonb_agg(case when f.a = u then f.b else f.a end) from public.gn_friends f where u in (f.a, f.b) and f.accepted_at is not null), '[]'::jsonb),
    'e', floor(extract(epoch from now()))::bigint + 180)::text;
  select value into secret from gn_private.settings where key = 'ticket_secret';
  return replace(encode(convert_to(body, 'utf8'), 'base64'), E'\n', '') || '.' || encode(extensions.hmac(convert_to(body, 'utf8'), convert_to(secret, 'utf8'), 'sha256'), 'hex');
end $$;

-- ---- Creation library ------------------------------------------------------------------------

create table public.gn_creation_likes (
  creation_id uuid not null references public.gn_creations (id) on delete cascade,
  user_id uuid not null references public.gn_profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (creation_id, user_id)
);
alter table public.gn_creation_likes enable row level security;
revoke all on public.gn_creation_likes from anon, authenticated;
grant select on public.gn_creation_likes to authenticated;
create policy gn_creation_likes_read on public.gn_creation_likes for select to authenticated using (user_id = (select auth.uid()));

/* One like per player, never for your own work, so a count cannot be pushed up by one person. */
create function public.gn_like_creation(p_id uuid, p_like boolean) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me(); c public.gn_creations;
begin
  perform gn_private.hit(u, 'like', 120, interval '10 minutes');
  select * into c from public.gn_creations where id = p_id and shared;
  if not found or gn_private.apart(u, c.owner) then perform gn_private.fail('not_found', 'That creation is no longer shared.'); end if;
  if c.owner = u then perform gn_private.fail('not_allowed', 'You cannot like your own creation.'); end if;
  if p_like then insert into public.gn_creation_likes (creation_id, user_id) values (p_id, u) on conflict do nothing;
  else delete from public.gn_creation_likes where creation_id = p_id and user_id = u; end if;
end $$;

/* p_scope: 'shared' everyone's, 'mine' your own, 'liked' the ones you like. */
create function public.gn_library(p_scope text default 'shared', p_search text default '', p_sort text default 'new') returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := gn_private.me(); q text := lower(btrim(coalesce(p_search, '')));
begin
  return coalesce((select jsonb_agg(x) from (
    select c.id, c.name, c.objects, c.shared, c.updated_at, c.owner, p.name as owner_name,
      jsonb_path_exists(c.data, '$[*].props.script') as scripted,
      (select count(*) from public.gn_creation_likes l where l.creation_id = c.id) as likes,
      exists (select 1 from public.gn_creation_likes l where l.creation_id = c.id and l.user_id = u) as liked
    from public.gn_creations c join public.gn_profiles p on p.id = c.owner
    where case p_scope when 'mine' then c.owner = u
        when 'liked' then c.shared and exists (select 1 from public.gn_creation_likes l where l.creation_id = c.id and l.user_id = u)
        else c.shared end
      and (c.owner = u or not gn_private.apart(u, c.owner))
      and (q = '' or strpos(lower(c.name), q) > 0 or strpos(p.name_key, q) > 0)
    order by case when p_sort = 'liked' then (select count(*) from public.gn_creation_likes l where l.creation_id = c.id) end desc nulls last, c.updated_at desc
    limit 60) x), '[]'::jsonb);
end $$;

revoke execute on function gn_private.is_developer(uuid) from public;
do $$
declare f text;
begin
  foreach f in array array['gn_dev_log(text, jsonb)', 'gn_like_creation(uuid, boolean)', 'gn_library(text, text, text)', 'gn_am_developer()'] loop
    execute format('revoke execute on function public.%s from public, anon', f); execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
revoke execute on function public.gn_ticket(uuid) from public;
grant execute on function public.gn_ticket(uuid) to anon, authenticated;
