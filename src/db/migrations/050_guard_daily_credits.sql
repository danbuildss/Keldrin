-- keldrin Guard: credits used per stock watched, per day (founder decision 2027-01-02, "Yes, record it and build it";
-- replaces the 31 Dec "monthly fee" rule). No plans. Alerts included; test alerts never charged; gifted credits first.
--
-- Once a day (the first Guard run after 00:00 UTC) each open team pays (stocks watched) x (daily amount per stock),
-- through guard_credit_charge (gifts first, all or nothing, one charge per team and day). The daily amount is set by
-- the founder in /admin and is 0 until G3 (9 Jan), so nothing is charged before then.
-- Credit state per team:
--   ok     the balance covers at least 7 more days
--   low    fewer than 7 days left: banner in the app + one message on the team's alert channels
--   grace  today's charge could not be paid: alerts keep running for 3 days (banner + message); those days are not charged
--   paused after the 3 days: Guard keeps recording the team's events (Events page, API) but sends no alerts
-- A top-up is picked up by the next Guard run (within about 5 minutes): today's charge is paid and alerts restart.
CREATE TABLE IF NOT EXISTS guard_settings (
  key text PRIMARY KEY CHECK (key IN ('daily_micros_per_stock')),
  value bigint NOT NULL CHECK (value BETWEEN 0 AND 100000000),   -- at most $100 per stock per day
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO guard_settings (key, value) VALUES ('daily_micros_per_stock', 0) ON CONFLICT (key) DO NOTHING;

ALTER TABLE guard_accounts ADD COLUMN IF NOT EXISTS credit_state text NOT NULL DEFAULT 'ok' CHECK (credit_state IN ('ok', 'low', 'grace', 'paused'));
ALTER TABLE guard_accounts ADD COLUMN IF NOT EXISTS grace_until timestamptz;
ALTER TABLE guard_accounts ADD COLUMN IF NOT EXISTS credit_state_at timestamptz;

-- internal: today's amount per stock, and the stocks a team watches (active watchlists, each stock once)
CREATE OR REPLACE FUNCTION guard_daily_price() RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT coalesce((SELECT value FROM guard_settings WHERE key = 'daily_micros_per_stock'), 0)
$$;
CREATE OR REPLACE FUNCTION guard_stocks_watched(p_account bigint) RETURNS integer LANGUAGE sql STABLE AS $$
  SELECT count(DISTINCT lower(x))::int FROM guard_watchlists w, unnest(w.assets) x WHERE w.account_id = p_account AND w.active
$$;

-- internal: what the team uses and how long the balance lasts
CREATE OR REPLACE FUNCTION guard_credit_usage_json(p_account bigint) RETURNS jsonb LANGUAGE sql STABLE AS $$
  WITH a AS (SELECT credit_state, grace_until FROM guard_accounts WHERE id = p_account),
  n AS (SELECT guard_stocks_watched(p_account) AS stocks, guard_daily_price() AS price),
  b AS (SELECT coalesce(sum(left_micros), 0)::bigint AS bal FROM guard_credit_left(p_account) WHERE NOT expired)
  SELECT jsonb_build_object(
    'stocks_watched', n.stocks,
    'per_stock_per_day_usd', guard_usd(n.price),
    'per_day_usd', guard_usd(n.stocks * n.price),
    'days_left', CASE WHEN n.stocks * n.price = 0 THEN NULL ELSE b.bal / (n.stocks * n.price) END,
    'state', coalesce(a.credit_state, 'ok'),
    'grace_until', a.grace_until,
    'charged_today', EXISTS (SELECT 1 FROM guard_credit_spends s WHERE s.account_id = p_account AND s.ref = 'guard_daily:' || (now() AT TIME ZONE 'UTC')::date),
    'how', 'credits are used per stock watched, per day; alerts are included; test alerts are never charged')
  FROM n, b LEFT JOIN a ON true
$$;

-- same as 045, plus "usage" (every caller: the app, the API key route and /admin, gets it)
CREATE OR REPLACE FUNCTION guard_credits_json(p_account bigint, p_internal boolean DEFAULT false) RETURNS jsonb LANGUAGE sql STABLE AS $$
  WITH lots AS (SELECT * FROM guard_credit_left(p_account)),
  tot AS (SELECT coalesce(sum(left_micros) FILTER (WHERE kind = 'gift' AND NOT expired), 0)::bigint AS gift,
                 coalesce(sum(left_micros) FILTER (WHERE kind = 'paid'), 0)::bigint AS paid FROM lots),
  lines AS (
    SELECT l.created_at AS at, CASE l.kind WHEN 'gift' THEN 'gift' ELSE 'top_up' END AS kind, l.amount_micros AS micros,
           CASE WHEN l.kind = 'gift' AND NOT p_internal THEN 'credits from keldrin' ELSE l.reason END AS reason, l.expires_at, l.public_id AS lot
      FROM guard_credit_lots l WHERE l.account_id = p_account
    UNION ALL
    SELECT s.created_at, 'charge', -s.amount_micros, s.reason, NULL, l.public_id
      FROM guard_credit_spends s JOIN guard_credit_lots l ON l.id = s.lot_id WHERE s.account_id = p_account
    UNION ALL
    SELECT x.expires_at, 'expired', -x.left_micros, 'gift credits not used within 30 days', NULL, x.public_id
      FROM lots x WHERE x.kind = 'gift' AND x.expired AND x.left_micros > 0)
  SELECT jsonb_build_object(
    'balance_usd', guard_usd((SELECT gift + paid FROM tot)),
    'gift_usd', guard_usd((SELECT gift FROM tot)),
    'paid_usd', guard_usd((SELECT paid FROM tot)),
    'gifts_expiring', (SELECT coalesce(jsonb_agg(jsonb_build_object('usd', guard_usd(left_micros), 'expires_at', expires_at) ORDER BY expires_at), '[]')
                         FROM lots WHERE kind = 'gift' AND NOT expired AND left_micros > 0),
    'usage', guard_credit_usage_json(p_account),
    'lines', (SELECT coalesce(jsonb_agg(jsonb_build_object('at', at, 'kind', kind, 'usd', guard_usd(micros), 'reason', reason, 'expires_at', expires_at, 'lot', lot) ORDER BY at DESC, kind), '[]')
                FROM (SELECT * FROM lines ORDER BY at DESC LIMIT 50) z),
    'rules', 'credits are used per stock watched, per day; gift credits are spent first and expire after 30 days; paid credits do not expire, are not refundable and cannot be moved to another account')
$$;

-- The Guard job (writer login) calls this on every run for today's date (UTC). It charges each open team once a day
-- and moves the credit state; it returns the teams whose state changed, so the job can message them.
CREATE OR REPLACE FUNCTION guard_credits_daily(p_day date) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE a record; price bigint := guard_daily_price(); n integer; amt bigint; v_ref text := 'guard_daily:' || p_day;
        paid boolean; r jsonb; bal bigint; nxt text; gu timestamptz; changes jsonb := '[]'::jsonb; charged integer := 0;
BEGIN
  IF p_day IS NULL OR p_day <> (now() AT TIME ZONE 'UTC')::date THEN
    RETURN jsonb_build_object('error', 'BAD_PARAM', 'detail', 'today (UTC) only');
  END IF;
  -- one run at a time: an overlapping run waits here, then sees the first run's states (review 2027-01-02)
  PERFORM pg_advisory_xact_lock(7305021);
  FOR a IN SELECT id, public_id, credit_state, grace_until FROM guard_accounts WHERE status = 'active' ORDER BY id LOOP
    n := guard_stocks_watched(a.id);
    amt := n * price;
    paid := true;
    IF amt > 0 AND NOT EXISTS (SELECT 1 FROM guard_credit_spends WHERE account_id = a.id AND ref = v_ref) THEN
      r := guard_credit_charge(a.id, amt, 'Guard: ' || n || CASE WHEN n = 1 THEN ' stock' ELSE ' stocks' END || ' watched on ' || p_day, v_ref);
      IF r ? 'ok' THEN charged := charged + 1;
      ELSIF r->>'error' IN ('INSUFFICIENT_CREDITS', 'ALREADY_CHARGED') THEN paid := (r->>'error') = 'ALREADY_CHARGED';
      ELSE CONTINUE; -- account closed between the loop start and now: nothing to do
      END IF;
    END IF;
    gu := a.grace_until;
    -- nothing to pay today because no stock is watched: a team out of credits stays where it is (switching watchlists
    -- off for one run must not end grace or a pause). A $0 price (charging stopped) frees everyone.
    IF amt = 0 AND price > 0 AND a.credit_state IN ('grace', 'paused') THEN
      paid := false;
    END IF;
    IF paid THEN
      SELECT coalesce(sum(left_micros), 0) INTO bal FROM guard_credit_left(a.id) WHERE NOT expired;
      nxt := CASE WHEN amt > 0 AND bal < 7 * amt THEN 'low' ELSE 'ok' END;
      gu := NULL;
    ELSIF a.credit_state IN ('ok', 'low') AND amt > 0 THEN
      nxt := 'grace'; gu := now() + interval '3 days';
    ELSIF a.credit_state = 'grace' AND a.grace_until IS NOT NULL AND now() >= a.grace_until THEN
      nxt := 'paused';
    ELSE
      nxt := a.credit_state;
    END IF;
    IF nxt IS DISTINCT FROM a.credit_state THEN
      UPDATE guard_accounts SET credit_state = nxt, grace_until = gu, credit_state_at = now() WHERE id = a.id;
      changes := changes || jsonb_build_array(jsonb_build_object('account_id', a.id, 'from', a.credit_state, 'to', nxt, 'grace_until', gu, 'at', now(),
        'credits', guard_credit_usage_json(a.id) || jsonb_build_object('balance_usd', guard_usd(coalesce((SELECT sum(left_micros) FROM guard_credit_left(a.id) WHERE NOT expired), 0)::bigint))));
    END IF;
  END LOOP;
  RETURN jsonb_build_object('ok', jsonb_build_object('day', p_day, 'per_stock_micros', price, 'charged', charged, 'changes', changes));
END $$;

-- founder (admin login): set the daily amount per stock, and read it
CREATE OR REPLACE FUNCTION guard_admin_daily_price_set(p_micros bigint) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
  IF p_micros IS NULL OR p_micros < 0 OR p_micros > 100000000 THEN RETURN jsonb_build_object('error', 'BAD_PARAM', 'detail', 'between $0 and $100 per stock per day'); END IF;
  UPDATE guard_settings SET value = p_micros, updated_at = now() WHERE key = 'daily_micros_per_stock';
  RETURN jsonb_build_object('ok', jsonb_build_object('per_stock_per_day_usd', guard_usd(p_micros)));
END $$;
CREATE OR REPLACE FUNCTION guard_admin_billing() RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
    'per_stock_per_day_usd', guard_usd(guard_daily_price()),
    'updated_at', (SELECT updated_at FROM guard_settings WHERE key = 'daily_micros_per_stock'),
    'teams', (SELECT coalesce(jsonb_agg(jsonb_build_object('account', a.public_id, 'name', a.name, 'state', a.credit_state, 'grace_until', a.grace_until,
                'since', a.credit_state_at) || guard_credit_usage_json(a.id) - 'how' - 'state' - 'grace_until'
                || jsonb_build_object('balance_usd', guard_usd(coalesce((SELECT sum(left_micros) FROM guard_credit_left(a.id) WHERE NOT expired), 0)::bigint))
                ORDER BY a.id), '[]') FROM guard_accounts a WHERE a.status = 'active'))
$$;

-- guard_credits_json was replaced: keep its Supabase settings (no definer; fixed search path). The new functions get
-- theirs in supabase/056; this block covers a re-run of 050 after 056 on the same database.
DO $do$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'keldrin_reader') THEN
    ALTER FUNCTION guard_credits_json(bigint, boolean) SET search_path = keldrin, pg_temp;
  END IF;
END $do$;
