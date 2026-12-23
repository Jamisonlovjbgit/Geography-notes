/** Moving, turning and scaling several objects together, and reading typed amounts such as "2.5" or "-90". */
import { mul, rotation, type M3 } from "./solid.ts";
import type { Vec3 } from "./objects.ts";
export interface Transform { pos: Vec3; rot: Vec3; scale: Vec3 }
/** Euler angles (XYZ order) of a rotation matrix. */
export function euler(m: M3): Vec3 { const y = Math.asin(Math.max(-1, Math.min(1, m[2]))); return Math.abs(m[2]) < 0.99999 ? [Math.atan2(-m[5], m[8]), y, Math.atan2(-m[1], m[0])] : [Math.atan2(m[7], m[4]), y, 0]; }
export function axisAngle([x, y, z]: Vec3, a: number): M3 { const l = Math.hypot(x, y, z) || 1, c = Math.cos(a), s = Math.sin(a), t = 1 - c; x /= l; y /= l; z /= l; return [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c]; }
export const times = (m: M3, v: Vec3): Vec3 => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
const flip = (m: M3): M3 => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
export type Pivot = "median" | "active" | "each";
export interface Delta { move?: Vec3; turn?: M3; scale?: Vec3 }
/** `frame` is the axes the amounts are given in: the world's, or the active object's own. */
export function transform(list: Transform[], d: Delta, pivot: Vec3 | null, frame: M3 = rotation([0, 0, 0])): Transform[] {
  return list.map((o) => {
    let { pos, rot, scale } = o; const p = pivot ?? pos, m = rotation(rot);
    if (d.scale) { const s = d.scale, l = times(flip(frame), [pos[0] - p[0], pos[1] - p[1], pos[2] - p[2]]), at = times(frame, [l[0] * s[0], l[1] * s[1], l[2] * s[2]]); pos = [p[0] + at[0], p[1] + at[1], p[2] + at[2]]; const local = mul(flip(m), frame); // which of the object's own axes each amount falls on
      scale = scale.map((v, i) => { const w = [0, 1, 2].map((k) => local[i * 3 + k]! ** 2); return Math.max(0.1, Math.min(12, v * Math.abs(w[0]! * s[0] + w[1]! * s[1] + w[2]! * s[2]))); }) as Vec3; }
    if (d.turn) { const at = times(d.turn, [pos[0] - p[0], pos[1] - p[1], pos[2] - p[2]]); pos = [p[0] + at[0], p[1] + at[1], p[2] + at[2]]; rot = euler(mul(d.turn, m)); }
    if (d.move) { const v = times(frame, d.move); pos = [pos[0] + v[0], pos[1] + v[1], pos[2] + v[2]]; } return { pos, rot, scale };
  });
}
export const snap = (v: number, step: number) => (step > 0 ? Math.round(v / step) * step : v);

/** The state of a G, R or S command while it is being typed: axis letters, digits, minus, point, backspace. */
export interface Typed { axis: "x" | "y" | "z" | null; plane: boolean; local: boolean; text: string }
export const TYPED: Typed = { axis: null, plane: false, local: false, text: "" };
export function type(s: Typed, key: string, shift = false): Typed | null {
  const k = key.toLowerCase(); if (k === "x" || k === "y" || k === "z") return s.axis === k && s.plane === shift ? (s.local ? { ...s, axis: null, plane: false, local: false } : { ...s, local: true }) : { ...s, axis: k, plane: shift, local: false };
  if (/^[0-9]$/.test(k)) return s.text.replace(/\D/g, "").length > 7 ? s : { ...s, text: s.text + k }; if (k === "." || k === ",") return s.text.includes(".") ? s : { ...s, text: `${s.text || "0"}.` }; if (k === "-") return { ...s, text: s.text.startsWith("-") ? s.text.slice(1) : `-${s.text}` }; if (k === "backspace") return s.text ? { ...s, text: s.text.slice(0, -1) } : s; return null;
}
export const amount = (s: Typed): number | null => { const n = Number(s.text); return s.text && s.text !== "-" && Number.isFinite(n) ? n : null; };
