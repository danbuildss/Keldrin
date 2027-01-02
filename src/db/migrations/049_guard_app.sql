-- keldrin app (app.usekeldrin.co) for Guard teams (founder approved 2027-01-02, plans: guard app build plan).
-- People sign in with Privy (X or Google). The first time, a beta code (045, guard_code_redeem) creates the team and
-- links the login (guard_logins). From then on the app acts for that team with an "app key": an ordinary Guard key row
-- whose plaintext is derived on the server from GUARD_SECRET_KEY and the Privy user id and never leaves the server. So
-- every Guard function keeps finding the account by key fingerprint, exactly as for API keys, and team isolation is the
-- same code path. App keys are marked `app`, hidden from the team's key list and can't be cancelled from the app; the
-- founder's "Cancel key" in /admin still cuts a login off.
-- Teams also make and cancel their own API keys here (at most 5 live ones), for their own code.

ALTER TABLE guard_api_keys ADD COLUMN IF NOT EXISTS app boolean NOT NULL DEFAULT false;
-- each login has exactly one app key (independent review 2027-01-02: the API login must not be able to add a second,
-- chosen key for a team login)
ALTER TABLE guard_api_keys ADD COLUMN IF NOT EXISTS login_id bigint REFERENCES guard_logins (id) ON DELETE CASCADE;
CREATE UNIQUE INDEX IF NOT EXISTS guard_api_keys_one_app_key ON guard_api_keys (login_id) WHERE app;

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
  IF EXISTS (SELECT 1 FROM guard_api_keys WHERE login_id = l.login_id AND app AND key_hash <> p_key_hash) THEN
    RETURN jsonb_build_object('error', 'LOGIN_OFF', 'detail', 'this sign-in could not be matched; contact keldrin');
  END IF;
  INSERT INTO guard_api_keys (account_id, prefix, key_hash, label, app, login_id)
    VALUES (l.acc, 'kg_live_APP', p_key_hash, 'keldrin app sign-in', true, l.login_id)
    ON CONFLICT DO NOTHING; -- a key the founder cancelled stays cancelled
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

-- Telegram and Discord alerts (founder, 2 Jan 2027: "Add both now"). They are endpoints of another kind, so they use the
-- same queue, retries and 72-hour switch-off as webhooks:
--   discord   url = the channel's Discord webhook URL (https://discord.com/api/webhooks/…), sent as a Discord message
--   telegram  chat_id = the Telegram chat that pressed Start in keldrin's bot; url is the fixed Telegram API address
-- `types` = the alert kinds this endpoint gets (null = all). One Discord and one Telegram per team.
ALTER TABLE guard_endpoints ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'webhook';
ALTER TABLE guard_endpoints ADD COLUMN IF NOT EXISTS types text[];
ALTER TABLE guard_endpoints ADD COLUMN IF NOT EXISTS chat_id text;
ALTER TABLE guard_endpoints ADD COLUMN IF NOT EXISTS label text;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'guard_endpoints_kind_check') THEN
    ALTER TABLE guard_endpoints ADD CONSTRAINT guard_endpoints_kind_check CHECK (kind IN ('webhook', 'discord', 'telegram'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'guard_endpoints_chat_check') THEN
    ALTER TABLE guard_endpoints ADD CONSTRAINT guard_endpoints_chat_check CHECK ((kind = 'telegram' OR chat_id IS NULL) AND (chat_id IS NULL OR chat_id ~ '^-?[0-9]{1,20}$') AND (label IS NULL OR length(label) <= 120));
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS guard_endpoints_one_chat ON guard_endpoints (account_id, kind) WHERE kind <> 'webhook' AND deleted_at IS NULL;

CREATE OR REPLACE FUNCTION guard_endpoint_json(e guard_endpoints) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('id', e.public_id, 'kind', e.kind,
    'url', CASE WHEN e.kind = 'webhook' THEN e.url WHEN e.kind = 'discord' THEN regexp_replace(e.url, '/[^/]+$', '/…') ELSE NULL END,
    'label', e.label, 'types', to_jsonb(e.types), 'secret_prefix', CASE WHEN e.kind = 'webhook' THEN e.secret_prefix END, 'active', e.active,
    'disabled_reason', e.disabled_reason, 'failing_since', e.failing_since, 'created_at', e.created_at)
$$;

-- Telegram connect: a one-time token (10 minutes) the team opens in keldrin's bot (t.me/<bot>?start=<token>)
CREATE TABLE IF NOT EXISTS guard_telegram_links (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  account_id bigint NOT NULL REFERENCES guard_accounts (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '10 minutes',
  used_at timestamptz
);

-- Discord: add or replace the team's Discord webhook (the URL is checked by the API first)
CREATE OR REPLACE FUNCTION guard_channel_discord(p_key_hash text, p_new_id text, p_url text, p_secret_enc text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE acc bigint := guard_account_of(p_key_hash); lim jsonb; e guard_endpoints;
BEGIN
  IF acc IS NULL THEN RETURN NULL; END IF;
  IF p_url !~ '^https://(discord\.com|discordapp\.com)/api/webhooks/[0-9]{5,25}/[A-Za-z0-9_-]{20,100}$' THEN
    RETURN jsonb_build_object('error', 'BAD_URL', 'detail', 'paste a Discord webhook URL (https://discord.com/api/webhooks/…)');
  END IF;
  SELECT guard_limits(plan) INTO lim FROM guard_accounts WHERE id = acc FOR UPDATE;
  IF EXISTS (SELECT 1 FROM guard_endpoints WHERE account_id = acc AND kind = 'discord' AND deleted_at IS NULL) THEN
    UPDATE guard_endpoints SET url = p_url, active = true, disabled_reason = NULL, failing_since = NULL
     WHERE account_id = acc AND kind = 'discord' AND deleted_at IS NULL RETURNING * INTO e;
    RETURN jsonb_build_object('ok', guard_endpoint_json(e));
  END IF;
  IF (SELECT count(*) FROM guard_endpoints WHERE account_id = acc AND deleted_at IS NULL) >= (lim->>'endpoints')::int THEN
    RETURN jsonb_build_object('error', 'PLAN_LIMIT', 'detail', format('at most %s alert destinations on this plan', lim->>'endpoints'));
  END IF;
  INSERT INTO guard_endpoints (public_id, account_id, url, secret_enc, secret_prefix, kind) VALUES (p_new_id, acc, p_url, p_secret_enc, 'discord', 'discord') RETURNING * INTO e;
  RETURN jsonb_build_object('ok', guard_endpoint_json(e));
END $$;

-- which alert kinds an endpoint gets (null or the full list = all)
CREATE OR REPLACE FUNCTION guard_endpoint_types(p_key_hash text, p_id text, p_types text[]) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE acc bigint := guard_account_of(p_key_hash); e guard_endpoints;
BEGIN
  IF acc IS NULL THEN RETURN NULL; END IF;
  UPDATE guard_endpoints SET types = p_types WHERE public_id = p_id AND account_id = acc AND deleted_at IS NULL RETURNING * INTO e;
  RETURN CASE WHEN e IS NULL THEN jsonb_build_object('error', 'NOT_FOUND') ELSE jsonb_build_object('ok', guard_endpoint_json(e)) END;
END $$;

CREATE OR REPLACE FUNCTION guard_telegram_link_create(p_key_hash text, p_token_hash text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE acc bigint := guard_account_of(p_key_hash);
BEGIN
  IF acc IS NULL THEN RETURN NULL; END IF;
  DELETE FROM guard_telegram_links WHERE expires_at < now() - interval '1 day';
  IF (SELECT count(*) FROM guard_telegram_links WHERE account_id = acc AND created_at > now() - interval '1 hour') >= 10 THEN
    RETURN jsonb_build_object('error', 'RATE_LIMITED', 'detail', 'too many connect links; try again within the hour');
  END IF;
  INSERT INTO guard_telegram_links (token_hash, account_id) VALUES (p_token_hash, acc);
  RETURN jsonb_build_object('ok', jsonb_build_object('expires_in_minutes', 10));
END $$;

-- keldrin's bot got "/start <token>" from a chat: link that chat to the token's team (replacing an earlier Telegram chat)
CREATE OR REPLACE FUNCTION guard_telegram_link_use(p_token_hash text, p_chat text, p_label text, p_new_id text, p_secret_enc text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE t record; lim jsonb; e guard_endpoints;
BEGIN
  SELECT l.*, a.name INTO t FROM guard_telegram_links l JOIN guard_accounts a ON a.id = l.account_id
   WHERE l.token_hash = p_token_hash AND l.used_at IS NULL AND l.expires_at > now() AND a.status = 'active' FOR UPDATE OF l;
  IF t IS NULL THEN RETURN jsonb_build_object('error', 'BAD_LINK', 'detail', 'this link has expired or was used; press Connect in the keldrin app again'); END IF;
  IF p_chat IS NULL OR p_chat !~ '^-?[0-9]{1,20}$' THEN RETURN jsonb_build_object('error', 'BAD_PARAM'); END IF;
  SELECT guard_limits(plan) INTO lim FROM guard_accounts WHERE id = t.account_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM guard_endpoints WHERE account_id = t.account_id AND kind = 'telegram' AND deleted_at IS NULL) THEN
    UPDATE guard_endpoints SET chat_id = p_chat, label = nullif(left(coalesce(p_label, ''), 120), ''), active = true, disabled_reason = NULL, failing_since = NULL
     WHERE account_id = t.account_id AND kind = 'telegram' AND deleted_at IS NULL RETURNING * INTO e;
  ELSE
    IF (SELECT count(*) FROM guard_endpoints WHERE account_id = t.account_id AND deleted_at IS NULL) >= (lim->>'endpoints')::int THEN
      RETURN jsonb_build_object('error', 'PLAN_LIMIT', 'detail', 'this team has no free alert destination; remove one in the keldrin app');
    END IF;
    INSERT INTO guard_endpoints (public_id, account_id, url, secret_enc, secret_prefix, kind, chat_id, label)
    VALUES (p_new_id, t.account_id, 'https://api.telegram.org', p_secret_enc, 'telegram', 'telegram', p_chat, nullif(left(coalesce(p_label, ''), 120), '')) RETURNING * INTO e;
  END IF;
  UPDATE guard_telegram_links SET used_at = now() WHERE token_hash = p_token_hash; -- used up only once it worked
  RETURN jsonb_build_object('ok', jsonb_build_object('team', t.name, 'endpoint', e.public_id));
END $$;

-- deleting wipes the address, secret, Telegram chat and label at once (as for webhooks in 044)
CREATE OR REPLACE FUNCTION guard_endpoint_delete(p_key_hash text, p_id text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE acc bigint; n integer;
BEGIN
  acc := guard_account_of(p_key_hash);
  IF acc IS NULL THEN RETURN NULL; END IF;
  UPDATE guard_endpoints SET active = false, disabled_reason = 'deleted by the account', url = 'https://deleted.invalid/', secret_enc = 'deleted',
         chat_id = NULL, label = NULL, deleted_at = now()
   WHERE public_id = p_id AND account_id = acc AND deleted_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN CASE WHEN n = 1 THEN jsonb_build_object('ok', true) ELSE jsonb_build_object('error', 'NOT_FOUND') END;
END $$;

-- The app's own calls don't use up the team's daily API limit (independent review 2027-01-02: a team whose code hit the
-- limit could not claim credit or remove a destination in the app). They are still counted in the usage figures.
CREATE OR REPLACE FUNCTION guard_auth(p_key_hash text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE k record; n integer; lim jsonb;
BEGIN
  SELECT a.id, a.public_id, a.name, a.plan, a.status, key.id AS key_id, key.app INTO k
    FROM guard_api_keys key JOIN guard_accounts a ON a.id = key.account_id
   WHERE key.key_hash = p_key_hash AND key.revoked_at IS NULL;
  IF k IS NULL OR k.status <> 'active' THEN RETURN NULL; END IF;
  lim := guard_limits(k.plan);
  INSERT INTO guard_usage (account_id, day, api_calls) VALUES (k.id, (now() AT TIME ZONE 'UTC')::date, 1)
    ON CONFLICT (account_id, day) DO UPDATE SET api_calls = guard_usage.api_calls + 1 RETURNING api_calls INTO n;
  UPDATE guard_api_keys SET last_used_at = now() WHERE id = k.key_id AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute');
  RETURN jsonb_build_object('account', k.public_id, 'name', k.name, 'plan', k.plan, 'limits', lim,
    'api_calls_today', n, 'limited', NOT k.app AND n > (lim->>'api_calls_per_day')::int);
END $$;

-- closing a team also wipes Telegram chat details at once (independent review 2027-01-02)
CREATE OR REPLACE FUNCTION guard_admin_account_close(p_account text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE acc bigint;
BEGIN
  UPDATE guard_accounts SET status = 'closed', closed_at = now() WHERE public_id = p_account AND status <> 'closed' RETURNING id INTO acc;
  IF acc IS NULL THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
  UPDATE guard_api_keys SET revoked_at = now() WHERE account_id = acc AND revoked_at IS NULL;
  UPDATE guard_watchlists SET active = false WHERE account_id = acc;
  UPDATE guard_endpoints SET active = false, disabled_reason = 'account closed', url = 'https://deleted.invalid/', secret_enc = 'deleted',
         chat_id = NULL, label = NULL, deleted_at = coalesce(deleted_at, now())
   WHERE account_id = acc;
  RETURN jsonb_build_object('ok', jsonb_build_object('account', p_account, 'closed', true, 'removed_after_days', 30));
END $$;

-- CREATE OR REPLACE resets a function's settings. On production (where these roles exist) put back at once the ones
-- this file replaces, so existing API customers are never without them between 049 and supabase/055.
DO $do$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'keldrin_reader') THEN
    ALTER FUNCTION guard_endpoint_delete(text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
    ALTER FUNCTION guard_auth(text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
    ALTER FUNCTION guard_admin_account_close(text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
    ALTER FUNCTION guard_endpoint_json(guard_endpoints) SET search_path = keldrin, pg_temp;
  END IF;
END $do$;
