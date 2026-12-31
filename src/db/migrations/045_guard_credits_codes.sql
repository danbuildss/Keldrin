-- keldrin Guard: beta codes, sign-in links and credits (founder approvals: app plan decisions A–C, 2026-12-29;
-- Guard launch and credits plan "Approve all", 2026-12-31). Private beta only: nothing here is public.
--
-- Beta codes: one per team, single use, valid 14 days, made by the founder from the admin route. Only the code's
--   fingerprint (HMAC with the server-side pepper, like API keys) and a short prefix are stored; the code is shown
--   once. Using one creates the team's Guard account (pilot plan) and links the signed-in login. Wrong codes are
--   rate-limited per login (5 a hour).
-- Logins: the sign-in provider's user id and the handle or email it returns, linked to one account. Removed with the
--   account (30 days after close, through guard_cleanup's account delete: ON DELETE CASCADE).
-- Credits: a prepaid balance in US dollars, stored in micro-dollars (1 USD = 1,000,000). Two append-only tables:
--   lots (money in: a founder gift, or a paid USDC top-up) and spends (money out, each from one lot). Gifted credits
--   expire after 30 days, are spent first and can never be cashed out. Paid credits do not expire (for now), are not
--   refundable and not transferable. Nobody can change or delete a lot or a spend; they are money records, so they
--   are kept when an account is removed (they hold no name, only the account's number).

CREATE TABLE IF NOT EXISTS guard_beta_codes (
  id bigserial PRIMARY KEY,
  prefix text NOT NULL UNIQUE CHECK (prefix ~ '^KELD-[0-9A-Z]{4}$'),
  code_hash text NOT NULL UNIQUE CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  team_name text NOT NULL CHECK (length(team_name) BETWEEN 1 AND 80),
  plan text NOT NULL DEFAULT 'pilot' CHECK (plan IN ('developer', 'pilot', 'team', 'business')),
  gift_micros bigint NOT NULL DEFAULT 0 CHECK (gift_micros BETWEEN 0 AND 1000000000),
  note text CHECK (note IS NULL OR length(note) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '14 days',
  used_at timestamptz,
  account_id bigint REFERENCES guard_accounts (id) ON DELETE SET NULL,
  revoked_at timestamptz
);

CREATE TABLE IF NOT EXISTS guard_logins (
  id bigserial PRIMARY KEY,
  account_id bigint NOT NULL REFERENCES guard_accounts (id) ON DELETE CASCADE,
  provider_user text NOT NULL UNIQUE CHECK (length(provider_user) BETWEEN 3 AND 200),
  label text CHECK (label IS NULL OR length(label) <= 120),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS guard_logins_account ON guard_logins (account_id);

CREATE TABLE IF NOT EXISTS guard_code_attempts (
  who text PRIMARY KEY CHECK (who ~ '^[0-9a-f]{64}$'),
  window_start timestamptz NOT NULL,
  failures integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS guard_credit_lots (
  id bigserial PRIMARY KEY,
  public_id text NOT NULL UNIQUE CHECK (public_id ~ '^gcl_[0-9a-z]{12,32}$'),
  account_id bigint NOT NULL,                       -- no foreign key on purpose: money records outlive the account
  kind text NOT NULL CHECK (kind IN ('gift', 'paid')),
  amount_micros bigint NOT NULL CHECK (amount_micros > 0 AND amount_micros <= 100000000000),
  expires_at timestamptz,
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 200),
  receipt text UNIQUE CHECK (receipt IS NULL OR length(receipt) <= 200), -- payment proof for a paid lot (one use)
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'gift' AND expires_at IS NOT NULL AND receipt IS NULL) OR (kind = 'paid' AND expires_at IS NULL AND receipt IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS guard_credit_lots_account ON guard_credit_lots (account_id);

CREATE TABLE IF NOT EXISTS guard_credit_spends (
  id bigserial PRIMARY KEY,
  lot_id bigint NOT NULL REFERENCES guard_credit_lots (id),
  account_id bigint NOT NULL,
  amount_micros bigint NOT NULL CHECK (amount_micros > 0),
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 200),
  ref text NOT NULL CHECK (length(ref) BETWEEN 1 AND 200), -- e.g. "guard_monthly:2027-01"; one charge per ref and account
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS guard_credit_spends_lot ON guard_credit_spends (lot_id);
CREATE INDEX IF NOT EXISTS guard_credit_spends_account ON guard_credit_spends (account_id);

-- money records are append-only: no update, no delete, by anyone
CREATE OR REPLACE FUNCTION guard_credits_protect() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'guard credit records are append-only'; END $$;
DROP TRIGGER IF EXISTS guard_credit_lots_append_only ON guard_credit_lots;
CREATE TRIGGER guard_credit_lots_append_only BEFORE UPDATE OR DELETE ON guard_credit_lots FOR EACH ROW EXECUTE FUNCTION guard_credits_protect();
DROP TRIGGER IF EXISTS guard_credit_spends_append_only ON guard_credit_spends;
CREATE TRIGGER guard_credit_spends_append_only BEFORE UPDATE OR DELETE ON guard_credit_spends FOR EACH ROW EXECUTE FUNCTION guard_credits_protect();
-- TRUNCATE skips row triggers: refuse it too (independent review 2026-12-31)
DROP TRIGGER IF EXISTS guard_credit_lots_no_truncate ON guard_credit_lots;
CREATE TRIGGER guard_credit_lots_no_truncate BEFORE TRUNCATE ON guard_credit_lots FOR EACH STATEMENT EXECUTE FUNCTION guard_credits_protect();
DROP TRIGGER IF EXISTS guard_credit_spends_no_truncate ON guard_credit_spends;
CREATE TRIGGER guard_credit_spends_no_truncate BEFORE TRUNCATE ON guard_credit_spends FOR EACH STATEMENT EXECUTE FUNCTION guard_credits_protect();
-- every spend comes from a lot of the same account and never takes a lot below zero or from an expired gift, whoever
-- writes it (the charge function also checks; this holds for any later writer)
CREATE OR REPLACE FUNCTION guard_credit_spend_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE l record; used bigint;
BEGIN
  SELECT * INTO l FROM guard_credit_lots WHERE id = NEW.lot_id;
  IF l IS NULL OR l.account_id <> NEW.account_id THEN RAISE EXCEPTION 'guard credit spend: lot belongs to another account'; END IF;
  IF l.expires_at IS NOT NULL AND l.expires_at <= now() THEN RAISE EXCEPTION 'guard credit spend: gift has expired'; END IF;
  SELECT coalesce(sum(amount_micros), 0) INTO used FROM guard_credit_spends WHERE lot_id = NEW.lot_id;
  IF used + NEW.amount_micros > l.amount_micros THEN RAISE EXCEPTION 'guard credit spend: more than is left on the lot'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_credit_spends_check ON guard_credit_spends;
CREATE TRIGGER guard_credit_spends_check BEFORE INSERT ON guard_credit_spends FOR EACH ROW EXECUTE FUNCTION guard_credit_spend_check();

-- internal: micro-dollars as a dollar string with 2 decimals (6 when it is not a whole cent)
CREATE OR REPLACE FUNCTION guard_usd(p bigint) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p % 10000 = 0 THEN to_char(p / 1000000.0, 'FM999999990.00') ELSE to_char(p / 1000000.0, 'FM999999990.000000') END
$$;

-- internal: what is left on each lot of an account right now (expired gifts count as 0 available)
CREATE OR REPLACE FUNCTION guard_credit_left(p_account bigint) RETURNS TABLE (lot_id bigint, public_id text, kind text, left_micros bigint, expires_at timestamptz, created_at timestamptz, expired boolean)
LANGUAGE sql STABLE AS $$
  SELECT l.id, l.public_id, l.kind, l.amount_micros - coalesce((SELECT sum(s.amount_micros) FROM guard_credit_spends s WHERE s.lot_id = l.id), 0)::bigint,
         l.expires_at, l.created_at, (l.expires_at IS NOT NULL AND l.expires_at <= now())
    FROM guard_credit_lots l WHERE l.account_id = p_account
$$;

-- internal: the balance and the last 50 credit lines of an account
-- p_internal: the founder's view shows gift reasons; teams see "credits from keldrin" (independent review 2026-12-31)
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
    'lines', (SELECT coalesce(jsonb_agg(jsonb_build_object('at', at, 'kind', kind, 'usd', guard_usd(micros), 'reason', reason, 'expires_at', expires_at, 'lot', lot) ORDER BY at DESC, kind), '[]')
                FROM (SELECT * FROM lines ORDER BY at DESC LIMIT 50) z),
    'rules', 'gift credits are spent first and expire after 30 days; paid credits do not expire, are not refundable and cannot be moved to another account')
$$;

-- internal: take p_amount from an account, gifts first (soonest expiry first), then paid (oldest first). All or
-- nothing: INSUFFICIENT_CREDITS leaves the balance untouched. One charge per (account, ref).
CREATE OR REPLACE FUNCTION guard_credit_charge(p_account bigint, p_amount bigint, p_reason text, p_ref text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r record; need bigint := p_amount; take bigint; have bigint;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN RETURN jsonb_build_object('error', 'BAD_PARAM', 'detail', 'amount must be above 0'); END IF;
  IF p_ref IS NULL OR length(p_ref) NOT BETWEEN 1 AND 200 THEN RETURN jsonb_build_object('error', 'BAD_PARAM', 'detail', 'a charge needs a ref'); END IF;
  PERFORM 1 FROM guard_accounts WHERE id = p_account AND status = 'active' FOR UPDATE; -- one charge at a time per account; open accounts only
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
  IF EXISTS (SELECT 1 FROM guard_credit_spends WHERE account_id = p_account AND ref = p_ref) THEN
    RETURN jsonb_build_object('error', 'ALREADY_CHARGED', 'detail', p_ref);
  END IF;
  SELECT coalesce(sum(left_micros), 0) INTO have FROM guard_credit_left(p_account) WHERE NOT expired;
  IF have < p_amount THEN
    RETURN jsonb_build_object('error', 'INSUFFICIENT_CREDITS', 'detail', 'balance ' || guard_usd(have) || ' USD, needed ' || guard_usd(p_amount) || ' USD');
  END IF;
  FOR r IN SELECT * FROM guard_credit_left(p_account) WHERE NOT expired AND left_micros > 0
           ORDER BY (kind = 'paid'), expires_at NULLS LAST, created_at, lot_id LOOP
    EXIT WHEN need = 0;
    take := least(need, r.left_micros);
    INSERT INTO guard_credit_spends (lot_id, account_id, amount_micros, reason, ref) VALUES (r.lot_id, p_account, take, p_reason, p_ref);
    need := need - take;
  END LOOP;
  RETURN jsonb_build_object('ok', jsonb_build_object('charged_usd', guard_usd(p_amount), 'credits', guard_credits_json(p_account)));
END $$;

-- customer (API key): the account's balance and recent credit lines
CREATE OR REPLACE FUNCTION guard_credits_get(p_key_hash text) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN guard_account_of(p_key_hash) IS NULL THEN NULL ELSE guard_credits_json(guard_account_of(p_key_hash)) END
$$;

-- The app (after the server has checked the sign-in with the provider): use a beta code. p_who is the HMAC of the
-- provider user id (for the wrong-code limit); p_user and p_label are stored on the login link.
CREATE OR REPLACE FUNCTION guard_code_redeem(p_code_hash text, p_who text, p_user text, p_label text, p_new_account text, p_new_lot text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE c record; a record; acc bigint; f integer;
BEGIN
  IF p_who IS NULL OR p_who !~ '^[0-9a-f]{64}$' OR p_user IS NULL OR length(p_user) NOT BETWEEN 3 AND 200 THEN
    RETURN jsonb_build_object('error', 'BAD_PARAM', 'detail', 'sign in first');
  END IF;
  IF EXISTS (SELECT 1 FROM guard_logins WHERE provider_user = p_user) THEN
    RETURN jsonb_build_object('error', 'ALREADY_MEMBER', 'detail', 'this login already belongs to a Guard team');
  END IF;
  DELETE FROM guard_code_attempts WHERE window_start < now() - interval '1 day'; -- old counters are not kept
  INSERT INTO guard_code_attempts (who, window_start) VALUES (p_who, now()) ON CONFLICT (who) DO NOTHING; -- the lock below always has a row
  SELECT * INTO a FROM guard_code_attempts WHERE who = p_who FOR UPDATE;
  IF a.window_start > now() - interval '1 hour' AND a.failures >= 5 THEN
    RETURN jsonb_build_object('error', 'RATE_LIMITED', 'detail', 'too many wrong codes; try again within the hour');
  END IF;
  SELECT * INTO c FROM guard_beta_codes WHERE code_hash = p_code_hash FOR UPDATE;
  IF c IS NULL OR c.used_at IS NOT NULL OR c.revoked_at IS NOT NULL OR c.expires_at <= now() THEN
    INSERT INTO guard_code_attempts (who, window_start, failures) VALUES (p_who, now(), 1)
      ON CONFLICT (who) DO UPDATE SET
        failures = CASE WHEN guard_code_attempts.window_start > now() - interval '1 hour' THEN guard_code_attempts.failures + 1 ELSE 1 END,
        window_start = CASE WHEN guard_code_attempts.window_start > now() - interval '1 hour' THEN guard_code_attempts.window_start ELSE now() END
      RETURNING failures INTO f;
    -- one answer for unknown, used, expired and revoked codes, so the answer says nothing about which codes exist
    RETURN jsonb_build_object('error', 'BAD_CODE', 'detail', 'this code is not valid; ask keldrin for a new one', 'tries_left', greatest(0, 5 - f));
  END IF;
  BEGIN
    INSERT INTO guard_accounts (public_id, name, plan) VALUES (p_new_account, c.team_name, c.plan) RETURNING id INTO acc;
    INSERT INTO guard_logins (account_id, provider_user, label) VALUES (acc, p_user, nullif(left(coalesce(p_label, ''), 120), ''));
  EXCEPTION WHEN unique_violation THEN
    -- the same login used two codes at the same moment: this block (the new account) is undone; the code stays unused
    RETURN jsonb_build_object('error', 'ALREADY_MEMBER', 'detail', 'this login already belongs to a Guard team');
  END;
  UPDATE guard_beta_codes SET used_at = now(), account_id = acc WHERE id = c.id;
  IF c.gift_micros > 0 THEN
    INSERT INTO guard_credit_lots (public_id, account_id, kind, amount_micros, expires_at, reason)
    VALUES (p_new_lot, acc, 'gift', c.gift_micros, now() + interval '30 days', 'beta code ' || c.prefix || ' (' || c.team_name || ')');
  END IF;
  DELETE FROM guard_code_attempts WHERE who = p_who;
  RETURN jsonb_build_object('ok', jsonb_build_object('account', p_new_account, 'name', c.team_name, 'plan', c.plan, 'credits', guard_credits_json(acc)));
END $$;

-- The app: which team a signed-in login belongs to (null when none)
CREATE OR REPLACE FUNCTION guard_login_account(p_user text) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('account', a.public_id, 'name', a.name, 'plan', a.plan, 'status', a.status)
    FROM guard_logins l JOIN guard_accounts a ON a.id = l.account_id WHERE l.provider_user = p_user AND a.status = 'active'
$$;

-- Founder admin: beta codes
CREATE OR REPLACE FUNCTION guard_admin_code_create(p_prefix text, p_hash text, p_team text, p_plan text, p_gift_micros bigint, p_note text) RETURNS jsonb LANGUAGE sql AS $$
  INSERT INTO guard_beta_codes (prefix, code_hash, team_name, plan, gift_micros, note) VALUES (p_prefix, p_hash, p_team, p_plan, p_gift_micros, p_note)
  RETURNING jsonb_build_object('ok', jsonb_build_object('prefix', prefix, 'team', team_name, 'plan', plan, 'gift_usd', guard_usd(gift_micros), 'expires_at', expires_at))
$$;
CREATE OR REPLACE FUNCTION guard_admin_code_revoke(p_prefix text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  UPDATE guard_beta_codes SET revoked_at = now() WHERE prefix = p_prefix AND used_at IS NULL AND revoked_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
  RETURN jsonb_build_object('ok', jsonb_build_object('prefix', p_prefix, 'revoked', true));
END $$;
CREATE OR REPLACE FUNCTION guard_admin_codes() RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('prefix', c.prefix, 'team', c.team_name, 'plan', c.plan, 'gift_usd', guard_usd(c.gift_micros), 'note', c.note,
    'created_at', c.created_at, 'expires_at', c.expires_at, 'used_at', c.used_at, 'account', a.public_id,
    'status', CASE WHEN c.used_at IS NOT NULL THEN 'used' WHEN c.revoked_at IS NOT NULL THEN 'revoked' WHEN c.expires_at <= now() THEN 'expired' ELSE 'open' END)
    ORDER BY c.id DESC), '[]')
  FROM guard_beta_codes c LEFT JOIN guard_accounts a ON a.id = c.account_id
$$;

-- Founder admin: gift credits to a team (30 days), and see a team's credits
CREATE OR REPLACE FUNCTION guard_admin_credit_gift(p_account text, p_lot text, p_micros bigint, p_reason text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE acc bigint;
BEGIN
  SELECT id INTO acc FROM guard_accounts WHERE public_id = p_account AND status = 'active';
  IF acc IS NULL THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
  INSERT INTO guard_credit_lots (public_id, account_id, kind, amount_micros, expires_at, reason) VALUES (p_lot, acc, 'gift', p_micros, now() + interval '30 days', p_reason);
  RETURN jsonb_build_object('ok', jsonb_build_object('account', p_account, 'gift_usd', guard_usd(p_micros), 'credits', guard_credits_json(acc, true)));
END $$;
CREATE OR REPLACE FUNCTION guard_admin_credits(p_account text) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN a.id IS NULL THEN jsonb_build_object('error', 'NOT_FOUND')
    ELSE jsonb_build_object('ok', jsonb_build_object('account', a.public_id, 'name', a.name) || guard_credits_json(a.id, true)) END
  FROM (SELECT 1) x LEFT JOIN guard_accounts a ON a.public_id = p_account
$$;
