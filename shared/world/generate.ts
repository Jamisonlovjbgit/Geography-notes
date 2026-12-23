/** Private islands: everything here follows from the configuration alone. */
import { clamp, fbm, hash2, lerp, mulberry32, nameId, noise2, ridged, smooth } from "./noise.ts";
import { BIOME_STYLE, GRID, SIZE_STEP, type IslandConfig, type VegetationKind } from "./config.ts";
import { createLand, GROUND, heightAt, slopeAt, type Land } from "./land.ts";
import type { ObjectData } from "./objects.ts";

/**
 * Islands made with the first generator, whose source was lost. Their saved objects tell how high the ground was
 * where people had built, so it is put back there: [x, z, radius, level, rise per metre towards +x].
 */
const FIRST_GENERATION: Record<string, [number, number, number, number, number][]> = { "1440667545:s:pine:lake": [[24, -16, 12, -1.66, 0.19]] };
export function restoreGround(l: Land, c: IslandConfig): void {
  for (const [cx, cz, r, level, rise] of FIRST_GENERATION[`${c.seed}:${c.size}:${c.biome}:${c.water}`] ?? []) for (let k = 0; k < l.base.length; k++) { const x = (k % l.n) * l.step - l.half, z = Math.floor(k / l.n) * l.step - l.half, d = Math.hypot(x - cx, z - cz); if (d < r * 2) { const t = smooth(r, r * 2, d); l.base[k] = (level + (x - cx) * rise) * (1 - t) + l.base[k]! * t; l.height[k] = l.base[k]!; } }
}
export function generateLand(c: IslandConfig): Land {
  const l = createLand(GRID, SIZE_STEP[c.size]), rnd = mulberry32(c.seed), s = c.seed;
  const R = l.half * 0.78, scale = 1 / (l.half * 0.55);
  const peakAngle = rnd() * Math.PI * 2, px = Math.cos(peakAngle) * R * 0.5, pz = Math.sin(peakAngle) * R * 0.5;
  const peakHeight = (8 + 46 * c.relief) * (0.8 + l.step * 0.1), plateau = 3.6;
  const wa = peakAngle + (rnd() < 0.5 ? 1 : -1) * (1.5 + rnd() * 0.7), lakeX = Math.cos(wa) * R * 0.52, lakeZ = Math.sin(wa) * R * 0.52, lakeR = l.half * (0.13 + rnd() * 0.05);
  // A stream leaves the foot of the mountain, bends around the middle and reaches the coast.
  const stream: [number, number][] = [];
  if (c.water === "stream") for (let i = 0; i <= 24; i++) { const t = i / 24, a = lerp(peakAngle + 0.35, wa + 0.15, t), r = lerp(R * 0.42, R * 1.35, t) + Math.sin(t * 9 + s % 7) * R * 0.05; stream.push([Math.cos(a) * r, Math.sin(a) * r]); }

  for (let j = 0; j < l.n; j++) for (let i = 0; i < l.n; i++) {
    const x = i * l.step - l.half, z = j * l.step - l.half, k = j * l.n + i, dist = Math.hypot(x, z), ang = Math.atan2(z, x);
    // The coast wobbles with the angle (sampled on a circle, so it closes) and with position.
    const coast = R * (1 + 0.2 * fbm(s + 11, Math.cos(ang) * 1.7 + 9, Math.sin(ang) * 1.7 + 9, 3) + 0.08 * fbm(s + 12, x * scale * 3, z * scale * 3, 3));
    const inland = 1 - dist / coast;
    const shore = smooth(-0.28, 0.05, inland) * 9 - 7.6 + smooth(0.03, 0.2, inland) * (plateau - 1.4);
    const hills = (fbm(s + 21, x * scale * 2.2, z * scale * 2.2, 4) * 0.5 + 0.35) * (2 + 9 * c.relief) * smooth(0.1, 0.42, inland);
    const md = Math.hypot(x - px, z - pz) / (R * 0.56), mountain = peakHeight * Math.pow(clamp(1 - md, 0, 1), 1.55) * (0.5 + 0.75 * ridged(s + 31, x * scale * 2.6, z * scale * 2.6)) * smooth(0.04, 0.3, inland);
    let h = shore + Math.max(0, hills) + mountain;
    // A level clearing in the middle: somewhere to arrive and to start building.
    const clearing = 1 - smooth(l.half * 0.17, l.half * 0.32, dist + noise2(s + 41, x * 0.05, z * 0.05) * 5);
    h = lerp(h, plateau + noise2(s + 42, x * 0.03, z * 0.03) * 0.25, clearing);
    if (c.water === "lake") { const d = Math.hypot(x - lakeX, z - lakeZ) + noise2(s + 51, x * 0.06, z * 0.06) * lakeR * 0.3; h = lerp(h, -2.4, 1 - smooth(lakeR * 0.45, lakeR * 1.35, d)); }
    for (let q = 0, best = 1e9; q + 1 < stream.length; q++) {
      best = Math.min(best, segment(x, z, stream[q]!, stream[q + 1]!));
      if (q + 2 === stream.length) { const w = 2.2 + l.step; h = Math.min(h, lerp(-1.6, h, smooth(w * 0.55, w * 2.6, best))); }
    }
    l.base[k] = clamp(h, -9, 110);
    l.baseGround[k] = GROUND.auto;
  }
  l.height.set(l.base); restoreGround(l, c);
  l.spawn = [0, l.half * 0.06]; l.spawnYaw = Math.atan2(-(px - l.spawn[0]), -(pz - l.spawn[1]));
  return l;
}

export function segment(x: number, z: number, a: readonly [number, number], b: readonly [number, number]): number {
  const dx = b[0] - a[0], dz = b[1] - a[1], t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
}

export interface Plant { kind: VegetationKind; x: number; z: number; y: number; turn: number; size: number; tint: number }
/** Where things grow. Reads the land as it is now, so shaping, painting and clearing change it. */
export function scatter(l: Land, c: Pick<IslandConfig, "seed" | "biome">, blocked?: (x: number, z: number) => boolean, spacing = 5): Plant[] {
  const style = BIOME_STYLE[c.biome], out: Plant[] = [], s = c.seed ^ 0x5bd1e995, cells = Math.floor((l.half * 2) / spacing);
  const add = (kind: VegetationKind, x: number, z: number, y: number, r: number, size: number) => out.push({ kind, x, z, y, turn: r * Math.PI * 2, size, tint: (r * 97) % 1 });
  for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) {
    const r = [hash2(s, i, j), hash2(s + 1, i, j), hash2(s + 2, i, j), hash2(s + 3, i, j)] as const;
    const x = (i + 0.15 + r[0] * 0.7) * spacing - l.half, z = (j + 0.15 + r[1] * 0.7) * spacing - l.half, y = heightAt(l, x, z), k = cellAtFast(l, x, z);
    if (y < 0.7 || l.cleared[k]) continue;
    const ground = l.ground[k]! || l.baseGround[k]!;
    if (ground === GROUND.path || ground === GROUND.sand || blocked?.(x, z)) continue;
    const slope = slopeAt(l, x, z), wooded = fbm(s + 9, x * 0.022, z * 0.022, 3) * 0.5 + 0.5, middle = Math.hypot(x, z) / l.half;
    const open = smooth(0.12, 0.3, middle), chance = clamp((wooded - (1 - style.forest)) * 3.2 + 0.05, 0.015, 0.85) * open;
    if (y > 1.8 && slope < 0.75 && y < style.snowLine + 6 && ground !== GROUND.rock && r[2] < chance) {
      let pick = r[3], kind: VegetationKind = style.trees[0]![0];
      for (const [t, share] of style.trees) { if (pick < share) { kind = t; break; } pick -= share; }
      add(kind, x, z, y, r[3], 0.75 + r[1] * 0.7);
    } else if (slope > 0.7 ? r[2] < 0.35 : r[2] > 0.975) add("rock", x, z, y - 0.15, r[3], 0.5 + r[0] * 1.6);
    else if (y > 1.6 && slope < 0.7 && r[2] > 0.72) add(r[2] > 0.9 ? "bush" : r[2] > 0.84 && c.biome !== "dune" && c.biome !== "frost" ? "flower" : "grass", x, z, y, r[3], 0.7 + r[1] * 0.6);
    else if (y < 1.6 && r[2] > 0.82 && c.biome !== "frost") add("reed", x, z, y, r[3], 0.7 + r[1] * 0.6);
  }
  return out;
}
function cellAtFast(l: Land, x: number, z: number): number { return clamp(Math.round((z + l.half) / l.step), 0, l.n - 1) * l.n + clamp(Math.round((x + l.half) / l.step), 0, l.n - 1); }

/** Every island gets something to walk towards, plus an arrival jetty. World-owned, so it cannot be edited. */
export function landmarks(l: Land, c: IslandConfig): ObjectData[] {
  const rnd = mulberry32(c.seed ^ 0x2f6e2b1), out: ObjectData[] = [];
  const put = (kind: string, x: number, z: number, turn: number, scale = 1, y = heightAt(l, x, z)) =>
    out.push({ id: nameId(`${c.seed}:${out.length}:${kind}`), kind, pos: [x, y, z], rot: [0, turn, 0], scale: [scale, scale, scale], a: "#a9a297", b: "#6f7f86", finish: 0, props: {}, fixed: true });
  const kinds = ["stone_circle", "lighthouse", "arch_ruin", "obelisk", "watchtower"], kind = kinds[Math.floor(rnd() * kinds.length)]!;
  let best: [number, number, number] = [-1, 0, 0];
  for (let i = 0; i < 80; i++) {
    const a = rnd() * 6.283, r = l.half * (0.35 + rnd() * 0.35), x = Math.cos(a) * r, z = Math.sin(a) * r, h = heightAt(l, x, z);
    const score = h > 2.2 ? (kind === "lighthouse" ? 20 - Math.abs(h - 4) : h) - slopeAt(l, x, z) * 30 : -1;
    if (score > best[0]) best = [score, x, z];
  }
  if (best[0] > 0) put(kind, best[1], best[2], rnd() * 6.283);
  // Walk out from the middle until the beach meets the water, and put the jetty there.
  const a = Math.atan2(l.spawn[1], l.spawn[0]) + 0.4;
  for (let r = l.half * 0.3; r < l.half; r += 1) { const x = Math.cos(a) * r, z = Math.sin(a) * r; if (heightAt(l, x, z) < 0.25) { put("jetty", x, z, Math.PI / 2 - a, 1, 0.9); break; } }
  return out;
}
