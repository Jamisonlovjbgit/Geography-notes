-- Geography Notes, part 4: pictures and live updates.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('gn-photos', 'gn-photos', true, 524288, array['image/webp', 'image/jpeg', 'image/png']),
  ('gn-thumbs', 'gn-thumbs', false, 524288, array['image/webp', 'image/jpeg'])
on conflict (id) do nothing;

-- Profile photos: anyone can see them, only their owner can change them. Path: <user id>/<file>.
create policy gn_photos_add on storage.objects for insert to authenticated with check (bucket_id = 'gn-photos' and split_part(name, '/', 1) = (select auth.uid())::text and name ~ '^[0-9a-f-]{36}/[a-z0-9-]{1,40}\.(webp|jpg|png)$');
create policy gn_photos_change on storage.objects for update to authenticated using (bucket_id = 'gn-photos' and split_part(name, '/', 1) = (select auth.uid())::text) with check (bucket_id = 'gn-photos' and split_part(name, '/', 1) = (select auth.uid())::text);
create policy gn_photos_read on storage.objects for select to authenticated using (bucket_id = 'gn-photos' and split_part(name, '/', 1) = (select auth.uid())::text);
create policy gn_photos_remove on storage.objects for delete to authenticated using (bucket_id = 'gn-photos' and split_part(name, '/', 1) = (select auth.uid())::text);

-- Island pictures follow the island's own permissions. Path: <island id>/view.webp.
create policy gn_thumbs_add on storage.objects for insert to authenticated with check (bucket_id = 'gn-thumbs' and name ~ '^[0-9a-f-]{36}/view\.webp$' and gn_private.rank(gn_private.as_uuid(split_part(name, '/', 1)), (select auth.uid())) >= 3);
create policy gn_thumbs_change on storage.objects for update to authenticated using (bucket_id = 'gn-thumbs' and gn_private.rank(gn_private.as_uuid(split_part(name, '/', 1)), (select auth.uid())) >= 3)
  with check (bucket_id = 'gn-thumbs' and name ~ '^[0-9a-f-]{36}/view\.webp$' and gn_private.rank(gn_private.as_uuid(split_part(name, '/', 1)), (select auth.uid())) >= 3);
create policy gn_thumbs_read on storage.objects for select to authenticated using (bucket_id = 'gn-thumbs' and gn_private.rank(gn_private.as_uuid(split_part(name, '/', 1)), (select auth.uid())) >= 1);

-- Live updates. Realtime applies the read policies above to inserts and updates. It does not apply them
-- to deletes, so only tables whose keys say nothing about people are published.
alter publication supabase_realtime add table public.gn_messages, public.gn_notices, public.gn_islands;
