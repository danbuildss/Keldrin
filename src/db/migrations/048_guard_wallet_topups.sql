-- Guard wallet top-ups (founder approved 2027-01-02, plans/2027-01-02-guard-wallet-topups-addon.md). Adds to the x402
-- top-ups (047): a team connects a wallet by signing a message, sends USDC on Base to keldrin's treasury, and claims the
-- transaction; the API checks it onchain and the paid lot is written with the transaction as its one-use receipt (the
-- same UNIQUE receipt as every paid lot, so a transaction is credited once across both ways of paying).

-- Connected wallets: up to 3 per team, a wallet on one team only. Removing one keeps the row (removed_at).
CREATE TABLE IF NOT EXISTS guard_wallets (
  id bigserial PRIMARY KEY,
  account_id bigint NOT NULL,
  address text NOT NULL CHECK (address ~ '^0x[0-9a-f]{40}$'),
  linked_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS guard_wallets_one_team ON guard_wallets (address) WHERE removed_at IS NULL;
CREATE INDEX IF NOT EXISTS guard_wallets_account ON guard_wallets (account_id);

-- What each wallet top-up was credited for, as the API read it onchain; append-only, re-checked by the robot
CREATE TABLE IF NOT EXISTS guard_wallet_credits (
  id bigserial PRIMARY KEY,
  lot_id bigint NOT NULL UNIQUE,
  receipt text NOT NULL UNIQUE CHECK (receipt ~ '^0x[0-9a-f]{64}$'),
  payer text NOT NULL CHECK (payer ~ '^0x[0-9a-f]{40}$'),
  amount_micros bigint NOT NULL CHECK (amount_micros > 0),
  block_number bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS guard_wallet_credits_append_only ON guard_wallet_credits;
CREATE TRIGGER guard_wallet_credits_append_only BEFORE UPDATE OR DELETE ON guard_wallet_credits FOR EACH ROW EXECUTE FUNCTION guard_credits_protect();
DROP TRIGGER IF EXISTS guard_wallet_credits_no_truncate ON guard_wallet_credits;
CREATE TRIGGER guard_wallet_credits_no_truncate BEFORE TRUNCATE ON guard_wallet_credits FOR EACH STATEMENT EXECUTE FUNCTION guard_credits_protect();

-- The research robot's independent count: every USDC transfer into the treasury (any size), read at the chain's
-- finalized block (so a row can't come from a block that is later reorganised). Append-only.
CREATE TABLE IF NOT EXISTS treasury_transfers (
  chain_id integer NOT NULL,
  tx_hash text NOT NULL CHECK (tx_hash ~ '^0x[0-9a-f]{64}$'),
  log_index integer NOT NULL,
  block_number bigint NOT NULL,
  sender text NOT NULL CHECK (sender ~ '^0x[0-9a-f]{40}$'),
  payout text NOT NULL CHECK (payout ~ '^0x[0-9a-f]{40}$'),
  amount_raw numeric NOT NULL,
  found_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (chain_id, tx_hash, log_index)
);
CREATE TABLE IF NOT EXISTS treasury_transfer_scans (
  scan_id text PRIMARY KEY,
  chain_id integer NOT NULL,
  from_block bigint NOT NULL,
  to_block bigint NOT NULL,
  transfers_found integer NOT NULL,
  scanned_at timestamptz NOT NULL DEFAULT now()
);

-- Limits (also in src/guard/wallet.ts; a test checks they agree): $5 to $1,000 per transfer, 3 wallets per team
CREATE OR REPLACE FUNCTION guard_wallet_add(p_key_hash text, p_address text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE acc bigint; a text := lower(p_address);
BEGIN
  acc := guard_account_of(p_key_hash);
  IF acc IS NULL THEN RETURN NULL; END IF;
  IF a !~ '^0x[0-9a-f]{40}$' THEN RETURN jsonb_build_object('error', 'BAD_PARAM', 'detail', 'address: 0x + 40 hex'); END IF;
  PERFORM 1 FROM guard_accounts WHERE id = acc FOR UPDATE;
  IF EXISTS (SELECT 1 FROM guard_wallets WHERE address = a AND removed_at IS NULL AND account_id = acc) THEN
    RETURN jsonb_build_object('ok', jsonb_build_object('address', a, 'already_connected', true));
  END IF;
  IF EXISTS (SELECT 1 FROM guard_wallets WHERE address = a AND removed_at IS NULL) THEN
    RETURN jsonb_build_object('error', 'WALLET_TAKEN', 'detail', 'this wallet is connected to another team; remove it there first');
  END IF;
  IF (SELECT count(*) FROM guard_wallets WHERE account_id = acc AND removed_at IS NULL) >= 3 THEN
    RETURN jsonb_build_object('error', 'TOO_MANY_WALLETS', 'detail', 'a team can connect 3 wallets; remove one first');
  END IF;
  BEGIN
    INSERT INTO guard_wallets (account_id, address) VALUES (acc, a);
  EXCEPTION WHEN unique_violation THEN -- another team connected it a moment ago
    RETURN jsonb_build_object('error', 'WALLET_TAKEN', 'detail', 'this wallet is connected to another team; remove it there first');
  END;
  RETURN jsonb_build_object('ok', jsonb_build_object('address', a, 'already_connected', false));
END $$;

CREATE OR REPLACE FUNCTION guard_wallet_list(p_key_hash text) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE acc bigint;
BEGIN
  acc := guard_account_of(p_key_hash);
  IF acc IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('ok', coalesce((SELECT jsonb_agg(jsonb_build_object('address', address, 'linked_at', linked_at) ORDER BY linked_at)
    FROM guard_wallets WHERE account_id = acc AND removed_at IS NULL), '[]'));
END $$;

CREATE OR REPLACE FUNCTION guard_wallet_remove(p_key_hash text, p_address text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE acc bigint;
BEGIN
  acc := guard_account_of(p_key_hash);
  IF acc IS NULL THEN RETURN NULL; END IF;
  UPDATE guard_wallets SET removed_at = now() WHERE account_id = acc AND address = lower(p_address) AND removed_at IS NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
  RETURN jsonb_build_object('ok', jsonb_build_object('address', lower(p_address), 'removed', true));
END $$;

-- "I've sent it": the API has read the transaction onchain (successful, deep enough, USDC from p_payer to the treasury,
-- p_micros in total). Here: the sender must be a wallet connected to this team now, the amount within limits, and the
-- transaction never used before (by either way of paying).
CREATE OR REPLACE FUNCTION guard_wallet_credit(p_key_hash text, p_receipt text, p_payer text, p_micros bigint, p_block bigint, p_lot text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE acc bigint; lot bigint;
BEGIN
  acc := guard_account_of(p_key_hash);
  IF acc IS NULL THEN RETURN NULL; END IF;
  IF p_receipt IS NULL OR p_receipt !~ '^0x[0-9a-f]{64}$' THEN RETURN jsonb_build_object('error', 'BAD_PARAM', 'detail', 'tx: 0x + 64 hex'); END IF;
  IF NOT EXISTS (SELECT 1 FROM guard_wallets WHERE account_id = acc AND address = lower(p_payer) AND removed_at IS NULL) THEN
    RETURN jsonb_build_object('error', 'WALLET_NOT_CONNECTED', 'detail', 'this payment was sent from a wallet that is not connected to this team; connect it first (POST /v1/guard/wallets), then claim again');
  END IF;
  IF p_micros < 5000000 OR p_micros > 1000000000 THEN
    RETURN jsonb_build_object('error', 'AMOUNT_OUT_OF_RANGE', 'detail', 'a wallet top-up is $5 to $1,000 per transfer, so this one can''t be credited here; contact keldrin about it');
  END IF;
  IF EXISTS (SELECT 1 FROM guard_topup_dismissals WHERE receipt = p_receipt) THEN
    RETURN jsonb_build_object('error', 'DISMISSED', 'detail', 'this transfer was marked as not a top-up; contact keldrin');
  END IF;
  BEGIN
    INSERT INTO guard_credit_lots (public_id, account_id, kind, amount_micros, reason, receipt)
    VALUES (p_lot, acc, 'paid', p_micros, 'USDC wallet top-up ' || guard_usd(p_micros), p_receipt) RETURNING id INTO lot;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('error', 'RECEIPT_USED', 'detail', 'this transaction has already been credited');
  END;
  INSERT INTO guard_wallet_credits (lot_id, receipt, payer, amount_micros, block_number) VALUES (lot, p_receipt, lower(p_payer), p_micros, p_block);
  RETURN jsonb_build_object('ok', jsonb_build_object('credited_usd', guard_usd(p_micros), 'receipt', p_receipt, 'credits', guard_credits_json(acc)));
END $$;

-- Reconcile (replaces 047's): x402 top-ups as before, plus wallet top-ups checked against the robot's treasury count.
--  matched            seen onchain exactly as credited (same sender, amount, payee)
--  checking           not counted yet and under 36 hours old (the robot runs once a day)
--  mismatch           not counted after 36 hours, or the amount or sender differs: a bug, a forged lot or a reorg
--  paid_not_credited  an x402 pack-sized payment with no lot and not dismissed
--  unclaimed          (wallet, information only) a transfer of $5+ into the treasury that nobody has claimed yet; not
--                     an alarm: a team may claim later, or it may be a transfer of ours. It can be dismissed.
-- its result gains a column (via), so it is dropped and made again; 054 re-applies its REVOKE
DROP FUNCTION IF EXISTS guard_topup_reconcile(text);
CREATE FUNCTION guard_topup_reconcile(p_pay_to text) RETURNS TABLE (status text, lot_public text, account_public text, usd text, receipt text, at timestamptz, via text)
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN p.tx_hash IS NOT NULL AND p.amount_raw = l.amount_micros AND lower(p.payout) = lower(p_pay_to) THEN 'matched'
              WHEN p.tx_hash IS NULL AND l.created_at > now() - interval '36 hours' THEN 'checking'
              ELSE 'mismatch' END,
         l.public_id, a.public_id, guard_usd(l.amount_micros), l.receipt, l.created_at, 'x402'
    FROM guard_credit_lots l LEFT JOIN guard_accounts a ON a.id = l.account_id
    LEFT JOIN x402_payments p ON p.chain_id = 8453 AND p.tx_hash = l.receipt
   WHERE l.kind = 'paid' AND NOT EXISTS (SELECT 1 FROM guard_wallet_credits w WHERE w.lot_id = l.id)
  UNION ALL
  SELECT CASE WHEN t.total = w.amount_micros THEN 'matched'
              WHEN t.total IS NULL AND w.created_at > now() - interval '36 hours' THEN 'checking'
              ELSE 'mismatch' END,
         l.public_id, a.public_id, guard_usd(w.amount_micros), w.receipt, w.created_at, 'wallet'
    FROM guard_wallet_credits w JOIN guard_credit_lots l ON l.id = w.lot_id LEFT JOIN guard_accounts a ON a.id = l.account_id
    LEFT JOIN LATERAL (SELECT sum(amount_raw) AS total FROM treasury_transfers t
                        WHERE t.chain_id = 8453 AND t.tx_hash = w.receipt AND t.sender = w.payer AND t.payout = lower(p_pay_to)) t ON true
  UNION ALL
  SELECT 'paid_not_credited', NULL, NULL, guard_usd(p.amount_raw::bigint), p.tx_hash, p.found_at, 'x402'
    FROM x402_payments p
   WHERE p.chain_id = 8453 AND lower(p.payout) = lower(p_pay_to) AND p.amount_raw IN (10000000, 50000000, 200000000)
     AND NOT EXISTS (SELECT 1 FROM guard_credit_lots l WHERE l.receipt = p.tx_hash)
     AND NOT EXISTS (SELECT 1 FROM guard_topup_dismissals d WHERE d.receipt = p.tx_hash)
  UNION ALL
  SELECT 'unclaimed', NULL, NULL, guard_usd(sum(t.amount_raw)::bigint), t.tx_hash, min(t.found_at), 'wallet'
    FROM treasury_transfers t
   WHERE t.chain_id = 8453 AND t.payout = lower(p_pay_to)
     AND NOT EXISTS (SELECT 1 FROM x402_payments p WHERE p.chain_id = 8453 AND p.tx_hash = t.tx_hash)
     AND NOT EXISTS (SELECT 1 FROM guard_credit_lots l WHERE l.receipt = t.tx_hash)
     AND NOT EXISTS (SELECT 1 FROM guard_topup_dismissals d WHERE d.receipt = t.tx_hash)
   GROUP BY t.tx_hash HAVING sum(t.amount_raw) >= 5000000
$$;

CREATE OR REPLACE FUNCTION guard_admin_topups(p_pay_to text) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('status', status, 'lot', lot_public, 'account', account_public, 'usd', usd, 'receipt', receipt, 'at', at, 'via', via) ORDER BY at DESC), '[]')
    FROM guard_topup_reconcile(p_pay_to)
$$;

-- Dismiss (replaces 047's): also an unclaimed treasury transfer
CREATE OR REPLACE FUNCTION guard_admin_topup_dismiss(p_receipt text, p_reason text, p_pay_to text) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
  IF p_reason IS NULL OR length(trim(p_reason)) < 3 OR length(p_reason) > 300 THEN RETURN jsonb_build_object('error', 'BAD_PARAM', 'detail', 'a reason (3 to 300 characters) is required'); END IF;
  IF NOT EXISTS (SELECT 1 FROM x402_payments WHERE chain_id = 8453 AND tx_hash = lower(p_receipt) AND lower(payout) = lower(p_pay_to) AND amount_raw IN (10000000, 50000000, 200000000))
     AND coalesce((SELECT sum(amount_raw) FROM treasury_transfers WHERE chain_id = 8453 AND tx_hash = lower(p_receipt) AND payout = lower(p_pay_to)), 0) < 5000000 THEN
    RETURN jsonb_build_object('error', 'NO_PAYMENT', 'detail', 'no top-up-sized payment to keldrin with this transaction has been seen onchain');
  END IF;
  IF EXISTS (SELECT 1 FROM guard_credit_lots WHERE receipt = lower(p_receipt)) THEN RETURN jsonb_build_object('error', 'RECEIPT_USED', 'detail', 'this payment is already credited'); END IF;
  BEGIN
    INSERT INTO guard_topup_dismissals (receipt, reason) VALUES (lower(p_receipt), trim(p_reason));
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('error', 'ALREADY_DISMISSED');
  END;
  RETURN jsonb_build_object('ok', jsonb_build_object('receipt', lower(p_receipt), 'reason', trim(p_reason)));
END $$;

-- Founder admin credit by hand (replaces 047's): an x402 pack payment as before, or a treasury transfer of $5 to $1,000
-- the robot has counted (e.g. sent from a wallet the team had not connected). The amount is always the onchain amount.
CREATE OR REPLACE FUNCTION guard_admin_credit_paid(p_account text, p_lot text, p_receipt text, p_pay_to text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE acc bigint; amt numeric; who text; blk bigint; lot bigint; r text := lower(p_receipt);
BEGIN
  SELECT id INTO acc FROM guard_accounts WHERE public_id = p_account AND status = 'active';
  IF acc IS NULL THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
  IF EXISTS (SELECT 1 FROM guard_topup_dismissals WHERE receipt = r) THEN RETURN jsonb_build_object('error', 'DISMISSED', 'detail', 'this payment was dismissed as not a top-up'); END IF;
  SELECT amount_raw INTO amt FROM x402_payments WHERE chain_id = 8453 AND tx_hash = r AND lower(payout) = lower(p_pay_to) AND amount_raw IN (10000000, 50000000, 200000000);
  IF amt IS NULL THEN
    IF (SELECT count(DISTINCT sender) FROM treasury_transfers WHERE chain_id = 8453 AND tx_hash = r AND payout = lower(p_pay_to)) = 1
       AND NOT EXISTS (SELECT 1 FROM x402_payments WHERE chain_id = 8453 AND tx_hash = r) THEN
      SELECT sum(amount_raw), min(sender), min(block_number) INTO amt, who, blk FROM treasury_transfers WHERE chain_id = 8453 AND tx_hash = r AND payout = lower(p_pay_to);
      IF amt < 5000000 OR amt > 1000000000 THEN RETURN jsonb_build_object('error', 'AMOUNT_OUT_OF_RANGE', 'detail', 'wallet top-ups are $5 to $1,000'); END IF;
    ELSE
      RETURN jsonb_build_object('error', 'NO_PAYMENT', 'detail', 'no top-up payment to keldrin with this transaction has been seen onchain yet');
    END IF;
  END IF;
  BEGIN
    INSERT INTO guard_credit_lots (public_id, account_id, kind, amount_micros, reason, receipt)
    VALUES (p_lot, acc, 'paid', amt::bigint, 'USDC top-up ' || guard_usd(amt::bigint) || ' (credited by hand)', r) RETURNING id INTO lot;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('error', 'RECEIPT_USED', 'detail', 'this payment is already credited');
  END;
  IF who IS NOT NULL THEN INSERT INTO guard_wallet_credits (lot_id, receipt, payer, amount_micros, block_number) VALUES (lot, r, who, amt::bigint, blk); END IF;
  RETURN jsonb_build_object('ok', jsonb_build_object('account', p_account, 'credited_usd', guard_usd(amt::bigint), 'credits', guard_credits_json(acc, true)));
END $$;
