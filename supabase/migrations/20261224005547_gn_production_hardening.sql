-- Geography Notes production hardening.
-- Client code uses checked SECURITY DEFINER RPCs for reports, island secrets,
-- and administrative tables. Do not expose direct table access to browser roles.
REVOKE ALL ON TABLE public.gn_reports, public.island_secrets FROM anon, authenticated;
REVOKE ALL ON ALL TABLES IN SCHEMA gn_private FROM anon, authenticated;

-- Index foreign-key columns so parent-row updates/deletes and related lookups
-- do not need to scan the referencing tables.
CREATE INDEX IF NOT EXISTS dev_log_user_id_idx ON gn_private.dev_log (user_id);
CREATE INDEX IF NOT EXISTS gn_blocks_blocked_idx ON public.gn_blocks (blocked);
CREATE INDEX IF NOT EXISTS gn_creation_likes_user_id_idx ON public.gn_creation_likes (user_id);
CREATE INDEX IF NOT EXISTS gn_friends_asked_by_idx ON public.gn_friends (asked_by);
CREATE INDEX IF NOT EXISTS gn_invites_island_id_idx ON public.gn_invites (island_id);
CREATE INDEX IF NOT EXISTS gn_invites_sender_idx ON public.gn_invites (sender);
CREATE INDEX IF NOT EXISTS gn_lands_updated_by_idx ON public.gn_lands (updated_by);
CREATE INDEX IF NOT EXISTS gn_members_granted_by_idx ON public.gn_members (granted_by);
CREATE INDEX IF NOT EXISTS gn_messages_sender_idx ON public.gn_messages (sender);
CREATE INDEX IF NOT EXISTS gn_notices_actor_idx ON public.gn_notices (actor);
CREATE INDEX IF NOT EXISTS gn_notices_island_id_idx ON public.gn_notices (island_id);
CREATE INDEX IF NOT EXISTS gn_objects_made_by_idx ON public.gn_objects (made_by);
CREATE INDEX IF NOT EXISTS gn_objects_updated_by_idx ON public.gn_objects (updated_by);
CREATE INDEX IF NOT EXISTS gn_reports_handled_by_idx ON public.gn_reports (handled_by);
CREATE INDEX IF NOT EXISTS gn_reports_island_id_idx ON public.gn_reports (island_id);
CREATE INDEX IF NOT EXISTS gn_reports_reporter_idx ON public.gn_reports (reporter);
CREATE INDEX IF NOT EXISTS gn_reports_subject_idx ON public.gn_reports (subject);
CREATE INDEX IF NOT EXISTS gn_sanctions_by_user_idx ON public.gn_sanctions (by_user);
CREATE INDEX IF NOT EXISTS gn_snapshots_made_by_idx ON public.gn_snapshots (made_by);
CREATE INDEX IF NOT EXISTS gn_tabs_island_id_idx ON public.gn_tabs (island_id);
CREATE INDEX IF NOT EXISTS gn_texts_updated_by_idx ON public.gn_texts (updated_by);
