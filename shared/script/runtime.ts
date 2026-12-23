/**
 * Runs every script on one island. It knows nothing about the browser: effects leave as messages.
 * Effects are live only. Nothing a script does is written to the saved island, so stopping it or
 * reloading brings back what the builder made.
 */
import { Dict, Handle, Interpreter, LimitError, Native, Pause, Tuple, repr, truthy, type NativeCall, type Signal, type Value } from "./interpreter.ts";
import { ScriptError } from "./parser.ts";
import { KINDS } from "../world/catalog.ts";
import type { ObjectData, Vec3 } from "../world/objects.ts";

export interface Patch { pos?: Vec3; rot?: Vec3; scale?: Vec3; a?: string; b?: string; hidden?: boolean; solid?: boolean; light?: boolean; text?: string; finish?: number; prompt?: string }
export interface PlayerState { id: string; name: string; pos: Vec3 }
export const ANIMATIONS = ["bounce", "spin", "shake", "pulse"] as const;
export const SOUNDS = ["click", "chime", "pop", "whoosh", "buzz", "door", "coin"] as const;
export const EVENTS = ["on_start", "on_update", "on_interact", "on_player_touch", "on_player_enter", "on_player_exit", "on_collision", "on_timer", "on_message", "on_destroy"] as const;
export type RuntimeMessage =
  | { t: "patch"; list: [string, Patch][] } | { t: "spawn"; object: ObjectData } | { t: "gone"; ids: string[] }
  | { t: "sound"; id: string; name: string } | { t: "anim"; id: string; name: string } | { t: "say"; player: string; text: string } | { t: "teleport"; player: string; pos: Vec3 }
  | { t: "log"; id: string; level: "print" | "error" | "trace"; text: string; line: number }
  | { t: "state"; id: string; state: ScriptState; line: number; variables: { name: string; type: string; value: string; local: boolean }[]; steps: number };
export type ScriptState = "running" | "paused" | "stopped" | "error";
export const BUDGET = { start: 40000, event: 12000, update: 5000, second: 220000, threads: 16, spawned: 25, prints: 20, effects: 80 } as const;

interface Obj { data: ObjectData; pos: Vec3; rot: Vec3; scale: Vec3; a: string; b: string; hidden: boolean; solid: boolean; light: boolean; props: Map<string, Value>; half: Vec3; mid: number; tween: { from: Vec3; to: Vec3; t: number; d: number; what: "pos" | "rot" }[]; spawnedBy: string | null; moved: boolean }
interface Thread { gen: Generator<Signal, unknown>; frames: Interpreter["frames"]; wait: number; event: string; line: number }
interface Script { id: string; it: Interpreter; threads: Thread[]; timers: { at: number; name: string; every: number }[]; state: ScriptState; inside: Set<string>; touching: Set<string>; hitting: Set<string>; zone: number; spawned: Set<string>; prints: number; effects: number; used: number; watched: boolean; self: Handle; stopped: Thread | null }

const DEG = 180 / Math.PI, clampN = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const COLOURS: Record<string, string> = { red: "#c8453d", orange: "#df8a3c", yellow: "#e8c04a", green: "#5f9f55", blue: "#4b82b0", purple: "#7f64a6", pink: "#d8798f", white: "#f5f2ea", black: "#26292b", gray: "#8c9092", grey: "#8c9092", brown: "#8a6a4a", gold: "#d2a24c", teal: "#4f9a96" };

export class ScriptRuntime {
  private objects = new Map<string, Obj>(); private scripts = new Map<string, Script>(); private players = new Map<string, PlayerState>(); private patches = new Map<string, Patch>(); private queue: { from: string; name: string; data: Value }[] = [];
  private clock = 0; private hour = 12; private second = 0; private emit: (m: RuntimeMessage) => void; private shared: boolean; private newId: () => string; private depth = 0;
  constructor(emit: (m: RuntimeMessage) => void, options: { shared?: boolean; newId?: () => string } = {}) { this.emit = emit; this.shared = options.shared ?? false; this.newId = options.newId ?? (() => crypto.randomUUID()); }

  setObject(o: ObjectData, spawnedBy: string | null = null): void {
    const kind = KINDS.get(o.kind); let lo: Vec3 = [-0.5, 0, -0.5], hi: Vec3 = [0.5, 1, 0.5];
    if (kind?.parts.length) { lo = [1e9, 1e9, 1e9]; hi = [-1e9, -1e9, -1e9]; for (const p of kind.parts) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i]!, p.p[i]! - p.d[i]! / 2); hi[i] = Math.max(hi[i]!, p.p[i]! + p.d[i]! / 2); } }
    this.objects.set(o.id, { data: o, pos: [...o.pos], rot: [...o.rot], scale: [...o.scale], a: o.a, b: o.b, hidden: !!o.props.hidden, solid: o.props.solid !== false, light: true, props: new Map(Object.entries(o.props).filter((e): e is [string, string | number | boolean] => ["string", "number", "boolean"].includes(typeof e[1]))), half: [(hi[0] - lo[0]) / 2, (hi[1] - lo[1]) / 2, (hi[2] - lo[2]) / 2], mid: (hi[1] + lo[1]) / 2, tween: [], spawnedBy, moved: false });
  }
  removeObject(id: string): void { this.stop(id); this.objects.delete(id); }
  setPlayers(list: PlayerState[]): void { this.players = new Map(list.map((p) => [p.id, p])); }

  start(id: string, src: string, watched = false): void {
    this.stop(id); const o = this.objects.get(id); if (!o) return;
    const s: Script = { id, it: null!, threads: [], timers: [], state: "running", inside: new Set(), touching: new Set(), hitting: new Set(), zone: 4, spawned: new Set(), prints: 0, effects: 0, used: 0, watched, self: null!, stopped: null };
    s.self = this.objectHandle(s, id);
    try {
      s.it = new Interpreter(src, new Map<string, Value>([["object", s.self], ["world", this.worldHandle(s)]]), (text) => { if (++s.prints <= BUDGET.prints) this.emit({ t: "log", id, level: "print", text, line: s.it.line }); else if (s.prints === BUDGET.prints + 1) this.emit({ t: "log", id, level: "error", text: "Printing too fast. Some lines were left out.", line: s.it.line }); });
      this.scripts.set(id, s); this.setWatched(id, watched);
      this.spawn(s, "start", (function* (it: Interpreter) { yield* it.run(); if (it.has("on_start")) yield* it.callByName("on_start", []); })(s.it), BUDGET.start);
    } catch (e) { this.scripts.set(id, s); this.crash(s, e); }
    this.report(s);
  }
  stop(id: string): void {
    const s = this.scripts.get(id); if (!s) return; if (s.state === "running") this.fire(s, "on_destroy", []);
    this.scripts.delete(id); s.state = "stopped"; if (s.spawned.size) { for (const x of s.spawned) this.objects.delete(x); this.emit({ t: "gone", ids: [...s.spawned] }); } this.reset(id); this.report(s);
  }
  /** Put an object back the way it was built. */
  private reset(id: string): void { const o = this.objects.get(id); if (!o) return; this.setObject(o.data, o.spawnedBy); this.patches.set(id, { pos: o.data.pos, rot: o.data.rot, scale: o.data.scale, a: o.data.a, b: o.data.b, hidden: !!o.data.props.hidden, solid: o.data.props.solid !== false, light: true, text: "", finish: o.data.finish }); }
  event(id: string, name: "on_interact" | "on_player_touch", player: string): void { const s = this.scripts.get(id), p = this.players.get(player); if (s && p) this.fire(s, name, [this.playerHandle(s, p.id)]); }

  // ---- Debugging
  setWatched(id: string, on: boolean, breakpoints: number[] = [], trace = false): void { const s = this.scripts.get(id); if (!s?.it) return; s.watched = on; s.it.breakpoints = new Set(on ? breakpoints : []); s.it.onLine = on && trace ? (line) => { if (s.prints++ < 60) this.emit({ t: "log", id, level: "trace", text: `line ${line}`, line }); } : null; }
  pause(id: string): void { const s = this.scripts.get(id); if (s?.state === "running") { s.state = "paused"; this.report(s); } }
  resume(id: string, step = false): void { const s = this.scripts.get(id); if (s?.state !== "paused") return; s.it.stepping = step; s.state = "running"; const t = s.stopped ?? s.threads[0]; s.stopped = null; if (t) { t.wait = 0; this.advance(s, t, BUDGET.event); } this.report(s); }
  private report(s: Script): void {
    const it = s.it, was = it?.frames; if (it && s.stopped) it.frames = s.stopped.frames; // show the paused function's own variables
    this.emit({ t: "state", id: s.id, state: s.state, line: s.stopped?.line ?? s.it?.line ?? 0, variables: s.watched && s.it ? s.it.variables() : [], steps: s.used });
    if (it) it.frames = was!;
  }

  tick(dt: number, hour: number): void {
    this.clock += dt; this.hour = hour; this.second += dt; const fresh = this.second >= 1;
    for (const o of this.objects.values()) if (o.tween.length) { const active = o.tween; o.tween = active.filter((w) => { w.t = Math.min(w.d, w.t + dt); const k = w.d ? w.t / w.d : 1, e = k * k * (3 - 2 * k); this.set(o, w.what, w.from.map((v, i) => v + (w.to[i]! - v) * e) as Vec3); return w.t < w.d; }); }
    const mail = this.queue; this.queue = [];
    for (const s of [...this.scripts.values()]) {
      if (fresh) { if (s.watched) this.report(s); s.prints = 0; s.effects = 0; s.used = 0; }
      if (s.state !== "running") continue;
      for (const t of [...s.threads]) { if (s.state !== "running") break; if (t.wait > 0) { t.wait -= dt; if (t.wait > 0) continue; } this.advance(s, t, t.event === "on_update" ? BUDGET.update : BUDGET.event); }
      for (const t of [...s.timers]) if (this.clock >= t.at) { if (t.every) t.at += Math.max(t.every, dt); else s.timers.splice(s.timers.indexOf(t), 1); this.fire(s, "on_timer", [t.name]); }
      for (const m of mail) this.fire(s, "on_message", [m.name, m.data, this.objects.has(m.from) ? this.objectHandle(s, m.from) : null]);
      this.sense(s);
      if (s.state === "running" && s.it.has("on_update") && !s.threads.some((t) => t.event === "on_update")) this.fire(s, "on_update", [Math.round(dt * 1000) / 1000]);
    }
    for (const o of this.objects.values()) o.moved = false;
    if (fresh) this.second = 0;
    if (this.patches.size) { this.emit({ t: "patch", list: [...this.patches] }); this.patches.clear(); }
  }
  private sense(s: Script): void {
    const it = s.it, o = this.objects.get(s.id); if (!o) return;
    const zone = it.has("on_player_enter") || it.has("on_player_exit"), touch = it.has("on_player_touch"), sin = Math.sin(o.rot[1]), cos = Math.cos(o.rot[1]);
    if (zone || touch) for (const p of this.players.values()) {
      const dx = p.pos[0] - o.pos[0], dy = p.pos[1] - o.pos[1], dz = p.pos[2] - o.pos[2];
      if (zone) { const near = Math.hypot(dx, dy, dz) < s.zone, was = s.inside.has(p.id); if (near && !was) { s.inside.add(p.id); this.fire(s, "on_player_enter", [this.playerHandle(s, p.id)]); } else if (!near && was) { s.inside.delete(p.id); this.fire(s, "on_player_exit", [this.playerHandle(s, p.id)]); } }
      if (touch) { const lx = Math.abs(dx * cos - dz * sin), lz = Math.abs(dx * sin + dz * cos), top = (o.mid + o.half[1]) * o.scale[1], on = !o.hidden && lx < o.half[0] * o.scale[0] + 0.45 && lz < o.half[2] * o.scale[2] + 0.45 && dy > -1.8 && dy < top + 0.25, was = s.touching.has(p.id); if (on && !was) { s.touching.add(p.id); this.fire(s, "on_player_touch", [this.playerHandle(s, p.id)]); } else if (!on) s.touching.delete(p.id); }
    }
    for (const set of [s.inside, s.touching]) for (const id of set) if (!this.players.has(id)) set.delete(id);
    if (o.moved && it.has("on_collision")) { const r = (x: Obj) => Math.hypot(x.half[0] * x.scale[0], x.half[2] * x.scale[2]) * 0.8; for (const x of this.objects.values()) if (x !== o && !x.hidden) { const hit = Math.hypot(x.pos[0] - o.pos[0], x.pos[2] - o.pos[2]) < r(x) + r(o) && Math.abs(x.pos[1] + x.mid * x.scale[1] - o.pos[1] - o.mid * o.scale[1]) < x.half[1] * x.scale[1] + o.half[1] * o.scale[1], id = x.data.id; if (hit && !s.hitting.has(id)) { s.hitting.add(id); this.fire(s, "on_collision", [this.objectHandle(s, id)]); } else if (!hit) s.hitting.delete(id); } }
  }
  private fire(s: Script, name: string, args: Value[]): void {
    if (s.state !== "running" || !s.it?.has(name)) return;
    if (s.threads.length >= BUDGET.threads) { if (name !== "on_update") this.crash(s, new ScriptError(`Too many things are waiting at once in ${name}.`, s.it.line)); return; }
    this.spawn(s, name, s.it.callByName(name, args), name === "on_update" ? BUDGET.update : BUDGET.event);
  }
  private spawn(s: Script, event: string, gen: Thread["gen"], budget: number): void { const t: Thread = { gen, frames: [], wait: 0, event, line: 0 }; s.threads.push(t); this.advance(s, t, budget); }
  private advance(s: Script, t: Thread, budget: number): void {
    if (this.depth > 4) { t.wait = 0.001; return; } // a chain of handlers continues on the next tick
    if (s.used > BUDGET.second) return this.crash(s, new LimitError("This script is doing too much every second.", s.it.line));
    this.depth++; const it = s.it, before = [it.frames, it.steps, it.budget, it.line] as const; it.frames = t.frames; it.steps = 0; it.budget = budget;
    try {
      const r = t.gen.next(); s.used += it.steps; t.line = it.line;
      if (r.done) s.threads.splice(s.threads.indexOf(t), 1);
      else if ("stop" in r.value) { s.state = "paused"; s.stopped = t; this.report(s); return; }
      else t.wait = Math.max(0.001, r.value.wait);
    } catch (e) { this.crash(s, e); }
    finally { this.depth--; [it.frames, it.steps, it.budget] = before; if (s.state !== "paused") it.line = before[3]; }
  }
  private crash(s: Script, e: unknown): void {
    const known = e instanceof ScriptError, deep = e instanceof RangeError;
    s.state = "error"; s.threads = []; s.timers = [];
    this.emit({ t: "log", id: s.id, level: "error", line: known ? e.line : (s.it?.line ?? 1), text: known ? e.message : deep ? "Functions are calling each other too deeply." : "The script stopped because of an internal problem." });
    this.emit({ t: "state", id: s.id, state: "error", line: known ? e.line : (s.it?.line ?? 1), variables: s.it && s.watched ? s.it.variables() : [], steps: s.used });
  }

  // ---- What scripts can reach
  private set(o: Obj, what: "pos" | "rot" | "scale", v: Vec3): void { o[what] = v; if (what === "pos") o.moved = true; this.patch(o.data.id)[what] = v; }
  private patch(id: string): Patch { let p = this.patches.get(id); if (!p) this.patches.set(id, (p = {})); return p; }
  private effect(s: Script): void { if (++s.effects > BUDGET.effects) s.it.fail("This script is asking for too many sounds, messages or new objects each second."); }
  private vec(s: Script, args: Value[], lo: number, hi: number, fallback?: Vec3): Vec3 { const list = args[0] instanceof Tuple ? args[0].items : Array.isArray(args[0]) ? args[0] : args; return [0, 1, 2].map((i) => clampN(list[i] === undefined || list[i] === null ? (fallback?.[i] ?? s.it.fail("Three numbers are needed: x, y and z.")) : s.it.num(list[i]!), lo, hi)) as Vec3; }
  private colour(s: Script, v: Value | undefined): string { const c = typeof v === "string" ? (COLOURS[v.toLowerCase()] ?? v) : ""; return /^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : s.it.fail(`${repr(v ?? null, 1)} is not a colour. Use a name such as "red" or a code such as "#ff8800".`); }

  private objectHandle(s: Script, id: string): Handle {
    if (s.self && id === s.id) return s.self;
    const get = (write = false): Obj => {
      const o = this.objects.get(id); if (!o) return s.it.fail("That object no longer exists.");
      // On the public island a script may only change what its own author placed.
      if (write && id !== s.id && (o.data.fixed || (this.shared && !o.spawnedBy && o.data.by !== this.objects.get(s.id)?.data.by))) s.it.fail("This script is not allowed to change that object."); return o;
    };
    const fn = (f: (args: Value[], named: Map<string, Value>) => Value | Pause): NativeCall => (args, named) => f(args, named), m = new Map<string, Value>(), add = (name: string, f: (args: Value[], named: Map<string, Value>) => Value | Pause) => m.set(name, new Native(name, fn(f)));
    const glide = (what: "pos" | "rot", to: Vec3, sec: Value | undefined) => { const o = get(true), d = clampN(sec === undefined ? 0 : s.it.num(sec), 0, 600); o.tween = o.tween.filter((w) => w.what !== what); if (!d) { this.set(o, what, to); return null; } o.tween.push({ from: [...o[what]], to, t: 0, d, what }); return new Pause(d); };
    add("set_position", (a) => { const o = get(true); o.tween = o.tween.filter((w) => w.what !== "pos"); this.set(o, "pos", this.vec(s, a, -1000, 1000, o.pos)); return null; });
    add("set_rotation", (a) => { const o = get(true); this.set(o, "rot", this.vec(s, a, -36000, 36000, o.rot.map((r) => r * DEG) as Vec3).map((d) => d / DEG) as Vec3); return null; });
    add("set_scale", (a) => { const o = get(true); this.set(o, "scale", a.length === 1 && typeof a[0] === "number" ? (Array(3).fill(clampN(a[0], 0.1, 12)) as Vec3) : this.vec(s, a, 0.1, 12, o.scale)); return null; });
    add("get_position", () => new Tuple([...get().pos])); add("get_rotation", () => new Tuple(get().rot.map((r) => Math.round(r * DEG * 1000) / 1000))); add("get_scale", () => new Tuple([...get().scale]));
    add("move", (a) => { const o = get(true), d = this.vec(s, a, -2000, 2000, [0, 0, 0]); return glide("pos", o.pos.map((v, i) => clampN(v + d[i]!, -1000, 1000)) as Vec3, a[3]); });
    add("move_to", (a) => glide("pos", this.vec(s, a, -1000, 1000, get().pos), a[0] instanceof Tuple || Array.isArray(a[0]) ? a[1] : a[3]));
    add("turn", (a) => { const o = get(true); return glide("rot", [o.rot[0], o.rot[1] + clampN(s.it.num(a[0] ?? 0), -36000, 36000) / DEG, o.rot[2]], a[1]); });
    add("set_color", ([c, second]) => { const o = get(true); o.a = this.patch(id).a = this.colour(s, c); if (second !== undefined) o.b = this.patch(id).b = this.colour(s, second); return null; }); add("get_color", () => get().a);
    add("show", () => { get(true).hidden = false; this.patch(id).hidden = false; return null; }); add("hide", () => { get(true).hidden = true; this.patch(id).hidden = true; return null; }); add("is_visible", () => !get().hidden);
    add("set_solid", ([v]) => { get(true).solid = truthy(v ?? null); this.patch(id).solid = truthy(v ?? null); return null; });
    add("set_light", ([v]) => { get(true).light = truthy(v ?? null); this.patch(id).light = truthy(v ?? null); return null; }); add("is_lit", () => get().light);
    add("set_text", ([v]) => { get(true); this.patch(id).text = repr(v ?? null).slice(0, 400); return null; });
    add("set_prompt", ([v]) => { get(true); this.patch(id).prompt = repr(v ?? null).slice(0, 30); return null; });
    add("play_animation", ([n]) => { get(true); this.effect(s); if (!ANIMATIONS.includes(n as never)) s.it.fail(`There is no animation ${repr(n ?? null, 1)}. Choose from: ${ANIMATIONS.join(", ")}.`); this.emit({ t: "anim", id, name: n as string }); return null; });
    add("play_sound", ([n]) => { get(); this.effect(s); if (!SOUNDS.includes(n as never)) s.it.fail(`There is no sound ${repr(n ?? null, 1)}. Choose from: ${SOUNDS.join(", ")}.`); this.emit({ t: "sound", id, name: n as string }); return null; });
    add("set_property", ([k, v]) => { const o = get(true); if (typeof k !== "string" || !k || k.length > 40) s.it.fail("A property needs a short name."); if (!["string", "number", "boolean"].includes(typeof v) && v !== null) s.it.fail("A property can be text, a number, True, False or None."); if (o.props.size >= 40 && !o.props.has(k as string)) s.it.fail("This object has too many properties."); o.props.set(k as string, typeof v === "string" ? v.slice(0, 1000) : (v ?? null)); if (k === "text") this.patch(id).text = repr(v ?? null).slice(0, 400); if (k === "finish") this.patch(id).finish = clampN(Math.trunc(Number(v) || 0), 0, 4); return null; });
    add("get_property", ([k, d]) => get().props.get(typeof k === "string" ? k : "") ?? d ?? null);
    add("get_name", () => (get().data.props.name as string | undefined) ?? KINDS.get(get().data.kind)?.label ?? get().data.kind);
    add("distance_to", ([v]) => { const p = get().pos, q = v instanceof Handle && v.type === "player" ? this.players.get(v.key)?.pos : v instanceof Handle && v.type === "object" ? this.objects.get(v.key)?.pos : v instanceof Tuple ? this.vec(s, [v], -1000, 1000) : undefined; return q ? Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) : s.it.fail("Give a player, an object or a position."); });
    add("set_zone", ([r]) => { s.zone = clampN(s.it.num(r ?? null), 0.5, 60); return null; });
    add("destroy", () => { const o = get(true); o.hidden = true; o.solid = false; if (o.spawnedBy) { this.objects.delete(id); this.scripts.get(o.spawnedBy)?.spawned.delete(id); this.emit({ t: "gone", ids: [id] }); return null; } Object.assign(this.patch(id), { hidden: true, solid: false }); const target = this.scripts.get(id); if (target) { this.fire(target, "on_destroy", []); if (target !== s) { target.state = "stopped"; target.threads = []; } } return null; });
    return new Handle("object", (this.objects.get(id)?.data.props.name as string) ?? this.objects.get(id)?.data.kind ?? "gone", id, m);
  }
  private playerHandle(s: Script, id: string): Handle {
    const get = () => this.players.get(id) ?? s.it.fail("That player has left."), m = new Map<string, Value>([["name", this.players.get(id)?.name ?? ""]]), add = (n: string, f: (args: Value[]) => Value) => m.set(n, new Native(n, (args) => f(args)));
    add("get_name", () => get().name); add("get_position", () => new Tuple([...get().pos]));
    add("send_message", ([v]) => { get(); this.effect(s); this.emit({ t: "say", player: id, text: repr(v ?? null).slice(0, 240) }); return null; });
    add("teleport", (a) => { this.effect(s); const p = this.vec(s, a, -600, 600); get().pos = p; this.emit({ t: "teleport", player: id, pos: p }); return null; });
    return new Handle("player", this.players.get(id)?.name ?? "player", id, m);
  }
  private worldHandle(s: Script): Handle {
    const m = new Map<string, Value>(), add = (n: string, f: (args: Value[], named: Map<string, Value>) => Value) => m.set(n, new Native(n, (a, named) => f(a, named)));
    add("get_time", () => Math.round(this.hour * 100) / 100); add("get_seconds", () => Math.round(this.clock * 100) / 100); add("is_night", () => this.hour < 6 || this.hour >= 19.5);
    add("get_players", () => [...this.players.keys()].map((id) => this.playerHandle(s, id)));
    add("find_object", ([n]) => { for (const [id, o] of this.objects) { s.it.charge(1); if (o.data.props.name === n) return this.objectHandle(s, id); } return null; });
    add("send_message", ([n, d]) => { this.effect(s); if (typeof n !== "string") s.it.fail("A message needs a name."); if (this.queue.length < 200) this.queue.push({ from: s.id, name: (n as string).slice(0, 60), data: d instanceof Handle || d instanceof Dict || Array.isArray(d) ? repr(d) : (d ?? null) }); return null; });
    add("set_timer", ([sec, n, repeat]) => { if (s.timers.length >= 20) s.it.fail("This script has too many timers."); const d = clampN(s.it.num(sec ?? null), 0.05, 3600); s.timers.push({ at: this.clock + d, name: typeof n === "string" ? n : "timer", every: truthy(repeat ?? null) ? d : 0 }); return null; });
    add("spawn_object", ([k, x, y, z, c]) => {
      this.effect(s); const kind = typeof k === "string" ? KINDS.get(k) : undefined; if (!kind || kind.cat === "World" || kind.id === "mesh" || kind.id === "portal") s.it.fail(`There is no object kind ${repr(k ?? null, 1)} to create.`); if (s.spawned.size >= BUDGET.spawned) s.it.fail(`A script can have ${BUDGET.spawned} created objects at a time. Destroy one first.`);
      const me = this.objects.get(s.id)!, data: ObjectData = { id: this.newId(), kind: kind!.id, pos: x === undefined ? [...me.pos] : this.vec(s, [x, y ?? null, z ?? null], -1000, 1000, me.pos), rot: [0, 0, 0], scale: [1, 1, 1], a: c === undefined ? kind!.a : this.colour(s, c), b: kind!.b, finish: kind!.finish ?? 0, props: {}, by: me.data.by ?? null };
      this.setObject(data, s.id); s.spawned.add(data.id); this.emit({ t: "spawn", object: data }); return this.objectHandle(s, data.id);
    });
    return new Handle("world", "island", "world", m);
  }
}

/** Shown in the studio, and what autocomplete offers. Every entry is checked against the runtime by a test. */
export const API: { owner: "object" | "player" | "world" | ""; name: string; args: string; about: string }[] = [
  ["object", "set_position", "x, y, z", "Put this object somewhere at once."], ["object", "move", "dx, dy, dz, seconds", "Slide by this much. Waits until it arrives."], ["object", "move_to", "x, y, z, seconds", "Slide to a place. Waits until it arrives."], ["object", "get_position", "", "Where it is, as (x, y, z)."],
  ["object", "set_rotation", "x, y, z", "Turn to these angles, in degrees."], ["object", "turn", "degrees, seconds", "Turn around the upright axis."], ["object", "get_rotation", "", "Its angles in degrees."], ["object", "set_scale", "x, y, z", "Change its size. One number scales evenly."], ["object", "get_scale", "", "Its size."],
  ["object", "set_color", "color, second", 'A name like "red" or a code like "#ff8800".'], ["object", "get_color", "", "Its first colour."], ["object", "show", "", "Make it visible."], ["object", "hide", "", "Make it invisible."], ["object", "is_visible", "", "True when it can be seen."], ["object", "set_solid", "yes", "Whether players bump into it."], ["object", "set_light", "on", "Switch its light."], ["object", "is_lit", "", "True when its light is on."],
  ["object", "set_text", "text", "Show text on a sign or board."], ["object", "set_prompt", "text", "What players see when they look at it."], ["object", "play_animation", "name", ANIMATIONS.join(", ")], ["object", "play_sound", "name", SOUNDS.join(", ")], ["object", "set_property", "name, value", "Remember something on this object."], ["object", "get_property", "name, default", "Read it back."], ["object", "get_name", "", "The object's name."],
  ["object", "distance_to", "target", "Metres to a player, object or position."], ["object", "set_zone", "metres", "How near counts for on_player_enter."], ["object", "destroy", "", "Take it away until the island reloads."],
  ["player", "name", "", "The player's name."], ["player", "get_name", "", "The player's name."], ["player", "get_position", "", "Where they stand."], ["player", "send_message", "text", "Show a note to this player only."], ["player", "teleport", "x, y, z", "Move them there."],
  ["world", "get_time", "", "The hour on the island, 0 to 24."], ["world", "is_night", "", "True after dark."], ["world", "get_seconds", "", "Seconds since the scripts started."], ["world", "get_players", "", "A list of everyone here."], ["world", "find_object", "name", "An object by its name, or None."], ["world", "send_message", "name, data", "Tell every script. They receive on_message."], ["world", "set_timer", "seconds, name, repeat", "Calls on_timer(name) later."], ["world", "spawn_object", "kind, x, y, z, color", "Create a temporary object."],
  ["", "wait", "seconds", "Pause this function without stopping anything else."], ["", "print", "values", "Write to the console."],
].map(([owner, name, args, about]) => ({ owner, name, args, about }) as never);
export const EVENT_ARGS: Record<(typeof EVENTS)[number], string> = { on_start: "", on_update: "dt", on_interact: "player", on_player_touch: "player", on_player_enter: "player", on_player_exit: "player", on_collision: "other", on_timer: "name", on_message: "name, data, sender", on_destroy: "" };
