import { describe, expect, it } from "vitest";
import { SolidWorld } from "../../shared/world/solid.ts";
import { newBody, step, type Body, type Wish } from "../../shared/world/walk.ts";
import { createLand, heightAt, waterAt } from "../../shared/world/land.ts";
import { generateMain, mainObjects, REGIONS } from "../../shared/world/main.ts";
import { generateLand } from "../../shared/world/generate.ts";
import { parseConfig } from "../../shared/world/config.ts";
import type { Vec3 } from "../../shared/world/objects.ts";

const flat = createLand(65, 2), at = (kind: string, pos: Vec3, over: { rot?: Vec3; scale?: Vec3 } = {}) => ({ id: kind + pos, kind, pos, rot: [0, 0, 0] as Vec3, scale: [1, 1, 1] as Vec3, ...over });
flat.height.fill(5); flat.base.fill(5);
const go = (b: Body, w: Partial<Wish>, sec: number, land = flat, s = new SolidWorld(), dt = 1 / 60) => { for (let t = 0; t < sec; t += dt) step(b, { x: 0, z: 0, run: false, jump: false, crouch: false, ...w }, dt, land, s); return b; };

describe("moving on foot", () => {
  it("walks, runs faster, and jumps about a metre", () => { expect(go(newBody([0, 5, 0]), { x: 1 }, 2).pos[0]).toBeGreaterThan(8); expect(go(newBody([0, 5, 0]), { x: 1, run: true }, 2).pos[0]).toBeGreaterThan(13); const b = go(newBody([0, 5, 0]), {}, 0.2); let top = 0; for (let i = 0; i < 60; i++) { go(b, { jump: i === 0 }, 1 / 60); top = Math.max(top, b.pos[1]); } expect(top).toBeGreaterThan(5.9); expect(top).toBeLessThan(6.4); expect(b.ground).toBe(true); });
  it.each([1 / 144, 1 / 60, 1 / 15, 1 / 5])("stops at walls when a frame lasts %f s", (dt) => { const s = new SolidWorld(); s.set(at("wall", [3, 5, 0], { rot: [0, Math.PI / 2, 0] })); const b = go(newBody([0, 5, 0]), { x: 1, run: true }, 2, flat, s, dt); expect(b.pos[0]).toBeLessThan(2.7); expect(b.pos[0]).toBeGreaterThan(2.2); });
  it("goes through a doorway, up stairs and up a ramp", () => {
    const s = new SolidWorld(); s.set(at("wall_door", [0, 5, -3])); expect(go(newBody([0, 5, 0]), { z: -1 }, 2, flat, s).pos[2]).toBeLessThan(-5);
    const t = new SolidWorld(); t.set(at("stairs", [0, 5, -4])); const b = newBody([0, 5, 0]); let top = 0; for (let i = 0; i < 150; i++) { go(b, { z: -1 }, 1 / 60, flat, t); top = Math.max(top, b.pos[1]); } expect(top).toBeCloseTo(8, 0);
    const r = new SolidWorld(); r.set(at("ramp", [0, 5, -3])); expect(go(newBody([0, 5, 0]), { z: -1 }, 0.93, flat, r).pos[1]).toBeGreaterThan(5.55);
  });
  it("walks through a door only once it is switched off", () => { const s = new SolidWorld(), d = at("door", [0, 5, -2]); s.set(d); expect(go(newBody([0, 5, 0]), { z: -1 }, 2, flat, s).pos[2]).toBeGreaterThan(-1.8); s.solid(d.id, false); expect(go(newBody([0, 5, 0]), { z: -1 }, 2, flat, s).pos[2]).toBeLessThan(-4); });
  it("stays low under something low", () => { const s = new SolidWorld(); s.set(at("floor", [0, 6.35, 0])); const b = go(newBody([0, 5, 3.5]), { crouch: true, z: -1 }, 1.6, flat, s); expect(b.pos[2]).toBeLessThan(1); go(b, {}, 0.5, flat, s); expect(b.crouching).toBe(true); go(b, { z: 1 }, 3, flat, s); expect(b.crouching).toBe(false); });
  it("picks the nearest object with a ray", () => { const s = new SolidWorld(); s.set(at("cube", [0, 0, -5])); s.set(at("sphere", [0, 0, -3])); s.set(at("ramp", [6, 0, 0])); expect(s.ray([0, 0.5, 0], [0, 0, -1], 50)).toMatchObject({ id: "sphere0,0,-3" }); expect(s.ray([0, 0.5, 0], [0, 0, -1], 50)!.t).toBeCloseTo(2.5, 1); expect(s.ray([0, 0.5, 0], [0, 0, -1], 50, (i) => i.startsWith("cube"))!.t).toBeCloseTo(4.5); expect(s.ray([0, 0.5, 0], [0, 0, 1], 50)).toBeNull(); expect(s.ray([0.9, 0.95, 0], [0, 0, -1], 50)).toBeNull(); });
});

describe("the islands can be walked", () => {
  const main = generateMain(), solids = new SolidWorld(); for (const o of mainObjects(main)) solids.set(o);
  it("cannot be climbed where they are sheer", () => { const c = createLand(65, 2); for (let j = 0; j < 65; j++) for (let i = 0; i < 65; i++) c.height[j * 65 + i] = 5 + Math.max(0, i - 34) * 7; const b = go(newBody([0, 5, 0]), { x: 1, run: true, jump: true }, 6, c); expect(b.pos[1]).toBeLessThan(8); });
  it("lets people stand at every region, not inside something", () => { for (const r of REGIONS) { const b = go(newBody([r.x, heightAt(main, r.x, r.z) + 2, r.z + 9]), {}, 1.5, main, solids); expect(b.ground || b.swimming, r.name).toBe(true); const x = b.pos[0]; go(b, { x: 1 }, 1, main, solids); expect(Math.abs(b.pos[0] - x), r.name).toBeGreaterThan(1); } });
  it.each([["the plaza to the Creative District", [[22, 40], [60, 34], [104, 40], [150, 40], [196, 40]]], ["the plaza to the beach", [[-4, 62], [-14, 110], [-6, 160], [-18, 212]]], ["the plaza to the portals", [[14, 20], [48, -14], [92, -46], [124, -78]]], ["the plaza to the Text Fields", [[-22, 44], [-60, 58], [-100, 82], [-116, 90]]], ["the plaza to the village", [[14, 60], [34, 92], [58, 122], [70, 132]]], ["the mountain trail, bridge included", [[-132, 62], [-136, 30], [-134, -8], [-128, -40], [-98, -62], [-84, -80], [-92, -104], [-70, -122], [-90, -140], [-58, -138], [-36, -150]]]] as [string, [number, number][]][])("on foot along %s", (_, line) => {
    const b = newBody([line[0]![0], heightAt(main, ...line[0]!) + 1, line[0]![1]]);
    for (const [x, z] of line.slice(1)) { let t = 0; while (Math.hypot(x - b.pos[0], z - b.pos[2]) > 2.5) { const d = Math.hypot(x - b.pos[0], z - b.pos[2]); step(b, { x: (x - b.pos[0]) / d, z: (z - b.pos[2]) / d, run: false, jump: false, crouch: false }, 1 / 30, main, solids); if ((t += 1 / 30) > 40) throw new Error(`stuck at ${b.pos.map((v) => v.toFixed(1))} on the way to ${x}, ${z}`); } expect(b.swimming, `dry at ${x}, ${z}`).toBe(false); }
  });
  it("arrives on dry land on private islands", () => { for (let i = 0; i < 30; i++) { const l = generateLand(parseConfig({ v: 1, seed: i * 7919, biome: "pine", size: "sml"[i % 3], water: ["none", "lake", "stream"][i % 3], relief: (i % 5) / 4 })); expect(waterAt(l, ...l.spawn)).toBe(-Infinity); } });
});
