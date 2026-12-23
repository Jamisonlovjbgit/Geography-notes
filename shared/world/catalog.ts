/**
 * Everything that can be placed, described as coloured solids. One description drives the picture,
 * the collisions, the library thumbnails and the scripts, so they cannot disagree.
 * Colours: "a" and "b" are the two colours the player chooses, anything else is fixed.
 */
import type { Vec3 } from "./objects.ts";

export type Shape = "box" | "cyl" | "cone" | "ball" | "wedge" | "gable" | "ring";
export interface Part { s: Shape; p: Vec3; d: Vec3; r?: Vec3; c: string; soft?: boolean; glow?: boolean }
export interface TextPanel { w: number; h: number; p: Vec3; r?: Vec3; bg: string | null; both?: boolean; px?: number }
export const CATEGORIES = ["Shapes", "Structures", "Buildings", "Furniture", "Nature", "Decorations", "Lighting", "Signs", "Interactive"] as const;
export type Category = (typeof CATEGORIES)[number] | "World";
export interface Kind { id: string; label: string; cat: Category; parts: Part[]; a: string; b: string; finish?: number; panel?: TextPanel; light?: { p: Vec3; color: string; range: number }; water?: boolean; verb?: string; starter?: string }

type O = Partial<Pick<Part, "r" | "soft" | "glow">>;
/** Solids are given by the middle of their underside, which is how one stacks things. */
const part = (s: Shape) => (w: number, h: number, d: number, x: number, y: number, z: number, c = "a", o: O = {}): Part => ({ s, p: [x, y + h / 2, z], d: [w, h, d], c, ...o });
const box = part("box"), cyl = part("cyl"), cone = part("cone"), ball = part("ball"), wedge = part("wedge"), gable = part("gable"), ring = part("ring");
const soft = { soft: true }, glow = { glow: true, soft: true };
const four = (x: number, z: number, make: (x: number, z: number) => Part) => [make(x, z), make(-x, z), make(x, -z), make(-x, -z)];
const row = (n: number, make: (i: number) => Part) => Array.from({ length: n }, (_, i) => make(i));
const around = (n: number, r: number, make: (x: number, z: number, turn: number) => Part) => row(n, (i) => { const t = (i / n) * Math.PI * 2; return make(Math.cos(t) * r, Math.sin(t) * r, -t); });
const WOOD = "#9a734c", DARK = "#5c4a3a", STONE = "#a7a299", IRON = "#4b5257", GLASS = "#a9cbd6", CREAM = "#efe6d3", LEAF = "#5f8f4d", LAMP = "#ffe2a3";

const list: Kind[] = [];
const kind = (id: string, label: string, cat: Category, a: string, b: string, parts: Part[], more: Partial<Kind> = {}) => { list.push({ id, label, cat, a, b, parts, ...more }); };

// Shapes
kind("cube", "Cube", "Shapes", "#d9cdb8", "#8c8478", [box(1, 1, 1, 0, 0, 0)]);
kind("floor", "Slab", "Shapes", "#c9bda6", "#8c8478", [box(4, 0.2, 4, 0, 0, 0)]);
kind("cylinder", "Cylinder", "Shapes", "#c9d2cf", "#8c8478", [cyl(1, 1, 1, 0, 0, 0)]);
kind("cone", "Cone", "Shapes", "#d99a6c", "#8c8478", [cone(1, 1.2, 1, 0, 0, 0)]);
kind("sphere", "Sphere", "Shapes", "#7fa3b5", "#8c8478", [ball(1, 1, 1, 0, 0, 0)]);
kind("ramp", "Ramp", "Shapes", "#c9bda6", "#8c8478", [wedge(2, 1, 3, 0, 0, 0)]);
kind("ring", "Ring", "Shapes", "#d2a24c", "#8c8478", [ring(1.6, 1.6, 0.3, 0, 0, 0, "a", soft)]);
kind("mesh", "Editable mesh", "Shapes", "#d9cdb8", "#8c8478", [box(1, 1, 1, 0, 0, 0)]);

// Structures
kind("wall", "Wall", "Structures", CREAM, WOOD, [box(4, 3, 0.25, 0, 0, 0), box(4, 0.18, 0.32, 0, 0, 0, "b")]);
kind("wall_window", "Wall with window", "Structures", CREAM, WOOD, [box(4, 1, 0.25, 0, 0, 0), box(4, 0.6, 0.25, 0, 2.4, 0), box(1.1, 1.4, 0.25, -1.45, 1, 0), box(1.1, 1.4, 0.25, 1.45, 1, 0), box(1.8, 1.4, 0.06, 0, 1, 0, GLASS), box(0.08, 1.4, 0.14, 0, 1, 0, "b", soft), box(2, 0.1, 0.4, 0, 0.94, 0, "b", soft)]);
kind("wall_door", "Wall with doorway", "Structures", CREAM, WOOD, [box(1.3, 3, 0.25, -1.35, 0, 0), box(1.3, 3, 0.25, 1.35, 0, 0), box(1.4, 0.7, 0.25, 0, 2.3, 0), box(0.12, 2.3, 0.34, -0.76, 0, 0, "b"), box(0.12, 2.3, 0.34, 0.76, 0, 0, "b"), box(1.64, 0.14, 0.34, 0, 2.3, 0, "b")]);
kind("roof", "Pitched roof", "Structures", "#a5563f", WOOD, [gable(4.6, 1.8, 4.6, 0, 0, 0)]);
kind("stairs", "Stairs", "Structures", "#c9bda6", WOOD, row(10, (i) => box(2, 0.3 * (i + 1), 0.4, 0, 0, 1.8 - i * 0.4)));
kind("pillar", "Pillar", "Structures", "#dcd4c4", "#b9ae9a", [box(0.8, 0.25, 0.8, 0, 0, 0, "b"), cyl(0.55, 2.6, 0.55, 0, 0.25, 0), box(0.8, 0.25, 0.8, 0, 2.85, 0, "b")]);
kind("fence", "Fence", "Structures", WOOD, DARK, [box(0.14, 1.1, 0.14, -1.4, 0, 0, "b"), box(0.14, 1.1, 0.14, 0, 0, 0, "b"), box(0.14, 1.1, 0.14, 1.4, 0, 0, "b"), box(3, 0.12, 0.06, 0, 0.4, 0), box(3, 0.12, 0.06, 0, 0.8, 0)]);
kind("stone_wall", "Stone wall", "Structures", "#9f9a90", "#85807a", [box(3, 0.9, 0.5, 0, 0, 0), box(3.1, 0.16, 0.62, 0, 0.9, 0, "b")]);
kind("bridge", "Bridge", "Structures", WOOD, DARK, [box(3, 0.25, 4, 0, 0, 0), ...row(2, (i) => box(0.16, 0.12, 4, i * 2.8 - 1.4, 1.05, 0, "b")), ...four(1.4, 1.8, (x, z) => box(0.18, 1.2, 0.18, x, 0, z, "b")), box(0.16, 1.1, 0.16, 1.4, 0, 0, "b"), box(0.16, 1.1, 0.16, -1.4, 0, 0, "b")]);
kind("arch", "Arch", "Structures", "#d2c7b2", "#a99c84", [box(0.7, 3, 0.8, -1.65, 0, 0), box(0.7, 3, 0.8, 1.65, 0, 0), box(4.2, 0.7, 0.9, 0, 3, 0, "b"), box(4.6, 0.2, 1.1, 0, 3.7, 0)]);
kind("platform", "Raised platform", "Structures", WOOD, DARK, [box(4, 0.25, 4, 0, 1.75, 0), ...four(1.75, 1.75, (x, z) => box(0.25, 1.75, 0.25, x, 0, z, "b"))]);
kind("path_tile", "Paving", "Structures", "#bdb4a4", "#a39a8b", [box(1.9, 0.08, 0.9, 0, 0, -0.5), box(0.9, 0.08, 0.9, -0.5, 0, 0.5, "b"), box(0.9, 0.08, 0.9, 0.5, 0, 0.5)]);
kind("water", "Water", "Structures", "#4f97a8", "#2f6d80", [box(4, 0.1, 4, 0, 0, 0, "a", soft)], { finish: 3, water: true });

// Buildings
const house = (w: number, d: number, h: number): Part[] => [
  box(w + 0.4, 0.3, d + 0.4, 0, 0, 0, STONE), box(w, h, 0.25, 0, 0.3, -d / 2 + 0.125), box(0.25, h, d, -w / 2 + 0.125, 0.3, 0), box(0.25, h, d, w / 2 - 0.125, 0.3, 0),
  box(w / 2 - 0.75, h, 0.25, -w / 4 - 0.375, 0.3, d / 2 - 0.125), box(w / 2 - 0.75, h, 0.25, w / 4 + 0.375, 0.3, d / 2 - 0.125), box(1.5, h - 2.3, 0.25, 0, 2.6, d / 2 - 0.125),
  gable(w + 1, w * 0.42, d + 1, 0, h + 0.3, 0, "b"), box(0.8, 1.6, 0.8, w * 0.28, h + 0.6, -d * 0.2, STONE),
  ...four(w / 2, d / 2, (x, z) => box(0.3, h, 0.3, x * 0.985, 0.3, z * 0.985, DARK, soft)),
  box(1.2, 1.1, 0.08, -w / 4 - 0.45, 1.3, d / 2 + 0.02, GLASS, soft), box(1.2, 1.1, 0.08, w / 4 + 0.45, 1.3, d / 2 + 0.02, GLASS, soft), box(1.4, 0.1, 0.24, -w / 4 - 0.45, 1.2, d / 2 + 0.06, DARK, soft), box(1.4, 0.1, 0.24, w / 4 + 0.45, 1.2, d / 2 + 0.06, DARK, soft),
  box(0.08, 1.1, 1.2, w / 2 + 0.02, 1.3, 0, GLASS, soft), box(0.08, 1.1, 1.2, -w / 2 - 0.02, 1.3, 0, GLASS, soft),
];
kind("cottage", "Cottage", "Buildings", CREAM, "#a5563f", house(6, 5, 2.9));
kind("house", "House", "Buildings", "#e3d6bb", "#5f7584", house(8, 7, 3.4));
kind("shed", "Shed", "Buildings", WOOD, "#6d7f69", house(4.4, 3.6, 2.7).filter((_, i) => i < 8));
kind("market_stall", "Market stall", "Buildings", "#c8553d", CREAM, [...four(1.4, 0.9, (x, z) => box(0.12, 2.4, 0.12, x, 0, z, WOOD)), box(3, 0.9, 0.8, 0, 0, 0.6, WOOD), box(3.1, 0.08, 1, 0, 0.9, 0.6, "b"), ...row(6, (i) => box(0.56, 0.08, 2.5, i * 0.56 - 1.4, 2.42, 0.1, i % 2 ? "b" : "a", { r: [0.14, 0, 0], soft: true })), box(0.5, 0.3, 0.4, -0.9, 0.98, 0.6, "#d79a3f", soft), box(0.5, 0.25, 0.4, 0, 0.98, 0.6, LEAF, soft), box(0.5, 0.3, 0.4, 0.9, 0.98, 0.6, "#b5533c", soft)]);
kind("tower", "Tower", "Buildings", "#c4bba9", "#5f7584", [cyl(4, 8, 4, 0, 0, 0), cyl(4.8, 0.5, 4.8, 0, 8, 0, STONE), ...around(8, 2.2, (x, z, t) => box(0.5, 0.7, 0.8, x, 8.5, z, "a", { r: [0, t, 0] })), cone(4.4, 2.6, 4.4, 0, 9, 0, "b", soft), box(1.2, 2.1, 0.3, 0, 0, 1.95, DARK, soft)]);
kind("greenhouse", "Greenhouse", "Buildings", GLASS, "#e8ece8", [box(4, 0.4, 6, 0, 0, 0, STONE), box(0.1, 2.2, 6, -1.95, 0.4, 0), box(0.1, 2.2, 6, 1.95, 0.4, 0), box(4, 2.2, 0.1, 0, 0.4, -2.95), gable(4.2, 1.2, 6.2, 0, 2.6, 0), ...row(4, (i) => box(0.12, 2.2, 0.12, -1.95, 0.4, i * 1.95 - 2.93, "b", soft)), ...row(4, (i) => box(0.12, 2.2, 0.12, 1.95, 0.4, i * 1.95 - 2.93, "b", soft))]);
kind("gazebo", "Gazebo", "Buildings", CREAM, "#5f7584", [cyl(5, 0.3, 5, 0, 0, 0, STONE), ...around(6, 2.1, (x, z) => cyl(0.2, 2.6, 0.2, x, 0.3, z)), cyl(5, 0.2, 5, 0, 2.9, 0), cone(5.4, 1.6, 5.4, 0, 3.1, 0, "b", soft)]);

// Furniture
kind("crate", "Crate", "Furniture", WOOD, DARK, [box(1, 1, 1, 0, 0, 0), ...four(0.47, 0.47, (x, z) => box(0.12, 1.04, 0.12, x, -0.02, z, "b", soft)), box(1.04, 0.12, 1.04, 0, 0, 0, "b", soft), box(1.04, 0.12, 1.04, 0, 0.9, 0, "b", soft)]);
kind("table", "Table", "Furniture", WOOD, DARK, [box(1.8, 0.1, 1, 0, 0.72, 0), ...four(0.78, 0.4, (x, z) => box(0.1, 0.72, 0.1, x, 0, z, "b"))]);
kind("chair", "Chair", "Furniture", WOOD, DARK, [box(0.5, 0.07, 0.5, 0, 0.44, 0), box(0.5, 0.55, 0.07, 0, 0.5, -0.22), ...four(0.2, 0.2, (x, z) => box(0.06, 0.44, 0.06, x, 0, z, "b"))]);
kind("bench", "Bench", "Furniture", WOOD, IRON, [box(1.9, 0.08, 0.5, 0, 0.44, 0), box(1.9, 0.4, 0.07, 0, 0.6, -0.24), box(0.08, 0.95, 0.5, -0.8, 0, 0, "b"), box(0.08, 0.95, 0.5, 0.8, 0, 0, "b")]);
kind("bookshelf", "Bookshelf", "Furniture", DARK, "#a5563f", [box(1.6, 2, 0.06, 0, 0, -0.17), box(0.08, 2, 0.4, -0.76, 0, 0), box(0.08, 2, 0.4, 0.76, 0, 0), ...row(4, (i) => box(1.6, 0.07, 0.4, 0, i * 0.62, 0)), ...row(12, (i) => box(0.1 + (i % 3) * 0.03, 0.36 + (i % 4) * 0.04, 0.24, -0.6 + (i % 4) * 0.36, 0.07 + Math.floor(i / 4) * 0.62, 0.02, ["b", "#5f7584", "#d2a24c", LEAF][i % 4]!, soft))]);
kind("bed", "Bed", "Furniture", "#5f7584", WOOD, [box(1.6, 0.35, 2.2, 0, 0.1, 0, "b"), box(1.5, 0.22, 2.1, 0, 0.42, 0, CREAM), box(1.54, 0.12, 1.4, 0, 0.58, 0.34), box(1.6, 1, 0.12, 0, 0.1, -1.1, "b"), box(1, 0.16, 0.4, 0, 0.62, -0.75, "#ffffff", soft)]);
kind("sofa", "Sofa", "Furniture", "#7a8f86", DARK, [box(2, 0.42, 0.9, 0, 0.1, 0), box(2, 0.55, 0.25, 0, 0.5, -0.34), box(0.25, 0.7, 0.9, -0.98, 0.1, 0), box(0.25, 0.7, 0.9, 0.98, 0.1, 0)]);
kind("rug", "Rug", "Furniture", "#a5563f", CREAM, [box(3, 0.03, 2, 0, 0, 0, "b", soft), box(2.7, 0.04, 1.7, 0, 0, 0, "a", soft)]);

// Nature
kind("tree_round", "Broadleaf tree", "Nature", LEAF, "#7a5c40", [cyl(0.4, 2.4, 0.4, 0, 0, 0, "b"), ball(2.8, 2.4, 2.8, 0, 1.9, 0, "a", soft), ball(2, 1.8, 2, 0.9, 1.5, 0.5, "a", soft), ball(1.9, 1.7, 1.9, -0.8, 1.7, -0.5, "a", soft)]);
kind("tree_pine", "Pine tree", "Nature", "#41694f", "#6b4f38", [cyl(0.35, 1.4, 0.35, 0, 0, 0, "b"), cone(2.6, 2.2, 2.6, 0, 1, 0, "a", soft), cone(2, 1.9, 2, 0, 2.3, 0, "a", soft), cone(1.3, 1.6, 1.3, 0, 3.5, 0, "a", soft)]);
kind("tree_palm", "Palm tree", "Nature", "#5a9d56", "#a5835a", [...row(5, (i) => cyl(0.36 - i * 0.03, 1, 0.36 - i * 0.03, i * i * 0.05, i * 0.92, 0, "b")), ...around(7, 0.95, (x, z, t) => box(2, 0.07, 0.42, x + 0.8, 4.4, z, "a", { r: [0, t, -0.32], soft: true }))]);
kind("bush", "Bush", "Nature", "#6a9553", "#6b4f38", [ball(1.3, 1, 1.3, 0, 0, 0, "a", soft), ball(0.9, 0.8, 0.9, 0.5, 0, 0.3, "a", soft)]);
kind("hedge", "Hedge", "Nature", "#577f4c", "#6b4f38", [box(2.4, 1.2, 0.8, 0, 0, 0)]);
kind("boulder", "Boulder", "Nature", "#96918a", "#7f7a74", [ball(1.8, 1.3, 1.6, 0, -0.2, 0), ball(1, 0.8, 1, 0.8, -0.15, 0.5, "b")]);
kind("flower_bed", "Flower bed", "Nature", "#d8697a", "#e3b34f", [box(2, 0.25, 0.8, 0, 0, 0, "#7d5b41"), ...row(8, (i) => ball(0.22, 0.22, 0.22, -0.85 + i * 0.24, 0.38, (i % 2) * 0.34 - 0.17, i % 2 ? "b" : "a", soft)), ...row(8, (i) => box(0.03, 0.22, 0.03, -0.85 + i * 0.24, 0.24, (i % 2) * 0.34 - 0.17, LEAF, soft))]);
kind("log", "Fallen log", "Nature", "#8a6a4a", "#c9a878", [cyl(0.7, 3, 0.7, 0, -1.15, 0, "a", { r: [0, 0, Math.PI / 2] })]);

// Decorations
kind("fountain", "Fountain", "Decorations", "#c9c2b4", "#5fa3b5", [cyl(4.4, 0.6, 4.4, 0, 0, 0), cyl(3.8, 0.12, 3.8, 0, 0.55, 0, "b", soft), cyl(0.6, 1.6, 0.6, 0, 0.5, 0), cyl(1.8, 0.2, 1.8, 0, 2, 0), cyl(1.5, 0.08, 1.5, 0, 2.17, 0, "b", soft), ball(0.5, 0.5, 0.5, 0, 2.3, 0)]);
kind("statue", "Statue", "Decorations", "#bfb9ab", "#8f897d", [box(1.4, 1, 1.4, 0, 0, 0, "b"), box(0.5, 1, 0.35, 0, 1, 0), box(0.62, 0.9, 0.42, 0, 1.9, 0), ball(0.42, 0.5, 0.42, 0, 2.85, 0), box(0.16, 0.9, 0.16, 0.4, 2.4, 0.16, "a", { r: [-0.9, 0, -0.35] })]);
kind("flag", "Flag", "Decorations", "#c8553d", IRON, [cyl(0.1, 5, 0.1, 0, 0, 0, "b"), box(1.7, 1, 0.04, 0.9, 3.9, 0, "a", soft), ball(0.2, 0.2, 0.2, 0, 5, 0, "#d2a24c", soft)]);
kind("barrel", "Barrel", "Decorations", WOOD, IRON, [cyl(0.8, 1.1, 0.8, 0, 0, 0), cyl(0.85, 0.08, 0.85, 0, 0.2, 0, "b", soft), cyl(0.85, 0.08, 0.85, 0, 0.82, 0, "b", soft)]);
kind("planter", "Planter", "Decorations", "#b56b4a", LEAF, [cyl(0.7, 0.6, 0.7, 0, 0, 0), ball(0.9, 0.8, 0.9, 0, 0.45, 0, "b", soft)]);
kind("clock", "Clock", "Decorations", CREAM, IRON, [cyl(0.16, 3, 0.16, 0, 0, 0, "b"), cyl(1, 0.2, 1, 0, 2.6, 0, "a", { r: [Math.PI / 2, 0, 0] }), box(0.05, 0.36, 0.03, 0, 2.7, 0.12, "b", soft), box(0.26, 0.05, 0.03, 0.12, 2.68, 0.12, "b", soft)]);
kind("picnic", "Picnic table", "Decorations", WOOD, DARK, [box(2, 0.08, 0.9, 0, 0.74, 0), box(2, 0.07, 0.35, 0, 0.42, 0.85), box(2, 0.07, 0.35, 0, 0.42, -0.85), box(0.1, 0.78, 1.7, -0.7, 0, 0, "b"), box(0.1, 0.78, 1.7, 0.7, 0, 0, "b")]);
kind("chess", "Chess table", "Decorations", CREAM, DARK, [cyl(0.4, 0.74, 0.4, 0, 0, 0, STONE), box(1.1, 0.06, 1.1, 0, 0.74, 0, "b"), ...row(32, (i) => { const y = Math.floor(i / 4), x = (i % 4) * 2 + (y % 2); return box(0.12, 0.02, 0.12, x * 0.12 - 0.42, 0.8, y * 0.12 - 0.42, "a", soft); })]);

// Lighting
kind("lamp_post", "Lamp post", "Lighting", IRON, LAMP, [cyl(0.3, 0.25, 0.3, 0, 0, 0), cyl(0.12, 3, 0.12, 0, 0.25, 0), box(0.42, 0.5, 0.42, 0, 3.25, 0, "b", glow), box(0.52, 0.08, 0.52, 0, 3.75, 0, "a", soft)], { light: { p: [0, 3.4, 0], color: "#ffd9a0", range: 14 } });
kind("lantern", "Lantern", "Lighting", IRON, LAMP, [box(0.36, 0.06, 0.36, 0, 0, 0), box(0.28, 0.36, 0.28, 0, 0.06, 0, "b", glow), box(0.36, 0.06, 0.36, 0, 0.42, 0)], { light: { p: [0, 0.6, 0], color: "#ffd9a0", range: 8 } });
kind("light_orb", "Light orb", "Lighting", "#bfe3ea", "#bfe3ea", [ball(0.6, 0.6, 0.6, 0, 0, 0, "a", glow)], { light: { p: [0, 0.3, 0], color: "#cfeef5", range: 12 }, finish: 4 });
kind("campfire", "Campfire", "Lighting", "#8a6a4a", "#ff9d45", [...around(8, 0.7, (x, z) => ball(0.36, 0.28, 0.36, x, -0.05, z, STONE)), cyl(0.16, 1, 0.16, 0, -0.2, 0, "a", { r: [0, 0, 1.2], soft: true }), cyl(0.16, 1, 0.16, 0, -0.2, 0, "a", { r: [1.2, 0, 0], soft: true }), cone(0.5, 0.9, 0.5, 0, 0.15, 0, "b", glow)], { light: { p: [0, 0.9, 0], color: "#ff9d45", range: 12 } });
kind("ceiling_light", "Hanging light", "Lighting", IRON, LAMP, [cyl(0.04, 0.6, 0.04, 0, 0.3, 0, "a", soft), cone(0.7, 0.3, 0.7, 0, 0.05, 0, "a", soft), ball(0.24, 0.24, 0.24, 0, -0.08, 0, "b", glow)], { light: { p: [0, -0.1, 0], color: "#ffe2b0", range: 10 } });

// Signs: anything with a panel carries a document
kind("text_float", "Floating text", "Signs", "#2f3a3f", "#ffffff", [], { panel: { w: 4, h: 1.5, p: [0, 1.75, 0], bg: null, both: true } });
kind("text_heading", "Heading", "Signs", "#2f3a3f", "#ffffff", [], { panel: { w: 8, h: 2, p: [0, 3, 0], bg: null, both: true } });
kind("text_sign", "Sign", "Signs", WOOD, DARK, [box(0.12, 1.1, 0.12, -0.7, 0, 0, "b"), box(0.12, 1.1, 0.12, 0.7, 0, 0, "b"), box(1.9, 1.1, 0.1, 0, 0.9, 0)], { panel: { w: 1.74, h: 0.94, p: [0, 1.45, 0.056], bg: "#f3ead7", px: 300 } });
kind("text_page", "Page", "Signs", CREAM, DARK, [box(1.1, 0.06, 0.8, 0, 0.95, 0, "b", { r: [0.6, 0, 0] }), box(0.12, 0.95, 0.12, 0, 0, 0, "b")], { panel: { w: 0.98, h: 0.7, p: [0, 1.015, 0.022], r: [0.6 - Math.PI / 2, 0, 0], bg: "#fbf6ea", px: 640 } });
kind("text_board", "Notice board", "Signs", "#e9dfc8", WOOD, [box(0.16, 2.6, 0.16, -1.75, 0, 0, "b"), box(0.16, 2.6, 0.16, 1.75, 0, 0, "b"), box(3.4, 2, 0.12, 0, 0.6, 0), box(3.9, 0.12, 0.5, 0, 2.6, 0, "b")], { panel: { w: 3.2, h: 1.8, p: [0, 1.6, 0.066], bg: "#f6efe0", px: 300 } });
kind("text_billboard", "Billboard", "Signs", "#f2ede2", IRON, [box(0.3, 3, 0.3, -2.4, 0, 0, "b"), box(0.3, 3, 0.3, 2.4, 0, 0, "b"), box(7.4, 3.9, 0.25, 0, 2.6, 0, "b"), box(7.1, 3.6, 0.27, 0, 2.75, 0)], { panel: { w: 7, h: 3.5, p: [0, 4.55, 0.14], bg: "#fbf7ee", px: 160 } });
kind("text_plaque", "Wall plaque", "Signs", "#c9a45c", DARK, [box(1.2, 0.8, 0.06, 0, 0, 0)], { panel: { w: 1.1, h: 0.7, p: [0, 0.4, 0.034], bg: "#efe2c1", px: 420 } });

// Interactive: these arrive with a working script the player can open and change
kind("door", "Door", "Interactive", "#7a5338", "#d2a24c", [box(1.38, 2.28, 0.1, 0, 0, 0), box(0.5, 0.8, 0.12, -0.3, 1.2, 0, DARK, soft), box(0.5, 0.8, 0.12, 0.3, 1.2, 0, DARK, soft), ball(0.12, 0.12, 0.2, 0.54, 1, 0, "b", soft)], { verb: "Open", starter: "door" });
kind("button", "Button", "Interactive", "#c8553d", IRON, [cyl(0.5, 0.9, 0.5, 0, 0, 0, "b"), cyl(0.36, 0.14, 0.36, 0, 0.9, 0, "a", soft)], { verb: "Press", starter: "button" });
kind("elevator", "Lift platform", "Interactive", "#8fa0a8", "#d2a24c", [box(3, 0.25, 3, 0, 0, 0), ...four(1.4, 1.4, (x, z) => box(0.2, 0.04, 0.2, x, 0.25, z, "b", soft))], { verb: "Ride", starter: "elevator" });
kind("spinner", "Spinning machine", "Interactive", "#d2a24c", IRON, [cyl(1, 0.4, 1, 0, 0, 0, "b"), cyl(0.2, 1.4, 0.2, 0, 0.4, 0, "b"), ...around(4, 0.8, (x, z, t) => box(1, 0.12, 0.35, x, 1.5, z, "a", { r: [0.3, t, 0], soft: true }))], { starter: "spinner" });
kind("smart_lamp", "Switchable lamp", "Interactive", IRON, LAMP, [cyl(0.5, 0.1, 0.5, 0, 0, 0), cyl(0.08, 1.4, 0.08, 0, 0.1, 0), cone(0.7, 0.5, 0.7, 0, 1.4, 0, "b", glow)], { light: { p: [0, 1.5, 0], color: "#ffd9a0", range: 10 }, verb: "Switch", starter: "lamp" });
kind("robot", "Helper", "Interactive", "#dfe5e6", "#4f8a96", [box(0.6, 0.7, 0.45, 0, 0.5, 0), box(0.5, 0.42, 0.42, 0, 1.28, 0), ball(0.1, 0.1, 0.06, -0.12, 1.45, 0.21, "b", glow), ball(0.1, 0.1, 0.06, 0.12, 1.45, 0.21, "b", glow), box(0.14, 0.5, 0.2, -0.4, 0.6, 0, "b"), box(0.14, 0.5, 0.2, 0.4, 0.6, 0, "b"), box(0.18, 0.5, 0.24, -0.16, 0, 0, "b"), box(0.18, 0.5, 0.24, 0.16, 0, 0, "b"), cyl(0.04, 0.24, 0.04, 0, 1.7, 0, "b", soft)], { verb: "Talk", starter: "npc" });
kind("portal", "Portal", "Interactive", "#7d8a8f", "#8fd3cf", [box(3.4, 0.3, 1.6, 0, 0, 0), box(0.5, 3.6, 0.6, -1.45, 0.3, 0), box(0.5, 3.6, 0.6, 1.45, 0.3, 0), box(3.4, 0.5, 0.7, 0, 3.9, 0), box(2.4, 3.6, 0.06, 0, 0.3, 0, "b", glow)], { light: { p: [0, 2, 0.6], color: "#a9e6e2", range: 9 }, verb: "Travel" });
kind("pressure_plate", "Pressure plate", "Interactive", "#a9b0ab", IRON, [box(1.4, 0.06, 1.4, 0, 0, 0, "b"), box(1.2, 0.05, 1.2, 0, 0.05, 0, "a", soft)], { starter: "teleporter" });

// World: landmarks and scenery that belong to generated land
kind("stone_circle", "Stone circle", "World", "#9f9a90", "#7f7a74", [...around(9, 6, (x, z, t) => box(1, 3.4, 1.6, x, -0.4, z, "a", { r: [0, t, 0.05] })), ...around(3, 6, (x, z, t) => box(1.1, 0.7, 4.4, x, 3, z, "b", { r: [0, t + 0.35, 0] })), box(2.4, 0.8, 1.4, 0, 0, 0, "b")]);
kind("lighthouse", "Lighthouse", "World", "#f0ebe0", "#b5533c", [cyl(6, 0.8, 6, 0, -0.4, 0, STONE), cyl(4, 4, 4, 0, 0.4, 0), cyl(3.6, 3, 3.6, 0, 4.4, 0, "b"), cyl(3.2, 4, 3.2, 0, 7.4, 0), cyl(4.4, 0.3, 4.4, 0, 11.4, 0, IRON), cyl(2, 1.8, 2, 0, 11.7, 0, LAMP, glow), cone(2.8, 1.4, 2.8, 0, 13.5, 0, "b", soft)], { light: { p: [0, 12.5, 0], color: "#fff0c8", range: 40 } });
kind("arch_ruin", "Ruined arch", "World", "#b3aa99", "#8f8878", [box(1.8, 6, 1.8, -3, -0.4, 0), box(1.8, 6, 1.8, 3, -0.4, 0), box(8, 1.4, 2, 0, 5.4, 0), box(1.6, 1.6, 1.8, -2.4, 6.8, 0, "b"), box(1.6, 2.4, 1.6, 6, -0.4, 1, "b"), box(2, 0.9, 1.2, 4.6, -0.2, 3, "b", { r: [0, 0.6, 0.2] }), box(1.4, 1, 1.4, -5.4, -0.2, -2, "b", { r: [0.2, 0.3, 0] })]);
kind("obelisk", "Obelisk", "World", "#a9a297", "#d2a24c", [box(5, 0.6, 5, 0, -0.3, 0, STONE), box(3.4, 0.6, 3.4, 0, 0.3, 0, STONE), box(1.6, 8, 1.6, 0, 0.9, 0), cone(2, 1.6, 2, 0, 8.9, 0, "b", soft)]);
kind("watchtower", "Watchtower", "World", WOOD, "#7f5a44", [...four(1.7, 1.7, (x, z) => box(0.35, 7, 0.35, x, -0.4, z)), box(4.4, 0.25, 4.4, 0, 6.4, 0), ...row(24, (i) => { const f = Math.floor(i / 6), s = i % 6, up = (i + 1) * 0.265; return [box(0.7, 0.16, 1.1, -1 + s * 0.4, up - 0.16, 1.1), box(1.1, 0.16, 0.7, 1.1, up - 0.16, 1 - s * 0.4), box(0.7, 0.16, 1.1, 1 - s * 0.4, up - 0.16, -1.1), box(1.1, 0.16, 0.7, -1.1, up - 0.16, -1 + s * 0.4)][f]!; }), box(4.4, 0.12, 0.12, 0, 7.5, 2.1), box(4.4, 0.12, 0.12, 0, 7.5, -2.1), box(0.12, 0.12, 4.4, 2.1, 7.5, 0), box(0.12, 0.12, 4.4, -2.1, 7.5, 0), ...four(2, 2, (x, z) => box(0.2, 3, 0.2, x, 6.6, z)), cone(6.6, 1.8, 6.6, 0, 9.6, 0, "b", soft)]);
kind("jetty", "Jetty", "World", WOOD, DARK, [box(3, 0.2, 14, 0, -0.1, 6), ...row(8, (i) => cyl(0.3, 4, 0.3, i % 2 ? 1.4 : -1.4, -3.4, Math.floor(i / 2) * 3.8 + 0.6, "b")), box(0.8, 0.8, 0.8, -0.9, 0.1, 11.6, "#9a734c")]);
kind("boat", "Rowing boat", "World", "#c8553d", CREAM, [box(1.5, 0.2, 3.4, 0, 0, 0), box(0.14, 0.6, 3.6, -0.75, 0.1, 0), box(0.14, 0.6, 3.6, 0.75, 0.1, 0), box(1.5, 0.6, 0.14, 0, 0.1, 1.75), box(1.5, 0.6, 0.14, 0, 0.1, -1.75), box(1.4, 0.08, 0.4, 0, 0.42, 0.3, "b"), box(1.4, 0.08, 0.4, 0, 0.42, -0.9, "b")]);
kind("plot", "Building plot", "World", "#c9bda6", WOOD, [box(30, 0.5, 30, 0, -0.42, 0), ...four(15, 15, (x, z) => box(0.4, 1.1, 0.4, x, 0, z, "b")), box(30, 0.1, 0.2, 0, 0.06, 15, "b", soft), box(30, 0.1, 0.2, 0, 0.06, -15, "b", soft), box(0.2, 0.1, 30, 15, 0.06, 0, "b", soft), box(0.2, 0.1, 30, -15, 0.06, 0, "b", soft)]);
kind("plaza", "Plaza paving", "World", "#d3cab8", "#b7ab95", [cyl(44, 0.6, 44, 0, -0.45, 0, "b"), cyl(40, 0.6, 40, 0, -0.4, 0), cyl(16, 0.6, 16, 0, -0.36, 0, "b"), cyl(14, 0.6, 14, 0, -0.33, 0)]);
kind("hall", "Community hall", "World", CREAM, "#5f7584", [box(18, 0.5, 12, 0, 0, 0, STONE), box(18, 5, 0.4, 0, 0.5, -5.8), box(0.4, 5, 12, -8.8, 0.5, 0), box(0.4, 5, 12, 8.8, 0.5, 0), box(6.8, 5, 0.4, -5.4, 0.5, 5.8), box(6.8, 5, 0.4, 5.4, 0.5, 5.8), box(4, 1.6, 0.4, 0, 3.9, 5.8), gable(20, 4.6, 14, 0, 5.5, 0, "b"), ...row(6, (i) => cyl(0.6, 4.4, 0.6, i * 3.2 - 8, 0.2, 7.6, "#ddd3c0")), box(18, 0.5, 2.6, 0, 4.5, 7, "#ddd3c0"), box(18, 0.25, 3, 0, 0, 7.2, STONE), ...row(4, (i) => box(0.1, 2.2, 1.6, i < 2 ? -9.02 : 9.02, 1.8, i % 2 ? 2.8 : -2.8, GLASS, soft))]);
kind("canopy", "Open pavilion", "World", "#d9cdb8", "#4f7f78", [box(14, 0.3, 9, 0, -0.1, 0, STONE), ...row(8, (i) => box(0.4, 4, 0.4, (i % 4) * 4.2 - 6.3, 0.2, i < 4 ? 3.9 : -3.9)), box(15, 0.35, 10, 0, 4.2, 0, "b"), box(12, 0.3, 7, 0, 4.55, 0, "b")]);

export const KINDS: ReadonlyMap<string, Kind> = new Map(list.map((k) => [k.id, k]));
/** Older or newer islands may hold kinds this build does not know. They show as a cube and are saved untouched. */
export const kindOf = (id: string): Kind => KINDS.get(id) ?? { ...KINDS.get("cube")!, id, label: id };
export const PLACEABLE = list.filter((k) => k.cat !== "World" && k.id !== "mesh");
