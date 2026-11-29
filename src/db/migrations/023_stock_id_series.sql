-- Stock ID campaign stats over time: cards revealed per hour (last 24 hours) and per day (last 30 days), UTC buckets,
-- zero-filled. Aggregates only; no addresses exist in stockid_events.
CREATE INDEX IF NOT EXISTS stockid_events_kind_at ON stockid_events (kind, at);
CREATE OR REPLACE FUNCTION stockid_series() RETURNS jsonb
LANGUAGE sql STABLE AS $$
  WITH n AS (SELECT (now() AT TIME ZONE 'UTC') u),
  g AS (SELECT (at AT TIME ZONE 'UTC') t FROM stockid_events WHERE kind = 'generated' AND at > now() - interval '31 days'),
  hc AS (SELECT date_trunc('hour', t) b, count(*) c FROM g GROUP BY 1),
  dc AS (SELECT date_trunc('day', t) b, count(*) c FROM g GROUP BY 1)
  SELECT jsonb_build_object(
    'hours', (SELECT jsonb_agg(jsonb_build_object('t', to_char(h, 'YYYY-MM-DD"T"HH24:00:00"Z"'), 'n', coalesce(hc.c, 0)) ORDER BY h)
              FROM n, generate_series(date_trunc('hour', n.u) - interval '23 hours', date_trunc('hour', n.u), interval '1 hour') h LEFT JOIN hc ON hc.b = h),
    'days', (SELECT jsonb_agg(jsonb_build_object('t', to_char(d, 'YYYY-MM-DD'), 'n', coalesce(dc.c, 0)) ORDER BY d)
             FROM n, generate_series(date_trunc('day', n.u) - interval '29 days', date_trunc('day', n.u), interval '1 day') d LEFT JOIN dc ON dc.b = d)
  );
$$;
