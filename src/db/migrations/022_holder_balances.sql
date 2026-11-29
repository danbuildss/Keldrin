-- Stock ID daily update: net balance per (address, token) from Transfer events, so each day only that day's transfers
-- are read. Public chain data; zero balances are kept as 0 (the writer has no DELETE).
CREATE TABLE IF NOT EXISTS holder_balances (
  address text NOT NULL CHECK (address ~ '^0x[0-9a-f]{40}$'),
  token text NOT NULL CHECK (token ~ '^0x[0-9a-f]{40}$'),
  balance numeric(78,0) NOT NULL,
  PRIMARY KEY (address, token)
);
