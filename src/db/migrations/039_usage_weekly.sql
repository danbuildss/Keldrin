-- Weekly returning users (founder yes 2026-12-21, "Approve D1 to D5", D3: a private "weekly returning teams" number).
-- Counts only, read by the founder's private /usage page. Weeks are UTC weeks starting Monday (045 pins TimeZone).
-- A "user" is a hashed network address (approximate: not a team, not a person). Crawlers are left out: an address is a
-- crawler when that is its main kind, using the same rule as usage_summary's "who" (MCP always wins). The main kind is
-- judged over this function's own window (shown weeks + 3), so an address can differ from usage_summary's view.
-- Per week:
--   active     outside users seen that week
--   returning  of those, also seen in at least 1 of the 3 weeks before (= seen in 2+ of the last 4 weeks)
--   regular    of those, seen in at least 2 of the 3 weeks before (= 3+ of the last 4 weeks)
--   new        of those, first seen that week; null for weeks that start before logging began
--   full_history  false when the 3 weeks before reach back before logging began (returning/regular undercount)
--   in_progress   true for the current week (not finished)
CREATE OR REPLACE FUNCTION usage_weekly(p_weeks integer) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  WITH n AS (SELECT least(greatest(coalesce(p_weeks, 8), 1), 26) AS k, date_trunc('week', now()) AS cur, (SELECT min(at) FROM api_requests) AS log0),
       wk AS (SELECT generate_series((SELECT cur FROM n) - make_interval(weeks => (SELECT k FROM n) - 1), (SELECT cur FROM n), interval '1 week') AS w),
       ext AS (SELECT client_hash, at, client_kind, app FROM api_requests
               WHERE NOT internal AND client_kind <> 'website' AND at >= (SELECT cur FROM n) - make_interval(weeks => (SELECT k FROM n) + 2)),
       kinds AS (SELECT client_hash, CASE WHEN client_kind = 'mcp' THEN 'ai_agents_mcp' WHEN app = 'crawler' THEN 'crawlers' WHEN client_kind IN ('script', 'cli') THEN 'apps_and_scripts' WHEN client_kind = 'browser' THEN 'people_in_browser' ELSE 'unknown' END AS a, count(*) n FROM ext GROUP BY 1, 2),
       aud AS (SELECT DISTINCT ON (client_hash) client_hash, a FROM kinds ORDER BY client_hash, (a = 'ai_agents_mcp') DESC, n DESC, a),
       act AS (SELECT DISTINCT date_trunc('week', e.at) AS w, e.client_hash FROM ext e JOIN aud USING (client_hash) WHERE aud.a <> 'crawlers'),
       -- a join (hash join), not a per-row subquery: stays fast as the number of users grows
       prev AS (SELECT a.w, a.client_hash, count(b.w) AS np FROM act a LEFT JOIN act b ON b.client_hash = a.client_hash AND b.w >= a.w - interval '3 weeks' AND b.w < a.w GROUP BY 1, 2),
       firstseen AS (SELECT client_hash, min(at) AS f FROM api_requests WHERE NOT internal AND client_kind <> 'website' AND client_hash IN (SELECT client_hash FROM act) GROUP BY 1),
       per AS (SELECT wk.w,
                 count(p.client_hash) AS active,
                 count(p.client_hash) FILTER (WHERE p.np >= 1) AS returning,
                 count(p.client_hash) FILTER (WHERE p.np >= 2) AS regular,
                 count(p.client_hash) FILTER (WHERE f.f >= wk.w) AS new
               FROM wk LEFT JOIN prev p ON p.w = wk.w LEFT JOIN firstseen f ON f.client_hash = p.client_hash
               GROUP BY wk.w)
  SELECT jsonb_build_object(
    'weeks', (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'week_start', per.w::date,
        'in_progress', per.w = (SELECT cur FROM n),
        'active', per.active,
        'returning', per.returning,
        'regular', per.regular,
        'new', CASE WHEN (SELECT log0 FROM n) IS NOT NULL AND per.w >= (SELECT log0 FROM n) THEN per.new END,
        'full_history', (SELECT log0 FROM n) IS NOT NULL AND per.w - interval '3 weeks' >= (SELECT log0 FROM n)
      ) ORDER BY per.w DESC), '[]') FROM per),
    'logging_since', (SELECT log0 FROM n),
    'rule', 'UTC weeks from Monday. returning = seen that week and in at least 1 of the 3 weeks before; regular = at least 2 of the 3 weeks before. Crawlers, keldrin''s own website and checks are left out.',
    'basis', 'hashed network address: close to one person or server, not a team; one team can use several addresses and an address can change'
  );
$$;
