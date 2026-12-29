-- keldrin Guard (G0 plan approved 2026-12-27, G1 design approved 2026-12-29; plans/2026-12-31-guard-g1-review.md in
-- keldrin-private). Guard watches a customer-supplied list of tokenized stocks and records material changes with
-- evidence. Private beta only: nothing here is public until G2 (live keys) and G4 (public).
--
-- Isolation: customers never read these tables. The API (reader login) calls the guard_* functions below with the
-- fingerprint of the caller's API key (HMAC-SHA256 with a server-side pepper, src/guard/crypto.ts); each function finds the account from that fingerprint itself, so no
-- account id sent by a caller is ever trusted (049/050 grants: the reader has no SELECT on these tables).
-- Keys: only the fingerprint and an 8-character prefix are stored; the full key is shown once and never stored.
-- Webhook secrets: stored encrypted by the application (AES-256-GCM, key outside the database) for signing.
-- Events are append-only. Delivery rows change state (pending → delivered / failed / dead) by the Guard job only.

CREATE TABLE IF NOT EXISTS guard_accounts (
  id bigserial PRIMARY KEY,
  public_id text NOT NULL UNIQUE CHECK (public_id ~ '^ga_[0-9a-z]{12,32}$'),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  plan text NOT NULL CHECK (plan IN ('developer', 'pilot', 'team', 'business')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,                          -- set when closed; every row of the account is removed 30 days later
  replay_window_start timestamptz,                -- replay limit: at most 20 replays per hour-long window (G2 review)
  replay_count integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS guard_api_keys (
  id bigserial PRIMARY KEY,
  account_id bigint NOT NULL REFERENCES guard_accounts (id),
  prefix text NOT NULL CHECK (prefix ~ '^kg_(live|test)_[0-9A-Za-z]{0,8}$'),
  key_hash text NOT NULL UNIQUE CHECK (key_hash ~ '^[0-9a-f]{64}$'),
  label text CHECK (label IS NULL OR length(label) <= 60),
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  last_used_at timestamptz
);
CREATE INDEX IF NOT EXISTS guard_api_keys_account ON guard_api_keys (account_id);

CREATE TABLE IF NOT EXISTS guard_watchlists (
  id bigserial PRIMARY KEY,
  public_id text NOT NULL UNIQUE CHECK (public_id ~ '^gw_[0-9a-z]{12,32}$'),
  account_id bigint NOT NULL REFERENCES guard_accounts (id),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  assets text[] NOT NULL DEFAULT '{}',            -- lower-case contracts, each in keldrin's asset registry
  types text[] NOT NULL,                          -- event types enabled
  thresholds jsonb NOT NULL DEFAULT '{}'::jsonb,  -- gap_pct, liquidity_change_pct, liquidity_persist_minutes (0 or 10)
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS guard_watchlists_account ON guard_watchlists (account_id);

CREATE TABLE IF NOT EXISTS guard_endpoints (
  id bigserial PRIMARY KEY,
  public_id text NOT NULL UNIQUE CHECK (public_id ~ '^ge_[0-9a-z]{12,32}$'),
  account_id bigint NOT NULL REFERENCES guard_accounts (id),
  url text NOT NULL CHECK (url ~ '^https://' AND length(url) <= 500),
  secret_enc text NOT NULL,                       -- application-encrypted signing secret (never returned)
  secret_prefix text NOT NULL,                    -- first characters, shown in the dashboard
  active boolean NOT NULL DEFAULT true,
  disabled_reason text,
  failing_since timestamptz,
  deleted_at timestamptz,                         -- address and secret wiped at once; the row is removed 30 days later
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS guard_endpoints_account ON guard_endpoints (account_id);

-- the last value Guard observed per asset and detector (internal; asset 'all' for source health)
CREATE TABLE IF NOT EXISTS guard_state (
  asset text NOT NULL,
  detector text NOT NULL,
  value jsonb,
  observed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (asset, detector)
);

CREATE TABLE IF NOT EXISTS guard_events (
  id bigserial PRIMARY KEY,
  event_id text NOT NULL UNIQUE,
  type text NOT NULL,
  severity text NOT NULL CHECK (severity IN ('info', 'review', 'resolved')),
  asset text,                                     -- lower-case contract; null = every account (source health)
  persisted_minutes integer NOT NULL DEFAULT 0,   -- liquidity: how long the change held before this event (0 = first sight)
  payload jsonb NOT NULL,
  dedupe_key text NOT NULL UNIQUE,
  detected_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS guard_events_asset_time ON guard_events (asset, detected_at DESC);
CREATE INDEX IF NOT EXISTS guard_events_time ON guard_events (detected_at DESC);
DROP TRIGGER IF EXISTS guard_events_append_only ON guard_events;
-- events never change; they are removed only by guard_cleanup() (retention, founder-approved 2026-12-29)
CREATE OR REPLACE FUNCTION guard_events_protect() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- only guard_cleanup() deletes: it sets this flag inside its own transaction and runs as the table's owner. A login
  -- that set the flag itself would still need to be the owner (G2 review nit, 2026-12-29).
  IF TG_OP = 'DELETE' AND current_setting('keldrin.guard_cleanup', true) = 'on'
     AND current_user = (SELECT pg_get_userbyid(c.relowner) FROM pg_class c WHERE c.oid = TG_RELID) THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'table % is append-only', TG_TABLE_NAME;
END $$;
CREATE TRIGGER guard_events_append_only BEFORE UPDATE OR DELETE ON guard_events FOR EACH ROW EXECUTE FUNCTION guard_events_protect();

-- keldrin's own test webhook receiver (G2 plan, founder-approved 2026-12-29): the genuine (correctly signed) deliveries it
-- received, for the dry run. A bad signature is refused (401) and not stored, so nobody can push junk into this list;
-- Guard's own delivery log shows such a failure. At most 20 per test endpoint, 24 hours.
CREATE TABLE IF NOT EXISTS guard_test_hook (
  id bigserial PRIMARY KEY,
  endpoint text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  event_id text,
  type text,
  signature_ok boolean NOT NULL,
  reason text
);
CREATE INDEX IF NOT EXISTS guard_test_hook_endpoint ON guard_test_hook (endpoint, id DESC);

-- which account saw which event (its inbox); written at fan-out by the Guard job
CREATE TABLE IF NOT EXISTS guard_inbox (
  account_id bigint NOT NULL REFERENCES guard_accounts (id),
  event_id text NOT NULL REFERENCES guard_events (event_id),
  watchlist_id bigint REFERENCES guard_watchlists (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, event_id)
);
CREATE INDEX IF NOT EXISTS guard_inbox_account_time ON guard_inbox (account_id, created_at DESC);

CREATE TABLE IF NOT EXISTS guard_deliveries (
  id bigserial PRIMARY KEY,
  public_id text NOT NULL UNIQUE CHECK (public_id ~ '^gd_[0-9a-z]{12,32}$'),
  event_id text NOT NULL,                         -- a guard_events id, or a test event id (gte_…)
  account_id bigint NOT NULL REFERENCES guard_accounts (id),
  endpoint_id bigint NOT NULL REFERENCES guard_endpoints (id),
  body jsonb,                                     -- the exact JSON sent (test events have no guard_events row)
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'delivered', 'failed', 'dead')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_status_code integer,
  last_error text,
  last_latency_ms integer,
  delivered_at timestamptz,
  replayed_at timestamptz,                        -- last replay by the customer
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, endpoint_id)
);
CREATE INDEX IF NOT EXISTS guard_deliveries_due ON guard_deliveries (status, next_attempt_at) WHERE status IN ('pending', 'failed');
CREATE INDEX IF NOT EXISTS guard_deliveries_account ON guard_deliveries (account_id, created_at DESC);

CREATE TABLE IF NOT EXISTS guard_usage (
  account_id bigint NOT NULL REFERENCES guard_accounts (id),
  day date NOT NULL,
  api_calls integer NOT NULL DEFAULT 0,
  events integer NOT NULL DEFAULT 0,
  deliveries integer NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, day)
);

-- Plan limits (G1 D6). One place, read by the functions below.
CREATE OR REPLACE FUNCTION guard_limits(p_plan text) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_plan
    WHEN 'developer' THEN '{"assets":3,"endpoints":1,"history_days":7,"api_calls_per_day":1000,"watchlists":1}'::jsonb
    WHEN 'business' THEN '{"assets":1000,"endpoints":20,"history_days":365,"api_calls_per_day":100000,"watchlists":50}'::jsonb
    ELSE '{"assets":50,"endpoints":5,"history_days":90,"api_calls_per_day":20000,"watchlists":10}'::jsonb END
$$;

-- Resolve the account for a key fingerprint and count the call. Returns null for an unknown or revoked key, and
-- {"limited":true,...} once the plan's daily calls are used.
CREATE OR REPLACE FUNCTION guard_auth(p_key_hash text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE k record; n integer; lim jsonb;
BEGIN
  SELECT a.id, a.public_id, a.name, a.plan, a.status, key.id AS key_id INTO k
    FROM guard_api_keys key JOIN guard_accounts a ON a.id = key.account_id
   WHERE key.key_hash = p_key_hash AND key.revoked_at IS NULL;
  IF k IS NULL OR k.status <> 'active' THEN RETURN NULL; END IF;
  lim := guard_limits(k.plan);
  INSERT INTO guard_usage (account_id, day, api_calls) VALUES (k.id, (now() AT TIME ZONE 'UTC')::date, 1)
    ON CONFLICT (account_id, day) DO UPDATE SET api_calls = guard_usage.api_calls + 1 RETURNING api_calls INTO n;
  UPDATE guard_api_keys SET last_used_at = now() WHERE id = k.key_id AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute');
  RETURN jsonb_build_object('account', k.public_id, 'name', k.name, 'plan', k.plan, 'limits', lim,
    'api_calls_today', n, 'limited', n > (lim->>'api_calls_per_day')::int);
END $$;

-- internal: the account id behind a live key (null if none); never exposed to callers
CREATE OR REPLACE FUNCTION guard_account_of(p_key_hash text) RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT a.id FROM guard_api_keys k JOIN guard_accounts a ON a.id = k.account_id
   WHERE k.key_hash = p_key_hash AND k.revoked_at IS NULL AND a.status = 'active'
$$;

CREATE OR REPLACE FUNCTION guard_watchlist_json(w guard_watchlists) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('id', w.public_id, 'name', w.name, 'assets', to_jsonb(w.assets), 'types', to_jsonb(w.types),
    'thresholds', w.thresholds, 'active', w.active, 'created_at', w.created_at, 'updated_at', w.updated_at)
$$;

CREATE OR REPLACE FUNCTION guard_watchlists_list(p_key_hash text) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN guard_account_of(p_key_hash) IS NULL THEN NULL ELSE
    (SELECT coalesce(jsonb_agg(guard_watchlist_json(w) ORDER BY w.id), '[]') FROM guard_watchlists w WHERE w.account_id = guard_account_of(p_key_hash)) END
$$;

-- Create (p_id null) or replace a watchlist. Returns {"ok":…} or {"error":code,"detail":…}. Assets must be tracked
-- contracts (checked here); types and thresholds are validated by the API, the only caller.
CREATE OR REPLACE FUNCTION guard_watchlist_put(p_key_hash text, p_id text, p_new_id text, p_name text, p_assets text[], p_types text[], p_thresholds jsonb, p_active boolean)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE acc bigint; plan text; lim jsonb; unknown text[]; total integer; w guard_watchlists; clean text[];
BEGIN
  acc := guard_account_of(p_key_hash);
  IF acc IS NULL THEN RETURN NULL; END IF;
  SELECT a.plan INTO plan FROM guard_accounts a WHERE a.id = acc FOR UPDATE; -- one change per account at a time (limits)
  lim := guard_limits(plan);
  clean := ARRAY(SELECT DISTINCT lower(x) FROM unnest(coalesce(p_assets, '{}')) x ORDER BY 1);
  unknown := ARRAY(SELECT x FROM unnest(clean) x WHERE NOT EXISTS (SELECT 1 FROM assets s WHERE s.chain_id = 8453 AND lower(s.contract_address) = x));
  IF array_length(unknown, 1) > 0 THEN RETURN jsonb_build_object('error', 'UNKNOWN_ASSET', 'detail', to_jsonb(unknown)); END IF;
  SELECT count(DISTINCT x) INTO total FROM (SELECT unnest(assets) x FROM guard_watchlists WHERE account_id = acc AND (p_id IS NULL OR public_id <> p_id) UNION ALL SELECT unnest(clean)) u;
  IF total > (lim->>'assets')::int THEN RETURN jsonb_build_object('error', 'PLAN_LIMIT', 'detail', format('at most %s stocks on this plan', lim->>'assets')); END IF;
  IF p_id IS NULL THEN
    IF (SELECT count(*) FROM guard_watchlists WHERE account_id = acc) >= (lim->>'watchlists')::int THEN
      RETURN jsonb_build_object('error', 'PLAN_LIMIT', 'detail', format('at most %s watchlists on this plan', lim->>'watchlists'));
    END IF;
    INSERT INTO guard_watchlists (public_id, account_id, name, assets, types, thresholds, active)
      VALUES (p_new_id, acc, p_name, clean, p_types, coalesce(p_thresholds, '{}'), coalesce(p_active, true)) RETURNING * INTO w;
  ELSE
    UPDATE guard_watchlists SET name = p_name, assets = clean, types = p_types, thresholds = coalesce(p_thresholds, '{}'),
           active = coalesce(p_active, true), updated_at = now()
     WHERE public_id = p_id AND account_id = acc RETURNING * INTO w;
    IF w IS NULL THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
  END IF;
  RETURN jsonb_build_object('ok', guard_watchlist_json(w));
END $$;

CREATE OR REPLACE FUNCTION guard_watchlist_delete(p_key_hash text, p_id text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE acc bigint; n integer;
BEGIN
  acc := guard_account_of(p_key_hash);
  IF acc IS NULL THEN RETURN NULL; END IF;
  UPDATE guard_inbox SET watchlist_id = NULL WHERE account_id = acc AND watchlist_id IN (SELECT id FROM guard_watchlists WHERE public_id = p_id AND account_id = acc);
  DELETE FROM guard_watchlists WHERE public_id = p_id AND account_id = acc;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN CASE WHEN n = 1 THEN jsonb_build_object('ok', true) ELSE jsonb_build_object('error', 'NOT_FOUND') END;
END $$;

-- This account's events (its inbox), newest first, within the plan's history. p_before = an event id to page from.
CREATE OR REPLACE FUNCTION guard_events_list(p_key_hash text, p_type text, p_asset text, p_since timestamptz, p_before text, p_limit integer)
RETURNS jsonb LANGUAGE sql STABLE AS $$
  WITH acc AS (SELECT guard_account_of(p_key_hash) AS id),
       lim AS (SELECT (guard_limits(a.plan)->>'history_days')::int AS days FROM guard_accounts a, acc WHERE a.id = acc.id),
       cur AS (SELECT i.created_at, i.event_id FROM guard_inbox i, acc WHERE i.account_id = acc.id AND i.event_id = p_before),
       rows AS (
         SELECT e.payload, i.created_at, i.event_id FROM guard_inbox i JOIN guard_events e ON e.event_id = i.event_id, acc, lim
          WHERE i.account_id = acc.id
            AND i.created_at >= now() - make_interval(days => lim.days)
            AND (p_type IS NULL OR e.type = p_type)
            AND (p_asset IS NULL OR e.asset = lower(p_asset))
            AND (p_since IS NULL OR i.created_at >= p_since)
            AND (p_before IS NULL OR EXISTS (SELECT 1 FROM cur WHERE (i.created_at, i.event_id) < (cur.created_at, cur.event_id)))
          ORDER BY i.created_at DESC, i.event_id DESC
          LIMIT least(greatest(coalesce(p_limit, 50), 1), 200))
  SELECT CASE WHEN (SELECT id FROM acc) IS NULL THEN NULL ELSE
    jsonb_build_object('events', (SELECT coalesce(jsonb_agg(payload ORDER BY created_at DESC, event_id DESC), '[]') FROM rows),
                       'next', (SELECT event_id FROM rows ORDER BY created_at ASC, event_id ASC LIMIT 1)) END
$$;

CREATE OR REPLACE FUNCTION guard_event_get(p_key_hash text, p_event_id text) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN guard_account_of(p_key_hash) IS NULL THEN NULL ELSE
    coalesce((SELECT jsonb_build_object('ok', e.payload, 'deliveries',
        (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.public_id, 'endpoint', en.public_id, 'status', d.status, 'attempts', d.attempts,
                 'last_status_code', d.last_status_code, 'last_error', d.last_error, 'delivered_at', d.delivered_at, 'next_attempt_at', d.next_attempt_at)), '[]')
           FROM guard_deliveries d JOIN guard_endpoints en ON en.id = d.endpoint_id WHERE d.event_id = e.event_id AND d.account_id = i.account_id))
       FROM guard_inbox i JOIN guard_events e ON e.event_id = i.event_id
      WHERE i.account_id = guard_account_of(p_key_hash) AND i.event_id = p_event_id
        AND i.created_at >= now() - make_interval(days => (SELECT (guard_limits(a.plan)->>'history_days')::int FROM guard_accounts a WHERE a.id = i.account_id))),
     jsonb_build_object('error', 'NOT_FOUND')) END
$$;

CREATE OR REPLACE FUNCTION guard_endpoint_json(e guard_endpoints) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('id', e.public_id, 'url', e.url, 'secret_prefix', e.secret_prefix, 'active', e.active,
    'disabled_reason', e.disabled_reason, 'failing_since', e.failing_since, 'created_at', e.created_at)
$$;

CREATE OR REPLACE FUNCTION guard_endpoints_list(p_key_hash text) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN guard_account_of(p_key_hash) IS NULL THEN NULL ELSE
    (SELECT coalesce(jsonb_agg(guard_endpoint_json(e) ORDER BY e.id), '[]') FROM guard_endpoints e WHERE e.account_id = guard_account_of(p_key_hash) AND e.deleted_at IS NULL) END
$$;

CREATE OR REPLACE FUNCTION guard_endpoint_create(p_key_hash text, p_new_id text, p_url text, p_secret_enc text, p_secret_prefix text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE acc bigint; lim jsonb; e guard_endpoints;
BEGIN
  acc := guard_account_of(p_key_hash);
  IF acc IS NULL THEN RETURN NULL; END IF;
  SELECT guard_limits(plan) INTO lim FROM guard_accounts WHERE id = acc FOR UPDATE; -- one change per account at a time (limits)
  IF (SELECT count(*) FROM guard_endpoints WHERE account_id = acc AND deleted_at IS NULL) >= (lim->>'endpoints')::int THEN
    RETURN jsonb_build_object('error', 'PLAN_LIMIT', 'detail', format('at most %s endpoints on this plan', lim->>'endpoints'));
  END IF;
  INSERT INTO guard_endpoints (public_id, account_id, url, secret_enc, secret_prefix) VALUES (p_new_id, acc, p_url, p_secret_enc, p_secret_prefix) RETURNING * INTO e;
  RETURN jsonb_build_object('ok', guard_endpoint_json(e));
END $$;

-- pause / resume (re-enabling clears the auto-disable reason)
CREATE OR REPLACE FUNCTION guard_endpoint_set_active(p_key_hash text, p_id text, p_active boolean) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE acc bigint; e guard_endpoints;
BEGIN
  acc := guard_account_of(p_key_hash);
  IF acc IS NULL THEN RETURN NULL; END IF;
  UPDATE guard_endpoints SET active = p_active, disabled_reason = CASE WHEN p_active THEN NULL ELSE 'paused by the account' END,
         failing_since = CASE WHEN p_active THEN NULL ELSE failing_since END
   WHERE public_id = p_id AND account_id = acc AND deleted_at IS NULL RETURNING * INTO e;
  RETURN CASE WHEN e IS NULL THEN jsonb_build_object('error', 'NOT_FOUND') ELSE jsonb_build_object('ok', guard_endpoint_json(e)) END;
END $$;

-- deleting an endpoint wipes its address and secret at once; guard_cleanup() removes the row and its history 30 days later
CREATE OR REPLACE FUNCTION guard_endpoint_delete(p_key_hash text, p_id text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE acc bigint; n integer;
BEGIN
  acc := guard_account_of(p_key_hash);
  IF acc IS NULL THEN RETURN NULL; END IF;
  UPDATE guard_endpoints SET active = false, disabled_reason = 'deleted by the account', url = 'https://deleted.invalid/', secret_enc = 'deleted', deleted_at = now()
   WHERE public_id = p_id AND account_id = acc AND deleted_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN CASE WHEN n = 1 THEN jsonb_build_object('ok', true) ELSE jsonb_build_object('error', 'NOT_FOUND') END;
END $$;

-- queue a signed test event to one of this account's endpoints
CREATE OR REPLACE FUNCTION guard_endpoint_test(p_key_hash text, p_id text, p_delivery_id text, p_event_id text, p_body jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE acc bigint; ep guard_endpoints;
BEGIN
  acc := guard_account_of(p_key_hash);
  IF acc IS NULL THEN RETURN NULL; END IF;
  PERFORM 1 FROM guard_accounts WHERE id = acc FOR UPDATE; -- the hourly test limit holds under parallel calls
  SELECT * INTO ep FROM guard_endpoints WHERE public_id = p_id AND account_id = acc AND deleted_at IS NULL;
  IF ep IS NULL THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
  IF (SELECT count(*) FROM guard_deliveries WHERE account_id = acc AND event_id LIKE 'gte_%' AND created_at > now() - interval '1 hour') >= 20 THEN
    RETURN jsonb_build_object('error', 'RATE_LIMITED', 'detail', 'at most 20 test events an hour');
  END IF;
  INSERT INTO guard_deliveries (public_id, event_id, account_id, endpoint_id, body) VALUES (p_delivery_id, p_event_id, acc, ep.id, p_body);
  RETURN jsonb_build_object('ok', jsonb_build_object('delivery', p_delivery_id, 'event_id', p_event_id, 'status', 'pending'));
END $$;

-- re-queue one of this account's failed or dead deliveries
CREATE OR REPLACE FUNCTION guard_delivery_replay(p_key_hash text, p_id text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE acc bigint; n integer;
BEGIN
  acc := guard_account_of(p_key_hash);
  IF acc IS NULL THEN RETURN NULL; END IF;
  -- at most 20 replays per hour-long window per account (G2 review 2026-12-29: unlimited replays could crowd other teams'
  -- alerts). The account row is locked, so parallel replays count correctly.
  PERFORM 1 FROM guard_accounts WHERE id = acc FOR UPDATE;
  IF EXISTS (SELECT 1 FROM guard_accounts WHERE id = acc AND replay_window_start > now() - interval '1 hour' AND replay_count >= 20) THEN
    RETURN jsonb_build_object('error', 'RATE_LIMITED', 'detail', 'at most 20 replays an hour');
  END IF;
  UPDATE guard_deliveries SET status = 'pending', next_attempt_at = now(), attempts = 0, replayed_at = now()
   WHERE public_id = p_id AND account_id = acc AND status IN ('failed', 'dead');
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 1 THEN
    UPDATE guard_accounts SET
      replay_count = CASE WHEN replay_window_start > now() - interval '1 hour' THEN replay_count + 1 ELSE 1 END,
      replay_window_start = CASE WHEN replay_window_start > now() - interval '1 hour' THEN replay_window_start ELSE now() END
     WHERE id = acc;
  END IF;
  RETURN CASE WHEN n = 1 THEN jsonb_build_object('ok', true) ELSE jsonb_build_object('error', 'NOT_REPLAYABLE') END;
END $$;

CREATE OR REPLACE FUNCTION guard_usage_get(p_key_hash text) RETURNS jsonb LANGUAGE sql STABLE AS $$
  WITH acc AS (SELECT a.* FROM guard_accounts a WHERE a.id = guard_account_of(p_key_hash))
  SELECT CASE WHEN (SELECT id FROM acc) IS NULL THEN NULL ELSE jsonb_build_object(
    'account', (SELECT public_id FROM acc), 'plan', (SELECT plan FROM acc), 'limits', (SELECT guard_limits(plan) FROM acc),
    'stocks_watched', (SELECT count(DISTINCT x) FROM guard_watchlists w, acc, unnest(w.assets) x WHERE w.account_id = acc.id),
    'endpoints', (SELECT count(*) FROM guard_endpoints e, acc WHERE e.account_id = acc.id AND e.secret_enc <> 'deleted'),
    'days', (SELECT coalesce(jsonb_agg(jsonb_build_object('day', u.day, 'api_calls', u.api_calls, 'events', u.events, 'deliveries', u.deliveries) ORDER BY u.day DESC), '[]')
             FROM guard_usage u, acc WHERE u.account_id = acc.id AND u.day > (now() AT TIME ZONE 'UTC')::date - 30)) END
$$;

-- Founder admin (the API checks the admin token first): create an account, issue or revoke a key.
CREATE OR REPLACE FUNCTION guard_admin_account_create(p_public_id text, p_name text, p_plan text) RETURNS jsonb LANGUAGE sql AS $$
  INSERT INTO guard_accounts (public_id, name, plan) VALUES (p_public_id, p_name, p_plan)
  RETURNING jsonb_build_object('account', public_id, 'name', name, 'plan', plan, 'created_at', created_at)
$$;
CREATE OR REPLACE FUNCTION guard_admin_key_create(p_account text, p_prefix text, p_hash text, p_label text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE acc bigint;
BEGIN
  SELECT id INTO acc FROM guard_accounts WHERE public_id = p_account;
  IF acc IS NULL THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
  INSERT INTO guard_api_keys (account_id, prefix, key_hash, label) VALUES (acc, p_prefix, p_hash, p_label);
  RETURN jsonb_build_object('ok', jsonb_build_object('account', p_account, 'prefix', p_prefix, 'label', p_label));
END $$;
CREATE OR REPLACE FUNCTION guard_admin_key_revoke(p_account text, p_prefix text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  UPDATE guard_api_keys k SET revoked_at = now() FROM guard_accounts a
   WHERE a.id = k.account_id AND a.public_id = p_account AND k.prefix = p_prefix AND k.revoked_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN jsonb_build_object('revoked', n);
END $$;
CREATE OR REPLACE FUNCTION guard_admin_overview() RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
    'accounts', (SELECT coalesce(jsonb_agg(jsonb_build_object('account', a.public_id, 'name', a.name, 'plan', a.plan, 'status', a.status,
        'keys', (SELECT coalesce(jsonb_agg(jsonb_build_object('prefix', k.prefix, 'label', k.label, 'revoked', k.revoked_at IS NOT NULL, 'last_used_at', k.last_used_at)), '[]') FROM guard_api_keys k WHERE k.account_id = a.id),
        'stocks', (SELECT count(DISTINCT x) FROM guard_watchlists w, unnest(w.assets) x WHERE w.account_id = a.id),
        'endpoints', (SELECT count(*) FROM guard_endpoints e WHERE e.account_id = a.id AND e.active)) ORDER BY a.id), '[]') FROM guard_accounts a),
    'events_24h', (SELECT count(*) FROM guard_events WHERE detected_at > now() - interval '24 hours'),
    'deliveries_failing', (SELECT count(*) FROM guard_deliveries WHERE status IN ('failed', 'dead')),
    'test_hook', (SELECT coalesce(jsonb_agg(jsonb_build_object('received_at', t.received_at, 'endpoint', t.endpoint, 'event_id', t.event_id,
        'type', t.type, 'signature_ok', t.signature_ok, 'reason', t.reason) ORDER BY t.id DESC), '[]')
       FROM (SELECT * FROM guard_test_hook ORDER BY id DESC LIMIT 20) t))
$$;

-- The dry-run test team (G2 plan, founder-approved 2026-12-29), made from /admin in one step with no API key: one
-- watchlist on the given stocks (verified identity, one contract per symbol) at the lowest thresholds, and one webhook
-- pointed at keldrin's own test receiver. Only one open test team at a time; close it like any account.
CREATE OR REPLACE FUNCTION guard_admin_test_setup(p_account text, p_watchlist text, p_endpoint text, p_secret_enc text, p_secret_prefix text, p_symbols text[]) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE acc bigint; contracts text[]; missing text[];
BEGIN
  IF EXISTS (SELECT 1 FROM guard_accounts WHERE name = 'keldrin test' AND status <> 'closed') THEN
    RETURN jsonb_build_object('error', 'TEST_TEAM_EXISTS', 'detail', 'close the open "keldrin test" team first');
  END IF;
  IF coalesce(array_length(p_symbols, 1), 0) NOT BETWEEN 1 AND 5 THEN RETURN jsonb_build_object('error', 'BAD_PARAM', 'detail', '1 to 5 stocks'); END IF;
  missing := ARRAY(SELECT x FROM unnest(p_symbols) x WHERE (SELECT count(*) FROM assets s WHERE s.chain_id = 8453 AND s.symbol = x AND s.identity_state = 'verified') <> 1);
  IF array_length(missing, 1) > 0 THEN RETURN jsonb_build_object('error', 'UNKNOWN_ASSET', 'detail', to_jsonb(missing)); END IF;
  contracts := ARRAY(SELECT DISTINCT lower(s.contract_address) FROM assets s WHERE s.chain_id = 8453 AND s.identity_state = 'verified' AND s.symbol = ANY (p_symbols) ORDER BY 1);
  INSERT INTO guard_accounts (public_id, name, plan) VALUES (p_account, 'keldrin test', 'pilot') RETURNING id INTO acc;
  INSERT INTO guard_watchlists (public_id, account_id, name, assets, types, thresholds)
  VALUES (p_watchlist, acc, 'dry run', contracts, ARRAY['corporate_action.upcoming', 'corporate_action.applied', 'nav.stale', 'nav.recovered', 'price.gap_over', 'price.gap_back',
                'liquidity.changed', 'issuance.changed', 'source.degraded', 'source.restored'],
          '{"gap_pct": 2, "liquidity_change_pct": 30, "liquidity_persist_minutes": 0}'::jsonb);
  INSERT INTO guard_endpoints (public_id, account_id, url, secret_enc, secret_prefix)
  VALUES (p_endpoint, acc, 'https://usekeldrin.co/v1/guard/test-hook/' || p_endpoint, p_secret_enc, p_secret_prefix);
  RETURN jsonb_build_object('ok', jsonb_build_object('account', p_account, 'stocks', to_jsonb(p_symbols), 'endpoint', p_endpoint));
END $$;

-- Close an account (founder admin, on the team's request): keys stop working at once, webhook addresses and secrets
-- are wiped at once, alerts stop; guard_cleanup() removes every remaining row of the account 30 days later.
CREATE OR REPLACE FUNCTION guard_admin_account_close(p_account text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE acc bigint;
BEGIN
  UPDATE guard_accounts SET status = 'closed', closed_at = now() WHERE public_id = p_account AND status <> 'closed' RETURNING id INTO acc;
  IF acc IS NULL THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
  UPDATE guard_api_keys SET revoked_at = now() WHERE account_id = acc AND revoked_at IS NULL;
  UPDATE guard_watchlists SET active = false WHERE account_id = acc;
  UPDATE guard_endpoints SET active = false, disabled_reason = 'account closed', url = 'https://deleted.invalid/', secret_enc = 'deleted', deleted_at = coalesce(deleted_at, now())
   WHERE account_id = acc;
  RETURN jsonb_build_object('ok', jsonb_build_object('account', p_account, 'closed', true, 'removed_after_days', 30));
END $$;

-- Retention (privacy section approved by the founder 2026-12-29). Run daily by the Guard job (writer login).
--  * an account's alerts (inbox) and delivery records: deleted after its plan's history window (7 / 90 / 365 days)
--  * daily counts: deleted after 13 months
--  * deleted webhooks: the row is removed 30 days after deletion (address and secret were wiped at deletion)
--  * closed accounts: every row removed 30 days after closing
--  * shared events (facts about a stock, no account data): removed once no account's alert points to them and
--    they are older than the longest window (365 days)
CREATE OR REPLACE FUNCTION guard_cleanup() RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE n_inbox int; n_deliv int; n_usage int; n_ep int; n_acc int; n_ev int; gone bigint[];
BEGIN
  PERFORM set_config('keldrin.guard_cleanup', 'on', true);
  SELECT coalesce(array_agg(id), '{}') INTO gone FROM guard_accounts WHERE status = 'closed' AND closed_at < now() - interval '30 days';
  DELETE FROM guard_deliveries d USING guard_accounts a WHERE a.id = d.account_id
     AND (d.created_at < now() - make_interval(days => (guard_limits(a.plan)->>'history_days')::int) OR a.id = ANY (gone)
          OR d.endpoint_id IN (SELECT id FROM guard_endpoints WHERE deleted_at < now() - interval '30 days'));
  GET DIAGNOSTICS n_deliv = ROW_COUNT;
  DELETE FROM guard_inbox i USING guard_accounts a WHERE a.id = i.account_id
     AND (i.created_at < now() - make_interval(days => (guard_limits(a.plan)->>'history_days')::int) OR a.id = ANY (gone));
  GET DIAGNOSTICS n_inbox = ROW_COUNT;
  DELETE FROM guard_usage WHERE day < (now() AT TIME ZONE 'UTC')::date - interval '13 months' OR account_id = ANY (gone);
  GET DIAGNOSTICS n_usage = ROW_COUNT;
  DELETE FROM guard_endpoints WHERE deleted_at < now() - interval '30 days' OR account_id = ANY (gone);
  GET DIAGNOSTICS n_ep = ROW_COUNT;
  DELETE FROM guard_watchlists WHERE account_id = ANY (gone);
  DELETE FROM guard_api_keys WHERE account_id = ANY (gone);
  DELETE FROM guard_accounts WHERE id = ANY (gone);
  GET DIAGNOSTICS n_acc = ROW_COUNT;
  DELETE FROM guard_state WHERE observed_at < now() - interval '30 days'; -- baselines of stocks nobody watches (no account data)
  DELETE FROM guard_events e WHERE e.detected_at < now() - interval '365 days' AND NOT EXISTS (SELECT 1 FROM guard_inbox i WHERE i.event_id = e.event_id);
  GET DIAGNOSTICS n_ev = ROW_COUNT;
  PERFORM set_config('keldrin.guard_cleanup', 'off', true);
  RETURN jsonb_build_object('inbox', n_inbox, 'deliveries', n_deliv, 'daily_counts', n_usage, 'endpoints', n_ep, 'accounts', n_acc, 'events', n_ev);
END $$;


-- keldrin's own test receiver (G2 plan, founder-approved 2026-12-29). The receiver address is fixed: an endpoint counts
-- only if its URL is exactly one of these, so the API login can read the encrypted secret of a test endpoint and
-- nothing else (the website decrypts it with GUARD_SECRET_KEY to check the signature).
CREATE OR REPLACE FUNCTION guard_test_hook_secret(p_endpoint text) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT e.secret_enc FROM guard_endpoints e JOIN guard_accounts a ON a.id = e.account_id
   WHERE e.public_id = p_endpoint AND e.active AND e.deleted_at IS NULL AND a.status = 'active'
     AND e.url IN ('https://usekeldrin.co/v1/guard/test-hook/' || p_endpoint, 'https://keldrin.vercel.app/v1/guard/test-hook/' || p_endpoint)
$$;

CREATE OR REPLACE FUNCTION guard_test_hook_record(p_endpoint text, p_event_id text, p_type text, p_ok boolean, p_reason text) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
  IF guard_test_hook_secret(p_endpoint) IS NULL THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
  INSERT INTO guard_test_hook (endpoint, event_id, type, signature_ok, reason)
  VALUES (p_endpoint, left(p_event_id, 80), left(p_type, 40), p_ok, left(p_reason, 200));
  DELETE FROM guard_test_hook WHERE received_at < now() - interval '24 hours'
     OR id IN (SELECT id FROM guard_test_hook WHERE endpoint = p_endpoint ORDER BY id DESC OFFSET 20);
  RETURN jsonb_build_object('ok', jsonb_build_object('recorded', true));
END $$;

-- for the 6-hourly status check (through /health): counts only, no account data
CREATE OR REPLACE FUNCTION guard_test_hook_summary() RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
    'received_6h', (SELECT count(*) FROM guard_test_hook WHERE received_at > now() - interval '6 hours'),
    'last_received_at', (SELECT max(received_at) FROM guard_test_hook),
    -- deliveries to keldrin's own test endpoints that are failing or dead (a signature problem shows here as a 401)
    -- only the open "keldrin test" team's own receiver endpoint, last 6 hours (re-review 2026-12-29: a customer endpoint
    -- pointed at the receiver, or one old dead delivery, must not keep the status check red)
    'test_failing', (SELECT count(*) FROM guard_deliveries d JOIN guard_endpoints e ON e.id = d.endpoint_id JOIN guard_accounts a ON a.id = e.account_id
                      WHERE d.status IN ('failed', 'dead') AND d.created_at > now() - interval '6 hours'
                        AND a.name = 'keldrin test' AND a.status = 'active'
                        AND e.url = 'https://usekeldrin.co/v1/guard/test-hook/' || e.public_id))
$$;
