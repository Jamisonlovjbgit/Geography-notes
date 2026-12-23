/**
 * One island on screen. It is told what exists and draws it; it knows nothing about saving,
 * permissions or the network, which keeps it usable in tests and in the preview of a new island.
 */
import * as THREE from "three";
import { BIOME_STYLE, type Biome, type IslandConfig } from "../../../shared/world/config.ts";
import { applyEdits, GROUND, heightAt, slopeAt, type Land, type LandEdits } from "../../../shared/world/land.ts";
import { generateLand, landmarks, scatter } from "../../../shared/world/generate.ts";
import { FALLS, generateMain, mainBlocked, mainObjects } from "../../../shared/world/main.ts";
import { kindOf } from "../../../shared/world/catalog.ts";
import type { ObjectData, Vec3 } from "../../../shared/world/objects.ts";
import { hash2 } from "../../../shared/world/noise.ts";
import { kindBounds, SolidWorld } from "../../../shared/world/solid.ts";
import type { Patch } from "../../../shared/script/runtime.ts";
import { buildParts, finishMaterial, kindGeometry, meshGeometry, PLANTS, Pool, shared, tuftGeometry, type Instance } from "./shapes.ts";
import { Ground, Water, falls } from "./ground.ts";
import { Sky, type Weather } from "./sky.ts";
import { drawDoc, isEmptyDoc, plainDoc } from "../text/draw.ts";

export interface Quality { shadow: number; far: number; reach: number; ratio: number; lights: number; plants: number }
export const QUALITY: Record<"low" | "medium" | "high", Quality> = { low: { shadow: 0, far: 260, reach: 34, ratio: 0.8, lights: 2, plants: 0.5 }, medium: { shadow: 1024, far: 480, reach: 60, ratio: 1, lights: 5, plants: 0.8 }, high: { shadow: 2048, far: 900, reach: 110, ratio: 2, lights: 8, plants: 1 } };
interface Shown { data: ObjectData; live: Patch; inst: Instance | null; pool: Pool | null; panel: Panel | null; anim: { name: string; t: number } | null }
interface Panel { mesh: THREE.Mesh; canvas: HTMLCanvasElement | null; doc: unknown; dirty: boolean; used: number }

export class World {
  scene = new THREE.Scene(); camera = new THREE.PerspectiveCamera(72, 1, 0.08, 2600); land!: Land; solids = new SolidWorld(); sky: Sky; objects = new Map<string, Shown>(); texts = new Map<string, unknown>(); biome: Biome = "meadow"; seed = 1; config: IslandConfig | null = null; quality: Quality; stats = { drawn: 0, objects: 0 };
  /** Things that belong to the editor or the player and survive a change of island. */
  extras = new THREE.Group(); private pools = new Map<string, Pool>(); private plants: Pool[] = []; private stage = new THREE.Group(); private ground: Ground | null = null; private water: Water | null = null; private fall: THREE.Mesh | null = null; private lights: THREE.PointLight[] = []; private repack = 0; private turf: Pool | null = null; private turfAt = new THREE.Vector2(1e9, 0); private view = new THREE.Frustum(); private replant = 0;
  constructor(quality: Quality) { this.quality = quality; this.sky = new Sky(quality.shadow); this.sky.far = quality.far; this.scene.fog = this.sky.fog; this.scene.add(this.sky.group, this.stage, this.extras, this.camera); this.setLights(quality.lights); }
  private setLights(n: number): void { for (const l of this.lights) this.scene.remove(l); this.lights = Array.from({ length: n }, () => { const l = new THREE.PointLight("#ffd9a0", 0, 12, 1.6); this.scene.add(l); return l; }); }
  setQuality(q: Quality): void { this.quality = q; this.sky.far = q.far; this.sky.sun.castShadow = q.shadow > 0; if (q.shadow) { this.sky.sun.shadow.mapSize.set(q.shadow, q.shadow); this.sky.sun.shadow.map?.dispose(); this.sky.sun.shadow.map = null; } this.setLights(q.lights); this.repack = 0; if (this.ground) this.grow(); }

  load(config: IslandConfig | null, edits: LandEdits | null, objects: ObjectData[], texts: Map<string, unknown>): void {
    this.unload(); this.config = config; this.biome = config?.biome ?? "meadow"; this.seed = config?.seed ?? 77; this.land = config ? generateLand(config) : generateMain(); const fixed = config ? landmarks(this.land, config) : mainObjects(this.land); if (config && edits) applyEdits(this.land, edits);
    this.ground = new Ground(this.land, BIOME_STYLE[this.biome]); this.water = new Water(this.land, this.ground.heights); this.stage.add(this.ground.group, this.water.group); if (!config) this.stage.add((this.fall = falls(FALLS.from, FALLS.to, FALLS.width))); this.texts = texts; for (const o of [...fixed, ...objects]) this.set(o); this.grow();
  }
  unload(): void { for (const id of [...this.objects.keys()]) this.remove(id); for (const p of [...this.pools.values(), ...this.plants]) p.dispose(); this.turf?.dispose(); this.turf = null; this.pools.clear(); this.plants = []; this.ground?.dispose(); this.water?.dispose(); if (this.fall) { this.fall.geometry.dispose(); (this.fall.material as THREE.Material).dispose(); this.fall = null; } this.stage.clear(); this.solids.clear(); this.texts = new Map(); }

  // ---- Objects
  data(id: string): ObjectData | null { return this.objects.get(id)?.data ?? null; }
  /** Where an object is right now, including what scripts did to it. */
  now(id: string): { pos: Vec3; rot: Vec3; scale: Vec3 } | null { const s = this.objects.get(id); return s ? { pos: s.live.pos ?? s.data.pos, rot: s.live.rot ?? s.data.rot, scale: s.live.scale ?? s.data.scale } : null; }
  set(o: ObjectData): void { const old = this.objects.get(o.id); if (old) this.drop(old); const s: Shown = { data: o, live: {}, inst: null, pool: null, panel: null, anim: null }; this.objects.set(o.id, s); this.show(s); }
  remove(id: string): void { const s = this.objects.get(id); if (!s) return; this.drop(s); this.objects.delete(id); this.solids.remove(id); this.solids.solid(id, true); }
  patch(id: string, p: Patch): void {
    const s = this.objects.get(id); if (!s) return; const before = s.live; s.live = { ...before, ...p }; const look = (p.a !== undefined && p.a !== (before.a ?? s.data.a)) || (p.b !== undefined && p.b !== (before.b ?? s.data.b)) || (p.finish !== undefined && p.finish !== (before.finish ?? s.data.finish));
    if (look) { this.drop(s); this.show(s); } else if (p.pos || p.rot || p.scale || p.hidden !== undefined) this.move(s); if (p.solid !== undefined || p.hidden !== undefined) this.solids.solid(id, s.live.solid !== false && !s.live.hidden && s.data.props.solid !== false); if (p.text !== undefined && s.panel) { s.panel.dirty = true; s.panel.used = 0; }
  }
  /** While something is being dragged only its drawing moves; collisions follow when it is let go. */
  drag(id: string, t: { pos: Vec3; rot: Vec3; scale: Vec3 }): void { const s = this.objects.get(id); if (s) { s.live = { ...s.live, ...t }; this.move(s, false); } }
  play(id: string, name: string): void { const s = this.objects.get(id); if (s) s.anim = { name, t: 0 }; }
  setText(id: string, doc: unknown): void { this.texts.set(id, doc); const s = this.objects.get(id); if (s?.panel) { s.panel.dirty = true; s.panel.used = 0; } }
  private show(s: Shown): void {
    const o = s.data, k = kindOf(o.kind), mesh = o.props.mesh, finish = s.live.finish ?? o.finish; if (k.parts.length || mesh) {
      const key = mesh ? `mesh:${o.id}` : `${o.kind}:${finish}`; let pool = this.pools.get(key); if (!pool) this.pools.set(key, (pool = new Pool(this.stage, mesh ? meshGeometry(mesh) : kindGeometry(o.kind), finishMaterial(finish), 1, finish !== 3)));
      s.pool = pool; s.inst = { id: o.id, m: new THREE.Matrix4(), a: new THREE.Color(s.live.a ?? o.a), b: new THREE.Color(s.live.b ?? o.b), tex: Number(o.props.tex) || 0, r: 1, x: 0, y: 0, z: 0, hidden: false }; pool.add(s.inst);
    }
    if (k.panel) { const p = k.panel, m = new THREE.Mesh(new THREE.PlaneGeometry(p.w, p.h), new THREE.MeshStandardMaterial({ transparent: !p.bg, roughness: 1, color: p.bg ?? "#ffffff", side: p.both ? THREE.DoubleSide : THREE.FrontSide, ...(p.bg ? {} : { alphaTest: 0.04, depthWrite: false }) })); m.receiveShadow = !!p.bg; m.matrixAutoUpdate = false; if (!p.bg) m.visible = false; this.stage.add(m); s.panel = { mesh: m, canvas: null, doc: undefined, dirty: true, used: 0 }; }
    this.move(s);
  }
  private drop(s: Shown): void { if (s.inst) s.pool!.remove(s.inst); if (s.data.props.mesh) { const key = `mesh:${s.data.id}`; this.pools.get(key)?.dispose(); this.pools.delete(key); } if (s.panel) { this.stage.remove(s.panel.mesh); s.panel.mesh.geometry.dispose(); const m = s.panel.mesh.material as THREE.MeshStandardMaterial; m.map?.dispose(); m.dispose(); } s.inst = null; s.pool = null; s.panel = null; }
  private move(s: Shown, solid = true): void {
    const o = s.data, l = s.live, pos = l.pos ?? o.pos, rot = l.rot ?? o.rot, scale = l.scale ?? o.scale, hidden = l.hidden ?? !!o.props.hidden, m = new THREE.Matrix4().compose(new THREE.Vector3(...pos), new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)), new THREE.Vector3(...scale));
    if (s.inst) { const [c, h] = kindBounds(o), at = new THREE.Vector3(...c).applyMatrix4(m); s.inst.m.copy(m); s.inst.x = at.x; s.inst.y = at.y; s.inst.z = at.z; s.inst.r = Math.hypot(h[0] * scale[0], h[1] * scale[1], h[2] * scale[2]); s.inst.hidden = hidden; s.pool!.dirty = true; }
    if (s.panel) { const p = kindOf(o.kind).panel!; s.panel.mesh.matrix.copy(m).multiply(new THREE.Matrix4().compose(new THREE.Vector3(...p.p), new THREE.Quaternion().setFromEuler(new THREE.Euler(...(p.r ?? [0, 0, 0]))), new THREE.Vector3(1, 1, 1))); s.panel.mesh.matrixWorldNeedsUpdate = true; }
    if (solid) { this.solids.set({ id: o.id, kind: o.kind, pos, rot, scale, props: o.props }); this.solids.solid(o.id, !hidden && l.solid !== false && o.props.solid !== false); }
  }
  docOf(s: { data: ObjectData; live?: Patch }): unknown { return s.live?.text ? plainDoc(s.live.text) : (this.texts.get(s.data.id) ?? s.data.props.doc); }

  // ---- Land
  reshape(rect: readonly [number, number, number, number]): void { this.ground?.update(rect); this.turfAt.x = 1e9; this.replant = 0.4; }
  /** Plants depend on the land, so they are placed again once shaping pauses. */
  private grow(): void {
    for (const p of this.plants) p.dispose(); this.plants = []; const style = BIOME_STYLE[this.biome], by = new Map<string, Pool>(), tint = new THREE.Color(), flowers = ["#d8697a", "#e3b34f", "#f2ede2", "#8a77b5", "#d98a5b"]; let n = 0;
    for (const p of scatter(this.land, this.config ?? { seed: this.seed, biome: this.biome }, this.config ? undefined : mainBlocked)) {
      if ((p.kind === "grass" || p.kind === "flower") && (n++ % 10) / 10 >= this.quality.plants) continue; let pool = by.get(p.kind); const small = p.kind === "grass" || p.kind === "flower" || p.kind === "reed"; if (!pool) { by.set(p.kind, (pool = new Pool(this.stage, buildParts(PLANTS[p.kind]), finishMaterial(0, p.kind !== "rock" && p.kind !== "cactus"), small ? 1.4 : 2.6, !small))); this.plants.push(pool); }
      const leaf = p.kind === "rock" ? style.rock : p.kind === "cactus" ? "#6f9a5b" : p.kind === "grass" || p.kind === "reed" || p.kind === "flower" ? style.high : style.leaf[Math.floor(p.tint * style.leaf.length)]!, m = new THREE.Matrix4().compose(new THREE.Vector3(p.x, p.y, p.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), p.turn), new THREE.Vector3(p.size, p.size * (0.9 + p.tint * 0.25), p.size)); tint.set(leaf).offsetHSL((p.tint - 0.5) * 0.03, 0, (p.tint - 0.5) * 0.07);
      const r = (p.kind === "grass" || p.kind === "flower" || p.kind === "reed" ? 0.5 : p.kind === "bush" || p.kind === "rock" ? 1 : 2.8) * p.size; pool.add({ id: "", m, a: tint.clone(), b: p.kind === "flower" ? new THREE.Color(flowers[Math.floor(p.tint * 5)]!) : tint.clone().offsetHSL(0.01, 0.02, 0.045), tex: 0, r, x: p.x, y: p.y + r, z: p.z, hidden: false });
      if (p.kind !== "grass" && p.kind !== "flower" && p.kind !== "reed" && p.kind !== "bush") this.trunk(p.kind, p.x, p.y, p.z, p.size, n++);
    } this.repack = 0;
  }
  /** Grass close to the player only, always in the same places. */
  private lawn(cam: THREE.Vector3): void {
    if (this.quality.plants < 0.6) { this.turf?.dispose(); this.turf = null; return; } if (this.turf && this.turfAt.distanceTo(new THREE.Vector2(cam.x, cam.z)) < 4) return; this.turfAt.set(cam.x, cam.z); this.turf ??= new Pool(this.stage, tuftGeometry(), finishMaterial(0, true), 9, false); this.turf.items = []; this.turf.dirty = true; const cell = 0.8, R = this.quality.plants < 1 ? 20 : 30, l = this.land, k = this.ground!.tint;
    for (let j = Math.floor((cam.z - R) / cell); j * cell < cam.z + R; j++) for (let i = Math.floor((cam.x - R) / cell); i * cell < cam.x + R; i++) {
      const a = hash2(91, i, j), b = hash2(92, i, j), x = (i + a) * cell, z = (j + b) * cell, d = Math.hypot(x - cam.x, z - cam.z); if (d > R * (0.45 + 0.55 * hash2(93, i, j)) || Math.abs(x) > l.half || Math.abs(z) > l.half) continue; const y = heightAt(l, x, z); if (y < 1.9 || y > cam.y + 25) continue; const g = Math.round((z + l.half) / l.step) * l.n + Math.round((x + l.half) / l.step), kind = l.ground[g]! || l.baseGround[g]!; if ((kind !== GROUND.auto && kind !== GROUND.grass) || slopeAt(l, x, z) > 0.7 || (this.biome === "dune" && a < 0.8) || this.biome === "frost") continue;
      const s = 0.7 + a * 0.75, tint = new THREE.Color(k[g * 3]!, k[g * 3 + 1]!, k[g * 3 + 2]!), tip = tint.clone().offsetHSL(0.015, 0.06, 0.05 + b * 0.05); this.turf.add({ id: "", m: new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), a * 6.28), new THREE.Vector3(s, s, s)), a: tint, b: tip, tex: 0, r: 0.3, x, y, z, hidden: false });
    }
  }
  private trunks = 0; private trunk(kind: string, x: number, y: number, z: number, size: number, _: number): void { if (!this.trunks) for (let i = 0; this.solids.has(`plant:${i}`); i++) this.solids.remove(`plant:${i}`); const rock = kind === "rock", w = rock ? 1.1 : 0.5; this.solids.set({ id: `plant:${this.trunks++}`, kind: rock ? "sphere" : "cylinder", pos: [x, y - 0.2, z], rot: [0, 0, 0], scale: [w * size, rock ? 0.9 * size : 2.4, w * size] }); }

  // ---- Every frame
  update(dt: number, time: number, hour: number, weather: Weather, focus?: THREE.Vector3): void {
    const cam = this.camera.position; shared.uTime.value = time; shared.uWind.value = weather === "rain" || weather === "snow" ? 1.5 : 0.7; this.sky.update(hour, weather, cam, time, dt, focus ?? cam); this.camera.updateMatrixWorld();
    if (this.replant > 0 && (this.replant -= dt) <= 0) { this.trunks = 0; this.grow(); }
    if (this.water) { const u = this.water.material.uniforms; u.uTime!.value = time; u.uDay!.value = 0.15 + 0.85 * this.sky.day; u.uSun!.value.copy(this.sky.direction); u.uSunColor!.value.copy(this.sky.sun.color); u.uSky!.value.copy(this.sky.horizon).lerp(this.sky.zenith, 0.45); } if (this.fall) { const u = (this.fall.material as THREE.ShaderMaterial).uniforms; u.uTime!.value = time; u.uDay!.value = 0.15 + 0.85 * this.sky.day; }
    for (const s of this.objects.values()) if (s.anim) this.animate(s, dt); this.trunks = 0;
    const full = (this.repack -= dt) <= 0; if (full) { this.repack = 0.22; this.view.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse)); this.near(cam); this.stats.drawn = 0; } for (const p of this.pools.values()) if (full || p.dirty) this.stats.drawn += p.pack(cam, this.view, this.quality.reach, this.quality.far); if (full) { this.lawn(cam); this.turf?.pack(cam, this.view, 100, 40); } if (full) for (const p of this.plants) this.stats.drawn += p.pack(cam, this.view, this.quality.reach * 0.7, this.quality.far); this.stats.objects = this.objects.size;
  }
  /** Turning quickly must not show gaps while the picture catches up. */
  hurry(): void { this.repack = Math.min(this.repack, 0.03); }
  private animate(s: Shown, dt: number): void {
    const a = s.anim!, t = (a.t += dt / 0.7), k = Math.sin(Math.min(1, t) * Math.PI), base = { pos: s.live.pos ?? s.data.pos, rot: s.live.rot ?? s.data.rot, scale: s.live.scale ?? s.data.scale }; if (t >= 1) { s.anim = null; this.move(s, false); return; }
    const keep = s.live; s.live = { ...keep, ...(a.name === "bounce" ? { pos: [base.pos[0], base.pos[1] + k * 0.7, base.pos[2]] as Vec3 } : a.name === "spin" ? { rot: [base.rot[0], base.rot[1] + t * t * (3 - 2 * t) * Math.PI * 2, base.rot[2]] as Vec3 } : a.name === "shake" ? { pos: [base.pos[0] + Math.sin(t * 45) * 0.07 * (1 - t), base.pos[1], base.pos[2]] as Vec3 } : { scale: base.scale.map((v) => v * (1 + k * 0.18)) as Vec3 }) }; this.move(s, false); s.live = keep;
  }
  private near(cam: THREE.Vector3): void {
    const night = 1 - this.sky.day, lit: { d: number; s: Shown }[] = [], painted: { d: number; s: Shown }[] = [];
    for (const s of this.objects.values()) {
      const pos = s.live.pos ?? s.data.pos, d = Math.hypot(pos[0] - cam.x, pos[1] - cam.y, pos[2] - cam.z), k = kindOf(s.data.kind); if ((k.light || s.data.props.light) && d < 60 && s.live.light !== false && !(s.live.hidden ?? s.data.props.hidden)) lit.push({ d, s });
      if (s.panel) { const size = Math.max(...(s.live.scale ?? s.data.scale)), seen = d < 60 * Math.max(1, size) * Math.max(1, k.panel!.w / 3.5), doc = seen ? this.docOf(s) : null, any = !isEmptyDoc(doc); s.panel.mesh.visible = !(s.live.hidden ?? s.data.props.hidden) && (k.panel!.bg ? d < this.quality.far : seen && any); if (seen && s.panel.dirty) painted.push({ d, s }); else if (!seen && s.panel.canvas) { const m = s.panel.mesh.material as THREE.MeshStandardMaterial; m.map?.dispose(); m.map = null; m.color.set(k.panel!.bg ?? "#ffffff"); m.needsUpdate = true; s.panel.canvas = null; s.panel.dirty = true; } }
    }
    lit.sort((a, b) => a.d - b.d); this.lights.forEach((l, i) => { const s = lit[i]?.s; if (!s) { l.intensity = 0; return; } const k = kindOf(s.data.kind).light, own = s.data.props.light, pos = s.live.pos ?? s.data.pos, sc = s.live.scale ?? s.data.scale; l.position.set(pos[0] + (k?.p[0] ?? 0) * sc[0], pos[1] + (k?.p[1] ?? 1) * sc[1], pos[2] + (k?.p[2] ?? 0) * sc[2]); l.color.set(own?.color ?? k?.color ?? "#ffd9a0"); l.distance = (own?.range ?? k?.range ?? 10) * Math.max(1, sc[1]); l.intensity = 9 * (own?.power ?? 1) * (0.12 + night * 1.2); });
    // Two boards at most each time, so walking up to a wall of text never stutters.
    painted.sort((a, b) => a.d - b.d); for (const { s } of painted.slice(0, 2)) this.paint(s);
  }
  private paint(s: Shown): void {
    const p = kindOf(s.data.kind).panel!, panel = s.panel!, doc = this.docOf(s), px = Math.min(p.px ?? 170, 1024 / Math.max(p.w, p.h)); panel.canvas ??= Object.assign(document.createElement("canvas"), { width: Math.round(p.w * px), height: Math.round(p.h * px) }); const bg = p.bg ? ((s.data.props.bg as string | undefined) ?? p.bg) : null;
    drawDoc(panel.canvas, isEmptyDoc(doc) ? null : doc, { bg, big: !p.bg, middle: p.h < 1.2, ink: p.bg ? undefined : (s.live.a ?? s.data.a) }); const m = panel.mesh.material as THREE.MeshStandardMaterial; if (m.map) m.map.needsUpdate = true; else { const t = new THREE.CanvasTexture(panel.canvas); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; m.map = t; m.color.set("#ffffff"); if (!p.bg) { m.emissive.set("#ffffff"); m.emissiveMap = t; m.emissiveIntensity = 0.25; } m.needsUpdate = true; } panel.dirty = false;
  }
  heightAt(x: number, z: number): number { return heightAt(this.land, x, z); }
}
