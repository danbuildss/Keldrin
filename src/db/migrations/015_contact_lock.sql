-- Review fix (2026-11-28): serialize one client's contact submissions so concurrent posts cannot exceed the daily limit.
CREATE OR REPLACE FUNCTION contact_submit(p_kind text, p_name text, p_email text, p_company text, p_link text, p_message text, p_client text) RETURNS text
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('contact:' || p_client));
  IF (SELECT count(*) FROM contact_requests WHERE client_hash = p_client AND created_at > now() - interval '1 day') >= 5 THEN
    RETURN 'rate_limited';
  END IF;
  INSERT INTO contact_requests (kind, name, email, company, link, message, client_hash)
  VALUES (p_kind, p_name, p_email, nullif(p_company, ''), nullif(p_link, ''), p_message, p_client);
  RETURN 'ok';
END $$;
