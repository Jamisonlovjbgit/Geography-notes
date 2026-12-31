/** What the interface shows. Signals only; nothing here talks to the network. */
import { signal, computed } from "@preact/signals";
import type { IslandConfig } from "../../../shared/world/config.ts";
import type { Look, Peer, Role } from "../../../shared/net/protocol.ts";
import type { SaveState } from "./saver.ts";
import type { Link } from "./play.ts";

export interface Profile { id: string; name: string; look: Look; bio: string; photo: string | null; seen_by: string; messages_from: string; requests_from: string }
export interface Island { id: string; name: string; visit: "private" | "friends" | "public"; config: IslandConfig; role: Role; owner: string; owner_name: string; open: boolean; position: number | null; objects: number; updated_at: string; removed_at: string | null; thumb: string | null }
export interface Here { id: string; name: string; main: boolean; rank: number; owner: string | null; ownerName: string | null; moderator: boolean }
export interface ChatLine { id: number; name: string; text: string; user: string | null; kind: "chat" | "near" | "note"; at: number }
export type Panel = null | "menu" | "settings" | "create" | "islands" | "explore" | "people" | "map" | "journal" | "library" | "share" | "history" | "profile" | "studio" | "text" | "dev" | "account" | "emote" | "photo" | "help" | "clubs";
export interface Settings { sensitivity: number; invert: boolean; fov: number; bob: boolean; quality: "low" | "medium" | "high"; volume: number; effects: number; ambience: number; uiScale: number; contrast: boolean; motion: boolean; shelfSide: "left" | "right"; shelfWide: number; keys: Record<string, string>; hints: boolean; chatText: number }
export const DEFAULTS: Settings = { sensitivity: 1, invert: false, fov: 72, bob: true, quality: "medium", volume: 0.8, effects: 0.8, ambience: 0.5, uiScale: 1, contrast: false, motion: true, shelfSide: "left", shelfWide: 268, keys: {}, hints: true, chatText: 1 };
export const VERSION_OF_SETTINGS = 1;

export const ready = signal(false), failure = signal<string | null>(null), loading = signal<string | null>("Unrolling the map");
export const user = signal<{ id: string; email: string } | null>(null), profile = signal<Profile | null>(null), moderator = signal(false), developer = signal(false), guest = signal(false);
export const islands = signal<Island[]>([]), here = signal<Here | null>(null), panel = signal<Panel>(null), target = signal<string | null>(null);
export const mode = signal<"walk" | "edit">("walk"), locked = signal(false), link = signal<Link>("off"), save = signal<SaveState>("saved"), saveError = signal<string | null>(null);
export const peers = signal<Map<number, Peer>>(new Map()), host = signal(0), chat = signal<ChatLine[]>([]), chatOpen = signal(false), unread = signal(0), prompt = signal<string | null>(null), region = signal<string | null>(null);
export const settings = signal<Settings>(load()), touch = signal(matchMedia("(pointer: coarse)").matches), pad = signal(false);
export interface Toast { id: number; text: string; tone: "info" | "good" | "bad"; action?: { label: string; run(): void } }
export const toasts = signal<Toast[]>([]); let n = 0;
export function toast(text: string, tone: Toast["tone"] = "info", action?: Toast["action"], ms = 4500): void { const t = { id: ++n, text, tone, ...(action ? { action } : {}) }; toasts.value = [...toasts.value.filter((x) => x.text !== text).slice(-3), t]; if (ms) setTimeout(() => dismiss(t.id), action ? Math.max(ms, 12000) : ms); }
export const dismiss = (id: number) => { toasts.value = toasts.value.filter((t) => t.id !== id); };
export const say = (e: unknown) => toast((e as Error)?.message ?? "Something went wrong.", "bad");
export const tabs = computed(() => islands.value.filter((i) => i.open && !i.removed_at).sort((a, b) => (a.position ?? 0) - (b.position ?? 0)));
export const canBuild = computed(() => { const h = here.value; return !!h && (h.main ? !!profile.value : h.rank >= 3); });
export const canWrite = computed(() => { const h = here.value; return !!h && (h.main ? !!profile.value : h.rank >= 2); });

function load(): Settings { try { return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem("gn:settings") ?? "{}") as Partial<Settings>) }; } catch { return DEFAULTS; } }
export function set<K extends keyof Settings>(k: K, v: Settings[K]): void { settings.value = { ...settings.value, [k]: v }; localStorage.setItem("gn:settings", JSON.stringify(settings.value)); }
/** Interface state that is worth keeping between visits but not worth sending anywhere. */
export function kept<T>(key: string, start: T) { let v = start; try { v = (JSON.parse(localStorage.getItem(`gn:${key}`) ?? "null") as T) ?? start; } catch { /* keep the default */ } const s = signal<T>(v); s.subscribe((x) => { try { localStorage.setItem(`gn:${key}`, JSON.stringify(x)); } catch { /* full */ } }); return s; }

export function canTalk(): boolean { if (profile.value) return true; toast("Sign in to talk to people."); return false; }
