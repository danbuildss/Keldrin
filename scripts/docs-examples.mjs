#!/usr/bin/env node
// Runs every example marked on the LIVE docs page (<pre data-example data-run data-expect>) exactly as a developer
// would paste it: shell (curl, npx), Node (fetch) or Python (standard library). Fails if any output doesn't match.
//   node scripts/docs-examples.mjs                    # against https://usekeldrin.co
//   KELDRIN_SITE=https://keldrin.vercel.app node scripts/docs-examples.mjs
// Read-only; no payments; runs each example in a fresh temporary folder.
import { execFile } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const SITE = (process.env.KELDRIN_SITE || "https://usekeldrin.co").replace(/\/+$/, "");
const run = promisify(execFile);
const unescape = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");

// KELDRIN_DOCS_FILE: check a local docs.html (before deploy) against the live API
const page = process.env.KELDRIN_DOCS_FILE ? (await import("node:fs")).readFileSync(process.env.KELDRIN_DOCS_FILE, "utf8") : await (await fetch(SITE + "/docs", { headers: { "user-agent": "keldrin-docs-check", "x-keldrin-internal": process.env.KELDRIN_INTERNAL_KEY || "1" } })).text();
const examples = [...page.matchAll(/<pre[^>]*data-example="([^"]+)"[^>]*data-run="([^"]+)"[^>]*data-expect="([^"]*)"[^>]*><code>([\s\S]*?)<\/code><\/pre>/g)]
  .map(([, id, kind, expect, code]) => ({ id, kind, expect: new RegExp(unescape(expect)), code: unescape(code).replaceAll("BASE", SITE) }));
if (!examples.length) { console.error("no examples found on " + SITE + "/docs"); process.exit(1); }

// keldrin's own check: every example is marked internal so it never counts as external usage. curl reads
// ~/.curlrc, Node (and npx) loads the fetch preload, Python gets an opener with the header. The examples run unchanged.
const PRELOAD = resolve(fileURLToPath(new URL("./internal-preload.mjs", import.meta.url)));
// The marker is KELDRIN_INTERNAL_KEY once set (security review 2026-12-19). It only keeps keldrin's own checks out of the
// usage counts, so the example run (which includes `npx keldrin`, keldrin's own package) may see it.
const MARK = (process.env.KELDRIN_INTERNAL_KEY || "1").replace(/[^A-Za-z0-9_-]/g, "");
const PY_MARK = 'import urllib.request as _u\n_o = _u.build_opener(); _o.addheaders = [("x-keldrin-internal", "' + MARK + '"), ("User-Agent", "Python-urllib")]; _u.install_opener(_o)\n';
// A dropped connection is retried once (2026-12-09/10: GitHub's runner lost the connection after ~40 ms on different
// examples in different runs, while every site check passed). A wrong answer, a non-network error or a second network
// failure still fails the example.
const CURL_NETWORK_EXIT = new Set([5, 6, 7, 16, 18, 28, 35, 52, 55, 56]); // resolve, connect, HTTP/2, partial, timeout, TLS, empty reply, send/recv
const NETWORK_TEXT = /fetch failed|cannot reach|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|socket hang up|UND_ERR_|Connection reset|timed out/i;
async function attempt(ex) {
  const dir = mkdtempSync(join(tmpdir(), "keldrin-ex-"));
  let out = "", ok = false, network = false;
  try {
    writeFileSync(join(dir, ".curlrc"), `header = "x-keldrin-internal: ${MARK}"\n`);
    const env = { ...process.env, HOME: dir, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import ${PRELOAD}`.trim(), npm_config_cache: process.env.npm_config_cache ?? join(process.env.HOME ?? dir, ".npm") };
    if (ex.kind === "shell") out = (await run("bash", ["-c", ex.code], { cwd: dir, env, timeout: 120_000, maxBuffer: 8 << 20 })).stdout;
    else if (ex.kind === "node") { writeFileSync(join(dir, "ex.mjs"), ex.code); out = (await run(process.execPath, ["ex.mjs"], { cwd: dir, env, timeout: 60_000 })).stdout; }
    else if (ex.kind === "python") { writeFileSync(join(dir, "ex.py"), PY_MARK + ex.code); out = (await run("python3", ["-I", "ex.py"], { cwd: dir, env, timeout: 60_000 })).stdout; }
    else throw new Error("unknown data-run " + ex.kind);
    ok = ex.expect.test(out);
  } catch (e) {
    out = String(e.stderr || e.message);
    network = (ex.kind === "shell" && CURL_NETWORK_EXIT.has(e.code)) || NETWORK_TEXT.test(out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return { out, ok, network };
}
let failed = 0;
for (const ex of examples) {
  const t = Date.now();
  let r = await attempt(ex);
  let note = "";
  if (!r.ok && r.network) {
    await new Promise((ok) => setTimeout(ok, 5000));
    r = await attempt(ex);
    note = "(retried after a dropped connection) ";
  }
  if (!r.ok) failed++;
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${ex.id.padEnd(18)} ${ex.kind.padEnd(6)} ${String(Date.now() - t).padStart(5)} ms  ${note}${r.out.replace(/\s+/g, " ").slice(0, 110)}`);
}
console.log(`\n${examples.length - failed}/${examples.length} documented examples work against ${SITE}.`);
process.exit(failed ? 1 : 0);
