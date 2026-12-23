/** Owns the script thread: starts it, feeds it, and replaces it if it ever stops answering. */
import type { PlayerState, RuntimeMessage } from "../../../shared/script/runtime.ts";
import type { ObjectData } from "../../../shared/world/objects.ts";
import type { ToWorker } from "./worker.ts";
export class ScriptHost {
  private w: Worker | null = null; private waiting = 0; private shared: boolean; private emit: (m: RuntimeMessage[]) => void; private dead: () => void; running = false; steps = 0;
  constructor(shared: boolean, emit: (m: RuntimeMessage[]) => void, dead: () => void) { this.shared = shared; this.emit = emit; this.dead = dead; }
  start(objects: ObjectData[]): void { this.stop(); this.w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: "player-scripts" }); this.running = true; this.w.onmessage = (e: MessageEvent<RuntimeMessage[] | "ok">) => { if (e.data === "ok") this.waiting = 0; else this.emit(e.data); }; this.w.onerror = () => this.fail(); this.send({ t: "world", objects, shared: this.shared }); }
  private fail(): void { this.stop(); this.dead(); }
  send(m: ToWorker): void { this.w?.postMessage(m); }
  tick(dt: number, hour: number, players: PlayerState[]): void { if (!this.w) return; const now = performance.now(); if (this.waiting) { if (now - this.waiting > 6000) this.fail(); return; } this.waiting = now; this.send({ t: "tick", dt, hour, players }); }
  stop(): void { this.w?.terminate(); this.w = null; this.running = false; this.waiting = 0; }
}
