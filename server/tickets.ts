/** Reads the statements the database signs about who somebody is. See gn_ticket in the migrations. */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Look } from "../shared/net/protocol.ts";
export interface Ticket { island: string; user: string | null; name: string | null; look: Look; rank: number; moderator: boolean; developer: boolean; main: boolean; muted: boolean; expires: number }

export function readTicket(ticket: unknown, secret: string, now = Date.now()): Ticket | null {
  if (typeof ticket !== "string" || ticket.length > 60000 || !secret) return null;
  const dot = ticket.lastIndexOf("."), body = Buffer.from(ticket.slice(0, dot), "base64"), mac = Buffer.from(ticket.slice(dot + 1), "hex"), want = createHmac("sha256", secret).update(body).digest();
  if (mac.length !== want.length || !timingSafeEqual(mac, want)) return null;
  const c = JSON.parse(body.toString("utf8")) as Record<string, any>;
  if (typeof c.e !== "number" || c.e * 1000 < now) return null;
  return { island: c.i, user: c.u ?? null, name: c.n ?? null, look: c.l ?? {}, rank: c.k, moderator: !!c.m, developer: !!c.d, main: !!c.o, muted: !!c.q, expires: c.e * 1000 };
}
