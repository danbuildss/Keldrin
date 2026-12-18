-- Content Desk (founder-approved 2026-12-18: "Approve Content Desk with the 15-minute check"). The founder's choices
-- on the suggested posts in /admin: approved, skipped (with a reason), posted, or reopened. Append-only; the latest
-- row per item wins. Holds only the post text keldrin drafted from public data and its hash, never a person's data.
-- keldrin never posts: "posted" is the founder saying they posted it by hand. The API writes only through
-- content_desk_mark() (security definer, admin key checked by the API before the call).
CREATE TABLE IF NOT EXISTS content_desk_marks (
  id bigserial PRIMARY KEY,
  item_id text NOT NULL CHECK (item_id ~ '^[A-Za-z0-9:_.-]{1,120}$'),
  action text NOT NULL CHECK (action IN ('approved', 'skipped', 'posted', 'reopened')),
  reason text CHECK (reason IS NULL OR reason IN ('number_wrong', 'not_interesting', 'wording', 'already_posted', 'other')),
  pillar text NOT NULL CHECK (pillar ~ '^[a-z_]{1,40}$'),
  text text NOT NULL CHECK (length(text) BETWEEN 1 AND 1200),
  text_sha text NOT NULL CHECK (text_sha ~ '^[0-9a-f]{16}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((action = 'skipped') = (reason IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS content_desk_marks_item ON content_desk_marks (item_id, id DESC);
CREATE INDEX IF NOT EXISTS content_desk_marks_time ON content_desk_marks (created_at DESC);
DROP TRIGGER IF EXISTS content_desk_marks_append_only ON content_desk_marks;
CREATE TRIGGER content_desk_marks_append_only BEFORE UPDATE OR DELETE ON content_desk_marks FOR EACH ROW EXECUTE FUNCTION keldrin_append_only();

CREATE OR REPLACE FUNCTION content_desk_mark(p_item text, p_action text, p_reason text, p_pillar text, p_text text, p_sha text) RETURNS text
LANGUAGE plpgsql AS $$
BEGIN
  -- at most 300 choices a day, so a leaked key cannot fill the table
  IF (SELECT count(*) FROM content_desk_marks WHERE created_at > now() - interval '1 day') >= 300 THEN RETURN 'rate_limited'; END IF;
  INSERT INTO content_desk_marks (item_id, action, reason, pillar, text, text_sha) VALUES (p_item, p_action, NULLIF(p_reason, ''), p_pillar, p_text, p_sha);
  RETURN 'ok';
END $$;
