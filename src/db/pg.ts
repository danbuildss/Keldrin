import pg from "pg";
import { GUARD_SQL_SET } from "../guard/sql.ts";

// Read-only Postgres access for the deployed API (Supabase `keldrin_reader` login via the pooler).
// Defence in depth: the role has SELECT-only grants AND every session is forced read-only.
// TLS certificate verification is ON; set DATABASE_CA_CERT (PEM, from the Supabase dashboard) if the
// default trust store does not cover it. PGSSL_NO_VERIFY=1 disables verification for local development only; it is ignored in production.

export type ReadDb = {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
  /** One statement in an explicit READ WRITE transaction. Only the free-try counter and the feedback insert, the two
   *  writes the reader role is granted (supabase/010, 011); table grants stay SELECT-only. */
  writeOne?<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
};

/** True on the live deployment. There, certificate verification can never be switched off. */
export const isProduction = (env: NodeJS.ProcessEnv = process.env) => env.VERCEL_ENV === "production" || env.NODE_ENV === "production";

export function tls(env: NodeJS.ProcessEnv = process.env) {
  const verify = { rejectUnauthorized: true, ...(env.DATABASE_CA_CERT ? { ca: env.DATABASE_CA_CERT } : {}) };
  if (env.PGSSL_NO_VERIFY !== "1") return verify;
  if (isProduction(env)) { console.warn("pg: PGSSL_NO_VERIFY is ignored in production; certificate verification stays on"); return verify; }
  return { rejectUnauthorized: false };
}

/** The only statement writeOne will run (the free-try counter). Shared with src/api/trial.ts so they cannot drift. */
export const TRIAL_CONSUME_SQL = "SELECT trial_consume($1, $2::date) AS n";
/** Private request log (strategy v2 Phase 3): route template, status, latency, client type, hashed address. */
export const REQUEST_LOG_SQL = "SELECT request_log($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) AS n";
/** The 9-argument writer from before migration 037 (usage channels): the fallback until the founder's SQL step has run. */
export const REQUEST_LOG_V1_SQL = "SELECT request_log($1, $2, $3, $4, $5, $6, $7, $8, $9) AS n";
/** Stock ID campaign counter (kind, label, hashed client): no address. */
export const STOCKID_EVENT_SQL = "SELECT stockid_event($1, $2, $3) AS n";
/** Give back a reserved free try when the answer could not be completed. */
export const TRIAL_REFUND_SQL = "SELECT trial_refund($1, $2::date) AS n";
/** The website feedback insert (rate limited inside the function). */
export const FEEDBACK_SQL = "SELECT feedback_submit($1, $2, $3, $4) AS result";
/** The website contact / partnership form (rate limited inside the function). */
export const CONTACT_SQL = "SELECT contact_submit($1, $2, $3, $4, $5, $6, $7) AS result";
/** Stock ID campaign check: one answer with its evidence (security definer; the reader cannot read answers back). */
export const CAMPAIGN_LOG_SQL = "SELECT stockid_campaign_log($1, $2, $3, $4, $5, $6::jsonb) AS n";
export const CAMPAIGN_REVEAL_SQL = "SELECT stockid_campaign_reveal($1) AS n";
/** Content Desk: the founder's choice on a suggested post (admin key checked by the API first; supabase/042). */
export const CONTENT_DESK_MARK_SQL = "SELECT content_desk_mark($1, $2, $3, $4, $5, $6) AS result";
/** keldrin Investigations (041, supabase/047): the public submission and the founder's moderation (admin key checked first). */
export const INVESTIGATION_SUBMIT_SQL = "SELECT investigation_submit($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) AS result";
export const INVESTIGATION_MODERATE_SQL = "SELECT investigation_moderate($1, $2, $3, $4, $5, $6) AS result";
/** "check in for 2027" (042, supabase/048): a server-run Asset Check and a page event, stored only while open. */
export const CAMPAIGN_ASSET_CHECK_SQL = "SELECT campaign_asset_check_record($1, $2, $3, $4, $5::text[]) AS n";
export const CAMPAIGN_EVENT_SQL = "SELECT campaign_event($1, $2, $3, $4) AS n";
const WRITE_ALLOWED = new Set([CAMPAIGN_ASSET_CHECK_SQL, CAMPAIGN_EVENT_SQL, TRIAL_CONSUME_SQL, TRIAL_REFUND_SQL, FEEDBACK_SQL, CONTACT_SQL, REQUEST_LOG_SQL, REQUEST_LOG_V1_SQL, STOCKID_EVENT_SQL, CAMPAIGN_LOG_SQL, CAMPAIGN_REVEAL_SQL, CONTENT_DESK_MARK_SQL, INVESTIGATION_SUBMIT_SQL, INVESTIGATION_MODERATE_SQL, ...GUARD_SQL_SET]);

export function openPg(connectionString: string): ReadDb {
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  const ssl = tls();
  const pool = new pg.Pool({ connectionString, ssl, max: 3, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 8_000, statement_timeout: 8_000 });
  pool.on("connect", (c) => {
    void c.query("SET search_path TO keldrin, public; SET default_transaction_read_only = on");
  });
  return {
    async query<T>(sql: string, params: unknown[] = []) {
      const r = await pool.query(sql, params as unknown[]);
      return { rows: r.rows as T[] };
    },
    async exec() {
      throw new Error("read-only connection: exec is not allowed");
    },
    async writeOne<T>(sql: string, params: unknown[] = []) {
      if (!WRITE_ALLOWED.has(sql)) throw new Error("writeOne only runs the free-try counter, the feedback insert and the contact insert");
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
    async close() {
      await pool.end();
    },
  };
}

/**
 * Writer connection for scheduled research runs (Supabase `keldrin_writer` login, Phase 4).
 * The role itself limits what can be written (append + asset upsert); search_path and timeouts are
 * pinned on the role because the transaction pooler drops per-connection SETs. Statements run one at
 * a time over one connection, so the pipeline's read-after-write steps see their own inserts.
 */
export function openPgWriter(connectionString: string): ReadDb {
  if (!connectionString) throw new Error("KELDRIN_WRITER_URL is not set");
  const pool = new pg.Pool({ connectionString, ssl: tls(), max: 1, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 15_000, statement_timeout: 60_000 });
  return {
    async query<T>(sql: string, params: unknown[] = []) {
      const r = await pool.query(sql, params.map((v) => (typeof v === "bigint" ? v.toString() : v)) as unknown[]);
      return { rows: r.rows as T[] };
    },
    async exec(sql: string) {
      await pool.query(sql);
    },
    async close() {
      await pool.end();
    },
  };
}
