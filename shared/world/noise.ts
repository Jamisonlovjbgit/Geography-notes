/** Deterministic noise. Integer hashing only, so every browser and Node build the same island from a seed. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export function hash2(seed: number, x: number, y: number): number {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ (seed | 0);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b); h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
/** Value noise in [-1, 1]. */
export function noise2(seed: number, x: number, y: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), u = fade(x - ix), v = fade(y - iy);
  const a = hash2(seed, ix, iy), b = hash2(seed, ix + 1, iy), c = hash2(seed, ix, iy + 1), d = hash2(seed, ix + 1, iy + 1);
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 2 - 1;
}
export function fbm(seed: number, x: number, y: number, octaves = 4): number {
  let sum = 0, amp = 0.5, total = 0;
  for (let i = 0; i < octaves; i++) { sum += noise2(seed + i * 1013, x, y) * amp; total += amp; amp *= 0.5; x = x * 2.03 + 17.1; y = y * 2.03 - 9.7; }
  return sum / total;
}
/** Sharp crests in [0, 1], for mountains. */
export function ridged(seed: number, x: number, y: number, octaves = 4): number {
  let sum = 0, amp = 0.5, total = 0;
  for (let i = 0; i < octaves; i++) { const r = 1 - Math.abs(noise2(seed + i * 757, x, y)); sum += r * r * amp; total += amp; amp *= 0.5; x = x * 2.1 + 5.3; y = y * 2.1 + 1.7; }
  return sum / total;
}
export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (lo: number, hi: number, v: number) => { const t = clamp((v - lo) / (hi - lo), 0, 1); return t * t * (3 - 2 * t); };

/** A stable UUID made from a name, for objects that belong to the world rather than to a player. */
export function nameId(name: string): string {
  let h = "";
  for (let i = 0; i < 4; i++) { let x = 2166136261 ^ (i * 0x9e3779b1); for (const c of name) x = Math.imul(x ^ c.charCodeAt(0), 16777619); h += (x >>> 0).toString(16).padStart(8, "0"); }
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
