-- Stock ID campaign Part 2 on Supabase (042): the same statements in the keldrin schema. Grants carry over: the reader
-- already reads both tables, and CREATE OR REPLACE keeps the reveal function's EXECUTE grant and settings.
ALTER TABLE keldrin.stockid_campaigns ADD COLUMN IF NOT EXISTS exclusive_with text CHECK (exclusive_with IS NULL OR exclusive_with ~ '^[A-Za-z0-9_-]{1,64}$');
ALTER TABLE keldrin.stockid_campaign_checks DROP CONSTRAINT IF EXISTS stockid_campaign_checks_result_check;
ALTER TABLE keldrin.stockid_campaign_checks ADD CONSTRAINT stockid_campaign_checks_result_check CHECK (result IN ('eligible', 'holds_now', 'held_before', 'not_active_before', 'too_few_tx', 'contract', 'closed', 'wrong_chain', 'unknown', 'needs_reveal', 'claimed_elsewhere'));
CREATE OR REPLACE FUNCTION keldrin.stockid_campaign_reveal(p_address text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = keldrin, pg_temp AS $$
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
-- one box per wallet: yes/no only, so the API never reads the checks table itself
CREATE OR REPLACE FUNCTION keldrin.stockid_campaign_passed(p_campaign text, p_wallet text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = keldrin, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM stockid_campaign_checks WHERE campaign = p_campaign AND wallet = p_wallet AND result = 'eligible' AND NOT is_test)
$$;
REVOKE ALL ON FUNCTION keldrin.stockid_campaign_passed(text, text) FROM PUBLIC, anon, authenticated, keldrin_writer, keldrin_verifier;
GRANT EXECUTE ON FUNCTION keldrin.stockid_campaign_passed(text, text) TO keldrin_reader;
