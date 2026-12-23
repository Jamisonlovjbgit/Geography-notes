/** Undo and redo that never overwrite what somebody else did in the meantime. */
import type { ObjectData } from "../../../shared/world/objects.ts";
import type { LandPatch } from "../../../shared/net/protocol.ts";

export interface Step { label: string; objects: { id: string; before: ObjectData | null; after: ObjectData | null }[]; land?: { before: LandPatch; after: LandPatch } }
export interface Target { get(id: string): ObjectData | null; apply(set: ObjectData[], del: string[]): void; land?(p: LandPatch): void; landNow?(p: LandPatch): LandPatch }
/** The same object, whoever last touched it. Keys are sorted because the database returns them in its own order. */
export const same = (a: ObjectData | null, b: ObjectData | null): boolean => a === b || (!!a && !!b && text([a.kind, a.pos, a.rot, a.scale, a.a, a.b, a.finish, a.props]) === text([b.kind, b.pos, b.rot, b.scale, b.a, b.b, b.finish, b.props]));
const text = (v: unknown): string => JSON.stringify(v, (_, x: unknown) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([p], [q]) => (p < q ? -1 : 1))) : typeof x === "string" && /^#[0-9a-f]{6}$/i.test(x) ? x.toLowerCase() : x));
export class History {
  private done: Step[] = []; private undone: Step[] = []; private target: Target; private limit: number; onChange: () => void = () => {};
  constructor(target: Target, limit = 200) { this.target = target; this.limit = limit; }
  get canUndo(): string | null { return this.done.at(-1)?.label ?? null; } get canRedo(): string | null { return this.undone.at(-1)?.label ?? null; }
  /** Make a change and remember it. */
  commit(label: string, set: ObjectData[], del: string[] = []): void {
    const objects = [...set.map((o) => ({ id: o.id, before: this.target.get(o.id), after: o as ObjectData | null })), ...del.map((id) => ({ id, before: this.target.get(id), after: null }))].filter((c) => !same(c.before, c.after)); if (!objects.length) return;
    this.target.apply(objects.filter((c) => c.after).map((c) => c.after!), objects.filter((c) => !c.after).map((c) => c.id)); this.push({ label, objects });
  }
  /** Remember something that already happened, such as a brush stroke. */
  push(s: Step): void { this.done.push(s); if (this.done.length > this.limit) this.done.shift(); this.undone = []; this.onChange(); }
  /** Returns how many objects were left alone because someone else changed them. */
  undo(): { label: string; kept: number } | null { return this.shift(this.done, this.undone, "after", "before"); }
  redo(): { label: string; kept: number } | null { return this.shift(this.undone, this.done, "before", "after"); }
  private shift(from: Step[], to: Step[], now: "before" | "after", then: "before" | "after"): { label: string; kept: number } | null {
    const s = from.pop(); if (!s) return null; const ok = s.objects.filter((c) => same(this.target.get(c.id), c[now])); let kept = s.objects.length - ok.length; this.target.apply(ok.filter((c) => c[then]).map((c) => c[then]!), ok.filter((c) => !c[then]).map((c) => c.id));
    if (s.land && this.target.land) { const cur = this.target.landNow!(s.land[now]), out: LandPatch = structuredClone(cur); let moved = false; for (let i = 0; i < cur.h.length; i++) if (cur.h[i] === s.land[now].h[i] && cur.g[i] === s.land[now].g[i]) { out.h[i] = s.land[then].h[i]!; out.g[i] = s.land[then].g[i]!; out.c[i] = s.land[then].c[i]!; } else moved = true; if (moved) kept++; this.target.land(out); }
    to.push({ ...s, objects: ok }); this.onChange(); return { label: s.label, kept };
  }
  clear(): void { this.done = []; this.undone = []; this.onChange(); }
}
