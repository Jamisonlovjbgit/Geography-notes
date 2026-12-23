/** Day, night and weather. Everybody works it out from the same clock, so nobody has to send it. */
import * as THREE from "three";
import { clamp, hash2, lerp, smooth } from "../../../shared/world/noise.ts";
import type { Biome } from "../../../shared/world/config.ts";

export const DAY_MINUTES = 30;
/** Night takes a fifth of the time, so most visits are in daylight. */
export const hourAt = (now: number) => { const p = (now / 60000 / DAY_MINUTES) % 1; return p < 0.8 ? 5.5 + (p / 0.8) * 15 : (20.5 + ((p - 0.8) / 0.2) * 9) % 24; };
export type Weather = "clear" | "cloudy" | "rain" | "snow" | "fog";
/** Weather holds for five minutes and is the same for everyone on an island. */
export function weatherAt(now: number, seed: number, biome: Biome): Weather { const r = hash2(seed & 0xffff, Math.floor(now / 300000) % 65536, 7); if (r < 0.5) return "clear"; if (r < 0.76) return "cloudy"; if (r < 0.9) return biome === "frost" ? "snow" : biome === "dune" ? "clear" : "rain"; return "fog"; }

const K = (h: number, zenith: string, horizon: string, sun: string, power: number, ambient: number) => ({ h, zenith: new THREE.Color(zenith), horizon: new THREE.Color(horizon), sun: new THREE.Color(sun), power, ambient });
const KEYS = [K(0, "#14233c", "#2c4058", "#b9cbe6", 1.1, 1.7), K(4.8, "#1f2f4c", "#4d566c", "#bccae2", 1.1, 1.6), K(6.2, "#5a7fa5", "#f0b98d", "#ffc58f", 1.5, 0.75), K(8, "#4a90c9", "#c9e2ea", "#ffedcf", 2.7, 1.05), K(12.5, "#3a86c8", "#bfe0ee", "#fff6e4", 3.1, 1.15), K(16.5, "#478dc4", "#d5e2dc", "#ffeac2", 2.8, 1.05), K(18.6, "#5b6f9c", "#f2a873", "#ffa866", 1.7, 0.75), K(20, "#22335a", "#6d6478", "#bccae2", 1.1, 1.5), K(24, "#14233c", "#2c4058", "#b9cbe6", 1.1, 1.7)];

export class Sky {
  group = new THREE.Group(); sun = new THREE.DirectionalLight("#ffffff", 3); hemi = new THREE.HemisphereLight("#dbe9f2", "#8f8a72", 1); dome: THREE.Mesh; fog = new THREE.Fog("#cfe0e2", 90, 700); day = 1; hour = 12; direction = new THREE.Vector3(); zenith = new THREE.Color(); horizon = new THREE.Color(); private u: Record<string, THREE.IUniform>; private drops: THREE.LineSegments; private flakes: THREE.Points; private wet = 0; private cloud = 0.3; private mist = 0; far = 700;
  constructor(shadow: number) {
    this.sun.castShadow = shadow > 0; this.sun.shadow.mapSize.set(shadow || 512, shadow || 512); const c = this.sun.shadow.camera; c.left = c.bottom = -58; c.right = c.top = 58; c.near = 1; c.far = 320; this.sun.shadow.bias = -0.0006; this.sun.shadow.normalBias = 0.06;
    this.u = { uZenith: { value: this.zenith }, uHorizon: { value: this.horizon }, uSun: { value: this.direction }, uSunColor: { value: new THREE.Color() }, uTime: { value: 0 }, uCloud: { value: 0.3 }, uNight: { value: 0 } };
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1900, 32, 16), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, depthTest: false, uniforms: this.u, vertexShader: "varying vec3 vDir; void main() { vDir = position; vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }",
      fragmentShader: `uniform vec3 uZenith, uHorizon, uSun, uSunColor; uniform float uTime, uCloud, uNight; varying vec3 vDir;
float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); } float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + 1.0), f.x), f.y); }
float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * n(p); p = p * 2.03 + 7.1; a *= 0.5; } return s; }
void main() { vec3 d = normalize(vDir); float up = max(d.y, 0.0); vec3 c = mix(uHorizon, uZenith, pow(up, 0.55)); float s = max(dot(d, uSun), 0.0);
  c += uSunColor * (pow(s, 7.0) * 0.12 + pow(s, 90.0) * 0.22) * (1.0 - uNight * 0.8); c = mix(c, uSunColor * 1.25, smoothstep(0.99925, 0.9996, s));
  if (uNight > 0.01 && d.y > 0.0) { vec2 q = d.xz / (d.y + 0.35) * 90.0; float r = h(floor(q)); vec2 f = fract(q) - 0.5; c += vec3(0.85, 0.9, 1.0) * step(0.985, r) * smoothstep(0.22, 0.0, length(f)) * uNight * (0.6 + 0.4 * sin(uTime * 2.0 + r * 900.0)) * smoothstep(0.02, 0.25, d.y); }
  if (d.y > 0.015) { vec2 q = d.xz / (d.y + 0.12) * 1.15 + uTime * 0.006; float k = fbm(q), cover = smoothstep(0.72 - uCloud * 0.42, 0.92 - uCloud * 0.34, k), lit = fbm(q + uSun.xz * 0.16); vec3 white = mix(uHorizon * 0.75 + 0.22, vec3(1.0), 0.6) * (1.0 - uNight * 0.86); c = mix(c, mix(white, white * mix(vec3(0.72, 0.76, 0.82), uSunColor, 0.15), smoothstep(0.35, 0.8, lit)), cover * smoothstep(0.015, 0.16, d.y) * 0.9); }
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}` })); this.dome.frustumCulled = false; this.dome.renderOrder = -10;
    const p = new Float32Array(900 * 6), q = new Float32Array(1100 * 3); for (let i = 0; i < 900; i++) { const x = (Math.random() - 0.5) * 50, y = Math.random() * 26, z = (Math.random() - 0.5) * 50; p.set([x, y, z, x + 0.03, y + 0.6, z], i * 6); } for (let i = 0; i < q.length; i++) q[i] = i % 3 === 1 ? Math.random() * 26 : (Math.random() - 0.5) * 60;
    this.drops = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(p, 3)), new THREE.LineBasicMaterial({ color: "#c7d8e2", transparent: true, opacity: 0.4 })); this.flakes = new THREE.Points(new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(q, 3)), new THREE.PointsMaterial({ color: "#ffffff", size: 0.13, transparent: true, opacity: 0.9 }));
    for (const o of [this.drops, this.flakes]) { o.frustumCulled = false; o.visible = false; } this.group.add(this.dome, this.sun, this.sun.target, this.hemi, this.drops, this.flakes);
  }
  update(hour: number, weather: Weather, cam: THREE.Vector3, time: number, dt: number, focus = cam): void {
    this.hour = hour; const i = Math.max(1, KEYS.findIndex((k) => k.h >= hour)), a = KEYS[i - 1]!, b = KEYS[i]!, t = clamp((hour - a.h) / (b.h - a.h), 0, 1), k = 1 - Math.exp(-dt * 0.5);
    this.cloud += ((weather === "clear" ? 0.32 : weather === "cloudy" ? 0.85 : 1) - this.cloud) * k; this.wet += ((weather === "rain" || weather === "snow" ? 1 : 0) - this.wet) * k; this.mist += ((weather === "fog" ? 1 : weather === "rain" || weather === "snow" ? 0.35 : 0) - this.mist) * k;
    this.day = smooth(5.2, 7.4, hour) * (1 - smooth(18.4, 20, hour)); const grey = clamp((this.cloud - 0.4) * 1.1, 0, 0.62), over = new THREE.Color("#a9b6bb").multiplyScalar(0.12 + 0.88 * this.day);
    this.zenith.lerpColors(a.zenith, b.zenith, t).lerp(over, grey); this.horizon.lerpColors(a.horizon, b.horizon, t).lerp(over, grey * 0.9); this.sun.color.lerpColors(a.sun, b.sun, t); this.u.uSunColor!.value.copy(this.sun.color); this.sun.intensity = lerp(a.power, b.power, t) * (1 - grey * 0.85); this.hemi.intensity = lerp(a.ambient, b.ambient, t) * (1 + grey * 0.3); this.hemi.color.copy(this.horizon).lerp(this.zenith, 0.35).lerp(new THREE.Color("#ffffff"), 0.25);
    // The sun crosses from east to west; at night the moon takes its place on the same path.
    const night = hour < 5.6 || hour > 19.4, turn = night ? ((hour + 24 - 19.4) % 24) / 10.2 : (hour - 5.6) / 13.8, el = Math.sin(clamp(turn, 0, 1) * Math.PI); this.direction.set(Math.cos(turn * Math.PI), Math.max(0.09, el) * 1.05, 0.42).normalize(); this.sun.position.copy(focus).addScaledVector(this.direction, 150); this.sun.target.position.copy(focus);
    // Move the shadow in whole pixels, so its edges do not crawl while walking.
    const px = 116 / this.sun.shadow.mapSize.x; for (const v of [this.sun.position, this.sun.target.position]) { v.x = Math.round(v.x / px) * px; v.y = Math.round(v.y / px) * px; v.z = Math.round(v.z / px) * px; }
    this.u.uTime!.value = time; this.u.uCloud!.value = this.cloud; this.u.uNight!.value = 1 - this.day; this.fog.color.copy(this.horizon); this.fog.far = lerp(this.far, 130, this.mist); this.fog.near = lerp(this.far * 0.16, 8, this.mist); this.dome.position.copy(cam);
    this.drops.visible = weather !== "snow" && this.wet > 0.05; this.flakes.visible = weather === "snow" && this.wet > 0.05; (this.drops.material as THREE.LineBasicMaterial).opacity = 0.4 * this.wet; for (const [o, speed] of [[this.drops, 19], [this.flakes, 1.7]] as const) if (o.visible) o.position.set(cam.x + (speed < 5 ? Math.sin(time * 0.4) * 2 : 0), cam.y - 11 - ((time * speed) % 13) + 6, cam.z);
  }
}
