// Short in-memory reuse of heavy derived reads (infrastructure audit 2026-12-29, step 1, founder-approved): the same
// answer computed from the same stored records is kept for a few minutes per server instance and per database handle,
// instead of being recomputed on every request. Only derived maps and counts go through here, never a verified record
// served on its own, and never a failure: a throw or a null result is not kept, so the next request reads again.
// Concurrent callers share one in-flight read.

type Entry = { at: number; p: Promise<unknown> };
let stores = new WeakMap<object, Map<string, Entry>>();

/** fn()'s result for `key` on this handle, reused for ttlMs. Throws and nulls are passed through and not kept. */
export async function memo<T>(db: object, key: string, ttlMs: number, fn: () => Promise<T>, now = Date.now()): Promise<T> {
  let m = stores.get(db);
  if (!m) stores.set(db, (m = new Map()));
  const hit = m.get(key);
  if (!hit && m.size >= 2000) {
    for (const [k, x] of m) if (now - x.at >= ttlMs) m.delete(k); // expired, e.g. old verified points
    for (const k of m.keys()) { if (m.size < 2000) break; m.delete(k); } // hard cap: oldest first
  }
  if (hit && now - hit.at < ttlMs) return hit.p as Promise<T>;
  const p = fn();
  const e: Entry = { at: now, p };
  m.set(key, e);
  try {
    const v = await p;
    if (v === null || v === undefined) { if (m.get(key) === e) m.delete(key); }
    return v;
  } catch (x) {
    if (m.get(key) === e) m.delete(key);
    throw x;
  }
}
/** Drop kept reads: for one handle (and only keys starting with `prefix` if given), or all handles. */
export function memoForget(db?: object, prefix?: string): void {
  if (!db) { stores = new WeakMap(); return; }
  const m = stores.get(db);
  if (!m) return;
  if (prefix === undefined) { stores.delete(db); return; }
  for (const k of [...m.keys()]) if (k.startsWith(prefix)) m.delete(k);
}
/** How long each read is kept (ms). KELDRIN_MEMO=off turns reuse off (every request reads again, as before). */
export const MEMO_TTL = { coverage: 5 * 60_000, adoption: 5 * 60_000, usage: 2 * 60_000, holders: 5 * 60_000 } as const;
export const memoOn = () => process.env.KELDRIN_MEMO !== "off";
