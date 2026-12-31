/** The one place that talks to Supabase. Everything that changes data is a checked database function. */
import { createClient, type RealtimeChannel, type SupabaseClient } from "@supabase/supabase-js";
import { Capacitor } from "@capacitor/core";
import { backendHttpUrl, backendSocketUrl } from "./backend.ts";

export interface Settings { env: string; supabaseUrl: string; supabaseKey: string; local: boolean; gameServerUrl: string | null }
export class ApiError extends Error { hint: string; offline: boolean; constructor(message: string, hint: string, offline = false) { super(message); this.hint = hint; this.offline = offline; } }
export let settings: Settings; export let db: SupabaseClient;

function configuredGameServer(): string | null {
  const value = import.meta.env.VITE_GAME_SERVER_URL?.trim();
  if (!value) return null;
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("VITE_GAME_SERVER_URL must be a public HTTPS server origin, such as https://game.example.com."); }
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) throw new Error("VITE_GAME_SERVER_URL must contain only the public server origin, with no path or credentials.");
  if (url.protocol !== "https:" && (Capacitor.isNativePlatform() || !import.meta.env.DEV)) throw new Error("VITE_GAME_SERVER_URL must use HTTPS in production.");
  return url.origin;
}

export function gameSocketUrl(path: "/play" | "/hub"): string {
  const backend = settings?.gameServerUrl ?? null;
  if (Capacitor.isNativePlatform() && !backend) throw new Error("Set VITE_GAME_SERVER_URL to your public HTTPS game server when building the Android app.");
  return backendSocketUrl(path, backend, location.origin);
}

export async function connect(): Promise<void> {
  const gameServerUrl = configuredGameServer();
  if (Capacitor.isNativePlatform() && !gameServerUrl) throw new Error("Set VITE_GAME_SERVER_URL to your public HTTPS game server when building the Android app.");
  const r = await fetch(backendHttpUrl("/config.json", gameServerUrl, location.origin)); if (!r.ok) throw new Error("The server did not answer."); settings = { ...(await r.json() as Omit<Settings, "gameServerUrl">), gameServerUrl }; if (!settings.local && (!settings.supabaseUrl || !settings.supabaseKey)) throw new Error("This server has no Supabase address yet. See docs/SETUP.md.");
  db = createClient(settings.local ? `${location.origin}/supabase` : settings.supabaseUrl, settings.supabaseKey, { auth: { persistSession: true, storageKey: "gn-session", detectSessionInUrl: true } });
}
const plain = (e: { message?: string; hint?: string | null; code?: string }): ApiError => {
  const m = e.message ?? "", offline = /fetch|network|load failed/i.test(m) && !e.code; if (offline) return new ApiError("The connection dropped.", "offline", true); if (e.code === "PGRST301" || /JWT expired/i.test(m)) return new ApiError("Sign in again.", "signed_out"); if (e.code === "42501") return new ApiError("You are not allowed to do that.", "not_allowed"); return new ApiError(e.code === "P0001" ? m : "The server could not do that. Try again in a moment.", e.hint ?? e.code ?? "");
};
export async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> { const { data, error } = await db.rpc(name, args); if (error) throw plain(error); return data as T; }
export async function rows<T>(table: string, columns: string, by: Record<string, string>, order?: string, limit = 50): Promise<T[]> { let q = db.from(table).select(columns); for (const [k, v] of Object.entries(by)) q = q.eq(k, v); if (order) q = q.order(order, { ascending: false }); const { data, error } = await q.limit(limit); if (error) throw plain(error); return data as T[]; }

export async function signIn(email: string, password: string): Promise<void> { const { error } = await db.auth.signInWithPassword({ email, password }); if (error) throw new ApiError(/invalid/i.test(error.message) ? "That email and password do not match." : error.message, "auth"); }
export async function signUp(email: string, password: string): Promise<boolean> { const { data, error } = await db.auth.signUp({ email, password }); if (error) throw new ApiError(/already/i.test(error.message) ? "That email already has an account. Sign in instead." : error.message, "auth"); return !!data.session; }
export const signOut = () => db.auth.signOut();

/** Notices and messages arrive on their own. The local stand-in has no realtime, so it asks now and then. */
export function listen(user: string, onNotice: () => void, onMessage: () => void): () => void {
  if (settings.local) { const t = setInterval(() => { onNotice(); onMessage(); }, 15000); return () => clearInterval(t); }
  const c: RealtimeChannel = db.channel(`me:${user}`).on("postgres_changes", { event: "INSERT", schema: "public", table: "gn_notices", filter: `user_id=eq.${user}` }, onNotice).on("postgres_changes", { event: "INSERT", schema: "public", table: "gn_messages", filter: `recipient=eq.${user}` }, onMessage).subscribe(); return () => void db.removeChannel(c);
}
export async function deleteAccount(password: string): Promise<void> { if (settings.local) throw new ApiError("Deleting accounts needs the real Supabase project.", "local"); const { data, error } = await db.functions.invoke("gn-account", { body: { password } }); if (error || data?.error) { const body = await (error as { context?: Response } | null)?.context?.json?.().catch(() => null); throw new ApiError(body?.error ?? data?.error ?? "The account could not be deleted.", "account"); } }
