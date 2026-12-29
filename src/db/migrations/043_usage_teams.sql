-- Usage truth A (founder yes 2026-12-29, plans/2026-12-28-usage-truth-plan.md in keldrin-private): weekly active
-- teams, a weekly funnel and noise counted apart. Read-only, counts only, from api_requests (no new data collected).
-- Weeks are UTC weeks starting Monday, computed in UTC inside the function (049 also pins TimeZone).
--
-- real answer  a 2xx answer that is data: any route except /mcp, or an /mcp call that ran a tool. A 402 "payment
--              required", an error, or an MCP list/initialize call is not a real answer.
-- team         a self-declared name (x-keldrin-client / ?client=), lower-cased. Names are claims: p_confirmed lists the
--              names of teams that confirmed in writing (from CONFIRMED_INTEGRATIONS); every other name is unconfirmed.
-- active team  in that week: 3+ real answers on 2+ different UTC days.
-- Crawler requests (app = 'crawler'), keldrin's own checks and its website are left out of teams and the funnel.
-- A week that is not fully in the log (the request log keeps 90 days) is null, never 0; the two-week count also needs
-- the week before to be fully in the log. p_funnel = false skips the funnel (the public number needs only the teams).
DROP FUNCTION IF EXISTS usage_teams(integer, text[]); -- an earlier 2-argument draft, never used by the app
CREATE OR REPLACE FUNCTION usage_teams(p_weeks integer, p_confirmed text[], p_funnel boolean) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  WITH n AS (SELECT least(greatest(coalesce(p_weeks, 8), 1), 12) AS k, date_trunc('week', now() AT TIME ZONE 'UTC') AS cur,
                    date_trunc('week', (SELECT min(at) FROM api_requests) AT TIME ZONE 'UTC') AS lw, (SELECT min(at) FROM api_requests) AS log0),
       wk AS (SELECT generate_series((SELECT cur FROM n) - make_interval(weeks => (SELECT k FROM n) - 1), (SELECT cur FROM n), interval '1 week') AS w),
       -- the window starts one week before the earliest shown week, for the two-week rule and "came back"
       ext AS (SELECT at, (at AT TIME ZONE 'UTC')::date AS d, date_trunc('week', at AT TIME ZONE 'UTC') AS w, route, status, tool, app, client_hash,
                      lower(nullif(client_name, '')) AS name, (status BETWEEN 200 AND 299 AND (route <> '/mcp' OR tool IS NOT NULL)) AS real
               FROM api_requests
               WHERE NOT internal AND client_kind <> 'website' AND at >= ((SELECT cur FROM n) - make_interval(weeks => (SELECT k FROM n))) AT TIME ZONE 'UTC'),
       people AS (SELECT * FROM ext WHERE coalesce(app, '') <> 'crawler'),
       -- teams: per week and name
       tw AS (SELECT w, name, count(*) FILTER (WHERE real) AS answers, count(DISTINCT d) FILTER (WHERE real) AS days
              FROM people WHERE name IS NOT NULL GROUP BY 1, 2),
       act AS (SELECT w, name, answers, days, name = ANY (coalesce(p_confirmed, '{}')) AS confirmed FROM tw WHERE answers >= 3 AND days >= 2),
       two AS (SELECT a.w, a.name FROM act a JOIN act b ON b.name = a.name AND b.w = a.w - interval '1 week'),
       -- funnel (only when asked): addresses first seen in each week, over the whole kept log, crawler requests left out
       addr AS (SELECT DISTINCT client_hash FROM people WHERE p_funnel),
       firstseen AS (SELECT r.client_hash, min(r.at) AS f FROM api_requests r JOIN addr USING (client_hash)
                     WHERE NOT r.internal AND r.client_kind <> 'website' AND coalesce(r.app, '') <> 'crawler' GROUP BY 1),
       newc AS (SELECT client_hash, date_trunc('week', f AT TIME ZONE 'UTC') AS w FROM firstseen),
       -- one grouped pass per (address, week), then joins: stays fast as the number of addresses grows
       hw AS (SELECT client_hash, w, bool_or(real) AS real, count(DISTINCT d) AS days FROM people WHERE p_funnel GROUP BY 1, 2),
       named AS (SELECT DISTINCT client_hash FROM people WHERE p_funnel AND name IS NOT NULL),
       fun AS (SELECT c.w,
                 count(*) AS new,
                 count(*) FILTER (WHERE h.real) AS got_real_answer,
                 count(*) FILTER (WHERE h.days >= 2) AS came_back_another_day,
                 count(*) FILTER (WHERE h2.client_hash IS NOT NULL) AS came_back_next_week,
                 count(*) FILTER (WHERE nm.client_hash IS NOT NULL) AS sent_a_name
               FROM newc c
               LEFT JOIN hw h ON h.client_hash = c.client_hash AND h.w = c.w
               LEFT JOIN hw h2 ON h2.client_hash = c.client_hash AND h2.w = c.w + interval '1 week'
               LEFT JOIN named nm ON nm.client_hash = c.client_hash
               GROUP BY 1),
       noise AS (SELECT w,
                   count(*) AS requests,
                   count(*) FILTER (WHERE real) AS real_answers,
                   count(*) FILTER (WHERE status = 402) AS payment_required,
                   count(*) FILTER (WHERE route = '/mcp' AND tool IS NULL) AS mcp_without_tool,
                   count(*) FILTER (WHERE app = 'crawler') AS crawlers,
                   count(*) FILTER (WHERE status = 404) AS not_found,
                   count(*) FILTER (WHERE status BETWEEN 400 AND 499 AND status NOT IN (402, 404)) AS other_client_errors
                 FROM ext GROUP BY 1),
       -- full = the week is completely in the log; full2 = so is the week before
       wf AS (SELECT w, (SELECT lw FROM n) IS NOT NULL AND w >= (SELECT lw FROM n) + interval '1 week' AS full,
                        (SELECT lw FROM n) IS NOT NULL AND w >= (SELECT lw FROM n) + interval '2 weeks' AS full2 FROM wk)
  SELECT jsonb_build_object(
    'weeks', (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'week_start', wf.w::date,
        'in_progress', wf.w = (SELECT cur FROM n),
        'fully_logged', wf.full,
        'teams_active_confirmed', CASE WHEN wf.full THEN (SELECT count(*) FROM act WHERE act.w = wf.w AND confirmed) END,
        'teams_active_unconfirmed', CASE WHEN wf.full THEN (SELECT count(*) FROM act WHERE act.w = wf.w AND NOT confirmed) END,
        'confirmed_active_two_weeks', CASE WHEN wf.full2 THEN (SELECT count(*) FROM two JOIN act ON act.w = two.w AND act.name = two.name WHERE two.w = wf.w AND act.confirmed) END,
        'teams', CASE WHEN wf.full THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('name', a.name, 'confirmed', a.confirmed, 'answers', a.answers, 'days', a.days,
                    'active_last_week_too', CASE WHEN wf.full2 THEN EXISTS (SELECT 1 FROM two WHERE two.w = a.w AND two.name = a.name) END) ORDER BY a.confirmed DESC, a.answers DESC), '[]')
                  FROM (SELECT * FROM act WHERE act.w = wf.w ORDER BY confirmed DESC, answers DESC LIMIT 50) a) END,
        'funnel', CASE WHEN p_funnel AND wf.full THEN (SELECT jsonb_build_object(
            'new', coalesce(f.new, 0), 'got_real_answer', coalesce(f.got_real_answer, 0), 'came_back_another_day', coalesce(f.came_back_another_day, 0),
            'came_back_next_week', CASE WHEN wf.w = (SELECT cur FROM n) THEN NULL ELSE coalesce(f.came_back_next_week, 0) END,
            'sent_a_name', coalesce(f.sent_a_name, 0)) FROM (SELECT 1) one LEFT JOIN fun f ON f.w = wf.w) END,
        'noise', CASE WHEN wf.full THEN (SELECT jsonb_build_object('requests', coalesce(x.requests, 0), 'real_answers', coalesce(x.real_answers, 0), 'payment_required', coalesce(x.payment_required, 0),
            'mcp_without_tool', coalesce(x.mcp_without_tool, 0), 'crawlers', coalesce(x.crawlers, 0), 'not_found', coalesce(x.not_found, 0),
            'other_client_errors', coalesce(x.other_client_errors, 0)) FROM (SELECT 1) one LEFT JOIN noise x ON x.w = wf.w) END
      ) ORDER BY wf.w DESC), '[]') FROM wf),
    'logging_since', (SELECT log0 FROM n),
    'rule', 'UTC weeks from Monday. A real answer is a 2xx data answer (an /mcp call counts only when it ran a tool). An active team is a self-declared name with 3+ real answers on 2+ different days that week; confirmed = the team confirmed in writing. Crawler requests, keldrin''s own website and checks are left out. The funnel counts hashed addresses first seen that week within the kept log (90 days): an address last seen longer ago counts as new again. A week not fully in the log is null.',
    'basis', 'names are claims sent by the caller (x-keldrin-client or ?client=); only confirmed names are counted in the headline'
  );
$$;
