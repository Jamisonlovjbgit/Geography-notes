import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { BIOMES, parseConfig, type IslandConfig } from "../../shared/world/config.ts";
import { generateLand, landmarks, scatter } from "../../shared/world/generate.ts";
import { applyEdits, dab, encodeEdits, heightAt, slopeAt } from "../../shared/world/land.ts";
import { generateMain, mainObjects, PUBLIC_PLOTS, REGIONS } from "../../shared/world/main.ts";
import { cleanObject, type ObjectData } from "../../shared/world/objects.ts";
import { COMMUNITY_BOARDS } from "../../shared/world/community.ts";
import { KINDS } from "../../shared/world/catalog.ts";

const config = (over: Partial<IslandConfig> = {}): IslandConfig => ({ v: 1, seed: 1234, biome: "meadow", size: "s", water: "lake", relief: 0.5, ...over });
const sum = (a: ArrayLike<number>) => { let h = 7; for (let i = 0; i < a.length; i++) h = Math.imul(h ^ Math.round(a[i]! * 100), 16777619); return h >>> 0; };

describe("island generation", () => {
  it("gives the same island for the same seed, and another for another", () => {
    const a = generateLand(config()), b = generateLand(config()), c = generateLand(config({ seed: 1235 }));
    expect(sum(a.height)).toBe(sum(b.height));
    expect(sum(a.height)).not.toBe(sum(c.height));
    expect(scatter(a, config())).toEqual(scatter(b, config()));
    expect(landmarks(a, config())).toEqual(landmarks(b, config()));
  });
  // A stored island depends on the generator. If this changes on purpose, existing islands change shape under their owners.
  it("has not changed since islands were first saved with it", () => { expect(sum(generateLand(config()).height)).toMatchInlineSnapshot(`918058318`); });
  it("is an island for every biome, size and seed: dry level middle, sea all round, somewhere to arrive", () => {
    for (let seed = 1; seed <= 24; seed++) {
      const c = config({ seed: seed * 7919, biome: BIOMES[seed % 6]!, size: (["s", "m", "l"] as const)[seed % 3]!, water: (["none", "lake", "stream"] as const)[seed % 3]!, relief: (seed % 5) / 4 }), l = generateLand(c);
      expect(heightAt(l, 0, 0)).toBeGreaterThan(2.5); expect(slopeAt(l, l.spawn[0], l.spawn[1])).toBeLessThan(0.35);
      for (let i = 0; i < l.n; i++) for (const k of [i, (l.n - 1) * l.n + i, i * l.n, i * l.n + l.n - 1]) expect(l.height[k]!).toBeLessThan(-1);
      expect(landmarks(l, c).some((o) => o.kind === "jetty")).toBe(true);
    }
  });
  it("reads any stored configuration safely", () => { expect(parseConfig(null).biome).toBe("meadow"); expect(parseConfig({ seed: -5, biome: "lava", relief: 9 })).toMatchObject({ biome: "meadow", relief: 1 }); });
});

describe("shaping the land", () => {
  it("stores only differences and restores them exactly", () => {
    const l = generateLand(config());
    expect(encodeEdits(l)).toEqual({ v: 1, h: [], g: [], c: [] });
    dab(l, "raise", 5, 5, 9, 2, 0, 0); dab(l, "paint", -20, 10, 6, 1, 3, 0); dab(l, "clear", 30, 0, 8, 1, 0, 0);
    const saved = encodeEdits(l), other = generateLand(config());
    applyEdits(other, JSON.parse(JSON.stringify(saved)));
    expect(encodeEdits(other)).toEqual(saved);
    expect(heightAt(other, 5, 5)).toBeCloseTo(heightAt(l, 5, 5), 1);
  });
  it("ignores nonsense in stored edits", () => { const l = generateLand(config()); applyEdits(l, { v: 1, h: [-1, 5, 1e9, 5, 3.5, 1], g: [0, 99], c: [-4] }); expect(l.height.every(Number.isFinite)).toBe(true); expect(l.ground[0]).toBe(6); });
});

describe("the main island", () => {
  const l = generateMain();
  const sql = readFileSync(new URL("../../supabase/migrations/20261222023716_gn_islands.sql", import.meta.url), "utf8");
  it("puts its regions on dry, level ground", () => { for (const r of REGIONS) if (r.h) { expect(heightAt(l, r.x, r.z), r.name).toBeGreaterThan(1); expect(slopeAt(l, r.x, r.z), r.name).toBeLessThan(0.3); } });
  it("agrees with the database about the public plots and boards", () => {
    const values = /values (\(\d+, \d+\)(?:, \(\d+, \d+\))*)\) as q/.exec(sql)![1]!;
    expect(values).toBe(PUBLIC_PLOTS.map(([x, z]) => `(${x}, ${z})`).join(", "));
    for (const b of COMMUNITY_BOARDS) expect(sql).toContain(`('${b.id}', '${b.name}')`);
  });
  it("uses known kinds and unique ids, and includes every community board", () => {
    const o = mainObjects(l); expect(new Set(o.map((x) => x.id)).size).toBe(o.length);
    for (const x of o) expect(KINDS.has(x.kind), x.kind).toBe(true);
    for (const b of COMMUNITY_BOARDS) expect(o.some((x) => x.id === b.id)).toBe(true);
  });
  it("keeps the mountain trail walkable", () => { for (const [x, z] of [[-128, -40], [-98, -62], [-92, -104], [-58, -138]] as const) expect(slopeAt(l, x, z)).toBeLessThan(1.1); });
});

describe("objects", () => {
  const good: ObjectData = { id: "00000000-0000-4000-85ba-5245b6b7365b", kind: "crate", pos: [1, 2, 3], rot: [0, 0, 0], scale: [1, 1, 1], a: "#AABBCC", b: "#112233", finish: 1, props: {} };
  it("accepts good ones and forces the rest inside the database limits", () => {
    expect(cleanObject(good)).toMatchObject({ a: "#aabbcc", pos: [1, 2, 3] });
    expect(cleanObject({ ...good, pos: [9e9, 0, 0], scale: [0, -3, 99], rot: [20, 0, 0], finish: 77 })).toMatchObject({ pos: [1000, 0, 0], scale: [0.1, 3, 12], finish: 4 });
    expect(Math.abs(cleanObject({ ...good, rot: [20, 0, 0] })!.rot[0])).toBeLessThanOrEqual(Math.PI + 1e-6);
  });
  it.each([[null], [{ ...good, id: "x" }], [{ ...good, pos: [NaN, 0, 0] }], [{ ...good, a: "red" }], [{ ...good, kind: "Bad Kind" }], [{ ...good, props: { x: "y".repeat(25000) } }]])("refuses a malformed one (%#)", (o) => { expect(cleanObject(o)).toBeNull(); });
});
