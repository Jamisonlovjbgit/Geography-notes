/**
 * Runs the parsed tree one step at a time. Player code never becomes JavaScript: names and attributes
 * are looked up in explicit tables, so there is no way to reach the page, the network or the machine.
 * Every step is counted, live memory is measured, and anything over its limit stops that script alone.
 */
import { parse, ScriptError, type Expr, type Param, type Stmt } from "./parser.ts";

export const LIMITS = { text: 20000, items: 10000, memory: 400000, calls: 60, print: 400 } as const;
export class LimitError extends ScriptError {}

export class Tuple { items: Value[]; constructor(items: Value[]) { this.items = items; } }
export class Dict { map = new Map<string, [Value, Value]>(); }
export class Range { from: number; to: number; step: number; constructor(a: number, b: number, c: number) { this.from = a; this.to = b; this.step = c; } get length() { return Math.max(0, Math.ceil((this.to - this.from) / this.step)); } }
export class Func { name: string; params: Param[]; defaults: Value[]; body: Stmt[] | Expr; scope: Scope; constructor(name: string, params: Param[], defaults: Value[], body: Stmt[] | Expr, scope: Scope) { this.name = name; this.params = params; this.defaults = defaults; this.body = body; this.scope = scope; } }
export type NativeCall = (args: Value[], named: Map<string, Value>, line: number) => Value | Pause;
export class Native { name: string; call: NativeCall; constructor(name: string, call: NativeCall) { this.name = name; this.call = call; } }
/** Something from the world, such as an object or a player. It only has the members listed here. */
export class Handle { type: string; label: string; key: string; members: Map<string, Value>; constructor(type: string, label: string, key: string, members: Map<string, Value>) { this.type = type; this.label = label; this.key = key; this.members = members; } }
export type Value = number | string | boolean | null | Value[] | Tuple | Dict | Range | Func | Native | Handle;
/** Returned by a native function to stop this thread for a while. */
export class Pause { seconds: number; constructor(seconds: number) { this.seconds = seconds; } }
export type Signal = { wait: number } | { stop: number };

export class Scope { vars = new Map<string, Value>(); parent: Scope | null; root: Scope; outer: Map<string, Scope> | null = null; constructor(parent: Scope | null) { this.parent = parent; this.root = parent?.root ?? this; } }
class Return { v: Value; constructor(v: Value) { this.v = v; } }
const BREAK = Symbol("break"), CONTINUE = Symbol("continue");
type Flow = Return | typeof BREAK | typeof CONTINUE | undefined;

export function typeName(v: Value): string {
  if (v === null) return "None"; if (typeof v === "number") return Number.isInteger(v) ? "int" : "float"; if (typeof v === "string") return "str"; if (typeof v === "boolean") return "bool";
  if (Array.isArray(v)) return "list"; if (v instanceof Tuple) return "tuple"; if (v instanceof Dict) return "dict"; if (v instanceof Range) return "range"; if (v instanceof Handle) return v.type; return "function";
}
export function repr(v: Value, depth = 0): string {
  if (depth > 4) return "..."; if (v === null) return "None"; if (v === true) return "True"; if (v === false) return "False";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(Math.round(v * 1e10) / 1e10);
  if (typeof v === "string") return depth ? `'${v.replaceAll("\\", "\\\\").replaceAll("'", "\\'").replaceAll("\n", "\\n")}'` : v;
  const list = (items: Value[]) => items.slice(0, 50).map((i) => repr(i, depth + 1)).join(", ") + (items.length > 50 ? ", ..." : "");
  if (Array.isArray(v)) return `[${list(v)}]`; if (v instanceof Tuple) return `(${list(v.items)}${v.items.length === 1 ? "," : ""})`;
  if (v instanceof Dict) return `{${[...v.map.values()].slice(0, 50).map(([k, x]) => `${repr(k, depth + 1)}: ${repr(x, depth + 1)}`).join(", ")}}`;
  if (v instanceof Range) return `range(${v.from}, ${v.to})`; if (v instanceof Handle) return `<${v.type} ${v.label}>`; return `<function ${v.name}>`;
}
export const truthy = (v: Value): boolean => !(v === null || v === false || v === 0 || v === "" || (Array.isArray(v) && !v.length) || (v instanceof Tuple && !v.items.length) || (v instanceof Dict && !v.map.size) || (v instanceof Range && !v.length));
export function equal(a: Value, b: Value, depth = 0): boolean {
  if (typeof a === "boolean") a = +a; if (typeof b === "boolean") b = +b;
  if (a === b) return true; if (depth > 20) return false;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => equal(x, (b as Value[])[i]!, depth + 1));
  if (a instanceof Tuple && b instanceof Tuple) return equal(a.items, b.items, depth + 1);
  if (a instanceof Handle && b instanceof Handle) return a.type === b.type && a.key === b.key;
  if (a instanceof Dict && b instanceof Dict) { if (a.map.size !== b.map.size) return false; for (const [k, [, v]] of a.map) { const o = b.map.get(k); if (!o || !equal(v, o[1], depth + 1)) return false; } return true; }
  return false;
}

export class Interpreter {
  steps = 0; budget = 0; line = 1; made = 0; globals = new Scope(null); frames: Scope[] = [];
  breakpoints = new Set<number>(); stepping = false; onLine: ((line: number) => void) | null = null; print: (text: string) => void;
  private program: Stmt[]; private builtins: Map<string, Value>; private modules: Map<string, Map<string, Value>>;
  constructor(src: string, builtins: Map<string, Value>, print: (text: string) => void, random: () => number = Math.random) {
    this.program = parse(src); this.print = print; this.modules = modules(random, this); this.builtins = new Map([...standard(this), ...builtins]);
  }
  /** Each thread gets its own budget, refilled whenever it waits. */
  fail(message: string, line = this.line): never { throw new ScriptError(message, line); }
  charge(n: number): void { this.steps += n; if (this.steps > this.budget) throw new LimitError("This ran for too long without a pause. Put a wait() inside long loops.", this.line); }
  grow(n: number): void {
    this.charge(n >> 4); this.made += n;
    if (this.made > LIMITS.memory) { this.made = 0; const live = this.measure(); this.charge(200); if (live > LIMITS.memory) throw new LimitError("This script is storing too much.", this.line); this.made = live / 2; }
  }
  private measure(): number {
    let total = 0; const seen = new Set<unknown>(), todo: unknown[] = [this.globals, ...this.frames];
    while (todo.length && total <= LIMITS.memory) {
      const v = todo.pop(); if (typeof v === "string") { total += v.length >> 1; continue; } if (!v || typeof v !== "object" || seen.has(v)) { total++; continue; } seen.add(v);
      if (v instanceof Scope) { for (const x of v.vars.values()) todo.push(x); if (v.parent) todo.push(v.parent); } else if (Array.isArray(v)) { total += v.length; for (const x of v) if (typeof x === "object" || typeof x === "string") todo.push(x); } else if (v instanceof Tuple) todo.push(v.items); else if (v instanceof Dict) for (const e of v.map.values()) todo.push(e[0], e[1]); else if (v instanceof Func) todo.push(v.scope);
    }
    return total;
  }
  *run(): Generator<Signal, void> { yield* this.block(this.program, this.globals); }
  *callByName(name: string, args: Value[]): Generator<Signal, Value> { const f = this.globals.vars.get(name); if (!(f instanceof Func)) return null; return yield* this.call(f, args.slice(0, f.params.length), new Map(), f.scope.root === this.globals ? this.line : 0); }
  has(name: string): boolean { return this.globals.vars.get(name) instanceof Func; }
  variables(): { name: string; type: string; value: string; local: boolean }[] {
    const out: { name: string; type: string; value: string; local: boolean }[] = [], add = (s: Scope, local: boolean) => { for (const [name, v] of s.vars) if (!(v instanceof Func) && !(v instanceof Native)) out.push({ name, type: typeName(v), value: repr(v, 1).slice(0, 200), local }); };
    const top = this.frames.at(-1); if (top && top !== this.globals) add(top, true); add(this.globals, false); return out;
  }

  private *block(body: Stmt[], s: Scope): Generator<Signal, Flow> { for (const st of body) { const f = yield* this.stmt(st, s); if (f) return f; } return undefined; }
  private *stmt(n: Stmt, s: Scope): Generator<Signal, Flow> {
    this.line = n.l; this.charge(1); this.onLine?.(n.l);
    if (this.stepping || this.breakpoints.has(n.l)) { this.stepping = false; yield { stop: n.l }; }
    switch (n.k) {
      case "expr": yield* this.ev(n.e, s); return;
      case "assign": { const v = yield* this.ev(n.v, s); for (const t of n.targets) yield* this.assign(t, v, s); return; }
      case "aug": { if (n.t.k === "idx") { const a = yield* this.ev(n.t.a, s), i = yield* this.ev(n.t.i, s), v = yield* this.ev(n.v, s); this.setItem(a, i, this.binary(n.op, this.getItem(a, i), v)); } else { const a = yield* this.ev(n.t, s); yield* this.assign(n.t, this.binary(n.op, a, yield* this.ev(n.v, s)), s); } return; }
      case "if": return yield* this.block(truthy(yield* this.ev(n.c, s)) ? n.then : n.else, s);
      case "while": while (truthy(yield* this.ev(n.c, s))) { this.charge(1); const f = yield* this.block(n.body, s); if (f === BREAK) break; if (f instanceof Return) return f; } return;
      case "for": for (const v of this.iterate(yield* this.ev(n.iter, s))) { this.charge(1); yield* this.assign(n.t, v, s); const f = yield* this.block(n.body, s); if (f === BREAK) break; if (f instanceof Return) return f; } return;
      case "def": { const defs: Value[] = []; for (const p of n.params) defs.push(p.def ? yield* this.ev(p.def, s) : null); this.store(n.name, new Func(n.name, n.params, defs, n.body, s), s); return; }
      case "return": return new Return(n.v ? yield* this.ev(n.v, s) : null);
      case "break": return BREAK; case "continue": return CONTINUE; case "pass": return;
      case "scope": s.outer ??= new Map(); for (const name of n.names) { let t: Scope | null = n.what === "global" ? s.root : s.parent; if (n.what === "nonlocal") { while (t && !t.vars.has(name)) t = t.parent; if (!t || t === s.root) this.fail(`There is no outer "${name}" to change.`); } s.outer.set(name, t!); } return;
      case "import": { const m = this.modules.get(n.mod); if (!m) this.fail(`"${n.mod}" cannot be imported. You can use: ${[...this.modules.keys()].join(", ")}.`); if (!n.names) this.store(n.as, new Handle("module", n.mod, n.mod, m!), s); else for (const [name, as] of n.names) { if (!m!.has(name)) this.fail(`${n.mod} has no "${name}".`); this.store(as, m!.get(name)!, s); } return; }
      case "assert": if (!truthy(yield* this.ev(n.c, s))) this.fail(n.m ? repr(yield* this.ev(n.m, s)) : "This assertion is not true."); return;
      case "raise": { const v = n.v ? yield* this.ev(n.v, s) : null; return this.fail(v === null ? "The script raised an error." : repr(v)); }
      case "del": { const t = n.t as Extract<Expr, { k: "idx" }>, a = yield* this.ev(t.a, s), i = yield* this.ev(t.i, s); if (Array.isArray(a)) a.splice(this.index(i, a.length), 1); else if (a instanceof Dict) { if (!a.map.delete(this.key(i))) this.fail(`There is no ${repr(i, 1)} in this dictionary.`); } else this.fail(`Items cannot be removed from a ${typeName(a)}.`); return; }
      case "try": {
        const depth = this.frames.length;
        try { try { const f = yield* this.block(n.body, s); if (f) return f; } catch (e) { if (!(e instanceof ScriptError) || e instanceof LimitError || !n.except) throw e; this.frames.length = depth; if (n.as) this.store(n.as, e.message, s); const f = yield* this.block(n.except, s); if (f) return f; } }
        finally { if (n.fin.length && this.steps <= this.budget) yield* this.block(n.fin, s); }
        return;
      }
    }
  }
  private store(name: string, v: Value, s: Scope): void { (s.outer?.get(name) ?? s).vars.set(name, v); }
  private lookup(name: string, s: Scope): Value {
    for (let t: Scope | null = s; t; t = t.parent) { const v = t.vars.get(name); if (v !== undefined) return v; }
    const v = this.builtins.get(name); if (v !== undefined) return v;
    return this.fail(`"${name}" has not been given a value yet. Check its spelling.`);
  }
  private *assign(t: Expr, v: Value, s: Scope): Generator<Signal, void> {
    if (t.k === "name") this.store(t.id, v, s);
    else if (t.k === "idx") this.setItem(yield* this.ev(t.a, s), yield* this.ev(t.i, s), v);
    else if (t.k === "tuple" || t.k === "list") { const vs = this.take(v); if (vs.length !== t.items.length) this.fail(`There are ${vs.length} values for ${t.items.length} names.`); for (let i = 0; i < vs.length; i++) yield* this.assign(t.items[i]!, vs[i]!, s); }
  }
  *iterate(v: Value): Generator<Value, void> {
    if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) yield v[i]!; } else if (v instanceof Tuple) yield* v.items; else if (typeof v === "string") yield* v;
    else if (v instanceof Range) { for (let i = 0, n = v.length; i < n; i++) yield v.from + i * v.step; } else if (v instanceof Dict) { for (const [k] of [...v.map.values()]) yield k; } else this.fail(`A ${typeName(v)} cannot be gone through one by one.`);
  }
  /** The only way to turn something into a list: it stops at the limit instead of filling memory first. */
  take(v: Value): Value[] { const out: Value[] = []; for (const x of this.iterate(v)) { if (out.length >= LIMITS.items) this.fail(`More than ${LIMITS.items} items is too many.`); if (!(out.length & 15)) this.charge(1); out.push(x); } this.grow(out.length); return out; }
  private *ev(n: Expr, s: Scope): Generator<Signal, Value> {
    this.charge(1);
    switch (n.k) {
      case "const": return n.v;
      case "name": this.line = n.l; return this.lookup(n.id, s);
      case "fstr": { let out = ""; for (const p of n.parts) out += typeof p === "string" ? p : this.format(yield* this.ev(p.e, s), p.spec); return this.text(out); }
      case "list": { const out: Value[] = []; for (const i of n.items) out.push(yield* this.ev(i, s)); this.grow(out.length); return out; }
      case "tuple": { const out: Value[] = []; for (const i of n.items) out.push(yield* this.ev(i, s)); this.grow(out.length); return new Tuple(out); }
      case "dict": { const d = new Dict(); for (const [k, v] of n.items) this.setItem(d, yield* this.ev(k, s), yield* this.ev(v, s)); return d; }
      case "bin": { const a = yield* this.ev(n.a, s), b = yield* this.ev(n.b, s); this.line = n.l; return this.binary(n.op, a, b); }
      case "un": { const a = yield* this.ev(n.a, s); this.line = n.l; if (n.op === "not") return !truthy(a); const x = this.num(a); return n.op === "-" ? -x : x; }
      case "and": { const a = yield* this.ev(n.a, s); return truthy(a) ? yield* this.ev(n.b, s) : a; }
      case "or": { const a = yield* this.ev(n.a, s); return truthy(a) ? a : yield* this.ev(n.b, s); }
      case "cmp": { let a = yield* this.ev(n.a, s); for (const [op, e] of n.rest) { const b = yield* this.ev(e, s); this.line = n.l; if (!this.compare(op, a, b)) return false; a = b; } return true; }
      case "ifx": return yield* this.ev(truthy(yield* this.ev(n.c, s)) ? n.a : n.b, s);
      case "lambda": { const defs: Value[] = []; for (const p of n.params) defs.push(p.def ? yield* this.ev(p.def, s) : null); return new Func("lambda", n.params, defs, n.body, s); }
      case "attr": { const a = yield* this.ev(n.a, s); this.line = n.l; return this.attribute(a, n.name); }
      case "idx": { const a = yield* this.ev(n.a, s), i = yield* this.ev(n.i, s); this.line = n.l; return this.getItem(a, i); }
      case "slice": {
        const a = yield* this.ev(n.a, s), from = n.from ? yield* this.ev(n.from, s) : null, to = n.to ? yield* this.ev(n.to, s) : null, st = n.step ? this.num(yield* this.ev(n.step, s)) : 1; this.line = n.l;
        const all: ArrayLike<Value> = Array.isArray(a) || typeof a === "string" ? a : a instanceof Tuple ? a.items : this.fail(`A ${typeName(a)} cannot be sliced.`), len = all.length; if (!st || !Number.isInteger(st)) this.fail("A slice step has to be a whole number other than 0.");
        const fix = (v: Value, d: number) => { if (v === null) return d; let i = this.num(v) | 0; if (i < 0) i += len; return Math.min(Math.max(i, st < 0 ? -1 : 0), st < 0 ? len - 1 : len); };
        const lo = fix(from, st < 0 ? len - 1 : 0), hi = to === null ? (st < 0 ? -1 : len) : fix(to, len), out: Value[] = []; for (let i = lo; st < 0 ? i > hi : i < hi; i += st) out.push(all[i]!); this.grow(out.length);
        return typeof a === "string" ? out.join("") : a instanceof Tuple ? new Tuple(out) : out;
      }
      case "comp": {
        const inner = new Scope(s), out: Value[] = [], d = new Dict(); this.frames.push(inner);
        for (const v of this.iterate(yield* this.ev(n.iter, s))) { this.charge(1); yield* this.assign(n.target, v, inner); let ok = true; for (const c of n.conds) if (!truthy(yield* this.ev(c, inner))) { ok = false; break; } if (!ok) continue; if (n.value) this.setItem(d, yield* this.ev(n.item, inner), yield* this.ev(n.value, inner)); else { out.push(yield* this.ev(n.item, inner)); if (out.length > LIMITS.items) this.fail("This list would be too long."); this.grow(1); } }
        this.frames.pop(); return n.value ? d : out;
      }
      case "call": {
        const f = yield* this.ev(n.f, s), args: Value[] = [], named = new Map<string, Value>();
        for (const a of n.args) args.push(yield* this.ev(a, s)); for (const [k, e] of n.named) named.set(k, yield* this.ev(e, s)); this.line = n.l; return yield* this.call(f, args, named, n.l);
      }
    }
  }
  *call(f: Value, args: Value[], named: Map<string, Value>, line: number): Generator<Signal, Value> {
    if (f instanceof Native) { this.charge(2); const r = f.call(args, named, line); if (r instanceof Pause) { yield { wait: r.seconds }; this.line = line; return null; } return r; }
    if (!(f instanceof Func)) return this.fail(`A ${typeName(f)} is not something you can call.`, line);
    if (this.frames.length >= LIMITS.calls) this.fail("Functions are calling each other too deeply.", line);
    if (args.length > f.params.length) this.fail(`${f.name}() takes ${f.params.length} value${f.params.length === 1 ? "" : "s"} but got ${args.length}.`, line);
    const s = new Scope(f.scope);
    f.params.forEach((p, i) => { const v = i < args.length ? args[i]! : named.has(p.name) ? named.get(p.name)! : p.def ? f.defaults[i]! : this.fail(`${f.name}() needs a value for "${p.name}".`, line); s.vars.set(p.name, v); });
    for (const k of named.keys()) if (!f.params.some((p) => p.name === k)) this.fail(`${f.name}() has no "${k}".`, line);
    this.frames.push(s); let r: Value = null;
    if (Array.isArray(f.body)) { const flow = yield* this.block(f.body, s); if (flow instanceof Return) r = flow.v; } else r = yield* this.ev(f.body, s);
    this.frames.pop(); this.line = line; return r;
  }

  num(v: Value): number { if (typeof v === "number") return v; if (typeof v === "boolean") return +v; return this.fail(`A number is needed here, not ${v === null ? "None" : `a ${typeName(v)}`}.`); }
  text(s: string): string { if (s.length > LIMITS.text) this.fail("This text is too long."); this.grow(s.length >> 1); return s; }
  key(v: Value): string { if (typeof v === "string") return "s" + v; if (typeof v === "number" || typeof v === "boolean") return "n" + Number(v); if (v === null) return "0"; if (v instanceof Tuple) return "t" + v.items.map((i) => { const k = this.key(i); return k.length + k; }).join(""); if (v instanceof Handle) return `h${v.type}:${v.key}`; return this.fail(`A ${typeName(v)} cannot be a dictionary key.`); }
  private index(i: Value, len: number): number { let n = this.num(i); if (!Number.isInteger(n)) this.fail("Positions have to be whole numbers."); if (n < 0) n += len; if (n < 0 || n >= len) this.fail(`There is no item ${repr(i)}: there are only ${len}.`); return n; }
  getItem(a: Value, i: Value): Value { if (Array.isArray(a)) return a[this.index(i, a.length)]!; if (a instanceof Tuple) return a.items[this.index(i, a.items.length)]!; if (typeof a === "string") return a[this.index(i, a.length)]!; if (a instanceof Range) return a.from + this.index(i, a.length) * a.step; if (a instanceof Dict) return (a.map.get(this.key(i)) ?? this.fail(`There is no ${repr(i, 1)} in this dictionary.`))[1]; return this.fail(`A ${typeName(a)} has no numbered items.`); }
  setItem(a: Value, i: Value, v: Value): void { if (Array.isArray(a)) a[this.index(i, a.length)] = v; else if (a instanceof Dict) { if (a.map.size >= LIMITS.items) this.fail("This dictionary is too large."); this.grow(1); a.map.set(this.key(i), [i, v]); } else this.fail(`Items of a ${typeName(a)} cannot be changed.`); }
  private binary(op: string, a: Value, b: Value): Value {
    if (typeof a === "number" && typeof b === "number") return this.arithmetic(op, a, b);
    if (op === "+") { if (typeof a === "string" && typeof b === "string") return this.text(a + b); if (Array.isArray(a) && Array.isArray(b)) { if (a.length + b.length > LIMITS.items) this.fail("This list would be too long."); this.grow(a.length + b.length); return [...a, ...b]; } if (a instanceof Tuple && b instanceof Tuple) { this.grow(a.items.length + b.items.length); if (a.items.length + b.items.length > LIMITS.items) this.fail("This tuple would be too long."); return new Tuple([...a.items, ...b.items]); } if (typeof a === "string" || typeof b === "string") this.fail(`Text and a ${typeName(typeof a === "string" ? b : a)} cannot be added. Use str() or an f"..." text.`); }
    if (op === "*") { const [x, n] = typeof a === "number" ? [b, a] : [a, b]; if (typeof n === "number" && (typeof x === "string" || Array.isArray(x))) { const c = Math.max(0, Math.trunc(n)); if (x.length * c > (typeof x === "string" ? LIMITS.text : LIMITS.items)) this.fail("The result would be too long."); this.grow(x.length * c); if (typeof x === "string") return x.repeat(c); const out: Value[] = []; for (let i = 0; i < c; i++) out.push(...x); return out; } }
    if (op === "%" && typeof a === "string") { const vs = b instanceof Tuple ? [...b.items] : [b]; return this.text(a.replace(/%(\.\d+)?([sdf%])/g, (_, p: string | undefined, t: string) => (t === "%" ? "%" : t === "s" ? repr(vs.shift() ?? null) : this.format(this.num(vs.shift() ?? null), t === "d" ? "d" : `${p ?? ".6"}f`)))); }
    if (typeof a === "boolean" || typeof b === "boolean") if (typeof a !== "string" && typeof b !== "string" && a !== null && b !== null && !(a instanceof Object) && !(b instanceof Object)) return this.arithmetic(op, Number(a), Number(b));
    return this.fail(`${op} does not work between ${typeName(a)} and ${typeName(b)}.`);
  }
  private arithmetic(op: string, a: number, b: number): number {
    if ((op === "/" || op === "//" || op === "%") && b === 0) this.fail("Nothing can be divided by zero.");
    const r = op === "+" ? a + b : op === "-" ? a - b : op === "*" ? a * b : op === "/" ? a / b : op === "//" ? Math.floor(a / b) : op === "%" ? a - b * Math.floor(a / b) : a ** b;
    if (!Number.isFinite(r)) this.fail("This number is too large or has no answer."); return r;
  }
  compare(op: string, a: Value, b: Value): boolean {
    switch (op) {
      case "==": return equal(a, b); case "!=": return !equal(a, b); case "is": return a === b || (a instanceof Handle && equal(a, b)); case "is not": return !(a === b || (a instanceof Handle && equal(a, b)));
      case "in": case "not in": { let found = false; if (typeof b === "string") found = b.includes(typeof a === "string" ? a : this.fail("Only text can be looked for in text.")); else if (b instanceof Dict) found = b.map.has(this.key(a)); else for (const v of this.iterate(b)) { this.charge(1); if (equal(v, a)) { found = true; break; } } return found === (op === "in"); }
    }
    const c = this.order(a, b); return op === "<" ? c < 0 : op === ">" ? c > 0 : op === "<=" ? c <= 0 : c >= 0;
  }
  order(a: Value, b: Value): number {
    if (typeof a === "boolean") a = +a; if (typeof b === "boolean") b = +b;
    if ((typeof a === "number" && typeof b === "number") || (typeof a === "string" && typeof b === "string")) return a < b ? -1 : a > b ? 1 : 0;
    const x = a instanceof Tuple ? a.items : a, y = b instanceof Tuple ? b.items : b; if (Array.isArray(x) && Array.isArray(y)) { for (let i = 0; i < Math.min(x.length, y.length); i++) { this.charge(1); const c = this.order(x[i]!, y[i]!); if (c) return c; } return x.length - y.length; }
    return this.fail(`${typeName(a)} and ${typeName(b)} cannot be put in order.`);
  }
  format(v: Value, spec: string): string {
    if (!spec) return repr(v); const m = /^([<>^])?(0)?(\d{1,3})?(,)?(?:\.(\d{1,2}))?([dfs%])?$/.exec(spec) ?? this.fail(`"${spec}" is not a format this understands.`); let s = typeof v === "number" ? (m[6] === "d" ? String(Math.trunc(v)) : m[6] === "%" ? (v * 100).toFixed(Number(m[5] ?? 6)) + "%" : m[5] ? v.toFixed(Number(m[5])) : m[6] === "f" ? v.toFixed(6) : repr(v)) : repr(v);
    if (m[4]) s = s.replace(/\B(?=(\d{3})+(?!\d))/g, ","); const w = Number(m[3] ?? 0), align = m[1] ?? (typeof v === "number" ? ">" : "<"), fill = m[2] ? "0" : " ";
    return align === "<" ? s.padEnd(w, fill) : align === ">" ? s.padStart(w, fill) : s.padStart((w + s.length) >> 1, fill).padEnd(w, fill);
  }
  private attribute(a: Value, name: string): Value {
    if (a instanceof Handle) return a.members.get(name) ?? this.fail(`${a.type === "module" ? a.label : a.type} has no "${name}". It has: ${[...a.members.keys()].slice(0, 30).join(", ")}.`);
    const table = typeof a === "string" ? TEXT : Array.isArray(a) ? LIST : a instanceof Dict ? DICT : null, m = table?.get(name);
    if (!m) return this.fail(`A ${typeName(a)} has no "${name}".`); return new Native(name, (args) => m(this, a as never, args));
  }
}

type Method<T> = (it: Interpreter, self: T, args: Value[]) => Value;
const str = (it: Interpreter, v: Value | undefined): string => (typeof v === "string" ? v : it.fail("Text is needed here."));
const TEXT = new Map<string, Method<string>>([
  ["upper", (it, s) => it.text(s.toUpperCase())], ["lower", (it, s) => it.text(s.toLowerCase())], ["strip", (it, s) => it.text(s.trim())], ["title", (it, s) => it.text(s.replace(/\b\w/g, (c) => c.toUpperCase()))],
  ["split", (it, s, [sep]) => { const out = sep === undefined || sep === null ? s.trim().split(/\s+/).filter(Boolean) : s.split(str(it, sep) || it.fail("The separator cannot be empty.")); it.grow(out.length); return out.length > LIMITS.items ? it.fail("This list would be too long.") : out; }],
  ["join", (it, s, [list]) => { let n = 0; const out: string[] = []; for (const v of it.iterate(list ?? null)) { const t = str(it, v); n += t.length + s.length; if (n > LIMITS.text) it.fail("This text is too long."); out.push(t); } return it.text(out.join(s)); }],
  ["replace", (it, s, [a, b]) => { const x = str(it, a), y = str(it, b); if (!x) it.fail("There is nothing to replace."); if (s.length + (s.length / x.length) * y.length > LIMITS.text * 2) it.fail("This text is too long."); return it.text(s.split(x).join(y)); }],
  ["startswith", (it, s, [a]) => s.startsWith(str(it, a))], ["endswith", (it, s, [a]) => s.endsWith(str(it, a))], ["find", (it, s, [a]) => s.indexOf(str(it, a))], ["count", (it, s, [a]) => s.split(str(it, a) || it.fail("There is nothing to count.")).length - 1], ["isdigit", (_, s) => /^\d+$/.test(s)],
]);
const LIST = new Map<string, Method<Value[]>>([
  ["append", (it, l, [v]) => { if (l.length >= LIMITS.items) it.fail("This list is full."); it.grow(1); l.push(v ?? null); return null; }], ["extend", (it, l, [v]) => { const add = it.take(v ?? null); if (l.length + add.length > LIMITS.items) it.fail("This list is full."); it.grow(add.length); for (const x of add) l.push(x); return null; }],
  ["insert", (it, l, [i, v]) => { if (l.length >= LIMITS.items) it.fail("This list is full."); it.grow(l.length >> 4); l.splice(it.num(i ?? 0), 0, v ?? null); return null; }], ["pop", (it, l, [i]) => { if (!l.length) it.fail("This list is empty."); const n = i === undefined ? l.length - 1 : it.num(i); return l.splice(n < 0 ? n + l.length : n, 1)[0] ?? it.fail("There is no item there."); }],
  ["remove", (it, l, [v]) => { it.charge(l.length); const i = l.findIndex((x) => equal(x, v ?? null)); if (i < 0) it.fail("That is not in the list."); l.splice(i, 1); return null; }], ["clear", (_, l) => { l.length = 0; return null; }], ["reverse", (it, l) => { it.charge(l.length); l.reverse(); return null; }], ["copy", (it, l) => { it.grow(l.length); return [...l]; }],
  ["index", (it, l, [v]) => { it.charge(l.length); const i = l.findIndex((x) => equal(x, v ?? null)); return i < 0 ? it.fail("That is not in the list.") : i; }], ["count", (it, l, [v]) => { it.charge(l.length); return l.filter((x) => equal(x, v ?? null)).length; }], ["sort", (it, l) => { it.charge(l.length * 4); l.sort((a, b) => it.order(a, b)); return null; }],
]);
const DICT = new Map<string, Method<Dict>>([
  ["get", (it, d, [k, def]) => d.map.get(it.key(k ?? null))?.[1] ?? def ?? null], ["keys", (it, d) => { it.grow(d.map.size); return [...d.map.values()].map((e) => e[0]); }], ["values", (it, d) => { it.grow(d.map.size); return [...d.map.values()].map((e) => e[1]); }], ["items", (it, d) => { it.grow(d.map.size * 3); return [...d.map.values()].map((e) => new Tuple([...e])); }],
  ["pop", (it, d, [k, def]) => { const e = d.map.get(it.key(k ?? null)); if (!e) return def ?? it.fail("That is not in the dictionary."); d.map.delete(it.key(k ?? null)); return e[1]; }], ["clear", (_, d) => { d.map.clear(); return null; }],
]);

function standard(it: Interpreter): [string, Value][] {
  const fn = (name: string, call: NativeCall): [string, Value] => [name, new Native(name, call)], all = (args: Value[]) => (args.length === 1 && typeof args[0] !== "number" ? it.take(args[0]!) : args), whole = (v: Value) => { const n = it.num(v); return Number.isInteger(n) ? n : it.fail("range() needs whole numbers."); };
  const best = (name: string, sign: number) => fn(name, (args) => { const vs = all(args); it.charge(vs.length); if (!vs.length) it.fail(`${name}() has nothing to choose from.`); return vs.reduce((a, b) => (it.order(b, a) * sign > 0 ? b : a)); });
  return [
    fn("print", (args) => { it.charge(20); it.print(args.map((a) => repr(a)).join(" ").slice(0, LIMITS.print)); return null; }), fn("wait", ([s]) => new Pause(Math.min(3600, Math.max(0, it.num(s ?? 0))))),
    fn("len", ([v]) => (typeof v === "string" || Array.isArray(v) ? v.length : v instanceof Tuple ? v.items.length : v instanceof Dict ? v.map.size : v instanceof Range ? v.length : it.fail(`A ${typeName(v ?? null)} has no length.`))),
    fn("range", ([a, b, c]) => { const st = c === undefined ? 1 : whole(c); if (!st) it.fail("range() cannot step by 0."); return b === undefined ? new Range(0, whole(a ?? null), st) : new Range(whole(a ?? null), whole(b), st); }),
    fn("abs", ([v]) => Math.abs(it.num(v ?? null))), best("min", -1), best("max", 1), fn("round", ([v, d]) => { const n = it.num(v ?? null), p = 10 ** (d === undefined ? 0 : Math.trunc(it.num(d))), x = n * p, f = Math.floor(x); return (x - f === 0.5 ? f + (f % 2 ? 1 : 0) : Math.round(x)) / p; }), fn("sum", ([v]) => { let t = 0; for (const x of it.iterate(v ?? null)) { it.charge(1); t += it.num(x); } return t; }),
    fn("str", ([v]) => it.text(repr(v ?? ""))), fn("int", ([v]) => { const n = typeof v === "string" ? (/^\s*[+-]?\d+\s*$/.test(v) ? Number(v) : NaN) : it.num(v ?? 0); return Number.isFinite(n) ? Math.trunc(n) : it.fail(`${repr(v ?? null, 1)} is not a whole number.`); }), fn("float", ([v]) => { const n = typeof v === "string" && v.trim() ? Number(v) : it.num(typeof v === "string" ? null : (v ?? 0)); return Number.isFinite(n) ? n : it.fail(`${repr(v ?? null, 1)} is not a number.`); }), fn("bool", ([v]) => truthy(v ?? null)),
    fn("list", ([v]) => { return v === undefined ? [] : it.take(v); }), fn("tuple", ([v]) => { return new Tuple(v === undefined ? [] : it.take(v)); }), fn("dict", () => new Dict()),
    fn("sorted", ([v], named) => { const out = it.take(v ?? null); it.grow(out.length); it.charge(out.length * 4); out.sort((a, b) => it.order(a, b)); return truthy(named.get("reverse") ?? false) ? out.reverse() : out; }), fn("reversed", ([v]) => { const out = it.take(v ?? null); it.grow(out.length); return out.reverse(); }),
    fn("enumerate", ([v, start]) => { const out = it.take(v ?? null).map((x, i) => new Tuple([i + (start === undefined ? 0 : it.num(start)), x])); it.grow(out.length * 3); return out; }), fn("zip", (args) => { const ls = args.map((a) => it.take(a)), n = Math.min(...ls.map((l) => l.length)), out = Array.from({ length: ls.length ? n : 0 }, (_, i) => new Tuple(ls.map((l) => l[i]!))); it.grow(out.length * ls.length); return out; }),
    fn("any", ([v]) => { for (const x of it.iterate(v ?? null)) if (truthy(x)) return true; return false; }), fn("all", ([v]) => { for (const x of it.iterate(v ?? null)) if (!truthy(x)) return false; return true; }), fn("type", ([v]) => typeName(v ?? null)),
  ];
}
function modules(random: () => number, it: Interpreter): Map<string, Map<string, Value>> {
  const m1 = (f: (x: number) => number): NativeCall => ([v]) => { const r = f(it.num(v ?? null)); return Number.isFinite(r) ? r : it.fail("This has no answer for that number."); }, table = (o: Record<string, NativeCall | number>) => new Map(Object.entries(o).map(([k, v]) => [k, typeof v === "number" ? v : new Native(k, v)] as [string, Value]));
  return new Map([
    ["math", table({ pi: Math.PI, tau: Math.PI * 2, e: Math.E, sin: m1(Math.sin), cos: m1(Math.cos), tan: m1(Math.tan), sqrt: m1(Math.sqrt), floor: m1(Math.floor), ceil: m1(Math.ceil), radians: m1((d) => (d * Math.PI) / 180), degrees: m1((r) => (r * 180) / Math.PI), atan2: ([a, b]) => Math.atan2(it.num(a ?? null), it.num(b ?? null)), hypot: (args) => Math.hypot(...args.map((a) => it.num(a))) })],
    ["random", table({ random: () => random(), uniform: ([a, b]) => { const x = it.num(a ?? null), y = it.num(b ?? null); return x + (y - x) * random(); }, randint: ([a, b]) => { const x = it.num(a ?? null), y = it.num(b ?? null); return x + Math.floor(random() * (y - x + 1)); }, choice: ([v]) => { const l = it.take(v ?? null); return l[Math.floor(random() * l.length)] ?? it.fail("There is nothing to choose from."); }, shuffle: ([v]) => { if (!Array.isArray(v)) return it.fail("Only a list can be shuffled."); it.charge(v.length); for (let i = v.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [v[i], v[j]] = [v[j]!, v[i]!]; } return null; } })],
    ["time", table({ sleep: ([s]) => new Pause(Math.min(3600, Math.max(0, it.num(s ?? 0)))) })],
  ]);
}
