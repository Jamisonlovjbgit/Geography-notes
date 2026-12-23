/** Settings come from the environment only. Missing ones stop the server with an explanation. */
export interface Config { env: "development" | "staging" | "production"; port: number; supabaseUrl: string; supabaseKey: string; ticketSecret: string; origins: string[] }

export function readConfig(env: NodeJS.ProcessEnv, options: { local: boolean }): Config {
  const name = env.GN_ENV ?? (env.NODE_ENV === "production" ? "production" : "development");
  if (name !== "development" && name !== "staging" && name !== "production") throw new Error(`GN_ENV is "${name}". Use development, staging or production.`);
  if (options.local && (name !== "development" || env.NODE_ENV === "production")) throw new Error("The local database is for development only. Unset --local or GN_ENV/NODE_ENV.");
  const key = env.VITE_SUPABASE_KEY ?? "", missing = options.local ? [] : ["VITE_SUPABASE_URL", "VITE_SUPABASE_KEY", "GN_TICKET_SECRET"].filter((k) => !env[k]);
  if (missing.length) throw new Error(`Set ${missing.join(", ")}. See docs/SETUP.md, or run "npm run dev:local" to work without Supabase.`);
  if (key.startsWith("sb_secret_") || jwtRole(key) === "service_role") throw new Error("VITE_SUPABASE_KEY holds a secret key. It is sent to browsers, so use the publishable (anon) key.");
  return { env: name, port: Number(env.PORT ?? 3000), supabaseUrl: env.VITE_SUPABASE_URL ?? "", supabaseKey: key, ticketSecret: env.GN_TICKET_SECRET ?? "", origins: (env.GN_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean) };
}
function jwtRole(key: string): string | null { try { return JSON.parse(Buffer.from(key.split(".")[1] ?? "", "base64url").toString()).role ?? null; } catch { return null; } }
