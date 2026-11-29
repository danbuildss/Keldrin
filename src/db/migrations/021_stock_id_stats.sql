-- Stock ID campaign counters, aggregated only (no addresses exist in stockid_events). "share_clicked" is a click on the
-- Share on X button, not proof that a post was published.
CREATE OR REPLACE FUNCTION stockid_stats() RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
    'since', (SELECT min(at) FROM stockid_events),
    'cards_generated', (SELECT count(*) FROM stockid_events WHERE kind = 'generated'),
    'cards_generated_24h', (SELECT count(*) FROM stockid_events WHERE kind = 'generated' AND at > now() - interval '1 day'),
    'downloads', (SELECT count(*) FROM stockid_events WHERE kind = 'downloaded'),
    'share_clicks', (SELECT count(*) FROM stockid_events WHERE kind = 'share_clicked'),
    'page_views', (SELECT count(*) FROM stockid_events WHERE kind = 'page_view'),
    'failed', (SELECT count(*) FROM stockid_events WHERE kind = 'failed'),
    'distinct_visitors_approx', (SELECT count(DISTINCT client_hash) FROM stockid_events),
    'by_label', (SELECT coalesce(jsonb_object_agg(label, n), '{}') FROM (SELECT label, count(*) n FROM stockid_events WHERE kind = 'generated' AND label IS NOT NULL GROUP BY 1) x)
  );
$$;
