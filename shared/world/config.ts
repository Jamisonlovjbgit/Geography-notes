export const MAIN_ISLAND = "00000000-0000-4000-8000-000000000001";
export const BIOMES = ["meadow", "pine", "tropic", "autumn", "dune", "frost"] as const;
export type Biome = (typeof BIOMES)[number];
export interface IslandConfig { v: 1; seed: number; biome: Biome; size: "s" | "m" | "l"; water: "none" | "lake" | "stream"; relief: number }

export const BIOME_LABEL: Record<Biome, string> = { meadow: "Meadow", pine: "Pine forest", tropic: "Tropics", autumn: "Autumn woods", dune: "Dunes", frost: "Snowfield" };
export const SIZE_LABEL = { s: "Small", m: "Medium", l: "Large" } as const;
/** Metres between grid points; every private island has a 129 by 129 grid. */
export const SIZE_STEP = { s: 2, m: 3, l: 4 } as const;
export const GRID = 129;

export type VegetationKind = "oak" | "birch" | "pine" | "palm" | "cactus" | "bush" | "grass" | "flower" | "rock" | "reed";
export interface BiomeStyle { grass: string; high: string; dry: string; sand: string; rock: string; path: string; snowLine: number; trees: [VegetationKind, number][]; forest: number; leaf: string[] }
export const BIOME_STYLE: Record<Biome, BiomeStyle> = {
  meadow: { grass: "#7fa65a", high: "#6c9150", dry: "#a3ad66", sand: "#e6d3a3", rock: "#8d8a83", path: "#c2a878", snowLine: 60, trees: [["oak", 0.7], ["birch", 0.3]], forest: 0.42, leaf: ["#5f8f45", "#74a24f", "#4f7f45"] },
  pine: { grass: "#648a57", high: "#56784e", dry: "#8a9562", sand: "#d3c5a0", rock: "#7f817f", path: "#a98f69", snowLine: 34, trees: [["pine", 0.9], ["birch", 0.1]], forest: 0.6, leaf: ["#3f6b4a", "#4a7a52", "#365f45"] },
  tropic: { grass: "#74b062", high: "#5d9a57", dry: "#a9bb68", sand: "#f2e2b4", rock: "#938a7c", path: "#d2b684", snowLine: 90, trees: [["palm", 0.8], ["oak", 0.2]], forest: 0.45, leaf: ["#4e9c55", "#62ad58", "#3f8a55"] },
  autumn: { grass: "#a59a56", high: "#8f8550", dry: "#bda862", sand: "#dfcaa0", rock: "#87807a", path: "#b0906a", snowLine: 50, trees: [["oak", 0.6], ["birch", 0.4]], forest: 0.55, leaf: ["#c9742f", "#d99a3a", "#b5502f"] },
  dune: { grass: "#d9bd83", high: "#cfa96f", dry: "#e2cb95", sand: "#ecd9a9", rock: "#b98a63", path: "#c49e6c", snowLine: 90, trees: [["cactus", 0.75], ["palm", 0.25]], forest: 0.16, leaf: ["#6f9258", "#7ea063", "#5e824f"] },
  frost: { grass: "#dfe6ea", high: "#eef2f4", dry: "#c6d0d2", sand: "#cfcdbf", rock: "#7d868d", path: "#b3aa9b", snowLine: 14, trees: [["pine", 1]], forest: 0.4, leaf: ["#4d7466", "#5b8272", "#41675b"] },
};

export function parseConfig(value: unknown): IslandConfig {
  const c = value as Partial<IslandConfig> | null;
  return {
    v: 1, seed: (Number(c?.seed) || 0) >>> 0,
    biome: BIOMES.includes(c?.biome as Biome) ? c!.biome as Biome : "meadow",
    size: c?.size && c.size in SIZE_STEP ? c.size : "s",
    water: c?.water === "none" || c?.water === "stream" ? c.water : "lake",
    relief: Math.min(1, Math.max(0, Number(c?.relief ?? 0.5))),
  };
}
