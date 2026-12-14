-- Stock ID reveals for partner campaigns (founder chose "either one" for the first GiftedStock campaign, 2026-12-14).
-- Rule first_stock_v2: a wallet may enter if it never held a tokenized stock OR its Stock ID was revealed on
-- usekeldrin.co/stockid while the campaign was open (the anti-bot rules apply either way; src/api/campaignCheck.ts).
-- A reveal is stored only while a live first_stock_v2 campaign is open: the address, first and latest time, per campaign.
-- Anyone can reveal any address (as on the page itself), so a reveal is a marketing step, not proof the owner took part;
-- the partner verifies the wallet owner by signature and the anti-bot rules still apply.
-- Outside a campaign nothing is stored, as before. No IP address or anything else about the visitor is stored.
CREATE TABLE IF NOT EXISTS stockid_campaign_reveals (
  campaign text NOT NULL CHECK (campaign ~ '^[A-Za-z0-9_-]{1,64}$'),
  address text NOT NULL CHECK (address ~ '^0x[0-9a-f]{40}$'),
  first_at timestamptz NOT NULL DEFAULT now(),
  last_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (campaign, address)
);

CREATE OR REPLACE FUNCTION stockid_campaign_reveal(p_address text) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  IF p_address !~ '^0x[0-9a-f]{40}$' THEN RETURN 0; END IF;
  INSERT INTO stockid_campaign_reveals (campaign, address)
  SELECT code, p_address FROM stockid_campaigns
   WHERE status = 'live' AND rule_version = 'first_stock_v2' AND now() >= starts_at AND now() < ends_at
  ON CONFLICT (campaign, address) DO UPDATE SET last_at = now(); -- a re-dated campaign still counts a later reveal
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION stockid_campaign_revealed(p_campaign text, p_address text) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM stockid_campaign_reveals r JOIN stockid_campaigns c ON c.code = r.campaign
                  WHERE r.campaign = p_campaign AND r.address = p_address AND ((r.first_at >= c.starts_at AND r.first_at < c.ends_at) OR (r.last_at >= c.starts_at AND r.last_at < c.ends_at)))
$$;
