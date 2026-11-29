-- Stock ID: Genesis Edition (founder-approved campaign, 2026-11-29). A derived index of every address that has received
-- a Coinbase tokenized stock on Base since the first mint (block 49,874,556, 2026-08-12), built from public Transfer
-- events: first-receipt block and time, whether the address is a contract, and how many stocks it held at the index
-- block. Used to rank wallets by first receipt ("Holder #N") and by number of stocks held. Public chain data only.
CREATE TABLE IF NOT EXISTS holder_index (
  address text PRIMARY KEY CHECK (address ~ '^0x[0-9a-f]{40}$'),
  first_block bigint NOT NULL,
  first_time timestamptz NOT NULL,
  first_token text NOT NULL,
  is_contract boolean NOT NULL,
  stocks_now integer NOT NULL DEFAULT 0,
  indexed_block bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS holder_index_rank ON holder_index (first_block) WHERE NOT is_contract;
CREATE INDEX IF NOT EXISTS holder_index_div ON holder_index (stocks_now) WHERE NOT is_contract AND stocks_now > 0;
CREATE TABLE IF NOT EXISTS holder_index_runs (
  run_id bigserial PRIMARY KEY,
  from_block bigint NOT NULL,
  to_block bigint NOT NULL,
  to_time timestamptz NOT NULL,
  transfers integer NOT NULL,
  addresses integer NOT NULL,
  wallets_ever integer NOT NULL,
  wallets_now integer NOT NULL,
  contracts integer NOT NULL,
  finished_at timestamptz NOT NULL DEFAULT now()
);
-- campaign counters (no address, no IP): card generated / downloaded / share clicked, with a salted client hash
CREATE TABLE IF NOT EXISTS stockid_events (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL CHECK (kind IN ('generated','downloaded','share_clicked','page_view','failed')),
  label text CHECK (label IS NULL OR label ~ '^[a-z_]{1,40}$'),
  client_hash text NOT NULL CHECK (client_hash ~ '^[0-9a-f]{32}$')
);
CREATE INDEX IF NOT EXISTS stockid_events_at ON stockid_events (at);
CREATE OR REPLACE FUNCTION stockid_event(p_kind text, p_label text, p_client text) RETURNS integer
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO stockid_events (kind, label, client_hash) VALUES (p_kind, nullif(p_label, ''), p_client);
  RETURN 1;
END $$;
