import { beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { freshDb, refusal } from "./helpers.ts";

let w: Awaited<ReturnType<typeof freshDb>>, owner: string, admin: string, mod: string, member: string, stranger: string, club: string, general: string, news: string, voice: string;
const send = (u: string, body: string, channel = general, reply: number | null = null, key = randomUUID()) => w.call(u, "gn_club_send", { p_channel: channel, p_key: key, p_body: body, p_reply: reply });
const read = (u: string, channel = general) => w.call<any[]>(u, "gn_club_messages", { p_channel: channel });
const mine = async (u: string) => (await w.call<any[]>(u, "gn_my_clubs")).find((c) => c.id === club);
const make = (u: string, over: Record<string, unknown> = {}) => w.call<string>(u, "gn_create_club", { p_key: randomUUID(), p_name: "Cartographers", ...over });
const join = async (u: string, c = club, by = owner) => w.call(u, "gn_join_club", { p_code: await w.call<string>(by, "gn_make_club_invite", { p_club: c }) });

beforeAll(async () => {
  w = await freshDb(); [owner, admin, mod, member, stranger] = await Promise.all(["Owner One", "Adam", "Mona", "Mem", "Stranger"].map(w.player)) as [string, string, string, string, string];
  club = await make(owner); const c = (await mine(owner)).channels as any[]; [news, general, voice] = ["news", "general", "Lounge"].map((n) => c.find((x) => x.name === n).id) as [string, string, string];
  for (const u of [admin, mod, member]) await join(u); await w.call(owner, "gn_club_role", { p_club: club, p_user: admin, p_role: "admin" }); await w.call(owner, "gn_club_role", { p_club: club, p_user: mod, p_role: "moderator" });
});

describe("a club", () => {
  it("is made once even when asked twice, with something to talk in", async () => {
    const key = randomUUID(), a = await make(owner, { p_key: key }), b = await make(owner, { p_key: key }); expect(a).toBe(b); expect((await mine(owner)).channels.map((c: any) => c.kind)).toEqual(["news", "text", "voice"]); await w.call(owner, "gn_delete_club", { p_club: a, p_name: "Cartographers" });
  });
  it("shows outsiders nothing, and no table can be read or written directly", async () => {
    for (const [fn, args] of [["gn_club_messages", { p_channel: general }], ["gn_club_people", { p_club: club }], ["gn_club_send", { p_channel: general, p_key: randomUUID(), p_body: "hi" }], ["gn_club_pins", { p_channel: general }], ["gn_make_club_invite", { p_club: club }], ["gn_club_seen", { p_channel: general, p_id: 1 }], ["gn_save_channel", { p_club: club, p_channel: null, p_patch: { name: "x" } }], ["gn_update_club", { p_club: club, p_patch: { name: "Mine" } }]] as const) expect(await refusal(w.call(stranger, fn, args)), fn).toBe("no_access");
    for (const t of ["gn_clubs", "gn_club_members", "gn_club_bans", "gn_club_channels", "gn_club_messages", "gn_club_reactions", "gn_club_reads", "gn_club_invites"]) { expect(await refusal(w.select(owner, `select * from public.${t}`)), t).toBe("42501"); expect(await refusal(w.select(null, `select * from public.${t}`)), t).toBe("42501"); expect(await refusal(w.select(owner, `delete from public.${t}`)), t).toBe("42501"); }
    for (const fn of ["gn_my_clubs", "gn_find_clubs", "gn_hub_ticket"]) expect(await refusal(w.call(null, fn)), fn).toBe("42501"); expect(await refusal(w.select(owner, "select gn_private.club_rank($1, $2)", [club, owner]))).toBe("42501"); expect(await refusal(w.select(owner, "select gn_private.club_admit($1, $2)", [club, stranger]))).toBe("42501");
  });
  it("can be found only when it is open", async () => {
    expect(await w.call(stranger, "gn_find_clubs", { p_search: "cartog" })).toEqual([]); expect(await refusal(w.call(stranger, "gn_join_club", { p_club: club }))).toBe("not_found");
    const open = await make(admin, { p_name: "Open house", p_open: true }); expect((await w.call<any[]>(stranger, "gn_find_clubs", { p_search: "HOUSE" }))[0]).toMatchObject({ id: open, joined: false, members: 1 }); await w.call(stranger, "gn_join_club", { p_club: open }); expect((await w.call<any[]>(stranger, "gn_my_clubs")).map((c) => c.id)).toEqual([open]); await w.call(stranger, "gn_leave_club", { p_club: open });
  });
  it("needs its name typed to be deleted, by the owner", async () => {
    const c = await make(owner, { p_name: "Short lived" }); await join(member, c); expect(await refusal(w.call(member, "gn_delete_club", { p_club: c, p_name: "Short lived" }))).toBe("not_allowed"); expect(await refusal(w.call(owner, "gn_delete_club", { p_club: c, p_name: "short" }))).toBe("invalid"); await w.call(owner, "gn_delete_club", { p_club: c, p_name: "Short lived" }); expect((await w.call<any[]>(member, "gn_my_clubs")).some((x) => x.id === c)).toBe(false);
  });
});

describe("invites", () => {
  it("run out by number and by time", async () => {
    const once = await w.call<string>(owner, "gn_make_club_invite", { p_club: club, p_uses: 1 }), a = await w.player("Una"), b = await w.player("Bert"); expect(await w.call(a, "gn_peek_club", { p_code: once })).toMatchObject({ id: club, joined: false }); await w.call(a, "gn_join_club", { p_code: once }); expect(await w.call(b, "gn_peek_club", { p_code: once })).toBeNull(); expect(await refusal(w.call(b, "gn_join_club", { p_code: once }))).toBe("not_found"); expect(await w.call(a, "gn_join_club", { p_code: once })).toBe(club);
    const old = await w.call<string>(owner, "gn_make_club_invite", { p_club: club }); await w.db.query(`update public.gn_club_invites set expires_at = now() - interval '1 minute' where code = $1`, [old]); expect(await refusal(w.call(b, "gn_join_club", { p_code: old }))).toBe("not_found"); expect(await refusal(w.call(b, "gn_join_club", { p_code: "nonsense" }))).toBe("not_found"); expect(await refusal(w.call(b, "gn_join_club"))).toBe("not_found");
  });
  it("are listed for whoever made them and for moderators", async () => { const code = await w.call<string>(member, "gn_make_club_invite", { p_club: club }), codes = async (u: string) => (await w.call<any[]>(u, "gn_club_invites", { p_club: club })).map((i) => i.code); expect(await codes(member)).toEqual([code]); expect(await codes(mod)).toContain(code); await w.call(mod, "gn_drop_club_invite", { p_club: club, p_code: code }); expect(await codes(member)).toEqual([]); });
});

describe("roles", () => {
  it("only reach downwards", async () => {
    const role = (u: string, who: string, r: string) => refusal(w.call(u, "gn_club_role", { p_club: club, p_user: who, p_role: r })), out = (u: string, who: string) => refusal(w.call(u, "gn_club_remove", { p_club: club, p_user: who }));
    expect(await role(mod, member, "moderator")).toBe("not_allowed"); expect(await role(admin, member, "admin")).toBe("not_allowed"); expect(await role(admin, admin, "owner")).toBe("not_allowed"); expect(await role(admin, owner, "member")).toBe("not_allowed"); expect(await role(owner, member, "king")).toBe("invalid"); expect(await role(owner, stranger, "admin")).toBe("not_found"); expect(await out(mod, admin)).toBe("not_allowed"); expect(await out(member, mod)).toBe("not_allowed"); expect(await out(admin, owner)).toBe("not_allowed"); expect(await out(mod, mod)).toBe("not_allowed");
    expect(await role(admin, member, "moderator")).toBe("allowed"); expect(await role(admin, member, "member")).toBe("allowed");
  });
  it("ban for good until lifted", async () => { const pest = await w.player("Pest"); await join(pest); await w.call(mod, "gn_club_remove", { p_club: club, p_user: pest, p_ban: true }); expect(await refusal(read(pest))).toBe("no_access"); expect(await refusal(join(pest))).toBe("banned"); expect((await w.call<any>(mod, "gn_club_people", { p_club: club })).banned).toEqual([{ id: pest, name: "Pest" }]); expect((await w.call<any>(member, "gn_club_people", { p_club: club })).banned).toEqual([]); await w.call(mod, "gn_club_unban", { p_club: club, p_user: pest }); expect(await refusal(join(pest))).toBe("allowed"); });
  it("always leave an owner", async () => {
    const a = await w.player("Alma"), b = await w.player("Boris"), c = await w.player("Cleo"), k = await make(a, { p_name: "Heirs" }); await join(b, k, a); await join(c, k, a); expect(await refusal(w.call(a, "gn_leave_club", { p_club: k }))).toBe("owner"); await w.call(a, "gn_club_role", { p_club: k, p_user: b, p_role: "owner" });
    const ranks = async () => Object.fromEntries((await w.call<any>(c, "gn_club_people", { p_club: k })).members.map((m: any) => [m.name, m.rank])); expect(await ranks()).toEqual({ Alma: 3, Boris: 4, Cleo: 1 }); await w.db.query("delete from auth.users where id = $1", [b]); expect(await ranks()).toEqual({ Alma: 4, Cleo: 1 });
    await w.call(c, "gn_leave_club", { p_club: k }); await w.db.query("delete from auth.users where id = $1", [a]); expect((await w.db.query("select 1 from public.gn_clubs where id = $1", [k])).rows).toEqual([]);
  });
});

describe("channels", () => {
  it("are kept by admins, and one text channel always stays", async () => {
    expect(await refusal(w.call(mod, "gn_save_channel", { p_club: club, p_channel: null, p_patch: { name: "maps" } }))).toBe("not_allowed"); const id = await w.call<string>(admin, "gn_save_channel", { p_club: club, p_channel: null, p_patch: { name: "maps", kind: "text", topic: "Old ones" } }); expect(await refusal(w.call(admin, "gn_save_channel", { p_club: club, p_channel: null, p_patch: { name: "MAPS" } }))).toBe("name_taken"); expect(await refusal(w.call(admin, "gn_save_channel", { p_club: club, p_channel: null, p_patch: { name: "m2", kind: "secret" } }))).toBe("invalid");
    await w.call(admin, "gn_order_channels", { p_club: club, p_ids: [id, general, news, voice] }); expect((await mine(member)).channels.map((c: any) => c.name)).toEqual(["maps", "general", "news", "Lounge"]); await w.call(admin, "gn_delete_channel", { p_channel: id }); expect(await refusal(w.call(admin, "gn_delete_channel", { p_channel: general }))).toBe("last_channel");
    const other = await make(admin, { p_name: "Elsewhere" }); expect(await refusal(w.call(admin, "gn_save_channel", { p_club: other, p_channel: general, p_patch: { name: "stolen" } }))).toBe("not_found");
  });
  it("news is for moderators, voice has no text", async () => { expect(await refusal(send(member, "hello", news))).toBe("not_allowed"); expect(await refusal(send(mod, "hello", news))).toBe("allowed"); expect(await refusal(send(owner, "hello", voice))).toBe("invalid"); });
});

describe("messages", () => {
  it("arrive once, cleaned, in order", async () => { const key = randomUUID(), a = await send(member, " one\u202e\u0007 \n\n\n\ntwo ", general, null, key), b = await send(member, "again", general, null, key); expect(b.id).toBe(a.id); expect(a.body).toBe("one\n\ntwo"); await send(owner, "three"); expect((await read(member)).slice(0, 2).map((m) => m.body)).toEqual(["three", "one\n\ntwo"]); expect(await refusal(send(member, "  "))).toBe("invalid"); expect(await refusal(send(member, "x".repeat(2001)))).toBe("invalid"); });
  it("count as unread for others until seen, and call the people they name", async () => {
    const state = async (u: string) => { const c = (await mine(u)).channels.find((x: any) => x.id === general); return [c.unread, c.pings]; }, all = async (u: string) => w.call(u, "gn_club_seen", { p_channel: general, p_id: 9e9 }); await all(mod); await all(member); const m = await send(owner, `Look, <@${mod}> and <@${stranger}>`); expect(m.mentions).toEqual({ [mod]: "Mona" }); expect(await state(mod)).toEqual([1, 1]); expect(await state(member)).toEqual([1, 0]); expect(await state(owner)).toEqual([0, 0]);
    await send(member, "<@everyone> party"); expect(await state(mod)).toEqual([2, 1]); await send(mod, "<@everyone> order"); expect((await state(member))[1]).toBe(1); await all(member); expect(await state(member)).toEqual([0, 0]); const late = await w.player("Late"); await join(late); expect(await state(late)).toEqual([0, 0]);
  });
  it("can be changed only by their author, and removed by moderators", async () => {
    const m = await send(member, "tpyo"); expect(await refusal(w.call(owner, "gn_club_edit", { p_id: m.id, p_body: "no" }))).toBe("not_allowed"); expect(await w.call(member, "gn_club_edit", { p_id: m.id, p_body: "typo" })).toMatchObject({ body: "typo", edited: true }); expect(await refusal(w.call(stranger, "gn_club_edit", { p_id: m.id, p_body: "x" }))).toBe("not_found"); const o = await send(owner, "mine"); expect(await refusal(w.call(member, "gn_club_erase", { p_id: o.id }))).toBe("not_allowed"); expect(await refusal(w.call(mod, "gn_club_erase", { p_id: o.id }))).toBe("not_allowed"); expect(await refusal(w.call(stranger, "gn_club_erase", { p_id: m.id }))).toBe("not_found");
    const r = await send(owner, "answer", general, m.id); expect(r.reply).toMatchObject({ id: m.id, name: "Mem", body: "typo" }); await w.call(mod, "gn_club_erase", { p_id: m.id }); const l = await read(owner); expect(l.some((x) => x.id === m.id)).toBe(false); expect(l.find((x) => x.id === r.id).reply).toBeNull();
  });
  it("take reactions and pins", async () => {
    const m = await send(member, "react"); for (const u of [owner, mod]) await w.call(u, "gn_club_react", { p_id: m.id, p_emoji: "🎉", p_on: true }); await w.call(mod, "gn_club_react", { p_id: m.id, p_emoji: "🎉", p_on: true }); expect((await read(owner))[0].reactions).toEqual([{ emoji: "🎉", n: 2, mine: true }]); await w.call(owner, "gn_club_react", { p_id: m.id, p_emoji: "🎉", p_on: false }); expect((await read(owner))[0].reactions).toEqual([{ emoji: "🎉", n: 1, mine: false }]);
    for (const bad of ["<b>", "abc", "плохо", ""]) expect(await refusal(w.call(mod, "gn_club_react", { p_id: m.id, p_emoji: bad, p_on: true })), bad).toBe("invalid"); expect(await refusal(w.call(stranger, "gn_club_react", { p_id: m.id, p_emoji: "🎉", p_on: true }))).toBe("not_found"); expect(await refusal(w.call(member, "gn_club_pin", { p_id: m.id, p_pin: true }))).toBe("not_allowed"); await w.call(mod, "gn_club_pin", { p_id: m.id, p_pin: true }); expect((await w.call<any[]>(member, "gn_club_pins", { p_channel: general })).map((x) => x.id)).toEqual([m.id]);
  });
  it("from blocked people are hidden, and reports quote what was really written", async () => {
    const m = await send(member, "something rude"); await w.call(mod, "gn_block", { p_user: member, p_block: true }); const l = (await read(mod)).find((x) => x.id === m.id); expect([l.hidden, l.body]).toEqual([true, ""]); await w.call(mod, "gn_block", { p_user: member, p_block: false });
    await w.call(admin, "gn_club_report", { p_id: m.id, p_reason: "harassment", p_details: "see" }); const { rows } = await w.db.query<any>("select subject, context from public.gn_reports"); expect(rows[0].subject).toBe(member); expect(rows[0].context.at(-1).text).toBe("something rude"); expect(await refusal(w.call(stranger, "gn_club_report", { p_id: m.id, p_reason: "spam", p_details: "" }))).toBe("not_found");
  });
  it("stop for people who are muted or in a hurry", async () => { const loud = await w.player("Loud"); await join(loud); let last = ""; for (let i = 0; i < 22; i++) last = await refusal(send(loud, `n${i}`)); expect(last).toBe("rate_limited"); await w.db.query(`insert into public.gn_sanctions (user_id, kind, until) values ($1, 'mute', now() + interval '1 hour')`, [loud]); expect(await refusal(send(loud, "still"))).toBe("muted"); });
});
