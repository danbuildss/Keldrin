-- Usage channels (founder yes 2026-12-21). Four optional labels on each request-log row, so the private usage page can
-- answer "agents or people, which app, which channel". Nothing personal: no IP, no request content, no full header.
--   app            software family read from the User-Agent against a fixed list (claude, cursor, python, curl, crawler…)
--   mcp_client     the client name an MCP app announces in initialize (clientInfo.name), slugged; self-declared
--   ref            an optional ?ref= tag (or x-keldrin-ref header) that we put in each listing's link; self-declared
--   referrer_host  the host of the page that linked to an API call (host only, never the path); keldrin's own sites skipped
-- Older rows keep NULL in these columns: channels only count from the day this ships.
ALTER TABLE api_requests ADD COLUMN IF NOT EXISTS app text CHECK (app IS NULL OR app ~ '^[a-z0-9._-]{1,40}$');
ALTER TABLE api_requests ADD COLUMN IF NOT EXISTS mcp_client text CHECK (mcp_client IS NULL OR mcp_client ~ '^[a-z0-9._-]{1,40}$');
ALTER TABLE api_requests ADD COLUMN IF NOT EXISTS ref text CHECK (ref IS NULL OR ref ~ '^[a-z0-9-]{1,30}$');
ALTER TABLE api_requests ADD COLUMN IF NOT EXISTS referrer_host text CHECK (referrer_host IS NULL OR referrer_host ~ '^[a-z0-9.-]{1,80}$');

-- New 13-argument writer. The 9-argument one stays, so an API deploy that runs before this SQL keeps logging.
CREATE OR REPLACE FUNCTION request_log(p_route text, p_method text, p_status integer, p_ms integer, p_kind text, p_name text, p_tool text, p_client text, p_internal boolean, p_app text, p_mcp_client text, p_ref text, p_referrer text) RETURNS integer
LANGUAGE plpgsql AS $$
BEGIN
  IF random() < 0.01 THEN DELETE FROM api_requests WHERE at < now() - interval '90 days'; END IF;
  INSERT INTO api_requests (route, method, status, ms, client_kind, client_name, tool, client_hash, internal, app, mcp_client, ref, referrer_host)
  VALUES (p_route, p_method, p_status, p_ms, p_kind, nullif(p_name, ''), nullif(p_tool, ''), p_client, p_internal, nullif(p_app, ''), nullif(p_mcp_client, ''), nullif(p_ref, ''), nullif(p_referrer, ''));
  RETURN 1;
END $$;

-- Same summary as 028, plus four plain-language blocks. "Users" are hashed network addresses (approximate, not people).
-- Each user is put in ONE row of each block, so a block's users add up to the total; its "requests" are all the
-- requests made by those users (not only the ones that carried that label).
--   who:          each user's main audience: AI agent over MCP if it ever used MCP; else its most frequent kind
--   agent_apps:   per user, the app it announced over MCP, else its most frequent User-Agent family
--   channels:     per user, its first channel in the 90 days kept: ref tag, else linking site, else npm package, else
--                 x402, else direct
--   new_external_clients_approx: users first seen inside the window; null when the window starts before logging (or
--                 before the 90 days kept), because then "new" cannot be told apart from "old"
CREATE OR REPLACE FUNCTION usage_summary(p_days integer, p_detail boolean) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  WITH w AS (SELECT * FROM api_requests WHERE at > now() - make_interval(days => least(greatest(p_days, 1), 90))),
       ext AS (SELECT * FROM w WHERE NOT internal AND client_kind <> 'website'),
       days AS (SELECT client_hash, count(DISTINCT date_trunc('day', at)) AS d FROM ext GROUP BY 1),
       named AS (SELECT client_name, count(*) n, count(DISTINCT date_trunc('day', at)) d, count(DISTINCT client_hash) h FROM ext WHERE client_name IS NOT NULL GROUP BY 1),
       kinds AS (SELECT client_hash, CASE WHEN client_kind = 'mcp' THEN 'ai_agents_mcp' WHEN app = 'crawler' THEN 'crawlers' WHEN client_kind IN ('script', 'cli') THEN 'apps_and_scripts' WHEN client_kind = 'browser' THEN 'people_in_browser' ELSE 'unknown' END AS a, count(*) n FROM ext GROUP BY 1, 2),
       aud AS (SELECT DISTINCT ON (client_hash) client_hash, a FROM kinds ORDER BY client_hash, (a = 'ai_agents_mcp') DESC, n DESC, a),
       mcpapp AS (SELECT DISTINCT ON (client_hash) client_hash, mcp_client AS app FROM ext WHERE mcp_client IS NOT NULL ORDER BY client_hash, at DESC),
       uaapp AS (SELECT DISTINCT ON (client_hash) client_hash, app FROM (SELECT client_hash, app, count(*) n FROM ext WHERE app IS NOT NULL GROUP BY 1, 2) x ORDER BY client_hash, n DESC, app),
       userapp AS (SELECT h.client_hash, coalesce(m.app, u.app, 'not known') AS app, m.app IS NOT NULL AS announced FROM days h LEFT JOIN mcpapp m USING (client_hash) LEFT JOIN uaapp u USING (client_hash)),
       touch AS (SELECT DISTINCT ON (client_hash) client_hash, CASE WHEN ref IS NOT NULL THEN 'tag: ' || ref ELSE 'link from ' || referrer_host END AS ch FROM api_requests WHERE NOT internal AND client_kind <> 'website' AND (ref IS NOT NULL OR referrer_host IS NOT NULL) AND client_hash IN (SELECT client_hash FROM days) ORDER BY client_hash, at),
       flags AS (SELECT client_hash, bool_or(app = 'keldrin-cli') AS npm, bool_or(route LIKE '/x402/%') AS x402 FROM ext GROUP BY 1),
       userch AS (SELECT h.client_hash, coalesce(t.ch, CASE WHEN f.npm THEN 'npm package (npx keldrin)' WHEN f.x402 THEN 'x402 paid routes (Agentic Market, x402 directories)' ELSE 'direct or not known' END) AS ch FROM days h LEFT JOIN touch t USING (client_hash) LEFT JOIN flags f USING (client_hash)),
       firstseen AS (SELECT client_hash, min(at) AS f FROM api_requests WHERE NOT internal AND client_kind <> 'website' GROUP BY 1)
  SELECT jsonb_build_object(
    'window_days', least(greatest(p_days, 1), 90),
    'since', (SELECT min(at) FROM api_requests),
    'channels_since', (SELECT min(at) FROM api_requests WHERE app IS NOT NULL OR mcp_client IS NOT NULL OR ref IS NOT NULL OR referrer_host IS NOT NULL),
    'requests_total', (SELECT count(*) FROM w),
    'requests_internal', (SELECT count(*) FROM w WHERE internal),
    'requests_website', (SELECT count(*) FROM w WHERE NOT internal AND client_kind = 'website'),
    'requests_external', (SELECT count(*) FROM ext),
    'external_errors', (SELECT count(*) FROM ext WHERE status >= 500),
    'external_client_errors', (SELECT count(*) FROM ext WHERE status BETWEEN 400 AND 499 AND status <> 402),
    'external_clients_approx', (SELECT count(*) FROM days),
    'returning_external_clients_approx', (SELECT count(*) FROM days WHERE d >= 2),
    'new_external_clients_approx', CASE WHEN least(greatest(p_days, 1), 90) < 90 AND (SELECT min(at) FROM api_requests) < now() - make_interval(days => least(greatest(p_days, 1), 90)) THEN (SELECT count(*) FROM days JOIN firstseen USING (client_hash) WHERE f > now() - make_interval(days => least(greatest(p_days, 1), 90))) END,
    'external_clients_without_crawlers_approx', (SELECT count(*) FROM aud WHERE a <> 'crawlers'),
    'external_mcp_tool_calls', (SELECT count(*) FROM ext WHERE tool IS NOT NULL),
    'segments', jsonb_build_object(
      'internal_testing', jsonb_build_object('requests', (SELECT count(*) FROM w WHERE internal), 'counted_as_usage', false),
      'external', jsonb_build_object('requests', (SELECT count(*) FROM ext), 'clients_approx', (SELECT count(*) FROM days), 'basis', 'hashed network address; an address is not a person'),
      'recurring_external', jsonb_build_object('clients_approx', (SELECT count(*) FROM days WHERE d >= 2), 'rule', 'external address seen on 2 or more days'),
      'self_declared_names', jsonb_build_object('names', (SELECT count(*) FROM named), 'names_on_2_or_more_days', (SELECT count(*) FROM named WHERE d >= 2), 'verified', false,
        'note', 'Names come from x-keldrin-client or ?client= and anyone can send any name: a claim, not a confirmed user. A tester counts only when a named person confirms it.')),
    'by_kind', (SELECT coalesce(jsonb_object_agg(client_kind, n), '{}') FROM (SELECT client_kind, count(*) n FROM ext GROUP BY 1) k),
    'top_routes', (SELECT coalesce(jsonb_agg(jsonb_build_object('route', route, 'requests', n) ORDER BY n DESC), '[]') FROM (SELECT route, count(*) n FROM ext GROUP BY 1 ORDER BY 2 DESC LIMIT 10) r),
    'top_tools', (SELECT coalesce(jsonb_agg(jsonb_build_object('tool', tool, 'calls', n) ORDER BY n DESC), '[]') FROM (SELECT tool, count(*) n FROM ext WHERE tool IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 12) t)
  ) || CASE WHEN p_detail THEN jsonb_build_object(
    'who', (SELECT coalesce(jsonb_agg(jsonb_build_object('audience', a, 'users_approx', u, 'requests', n) ORDER BY u DESC, n DESC), '[]') FROM (SELECT au.a, count(DISTINCT au.client_hash) u, count(*) n FROM aud au JOIN ext e USING (client_hash) GROUP BY 1) x),
    'agent_apps', (SELECT coalesce(jsonb_agg(jsonb_build_object('app', app, 'users_approx', u, 'requests', n, 'announced_over_mcp', ann) ORDER BY u DESC, n DESC), '[]') FROM (SELECT ua.app, count(DISTINCT ua.client_hash) u, count(e.*) n, bool_or(ua.announced) ann FROM userapp ua JOIN ext e USING (client_hash) GROUP BY 1 ORDER BY 2 DESC, 3 DESC LIMIT 20) x),
    'channels', (SELECT coalesce(jsonb_agg(jsonb_build_object('channel', ch, 'users_approx', u, 'requests', n) ORDER BY u DESC, n DESC), '[]') FROM (SELECT uc.ch, count(DISTINCT uc.client_hash) u, count(e.*) n FROM userch uc JOIN ext e USING (client_hash) GROUP BY 1 ORDER BY 2 DESC, 3 DESC LIMIT 20) x),
    'named_clients', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', client_name, 'requests', n, 'days', d, 'addresses_approx', h, 'verified', false) ORDER BY n DESC), '[]') FROM named),
    'errors_by_route', (SELECT coalesce(jsonb_agg(jsonb_build_object('route', route, 'status', status, 'n', n) ORDER BY n DESC), '[]') FROM (SELECT route, status, count(*) n FROM ext WHERE status >= 400 AND status <> 402 GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 20) e),
    'daily_external', (SELECT coalesce(jsonb_agg(jsonb_build_object('day', d, 'requests', n, 'clients_approx', c) ORDER BY d), '[]') FROM (SELECT date_trunc('day', at)::date d, count(*) n, count(DISTINCT client_hash) c FROM ext GROUP BY 1) dd)
  ) ELSE '{}'::jsonb END;
$$;
