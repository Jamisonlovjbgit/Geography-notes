/** Proximity voice: direct audio between people on the same island, quieter with distance. Off until switched on. */
import { signal } from "@preact/signals";
import { wake } from "./audio.ts";
export const voiceOn = signal(false), talkers = signal<Set<number>>(new Set());
interface Call { pc: RTCPeerConnection; gain: GainNode | null; polite: boolean; making: boolean }
export class Voice {
  private calls = new Map<number, Call>(); private mic: MediaStream | null = null; private others = new Set<number>(); private send: (to: number, data: unknown) => void; private me: () => number;
  constructor(me: () => number, send: (to: number, data: unknown) => void) { this.me = me; this.send = send; }
  async start(): Promise<void> { this.mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); voiceOn.value = true; for (const id of this.others) this.call(id); }
  stop(): void { this.mic?.getTracks().forEach((t) => t.stop()); this.mic = null; voiceOn.value = false; for (const id of [...this.calls.keys()]) this.end(id); }
  present(id: number, on: boolean): void { if (id === this.me()) return; if (on) this.others.add(id); else { this.others.delete(id); this.end(id); } talkers.value = new Set(this.others); if (on && this.mic) this.call(id); }
  reset(): void { this.others.clear(); talkers.value = new Set(); for (const id of [...this.calls.keys()]) this.end(id); }
  private call(id: number): Call {
    let c = this.calls.get(id); if (c) return c; const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] }); c = { pc, gain: null, polite: this.me() > id, making: false }; this.calls.set(id, c); const call = c;
    pc.onnegotiationneeded = async () => { try { call.making = true; await pc.setLocalDescription(); this.send(id, { d: pc.localDescription }); } catch { /* the other side will try */ } finally { call.making = false; } }; pc.onicecandidate = (e) => e.candidate && this.send(id, { c: e.candidate }); pc.onconnectionstatechange = () => { if (pc.connectionState === "failed") pc.restartIce(); };
    pc.ontrack = (e) => { const a = wake(); if (!a) return; const s = new MediaStream([e.track]), quiet = new Audio(); quiet.srcObject = s; quiet.muted = true; void quiet.play().catch(() => {}); call.gain = a.createGain(); a.createMediaStreamSource(s).connect(call.gain).connect(a.destination); };
    for (const t of this.mic?.getTracks() ?? []) pc.addTrack(t, this.mic!); return c;
  }
  async signal(from: number, data: unknown): Promise<void> { if (!this.mic) return; const m = data as { d?: RTCSessionDescriptionInit; c?: RTCIceCandidateInit }, c = this.call(from); try { if (m.d) { const clash = m.d.type === "offer" && (c.making || c.pc.signalingState !== "stable"); if (clash && !c.polite) return; await c.pc.setRemoteDescription(m.d); if (m.d.type === "offer") { await c.pc.setLocalDescription(); this.send(from, { d: c.pc.localDescription }); } } else if (m.c) await c.pc.addIceCandidate(m.c); } catch { /* a late candidate is harmless */ } }
  hear(id: number, metres: number, muted: boolean): void { const c = this.calls.get(id); if (c?.gain) c.gain.gain.value = muted ? 0 : Math.max(0, 1 - Math.max(0, metres - 4) / 26) ** 1.5; }
  private end(id: number): void { const c = this.calls.get(id); if (c) { c.pc.close(); c.gain?.disconnect(); this.calls.delete(id); } }
}
