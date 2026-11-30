-- Usage report segments (2026-11-30). Same stored rows, nothing rewritten or deleted beyond the existing 90-day window;
-- only the summary function changes. Three segments, kept apart:
--   internal  = keldrin's own checks (x-keldrin-internal: 1), never counted as usage;
--   external  = everyone else except the website itself, counted by a salted hash of the network address (approximate:
--               an address is not a person);
--   recurring = external addresses seen on 2 or more days.
-- Self-declared client names (x-keldrin-client header or ?client=) are reported separately and marked unverified:
-- anyone can type any name, so a name is a claim, not a confirmed user.
CREATE OR REPLACE FUNCTION usage_summary(p_days integer, p_detail boolean) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  WITH w AS (SELECT * FROM api_requests WHERE at > now() - make_interval(days => least(greatest(p_days, 1), 90))),
       ext AS (SELECT * FROM w WHERE NOT internal AND client_kind <> 'website'),
       days AS (SELECT client_hash, count(DISTINCT date_trunc('day', at)) AS d FROM ext GROUP BY 1),
       named AS (SELECT client_name, count(*) n, count(DISTINCT date_trunc('day', at)) d, count(DISTINCT client_hash) h FROM ext WHERE client_name IS NOT NULL GROUP BY 1)
  SELECT jsonb_build_object(
    'window_days', least(greatest(p_days, 1), 90),
    'since', (SELECT min(at) FROM api_requests),
    'requests_total', (SELECT count(*) FROM w),
    'requests_internal', (SELECT count(*) FROM w WHERE internal),
    'requests_website', (SELECT count(*) FROM w WHERE NOT internal AND client_kind = 'website'),
    'requests_external', (SELECT count(*) FROM ext),
    'external_errors', (SELECT count(*) FROM ext WHERE status >= 500),
    'external_client_errors', (SELECT count(*) FROM ext WHERE status BETWEEN 400 AND 499 AND status <> 402),
    'external_clients_approx', (SELECT count(*) FROM days),
    'returning_external_clients_approx', (SELECT count(*) FROM days WHERE d >= 2),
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
    'named_clients', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', client_name, 'requests', n, 'days', d, 'addresses_approx', h, 'verified', false) ORDER BY n DESC), '[]') FROM named),
    'errors_by_route', (SELECT coalesce(jsonb_agg(jsonb_build_object('route', route, 'status', status, 'n', n) ORDER BY n DESC), '[]') FROM (SELECT route, status, count(*) n FROM ext WHERE status >= 400 AND status <> 402 GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 20) e),
    'daily_external', (SELECT coalesce(jsonb_agg(jsonb_build_object('day', d, 'requests', n, 'clients_approx', c) ORDER BY d), '[]') FROM (SELECT date_trunc('day', at)::date d, count(*) n, count(DISTINCT client_hash) c FROM ext GROUP BY 1) dd)
  ) ELSE '{}'::jsonb END;
$$;
