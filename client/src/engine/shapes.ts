/** Turns the solids of the catalog into geometry and the materials that colour each copy separately. */
import * as THREE from "three";
import { kindOf, type Part } from "../../../shared/world/catalog.ts";
import type { MeshData } from "../../../shared/world/objects.ts";
import type { VegetationKind } from "../../../shared/world/config.ts";

function solid(p: Part): THREE.BufferGeometry {
  const [w, h, d] = p.d; let g: THREE.BufferGeometry;
  switch (p.s) {
    case "cyl": g = new THREE.CylinderGeometry(0.5, 0.5, 1, w > 3 ? 24 : 12); break;
    case "cone": g = new THREE.ConeGeometry(0.5, 1, 10); break;
    case "ball": g = new THREE.IcosahedronGeometry(0.5, 1); break;
    case "ring": g = new THREE.TorusGeometry(0.4, 0.1, 6, 18); break;
    case "wedge": g = prism([[0.5, -0.5], [-0.5, -0.5], [-0.5, 0.5]], "x"); break;
    case "gable": g = prism([[-0.5, -0.5], [0.5, -0.5], [0, 0.5]], "z"); break;
    default: g = new THREE.BoxGeometry(1, 1, 1);
  }
  g = g.index ? g.toNonIndexed() : g; g.deleteAttribute("uv"); g.scale(w, h, d);
  if (p.r) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...p.r)));
  g.translate(...p.p); g.computeVertexNormals(); return g;
}
/** Extrude a triangle along an axis. For "x" its points are (z, y), for "z" they are (x, y). */
function prism(t: [number, number][], axis: "x" | "z"): THREE.BufferGeometry {
  const at = (i: number, s: number): number[] => (axis === "x" ? [s, t[i]![1], t[i]![0]] : [t[i]![0], t[i]![1], s]), out: number[] = [], tri = (a: number[], b: number[], c: number[]) => out.push(...a, ...b, ...c);
  tri(at(0, 0.5), at(1, 0.5), at(2, 0.5)); tri(at(2, -0.5), at(1, -0.5), at(0, -0.5));
  for (let i = 0; i < 3; i++) { const j = (i + 1) % 3; tri(at(i, -0.5), at(j, -0.5), at(j, 0.5)); tri(at(i, -0.5), at(j, 0.5), at(i, 0.5)); }
  // Wind every face outwards, whatever order the points were given in.
  const v = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), mid = new THREE.Vector3(axis === "x" ? 0 : (t[0]![0] + t[1]![0] + t[2]![0]) / 3, (t[0]![1] + t[1]![1] + t[2]![1]) / 3, axis === "x" ? (t[0]![0] + t[1]![0] + t[2]![0]) / 3 : 0);
  for (let i = 0; i < out.length; i += 9) { a.fromArray(out, i); b.fromArray(out, i + 3); c.fromArray(out, i + 6); v.copy(b).sub(a).cross(c.clone().sub(a)); if (v.dot(a.clone().add(b).add(c).divideScalar(3).sub(mid)) < 0) { b.toArray(out, i + 6); c.toArray(out, i + 3); } }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(out, 3)); return g;
}

/** One geometry per kind. `tone` says which colour a face takes: (r, g, b, slot), slot 1 = a, 2 = b, 0 = as given. */
export function buildParts(parts: Part[]): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], tone: number[] = [], glow: number[] = [], c = new THREE.Color();
  for (const p of parts) {
    const g = solid(p), n = g.attributes.position!.count, slot = p.c === "a" ? 1 : p.c === "b" ? 2 : 0; if (!slot) c.set(p.c);
    for (const v of g.attributes.position!.array) pos.push(v); for (const v of g.attributes.normal!.array) nor.push(v); for (let i = 0; i < n; i++) { tone.push(slot ? 1 : c.r, slot ? 1 : c.g, slot ? 1 : c.b, slot); glow.push(p.glow ? 1 : 0); } g.dispose();
  }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute("tone", new THREE.Float32BufferAttribute(tone, 4)); g.setAttribute("glow", new THREE.Float32BufferAttribute(glow, 1)); g.computeBoundingSphere(); return g;
}
const cache = new Map<string, THREE.BufferGeometry>();
export function kindGeometry(kind: string): THREE.BufferGeometry { let g = cache.get(kind); if (!g) cache.set(kind, (g = buildParts(kindOf(kind).parts))); return g; }
export function meshGeometry(m: MeshData): THREE.BufferGeometry {
  const pos: number[] = []; for (const f of m.f) for (let i = 1; i + 1 < f.length; i++) for (const k of [f[0]!, f[i]!, f[i + 1]!]) pos.push(m.v[k * 3] ?? 0, m.v[k * 3 + 1] ?? 0, m.v[k * 3 + 2] ?? 0);
  const g = new THREE.BufferGeometry(), n = pos.length / 3; g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("tone", new THREE.Float32BufferAttribute(new Float32Array(n * 4).fill(1), 4)); g.setAttribute("glow", new THREE.Float32BufferAttribute(new Float32Array(n), 1)); g.computeVertexNormals(); g.computeBoundingSphere(); return g;
}

const P = (s: Part["s"], w: number, h: number, d: number, x: number, y: number, z: number, c: string, r?: Part["r"]): Part => ({ s, p: [x, y + h / 2, z], d: [w, h, d], c, soft: true, ...(r ? { r } : {}) });
const TRUNK = "#7a5f45", BIRCH = "#e4dfd2";
/** Plants share the object pipeline; "a" is the leaf colour. */
export const PLANTS: Record<VegetationKind, Part[]> = {
  oak: [P("cyl", 0.5, 2.6, 0.5, 0, -0.3, 0, TRUNK), P("ball", 3.4, 2.7, 3.4, 0, 1.9, 0, "a"), P("ball", 2.2, 1.9, 2.2, 1.1, 1.7, 0.6, "b"), P("ball", 2.1, 1.8, 2.1, -1, 2.3, -0.7, "b")],
  birch: [P("cyl", 0.26, 4, 0.26, 0, -0.3, 0, BIRCH), P("ball", 2, 3, 2, 0, 2.3, 0, "a"), P("ball", 1.4, 1.8, 1.4, 0.5, 2, 0.4, "b")],
  pine: [P("cyl", 0.36, 1.6, 0.36, 0, -0.3, 0, TRUNK), P("cone", 2.9, 2.3, 2.9, 0, 0.9, 0, "a"), P("cone", 2.3, 2.1, 2.3, 0, 2.1, 0, "b"), P("cone", 1.6, 1.9, 1.6, 0, 3.3, 0, "a")],
  palm: [P("cyl", 0.3, 2.3, 0.3, 0.1, -0.3, 0, "#a08560", [0, 0, -0.08]), P("cyl", 0.25, 2.4, 0.25, 0.4, 1.8, 0, "#a08560", [0, 0, -0.2]), ...Array.from({ length: 7 }, (_, i): Part => { const t = (i / 7) * 6.283; return P("ball", 2.1, 0.16, 0.55, 0.65 + Math.cos(t) * 0.95, 3.9, Math.sin(t) * 0.95, i % 2 ? "a" : "b", [0, -t, -0.38]); })],
  cactus: [P("cyl", 0.5, 2.4, 0.5, 0, -0.2, 0, "a"), P("cyl", 0.3, 0.9, 0.3, 0.55, 1, 0, "b"), P("cyl", 0.3, 0.3, 0.5, 0.35, 0.95, 0, "b"), P("cyl", 0.28, 0.7, 0.28, -0.5, 1.2, 0, "b")],
  bush: [P("ball", 1.3, 0.9, 1.3, 0, -0.1, 0, "a"), P("ball", 0.9, 0.7, 0.9, 0.5, -0.1, 0.3, "b")],
  grass: Array.from({ length: 5 }, (_, i): Part => P("cone", 0.1, 0.45 + (i % 3) * 0.13, 0.1, Math.cos(i * 2.4) * 0.16 * (i ? 1 : 0), -0.02, Math.sin(i * 2.4) * 0.16, i % 2 ? "a" : "b", [Math.sin(i * 2.4) * 0.3, 0, -Math.cos(i * 2.4) * 0.3])),
  flower: [P("cyl", 0.04, 0.4, 0.04, 0, 0, 0, "a"), P("ball", 0.24, 0.13, 0.24, 0, 0.38, 0, "b"), P("cyl", 0.04, 0.28, 0.04, 0.22, 0, 0.14, "a"), P("ball", 0.2, 0.11, 0.2, 0.22, 0.27, 0.14, "b")],
  rock: [P("ball", 1.3, 0.9, 1.1, 0, -0.2, 0, "a"), P("ball", 0.7, 0.5, 0.8, 0.6, -0.15, 0.3, "b")],
  reed: Array.from({ length: 5 }, (_, i): Part => P("cyl", 0.05, 0.9 + (i % 3) * 0.25, 0.05, Math.cos(i * 2) * 0.2, -0.4, Math.sin(i * 2) * 0.2, i % 2 ? "a" : "b", [Math.sin(i) * 0.12, 0, Math.cos(i) * 0.12])),
};

export interface FinishUniforms { uTime: { value: number }; uWind: { value: number } }
export const shared: FinishUniforms = { uTime: { value: 0 }, uWind: { value: 0.5 } };
const materials = new Map<string, THREE.MeshStandardMaterial>();
/** 0 matte, 1 satin, 2 metal, 3 glass, 4 glowing. Patterns come from the surface position, so they never stretch. */
export function finishMaterial(finish: number, sway = false): THREE.MeshStandardMaterial {
  const key = `${finish}${sway}`; let m = materials.get(key); if (m) return m;
  m = new THREE.MeshStandardMaterial({ roughness: [0.95, 0.45, 0.32, 0.12, 0.6][finish] ?? 0.95, metalness: finish === 2 ? 0.75 : 0, ...(sway ? { side: THREE.DoubleSide } : {}), ...(finish === 3 ? { transparent: true, opacity: 0.55, depthWrite: false } : {}) });
  m.onBeforeCompile = (s) => {
    s.uniforms.uTime = shared.uTime; s.uniforms.uWind = shared.uWind;
    s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>
attribute vec4 tone; attribute float glow; attribute vec3 iA; attribute vec3 iB; attribute float iTex;
varying vec3 vTone; varying float vGlow; varying vec3 vAt; varying vec3 vFace; flat varying int vTex; uniform float uTime; uniform float uWind;`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>
vTone = tone.a > 1.5 ? iB : tone.a > 0.5 ? iA : tone.rgb; vGlow = glow; vTex = int(iTex + 0.5);
vec3 sizes = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz)); vAt = position * sizes; vFace = abs(normal);
${sway ? "float bend = max(0.0, transformed.y) * 0.028 * uWind; vec2 at = instanceMatrix[3].xz; transformed.x += sin(uTime * 1.3 + at.x * 0.13 + at.y * 0.17) * bend; transformed.z += cos(uTime * 1.1 + at.y * 0.15) * bend;" : ""}`);
    s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>
varying vec3 vTone; varying float vGlow; varying vec3 vAt; varying vec3 vFace; flat varying int vTex;
float cellNoise(vec2 p) { return fract(sin(dot(floor(p), vec2(12.9898, 78.233))) * 43758.5453); }
float seam(float v, float w) { float f = abs(fract(v) - 0.5), a = fwidth(v); return smoothstep(0.5 - w - a, 0.5 - w + a, f); }
vec3 pattern(vec3 c) {
  if (vTex == 0) return c; vec2 p = vFace.y > 0.6 ? vAt.xz : vFace.x > 0.6 ? vAt.zy : vAt.xy;
  if (vTex == 1) { float r = p.y / 0.24; return c * (1.0 - 0.28 * seam(r, 0.03)) * (0.93 + 0.12 * cellNoise(vec2(3.0, r))); }
  if (vTex == 2) { vec2 b = vec2(p.x / 0.5, p.y / 0.22); b.x += mod(floor(b.y), 2.0) * 0.5; float s = max(seam(b.x, 0.03), seam(b.y, 0.06)); return mix(c * (0.88 + 0.2 * cellNoise(b)), c * 0.45 + 0.36, s * 0.8); }
  if (vTex == 3) { vec2 b = p / 0.6; float s = max(seam(b.x, 0.025), seam(b.y, 0.025)); return mix(c * (0.95 + 0.08 * cellNoise(b)), c * 0.62, s); }
  if (vTex == 4) { float s = step(0.5, fract((p.x + p.y) / 0.7)); return mix(c, c * 0.72 + 0.03, s); }
  return c * (0.84 + 0.3 * cellNoise(p * 14.0));
}`).replace("vec4 diffuseColor = vec4( diffuse, opacity );", "vec4 diffuseColor = vec4( diffuse * pattern(vTone), opacity );")
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>\ntotalEmissiveRadiance += vTone * vGlow * 1.5${finish === 4 ? " + vTone * 0.9" : ""};`);
    // Leaves and blades are lit the same from both sides.
    if (sway) s.fragmentShader = s.fragmentShader.replace("#include <normal_fragment_begin>", "#include <normal_fragment_begin>\nnormal = normalize(vNormal);");
  };
  m.customProgramCacheKey = () => `gn${key}`; materials.set(key, m); return m;
}

export interface Instance { id: string; m: THREE.Matrix4; a: THREE.Color; b: THREE.Color; tex: number; r: number; x: number; y: number; z: number; hidden: boolean }
/** Copies of one shape in one finish, drawn in a single call. Only the near ones are sent to the GPU. */
export class Pool {
  mesh: THREE.InstancedMesh; items: Instance[] = []; dirty = true; private cap: number; private geometry: THREE.BufferGeometry; private material: THREE.Material; private parent: THREE.Object3D; private range: number; private shadow: boolean;
  constructor(parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material, range = 1, shadow = true) { this.parent = parent; this.geometry = geometry; this.material = material; this.range = range; this.shadow = shadow; this.cap = 8; this.mesh = this.make(); }
  private make(): THREE.InstancedMesh {
    const g = this.geometry.clone(), n = this.cap; for (const [k, s] of [["iA", 3], ["iB", 3], ["iTex", 1]] as const) g.setAttribute(k, new THREE.InstancedBufferAttribute(new Float32Array(n * s), s));
    const m = new THREE.InstancedMesh(g, this.material, n); m.frustumCulled = false; m.castShadow = this.shadow; m.receiveShadow = true; m.count = 0; this.parent.add(m); return m;
  }
  add(i: Instance): void { this.items.push(i); this.dirty = true; }
  remove(i: Instance): void { const k = this.items.indexOf(i); if (k >= 0) { this.items[k] = this.items.at(-1)!; this.items.pop(); this.dirty = true; } }
  /** Choose what to draw. `reach` is how many times its own radius something may be away. */
  pack(cam: THREE.Vector3, view: THREE.Frustum, reach: number, far: number): number {
    if (this.items.length > this.cap) { while (this.cap < this.items.length) this.cap *= 2; this.dispose(); this.mesh = this.make(); }
    let n = 0; const mat = this.mesh.instanceMatrix.array as Float32Array, g = this.mesh.geometry, A = g.attributes.iA!.array as Float32Array, B = g.attributes.iB!.array as Float32Array, T = g.attributes.iTex!.array as Float32Array, sphere = new THREE.Sphere();
    for (const i of this.items) {
      if (i.hidden) continue; const d = Math.hypot(i.x - cam.x, i.y - cam.y, i.z - cam.z) - i.r; if (d > far || d > (i.r * reach + 12) * this.range) continue;
      // Things behind the camera still cast shadows when they are close.
      if (d > 30) { sphere.center.set(i.x, i.y, i.z); sphere.radius = i.r + 4; if (!view.intersectsSphere(sphere)) continue; }
      i.m.toArray(mat, n * 16); i.a.toArray(A, n * 3); i.b.toArray(B, n * 3); T[n] = i.tex; n++;
    }
    this.mesh.count = n; this.mesh.visible = n > 0; this.mesh.instanceMatrix.needsUpdate = true; for (const k of ["iA", "iB", "iTex"]) g.attributes[k]!.needsUpdate = true; this.dirty = false; return n;
  }
  dispose(): void { this.parent.remove(this.mesh); this.mesh.geometry.dispose(); this.mesh.dispose(); }
}

/** A tuft of flat blades: cheap enough to cover the ground around the player. */
export function tuftGeometry(): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], tone: number[] = [], glow: number[] = []; for (let i = 0; i < 6; i++) { const t = i * 2.399, r = 0.05 + (i % 3) * 0.08, x = Math.cos(t) * r, z = Math.sin(t) * r, h = 0.2 + ((i * 7) % 5) * 0.045, w = 0.032, c = Math.cos(t * 1.7), s = Math.sin(t * 1.7); pos.push(x - c * w, -0.03, z - s * w, x + c * w, -0.03, z + s * w, x + Math.cos(t) * 0.1, h, z + Math.sin(t) * 0.1); for (let k = 0; k < 3; k++) { nor.push(0, 1, 0); tone.push(1, 1, 1, k === 2 ? 2 : 1); glow.push(0); } }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute("tone", new THREE.Float32BufferAttribute(tone, 4)); g.setAttribute("glow", new THREE.Float32BufferAttribute(glow, 1)); g.computeBoundingSphere(); return g;
}
