/**
 * The slice of the Supabase HTTP API the game uses, in front of the local Postgres.
 * Development and tests only: `server/index.ts` refuses to load it when NODE_ENV is production.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import type { PGlite } from "@electric-sql/pglite";
import { createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { asUser, rpc } from "./db.ts";

const b64 = (v: string | Buffer) => Buffer.from(v).toString("base64url");
const TABLES = /^gn_[a-z_]+$/, COLUMN = /^[a-z_]+$/;

export function createGateway(db: PGlite) {
  const secret = randomBytes(32), refresh = new Map<string, string>();
  const sign = (body: string) => b64(createHmac("sha256", secret).update(body).digest());
  const hash = (password: string, salt = randomBytes(16).toString("hex")) => `${salt}:${scryptSync(password, salt, 32).toString("hex")}`;
  const session = (id: string, email: string) => {
    const now = Math.floor(Date.now() / 1000), head = b64(JSON.stringify({ alg: "HS256", typ: "JWT" }));
    const body = b64(JSON.stringify({ sub: id, email, role: "authenticated", aud: "authenticated", iat: now, exp: now + 3600 }));
    const refresh_token = randomUUID();
    refresh.set(refresh_token, id);
    return { access_token: `${head}.${body}.${sign(`${head}.${body}`)}`, token_type: "bearer", expires_in: 3600, expires_at: now + 3600, refresh_token, user: user(id, email) };
  };
  const user = (id: string, email: string) => ({ id, email, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() });
  const caller = (req: IncomingMessage): string | null => {
    const [head, body, mac] = (req.headers.authorization ?? "").replace(/^Bearer /, "").split(".");
    if (!head || !body || !mac || sign(`${head}.${body}`) !== mac) return null;
    const claims = JSON.parse(Buffer.from(body, "base64url").toString()) as { sub: string; exp: number };
    return claims.exp * 1000 > Date.now() ? claims.sub : null;
  };
  const read = async (req: IncomingMessage) => {
    let text = "";
    for await (const chunk of req) { text += chunk; if (text.length > 3e6) throw new Error("Body too large"); }
    return text ? JSON.parse(text) as Record<string, unknown> : {};
  };

  return async function handle(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
    const send = (status: number, body?: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(body === undefined ? undefined : JSON.stringify(body)); };
    const url = new URL(path, "http://local");
    try {
      if (url.pathname.startsWith("/auth/v1/")) {
        const what = url.pathname.slice(9), body = req.method === "GET" ? {} : await read(req);
        const email = String(body.email ?? "").trim().toLowerCase(), password = String(body.password ?? "");
        if (what === "signup") {
          if (!/^\S+@\S+\.\S+$/.test(email)) return send(400, { code: "validation_failed", msg: "Unable to validate email address: invalid format" });
          if (password.length < 6) return send(422, { code: "weak_password", msg: "Password should be at least 6 characters." });
          const { rows } = await db.query<{ id: string }>(`insert into auth.users (email, password) values ($1, $2) on conflict (email) do nothing returning id`, [email, hash(password)]);
          return rows[0] ? send(200, session(rows[0].id, email)) : send(422, { code: "user_already_exists", msg: "User already registered" });
        }
        if (what === "token") {
          if (url.searchParams.get("grant_type") === "refresh_token") {
            const id = refresh.get(String(body.refresh_token)); refresh.delete(String(body.refresh_token));
            const { rows } = await db.query<{ email: string }>(`select email from auth.users where id = $1`, [id ?? null]);
            return id && rows[0] ? send(200, session(id, rows[0].email)) : send(400, { code: "refresh_token_not_found", msg: "Invalid Refresh Token" });
          }
          const { rows } = await db.query<{ id: string; password: string }>(`select id, password from auth.users where email = $1`, [email]);
          const [salt, want] = (rows[0]?.password ?? ":").split(":") as [string, string];
          const ok = !!want && timingSafeEqual(scryptSync(password, salt, 32), Buffer.from(want, "hex"));
          return ok ? send(200, session(rows[0]!.id, email)) : send(400, { code: "invalid_credentials", msg: "Invalid login credentials" });
        }
        if (what === "logout") return send(204);
        if (what === "recover") return send(200, {});
        if (what === "user") {
          const id = caller(req);
          if (!id) return send(401, { code: "bad_jwt", msg: "invalid JWT" });
          if (req.method === "PUT" && password) await db.query(`update auth.users set password = $2 where id = $1`, [id, hash(password)]);
          const { rows } = await db.query<{ email: string }>(`select email from auth.users where id = $1`, [id]);
          return rows[0] ? send(200, user(id, rows[0].email)) : send(404, { code: "user_not_found", msg: "User not found" });
        }
        return send(404, { msg: "Not available locally" });
      }
      if (url.pathname.startsWith("/rest/v1/rpc/")) return send(200, await rpc(db, caller(req), url.pathname.slice(13), await read(req)));
      if (url.pathname.startsWith("/rest/v1/") && req.method === "GET") {
        const table = url.pathname.slice(9), where: string[] = [], params: unknown[] = [];
        if (!TABLES.test(table)) return send(404, { code: "PGRST205", message: "No such table" });
        let columns = "*", order = "", limit = "";
        for (const [key, value] of url.searchParams) {
          if (key === "select") { const names = value.split(","); if (value !== "*" && !names.every((n) => COLUMN.test(n))) return send(400, { message: "Unsupported select" }); columns = value; }
          else if (key === "order") { const [c, dir] = value.split("."); if (!COLUMN.test(c!)) return send(400, { message: "Unsupported order" }); order = ` order by ${c} ${dir === "desc" ? "desc" : "asc"}`; }
          else if (key === "limit") limit = ` limit ${Math.max(0, Number(value) | 0)}`;
          else if (COLUMN.test(key) && value.startsWith("eq.")) { params.push(value.slice(3)); where.push(`${key} = $${params.length}`); }
          else if (COLUMN.test(key) && value.startsWith("in.(")) { params.push(value.slice(4, -1).split(",")); where.push(`${key}::text = any ($${params.length}::text[])`); }
          else return send(400, { message: `Unsupported filter ${key}` });
        }
        return send(200, await asUser(db, caller(req), (q) => q(`select ${columns} from public.${table}${where.length ? ` where ${where.join(" and ")}` : ""}${order}${limit}`, params)));
      }
      send(404, { message: "Not available locally" });
    } catch (error) {
      const e = error as { code?: string; message: string; hint?: string };
      send(e.code === "42501" ? 403 : 400, { code: e.code ?? "XX000", message: e.message, hint: e.hint ?? null, details: null });
    }
  };
}
