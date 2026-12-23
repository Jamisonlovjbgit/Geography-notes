/** Pictures of the things that can be placed, drawn once from the same shapes the world uses. */
import * as THREE from "three";
import { signal } from "@preact/signals";
import { kindBounds } from "../../../shared/world/solid.ts";
import { kindOf } from "../../../shared/world/catalog.ts";
import { finishMaterial, kindGeometry } from "../engine/shapes.ts";
export const thumbs = signal<Record<string, string>>({}); const asked = new Set<string>(); let busy = false;
export function wantThumb(kind: string): string { if (!asked.has(kind)) { asked.add(kind); if (!busy) { busy = true; setTimeout(draw, 30); } } return thumbs.value[kind] ?? "data:image/gif;base64,R0lGODlhAQABAAAAACw="; }
let r: THREE.WebGLRenderer | null = null;
function draw(): void {
  busy = false; const todo = [...asked].filter((k) => !thumbs.value[k]).slice(0, 12); if (!todo.length) { r?.dispose(); r?.forceContextLoss(); r = null; return; } r ??= new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true }); r.setSize(112, 112); r.toneMapping = THREE.NeutralToneMapping; const out: Record<string, string> = {};
  for (const kind of todo) {
    const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(26, 1, 0.1, 200), sun = new THREE.DirectionalLight("#fff4df", 2.8), k = kindOf(kind), geo = kindGeometry(kind).clone(); sun.position.set(3, 6, 5); scene.add(sun, new THREE.HemisphereLight("#eaf3f5", "#8c8672", 1.5));
    if (geo.attributes.position!.count) { const n = 1; geo.setAttribute("iA", new THREE.InstancedBufferAttribute(new Float32Array(new THREE.Color(k.a).toArray()), 3)); geo.setAttribute("iB", new THREE.InstancedBufferAttribute(new Float32Array(new THREE.Color(k.b).toArray()), 3)); geo.setAttribute("iTex", new THREE.InstancedBufferAttribute(new Float32Array(1), 1)); const m = new THREE.InstancedMesh(geo, finishMaterial(k.finish ?? 0), n); m.setMatrixAt(0, new THREE.Matrix4()); m.frustumCulled = false; scene.add(m); }
    if (k.panel) { const p = k.panel, c = document.createElement("canvas"), x = c.getContext("2d")!; c.width = 128; c.height = Math.max(24, Math.round((128 * p.h) / p.w)); if (p.bg) { x.fillStyle = p.bg; x.fillRect(0, 0, 128, c.height); } x.fillStyle = "#26302f"; if (p.bg && p.h > 0.5) for (let i = 0; i < 4; i++) x.fillRect(16, c.height * (0.2 + i * 0.18), i === 3 ? 50 : 96, Math.max(2, c.height * 0.05)); else { x.font = `${c.height * 0.8}px "Young Serif"`; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText("Text", 64, c.height / 2); } const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; const m = new THREE.Mesh(new THREE.PlaneGeometry(p.w, p.h), new THREE.MeshBasicMaterial({ map: t, transparent: true, side: THREE.DoubleSide })); m.position.set(...p.p); if (p.r) m.rotation.set(...p.r); scene.add(m); }
    const [c, h] = kindBounds({ kind }), d = Math.hypot(...h) / Math.sin((13 * Math.PI) / 180) * 0.92; cam.position.set(c[0] + d * 0.52, c[1] + d * 0.36, c[2] + d * 0.77); cam.lookAt(...c); r.render(scene, cam); out[kind] = r.domElement.toDataURL("image/webp", 0.85); geo.dispose();
  } thumbs.value = { ...thumbs.value, ...out }; busy = true; setTimeout(draw, 40);
}
