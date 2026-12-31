import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import WebSocket from "ws";
import { freshDb, MAIN } from "../sql/helpers.ts";
import { startServer, type GameServer } from "../../server/index.ts";
import { Hub } from "../../server/hub.ts";
import { readHubTicket, readTicket, type HubTicket } from "../../server/tickets.ts";
import { HUB, type HubClientMessage, type HubServerMessage } from "../../shared/net/protocol.ts";

const A = randomUUID(), B = randomUUID(), CLUB = randomUUID(), OTHER = randomUUID(), VOICE = randomUUID();
const ticket = (user: string, clubs: [string, number][], over: Partial<HubTicket> = {}): HubTicket => ({ user, name: user.slice(0, 4), clubs: new Map(clubs), muted: false, seenBy: "everyone", friends: new Set(), expires: Date.now() + 180_000, ...over });
function enter(hub: Hub, t: HubTicket) { const log: HubServerMessage[] = []; let open = true; const m = hub.join({ send: (s) => log.push(JSON.parse(s)), close: () => { open = false; }, buffered: () => 0 }, t); return { m, log, take: (k: string) => log.splice(0).filter((x) => x.t === k) as any[], do: (x: HubClientMessage, now?: number) => hub.handle(m, x, now), get open() { return open; } }; }

describe("the hub", () => {
  it("shows people of the same club to each other, and nobody else", () => {
    const h = new Hub(), a = enter(h, ticket(A, [[CLUB, 1]])), b = enter(h, ticket(B, [[CLUB, 1]])), s = enter(h, ticket(randomUUID(), [[OTHER, 1]])); expect(a.take("online")).toEqual([{ t: "online", user: B, on: true }]); expect(b.take("welcome")[0].online).toEqual([A]); expect(s.take("welcome")[0].online).toEqual([]);
    const b2 = enter(h, ticket(B, [[CLUB, 1]])); expect(a.take("online")).toEqual([]); h.leave(b2.m); expect(a.take("online")).toEqual([]); h.leave(b.m); expect(a.take("online")).toEqual([{ t: "online", user: B, on: false }]); expect(s.log).toEqual([]);
  });
  it("respects who somebody lets see them", () => { const h = new Hub(), a = enter(h, ticket(A, [[CLUB, 1]])); enter(h, ticket(B, [[CLUB, 1]], { seenBy: "nobody" })); enter(h, ticket(randomUUID(), [[CLUB, 1]], { seenBy: "friends" })); expect(a.take("online")).toEqual([]); const f = randomUUID(); enter(h, ticket(f, [], { seenBy: "friends", friends: new Set([A]) })); expect(a.take("online")).toEqual([{ t: "online", user: f, on: true }]); });
  it("passes nudges and typing inside the club only", () => {
    const h = new Hub(), a = enter(h, ticket(A, [[CLUB, 1]])), b = enter(h, ticket(B, [[CLUB, 1]])), s = enter(h, ticket(randomUUID(), [[OTHER, 1]])); for (const x of [a, b, s]) x.log.length = 0;
    a.do({ t: "nudge", what: "message", club: CLUB, channel: VOICE, id: 7 }); a.do({ t: "typing", club: CLUB, channel: VOICE }); s.do({ t: "nudge", what: "message", club: CLUB, channel: VOICE, id: 8 }); s.do({ t: "typing", club: CLUB, channel: VOICE }); expect(b.log).toEqual([{ t: "nudge", what: "message", club: CLUB, channel: VOICE, id: 7 }, { t: "typing", club: CLUB, channel: VOICE, user: A }]); expect(a.log).toEqual([]); expect(s.log).toEqual([]);
    b.log.length = 0; for (let i = 0; i < 100; i++) a.do({ t: "nudge", what: "change", club: CLUB, channel: null, id: null }); expect(b.log.length).toBeLessThanOrEqual(HUB.nudgesPer10s);
  });
  it("lets only people in the same voice channel reach each other", () => {
    const h = new Hub(), a = enter(h, ticket(A, [[CLUB, 1]])), b = enter(h, ticket(B, [[CLUB, 1]])), s = enter(h, ticket(randomUUID(), [[OTHER, 1]])), v = { club: CLUB, channel: VOICE, muted: false, deaf: false }; s.do({ t: "speak", ...v }); expect(s.take("refused").length).toBe(1);
    a.do({ t: "signal", to: b.m.id, data: 1 }); a.do({ t: "speak", ...v }); a.do({ t: "signal", to: b.m.id, data: 2 }); expect(b.take("signal")).toEqual([]); b.do({ t: "speak", ...v, channel: randomUUID() }); a.do({ t: "signal", to: b.m.id, data: 3 }); expect(b.take("signal")).toEqual([]); b.do({ t: "speak", ...v }); a.do({ t: "signal", to: b.m.id, data: 4 }); expect(b.take("signal")).toEqual([{ t: "signal", from: a.m.id, data: 4 }]);
    a.log.length = 0; b.do({ t: "speak", ...v, deaf: true }); expect(a.take("speaker")[0].speaker).toMatchObject({ user: B, muted: true, deaf: true }); const b2 = enter(h, ticket(B, [[CLUB, 1]])); a.log.length = 0; b2.do({ t: "speak", ...v }); expect(a.log.map((x) => x.t)).toEqual(["quiet", "speaker"]); a.log.length = 0; h.leave(b2.m); expect(a.take("quiet")).toEqual([{ t: "quiet", id: b2.m.id }]);
  });
  it("fills up, and refuses the muted", () => { const h = new Hub(), v = { t: "speak", club: CLUB, channel: VOICE, muted: false, deaf: false } as const; for (let i = 0; i < HUB.voice; i++) enter(h, ticket(randomUUID(), [[CLUB, 1]])).do(v); const late = enter(h, ticket(A, [[CLUB, 1]])); late.do(v); expect(late.take("refused").length).toBe(1); const q = enter(h, ticket(B, [[CLUB, 1]], { muted: true })); q.do({ ...v, channel: randomUUID() }); expect(q.take("refused").length).toBe(1); });
  it("lets go of somebody who was removed", () => {
    const h = new Hub(), mod = enter(h, ticket(A, [[CLUB, 2]])), out = enter(h, ticket(B, [[CLUB, 1]])), now = Date.now(); out.do({ t: "speak", club: CLUB, channel: VOICE, muted: false, deaf: false }); out.do({ t: "recheck", club: CLUB, user: A }); expect(mod.take("recheck")).toEqual([]); mod.do({ t: "recheck", club: CLUB, user: B }, now); expect(out.take("recheck").length).toBe(1);
    h.sweep(now + 11_000); expect(out.open).toBe(true); h.renew(out.m, ticket(B, [])); expect(mod.take("quiet").length).toBe(1); mod.do({ t: "nudge", what: "message", club: CLUB, channel: VOICE, id: 1 }); expect(out.take("nudge")).toEqual([]); h.renew(out.m, ticket(B, [[CLUB, 1]])); mod.do({ t: "recheck", club: CLUB, user: B }, now); h.sweep(now + 13_000); expect(out.open).toBe(false);
  });
});

describe("connecting to it", () => {
  let w: Awaited<ReturnType<typeof freshDb>>, server: GameServer, secret: string;
  beforeAll(async () => { w = await freshDb(); secret = (await w.db.query<{ value: string }>("select value from gn_private.settings")).rows[0]!.value; server = await startServer({ env: "development", port: 0, supabaseUrl: "", supabaseKey: "", ticketSecret: secret, origins: [] }); }); afterAll(() => server.close());
  const ask = (path: string, t: string) => new Promise<any>((ok, no) => { const ws = new WebSocket(`ws://localhost:${server.port}${path}`); ws.on("error", no); ws.on("open", () => ws.send(JSON.stringify({ t: "join", v: 1, ticket: t, pose: [0, 0, 0, 0, 0, 0] }))); ws.on("message", (d) => { ok(JSON.parse(String(d))); ws.close(); }); });
  it("takes a ticket from the database, and keeps the two kinds apart", async () => {
    const ada = await w.player("Ada"), club = await w.call<string>(ada, "gn_create_club", { p_key: randomUUID(), p_name: "Maps" }), hub = await w.call<string>(ada, "gn_hub_ticket"), island = await w.call<string>(ada, "gn_ticket", { p_island: MAIN }); expect(readHubTicket(hub, secret)).toMatchObject({ user: ada, name: "Ada", clubs: new Map([[club, 4]]) }); expect(readTicket(hub, secret)).toBeNull(); expect(readHubTicket(island, secret)).toBeNull(); expect(readHubTicket(`${hub.split(".")[0]}.${"0".repeat(64)}`, secret)).toBeNull();
    expect((await ask("/hub", hub)).t).toBe("welcome"); expect(await ask("/hub", island)).toEqual({ t: "bye", reason: "ticket" }); expect(await ask("/play", hub)).toEqual({ t: "bye", reason: "ticket" });
  });
});
