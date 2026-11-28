-- Contact and partnership requests from the website (/contact, founder request 2026-11-28). Written only through
-- contact_submit (on Supabase: SECURITY DEFINER, EXECUTE granted to keldrin_reader only; supabase/019). Nobody but the
-- database owner can read it. At most 5 submissions per hashed client per day; the IP itself is never stored.
CREATE TABLE IF NOT EXISTS contact_requests (
  id bigserial PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL CHECK (kind IN ('developer_support', 'technical_integration', 'ecosystem_partnership', 'general')),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  email text NOT NULL CHECK (length(email) BETWEEN 3 AND 200 AND email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
  company text CHECK (company IS NULL OR length(company) <= 120),
  link text CHECK (link IS NULL OR length(link) <= 200),
  message text NOT NULL CHECK (length(message) BETWEEN 1 AND 3000),
  client_hash text NOT NULL CHECK (client_hash ~ '^[0-9a-f]{32}$')
);
CREATE INDEX IF NOT EXISTS contact_client_day ON contact_requests (client_hash, created_at);

CREATE OR REPLACE FUNCTION contact_submit(p_kind text, p_name text, p_email text, p_company text, p_link text, p_message text, p_client text) RETURNS text
LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT count(*) FROM contact_requests WHERE client_hash = p_client AND created_at > now() - interval '1 day') >= 5 THEN
    RETURN 'rate_limited';
  END IF;
  INSERT INTO contact_requests (kind, name, email, company, link, message, client_hash)
  VALUES (p_kind, p_name, p_email, nullif(p_company, ''), nullif(p_link, ''), p_message, p_client);
  RETURN 'ok';
END $$;
