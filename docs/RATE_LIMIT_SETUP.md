# Vercel rate-limit rule (Phase 13, set by the founder)

Why: the API already limits each caller inside the server (120 requests per minute per server copy), but Vercel runs
many copies, so a heavy caller can still get through. A Firewall rule at Vercel's edge stops that before it costs
anything. Vercel Pro includes rate limiting. Screen names can change slightly; if one differs, look for the closest.

1. vercel.com → the **keldrin** project → **Firewall** (top menu).
2. **Configure** (or **Edit rules**) → **New Rule** (or **Add Rule**).
3. Name: `API fair use`.
4. **If**: `Request Path` → `Starts with` → `/v1`. Add an **OR** condition: `Request Path` → `Starts with` → `/mcp`.
5. **Then**: **Rate Limit** → **Fixed Window**, `300` requests per `60` seconds, keyed on **IP Address**. (Not lower: one paid snapshot on Bankr makes about 28 calls to our API from Bankr's servers.)
   When exceeded: **Too Many Requests (429)**.
6. **Save**, then **Review changes** → **Publish**.

Leave the website pages, `/llms.txt`, `/skill.md` and `/openapi.json` outside the rule (they are cached files).
After publishing, tell Claude; it will check from outside that normal use still works.

## Addition (security review 2026-12-19)
In the same rule, add three more **OR** conditions: `Request Path` → `Starts with` → `/stocks/`, `/stockid/0x` and `/research/`.
These pages draw an image or read the chain on each request. Since 19 Dec the server also gives them a second budget
(30 a minute per client per server copy) and redirects away any `?…` so it cannot skip the cache; the edge rule
covers all server copies at once. Then **Save** → **Review changes** → **Publish**, and tell Claude.

## Internal marker key (security review 2026-12-19)
keldrin's own checks send `x-keldrin-internal` so they stay out of the usage counts (the watchdog stays secret-free on purpose; its two runs a day then count as external). Until a key is set, anyone can send
"1". Make one random value of 40+ letters and digits only (no + / = or other symbols: the docs check would send a different value) (Claude can make it with you; never paste it in chat or a
file), then add it as `KELDRIN_INTERNAL_KEY` in two places within a few minutes of each other: Vercel → keldrin →
Settings → Environment Variables (Production), then redeploy; and GitHub → danbuildss/Keldrin → Settings → Secrets and
variables → Actions → New repository secret.
