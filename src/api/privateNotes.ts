// Private notes on /admin (founder-approved 2026-12-15: "Can you add all these things to the admin dashboard?").
// Reads the founder's private notes repository live through GitHub's REST API with a read-only key, so whatever Claude
// saves there (to-do list, growth lists, draft messages, strategy notes) shows on the founder's page without copying
// any of it into this public repository. Served only behind the admin key, never cached.
//   KELDRIN_NOTES_REPO   owner/name of the private repository (Vercel env; not written in this public code)
//   KELDRIN_NOTES_TOKEN  fine-grained GitHub token: that one repository, Contents read-only (Vercel env)
// Only Markdown and CSV files in NOTE_DIRS are listed, and a file is served only if it is in that listing, so no other
// path can be read. Nothing here writes.
export const NOTE_DIRS = ["founder", "growth", "strategy"] as const;
const EXT = /\.(md|csv)$/i;
const MAX_BYTES = 400_000;
const GH = "https://api.github.com";

type Fetch = typeof fetch;
export type Note = { path: string; dir: string; name: string; size: number; date: string | null };
type Out = { status: number; body: unknown };

function cfg(): { repo: string; token: string } | null {
  const repo = process.env.KELDRIN_NOTES_REPO ?? "", token = process.env.KELDRIN_NOTES_TOKEN ?? "";
  return /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(repo) && !repo.split("/").some((x) => /^\.+$/.test(x)) && token.length >= 20 ? { repo, token } : null;
}
const headers = (token: string, accept = "application/vnd.github+json") => ({ authorization: `Bearer ${token}`, accept, "x-github-api-version": "2022-11-28", "user-agent": "keldrin-admin" });
const notSetUp = { status: 200, body: { data: { set_up: false, reason: "not set up yet: add the read-only notes key in Vercel (one step)", notes: [] } } };

/** Every Markdown or CSV file under NOTE_DIRS, newest first (by the date in the file name, then name). */
export async function listNotes(f: Fetch = fetch): Promise<Out> {
  const c = cfg();
  if (!c) return notSetUp;
  try {
    const r = await f(`${GH}/repos/${c.repo}/git/trees/HEAD?recursive=1`, { headers: headers(c.token), signal: AbortSignal.timeout(8000) });
    if (!r.ok) return { status: 502, body: { error: { code: "NOTES_UNAVAILABLE", message: `notes repository answered ${r.status}` } } };
    const tree = ((await r.json()) as { tree?: { path: string; type: string; mode?: string; size?: number }[] }).tree ?? [];
    const notes: Note[] = tree
      .filter((t) => t.type === "blob" && t.mode !== "120000" && EXT.test(t.path) && NOTE_DIRS.some((d) => t.path.startsWith(d + "/")))
      .map((t) => ({ path: t.path, dir: t.path.split("/")[0], name: t.path.split("/").pop() as string, size: t.size ?? 0, date: /(\d{4}-\d{2}-\d{2})/.exec(t.path)?.[1] ?? null }))
      .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || a.path.localeCompare(b.path));
    return { status: 200, body: { data: { set_up: true, dirs: NOTE_DIRS, notes } } };
  } catch {
    return { status: 502, body: { error: { code: "NOTES_UNAVAILABLE", message: "notes repository unreachable right now" } } };
  }
}

/** One listed file's text. A path that is not in the listing is refused. */
export async function readNote(path: string, f: Fetch = fetch): Promise<Out> {
  const c = cfg();
  if (!c) return notSetUp;
  const list = await listNotes(f);
  if (list.status !== 200) return list;
  const note = ((list.body as { data: { notes: Note[] } }).data.notes).find((n) => n.path === path);
  if (!note) return { status: 404, body: { error: { code: "NOT_FOUND", message: "no such note" } } };
  if (note.size > MAX_BYTES) return { status: 413, body: { error: { code: "TOO_LARGE", message: "note too large to show here" } } };
  try {
    const r = await f(`${GH}/repos/${c.repo}/contents/${note.path.split("/").map(encodeURIComponent).join("/")}`, { headers: headers(c.token, "application/vnd.github.raw+json"), signal: AbortSignal.timeout(8000) });
    if (!r.ok) return { status: 502, body: { error: { code: "NOTES_UNAVAILABLE", message: `notes repository answered ${r.status}` } } };
    return { status: 200, body: { data: { ...note, text: (await r.text()).slice(0, MAX_BYTES) } } };
  } catch {
    return { status: 502, body: { error: { code: "NOTES_UNAVAILABLE", message: "notes repository unreachable right now" } } };
  }
}
