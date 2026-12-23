/**
 * Autosave for one island. Changes are written to a journal in this browser first and removed from it
 * only once the database has them, so a crash or a lost connection never costs work.
 */
import type { ObjectData } from "../../../shared/world/objects.ts";
import type { LandEdits } from "../../../shared/world/land.ts";

export interface SaverBackend { saveObjects(island: string, set: ObjectData[], remove: string[]): Promise<unknown>; saveText(island: string, id: string, doc: unknown, state: string | null): Promise<unknown>; saveLand(island: string, land: LandEdits): Promise<unknown>; snapshot(island: string): Promise<unknown> }
export interface Journal { set: Record<string, ObjectData>; del: string[]; texts: Record<string, { doc: unknown; state: string | null }>; land: LandEdits | null; at: number }
export type SaveState = "saved" | "saving" | "waiting" | "failed";
interface Storage { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }
const BATCH = 400;
export class Saver {
  state: SaveState = "saved"; private set_ = new Map<string, ObjectData>(); private del = new Set<string>(); private texts = new Map<string, { doc: unknown; state: string | null }>(); private land: (() => LandEdits) | null = null; private timer: ReturnType<typeof setTimeout> | null = null; private busy: Promise<void> | null = null; private tries = 0; private snapped = false; private key: string;
  private island: string; private api: SaverBackend; private onState: (s: SaveState, error?: Error) => void; private storage: Storage | null; private delay: number; private history: boolean;
  constructor(o: { island: string; user: string; api: SaverBackend; onState: (s: SaveState, error?: Error) => void; storage?: Storage | null; delay?: number; history?: boolean }) { this.island = o.island; this.api = o.api; this.onState = o.onState; this.storage = o.storage ?? null; this.delay = o.delay ?? 900; this.history = o.history ?? true; this.key = `gn:unsaved:${o.user}:${o.island}`; }
  get dirty(): boolean { return this.set_.size + this.del.size + this.texts.size > 0 || !!this.land; }
  private mark(s: SaveState, e?: Error): void { if (s !== this.state || e) { this.state = s; this.onState(s, e); } }

  objects(set: ObjectData[], remove: string[]): void { for (const o of set) { this.set_.set(o.id, o); this.del.delete(o.id); } for (const id of remove) { this.set_.delete(id); this.del.add(id); this.texts.delete(id); } this.changed(); }
  text(id: string, doc: unknown, state: string | null): void { this.texts.set(id, { doc, state }); this.changed(); }
  shape(read: () => LandEdits): void { this.land = read; this.changed(); }
  private changed(): void { this.journal(); if (this.state !== "failed") this.mark("waiting"); this.plan(this.delay); }
  private plan(ms: number): void { if (this.timer) clearTimeout(this.timer); this.timer = setTimeout(() => { this.timer = null; void this.flush(); }, ms); }
  private journal(): void { if (!this.storage) return; try { if (!this.dirty) this.storage.removeItem(this.key); else this.storage.setItem(this.key, JSON.stringify({ set: Object.fromEntries(this.set_), del: [...this.del], texts: Object.fromEntries(this.texts), land: this.land?.() ?? null, at: Date.now() } satisfies Journal)); } catch { /* full storage: the network copy still goes out */ } }
  /** Work left behind by a crash, or null. Reading it does not remove it. */
  left(): Journal | null { try { const s = this.storage?.getItem(this.key); return s ? (JSON.parse(s) as Journal) : null; } catch { return null; } }
  forget(): void { this.storage?.removeItem(this.key); }
  recover(j: Journal): void { for (const o of Object.values(j.set)) this.set_.set(o.id, o); for (const id of j.del) this.del.add(id); for (const [id, t] of Object.entries(j.texts)) this.texts.set(id, t); if (j.land) { const l = j.land; this.land = () => l; } this.changed(); }

  /** Save now. Resolves when everything known at the time of the call is stored, or has failed. */
  async flush(): Promise<void> { if (this.busy) { await this.busy; if (this.dirty && this.state !== "failed") return this.flush(); return; } if (!this.dirty) return; if (this.timer) { clearTimeout(this.timer); this.timer = null; } this.busy = this.write(); try { await this.busy; } finally { this.busy = null; } }
  private async write(): Promise<void> {
    this.mark("saving"); const id = this.island;
    try {
      if (this.history && !this.snapped) { await this.api.snapshot(id); this.snapped = true; }
      while (this.set_.size + this.del.size) { const set = [...this.set_.values()].slice(0, BATCH), del = [...this.del].slice(0, BATCH - set.length); await this.api.saveObjects(id, set, del); for (const o of set) if (this.set_.get(o.id) === o) this.set_.delete(o.id); for (const d of del) if (!this.set_.has(d)) this.del.delete(d); this.journal(); }
      for (const [k, t] of [...this.texts]) { await this.api.saveText(id, k, t.doc, t.state); if (this.texts.get(k) === t) this.texts.delete(k); }
      if (this.land) { const l = this.land; this.land = null; try { await this.api.saveLand(id, l()); } catch (e) { this.land ??= l; throw e; } }
      this.tries = 0; this.journal(); if (this.dirty) { this.mark("waiting"); this.plan(this.delay); } else this.mark("saved");
    } catch (e) {
      // Refusals will not change by asking again; anything else is retried for as long as the page is open.
      const hint = (e as { hint?: string }).hint ?? "", refused = ["not_allowed", "no_access", "invalid", "object_limit", "signed_out", "too_large"].includes(hint); this.journal(); this.mark("failed", e as Error); if (!refused) this.plan(Math.min(30000, 1500 * 2 ** this.tries++));
    }
  }
  /** After a refusal, drop what the server will not accept. */
  discard(): void { this.set_.clear(); this.del.clear(); this.texts.clear(); this.land = null; this.forget(); this.mark("saved"); }
  close(): void { if (this.timer) clearTimeout(this.timer); this.timer = null; }
}
