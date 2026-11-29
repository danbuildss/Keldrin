-- NOT USED: the founder chose one combined all-time count (2026-11-29); kept because it is already applied in production.
-- The "launch" block stays null while campaign_periods is empty.
-- Campaign reporting periods (founder, 2026-11-29): a clean public-launch baseline for Stock ID without deleting any
-- history. stockid_events keeps every row (pre-launch testing included); stockid_stats() adds a "launch" block counted
-- from the start of the named period. Starting the period is one INSERT; nothing is ever removed.
CREATE TABLE IF NOT EXISTS campaign_periods (
  name text PRIMARY KEY CHECK (name ~ '^[a-z0-9_]{1,64}$'),
  starts_at timestamptz NOT NULL,
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION stockid_stats() RETURNS jsonb
LANGUAGE sql STABLE AS $$
  WITH p AS (SELECT starts_at FROM campaign_periods WHERE name = 'stockid_public_launch'),
  l AS (SELECT e.* FROM stockid_events e, p WHERE e.at >= p.starts_at)
  SELECT jsonb_build_object(
    'since', (SELECT min(at) FROM stockid_events),
    'cards_generated', (SELECT count(*) FROM stockid_events WHERE kind = 'generated'),
    'cards_generated_24h', (SELECT count(*) FROM stockid_events WHERE kind = 'generated' AND at > now() - interval '1 day'),
    'downloads', (SELECT count(*) FROM stockid_events WHERE kind = 'downloaded'),
    'share_clicks', (SELECT count(*) FROM stockid_events WHERE kind = 'share_clicked'),
    'page_views', (SELECT count(*) FROM stockid_events WHERE kind = 'page_view'),
    'failed', (SELECT count(*) FROM stockid_events WHERE kind = 'failed'),
    'distinct_visitors_approx', (SELECT count(DISTINCT client_hash) FROM stockid_events),
    'by_label', (SELECT coalesce(jsonb_object_agg(label, n), '{}') FROM (SELECT label, count(*) n FROM stockid_events WHERE kind = 'generated' AND label IS NOT NULL GROUP BY 1) x),
    'launch', (SELECT CASE WHEN p.starts_at IS NULL THEN NULL ELSE jsonb_build_object(
        'starts_at', p.starts_at,
        'cards_generated', (SELECT count(*) FROM l WHERE kind = 'generated'),
        'downloads', (SELECT count(*) FROM l WHERE kind = 'downloaded'),
        'share_clicks', (SELECT count(*) FROM l WHERE kind = 'share_clicked'),
        'page_views', (SELECT count(*) FROM l WHERE kind = 'page_view'),
        'failed', (SELECT count(*) FROM l WHERE kind = 'failed'),
        'distinct_visitors_approx', (SELECT count(DISTINCT client_hash) FROM l),
        'by_label', (SELECT coalesce(jsonb_object_agg(label, n), '{}') FROM (SELECT label, count(*) n FROM l WHERE kind = 'generated' AND label IS NOT NULL GROUP BY 1) x)
      ) END FROM (SELECT (SELECT starts_at FROM p) AS starts_at) p)
  );
$$;
