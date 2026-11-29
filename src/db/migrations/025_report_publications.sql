-- keldrin Research (founder-approved 2026-11-29): editions are drafts until the founder approves them.
-- report_publications: one row per published edition (approval quote, optional hook title and founder's note). Only an
-- admin writes it, on the founder's explicit "publish edition <date>". report_previews: a random token per draft for the
-- private preview link (written by the robot, never printed in public logs).
CREATE TABLE IF NOT EXISTS report_publications (
  report_id text PRIMARY KEY REFERENCES weekly_reports(report_id),
  published_at timestamptz NOT NULL DEFAULT now(),
  title text CHECK (title IS NULL OR length(title) BETWEEN 8 AND 140),
  founder_note text CHECK (founder_note IS NULL OR length(founder_note) <= 2000),
  approval text NOT NULL CHECK (length(approval) BETWEEN 5 AND 500)
);
CREATE TABLE IF NOT EXISTS report_previews (
  report_id text PRIMARY KEY REFERENCES weekly_reports(report_id),
  token text NOT NULL UNIQUE CHECK (token ~ '^[0-9a-f]{32}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);
