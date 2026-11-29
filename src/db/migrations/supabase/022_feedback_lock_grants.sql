-- CREATE OR REPLACE resets the function's attributes: re-apply SECURITY DEFINER, its search_path and the grants.
ALTER FUNCTION keldrin.feedback_submit(text, text, text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.feedback_submit(text, text, text, text) FROM PUBLIC, anon, authenticated, keldrin_writer, keldrin_verifier;
GRANT EXECUTE ON FUNCTION keldrin.feedback_submit(text, text, text, text) TO keldrin_reader;
