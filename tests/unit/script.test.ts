import { describe, expect, it } from "vitest";
import { API, EVENTS, ScriptRuntime, type RuntimeMessage } from "../../shared/script/runtime.ts";
import { Interpreter } from "../../shared/script/interpreter.ts";
import { parse } from "../../shared/script/parser.ts";
import { TEMPLATES } from "../../shared/script/templates.ts";
import { checkGraph, compileGraph, NODE_TYPES, type Graph } from "../../shared/script/graph.ts";
import type { ObjectData } from "../../shared/world/objects.ts";

function run(src: string, budget = 200000): string {
  const out: string[] = [];
  try { const it = new Interpreter(src, new Map(), (t) => out.push(t)); it.budget = budget; for (const s of it.run()) if ("wait" in s) out.push(`<wait ${s.wait}>`); } catch (e) { out.push(`! ${(e as { line: number }).line}: ${(e as Error).message}`); }
  return out.join("|");
}
const obj = (id: string, over: Partial<ObjectData> = {}): ObjectData => ({ id, kind: "cube", pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1], a: "#ffffff", b: "#000000", finish: 0, props: {}, by: "ada", ...over });
function world(options: { shared?: boolean } = {}) {
  const log: RuntimeMessage[] = []; let n = 0; const rt = new ScriptRuntime((m) => log.push(m), { ...options, newId: () => `new-${++n}` });
  rt.setPlayers([{ id: "p1", name: "Ada", pos: [100, 0, 100] }]);
  const state = (id: string) => log.filter((m) => m.t === "state" && m.id === id).at(-1) as Extract<RuntimeMessage, { t: "state" }> | undefined;
  const patch = (id: string) => Object.assign({}, ...log.flatMap((m) => (m.t === "patch" ? m.list.filter((p) => p[0] === id).map((p) => p[1]) : [])));
  const errors = () => log.filter((m) => m.t === "log" && m.level === "error").map((m) => (m as { text: string }).text);
  return { rt, log, state, patch, errors, tick: (seconds: number, hour = 12) => { for (let t = 0; t < seconds - 1e-9; t += 0.05) rt.tick(0.05, hour); } };
}

describe("the language", () => {
  it.each([
    ["print(1 + 2 * 3 ** 2, 7 // 2, -7 // 2, -7 % 3, 2 ** -1)", "19 3 -4 2 0.5"], ["print(1 < 2 < 3, not 1, 1 and 0 or 'x', 3 in [1,3], 'a' not in 'cat')", "True False x True False"],
    ["a, (b, c) = 1, (2, 3)\na, b = b, a\nprint(a, b, c)", "2 1 3"], ["x = [i * i for i in range(6) if i % 2]\nprint(x, x[-1], x[::-1], x[1:])", "[1, 9, 25] 25 [25, 9, 1] [9, 25]"],
    ["d = {'a': 1, (1, 2): [3]}\nd['b'] = 2\nprint(d, len(d), d.get('z', 9), 'a' in d)\nfor k, v in d.items():\n    print(k, v)", "{'a': 1, (1, 2): [3], 'b': 2} 3 9 True|a 1|(1, 2) [3]|b 2"],
    ["def f(a, b=2, *_):\n    pass", "! 1: * and ** parameters are not available here."], ["def f(a, b=2):\n    return a * b\nprint(f(3), f(3, b=5), (lambda x: x + 1)(4))", "6 15 5"],
    ["def make():\n    n = 0\n    def up():\n        nonlocal n\n        n += 1\n        return n\n    return up\nu = make()\nu()\nprint(u())", "2"], ["n = 5\nwhile n:\n    n -= 1\n    if n == 3: continue\n    if n == 1: break\n    print(n)", "4|2"],
    ["name = 'Ada'\nprint(f'{name!r}')", "! 2: \"!\" cannot be used here."], ["x = 3.14159\nprint(f'{x:.2f} {7:03d} {{ok}} {name}' if False else f'{x:.2f} {7:03d} {{ok}}')", "3.14 007 {ok}"],
    ["try:\n    1 / 0\nexcept Exception as e:\n    print('caught', e)\nfinally:\n    print('done')", "caught Nothing can be divided by zero.|done"], ["import math\nfrom random import randint as r\nprint(round(math.sin(math.pi / 2)), 1 <= r(1, 6) <= 6)", "1 True"],
    ["print('a,b'.split(','), '-'.join(['x', 'y']), 'Hi'.upper(), sorted([3, 1, 2], reverse=True), sum(range(5)), max(4, 9), round(2.5))", "['a', 'b'] x-y HI [3, 2, 1] 10 9 2"], ["print('start')\nwait(1.5)\nprint('end')", "start|<wait 1.5>|end"], ["if True:\n    x = 1\nelif x:\n    pass\nelse:\n    pass\nprint(x if x else 0, [1, 2] + [3], 'ab' * 2)", "1 [1, 2, 3] abab"],
  ])("%j", (src, want) => { expect(run(src)).toBe(want); });
  it.each([
    ["x = (1", 'A bracket was opened and never closed.'], ["if x\n    pass", 'Expected ":" but found the end of the line.'], ["if 1 = 1:\n    pass", 'Expected ":" but found "=".'], ["print(y)", '"y" has not been given a value yet. Check its spelling.'],
    ["  x = 1", "This line is indented but nothing above it needs that."], ["class A:\n    pass", "Classes are not available here. Use functions and dictionaries instead."], ["'a' + 1", "Text and a int cannot be added. Use str() or an f\"...\" text."], ["[1][5]", "There is no item 5: there are only 1."],
  ])("explains %j", (src, want) => { expect(run(src)).toContain(want); });
  it("reports the line an error is on", () => { expect(run("x = 1\n\ny = 2\nx.foo")).toMatch(/^! 4:/); });
});

describe("the sandbox", () => {
  it.each([["import os"], ["import js"], ["from sys import modules"], ["open('x')"], ["eval('1')"], ["exec('1')"], ["__import__('os')"], ["globals()"], ["''.__class__"], ["[].constructor"], ["(lambda: 0).__globals__"], ["{}.__proto__"], ["print.call"], ["fetch('http://x')"], ["process"], ["self"], ["constructor"], ["toString"], ["hasOwnProperty"]])("has no way out through %j", (src) => { expect(run(src)).toMatch(/^! /); });
  it.each([["while True: pass"], ["def f(): f()\nf()"], ["x = [0]\nwhile True: x = x + x"], ["x = 'a'\nwhile True: x += x"], ["x = []\nwhile True: x.append([0] * 5000)"], ["for i in range(10 ** 12): pass"], ["x = 9 ** 9 ** 9"], ["list(range(10 ** 9))"], ["d = {}\ni = 0\nwhile True:\n    d[i] = 'x' * 1000\n    i += 1"], ["'a'.replace('a', 'b' * 20000).replace('b', 'c' * 20000)"]])("stops %j quickly", (src) => {
    const start = performance.now(); expect(run(src, 5_000_000)).toMatch(/^! /); expect(performance.now() - start).toBeLessThan(6000);
  });
  it("cannot be caught and ignored when a limit is hit", () => { expect(run("while True:\n    try:\n        while True: pass\n    except:\n        pass", 5000)).toMatch(/ran for too long/); });
  it("refuses scripts nested deep enough to break the reader", () => { expect(() => parse("(".repeat(5000) + ")".repeat(5000))).toThrow(/nested too deeply/); });
});

describe("running on an island", () => {
  it("runs the documented events and changes the object", () => {
    const w = world(); w.rt.setObject(obj("a"));
    w.rt.start("a", "def on_start():\n    object.set_color('red')\ndef on_interact(player):\n    player.send_message('hi ' + player.name)\n    player.teleport(1, 2, 3)\n    object.set_position(1, 2, 3)\n    object.set_rotation(0, 90, 0)\n    object.set_scale(2)\n    object.play_sound('chime')\n    object.play_animation('spin')\n    object.hide()");
    w.rt.event("a", "on_interact", "p1"); w.tick(0.1);
    expect(w.patch("a")).toMatchObject({ a: "#c8453d", pos: [1, 2, 3], scale: [2, 2, 2], hidden: true }); expect(w.patch("a").rot[1]).toBeCloseTo(Math.PI / 2);
    expect(w.log).toContainEqual({ t: "say", player: "p1", text: "hi Ada" }); expect(w.log).toContainEqual({ t: "teleport", player: "p1", pos: [1, 2, 3] }); expect(w.log).toContainEqual({ t: "sound", id: "a", name: "chime" });
  });
  it("notices players coming near, touching and leaving", () => {
    const w = world(); w.rt.setObject(obj("a")); w.rt.start("a", "def on_player_enter(p): print('in')\ndef on_player_exit(p): print('out')\ndef on_player_touch(p): print('touch')");
    for (const x of [100, 3, 0.8, 0.8, 3, 100]) { w.rt.setPlayers([{ id: "p1", name: "Ada", pos: [x, 0, 0] }]); w.tick(0.05); }
    expect(w.log.filter((m) => m.t === "log").map((m) => (m as { text: string }).text)).toEqual(["in", "touch", "out"]);
  });
  it("lets objects talk, and keeps waiting functions apart", () => {
    const w = world(); w.rt.setObject(obj("a")); w.rt.setObject(obj("b", { pos: [50, 0, 0] }));
    w.rt.start("a", "def on_interact(p):\n    world.send_message('go', 5)"); w.rt.start("b", "def on_message(name, data, sender):\n    def inner(n):\n        wait(0.2)\n        return n\n    print(name, inner(data))");
    w.rt.event("a", "on_interact", "p1"); w.rt.event("a", "on_interact", "p1"); w.tick(0.5); expect(w.log.filter((m) => m.t === "log").map((m) => (m as { text: string }).text)).toEqual(["go 5", "go 5"]);
  });
  it("contains a failure to the script that caused it", () => {
    const w = world(); w.rt.setObject(obj("bad")); w.rt.setObject(obj("good"));
    w.rt.start("good", "n = 0\ndef on_update(dt):\n    global n\n    n += 1\n    object.set_position(n, 0, 0)"); w.rt.start("bad", "def on_update(dt):\n    while True: pass"); w.tick(0.5);
    expect(w.state("bad")!.state).toBe("error"); expect(w.errors()[0]).toMatch(/too long/); expect(w.patch("good").pos[0]).toBeGreaterThan(8);
  });
  it("limits what a script can ask for each second", () => {
    const w = world(); w.rt.setObject(obj("a")); w.rt.start("a", "def on_start():\n    for i in range(100): world.spawn_object('crate')"); expect(w.errors()[0]).toMatch(/25 created objects/);
    w.rt.start("a", "def on_update(dt):\n    for i in range(20): object.play_sound('pop')"); w.tick(0.5); expect(w.errors().at(-1)).toMatch(/too many sounds/); expect(w.log.filter((m) => m.t === "sound").length).toBeLessThanOrEqual(80);
  });
  it("only touches its author's things on the public island, and never the world's", () => {
    const w = world({ shared: true }); w.rt.setObject(obj("a")); w.rt.setObject(obj("b", { by: "ben", props: { name: "theirs" } })); w.rt.setObject(obj("c", { fixed: true, by: "ada", props: { name: "world" } })); w.rt.setObject(obj("d", { props: { name: "mine" } }));
    for (const [name, ok] of [["theirs", false], ["world", false], ["mine", true]] as const) { w.rt.start("a", `world.find_object('${name}').hide()`); expect(w.state("a")!.state, name).toBe(ok ? "running" : "error"); }
  });
  it("puts the object back when stopped, and takes away what it created", () => {
    const w = world(); w.rt.setObject(obj("a")); w.rt.start("a", "object.set_position(9, 9, 9)\nworld.spawn_object('crate')"); w.tick(0.05); w.rt.stop("a"); w.tick(0.05);
    expect(w.patch("a").pos).toEqual([0, 0, 0]); expect(w.log).toContainEqual({ t: "gone", ids: ["new-1"] });
  });
  it("pauses at breakpoints, steps, and shows variables", () => {
    const w = world(); w.rt.setObject(obj("a")); w.rt.start("a", "def on_interact(p):\n    x = 1\n    x = x + 1\n    print(x)", true); w.rt.setWatched("a", true, [3]); w.rt.event("a", "on_interact", "p1");
    expect(w.state("a")).toMatchObject({ state: "paused", line: 3 }); expect(w.state("a")!.variables).toContainEqual({ name: "x", type: "int", value: "1", local: true });
    w.rt.resume("a", true); expect(w.state("a")).toMatchObject({ state: "paused", line: 4 }); expect(w.state("a")!.variables).toContainEqual({ name: "x", type: "int", value: "2", local: true });
    w.rt.resume("a"); expect(w.log).toContainEqual({ t: "log", id: "a", level: "print", text: "2", line: 4 });
  });
  it("offers exactly the functions it documents", () => {
    const w = world(); w.rt.setObject(obj("a"));
    for (const f of API) { const src = f.owner === "" ? f.name : f.owner === "player" ? `world.get_players()[0].${f.name}` : `${f.owner}.${f.name}`; w.rt.start("a", src); expect(w.state("a")!.state, `${f.owner}.${f.name}`).toBe("running"); }
    w.rt.start("a", "object.nothing"); const listed = API.filter((a) => a.owner === "object").map((a) => a.name); for (const n of listed.slice(0, 5)) expect(w.errors().at(-1)).toContain(n);
  });
  it.each(TEMPLATES.map((t) => [t.id, t.src]))("ships a working %s template", (_, src) => {
    const w = world(); w.rt.setObject(obj("a")); w.rt.setPlayers([{ id: "p1", name: "Ada", pos: [0.7, 0, 0] }]); w.rt.start("a", src);
    w.tick(1); w.rt.event("a", "on_interact", "p1"); w.tick(12, 22); expect(w.errors()).toEqual([]); expect(w.log.some((m) => m.t !== "log" && m.t !== "state")).toBe(true);
  });
  it("opens the door, then closes it exactly where it was", () => { const w = world(); w.rt.setObject(obj("a")); w.rt.start("a", TEMPLATES[0]!.src); w.rt.event("a", "on_interact", "p1"); w.tick(1); expect(w.patch("a").rot[1]).toBeCloseTo(-95 / 57.29578, 2); expect(w.patch("a").solid).toBe(false); w.tick(5); expect(w.patch("a").rot[1]).toBeCloseTo(0, 5); expect(w.patch("a").solid).toBe(true); });
});

describe("visual nodes", () => {
  const graph: Graph = { nodes: [{ id: "e", type: "on_interact", x: 0, y: 0, fields: {} }, { id: "s", type: "set", x: 0, y: 0, fields: { name: "count" } }, { id: "g", type: "get", x: 0, y: 0, fields: { name: "count" } }, { id: "m", type: "math", x: 0, y: 0, fields: { op: "+", b: "1" } }, { id: "i", type: "if", x: 0, y: 0, fields: {} }, { id: "c", type: "compare", x: 0, y: 0, fields: { op: ">", b: "1" } }, { id: "y", type: "say", x: 0, y: 0, fields: { text: 'twice "quoted"' } }, { id: "h", type: "hide", x: 0, y: 0, fields: {} }],
    links: [{ from: ["e", "do"], to: ["s", "run"] }, { from: ["g", "value"], to: ["m", "a"] }, { from: ["m", "result"], to: ["s", "value"] }, { from: ["s", "then"], to: ["i", "run"] }, { from: ["g", "value"], to: ["c", "a"] }, { from: ["c", "result"], to: ["i", "condition"] }, { from: ["i", "yes"], to: ["y", "run"] }, { from: ["e", "player"], to: ["y", "player"] }, { from: ["i", "then"], to: ["h", "run"] }] };
  it("become Python that behaves as drawn", () => { expect(checkGraph(graph)).toEqual([]); const w = world(); w.rt.setObject(obj("a")); w.rt.start("a", compileGraph(graph)); w.rt.event("a", "on_interact", "p1"); expect(w.log.some((m) => m.t === "say")).toBe(false); w.rt.event("a", "on_interact", "p1"); expect(w.log).toContainEqual({ t: "say", player: "p1", text: 'twice "quoted"' }); expect(w.errors()).toEqual([]); });
  it("cannot smuggle code through a field", () => { const g: Graph = { nodes: [{ id: "e", type: "on_start", x: 0, y: 0, fields: {} }, { id: "p", type: "print", x: 0, y: 0, fields: { value: '"); object.hide(); print("' } }], links: [{ from: ["e", "do"], to: ["p", "run"] }] }; const w = world(); w.rt.setObject(obj("a")); w.rt.start("a", compileGraph(g)); w.tick(0.1); expect(w.patch("a").hidden).toBeUndefined(); });
  it("explains what is missing, and refuses loops", () => { expect(checkGraph({ nodes: [graph.nodes[6]!], links: [] }).map((p) => p.message)).toContain('Connect something to "player".'); expect(checkGraph({ nodes: [{ id: "a", type: "wait", x: 0, y: 0, fields: {} }, { id: "b", type: "wait", x: 0, y: 0, fields: {} }], links: [{ from: ["a", "then"], to: ["b", "run"] }, { from: ["b", "then"], to: ["a", "run"] }] })[0]!.message).toMatch(/back to themselves/); });
  it("compiles every action and event on its own", () => { for (const t of NODE_TYPES.filter((t) => t.group === "Actions" || t.group === "Logic")) if (t.in[0]?.port === "flow") { const needs = t.in.some((p) => p.name === "player"), g: Graph = { nodes: [{ id: "e", type: "on_interact", x: 0, y: 0, fields: {} }, { id: "n", type: t.id, x: 0, y: 0, fields: Object.fromEntries((t.fields ?? []).map((f) => [f.name, f.def])) }], links: [{ from: ["e", "do"], to: ["n", "run"] }, ...(needs ? [{ from: ["e", "player"] as [string, string], to: ["n", "player"] as [string, string] }] : [])] }, w = world(); w.rt.setObject(obj("a")); w.rt.start("a", compileGraph(g)); w.rt.event("a", "on_interact", "p1"); w.tick(4); expect(w.errors(), t.id).toEqual([]); } });
});
expect(EVENTS.length).toBe(10);
