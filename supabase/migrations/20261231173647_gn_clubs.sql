-- Geography Notes, part 6: clubs. Places to talk that are not tied to one island: text, news and voice
-- channels, roles, invite links, replies, reactions, mentions and pins. Additive only.
--
-- No client may read or write these tables. Everything goes through the functions below, which check
-- membership and role each time. Ranks: 0 outside, 1 member, 2 moderator, 3 admin, 4 owner.

create table public.gn_clubs (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 40 and name = btrim(name) and name !~ '[[:cntrl:]\u200e\u200f\u202a-\u202e\u2066-\u2069]'),
  about text not null default '' check (char_length(about) <= 200),
  colour text not null default '#2c6a66' check (colour ~ '^#[0-9a-f]{6}$'),
  -- open clubs can be found and joined by anyone; the rest need an invite link
  open boolean not null default false,
  maker uuid references public.gn_profiles (id) on delete set null,
  create_key uuid not null,
  created_at timestamptz not null default now(),
  constraint gn_clubs_once unique (maker, create_key)
);
create index gn_clubs_open on public.gn_clubs (created_at desc) where open;

create table public.gn_club_members (
  club_id uuid not null references public.gn_clubs (id) on delete cascade,
  user_id uuid not null references public.gn_profiles (id) on delete cascade,
  role text not null default 'member' check (role in ('member', 'moderator', 'admin', 'owner')),
  joined_at timestamptz not null default now(),
  primary key (club_id, user_id)
);
create index gn_club_members_user on public.gn_club_members (user_id);
create unique index gn_club_one_owner on public.gn_club_members (club_id) where role = 'owner';

create table public.gn_club_bans (
  club_id uuid not null references public.gn_clubs (id) on delete cascade,
  user_id uuid not null references public.gn_profiles (id) on delete cascade,
  by_user uuid references public.gn_profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (club_id, user_id)
);
create index gn_club_bans_user on public.gn_club_bans (user_id);
create index gn_club_bans_by on public.gn_club_bans (by_user);

create table public.gn_club_channels (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.gn_clubs (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 32 and name = btrim(name) and name !~ '[[:cntrl:]\u200e\u200f\u202a-\u202e\u2066-\u2069]'),
  kind text not null check (kind in ('text', 'news', 'voice')),
  topic text not null default '' check (char_length(topic) <= 200),
  position int not null default 0,
  created_at timestamptz not null default now()
);
create unique index gn_club_channels_name on public.gn_club_channels (club_id, lower(name));

create table public.gn_club_messages (
  id bigint generated always as identity primary key,
  channel_id uuid not null references public.gn_club_channels (id) on delete cascade,
  author uuid references public.gn_profiles (id) on delete set null,
  send_key uuid not null,
  body text not null check (char_length(body) between 1 and 2000),
  reply_to bigint references public.gn_club_messages (id) on delete set null,
  mentions uuid[] not null default '{}',
  everyone boolean not null default false,
  pinned_at timestamptz,
  edited_at timestamptz,
  created_at timestamptz not null default now(),
  constraint gn_club_messages_once unique (author, send_key)
);
create index gn_club_messages_channel on public.gn_club_messages (channel_id, id desc);
create index gn_club_messages_reply on public.gn_club_messages (reply_to) where reply_to is not null;
create index gn_club_messages_pins on public.gn_club_messages (channel_id, pinned_at desc) where pinned_at is not null;

create table public.gn_club_reactions (
  message_id bigint not null references public.gn_club_messages (id) on delete cascade,
  user_id uuid not null references public.gn_profiles (id) on delete cascade,
  emoji text not null check (char_length(emoji) between 1 and 8 and emoji !~ '[[:ascii:]]' and emoji !~ '[[:alpha:]]'),
  created_at timestamptz not null default now(),
  primary key (message_id, user_id, emoji)
);
create index gn_club_reactions_user on public.gn_club_reactions (user_id);

create table public.gn_club_reads (
  user_id uuid not null references public.gn_profiles (id) on delete cascade,
  channel_id uuid not null references public.gn_club_channels (id) on delete cascade,
  last_id bigint not null default 0,
  primary key (user_id, channel_id)
);
create index gn_club_reads_channel on public.gn_club_reads (channel_id);

create table public.gn_club_invites (
  code text primary key check (code ~ '^[a-z2-9]{10}$'),
  club_id uuid not null references public.gn_clubs (id) on delete cascade,
  maker uuid not null references public.gn_profiles (id) on delete cascade,
  uses int not null default 0,
  max_uses int check (max_uses between 1 and 1000),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index gn_club_invites_club on public.gn_club_invites (club_id);
create index gn_club_invites_maker on public.gn_club_invites (maker);

-- ---- Helpers --------------------------------------------------------------------------------

create function gn_private.club_rank(p_club uuid, p_user uuid) returns int language sql stable security definer set search_path = '' as $$
  select coalesce((select array_position(array['member', 'moderator', 'admin', 'owner'], m.role) from public.gn_club_members m where m.club_id = p_club and m.user_id = p_user), 0);
$$;
/* The caller, once we know their rank in the club is high enough. An outsider is not told whether the club exists. */
create function gn_private.club_me(p_club uuid, p_min int) returns uuid language plpgsql stable security definer set search_path = '' as $$
declare u uuid := gn_private.me(); k int := gn_private.club_rank(p_club, u);
begin
  if k = 0 then perform gn_private.fail('no_access', 'You are not in this club.'); end if;
  if k < p_min then perform gn_private.fail('not_allowed', 'Your role in this club does not allow that.'); end if;
  return u;
end $$;
create function gn_private.club_channel(p_channel uuid, p_min int) returns public.gn_club_channels language plpgsql stable security definer set search_path = '' as $$
declare c public.gn_club_channels;
begin
  select * into c from public.gn_club_channels where id = p_channel;
  perform gn_private.club_me(c.club_id, p_min);
  return c;
end $$;
create function gn_private.not_muted(p_user uuid) returns void language plpgsql stable security definer set search_path = '' as $$
begin if exists (select 1 from public.gn_sanctions where user_id = p_user and kind = 'mute' and until > now()) then perform gn_private.fail('muted', 'You cannot send messages at the moment.'); end if; end $$;
/* Keeps line breaks; drops other control characters and invisible direction changes. */
create function gn_private.clean_lines(p text) returns text language sql immutable set search_path = '' as $$
  select btrim(regexp_replace(regexp_replace(regexp_replace(replace(coalesce(p, ''), E'\t', '  '), '[\u0001-\u0009\u000b-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]+', '', 'g'), ' +\n', E'\n', 'g'), '\n{3,}', E'\n\n', 'g'), E' \n');
$$;
/* People named in a message, as <@id>. Only current members count. */
create function gn_private.club_mentions(p_club uuid, p_body text) returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(m.user_id), '{}') from public.gn_club_members m
  where m.club_id = p_club and m.user_id in (select gn_private.as_uuid(x[1]) from regexp_matches(p_body, '<@([0-9a-f-]{36})>', 'g') x limit 30);
$$;
/* One message as the reader may see it. Text from somebody they blocked is left out. */
create function gn_private.club_line(m public.gn_club_messages, p_user uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', m.id, 'channel', m.channel_id, 'author', m.author, 'name', p.name, 'look', p.look, 'key', case when m.author = p_user then m.send_key end,
    'at', m.created_at, 'edited', m.edited_at is not null, 'pinned', m.pinned_at is not null, 'hidden', h.x,
    'body', case when h.x then '' else m.body end, 'everyone', m.everyone, 'me', m.everyone or p_user = any (m.mentions),
    'mentions', coalesce((select jsonb_object_agg(q.id, q.name) from public.gn_profiles q where q.id = any (m.mentions)), '{}'::jsonb),
    'reply', (select jsonb_build_object('id', r.id, 'name', rp.name, 'body', case when gn_private.blocked(p_user, r.author) then '' else left(r.body, 120) end) from public.gn_club_messages r left join public.gn_profiles rp on rp.id = r.author where r.id = m.reply_to),
    'reactions', coalesce((select jsonb_agg(jsonb_build_object('emoji', g.emoji, 'n', g.n, 'mine', g.mine) order by g.first) from (select e.emoji, count(*) as n, bool_or(e.user_id = p_user) as mine, min(e.created_at) as first from public.gn_club_reactions e where e.message_id = m.id group by e.emoji) g), '[]'::jsonb))
  from (select coalesce(gn_private.blocked(p_user, m.author), false) as x) h left join public.gn_profiles p on p.id = m.author;
$$;
/* What a new member has not read yet starts empty, instead of being the whole history. */
create function gn_private.club_admit(p_club uuid, p_user uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  if gn_private.club_rank(p_club, p_user) > 0 then return; end if;
  if exists (select 1 from public.gn_club_bans where club_id = p_club and user_id = p_user) then perform gn_private.fail('banned', 'You cannot join this club.'); end if;
  perform pg_advisory_xact_lock(hashtextextended('gn_club:' || p_club::text, 0));
  if (select count(*) from public.gn_club_members where club_id = p_club) >= 500 then perform gn_private.fail('club_full', 'This club is full.'); end if;
  if (select count(*) from public.gn_club_members where user_id = p_user) >= 50 then perform gn_private.fail('club_limit', 'You can be in 50 clubs. Leave one to make room.'); end if;
  insert into public.gn_club_members (club_id, user_id) values (p_club, p_user) on conflict do nothing;
  insert into public.gn_club_reads (user_id, channel_id, last_id)
    select p_user, c.id, coalesce((select max(m.id) from public.gn_club_messages m where m.channel_id = c.id), 0) from public.gn_club_channels c where c.club_id = p_club
    on conflict (user_id, channel_id) do update set last_id = greatest(gn_club_reads.last_id, excluded.last_id);
end $$;

/* A club is never left without an owner: when the owner's account goes, the most senior member takes over. */
create function gn_private.on_club_owner_gone() returns trigger language plpgsql security definer set search_path = '' as $$
declare heir uuid;
begin
  if not exists (select 1 from public.gn_clubs where id = old.club_id) or exists (select 1 from public.gn_club_members where club_id = old.club_id and role = 'owner') then return null; end if;
  select user_id into heir from public.gn_club_members where club_id = old.club_id order by array_position(array['admin', 'moderator', 'member'], role), joined_at, user_id limit 1;
  if heir is null then delete from public.gn_clubs where id = old.club_id;
  else update public.gn_club_members set role = 'owner' where club_id = old.club_id and user_id = heir; end if;
  return null;
end $$;
create trigger gn_club_owner_gone after delete on public.gn_club_members for each row when (old.role = 'owner') execute function gn_private.on_club_owner_gone();

-- ---- Clubs ----------------------------------------------------------------------------------

/* Every club of the caller with its channels and what is waiting in each. */
create function public.gn_my_clubs() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := gn_private.me();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'about', c.about, 'colour', c.colour, 'open', c.open, 'rank', gn_private.club_rank(c.id, u),
      'members', (select count(*) from public.gn_club_members x where x.club_id = c.id),
      'channels', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'name', h.name, 'kind', h.kind, 'topic', h.topic, 'read', coalesce(r.last_id, 0), 'unread', w.n, 'pings', w.p) order by h.position, h.created_at, h.id)
        from public.gn_club_channels h left join public.gn_club_reads r on r.channel_id = h.id and r.user_id = u
        cross join lateral (select count(*) as n, count(*) filter (where z.everyone or u = any (z.mentions)) as p from (select g.everyone, g.mentions from public.gn_club_messages g where g.channel_id = h.id and g.id > coalesce(r.last_id, 0) and g.author is distinct from u and not coalesce(gn_private.blocked(u, g.author), false) order by g.id desc limit 100) z) w
        where h.club_id = c.id), '[]'::jsonb)) order by m.joined_at, c.id)
    from public.gn_club_members m join public.gn_clubs c on c.id = m.club_id where m.user_id = u), '[]'::jsonb);
end $$;

create function public.gn_create_club(p_key uuid, p_name text, p_about text default '', p_colour text default '#2c6a66', p_open boolean default false) returns uuid language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me(); r uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('gn_create_club:' || u::text, 0));
  select id into r from public.gn_clubs where maker = u and create_key = p_key; if found then return r; end if;
  perform gn_private.not_muted(u); perform gn_private.hit(u, 'create_club', 10, interval '1 day');
  if (select count(*) from public.gn_club_members where user_id = u and role = 'owner') >= 10 then perform gn_private.fail('club_limit', 'You can own 10 clubs. Delete one or hand it to somebody else.'); end if;
  if (select count(*) from public.gn_club_members where user_id = u) >= 50 then perform gn_private.fail('club_limit', 'You can be in 50 clubs. Leave one to make room.'); end if;
  begin insert into public.gn_clubs (name, about, colour, open, maker, create_key) values (btrim(p_name), btrim(coalesce(p_about, '')), lower(p_colour), coalesce(p_open, false), u, p_key) returning id into r;
  exception when check_violation or not_null_violation then perform gn_private.fail('invalid', 'A club needs a name of 2 to 40 characters.'); end;
  insert into public.gn_club_members (club_id, user_id, role) values (r, u, 'owner');
  insert into public.gn_club_channels (club_id, name, kind, topic, position) values (r, 'news', 'news', 'Announcements from the people who run the club', 0), (r, 'general', 'text', '', 1), (r, 'Lounge', 'voice', '', 2);
  return r;
end $$;

create function public.gn_update_club(p_club uuid, p_patch jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.club_me(p_club, 3);
begin
  perform gn_private.hit(u, 'update_club', 60, interval '10 minutes');
  update public.gn_clubs set name = coalesce(btrim(p_patch ->> 'name'), name), about = coalesce(btrim(p_patch ->> 'about'), about), colour = coalesce(lower(p_patch ->> 'colour'), colour), open = coalesce((p_patch ->> 'open')::boolean, open) where id = p_club;
exception when check_violation or invalid_text_representation then perform gn_private.fail('invalid', 'A club has a name of 2 to 40 characters and at most 200 about it.');
end $$;

/* The name has to be typed, so nobody deletes a club by a slip. */
create function public.gn_delete_club(p_club uuid, p_name text) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform gn_private.club_me(p_club, 4);
  delete from public.gn_clubs where id = p_club and name = btrim(p_name);
  if not found then perform gn_private.fail('invalid', 'That is not the name of the club.'); end if;
end $$;

/* Without p_channel this makes a new one. The kind of a channel never changes. */
create function public.gn_save_channel(p_club uuid, p_channel uuid, p_patch jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.club_me(p_club, 3); r uuid;
begin
  perform gn_private.hit(u, 'channel', 60, interval '10 minutes');
  if p_channel is null then
    perform pg_advisory_xact_lock(hashtextextended('gn_club:' || p_club::text, 0));
    if (select count(*) from public.gn_club_channels where club_id = p_club) >= 40 then perform gn_private.fail('channel_limit', 'A club can have 40 channels.'); end if;
    insert into public.gn_club_channels (club_id, name, kind, topic, position) values (p_club, btrim(p_patch ->> 'name'), coalesce(p_patch ->> 'kind', 'text'), btrim(coalesce(p_patch ->> 'topic', '')), (select coalesce(max(position), 0) + 1 from public.gn_club_channels where club_id = p_club)) returning id into r;
  else
    update public.gn_club_channels set name = coalesce(btrim(p_patch ->> 'name'), name), topic = coalesce(btrim(p_patch ->> 'topic'), topic) where id = p_channel and club_id = p_club returning id into r;
    if r is null then perform gn_private.fail('not_found', 'That channel is no longer there.'); end if;
  end if;
  return r;
exception
  when unique_violation then perform gn_private.fail('name_taken', 'There is already a channel with that name.'); return null;
  when check_violation or not_null_violation then perform gn_private.fail('invalid', 'A channel has a name of 1 to 32 characters.'); return null;
end $$;
create function public.gn_delete_channel(p_channel uuid) returns void language plpgsql security definer set search_path = '' as $$
declare c public.gn_club_channels := gn_private.club_channel(p_channel, 3);
begin
  perform pg_advisory_xact_lock(hashtextextended('gn_club:' || c.club_id::text, 0));
  if c.kind = 'text' and (select count(*) from public.gn_club_channels where club_id = c.club_id and kind = 'text') < 2 then perform gn_private.fail('last_channel', 'A club keeps at least one text channel.'); end if;
  delete from public.gn_club_channels where id = p_channel;
end $$;
create function public.gn_order_channels(p_club uuid, p_ids uuid[]) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.club_me(p_club, 3);
begin
  perform gn_private.hit(u, 'channel', 60, interval '10 minutes');
  update public.gn_club_channels set position = array_position(p_ids, id) where club_id = p_club and id = any (p_ids);
end $$;

-- ---- Joining and people ---------------------------------------------------------------------

create function public.gn_find_clubs(p_search text default '') returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := gn_private.me(); q text := lower(btrim(coalesce(p_search, '')));
begin
  return coalesce((select jsonb_agg(x) from (select c.id, c.name, c.about, c.colour, (select count(*) from public.gn_club_members m where m.club_id = c.id) as members, gn_private.club_rank(c.id, u) > 0 as joined
    from public.gn_clubs c where c.open and (q = '' or strpos(lower(c.name || ' ' || c.about), q) > 0) and not exists (select 1 from public.gn_club_bans b where b.club_id = c.id and b.user_id = u)
    order by members desc, c.created_at desc limit 40) x), '[]'::jsonb);
end $$;

/* What an invite link leads to, before deciding. */
create function public.gn_peek_club(p_code text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me(); r jsonb;
begin
  perform gn_private.hit(u, 'peek_club', 200, interval '10 minutes');
  select jsonb_build_object('id', c.id, 'name', c.name, 'about', c.about, 'colour', c.colour, 'members', (select count(*) from public.gn_club_members m where m.club_id = c.id), 'joined', gn_private.club_rank(c.id, u) > 0) into r
    from public.gn_club_invites i join public.gn_clubs c on c.id = i.club_id where i.code = lower(btrim(p_code)) and i.expires_at > now() and (i.max_uses is null or i.uses < i.max_uses);
  return r;
end $$;
create function public.gn_join_club(p_code text default null, p_club uuid default null) returns uuid language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me(); i public.gn_club_invites; r uuid;
begin
  perform gn_private.hit(u, 'join_club', 40, interval '1 hour');
  if p_code is not null then
    select * into i from public.gn_club_invites where code = lower(btrim(p_code)) for update;
    if gn_private.club_rank(i.club_id, u) > 0 then return i.club_id; end if;
    if i.code is null or i.expires_at <= now() or i.uses >= i.max_uses then perform gn_private.fail('not_found', 'That invite has run out. Ask for a new one.'); end if;
    r := i.club_id; perform gn_private.club_admit(r, u); update public.gn_club_invites set uses = uses + 1 where code = i.code;
  else
    select id into r from public.gn_clubs where id = p_club and open; if not found then perform gn_private.fail('not_found', 'That club is not open to everyone.'); end if;
    perform gn_private.club_admit(r, u);
  end if;
  return r;
end $$;
create function public.gn_leave_club(p_club uuid) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.club_me(p_club, 1);
begin
  if gn_private.club_rank(p_club, u) = 4 then perform gn_private.fail('owner', 'Hand the club to somebody else first, or delete it.'); end if;
  delete from public.gn_club_members where club_id = p_club and user_id = u;
  delete from public.gn_club_reads r using public.gn_club_channels c where r.user_id = u and r.channel_id = c.id and c.club_id = p_club;
end $$;

create function public.gn_club_people(p_club uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := gn_private.club_me(p_club, 1);
begin
  return jsonb_build_object(
    'members', (select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'look', p.look, 'rank', gn_private.club_rank(p_club, p.id)) order by p.name_key) from public.gn_club_members m join public.gn_profiles p on p.id = m.user_id where m.club_id = p_club),
    'banned', case when gn_private.club_rank(p_club, u) >= 2 then coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) order by p.name_key) from public.gn_club_bans b join public.gn_profiles p on p.id = b.user_id where b.club_id = p_club), '[]'::jsonb) else '[]'::jsonb end);
end $$;

/* Admins hand out roles below their own. Only the owner makes admins, and may give the club away. */
create function public.gn_club_role(p_club uuid, p_user uuid, p_role text) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.club_me(p_club, 3); mine int := gn_private.club_rank(p_club, u); theirs int := gn_private.club_rank(p_club, p_user); want int := array_position(array['member', 'moderator', 'admin', 'owner'], p_role);
begin
  if want is null then perform gn_private.fail('invalid', 'There is no such role.'); end if;
  if theirs = 0 then perform gn_private.fail('not_found', 'That player is not in this club.'); end if;
  if p_user = u or theirs >= mine or (want >= mine and not (mine = 4 and want = 4)) then perform gn_private.fail('not_allowed', 'You can only change people below your own role.'); end if;
  if want = 4 then update public.gn_club_members set role = 'admin' where club_id = p_club and user_id = u; end if;
  update public.gn_club_members set role = p_role where club_id = p_club and user_id = p_user;
end $$;
create function public.gn_club_remove(p_club uuid, p_user uuid, p_ban boolean default false) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.club_me(p_club, 2);
begin
  if p_user = u or gn_private.club_rank(p_club, p_user) >= gn_private.club_rank(p_club, u) then perform gn_private.fail('not_allowed', 'You can only remove people below your own role.'); end if;
  if p_ban then
    if not exists (select 1 from public.gn_profiles where id = p_user) then perform gn_private.fail('not_found', 'That player no longer exists.'); end if;
    insert into public.gn_club_bans (club_id, user_id, by_user) values (p_club, p_user, u) on conflict do nothing;
  end if;
  delete from public.gn_club_members where club_id = p_club and user_id = p_user;
end $$;
create function public.gn_club_unban(p_club uuid, p_user uuid) returns void language plpgsql security definer set search_path = '' as $$
begin perform gn_private.club_me(p_club, 2); delete from public.gn_club_bans where club_id = p_club and user_id = p_user; end $$;

create function public.gn_make_club_invite(p_club uuid, p_days int default 7, p_uses int default null) returns text language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.club_me(p_club, 1); letters constant text := 'abcdefghjkmnpqrstuvwxyz23456789'; bytes bytea := extensions.gen_random_bytes(10); r text := '';
begin
  if coalesce(p_days, 0) not between 1 and 30 or (p_uses is not null and p_uses not between 1 and 1000) then perform gn_private.fail('invalid', 'An invite lasts 1 to 30 days.'); end if;
  perform gn_private.hit(u, 'club_invite', 40, interval '1 hour'); delete from public.gn_club_invites where club_id = p_club and expires_at < now();
  if (select count(*) from public.gn_club_invites where club_id = p_club) >= 100 then perform gn_private.fail('invite_limit', 'This club has 100 open invites. Remove one first.'); end if;
  for i in 0..9 loop r := r || substr(letters, 1 + get_byte(bytes, i) % length(letters), 1); end loop;
  insert into public.gn_club_invites (code, club_id, maker, max_uses, expires_at) values (r, p_club, u, p_uses, now() + make_interval(days => p_days)); return r;
end $$;
/* Moderators see every open invite, others the ones they made. */
create function public.gn_club_invites(p_club uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := gn_private.club_me(p_club, 1);
begin
  return coalesce((select jsonb_agg(jsonb_build_object('code', i.code, 'maker', p.name, 'uses', i.uses, 'max', i.max_uses, 'expires', i.expires_at) order by i.created_at desc)
    from public.gn_club_invites i join public.gn_profiles p on p.id = i.maker where i.club_id = p_club and i.expires_at > now() and (i.maker = u or gn_private.club_rank(p_club, u) >= 2)), '[]'::jsonb);
end $$;
create function public.gn_drop_club_invite(p_club uuid, p_code text) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.club_me(p_club, 1);
begin delete from public.gn_club_invites where club_id = p_club and code = p_code and (maker = u or gn_private.club_rank(p_club, u) >= 2); end $$;

-- ---- Messages -------------------------------------------------------------------------------

/* Newest first. p_before continues further back. */
create function public.gn_club_messages(p_channel uuid, p_before bigint default null, p_limit int default 50) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := auth.uid();
begin
  perform gn_private.club_channel(p_channel, 1);
  return coalesce((select jsonb_agg(gn_private.club_line(m, u) order by m.id desc) from (select * from public.gn_club_messages g where g.channel_id = p_channel and (p_before is null or g.id < p_before) order by g.id desc limit greatest(1, least(coalesce(p_limit, 50), 100))) m), '[]'::jsonb);
end $$;
create function public.gn_club_pins(p_channel uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := auth.uid();
begin
  perform gn_private.club_channel(p_channel, 1);
  return coalesce((select jsonb_agg(gn_private.club_line(m, u) order by m.pinned_at desc) from public.gn_club_messages m where m.channel_id = p_channel and m.pinned_at is not null), '[]'::jsonb);
end $$;
create function public.gn_club_seen(p_channel uuid, p_id bigint) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me(); top bigint;
begin
  perform gn_private.club_channel(p_channel, 1); select max(id) into top from public.gn_club_messages where channel_id = p_channel;
  insert into public.gn_club_reads (user_id, channel_id, last_id) values (u, p_channel, least(p_id, coalesce(top, 0)))
    on conflict (user_id, channel_id) do update set last_id = greatest(gn_club_reads.last_id, excluded.last_id);
end $$;

/* p_key makes sending again after a lost answer harmless. */
create function public.gn_club_send(p_channel uuid, p_key uuid, p_body text, p_reply bigint default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me(); c public.gn_club_channels := gn_private.club_channel(p_channel, 1); k int := gn_private.club_rank(c.club_id, u); body text := gn_private.clean_lines(p_body); m public.gn_club_messages;
begin
  select * into m from public.gn_club_messages where author = u and send_key = p_key; if found then return gn_private.club_line(m, u); end if;
  if c.kind = 'voice' then perform gn_private.fail('invalid', 'Voice channels have no messages.'); end if;
  if c.kind = 'news' and k < 2 then perform gn_private.fail('not_allowed', 'Only moderators and above post here.'); end if;
  if char_length(body) not between 1 and 2000 then perform gn_private.fail('invalid', 'Messages are 1 to 2000 characters.'); end if;
  perform gn_private.not_muted(u); perform gn_private.hit(u, 'club_message', 20, interval '20 seconds');
  insert into public.gn_club_messages (channel_id, author, send_key, body, reply_to, mentions, everyone) values (p_channel, u, p_key, body, (select id from public.gn_club_messages where id = p_reply and channel_id = p_channel), gn_private.club_mentions(c.club_id, body), k >= 2 and strpos(body, '<@everyone>') > 0) returning * into m;
  insert into public.gn_club_reads (user_id, channel_id, last_id) values (u, p_channel, m.id) on conflict (user_id, channel_id) do update set last_id = greatest(gn_club_reads.last_id, excluded.last_id);
  return gn_private.club_line(m, u);
end $$;

/* The message and the caller's rank, once we know they are in the club it belongs to. */
create function gn_private.club_message(p_id bigint, out m public.gn_club_messages, out club uuid, out k int) language plpgsql stable security definer set search_path = '' as $$
begin
  select * into m from public.gn_club_messages where id = p_id; select club_id into club from public.gn_club_channels where id = m.channel_id;
  k := gn_private.club_rank(club, gn_private.me()); if k = 0 then perform gn_private.fail('not_found', 'That message is no longer there.'); end if;
end $$;
create function public.gn_club_edit(p_id bigint, p_body text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me(); r record; words text := gn_private.clean_lines(p_body); m public.gn_club_messages;
begin
  select * into r from gn_private.club_message(p_id);
  if (r.m).author is distinct from u then perform gn_private.fail('not_allowed', 'You can only change your own messages.'); end if;
  if char_length(words) not between 1 and 2000 then perform gn_private.fail('invalid', 'Messages are 1 to 2000 characters.'); end if;
  perform gn_private.not_muted(u); perform gn_private.hit(u, 'club_edit', 40, interval '1 minute');
  -- Whoever was mentioned first stays so: an edit does not call people again.
  update public.gn_club_messages set body = words, edited_at = now(), mentions = (select coalesce(array_agg(distinct x), '{}') from unnest(mentions || gn_private.club_mentions(r.club, words)) x) where id = p_id returning * into m;
  return gn_private.club_line(m, u);
end $$;
create function public.gn_club_erase(p_id bigint) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me(); r record;
begin
  select * into r from gn_private.club_message(p_id);
  if (r.m).author is distinct from u and (r.k < 2 or gn_private.club_rank(r.club, (r.m).author) > r.k) then perform gn_private.fail('not_allowed', 'You cannot delete that message.'); end if;
  delete from public.gn_club_messages where id = p_id;
end $$;
create function public.gn_club_pin(p_id bigint, p_pin boolean) returns void language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  select * into r from gn_private.club_message(p_id); if r.k < 2 then perform gn_private.fail('not_allowed', 'Only moderators and above pin messages.'); end if;
  if p_pin and (select count(*) from public.gn_club_messages where channel_id = (r.m).channel_id and pinned_at is not null) >= 50 then perform gn_private.fail('pin_limit', 'A channel can have 50 pinned messages.'); end if;
  update public.gn_club_messages set pinned_at = case when p_pin then coalesce(pinned_at, now()) end where id = p_id;
end $$;
create function public.gn_club_react(p_id bigint, p_emoji text, p_on boolean) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me(); r record;
begin
  select * into r from gn_private.club_message(p_id); perform gn_private.hit(u, 'club_react', 80, interval '1 minute');
  if not p_on then delete from public.gn_club_reactions where message_id = p_id and user_id = u and emoji = p_emoji; return; end if;
  if (select count(distinct emoji) from public.gn_club_reactions where message_id = p_id and emoji <> p_emoji) >= 12 then perform gn_private.fail('reaction_limit', 'A message can have 12 different reactions.'); end if;
  insert into public.gn_club_reactions (message_id, user_id, emoji) values (p_id, u, p_emoji) on conflict do nothing;
exception when check_violation then perform gn_private.fail('invalid', 'That cannot be used as a reaction.');
end $$;
/* The reported words are taken from the message itself, so a report cannot misquote anyone. */
create function public.gn_club_report(p_id bigint, p_reason text, p_details text) returns void language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  select * into r from gn_private.club_message(p_id); if (r.m).author is null then perform gn_private.fail('not_found', 'Whoever wrote that has left the game.'); end if;
  perform public.gn_report((r.m).author, null, p_reason, p_details, (select jsonb_agg(jsonb_build_object('text', left(x.body, 600), 'at', x.created_at) order by x.id)
    from (select id, body, created_at from public.gn_club_messages where channel_id = (r.m).channel_id and author = (r.m).author and id <= p_id order by id desc limit 5) x));
end $$;

/* Lets the game server show who is around, who is typing and who is in a voice channel. h marks the kind of
   ticket, c the caller's clubs with their rank, q muted, s who may see them online, f friends, e expiry. */
create function public.gn_hub_ticket() returns text language plpgsql volatile security definer set search_path = '' as $$
declare u uuid := gn_private.me(); p public.gn_profiles; body text; secret text;
begin
  perform gn_private.hit(u, 'hub_ticket', 200, interval '10 minutes'); select * into p from public.gn_profiles where id = u;
  body := jsonb_build_object('h', true, 'u', u, 'n', p.name, 'c', coalesce((select jsonb_agg(jsonb_build_array(m.club_id, gn_private.club_rank(m.club_id, u))) from public.gn_club_members m where m.user_id = u), '[]'::jsonb),
    'q', exists (select 1 from public.gn_sanctions s where s.user_id = u and s.kind = 'mute' and s.until > now()), 's', p.seen_by,
    'f', coalesce((select jsonb_agg(case when f.a = u then f.b else f.a end) from public.gn_friends f where u in (f.a, f.b) and f.accepted_at is not null), '[]'::jsonb),
    'e', floor(extract(epoch from now()))::bigint + 180)::text;
  select value into secret from gn_private.settings where key = 'ticket_secret';
  return replace(encode(convert_to(body, 'utf8'), 'base64'), E'\n', '') || '.' || encode(extensions.hmac(convert_to(body, 'utf8'), convert_to(secret, 'utf8'), 'sha256'), 'hex');
end $$;

-- ---- Rights ---------------------------------------------------------------------------------

do $$
declare t text; f regprocedure;
begin
  foreach t in array array['gn_clubs', 'gn_club_members', 'gn_club_bans', 'gn_club_channels', 'gn_club_messages', 'gn_club_reactions', 'gn_club_reads', 'gn_club_invites'] loop
    execute format('alter table public.%I enable row level security', t); execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
  -- No policies on purpose: the functions are the only way in.
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('gn_my_clubs', 'gn_create_club', 'gn_update_club', 'gn_delete_club', 'gn_save_channel', 'gn_delete_channel', 'gn_order_channels',
    'gn_find_clubs', 'gn_peek_club', 'gn_join_club', 'gn_leave_club', 'gn_club_people', 'gn_club_role', 'gn_club_remove', 'gn_club_unban', 'gn_make_club_invite', 'gn_club_invites', 'gn_drop_club_invite',
    'gn_club_messages', 'gn_club_pins', 'gn_club_seen', 'gn_club_send', 'gn_club_edit', 'gn_club_erase', 'gn_club_pin', 'gn_club_react', 'gn_club_report', 'gn_hub_ticket') loop
    execute format('revoke execute on function %s from public, anon', f); execute format('grant execute on function %s to authenticated', f);
  end loop;
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'gn_private' and (p.proname like 'club\_%' or p.proname in ('not_muted', 'clean_lines', 'on_club_owner_gone')) loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
end $$;
