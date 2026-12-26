-- Read-only. Numbers for "This Week in the Record" (graphics/weekly/<week_start>.json).
-- External = not keldrin's own checks and not the keldrin website (the same rule as /v1/stats).
-- CDN cache hits are never logged. Weeks are Monday to Sunday, UTC. Copy the last 5 rows into requests_weeks,
-- and this week's / last week's addresses and mcp_tool_calls into the JSON.
SELECT date_trunc('week', at)::date AS week_start,
       count(*) AS external_requests,
       count(DISTINCT client_hash) AS external_addresses_approx,
       count(*) FILTER (WHERE tool IS NOT NULL) AS mcp_tool_calls
FROM keldrin.api_requests
WHERE NOT internal AND client_kind <> 'website'
GROUP BY 1 ORDER BY 1;
