import type { PGlite } from "@electric-sql/pglite";
import { randomUUID } from "node:crypto";
import { asUser, openLocalDb, rpc } from "../../server/local/db.ts";

export const MAIN = "00000000-0000-4000-8000-000000000001";
export const CONFIG = { v: 1, seed: 42, biome: "meadow", size: "s", water: "lake", relief: 0.5 };

export async function freshDb() {
  const db = await openLocalDb();
  const call = <T = any>(user: string | null, fn: string, args: Record<string, unknown> = {}) => rpc(db, user, fn, args) as Promise<T>;
  const player = async (name: string) => {
    const id = randomUUID();
    await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${id}@test.local`]);
    await call(id, "gn_start", { p_name: name });
    return id;
  };
  const island = async (owner: string, name = "Test island") => (await call<{ id: string }>(owner, "gn_create_island", { p_key: randomUUID(), p_name: name, p_config: CONFIG })).id;
  const select = (user: string | null, sql: string, params: unknown[] = []) => asUser(db, user, (q) => q(sql, params)) as Promise<any[]>;
  return { db, call, player, island, select };
}

/** The hint of the failure, which is the machine-readable reason our functions give. */
export async function refusal(run: Promise<unknown>): Promise<string> {
  try { await run; } catch (e) { const x = e as { hint?: string; code?: string; message: string }; return x.hint ?? x.code ?? x.message; }
  return "allowed";
}
export const crate = (over: Record<string, unknown> = {}) => ({ id: randomUUID(), kind: "crate", pos: [1, 2, 3], rot: [0, 0, 0], scale: [1, 1, 1], a: "#aabbcc", b: "#112233", finish: 0, props: {}, ...over });
export type Db = PGlite;
