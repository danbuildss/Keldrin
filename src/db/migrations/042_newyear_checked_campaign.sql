-- Supabase SQL editor: run inside schema keldrin (the editor defaults to public).
SET search_path TO keldrin, public;

-- "check in for 2027" (keldrin x GiftedStock; founder approved the plan 2026-12-28). A wallet enters by running a real
-- keldrin Asset Check on /newyear while the campaign is open. Two GiftedStock campaigns split the boxes:
--   checked_new_v1:    anti-bot rules + a check run during the campaign + never held a tokenized stock (first-timers)
--   checked_holder_v1: anti-bot rules + a check run during the campaign + has held one (existing holders)
-- A wallet can win in only one of them: once it is eligible in one, the other refuses it (campaign_won_elsewhere),
-- because "has held" is read live and a first-timer becomes a holder the moment it receives its box. Rules live in src/api/campaignCheck.ts.
--
-- Stored only while such a campaign is open (the functions decide); outside it nothing is kept, as before.
-- Entrants: the address they typed, what they did and when (no visitor hash on those rows). Visitors without an
-- address: a keyed hash that changes every day and differs from the usage log's, never an IP address. A typed address is not proof of ownership; GiftedStock verifies
-- the owner by signature when they claim, and the anti-bot rules apply either way.

ALTER TABLE stockid_campaigns DROP CONSTRAINT IF EXISTS stockid_campaigns_rule_version_check;
ALTER TABLE stockid_campaigns ADD CONSTRAINT stockid_campaigns_rule_version_check CHECK (rule_version ~ '^(first_stock|checked_new|checked_holder)_v[0-9]+$');
ALTER TABLE stockid_campaign_checks DROP CONSTRAINT IF EXISTS stockid_campaign_checks_result_check;
ALTER TABLE stockid_campaign_checks ADD CONSTRAINT stockid_campaign_checks_result_check CHECK (result IN ('eligible', 'holds_now', 'held_before', 'not_active_before', 'too_few_tx', 'contract', 'closed', 'wrong_chain', 'unknown', 'no_check', 'never_held', 'won_other'));

-- Asset Checks run on /newyear by the server itself (not reported by the page), one row per check
CREATE TABLE IF NOT EXISTS campaign_asset_checks (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  address text NOT NULL CHECK (address ~ '^0x[0-9a-f]{40}$'),
  contract text NOT NULL CHECK (contract ~ '^0x[0-9a-f]{40}$'),
  symbol text NOT NULL CHECK (symbol ~ '^[A-Za-z0-9.]{1,16}$'),
  status text NOT NULL CHECK (status ~ '^[a-z_]{1,40}$'),
  results text[] NOT NULL DEFAULT '{}' -- "check_id:result", e.g. identity:pass, market_session:review
);
CREATE INDEX IF NOT EXISTS campaign_asset_checks_a ON campaign_asset_checks (address, at);

-- Page events: page_view (no address), wallet_pass / wallet_reject (label = reason), check_run (label = symbol),
-- card_made, share_click, claim_click, done_view
CREATE TABLE IF NOT EXISTS campaign_events (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL CHECK (kind IN ('page_view', 'wallet_pass', 'wallet_reject', 'check_run', 'card_made', 'share_click', 'claim_click', 'done_view')),
  address text CHECK (address ~ '^0x[0-9a-f]{40}$'),
  label text NOT NULL DEFAULT '' CHECK (label ~ '^[A-Za-z0-9_.]{0,40}$'),
  client_hash text NOT NULL DEFAULT '' CHECK (client_hash ~ '^[0-9a-f]{0,64}$')
);
CREATE INDEX IF NOT EXISTS campaign_events_at ON campaign_events (at);

CREATE OR REPLACE FUNCTION checked_campaign_open() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM stockid_campaigns WHERE status = 'live' AND rule_version IN ('checked_new_v1', 'checked_holder_v1') AND now() >= starts_at AND now() < ends_at)
$$;

CREATE OR REPLACE FUNCTION campaign_asset_check_record(p_address text, p_contract text, p_symbol text, p_status text, p_results text[]) RETURNS integer
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT checked_campaign_open() THEN RETURN 0; END IF;
  INSERT INTO campaign_asset_checks (address, contract, symbol, status, results) VALUES (p_address, p_contract, p_symbol, p_status, coalesce(p_results, '{}'));
  RETURN 1;
END $$;

CREATE OR REPLACE FUNCTION campaign_event(p_kind text, p_address text, p_label text, p_client text) RETURNS integer
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT checked_campaign_open() THEN RETURN 0; END IF;
  INSERT INTO campaign_events (kind, address, label, client_hash) VALUES (p_kind, nullif(p_address, ''), coalesce(p_label, ''), coalesce(p_client, ''));
  RETURN 1;
END $$;

-- did this address run a check while this campaign was open?
CREATE OR REPLACE FUNCTION campaign_checked(p_campaign text, p_address text) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM campaign_asset_checks k JOIN stockid_campaigns c ON c.code = p_campaign
                  WHERE k.address = p_address AND k.at >= c.starts_at AND k.at < c.ends_at)
$$;

-- has this wallet already been answered eligible in the other checked campaign? (one box per wallet across both)
CREATE OR REPLACE FUNCTION campaign_won_elsewhere(p_campaign text, p_wallet text) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM stockid_campaign_checks k JOIN stockid_campaigns c ON c.code = k.campaign
                  WHERE k.wallet = p_wallet AND k.campaign <> p_campaign AND k.result = 'eligible' AND NOT k.is_test
                    AND c.rule_version IN ('checked_new_v1', 'checked_holder_v1'))
$$;

-- the address's latest check in an open campaign (for its card); null outside a campaign
CREATE OR REPLACE FUNCTION campaign_last_check(p_address text) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN NOT checked_campaign_open() THEN NULL ELSE (
    SELECT jsonb_build_object('symbol', symbol, 'status', status, 'results', to_jsonb(results), 'at', at)
      FROM campaign_asset_checks WHERE address = p_address ORDER BY at DESC LIMIT 1) END
$$;

-- the founder's export (admin key only, enforced by the API): every event, check and claim answer in a time range
CREATE OR REPLACE FUNCTION campaign_export(p_from timestamptz, p_to timestamptz) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
    'from', p_from, 'to', p_to,
    'events', (SELECT coalesce(jsonb_agg(jsonb_build_object('at', at, 'kind', kind, 'address', address, 'label', label, 'visitor', left(client_hash, 12)) ORDER BY at), '[]') FROM campaign_events WHERE at >= p_from AND at < p_to),
    'checks', (SELECT coalesce(jsonb_agg(jsonb_build_object('at', at, 'address', address, 'symbol', symbol, 'status', status, 'results', to_jsonb(results)) ORDER BY at), '[]') FROM campaign_asset_checks WHERE at >= p_from AND at < p_to),
    'claims', (SELECT coalesce(jsonb_agg(jsonb_build_object('at', k.at, 'campaign', k.campaign, 'wallet', k.wallet, 'result', k.result, 'eligible_by', k.evidence->>'eligible_by') ORDER BY k.at), '[]')
                 FROM stockid_campaign_checks k JOIN stockid_campaigns c ON c.code = k.campaign
                WHERE NOT k.is_test AND c.rule_version IN ('checked_new_v1', 'checked_holder_v1') AND k.at >= p_from AND k.at < p_to)
  )
$$;
