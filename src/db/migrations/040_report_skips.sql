-- Skipped report editions (founder-approved 2026-12-23: "yes, build it"). A draft the founder chose not to publish leaves
-- "Waiting for you" in the Founder inbox but is kept, never deleted. Only an admin writes it, on the founder's explicit
-- "skip edition <date>". A skipped edition can still be published later (publishing wins).
CREATE TABLE IF NOT EXISTS report_skips (
  report_id text PRIMARY KEY REFERENCES weekly_reports(report_id),
  skipped_at timestamptz NOT NULL DEFAULT now(),
  approval text NOT NULL CHECK (length(approval) BETWEEN 5 AND 500)
);
