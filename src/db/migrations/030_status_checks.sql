-- Status check results (phase 3, founder-approved 2026-12-04: "each result stored in one new small table so uptime
-- can be published"). One row per check per run of .github/workflows/status.yml (every 6 h) or the weekly
-- verification workflow. Written only through status_check_record(): the time is the database's own clock, so a
-- caller cannot backdate a result, and a run id + check name is stored once. Append-only; nothing updates or deletes.
-- Holds check names, ok/fail, a short detail and one optional number (e.g. assets_issued); no request data, no
-- addresses, no secrets.
CREATE TABLE IF NOT EXISTS status_checks (
  id bigserial PRIMARY KEY,
  run_id text NOT NULL CHECK (run_id ~ '^gh-[0-9]{1,20}-[0-9]{1,4}$'),
  kind text NOT NULL CHECK (kind IN ('status', 'weekly')),
  name text NOT NULL CHECK (name ~ '^[a-z0-9 .:()%+/_-]{1,80}$'),
  ok boolean NOT NULL,
  detail text NOT NULL DEFAULT '' CHECK (length(detail) <= 300),
  value numeric,
  checked_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id, name)
);
CREATE INDEX IF NOT EXISTS status_checks_time ON status_checks (kind, checked_at DESC);

CREATE OR REPLACE FUNCTION status_check_record(p_run_id text, p_kind text, p_name text, p_ok boolean, p_detail text, p_value numeric) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  -- bounded: at most 120 rows per hour (a run stores ~15), so a leaked login cannot flood the table
  IF (SELECT count(*) FROM status_checks WHERE checked_at > now() - interval '1 hour') >= 120 THEN
    RAISE EXCEPTION 'status_check_record: hourly limit reached';
  END IF;
  INSERT INTO status_checks (run_id, kind, name, ok, detail, value)
  VALUES (p_run_id, p_kind, lower(p_name), p_ok, left(coalesce(p_detail, ''), 300), p_value)
  ON CONFLICT (run_id, name) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- The latest stored value of one check, before this run (the issued-count jump check needs history).
CREATE OR REPLACE FUNCTION status_check_last_value(p_name text, p_run_id text) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT value FROM status_checks WHERE name = lower(p_name) AND run_id <> p_run_id AND value IS NOT NULL
  ORDER BY checked_at DESC, id DESC LIMIT 1
$$;
