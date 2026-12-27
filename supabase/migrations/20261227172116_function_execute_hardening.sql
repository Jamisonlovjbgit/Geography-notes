-- Geography Notes: narrow legacy RPC access and prevent future accidental exposure.
--
-- claim_island/save_island belong to the legacy island schema from the older
-- game. Geography Notes does not call them; neither browser role should.
REVOKE EXECUTE ON FUNCTION public.claim_island(text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.save_island(uuid, text, jsonb) FROM PUBLIC, anon, authenticated;

-- PostgreSQL grants EXECUTE to PUBLIC by default. Revoke that global default
-- for functions created as postgres, then remove the API-role defaults in
-- the exposed public schema. New RPCs must receive explicit grants.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated;

-- Keep the existing guest-facing Geography Notes read/join RPCs callable by
-- anon: gn_island_access, gn_load_island, gn_public_islands, gn_text_state,
-- and gn_ticket. Each checks island visibility/access in its function body.
-- Do not grant PUBLIC; access remains limited to the explicit anon and
-- authenticated ACL entries already configured on those five functions.
