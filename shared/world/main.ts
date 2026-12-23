/** The public island: a fixed layout of seven regions, joined by roads, a river and its bridge. */
import { clamp, fbm, lerp, nameId, noise2, ridged, smooth } from "./noise.ts";
import { createLand, GROUND, heightAt, type Land } from "./land.ts";
import { segment } from "./generate.ts";
import type { ObjectData, ObjectProps } from "./objects.ts";
import { COMMUNITY_BOARDS } from "./community.ts";

type P2 = readonly [number, number];
export interface Region { id: string; name: string; x: number; z: number; r: number; h: number; blurb: string }
/** Where signed-in players may build here. The database holds the same rectangles; a test compares them. */
export const PUBLIC_PLOTS: P2[] = [[176, 64], [216, 64], [228, 16]];
export const PLOT_HALF = 15;
export const inPublicPlot = (x: number, z: number) => PUBLIC_PLOTS.some(([px, pz]) => Math.abs(x - px) <= PLOT_HALF && Math.abs(z - pz) <= PLOT_HALF);

export const REGIONS: Region[] = [
  { id: "plaza", name: "Spawn Plaza", x: 0, z: 40, r: 30, h: 7, blurb: "Every road starts at the fountain." },
  { id: "creative", name: "Creative District", x: 202, z: 46, r: 58, h: 8, blurb: "Three open plots. Sign in and build on them." },
  { id: "fields", name: "Text Fields", x: -132, z: 92, r: 38, h: 6, blurb: "Boards anyone with an account can write on." },
  { id: "village", name: "Community Village", x: 74, z: 142, r: 36, h: 5.5, blurb: "The hall, the market and a place to sit." },
  { id: "mountains", name: "Exploration Mountains", x: -60, z: -160, r: 70, h: 0, blurb: "Follow the trail past the falls to the summit." },
  { id: "beach", name: "Beachfront", x: -20, z: 232, r: 46, h: 1.6, blurb: "Sand, a jetty and the evening sun." },
  { id: "portals", name: "Portal District", x: 142, z: -92, r: 32, h: 15, blurb: "Gates to islands other people have opened." },
];
const PEAKS = [[-60, -172, 78, 92], [-128, -130, 44, 60], [24, -190, 50, 66], [70, -140, 30, 46]] as const;
const SUMMIT: P2 = [-36, -150];
const RIVER: P2[] = [[-58, -76], [-76, -48], [-112, -22], [-134, -8], [-168, 6], [-210, 26], [-300, 40]];
const TARN = { x: -52, z: -104, r: 17, level: 24 };
const ROADS: { w: number; line: P2[] }[] = [
  { w: 3, line: [[22, 40], [60, 34], [104, 40], [150, 40]] },
  { w: 2.6, line: [[150, 40], [196, 40], [228, 40]] },
  { w: 3, line: [[-22, 44], [-60, 58], [-100, 82], [-116, 90]] },
  { w: 3, line: [[14, 60], [34, 92], [58, 122], [70, 132]] },
  { w: 3, line: [[-4, 62], [-14, 110], [-6, 160], [-18, 212]] },
  { w: 2.4, line: [[60, 146], [20, 168], [-6, 176]] },
  { w: 2.6, line: [[14, 20], [48, -14], [92, -46], [124, -78]] },
  // The mountain trail: from the Text Fields over the bridge, past the falls and up in switchbacks.
  { w: 2.2, line: [[-132, 62], [-136, 30], [-135.4, 6], [-134, -8], [-132.6, -22], [-128, -40], [-98, -62], [-84, -80], [-92, -104], [-70, -122], [-90, -140], [-58, -138], [-36, -150]] },
];
const BRIDGE: P2 = [-134, -8], DECK = 3.6;
/** Points of the trail that are level with the bridge, whatever the banks do. */
const onDeck = ([x, z]: P2) => Math.abs(z - BRIDGE[1]) < 15 && Math.abs(x - BRIDGE[0]) < 2;

function rawHeight(x: number, z: number): number {
  const ang = Math.atan2(z, x), dist = Math.hypot(x * 0.94, z), coast = 262 * (1 + 0.13 * fbm(701, Math.cos(ang) * 1.9 + 4, Math.sin(ang) * 1.9 + 4, 3) + 0.05 * fbm(702, x * 0.02, z * 0.02, 3)), inland = 1 - dist / coast;
  let h = smooth(-0.2, 0.04, inland) * 9 - 7.8 + smooth(0.02, 0.16, inland) * 4;
  h += Math.max(0, fbm(711, x * 0.011, z * 0.011, 4) * 0.5 + 0.3) * 9 * smooth(0.08, 0.3, inland);
  for (const [px, pz, ph, pr] of PEAKS) { const d = Math.hypot(x - px, z - pz) / pr; if (d < 1) h = Math.max(h, h * 0.4 + ph * Math.pow(1 - d, 1.35) * (0.55 + 0.62 * ridged(731, x * 0.017, z * 0.017)) * smooth(0, 0.12, inland)); }
  return h;
}

export function generateMain(): Land {
  const l = createLand(257, 2.5), n = l.n;
  // Shape the river first, then the level places, then lay the roads over both.
  const shaped = (x: number, z: number) => {
    let h = rawHeight(x, z);
    const tarn = Math.hypot(x - TARN.x, z - TARN.z) + noise2(5, x * 0.08, z * 0.08) * 3;
    if (tarn < TARN.r * 2.4) h = lerp(h, tarn < TARN.r ? TARN.level - 3.2 * smooth(TARN.r, TARN.r * 0.4, tarn) : TARN.level + 1.4, 1 - smooth(TARN.r * 1.05, TARN.r * 2.4, tarn));
    let best = 1e9; for (let i = 0; i + 1 < RIVER.length; i++) best = Math.min(best, segment(x, z, RIVER[i]!, RIVER[i + 1]!));
    if (best < 34) h = lerp(-2, h, smooth(5, 30, best) ** 0.8);
    // The notch the falls come through.
    const lip = segment(x, z, [TARN.x - 3, TARN.z + 12], [-57, -80]); if (lip < 7) h = Math.min(h, lerp(TARN.level - 0.8, h, smooth(3, 7, lip)) - (z > -86 ? (z + 86) * 3.2 : 0));
    for (const r of REGIONS) if (r.h) { const d = Math.hypot(x - r.x, z - r.z); if (d < r.r * 1.75) h = lerp(r.h, h, smooth(r.r * 0.95, r.r * 1.75, d)); }
    const top = Math.hypot(x - SUMMIT[0], z - SUMMIT[1]); if (top < 16) h = lerp(58, h, smooth(7, 16, top));
    return h;
  };
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) l.base[j * n + i] = shaped(i * l.step - l.half, j * l.step - l.half);
  l.height.set(l.base);
  const sampled = l.height.slice(), surface: Land = { ...l, height: sampled };
  for (const road of ROADS) {
    const heights = road.line.map((q) => (onDeck(q) ? DECK : Math.max(1.4, heightAt(surface, q[0], q[1]))));
    // Spread climbs along the line, so no stretch is a wall.
    for (let pass = 0; pass < 6; pass++) for (let i = 1; i + 1 < heights.length; i++) if (!onDeck(road.line[i]!)) heights[i] = lerp(heights[i]!, (heights[i - 1]! + heights[i + 1]!) / 2, 0.4);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const x = i * l.step - l.half, z = j * l.step - l.half; let best = 1e9, level = 0, weight = 0;
      for (let q = 0; q + 1 < road.line.length; q++) {
        const a = road.line[q]!, b = road.line[q + 1]!, dx = b[0] - a[0], dz = b[1] - a[1], t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz), 0, 1), d = Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
        best = Math.min(best, d);
        // Arms of a hairpin run close together at different heights, so the ground between them is shared out.
        const w = 1 / (d + 0.6) ** 4; level += lerp(heights[q]!, heights[q + 1]!, t) * w; weight += w;
      }
      if (best > road.w * 4) continue; level /= weight;
      const k = j * n + i; let river = 1e9; for (let q = 0; q + 1 < RIVER.length; q++) river = Math.min(river, segment(x, z, RIVER[q]!, RIVER[q + 1]!));
      if (river < 9 && road.w === 2.2) continue; // the bridge carries the trail here
      l.base[k] = lerp(level, l.base[k]!, smooth(Math.max(road.w * 1.1, 3.8), road.w * 4, best));
      if (best < road.w * 0.95) l.baseGround[k] = GROUND.path;
    }
  }
  for (const [px, pz] of PUBLIC_PLOTS) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const x = i * l.step - l.half, z = j * l.step - l.half, d = Math.max(Math.abs(x - px), Math.abs(z - pz)); if (d < 26) { const k = j * n + i; l.base[k] = lerp(7.9, l.base[k]!, smooth(17, 26, d)); if (d < 18) l.baseGround[k] = GROUND.path; } }
  for (const [px, pz, r] of [[0, 40, 21], [142, -92, 23]] as const) for (let k = 0; k < n * n; k++) if (Math.hypot((k % n) * l.step - l.half - px, Math.floor(k / n) * l.step - l.half - pz) < r) l.baseGround[k] = GROUND.path;
  l.height.set(l.base);
  l.water = [{ x: TARN.x, z: TARN.z, r: TARN.r * 1.25, level: TARN.level }];
  l.spawn = [0, 62]; l.spawnYaw = 0;
  return l;
}
export const FALLS = { from: [-56.5, 24, -89] as const, to: [-57.5, 0, -76] as const, width: 5 };

const text = (...lines: [string, ("h" | "p")?][]) => ({ type: "doc", content: lines.map(([t, k]) => ({ type: k === "h" ? "heading" : "paragraph", attrs: k === "h" ? { level: 1, align: "center" } : { align: "center" }, content: [{ type: "text", text: t }] })) });

export function mainObjects(l: Land): ObjectData[] {
  const out: ObjectData[] = [];
  const put = (kind: string, x: number, z: number, turn = 0, o: { y?: number; s?: number; a?: string; b?: string; props?: ObjectProps; id?: string } = {}) => {
    const s = o.s ?? 1;
    out.push({ id: o.id ?? nameId(`main:${out.length}:${kind}`), kind, pos: [x, o.y ?? heightAt(l, x, z), z], rot: [0, turn, 0], scale: [s, s, s], a: o.a ?? DEFAULTS[kind]?.[0] ?? "#c9bda6", b: o.b ?? DEFAULTS[kind]?.[1] ?? "#6f7f86", finish: 0, props: o.props ?? {}, fixed: true });
  };
  const ring = (n: number, x: number, z: number, r: number, make: (x: number, z: number, face: number, i: number) => void, from = 0) => { for (let i = 0; i < n; i++) { const t = from + (i / n) * Math.PI * 2; make(x + Math.cos(t) * r, z + Math.sin(t) * r, Math.atan2(-Math.cos(t), -Math.sin(t)), i); } };

  // Spawn Plaza
  put("plaza", 0, 40, 0, { y: 7.2 }); put("fountain", 0, 40, 0, { y: 7.45, s: 1.3 });
  for (const deg of [8, 36, 144, 172, 205, 247, 293, 335]) put("lamp_post", Math.cos(deg * Math.PI / 180) * 18.5, 40 + Math.sin(deg * Math.PI / 180) * 18.5, 0, { y: 7.3 }); ring(4, 0, 40, 10, (x, z, f) => put("bench", x, z, f, { y: 7.3 }), 0.785); ring(6, 0, 40, 14.5, (x, z) => put("planter", x, z, 0, { y: 7.3, s: 1.3 }), 0.2);
  put("arch", 0, 21, 0, { y: 7.1, s: 1.5 }); put("text_heading", 0, 21, 0, { y: 11.2, props: { doc: text(["GEOGRAPHY NOTES", "h"]), name: "Title" } });
  put("text_board", -8.5, 54, 0.35, { y: 7.3, props: { doc: text(["Welcome", "h"], ["Press T for a new tab. Every tab is an island of your own."], ["Press I for tools, M for the map."]) } });
  put("text_board", 8.5, 54, -0.35, { y: 7.3, props: { doc: text(["The roads", "h"], ["East: Creative District. South: Village and Beachfront."], ["West: Text Fields and the mountain trail. North-east: Portals."]) } });
  // Creative District
  for (const [x, z] of PUBLIC_PLOTS) { put("plot", x, z, 0, { y: 8 }); }
  put("canopy", 158, 24, 0); put("text_billboard", 160, 36, -Math.PI / 2 + 0.5, { props: { doc: text(["Creative District", "h"], ["Build on any of the three plots. What you place here is saved, and only you can change it."]) } });
  for (const [x, z] of [[196, 46], [196, 82], [236, 40], [160, 46]] as P2[]) put("lamp_post", x, z);
  put("statue", 200, 34, 0.6); put("crate", 151, 27, 0.3); put("crate", 151.4, 28.3, 1); put("table", 157, 24, 0); put("chair", 157, 25.2, Math.PI); put("chair", 158.4, 22.8, 0);
  // Text Fields
  put("arch", -101, 82, 1.0, { s: 1.2 }); COMMUNITY_BOARDS.slice(0, 4).forEach((b, i) => put("text_board", -150 + i * 11, 78 - Math.sin(i / 3 * Math.PI) * 5, 0, { id: b.id, s: 1.6, props: { name: `Community board ${i + 1}` } }));
  put("text_heading", -133, 68, 0, { props: { doc: text(["Text Fields", "h"]) }, y: 9 }); ring(5, -132, 104, 9, (x, z, f) => put("bench", x, z, f), 0.3); put("campfire", -132, 104);
  for (const x of [-154, -110]) put("lamp_post", x, 88); put("bookshelf", -160, 96, Math.PI / 2); put("bookshelf", -160, 99, Math.PI / 2); put("greenhouse", -152, 116, 0.4);
  // Community Village
  put("hall", 86, 158, -0.55 + Math.PI, { s: 1 }); const homes: [string, number, number, number, string][] = [["cottage", 52, 128, 2.2, "#a5563f"], ["house", 98, 124, -2.4, "#5f7584"], ["cottage", 112, 142, -1.6, "#6d7f69"], ["cottage", 48, 154, 1.3, "#8a6a4a"], ["shed", 60, 170, 0.6, "#6d7f69"]];
  for (const [k, x, z, t, b] of homes) put(k, x, z, t, { b }); for (const [x, z, t, a] of [[68, 136, 0.4, "#c8553d"], [74, 134, 0, "#4f8a96"], [80, 135.5, -0.4, "#d2a24c"]] as const) put("market_stall", x, z, t, { a });
  put("chess", 64, 148, 0.2); put("chair", 64, 149.2, Math.PI); put("chair", 64, 146.8, 0); put("text_sign", 61.4, 147, 0.5, { id: COMMUNITY_BOARDS[4].id, props: { name: "Chess corner note" } });
  put("gazebo", 78, 146, 0); for (const [x, z] of [[60, 138], [90, 138], [70, 156], [104, 134]] as P2[]) put("lamp_post", x, z); ring(6, 78, 146, 7, (x, z) => put("flower_bed", x, z, 0.5));
  // Mountains: the bridge, the overlook and the summit
  for (let i = -3; i <= 3; i++) put("bridge", BRIDGE[0] + i * 0.4, BRIDGE[1] - i * 3.98, -0.1, { y: DECK - 0.2 });
  put("text_sign", -130, 13, 0.2, { props: { doc: text(["Mountain trail", "h"], ["Tarn Falls, then the summit"]) } }); put("bench", -78, -86, 2.4); put("watchtower", SUMMIT[0] + 2, SUMMIT[1] - 2, 0, { y: 58 }); put("flag", SUMMIT[0] - 5, SUMMIT[1] + 3, 0, { y: 58 });
  put("text_sign", SUMMIT[0] - 3, SUMMIT[1] + 5, 0, { y: 58, props: { doc: text(["Summit", "h"], ["You can see every region from here."]) } });
  // Beachfront
  put("jetty", -20, 250, 0, { y: 0.9 }); put("boat", -15.4, 262, 0.2, { y: -0.12 }); put("campfire", -40, 232); ring(4, -40, 232, 3.4, (x, z, f) => put("log", x, z, f + 0)); put("lighthouse", 34, 236, 0, { y: Math.max(1.2, heightAt(l, 34, 236)) });
  for (const [x, z, t] of [[-4, 228, 0.3], [4, 231, -0.2]] as const) put("picnic", x, z, t); put("text_sign", -12, 214, 0.1, { props: { doc: text(["Beachfront", "h"]) } });
  // Portal District
  put("plaza", 142, -92, 0, { y: 15.2, s: 1.1 }); put("obelisk", 142, -92, 0, { y: 15.4 }); ring(6, 142, -92, 17, (x, z, f, i) => put("portal", x, z, f, { y: 15.4, props: { name: `Gate ${i + 1}`, slot: i } }), 0.35); ring(6, 142, -92, 20, (x, z) => put("lamp_post", x, z, 0, { y: 15.3 }), 0.87);
  return out;
}
const DEFAULTS: Record<string, [string, string]> = {
  plaza: ["#d3cab8", "#b7ab95"], fountain: ["#c9c2b4", "#5fa3b5"], lamp_post: ["#4b5257", "#ffe2a3"], bench: ["#9a734c", "#4b5257"], planter: ["#b56b4a", "#5f8f4d"], arch: ["#d2c7b2", "#a99c84"], text_heading: ["#2f3a3f", "#ffffff"], text_board: ["#e9dfc8", "#9a734c"], text_billboard: ["#f2ede2", "#4b5257"], text_sign: ["#9a734c", "#5c4a3a"],
  plot: ["#c9bda6", "#9a734c"], canopy: ["#d9cdb8", "#4f7f78"], statue: ["#bfb9ab", "#8f897d"], crate: ["#9a734c", "#5c4a3a"], table: ["#9a734c", "#5c4a3a"], chair: ["#9a734c", "#5c4a3a"], campfire: ["#8a6a4a", "#ff9d45"], bookshelf: ["#5c4a3a", "#a5563f"], greenhouse: ["#a9cbd6", "#e8ece8"], hall: ["#efe6d3", "#5f7584"], cottage: ["#efe6d3", "#a5563f"], house: ["#e3d6bb", "#5f7584"], shed: ["#9a734c", "#6d7f69"],
  market_stall: ["#c8553d", "#efe6d3"], chess: ["#efe6d3", "#5c4a3a"], gazebo: ["#efe6d3", "#5f7584"], flower_bed: ["#d8697a", "#e3b34f"], bridge: ["#9a734c", "#5c4a3a"], watchtower: ["#9a734c", "#7f5a44"], flag: ["#c8553d", "#4b5257"], jetty: ["#9a734c", "#5c4a3a"], boat: ["#c8553d", "#efe6d3"], log: ["#8a6a4a", "#c9a878"], lighthouse: ["#f0ebe0", "#b5533c"], picnic: ["#9a734c", "#5c4a3a"], obelisk: ["#a9a297", "#d2a24c"], portal: ["#7d8a8f", "#8fd3cf"],
};
export const mainBlocked = (x: number, z: number) => REGIONS.some((r) => r.h && Math.hypot(x - r.x, z - r.z) < r.r * 0.86) || Math.hypot(x - SUMMIT[0], z - SUMMIT[1]) < 11 || inPublicPlot(x, z);
