/** Collisions and picking against the same solids that are drawn. No rendering library, so tests can run it. */
import { kindOf, type Part } from "./catalog.ts";
import type { ObjectData, Vec3 } from "./objects.ts";

export type M3 = [number, number, number, number, number, number, number, number, number];
/** Rotation matrix for Euler angles applied in XYZ order, as three.js does. Rows first. */
export function rotation([x, y, z]: Vec3): M3 { const a = Math.cos(x), b = Math.sin(x), c = Math.cos(y), d = Math.sin(y), e = Math.cos(z), f = Math.sin(z); return [c * e, -c * f, d, a * f + b * e * d, a * e - b * f * d, -b * c, b * f - a * e * d, b * e + a * f * d, a * c]; }
export const mul = (m: M3, n: M3): M3 => { const o = [] as unknown as M3; for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = m[r * 3]! * n[c]! + m[r * 3 + 1]! * n[c + 3]! + m[r * 3 + 2]! * n[c + 6]!; return o; };
const apply = (m: M3, x: number, y: number, z: number): Vec3 => [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z];
const unapply = (m: M3, x: number, y: number, z: number): Vec3 => [m[0] * x + m[3] * y + m[6] * z, m[1] * x + m[4] * y + m[7] * z, m[2] * x + m[5] * y + m[8] * z];

export interface Solid { id: string; s: Part["s"]; c: Vec3; h: Vec3; m: M3; soft: boolean; r: number }
export interface Placed { id: string; kind: string; pos: Vec3; rot: Vec3; scale: Vec3; props?: ObjectData["props"] }
/** Bounds of a kind around its own origin, before scale: [centre, half size]. */
const boundsCache = new Map<string, [Vec3, Vec3]>();
export function kindBounds(o: Pick<Placed, "kind" | "props">): [Vec3, Vec3] {
  const mesh = o.props?.mesh; if (mesh?.v.length) return extent(mesh.v.length / 3, (i) => [mesh.v[i * 3]!, mesh.v[i * 3 + 1]!, mesh.v[i * 3 + 2]!]);
  let b = boundsCache.get(o.kind); if (b) return b; const k = kindOf(o.kind), pts: Vec3[] = [];
  for (const p of k.parts) { const m = rotation(p.r ?? [0, 0, 0]); for (let i = 0; i < 8; i++) { const q = apply(m, (i & 1 ? 0.5 : -0.5) * p.d[0], (i & 2 ? 0.5 : -0.5) * p.d[1], (i & 4 ? 0.5 : -0.5) * p.d[2]); pts.push([p.p[0] + q[0], p.p[1] + q[1], p.p[2] + q[2]]); } }
  if (!k.parts.length && k.panel) { const { w, h, p } = k.panel; pts.push([p[0] - w / 2, p[1] - h / 2, -0.1], [p[0] + w / 2, p[1] + h / 2, 0.1]); }
  b = extent(pts.length, (i) => pts[i]!); boundsCache.set(o.kind, b); return b;
}
function extent(n: number, at: (i: number) => Vec3): [Vec3, Vec3] { const lo: Vec3 = [1e9, 1e9, 1e9], hi: Vec3 = [-1e9, -1e9, -1e9]; for (let i = 0; i < n; i++) { const p = at(i); for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k]!, p[k]!); hi[k] = Math.max(hi[k]!, p[k]!); } } if (!n) return [[0, 0.5, 0], [0.5, 0.5, 0.5]]; return [lo.map((v, k) => (v + hi[k]!) / 2) as Vec3, lo.map((v, k) => Math.max(0.02, (hi[k]! - v) / 2)) as Vec3]; }

export function solidsOf(o: Placed): Solid[] {
  const m = rotation(o.rot), k = kindOf(o.kind), parts: Part[] = o.props?.mesh ? [] : k.parts, out: Solid[] = [];
  const add = (s: Part["s"], p: Vec3, d: Vec3, r: Vec3 | undefined, soft: boolean) => { const c = apply(m, p[0] * o.scale[0], p[1] * o.scale[1], p[2] * o.scale[2]), h = d.map((v, i) => (Math.abs(v) * o.scale[i]!) / 2) as Vec3; out.push({ id: o.id, s, c: [o.pos[0] + c[0], o.pos[1] + c[1], o.pos[2] + c[2]], h, m: r ? mul(m, rotation(r)) : m, soft, r: Math.hypot(...h) }); };
  for (const p of parts) add(p.s, p.p, p.d, p.r, !!p.soft);
  if (!parts.length) { const [c, h] = kindBounds(o); add("box", c, h.map((v) => v * 2) as Vec3, undefined, !o.props?.mesh); }
  return out;
}

/** Nearest point of a solid's surface to a point, in the solid's own axes, with whether the point is inside. */
function nearest(s: Solid, x: number, y: number, z: number): { p: Vec3; n: Vec3; d: number } {
  const [hx, hy, hz] = s.h;
  if (s.s === "cyl" || s.s === "cone" || s.s === "ring") {
    const k = s.s === "cone" ? Math.max(0.05, (hy - y) / (2 * hy)) : 1, rx = hx * Math.min(1, k), rz = hz * Math.min(1, k), rad = Math.hypot(x / rx, z / rz) || 1e-6;
    if (rad <= 1 && Math.abs(y) <= hy) { const side = (1 - rad) * Math.min(rx, rz), top = hy - y, bottom = y + hy; if (side < top && side < bottom) { const l = Math.hypot(x, z) || 1; return { p: [x / rad, y, z / rad], n: [x / l, 0, z / l], d: -side }; } return top < bottom ? { p: [x, hy, z], n: [0, 1, 0], d: -top } : { p: [x, -hy, z], n: [0, -1, 0], d: -bottom }; }
    const q = Math.max(1, rad), px = x / q, pz = z / q, py = Math.max(-hy, Math.min(hy, y)), dx = x - px, dy = y - py, dz = z - pz, d = Math.hypot(dx, dy, dz) || 1e-6; return { p: [px, py, pz], n: [dx / d, dy / d, dz / d], d };
  }
  if (s.s === "ball") { const l = Math.hypot(x / hx, y / hy, z / hz) || 1e-6, p: Vec3 = [x / l, y / l, z / l]; const n: Vec3 = [p[0] / hx ** 2, p[1] / hy ** 2, p[2] / hz ** 2], q = Math.hypot(...n) || 1; const d = Math.hypot(x - p[0], y - p[1], z - p[2]) * (l < 1 ? -1 : 1); return { p, n: [n[0] / q, n[1] / q, n[2] / q], d }; }
  if (s.s === "wedge" || s.s === "gable") {
    // Prisms: half-spaces for each face. A wedge rises towards -z; a gable has its ridge along z.
    const planes: [number, number, number, number][] = s.s === "wedge" ? [[0, -1, 0, hy], [0, 0, -1, hz], [1, 0, 0, hx], [-1, 0, 0, hx], slope(0, hz, hy)] : [[0, -1, 0, hy], [0, 0, 1, hz], [0, 0, -1, hz], roof(hx, hy, 1), roof(hx, hy, -1)];
    let best = -1e9, n: Vec3 = [0, 1, 0]; for (const [a, b, c, d] of planes) { const e = a * x + b * y + c * z - d; if (e > best) { best = e; n = [a, b, c]; } } return { p: [x - n[0] * best, y - n[1] * best, z - n[2] * best], n, d: best };
  }
  const cx = Math.max(-hx, Math.min(hx, x)), cy = Math.max(-hy, Math.min(hy, y)), cz = Math.max(-hz, Math.min(hz, z));
  if (cx === x && cy === y && cz === z) { const g: [number, Vec3][] = [[hx - x, [1, 0, 0]], [x + hx, [-1, 0, 0]], [hy - y, [0, 1, 0]], [y + hy, [0, -1, 0]], [hz - z, [0, 0, 1]], [z + hz, [0, 0, -1]]]; const [d, n] = g.reduce((a, b) => (b[0] < a[0] ? b : a)); return { p: [x + n[0] * d, y + n[1] * d, z + n[2] * d], n, d: -d }; }
  const dx = x - cx, dy = y - cy, dz = z - cz, d = Math.hypot(dx, dy, dz); return { p: [cx, cy, cz], n: [dx / d, dy / d, dz / d], d };
}
const slope = (_: number, hz: number, hy: number): [number, number, number, number] => { const l = Math.hypot(hy, hz); return [0, hz / l, hy / l, 0]; };
const roof = (hx: number, hy: number, s: number): [number, number, number, number] => { const l = Math.hypot(2 * hy, hx); return [(s * 2 * hy) / l, hx / l, 0, (hx * hy) / l]; };

const CELL = 8;
export class SolidWorld {
  private grid = new Map<number, Solid[]>(); private byId = new Map<string, Solid[]>(); private off = new Set<string>();
  private cells(s: Solid): number[] { const out: number[] = []; for (let i = Math.floor((s.c[0] - s.r) / CELL); i <= Math.floor((s.c[0] + s.r) / CELL); i++) for (let j = Math.floor((s.c[2] - s.r) / CELL); j <= Math.floor((s.c[2] + s.r) / CELL); j++) out.push(i * 4096 + j); return out; }
  set(o: Placed): void { this.remove(o.id); const list = solidsOf(o); this.byId.set(o.id, list); for (const s of list) for (const c of this.cells(s)) { const g = this.grid.get(c); if (g) g.push(s); else this.grid.set(c, [s]); } }
  remove(id: string): void { for (const s of this.byId.get(id) ?? []) for (const c of this.cells(s)) { const g = this.grid.get(c); const i = g?.indexOf(s) ?? -1; if (i >= 0) g!.splice(i, 1); } this.byId.delete(id); }
  /** Switch collisions off, for opened doors and hidden objects. It can still be picked. */
  solid(id: string, on: boolean): void { if (on) this.off.delete(id); else this.off.add(id); }
  clear(): void { this.grid.clear(); this.byId.clear(); this.off.clear(); }
  has(id: string): boolean { return this.byId.has(id); }

  /** Smallest upright box around everything that belongs to an object. */
  bounds(id: string): [Vec3, Vec3] | null { const list = this.byId.get(id); if (!list?.length) return null; const lo: Vec3 = [1e9, 1e9, 1e9], hi: Vec3 = [-1e9, -1e9, -1e9]; for (const s of list) for (let k = 0; k < 3; k++) { const e = Math.abs(s.m[k * 3]!) * s.h[0] + Math.abs(s.m[k * 3 + 1]!) * s.h[1] + Math.abs(s.m[k * 3 + 2]!) * s.h[2]; lo[k] = Math.min(lo[k]!, s.c[k]! - e); hi[k] = Math.max(hi[k]!, s.c[k]! + e); } return [lo, hi]; }
  ids(): IterableIterator<string> { return this.byId.keys(); }

  /** Push a sphere out of everything it overlaps. Returns the steepest support normal found and what it stands on. */
  push(p: Vec3, radius: number): { up: number; on: string | null } {
    let up = 0, on: string | null = null;
    for (const s of this.grid.get(Math.floor(p[0] / CELL) * 4096 + Math.floor(p[2] / CELL)) ?? []) {
      if (s.soft || this.off.has(s.id)) continue; const dx = p[0] - s.c[0], dy = p[1] - s.c[1], dz = p[2] - s.c[2]; if (dx * dx + dy * dy + dz * dz > (s.r + radius) ** 2) continue;
      const l = unapply(s.m, dx, dy, dz), near = nearest(s, l[0], l[1], l[2]), over = radius - near.d; if (over <= 0) continue;
      const n = apply(s.m, near.n[0], near.n[1], near.n[2]); p[0] += n[0] * over; p[1] += n[1] * over; p[2] += n[2] * over; if (n[1] > up) { up = n[1]; on = s.id; }
    }
    return { up, on };
  }
  /** First thing a ray meets. `accept` lets the caller skip objects. */
  ray(o: Vec3, d: Vec3, max: number, accept: (id: string) => boolean = () => true): { id: string; t: number; n: Vec3 } | null {
    let best: { id: string; t: number; n: Vec3 } | null = null; const seen = new Set<Solid>(), test = (s: Solid) => {
      if (seen.has(s)) return; seen.add(s); const oc: Vec3 = [o[0] - s.c[0], o[1] - s.c[1], o[2] - s.c[2]], b = oc[0] * d[0] + oc[1] * d[1] + oc[2] * d[2], c = oc[0] ** 2 + oc[1] ** 2 + oc[2] ** 2 - s.r ** 2; if (b * b - c < 0 || (c > 0 && b > 0)) return; if (!accept(s.id)) return;
      const lo = unapply(s.m, ...oc), ld = unapply(s.m, ...d); let t0 = 0, t1 = best?.t ?? max, axis = -1; for (let i = 0; i < 3; i++) { const h = s.h[i]!; if (Math.abs(ld[i]!) < 1e-9) { if (Math.abs(lo[i]!) > h) return; continue; } let a = (-h - lo[i]!) / ld[i]!, e = (h - lo[i]!) / ld[i]!; if (a > e) [a, e] = [e, a]; if (a > t0) { t0 = a; axis = i; } t1 = Math.min(t1, e); if (t0 > t1) return; }
      let n: Vec3 = [0, 1, 0];
      if (s.s === "box") { if (axis >= 0) { n = [0, 0, 0]; n[axis] = -Math.sign(ld[axis]!); } }
      else { // march inside the bounding box: every other shape has an exact distance or a bound on it
        let t = t0, hit = false; for (let i = 0; i < 48 && t <= t1; i++) { const q = nearest(s, lo[0] + ld[0] * t, lo[1] + ld[1] * t, lo[2] + ld[2] * t); if (q.d < 0.004) { hit = true; n = q.n; break; } t += Math.max(0.004, q.d * 0.9); } if (!hit) return; t0 = t; }
      best = { id: s.id, t: t0, n: apply(s.m, ...n) };
    };
    const len = Math.hypot(d[0], d[2]); if (len < 1e-6) { for (const s of this.grid.get(Math.floor(o[0] / CELL) * 4096 + Math.floor(o[2] / CELL)) ?? []) test(s); return best; }
    // Walk the grid along the ray.
    let i = Math.floor(o[0] / CELL), j = Math.floor(o[2] / CELL); const si = Math.sign(d[0]), sj = Math.sign(d[2]), di = Math.abs(CELL / d[0]), dj = Math.abs(CELL / d[2]); let ti = d[0] ? ((i + (si > 0 ? 1 : 0)) * CELL - o[0]) / d[0] : Infinity, tj = d[2] ? ((j + (sj > 0 ? 1 : 0)) * CELL - o[2]) / d[2] : Infinity, t = 0;
    while (t <= ((best as { t: number } | null)?.t ?? max)) { for (const s of this.grid.get(i * 4096 + j) ?? []) test(s); if (ti < tj) { t = ti; ti += di; i += si; } else { t = tj; tj += dj; j += sj; } } return best;
  }
}
