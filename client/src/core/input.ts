/** Keyboard, mouse, controller and touch, turned into named actions. Nothing here knows what an action does. */
import { pad, settings } from "./state.ts";

export const ACTIONS = {
  forward: ["KeyW", "Walk forward"], back: ["KeyS", "Walk back"], left: ["KeyA", "Walk left"], right: ["KeyD", "Walk right"], jump: ["Space", "Jump, swim up"], run: ["ShiftLeft", "Run"], crouch: ["KeyC", "Crouch, swim down"],
  interact: ["KeyE", "Interact"], edit: ["Tab", "Open or close the editor"], shelf: ["KeyI", "Tool shelf"], tab: ["KeyT", "New tab"], map: ["KeyM", "Map"], journal: ["KeyJ", "Journal"], people: ["KeyP", "People"], clubs: ["KeyU", "Clubs"], chat: ["Enter", "Chat"], emote: ["KeyB", "Emotes"], view: ["KeyV", "Switch first and third person"], photo: ["KeyO", "Photo mode"], voice: ["KeyY", "Voice on or off"], menu: ["Escape", "Menu"], dev: ["F12", "Developer tools"], help: ["F1", "Controls"],
} as const satisfies Record<string, readonly [string, string]>;
export type Action = keyof typeof ACTIONS;
export const keyOf = (a: Action): string => settings.value.keys[a] ?? ACTIONS[a][0];
const NAMES: Record<string, string> = { Space: "Space", Escape: "Esc", Enter: "Enter", ShiftLeft: "Shift", ShiftRight: "Right Shift", ControlLeft: "Ctrl", AltLeft: "Alt", Backquote: "`", ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→" };
export const keyName = (code: string): string => NAMES[code] ?? code.replace(/^Key|^Digit/, "").replace("Numpad", "Num ");
/** True while a text field, document or code editor has the keyboard. No shortcut may act then. */
export function typing(t: EventTarget | null = document.activeElement): boolean { const e = t as HTMLElement | null; return !!e?.closest?.("input, textarea, select, [contenteditable=true], .cm-editor, .ProseMirror, .blocklyWidgetDiv, .blocklyDropDownDiv"); }

const PAD: Partial<Record<Action, number>> = { jump: 0, crouch: 1, interact: 2, shelf: 3, run: 10, edit: 8, menu: 9, map: 12, emote: 13 };
export class Input {
  look = { x: 0, y: 0 }; stick = { x: 0, y: 0 }; private down = new Set<string>(); private held = new Set<Action>(); private padWas = new Set<number>(); private handlers = new Map<Action, () => void>(); touchHeld = new Set<Action>(); blocked: () => boolean = () => false;
  constructor() {
    window.addEventListener("keydown", (e) => {
      if (typing(e.target)) return; pad.value = false; this.down.add(e.code); if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      for (const a of Object.keys(ACTIONS) as Action[]) if (keyOf(a) === e.code) { const h = this.handlers.get(a); if (h) { if (this.blocked() && a !== "menu" && a !== "dev") continue; e.preventDefault(); h(); } }
      if ((e.code === "Space" || e.code === "Tab") && !this.blocked()) e.preventDefault(); // panels need both for their buttons
    });
    window.addEventListener("keyup", (e) => this.down.delete(e.code)); window.addEventListener("blur", () => { this.down.clear(); this.touchHeld.clear(); }); document.addEventListener("focusin", () => { if (typing()) this.down.clear(); });
  }
  on(a: Action, run: () => void): void { this.handlers.set(a, run); }
  run(a: Action): void { this.handlers.get(a)?.(); }
  /** Whether a physical key is down, for the editor camera. */
  key(code: string): boolean { return this.down.has(code) && !typing(); }
  holds(a: Action): boolean { if (typing() || this.blocked()) return false; const k = keyOf(a); return this.down.has(k) || (k === "ShiftLeft" && this.down.has("ShiftRight")) || this.held.has(a) || this.touchHeld.has(a); }
  /** Which way to walk, from keys, the left stick or the touch stick. Length is at most one. */
  walk(): { x: number; y: number } { let x = (this.holds("right") ? 1 : 0) - (this.holds("left") ? 1 : 0) + this.stick.x, y = (this.holds("forward") ? 1 : 0) - (this.holds("back") ? 1 : 0) + this.stick.y; const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; } return { x, y }; }
  poll(dt: number): void {
    const p = navigator.getGamepads?.().find((g) => g?.connected); this.held.clear(); if (!p) { if (pad.value) { pad.value = false; this.stick = { x: 0, y: 0 }; } return; }
    const dead = (v = 0) => (Math.abs(v) < 0.16 ? 0 : (v - Math.sign(v) * 0.16) / 0.84), lx = dead(p.axes[0]), ly = dead(p.axes[1]), rx = dead(p.axes[2]), ry = dead(p.axes[3]); if (lx || ly || rx || ry || p.buttons.some((b) => b.pressed)) pad.value = true; if (!pad.value) return;
    this.stick = { x: lx, y: -ly }; this.look.x += rx * Math.abs(rx) * 1100 * dt; this.look.y += ry * Math.abs(ry) * 800 * dt; const now = new Set<number>(); p.buttons.forEach((b, i) => b.pressed && now.add(i));
    for (const [a, i] of Object.entries(PAD) as [Action, number][]) if (now.has(i)) { this.held.add(a); if (!this.padWas.has(i) && (!this.blocked() || a === "menu")) this.handlers.get(a)?.(); } this.padWas = now;
  }
}
