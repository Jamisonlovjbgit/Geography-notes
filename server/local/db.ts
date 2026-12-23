/**
 * A disposable Postgres with the parts of Supabase our migrations rely on.
 * Used by `npm run dev:local` and by the tests, so permissions are exercised by the real SQL.
 */
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const MIGRATIONS = join(import.meta.dirname, "../../supabase/migrations");

const SUPABASE_SHIM = `
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema extensions; grant usage on schema extensions to anon, authenticated;
  create schema auth; grant usage on schema auth to anon, authenticated;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text unique not null, password text, created_at timestamptz default now());
  create function auth.uid() returns uuid language sql stable as $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
  create schema storage; grant usage on schema storage to anon, authenticated;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets, name text);
  alter table storage.objects enable row level security; grant all on storage.objects to authenticated;
  create publication supabase_realtime;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
  grant usage on schema public to anon, authenticated;
`;

export async function openLocalDb(dataDir?: string): Promise<PGlite> {
  const db = await PGlite.create({ dataDir, extensions: { pgcrypto } });
  await db.exec(`create table if not exists public._local_migrations (name text primary key)`);
  const done = new Set((await db.query<{ name: string }>(`select name from public._local_migrations`)).rows.map((r) => r.name));
  const apply = async (name: string, sql: string) => {
    if (done.has(name)) return;
    await db.transaction(async (tx) => { await tx.exec(sql); await tx.query(`insert into public._local_migrations values ($1)`, [name]); });
  };
  await apply("_shim", SUPABASE_SHIM);
  for (const file of (await readdir(MIGRATIONS)).filter((f) => f.endsWith(".sql")).sort()) await apply(file, await readFile(join(MIGRATIONS, file), "utf8"));
  return db;
}

export interface SqlFailure { code: string; message: string; hint: string | null; details: null }

/** Run something the way PostgREST does: one transaction, as the caller's role, with their claims set. */
export async function asUser<T>(db: PGlite, userId: string | null, run: (query: (sql: string, params?: unknown[]) => Promise<T[]>) => Promise<unknown>): Promise<unknown> {
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(userId ? { sub: userId, role: "authenticated" } : { role: "anon" })]);
    await tx.exec(`set local role ${userId ? "authenticated" : "anon"}`);
    return run(async (sql, params) => (await tx.query<T>(sql, params as unknown[])).rows);
  });
}

const FUNCTION_NAME = /^gn_[a-z_]+$/;
const argTypes = new Map<string, Map<string, string>>();

/** Call a public function by name with named arguments, as `supabase.rpc()` would. */
export async function rpc(db: PGlite, userId: string | null, name: string, args: Record<string, unknown> = {}): Promise<unknown> {
  if (!FUNCTION_NAME.test(name)) throw Object.assign(new Error(`Could not find the function ${name}`), { code: "PGRST202" });
  let types = argTypes.get(name);
  if (!types) {
    const { rows } = await db.query<{ names: string[] | null; types: string[] }>(
      `select proargnames as names, array(select format_type(t, null) from unnest(proargtypes) t) as types from pg_proc p join pg_namespace n on n.oid = pronamespace where nspname = 'public' and proname = $1`, [name]);
    if (!rows[0]) throw Object.assign(new Error(`Could not find the function ${name}`), { code: "PGRST202" });
    const row = rows[0];
    types = new Map((row.names ?? []).map((n, i) => [n, row.types[i]!]));
    argTypes.set(name, types);
  }
  const keys = Object.keys(args).filter((k) => args[k] !== undefined);
  const params = keys.map((k) => {
    const type = types.get(k);
    if (!type) throw Object.assign(new Error(`${name} has no argument ${k}`), { code: "PGRST202" });
    return type === "jsonb" ? JSON.stringify(args[k]) : args[k];
  });
  const list = keys.map((k, i) => `${k} => $${i + 1}::${types.get(k)}`).join(", ");
  const rows = await asUser<{ r: unknown }>(db, userId, (q) => q(`select public.${name}(${list}) as r`, params)) as { r: unknown }[];
  return rows[0]?.r ?? null;
}
