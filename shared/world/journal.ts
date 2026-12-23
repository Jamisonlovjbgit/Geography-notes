/** What there is to discover on the public island, and the small tasks of the day. No competition, no fighting. */
import { hash2 } from "./noise.ts";
import { heightAt, slopeAt, waterAt, type Land } from "./land.ts";
import { mainBlocked, REGIONS } from "./main.ts";
export interface Progress { found: string[]; specimens: number[]; day: string; tasks: Record<string, number>; done: number; streak: number }
export const EMPTY: Progress = { found: [], specimens: [], day: "", tasks: {}, done: 0, streak: 0 };
export const SPECIMENS = ["Harebell", "Sea thrift", "Bracken", "Wild thyme", "Cowslip", "Yarrow", "Bluebell", "Foxglove", "Oxeye daisy", "Red clover", "Marram grass", "Heather", "Speedwell", "Meadowsweet", "Ragwort", "Campion", "Sorrel", "Lady fern", "Stitchwort", "Knapweed"] as const;
export const LANDMARKS: { id: string; name: string; x: number; z: number; r: number; note: string }[] = [...REGIONS.map((r) => ({ id: r.name, name: r.name, x: r.x, z: r.z, r: Math.min(26, Math.max(14, r.r * 0.7)), note: "" })), { id: "Tarn Falls", name: "Tarn Falls", x: -57, z: -72, r: 14, note: "The tarn above empties here." }, { id: "Trail bridge", name: "Trail bridge", x: -134, z: -8, r: 9, note: "Seven spans across the river." }];
/** Fixed places for the pressed plants, chosen from the land itself. */
export function specimenSpots(l: Land): { x: number; y: number; z: number }[] { const out: { x: number; y: number; z: number }[] = []; for (let i = 0; out.length < SPECIMENS.length && i < 4000; i++) { const x = (hash2(501, i, 1) - 0.5) * l.half * 1.6, z = (hash2(502, i, 1) - 0.5) * l.half * 1.6, y = heightAt(l, x, z); if (y < 1.6 || y > 45 || slopeAt(l, x, z) > 0.55 || waterAt(l, x, z) > -1e9 || mainBlocked(x, z) || out.some((o) => Math.hypot(o.x - x, o.z - z) < 42)) continue; out.push({ x, y, z }); } return out; }
export const TASKS = [{ id: "walk", text: "Walk 800 metres", goal: 800 }, { id: "place", text: "Place 10 objects", goal: 10 }, { id: "write", text: "Write on a sign or page", goal: 1 }, { id: "visit", text: "Visit another island", goal: 1 }, { id: "specimen", text: "Find a pressed plant", goal: 1 }, { id: "photo", text: "Take a photo", goal: 1 }, { id: "summit", text: "Stand on the summit", goal: 1 }, { id: "swim", text: "Swim 60 metres", goal: 60 }] as const;
export type TaskId = (typeof TASKS)[number]["id"];
export const dayOf = (now: number) => new Date(now).toISOString().slice(0, 10);
export function tasksOf(day: string) { let h = 0; for (const c of day) h = (h * 31 + c.charCodeAt(0)) >>> 0; const list = [...TASKS]; return [0, 1, 2].map((i) => list.splice((h >>> (i * 5)) % list.length, 1)[0]!); }
/** Count towards today's tasks. Returns the new progress and the task just finished, if any. */
export function advance(p: Progress, id: TaskId, by: number, now: number): { p: Progress; finished: string | null } {
  const day = dayOf(now); let q = p; if (p.day !== day) { const kept = p.day === dayOf(now - 864e5) && tasksOf(p.day).every((t) => (p.tasks[t.id] ?? 0) >= t.goal); q = { ...p, day, tasks: {}, streak: kept ? p.streak : 0 }; }
  const all = tasksOf(day), t = all.find((x) => x.id === id); if (!t) return { p: q, finished: null }; const was = q.tasks[id] ?? 0; if (was >= t.goal) return { p: q, finished: null }; const now_ = Math.min(t.goal, was + by), over = now_ >= t.goal; q = { ...q, tasks: { ...q.tasks, [id]: now_ }, done: q.done + (over ? 1 : 0) }; if (over && all.every((x) => (q.tasks[x.id] ?? 0) >= x.goal)) q.streak++; return { p: q, finished: over ? t.text : null };
}
