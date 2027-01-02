-- Guard USDC top-ups (founder approved 2027-01-02, plans/2027-01-02-guard-usdc-topups-plan.md; credit rules 2026-12-31).
-- A team asks for a one-time payment link with its key; any x402 wallet pays it; only after the payment settles is a
-- paid credit lot written, with the settlement transaction as its one-use receipt. Links are not money records (they
-- can be claimed, released, marked used); lots stay append-only (045).
-- Packs: $10, $50, $200 in USDC micro-dollars (USDC has 6 decimals, so micros = USDC base units). Also in
-- src/guard/topup.ts (TOPUP_PACKS); a test checks the two agree.
CREATE TABLE IF NOT EXISTS guard_topup_links (
  id bigserial PRIMARY KEY,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  account_id bigint NOT NULL,
  pack_micros bigint NOT NULL CHECK (pack_micros IN (10000000, 50000000, 200000000)),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '30 minutes',
  claimed_until timestamptz,          -- a payment for this link is being settled (one at a time)
  claim_id text CHECK (claim_id IS NULL OR claim_id ~ '^[0-9a-f]{32}$'), -- which payment holds the claim (review 2027-01-02)
  used_at timestamptz,
  lot_id bigint,
  payer text CHECK (payer IS NULL OR payer ~ '^0x[0-9a-f]{40}$')
);
CREATE INDEX IF NOT EXISTS guard_topup_links_account ON guard_topup_links (account_id);

-- Founder admin: a pack-sized payment that is not a customer top-up (a test, a transfer) is dismissed with a reason,
-- so "paid, not credited" can be cleared without inventing credit. Append-only, one per transaction.
CREATE TABLE IF NOT EXISTS guard_topup_dismissals (
  id bigserial PRIMARY KEY,
  receipt text NOT NULL UNIQUE CHECK (receipt ~ '^0x[0-9a-f]{64}$'),
  reason text NOT NULL CHECK (length(reason) BETWEEN 3 AND 300),
  created_at timestamptz NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS guard_topup_dismissals_append_only ON guard_topup_dismissals;
CREATE TRIGGER guard_topup_dismissals_append_only BEFORE UPDATE OR DELETE ON guard_topup_dismissals FOR EACH ROW EXECUTE FUNCTION guard_credits_protect();
DROP TRIGGER IF EXISTS guard_topup_dismissals_no_truncate ON guard_topup_dismissals;
CREATE TRIGGER guard_topup_dismissals_no_truncate BEFORE TRUNCATE ON guard_topup_dismissals FOR EACH STATEMENT EXECUTE FUNCTION guard_credits_protect();

-- customer (API key): a new payment link. At most 5 open links per team; unused links older than a day are removed.
CREATE OR REPLACE FUNCTION guard_topup_link_create(p_key_hash text, p_token_hash text, p_pack bigint) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE acc bigint; l record;
BEGIN
  acc := guard_account_of(p_key_hash);
  IF acc IS NULL THEN RETURN NULL; END IF;
  IF p_pack NOT IN (10000000, 50000000, 200000000) THEN RETURN jsonb_build_object('error', 'BAD_PARAM', 'detail', 'pack: 10, 50 or 200'); END IF;
  DELETE FROM guard_topup_links WHERE used_at IS NULL AND expires_at < now() - interval '1 day';
  PERFORM 1 FROM guard_accounts WHERE id = acc FOR UPDATE; -- one link at a time per team, so the limit holds
  IF (SELECT count(*) FROM guard_topup_links WHERE account_id = acc AND used_at IS NULL AND expires_at > now()) >= 5 THEN
    RETURN jsonb_build_object('error', 'TOO_MANY_LINKS', 'detail', 'this team has 5 open payment links; use one or wait 30 minutes');
  END IF;
  INSERT INTO guard_topup_links (token_hash, account_id, pack_micros) VALUES (p_token_hash, acc, p_pack) RETURNING * INTO l;
  RETURN jsonb_build_object('ok', jsonb_build_object('pack_usd', guard_usd(l.pack_micros), 'expires_at', l.expires_at));
END $$;

-- payment path (after the payment is verified, before it settles): take the link for this payment. Refused when the
-- link is unknown, used, expired, for another pack, its team is not active, or another payment holds it.
-- p_claim is a random id made per payment: hold and credit only act for the payment that holds the claim.
CREATE OR REPLACE FUNCTION guard_topup_claim(p_token_hash text, p_pack bigint, p_claim text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE l record;
BEGIN
  IF p_claim IS NULL OR p_claim !~ '^[0-9a-f]{32}$' THEN RETURN jsonb_build_object('error', 'BAD_PARAM'); END IF;
  SELECT * INTO l FROM guard_topup_links WHERE token_hash = p_token_hash FOR UPDATE;
  IF NOT FOUND OR l.used_at IS NOT NULL OR l.expires_at <= now() OR l.pack_micros <> p_pack
     OR NOT EXISTS (SELECT 1 FROM guard_accounts WHERE id = l.account_id AND status = 'active') THEN
    RETURN jsonb_build_object('error', 'BAD_LINK', 'detail', 'this payment link is not valid (used, expired or for another pack); ask for a new one');
  END IF;
  IF l.claimed_until IS NOT NULL AND l.claimed_until > now() THEN
    RETURN jsonb_build_object('error', 'BUSY', 'detail', 'a payment for this link is already being settled');
  END IF;
  UPDATE guard_topup_links SET claimed_until = now() + interval '10 minutes', claim_id = p_claim WHERE id = l.id;
  RETURN jsonb_build_object('ok', jsonb_build_object('pack_usd', guard_usd(l.pack_micros)));
END $$;

-- payment path: the settlement failed (the x402 library reports a facilitator timeout the same way as a refusal, so
-- the outcome may be unknown), or it settled but the credit could not be written. The link is closed with no lot, so a retry can't charge the customer a second time; the robot shows any payment that landed as
-- "paid, not credited" and the founder credits it by hand.
CREATE OR REPLACE FUNCTION guard_topup_hold(p_token_hash text, p_claim text) RETURNS jsonb LANGUAGE sql AS $$
  UPDATE guard_topup_links SET used_at = now(), claimed_until = NULL WHERE token_hash = p_token_hash AND claim_id = p_claim AND used_at IS NULL RETURNING jsonb_build_object('ok', true)
$$;

-- payment path (after settlement succeeded): the paid lot, with the settlement transaction as its receipt. Needs a
-- live claim, so it can't credit a link no payment was verified for. The robot later matches every receipt to the
-- onchain payment (guard_topup_reconcile).
CREATE OR REPLACE FUNCTION guard_topup_credit(p_token_hash text, p_claim text, p_receipt text, p_payer text, p_lot text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE l record; lot bigint;
BEGIN
  IF p_receipt IS NULL OR p_receipt !~ '^0x[0-9a-f]{64}$' THEN RETURN jsonb_build_object('error', 'BAD_RECEIPT'); END IF;
  SELECT * INTO l FROM guard_topup_links WHERE token_hash = p_token_hash FOR UPDATE;
  -- the claim must be this payment's. Its 10 minutes may have run out while the facilitator settled, which is fine
  -- as long as no other payment has taken the link since (then claim_id differs).
  IF NOT FOUND OR l.used_at IS NOT NULL OR l.claim_id IS DISTINCT FROM p_claim THEN RETURN jsonb_build_object('error', 'BAD_LINK'); END IF;
  -- a team closed while its payment settled gets no automatic credit (the payment shows as paid, not credited)
  IF NOT EXISTS (SELECT 1 FROM guard_accounts WHERE id = l.account_id AND status = 'active') THEN RETURN jsonb_build_object('error', 'TEAM_CLOSED'); END IF;
  BEGIN
    INSERT INTO guard_credit_lots (public_id, account_id, kind, amount_micros, reason, receipt)
    VALUES (p_lot, l.account_id, 'paid', l.pack_micros, 'USDC top-up ' || guard_usd(l.pack_micros), p_receipt) RETURNING id INTO lot;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('error', 'RECEIPT_USED');
  END;
  UPDATE guard_topup_links SET used_at = now(), lot_id = lot, claimed_until = NULL,
    payer = CASE WHEN p_payer ~ '^0x[0-9a-fA-F]{40}$' THEN lower(p_payer) END WHERE id = l.id;
  RETURN jsonb_build_object('ok', jsonb_build_object('credited_usd', guard_usd(l.pack_micros), 'receipt', p_receipt, 'credits', guard_credits_json(l.account_id)));
END $$;

-- internal: every paid lot and every onchain pack-sized payment to keldrin's payout address, matched.
--  matched          the lot's receipt is an onchain payment of exactly the lot amount to p_pay_to
--  checking         not seen onchain yet and the lot is under 36 hours old (the robot counts payments once a day)
--  mismatch         not seen onchain after 36 hours, or the amount or payee differs: a bug or a forged lot
--  paid_not_credited  a pack-sized payment with no lot and not dismissed (e.g. the credit write failed after settlement)
CREATE OR REPLACE FUNCTION guard_topup_reconcile(p_pay_to text) RETURNS TABLE (status text, lot_public text, account_public text, usd text, receipt text, at timestamptz)
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN p.tx_hash IS NOT NULL AND p.amount_raw = l.amount_micros AND lower(p.payout) = lower(p_pay_to) THEN 'matched'
              WHEN p.tx_hash IS NULL AND l.created_at > now() - interval '36 hours' THEN 'checking'
              ELSE 'mismatch' END,
         l.public_id, a.public_id, guard_usd(l.amount_micros), l.receipt, l.created_at
    FROM guard_credit_lots l LEFT JOIN guard_accounts a ON a.id = l.account_id
    LEFT JOIN x402_payments p ON p.chain_id = 8453 AND p.tx_hash = l.receipt
   WHERE l.kind = 'paid'
  UNION ALL
  SELECT 'paid_not_credited', NULL, NULL, guard_usd(p.amount_raw::bigint), p.tx_hash, p.found_at
    FROM x402_payments p
   WHERE p.chain_id = 8453 AND lower(p.payout) = lower(p_pay_to) AND p.amount_raw IN (10000000, 50000000, 200000000)
     AND NOT EXISTS (SELECT 1 FROM guard_credit_lots l WHERE l.receipt = p.tx_hash)
     AND NOT EXISTS (SELECT 1 FROM guard_topup_dismissals d WHERE d.receipt = p.tx_hash)
$$;

-- keldrin's health check (API login): only the two counts that need the founder
CREATE OR REPLACE FUNCTION guard_topup_health(p_pay_to text) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('mismatch', count(*) FILTER (WHERE status = 'mismatch'), 'paid_not_credited', count(*) FILTER (WHERE status = 'paid_not_credited'))
    FROM guard_topup_reconcile(p_pay_to)
$$;

-- Founder admin: every top-up with its check, newest first
CREATE OR REPLACE FUNCTION guard_admin_topups(p_pay_to text) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('status', status, 'lot', lot_public, 'account', account_public, 'usd', usd, 'receipt', receipt, 'at', at) ORDER BY at DESC), '[]')
    FROM guard_topup_reconcile(p_pay_to)
$$;

-- Founder admin: credit a payment by hand. Only a pack-sized payment to keldrin's payout address that the robot has
-- seen onchain and that no lot uses yet; the amount is the onchain amount, never typed.
CREATE OR REPLACE FUNCTION guard_admin_credit_paid(p_account text, p_lot text, p_receipt text, p_pay_to text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE acc bigint; amt numeric;
BEGIN
  SELECT id INTO acc FROM guard_accounts WHERE public_id = p_account AND status = 'active';
  IF acc IS NULL THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
  SELECT amount_raw INTO amt FROM x402_payments WHERE chain_id = 8453 AND tx_hash = lower(p_receipt) AND lower(payout) = lower(p_pay_to) AND amount_raw IN (10000000, 50000000, 200000000);
  IF amt IS NULL THEN RETURN jsonb_build_object('error', 'NO_PAYMENT', 'detail', 'no pack-sized payment to keldrin with this transaction has been seen onchain yet'); END IF;
  IF EXISTS (SELECT 1 FROM guard_topup_dismissals WHERE receipt = lower(p_receipt)) THEN RETURN jsonb_build_object('error', 'DISMISSED', 'detail', 'this payment was dismissed as not a top-up'); END IF;
  BEGIN
    INSERT INTO guard_credit_lots (public_id, account_id, kind, amount_micros, reason, receipt)
    VALUES (p_lot, acc, 'paid', amt::bigint, 'USDC top-up ' || guard_usd(amt::bigint) || ' (credited by hand)', lower(p_receipt));
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('error', 'RECEIPT_USED', 'detail', 'this payment is already credited');
  END;
  RETURN jsonb_build_object('ok', jsonb_build_object('account', p_account, 'credited_usd', guard_usd(amt::bigint), 'credits', guard_credits_json(acc, true)));
END $$;

-- Founder admin: dismiss a pack-sized payment that is not a customer top-up, with a reason (kept forever)
CREATE OR REPLACE FUNCTION guard_admin_topup_dismiss(p_receipt text, p_reason text, p_pay_to text) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
  IF p_reason IS NULL OR length(trim(p_reason)) < 3 OR length(p_reason) > 300 THEN RETURN jsonb_build_object('error', 'BAD_PARAM', 'detail', 'a reason (3 to 300 characters) is required'); END IF;
  PERFORM 1 FROM x402_payments WHERE chain_id = 8453 AND tx_hash = lower(p_receipt) AND lower(payout) = lower(p_pay_to) AND amount_raw IN (10000000, 50000000, 200000000);
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'NO_PAYMENT', 'detail', 'no pack-sized payment to keldrin with this transaction has been seen onchain'); END IF;
  IF EXISTS (SELECT 1 FROM guard_credit_lots WHERE receipt = lower(p_receipt)) THEN RETURN jsonb_build_object('error', 'RECEIPT_USED', 'detail', 'this payment is already credited'); END IF;
  BEGIN
    INSERT INTO guard_topup_dismissals (receipt, reason) VALUES (lower(p_receipt), trim(p_reason));
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('error', 'ALREADY_DISMISSED');
  END;
  RETURN jsonb_build_object('ok', jsonb_build_object('receipt', lower(p_receipt), 'reason', trim(p_reason)));
END $$;
