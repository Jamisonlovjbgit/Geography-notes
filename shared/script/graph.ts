/** Visual programs. A graph is checked, then written out as the same Python the other editors use. */
export type Port = "flow" | "value";
export interface NodeType { id: string; label: string; group: "Events" | "Logic" | "Values" | "Actions"; in: { name: string; port: Port; def?: string }[]; out: { name: string; port: Port }[]; fields?: { name: string; def: string; options?: string[] }[]; about: string }
export interface GraphNode { id: string; type: string; x: number; y: number; fields: Record<string, string> }
export interface GraphLink { from: [string, string]; to: [string, string] }
export interface Graph { nodes: GraphNode[]; links: GraphLink[] }

const flow = (name = "do") => ({ name, port: "flow" as const }), value = (name: string, def?: string) => ({ name, port: "value" as const, ...(def === undefined ? {} : { def }) });
const event = (id: string, label: string, about: string, outs: string[] = []): NodeType => ({ id, label, group: "Events", in: [], out: [flow(), ...outs.map((o) => value(o))], about });
const action = (id: string, label: string, about: string, ins: [string, string][], fields?: NodeType["fields"]): NodeType => ({ id, label, group: "Actions", in: [flow("run"), ...ins.map(([n, d]) => value(n, d))], out: [flow("then")], about, ...(fields ? { fields } : {}) });
export const NODE_TYPES: NodeType[] = [
  event("on_start", "When it starts", "Runs once."), event("on_interact", "When used", "Someone pressed the interact key.", ["player"]), event("on_player_enter", "When someone comes near", "Inside the zone.", ["player"]), event("on_player_exit", "When someone leaves", "Left the zone.", ["player"]), event("on_player_touch", "When touched", "A player bumped into it.", ["player"]), event("on_message", "When a message arrives", "Sent by another object.", ["name", "data"]), event("on_timer", "When a timer ends", "Set by the timer action.", ["name"]),
  { id: "if", label: "If", group: "Logic", in: [flow("run"), value("condition", "True")], out: [flow("yes"), flow("no"), flow("then")], about: "Chooses a path." },
  { id: "repeat", label: "Repeat", group: "Logic", in: [flow("run"), value("times", "3")], out: [flow("each"), flow("then")], about: "Runs a path several times." },
  { id: "wait", label: "Wait", group: "Logic", in: [flow("run"), value("seconds", "1")], out: [flow("then")], about: "Pauses here." },
  { id: "compare", label: "Compare", group: "Logic", in: [value("a", "0"), value("b", "0")], out: [value("result")], fields: [{ name: "op", def: "==", options: ["==", "!=", "<", ">", "<=", ">="] }], about: "True or False." },
  { id: "both", label: "And / or", group: "Logic", in: [value("a", "True"), value("b", "True")], out: [value("result")], fields: [{ name: "op", def: "and", options: ["and", "or"] }], about: "Joins two conditions." }, { id: "not", label: "Not", group: "Logic", in: [value("a", "True")], out: [value("result")], about: "Turns True into False." },
  { id: "number", label: "Number", group: "Values", in: [], out: [value("value")], fields: [{ name: "value", def: "1" }], about: "A number." }, { id: "text", label: "Text", group: "Values", in: [], out: [value("value")], fields: [{ name: "value", def: "Hello" }], about: "Some words." },
  { id: "get", label: "Read variable", group: "Values", in: [], out: [value("value")], fields: [{ name: "name", def: "count" }], about: "A value stored earlier. Starts at 0." }, { id: "math", label: "Calculate", group: "Values", in: [value("a", "0"), value("b", "0")], out: [value("result")], fields: [{ name: "op", def: "+", options: ["+", "-", "*", "/", "%"] }], about: "Works out a number." },
  { id: "random", label: "Random number", group: "Values", in: [value("from", "1"), value("to", "6")], out: [value("value")], about: "A whole number between two others." }, { id: "night", label: "Is it night?", group: "Values", in: [], out: [value("result")], about: "True after dark." }, { id: "player_name", label: "Player's name", group: "Values", in: [value("player")], out: [value("name")], about: "From an event's player." },
  { id: "set", label: "Store variable", group: "Values", in: [flow("run"), value("value", "0")], out: [flow("then")], fields: [{ name: "name", def: "count" }], about: "Remembers a value." },
  action("move", "Move", "Slides by this much.", [["x", "0"], ["y", "1"], ["z", "0"], ["seconds", "1"]]), action("turn", "Turn", "Turns by some degrees.", [["degrees", "90"], ["seconds", "1"]]), action("color", "Change colour", "A name or a code.", [["color", '"red"']]), action("scale", "Change size", "1 is normal.", [["size", "1.5"]]),
  action("show", "Show", "Makes it visible.", []), action("hide", "Hide", "Makes it invisible.", []), action("light", "Switch light", "True is on.", [["on", "True"]]), action("solid", "Solid", "Whether players bump into it.", [["yes", "True"]]), action("say", "Tell player", "A note only they see.", [["player", ""], ["text", '"Hello"']]), action("teleport", "Teleport player", "Moves them there.", [["player", ""], ["x", "0"], ["y", "10"], ["z", "0"]]),
  action("label", "Show text", "On a sign or board.", [["text", '"Hello"']]), action("sound", "Play sound", "From this object.", [], [{ name: "name", def: "chime", options: ["click", "chime", "pop", "whoosh", "buzz", "door", "coin"] }]), action("animate", "Animate", "A short movement.", [], [{ name: "name", def: "bounce", options: ["bounce", "spin", "shake", "pulse"] }]), action("send", "Send message", "To every script here.", [["name", '"button"'], ["data", "0"]]), action("timer", "Start timer", "Calls the timer event.", [["seconds", "5"], ["name", '"timer"']]), action("print", "Print", "To the console.", [["value", '"Hello"']]),
];
const TYPES = new Map(NODE_TYPES.map((t) => [t.id, t]));
export interface GraphProblem { node: string; message: string }

export function checkGraph(g: Graph): GraphProblem[] {
  const out: GraphProblem[] = [], nodes = new Map(g.nodes.map((n) => [n.id, n]));
  if (g.nodes.length > 150) out.push({ node: g.nodes[150]!.id, message: "A graph can have 150 nodes." });
  for (const n of g.nodes) {
    const t = TYPES.get(n.type); if (!t) { out.push({ node: n.id, message: "This node type does not exist." }); continue; }
    for (const p of t.in) if (p.port === "value" && !p.def && !g.links.some((l) => l.to[0] === n.id && l.to[1] === p.name)) out.push({ node: n.id, message: `Connect something to "${p.name}".` });
    if (t.group === "Actions" && !g.links.some((l) => l.to[0] === n.id && l.to[1] === "run")) out.push({ node: n.id, message: "Nothing leads here, so this never runs." });
    if ((n.type === "get" || n.type === "set") && !/^[A-Za-z_]\w{0,30}$/.test(n.fields.name ?? "")) out.push({ node: n.id, message: "A variable name is letters, digits and _." });
    if (n.type === "number" && !Number.isFinite(Number(n.fields.value || "x"))) out.push({ node: n.id, message: "This is not a number." });
  }
  for (const l of g.links) { const a = TYPES.get(nodes.get(l.from[0])?.type ?? "")?.out.find((p) => p.name === l.from[1]), b = TYPES.get(nodes.get(l.to[0])?.type ?? "")?.in.find((p) => p.name === l.to[1]); if (!a || !b || a.port !== b.port) out.push({ node: l.to[0], message: "A connection does not fit here." }); }
  const state = new Map<string, number>(), visit = (id: string): boolean => { if (state.get(id) === 1) return true; if (state.get(id) === 2) return false; state.set(id, 1); const loop = g.links.some((l) => l.from[0] === id && visit(l.to[0])); state.set(id, 2); return loop; };
  for (const n of g.nodes) if (visit(n.id)) { out.push({ node: n.id, message: "These nodes lead back to themselves. Use Repeat for loops." }); break; }
  return out;
}

export function compileGraph(g: Graph): string {
  const problems = checkGraph(g).filter((p) => !p.message.startsWith("Nothing leads")); if (problems.length) throw new Error(problems[0]!.message);
  const nodes = new Map(g.nodes.map((n) => [n.id, n])), quote = (s: string) => JSON.stringify(s), names = [...new Set(g.nodes.filter((n) => n.type === "set" || n.type === "get").map((n) => n.fields.name!))], out: string[] = []; let size = 0;
  const args = (e: GraphNode) => TYPES.get(e.type)!.out.filter((p) => p.port === "value").map((p) => p.name);
  const input = (n: GraphNode, name: string): string => { if (++size > 4000) throw new Error("This graph is too tangled to run."); const l = g.links.find((x) => x.to[0] === n.id && x.to[1] === name); return l ? read(nodes.get(l.from[0])!, l.from[1]) : (n.fields[name] !== undefined && n.fields[name] !== "" ? literal(n.fields[name]!) : TYPES.get(n.type)!.in.find((p) => p.name === name)!.def!); };
  const literal = (s: string) => (/^-?\d+(\.\d+)?$/.test(s) || s === "True" || s === "False" ? s : quote(s));
  const read = (n: GraphNode, port: string): string => { const f = n.fields; switch (n.type) { case "number": return String(Number(f.value)); case "text": return quote(f.value ?? ""); case "get": return f.name!; case "compare": case "math": case "both": return `(${input(n, "a")} ${TYPES.get(n.type)!.fields![0]!.options!.includes(f.op!) ? f.op : TYPES.get(n.type)!.fields![0]!.def} ${input(n, "b")})`; case "not": return `(not ${input(n, "a")})`; case "random": return `random.randint(${input(n, "from")}, ${input(n, "to")})`; case "night": return "world.is_night()"; case "player_name": return `${input(n, "player")}.name`; default: return port; } };
  const follow = (n: GraphNode, port: string, pad: string): string[] => { const lines = g.links.filter((l) => l.from[0] === n.id && l.from[1] === port).flatMap((l) => run(nodes.get(l.to[0])!, pad)); return lines; };
  const run = (n: GraphNode, pad: string): string[] => {
    const i = (name: string) => input(n, name), f = n.fields, then = () => follow(n, "then", pad), body = (port: string) => { const b = follow(n, port, pad + "    "); return b.length ? b : [`${pad}    pass`]; };
    if (n.type === "if") { const no = follow(n, "no", pad + "    "); return [`${pad}if ${i("condition")}:`, ...body("yes"), ...(no.length ? [`${pad}else:`, ...no] : []), ...then()]; }
    if (n.type === "repeat") return [`${pad}for _ in range(int(${i("times")})):`, ...body("each"), ...then()];
    const line = ({ wait: () => `wait(${i("seconds")})`, set: () => `${f.name} = ${i("value")}`, move: () => `object.move(${i("x")}, ${i("y")}, ${i("z")}, ${i("seconds")})`, turn: () => `object.turn(${i("degrees")}, ${i("seconds")})`, color: () => `object.set_color(${i("color")})`, scale: () => `object.set_scale(${i("size")})`, show: () => "object.show()", hide: () => "object.hide()", light: () => `object.set_light(${i("on")})`, solid: () => `object.set_solid(${i("yes")})`, say: () => `${i("player")}.send_message(${i("text")})`, teleport: () => `${i("player")}.teleport(${i("x")}, ${i("y")}, ${i("z")})`, label: () => `object.set_text(${i("text")})`, sound: () => `object.play_sound(${quote(f.name ?? "chime")})`, animate: () => `object.play_animation(${quote(f.name ?? "bounce")})`, send: () => `world.send_message(${i("name")}, ${i("data")})`, timer: () => `world.set_timer(${i("seconds")}, ${i("name")})`, print: () => `print(${i("value")})` } as Record<string, () => string>)[n.type]!;
    return [pad + line(), ...then()];
  };
  if (g.nodes.some((n) => n.type === "random")) out.push("import random"); for (const n of names) out.push(`${n} = 0`);
  const events = Map.groupBy(g.nodes.filter((n) => TYPES.get(n.type)!.group === "Events"), (n) => n.type);
  for (const [type, list] of events) { const extra = type === "on_message" ? ["name", "data", "sender"] : args(list[0]!), body = list.flatMap((n) => follow(n, "do", "    ")); out.push("", `def ${type}(${extra.join(", ")}):`, ...(names.length ? [`    global ${names.join(", ")}`] : []), ...(body.length ? body : ["    pass"])); }
  return out.join("\n").trim() + "\n";
}
export const nodeType = (id: string) => TYPES.get(id);
