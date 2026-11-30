-- Who started each launch, as its own append-only record (2026-11-30). platform_launches rows are append-only, so the
-- two columns 026 added could never be filled for stored launches; they are dropped unused and replaced by this table.
-- Clanker lets whoever launches a token name ANY wallet as creator: Stock ID credits a launch only when creator_started.
ALTER TABLE platform_launches DROP COLUMN IF EXISTS launched_by;
ALTER TABLE platform_launches DROP COLUMN IF EXISTS creator_started;
CREATE TABLE IF NOT EXISTS platform_launch_starters (
  chain_id integer NOT NULL,
  platform text NOT NULL,
  pool_ref text NOT NULL,
  launched_by text NOT NULL,          -- the launch transaction's sender (receipt "from")
  creator_started boolean NOT NULL,   -- the named creator sent it, itself or through its own ERC-4337 smart wallet
  source text NOT NULL,               -- e.g. 'receipt 0x…'
  checked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (chain_id, platform, pool_ref)
);
CREATE TRIGGER platform_launch_starters_append_only BEFORE UPDATE OR DELETE ON platform_launch_starters FOR EACH ROW EXECUTE FUNCTION keldrin_append_only();
