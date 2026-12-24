-- keldrin Investigations, phase 1 (founder-approved 2026-12-24: "Approve phase 1"; plan of 2026-12-23: private queue,
-- no email). Anyone can ask keldrin to look into a tokenized stock or a data issue. A submission NEVER changes a record:
-- it only opens an investigation that keldrin's existing checks answer, and any correction still goes through the normal
-- verification and publication rules.
--   investigations        one row per submission, never changed (append-only). No email, wallet or IP: a salted client
--                         hash only to limit spam. X handle optional, shown only if the person ticks "credit me".
--   investigation_events  the timeline (append-only). The latest status event is the current status. Written by the
--                         submit function ('submitted', 'also_reported') and by the founder through /admin.
-- Private until approved: the text of a submission is shown only after the founder moves it out of 'submitted'; a
-- rejected one shows only its ID, the status and the founder's public reason.
CREATE TABLE IF NOT EXISTS investigations (
  id bigserial PRIMARY KEY,
  public_id text NOT NULL UNIQUE CHECK (public_id ~ '^KI-[0-9]{4,8}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  category text NOT NULL CHECK (category IN ('missing_stock', 'wrong_asset_info', 'nav_dex_gap', 'missing_corporate_action', 'stale_price_feed', 'suspected_fake_token', 'other_data_issue')),
  contract_address text CHECK (contract_address IS NULL OR contract_address ~ '^0x[0-9a-f]{40}$'),
  ticker text CHECK (ticker IS NULL OR ticker ~ '^[A-Za-z0-9.]{1,12}$'),
  description text NOT NULL CHECK (length(description) BETWEEN 20 AND 600),
  link1 text CHECK (link1 IS NULL OR (length(link1) <= 300 AND link1 ~ '^https://[^[:space:]]+$')),
  link2 text CHECK (link2 IS NULL OR (length(link2) <= 300 AND link2 ~ '^https://[^[:space:]]+$')),
  x_handle text CHECK (x_handle IS NULL OR x_handle ~ '^[A-Za-z0-9_]{1,15}$'),
  credit boolean NOT NULL DEFAULT false,
  dedupe_key text NOT NULL CHECK (length(dedupe_key) BETWEEN 3 AND 80),
  text_sha text NOT NULL CHECK (text_sha ~ '^[0-9a-f]{16}$'),
  client_hash text NOT NULL CHECK (client_hash ~ '^[0-9a-f]{32}$'),
  CHECK (contract_address IS NOT NULL OR ticker IS NOT NULL),
  CHECK (credit = false OR x_handle IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS investigations_dedupe ON investigations (dedupe_key, id DESC);
CREATE INDEX IF NOT EXISTS investigations_client ON investigations (client_hash, created_at);
CREATE INDEX IF NOT EXISTS investigations_time ON investigations (created_at);

CREATE TABLE IF NOT EXISTS investigation_events (
  id bigserial PRIMARY KEY,
  investigation_id bigint NOT NULL REFERENCES investigations(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL CHECK (kind IN ('submitted', 'also_reported', 'status', 'priority', 'finding', 'evidence')),
  status text CHECK (status IS NULL OR status IN ('submitted', 'under_review', 'investigating', 'awaiting_evidence', 'resolved', 'unable_to_verify', 'rejected')),
  priority text CHECK (priority IS NULL OR priority IN ('low', 'normal', 'high')),
  public_text text CHECK (public_text IS NULL OR length(public_text) BETWEEN 1 AND 800),
  evidence_url text CHECK (evidence_url IS NULL OR (length(evidence_url) <= 300 AND evidence_url ~ '^https://[^[:space:]]+$')),
  client_hash text CHECK (client_hash IS NULL OR client_hash ~ '^[0-9a-f]{32}$'),
  CHECK ((kind IN ('submitted', 'status')) = (status IS NOT NULL)),
  CHECK ((kind = 'priority') = (priority IS NOT NULL)),
  CHECK (kind <> 'also_reported' OR client_hash IS NOT NULL),
  CHECK (kind NOT IN ('finding', 'evidence') OR public_text IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS investigation_events_inv ON investigation_events (investigation_id, id);
CREATE INDEX IF NOT EXISTS investigation_events_time ON investigation_events (created_at);
DROP TRIGGER IF EXISTS investigations_append_only ON investigations;
CREATE TRIGGER investigations_append_only BEFORE UPDATE OR DELETE ON investigations FOR EACH ROW EXECUTE FUNCTION keldrin_append_only();
DROP TRIGGER IF EXISTS investigation_events_append_only ON investigation_events;
CREATE TRIGGER investigation_events_append_only BEFORE UPDATE OR DELETE ON investigation_events FOR EACH ROW EXECUTE FUNCTION keldrin_append_only();

-- Current status of one investigation: its latest status-bearing event.
CREATE OR REPLACE FUNCTION investigation_status(p_inv bigint) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT status FROM investigation_events WHERE investigation_id = p_inv AND status IS NOT NULL ORDER BY id DESC LIMIT 1
$$;

-- The only public write path. Returns 'ok:KI-0001' (new), 'duplicate:KI-0001' (same asset and category already open:
-- counted as "also reported"), 'repeat:KI-0001' (the same person sent the same text again), 'rate_limited' (3 a day per
-- client) or 'busy' (200 a day for everyone, new and also-reported together, so a flood cannot bury the queue).
CREATE OR REPLACE FUNCTION investigation_submit(p_category text, p_contract text, p_ticker text, p_description text, p_link1 text, p_link2 text,
  p_x text, p_credit boolean, p_dedupe text, p_sha text, p_client text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE v_id bigint; v_pub text;
BEGIN
  -- one submission at a time (as feedback/contact, 015/017), so parallel requests cannot pass the limits or split a duplicate
  PERFORM pg_advisory_xact_lock(hashtext('keldrin_investigations'));
  IF (SELECT count(*) FROM investigations WHERE client_hash = p_client AND created_at > now() - interval '1 day')
     + (SELECT count(*) FROM investigation_events WHERE kind = 'also_reported' AND client_hash = p_client AND created_at > now() - interval '1 day') >= 3 THEN
    RETURN 'rate_limited';
  END IF;
  SELECT public_id INTO v_pub FROM investigations WHERE client_hash = p_client AND text_sha = p_sha AND created_at > now() - interval '7 days' ORDER BY id DESC LIMIT 1;
  IF v_pub IS NOT NULL THEN RETURN 'repeat:' || v_pub; END IF;
  IF (SELECT count(*) FROM investigations WHERE created_at > now() - interval '1 day')
     + (SELECT count(*) FROM investigation_events WHERE kind = 'also_reported' AND created_at > now() - interval '1 day') >= 200 THEN RETURN 'busy'; END IF;
  SELECT i.id, i.public_id INTO v_id, v_pub FROM investigations i
   WHERE i.dedupe_key = p_dedupe AND investigation_status(i.id) NOT IN ('resolved', 'unable_to_verify', 'rejected') ORDER BY i.id DESC LIMIT 1;
  IF v_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM investigation_events WHERE investigation_id = v_id AND kind = 'also_reported' AND client_hash = p_client)
       AND NOT EXISTS (SELECT 1 FROM investigations WHERE id = v_id AND client_hash = p_client) THEN
      INSERT INTO investigation_events (investigation_id, kind, client_hash) VALUES (v_id, 'also_reported', p_client);
    END IF;
    RETURN 'duplicate:' || v_pub;
  END IF;
  v_id := nextval(pg_get_serial_sequence('investigations', 'id'));
  v_pub := 'KI-' || lpad(v_id::text, 4, '0');
  INSERT INTO investigations (id, public_id, category, contract_address, ticker, description, link1, link2, x_handle, credit, dedupe_key, text_sha, client_hash)
  VALUES (v_id, v_pub, p_category, NULLIF(p_contract, ''), NULLIF(p_ticker, ''), p_description, NULLIF(p_link1, ''), NULLIF(p_link2, ''), NULLIF(p_x, ''), p_credit, p_dedupe, p_sha, p_client);
  INSERT INTO investigation_events (investigation_id, kind, status) VALUES (v_id, 'submitted', 'submitted');
  RETURN 'ok:' || v_pub;
END $$;

-- The founder's moderation through /admin (the API checks the admin key before the call). Returns 'ok', 'not_found'
-- or 'rate_limited' (500 a day, so a leaked key cannot fill the table).
CREATE OR REPLACE FUNCTION investigation_moderate(p_public_id text, p_kind text, p_status text, p_priority text, p_text text, p_url text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE v_id bigint;
BEGIN
  IF (SELECT count(*) FROM investigation_events WHERE kind IN ('status', 'priority', 'finding', 'evidence') AND created_at > now() - interval '1 day') >= 500 THEN RETURN 'rate_limited'; END IF;
  SELECT id INTO v_id FROM investigations WHERE public_id = p_public_id;
  IF v_id IS NULL THEN RETURN 'not_found'; END IF;
  INSERT INTO investigation_events (investigation_id, kind, status, priority, public_text, evidence_url)
  VALUES (v_id, p_kind, NULLIF(p_status, ''), NULLIF(p_priority, ''), NULLIF(p_text, ''), NULLIF(p_url, ''));
  RETURN 'ok';
END $$;
