/**
 * Direct audio between people. On an island it gets quieter with distance; in a club's voice channel everyone is
 * equally loud. Off until switched on.
 */
import { signal, type Signal } from "@preact/signals";
import { wake } from "./audio.ts";
export const voiceOn = signal(false), talkers = signal<Set<number>>(new Set());
interface Call { pc: RTCPeerConnection; gain: GainNode | null; ear: AnalyserNode | null; volume: number; polite: boolean; making: boolean }
export class Voice {
  private calls = new Map<number, Call>(); private mic: MediaStream | null = null; private others = new Set<number>(); private send: (to: number, data: unknown) => void; private me: () => number; private on: Signal<boolean>; private who: Signal<Set<number>>; private own: AnalyserNode | null = null;
  constructor(me: () => number, send: (to: number, data: unknown) => void, on = voiceOn, who = talkers) { this.me = me; this.send = send; this.on = on; this.who = who; }
  async start(): Promise<void> { this.mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); this.own = ear(this.mic); this.on.value = true; for (const id of this.others) this.call(id); }
  stop(): void { this.mic?.getTracks().forEach((t) => t.stop()); this.mic = null; this.own = null; this.on.value = false; for (const id of [...this.calls.keys()]) this.end(id); }
  present(id: number, on: boolean): void { if (id === this.me()) return; if (on) this.others.add(id); else { this.others.delete(id); this.end(id); } this.who.value = new Set(this.others); if (on && this.mic) this.call(id); }
  reset(): void { this.others.clear(); this.who.value = new Set(); for (const id of [...this.calls.keys()]) this.end(id); }
  /** Keeps the connection but sends silence. */
  mute(on: boolean): void { for (const t of this.mic?.getTracks() ?? []) t.enabled = !on; }
  /** Whether somebody is making a sound right now; without a number, whether you are. */
  loud(id?: number): boolean { const a = id === undefined ? this.own : this.calls.get(id)?.ear; if (!a) return false; const d = new Uint8Array(a.fftSize); a.getByteTimeDomainData(d); let sum = 0; for (const v of d) sum += (v - 128) ** 2; return Math.sqrt(sum / d.length) > 3; }
  /** Who is really connected, for the interface and the tests. */
  connected(): number[] { return [...this.calls].filter(([, c]) => c.pc.connectionState === "connected").map(([id]) => id); }
  private call(id: number): Call {
    let c = this.calls.get(id); if (c) return c; const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] }); c = { pc, gain: null, ear: null, volume: 1, polite: this.me() > id, making: false }; this.calls.set(id, c); const call = c;
    pc.onnegotiationneeded = async () => { try { call.making = true; await pc.setLocalDescription(); this.send(id, { d: pc.localDescription }); } catch { /* the other side will try */ } finally { call.making = false; } }; pc.onicecandidate = (e) => e.candidate && this.send(id, { c: e.candidate }); pc.onconnectionstatechange = () => { if (pc.connectionState === "failed") pc.restartIce(); };
    pc.ontrack = (e) => { const a = wake(); if (!a) return; const s = new MediaStream([e.track]), quiet = new Audio(); quiet.srcObject = s; quiet.muted = true; void quiet.play().catch(() => {}); call.gain = a.createGain(); call.gain.gain.value = call.volume; call.ear = ear(s); a.createMediaStreamSource(s).connect(call.gain).connect(a.destination); };
    for (const t of this.mic?.getTracks() ?? []) pc.addTrack(t, this.mic!); return c;
  }
  async signal(from: number, data: unknown): Promise<void> { if (!this.mic) return; const m = data as { d?: RTCSessionDescriptionInit; c?: RTCIceCandidateInit }, c = this.call(from); try { if (m.d) { const clash = m.d.type === "offer" && (c.making || c.pc.signalingState !== "stable"); if (clash && !c.polite) return; await c.pc.setRemoteDescription(m.d); if (m.d.type === "offer") { await c.pc.setLocalDescription(); this.send(from, { d: c.pc.localDescription }); } } else if (m.c) await c.pc.addIceCandidate(m.c); } catch { /* a late candidate is harmless */ } }
  hear(id: number, metres: number, muted: boolean): void { const c = this.calls.get(id); if (!c) return; c.volume = muted ? 0 : Math.max(0, 1 - Math.max(0, metres - 4) / 26) ** 1.5; if (c.gain) c.gain.gain.value = c.volume; }
  private end(id: number): void { const c = this.calls.get(id); if (c) { c.pc.close(); c.gain?.disconnect(); this.calls.delete(id); } }
}
function ear(s: MediaStream): AnalyserNode | null { const a = wake(); if (!a) return null; const n = a.createAnalyser(); n.fftSize = 512; a.createMediaStreamSource(s).connect(n); return n; }
