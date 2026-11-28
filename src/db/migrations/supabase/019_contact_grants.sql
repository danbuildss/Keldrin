-- Contact requests: the API's read-only login may call contact_submit (insert one row, rate limited) and nothing else
-- on this table. No role but the owner can read contact requests.
REVOKE ALL ON keldrin.contact_requests FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier;
REVOKE ALL ON SEQUENCE keldrin.contact_requests_id_seq FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier;
ALTER TABLE keldrin.contact_requests ENABLE ROW LEVEL SECURITY;
ALTER FUNCTION keldrin.contact_submit(text, text, text, text, text, text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.contact_submit(text, text, text, text, text, text, text) FROM PUBLIC, anon, authenticated, keldrin_writer, keldrin_verifier;
GRANT EXECUTE ON FUNCTION keldrin.contact_submit(text, text, text, text, text, text, text) TO keldrin_reader;
