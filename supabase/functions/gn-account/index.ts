/**
 * Geography Notes: delete an account for good.
 *
 * This is the one thing a player may ask for that needs admin rights, so it runs here, where the
 * service key never leaves Supabase. The caller must be signed in and must give their password again,
 * because a borrowed browser session should not be enough to destroy somebody's islands.
 */
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, apikey, content-type, x-client-info", "access-control-allow-methods": "POST, OPTIONS" };
const answer = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "content-type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return answer(405, { error: "Use POST." });
  const url = Deno.env.get("SUPABASE_URL")!, plain = { auth: { persistSession: false, autoRefreshToken: false } };
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, plain);

  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: who, error: unknown } = await admin.auth.getUser(token);
  if (unknown || !who.user?.email) return answer(401, { error: "Sign in again first." });

  let password: unknown;
  try { ({ password } = await req.json()); } catch { /* handled below */ }
  if (typeof password !== "string" || !password) return answer(400, { error: "Enter your password to confirm." });
  const check = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, plain);
  const { data: again, error: wrong } = await check.auth.signInWithPassword({ email: who.user.email, password });
  if (wrong || again.user?.id !== who.user.id) return answer(403, { error: "That is not the right password." });

  // Pictures first: once the account is gone, nothing says which files belonged to it.
  const id = who.user.id;
  const { data: photos } = await admin.storage.from("gn-photos").list(id, { limit: 100 });
  if (photos?.length) await admin.storage.from("gn-photos").remove(photos.map((f) => `${id}/${f.name}`));
  const { data: islands } = await admin.from("gn_islands").select("id").eq("owner", id);
  if (islands?.length) await admin.storage.from("gn-thumbs").remove(islands.map((i) => `${i.id}/view.webp`));

  // Everything else hangs off the account and goes with it.
  const { error } = await admin.auth.admin.deleteUser(id);
  if (error) return answer(500, { error: "The account could not be deleted. Try again in a moment." });
  return answer(200, { deleted: true });
});
