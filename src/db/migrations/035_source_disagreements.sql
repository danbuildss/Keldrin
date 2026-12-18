-- Source comparison log (founder-approved 2026-12-18: "Approve comparison plan"). keldrin compares Coinbase's list,
-- the Base chain, Chainlink's verified NAV feeds and its own stored records every 15 minutes (inside the issuance
-- watch). One row when a disagreement opens and one when it ends, with each source's value, the block and the
-- database's own time. Append-only. Public facts only (contract, symbol, values read from public sources).
CREATE TABLE IF NOT EXISTS source_disagreements (
  id bigserial PRIMARY KEY,
  chain_id integer NOT NULL,
  contract_address text NOT NULL CHECK (contract_address ~ '^0x[0-9a-fA-F]{40}$'),
  symbol text NOT NULL CHECK (length(symbol) BETWEEN 1 AND 32),
  field text NOT NULL CHECK (field IN ('supply', 'multiplier', 'symbol', 'decimals', 'isin', 'nav', 'keldrin_issued', 'keldrin_multiplier')),
  sources text NOT NULL CHECK (sources IN ('coinbase_vs_chain', 'coinbase_vs_chainlink', 'keldrin_vs_chain')),
  event text NOT NULL CHECK (event IN ('opened', 'ended')),
  "values" jsonb NOT NULL CHECK (pg_column_size("values") <= 2000),
  observed_block bigint NOT NULL CHECK (observed_block > 0),
  run_id text NOT NULL CHECK (length(run_id) <= 80),
  detected_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS source_disagreements_key ON source_disagreements (lower(contract_address), field, id DESC);
CREATE INDEX IF NOT EXISTS source_disagreements_time ON source_disagreements (detected_at DESC);
DROP TRIGGER IF EXISTS source_disagreements_append_only ON source_disagreements;
CREATE TRIGGER source_disagreements_append_only BEFORE UPDATE OR DELETE ON source_disagreements FOR EACH ROW EXECUTE FUNCTION keldrin_append_only();
