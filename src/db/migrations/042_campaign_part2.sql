-- Stock ID campaign Part 2 (founder chose "mostly first-timers", 2026-12-25): two partner campaigns side by side.
--   first_stock_v3: a never-held wallet that ALSO revealed its Stock ID during the campaign (rules 1-5 of v1 + reveal);
--   exclusive_with: a wallet that already passed in the named sibling campaign is refused here (one box per wallet).
ALTER TABLE stockid_campaigns ADD COLUMN IF NOT EXISTS exclusive_with text CHECK (exclusive_with IS NULL OR exclusive_with ~ '^[A-Za-z0-9_-]{1,64}$');

ALTER TABLE stockid_campaign_checks DROP CONSTRAINT IF EXISTS stockid_campaign_checks_result_check;
ALTER TABLE stockid_campaign_checks ADD CONSTRAINT stockid_campaign_checks_result_check CHECK (result IN ('eligible', 'holds_now', 'held_before', 'not_active_before', 'too_few_tx', 'contract', 'closed', 'wrong_chain', 'unknown', 'needs_reveal', 'claimed_elsewhere'));

-- reveals now count for every live campaign whose rule uses them (v2 and v3)
CREATE OR REPLACE FUNCTION stockid_campaign_reveal(p_address text) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  IF p_address !~ '^0x[0-9a-f]{40}$' THEN RETURN 0; END IF;
  INSERT INTO stockid_campaign_reveals (campaign, address)
  SELECT code, p_address FROM stockid_campaigns
   WHERE status = 'live' AND rule_version IN ('first_stock_v2', 'first_stock_v3') AND now() >= starts_at AND now() < ends_at
  ON CONFLICT (campaign, address) DO UPDATE SET last_at = now();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- one box per wallet: did this wallet already pass (a real check, not a test) in the given campaign? yes/no only
CREATE OR REPLACE FUNCTION stockid_campaign_passed(p_campaign text, p_wallet text) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM stockid_campaign_checks WHERE campaign = p_campaign AND wallet = p_wallet AND result = 'eligible' AND NOT is_test)
$$;
