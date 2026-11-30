-- Who started each launch (fix approved 2026-11-30 after builder feedback). Clanker lets whoever launches a token name
-- ANY wallet as its creator, so the creator field alone does not prove that wallet launched anything.
ALTER TABLE platform_launches ADD COLUMN IF NOT EXISTS launched_by text;        -- the launch transaction's sender (tx.from)
ALTER TABLE platform_launches ADD COLUMN IF NOT EXISTS creator_started boolean; -- true: the creator sent it, itself or through its own ERC-4337 smart wallet; NULL: not checked yet (never counted)
