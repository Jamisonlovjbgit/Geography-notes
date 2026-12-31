import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import WebSocket from "ws";
import * as Y from "yjs";
import { crate, freshDb, MAIN } from "../sql/helpers.ts";
import { rpc } from "../../server/local/db.ts";
import { createGateway } from "../../server/local/gateway.ts";
import { Room } from "../../server/room.ts";
import { startServer, type GameServer } from "../../server/index.ts";
import { readConfig } from "../../server/config.ts";
import { readTicket } from "../../server/tickets.ts";
import { COMMUNITY_BOARDS } from "../../shared/world/community.ts";
import type { ClientMessage, ServerMessage } from "../../shared/net/protocol.ts";

let w: Awaited<ReturnType<typeof freshDb>>, server: GameServer, secret: string;
beforeAll(async () => {
  w = await freshDb(); secret = (await w.db.query<{ value: string }>(`select value from gn_private.settings`)).rows[0]!.value;
  server = await startServer({ env: "development", port: 0, supabaseUrl: "", supabaseKey: "", ticketSecret: secret, origins: [] }, { gateway: createGateway(w.db), loadMain: async () => ((await rpc(w.db, null, "gn_load_island", { p_island: MAIN })) as { objects: { id: string; by: string | null }[] }).objects });
});
afterAll(() => server.close());

class Client {
  log: ServerMessage[] = []; ws: WebSocket; closed = false; private waits: (() => void)[] = [];
  constructor(ws: WebSocket) { this.ws = ws; ws.on("message", (d) => { this.log.push(JSON.parse(String(d))); this.waits.forEach((f) => f()); }); ws.on("close", () => { this.closed = true; this.waits.forEach((f) => f()); }); }
  send(m: ClientMessage) { this.ws.send(JSON.stringify(m)); }
  async next<T extends ServerMessage["t"]>(t: T, ok: (m: Extract<ServerMessage, { t: T }>) => boolean = () => true): Promise<Extract<ServerMessage, { t: T }>> {
    for (let i = 0; i < 200; i++) { const at = this.log.findIndex((m) => m.t === t && ok(m as never)); if (at >= 0) return this.log.splice(at, 1)[0] as never; await Promise.race([new Promise<void>((r) => this.waits.push(r)), new Promise((r) => setTimeout(r, 25))]); }
    throw new Error(`No "${t}" arrived. Got: ${this.log.map((m) => m.t).join(", ")}`);
  }
  async never(t: ServerMessage["t"]) { this.send({ t: "ping", n: 77 }); await this.next("pong"); await new Promise((r) => setTimeout(r, 60)); expect(this.log.filter((m) => m.t === t)).toEqual([]); }
}
async function connect(): Promise<Client> { const ws = new WebSocket(`ws://localhost:${server.port}/play`), c = new Client(ws); await new Promise((r) => ws.once("open", r)); return c; }
async function join(user: string | null, island: string) { const c = await connect(), ticket = await w.call<string>(user, "gn_ticket", { p_island: island }); c.send({ t: "join", v: 1, ticket, pose: [0, 5, 0, 0, 0, 0] }); const welcome = await c.next("welcome"); return Object.assign(c, { welcome }); }

describe("getting in", () => {
  it("refuses tickets that are forged, altered, expired or for no one", async () => {
    const ada = await w.player("Ada"), island = await w.island(ada), good = await w.call<string>(ada, "gn_ticket", { p_island: island }), [body, mac] = good.split(".") as [string, string];
    const raised = Buffer.from(Buffer.from(body, "base64").toString().replace('"k": 5', '"k": 9')).toString("base64");
    for (const ticket of ["", "nonsense", `${raised}.${mac}`, `${body}.${"0".repeat(64)}`]) { const c = await connect(); c.send({ t: "join", v: 1, ticket, pose: [0, 0, 0, 0, 0, 0] }); expect((await c.next("bye")).reason).toBe("ticket"); }
    expect(readTicket(good, secret)?.rank).toBe(5); expect(readTicket(good, secret, Date.now() + 200_000)).toBeNull(); expect(readTicket(good, "")).toBeNull();
  });
  it("lets guests look at the public island, and says who is there", async () => { const g = await join(null, MAIN), h = await join(null, MAIN); expect(h.welcome.peers.some((p) => p.id === g.welcome.id)).toBe(true); expect((await g.next("peer")).peer.name).toMatch(/^Guest/); h.ws.close(); await g.next("left"); g.ws.close(); });
  it("relays nothing on the public island while it cannot tell who owns what", () => {
    const got: any[] = [], r = new Room(MAIN, true), m = r.join({ send: (x: string) => got.push(JSON.parse(x)), close: () => {}, buffered: () => 0 }, { island: MAIN, user: "u", name: "A", look: {}, rank: 1, moderator: false, developer: false, main: true, muted: false, expires: Date.now() + 1e5 } as never, [0, 0, 0, 0, 0, 0], undefined)!, other: any[] = []; r.join({ send: (x: string) => other.push(JSON.parse(x)), close: () => {}, buffered: () => 0 }, { island: MAIN, user: "v", name: "B", look: {}, rank: 1, moderator: false, developer: false, main: true, muted: false, expires: Date.now() + 1e5 } as never, [0, 0, 0, 0, 0, 0], undefined); r.ownersKnown = false; r.handle(m, { t: "edit", set: [], del: [crypto.randomUUID()] }); expect(got.at(-1).t).toBe("refused"); expect(other.some((x) => x.t === "edit")).toBe(false);
  });
  it("adds simulated walkers for developers on test servers only, and labels them", () => {
    const ticket = (developer: boolean) => ({ island: MAIN, user: "u", name: "Dev", look: {}, rank: 1, moderator: false, developer, main: true, muted: false, expires: Date.now() + 1e5 }), run = (testing: boolean, developer: boolean) => { const got: any[] = [], r = new Room(MAIN, true, testing), m = r.join({ send: (x: string) => got.push(JSON.parse(x)), close: () => {}, buffered: () => 0 }, ticket(developer) as never, [0, 0, 0, 0, 0, 0], undefined)!; r.handle(m, { t: "sim", n: 2 }); r.tick(1); return got; };
    const ok = run(true, true); expect(ok.filter((x) => x.t === "peer").map((x) => x.peer.sim)).toEqual([true, true]); expect(ok.find((x) => x.t === "moves").list.length).toBe(2); for (const no of [run(false, true), run(true, false)]) { expect(no.some((x) => x.t === "peer")).toBe(false); expect(no.at(-1).t).toBe("refused"); }
  });
  it("moves a session instead of doubling it", async () => { const ada = await w.player("Twice"), i = await w.island(ada), a = await join(ada, i); await join(ada, i); expect((await a.next("bye")).reason).toBe("elsewhere"); expect(server.rooms.get(i)!.members.size).toBe(1); });
});

describe("staying in step", () => {
  it("passes on movement, chat, building and land to others, not back", async () => {
    const ada = await w.player("Ann"), ben = await w.player("Ben"), i = await w.island(ada); await w.call(ada, "gn_set_member", { p_island: i, p_user: ben, p_role: "builder" });
    const a = await join(ada, i), b = await join(ben, i), box = crate();
    a.send({ t: "move", p: [3, 4, 5, 1, 0, 1] }); expect((await b.next("moves")).list[0]).toEqual([a.welcome.id, 3, 4, 5, 1, 0, 1]);
    a.send({ t: "chat", text: "  hello\u202e  " }); expect((await b.next("chat")).text).toBe("hello"); a.send({ t: "edit", set: [box as never], del: [] }); expect((await b.next("edit")).set[0]!.id).toBe(box.id);
    b.send({ t: "land", patch: { x0: 5, z0: 5, w: 2, h: [100, 0, 0, 0], g: [0, 0, 0, 0], c: [0, 0, 0, 0] } }); await a.next("land"); await b.never("land");
    // Someone who arrives before the change was saved still gets it.
    const cat = await w.player("Cat"); await w.call(ada, "gn_set_member", { p_island: i, p_user: cat, p_role: "visitor" }); const c = await join(cat, i); expect(c.welcome.changed.set[0]!.id).toBe(box.id); expect(c.welcome.changed.land).toHaveLength(1);
  });
  it("stops visitors and editors from building, and visitors from writing", async () => {
    const ada = await w.player("Own"), i = await w.island(ada), owner = await join(ada, i);
    for (const [role, write] of [["visitor", false], ["editor", true]] as const) {
      const p = await w.player(`P ${role}`); await w.call(ada, "gn_set_member", { p_island: i, p_user: p, p_role: role }); const c = await join(p, i);
      c.send({ t: "edit", set: [crate() as never], del: [] }); expect((await c.next("refused")).what).toBe("edit"); c.send({ t: "edit", set: [], del: [randomUUID()] }); await c.next("refused"); c.send({ t: "land", patch: { x0: 0, z0: 0, w: 1, h: [1], g: [0], c: [0] } }); await c.next("refused"); c.send({ t: "reload", reason: "x" }); await c.next("refused");
      c.send({ t: "text", id: randomUUID(), doc: { type: "doc" } }); if (write) await owner.next("text"); else await c.next("refused");
    }
    await owner.never("edit"); await owner.never("land"); await owner.never("reload");
  });
  it("takes rights away while someone is still there", async () => {
    const ada = await w.player("Boss"), ben = await w.player("Bot"), i = await w.island(ada); await w.call(ada, "gn_set_member", { p_island: i, p_user: ben, p_role: "builder" }); const a = await join(ada, i), b = await join(ben, i);
    await w.call(ada, "gn_set_member", { p_island: i, p_user: ben, p_role: "visitor" }); a.send({ t: "recheck", user: ben }); await b.next("recheck"); b.send({ t: "ticket", ticket: await w.call(ben, "gn_ticket", { p_island: i }) }); expect((await b.next("rank")).rank).toBe(1); b.send({ t: "edit", set: [crate() as never], del: [] }); await b.next("refused");
    // Somebody who does not answer is let go once the grace period ends.
    await w.call(ada, "gn_set_member", { p_island: i, p_user: ben, p_role: "banned" }); a.send({ t: "recheck", user: ben }); await b.next("recheck"); server.rooms.get(i)!.tick(15, Date.now() + 13_000); expect((await b.next("bye")).reason).toBe("ticket");
  });
  it("protects other people's things on the public island", async () => {
    const ada = await w.player("PubA"), ben = await w.player("PubB"), box = crate({ pos: [176, 8, 64] }); const a = await join(ada, MAIN), b = await join(ben, MAIN), g = await join(null, MAIN);
    a.send({ t: "edit", set: [box as never], del: [] }); expect((await b.next("edit")).set[0]!.by).toBe(ada); b.send({ t: "edit", set: [{ ...box, a: "#000000" } as never], del: [] }); await b.next("refused"); b.send({ t: "edit", set: [], del: [box.id] }); await b.next("refused"); a.send({ t: "edit", set: [crate({ pos: [0, 8, 0] }) as never], del: [] }); await a.next("refused");
    g.send({ t: "edit", set: [crate({ pos: [176, 8, 64] }) as never], del: [] }); await g.next("refused"); g.send({ t: "chat", text: "hi" }); await g.next("refused"); b.send({ t: "text", id: COMMUNITY_BOARDS[0]!.id, doc: { type: "doc" } }); await a.next("text"); for (const c of [a, b, g]) c.ws.close();
  });
  it("merges two people typing at once", async () => {
    const ada = await w.player("TxtA"), ben = await w.player("TxtB"), i = await w.island(ada), id = randomUUID(); await w.call(ada, "gn_set_member", { p_island: i, p_user: ben, p_role: "editor" }); const a = await join(ada, i), b = await join(ben, i), da = new Y.Doc(), dc = new Y.Doc();
    const enc = (u: Uint8Array) => Buffer.from(u).toString("base64"), up = (d: Y.Doc, u: string) => Y.applyUpdate(d, Buffer.from(u, "base64"));
    for (const [c, d] of [[a, da], [b, dc]] as const) { c.send({ t: "yopen", id, state: "" }); up(d, (await c.next("ystate")).state); d.on("update", (u: Uint8Array, origin: unknown) => { if (origin !== "net") c.send({ t: "y", id, u: enc(u) }); }); }
    da.getText("t").insert(0, "north"); dc.getText("t").insert(0, "south"); Y.applyUpdate(dc, Buffer.from((await b.next("y")).u, "base64"), "net"); Y.applyUpdate(da, Buffer.from((await a.next("y")).u, "base64"), "net"); expect(da.getText("t").toString()).toBe(dc.getText("t").toString()); expect(da.getText("t").toString()).toHaveLength(10);
  });
  it("gives scripts to one trusted person and ignores effects from anyone else", async () => {
    const ada = await w.player("ScrA"), ben = await w.player("ScrB"), i = await w.island(ada); await w.call(ada, "gn_set_member", { p_island: i, p_user: ben, p_role: "visitor" }); const b = await join(ben, i); expect(b.welcome.host).toBe(b.welcome.id); const a = await join(ada, i); await b.next("host", (m) => m.id === a.welcome.id);
    const id = randomUUID(); b.send({ t: "use", id }); expect(await a.next("use")).toMatchObject({ id, by: b.welcome.id }); b.send({ t: "script", m: [{ t: "teleport", player: "x", pos: [0, 0, 0] }] }); await a.never("script"); a.ws.close(); await b.next("left"); expect((await b.next("host", (m) => m.id === b.welcome.id)).id).toBe(b.welcome.id);
  });
  it("survives garbage and slows down spam", async () => {
    const ada = await w.player("Spam"), a = await join(ada, await w.island(ada)); for (const x of ["{", "null", "[]", '{"t":"edit"}', '{"t":"land"}', '{"t":"land","patch":{"h":"x"}}', '{"t":"nope"}', '{"t":"move","p":"x"}', '{"t":"y"}', '{"t":"drag","list":[null]}']) a.ws.send(x); for (let n = 0; n < 12; n++) a.send({ t: "chat", text: `m${n}` }); expect((await a.next("refused", (m) => m.what === "chat")).reason).toMatch(/too quickly/); a.send({ t: "ping", n: 1 }); await a.next("pong");
  });
});

describe("setup", () => {
  const base = { VITE_SUPABASE_URL: "https://x.supabase.co", VITE_SUPABASE_KEY: "sb_publishable_x", GN_TICKET_SECRET: "s" };
  it("explains missing settings and refuses dangerous ones", () => {
    expect(() => readConfig({}, { local: false })).toThrow(/VITE_SUPABASE_URL, VITE_SUPABASE_KEY, GN_TICKET_SECRET/); expect(readConfig(base, { local: false }).env).toBe("development");
    expect(() => readConfig({ ...base, VITE_SUPABASE_KEY: "sb_secret_x" }, { local: false })).toThrow(/secret key/); expect(() => readConfig({ ...base, VITE_SUPABASE_KEY: `a.${Buffer.from('{"role":"service_role"}').toString("base64url")}.c` }, { local: false })).toThrow(/secret key/);
    for (const env of [{ NODE_ENV: "production" }, { GN_ENV: "production" }, { GN_ENV: "staging" }]) expect(() => readConfig(env, { local: true })).toThrow(/development only/);
  });
  it("signs people up and in through the local stand-in, and never serves secrets", async () => {
    const at = `http://localhost:${server.port}`, post = async (path: string, body: unknown, token?: string) => { const r = await fetch(`${at}/supabase${path}`, { method: "POST", body: JSON.stringify(body), headers: token ? { authorization: `Bearer ${token}` } : {} }); return { status: r.status, body: await r.json() as any }; };
    const up = await post("/auth/v1/signup", { email: "z@test.local", password: "secret1" }); expect(up.status).toBe(200); expect((await post("/auth/v1/token?grant_type=password", { email: "z@test.local", password: "wrong" })).status).toBe(400);
    expect((await post("/rest/v1/rpc/gn_start", { p_name: "Zed" }, up.body.access_token)).body.profile.name).toBe("Zed"); expect((await post("/rest/v1/rpc/gn_my_islands", {}, up.body.access_token.slice(0, -4) + "AAAA")).status).toBe(403);
    const cfg = await (await fetch(`${at}/config.json`)).text(); expect(cfg).not.toContain(secret); for (const p of ["/../package.json", "/%2e%2e/package.json", "/..%2f.env"]) expect((await fetch(at + p)).status).not.toBe(200);
  });
  it("allows the configured Android origin to read public config, but not other origins", async () => {
    const mobile = await startServer({ env: "production", port: 0, supabaseUrl: "https://x.supabase.co", supabaseKey: "sb_publishable_x", ticketSecret: "private", origins: ["https://localhost"] });
    try {
      const url = `http://localhost:${mobile.port}/config.json`;
      const allowed = await fetch(url, { headers: { origin: "https://localhost" } });
      expect(allowed.headers.get("access-control-allow-origin")).toBe("https://localhost");
      const denied = await fetch(url, { headers: { origin: "https://not-the-app.example" } });
      expect(denied.headers.get("access-control-allow-origin")).toBeNull();
    } finally { await mobile.close(); }
  });
});
