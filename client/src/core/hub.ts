/** The connection to the hub: always on while signed in, whichever island you are on. Reconnects and renews by itself. */
import { VERSION, type HubClientMessage, type HubServerMessage } from "../../../shared/net/protocol.ts";

export interface HubOptions { ticket(): Promise<string>; onMessage(m: HubServerMessage): void; onLink(live: boolean): void }
export class HubLink {
  live = false; id = 0; private ws: WebSocket | null = null; private epoch = 0; private tries = 0; private timers: ReturnType<typeof setTimeout>[] = []; private o: HubOptions; private heard = 0;
  constructor(o: HubOptions) { this.o = o; }
  start(): void { this.stop(); this.tries = 0; void this.open(++this.epoch); }
  stop(): void { this.epoch++; this.clear(); const w = this.ws; this.ws = null; w?.close(); this.set(false); }
  private set(live: boolean): void { if (live !== this.live) { this.live = live; if (!live) this.id = 0; this.o.onLink(live); } }
  private clear(): void { for (const t of this.timers) clearTimeout(t); this.timers = []; }
  private async open(epoch: number): Promise<void> {
    let ticket: string; try { ticket = await this.o.ticket(); } catch { return this.again(epoch); } if (epoch !== this.epoch) return;
    const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/hub`); this.ws = ws; let stop = false;
    ws.onopen = () => ws.send(JSON.stringify({ t: "join", v: VERSION, ticket } satisfies HubClientMessage));
    ws.onmessage = (e) => {
      if (epoch !== this.epoch) return; this.heard = Date.now(); const m = JSON.parse(String(e.data)) as HubServerMessage;
      if (m.t === "welcome") { this.id = m.id; this.tries = 0; this.clear(); this.timers = [setInterval(() => void this.renew(), 120_000), setInterval(() => { if (Date.now() - this.heard > 45_000) ws.close(); else this.send({ t: "ping" }); }, 15_000)]; this.o.onMessage(m); this.set(true); return; }
      if (m.t === "recheck") void this.renew(); if (m.t === "bye") stop = m.reason === "elsewhere" || m.reason === "version"; this.o.onMessage(m);
    };
    ws.onclose = () => { if (epoch !== this.epoch || this.ws !== ws) return; this.ws = null; this.clear(); this.set(false); if (!stop) this.again(epoch); };
  }
  private again(epoch: number): void { if (epoch !== this.epoch) return; const wait = Math.min(20_000, 700 * 2 ** this.tries++) * (0.7 + Math.random() * 0.6); this.timers.push(setTimeout(() => { if (epoch === this.epoch) void this.open(epoch); }, wait)); }
  /** Also called right after joining or leaving a club, so the server knows at once. */
  async renew(): Promise<void> { const e = this.epoch; try { const ticket = await this.o.ticket(); if (e === this.epoch) this.send({ t: "ticket", ticket }); } catch { /* the server closes the connection when the old ticket runs out */ } }
  send(m: HubClientMessage): boolean { if (this.ws?.readyState !== 1 || !this.id) return false; this.ws.send(JSON.stringify(m)); return true; }
}
