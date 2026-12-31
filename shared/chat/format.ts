/**
 * What people type, turned into a small tree. The interface draws the tree itself, so nothing a player
 * writes ever becomes HTML. Supports **bold**, *italic*, ~~struck~~, ||hidden||, `code`, ``` blocks,
 * > quotes, - lists, links and mentions stored as <@id>.
 */
export type Inline = { t: "text"; s: string } | { t: "bold" | "italic" | "strike" | "hidden"; c: Inline[] } | { t: "code"; s: string } | { t: "link"; url: string } | { t: "who"; id: string } | { t: "everyone" };
export type Block = { t: "p" | "quote"; c: Inline[] } | { t: "list"; items: Inline[][] } | { t: "code"; s: string };

const PART = /`([^`\n]+)`|\*\*(?=\S)(.+?)\*\*(?!\*)|~~(?=\S)(.+?)~~|\|\|(?=\S)(.+?)\|\||(?<![\w*])\*(?=[^\s*])([^*]+?)\*(?![\w*])|(?<!\w)_(?=[^\s_])([^_]+?)_(?!\w)|<@(everyone|[0-9a-f-]{36})>|(https?:\/\/[^\s<>]+)/g;
export function inline(s: string, deep = 0): Inline[] {
  const out: Inline[] = [], text = (x: string) => { if (!x) return; const l = out.at(-1); if (l?.t === "text") l.s += x; else out.push({ t: "text", s: x }); }; let at = 0; if (deep > 5) return [{ t: "text", s }];
  for (const m of s.matchAll(PART)) {
    text(s.slice(at, m.index)); at = m.index + m[0].length; const [all, code, bold, strike, hidden, star, under, who, url] = m;
    if (code) out.push({ t: "code", s: code }); else if (bold) out.push({ t: "bold", c: inline(bold, deep + 1) }); else if (strike) out.push({ t: "strike", c: inline(strike, deep + 1) }); else if (hidden) out.push({ t: "hidden", c: inline(hidden, deep + 1) }); else if (star || under) out.push({ t: "italic", c: inline((star ?? under)!, deep + 1) });
    else if (who) out.push(who === "everyone" ? { t: "everyone" } : { t: "who", id: who });
    else if (url) { const end = /[.,;:!?'")\]*_~|]+$/.exec(url), clean = end ? url.slice(0, end.index) : url; if (URL.canParse(clean)) out.push({ t: "link", url: clean }); else text(clean); if (end) text(end[0]); } else text(all);
  }
  text(s.slice(at)); return out;
}
export function format(source: string): Block[] {
  const out: Block[] = [];
  source.split(/```(?:[a-z]*\n)?([\s\S]*?)```/).forEach((part, i) => {
    if (i % 2) { if (part.trim()) out.push({ t: "code", s: part.replace(/\n$/, "") }); return; } let lines: string[] = [], kind: "p" | "quote" | "list" = "p";
    const flush = () => { if (lines.join("").trim()) out.push(kind === "list" ? { t: "list", items: lines.map((l) => inline(l)) } : { t: kind, c: inline(lines.join("\n").replace(/^\n+|\n+$/g, "")) }); lines = []; };
    for (const line of part.split("\n")) { const q = /^> ?(.*)/.exec(line), li = /^[-*] (.+)/.exec(line), next = q ? "quote" : li ? "list" : "p"; if (next !== kind) { flush(); kind = next; } lines.push(q ? q[1]! : li ? li[1]! : line); } flush();
  });
  return out;
}
/** One line without any marks, for previews. */
export const plain = (s: string, name: (id: string) => string): string => s.replace(/<@([0-9a-f-]{36})>/g, (_, id: string) => `@${name(id)}`).replace(/<@everyone>/g, "@everyone").replace(/\|\|[^|]*\|\|/g, "▒▒▒").replace(/\*\*|~~|`+/g, "").replace(/\s+/g, " ").trim();

interface Person { id: string; name: string }
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** "@Ada Lovelace" becomes <@id>. The longest name wins, so "Ada" never claims "Ada Lovelace". */
export function writeMentions(text: string, people: readonly Person[], everyone: boolean): string {
  const by = new Map(people.map((p) => [p.name.toLowerCase(), p.id])); if (everyone) by.set("everyone", "everyone"); const names = [...by.keys()].sort((a, b) => b.length - a.length).map(escape); if (!names.length) return text;
  return text.replace(new RegExp(`(?<![\\p{L}\\p{N}_@<])@(${names.join("|")})(?![\\p{L}\\p{N}_])`, "giu"), (_, n: string) => `<@${by.get(n.toLowerCase())}>`);
}
export const readMentions = (text: string, name: (id: string) => string | undefined): string => text.replace(/<@([0-9a-f-]{36})>/g, (all, id: string) => (name(id) ? `@${name(id)}` : all)).replace(/<@everyone>/g, "@everyone");

/** Links to islands and clubs inside a message. They are shown as cards, and the database decides what a card may say. */
export type Card = { kind: "island"; id: string } | { kind: "club"; code: string };
export function cards(text: string, origin: string): Card[] {
  const out: Card[] = []; for (const [url] of text.matchAll(/https?:\/\/[^\s<>]+/g)) { const c = cardOf(url, origin); if (c && !out.some((o) => JSON.stringify(o) === JSON.stringify(c)) && out.length < 3) out.push(c); } return out;
}
export function cardOf(url: string, origin: string): Card | null {
  if (!URL.canParse(url)) return null; const u = new URL(url); if (u.origin !== origin) return null;
  const island = u.searchParams.get("island"), code = u.searchParams.get("club"); return island && /^[0-9a-f-]{36}$/.test(island) ? { kind: "island", id: island } : code && /^[a-z2-9]{10}$/.test(code) ? { kind: "club", code } : null;
}
