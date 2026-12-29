// The founder's Guard admin route (/v1/internal/guard) uses its own database login, `keldrin_guard_admin`
// (supabase/050), set as GUARD_ADMIN_DATABASE_URL. That login can only run the guard_admin_* functions: it reads no
// table and cannot call anything else. The website's API login (keldrin_reader) cannot run them at all, so a fault in
// the public API can never create, revoke or close Guard accounts (independent re-review 2026-12-29, G2 blocker).
// Without GUARD_ADMIN_DATABASE_URL the deployed admin route answers 503. Local runs and tests (PGlite) use their one db.
import pg from "pg";
import type { PGlite } from "@electric-sql/pglite";
import { tls } from "../db/pg.ts";
import { GUARD_ADMIN_SQL_SET } from "./sql.ts";

type Q = { query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }> };

/** A connection that runs only the allow-listed admin statements, each in its own read-write transaction. */
export function openGuardAdmin(connectionString: string): Q {
  const pool = new pg.Pool({ connectionString, ssl: tls(), max: 1, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 8_000, statement_timeout: 8_000 });
  return {
    async query<T>(sql: string, params: unknown[] = []) {
      if (!GUARD_ADMIN_SQL_SET.has(sql)) throw new Error("the Guard admin login runs only the guard_admin_* statements");
      const c = await pool.connect();
      try {
        await c.query("BEGIN READ WRITE");
        const r = await c.query(sql, params as unknown[]);
        await c.query("COMMIT");
        return { rows: r.rows as T[] };
      } catch (e) {
        await c.query("ROLLBACK").catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    },
  };
}

let cached: { url: string; db: Q } | null = null;
/** The database to use for admin calls: the admin login if configured; null on the deployed API login without it. */
export function guardAdminDb(apiDb: unknown, env: Record<string, string | undefined> = process.env): Q | null {
  const url = env.GUARD_ADMIN_DATABASE_URL ?? "";
  if (url) {
    if (!cached || cached.url !== url) cached = { url, db: openGuardAdmin(url) };
    return cached.db;
  }
  // Only a local PGlite database may run admin statements without the admin login. Anything else (the deployed API
  // login, or any wrapper around it), or any run with DATABASE_URL set, gets null → 503 (review 2026-12-29).
  // (The deployed server always has DATABASE_URL. No PGlite class check here: importing it would add ~0.7 MB to the
  // deployed bundle and slow cold starts.)
  if (env.DATABASE_URL || !apiDb || typeof (apiDb as { writeOne?: unknown }).writeOne === "function") return null;
  return apiDb as PGlite as unknown as Q;
}
