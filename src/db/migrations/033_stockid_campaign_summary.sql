-- Founder inbox (founder-approved 2026-12-15: "build"): partner campaign totals for the private /admin page.
-- Counts only, per campaign: answered checks (real and test kept apart), distinct real wallets, real answers by result
-- and the number of stored reveals. It never returns a wallet address, a request id or any evidence.
-- On Supabase: SECURITY DEFINER, EXECUTE granted to keldrin_reader only (supabase/039); the reader still cannot read
-- stockid_campaign_checks or stockid_campaign_reveals row by row. The API serves it only behind the admin key.
CREATE OR REPLACE FUNCTION stockid_campaign_summary() RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'campaign', c.code, 'title', c.title, 'status', c.status, 'rule', c.rule_version,
    'starts_at', to_char(c.starts_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'ends_at', to_char(c.ends_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'checks', (SELECT count(*) FROM stockid_campaign_checks k WHERE k.campaign = c.code AND NOT k.is_test),
    'test_checks', (SELECT count(*) FROM stockid_campaign_checks k WHERE k.campaign = c.code AND k.is_test),
    'wallets', (SELECT count(DISTINCT k.wallet) FROM stockid_campaign_checks k WHERE k.campaign = c.code AND NOT k.is_test),
    'by_result', (SELECT coalesce(jsonb_object_agg(t.result, t.n), '{}'::jsonb) FROM (SELECT k.result, count(*) AS n FROM stockid_campaign_checks k WHERE k.campaign = c.code AND NOT k.is_test GROUP BY k.result) t),
    'reveals', (SELECT count(*) FROM stockid_campaign_reveals r WHERE r.campaign = c.code)
  ) ORDER BY c.starts_at DESC), '[]'::jsonb) FROM stockid_campaigns c
$$;
