/**
 * One island while people are on it. The room decides who may do what from their signed ticket and
 * passes messages on. It stores nothing: clients save through the database, which checks every right again.
 */
import * as Y from "yjs";
import { EMOTES, RATE, rankOf, type ClientMessage, type LandPatch, type Look, type Peer, type Pose, type ServerMessage } from "../shared/net/protocol.ts";
import { cleanObject, UUID, type ObjectData } from "../shared/world/objects.ts";
import { inPublicPlot } from "../shared/world/main.ts";
import { isCommunityBoard } from "../shared/world/community.ts";
import type { Ticket } from "./tickets.ts";

export interface Link { send(text: string): void; close(): void; buffered(): number }
export interface Member { id: number; link: Link; ticket: Ticket; peer: Peer; moved: boolean; chat: number[]; edits: number; window: number; texts: Set<string>; voice: boolean; graceUntil: number }
interface TextRoom { doc: Y.Doc; members: Set<number>; last: number }
const KEEP = 180_000, DOC_MAX = 1_600_000;
const num = (v: unknown, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : 0);
export const cleanPose = (p: unknown): Pose => { const a = Array.isArray(p) ? p : []; return [num(a[0], -1000, 1000), num(a[1], -100, 1000), num(a[2], -1000, 1000), num(a[3], -1e4, 1e4), num(a[4], -1.6, 1.6), num(a[5], 0, 9) | 0].map((v) => Math.round(v * 1000) / 1000) as Pose; };
export function cleanLook(l: unknown): Look { const out: Look = {}; if (l && typeof l === "object") for (const [k, v] of Object.entries(l).slice(0, 16)) if (/^[a-z]{1,16}$/.test(k) && typeof v === "string" && v.length <= 24) out[k] = v; return out; }
/** Plain text only: no control characters, no invisible direction changes. */
export const cleanText = (s: unknown, max: number): string => (typeof s === "string" ? s.replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/\n{3,}/g, "\n\n").trim().slice(0, max) : "");

export class Room {
  readonly island: string; readonly main: boolean; members = new Map<number, Member>(); host = 0;
  /** On the public island the owner of each object, so nobody can change somebody else's. */
  owners = new Map<string, string | null>();
  /** False when the owners could not be read. Nothing is relayed then, because nobody can say whose it is. */
  ownersKnown = true;
  private changed = new Map<string, { at: number; o: ObjectData | null }>(); private texts = new Map<string, { at: number; doc: unknown }>(); private land: { at: number; patch: LandPatch }[] = []; private docs = new Map<string, TextRoom>(); private next = 1;
  /** Simulated walkers, only ever on test servers and always labelled. */
  private sims: Peer[] = []; private simAt = new Map<number, [number, number, number]>(); private testing: boolean;
  constructor(island: string, main: boolean, testing = false) { this.island = island; this.main = main; this.testing = testing; }

  join(link: Link, ticket: Ticket, pose: Pose, guest: string | undefined, now = Date.now()): Member | null {
    // Signing in somewhere else moves the session there instead of leaving a ghost behind.
    if (ticket.user) for (const m of [...this.members.values()]) if (m.ticket.user === ticket.user) { this.send(m, { t: "bye", reason: "elsewhere" }); this.leave(m); m.link.close(); }
    if (this.members.size >= RATE.room) { link.send(JSON.stringify({ t: "bye", reason: "full" } satisfies ServerMessage)); link.close(); return null; }
    const id = this.next++, name = ticket.name ?? (cleanText(guest, 20) ? `${cleanText(guest, 20)} (guest)` : `Guest ${id}`);
    const m: Member = { id, link, ticket, peer: { id, user: ticket.user, name, look: cleanLook(ticket.look), rank: ticket.rank, pose: cleanPose(pose) }, moved: false, chat: [], edits: 0, window: now, texts: new Set(), voice: false, graceUntil: ticket.expires + 60_000 };
    const others = [...[...this.members.values()].map((o) => o.peer), ...this.sims]; this.members.set(id, m); this.others(m, { t: "peer", peer: m.peer }); this.elect(); this.prune(now);
    this.send(m, { t: "welcome", id, rank: ticket.rank, peers: others, host: this.host, now, voice: [...this.members.values()].filter((o) => o.voice).map((o) => o.id),
      changed: { set: [...this.changed.values()].flatMap((c) => (c.o ? [c.o] : [])), del: [...this.changed].flatMap(([k, c]) => (c.o ? [] : [k])), texts: [...this.texts].map(([k, v]) => [k, v.doc]), land: this.land.map((l) => l.patch) } });
    return m;
  }
  leave(m: Member): void { if (!this.members.delete(m.id)) return; for (const id of m.texts) this.closeText(m, id); this.all({ t: "left", id: m.id }); this.elect(); }
  /** Whoever runs this island's scripts: the most trusted person here, then whoever came first. */
  private elect(): void { if (this.main) return; let best: Member | null = null; for (const m of this.members.values()) if (!best || m.ticket.rank > best.ticket.rank) best = m; const current = this.members.get(this.host); if (current && best && current.ticket.rank === best.ticket.rank) return; const id = best?.id ?? 0; if (id !== this.host) { this.host = id; this.all({ t: "host", id }); } }
  private prune(now: number): void { for (const map of [this.changed, this.texts]) for (const [k, v] of map) if (now - v.at > KEEP) map.delete(k); this.land = this.land.filter((l) => now - l.at < KEEP); for (const [k, d] of this.docs) if (!d.members.size && now - d.last > KEEP) { d.doc.destroy(); this.docs.delete(k); } }

  mayBuild(m: Member, id: string, pos?: readonly number[]): boolean {
    if (!this.main) return m.ticket.rank >= rankOf("builder"); if (!m.ticket.user) return false;
    const owner = this.owners.get(id); if (owner !== undefined && owner !== m.ticket.user && !m.ticket.moderator) return false; return !pos || inPublicPlot(pos[0]!, pos[2]!);
  }
  mayWrite(m: Member, id: string): boolean { if (!this.main) return m.ticket.rank >= rankOf("editor"); return !!m.ticket.user && (isCommunityBoard(id) || m.ticket.moderator || this.owners.get(id) === m.ticket.user); }

  handle(m: Member, msg: ClientMessage, now = Date.now()): void {
    if (now - m.window > 10_000) { m.window = now; m.edits = 0; }
    const refuse = (what: string, reason: string) => this.send(m, { t: "refused", what, reason });
    switch (msg.t) {
      case "move": m.peer.pose = cleanPose(msg.p); m.moved = true; return;
      case "ping": return this.send(m, { t: "pong", n: num(msg.n, 0, 1e15), now });
      case "emote": if (EMOTES.includes(msg.name)) this.others(m, { t: "emote", id: m.id, name: msg.name }); return;
      case "look": m.peer.look = cleanLook(msg.look); return this.others(m, { t: "look", id: m.id, look: m.peer.look });
      case "typing": return this.others(m, { t: "typing", id: m.id });
      case "chat": {
        const text = cleanText(msg.text, 280); if (!text) return; if (!m.ticket.user) return refuse("chat", "Sign in to talk to people."); if (m.ticket.muted) return refuse("chat", "You are muted for now.");
        m.chat = m.chat.filter((t) => now - t < 10_000); if (m.chat.length >= RATE.chatPer10s) return refuse("chat", "You are sending messages too quickly."); m.chat.push(now);
        const out: ServerMessage = { t: "chat", id: m.id, user: m.ticket.user, name: m.peer.name, text, near: !!msg.near }, a = m.peer.pose;
        for (const o of this.members.values()) if (!msg.near || Math.hypot(o.peer.pose[0] - a[0], o.peer.pose[2] - a[2]) < 25) this.send(o, out); return;
      }
      case "edit": {
        if (!Array.isArray(msg.set) || !Array.isArray(msg.del) || msg.set.length + msg.del.length > 500) return refuse("edit", "Too many changes in one go."); if ((m.edits += msg.set.length + msg.del.length) > RATE.editsPer10s * 5) return refuse("edit", "Too many changes in one go.");
        const set: ObjectData[] = [], del = msg.del.filter((id) => typeof id === "string" && UUID.test(id));
        if (this.main && !this.ownersKnown) return refuse("edit", "The game server cannot check who built what right now. Your change is saved if it is yours, and others see it when they come back.");
        for (const raw of msg.set) { const o = cleanObject(raw); if (!o || !this.mayBuild(m, o.id, o.pos)) return refuse("edit", o ? "You are not allowed to change that here." : "One of the objects is not valid."); set.push(o); }
        for (const id of del) if (!this.mayBuild(m, id)) return refuse("edit", "You are not allowed to change that here.");
        for (const o of set) { o.by = this.main ? (this.owners.get(o.id) ?? m.ticket.user) : (o.by ?? m.ticket.user); if (this.main) this.owners.set(o.id, o.by); this.changed.set(o.id, { at: now, o }); } for (const id of del) { this.owners.delete(id); this.changed.set(id, { at: now, o: null }); }
        return this.others(m, { t: "edit", id: m.id, set, del });
      }
      case "drag": { if (!Array.isArray(msg.list) || msg.list.length > 200) return; const vec = (v: unknown) => Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === "number" && Number.isFinite(n)); const list = msg.list.filter((d) => (!this.main || this.ownersKnown) && d && typeof d.id === "string" && vec(d.pos) && vec(d.rot) && vec(d.scale) && this.mayBuild(m, d.id)); if (list.length) this.others(m, { t: "drag", id: m.id, list }); return; }
      case "land": {
        const p = msg.patch; if (this.main || m.ticket.rank < rankOf("builder")) return refuse("land", "You need to be a builder to shape the land.");
        const size = p?.h?.length ?? 0; if (!p || size > 16641 || p.g?.length !== size || p.c?.length !== size || !(p.w > 0 && p.w <= 129) || size % p.w || ![p.x0, p.z0, p.w, ...p.h, ...p.g, ...p.c].every(Number.isFinite) || p.x0 < 0 || p.z0 < 0 || p.x0 + p.w > 129 || p.z0 + size / p.w > 129) return refuse("land", "That change was not valid.");
        this.land.push({ at: now, patch: p }); if (this.land.length > 600) this.land.shift(); return this.others(m, { t: "land", id: m.id, patch: p });
      }
      case "select": return this.others(m, { t: "select", id: m.id, ids: (Array.isArray(msg.ids) ? msg.ids : []).filter((i) => typeof i === "string" && UUID.test(i)).slice(0, 200) });
      case "reload": if (this.main || m.ticket.rank < rankOf("coowner")) return refuse("reload", "Only the owner and co-owners can do that."); this.changed.clear(); this.texts.clear(); this.land = []; for (const d of this.docs.values()) d.doc.destroy(); this.docs.clear(); return this.all({ t: "reload", reason: cleanText(msg.reason, 80) });
      case "recheck": if (m.ticket.rank < rankOf("coowner")) return; for (const o of this.members.values()) if (o.ticket.user === msg.user) { o.graceUntil = Math.min(o.graceUntil, now + 12_000); this.send(o, { t: "recheck" }); } return;
      case "text": if (!UUID.test(msg.id) || !this.mayWrite(m, msg.id)) return refuse("text", "You need to be an editor to write here."); if (JSON.stringify(msg.doc ?? null).length > 400_000) return refuse("text", "This text is too long."); this.texts.set(msg.id, { at: now, doc: msg.doc }); return this.others(m, { t: "text", id: msg.id, doc: msg.doc });
      case "yopen": {
        if (!UUID.test(msg.id)) return; if (!this.mayWrite(m, msg.id)) return refuse("text", "You need to be an editor to write here."); let d = this.docs.get(msg.id);
        if (!d) { if (this.docs.size >= 200) return refuse("text", "Too many texts are open on this island."); this.docs.set(msg.id, (d = { doc: new Y.Doc(), members: new Set(), last: now })); if (!this.apply(d, msg.state)) { this.docs.delete(msg.id); return refuse("text", "This text could not be opened."); } }
        d.members.add(m.id); m.texts.add(msg.id); d.last = now; return this.send(m, { t: "ystate", id: msg.id, state: Buffer.from(Y.encodeStateAsUpdate(d.doc)).toString("base64") });
      }
      case "y": { const d = this.docs.get(msg.id); if (!d?.members.has(m.id) || !this.mayWrite(m, msg.id)) return refuse("text", "You can no longer write here."); if (!this.apply(d, msg.u)) return refuse("text", "That change could not be merged."); d.last = now; for (const id of d.members) if (id !== m.id) this.send(this.members.get(id)!, { t: "y", id: msg.id, u: msg.u }); return; }
      case "yaware": { const d = this.docs.get(msg.id); if (d?.members.has(m.id) && typeof msg.u === "string" && msg.u.length < 20000) for (const id of d.members) if (id !== m.id) this.send(this.members.get(id)!, { t: "yaware", id: msg.id, u: msg.u }); return; }
      case "yclose": return this.closeText(m, msg.id);
      // Interactions go to whoever runs the scripts; what the scripts do comes back to everyone.
      case "use": if (!this.main && UUID.test(msg.id)) { const h = this.members.get(this.host); if (h) this.send(h, { t: "use", id: msg.id, by: m.id }); } return;
      case "script": if (m.id === this.host && !this.main && Array.isArray(msg.m) && msg.m.length <= 400) this.others(m, { t: "script", m: msg.m }); return;
      case "restart": if (!this.main && m.ticket.rank >= rankOf("builder") && UUID.test(msg.id)) { const h = this.members.get(this.host); if (h) this.send(h, { t: "restart", id: msg.id }); } return;
      case "sim": {
        if (!this.testing || !m.ticket.developer) return refuse("sim", "Simulated players are for developers on a test server."); const want = Math.trunc(num(msg.n, 0, 40)); while (this.sims.length > want) this.all({ t: "left", id: this.sims.pop()!.id });
        while (this.sims.length < want) { const p: Peer = { id: this.next++, user: null, name: `Walker ${this.sims.length + 1}`, look: {}, rank: 1, pose: [...m.peer.pose], sim: true }; this.sims.push(p); this.simAt.set(p.id, [m.peer.pose[0], m.peer.pose[1], m.peer.pose[2]]); this.all({ t: "peer", peer: p }); } return;
      }
      case "voice": m.voice = !!msg.on && !!m.ticket.user && !m.ticket.muted; return this.all({ t: "voice", id: m.id, on: m.voice });
      case "signal": { const o = this.members.get(msg.to); if (o?.voice && m.voice && JSON.stringify(msg.data ?? null).length < 20000) this.send(o, { t: "signal", from: m.id, data: msg.data }); return; }
    }
  }
  renew(m: Member, t: Ticket): void { if (t.island !== this.island || t.user !== m.ticket.user) return; const was = m.ticket.rank; m.ticket = t; m.graceUntil = t.expires + 60_000; if (was !== t.rank) { m.peer.rank = t.rank; this.all({ t: "rank", id: m.id, rank: t.rank }); this.elect(); } }
  private apply(d: TextRoom, update: unknown): boolean { if (typeof update !== "string" || update.length > DOC_MAX) return false; try { if (update) Y.applyUpdate(d.doc, Buffer.from(update, "base64")); return true; } catch { return false; } }
  private closeText(m: Member, id: string): void { m.texts.delete(id); const d = this.docs.get(id); if (d) { d.members.delete(m.id); d.last = Date.now(); } }

  /** Called fifteen times a second. Movement goes out as one message, and people far away update less often. */
  tick(n: number, now = Date.now()): void {
    if (this.sims.length && this.members.size) { const list = this.sims.map((p, i) => { const c = this.simAt.get(p.id)!, a = now / 2600 + i * 1.3, r = 3 + (i % 6) * 1.1; p.pose = [c[0] + Math.cos(a) * r, c[1], c[2] + Math.sin(a) * r, -a - Math.PI, 0, 1]; return [p.id, ...p.pose] as [number, ...Pose]; }); this.all({ t: "moves", list }); }
    const moved = [...this.members.values()].filter((m) => m.moved);
    if (moved.length) for (const m of this.members.values()) { if (m.link.buffered() > 500_000) continue; const a = m.peer.pose, list = moved.filter((o) => o !== m && (Math.hypot(o.peer.pose[0] - a[0], o.peer.pose[2] - a[2]) < 90 || (o.id + n) % 5 === 0)).map((o) => [o.id, ...o.peer.pose] as [number, ...Pose]); if (list.length) this.send(m, { t: "moves", list }); }
    for (const m of moved) m.moved = false;
    if (n % 15 === 0) for (const m of [...this.members.values()]) if (m.graceUntil < now) { this.send(m, { t: "bye", reason: "ticket" }); this.leave(m); m.link.close(); }
    if (n % 900 === 0) this.prune(now);
  }
  send(m: Member, msg: ServerMessage): void { m.link.send(JSON.stringify(msg)); }
  all(msg: ServerMessage): void { const s = JSON.stringify(msg); for (const m of this.members.values()) m.link.send(s); }
  others(from: Member, msg: ServerMessage): void { const s = JSON.stringify(msg); for (const m of this.members.values()) if (m !== from) m.link.send(s); }
}
