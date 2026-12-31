/** Every message between a player and the game server. Both sides import this file. */
import type { ObjectData, Vec3 } from "../world/objects.ts";
import type { RuntimeMessage } from "../script/runtime.ts";

export const VERSION = 1;
export const RATE = { move: 15, chatPer10s: 8, editsPer10s: 400, bytesPer10s: 3_000_000, message: 900_000, room: 60 } as const;
export const RANKS = ["none", "visitor", "editor", "builder", "coowner", "owner"] as const;
export type Role = (typeof RANKS)[number];
export const rankOf = (role: string): number => Math.max(0, RANKS.indexOf(role as Role));
export const EMOTES = ["wave", "cheer", "dance", "sit", "point"] as const;
export type Emote = (typeof EMOTES)[number];
/** Position, heading, pitch, and what the body is doing: 0 standing, 1 walking, 2 running, 3 in the air, 4 swimming, 5 crouching, 6 flying as an editor. */
export type Pose = [x: number, y: number, z: number, yaw: number, pitch: number, act: number];
export interface Look { skin?: string; shirt?: string; legs?: string; hair?: string; hat?: string; [key: string]: unknown }
export interface Peer { id: number; user: string | null; name: string; look: Look; rank: number; pose: Pose; sim?: boolean }
export interface LandPatch { x0: number; z0: number; w: number; h: number[]; g: number[]; c: number[] }

export type ClientMessage =
  | { t: "join"; v: number; ticket: string; pose: Pose; guest?: string } | { t: "ticket"; ticket: string }
  | { t: "move"; p: Pose } | { t: "emote"; name: Emote } | { t: "look"; look: Look }
  | { t: "chat"; text: string; near?: boolean } | { t: "typing" }
  | { t: "edit"; set: ObjectData[]; del: string[] } | { t: "land"; patch: LandPatch } | { t: "drag"; list: { id: string; pos: Vec3; rot: Vec3; scale: Vec3 }[] }
  | { t: "select"; ids: string[] } | { t: "reload"; reason: string } | { t: "recheck"; user: string }
  | { t: "text"; id: string; doc: unknown } | { t: "yopen"; id: string; state: string } | { t: "y"; id: string; u: string } | { t: "yaware"; id: string; u: string } | { t: "yclose"; id: string }
  | { t: "use"; id: string } | { t: "script"; m: RuntimeMessage[] } | { t: "restart"; id: string }
  | { t: "signal"; to: number; data: unknown } | { t: "voice"; on: boolean } | { t: "ping"; n: number }
  /** Developers on a test server only: how many labelled, simulated walkers there should be. */
  | { t: "sim"; n: number };

export type ServerMessage =
  | { t: "welcome"; id: number; rank: number; peers: Peer[]; host: number; now: number; changed: { set: ObjectData[]; del: string[]; texts: [string, unknown][]; land: LandPatch[] }; voice: number[] }
  | { t: "peer"; peer: Peer } | { t: "left"; id: number } | { t: "moves"; list: [number, ...Pose][] } | { t: "emote"; id: number; name: Emote } | { t: "look"; id: number; look: Look }
  | { t: "chat"; id: number; user: string | null; name: string; text: string; near: boolean } | { t: "typing"; id: number }
  | { t: "edit"; id: number; set: ObjectData[]; del: string[] } | { t: "land"; id: number; patch: LandPatch } | { t: "drag"; id: number; list: { id: string; pos: Vec3; rot: Vec3; scale: Vec3 }[] }
  | { t: "select"; id: number; ids: string[] } | { t: "reload"; reason: string } | { t: "recheck" } | { t: "rank"; id: number; rank: number }
  | { t: "text"; id: string; doc: unknown } | { t: "ystate"; id: string; state: string } | { t: "y"; id: string; u: string } | { t: "yaware"; id: string; u: string }
  | { t: "host"; id: number } | { t: "use"; id: string; by: number } | { t: "script"; m: RuntimeMessage[] } | { t: "restart"; id: string }
  | { t: "signal"; from: number; data: unknown } | { t: "voice"; id: number; on: boolean } | { t: "pong"; n: number; now: number }
  | { t: "refused"; what: string; reason: string } | { t: "bye"; reason: "full" | "ticket" | "elsewhere" | "version" | "flood" | "restart" };

/**
 * The hub: who is around, who is typing, who is in a voice channel, and nudges to fetch something new.
 * It never carries what people write. Everyone fetches that from the database, which checks membership.
 */
export const HUB = { voice: 12, message: 40_000, bytesPer10s: 1_500_000, nudgesPer10s: 40, perUser: 4 } as const;
export interface Speaker { id: number; user: string; name: string; club: string; channel: string; muted: boolean; deaf: boolean }
export type Nudge = "message" | "change" | "club";
export type HubClientMessage =
  | { t: "join"; v: number; ticket: string } | { t: "ticket"; ticket: string } | { t: "ping" }
  | { t: "typing"; club: string; channel: string } | { t: "nudge"; what: Nudge; club: string; channel: string | null; id: number | null }
  | { t: "direct"; to: string } | { t: "recheck"; club: string; user: string }
  | { t: "speak"; club: string; channel: string; muted: boolean; deaf: boolean } | { t: "quiet" } | { t: "signal"; to: number; data: unknown };
export type HubServerMessage =
  | { t: "welcome"; id: number; online: string[]; speakers: Speaker[] } | { t: "online"; user: string; on: boolean } | { t: "pong" }
  | { t: "typing"; club: string; channel: string; user: string } | { t: "nudge"; what: Nudge; club: string; channel: string | null; id: number | null } | { t: "direct"; from: string }
  | { t: "speaker"; speaker: Speaker } | { t: "quiet"; id: number } | { t: "signal"; from: number; data: unknown } | { t: "recheck" }
  | { t: "refused"; reason: string } | { t: "bye"; reason: "ticket" | "version" | "flood" | "restart" | "elsewhere" };
