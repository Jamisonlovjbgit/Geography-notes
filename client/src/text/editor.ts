/** One open document, shared live with whoever else has it open. */
import * as Y from "yjs";
import { EditorState, type Command, type Transaction } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { baseKeymap, chainCommands, exitCode, lift, setBlockType, toggleMark, wrapIn } from "prosemirror-commands";
import { keymap } from "prosemirror-keymap";
import { Fragment, type NodeType, type ResolvedPos } from "prosemirror-model";
import { prosemirrorToYXmlFragment, redo, undo, yCursorPlugin, ySyncPlugin, yUndoPlugin } from "y-prosemirror";
import { applyAwarenessUpdate, Awareness, encodeAwarenessUpdate, removeAwarenessStates } from "y-protocols/awareness";
import type { Game } from "../core/game.ts";
import type { ServerMessage } from "../../../shared/net/protocol.ts";
import { schema, readDoc } from "./schema.ts";
import { rpc } from "../core/api.ts";
export const b64 = (u: Uint8Array) => { let s = ""; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
export const bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
/** Turn a paragraph into a list item, or back. */
function list(type: NodeType): Command {
  return (state, dispatch) => { const { $from, $to } = state.selection, r = $from.blockRange($to); if (!r) return false; const item = schema.nodes.list_item!; for (let d = $from.depth; d > 0; d--) if ($from.node(d).type === item) { const outer = $from.node(d - 1); if (outer.type === type) return lift(state, dispatch); dispatch?.(state.tr.setNodeMarkup($from.before(d - 1), type)); return true; } if (!dispatch) return true; const items = []; for (let i = r.startIndex; i < r.endIndex; i++) { const n = r.parent.child(i); items.push(item.create(null, n.type === schema.nodes.paragraph ? n : schema.nodes.paragraph!.create(null, n.isTextblock ? n.content : null))); } dispatch(state.tr.replaceWith(r.start, r.end, type.create(null, Fragment.from(items))).scrollIntoView()); return true; };
}
const itemAt = ($p: ResolvedPos) => { for (let d = $p.depth; d > 0; d--) if ($p.node(d).type === schema.nodes.list_item) return d; return 0; };
const splitItem: Command = (state, dispatch) => { const { $from, empty } = state.selection, d = itemAt($from); if (!d || $from.depth !== d + 1) return false; if (empty && !$from.parent.content.size) return lift(state, dispatch); dispatch?.(state.tr.deleteSelection().split(state.selection.from, 2).scrollIntoView()); return true; };
const block = (type: string, attrs = {}): Command => (s, d) => { const t = schema.nodes[type]!, on = s.selection.$from.parent; return setBlockType(on.type === t && Object.entries(attrs).every(([k, v]) => on.attrs[k] === v) ? schema.nodes.paragraph! : t, attrs)(s, d); };
const attr = (name: string, value: unknown): Command => (s, d) => { const tr: Transaction = s.tr; s.doc.nodesBetween(s.selection.from, s.selection.to, (n, p) => { if (n.type === schema.nodes.paragraph || n.type === schema.nodes.heading) tr.setNodeMarkup(p, null, { ...n.attrs, [name]: value }); }); if (tr.docChanged) d?.(tr); return tr.docChanged; };
const markWith = (name: string, attrs: Record<string, unknown> | null): Command => (s, d) => { const m = schema.marks[name]!, { from, to, empty } = s.selection; let tr = s.tr; if (empty) tr = attrs ? tr.addStoredMark(m.create(attrs)) : tr.removeStoredMark(m); else { tr = tr.removeMark(from, to, m); if (attrs) tr = tr.addMark(from, to, m.create(attrs)); } d?.(tr); return true; };
export const COMMANDS = { bold: toggleMark(schema.marks.strong!), italic: toggleMark(schema.marks.em!), underline: toggleMark(schema.marks.underline!), strike: toggleMark(schema.marks.strike!), code: toggleMark(schema.marks.code!), h1: block("heading", { level: 1 }), h2: block("heading", { level: 2 }), h3: block("heading", { level: 3 }), p: setBlockType(schema.nodes.paragraph!), left: attr("align", null), center: attr("align", "center"), right: attr("align", "right"), bullets: list(schema.nodes.bullet_list!), numbers: list(schema.nodes.ordered_list!), quote: ((s, d) => (lift(s) && s.selection.$from.node(-1)?.type === schema.nodes.blockquote ? lift(s, d) : wrapIn(schema.nodes.blockquote!)(s, d))) as Command, codeblock: block("code_block"), rule: ((s, d) => { d?.(s.tr.replaceSelectionWith(schema.nodes.horizontal_rule!.create()).scrollIntoView()); return true; }) as Command, undo: ((s) => undo(s)) as Command, redo: ((s) => redo(s)) as Command } as const;

export class DocEditor {
  view!: EditorView; private y = new Y.Doc(); private frag = this.y.getXmlFragment("text"); private aware = new Awareness(this.y); private g: Game; private id: string; private timer: ReturnType<typeof setTimeout> | null = null; private live = false; private beat: ReturnType<typeof setInterval> | null = null; onChange: () => void = () => {}; people = new Set<string>(); private dirty = false; private closed = false; private prior: Game["onText"] = null;
  constructor(g: Game, id: string) { this.g = g; this.id = id; }
  async open(el: HTMLElement, name: string): Promise<void> {
    const island = this.g.play && this.g.saver ? await rpc<{ doc: unknown; state: string | null; version: number } | null>("gn_text_state", { p_island: this.island(), p_object: this.id }).catch(() => null) : null; if (this.closed) return; const known = this.g.world.texts.get(this.id) ?? this.g.world.data(this.id)?.props.doc ?? null;
    // Everybody must start from the same shared state. A document without one gets it from its text, built the same way everywhere.
    if (island?.state) Y.applyUpdate(this.y, bytes(island.state), "load"); if (!this.frag.length) { const seed = new Y.Doc(); seed.clientID = 1; prosemirrorToYXmlFragment(readDoc(known ?? island?.doc ?? { type: "doc", content: [{ type: "paragraph" }] }), seed.getXmlFragment("text")); Y.applyUpdate(this.y, Y.encodeStateAsUpdate(seed), "load"); }
    const hue = `hsl(${[...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 7)} 55% 38%)`; this.aware.setLocalStateField("user", { name, color: hue }); const cursor = (u: { name?: string; color?: string }) => { const s = document.createElement("span"), b = document.createElement("div"); s.className = "ProseMirror-yjs-cursor"; s.style.borderColor = b.style.background = /^hsl\([\d .%]+\)$/.test(u.color ?? "") ? u.color! : "#2c6a66"; b.textContent = String(u.name ?? "").slice(0, 24); s.append(b); return s; };
    const state = EditorState.create({ schema, plugins: [ySyncPlugin(this.frag), yCursorPlugin(this.aware, { cursorBuilder: cursor }), yUndoPlugin(), keymap({ "Mod-z": COMMANDS.undo, "Mod-y": COMMANDS.redo, "Mod-Shift-z": COMMANDS.redo, "Mod-b": COMMANDS.bold, "Mod-i": COMMANDS.italic, "Mod-u": COMMANDS.underline, "Shift-Enter": chainCommands(exitCode, (s, d) => { d?.(s.tr.replaceSelectionWith(schema.nodes.hard_break!.create()).scrollIntoView()); return true; }), Enter: splitItem }), keymap(baseKeymap)] });
    // Plugins already send changes while the view is being made, before `this.view` exists.
    const self = this; function apply(this: EditorView, tr: Transaction): void { if (this.isDestroyed) return; this.updateState(this.state.apply(tr)); self.view = this; self.onChange(); }
    this.view = new EditorView(el, { state, attributes: { role: "textbox", "aria-multiline": "true", "aria-label": "Document", spellcheck: "true" }, handleClickOn: (_v, _p, _n, _np, e) => { const a = (e.target as HTMLElement).closest("a"); if (a && (e.ctrlKey || e.metaKey)) { window.open(a.href, "_blank", "noopener,noreferrer"); return true; } return false; }, dispatchTransaction: apply });
    this.y.on("update", (u: Uint8Array, from: unknown) => { if (from !== "net" && from !== "load") { if (this.live) this.g.play.send({ t: "y", id: this.id, u: b64(u) }); this.later(); } this.g.world.setText(this.id, this.json()); }); this.aware.on("update", ({ added, updated, removed }: Record<"added" | "updated" | "removed", number[]>, from: unknown) => { this.people = new Set([...this.aware.getStates()].filter(([k]) => k !== this.y.clientID).map(([, s]) => String((s as { user?: { name?: string } }).user?.name ?? "Someone"))); this.onChange(); if (from !== "net" && this.live) this.g.play.send({ t: "yaware", id: this.id, u: b64(encodeAwarenessUpdate(this.aware, [...added, ...updated, ...removed])) }); });
    this.prior = this.g.onText; this.g.onText = (m) => this.receive(m); this.join(); this.beat = setInterval(() => { const s = this.aware.getLocalState(); if (this.live && s) this.aware.setLocalState(s); }, 15000); this.view.focus();
  }
  private island(): string { return (this.g as unknown as { saver: { island: string } }).saver.island; }
  private join(): void { this.g.play.send({ t: "yopen", id: this.id, state: b64(Y.encodeStateAsUpdate(this.y)) }); }
  private receive(m: ServerMessage): void {
    if (m.t === "welcome") { this.live = false; this.join(); return; } if (!("id" in m) || m.id !== this.id) return; if (m.t === "ystate") { Y.applyUpdate(this.y, bytes(m.state), "net"); this.live = true; const mine = Y.encodeStateAsUpdate(this.y, Y.encodeStateVectorFromUpdate(bytes(m.state))); if (mine.length > 2) this.g.play.send({ t: "y", id: this.id, u: b64(mine) }); this.aware.setLocalState(this.aware.getLocalState()); } else if (m.t === "y") Y.applyUpdate(this.y, bytes(m.u), "net"); else if (m.t === "yaware") applyAwarenessUpdate(this.aware, bytes(m.u), "net");
  }
  json(): unknown { return this.view.state.doc.toJSON(); }
  run(c: Command): void { c(this.view.state, this.view.dispatch, this.view); this.view.focus(); }
  mark(name: string, attrs: Record<string, unknown> | null): void { this.run(markWith(name, attrs)); }
  active(name: string, attrs: Record<string, unknown> = {}): boolean { if (!this.view) return false; const s = this.view.state, m = schema.marks[name], { from, to, empty, $from } = s.selection; if (m) return empty ? !!m.isInSet(s.storedMarks ?? $from.marks()) : s.doc.rangeHasMark(from, to, m); for (let d = $from.depth; d > 0; d--) if ($from.node(d).type.name === name && Object.entries(attrs).every(([k, v]) => ($from.node(d).attrs[k] ?? null) === v)) return true; return false; }
  words(): number { return this.view?.state.doc.textBetween(0, this.view.state.doc.content.size, " ").split(/\s+/).filter(Boolean).length ?? 0; }
  private later(): void { this.dirty = true; if (this.timer) clearTimeout(this.timer); this.timer = setTimeout(() => this.store(), 900); }
  private store(): void { if (!this.dirty) return; this.dirty = false; this.g.write(this.id, this.json(), b64(Y.encodeStateAsUpdate(this.y))); }
  close(): void { this.closed = true; if (this.timer) clearTimeout(this.timer); if (this.beat) clearInterval(this.beat); if (this.view) { this.store(); removeAwarenessStates(this.aware, [this.y.clientID], "close"); this.view.destroy(); } this.g.play.send({ t: "yclose", id: this.id }); this.g.onText = this.prior; this.aware.destroy(); this.y.destroy(); }
}
