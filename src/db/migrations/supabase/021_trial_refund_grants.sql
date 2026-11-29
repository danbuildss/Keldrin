-- Only the reader login (the public API) may give back a reserved free try, through the function; no table grants.
ALTER FUNCTION keldrin.trial_refund(text, date) SECURITY DEFINER SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.trial_refund(text, date) FROM PUBLIC, anon, authenticated, keldrin_writer, keldrin_verifier;
GRANT EXECUTE ON FUNCTION keldrin.trial_refund(text, date) TO keldrin_reader;
