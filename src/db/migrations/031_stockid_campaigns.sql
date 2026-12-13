-- Stock ID campaign checks (founder approved the build, 2026-12-13; nothing goes live without review).
-- A partner campaign (e.g. on a gifting platform) asks keldrin one question per wallet through its API task: may this
-- wallet enter a "first stock" campaign? keldrin answers from public chain data and keeps its own record of every
-- answer, so results can later be counted from onchain evidence. keldrin moves no money and holds no tokens.
--
-- stockid_campaigns: one row per partner campaign, written by the founder/operator (not by the API).
--   rule_version   which rule set answered (documented in src/api/campaignCheck.ts)
--   active_block   the wallet must have sent a transaction (or deployed its smart wallet) at or before this block
--   min_tx         the wallet must have at least this many transactions now
CREATE TABLE IF NOT EXISTS stockid_campaigns (
  code text PRIMARY KEY CHECK (code ~ '^[A-Za-z0-9_-]{1,64}$'),
  provider text NOT NULL CHECK (provider IN ('giftedstock')),
  partner_slug text NOT NULL CHECK (partner_slug ~ '^[a-z0-9_-]{1,64}$'),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 80),
  chain_id integer NOT NULL DEFAULT 8453 CHECK (chain_id = 8453),
  rule_version text NOT NULL CHECK (rule_version ~ '^first_stock_v[0-9]+$'),
  active_block bigint NOT NULL CHECK (active_block > 0),
  active_label text NOT NULL CHECK (length(active_label) BETWEEN 1 AND 20),
  min_tx integer NOT NULL CHECK (min_tx BETWEEN 0 AND 1000),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
  status text NOT NULL CHECK (status IN ('draft', 'live', 'paused', 'ended')),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Every answer keldrin gave, with its evidence (block numbers, counts). The wallet is stored because counting verified
-- first-stock wallets later needs it; no IP address and nothing else about the participant is stored. Test calls
-- (the partner's test button) are kept apart with is_test and never counted.
CREATE TABLE IF NOT EXISTS stockid_campaign_checks (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  campaign text NOT NULL CHECK (campaign ~ '^[A-Za-z0-9_-]{1,64}$'),
  request_id text NOT NULL CHECK (request_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  wallet text NOT NULL CHECK (wallet ~ '^0x[0-9a-f]{40}$'),
  result text NOT NULL CHECK (result IN ('eligible', 'holds_now', 'held_before', 'not_active_before', 'too_few_tx', 'contract', 'closed', 'wrong_chain', 'unknown')),
  is_test boolean NOT NULL,
  evidence jsonb NOT NULL,
  UNIQUE (request_id)
);
CREATE INDEX IF NOT EXISTS stockid_campaign_checks_c ON stockid_campaign_checks (campaign, at);

CREATE OR REPLACE FUNCTION stockid_campaign_log(p_campaign text, p_request text, p_wallet text, p_result text, p_test boolean, p_evidence jsonb) RETURNS integer
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO stockid_campaign_checks (campaign, request_id, wallet, result, is_test, evidence)
  VALUES (p_campaign, p_request, p_wallet, p_result, p_test, p_evidence)
  ON CONFLICT (request_id) DO UPDATE SET at = now(), result = EXCLUDED.result, evidence = EXCLUDED.evidence; -- a retried request keeps its latest answer
  RETURN 1;
END $$;
