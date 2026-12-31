/** The one process to run: serves the client and keeps players on the same island in step. */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import { readConfig, type Config } from "./config.ts";
import { readTicket } from "./tickets.ts";
import { cleanPose, Room, type Member } from "./room.ts";
import { acceptHub, Hub } from "./hub.ts";
import { MAIN_ISLAND } from "../shared/world/config.ts";
import { HUB, RATE, VERSION, type ClientMessage, type ServerMessage } from "../shared/net/protocol.ts";

const DIST = join(import.meta.dirname, "../dist");
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2", ".json": "application/json", ".webmanifest": "application/manifest+json" };
type Handler = (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;
export interface GameServer { port: number; rooms: Map<string, Room>; hub: Hub; close(): Promise<void> }

export async function startServer(config: Config, options: { dev?: boolean; gateway?: (req: IncomingMessage, res: ServerResponse, path: string) => Promise<void>; loadMain?: () => Promise<{ id: string; by: string | null }[]> } = {}): Promise<GameServer> {
  const rooms = new Map<string, Room>(); let page: Handler = files;
  // What a browser needs to know. Nothing here is secret.
  const settings = JSON.stringify({ env: config.env, supabaseUrl: options.gateway ? "" : config.supabaseUrl, supabaseKey: options.gateway ? "local" : config.supabaseKey, local: !!options.gateway });
  const http = createServer((req, res) => {
    const url = req.url ?? "/"; res.setHeader("x-content-type-options", "nosniff"); res.setHeader("referrer-policy", "strict-origin-when-cross-origin");
    if (url === "/healthz") { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ ok: true, islands: rooms.size, players: [...rooms.values()].reduce((n, r) => n + r.members.size, 0) })); return; }
    if (url === "/config.json") { const origin = req.headers.origin; if (origin && config.origins.includes(origin)) { res.setHeader("access-control-allow-origin", origin); res.setHeader("vary", "Origin"); } res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }); res.end(settings); return; }
    if (options.gateway && url.startsWith("/supabase/")) { void options.gateway(req, res, url.slice(9)); return; }
    Promise.resolve(page(req, res)).catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); });
  });
  if (options.dev) { const { createServer: vite } = await import("vite"); const dev = await vite({ configFile: join(import.meta.dirname, "../vite.config.ts"), server: { middlewareMode: true, allowedHosts: true, hmr: { server: http, path: "/vite-hmr" } }, appType: "spa" }); page = (req, res) => dev.middlewares(req, res); http.on("close", () => void dev.close()); }

  const sockets = new WebSocketServer({ noServer: true, maxPayload: RATE.message, perMessageDeflate: false });
  const hub = new Hub(), hubSockets = new WebSocketServer({ noServer: true, maxPayload: HUB.message, perMessageDeflate: false });
  http.on("upgrade", (req, socket, head) => { const path = req.url?.split("?")[0]; if (path !== "/play" && path !== "/hub") return; const origin = req.headers.origin; if (config.origins.length && (!origin || !config.origins.includes(origin))) { socket.end("HTTP/1.1 403 Forbidden\r\n\r\n"); return; } if (path === "/hub") hubSockets.handleUpgrade(req, socket, head, (ws) => acceptHub(ws, hub, config.ticketSecret)); else sockets.handleUpgrade(req, socket, head, (ws) => accept(ws)); });

  let mainOwners: Promise<void> | null = null;
  function accept(ws: WebSocket): void {
    let member: Member | null = null, room: Room | null = null, joining = false, bytes = 0, since = Date.now(), alive = true;
    const timer = setTimeout(() => { if (!member) ws.close(); }, 10_000), link = { send: (s: string) => { if (ws.readyState === ws.OPEN) ws.send(s); }, close: () => ws.close(), buffered: () => ws.bufferedAmount };
    const bye = (reason: Extract<ServerMessage, { t: "bye" }>["reason"]) => { link.send(JSON.stringify({ t: "bye", reason })); ws.close(); };
    const beat = setInterval(() => { if (!alive) return ws.terminate(); alive = false; ws.ping(); }, 20_000); ws.on("pong", () => (alive = true));
    ws.on("message", (data, binary) => {
      if (binary) return; const now = Date.now(); if (now - since > 10_000) { since = now; bytes = 0; } if ((bytes += (data as Buffer).length) > RATE.bytesPer10s) return bye("flood");
      let m: ClientMessage; try { m = JSON.parse(String(data)) as ClientMessage; } catch { return; } if (!m || typeof m !== "object") return;
      if (!member) {
        if (m.t !== "join" || joining) return; if (m.v !== VERSION) return bye("version"); const t = readTicket(m.ticket, config.ticketSecret); if (!t) return bye("ticket"); joining = true;
        const enter = () => { if (ws.readyState !== ws.OPEN) return; room = rooms.get(t.island) ?? new Room(t.island, t.main, config.env !== "production"); rooms.set(t.island, room); if (t.main) room.ownersKnown = !options.loadMain || mainOwners !== null; if (t.main) for (const [k, v] of owners) if (!room.owners.has(k)) room.owners.set(k, v); member = room.join(link, t, cleanPose(m.pose), m.guest); };
        if (t.main && options.loadMain) { mainOwners ??= options.loadMain().then((list) => { for (const o of list) owners.set(o.id, o.by); }).catch((e) => { mainOwners = null; console.error("Could not read who built what on the public island:", (e as Error).message); }); void mainOwners.then(enter); } else enter(); return;
      }
      try { if (m.t === "ticket") { const t = readTicket(m.ticket, config.ticketSecret); if (t) room!.renew(member, t); } else room!.handle(member, m); }
      catch (e) { console.error(`Message "${m.t}" failed:`, e); } // one bad message must not end the room
    });
    ws.on("error", () => ws.terminate());
    ws.on("close", () => { clearTimeout(timer); clearInterval(beat); if (member && room) { room.leave(member); if (!room.members.size) setTimeout(() => { if (!room!.members.size && rooms.get(room!.island) === room) rooms.delete(room!.island); }, 60_000).unref(); } });
  }
  const owners = new Map<string, string | null>();
  let n = 0; const loop = setInterval(() => { n++; for (const r of rooms.values()) if (r.members.size) r.tick(n); if (n % 15 === 0) hub.sweep(); }, 1000 / RATE.move);
  await new Promise<void>((ok, no) => { http.once("error", no); http.listen(config.port, "0.0.0.0", ok); });
  const address = http.address(), port = typeof address === "object" && address ? address.port : config.port;
  return { port, rooms, hub, close: async () => { clearInterval(loop); hub.close(); for (const r of rooms.values()) r.all({ t: "bye", reason: "restart" }); for (const c of [...sockets.clients, ...hubSockets.clients]) c.close(); http.closeAllConnections(); await new Promise<void>((ok) => http.close(() => ok())); } };
}

async function files(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405); res.end(); return; }
  const path = normalize(decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname)); let file = join(DIST, path), info = file.startsWith(DIST) ? await stat(file).catch(() => null) : null;
  if (!info?.isFile()) { if (extname(path) || /[\\/]\./.test(path)) { res.writeHead(404); res.end(); return; } file = join(DIST, "index.html"); info = await stat(file).catch(() => null); if (!info) { res.writeHead(503, { "content-type": "text/plain" }); res.end("The client is not built yet. Run: npm run build"); return; } }
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "content-length": info.size, "cache-control": path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache" });
  if (req.method === "HEAD") res.end(); else createReadStream(file).pipe(res);
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  const local = process.argv.includes("--local"), dev = process.argv.includes("--dev");
  if (dev && !local) try { process.loadEnvFile(join(import.meta.dirname, "../.env")); } catch { /* the variables may be set another way */ }
  try {
    const config = readConfig(process.env, { local }); let extra: Parameters<typeof startServer>[1] = { dev };
    if (local) {
      const { openLocalDb, rpc } = await import("./local/db.ts"), { createGateway } = await import("./local/gateway.ts");
      const db = await openLocalDb(process.env.GN_LOCAL_DATA); config.ticketSecret = (await db.query<{ value: string }>(`select value from gn_private.settings where key = 'ticket_secret'`)).rows[0]!.value;
      extra = { dev, gateway: createGateway(db), loadMain: async () => ((await rpc(db, null, "gn_load_island", { p_island: MAIN_ISLAND })) as { objects: { id: string; by: string | null }[] }).objects };
    } else extra.loadMain = async () => { const r = await fetch(`${config.supabaseUrl}/rest/v1/rpc/gn_load_island`, { method: "POST", headers: { apikey: config.supabaseKey, authorization: `Bearer ${config.supabaseKey}`, "content-type": "application/json" }, body: JSON.stringify({ p_island: MAIN_ISLAND }) }); if (!r.ok) throw new Error(`Supabase answered ${r.status}`); return ((await r.json()) as { objects: { id: string; by: string | null }[] }).objects; };
    const server = await startServer(config, extra); console.log(`Geography Notes (${config.env}${local ? ", local database" : ""}) on http://localhost:${server.port}`);
    for (const s of ["SIGINT", "SIGTERM"] as const) process.once(s, () => void server.close().then(() => process.exit(0)));
  } catch (e) { console.error((e as Error).message); process.exit(1); }
}
