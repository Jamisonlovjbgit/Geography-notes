/**
 * Clubs and direct messages, without any interface. What people write is saved and read through the
 * database; the hub only says that something is new. If the hub is away everything still works, just less promptly.
 */
import { computed, signal } from "@preact/signals";
import { ApiError, rows, rpc } from "./api.ts";
import { HubLink } from "./hub.ts";
import { sound } from "./audio.ts";
import * as S from "./state.ts";
import { Voice } from "./voice.ts";
import { merge } from "../../../shared/chat/feed.ts";
import type { HubServerMessage, Look, Nudge, Speaker } from "../../../shared/net/protocol.ts";

export interface Channel { id: string; name: string; kind: "text" | "news" | "voice"; topic: string; read: number; unread: number; pings: number }
export interface Club { id: string; name: string; about: string; colour: string; open: boolean; rank: number; members: number; channels: Channel[] }
export interface ClubPerson { id: string; name: string; look: Look | null; rank: number }
export interface Reaction { emoji: string; n: number; mine: boolean }
export interface Line { id: number; channel: string; author: string | null; name: string | null; look: Look | null; key: string | null; at: string; edited: boolean; pinned: boolean; hidden: boolean; body: string; everyone: boolean; me: boolean; mentions: Record<string, string>; reply: { id: number; name: string | null; body: string } | null; reactions: Reaction[] }
export interface Pending { key: string; body: string; reply: Line | null; failed: string | null }
export interface Feed { lines: Line[]; more: boolean; pending: Pending[]; error: string | null; /** what had been read when the channel was opened */ from: number }
export interface Direct { id: string; name: string; look: Look | null; last: string; mine: boolean; at: string; unread: number }
export interface DirectLine { id: number; sender: string; body: string; created_at: string }
export const RANKS = ["", "Member", "Moderator", "Admin", "Owner"] as const;
export const ROLES = ["", "member", "moderator", "admin", "owner"] as const;
const PAGE = 50;

export const clubs = signal<Club[]>([]), loaded = signal(false), live = signal(false), online = signal<Set<string>>(new Set()), speakers = signal<Speaker[]>([]), directs = signal<Direct[]>([]), people = signal<Record<string, { members: ClubPerson[]; banned: { id: string; name: string }[] }>>({}), feeds = signal<Record<string, Feed>>({}), typists = signal<Record<string, Record<string, number>>>({}), talks = signal<Record<string, DirectLine[]>>({});
/** Where somebody is in the interface. A club and channel, one conversation, or neither for the front page. */
export const at = S.kept<{ club: string | null; channel: Record<string, string>; direct: { id: string; name: string } | null; find: boolean }>("clubs", { club: null, channel: {}, direct: null, find: false });
/** An invite link that was opened and not answered yet. */
export const invited = signal<string | null>(null);
export const club = computed(() => clubs.value.find((c) => c.id === at.value.club) ?? null);
export const channel = computed(() => { const c = club.value; return c ? (c.channels.find((h) => h.id === at.value.channel[c.id] && h.kind !== "voice") ?? c.channels.find((h) => h.kind === "text") ?? null) : null; });
export const waiting = computed(() => clubs.value.reduce((n, c) => n + c.channels.reduce((m, h) => m + h.pings, 0), 0) + directs.value.reduce((n, d) => n + d.unread, 0));
export const news = computed(() => clubs.value.some((c) => c.channels.some((h) => h.unread > 0)));

export const go = (c: string | null, h?: string): void => { at.value = { ...at.value, club: c, direct: null, find: false, channel: c && h ? { ...at.value.channel, [c]: h } : at.value.channel }; };
export const goDirect = (p: { id: string; name: string } | null): void => { at.value = { ...at.value, club: null, find: false, direct: p }; };
export const goFind = (): void => { at.value = { ...at.value, club: null, direct: null, find: true }; };
const looking = (): boolean => S.panel.value === "clubs" && document.visibilityState === "visible";

// ---- Loading ------------------------------------------------------------------------------------

let open = () => {}; /** Set by the page: shows the clubs screen. */
export function onOpen(f: () => void): void { open = f; }
let running: Promise<void> | null = null, again = false;
export async function loadClubs(): Promise<void> {
  if (running) { again = true; return running; }
  running = (async () => { do { again = false; const was = new Map(clubs.value.flatMap((c) => c.channels.map((h) => [h.id, h.pings]))), next = await rpc<Club[]>("gn_my_clubs"); clubs.value = next; if (loaded.value && !looking()) for (const c of next) for (const h of c.channels) if (h.pings > (was.get(h.id) ?? 0)) { sound("chime"); S.toast(`You were mentioned in ${c.name}.`, "info", { label: "Open", run: () => { go(c.id, h.id); open(); } }); } loaded.value = true; } while (again); })().finally(() => { running = null; }); return running;
}
export const loadPeople = async (id: string): Promise<void> => { const p = await rpc<{ members: ClubPerson[]; banned: { id: string; name: string }[] }>("gn_club_people", { p_club: id }); people.value = { ...people.value, [id]: p }; };
export async function loadDirects(): Promise<void> { const was = new Map(directs.value.map((d) => [d.id, d.unread])), next = await rpc<Direct[]>("gn_conversations"); directs.value = next; if (S.panel.value !== "people" && !looking()) for (const d of next) if (d.unread > (was.get(d.id) ?? 0)) { sound("chime"); S.toast(`${d.name} sent you a message.`, "info", { label: "Open", run: () => { goDirect({ id: d.id, name: d.name }); open(); } }); break; } }
let soon: ReturnType<typeof setTimeout> | undefined; const later = () => { clearTimeout(soon); soon = setTimeout(() => void loadClubs().catch(() => {}), 350); };

// ---- One channel --------------------------------------------------------------------------------

const EMPTY: Feed = { lines: [], more: true, pending: [], error: null, from: 0 };
const feed = (id: string): Feed => feeds.value[id] ?? EMPTY, put = (id: string, p: Partial<Feed>): void => { feeds.value = { ...feeds.value, [id]: { ...feed(id), ...p } }; };
export async function refresh(id: string): Promise<void> {
  try { const page = await rpc<Line[]>("gn_club_messages", { p_channel: id, p_limit: PAGE }), f = feed(id), whole = page.length < PAGE, gap = f.lines.length > 0 && !whole && Math.min(...page.map((l) => l.id)) > f.lines.at(-1)!.id; put(id, { lines: merge(gap ? [] : f.lines, page, whole), more: whole ? false : gap || !f.lines.length ? true : f.more, pending: f.pending.filter((p) => !page.some((l) => l.key === p.key)), error: null }); }
  catch (e) { put(id, { error: (e as Error).message }); }
}
export async function openChannel(h: Channel): Promise<void> { put(h.id, { from: h.read }); await refresh(h.id); }
export async function older(id: string): Promise<void> { const f = feed(id); if (!f.more || !f.lines.length) return; const page = await rpc<Line[]>("gn_club_messages", { p_channel: id, p_before: f.lines[0]!.id, p_limit: PAGE }), now = feed(id); put(id, { lines: [...page.filter((l) => !now.lines.some((x) => x.id === l.id)).reverse(), ...now.lines], more: page.length === PAGE }); }
/** Something about one older message changed, outside the newest page. */
async function one(channelId: string, id: number): Promise<void> { const [l] = await rpc<Line[]>("gn_club_messages", { p_channel: channelId, p_before: id + 1, p_limit: 1 }), f = feed(channelId); put(channelId, { lines: f.lines.flatMap((x) => (x.id !== id ? [x] : l?.id === id ? [l] : [])) }); }
const changed = (channelId: string, id: number): void => { const ls = feed(channelId).lines, k = ls.findIndex((l) => l.id === id); if (k >= 0 && k < ls.length - PAGE + 5) void one(channelId, id).catch(() => {}); else void refresh(channelId); };

const seen = new Map<string, number>();
export function markSeen(h: string): void { const last = feed(h).lines.at(-1)?.id ?? 0; if (!looking() || last <= (seen.get(h) ?? 0)) return; seen.set(h, last); clubs.value = clubs.value.map((c) => (c.channels.some((x) => x.id === h && (x.unread || x.read < last)) ? { ...c, channels: c.channels.map((x) => (x.id === h ? { ...x, unread: 0, pings: 0, read: last } : x)) } : c)); void rpc("gn_club_seen", { p_channel: h, p_id: last }).catch(() => seen.delete(h)); }

const clubOf = (h: string): string => clubs.value.find((c) => c.channels.some((x) => x.id === h))?.id ?? "";
const nudge = (what: Nudge, h: string | null, id: number | null = null, c = h ? clubOf(h) : ""): void => { if (c) hub.send({ t: "nudge", what, club: c, channel: h, id }); };
export async function send(h: string, body: string, reply: Line | null, key: string = crypto.randomUUID()): Promise<void> {
  put(h, { pending: [...feed(h).pending.filter((p) => p.key !== key), { key, body, reply, failed: null }] });
  try { const l = await rpc<Line>("gn_club_send", { p_channel: h, p_key: key, p_body: body, p_reply: reply?.id ?? null }); put(h, { lines: [...feed(h).lines.filter((x) => x.id !== l.id), l].sort((a, b) => a.id - b.id), pending: feed(h).pending.filter((p) => p.key !== key) }); nudge("message", h, l.id); }
  catch (e) { put(h, { pending: feed(h).pending.map((p) => (p.key === key ? { ...p, failed: (e as Error).message } : p)) }); }
}
export const discard = (h: string, key: string): void => put(h, { pending: feed(h).pending.filter((p) => p.key !== key) });
const act = async (l: Line, name: string, args: Record<string, unknown>): Promise<void> => { try { await rpc(name, { p_id: l.id, ...args }); nudge("change", l.channel, l.id); } catch (e) { S.say(e); } changed(l.channel, l.id); };
export const edit = (l: Line, body: string): Promise<void> => act(l, "gn_club_edit", { p_body: body });
export const erase = (l: Line): Promise<void> => act(l, "gn_club_erase", {});
export const pin = (l: Line, on: boolean): Promise<void> => act(l, "gn_club_pin", { p_pin: on });
export function react(l: Line, emoji: string, on: boolean): Promise<void> { const has = l.reactions.find((r) => r.emoji === emoji), next = on ? (has ? l.reactions.map((r) => (r === has ? { ...r, n: r.n + (r.mine ? 0 : 1), mine: true } : r)) : [...l.reactions, { emoji, n: 1, mine: true }]) : l.reactions.map((r) => (r === has ? { ...r, n: r.n - (r.mine ? 1 : 0), mine: false } : r)).filter((r) => r.n > 0); put(l.channel, { lines: feed(l.channel).lines.map((x) => (x.id === l.id ? { ...x, reactions: next } : x)) }); return act(l, "gn_club_react", { p_emoji: emoji, p_on: on }); }
let typed = 0; export function typing(h: string): void { if (Date.now() - typed < 2500) return; typed = Date.now(); hub.send({ t: "typing", club: clubOf(h), channel: h }); }

// ---- Changing a club ----------------------------------------------------------------------------

/** Run a change, then bring everybody's list up to date. */
export async function change<T>(c: string, name: string, args: Record<string, unknown>, about: { user?: string; people?: boolean } = {}): Promise<T> { const r = await rpc<T>(name, args); nudge("club", null, null, c); if (about.user) hub.send({ t: "recheck", club: c, user: about.user }); await loadClubs(); if (about.people || about.user) await loadPeople(c); return r; }
/** Arriving in a club, by invite or because it is open. */
export async function arrive(by: { code: string } | { club: string }): Promise<void> { const id = await rpc<string>("gn_join_club", "code" in by ? { p_code: by.code } : { p_club: by.club }); await loadClubs(); await hub.renew(); go(id); nudge("club", null, null, id); }
export async function make(key: string, name: string, about: string, colour: string, isOpen: boolean): Promise<void> { const id = await rpc<string>("gn_create_club", { p_key: key, p_name: name, p_about: about, p_colour: colour, p_open: isOpen }); await loadClubs(); await hub.renew(); go(id); }
export async function part(c: string): Promise<void> { if (voiceAt.value?.club === c) leaveVoice(); await rpc("gn_leave_club", { p_club: c }); nudge("club", null, null, c); go(null); await loadClubs(); await hub.renew(); }
export const inviteLink = async (c: string, days: number, uses: number | null): Promise<string> => `${location.origin}/?club=${await rpc<string>("gn_make_club_invite", { p_club: c, p_days: days, p_uses: uses })}`;

// ---- Direct messages ----------------------------------------------------------------------------

export async function loadTalk(id: string): Promise<void> { const me = S.user.value!.id, cols = "id,sender,body,created_at", [a, b] = await Promise.all([rows<DirectLine>("gn_messages", cols, { sender: id, recipient: me }, "id", 100), rows<DirectLine>("gn_messages", cols, { sender: me, recipient: id }, "id", 100)]); talks.value = { ...talks.value, [id]: [...a, ...b].sort((x, y) => x.id - y.id) }; if (looking() && directs.value.some((d) => d.id === id && d.unread)) { directs.value = directs.value.map((d) => (d.id === id ? { ...d, unread: 0 } : d)); void rpc("gn_read_messages", { p_from: id }).catch(() => {}); } }
export async function tell(id: string, body: string): Promise<void> { await rpc("gn_send_message", { p_to: id, p_body: body }); hub.send({ t: "direct", to: id }); await Promise.all([loadTalk(id), loadDirects()]); }

// ---- Voice --------------------------------------------------------------------------------------

export const voiceOn = signal(false), voiceAt = signal<{ club: string; channel: string } | null>(null), muted = signal(false), deaf = signal(false), joining = signal<string | null>(null), quietFor = signal<Set<string>>(new Set());
const heard = signal<Set<number>>(new Set());
export const hub = new HubLink({ ticket: () => rpc<string>("gn_hub_ticket"), onMessage: hear, onLink: (l) => { live.value = l; if (l) { if (loaded.value) { void loadClubs().catch(() => {}); if (channel.value && feeds.value[channel.value.id]) void refresh(channel.value.id); } if (voiceAt.value) { voice.reset(); speak(); } } else { online.value = new Set(); speakers.value = []; voice.reset(); } } });
export const voice = new Voice(() => hub.id, (to, data) => hub.send({ t: "signal", to, data }), voiceOn, heard);
let before = () => {}; /** Set by the page: ends island voice, so nobody is heard twice. */
export function onVoice(f: () => void): void { before = f; }
const speak = (): boolean => { const v = voiceAt.value; return !!v && hub.send({ t: "speak", ...v, muted: muted.value, deaf: deaf.value }); };
export async function joinVoice(c: string, h: string): Promise<void> {
  if (voiceAt.value?.channel === h || joining.value) return; if (!hub.live) return S.toast("The live connection is down. Voice works again when it is back.", "bad"); joining.value = h; before();
  try { if (!voiceOn.value) await voice.start(); voice.mute(muted.value || deaf.value); voice.reset(); voiceAt.value = { club: c, channel: h }; speak(); sound("pop"); }
  catch { S.toast("The microphone could not be used. Allow it in your browser and try again.", "bad"); } joining.value = null;
}
export function leaveVoice(): void { if (!voiceAt.value && !voiceOn.value) return; hub.send({ t: "quiet" }); voiceAt.value = null; voice.stop(); voice.reset(); sound("remove"); }
export function setMuted(m: boolean): void { muted.value = m; if (!m) deaf.value = false; voice.mute(m); speak(); volumes(); }
export function setDeaf(d: boolean): void { deaf.value = d; voice.mute(d || muted.value); speak(); volumes(); }
export function volumes(): void { for (const s of speakers.value) voice.hear(s.id, 0, deaf.value || quietFor.value.has(s.user)); }
function settle(): void { const v = voiceAt.value; for (const s of speakers.value) if (s.id !== hub.id && v && s.channel === v.channel) { if (!heard.value.has(s.id)) voice.present(s.id, true); } else if (heard.value.has(s.id)) voice.present(s.id, false); for (const id of heard.value) if (!speakers.value.some((s) => s.id === id)) voice.present(id, false); volumes(); }

// ---- What the hub says --------------------------------------------------------------------------

function hear(m: HubServerMessage): void {
  switch (m.t) {
    case "welcome": online.value = new Set(m.online); speakers.value = m.speakers; settle(); return;
    case "online": { const s = new Set(online.value); if (m.on) s.add(m.user); else s.delete(m.user); online.value = s; return; }
    case "speaker": { const fresh = !speakers.value.some((s) => s.id === m.speaker.id); speakers.value = [...speakers.value.filter((s) => s.id !== m.speaker.id), m.speaker].sort((a, b) => a.id - b.id); if (fresh && m.speaker.channel === voiceAt.value?.channel && m.speaker.id !== hub.id) sound("pop"); settle(); return; }
    case "quiet": if (m.id === hub.id && voiceAt.value) { const s = speakers.value.find((x) => x.id === m.id); if (s?.channel === voiceAt.value.channel) { voiceAt.value = null; voice.stop(); voice.reset(); S.toast("You left the voice channel."); } } speakers.value = speakers.value.filter((s) => s.id !== m.id); settle(); return;
    case "signal": void voice.signal(m.from, m.data); return;
    case "typing": { if (m.user === S.user.value?.id) return; typists.value = { ...typists.value, [m.channel]: { ...typists.value[m.channel], [m.user]: Date.now() + 5000 } }; setTimeout(() => { const t = { ...typists.value[m.channel] }; if ((t[m.user] ?? 0) <= Date.now()) { delete t[m.user]; typists.value = { ...typists.value, [m.channel]: t }; } }, 5100); return; }
    case "nudge": if (m.what === "club") { later(); if (people.value[m.club]) void loadPeople(m.club).catch(() => {}); return; } if (!m.channel) return; { const here = looking() && channel.value?.id === m.channel; if (m.what === "message") { typists.value = { ...typists.value, [m.channel]: {} }; if (here || feeds.value[m.channel]) void refresh(m.channel); if (!here) later(); } else if (feeds.value[m.channel]) { if (m.id) changed(m.channel, m.id); else void refresh(m.channel); } } return;
    case "direct": void loadDirects().then(() => (at.value.direct?.id === m.from ? loadTalk(m.from) : undefined)).catch(() => {}); return;
    case "refused": S.toast(m.reason, "bad"); if (voiceAt.value && !speakers.value.some((s) => s.id === hub.id && s.channel === voiceAt.value!.channel)) { voiceAt.value = null; voice.stop(); voice.reset(); } return;
    case "bye": if (m.reason === "version") S.toast("The game was updated. Reload the page to go on.", "info", { label: "Reload", run: () => location.reload() }, 0); return;
  }
}
let poll: ReturnType<typeof setInterval> | undefined;
/** Once signed in. The slow check catches anything a dropped connection missed. */
export async function start(): Promise<void> { hub.start(); clearInterval(poll); poll = setInterval(() => { if (document.visibilityState !== "visible") return; void loadClubs().catch(() => {}); if (!hub.live && looking() && channel.value) void refresh(channel.value.id); }, 45_000); await Promise.all([loadClubs(), loadDirects()]).catch((e) => { if (!(e as ApiError).offline) console.warn("Clubs:", (e as Error).message); }); }
/** Deletes a club for everyone. The others hear of it before the server forgets who was in it. */
export async function end(c: string, name: string): Promise<void> { await rpc("gn_delete_club", { p_club: c, p_name: name }); if (voiceAt.value?.club === c) leaveVoice(); nudge("club", null, null, c); go(null); await loadClubs(); await hub.renew(); }
