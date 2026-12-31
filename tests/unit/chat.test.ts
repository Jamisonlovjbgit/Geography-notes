import { describe, expect, it } from "vitest";
import { cardOf, cards, format, inline, plain, readMentions, writeMentions } from "../../shared/chat/format.ts";
import { merge } from "../../shared/chat/feed.ts";

const A = "11111111-1111-4111-8111-111111111111", B = "22222222-2222-4222-8222-222222222222", people = [{ id: A, name: "Ada" }, { id: B, name: "Ada Lovelace" }];

describe("message text", () => {
  it("nests marks", () => expect(inline("a **b *c***")).toMatchObject([{ t: "text", s: "a " }, { t: "bold" }]));
  it("keeps HTML as plain text", () => expect(format("<img src=x onerror=alert(1)>")).toEqual([{ t: "p", c: [{ t: "text", s: "<img src=x onerror=alert(1)>" }] }]));
  it("links only http addresses", () => { expect(inline("javascript:alert(1)")).toEqual([{ t: "text", s: "javascript:alert(1)" }]); expect(inline("see https://a.example/b.")).toEqual([{ t: "text", s: "see " }, { t: "link", url: "https://a.example/b" }, { t: "text", s: "." }]); });
  it("leaves names with underscores and lone stars alone", () => { expect(inline("snake_case_name")).toEqual([{ t: "text", s: "snake_case_name" }]); expect(inline("2 * 3 * 4")).toEqual([{ t: "text", s: "2 * 3 * 4" }]); });
  it("does not format inside code", () => expect(format("```py\n**x**\n```")).toEqual([{ t: "code", s: "**x**" }]));
  it("makes lists and quotes", () => expect(format("> old\n- one\n- two").map((b) => b.t)).toEqual(["quote", "list"]));
  it("hides spoilers in previews", () => expect(plain("it was ||Bob|| **again**", () => "")).toBe("it was ▒▒▒ again"));
  it("stays quick on hostile text", () => { const t = performance.now(); for (const s of ["*", "_", "|", "~", "`", "**a", "<@", "||a"]) format(s.repeat(2000).slice(0, 2000)); expect(performance.now() - t).toBeLessThan(500); });
});
describe("mentions", () => {
  it("prefers the longest name", () => expect(writeMentions("@Ada Lovelace and @ada, hi", people, false)).toBe(`<@${B}> and <@${A}>, hi`));
  it("ignores e-mail addresses and longer words", () => expect(writeMentions("me@ada.com @Adam", people, false)).toBe("me@ada.com @Adam"));
  it("only offers everyone to those allowed", () => { expect(writeMentions("@everyone", people, false)).toBe("@everyone"); expect(writeMentions("@everyone", people, true)).toBe("<@everyone>"); });
  it("survives being edited", () => { const s = `<@${B}> look`; expect(writeMentions(readMentions(s, (id) => people.find((p) => p.id === id)?.name), people, false)).toBe(s); });
});
describe("cards", () => {
  const o = "https://gn.example";
  it("knows islands and clubs of this site only", () => { expect(cardOf(`${o}/?island=${A}`, o)).toEqual({ kind: "island", id: A }); expect(cardOf(`${o}/?club=abcdefgh23`, o)).toEqual({ kind: "club", code: "abcdefgh23" }); expect(cardOf("https://evil.example/?club=abcdefgh23", o)).toBeNull(); });
  it("shows each once, three at most", () => expect(cards(`${`${o}/?island=${A} `.repeat(5)}${["a", "b", "c", "d"].map((x) => `${o}/?club=${x.repeat(10)}`).join(" ")}`, o)).toHaveLength(3));
});
describe("laying a page over what is loaded", () => {
  const l = (...ids: number[]) => ids.map((id) => ({ id })), ids = (x: { id: number }[]) => x.map((y) => y.id);
  it("keeps older lines and drops deleted ones", () => expect(ids(merge(l(1, 2, 3, 4, 5), l(3, 5, 6), false))).toEqual([1, 2, 3, 5, 6]));
  it("replaces everything when the page is the whole channel", () => { expect(ids(merge(l(1, 2), l(2), true))).toEqual([2]); expect(merge(l(1), [], true)).toEqual([]); });
});
