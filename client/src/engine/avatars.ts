/** Other people: a low-poly figure, moved smoothly between the positions that arrive. */
import * as THREE from "three";
import { finishMaterial } from "./shapes.ts";
import type { Emote, Look, Pose } from "../../../shared/net/protocol.ts";
import { FACE } from "../text/draw.ts";

export const LOOKS = { skin: ["#f0c9a4", "#d9a47a", "#b67b52", "#8a5a3c", "#5f3d2a"], shirt: ["#4f8a86", "#c8553d", "#d2a24c", "#5f7584", "#7f64a6", "#6f8f4d", "#efe6d3", "#2f3a3f"], legs: ["#3f4a55", "#6b5a45", "#8c8478", "#2f3a3f", "#5a6d4a"], hair: ["#2c2320", "#6b4630", "#b98a4e", "#d9c9a3", "#8f8f8f", "#a5483a"], hat: ["none", "cap", "straw", "beanie", "explorer"] } as const;
const flat = (c: string) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.9, flatShading: true });
void finishMaterial;

export class Figure {
  root = new THREE.Group(); private legs: THREE.Object3D[] = []; private arms: THREE.Object3D[] = []; private torso = new THREE.Group(); private head = new THREE.Group(); private phase = 0; private sink = 0; emote: { name: Emote; t: number } | null = null;
  constructor(look: Look) { this.dress(look); this.root.add(this.torso); }
  dress(look: Look): void {
    this.torso.clear(); this.head.clear(); this.legs = []; this.arms = []; const c = (k: keyof typeof LOOKS, i = 0) => (typeof look[k] === "string" && /^#[0-9a-f]{6}$/i.test(look[k] as string) ? (look[k] as string) : LOOKS[k][i]!), skin = flat(c("skin")), shirt = flat(c("shirt")), legs = flat(c("legs")), hair = flat(c("hair")), shoe = flat("#4a3b30");
    const box = (m: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, into: THREE.Object3D) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); b.castShadow = true; into.add(b); return b; };
    box(shirt, 0.46, 0.58, 0.26, 0, 1.08, 0, this.torso); box(legs, 0.42, 0.16, 0.25, 0, 0.8, 0, this.torso);
    for (const s of [-1, 1]) { const leg = new THREE.Group(); leg.position.set(s * 0.11, 0.78, 0); box(legs, 0.18, 0.66, 0.2, 0, -0.33, 0, leg); box(shoe, 0.19, 0.12, 0.3, 0, -0.72, -0.04, leg); this.legs.push(leg); const arm = new THREE.Group(); arm.position.set(s * 0.3, 1.32, 0); box(shirt, 0.14, 0.34, 0.17, 0, -0.14, 0, arm); box(skin, 0.12, 0.3, 0.14, 0, -0.45, 0, arm); this.arms.push(arm); this.torso.add(leg, arm); }
    this.head.position.set(0, 1.4, 0); box(skin, 0.3, 0.32, 0.3, 0, 0.18, 0, this.head); box(hair, 0.33, 0.12, 0.33, 0, 0.35, 0.01, this.head); box(hair, 0.33, 0.24, 0.08, 0, 0.24, 0.14, this.head); const eye = flat("#26302f"); for (const s of [-1, 1]) box(eye, 0.04, 0.06, 0.02, s * 0.075, 0.19, -0.155, this.head);
    const hat = look.hat; if (hat === "cap") { box(shirt, 0.35, 0.12, 0.35, 0, 0.42, 0, this.head); box(shirt, 0.3, 0.03, 0.2, 0, 0.37, -0.25, this.head); } else if (hat === "beanie") { box(shirt, 0.36, 0.2, 0.36, 0, 0.4, 0, this.head); box(flat("#f2ede2"), 0.1, 0.1, 0.1, 0, 0.54, 0, this.head); }
    else if (hat === "straw" || hat === "explorer") { const m = flat(hat === "straw" ? "#d9b96a" : "#8a7450"), brim = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.38, 0.035, 12), m), top = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.2, 0.18, 10), m); brim.position.y = 0.4; top.position.y = 0.5; brim.castShadow = true; this.head.add(brim, top); }
    this.torso.add(this.head);
  }
  animate(dt: number, act: number, speed: number, pitch: number): void {
    this.phase += dt * (act === 2 ? 11 : act === 4 ? 5 : 8) * Math.min(1.2, speed / 4); const s = Math.sin(this.phase) * Math.min(1, speed / 2.5) * (act === 2 ? 0.95 : 0.6), k = 1 - Math.exp(-dt * 14), to = (o: THREE.Object3D, x: number, z = 0) => { o.rotation.x += (x - o.rotation.x) * k; o.rotation.z += (z - o.rotation.z) * k; };
    let sink = 0, lean = act === 2 ? -0.12 : 0, legs: [number, number] = [s, -s], arms: [number, number, number, number] = [-s * 0.8, s * 0.8, 0.06, -0.06];
    if (act === 3) { legs = [0.5, -0.3]; arms = [-0.4, -0.4, 0.5, -0.5]; } else if (act === 4) { lean = -1.2; sink = -0.35; legs = [s * 0.5, -s * 0.5]; arms = [2.6 + s, 2.6 - s, 0, 0]; } else if (act === 5) { sink = -0.32; legs = [0.9 + s * 0.4, 0.5 - s * 0.4]; lean = -0.3; } else if (act === 6) { arms = [0.3, 0.3, 0.6, -0.6]; legs = [0.2, 0.1]; }
    if (this.emote) { const t = (this.emote.t += dt), n = this.emote.name; if (n === "wave") arms = [arms[0], 2.9, arms[2], 0.25 + Math.sin(t * 11) * 0.35]; else if (n === "cheer") { arms = [2.9, 2.9, -0.25, 0.25]; sink = Math.abs(Math.sin(t * 8)) * 0.22; } else if (n === "dance") { arms = [1.4 + Math.sin(t * 7), 1.4 - Math.sin(t * 7), 0.4, -0.4]; legs = [Math.sin(t * 7) * 0.4, -Math.sin(t * 7) * 0.4]; sink = Math.abs(Math.sin(t * 7)) * -0.08; } else if (n === "sit") { sink = -0.5; legs = [1.5, 1.5]; } else arms = [arms[0], 1.55, arms[2], 0]; if (t > (n === "sit" ? 600 : 3.2) || speed > 0.6) this.emote = null; }
    to(this.legs[0]!, legs[0]); to(this.legs[1]!, legs[1]); to(this.arms[0]!, arms[0], -arms[2]); to(this.arms[1]!, arms[1], -arms[3]); this.sink += (sink - this.sink) * k; this.torso.position.y = this.sink; to(this.torso, lean); this.head.rotation.x = Math.max(-0.8, Math.min(0.8, pitch)) - lean * 0.8;
  }
  dispose(): void { this.root.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } }); this.root.removeFromParent(); }
}

export function label(text: string, o: { bg?: string; ink?: string; size?: number } = {}): THREE.Sprite {
  const c = document.createElement("canvas"), x = c.getContext("2d")!, font = `600 40px ${FACE}`, max = 560; x.font = font; const lines: string[] = [""]; for (const w of text.split(" ")) { const t = lines.at(-1) ? `${lines.at(-1)} ${w}` : w; if (x.measureText(t).width > max && lines.at(-1)) lines.push(w); else lines[lines.length - 1] = t; } lines.length = Math.min(4, lines.length);
  c.width = Math.ceil(Math.max(...lines.map((l) => x.measureText(l).width))) + 40; c.height = lines.length * 48 + 20; x.font = font; x.fillStyle = o.bg ?? "rgba(246,241,229,.92)"; x.beginPath(); x.roundRect(0, 0, c.width, c.height, 14); x.fill(); x.fillStyle = o.ink ?? "#26302f"; x.textBaseline = "middle"; x.textAlign = "center"; lines.forEach((l, i) => x.fillText(l, c.width / 2, 35 + i * 48));
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthWrite: false, fog: false, toneMapped: false })), k = (o.size ?? 0.24) / 48; s.scale.set(c.width * k, c.height * k, 1); s.renderOrder = 20; return s;
}
export function freeSprite(s: THREE.Sprite): void { s.material.map?.dispose(); s.material.dispose(); s.removeFromParent(); }

export class Avatar {
  figure: Figure; name: string; id: number; private buffer: { t: number; p: Pose }[] = []; private tag: THREE.Sprite; private bubble: { s: THREE.Sprite; until: number } | null = null; pos = new THREE.Vector3(); private last = new THREE.Vector3(); private speed = 0; voice = false;
  constructor(id: number, name: string, look: Look, pose: Pose, sim = false) { this.id = id; this.name = name; this.figure = new Figure(look); this.tag = label(sim ? `${name} (simulated)` : name, sim ? { bg: "#d2a24c" } : {}); this.tag.position.y = 2.1; this.figure.root.add(this.tag); this.place(pose, 0); this.figure.root.position.set(pose[0], pose[1], pose[2]); this.last.copy(this.figure.root.position); }
  place(p: Pose, now: number): void { this.buffer.push({ t: now, p }); if (this.buffer.length > 12) this.buffer.shift(); }
  say(text: string, now: number): void { if (this.bubble) freeSprite(this.bubble.s); const s = label(text, { bg: "rgba(255,255,255,.96)", size: 0.21 }); s.position.y = 2.4 + s.scale.y / 2; this.figure.root.add(s); this.bubble = { s, until: now + 3500 + text.length * 55 }; }
  update(dt: number, now: number, cam: THREE.Vector3): void {
    const at = now - 130, b = this.buffer; let i = b.length - 1; while (i > 0 && b[i]!.t > at) i--; const a = b[i]!, c = b[i + 1] ?? a, k = c === a ? 1 : Math.min(1, Math.max(0, (at - a.t) / (c.t - a.t))), g = this.figure.root, far = Math.hypot(c.p[0] - a.p[0], c.p[2] - a.p[2]) > 14; // a jump is travel, not walking
    this.pos.set(a.p[0] + (c.p[0] - a.p[0]) * (far ? 1 : k), a.p[1] + (c.p[1] - a.p[1]) * (far ? 1 : k), a.p[2] + (c.p[2] - a.p[2]) * (far ? 1 : k)); g.position.copy(this.pos); const turn = Math.atan2(Math.sin(c.p[3] - a.p[3]), Math.cos(c.p[3] - a.p[3])); g.rotation.y = a.p[3] + turn * k;
    const v = Math.min(9, Math.hypot(this.pos.x - this.last.x, this.pos.z - this.last.z) / Math.max(dt, 0.001)); this.speed += (v - this.speed) * Math.min(1, dt * 10); this.last.copy(this.pos); this.figure.animate(dt, c.p[5], this.speed, a.p[4]);
    const d = cam.distanceTo(this.pos); this.tag.visible = d < 45 && d > 1.7; g.visible = d < 320 && (d > 2.2 || Math.hypot(cam.x - this.pos.x, cam.z - this.pos.z) > 0.75); if (this.bubble && now > this.bubble.until) { freeSprite(this.bubble.s); this.bubble = null; }
  }
  dispose(): void { freeSprite(this.tag); if (this.bubble) freeSprite(this.bubble.s); this.figure.dispose(); }
}
