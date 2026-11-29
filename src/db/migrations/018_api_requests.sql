-- Strategy v2 Phase 3: private request log, to measure genuine external usage without accounts or keys.
-- No request content, no IP address: route template, status, latency, client type, an optional self-declared client
-- name, the MCP tool name, and a salted one-way hash of the network address (stable, so returning clients can be
-- counted). Written only through request_log (reader, SECURITY DEFINER on Supabase); rows older than 90 days removed.
CREATE TABLE IF NOT EXISTS api_requests (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  route text NOT NULL CHECK (length(route) <= 120),
  method text NOT NULL CHECK (method IN ('GET','HEAD','POST')),
  status integer NOT NULL CHECK (status BETWEEN 100 AND 599),
  ms integer NOT NULL CHECK (ms >= 0),
  client_kind text NOT NULL CHECK (client_kind IN ('website','browser','cli','mcp','script','unknown')),
  client_name text CHECK (client_name IS NULL OR client_name ~ '^[A-Za-z0-9._/-]{1,40}$'),
  tool text CHECK (tool IS NULL OR tool ~ '^[a-z_]{1,40}$'),
  client_hash text NOT NULL CHECK (client_hash ~ '^[0-9a-f]{32}$'),
  internal boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS api_requests_at ON api_requests (at);

CREATE OR REPLACE FUNCTION request_log(p_route text, p_method text, p_status integer, p_ms integer, p_kind text, p_name text, p_tool text, p_client text, p_internal boolean) RETURNS integer
LANGUAGE plpgsql AS $$
BEGIN
  IF random() < 0.01 THEN DELETE FROM api_requests WHERE at < now() - interval '90 days'; END IF;
  INSERT INTO api_requests (route, method, status, ms, client_kind, client_name, tool, client_hash, internal)
  VALUES (p_route, p_method, p_status, p_ms, p_kind, nullif(p_name, ''), nullif(p_tool, ''), p_client, p_internal);
  RETURN 1;
END $$;

-- Aggregates only. External = not marked internal. "Returning clients" = distinct hashed addresses seen on 2+ days:
-- an address is not a person (shared servers, NAT, changing IPs), so it is labelled approximate everywhere.
CREATE OR REPLACE FUNCTION usage_summary(p_days integer, p_detail boolean) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  WITH w AS (SELECT * FROM api_requests WHERE at > now() - make_interval(days => least(greatest(p_days, 1), 90))),
       ext AS (SELECT * FROM w WHERE NOT internal AND client_kind <> 'website'),
       days AS (SELECT client_hash, count(DISTINCT date_trunc('day', at)) AS d FROM ext GROUP BY 1)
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
    'by_kind', (SELECT coalesce(jsonb_object_agg(client_kind, n), '{}') FROM (SELECT client_kind, count(*) n FROM ext GROUP BY 1) k),
    'top_routes', (SELECT coalesce(jsonb_agg(jsonb_build_object('route', route, 'requests', n) ORDER BY n DESC), '[]') FROM (SELECT route, count(*) n FROM ext GROUP BY 1 ORDER BY 2 DESC LIMIT 10) r),
    'top_tools', (SELECT coalesce(jsonb_agg(jsonb_build_object('tool', tool, 'calls', n) ORDER BY n DESC), '[]') FROM (SELECT tool, count(*) n FROM ext WHERE tool IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 12) t)
  ) || CASE WHEN p_detail THEN jsonb_build_object(
    'named_clients', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', client_name, 'requests', n, 'days', d) ORDER BY n DESC), '[]') FROM (SELECT client_name, count(*) n, count(DISTINCT date_trunc('day', at)) d FROM ext WHERE client_name IS NOT NULL GROUP BY 1) c),
    'errors_by_route', (SELECT coalesce(jsonb_agg(jsonb_build_object('route', route, 'status', status, 'n', n) ORDER BY n DESC), '[]') FROM (SELECT route, status, count(*) n FROM ext WHERE status >= 400 AND status <> 402 GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 20) e),
    'daily_external', (SELECT coalesce(jsonb_agg(jsonb_build_object('day', d, 'requests', n, 'clients_approx', c) ORDER BY d), '[]') FROM (SELECT date_trunc('day', at)::date d, count(*) n, count(DISTINCT client_hash) c FROM ext GROUP BY 1) dd)
  ) ELSE '{}'::jsonb END;
$$;
