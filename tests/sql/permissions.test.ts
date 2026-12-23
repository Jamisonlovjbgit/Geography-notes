import { beforeAll, describe, expect, it } from "vitest";
import { createHmac, randomUUID } from "node:crypto";
import { CONFIG, crate, freshDb, MAIN, refusal } from "./helpers.ts";

let t: Awaited<ReturnType<typeof freshDb>>, ada: string, ben: string, cam: string, isle: string;
beforeAll(async () => {
  t = await freshDb();
  [ada, ben, cam] = [await t.player("Ada"), await t.player("Ben"), await t.player("Cam")];
  isle = await t.island(ada, "Ada's island");
});

describe("creating islands", () => {
  it("returns the same island when a request is retried with the same key", async () => {
    const key = randomUUID(), make = () => t.call<{ id: string }>(cam, "gn_create_island", { p_key: key, p_name: "Retry", p_config: CONFIG });
    const ids = await Promise.all([make(), make(), make()]);
    expect(new Set(ids.map((i) => i.id)).size).toBe(1);
    expect((await t.call<any[]>(cam, "gn_my_islands")).filter((i) => i.name === "Retry")).toHaveLength(1);
  });
  it("refuses a malformed configuration and a missing account", async () => {
    expect(await refusal(t.call(cam, "gn_create_island", { p_key: randomUUID(), p_name: "Bad", p_config: { ...CONFIG, biome: "lava" } }))).toBe("invalid");
    expect(await refusal(t.call(null, "gn_create_island", { p_key: randomUUID(), p_name: "X", p_config: CONFIG }))).toBe("42501");
  });
  it("keeps an island when its tab is closed, and reopens the same one", async () => {
    await t.call(ada, "gn_save_tabs", { p_open: [] });
    expect((await t.call<any[]>(ada, "gn_my_islands")).find((i) => i.id === isle)).toMatchObject({ open: false, role: "owner" });
    await t.call(ada, "gn_save_tabs", { p_open: [isle] });
    expect((await t.call<any[]>(ada, "gn_my_islands")).find((i) => i.id === isle)).toMatchObject({ open: true });
  });
});

describe("who may change an island", () => {
  const save = (who: string | null, o = crate()) => t.call(who, "gn_save_objects", { p_island: isle, p_set: [o], p_remove: [] });
  const write = (who: string) => t.call(who, "gn_save_text", { p_island: isle, p_object: randomUUID(), p_doc: { type: "doc", content: [] }, p_state: null });
  it("hides a private island from strangers and guests", async () => {
    for (const who of [ben, null]) {
      expect(await refusal(t.call(who, "gn_load_island", { p_island: isle }))).toBe("no_access");
      expect(await refusal(t.call(who, "gn_ticket", { p_island: isle }))).toBe("no_access");
    }
    expect(await t.select(ben, "select id from gn_islands where id = $1", [isle])).toHaveLength(0);
    expect(await refusal(save(ben))).toBe("not_allowed");
  });
  it.each([["visitor", "not_allowed", "not_allowed"], ["editor", "not_allowed", "allowed"], ["builder", "allowed", "allowed"], ["coowner", "allowed", "allowed"], ["banned", "not_allowed", "not_allowed"]])
  ("%s: building is %s, writing is %s", async (role, build, text) => {
    await t.call(ada, "gn_set_member", { p_island: isle, p_user: ben, p_role: role });
    expect(await refusal(save(ben))).toBe(build);
    expect(await refusal(write(ben))).toBe(text);
  });
  it("lets nobody raise their own role or write to the tables directly", async () => {
    await t.call(ada, "gn_set_member", { p_island: isle, p_user: ben, p_role: "builder" });
    expect(await refusal(t.call(ben, "gn_set_member", { p_island: isle, p_user: ben, p_role: "coowner" }))).toBe("not_allowed");
    expect(await refusal(t.select(ben, "update gn_islands set owner = $1", [ben]))).toBe("42501");
    expect(await refusal(t.select(ben, "insert into gn_objects (island_id, id, kind) values ($1, $1, 'crate')", [isle]))).toBe("42501");
    expect(await refusal(t.select(ben, "select * from gn_private.settings"))).toBe("42501");
  });
  it("takes access away at once when it is revoked", async () => {
    await t.call(ada, "gn_set_member", { p_island: isle, p_user: ben, p_role: null });
    expect(await refusal(save(ben))).toBe("not_allowed");
    expect(await refusal(t.call(ben, "gn_load_island", { p_island: isle }))).toBe("no_access");
  });
  it("only allows building on the public island inside the plots, and only on your own things", async () => {
    const main = (who: string, o: object) => t.call(who, "gn_save_objects", { p_island: MAIN, p_set: [o], p_remove: [] });
    const mine = crate({ pos: [176, 7, 64] });
    expect(await refusal(main(ben, crate({ pos: [0, 0, 0] })))).toBe("not_allowed");
    expect(await refusal(main(ben, mine))).toBe("allowed");
    expect(await refusal(main(cam, { ...mine, a: "#000000" }))).toBe("not_allowed");
  });
});

describe("saved state", () => {
  it("round-trips objects, land and documents, and can go back to an earlier version", async () => {
    const o = crate({ props: { script: { lang: "python", src: "print(1)" } } }), doc = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Hello" }] }] };
    const own = await t.island(ada, "Saved");
    await t.call(ada, "gn_save_objects", { p_island: own, p_set: [o], p_remove: [] });
    await t.call(ada, "gn_save_text", { p_island: own, p_object: o.id, p_doc: doc, p_state: "AAA=" });
    await t.call(ada, "gn_save_land", { p_island: own, p_land: { v: 1, h: [5, 120], g: [7, 3], c: [9] } });
    const snap = await t.call<number>(ada, "gn_take_snapshot", { p_island: own, p_label: "First" });
    await t.call(ada, "gn_save_objects", { p_island: own, p_set: [], p_remove: [o.id] });
    expect((await t.call<any>(ada, "gn_load_island", { p_island: own })).objects).toHaveLength(0);
    await t.call(ada, "gn_restore_snapshot", { p_id: Number(snap) });
    const back = await t.call<any>(ada, "gn_load_island", { p_island: own });
    expect(back.objects[0]).toMatchObject({ id: o.id, props: o.props, pos: o.pos });
    expect(back.texts[0].doc).toEqual(doc);
    expect(back.land.h).toEqual([5, 120]);
  });
  it("keeps a removed island for its owner to bring back, and hides it from everyone else", async () => {
    const own = await t.island(ada, "Gone");
    await t.call(ada, "gn_update_island", { p_island: own, p_patch: { visit: "public" } });
    expect(await refusal(t.call(ben, "gn_remove_island", { p_island: own, p_remove: true }))).toBe("not_allowed");
    await t.call(ada, "gn_remove_island", { p_island: own, p_remove: true });
    expect(await refusal(t.call(ben, "gn_load_island", { p_island: own }))).toBe("no_access");
    await t.call(ada, "gn_remove_island", { p_island: own, p_remove: false });
    expect(await refusal(t.call(ben, "gn_load_island", { p_island: own }))).toBe("allowed");
  });
});

describe("tickets for the game server", () => {
  it("are signed with the stored secret and state the real role", async () => {
    const secret = (await t.db.query<{ value: string }>("select value from gn_private.settings where key = 'ticket_secret'")).rows[0]!.value;
    await t.call(ada, "gn_set_member", { p_island: isle, p_user: ben, p_role: "editor" });
    const [body, mac] = (await t.call<string>(ben, "gn_ticket", { p_island: isle })).split(".") as [string, string];
    const text = Buffer.from(body, "base64").toString();
    expect(createHmac("sha256", secret).update(text).digest("hex")).toBe(mac);
    expect(JSON.parse(text)).toMatchObject({ i: isle, u: ben, n: "Ben", k: 2, m: false, d: false });
  });
  it("let guests onto the public island only as visitors", async () => {
    const body = (await t.call<string>(null, "gn_ticket", { p_island: MAIN })).split(".")[0]!;
    expect(JSON.parse(Buffer.from(body, "base64").toString())).toMatchObject({ u: null, k: 1, o: true });
  });
});

describe("people", () => {
  it("makes friends, opens friends-only islands to them, and blocking ends it", async () => {
    const own = await t.island(ada, "Friends only");
    await t.call(ada, "gn_update_island", { p_island: own, p_patch: { visit: "friends" } });
    expect(await refusal(t.call(cam, "gn_load_island", { p_island: own }))).toBe("no_access");
    await t.call(cam, "gn_ask_friend", { p_user: ada });
    await t.call(ada, "gn_answer_friend", { p_user: cam, p_accept: true });
    expect(await refusal(t.call(cam, "gn_load_island", { p_island: own }))).toBe("allowed");
    await t.call(ada, "gn_block", { p_user: cam, p_block: true });
    expect(await refusal(t.call(cam, "gn_load_island", { p_island: own }))).toBe("no_access");
    expect(await refusal(t.call(cam, "gn_send_message", { p_to: ada, p_body: "hi" }))).toBe("not_allowed");
    await t.call(ada, "gn_block", { p_user: cam, p_block: false });
  });
  it("invites with a role that takes effect when accepted", async () => {
    const own = await t.island(ada, "Invited");
    const invite = await t.call<string>(ada, "gn_invite", { p_island: own, p_user: ben, p_role: "builder" });
    expect(await refusal(t.call(cam, "gn_answer_invite", { p_id: invite, p_accept: true }))).toBe("not_found");
    await t.call(ben, "gn_answer_invite", { p_id: invite, p_accept: true });
    expect(await t.call(ben, "gn_island_access", { p_island: own })).toMatchObject({ role: "builder" });
  });
  it("keeps private messages private", async () => {
    await t.call(ada, "gn_send_message", { p_to: ben, p_body: "secret" });
    expect(await t.select(cam, "select * from gn_messages")).toHaveLength(0);
    expect(await t.select(ben, "select body from gn_messages")).toEqual([{ body: "secret" }]);
  });
});

describe("the creation library", () => {
  it("lists shared work with its author, hides private work, and counts each player once", async () => {
    const data = [crate({ props: { script: { lang: "python", src: "pass" } } })];
    const shared = await t.call<string>(ada, "gn_save_creation", { p_id: null, p_name: "Lift", p_data: data, p_shared: true });
    await t.call(ada, "gn_save_creation", { p_id: null, p_name: "Draft", p_data: data, p_shared: false });
    expect(await refusal(t.call(ada, "gn_like_creation", { p_id: shared, p_like: true }))).toBe("not_allowed");
    for (let i = 0; i < 2; i++) await t.call(ben, "gn_like_creation", { p_id: shared, p_like: true });
    const list = await t.call<any[]>(ben, "gn_library", {});
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: "Lift", owner_name: "Ada", scripted: true, likes: 1, liked: true });
    expect(await t.call<any[]>(ada, "gn_library", { p_scope: "mine" })).toHaveLength(2);
    expect(await refusal(t.call(ben, "gn_save_creation", { p_id: shared, p_name: "Stolen", p_data: data, p_shared: true }))).toBe("not_allowed");
  });
});

describe("developer tools", () => {
  it("are refused unless the owner appointed the player", async () => {
    expect(await t.call(ben, "gn_am_developer")).toBe(false);
    expect(await refusal(t.call(ben, "gn_dev_log", { p_action: "x" }))).toBe("not_allowed");
    await t.db.query("insert into gn_private.developers (user_id) values ($1)", [ben]);
    expect(await t.call(ben, "gn_am_developer")).toBe(true);
    expect(await refusal(t.call(ben, "gn_dev_log", { p_action: "x" }))).toBe("allowed");
  });
});
