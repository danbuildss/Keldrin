-- "check in for 2027": the API (reader) writes and asks only through the functions; it can never list the tables.
-- campaign_export is called only by the admin-key route /v1/internal/newyear.
ALTER TABLE keldrin.campaign_asset_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE keldrin.campaign_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON keldrin.campaign_asset_checks, keldrin.campaign_events FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier;
ALTER FUNCTION keldrin.checked_campaign_open() SECURITY DEFINER SET search_path = keldrin, pg_temp;
ALTER FUNCTION keldrin.campaign_asset_check_record(text, text, text, text, text[]) SECURITY DEFINER SET search_path = keldrin, pg_temp;
ALTER FUNCTION keldrin.campaign_event(text, text, text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp;
ALTER FUNCTION keldrin.campaign_checked(text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp;
ALTER FUNCTION keldrin.campaign_won_elsewhere(text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp;
ALTER FUNCTION keldrin.campaign_last_check(text) SECURITY DEFINER SET search_path = keldrin, pg_temp;
ALTER FUNCTION keldrin.campaign_export(timestamptz, timestamptz) SECURITY DEFINER SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.checked_campaign_open(), keldrin.campaign_asset_check_record(text, text, text, text, text[]), keldrin.campaign_event(text, text, text, text),
  keldrin.campaign_checked(text, text), keldrin.campaign_won_elsewhere(text, text), keldrin.campaign_last_check(text), keldrin.campaign_export(timestamptz, timestamptz) FROM PUBLIC, anon, authenticated, keldrin_writer, keldrin_verifier;
GRANT EXECUTE ON FUNCTION keldrin.checked_campaign_open(), keldrin.campaign_asset_check_record(text, text, text, text, text[]), keldrin.campaign_event(text, text, text, text),
  keldrin.campaign_checked(text, text), keldrin.campaign_won_elsewhere(text, text), keldrin.campaign_last_check(text), keldrin.campaign_export(timestamptz, timestamptz) TO keldrin_reader;
