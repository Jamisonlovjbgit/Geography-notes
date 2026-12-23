/** What an object on an island is, and the checks both the client and the game server make on one. */
import { clamp } from "./noise.ts";
export type Vec3 = [number, number, number];
export type ScriptLanguage = "python" | "blocks" | "nodes";
export interface ScriptData { lang: ScriptLanguage; src: string; blocks?: unknown; graph?: unknown; off?: boolean }
export interface MeshData { v: number[]; f: number[][] }
export interface ObjectProps { name?: string; group?: string; tex?: number; script?: ScriptData; mesh?: MeshData; doc?: unknown; to?: string; light?: { color?: string; power?: number; range?: number }; solid?: boolean; hidden?: boolean; locked?: boolean; bg?: string; [key: string]: unknown }
export interface ObjectData {
  id: string; kind: string; pos: Vec3; rot: Vec3; scale: Vec3; a: string; b: string; finish: number; props: ObjectProps;
  by?: string | null;
  /** Part of the generated world; never stored and never editable. */
  fixed?: boolean;
}
export const FINISHES = ["Matte", "Satin", "Metal", "Glass", "Glowing"] as const;
export const TEXTURES = ["Plain", "Planks", "Bricks", "Tiles", "Stripes", "Speckled"] as const;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COLOUR = /^#[0-9a-f]{6}$/i, KIND = /^[a-z][a-z0-9_]{1,31}$/;
const vec = (v: unknown): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === "number" && Number.isFinite(n));
const round = (n: number) => Math.round(n * 1e4) / 1e4;

/** The stored form of an object, forced inside the limits of the database, or null when it is not one. */
export function cleanObject(value: unknown): ObjectData | null {
  const o = value as ObjectData | null;
  if (!o || typeof o !== "object" || !UUID.test(o.id) || !KIND.test(o.kind) || !vec(o.pos) || !vec(o.rot) || !vec(o.scale) || !COLOUR.test(o.a) || !COLOUR.test(o.b)) return null;
  const props = o.props && typeof o.props === "object" && !Array.isArray(o.props) ? o.props : {};
  if (JSON.stringify(props).length > 24000) return null;
  const turn = (r: number) => { const t = r % (Math.PI * 2); return round(t > Math.PI ? t - Math.PI * 2 : t < -Math.PI ? t + Math.PI * 2 : t); };
  return {
    id: o.id, kind: o.kind, pos: o.pos.map((n) => round(clamp(n, -1000, 1000))) as Vec3, rot: o.rot.map(turn) as Vec3,
    scale: o.scale.map((n) => round(clamp(Math.abs(n), 0.1, 12))) as Vec3, a: o.a.toLowerCase(), b: o.b.toLowerCase(),
    finish: clamp(Math.trunc(Number(o.finish) || 0), 0, 4), props, by: typeof o.by === "string" ? o.by : null,
  };
}
export const isText = (kind: string) => kind.startsWith("text_");
