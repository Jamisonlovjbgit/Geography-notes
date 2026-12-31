/**
 * Everyone who is signed in, wherever they are walking. Shows clubs who is around, typing and talking, and
 * passes on nudges that something is worth fetching. Like a room, it trusts only signed tickets and stores
 * nothing. It never sees what people write.
 */
import type { WebSocket } from "ws";
import { HUB, VERSION, type HubClientMessage, type HubServerMessage, type Speaker } from "../shared/net/protocol.ts";
import { UUID } from "../shared/world/objects.ts";
import { readHubTicket, type HubTicket } from "./tickets.ts";
import type { Link } from "./room.ts";

export interface HubMember { id: number; link: Link; ticket: HubTicket; speaking: Speaker | null; nudges: number; window: number; graceUntil: number }
const isId = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

export class Hub {
  members = new Map<number, HubMember>(); private users = new Map<string, Set<HubMember>>(); private next = 1;

  join(link: Link, ticket: HubTicket, now = Date.now()): HubMember {
    const mine = [...(this.users.get(ticket.user) ?? [])]; if (mine.length >= HUB.perUser) this.drop(mine[0]!, "elsewhere");
    const m: HubMember = { id: this.next++, link, ticket, speaking: null, nudges: 0, window: now, graceUntil: ticket.expires + 60_000 }; this.members.set(m.id, m);
    this.shift(ticket.user, () => { this.users.set(ticket.user, (this.users.get(ticket.user) ?? new Set()).add(m)); }); this.welcome(m); return m;
  }
  leave(m: HubMember): void {
    if (!this.members.delete(m.id)) return; this.quiet(m);
    this.shift(m.ticket.user, () => { const all = this.users.get(m.ticket.user)!; all.delete(m); if (!all.size) this.users.delete(m.ticket.user); });
  }
  /** A new ticket can mean a new club, a lost one, or a changed role. */
  renew(m: HubMember, t: HubTicket): void {
    if (t.user !== m.ticket.user) return; const same = [...t.clubs.keys()].sort().join() === [...m.ticket.clubs.keys()].sort().join();
    this.shift(t.user, () => { m.ticket = t; m.graceUntil = t.expires + 60_000; }); if (m.speaking && (!t.clubs.has(m.speaking.club) || t.muted)) this.quiet(m); if (!same) this.welcome(m);
  }

  /** Whether one person may see another online: a shared club, or friends, and the other one's own setting. */
  private sees(viewer: string, other: string): boolean {
    const v = this.ticket(viewer), o = this.ticket(other); if (!v || !o || viewer === other || o.seenBy === "nobody") return false;
    if (o.friends.has(viewer)) return true; if (o.seenBy === "friends") return false; for (const c of o.clubs.keys()) if (v.clubs.has(c)) return true; return false;
  }
  /** The newest ticket of somebody who may have several windows open. */
  private ticket(user: string): HubTicket | null { let best: HubTicket | null = null; for (const m of this.users.get(user) ?? []) if (!best || m.ticket.expires >= best.expires) best = m.ticket; return best; }
  /** Make a change to one person and tell only those for whom the answer to "are they online" became different. */
  private shift(user: string, change: () => void): void {
    const before = new Set([...this.users.keys()].filter((v) => this.sees(v, user))); change();
    for (const v of this.users.keys()) { const now = this.sees(v, user); if (now !== before.has(v)) this.tell(v, { t: "online", user, on: now }); }
  }
  private welcome(m: HubMember): void { const speakers = [...this.members.values()].flatMap((o) => (o.speaking && m.ticket.clubs.has(o.speaking.club) ? [o.speaking] : [])); this.send(m, { t: "welcome", id: m.id, online: [...this.users.keys()].filter((u) => this.sees(m.ticket.user, u)), speakers }); }
  private quiet(m: HubMember): void { const s = m.speaking; if (!s) return; m.speaking = null; this.club(s.club, { t: "quiet", id: m.id }); this.send(m, { t: "quiet", id: m.id }); }

  handle(m: HubMember, msg: HubClientMessage, now = Date.now()): void {
    if (now - m.window > 10_000) { m.window = now; m.nudges = 0; }
    const refuse = (reason: string) => this.send(m, { t: "refused", reason }), inside = (club: unknown): club is string => typeof club === "string" && m.ticket.clubs.has(club), busy = () => ++m.nudges > HUB.nudgesPer10s;
    switch (msg.t) {
      case "ping": return this.send(m, { t: "pong" });
      case "typing": if (inside(msg.club) && isId(msg.channel) && !m.ticket.muted && !busy()) this.club(msg.club, { t: "typing", club: msg.club, channel: msg.channel, user: m.ticket.user }, m); return;
      case "nudge": if (inside(msg.club) && (msg.what === "message" || msg.what === "change" || msg.what === "club") && (msg.channel === null || isId(msg.channel)) && !busy()) this.club(msg.club, { t: "nudge", what: msg.what, club: msg.club, channel: msg.channel, id: Number.isSafeInteger(msg.id) ? msg.id : null }, m); return;
      case "direct": if (isId(msg.to) && !busy()) { this.tell(msg.to, { t: "direct", from: m.ticket.user }); for (const o of this.users.get(m.ticket.user) ?? []) if (o !== m) this.send(o, { t: "direct", from: msg.to }); } return;
      // After removing somebody or changing their role: they must show a fresh ticket soon or lose the connection.
      case "recheck": if ((m.ticket.clubs.get(msg.club) ?? 0) >= 2 && !busy()) for (const o of this.users.get(msg.user) ?? []) if (o.ticket.clubs.has(msg.club)) { o.graceUntil = Math.min(o.graceUntil, now + 12_000); this.send(o, { t: "recheck" }); } return;
      case "speak": {
        if (!inside(msg.club) || !isId(msg.channel)) return refuse("That channel is not open to you."); if (m.ticket.muted) return refuse("You are muted for now.");
        const was = m.speaking, muted = !!msg.muted || !!msg.deaf; if (was?.channel === msg.channel && was.club === msg.club) { if (busy()) return; m.speaking = { ...was, muted, deaf: !!msg.deaf }; return this.club(was.club, { t: "speaker", speaker: m.speaking }); }
        const there = [...this.members.values()].filter((o) => o.speaking?.club === msg.club && o.speaking.channel === msg.channel && o.ticket.user !== m.ticket.user); if (there.length >= HUB.voice) return refuse(`This voice channel is full. It holds ${HUB.voice}.`); if (busy()) return;
        // One voice each: joining from another window moves it there.
        for (const o of this.users.get(m.ticket.user) ?? []) this.quiet(o); m.speaking = { id: m.id, user: m.ticket.user, name: m.ticket.name, club: msg.club, channel: msg.channel, muted, deaf: !!msg.deaf }; return this.club(msg.club, { t: "speaker", speaker: m.speaking });
      }
      case "quiet": return this.quiet(m);
      case "signal": { const o = this.members.get(msg.to), a = m.speaking, b = o?.speaking; if (o && a && b && a.club === b.club && a.channel === b.channel && JSON.stringify(msg.data ?? null).length < 20_000) this.send(o, { t: "signal", from: m.id, data: msg.data }); return; }
    }
  }
  /** Let go of anyone whose ticket ran out without a new one. */
  sweep(now = Date.now()): void { for (const m of [...this.members.values()]) if (m.graceUntil < now) this.drop(m, "ticket"); }
  close(): void { for (const m of this.members.values()) this.send(m, { t: "bye", reason: "restart" }); }
  drop(m: HubMember, reason: Extract<HubServerMessage, { t: "bye" }>["reason"]): void { this.send(m, { t: "bye", reason }); this.leave(m); m.link.close(); }
  private send(m: HubMember, msg: HubServerMessage): void { m.link.send(JSON.stringify(msg)); }
  private tell(user: string, msg: HubServerMessage): void { for (const m of this.users.get(user) ?? []) this.send(m, msg); }
  private club(club: string, msg: HubServerMessage, except?: HubMember): void { const s = JSON.stringify(msg); for (const m of this.members.values()) if (m !== except && m.ticket.clubs.has(club)) m.link.send(s); }
}

export function acceptHub(ws: WebSocket, hub: Hub, secret: string): void {
  let member: HubMember | null = null, bytes = 0, since = Date.now(), alive = true;
  const link: Link = { send: (s) => { if (ws.readyState === ws.OPEN) ws.send(s); }, close: () => ws.close(), buffered: () => ws.bufferedAmount }, bye = (reason: "ticket" | "version" | "flood") => { link.send(JSON.stringify({ t: "bye", reason } satisfies HubServerMessage)); ws.close(); };
  const timer = setTimeout(() => { if (!member) ws.close(); }, 10_000), beat = setInterval(() => { if (!alive) return ws.terminate(); alive = false; ws.ping(); }, 20_000); ws.on("pong", () => (alive = true));
  ws.on("message", (data, binary) => {
    if (binary) return; const now = Date.now(); if (now - since > 10_000) { since = now; bytes = 0; } if ((bytes += (data as Buffer).length) > HUB.bytesPer10s) return bye("flood");
    let m: HubClientMessage; try { m = JSON.parse(String(data)) as HubClientMessage; } catch { return; } if (!m || typeof m !== "object") return;
    try {
      if (!member) { if (m.t !== "join") return; if (m.v !== VERSION) return bye("version"); const t = readHubTicket(m.ticket, secret); if (!t) return bye("ticket"); member = hub.join(link, t); }
      else if (m.t === "ticket") { const t = readHubTicket(m.ticket, secret); if (t) hub.renew(member, t); } else hub.handle(member, m);
    } catch (e) { console.error(`Hub message "${m.t}" failed:`, e); }
  });
  ws.on("error", () => ws.terminate()); ws.on("close", () => { clearTimeout(timer); clearInterval(beat); if (member) hub.leave(member); });
}
