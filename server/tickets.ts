/** Reads the statements the database signs about who somebody is. See gn_ticket in the migrations. */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Look } from "../shared/net/protocol.ts";
export interface Ticket { island: string; user: string | null; name: string | null; look: Look; rank: number; moderator: boolean; developer: boolean; main: boolean; muted: boolean; expires: number }

/** What a signed statement says, or null when it is forged, altered or too old. */
function verify(ticket: unknown, secret: string, now: number): Record<string, any> | null {
  if (typeof ticket !== "string" || ticket.length > 60000 || !secret) return null;
  const dot = ticket.lastIndexOf("."), body = Buffer.from(ticket.slice(0, dot), "base64"), mac = Buffer.from(ticket.slice(dot + 1), "hex"), want = createHmac("sha256", secret).update(body).digest();
  if (mac.length !== want.length || !timingSafeEqual(mac, want)) return null;
  const c = JSON.parse(body.toString("utf8")) as Record<string, any>;
  return typeof c.e !== "number" || c.e * 1000 < now ? null : c;
}
export function readTicket(ticket: unknown, secret: string, now = Date.now()): Ticket | null {
  const c = verify(ticket, secret, now); if (!c || typeof c.i !== "string") return null; // a hub ticket opens no island
  return { island: c.i, user: c.u ?? null, name: c.n ?? null, look: c.l ?? {}, rank: c.k, moderator: !!c.m, developer: !!c.d, main: !!c.o, muted: !!c.q, expires: c.e * 1000 };
}

/** For the hub: who somebody is and which clubs they are in. See gn_hub_ticket. */
export interface HubTicket { user: string; name: string; clubs: Map<string, number>; muted: boolean; seenBy: "everyone" | "friends" | "nobody"; friends: Set<string>; expires: number }
export function readHubTicket(ticket: unknown, secret: string, now = Date.now()): HubTicket | null {
  const c = verify(ticket, secret, now); if (!c || c.h !== true || typeof c.u !== "string") return null;
  return { user: c.u, name: c.n, clubs: new Map(c.c), muted: !!c.q, seenBy: c.s, friends: new Set(c.f), expires: c.e * 1000 };
}
