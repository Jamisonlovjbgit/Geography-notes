-- Geography Notes, part 3: people. Friends, blocking, private messages, invitations, reports,
-- shared creations and the notices that tell a player about any of it.

create table public.gn_messages (
  id bigint generated always as identity primary key,
  sender uuid not null references public.gn_profiles (id) on delete cascade,
  recipient uuid not null references public.gn_profiles (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 600),
  created_at timestamptz not null default now(),
  read_at timestamptz,
  constraint gn_messages_not_self check (sender <> recipient)
);
create index gn_messages_unread on public.gn_messages (recipient) where read_at is null;
create index gn_messages_pair on public.gn_messages (least(sender, recipient), greatest(sender, recipient), id desc);

create table public.gn_invites (
  id uuid primary key default gen_random_uuid(),
  island_id uuid not null references public.gn_islands (id) on delete cascade,
  sender uuid not null references public.gn_profiles (id) on delete cascade,
  recipient uuid not null references public.gn_profiles (id) on delete cascade,
  role text check (role in ('visitor', 'editor', 'builder', 'coowner')),
  state text not null default 'open' check (state in ('open', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days'
);
create index gn_invites_recipient on public.gn_invites (recipient, state);

create table public.gn_notices (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.gn_profiles (id) on delete cascade,
  kind text not null check (kind in ('friend_request', 'friend_accepted', 'invite', 'role', 'moderation')),
  actor uuid references public.gn_profiles (id) on delete cascade,
  island_id uuid references public.gn_islands (id) on delete cascade,
  data jsonb not null default '{}',
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index gn_notices_user on public.gn_notices (user_id, id desc);

create table public.gn_reports (
  id bigint generated always as identity primary key,
  reporter uuid references public.gn_profiles (id) on delete set null,
  subject uuid not null references public.gn_profiles (id) on delete cascade,
  island_id uuid references public.gn_islands (id) on delete set null,
  reason text not null check (reason in ('harassment', 'hate', 'sexual', 'spam', 'griefing', 'other')),
  details text not null default '' check (char_length(details) <= 1000),
  -- the last few lines of chat the reporter could see
  context jsonb not null default '[]' check (jsonb_typeof(context) = 'array' and char_length(context::text) <= 12000),
  state text not null default 'open' check (state in ('open', 'closed')),
  outcome text,
  handled_by uuid references public.gn_profiles (id) on delete set null,
  handled_at timestamptz,
  created_at timestamptz not null default now()
);
create index gn_reports_open on public.gn_reports (created_at) where state = 'open';

-- A saved arrangement of objects, to place again or share.
create table public.gn_creations (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references public.gn_profiles (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 40),
  shared boolean not null default false,
  objects int not null check (objects between 1 and 300),
  data jsonb not null check (jsonb_typeof(data) = 'array' and char_length(data::text) <= 300000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index gn_creations_owner on public.gn_creations (owner);
create index gn_creations_shared on public.gn_creations (updated_at desc) where shared;

create function gn_private.notify(p_user uuid, p_kind text, p_actor uuid, p_island uuid, p_data jsonb default '{}') returns void language sql security definer set search_path = '' as $$
  insert into public.gn_notices (user_id, kind, actor, island_id, data) values (p_user, p_kind, p_actor, p_island, p_data);
$$;

/* Either side has blocked the other. Callers answer the same way as for a missing player, so blocks are not revealed. */
create function gn_private.apart(p_x uuid, p_y uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select gn_private.blocked(p_x, p_y) or gn_private.blocked(p_y, p_x);
$$;

-- ---- Friends and blocking -------------------------------------------------------------------

create function public.gn_ask_friend(p_user uuid) returns text language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me(); f public.gn_friends; wants text;
begin
  select requests_from into wants from public.gn_profiles where id = p_user;
  if wants is null or p_user = u or gn_private.apart(u, p_user) then perform gn_private.fail('not_found', 'That player cannot be added.'); end if;
  perform pg_advisory_xact_lock(hashtextextended('gn_friends:' || least(u, p_user)::text || greatest(u, p_user)::text, 0));
  select * into f from public.gn_friends where a = least(u, p_user) and b = greatest(u, p_user);
  if found then
    if f.accepted_at is not null then return 'friends'; end if;
    if f.asked_by = u then return 'asked'; end if;
    -- They asked first, so asking back is a yes.
    update public.gn_friends set accepted_at = now() where a = f.a and b = f.b;
    perform gn_private.notify(p_user, 'friend_accepted', u, null);
    return 'friends';
  end if;
  if wants = 'nobody' then perform gn_private.fail('not_taking', 'That player is not taking friend requests.'); end if;
  perform gn_private.hit(u, 'ask_friend', 30, interval '1 hour');
  if (select count(*) from public.gn_friends where u in (a, b)) >= 500 then perform gn_private.fail('friend_limit', 'Your friends list is full.'); end if;
  insert into public.gn_friends (a, b, asked_by) values (least(u, p_user), greatest(u, p_user), u);
  perform gn_private.notify(p_user, 'friend_request', u, null);
  return 'asked';
end $$;

create function public.gn_answer_friend(p_user uuid, p_accept boolean) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me();
begin
  if p_accept then
    update public.gn_friends set accepted_at = now() where a = least(u, p_user) and b = greatest(u, p_user) and asked_by = p_user and accepted_at is null;
    if not found then perform gn_private.fail('not_found', 'That request is no longer there.'); end if;
    perform gn_private.notify(p_user, 'friend_accepted', u, null);
  else delete from public.gn_friends where a = least(u, p_user) and b = greatest(u, p_user) and accepted_at is null; end if;
  update public.gn_notices set read_at = now() where user_id = u and kind = 'friend_request' and actor = p_user and read_at is null;
end $$;

create function public.gn_unfriend(p_user uuid) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me();
begin delete from public.gn_friends where a = least(u, p_user) and b = greatest(u, p_user); end $$;

create function public.gn_block(p_user uuid, p_block boolean) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me();
begin
  if not p_block then delete from public.gn_blocks where user_id = u and blocked = p_user; return; end if;
  if p_user = u or not exists (select 1 from public.gn_profiles where id = p_user) then perform gn_private.fail('not_found', 'That player cannot be blocked.'); end if;
  insert into public.gn_blocks (user_id, blocked) values (u, p_user) on conflict do nothing;
  delete from public.gn_friends where a = least(u, p_user) and b = greatest(u, p_user);
  delete from public.gn_invites where state = 'open' and ((sender = p_user and recipient = u) or (sender = u and recipient = p_user));
  delete from public.gn_members where role <> 'banned' and ((user_id = p_user and island_id in (select id from public.gn_islands where owner = u)));
end $$;

/* Friends, open requests and blocked players, with the names needed to show them. */
create function public.gn_my_people() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := gn_private.me();
begin
  return jsonb_build_object(
    'friends', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'look', p.look, 'photo', p.photo,
        'state', case when f.accepted_at is not null then 'friends' when f.asked_by = u then 'asked' else 'asking' end) order by p.name_key)
      from public.gn_friends f join public.gn_profiles p on p.id = case when f.a = u then f.b else f.a end where u in (f.a, f.b)), '[]'::jsonb),
    'blocked', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) order by p.name_key) from public.gn_blocks b join public.gn_profiles p on p.id = b.blocked where b.user_id = u), '[]'::jsonb));
end $$;

create function public.gn_find_players(p_query text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := gn_private.me(); q text := lower(btrim(coalesce(p_query, '')));
begin
  if char_length(q) < 2 then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(x) from (select p.id, p.name, p.look, p.photo from public.gn_profiles p
    where strpos(p.name_key, q) > 0 and p.id <> u and not gn_private.apart(u, p.id) order by strpos(p.name_key, q), p.name_key limit 12) x), '[]'::jsonb);
end $$;

/* What another player may know about somebody. */
create function public.gn_profile(p_user uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := gn_private.me(); p public.gn_profiles; f public.gn_friends;
begin
  select * into p from public.gn_profiles where id = p_user;
  if not found then perform gn_private.fail('not_found', 'That player no longer exists.'); end if;
  if gn_private.blocked(p_user, u) then return jsonb_build_object('id', p.id, 'name', p.name, 'look', p.look, 'created_at', p.created_at, 'state', 'none', 'islands', '[]'::jsonb, 'creations', '[]'::jsonb); end if;
  select * into f from public.gn_friends where a = least(u, p_user) and b = greatest(u, p_user);
  return jsonb_build_object('id', p.id, 'name', p.name, 'look', p.look, 'photo', p.photo, 'bio', p.bio, 'created_at', p.created_at,
    'state', case when f.a is null then 'none' when f.accepted_at is not null then 'friends' when f.asked_by = u then 'asked' else 'asking' end,
    'blocked', gn_private.blocked(u, p_user), 'can_message', p.messages_from = 'everyone' or (p.messages_from = 'friends' and f.accepted_at is not null), 'can_ask', p.requests_from = 'everyone',
    'islands', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'biome', i.config ->> 'biome') order by i.updated_at desc) from public.gn_islands i
      where i.owner = p_user and i.removed_at is null and i.kind = 'private' and gn_private.rank(i.id, u) > 0), '[]'::jsonb),
    'creations', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'objects', c.objects) order by c.updated_at desc) from public.gn_creations c where c.owner = p_user and c.shared), '[]'::jsonb));
end $$;

-- ---- Messages -------------------------------------------------------------------------------

create function public.gn_send_message(p_to uuid, p_body text) returns bigint language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me(); allow text; r bigint; body text := btrim(regexp_replace(coalesce(p_body, ''), '[[:cntrl:]]+', ' ', 'g'));
begin
  if exists (select 1 from public.gn_sanctions where user_id = u and kind = 'mute' and until > now()) then perform gn_private.fail('muted', 'You cannot send messages at the moment.'); end if;
  select messages_from into allow from public.gn_profiles where id = p_to;
  if allow is null or p_to = u or gn_private.apart(u, p_to) or allow = 'nobody' or (allow = 'friends' and not gn_private.are_friends(u, p_to)) then perform gn_private.fail('not_allowed', 'That player is not taking messages from you.'); end if;
  if char_length(body) not between 1 and 600 then perform gn_private.fail('invalid', 'Messages are 1 to 600 characters.'); end if;
  perform gn_private.hit(u, 'message', 40, interval '1 minute');
  insert into public.gn_messages (sender, recipient, body) values (u, p_to, body) returning id into r;
  return r;
end $$;

create function public.gn_read_messages(p_from uuid) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me();
begin update public.gn_messages set read_at = now() where recipient = u and sender = p_from and read_at is null; end $$;

create function public.gn_conversations() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := gn_private.me();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'look', p.look, 'photo', p.photo, 'last', l.body, 'mine', l.sender = u, 'at', l.created_at,
      'unread', (select count(*) from public.gn_messages n where n.recipient = u and n.sender = p.id and n.read_at is null)) order by l.id desc)
    from (select distinct on (least(m.sender, m.recipient), greatest(m.sender, m.recipient)) m.* from public.gn_messages m where u in (m.sender, m.recipient)
      order by least(m.sender, m.recipient), greatest(m.sender, m.recipient), m.id desc) l
    join public.gn_profiles p on p.id = case when l.sender = u then l.recipient else l.sender end where not gn_private.blocked(u, p.id)), '[]'::jsonb);
end $$;

-- ---- Invitations ----------------------------------------------------------------------------

/* Without a role this only says "come and see", which works when the friend may visit anyway. */
create function public.gn_invite(p_island uuid, p_user uuid, p_role text default null) returns uuid language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me(); mine int := gn_private.rank(p_island, u); i public.gn_islands; r uuid; want text := p_role;
begin
  select * into i from public.gn_islands where id = p_island;
  if mine < 1 or i.id is null then perform gn_private.fail('no_access', 'You cannot invite people there.'); end if;
  if p_user = u or gn_private.apart(u, p_user) or not exists (select 1 from public.gn_profiles where id = p_user) then perform gn_private.fail('not_found', 'That player cannot be invited.'); end if;
  if want is null and i.kind = 'private' and gn_private.rank(p_island, p_user) = 0 then want := 'visitor'; end if;
  if want is not null and (mine < 4 or i.kind = 'main') then perform gn_private.fail('not_allowed', 'Only the owner and co-owners can let new people in.'); end if;
  if want = 'coowner' and mine < 5 then perform gn_private.fail('not_allowed', 'Only the owner can appoint co-owners.'); end if;
  if want is not null and exists (select 1 from public.gn_members where island_id = p_island and user_id = p_user and role = 'banned') then perform gn_private.fail('not_allowed', 'That player is banned from this island.'); end if;
  perform gn_private.hit(u, 'invite', 40, interval '1 hour');
  delete from public.gn_invites where island_id = p_island and recipient = p_user and state = 'open' and sender = u;
  begin
    insert into public.gn_invites (island_id, sender, recipient, role) values (p_island, u, p_user, want) returning id into r;
  exception when check_violation then perform gn_private.fail('invalid', 'There is no such role.'); end;
  perform gn_private.notify(p_user, 'invite', u, p_island, jsonb_build_object('invite', r, 'role', want, 'island', i.name));
  return r;
end $$;

create function public.gn_answer_invite(p_id uuid, p_accept boolean) returns uuid language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me(); v public.gn_invites;
begin
  select * into v from public.gn_invites where id = p_id and recipient = u and state = 'open' and expires_at > now() for update;
  if not found then perform gn_private.fail('not_found', 'That invitation has expired.'); end if;
  update public.gn_invites set state = case when p_accept then 'accepted' else 'declined' end where id = p_id;
  update public.gn_notices set read_at = now() where user_id = u and kind = 'invite' and data ->> 'invite' = p_id::text and read_at is null;
  if p_accept and v.role is not null then
    -- The sender must still be allowed to give this role away.
    if gn_private.rank(v.island_id, v.sender) < (case when v.role = 'coowner' then 5 else 4 end) then perform gn_private.fail('not_found', 'That invitation is no longer valid.'); end if;
    if exists (select 1 from public.gn_members where island_id = v.island_id and user_id = u and role = 'banned') then perform gn_private.fail('not_allowed', 'You cannot visit this island.'); end if;
    -- An invitation can raise somebody's role but never lowers it.
    insert into public.gn_members as m (island_id, user_id, role, granted_by) values (v.island_id, u, v.role, v.sender)
      on conflict (island_id, user_id) do update set role = excluded.role, granted_by = excluded.granted_by
      where array_position(array['visitor', 'editor', 'builder', 'coowner'], m.role) < array_position(array['visitor', 'editor', 'builder', 'coowner'], excluded.role);
  end if;
  return v.island_id;
end $$;

/* Tell people when somebody else changes their role. */
create function gn_private.on_member_change() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.role <> 'banned' and new.granted_by is distinct from new.user_id and (tg_op = 'INSERT' or old.role <> new.role)
      and not exists (select 1 from public.gn_invites where island_id = new.island_id and recipient = new.user_id and state = 'accepted' and role = new.role) then
    perform gn_private.notify(new.user_id, 'role', new.granted_by, new.island_id, jsonb_build_object('role', new.role, 'island', (select name from public.gn_islands where id = new.island_id)));
  end if;
  return new;
end $$;
create trigger gn_members_notice after insert or update on public.gn_members for each row execute function gn_private.on_member_change();

create function public.gn_my_notices() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := gn_private.me();
begin
  return coalesce((select jsonb_agg(x) from (select n.id, n.kind, n.actor, p.name as actor_name, n.island_id, n.data, n.created_at, n.read_at is not null as read
    from public.gn_notices n left join public.gn_profiles p on p.id = n.actor
    where n.user_id = u and (n.actor is null or not gn_private.blocked(u, n.actor)) order by n.id desc limit 40) x), '[]'::jsonb);
end $$;
create function public.gn_read_notices() returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me();
begin
  update public.gn_notices set read_at = now() where user_id = u and read_at is null;
  delete from public.gn_notices where user_id = u and created_at < now() - interval '60 days';
end $$;

-- ---- Reports and moderation -----------------------------------------------------------------

create function public.gn_report(p_user uuid, p_island uuid, p_reason text, p_details text, p_context jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me();
begin
  if p_user = u then perform gn_private.fail('invalid', 'You cannot report yourself.'); end if;
  perform gn_private.hit(u, 'report', 10, interval '1 hour');
  insert into public.gn_reports (reporter, subject, island_id, reason, details, context) values (u, p_user, (select id from public.gn_islands where id = p_island), p_reason, coalesce(btrim(p_details), ''), coalesce(p_context, '[]'::jsonb));
exception when check_violation or foreign_key_violation then perform gn_private.fail('invalid', 'The report could not be sent. Shorten the description and try again.');
end $$;

create function public.gn_open_reports() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not gn_private.is_moderator(auth.uid()) then perform gn_private.fail('not_allowed', 'Only moderators can read reports.'); end if;
  return coalesce((select jsonb_agg(x) from (select r.id, r.reason, r.details, r.context, r.created_at, r.subject, s.name as subject_name, r.reporter, q.name as reporter_name, r.island_id, i.name as island_name,
      (select count(*) from public.gn_reports h where h.subject = r.subject) as total,
      (select count(*) from public.gn_sanctions h where h.user_id = r.subject) as sanctions
    from public.gn_reports r join public.gn_profiles s on s.id = r.subject left join public.gn_profiles q on q.id = r.reporter left join public.gn_islands i on i.id = r.island_id
    where r.state = 'open' order by r.created_at limit 100) x), '[]'::jsonb);
end $$;

/* Close a report, optionally silencing or suspending the player for a number of hours. */
create function public.gn_moderate(p_report bigint, p_action text, p_hours int, p_note text) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me(); r public.gn_reports; note text := coalesce(btrim(p_note), '');
begin
  if not gn_private.is_moderator(u) then perform gn_private.fail('not_allowed', 'Only moderators can do that.'); end if;
  select * into r from public.gn_reports where id = p_report and state = 'open' for update;
  if not found then perform gn_private.fail('not_found', 'That report has already been handled.'); end if;
  if p_action not in ('dismiss', 'mute', 'ban') or (p_action <> 'dismiss' and (p_hours is null or p_hours not between 1 and 87600)) or char_length(note) > 300 then perform gn_private.fail('invalid', 'Choose an action and how long it lasts.'); end if;
  if p_action <> 'dismiss' then
    if gn_private.is_moderator(r.subject) then perform gn_private.fail('not_allowed', 'Moderators cannot be sanctioned here.'); end if;
    insert into public.gn_sanctions (user_id, kind, until, reason, by_user) values (r.subject, p_action, now() + make_interval(hours => p_hours), note, u);
    perform gn_private.notify(r.subject, 'moderation', null, null, jsonb_build_object('action', p_action, 'hours', p_hours, 'note', note));
  end if;
  update public.gn_reports set state = 'closed', outcome = p_action, handled_by = u, handled_at = now() where id = p_report;
end $$;

-- ---- Creations ------------------------------------------------------------------------------

create function public.gn_save_creation(p_id uuid, p_name text, p_data jsonb, p_shared boolean) returns uuid language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me(); r uuid;
begin
  perform gn_private.hit(u, 'creation', 60, interval '1 hour');
  if (select count(*) from public.gn_creations where owner = u and id is distinct from p_id) >= 80 then perform gn_private.fail('creation_limit', 'You can keep 80 creations. Delete one to make room.'); end if;
  begin
    insert into public.gn_creations as c (id, owner, name, data, objects, shared) values (coalesce(p_id, gen_random_uuid()), u, btrim(p_name), p_data, jsonb_array_length(p_data), coalesce(p_shared, false))
    on conflict (id) do update set name = excluded.name, data = excluded.data, objects = excluded.objects, shared = excluded.shared, updated_at = now() where c.owner = u returning id into r;
  exception when check_violation or not_null_violation then perform gn_private.fail('invalid', 'A creation has a name and between 1 and 300 objects.'); end;
  if r is null then perform gn_private.fail('not_allowed', 'That creation belongs to somebody else.'); end if;
  return r;
end $$;
create function public.gn_delete_creation(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me();
begin delete from public.gn_creations where id = p_id and owner = u; end $$;

-- ---- Reading --------------------------------------------------------------------------------

alter table public.gn_messages enable row level security;
alter table public.gn_invites enable row level security;
alter table public.gn_notices enable row level security;
alter table public.gn_reports enable row level security;
alter table public.gn_creations enable row level security;
revoke all on public.gn_messages, public.gn_invites, public.gn_notices, public.gn_reports, public.gn_creations from anon, authenticated;
grant select on public.gn_messages, public.gn_invites, public.gn_notices, public.gn_creations to authenticated;

create policy gn_messages_read on public.gn_messages for select to authenticated using ((select auth.uid()) in (sender, recipient));
create policy gn_invites_read on public.gn_invites for select to authenticated using ((select auth.uid()) in (sender, recipient));
create policy gn_notices_read on public.gn_notices for select to authenticated using (user_id = (select auth.uid()));
create policy gn_creations_read on public.gn_creations for select to authenticated using (owner = (select auth.uid()) or (shared and not gn_private.apart(owner, (select auth.uid()))));
-- gn_reports has no policy: only moderators read it, through gn_open_reports.

revoke execute on all functions in schema gn_private from public;
grant execute on function gn_private.apart(uuid, uuid) to authenticated;
do $$
declare f text;
begin
  foreach f in array array['gn_ask_friend(uuid)', 'gn_answer_friend(uuid, boolean)', 'gn_unfriend(uuid)', 'gn_block(uuid, boolean)', 'gn_my_people()', 'gn_find_players(text)', 'gn_profile(uuid)',
    'gn_send_message(uuid, text)', 'gn_read_messages(uuid)', 'gn_conversations()', 'gn_invite(uuid, uuid, text)', 'gn_answer_invite(uuid, boolean)', 'gn_my_notices()', 'gn_read_notices()',
    'gn_report(uuid, uuid, text, text, jsonb)', 'gn_open_reports()', 'gn_moderate(bigint, text, int, text)', 'gn_save_creation(uuid, text, jsonb, boolean)', 'gn_delete_creation(uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon', f); execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
