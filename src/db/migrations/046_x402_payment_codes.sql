-- vAPI integration (founder approved 2027-01-01): the builder codes on each x402 payment's settlement transaction
-- (ERC-8021 data suffix), decoded by the research robot from the public transaction input. One row per payment,
-- also when the transaction has no suffix (schema_id NULL), so a payment is read once. Append-only like x402_payments.
-- services holds the paying client's service codes, e.g. {vapi} for a payment made through vAPI.
CREATE TABLE IF NOT EXISTS x402_payment_codes (
  chain_id integer NOT NULL,
  tx_hash text NOT NULL,
  schema_id integer,
  app_code text,
  wallet_code text,
  services text[] NOT NULL DEFAULT '{}',
  found_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (chain_id, tx_hash),
  CHECK (cardinality(services) <= 8)
);
DROP TRIGGER IF EXISTS x402_payment_codes_append_only ON x402_payment_codes;
CREATE TRIGGER x402_payment_codes_append_only BEFORE UPDATE OR DELETE ON x402_payment_codes FOR EACH ROW EXECUTE FUNCTION keldrin_append_only();
