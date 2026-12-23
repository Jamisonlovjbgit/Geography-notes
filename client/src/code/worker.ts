/** Player scripts run here, in their own thread, inside an interpreter that has no way to reach the page or the network. */
import { ScriptRuntime, type PlayerState, type RuntimeMessage } from "../../../shared/script/runtime.ts";
import type { ObjectData } from "../../../shared/world/objects.ts";
export type ToWorker = { t: "world"; objects: ObjectData[]; shared: boolean } | { t: "set"; objects: ObjectData[] } | { t: "del"; ids: string[] } | { t: "tick"; dt: number; hour: number; players: PlayerState[] } | { t: "event"; id: string; name: "on_interact" | "on_player_touch"; player: string } | { t: "restart"; id: string } | { t: "watch"; id: string; on: boolean; breakpoints: number[]; trace: boolean } | { t: "pause"; id: string } | { t: "resume"; id: string; step: boolean };
let rt: ScriptRuntime, out: RuntimeMessage[] = [], watched = ""; const objects = new Map<string, ObjectData>();
const start = (o: ObjectData) => { const s = o.props.script; if (s && !s.off && typeof s.src === "string") rt.start(o.id, s.src.slice(0, 24000), watched === o.id); else rt.stop(o.id); };
const send = () => { if (out.length) { postMessage(out); out = []; } };
onmessage = ({ data: m }: MessageEvent<ToWorker>) => {
  switch (m.t) {
    case "world": objects.clear(); rt = new ScriptRuntime((x) => out.push(x), { shared: m.shared }); for (const o of m.objects) { objects.set(o.id, o); rt.setObject(o); } for (const o of m.objects) if (o.props.script) start(o); break;
    case "set": for (const o of m.objects) { const old = objects.get(o.id); objects.set(o.id, o); if (JSON.stringify(old?.props.script) !== JSON.stringify(o.props.script) || !old) { if (old?.props.script) rt.stop(o.id); rt.setObject(o); start(o); } else { const run = !!o.props.script && !o.props.script.off; if (run) rt.stop(o.id); rt.setObject(o); if (run) start(o); } } break;
    case "del": for (const id of m.ids) { objects.delete(id); rt.removeObject(id); } break;
    case "tick": rt.setPlayers(m.players); rt.tick(m.dt, m.hour); postMessage("ok"); break;
    case "event": rt.event(m.id, m.name, m.player); break;
    case "restart": { const o = objects.get(m.id); if (o) { rt.stop(m.id); start(o); } break; }
    case "watch": watched = m.on ? m.id : ""; rt.setWatched(m.id, m.on, m.breakpoints, m.trace); break;
    case "pause": rt.pause(m.id); break; case "resume": rt.resume(m.id, m.step); break;
  } send();
};
