-- Issuance events (freshness plan, founder-approved 2026-12-18: "Approve freshness plan"). One row each time keldrin
-- sees a tokenized stock appear on Coinbase's list (new_contract), get its first supply onchain (first_supply), or go
-- back to zero supply (supply_to_zero). Written by the 15-minute issuance watch and by the nightly robot, both through
-- the research robot's writer login; the same full identity check runs before either writes. detected_at is the
-- database's own clock. Append-only: a change is a new row, nothing updates or deletes. Public facts only (contract,
-- symbol, supply, block); no request data, no secrets.
CREATE TABLE IF NOT EXISTS issuance_events (
  id bigserial PRIMARY KEY,
  chain_id integer NOT NULL,
  contract_address text NOT NULL CHECK (contract_address ~ '^0x[0-9a-fA-F]{40}$'),
  symbol text NOT NULL CHECK (length(symbol) BETWEEN 1 AND 32),
  kind text NOT NULL CHECK (kind IN ('new_contract', 'first_supply', 'supply_to_zero')),
  total_supply_raw numeric CHECK (total_supply_raw >= 0),
  identity_state text NOT NULL CHECK (identity_state IN ('verified', 'incomplete', 'mismatch')),
  observed_block bigint NOT NULL CHECK (observed_block > 0),
  source text NOT NULL CHECK (source IN ('issuance_watch', 'discover')),
  run_id text NOT NULL CHECK (length(run_id) <= 80),
  detected_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (chain_id, contract_address, kind, observed_block)
);
CREATE INDEX IF NOT EXISTS issuance_events_time ON issuance_events (detected_at DESC);
CREATE INDEX IF NOT EXISTS issuance_events_contract ON issuance_events (lower(contract_address), detected_at DESC);
DROP TRIGGER IF EXISTS issuance_events_append_only ON issuance_events;
CREATE TRIGGER issuance_events_append_only BEFORE UPDATE OR DELETE ON issuance_events FOR EACH ROW EXECUTE FUNCTION keldrin_append_only();
CREATE INDEX IF NOT EXISTS runs_kind_time ON runs (kind, started_at DESC); -- /health reads the latest watch and nightly runs
