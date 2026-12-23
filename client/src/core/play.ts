/** The live connection to the game server: joins one island, reconnects by itself, renews its pass. */
import { VERSION, type ClientMessage, type Pose, type ServerMessage } from "../../../shared/net/protocol.ts";

export type Link = "off" | "joining" | "live" | "lost";
export interface PlayOptions { ticket(island: string): Promise<string>; pose(): Pose; guest: string; onMessage(m: ServerMessage): void; onLink(l: Link): void; url?: string }
export class Play {
  link: Link = "off"; id = 0; ping = 0; clock = 0; /** Changes that must reach the others, kept while the connection is down. */
  private ws: WebSocket | null = null; private island = ""; private tries = 0; private timers: ReturnType<typeof setTimeout>[] = []; private o: PlayOptions; private epoch = 0; private last = "";
  constructor(o: PlayOptions) { this.o = o; }
  private set(l: Link): void { if (l !== this.link) { this.link = l; this.o.onLink(l); } }
  join(island: string): void { this.leave(); this.island = island; this.tries = 0; this.set("joining"); void this.open(++this.epoch); }
  leave(): void { this.epoch++; this.island = ""; for (const t of this.timers) clearTimeout(t); this.timers = []; const w = this.ws; this.ws = null; w?.close(); this.id = 0; this.set("off"); }
  private async open(epoch: number): Promise<void> {
    let ticket: string; try { ticket = await this.o.ticket(this.island); } catch { return this.again(epoch); } if (epoch !== this.epoch) return;
    const ws = new WebSocket(this.o.url ?? `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/play`); this.ws = ws; let stop = false;
    ws.onopen = () => ws.send(JSON.stringify({ t: "join", v: VERSION, ticket, pose: this.o.pose(), guest: this.o.guest } satisfies ClientMessage));
    ws.onmessage = (e) => {
      if (epoch !== this.epoch) return; const m = JSON.parse(String(e.data)) as ServerMessage;
      if (m.t === "welcome") { this.id = m.id; this.tries = 0; this.clock = m.now - Date.now(); this.set("live"); for (const t of this.timers) clearInterval(t); this.timers = [setInterval(() => void this.renew(), 120_000), setInterval(() => this.send({ t: "ping", n: performance.now() }), 5000)]; }
      else if (m.t === "pong") { this.ping = Math.round(performance.now() - m.n); this.clock = m.now + this.ping / 2 - Date.now(); } else if (m.t === "recheck") void this.renew(); else if (m.t === "bye") stop = m.reason === "elsewhere" || m.reason === "version" || m.reason === "full"; this.o.onMessage(m);
    };
    ws.onclose = () => { if (epoch !== this.epoch || this.ws !== ws) return; this.ws = null; this.id = 0; if (stop) { this.set("off"); return; } this.again(epoch); };
  }
  private again(epoch: number): void { if (epoch !== this.epoch) return; this.set("lost"); const wait = Math.min(15000, 600 * 2 ** this.tries++) * (0.7 + Math.random() * 0.6); this.timers.push(setTimeout(() => { if (epoch === this.epoch) void this.open(epoch); }, wait)); }
  async renew(): Promise<void> { const e = this.epoch; try { const ticket = await this.o.ticket(this.island); if (e === this.epoch) this.send({ t: "ticket", ticket }); } catch { /* the server closes the connection when the old pass runs out */ } }
  send(m: ClientMessage): boolean { if (this.link !== "live" || this.ws?.readyState !== 1) return false; this.ws.send(JSON.stringify(m)); return true; }
  /** Movement is sent only when something changed. */
  move(p: Pose): void { const r = p.map((n, i) => Math.round(n * (i < 3 ? 100 : 200)) / (i < 3 ? 100 : 200)) as Pose, key = r.join(); if (key !== this.last && this.send({ t: "move", p: r })) this.last = key; }
}
