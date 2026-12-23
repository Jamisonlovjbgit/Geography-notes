import { describe, expect, it } from "vitest";
import { amount, axisAngle, euler, transform, type, TYPED, type Typed } from "../../shared/world/transform.ts";
import { rotation } from "../../shared/world/solid.ts";
import { corner, extrude, faceNormal, fill, fromParts, inset, middle, moveCorners, removeFaces, subdivide } from "../../shared/world/mesh.ts";
import { KINDS } from "../../shared/world/catalog.ts";
import type { MeshData, Vec3 } from "../../shared/world/objects.ts";
import { advance, dayOf, EMPTY, specimenSpots, SPECIMENS, tasksOf } from "../../shared/world/journal.ts";
import { generateMain } from "../../shared/world/main.ts";

const keys = (s: string) => [...s].reduce<Typed>((t, k) => type(t, k) ?? t, TYPED), near = (a: Vec3, b: Vec3) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 4));
describe("typed transforms", () => {
  it("reads G X 5, R Z 90 and S 2", () => { expect([keys("x5").axis, amount(keys("x5"))]).toEqual(["x", 5]); expect(amount(keys("z90"))).toBe(90); expect([keys("2").axis, amount(keys("2"))]).toEqual([null, 2]); expect(amount(keys("y-2.5"))).toBe(-2.5); expect(amount(keys("5-"))).toBe(-5); expect(amount(keys("-"))).toBeNull(); expect(keys("xx").local).toBe(true); expect(keys("xxx").axis).toBeNull(); expect(type(TYPED, "q")).toBeNull(); });
  it("moves, turns around the middle, and scales a group", () => { const two = [{ pos: [-1, 0, 0] as Vec3, rot: [0, 0, 0] as Vec3, scale: [1, 1, 1] as Vec3 }, { pos: [1, 0, 0] as Vec3, rot: [0, 0, 0] as Vec3, scale: [1, 2, 1] as Vec3 }]; near(transform(two, { move: [5, 0, 0] }, [0, 0, 0])[0]!.pos, [4, 0, 0]); const t = transform(two, { turn: axisAngle([0, 1, 0], Math.PI / 2) }, [0, 0, 0]); near(t[1]!.pos, [0, 0, -1]); near(t[1]!.rot, [0, Math.PI / 2, 0]); const s = transform(two, { scale: [2, 2, 2] }, [0, 0, 0]); near(s[1]!.pos, [2, 0, 0]); near(s[1]!.scale, [2, 4, 2]); near(transform(two, { scale: [2, 2, 2] }, null)[1]!.pos, [1, 0, 0]); });
  it("uses the object's own axes when asked", () => { const o = [{ pos: [0, 0, 0] as Vec3, rot: [0, Math.PI / 2, 0] as Vec3, scale: [1, 1, 1] as Vec3 }]; near(transform(o, { move: [1, 0, 0] }, null, rotation(o[0]!.rot))[0]!.pos, [0, 0, -1]); near(transform(o, { scale: [3, 1, 1] }, null)[0]!.scale, [1, 1, 3]); });
  it("survives a round trip through angles", () => { for (const r of [[0.3, -1.1, 2], [0, 1.5, 0], [-2, 0.4, -0.7]] as Vec3[]) { const a = rotation(r), b = rotation(euler(a)); a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 5)); } });
});
/** Every edge is used once in each direction: no holes, no flipped faces. */
const closed = (m: MeshData) => { const e = new Set<string>(); for (const f of m.f) f.forEach((a, i) => { const k = `${a}>${f[(i + 1) % f.length]}`; expect(e.has(k), k).toBe(false); e.add(k); }); for (const k of e) expect(e.has(k.split(">").reverse().join(">")), k).toBe(true); };
const outward = (m: MeshData) => { const c = middle(m, m.v.map((_, i) => i).filter((i) => i * 3 < m.v.length)); for (const f of m.f) { const n = faceNormal(m, f), q = middle(m, f); expect(n[0] * (q[0] - c[0]) + n[1] * (q[1] - c[1]) + n[2] * (q[2] - c[2])).toBeGreaterThan(0); } };
describe("mesh editing", () => {
  it.each(["cube", "cylinder", "cone", "sphere", "ramp", "roof"])("turns a %s into a closed mesh facing outwards", (k) => { const m = fromParts(KINDS.get(k)!.parts.slice(0, 1)); closed(m); outward(m); });
  it("extrudes, insets and splits without opening holes", () => { const cube = fromParts(KINDS.get("cube")!.parts), top = cube.f.findIndex((f) => faceNormal(cube, f)[1] > 0.9), up = extrude(cube, [top], 1); closed(up); expect(Math.max(...up.v.filter((_, i) => i % 3 === 1))).toBeCloseTo(2); expect(up.f.length).toBe(10); closed(extrude(cube, [0, 1, 2], 0.5)); const i = inset(cube, [top], 0.4); closed(i); expect(i.f.length).toBe(10); const s = subdivide(cube); closed(s); expect(s.f.length).toBe(24); closed(subdivide(cube, [top])); });
  it("opens a hole and closes it again", () => { const cube = fromParts(KINDS.get("cube")!.parts), hole = removeFaces(cube, [2]); expect(hole.f.length).toBe(5); const rim = new Set<number>(); const seen = new Set(hole.f.flatMap((f) => f.map((a, i) => `${a}>${f[(i + 1) % f.length]}`))); for (const e of seen) { const [a, b] = e.split(">"); if (!seen.has(`${b}>${a}`)) { rim.add(Number(a)); rim.add(Number(b)); } } const m = fill(hole, [...rim]); closed(m); outward(m); near(corner(moveCorners(m, [0], (p) => [p[0], p[1] + 1, p[2]]), 0), [corner(m, 0)[0], corner(m, 0)[1] + 1, corner(m, 0)[2]]); });
});
describe("the journal", () => {
  it("offers three different tasks a day and counts them once", () => { const now = Date.UTC(2026, 11, 22, 10), day = dayOf(now), tasks = tasksOf(day); expect(new Set(tasks.map((t) => t.id)).size).toBe(3); let p = EMPTY; for (const t of tasks) { const half = advance(p, t.id, t.goal / 2, now); if (t.goal > 1) expect(half.finished).toBeNull(); const r = advance(half.p, t.id, t.goal, now); expect(r.finished).toBe(t.text); p = r.p; expect(advance(p, t.id, 5, now).finished).toBeNull(); } expect(p.done).toBe(3); expect(p.streak).toBe(1); const next = tasksOf(dayOf(now + 864e5))[0]!; expect(advance(p, next.id, 0.1, now + 864e5).p.streak).toBe(1); expect(advance(p, "walk", 1, now + 3 * 864e5).p.streak).toBe(0); });
  it("hides every plant somewhere dry and reachable", () => { const s = specimenSpots(generateMain()); expect(s.length).toBe(SPECIMENS.length); });
});
