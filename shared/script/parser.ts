/** Reads the supported part of Python 3 into a tree. Nothing here runs anything. */
export class ScriptError extends Error { line: number; constructor(message: string, line: number) { super(message); this.line = line; } }

export type Expr =
  | { k: "const"; v: number | string | boolean | null; l: number } | { k: "name"; id: string; l: number }
  | { k: "fstr"; parts: (string | { e: Expr; spec: string })[]; l: number }
  | { k: "list" | "tuple"; items: Expr[]; l: number } | { k: "dict"; items: [Expr, Expr][]; l: number }
  | { k: "bin"; op: string; a: Expr; b: Expr; l: number } | { k: "un"; op: string; a: Expr; l: number }
  | { k: "and" | "or"; a: Expr; b: Expr; l: number } | { k: "cmp"; a: Expr; rest: [string, Expr][]; l: number }
  | { k: "call"; f: Expr; args: Expr[]; named: [string, Expr][]; l: number } | { k: "attr"; a: Expr; name: string; l: number }
  | { k: "idx"; a: Expr; i: Expr; l: number } | { k: "slice"; a: Expr; from: Expr | null; to: Expr | null; step: Expr | null; l: number }
  | { k: "lambda"; params: Param[]; body: Expr; l: number } | { k: "ifx"; c: Expr; a: Expr; b: Expr; l: number }
  | { k: "comp"; item: Expr; value: Expr | null; target: Expr; iter: Expr; conds: Expr[]; l: number };
export interface Param { name: string; def: Expr | null }
export type Stmt =
  | { k: "expr"; e: Expr; l: number } | { k: "assign"; targets: Expr[]; v: Expr; l: number } | { k: "aug"; t: Expr; op: string; v: Expr; l: number }
  | { k: "if"; c: Expr; then: Stmt[]; else: Stmt[]; l: number } | { k: "while"; c: Expr; body: Stmt[]; l: number }
  | { k: "for"; t: Expr; iter: Expr; body: Stmt[]; l: number } | { k: "def"; name: string; params: Param[]; body: Stmt[]; l: number }
  | { k: "return"; v: Expr | null; l: number } | { k: "break" | "continue" | "pass"; l: number } | { k: "scope"; what: "global" | "nonlocal"; names: string[]; l: number }
  | { k: "import"; mod: string; as: string; names: [string, string][] | null; l: number } | { k: "try"; body: Stmt[]; as: string | null; except: Stmt[] | null; fin: Stmt[]; l: number }
  | { k: "raise"; v: Expr | null; l: number } | { k: "assert"; c: Expr; m: Expr | null; l: number } | { k: "del"; t: Expr; l: number };

interface Tok { t: "num" | "str" | "fstr" | "name" | "op" | "nl" | "in" | "out" | "end"; v: string; n?: number; l: number }
const KEYWORDS = new Set("False None True and as assert break continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while".split(" "));
const REFUSED = new Map([["class", "Classes are not available here. Use functions and dictionaries instead."], ["async", "async is not needed. Use wait(seconds) inside any function."], ["await", "Use wait(seconds) instead of await."], ["with", "with is not available here."], ["yield", "yield is not available here."]]);
const OPS = ["**=", "//=", "==", "!=", "<=", ">=", "->", "+=", "-=", "*=", "/=", "%=", "**", "//", "+", "-", "*", "/", "%", "(", ")", "[", "]", "{", "}", ",", ":", ".", "=", "<", ">", ";"];

function lex(src: string): Tok[] {
  if (src.length > 20000) throw new ScriptError("Scripts can be 20,000 characters long.", 1);
  const out: Tok[] = [], indents = [0]; let i = 0, line = 1, depth = 0, start = true;
  const fail = (m: string): never => { throw new ScriptError(m, line); };
  const string = (raw: boolean): string => {
    const q = src[i]!, triple = src.startsWith(q.repeat(3), i); i += triple ? 3 : 1; let s = "";
    for (;;) {
      if (i >= src.length || (!triple && src[i] === "\n")) fail("This text is missing its closing quote.");
      if (triple ? src.startsWith(q.repeat(3), i) : src[i] === q) { i += triple ? 3 : 1; return s; }
      if (src[i] === "\\" && !raw) { const c = src[i + 1] ?? ""; i += 2; if (c === "\n") { line++; continue; } s += ({ n: "\n", t: "\t", r: "\r", "\\": "\\", "'": "'", '"': '"', "0": "\0" } as Record<string, string>)[c] ?? "\\" + c; continue; }
      if (src[i] === "\n") line++;
      s += src[i++];
    }
  };
  while (i < src.length) {
    if (start && !depth) {
      let w = 0; while (src[i] === " " || src[i] === "\t") { w += src[i] === "\t" ? 4 : 1; i++; }
      if (src[i] === "\n" || src[i] === "\r" || src[i] === "#" || i >= src.length) { while (i < src.length && src[i] !== "\n") i++; i++; line++; continue; }
      if (w > indents.at(-1)!) { indents.push(w); if (indents.length > 40) fail("This is indented too deeply."); out.push({ t: "in", v: "", l: line }); }
      while (w < indents.at(-1)!) { indents.pop(); out.push({ t: "out", v: "", l: line }); }
      if (w !== indents.at(-1)) fail("This line's indentation does not match the lines above it.");
      start = false;
    }
    const c = src[i]!;
    if (c === "\n") { if (!depth) { out.push({ t: "nl", v: "", l: line }); start = true; } line++; i++; continue; }
    if (c === " " || c === "\t" || c === "\r") { i++; continue; }
    if (c === "#") { while (i < src.length && src[i] !== "\n") i++; continue; }
    if (c === "\\" && src[i + 1] === "\n") { i += 2; line++; continue; }
    const num = /^(?:0[xX][0-9a-fA-F]+|(?:\d[\d_]*\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/.exec(src.slice(i, i + 40));
    if (num && /[\d.]/.test(c) && num[0] !== ".") { i += num[0].length; out.push({ t: "num", v: num[0], n: Number(num[0].replaceAll("_", "")), l: line }); continue; }
    const pre = /^(?:[fFrR]|[fF][rR]|[rR][fF])?(?=["'])/.exec(src.slice(i, i + 3));
    if (pre) { const p = pre[0].toLowerCase(), at = line; i += p.length; out.push({ v: string(p.includes("r")), t: p.includes("f") ? "fstr" : "str", l: at }); continue; }
    const word = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i, i + 80));
    if (word) { if (REFUSED.has(word[0])) fail(REFUSED.get(word[0])!); i += word[0].length; out.push({ t: KEYWORDS.has(word[0]) ? "op" : "name", v: word[0], l: line }); continue; }
    const op = OPS.find((o) => src.startsWith(o, i)) ?? fail(`"${c}" cannot be used here.`);
    if ("([{".includes(op)) depth++; else if (")]}".includes(op)) { if (--depth < 0) fail(`This "${op}" has no matching opening bracket.`); }
    out.push({ t: "op", v: op, l: line }); i += op.length;
  }
  if (depth) fail("A bracket was opened and never closed.");
  if (!start) out.push({ t: "nl", v: "", l: line });
  while (indents.length > 1) { indents.pop(); out.push({ t: "out", v: "", l: line }); }
  out.push({ t: "end", v: "", l: line });
  return out;
}

const BINARY: Record<string, number> = { "+": 1, "-": 1, "*": 2, "/": 2, "//": 2, "%": 2 };
const COMPARE = new Set(["==", "!=", "<", ">", "<=", ">=", "in", "is", "not"]);

export function parse(src: string): Stmt[] {
  const toks = lex(src); let p = 0, depth = 0, loops = 0, funcs = 0;
  const at = () => toks[p]!, is = (v: string) => at().t === "op" && at().v === v;
  const fail = (m: string, l = at().l): never => { throw new ScriptError(m, l); };
  const eat = (v: string) => (is(v) ? (p++, true) : false);
  const show = () => ({ nl: "the end of the line", in: "an indented line", out: "the end of the block", end: "the end of the script" } as Record<string, string>)[at().t] ?? `"${at().v}"`;
  const need = (v: string) => { if (!eat(v)) fail(`Expected "${v}" but found ${show()}.`); };
  const name = () => (at().t === "name" ? toks[p++]!.v : fail(`Expected a name but found ${show()}.`));
  const deep = <T>(f: () => T): T => { if (++depth > 60) fail("This is nested too deeply."); const r = f(); depth--; return r; };

  const expr = (): Expr => deep(() => {
    if (is("lambda")) { const l = toks[p++]!.l, ps = params(":"); need(":"); return { k: "lambda", params: ps, body: expr(), l }; }
    const a = or(); if (!is("if")) return a;
    const l = toks[p++]!.l, c = or(); need("else"); return { k: "ifx", c, a, b: expr(), l };
  });
  const or = (): Expr => { let a = and(); while (is("or")) { const l = toks[p++]!.l; a = { k: "or", a, b: and(), l }; } return a; };
  const and = (): Expr => { let a = not(); while (is("and")) { const l = toks[p++]!.l; a = { k: "and", a, b: not(), l }; } return a; };
  const not = (): Expr => { if (is("not")) { const l = toks[p++]!.l; return { k: "un", op: "not", a: deep(not), l }; } return compare(); };
  const compare = (): Expr => {
    const a = binary(1), rest: [string, Expr][] = [];
    while (at().t === "op" && COMPARE.has(at().v)) { let op = toks[p++]!.v; if (op === "not") { need("in"); op = "not in"; } else if (op === "is" && eat("not")) op = "is not"; rest.push([op, binary(1)]); }
    if (is("=") && !rest.length) return a;
    return rest.length ? { k: "cmp", a, rest, l: a.l } : a;
  };
  const binary = (level: number): Expr => { if (level > 2) return unary(); let a = binary(level + 1); while (at().t === "op" && BINARY[at().v] === level) { const t = toks[p++]!; a = { k: "bin", op: t.v, a, b: binary(level + 1), l: t.l }; } return a; };
  const unary = (): Expr => { if (is("-") || is("+")) { const t = toks[p++]!; return { k: "un", op: t.v, a: deep(unary), l: t.l }; } const a = postfix(); if (is("**")) { const l = toks[p++]!.l; return { k: "bin", op: "**", a, b: deep(unary), l }; } return a; };
  const postfix = (): Expr => {
    let a = atom();
    for (;;) {
      const l = at().l;
      if (eat("(")) { const args: Expr[] = [], named: [string, Expr][] = []; while (!is(")")) { if (at().t === "name" && toks[p + 1]!.v === "=" && toks[p + 1]!.t === "op") { const n = name(); p++; named.push([n, expr()]); } else { if (named.length) fail("Unnamed values have to come before named ones."); const e = expr(); args.push(is("for") ? comp(e, null, l) : e); } if (!eat(",")) break; } need(")"); a = { k: "call", f: a, args, named, l }; }
      else if (eat(".")) a = { k: "attr", a, name: name(), l };
      else if (eat("[")) { const from = is(":") ? null : expr(); if (eat(":")) { const to = is("]") || is(":") ? null : expr(), step = eat(":") && !is("]") ? expr() : null; a = { k: "slice", a, from, to, step, l }; } else a = { k: "idx", a, i: from!, l }; need("]"); }
      else return a;
    }
  };
  const comp = (item: Expr, value: Expr | null, l: number): Expr => { need("for"); const target = targets(), iter = (need("in"), or()), conds: Expr[] = []; while (eat("if")) conds.push(or()); return { k: "comp", item, value, target, iter, conds, l }; };
  const targets = (): Expr => { const l = at().l, first = postfix(); if (!is(",")) return first; const items = [first]; while (eat(",")) { if (is("in") || is("=")) break; items.push(postfix()); } return { k: "tuple", items, l }; };
  const atom = (): Expr => {
    const t = at(), l = t.l; p++;
    if (t.t === "num") return { k: "const", v: t.n!, l };
    if (t.t === "str" || t.t === "fstr") {
      let e: Expr = t.t === "str" ? { k: "const", v: t.v, l } : fstring(t.v, l);
      while (at().t === "str" || at().t === "fstr") { const n = toks[p++]!; e = { k: "bin", op: "+", a: e, b: n.t === "str" ? { k: "const", v: n.v, l } : fstring(n.v, l), l }; }
      return e;
    }
    if (t.t === "name") return { k: "name", id: t.v, l };
    if (t.t === "op") {
      if (t.v === "True" || t.v === "False") return { k: "const", v: t.v === "True", l };
      if (t.v === "None") return { k: "const", v: null, l };
      if (t.v === "(") { if (eat(")")) return { k: "tuple", items: [], l }; const e = expr(); if (is("for")) { const c = comp(e, null, l); need(")"); return c; } if (!is(",")) { need(")"); return e; } const items = [e]; while (eat(",")) { if (is(")")) break; items.push(expr()); } need(")"); return { k: "tuple", items, l }; }
      if (t.v === "[") { const items: Expr[] = []; while (!is("]")) { const e = expr(); if (is("for")) { const c = comp(e, null, l); need("]"); return c; } items.push(e); if (!eat(",")) break; } need("]"); return { k: "list", items, l }; }
      if (t.v === "{") { const items: [Expr, Expr][] = []; while (!is("}")) { const k = expr(); need(":"); const v = expr(); if (is("for")) { const c = comp(k, v, l); need("}"); return c; } items.push([k, v]); if (!eat(",")) break; } need("}"); return { k: "dict", items, l }; }
    }
    p--; return fail(`Expected a value but found ${show()}.`);
  };
  const fstring = (s: string, l: number): Expr => {
    const parts: (string | { e: Expr; spec: string })[] = []; let text = "", i = 0;
    while (i < s.length) {
      if ((s[i] === "{" || s[i] === "}") && s[i + 1] === s[i]) { text += s[i]; i += 2; continue; }
      if (s[i] === "}") fail('A "}" in this text has no opening "{".', l);
      if (s[i] !== "{") { text += s[i++]; continue; }
      let j = i + 1, d = 0; while (j < s.length && (d || (s[j] !== "}" && s[j] !== ":"))) { if ("([{".includes(s[j]!)) d++; else if (")]}".includes(s[j]!)) d--; j++; }
      const end = s.indexOf("}", j); if (end < 0) fail('A "{" in this text is never closed.', l);
      let only: Stmt | undefined; try { [only] = parse(s.slice(i + 1, j).trim() || "?"); } catch (e) { fail((e as Error).message, l); }
      if (only?.k !== "expr") return fail("Only a value can go between { and }.", l);
      if (text) parts.push(text); text = ""; relabel(only.e, l); parts.push({ e: only.e, spec: s[j] === ":" ? s.slice(j + 1, end) : "" }); i = end + 1;
    }
    if (text) parts.push(text); return { k: "fstr", parts, l };
  };
  const params = (end: string): Param[] => { const out: Param[] = []; while (!is(end)) { if (is("*") || is("**")) fail("* and ** parameters are not available here."); const n = name(); if (out.some((o) => o.name === n)) fail(`"${n}" is used twice.`); if (end === ")" && eat(":")) expr(); const def = eat("=") ? expr() : null; if (!def && out.at(-1)?.def) fail("Parameters with a default have to come last."); out.push({ name: n, def }); if (!eat(",")) break; } return out; };
  const exprs = (): Expr => { const l = at().l, first = expr(); if (!is(",")) return first; const items = [first]; while (eat(",")) { if (at().t === "nl" || is("=") || is(")")) break; items.push(expr()); } return { k: "tuple", items, l }; };
  const assignable = (e: Expr): void => { if (e.k === "tuple" || e.k === "list") e.items.forEach(assignable); else if (e.k !== "name" && e.k !== "idx") fail(e.k === "attr" ? "Properties cannot be assigned. Use a function such as object.set_position()." : "Nothing can be assigned to this.", e.l); };

  const block = (): Stmt[] => deep(() => {
    need(":"); if (at().t !== "nl") return line(); p++;
    if (at().t !== "in") fail("The lines after a colon have to be indented."); p++;
    const out: Stmt[] = []; while (at().t !== "out" && at().t !== "end") out.push(...stmt()); if (at().t === "out") p++; return out;
  });
  const loop = (): Stmt[] => { loops++; const b = block(); loops--; return b; };
  const stmt = (): Stmt[] => {
    const l = at().l;
    if (at().t === "in") fail("This line is indented but nothing above it needs that.");
    if (at().t === "op") switch (at().v) {
      case "if": { p++; const c = expr(), then = block(); return [{ k: "if", c, then, else: otherwise(), l }]; }
      case "while": { p++; const c = expr(); return [{ k: "while", c, body: loop(), l }]; }
      case "for": { p++; const t = targets(); assignable(t); need("in"); const iter = exprs(); return [{ k: "for", t, iter, body: loop(), l }]; }
      case "def": { p++; const n = name(); need("("); const ps = params(")"); need(")"); if (eat("->")) expr(); const was = loops; loops = 0; funcs++; const body = block(); funcs--; loops = was; return [{ k: "def", name: n, params: ps, body, l }]; }
      case "try": { p++; const body = block(); let as: string | null = null, except: Stmt[] | null = null, fin: Stmt[] = []; if (eat("except")) { if (at().t === "name") { name(); if (eat("as")) as = name(); } except = block(); if (is("except")) fail("Only one except is available here."); } if (eat("finally")) fin = block(); if (!except && !fin.length) fail("try needs an except or a finally."); return [{ k: "try", body, as, except, fin, l }]; }
    }
    return line();
  };
  const otherwise = (): Stmt[] => { const l = at().l; if (eat("elif")) { const c = expr(), then = block(); return [{ k: "if", c, then, else: otherwise(), l }]; } return eat("else") ? block() : []; };
  const line = (): Stmt[] => { const out = [simple()]; while (eat(";")) if (at().t !== "nl") out.push(simple()); if (at().t !== "nl") fail(is("=") ? "Use == to compare, and = only to store a value." : `This line should end before ${show()}.`); p++; return out; };
  const simple = (): Stmt => {
    const l = at().l;
    if (at().t === "op") switch (at().v) {
      case "pass": p++; return { k: "pass", l };
      case "break": case "continue": { const k = toks[p++]!.v as "break" | "continue"; if (!loops) fail(`${k} only works inside a loop.`, l); return { k, l }; }
      case "return": p++; if (!funcs) fail("return only works inside a function.", l); return { k: "return", v: at().t === "nl" ? null : exprs(), l };
      case "global": case "nonlocal": { const what = toks[p++]!.v as "global" | "nonlocal", names = [name()]; while (eat(",")) names.push(name()); return { k: "scope", what, names, l }; }
      case "import": { p++; const mod = name(); return { k: "import", mod, as: eat("as") ? name() : mod, names: null, l }; }
      case "from": { p++; const mod = name(); need("import"); const names: [string, string][] = []; do { const n = name(); names.push([n, eat("as") ? name() : n]); } while (eat(",")); return { k: "import", mod, as: mod, names, l }; }
      case "raise": p++; return { k: "raise", v: at().t === "nl" ? null : expr(), l };
      case "assert": { p++; const c = expr(); return { k: "assert", c, m: eat(",") ? expr() : null, l }; }
      case "del": { p++; const t = postfix(); if (t.k !== "idx") fail("del removes an item, as in del things[0]."); return { k: "del", t, l }; }
    }
    const e = exprs();
    if (at().t === "op" && /^(\+|-|\*|\/|\/\/|%|\*\*)=$/.test(at().v)) { const op = toks[p++]!.v.slice(0, -1); if (e.k !== "name" && e.k !== "idx") assignable({ k: "const", v: null, l }); return { k: "aug", t: e, op, v: exprs(), l }; }
    if (is(":") && e.k === "name") { p++; expr(); if (!is("=")) return { k: "pass", l }; }
    if (!is("=")) return { k: "expr", e, l };
    const all = [e]; while (eat("=")) all.push(exprs()); const v = all.pop()!; all.forEach(assignable); return { k: "assign", targets: all, v, l };
  };
  const out: Stmt[] = []; while (at().t !== "end") out.push(...stmt()); return out;
}
function relabel(e: Expr, l: number): void { e.l = l; for (const v of Object.values(e)) if (v && typeof v === "object") { if ("k" in v) relabel(v as Expr, l); else if (Array.isArray(v)) for (const i of v.flat()) if (i && typeof i === "object" && "k" in i) relabel(i as Expr, l); } }
