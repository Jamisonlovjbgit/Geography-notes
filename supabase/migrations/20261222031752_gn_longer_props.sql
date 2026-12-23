-- Geography Notes: a copied page carries its words along until somebody edits the copy, and 6000 characters cut them short.
alter table public.gn_objects drop constraint gn_objects_props_check;
alter table public.gn_objects add constraint gn_objects_props_check check (jsonb_typeof(props) = 'object' and char_length(props::text) <= 24000);
