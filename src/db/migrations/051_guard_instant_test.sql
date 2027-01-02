-- keldrin Guard: instant test alerts (founder 2027-01-02: a Telegram test took 6-7 minutes). "Test alert" still queues
-- the test as before; the API server then claims it and sends it at once with the same sender as real alerts. If the
-- send fails, the row goes back to the queue and the Guard job retries it on its usual schedule.

-- claim this account's just-queued test delivery for an immediate send. Only a test (gte_) row that is still pending,
-- never tried, and not already claimed by the Guard job (whose claim moves next_attempt_at ahead) can be claimed.
CREATE OR REPLACE FUNCTION guard_test_claim(p_key_hash text, p_delivery_id text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE acc bigint; r record;
BEGIN
  acc := guard_account_of(p_key_hash);
  IF acc IS NULL THEN RETURN NULL; END IF;
  UPDATE guard_deliveries d SET next_attempt_at = now() + interval '5 minutes'
    FROM guard_endpoints e
   WHERE d.public_id = p_delivery_id AND d.account_id = acc AND d.event_id LIKE 'gte\_%' AND d.status = 'pending' AND d.attempts = 0
     AND d.next_attempt_at <= now() AND e.id = d.endpoint_id AND e.active AND e.deleted_at IS NULL
  RETURNING d.event_id, d.body, e.url, e.secret_enc, e.kind, e.chat_id INTO r;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
  RETURN jsonb_build_object('ok', jsonb_build_object('event_id', r.event_id, 'body', r.body, 'url', r.url, 'secret_enc', r.secret_enc, 'kind', r.kind, 'chat_id', r.chat_id));
END $$;

-- record the immediate send: delivered, or back to the queue for the Guard job (attempts stay 0, so its retry schedule
-- starts fresh). Only a row this account claimed with guard_test_claim is touched.
CREATE OR REPLACE FUNCTION guard_test_result(p_key_hash text, p_delivery_id text, p_ok boolean, p_status integer, p_error text, p_ms integer) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE acc bigint; ep bigint;
BEGIN
  acc := guard_account_of(p_key_hash);
  IF acc IS NULL THEN RETURN NULL; END IF;
  IF p_ok THEN
    UPDATE guard_deliveries SET status = 'delivered', attempts = 1, last_status_code = p_status, last_error = NULL, last_latency_ms = p_ms, delivered_at = now()
     WHERE public_id = p_delivery_id AND account_id = acc AND event_id LIKE 'gte\_%' AND status = 'pending' AND attempts = 0 RETURNING endpoint_id INTO ep;
    IF ep IS NOT NULL THEN UPDATE guard_endpoints SET failing_since = NULL WHERE id = ep; END IF;
  ELSE
    UPDATE guard_deliveries SET last_status_code = p_status, last_error = left(p_error, 300), last_latency_ms = p_ms, next_attempt_at = now()
     WHERE public_id = p_delivery_id AND account_id = acc AND event_id LIKE 'gte\_%' AND status = 'pending' AND attempts = 0 RETURNING endpoint_id INTO ep;
  END IF;
  IF ep IS NULL THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
  RETURN jsonb_build_object('ok', jsonb_build_object('delivery', p_delivery_id, 'status', CASE WHEN p_ok THEN 'delivered' ELSE 'pending' END));
END $$;
