-- Phase 1 (strategy v2, audit finding: free tries could be exceeded by parallel calls). The API now reserves a try with
-- trial_consume BEFORE building the answer, and gives it back with trial_refund when the answer is incomplete.
CREATE OR REPLACE FUNCTION trial_refund(p_client text, p_day date) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE v integer;
BEGIN
  UPDATE trial_usage SET n = n - 1 WHERE client_hash = p_client AND day = p_day AND n > 0 RETURNING n INTO v;
  RETURN v;
END $$;
