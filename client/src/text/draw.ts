/** Draws a document onto a canvas, for the boards and signs in the world. Reads the same JSON the editor writes. */
export interface DocNode { type: string; attrs?: Record<string, any>; content?: DocNode[]; text?: string; marks?: { type: string; attrs?: Record<string, any> }[] }
interface Run { text: string; font: string; color: string; size: number; back?: string; line?: boolean; strike?: boolean; lift?: number }
interface Row { runs: { r: Run; x: number; w: number }[]; h: number; base: number; x: number; w: number; align: string; mark?: string; pad: number; fill?: string; bar?: string; rule?: boolean; image?: DocNode }
export const FACE = '"Atkinson Hyperlegible Next Variable", "Atkinson Hyperlegible Next", sans-serif', TITLE = '"Young Serif", Georgia, serif', MONO = '"Atkinson Hyperlegible Mono Variable", ui-monospace, monospace';
const HEAD = [0, 2.1, 1.6, 1.25, 1.1], INK = "#26302f";

export function isEmptyDoc(d: unknown): boolean { const n = d as DocNode | null; return !n || !JSON.stringify(n).includes('"text":"'); }
export function docText(d: unknown): string { const n = d as DocNode | null; if (!n) return ""; if (n.text) return n.text; const s = (n.content ?? []).map(docText).join(n.type === "doc" || n.type.endsWith("list") || n.type === "blockquote" ? "\n" : ""); return s; }
export const plainDoc = (text: string): DocNode => ({ type: "doc", content: text.split("\n").map((t) => ({ type: "paragraph", ...(t ? { content: [{ type: "text", text: t }] } : {}) })) });

function layout(ctx: CanvasRenderingContext2D, doc: DocNode, width: number, unit: number, ink: string): { rows: Row[]; height: number } {
  const rows: Row[] = []; let height = 0; const push = (r: Row, gap = 0) => { r.pad += gap; rows.push(r); height += r.h + r.pad; };
  const inline = (n: DocNode, size: number, face: string, weight: number, color: string): Run[] => (n.content ?? []).flatMap((c): Run[] => {
    if (c.type === "hard_break") return [{ text: "\n", font: "", color, size }]; if (!c.text) return []; const m = new Map((c.marks ?? []).map((k) => [k.type, k.attrs ?? {}])), sc = m.has("code") ? 0.9 : m.has("sub") || m.has("sup") ? 0.68 : 1, own = Number(m.get("size")?.value ?? m.get("size")?.size ?? 1) || 1, s = size * sc * Math.min(4, Math.max(0.5, own > 6 ? own / 16 : own));
    return [{ text: c.text, size: s, font: `${m.has("em") ? "italic " : ""}${m.has("strong") ? 700 : weight} ${s}px ${m.has("code") ? MONO : (m.get("font")?.family ?? face)}`, color: m.get("color")?.color ?? m.get("color")?.value ?? (m.has("link") ? "#1f6f8b" : color), line: m.has("underline") || m.has("link"), strike: m.has("strike"), lift: m.has("sup") ? -0.35 : m.has("sub") ? 0.15 : 0, ...(m.has("highlight") ? { back: m.get("highlight")?.color ?? "#ffe08a" } : m.has("code") ? { back: "rgba(40,60,60,.1)" } : {}) }];
  });
  const flow = (runs: Run[], size: number, left: number, align: string, gap: number, level: number, extra: Partial<Row> = {}) => {
    const max = Math.max(20, width - left); let row: Row = { runs: [], h: 0, base: 0, x: left, w: 0, align, pad: 0, ...extra }, first = true; const lh = 1.28 * level;
    const end = () => { const s = Math.max(size, ...row.runs.map((r) => r.r.size)); row.h = s * lh; row.base = s * (0.98 + (lh - 1.28) / 2); while (row.runs.length && !row.runs.at(-1)!.r.text.trim()) row.w -= row.runs.pop()!.w; push(row, first ? gap : 0); first = false; row = { runs: [], h: 0, base: 0, x: left, w: 0, align, pad: 0, ...(extra.fill ? { fill: extra.fill } : {}), ...(extra.bar ? { bar: extra.bar } : {}) }; };
    for (const r of runs) for (const word of r.text.split(/(\n|\s+)/)) {
      if (!word) continue; if (word === "\n") { end(); continue; } ctx.font = r.font; let w = ctx.measureText(word).width; if (row.w + w > max && row.runs.length && word.trim()) end(); if (!row.runs.length && !word.trim()) continue;
      let rest = word; while (w > max && rest.length > 1) { let n = rest.length; while (n > 1 && ctx.measureText(rest.slice(0, n)).width > max) n--; const cut = rest.slice(0, n), cw = ctx.measureText(cut).width; row.runs.push({ r: { ...r, text: cut }, x: 0, w: cw }); row.w = cw; end(); rest = rest.slice(n); w = ctx.measureText(rest).width; }
      if (rest) { row.runs.push({ r: { ...r, text: rest }, x: row.w, w }); row.w += w; }
    } end();
  };
  const walk = (n: DocNode, left: number, mark?: string) => {
    const a = n.attrs ?? {}, align = a.align ?? "left", gap = rows.length ? unit * (typeof a.gap === "number" && a.gap ? Math.min(3, a.gap) * 0.5 : 0.36) : 0, lh = typeof a.line === "number" ? a.line : 1;
    switch (n.type) {
      case "heading": { const s = unit * (HEAD[a.level ?? 1] ?? 1); return flow(inline(n, s, (a.level ?? 1) < 3 ? TITLE : FACE, (a.level ?? 1) < 3 ? 400 : 700, ink), s, left, align, rows.length ? gap + s * 0.22 : 0, lh * 0.94); }
      case "paragraph": return flow(inline(n, unit, FACE, 400, ink), unit, left, align, gap, lh, mark ? { mark } : {});
      case "code_block": { const s = unit * 0.88, lines = docText(n).split("\n"); lines.forEach((t, i) => push({ runs: [{ r: { text: t || " ", font: `400 ${s}px ${MONO}`, color: ink, size: s }, x: 0, w: 0 }], h: s * 1.4, base: s * 1.02, x: left + unit * 0.5, w: 0, align: "left", pad: i ? 0 : gap, fill: "rgba(40,60,60,.08)" })); return; }
      case "blockquote": { const from = rows.length; for (const c of n.content ?? []) walk(c, left + unit); for (const r of rows.slice(from)) r.bar = "#4f8a86"; return; }
      case "bullet_list": case "ordered_list": case "task_list": case "check_list": (n.content ?? []).forEach((item, i) => { const sign = n.type === "ordered_list" ? `${(a.order ?? 1) + i}.` : n.type === "bullet_list" ? "•" : item.attrs?.checked || item.attrs?.done ? "☑" : "☐"; (item.content ?? []).forEach((c, k) => walk(c, left + unit * 1.5, k ? undefined : sign)); }); return;
      case "horizontal_rule": case "rule": push({ runs: [], h: unit * 0.9, base: 0, x: left, w: 0, align: "left", pad: 0, rule: true }); return;
      default: for (const c of n.content ?? []) walk(c, left);
    }
  };
  walk(doc, 0); return { rows, height };
}

/** Fit a document to a canvas. Text shrinks before it is cut off, and long documents show their beginning. */
export function drawDoc(canvas: HTMLCanvasElement, doc: unknown, o: { bg: string | null; ink?: string; big?: boolean; middle?: boolean }): void {
  const ctx = canvas.getContext("2d")!, W = canvas.width, H = canvas.height, ink = o.ink ?? INK; ctx.clearRect(0, 0, W, H); if (o.bg) { ctx.fillStyle = o.bg; ctx.fillRect(0, 0, W, H); }
  if (!doc) return; const pad = o.bg ? Math.min(W, H) * 0.07 : Math.min(W, H) * 0.03, w = W - pad * 2, h = H - pad * 2; let hi = H * (o.big ? 0.62 : 0.11), lo = H * (o.big ? 0.1 : 0.038), unit = hi, l = layout(ctx, doc as DocNode, w, unit, ink);
  const wide = () => Math.max(0, ...l.rows.map((r) => r.w)); if (l.height > h || (o.big && l.rows.length > ((doc as DocNode).content?.length ?? 1))) { for (let i = 0; i < 9; i++) { unit = (hi + lo) / 2; l = layout(ctx, doc as DocNode, w, unit, ink); if (l.height > h || wide() > w || (o.big && l.rows.length > ((doc as DocNode).content?.length ?? 1) && unit > H * 0.2)) hi = unit; else lo = unit; } unit = lo; l = layout(ctx, doc as DocNode, w, unit, ink); }
  ctx.save(); ctx.beginPath(); ctx.rect(pad, pad, w, h + pad * 0.5); ctx.clip(); ctx.textBaseline = "alphabetic"; let y = pad + (o.big || o.middle ? Math.max(0, (h - l.height) / 2) : 0); if (!o.bg) { ctx.shadowColor = "rgba(255,253,245,.95)"; ctx.shadowBlur = Math.max(3, unit * 0.12); }
  for (const r of l.rows) {
    y += r.pad; if (y > H) break; const x0 = pad + r.x + (r.align === "center" ? (w - r.x - r.w) / 2 : r.align === "right" ? w - r.x - r.w : 0); if (r.fill) { ctx.fillStyle = r.fill; ctx.fillRect(pad + r.x - unit * 0.5, y, w - r.x + unit * 0.5, r.h + 1); } if (r.bar) { ctx.fillStyle = r.bar; ctx.fillRect(pad + r.x - unit * 0.75, y, unit * 0.16, r.h + 1); } if (r.rule) { ctx.fillStyle = "rgba(40,60,60,.3)"; ctx.fillRect(pad, y + r.h / 2, w, Math.max(1, unit * 0.05)); }
    if (r.mark) { ctx.font = `600 ${unit}px ${FACE}`; ctx.fillStyle = ink; ctx.fillText(r.mark, pad + r.x - unit * 1.2, y + r.base); }
    for (const { r: t, x, w: tw } of r.runs) { const by = y + r.base + (t.lift ?? 0) * t.size; if (t.back) { ctx.fillStyle = t.back; ctx.fillRect(x0 + x - 1, by - t.size * 0.86, tw + 2, t.size * 1.14); } ctx.font = t.font; ctx.fillStyle = t.color; ctx.fillText(t.text, x0 + x, by); if (!o.bg) ctx.fillText(t.text, x0 + x, by); if (t.line) ctx.fillRect(x0 + x, by + t.size * 0.1, tw, Math.max(1, t.size * 0.055)); if (t.strike) ctx.fillRect(x0 + x, by - t.size * 0.28, tw, Math.max(1, t.size * 0.055)); }
    y += r.h;
  } ctx.restore();
}
