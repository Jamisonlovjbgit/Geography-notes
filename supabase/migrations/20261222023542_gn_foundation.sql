-- Geography Notes, part 1: accounts.
-- Everything belonging to this game is prefixed gn_ because the project also hosts another game.
-- Rule used throughout: players never write to tables directly. They call the functions below,
-- which check who is asking, what they may do and how often. Row level security guards reading.

create schema gn_private;
revoke all on schema gn_private from public;
grant usage on schema gn_private to anon, authenticated;

create table public.gn_profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null
    constraint gn_name_shape check (name ~ '^[[:alnum:]][[:alnum:] _.-]{1,23}$' and name !~ '[[:space:]]{2}' and name !~ '[[:space:]]$')
    constraint gn_name_reserved check (lower(name) !~ '^(guest|admin|administrator|moderator|system|server|geography notes)([^[:alnum:]]|$)'),
  name_key text generated always as (lower(name)) stored constraint gn_name_unique unique,
  bio text not null default '' check (char_length(bio) <= 240),
  look jsonb not null default '{}' check (jsonb_typeof(look) = 'object' and pg_column_size(look) <= 1500),
  photo text check (photo is null or (char_length(photo) <= 120 and photo like id::text || '/%')),
  seen_by text not null default 'everyone' check (seen_by in ('everyone', 'friends', 'nobody')),
  messages_from text not null default 'everyone' check (messages_from in ('everyone', 'friends', 'nobody')),
  requests_from text not null default 'everyone' check (requests_from in ('everyone', 'nobody')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.gn_profiles is 'Geography Notes: one row per player, created by gn_start the first time they sign in.';

create table public.gn_preferences (
  user_id uuid primary key references public.gn_profiles (id) on delete cascade,
  data jsonb not null default '{}' check (jsonb_typeof(data) = 'object' and pg_column_size(data) <= 16000),
  updated_at timestamptz not null default now()
);

-- Moderators are appointed by the project owner in the SQL editor:
--   insert into gn_private.moderators select id from public.gn_profiles where name_key = 'their name';
create table gn_private.moderators (
  user_id uuid primary key references public.gn_profiles (id) on delete cascade,
  since timestamptz not null default now()
);

create table public.gn_sanctions (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.gn_profiles (id) on delete cascade,
  kind text not null check (kind in ('mute', 'ban')),
  until timestamptz not null,
  reason text not null default '' check (char_length(reason) <= 300),
  by_user uuid references public.gn_profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index gn_sanctions_active on public.gn_sanctions (user_id, until);

create table gn_private.hits (
  user_id uuid not null, action text not null, started timestamptz not null, n int not null,
  primary key (user_id, action)
);

-- ---- Shared helpers -------------------------------------------------------------------------

create function gn_private.fail(p_hint text, p_message text) returns void language plpgsql set search_path = '' as $$
begin raise exception '%', p_message using errcode = 'P0001', hint = p_hint; end $$;

create function gn_private.is_moderator(p_user uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from gn_private.moderators m where m.user_id = p_user);
$$;

/* The caller, once we know they are signed in, have a profile and are not banned. */
create function gn_private.me() returns uuid language plpgsql stable security definer set search_path = '' as $$
declare u uuid := auth.uid(); t timestamptz;
begin
  if u is null then perform gn_private.fail('signed_out', 'Sign in to do that.'); end if;
  if not exists (select 1 from public.gn_profiles where id = u) then perform gn_private.fail('no_profile', 'Choose a display name first.'); end if;
  select max(s.until) into t from public.gn_sanctions s where s.user_id = u and s.kind = 'ban' and s.until > now();
  if t is not null then perform gn_private.fail('banned', 'This account is suspended until ' || to_char(t at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC.'); end if;
  return u;
end $$;

/* Count one use of an action and stop when there have been too many within the window. */
create function gn_private.hit(p_user uuid, p_action text, p_max int, p_window interval) returns void language plpgsql security definer set search_path = '' as $$
declare c int;
begin
  insert into gn_private.hits as h (user_id, action, started, n) values (p_user, p_action, now(), 1)
  on conflict (user_id, action) do update
    set n = case when h.started < now() - p_window then 1 else h.n + 1 end,
        started = case when h.started < now() - p_window then now() else h.started end
  returning n into c;
  if c > p_max then perform gn_private.fail('rate_limited', 'That was a lot at once. Try again in a little while.'); end if;
end $$;

create function gn_private.as_uuid(p text) returns uuid language plpgsql immutable set search_path = '' as $$
begin return p::uuid; exception when others then return null; end $$;

-- ---- Player functions -----------------------------------------------------------------------

/* Called after every sign-in. Creates the profile on the first call that brings a name. */
create function public.gn_start(p_name text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := auth.uid(); r public.gn_profiles; ban timestamptz;
begin
  if u is null then perform gn_private.fail('signed_out', 'Sign in to do that.'); end if;
  select * into r from public.gn_profiles where id = u;
  if not found then
    if p_name is null then return jsonb_build_object('profile', null); end if;
    begin
      insert into public.gn_profiles (id, name) values (u, btrim(p_name)) returning * into r;
    exception
      when unique_violation then
        -- Two tabs may have asked at once; only a different owner means the name is taken.
        select * into r from public.gn_profiles where id = u;
        if not found then perform gn_private.fail('name_taken', 'Somebody already has that name.'); end if;
      when check_violation then perform gn_private.fail('name_invalid', 'Names are 2 to 24 letters, digits, spaces, dots, dashes or underscores.');
    end;
  end if;
  select max(s.until) into ban from public.gn_sanctions s where s.user_id = u and s.kind = 'ban' and s.until > now();
  return jsonb_build_object(
    'profile', to_jsonb(r) - 'name_key',
    'preferences', coalesce((select p.data from public.gn_preferences p where p.user_id = u), '{}'::jsonb),
    'moderator', gn_private.is_moderator(u),
    'muted_until', (select max(s.until) from public.gn_sanctions s where s.user_id = u and s.kind = 'mute' and s.until > now()),
    'banned_until', ban);
end $$;

create function public.gn_update_profile(p_patch jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me(); r public.gn_profiles;
begin
  if p_patch ? 'name' then perform gn_private.hit(u, 'rename_self', 5, interval '1 day'); else perform gn_private.hit(u, 'profile', 60, interval '10 minutes'); end if;
  begin
    update public.gn_profiles p set
      name = case when p_patch ? 'name' then btrim(p_patch ->> 'name') else p.name end,
      bio = case when p_patch ? 'bio' then btrim(p_patch ->> 'bio') else p.bio end,
      look = case when p_patch ? 'look' then p_patch -> 'look' else p.look end,
      photo = case when p_patch ? 'photo' then p_patch ->> 'photo' else p.photo end,
      seen_by = coalesce(p_patch ->> 'seen_by', p.seen_by),
      messages_from = coalesce(p_patch ->> 'messages_from', p.messages_from),
      requests_from = coalesce(p_patch ->> 'requests_from', p.requests_from),
      updated_at = now()
    where p.id = u returning * into r;
  exception
    when unique_violation then perform gn_private.fail('name_taken', 'Somebody already has that name.');
    when check_violation or not_null_violation then
      perform gn_private.fail(case when p_patch ? 'name' then 'name_invalid' else 'invalid' end,
        case when p_patch ? 'name' then 'Names are 2 to 24 letters, digits, spaces, dots, dashes or underscores.' else 'That could not be saved. Check its length.' end);
  end;
  return to_jsonb(r) - 'name_key';
end $$;

create function public.gn_save_preferences(p_data jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := gn_private.me();
begin
  perform gn_private.hit(u, 'preferences', 120, interval '10 minutes');
  insert into public.gn_preferences (user_id, data) values (u, p_data) on conflict (user_id) do update set data = excluded.data, updated_at = now();
end $$;

-- ---- Reading --------------------------------------------------------------------------------

alter table public.gn_profiles enable row level security;
alter table public.gn_preferences enable row level security;
alter table public.gn_sanctions enable row level security;
alter table gn_private.moderators enable row level security;
alter table gn_private.hits enable row level security;

revoke all on public.gn_profiles, public.gn_preferences, public.gn_sanctions from anon, authenticated;
-- Names and appearance are public to other players. Bio and privacy settings only come through gn_profile.
grant select (id, name, look, photo, created_at) on public.gn_profiles to authenticated;
grant select on public.gn_preferences, public.gn_sanctions to authenticated;

create policy gn_profiles_read on public.gn_profiles for select to authenticated using (true);
create policy gn_preferences_read on public.gn_preferences for select to authenticated using (user_id = (select auth.uid()));
create policy gn_sanctions_read on public.gn_sanctions for select to authenticated using (user_id = (select auth.uid()) or (select gn_private.is_moderator(auth.uid())));

revoke execute on all functions in schema gn_private from public;
grant execute on function gn_private.is_moderator(uuid), gn_private.as_uuid(text) to anon, authenticated;
revoke execute on function public.gn_start(text), public.gn_update_profile(jsonb), public.gn_save_preferences(jsonb) from public, anon;
grant execute on function public.gn_start(text), public.gn_update_profile(jsonb), public.gn_save_preferences(jsonb) to authenticated;
