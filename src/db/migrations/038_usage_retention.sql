-- Usage retention (founder yes 2026-12-21: "totals forever, details 1 year"). Nothing is deleted today: logging began
-- 2026-11-29. From now on:
--   usage_daily   one row per UTC day with counts only (no hashes, no routes): kept permanently, so "since launch"
--                 totals never disappear.
--   api_requests  the detailed rows: kept 365 days (was 90), and a day's rows are deleted only after that day has a
--                 usage_daily row.
-- "Users" per day are hashed network addresses (approximate). new_users_approx counts addresses not seen on any earlier
-- day still in api_requests (365 days), so summing it gives all-time users; an address that returns after more than a
-- year counts again.
-- (Comments in 018 and 037 that say "90 days" describe the rule this migration replaces.)
-- Days are UTC days: 044 pins TimeZone = 'UTC' on every function here.
CREATE INDEX IF NOT EXISTS api_requests_client_at ON api_requests (client_hash, at);

CREATE TABLE IF NOT EXISTS usage_daily (
  day date PRIMARY KEY,
  requests_external integer NOT NULL,
  requests_internal integer NOT NULL,
  requests_website integer NOT NULL,
  users_approx integer NOT NULL,
  new_users_approx integer NOT NULL,
  mcp_tool_calls integer NOT NULL,
  errors_5xx integer NOT NULL,
  tools jsonb NOT NULL DEFAULT '{}',
  new_by_audience jsonb NOT NULL DEFAULT '{}',
  new_by_channel jsonb NOT NULL DEFAULT '{}',
  new_by_app jsonb NOT NULL DEFAULT '{}',
  rolled_at timestamptz NOT NULL DEFAULT now()
);

-- One day's counts, computed from api_requests. A new user's audience: AI agent if it used MCP that day, else crawler,
-- else app/script, else browser; its channel: first ref tag or linking site that day, else npm package, else x402,
-- else direct; its app: the MCP client name it announced, else its most frequent software family.
CREATE OR REPLACE FUNCTION usage_day(d date) RETURNS usage_daily
LANGUAGE sql STABLE AS $$
  WITH r AS (SELECT * FROM api_requests WHERE at >= d::timestamptz AND at < (d + 1)::timestamptz),
       ext AS (SELECT * FROM r WHERE NOT internal AND client_kind <> 'website'),
       nu AS (SELECT e.client_hash,
                CASE WHEN bool_or(e.client_kind = 'mcp') THEN 'ai_agents_mcp' WHEN bool_or(e.app = 'crawler') THEN 'crawlers' WHEN bool_or(e.client_kind IN ('script', 'cli')) THEN 'apps_and_scripts' WHEN bool_or(e.client_kind = 'browser') THEN 'people_in_browser' ELSE 'unknown' END AS aud,
                coalesce((array_agg(CASE WHEN e.ref IS NOT NULL THEN 'tag: ' || e.ref ELSE 'link from ' || e.referrer_host END ORDER BY e.at) FILTER (WHERE e.ref IS NOT NULL OR e.referrer_host IS NOT NULL))[1],
                  CASE WHEN bool_or(e.app = 'keldrin-cli') THEN 'npm package (npx keldrin)' WHEN bool_or(e.route LIKE '/x402/%') THEN 'x402 paid routes (Agentic Market, x402 directories)' ELSE 'direct or not known' END) AS ch,
                coalesce((array_agg(e.mcp_client ORDER BY e.at) FILTER (WHERE e.mcp_client IS NOT NULL))[1], mode() WITHIN GROUP (ORDER BY e.app), 'not known') AS ap
              FROM ext e
              WHERE NOT EXISTS (SELECT 1 FROM api_requests p WHERE p.client_hash = e.client_hash AND p.at < d::timestamptz AND NOT p.internal AND p.client_kind <> 'website')
              GROUP BY 1)
  SELECT d,
    (SELECT count(*)::int FROM ext),
    (SELECT count(*)::int FROM r WHERE internal),
    (SELECT count(*)::int FROM r WHERE NOT internal AND client_kind = 'website'),
    (SELECT count(DISTINCT client_hash)::int FROM ext),
    (SELECT count(*)::int FROM nu),
    (SELECT count(*)::int FROM ext WHERE tool IS NOT NULL),
    (SELECT count(*)::int FROM ext WHERE status >= 500),
    (SELECT coalesce(jsonb_object_agg(tool, n), '{}') FROM (SELECT tool, count(*) n FROM ext WHERE tool IS NOT NULL GROUP BY 1) t),
    (SELECT coalesce(jsonb_object_agg(aud, n), '{}') FROM (SELECT aud, count(*) n FROM nu GROUP BY 1) t),
    (SELECT coalesce(jsonb_object_agg(ch, n), '{}') FROM (SELECT ch, count(*) n FROM nu GROUP BY 1) t),
    (SELECT coalesce(jsonb_object_agg(ap, n), '{}') FROM (SELECT ap, count(*) n FROM nu GROUP BY 1) t),
    now();
$$;

-- Store up to p_max finished days that have no row yet, oldest first. A day counts as finished 5 minutes after it ends,
-- so a request that started just before midnight is in before its day is stored. Safe to run at any time and from
-- two places at once. request_log stores at most 2 days per call; the founder's SQL step backfills with a large p_max.
CREATE OR REPLACE FUNCTION usage_rollup(p_max integer) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE d date; n integer := 0;
BEGIN
  FOR d IN SELECT g::date FROM generate_series((SELECT min(at) FROM api_requests)::date, current_date - 1, interval '1 day') g
           WHERE (g::date + 1)::timestamptz < now() - interval '5 minutes'
             AND NOT EXISTS (SELECT 1 FROM usage_daily u WHERE u.day = g::date)
           ORDER BY 1 LIMIT greatest(p_max, 0) LOOP
    INSERT INTO usage_daily SELECT * FROM usage_day(d) ON CONFLICT (day) DO NOTHING;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- Both writers: about once per 100 requests, store finished days, then remove detailed rows older than 365 days whose
-- day is already stored. (Replaces the 90-day delete from 018 and 037.)
CREATE OR REPLACE FUNCTION request_log(p_route text, p_method text, p_status integer, p_ms integer, p_kind text, p_name text, p_tool text, p_client text, p_internal boolean) RETURNS integer
LANGUAGE plpgsql AS $$
BEGIN
  IF random() < 0.01 THEN
    PERFORM usage_rollup(2);
    DELETE FROM api_requests a WHERE a.at < now() - interval '365 days' AND EXISTS (SELECT 1 FROM usage_daily u WHERE u.day = a.at::date);
  END IF;
  INSERT INTO api_requests (route, method, status, ms, client_kind, client_name, tool, client_hash, internal)
  VALUES (p_route, p_method, p_status, p_ms, p_kind, nullif(p_name, ''), nullif(p_tool, ''), p_client, p_internal);
  RETURN 1;
END $$;

CREATE OR REPLACE FUNCTION request_log(p_route text, p_method text, p_status integer, p_ms integer, p_kind text, p_name text, p_tool text, p_client text, p_internal boolean, p_app text, p_mcp_client text, p_ref text, p_referrer text) RETURNS integer
LANGUAGE plpgsql AS $$
BEGIN
  IF random() < 0.01 THEN
    PERFORM usage_rollup(2);
    DELETE FROM api_requests a WHERE a.at < now() - interval '365 days' AND EXISTS (SELECT 1 FROM usage_daily u WHERE u.day = a.at::date);
  END IF;
  INSERT INTO api_requests (route, method, status, ms, client_kind, client_name, tool, client_hash, internal, app, mcp_client, ref, referrer_host)
  VALUES (p_route, p_method, p_status, p_ms, p_kind, nullif(p_name, ''), nullif(p_tool, ''), p_client, p_internal, nullif(p_app, ''), nullif(p_mcp_client, ''), nullif(p_ref, ''), nullif(p_referrer, ''));
  RETURN 1;
END $$;

-- All-time totals: every stored day, plus every day not stored yet (today, and any finished day waiting for its
-- rollup) computed live, so the totals never dip at midnight. Read-only. Counts only.
CREATE OR REPLACE FUNCTION usage_all_time() RETURNS jsonb
LANGUAGE sql STABLE AS $$
  WITH days AS (SELECT * FROM usage_daily
                UNION ALL
                SELECT u.* FROM generate_series((SELECT min(at) FROM api_requests)::date, current_date, interval '1 day') g,
                  LATERAL usage_day(g::date) u
                WHERE NOT EXISTS (SELECT 1 FROM usage_daily s WHERE s.day = g::date)),
       sumj AS (SELECT col, k, sum(v::bigint) AS s FROM days,
                  LATERAL (VALUES ('tools', tools), ('audience', new_by_audience), ('channel', new_by_channel), ('app', new_by_app)) AS c(col, j),
                  LATERAL jsonb_each_text(c.j) AS x(k, v) GROUP BY 1, 2)
  SELECT jsonb_build_object(
    'since', (SELECT min(day) FROM days WHERE requests_external + requests_internal + requests_website > 0),
    'days_stored', (SELECT count(*) FROM usage_daily),
    'requests_external', (SELECT coalesce(sum(requests_external), 0) FROM days),
    'users_approx', (SELECT coalesce(sum(new_users_approx), 0) FROM days),
    'mcp_tool_calls', (SELECT coalesce(sum(mcp_tool_calls), 0) FROM days),
    'errors_5xx', (SELECT coalesce(sum(errors_5xx), 0) FROM days),
    'requests_website', (SELECT coalesce(sum(requests_website), 0) FROM days),
    'requests_internal', (SELECT coalesce(sum(requests_internal), 0) FROM days),
    'busiest_day', (SELECT jsonb_build_object('day', day, 'requests', requests_external) FROM days ORDER BY requests_external DESC, day LIMIT 1),
    'users_by_audience', (SELECT coalesce(jsonb_object_agg(k, s), '{}') FROM sumj WHERE col = 'audience'),
    'users_by_channel', (SELECT coalesce(jsonb_object_agg(k, s), '{}') FROM sumj WHERE col = 'channel'),
    'users_by_app', (SELECT coalesce(jsonb_object_agg(k, s), '{}') FROM sumj WHERE col = 'app'),
    'tool_calls', (SELECT coalesce(jsonb_object_agg(k, s), '{}') FROM sumj WHERE col = 'tools'));
$$;
