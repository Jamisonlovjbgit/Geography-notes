/** The shape of the ground: heights on a grid, what covers it, and where vegetation was cleared. */
import { clamp } from "./noise.ts";

export const GROUND = { auto: 0, grass: 1, path: 2, sand: 3, rock: 4, snow: 5, soil: 6 } as const;
export const GROUND_NAMES = ["Natural", "Grass", "Path", "Sand", "Rock", "Snow", "Soil"] as const;
export interface WaterBody { x: number; z: number; r: number; level: number }
export interface Land {
  n: number; step: number; half: number;
  /** As generated, before anybody shaped it. */
  base: Float32Array; baseGround: Uint8Array;
  height: Float32Array; ground: Uint8Array; cleared: Uint8Array;
  water: WaterBody[];
  spawn: [number, number]; spawnYaw: number;
}
/** What the database stores: only the differences, as flat [index, value] pairs. Heights are in centimetres. */
export interface LandEdits { v: 1; h: number[]; g: number[]; c: number[] }

export function createLand(n: number, step: number): Land {
  return { n, step, half: ((n - 1) * step) / 2, base: new Float32Array(n * n), baseGround: new Uint8Array(n * n), height: new Float32Array(n * n), ground: new Uint8Array(n * n), cleared: new Uint8Array(n * n), water: [], spawn: [0, 0], spawnYaw: 0 };
}

/** Exact height of the drawn triangle under a point, so feet and objects rest on what you see. */
export function heightAt(l: Land, x: number, z: number): number {
  const gx = clamp((x + l.half) / l.step, 0, l.n - 1.0001), gz = clamp((z + l.half) / l.step, 0, l.n - 1.0001);
  const i = Math.floor(gx), j = Math.floor(gz), u = gx - i, v = gz - j, k = j * l.n + i;
  const a = l.height[k]!, b = l.height[k + 1]!, c = l.height[k + l.n]!, d = l.height[k + l.n + 1]!;
  return u + v < 1 ? a + (b - a) * u + (c - a) * v : d + (c - d) * (1 - u) + (b - d) * (1 - v);
}
export function slopeAt(l: Land, x: number, z: number): number {
  const e = l.step * 0.5;
  return Math.hypot(heightAt(l, x + e, z) - heightAt(l, x - e, z), heightAt(l, x, z + e) - heightAt(l, x, z - e)) / (2 * e);
}
export function cellAt(l: Land, x: number, z: number): number {
  return clamp(Math.round((z + l.half) / l.step), 0, l.n - 1) * l.n + clamp(Math.round((x + l.half) / l.step), 0, l.n - 1);
}
/** Water surface over a point, or -Infinity on dry land. The sea is always at zero. */
export function waterAt(l: Land, x: number, z: number): number {
  const h = heightAt(l, x, z);
  for (const w of l.water) if (h < w.level && Math.hypot(x - w.x, z - w.z) < w.r) return w.level;
  return h < 0 ? 0 : -Infinity;
}

export function encodeEdits(l: Land): LandEdits {
  const out: LandEdits = { v: 1, h: [], g: [], c: [] };
  for (let i = 0; i < l.height.length; i++) {
    const d = Math.round((l.height[i]! - l.base[i]!) * 100);
    if (d) out.h.push(i, d);
    if (l.ground[i]) out.g.push(i, l.ground[i]!);
    if (l.cleared[i]) out.c.push(i);
  }
  return out;
}
export function applyEdits(l: Land, e: LandEdits | null): void {
  l.height.set(l.base); l.ground.fill(0); l.cleared.fill(0);
  if (!e) return;
  const size = l.height.length, ok = (i: number | undefined): i is number => Number.isInteger(i) && i! >= 0 && i! < size;
  for (let k = 0; k + 1 < e.h.length; k += 2) if (ok(e.h[k])) l.height[e.h[k]!] = l.base[e.h[k]!]! + clamp(e.h[k + 1]! / 100, -80, 120);
  for (let k = 0; k + 1 < e.g.length; k += 2) if (ok(e.g[k])) l.ground[e.g[k]!] = clamp(e.g[k + 1]! | 0, 0, 6);
  for (const i of e.c) if (ok(i)) l.cleared[i] = 1;
}

export type Brush = "raise" | "lower" | "smooth" | "flatten" | "paint" | "clear" | "regrow";
/** Apply one brush dab. Returns the touched rectangle in grid cells, or null when nothing changed. */
export function dab(l: Land, brush: Brush, x: number, z: number, radius: number, strength: number, ground: number, level: number): [number, number, number, number] | null {
  const cx = (x + l.half) / l.step, cz = (z + l.half) / l.step, r = radius / l.step;
  const x0 = Math.max(0, Math.ceil(cx - r)), x1 = Math.min(l.n - 1, Math.floor(cx + r)), z0 = Math.max(0, Math.ceil(cz - r)), z1 = Math.min(l.n - 1, Math.floor(cz + r));
  if (x0 > x1 || z0 > z1) return null;
  const before = brush === "smooth" ? l.height.slice() : l.height;
  for (let j = z0; j <= z1; j++) for (let i = x0; i <= x1; i++) {
    const d = Math.hypot(i - cx, j - cz) / r;
    if (d >= 1) continue;
    const k = j * l.n + i, w = (1 - d * d) ** 2;
    if (brush === "paint") { if (d < 0.9) l.ground[k] = ground; }
    else if (brush === "clear") l.cleared[k] = 1;
    else if (brush === "regrow") l.cleared[k] = 0;
    else {
      // Keep the outermost ring at sea depth, so an island never ends in a cliff at the edge of the world.
      const edge = Math.min(i, j, l.n - 1 - i, l.n - 1 - j);
      if (edge < 3) continue;
      let h = l.height[k]!;
      if (brush === "raise") h += strength * w;
      else if (brush === "lower") h -= strength * w;
      else if (brush === "flatten") h += (level - h) * clamp(strength * w, 0, 1);
      else { const avg = (before[k - 1]! + before[k + 1]! + before[k - l.n]! + before[k + l.n]!) / 4; h += (avg - h) * clamp(strength * w, 0, 1); }
      l.height[k] = clamp(h, -20, 120);
    }
  }
  return [x0, z0, x1, z1];
}
