/**
 * One visit to the world. Owns the picture, the player, the island that is open and its connection.
 * Panels and the editor call the methods here; they never talk to the server or the scene themselves.
 */
import * as THREE from "three";
import { batch } from "@preact/signals";
import { World, QUALITY } from "../engine/world.ts";
import { Avatar } from "../engine/avatars.ts";
import { hourAt, weatherAt, type Weather } from "../engine/sky.ts";
import { MAIN_ISLAND, parseConfig } from "../../../shared/world/config.ts";
import { cellAt, encodeEdits, GROUND, heightAt, waterAt } from "../../../shared/world/land.ts";
import { inPublicPlot } from "../../../shared/world/main.ts";
import { kindOf } from "../../../shared/world/catalog.ts";
import { isCommunityBoard } from "../../../shared/world/community.ts";
import { cleanObject, isText, type ObjectData, type Vec3 } from "../../../shared/world/objects.ts";
import { EYE, EYE_LOW, newBody, step, type Body } from "../../../shared/world/walk.ts";
import type { Emote, LandPatch, Pose, ServerMessage } from "../../../shared/net/protocol.ts";
import type { Patch, RuntimeMessage } from "../../../shared/script/runtime.ts";
import { advance, EMPTY, LANDMARKS, SPECIMENS, specimenSpots, type Progress, type TaskId } from "../../../shared/world/journal.ts";
import { ScriptHost } from "../code/host.ts";
import { ApiError, db, rpc, settings as server } from "./api.ts";
import { Play } from "./play.ts";
import { Saver } from "./saver.ts";
import { History } from "./history.ts";
import { Input } from "./input.ts";
import { Voice, voiceOn } from "./voice.ts";
import { leaveVoice } from "./clubs.ts";
import * as audio from "./audio.ts";
import * as S from "./state.ts";
import { isEmptyDoc } from "../text/draw.ts";
import { signal } from "@preact/signals";

export interface ScriptLog { id: string; level: "print" | "error" | "trace"; text: string; line: number; at: number }
export const scriptLogs = signal<ScriptLog[]>([]), scriptStates = signal<Map<string, Extract<RuntimeMessage, { t: "state" }>>>(new Map()), progress = signal<Progress>(EMPTY), stats = signal({ fps: 0, ms: 0, drawn: 0, calls: 0, triangles: 0, objects: 0 });
export interface EditorHook { active: boolean; update(dt: number): void; changed(ids: string[]): void; pointer: boolean; /** Building happens in daylight, whatever the hour. */ daylight: boolean; walkGhost(): void }
const REACH = 4.2;

export class Game {
  world: World; renderer: THREE.WebGLRenderer; input = new Input(); play: Play; body: Body = newBody([0, 10, 0]); yaw = 0; pitch = 0; third = false; saver: Saver | null = null; history: History; scripts: ScriptHost | null = null; avatars = new Map<number, Avatar>(); editor: EditorHook | null = null; voice: Voice; hidden = false;
  weather: Weather = "clear"; hour = 9; forced: { hour: number | null; weather: Weather | null } = { hour: null, weather: null }; aim: { id: string; t: number } | null = null; sitting: Vec3 | null = null; canvas: HTMLCanvasElement;
  private last = 0; private walked = 0; private sent = 0; private eye = EYE; private bob = 0; private ticks = 0; private epoch = 0; private live = new Map<string, Patch>(); private spawned = new Map<string, ObjectData>(); private offline = new Map<string, ObjectData | null>(); private touched = false; private lost = 0; private inside = { water: false }; private me: Avatar | null = null; private specimens: { x: number; y: number; z: number; mesh: THREE.Object3D }[] = []; private acc = { fps: 0, ms: 0, t: 0 }; private bird = 5; private touching = new Map<string, number>(); private selectBoxes = new Map<number, THREE.Object3D>(); onText: ((m: ServerMessage) => void) | null = null; private savePrefs: ReturnType<typeof setTimeout> | null = null; muted = new Set<string>();
  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas; const q = QUALITY[S.settings.value.quality]; this.renderer = new THREE.WebGLRenderer({ canvas, antialias: q.ratio >= 1, powerPreference: "high-performance", preserveDrawingBuffer: false }); this.renderer.shadowMap.enabled = q.shadow > 0; this.renderer.toneMapping = THREE.NeutralToneMapping; this.renderer.toneMappingExposure = 1.02; this.renderer.info.autoReset = false; this.world = new World(q); this.resize(); window.addEventListener("resize", () => this.resize());
    this.play = new Play({ ticket: (i) => rpc<string>("gn_ticket", { p_island: i }), pose: () => this.pose(), guest: guestName(), onMessage: (m) => this.receive(m), onLink: (l) => { S.link.value = l; if (l === "lost" && !this.lost) this.lost = Date.now(); } });
    this.voice = new Voice(() => this.play.id, (to, data) => this.play.send({ t: "signal", to, data })); this.history = new History({ get: (id) => this.world.data(id), apply: (set, del) => this.apply(set, del), land: (p) => this.applyLand(p, true), landNow: (p) => this.readLand(p.x0, p.z0, p.w, p.h.length / p.w) });
    let was = S.settings.value; S.settings.subscribe((s) => { if (s.quality !== was.quality) { const n = QUALITY[s.quality]; this.renderer.shadowMap.enabled = n.shadow > 0; this.world.setQuality(n); this.resize(); } if (s.fov !== was.fov) this.resize(); was = s; });
    this.controls(); window.addEventListener("beforeunload", (e) => { if (this.saver?.dirty) { void this.saver.flush(); e.preventDefault(); } }); document.addEventListener("visibilitychange", () => { if (document.hidden) void this.saver?.flush(); });
  }
  /** Someone still reading the title page is not in the world yet. */
  start(): void { S.ready.subscribe((r) => { if (r && S.here.value && this.play.link === "off") this.play.join(S.here.value.id); }); this.renderer.setAnimationLoop((t) => this.frame(t)); }
  resize(): void { const w = innerWidth, h = innerHeight; this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.world.quality.ratio)); this.renderer.setSize(w, h, false); this.world.camera.aspect = w / h; this.world.camera.fov = S.settings.value.fov; this.world.camera.updateProjectionMatrix(); }

  // ---- Travelling
  /** Open an island. The database decides whether this person may enter; the game server checks again. */
  async enter(id: string, at?: { pos: Vec3; yaw: number }): Promise<boolean> {
    const epoch = ++this.epoch, from = S.here.value; try { await this.saver?.flush(); } catch { /* the journal has it */ } if (from && this.touched) await this.thumb(from.id).catch(() => {}); if (epoch !== this.epoch) return false;
    S.loading.value = id === MAIN_ISLAND ? "Sailing to the main island" : "Opening the island";
    try {
      const access = await rpc<{ role: string; moderator: boolean; island?: { id: string; name: string; config: unknown; owner: string | null; kind: string }; owner_name: string | null }>("gn_island_access", { p_island: id }); if (access.role === "none" || !access.island) throw new ApiError("This island is private. Ask its owner for an invitation.", "no_access");
      const data = await rpc<{ land: never; objects: (ObjectData & { by: string | null })[]; texts: { id: string; doc: unknown; version: number }[] }>("gn_load_island", { p_island: id }); if (epoch !== this.epoch) return false; const main = access.island.kind === "main";
      this.leave(); if (from) this.remember(from.id); const texts = new Map(data.texts.map((t) => [t.id, t.doc] as const)), objects = data.objects.map((o) => ({ ...o, props: o.props ?? {} })); this.world.load(main ? null : parseConfig(access.island.config), data.land, objects, texts);
      const h: S.Here = { id, name: access.island.name, main, rank: ["none", "visitor", "editor", "builder", "coowner", "owner"].indexOf(access.role), owner: access.island.owner, ownerName: access.owner_name, moderator: !!access.moderator }; const back = at ?? this.recall(id), l = this.world.land; this.yaw = back?.yaw ?? l.spawnYaw; this.pitch = 0; const pos: Vec3 = back ? [...back.pos] : [l.spawn[0] + (Math.random() - 0.5) * 4, 0, l.spawn[1] + (Math.random() - 0.5) * 3]; pos[1] = Math.max(pos[1], heightAt(l, pos[0], pos[2])) + 0.3; this.body = newBody(pos); this.sitting = null;
      batch(() => { S.here.value = h; S.mode.value = "walk"; S.region.value = null; S.target.value = null; S.host.value = 0; S.peers.value = new Map(); S.save.value = "saved"; S.saveError.value = null; scriptLogs.value = []; scriptStates.value = new Map(); }); this.history.clear(); if (this.editor) this.editor.active = false;
      const me = S.user.value; if (me && S.profile.value) { this.saver = new Saver({ island: id, user: me.id, history: !main, storage: localStorage, api: { saveObjects: (i, s, r) => rpc("gn_save_objects", { p_island: i, p_set: s, p_remove: r }), saveText: (i, o, d, st) => rpc("gn_save_text", { p_island: i, p_object: o, p_doc: d, p_state: st }), saveLand: (i, land) => rpc("gn_save_land", { p_island: i, p_land: land }), snapshot: async (i) => { if (h.rank >= 3) await rpc("gn_take_snapshot", { p_island: i, p_label: null }); } }, onState: (s, e) => { S.save.value = s; S.saveError.value = e?.message ?? null; if (e && (e as ApiError).hint !== "offline") S.toast(e.message, "bad", { label: "Discard my change", run: () => { this.saver?.discard(); void this.enter(id, { pos: [...this.body.pos], yaw: this.yaw }); } }); } }); this.offerRecovery(); }
      if (main) this.scatterSpecimens(); if (main) this.beginScripts(); if (S.ready.value) this.play.join(id); S.loading.value = null; if (!main && me && h.owner !== me.id) this.task("visit", 1); return true;
    } catch (e) { if (epoch === this.epoch) { S.loading.value = null; S.say(e); } return false; }
  }
  private leave(): void { this.play.leave(); this.voice.reset(); this.saver?.close(); this.saver = null; this.scripts?.stop(); this.scripts = null; this.live.clear(); this.spawned.clear(); this.offline.clear(); for (const a of this.avatars.values()) a.dispose(); this.avatars.clear(); for (const b of this.selectBoxes.values()) b.removeFromParent(); this.selectBoxes.clear(); for (const s of this.specimens) s.mesh.removeFromParent(); this.specimens = []; this.touched = false; this.lost = 0; }
  private offerRecovery(): void { const j = this.saver?.left(); if (!j || !this.saver) return; const saver = this.saver, n = Object.keys(j.set).length + j.del.length + Object.keys(j.texts).length + (j.land ? 1 : 0); S.toast(`${n} unsaved ${n === 1 ? "change was" : "changes were"} kept from last time.`, "info", { label: "Restore", run: () => { for (const o of Object.values(j.set)) this.world.set(o); for (const d of j.del) this.world.remove(d); for (const [id, t] of Object.entries(j.texts)) this.world.setText(id, t.doc); saver.recover(j); void saver.flush().then(() => j.land && this.enter(S.here.value!.id)); } }, 30000); }
  private remember(id: string): void { try { localStorage.setItem(`gn:at:${id}`, JSON.stringify({ pos: this.body.pos.map((v) => Math.round(v * 100) / 100), yaw: this.yaw })); } catch { /* full */ } }
  private recall(id: string): { pos: Vec3; yaw: number } | null { try { return JSON.parse(localStorage.getItem(`gn:at:${id}`) ?? "null") as never; } catch { return null; } }
  private async thumb(id: string): Promise<void> { this.touched = false; if (server.local || (S.here.value?.rank ?? 0) < 3 || S.here.value?.main) return; const blob = await this.capture(480, 270, "image/webp", 0.8); const { error } = await db.storage.from("gn-thumbs").upload(`${id}/view.webp`, blob, { upsert: true, contentType: "image/webp" }); if (!error) await rpc("gn_touch_thumb", { p_island: id }); }
  /** A picture of what the camera sees, without the interface. */
  capture(w: number, h: number, type = "image/png", quality = 0.92): Promise<Blob> { const size = this.renderer.getSize(new THREE.Vector2()), ratio = this.renderer.getPixelRatio(), cam = this.world.camera, was = cam.aspect; this.renderer.setPixelRatio(1); this.renderer.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); this.renderer.render(this.world.scene, cam); return new Promise((ok, no) => { this.canvas.toBlob((b) => (b ? ok(b) : no(new Error("The picture could not be made."))), type, quality); this.renderer.setPixelRatio(ratio); this.renderer.setSize(size.x, size.y, false); cam.aspect = was; cam.updateProjectionMatrix(); }); }

  // ---- Changing the island. Every change goes through here: picture, scripts, other people, database.
  mayChange(id: string): boolean { const h = S.here.value, o = this.world.data(id); if (!h || !o || o.fixed || !S.canBuild.value || this.spawned.has(id)) return false; return !h.main || o.by === S.user.value?.id || h.moderator; }
  mayPlace(pos: Vec3): boolean { const h = S.here.value; return !!h && S.canBuild.value && (!h.main || inPublicPlot(pos[0], pos[2])); }
  mayWrite(id: string): boolean { const h = S.here.value, o = this.world.data(id); if (!h || !o || !S.profile.value) return false; if (h.main) return isCommunityBoard(id) || (!o.fixed && (o.by === S.user.value?.id || h.moderator)); return h.rank >= 2 && !o.fixed; }
  commit(label: string, set: ObjectData[], del: string[] = []): boolean {
    const bad = set.find((o) => !this.mayPlace(o.pos)) ?? del.find((id) => !this.mayChange(id)) ?? set.find((o) => this.world.data(o.id) && !this.mayChange(o.id)); if (bad) { S.toast(S.here.value?.main ? "On the main island you can build on the three plots, and change only what you placed." : "You need to be a builder here.", "bad"); return false; }
    this.history.commit(label, set.map((o) => { const c = cleanObject({ ...o, by: this.world.data(o.id)?.by ?? S.user.value?.id ?? null }); if (!c) throw new Error("That object is too complex to save."); return c; }), del); return true;
  }
  private apply(set: ObjectData[], del: string[]): void {
    for (const o of set) { const fresh = !this.world.data(o.id), doc = this.world.texts.get(o.id); this.world.set(o); if (fresh && doc && !this.offline.has(o.id)) this.saver?.text(o.id, doc, null); } for (const id of del) this.world.remove(id); for (let i = 0; i < Math.max(set.length, del.length); i += 250) if (!this.play.send({ t: "edit", set: set.slice(i, i + 250), del: del.slice(i, i + 250) })) for (const o of [...set.slice(i, i + 250), ...del.slice(i, i + 250)]) this.offline.set(typeof o === "string" ? o : o.id, typeof o === "string" ? null : o);
    this.saver?.objects(set, del); this.scripts?.send({ t: "set", objects: set }); if (del.length) this.scripts?.send({ t: "del", ids: del }); this.touched = true; this.editor?.changed([...set.map((o) => o.id), ...del]);
  }
  /** Store what somebody wrote. The state is what lets two people's typing be merged later. */
  write(id: string, doc: unknown, state: string | null, tell = true): void { this.world.setText(id, doc); this.saver?.text(id, doc, state); if (tell) this.play.send({ t: "text", id, doc }); this.touched = true; if (!isEmptyDoc(doc)) this.task("write", 1); }
  readLand(x0: number, z0: number, w: number, h: number): LandPatch { const l = this.world.land, p: LandPatch = { x0, z0, w, h: [], g: [], c: [] }; for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const k = (z0 + j) * l.n + x0 + i; p.h.push(Math.round(l.height[k]! * 100) / 100); p.g.push(l.ground[k]!); p.c.push(l.cleared[k]!); } return p; }
  applyLand(p: LandPatch, mine: boolean): void { const l = this.world.land, rows = p.h.length / p.w; for (let j = 0; j < rows; j++) for (let i = 0; i < p.w; i++) { const k = (p.z0 + j) * l.n + p.x0 + i, q = j * p.w + i; l.height[k] = p.h[q]!; l.ground[k] = p.g[q]!; l.cleared[k] = p.c[q]!; } this.world.reshape([p.x0, p.z0, p.x0 + p.w - 1, p.z0 + rows - 1]); if (mine) { this.play.send({ t: "land", patch: p }); this.landChanged(); } }
  landChanged(): void { this.saver?.shape(() => encodeEdits(this.world.land)); this.touched = true; }

  // ---- The connection
  private receive(m: ServerMessage): void {
    const now = performance.now(), peers = S.peers.value, change = (f: (p: typeof peers) => void) => { const p = new Map(S.peers.value); f(p); S.peers.value = p; };
    switch (m.t) {
      case "welcome": {
        if (this.lost && Date.now() - this.lost > 150_000) { this.lost = 0; void this.enter(S.here.value!.id, { pos: [...this.body.pos], yaw: this.yaw }); return; } this.lost = 0; for (const a of this.avatars.values()) a.dispose(); this.avatars.clear(); this.voice.reset(); change((p) => { p.clear(); for (const x of m.peers) p.set(x.id, x); }); for (const x of m.peers) this.addAvatar(x.id);
        const mine = (id: string) => this.offline.has(id); for (const o of m.changed.set) if (!mine(o.id)) { this.world.set(o); } for (const id of m.changed.del) if (!mine(id)) this.world.remove(id); for (const [id, d] of m.changed.texts) this.world.setText(id, d); for (const p of m.changed.land) this.applyLand(p, false);
        if (this.offline.size) { const set = [...this.offline.values()].filter((o): o is ObjectData => !!o), del = [...this.offline].filter(([, o]) => !o).map(([id]) => id); this.offline.clear(); this.play.send({ t: "edit", set, del }); } for (const id of m.voice) this.voice.present(id, true); S.here.value = { ...S.here.value!, rank: m.rank }; this.setHost(m.host); this.onText?.(m); return;
      }
      case "peer": change((p) => p.set(m.peer.id, m.peer)); this.addAvatar(m.peer.id); if (!m.peer.sim) this.note(`${m.peer.name} arrived`); this.shareScripts(); return;
      case "left": { const p = peers.get(m.id); this.avatars.get(m.id)?.dispose(); this.avatars.delete(m.id); this.selectBoxes.get(m.id)?.removeFromParent(); this.selectBoxes.delete(m.id); this.voice.present(m.id, false); change((q) => q.delete(m.id)); if (p && !p.sim) this.note(`${p.name} left`); return; }
      case "moves": for (const [id, ...p] of m.list) { this.avatars.get(id)?.place(p as Pose, now); const q = peers.get(id); if (q) q.pose = p as Pose; } return;
      case "emote": { const a = this.avatars.get(m.id); if (a) a.figure.emote = { name: m.name, t: 0 }; return; }
      case "look": { const q = peers.get(m.id); if (q) q.look = m.look; this.avatars.get(m.id)?.figure.dress(m.look); return; }
      case "chat": if (m.user && this.muted.has(m.user)) return; S.chat.value = [...S.chat.value.slice(-79), { id: m.id, name: m.name, text: m.text, user: m.user, kind: m.near ? "near" : "chat", at: Date.now() }]; this.avatars.get(m.id)?.say(m.text, now); if (!S.chatOpen.value && m.id !== this.play.id) audio.sound("note"); return;
      case "edit": for (const o of m.set) this.world.set(o); for (const id of m.del) this.world.remove(id); this.scripts?.send({ t: "set", objects: m.set }); if (m.del.length) this.scripts?.send({ t: "del", ids: m.del }); this.editor?.changed([...m.set.map((o) => o.id), ...m.del]); return;
      case "drag": for (const d of m.list) this.world.drag(d.id, d); return;
      case "land": this.applyLand(m.patch, false); return; case "text": this.world.setText(m.id, m.doc); return;
      case "select": this.showSelection(m.id, m.ids); return;
      case "host": this.setHost(m.id); return;
      case "use": if (this.scripts) this.scripts.send({ t: "event", id: m.id, name: "on_interact", player: String(m.by) }); return;
      case "restart": this.scripts?.send({ t: "restart", id: m.id }); return; case "script": this.effects(m.m); return;
      case "rank": change((p) => { const q = p.get(m.id); if (q) p.set(m.id, { ...q, rank: m.rank }); }); if (m.id === this.play.id) { S.here.value = { ...S.here.value!, rank: m.rank }; S.toast(m.rank ? `You are now ${["", "a visitor", "an editor", "a builder", "a co-owner", "the owner"][m.rank]} here.` : "You no longer have access to this island."); if (!m.rank) void this.enter(MAIN_ISLAND); else if (m.rank < 3 && S.mode.value === "edit") this.input.run("edit"); } return;
      case "reload": S.toast(m.reason || "The island was restored to an earlier version."); this.saver?.discard(); void this.enter(S.here.value!.id, { pos: [...this.body.pos], yaw: this.yaw }); return;
      case "voice": this.voice.present(m.id, m.on); return; case "signal": void this.voice.signal(m.from, m.data); return; case "refused": S.toast(m.reason, "bad"); return;
      case "bye": if (m.reason === "elsewhere") S.toast("This island is open in another window. That one is live now.", "info", { label: "Use this one", run: () => this.play.join(S.here.value!.id) }); else if (m.reason === "full") S.toast("This island is full. You can look around, but others will not see you."); else if (m.reason === "version") S.toast("There is a new version.", "info", { label: "Reload", run: () => location.reload() }); return;
      default: this.onText?.(m);
    }
  }
  private note(text: string): void { S.chat.value = [...S.chat.value.slice(-79), { id: 0, name: "", text, user: null, kind: "note", at: Date.now() }]; }
  private addAvatar(id: number): void { const p = S.peers.value.get(id); if (!p || id === this.play.id) return; this.avatars.get(id)?.dispose(); const a = new Avatar(id, p.name, p.look, p.pose, p.sim); this.avatars.set(id, a); this.world.extras.add(a.figure.root); }
  private showSelection(id: number, ids: string[]): void { this.selectBoxes.get(id)?.removeFromParent(); this.selectBoxes.delete(id); if (!ids.length) return; const g = new THREE.Group(), hue = new THREE.Color().setHSL((id * 0.37) % 1, 0.55, 0.5); for (const o of ids.slice(0, 40)) { const at = this.world.now(o); if (!at) continue; const b = this.world.solids.bounds(o); if (b) g.add(new THREE.Box3Helper(new THREE.Box3(new THREE.Vector3(...b[0]), new THREE.Vector3(...b[1])), hue)); } this.world.extras.add(g); this.selectBoxes.set(id, g); }

  // ---- Scripts
  private setHost(id: number): void { S.host.value = id; if (S.here.value?.main) return; const mine = id === this.play.id && S.here.value!.rank >= 1; if (mine && !this.scripts) this.beginScripts(); else if (!mine && this.scripts) { this.scripts.stop(); this.scripts = null; } }
  private beginScripts(): void { const main = !!S.here.value?.main; for (const id of this.spawned.keys()) this.world.remove(id); this.spawned.clear(); this.scripts = new ScriptHost(main, (m) => { this.effects(m); if (!main) for (let i = 0; i < m.length; i += 300) this.play.send({ t: "script", m: m.slice(i, i + 300) }); }, () => { S.toast("The scripts on this island stopped answering, so they were switched off.", "bad", { label: "Start again", run: () => this.beginScripts() }); }); this.scripts.start([...this.world.objects.values()].map((s) => s.data).filter((o) => !main || !o.fixed)); }
  restartScripts(): void { this.scripts?.stop(); this.scripts = null; for (const id of this.live.keys()) { const o = this.world.data(id); if (o) this.world.set(o); } this.live.clear(); if (S.here.value?.main || S.host.value === this.play.id) this.beginScripts(); }
  private shareScripts(): void { if (!this.scripts || S.here.value?.main) return; const m: RuntimeMessage[] = [...this.spawned.values()].map((object) => ({ t: "spawn", object }) as const); if (this.live.size) m.push({ t: "patch", list: [...this.live] }); if (m.length) this.play.send({ t: "script", m: m.slice(0, 300) }); }
  private effects(list: RuntimeMessage[]): void {
    const mine = String(this.play.id); for (const m of list) switch (m.t) {
      case "patch": for (const [id, p] of m.list) { if (S.mode.value === "edit" && this.editing.has(id)) continue; this.live.set(id, { ...this.live.get(id), ...p }); this.world.patch(id, p); } break; case "spawn": this.spawned.set(m.object.id, m.object); this.world.set(m.object); break; case "gone": for (const id of m.ids) { if (this.spawned.delete(id)) this.world.remove(id); else this.world.patch(id, { hidden: true, solid: false }); } break;
      case "sound": { const at = this.world.now(m.id); if (at) audio.sound(m.name, this.hear(at.pos)); break; } case "anim": this.world.play(m.id, m.name); break; case "say": if (m.player === mine || (S.here.value?.main && m.player === "me")) S.toast(m.text, "info"); break; case "teleport": if (m.player === mine || m.player === "me") { this.body.pos = [...m.pos]; this.body.vel = [0, 0, 0]; this.sitting = null; } break;
      case "log": scriptLogs.value = [...scriptLogs.value.slice(-299), { id: m.id, level: m.level, text: m.text, line: m.line, at: Date.now() }]; break; case "state": { const s = new Map(scriptStates.value); s.set(m.id, m); scriptStates.value = s; break; }
    }
  }
  /** Objects somebody is holding in the editor; scripts leave those alone. */
  editing = new Set<string>();
  hear(pos: Vec3): { pan: number; gain: number } { const c = this.world.camera, d = new THREE.Vector3(...pos).sub(c.position), l = d.length(); d.applyQuaternion(c.quaternion.clone().invert()); return { pan: l > 1 ? (d.x / l) * 0.8 : 0, gain: Math.max(0, 1 - l / 40) ** 2 }; }

  // ---- Playing
  private controls(): void {
    const c = this.canvas; c.addEventListener("click", () => { audio.wake(); if (S.mode.value === "walk" && !S.touch.value && !S.panel.value) this.lock(); }); let fresh = 0; document.addEventListener("pointerlockchange", () => { S.locked.value = document.pointerLockElement === c; fresh = performance.now(); });
    document.addEventListener("mousemove", (e) => { /* Browsers report the jump to the lock position as one huge movement. */ if (S.locked.value && performance.now() - fresh > 120 && Math.abs(e.movementX) < 400 && Math.abs(e.movementY) < 300) { this.input.look.x += e.movementX; this.input.look.y += e.movementY; } }); c.addEventListener("mousedown", (e) => { if (S.locked.value && e.button === 0 && !this.editor?.pointer) this.input.run("interact"); }); this.input.blocked = () => S.panel.value !== null || S.chatOpen.value;
    this.input.on("interact", () => this.interact()); this.input.on("view", () => { this.third = !this.third; S.toast(this.third ? "Third person. Press V to go back." : "First person."); }); this.input.on("chat", () => { if (!S.canTalk()) return; this.unlock(); S.chatOpen.value = true; });
    for (const [a, p] of [["map", "map"], ["journal", "journal"], ["people", "people"], ["clubs", "clubs"], ["tab", "create"], ["emote", "emote"], ["photo", "photo"], ["help", "help"]] as const) this.input.on(a, () => this.show(S.panel.value === p ? null : p)); this.input.on("menu", () => { if (S.chatOpen.value) S.chatOpen.value = false; else this.show(S.panel.value ? null : "menu"); }); this.input.on("voice", () => void this.toggleVoice());
  }
  lock(): void { void this.canvas.requestPointerLock?.()?.catch?.(() => {}); } unlock(): void { if (document.pointerLockElement) document.exitPointerLock(); }
  show(p: S.Panel, about: string | null = null): void { S.target.value = about ?? S.target.value; if (p) this.unlock(); S.panel.value = p; }
  close(): void { S.panel.value = null; if (S.mode.value === "walk" && !S.touch.value) this.lock(); }
  stopVoice(): void { if (!voiceOn.value) return; this.voice.stop(); this.play.send({ t: "voice", on: false }); }
  async toggleVoice(): Promise<void> { if (!S.profile.value) return S.toast("Sign in to talk to people."); if (voiceOn.value) { this.voice.stop(); this.play.send({ t: "voice", on: false }); S.toast("Voice is off."); } else try { leaveVoice(); await this.voice.start(); this.play.send({ t: "voice", on: true }); S.toast("Voice is on. People nearby can hear you."); } catch { S.toast("The microphone could not be used. Allow it in your browser and try again.", "bad"); } }
  emote(name: Emote): void { this.play.send({ t: "emote", name }); if (this.me) this.me.figure.emote = { name, t: 0 }; S.toast(`You ${name === "point" ? "point ahead" : name}.`); }
  talk(text: string, near: boolean): void { if (!this.play.send({ t: "chat", text, near })) S.toast("You are not connected, so nobody would hear that.", "bad"); }
  /** What would happen if the interact key were pressed now. */
  verb(id: string): { text: string; run(): void } | null {
    const o = this.world.data(id); if (!o) return null; const live = this.live.get(id), name = o.props.name, script = o.props.script; if (script && !script.off && (live?.prompt || /def\s+on_interact/.test(script.src))) return { text: live?.prompt || kindOf(o.kind).verb || "Use", run: () => this.use(id) };
    if (isText(o.kind)) { const w = this.mayWrite(id), any = !isEmptyDoc(this.world.docOf({ data: o })); if (w) return { text: any ? "Read and write" : "Write", run: () => this.show("text", id) }; if (any) return { text: "Read", run: () => this.show("text", id) }; if (isCommunityBoard(id)) return { text: "Sign in to write here", run: () => this.show("account") }; return null; }
    if (o.kind === "portal") return { text: o.props.to ? `Travel to ${name ?? "the island"}` : "Choose where to travel", run: () => (o.props.to ? void this.enter(o.props.to) : this.show("explore")) }; if (["bench", "chair", "sofa", "log", "picnic"].includes(o.kind)) return { text: "Sit", run: () => { const at = this.world.now(id)!; this.sitting = [at.pos[0], at.pos[1], at.pos[2]]; this.yaw = at.rot[1] + (o.kind === "log" ? 0 : Math.PI); } }; return null;
  }
  use(id: string): void { audio.sound("click"); if (this.scripts) this.scripts.send({ t: "event", id, name: "on_interact", player: String(this.play.id) }); else if (!this.play.send({ t: "use", id })) S.toast("Not connected, so nothing happens yet.", "bad"); }
  interact(): void { if (this.sitting) { this.sitting = null; return; } if (this.aim) this.verb(this.aim.id)?.run(); }

  pose(): Pose { const b = this.body, v = Math.hypot(b.vel[0], b.vel[2]), act = S.mode.value === "edit" ? 6 : b.swimming ? 4 : !b.ground && b.air > 0.15 ? 3 : b.crouching ? 5 : v > 5.4 ? 2 : v > 0.4 ? 1 : 0; const c = this.world.camera.position; return act === 6 ? [c.x, c.y - 1, c.z, this.yaw, this.pitch, 6] : [b.pos[0], b.pos[1], b.pos[2], this.yaw, this.pitch, act]; }
  forward(): THREE.Vector3 { return new THREE.Vector3(0, 0, -1).applyQuaternion(this.world.camera.quaternion); }
  /** The point the crosshair rests on, for placing things. */
  crosshair(max = 40): { pos: Vec3; id: string | null; n: Vec3 } | null { const c = this.world.camera.position, d = this.forward(); return this.cast([c.x, c.y, c.z], [d.x, d.y, d.z], max); }
  cast(o: Vec3, d: Vec3, max: number, accept?: (id: string) => boolean): { pos: Vec3; id: string | null; n: Vec3 } | null {
    const hit = this.world.solids.ray(o, d, max, accept), end = hit?.t ?? max; let a = 0; const under = (t: number) => o[1] + d[1] * t < heightAt(this.world.land, o[0] + d[0] * t, o[2] + d[2] * t); if (!under(0)) for (let t = 0.25; t <= end; t += Math.max(0.2, t * 0.03)) { if (under(t)) { let lo = a, hi = t; for (let i = 0; i < 12; i++) { const mid = (lo + hi) / 2; if (under(mid)) hi = mid; else lo = mid; } return { pos: [o[0] + d[0] * hi, o[1] + d[1] * hi, o[2] + d[2] * hi], id: null, n: [0, 1, 0] }; } a = t; }
    return hit ? { pos: [o[0] + d[0] * hit.t, o[1] + d[1] * hit.t, o[2] + d[2] * hit.t], id: hit.id, n: hit.n } : null;
  }
  private frame(time: number): void {
    const t0 = performance.now(), raw = (time - this.last) / 1000, dt = Math.min(0.1, Math.max(0.001, raw)); this.last = time; if (!this.world.land) return; const now = Date.now() + this.play.clock; this.ticks += dt; this.hour = this.forced.hour ?? hourAt(now); this.weather = this.forced.weather ?? weatherAt(now, this.world.seed, this.world.biome); const light = S.mode.value === "edit" && !!this.editor?.daylight, hour = light ? 11 : this.hour, sky = light ? "clear" : this.weather; this.input.poll(dt);
    if (S.mode.value === "edit" && this.editor?.active) this.editor.update(dt); else { this.walk(dt); this.editor?.walkGhost(); } this.input.look.x = this.input.look.y = 0;
    for (const a of this.avatars.values()) { a.update(dt, performance.now(), this.world.camera.position); const p = S.peers.value.get(a.id); this.voice.hear(a.id, this.world.camera.position.distanceTo(a.pos), !!p?.user && this.muted.has(p.user)); }
    if ((this.sent += dt) > 1 / 15) { this.sent = 0; this.play.move(this.pose()); if (this.scripts) this.scripts.tick(Math.max(dt, 1 / 15), this.hour, this.playerStates()); } this.sense(dt); this.renderer.info.reset(); this.world.update(dt, this.ticks, hour, sky, S.mode.value === "walk" ? new THREE.Vector3(...this.body.pos) : undefined); /* The clubs screen covers everything. */ if (S.panel.value !== "clubs") this.renderer.render(this.world.scene, this.world.camera);
    const a = this.acc; a.fps++; a.ms += performance.now() - t0; if ((a.t += raw) > 0.5) { const i = this.renderer.info.render; stats.value = { fps: Math.round(a.fps / a.t), ms: Math.round((a.ms / a.fps) * 10) / 10, drawn: this.world.stats.drawn, calls: i.calls, triangles: i.triangles, objects: this.world.stats.objects }; a.fps = a.ms = a.t = 0; }
  }
  private playerStates() { const me = { id: String(this.play.id), name: S.profile.value?.name ?? guestName(), pos: [...this.body.pos] as Vec3 }; return [me, ...(S.here.value?.main ? [] : [...S.peers.value.values()].filter((p) => p.id !== this.play.id).map((p) => ({ id: String(p.id), name: p.name, pos: p.pose.slice(0, 3) as Vec3 })))]; }
  private walk(dt: number): void {
    const s = S.settings.value, i = this.input, turn = 0.0021 * s.sensitivity; if (S.locked.value || S.pad.value || S.touch.value) { this.yaw -= i.look.x * turn; this.pitch = Math.max(-1.5, Math.min(1.5, this.pitch - i.look.y * turn * (s.invert ? -1 : 1))); if (Math.abs(i.look.x) > 3) this.world.hurry(); }
    const w = i.walk(), b = this.body, sin = Math.sin(this.yaw), cos = Math.cos(this.yaw), x0 = b.pos[0], z0 = b.pos[2]; if (this.sitting) { b.pos = [...this.sitting]; b.vel = [0, 0, 0]; if (w.x || w.y || i.holds("jump")) { b.pos[1] += 0.5; b.pos[0] += Math.sin(this.yaw) * -0.7; b.pos[2] += Math.cos(this.yaw) * -0.7; this.sitting = null; } } else { const air = b.ground; step(b, { x: w.x * cos - w.y * sin, z: -w.x * sin - w.y * cos, run: i.holds("run"), jump: i.holds("jump"), crouch: i.holds("crouch") }, dt, this.world.land, this.world.solids); if (air && !b.ground && b.vel[1] > 3) audio.sound("jump"); if (b.swimming !== this.inside.water) { this.inside.water = b.swimming; if (b.swimming) audio.sound("splash"); } }
    const moved = Math.hypot(b.pos[0] - x0, b.pos[2] - z0); if (moved > 0.001 && moved < 2) { if (b.swimming) this.task("swim", moved); else if (b.ground) { this.task("walk", moved); this.bob += moved; if ((this.walked += moved) > (b.crouching ? 1.4 : i.holds("run") ? 2.3 : 1.75)) { this.walked = 0; const g = this.world.land.ground[cellAt(this.world.land, b.pos[0], b.pos[2])] || (b.pos[1] < 1.8 ? GROUND.sand : 0); audio.sound(b.on ? "wood" : g === GROUND.sand || g === GROUND.snow ? "sand" : "step", { gain: b.crouching ? 0.3 : 0.8 }); } } }
    const want = this.sitting ? 1.15 : b.crouching ? EYE_LOW : b.swimming ? 1.45 : EYE; this.eye += (want - this.eye) * Math.min(1, dt * 10); const cam = this.world.camera, sway = s.bob && s.motion && b.ground ? Math.sin(this.bob * 3.4) * 0.022 : 0; cam.position.set(b.pos[0], b.pos[1] + this.eye + sway, b.pos[2]); cam.rotation.set(this.pitch, this.yaw, 0, "YXZ");
    if (this.third) { const d = this.forward().negate(), hit = this.cast([cam.position.x, cam.position.y, cam.position.z], [d.x, d.y, d.z], 4.4); cam.position.addScaledVector(d, Math.max(0.4, (hit ? Math.hypot(hit.pos[0] - cam.position.x, hit.pos[1] - cam.position.y, hit.pos[2] - cam.position.z) : 4.4) - 0.25)); if (!this.me) { this.me = new Avatar(0, "", S.profile.value?.look ?? {}, this.pose()); this.world.extras.add(this.me.figure.root); this.me.figure.root.children.at(-1)!.visible = false; } this.me.place(this.pose(), performance.now() + 130); this.me.update(dt, performance.now() + 130, cam.position); } else if (this.me) { this.me.dispose(); this.me = null; }
    const eye: Vec3 = [b.pos[0], b.pos[1] + this.eye, b.pos[2]], f = this.forward(), hit = this.cast(eye, [f.x, f.y, f.z], REACH + 1); this.aim = hit?.id ? { id: hit.id, t: 0 } : null; const v = this.aim ? this.verb(this.aim.id) : null, text = this.sitting ? "Stand up" : (v?.text ?? null); if (S.prompt.value !== text) S.prompt.value = text;
  }
  private sense(dt: number): void {
    const b = this.body, night = this.world.sky.day < 0.3, l = this.world.land, near = Math.max(0, 1 - Math.max(0, heightAt(l, b.pos[0], b.pos[2])) / 7); audio.bed("sea", near * 0.5); audio.bed("wind", 0.1 + Math.min(0.35, b.pos[1] / 110) + (this.weather === "rain" || this.weather === "snow" ? 0.15 : 0)); audio.bed("rain", this.weather === "rain" ? 0.35 : 0); audio.bed("water", S.here.value?.main ? Math.max(0, 1 - Math.hypot(b.pos[0] + 57, b.pos[2] + 78) / 45) * 0.7 : Math.max(0, waterAt(l, b.pos[0], b.pos[2]) > 0.2 ? 0.2 : 0));
    if ((this.bird -= dt) < 0) { this.bird = 5 + Math.random() * 12; if (this.weather === "clear" || this.weather === "cloudy") audio.creature(night); }
    if (b.on && this.world.data(b.on)?.props.script && this.scripts) { const t = this.touching.get(b.on) ?? 0; if (performance.now() - t > 900) this.scripts.send({ t: "event", id: b.on, name: "on_player_touch", player: String(this.play.id) }); this.touching.set(b.on, performance.now()); }
    if (!S.here.value?.main) return; const at = LANDMARKS.find((r) => Math.hypot(b.pos[0] - r.x, b.pos[2] - r.z) < r.r && (r.name !== "Tarn Falls" || b.pos[1] < 20)); if ((at?.name ?? null) !== S.region.value) { S.region.value = at?.name ?? null; if (at && !progress.value.found.includes(at.id)) { this.setProgress({ ...progress.value, found: [...progress.value.found, at.id] }); audio.sound("good"); } } if (b.pos[1] > 56) this.task("summit", 1);
    for (let k = this.specimens.length - 1; k >= 0; k--) { const s = this.specimens[k]!; s.mesh.rotation.y += dt * 0.8; if (Math.hypot(s.x - b.pos[0], s.y - b.pos[1], s.z - b.pos[2]) < 1.5) { const n = s.mesh.userData.n as number; s.mesh.removeFromParent(); this.specimens.splice(k, 1); this.setProgress({ ...progress.value, specimens: [...progress.value.specimens, n] }); audio.sound("chime"); S.toast(`${SPECIMENS[n]}, pressed into your journal.`, "good"); this.task("specimen", 1); } }
  }
  private scatterSpecimens(): void { specimenSpots(this.world.land).forEach((p, n) => { if (progress.value.specimens.includes(n)) return; const g = new THREE.Group(), paper = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.56, 0.02), new THREE.MeshStandardMaterial({ color: "#f6efdc", emissive: "#6b5f3c", emissiveIntensity: 0.35 })), stem = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.36, 5), new THREE.MeshStandardMaterial({ color: "#5f8f4d" })); stem.position.set(0, 0, 0); stem.scale.z = 0.35; g.add(paper, stem); g.position.set(p.x, p.y + 0.95, p.z); g.userData.n = n; this.world.extras.add(g); this.specimens.push({ ...p, mesh: g }); }); }
  task(id: TaskId, by: number): void { const r = advance(progress.value, id, by, Date.now()); if (r.finished) { S.toast(`Done for today: ${r.finished}`, "good"); audio.sound("good"); } if (r.p !== progress.value) this.setProgress(r.p, !!r.finished); }
  setProgress(p: Progress, now = true): void { progress.value = p; try { localStorage.setItem("gn:journal", JSON.stringify(p)); } catch { /* full */ } if (S.profile.value && now) { if (this.savePrefs) clearTimeout(this.savePrefs); this.savePrefs = setTimeout(() => void rpc("gn_save_preferences", { p_data: { journal: progress.value } }).catch(() => {}), 3000); } }
}
export function guestName(): string { let n = sessionStorage.getItem("gn:guest"); if (!n) sessionStorage.setItem("gn:guest", (n = `Guest ${100 + Math.floor(Math.random() * 900)}`)); return n; }
