-- Phase 1 (strategy v2, audit finding L1): serialize one client's feedback submissions so concurrent posts cannot exceed
-- the daily limit (same fix contact_submit received in 015).
CREATE OR REPLACE FUNCTION feedback_submit(p_email text, p_x text, p_message text, p_client text) RETURNS text
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('feedback:' || p_client));
  IF (SELECT count(*) FROM feedback WHERE client_hash = p_client AND created_at > now() - interval '1 day') >= 5 THEN
    RETURN 'rate_limited';
  END IF;
  INSERT INTO feedback (email, x_handle, message, client_hash) VALUES (p_email, nullif(p_x, ''), nullif(p_message, ''), p_client);
  RETURN 'ok';
END $$;
