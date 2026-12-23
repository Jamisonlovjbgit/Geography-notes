/** How a body moves: walking, running, jumping, crouching, swimming. Pure, so tests can walk the islands. */
import { heightAt, waterAt, type Land } from "./land.ts";
import type { SolidWorld } from "./solid.ts";
import type { Vec3 } from "./objects.ts";

export interface Body { pos: Vec3; vel: Vec3; ground: boolean; swimming: boolean; crouching: boolean; on: string | null; air: number }
export interface Wish { x: number; z: number; run: boolean; jump: boolean; crouch: boolean }
export const EYE = 1.62, EYE_LOW = 1.05, WALK = 4.4, RUN = 7.6, LOW = 2.2, SWIM = 3.2, JUMP = 6.4, GRAVITY = 18, RADIUS = 0.34;
export const newBody = (pos: Vec3): Body => ({ pos: [...pos], vel: [0, 0, 0], ground: false, swimming: false, crouching: false, on: null, air: 0 });

export function step(b: Body, w: Wish, dt: number, land: Land, solids: SolidWorld): void {
  // Small steps, so nobody passes through a wall when the frame rate drops.
  const n = Math.max(1, Math.ceil((dt * Math.max(8, Math.hypot(...b.vel))) / 0.22)); for (let i = 0; i < n; i++) part(b, w, dt / n, land, solids);
}
function part(b: Body, w: Wish, dt: number, land: Land, solids: SolidWorld): void {
  const water = waterAt(land, b.pos[0], b.pos[2]), depth = water - b.pos[1]; b.swimming = depth > 1.15 || (b.swimming && depth > 0.95);
  const speed = b.swimming ? SWIM * (w.run ? 1.3 : 1) : b.crouching ? LOW : w.run ? RUN : WALK, k = 1 - Math.exp(-dt * (b.ground || b.swimming ? 12 : 3)), wade = depth > 0.35 && !b.swimming ? 0.65 : 1;
  b.vel[0] += (w.x * speed * wade - b.vel[0]) * k; b.vel[2] += (w.z * speed * wade - b.vel[2]) * k;
  if (b.swimming) { const target = depth > 1.35 ? 1.6 : depth < 1.2 ? -0.6 : 0; b.vel[1] += ((w.jump ? 2.2 : w.crouch ? -1.8 : target) - b.vel[1]) * (1 - Math.exp(-dt * 5)); }
  else { b.vel[1] -= GRAVITY * dt; if (w.jump && b.air < 0.12 && b.vel[1] <= 0.5) { b.vel[1] = JUMP; b.air = 1; b.ground = false; } }
  b.vel[1] = Math.max(-40, b.vel[1]); const before: Vec3 = [...b.pos], wasGround = b.ground; for (let i = 0; i < 3; i++) b.pos[i]! += b.vel[i]! * dt;

  let up = 0; b.on = null;
  // Three spheres make a body. The lowest one is round, which is what carries people up steps.
  for (let pass = 0; pass < 2; pass++) for (const y of b.crouching ? [RADIUS, 0.8] : [RADIUS, 0.95, 1.45]) { const p: Vec3 = [b.pos[0], b.pos[1] + y, b.pos[2]], r = solids.push(p, RADIUS), dy = p[1] - y - b.pos[1]; b.pos[0] = p[0]; b.pos[2] = p[2]; b.pos[1] += dy; if (y === RADIUS && r.up > up) { up = r.up; b.on = r.on; } if (dy < -0.001 && b.vel[1] > 0) b.vel[1] = 0; }
  // A step no higher than a stair is climbed instead of stopping people.
  const wanted = Math.hypot(b.vel[0], b.vel[2]) * dt, went = Math.hypot(b.pos[0] - before[0], b.pos[2] - before[2]);
  if (wasGround && wanted > 0.004 && went < wanted * 0.6) { const raised: Vec3 = [before[0] + b.vel[0] * dt * 1.5, before[1] + 0.42 + RADIUS, before[2] + b.vel[2] * dt * 1.5], x = raised[0], z = raised[2]; solids.push(raised, RADIUS); if (Math.hypot(raised[0] - x, raised[2] - z) < 0.01 && raised[1] < before[1] + 0.5 + RADIUS) { b.pos = [x, before[1] + 0.42, z]; b.vel[1] = Math.min(0, b.vel[1]); up = 1; } }

  const floor = heightAt(land, b.pos[0], b.pos[2]), drop = b.pos[1] - floor;
  if (drop <= 0 || (wasGround && b.vel[1] <= 0 && drop < 0.28 && !b.on && !b.swimming)) {
    const e = 0.4, gx = (heightAt(land, b.pos[0] + e, b.pos[2]) - heightAt(land, b.pos[0] - e, b.pos[2])) / (2 * e), gz = (heightAt(land, b.pos[0], b.pos[2] + e) - heightAt(land, b.pos[0], b.pos[2] - e)) / (2 * e), steep = Math.hypot(gx, gz), mx = b.pos[0] - before[0], mz = b.pos[2] - before[2], ahead = (mx * gx + mz * gz) / (Math.hypot(mx, mz) || 1);
    // Too steep to climb: slide sideways or down, never up. Crossing a slope is judged by the way one is heading.
    if ((steep > 2.6 || (steep > 1.5 && ahead > 0.9)) && floor > before[1] + 1e-4 && !b.swimming) { const along = (mx * gx + mz * gz) / (steep * steep); if (along > 0) { b.pos[0] -= gx * along; b.pos[2] -= gz * along; } b.pos[1] = Math.max(heightAt(land, b.pos[0], b.pos[2]), Math.min(before[1], b.pos[1])); } else b.pos[1] = floor;
    up = 1; b.vel[1] = Math.max(0, b.vel[1]);
  }
  b.ground = up > 0.55; if (b.ground) { b.air = 0; if (b.vel[1] < 0) b.vel[1] = 0; } else b.air += dt;
  // Stand up only where there is room.
  if (w.crouch && !b.swimming) b.crouching = true; else if (b.crouching) { const p: Vec3 = [b.pos[0], b.pos[1] + 1.45, b.pos[2]], y = p[1]; solids.push(p, RADIUS * 0.9); if (Math.abs(p[1] - y) < 0.02) b.crouching = false; }
  // The edge of the world: a wall of current, not a fall.
  const edge = land.half - 6; for (const i of [0, 2]) b.pos[i] = Math.max(-edge, Math.min(edge, b.pos[i]!)); if (b.pos[1] < -30) b.pos[1] = floor + 1;
}
