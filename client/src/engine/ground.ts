/** Draws the land and its water. Heights are read from the shared Land, never the other way round. */
import * as THREE from "three";
import { GROUND, type Land } from "../../../shared/world/land.ts";
import type { BiomeStyle } from "../../../shared/world/config.ts";
import { noise2, smooth } from "../../../shared/world/noise.ts";

const CHUNK = 32;
export class Ground {
  group = new THREE.Group(); private chunks: { mesh: THREE.Mesh; i: number; j: number }[] = []; private land: Land; private c: Record<string, THREE.Color>; private snow: number; heights: THREE.DataTexture; private material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true });
  /** The colour drawn at a grid point, so grass can match the ground it stands on. */
  tint = new Float32Array(0);
  constructor(land: Land, style: BiomeStyle) {
    this.tint = new Float32Array(land.n * land.n * 3); this.material.onBeforeCompile = (s) => { // fine mottling, so the ground is not a flat colour underfoot
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vWorldAt;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvWorldAt = position;");
      s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vWorldAt; float gh(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); } float gn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(gh(i), gh(i + vec2(1, 0)), f.x), mix(gh(i + vec2(0, 1)), gh(i + 1.0), f.x), f.y); }")
        .replace("#include <color_fragment>", "#include <color_fragment>\n{ float near = 1.0 / (1.0 + length(vViewPosition) * 0.03); float m = (gn(vWorldAt.xz * 0.6) - 0.5) * 0.16 + (gn(vWorldAt.xz * 3.7 + vWorldAt.y) - 0.5) * 0.15 * near + (gn(vWorldAt.xz * 15.0) - 0.5) * 0.12 * near * near; diffuseColor.rgb *= 1.0 + m; }"); };
    this.land = land; this.snow = style.snowLine; this.c = Object.fromEntries(Object.entries({ grass: style.grass, high: style.high, dry: style.dry, sand: style.sand, rock: style.rock, path: style.path, snow: "#f1f4f3", soil: "#8d6b4c", deep: "#6f8f86" }).map(([k, v]) => [k, new THREE.Color(v)]));
    const n = land.n; for (let j = 0; j < n - 1; j += CHUNK) for (let i = 0; i < n - 1; i += CHUNK) { const mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.material); mesh.receiveShadow = true; mesh.castShadow = true; this.chunks.push({ mesh, i, j }); this.group.add(mesh); }
    this.heights = new THREE.DataTexture(new Float32Array(n * n), n, n, THREE.RedFormat, THREE.FloatType); this.heights.minFilter = this.heights.magFilter = THREE.NearestFilter; this.update();
  }
  update(rect: readonly [number, number, number, number] = [0, 0, this.land.n - 1, this.land.n - 1]): void {
    (this.heights.image.data as unknown as Float32Array).set(this.land.height); this.heights.needsUpdate = true;
    for (const c of this.chunks) if (c.i <= rect[2] + 1 && c.i + CHUNK >= rect[0] - 1 && c.j <= rect[3] + 1 && c.j + CHUNK >= rect[1] - 1) this.build(c);
  }
  private build({ mesh, i: i0, j: j0 }: { mesh: THREE.Mesh; i: number; j: number }): void {
    const l = this.land, n = l.n, w = Math.min(CHUNK, n - 1 - i0) + 1, h = Math.min(CHUNK, n - 1 - j0) + 1, pos = new Float32Array(w * h * 3), col = new Float32Array(w * h * 3), index: number[] = [], c = new THREE.Color();
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const gi = i0 + i, gj = j0 + j, k = gj * n + gi, o = (j * w + i) * 3, y = l.height[k]!; pos[o] = gi * l.step - l.half; pos[o + 1] = y; pos[o + 2] = gj * l.step - l.half;
      const dx = (l.height[gj * n + Math.min(n - 1, gi + 1)]! - l.height[gj * n + Math.max(0, gi - 1)]!) / (2 * l.step), dz = (l.height[Math.min(n - 1, gj + 1) * n + gi]! - l.height[Math.max(0, gj - 1) * n + gi]!) / (2 * l.step), slope = Math.hypot(dx, dz), shade = noise2(77, gi * 0.31, gj * 0.31), g = l.ground[k]! || l.baseGround[k]!;
      if (g === GROUND.auto) { c.copy(this.c.grass!).lerp(this.c.dry!, smooth(0, 0.8, noise2(78, gi * 0.05, gj * 0.05)) * 0.75).lerp(this.c.high!, smooth(12, 40, y)); c.lerp(this.c.rock!, smooth(0.62, 0.95, slope)); c.lerp(this.c.sand!, 1 - smooth(1.15, 1.9, y + shade * 0.3)); c.lerp(this.c.deep!, 1 - smooth(-3.2, -0.6, y)); if (y > this.snow - 4) c.lerp(this.c.snow!, smooth(this.snow - 4, this.snow + 5, y + shade * 3) * (1 - smooth(1, 1.7, slope))); }
      else c.copy(this.c[["", "grass", "path", "sand", "rock", "snow", "soil"][g]!]!);
      c.offsetHSL(0, 0, shade * 0.018); c.toArray(col, o); c.toArray(this.tint, k * 3);
      // The same diagonal heightAt uses, so feet rest exactly on what is drawn.
      if (i < w - 1 && j < h - 1) { const a = j * w + i; index.push(a, a + w, a + 1, a + 1, a + w, a + w + 1); }
    }
    const geo = mesh.geometry; geo.setAttribute("position", new THREE.BufferAttribute(pos, 3)); geo.setAttribute("color", new THREE.BufferAttribute(col, 3)); geo.setIndex(index); geo.computeVertexNormals(); geo.computeBoundingSphere();
  }
  dispose(): void { for (const c of this.chunks) c.mesh.geometry.dispose(); this.heights.dispose(); this.material.dispose(); }
}

export class Water {
  group = new THREE.Group(); material: THREE.ShaderMaterial;
  constructor(land: Land, heights: THREE.Texture) {
    this.material = new THREE.ShaderMaterial({
      transparent: true, fog: true, uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 }, uHalf: { value: land.half }, uN: { value: land.n }, uSun: { value: new THREE.Vector3(0, 1, 0) }, uSunColor: { value: new THREE.Color() }, uSky: { value: new THREE.Color() }, uDeep: { value: new THREE.Color("#2a6a7c") }, uShallow: { value: new THREE.Color("#6fb8b4") }, uDay: { value: 1 } }]),
      vertexShader: `varying vec3 vAt; varying float vLevel; #include <fog_pars_vertex>
uniform float uTime; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vLevel = w.y; float d = length(w.xz); w.y += (sin(w.x * 0.11 + uTime * 0.7) + sin(w.z * 0.13 - uTime * 0.6)) * 0.06; vAt = w.xyz; vec4 mvPosition = viewMatrix * w; gl_Position = projectionMatrix * mvPosition;\n#include <fog_vertex>\n}`.replace("; #include", ";\n#include").replace("vertex>\nuniform", "vertex>\nuniform"),
      fragmentShader: `uniform sampler2D uHeights; uniform float uTime, uHalf, uN, uDay; uniform vec3 uSun, uSunColor, uSky, uDeep, uShallow; varying vec3 vAt; varying float vLevel;
#include <common>
#include <fog_pars_fragment>
float h(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); } float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + 1.0), f.x), f.y); }
float land(vec2 p) { vec2 g = (p + uHalf) / (2.0 * uHalf) * (uN - 1.0); if (g.x < 0.0 || g.y < 0.0 || g.x > uN - 1.01 || g.y > uN - 1.01) return -9.0; ivec2 i = ivec2(g); vec2 f = fract(g); float a = texelFetch(uHeights, i, 0).r, b = texelFetch(uHeights, i + ivec2(1, 0), 0).r, c = texelFetch(uHeights, i + ivec2(0, 1), 0).r, d = texelFetch(uHeights, i + 1, 0).r; return mix(mix(a, b, f.x), mix(c, d, f.x), f.y); }
void main() {
  float depth = vLevel - land(vAt.xz); if (depth < -0.12) discard;
  vec3 eye = normalize(cameraPosition - vAt); float away = length(cameraPosition - vAt), rough = 1.0 / (1.0 + away * 0.02); vec2 p = vAt.xz;
  float a = n(p * 0.35 + uTime * 0.22) + n(p * 0.9 - uTime * 0.3) * 0.5, b = n(p.yx * 0.4 - uTime * 0.2) + n(p.yx * 1.1 + uTime * 0.26) * 0.5; vec3 nrm = normalize(vec3((a - 0.75) * 0.28 * rough, 1.0, (b - 0.75) * 0.28 * rough));
  float fres = pow(1.0 - max(dot(eye, nrm), 0.0), 4.0) * 0.75 + 0.04; vec3 body = mix(uShallow, uDeep, smoothstep(0.2, 4.5, depth)) * (0.16 + 0.84 * uDay); vec3 col = mix(body, uSky, fres);
  col += uSunColor * pow(max(dot(nrm, normalize(eye + uSun)), 0.0), 220.0) * 1.6 * step(0.0, uSun.y);
  float edge = depth + sin(uTime * 0.9 + n(p * 0.2) * 7.0) * 0.12 + (n(p * 2.2 + uTime * 0.3) - 0.5) * 0.3, foam = (1.0 - smoothstep(0.08, 0.3, edge)) * 0.85 + smoothstep(0.86, 0.93, n(p * 1.6 + uTime * 0.12)) * (1.0 - smoothstep(0.5, 1.4, depth)) * 0.35; col = mix(col, vec3(0.95, 0.97, 0.95) * (0.25 + 0.75 * uDay), foam);
  gl_FragColor = vec4(col, max(foam, mix(0.62, 0.94, smoothstep(0.0, 3.0, depth))));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}` });
    this.material.uniforms.uHeights = { value: heights };
    const sea = new THREE.Mesh(new THREE.CircleGeometry(1600, 96).rotateX(-Math.PI / 2), this.material); sea.renderOrder = 1; this.group.add(sea);
    const inner = new THREE.Mesh(new THREE.PlaneGeometry(land.half * 2, land.half * 2, 60, 60).rotateX(-Math.PI / 2), this.material); inner.visible = false; this.group.add(inner);
    for (const w of land.water) { const m = new THREE.Mesh(new THREE.CircleGeometry(w.r, 40).rotateX(-Math.PI / 2), this.material); m.position.set(w.x, w.level, w.z); m.renderOrder = 2; this.group.add(m); }
  }
  dispose(): void { this.group.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); }); this.material.dispose(); }
}
/** The falls on the public island: a sheet of moving streaks between two levels. */
export function falls(from: readonly [number, number, number], to: readonly [number, number, number], width: number): THREE.Mesh {
  const rows = 14, pos: number[] = [], uv: number[] = [], index: number[] = [], dx = to[0] - from[0], dz = to[2] - from[2], l = Math.hypot(dx, dz), sx = (-dz / l) * width / 2, sz = (dx / l) * width / 2;
  for (let i = 0; i <= rows; i++) { const t = i / rows, out = Math.min(1, t * 1.25), y = from[1] + (to[1] - from[1]) * t * t * (1.2 - 0.2 * t); for (const s of [-1, 1]) { pos.push(from[0] + dx * out + sx * s, y, from[2] + dz * out + sz * s); uv.push(s * 0.5 + 0.5, t); } if (i < rows) { const a = i * 2; index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(index);
  return new THREE.Mesh(g, new THREE.ShaderMaterial({ side: THREE.DoubleSide, transparent: true, depthWrite: false, uniforms: { uTime: { value: 0 }, uDay: { value: 1 } }, vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }", fragmentShader: "uniform float uTime, uDay; varying vec2 vUv; float h(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); } void main() { float c = vUv.x * 13.0, s = h(vec2(floor(c), 1.0)), f = fract(vUv.y * (1.3 + s) - uTime * (0.9 + s * 0.6) + s * 7.0), streak = smoothstep(0.0, 0.3, f) * smoothstep(1.0, 0.6, f); float edge = smoothstep(0.0, 0.12, vUv.x) * smoothstep(1.0, 0.88, vUv.x); gl_FragColor = vec4(mix(vec3(0.5, 0.75, 0.8), vec3(0.97), streak * 0.8) * (0.2 + 0.8 * uDay), (0.55 + streak * 0.35) * edge);\n#include <colorspace_fragment>\n}" }));
}
