-- keldrin app (app.usekeldrin.co) for Guard teams (founder approved 2027-01-02, plans: guard app build plan).
-- People sign in with Privy (X or Google). The first time, a beta code (045, guard_code_redeem) creates the team and
-- links the login (guard_logins). From then on the app acts for that team with an "app key": an ordinary Guard key row
-- whose plaintext is derived on the server from GUARD_SECRET_KEY and the Privy user id and never leaves the server. So
-- every Guard function keeps finding the account by key fingerprint, exactly as for API keys, and team isolation is the
-- same code path. App keys are marked `app`, hidden from the team's key list and can't be cancelled from the app; the
-- founder's "Cancel key" in /admin still cuts a login off.
-- Teams also make and cancel their own API keys here (at most 5 live ones), for their own code.

ALTER TABLE guard_api_keys ADD COLUMN IF NOT EXISTS app boolean NOT NULL DEFAULT false;

-- The app's sign-in: is this login on a team? If so, make sure its app key exists, and keep the display label fresh.
CREATE OR REPLACE FUNCTION guard_app_session(p_user text, p_key_hash text, p_label text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE l record;
BEGIN
  IF p_user IS NULL OR length(p_user) NOT BETWEEN 3 AND 200 OR p_key_hash IS NULL OR p_key_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN jsonb_build_object('error', 'BAD_PARAM', 'detail', 'sign in first');
  END IF;
  SELECT g.id AS login_id, g.label, a.id AS acc, a.public_id, a.name, a.plan INTO l
    FROM guard_logins g JOIN guard_accounts a ON a.id = g.account_id WHERE g.provider_user = p_user AND a.status = 'active';
  IF l IS NULL THEN RETURN jsonb_build_object('ok', jsonb_build_object('member', false)); END IF;
  IF p_label IS NOT NULL AND length(p_label) BETWEEN 1 AND 120 AND p_label IS DISTINCT FROM l.label THEN
    UPDATE guard_logins SET label = p_label WHERE id = l.login_id;
  END IF;
  INSERT INTO guard_api_keys (account_id, prefix, key_hash, label, app) VALUES (l.acc, 'kg_live_APP', p_key_hash, 'keldrin app sign-in', true)
    ON CONFLICT (key_hash) DO NOTHING; -- a key the founder cancelled stays cancelled
  IF NOT EXISTS (SELECT 1 FROM guard_api_keys WHERE key_hash = p_key_hash AND account_id = l.acc AND app AND revoked_at IS NULL) THEN
    RETURN jsonb_build_object('error', 'LOGIN_OFF', 'detail', 'this sign-in was switched off by keldrin; contact keldrin');
  END IF;
  RETURN jsonb_build_object('ok', jsonb_build_object('member', true, 'account', l.public_id, 'name', l.name, 'plan', l.plan,
    'label', coalesce(p_label, l.label)));
END $$;

-- The team's own API keys (never the app keys)
CREATE OR REPLACE FUNCTION guard_keys_list(p_key_hash text) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE acc bigint := guard_account_of(p_key_hash);
BEGIN
  IF acc IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('ok', (SELECT coalesce(jsonb_agg(jsonb_build_object('prefix', k.prefix, 'label', k.label, 'created_at', k.created_at,
      'last_used_at', k.last_used_at, 'revoked_at', k.revoked_at) ORDER BY k.revoked_at IS NOT NULL, k.id DESC), '[]')
    FROM guard_api_keys k WHERE k.account_id = acc AND NOT k.app));
END $$;

CREATE OR REPLACE FUNCTION guard_key_create(p_key_hash text, p_prefix text, p_hash text, p_label text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE acc bigint := guard_account_of(p_key_hash);
BEGIN
  IF acc IS NULL THEN RETURN NULL; END IF;
  PERFORM 1 FROM guard_accounts WHERE id = acc FOR UPDATE; -- one key at a time per team, so the limit holds
  IF (SELECT count(*) FROM guard_api_keys WHERE account_id = acc AND NOT app AND revoked_at IS NULL) >= 5 THEN
    RETURN jsonb_build_object('error', 'PLAN_LIMIT', 'detail', 'a team can have 5 live API keys; cancel one first');
  END IF;
  IF p_label IS NOT NULL AND length(p_label) > 60 THEN RETURN jsonb_build_object('error', 'BAD_PARAM', 'detail', 'label: at most 60 characters'); END IF;
  INSERT INTO guard_api_keys (account_id, prefix, key_hash, label) VALUES (acc, p_prefix, p_hash, nullif(trim(coalesce(p_label, '')), ''));
  RETURN jsonb_build_object('ok', jsonb_build_object('prefix', p_prefix, 'label', nullif(trim(coalesce(p_label, '')), '')));
END $$;

CREATE OR REPLACE FUNCTION guard_key_revoke(p_key_hash text, p_prefix text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE acc bigint := guard_account_of(p_key_hash); n integer;
BEGIN
  IF acc IS NULL THEN RETURN NULL; END IF;
  UPDATE guard_api_keys SET revoked_at = now() WHERE account_id = acc AND prefix = p_prefix AND NOT app AND revoked_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
  RETURN jsonb_build_object('ok', jsonb_build_object('prefix', p_prefix, 'revoked', true));
END $$;
