-- Phase 6: analytics/reporting support (additive, account-scoped)
-- Provides RPCs for aggregated metrics and a few supporting indexes.

CREATE INDEX IF NOT EXISTS idx_properties_account_created_status ON properties(account_id, created_at DESC, status);
CREATE INDEX IF NOT EXISTS idx_viewings_account_created ON viewings(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_viewings_account_scheduled ON viewings(account_id, scheduled_at DESC);
CREATE INDEX IF NOT EXISTS idx_follow_ups_account_created ON follow_ups(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_conversations_account_created ON conversations(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_conversation_created ON messages(conversation_id, created_at DESC);

-- Helper: assert caller is member
CREATE OR REPLACE FUNCTION analytics_assert_member(p_account_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT is_account_member(p_account_id, 'viewer') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION analytics_assert_admin(p_account_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT is_account_member(p_account_id, 'admin') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
END;
$$;

-- Main overview metrics
CREATE OR REPLACE FUNCTION analytics_overview(
  p_account_id UUID,
  p_start TIMESTAMPTZ,
  p_end TIMESTAMPTZ,
  p_tz TEXT DEFAULT 'Africa/Nairobi'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_result JSONB;
BEGIN
  PERFORM analytics_assert_member(p_account_id);

  WITH prop AS (
    SELECT
      COUNT(*)::int AS total_properties,
      COUNT(*) FILTER (WHERE status='available')::int AS available_properties,
      COUNT(*) FILTER (WHERE status='reserved')::int AS reserved_properties,
      COUNT(*) FILTER (WHERE status='sold')::int AS sold_properties,
      COUNT(*) FILTER (WHERE status='rented')::int AS rented_properties,
      COUNT(*) FILTER (WHERE status='draft')::int AS draft_properties,
      COUNT(*) FILTER (WHERE status='off_market')::int AS off_market_properties,
      COUNT(*) FILTER (WHERE listing_type='rent')::int AS rent_listings,
      COUNT(*) FILTER (WHERE listing_type='sale')::int AS sale_listings
    FROM properties
    WHERE account_id = p_account_id
      AND created_at >= p_start AND created_at < p_end
  ),
  leads AS (
    SELECT
      COUNT(*)::int AS total_leads,
      COUNT(*) FILTER (WHERE lead_status='new')::int AS new_leads,
      COUNT(*) FILTER (WHERE lead_status='qualified')::int AS qualified_leads,
      COUNT(*) FILTER (WHERE lead_status IN ('new','contacted','qualified','interested','viewing_scheduled','negotiating'))::int AS active_leads,
      COUNT(*) FILTER (WHERE lead_status='converted')::int AS converted_leads,
      COUNT(*) FILTER (WHERE lead_status='lost')::int AS lost_leads,
      COUNT(*) FILTER (WHERE lead_status='inactive')::int AS inactive_leads,
      COUNT(*) FILTER (WHERE lead_status='contacted')::int AS contacted_leads,
      COUNT(*) FILTER (WHERE lead_status='interested')::int AS interested_leads,
      COUNT(*) FILTER (WHERE lead_status='viewing_scheduled')::int AS viewing_scheduled_leads,
      COUNT(*) FILTER (WHERE lead_status='negotiating')::int AS negotiating_leads
    FROM contacts
    WHERE account_id = p_account_id
      AND created_at >= p_start AND created_at < p_end
  ),
  viewings AS (
    SELECT
      COUNT(*)::int AS total_viewings,
      COUNT(*) FILTER (WHERE status='requested')::int AS requested_viewings,
      COUNT(*) FILTER (WHERE status='confirmed')::int AS confirmed_viewings,
      COUNT(*) FILTER (WHERE status='completed')::int AS completed_viewings,
      COUNT(*) FILTER (WHERE status='cancelled')::int AS cancelled_viewings,
      COUNT(*) FILTER (WHERE status='no_show')::int AS no_show_viewings,
      COUNT(*) FILTER (WHERE status IN ('requested','confirmed','rescheduled') AND scheduled_at >= NOW())::int AS upcoming_viewings
    FROM viewings
    WHERE account_id = p_account_id
      AND created_at >= p_start AND created_at < p_end
  ),
  followups AS (
    SELECT
      COUNT(*) FILTER (WHERE status='pending' AND due_at < NOW())::int AS overdue_followups,
      COUNT(*) FILTER (WHERE status='pending' AND due_at >= NOW())::int AS upcoming_followups,
      COUNT(*) FILTER (WHERE status='completed')::int AS completed_followups
    FROM follow_ups
    WHERE account_id = p_account_id
  )
  SELECT jsonb_build_object(
    'properties', to_jsonb(prop),
    'leads', to_jsonb(leads),
    'viewings', to_jsonb(viewings),
    'followups', to_jsonb(followups),
    'range', jsonb_build_object('start', p_start, 'end', p_end, 'tz', p_tz)
  ) INTO v_result
  FROM prop, leads, viewings, followups;

  RETURN v_result;
END;
$$;

-- Property distributions
CREATE OR REPLACE FUNCTION analytics_property_breakdown(
  p_account_id UUID,
  p_start TIMESTAMPTZ,
  p_end TIMESTAMPTZ
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v JSONB;
BEGIN
  PERFORM analytics_assert_member(p_account_id);
  SELECT jsonb_build_object(
    'by_type', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', property_type, 'value', cnt) ORDER BY cnt DESC)
      FROM (SELECT property_type, COUNT(*)::int cnt FROM properties WHERE account_id=p_account_id AND created_at>=p_start AND created_at<p_end GROUP BY property_type) t), '[]'::jsonb),
    'by_status', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', status, 'value', cnt) ORDER BY cnt DESC)
      FROM (SELECT status, COUNT(*)::int cnt FROM properties WHERE account_id=p_account_id AND created_at>=p_start AND created_at<p_end GROUP BY status) t), '[]'::jsonb),
    'by_listing_type', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', listing_type, 'value', cnt) ORDER BY cnt DESC)
      FROM (SELECT listing_type, COUNT(*)::int cnt FROM properties WHERE account_id=p_account_id AND created_at>=p_start AND created_at<p_end GROUP BY listing_type) t), '[]'::jsonb),
    'by_location', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', COALESCE(NULLIF(area,''),'Unknown'), 'value', cnt) ORDER BY cnt DESC)
      FROM (SELECT area, COUNT(*)::int cnt FROM properties WHERE account_id=p_account_id AND created_at>=p_start AND created_at<p_end GROUP BY COALESCE(NULLIF(area,''),'Unknown') ORDER BY cnt DESC LIMIT 10) t), '[]'::jsonb),
    'most_viewed', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', id, 'title', title, 'area', area, 'status', status, 'viewings', cnt) ORDER BY cnt DESC)
      FROM (
        SELECT p.id, p.title, p.area, p.status, COUNT(v.id)::int cnt
        FROM properties p JOIN viewings v ON v.property_id=p.id AND v.account_id=p.account_id
        WHERE p.account_id=p_account_id AND v.created_at>=p_start AND v.created_at<p_end
        GROUP BY p.id, p.title, p.area, p.status
        ORDER BY cnt DESC LIMIT 10
      ) t), '[]'::jsonb),
    'stale_listings', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', id, 'title', title, 'area', area, 'status', status, 'created_at', created_at, 'days_listed', days_listed) ORDER BY days_listed DESC)
      FROM (
        SELECT p.id, p.title, p.area, p.status, p.created_at, EXTRACT(DAY FROM NOW() - p.created_at)::int AS days_listed
        FROM properties p
        WHERE p.account_id=p_account_id AND p.status IN ('available','reserved')
          AND p.created_at < NOW() - INTERVAL '30 days'
          AND NOT EXISTS (
            SELECT 1 FROM viewings v WHERE v.property_id=p.id AND v.account_id=p.account_id AND v.created_at >= NOW() - INTERVAL '30 days'
          )
        ORDER BY p.created_at ASC LIMIT 10
      ) t), '[]'::jsonb)
  ) INTO v;
  RETURN v;
END;
$$;

-- Lead breakdown / funnel
CREATE OR REPLACE FUNCTION analytics_lead_breakdown(
  p_account_id UUID,
  p_start TIMESTAMPTZ,
  p_end TIMESTAMPTZ,
  p_tz TEXT DEFAULT 'Africa/Nairobi'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v JSONB;
BEGIN
  PERFORM analytics_assert_member(p_account_id);
  SELECT jsonb_build_object(
    'by_status', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', lead_status, 'value', cnt) ORDER BY cnt DESC)
      FROM (SELECT lead_status, COUNT(*)::int cnt FROM contacts WHERE account_id=p_account_id AND created_at>=p_start AND created_at<p_end GROUP BY lead_status) t), '[]'::jsonb),
    'by_location', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', COALESCE(NULLIF(preferred_location,''),'Unknown'), 'value', cnt) ORDER BY cnt DESC)
      FROM (SELECT preferred_location, COUNT(*)::int cnt FROM contacts WHERE account_id=p_account_id AND created_at>=p_start AND created_at<p_end GROUP BY COALESCE(NULLIF(preferred_location,''),'Unknown') ORDER BY cnt DESC LIMIT 10) t), '[]'::jsonb),
    'by_property_preference', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', COALESCE(NULLIF(preferred_property_type,''),'Unknown'), 'value', cnt) ORDER BY cnt DESC)
      FROM (SELECT preferred_property_type, COUNT(*)::int cnt FROM contacts WHERE account_id=p_account_id AND created_at>=p_start AND created_at<p_end GROUP BY COALESCE(NULLIF(preferred_property_type,''),'Unknown') ORDER BY cnt DESC LIMIT 10) t), '[]'::jsonb),
    'by_budget', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', bucket, 'value', cnt) ORDER BY ord)
      FROM (
        SELECT bucket, cnt, ord FROM (
          SELECT
            CASE
              WHEN budget_max IS NULL AND budget_min IS NULL THEN 'Unspecified'
              WHEN COALESCE(budget_max,budget_min) < 50000 THEN '< 50k'
              WHEN COALESCE(budget_max,budget_min) < 100000 THEN '50k-100k'
              WHEN COALESCE(budget_max,budget_min) < 300000 THEN '100k-300k'
              WHEN COALESCE(budget_max,budget_min) < 1000000 THEN '300k-1M'
              ELSE '1M+'
            END as bucket,
            CASE
              WHEN budget_max IS NULL AND budget_min IS NULL THEN 0
              WHEN COALESCE(budget_max,budget_min) < 50000 THEN 1
              WHEN COALESCE(budget_max,budget_min) < 100000 THEN 2
              WHEN COALESCE(budget_max,budget_min) < 300000 THEN 3
              WHEN COALESCE(budget_max,budget_min) < 1000000 THEN 4
              ELSE 5
            END as ord,
            COUNT(*)::int cnt
          FROM contacts WHERE account_id=p_account_id AND created_at>=p_start AND created_at<p_end
          GROUP BY 1,2
        ) s
      ) t), '[]'::jsonb),
    'funnel', (
      SELECT jsonb_build_array(
        jsonb_build_object('stage','New Lead','value', COUNT(*)::int),
        jsonb_build_object('stage','Contacted','value', COUNT(*) FILTER (WHERE lead_status IN ('contacted','qualified','interested','viewing_scheduled','negotiating','converted','lost'))::int),
        jsonb_build_object('stage','Qualified','value', COUNT(*) FILTER (WHERE lead_status IN ('qualified','interested','viewing_scheduled','negotiating','converted','lost'))::int),
        jsonb_build_object('stage','Viewing Scheduled','value', COUNT(*) FILTER (WHERE lead_status IN ('viewing_scheduled','negotiating','converted','lost'))::int),
        jsonb_build_object('stage','Negotiating','value', COUNT(*) FILTER (WHERE lead_status IN ('negotiating','converted','lost'))::int),
        jsonb_build_object('stage','Converted','value', COUNT(*) FILTER (WHERE lead_status='converted')::int)
      )
      FROM contacts WHERE account_id=p_account_id AND created_at>=p_start AND created_at<p_end
    ),
    'leads_over_time', COALESCE((SELECT jsonb_agg(jsonb_build_object('date', day, 'count', cnt) ORDER BY day)
      FROM (
        SELECT (created_at AT TIME ZONE p_tz)::date::text as day, COUNT(*)::int cnt
        FROM contacts WHERE account_id=p_account_id AND created_at>=p_start AND created_at<p_end
        GROUP BY (created_at AT TIME ZONE p_tz)::date
        ORDER BY day
      ) t), '[]'::jsonb)
  ) INTO v;
  RETURN v;
END;
$$;

-- Viewing analytics
CREATE OR REPLACE FUNCTION analytics_viewing_breakdown(
  p_account_id UUID,
  p_start TIMESTAMPTZ,
  p_end TIMESTAMPTZ
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v JSONB;
BEGIN
  PERFORM analytics_assert_member(p_account_id);
  SELECT jsonb_build_object(
    'by_status', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', status, 'value', cnt) ORDER BY cnt DESC)
      FROM (SELECT status, COUNT(*)::int cnt FROM viewings WHERE account_id=p_account_id AND created_at>=p_start AND created_at<p_end GROUP BY status) t), '[]'::jsonb),
    'most_requested_properties', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'area', p.area, 'count', cnt) ORDER BY cnt DESC)
      FROM (
        SELECT property_id, COUNT(*)::int cnt FROM viewings
        WHERE account_id=p_account_id AND created_at>=p_start AND created_at<p_end
        GROUP BY property_id ORDER BY cnt DESC LIMIT 10
      ) x JOIN properties p ON p.id=x.property_id AND p.account_id=p_account_id
    ), '[]'::jsonb),
    'top_locations', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', COALESCE(NULLIF(p.area,''),'Unknown'), 'value', cnt) ORDER BY cnt DESC)
      FROM (
        SELECT p.area, COUNT(*)::int cnt
        FROM viewings v JOIN properties p ON p.id=v.property_id AND p.account_id=v.account_id
        WHERE v.account_id=p_account_id AND v.created_at>=p_start AND v.created_at<p_end
        GROUP BY COALESCE(NULLIF(p.area,''),'Unknown') ORDER BY cnt DESC LIMIT 10
      ) t), '[]'::jsonb),
    'upcoming', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'scheduled_at', v.scheduled_at, 'status', v.status, 'property_title', p.title, 'contact_name', c.name, 'contact_phone', c.phone) ORDER BY v.scheduled_at ASC)
      FROM (
        SELECT * FROM viewings
        WHERE account_id=p_account_id AND status IN ('requested','confirmed','rescheduled') AND scheduled_at >= NOW()
        ORDER BY scheduled_at ASC LIMIT 10
      ) v
      LEFT JOIN properties p ON p.id=v.property_id
      LEFT JOIN contacts c ON c.id=v.contact_id
    ), '[]'::jsonb)
  ) INTO v;
  RETURN v;
END;
$$;

-- Agent performance (admin only)
CREATE OR REPLACE FUNCTION analytics_agent_performance(
  p_account_id UUID,
  p_start TIMESTAMPTZ,
  p_end TIMESTAMPTZ
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v JSONB;
BEGIN
  PERFORM analytics_assert_admin(p_account_id);
  SELECT COALESCE(jsonb_agg(row_to_json(t)::jsonb ORDER BY t.converted_leads DESC, t.leads_assigned DESC), '[]'::jsonb) INTO v
  FROM (
    WITH agent_profiles AS (
      SELECT pr.user_id, pr.id as profile_id, COALESCE(pr.full_name, pr.email, 'Agent') AS agent_name
      FROM profiles pr WHERE pr.account_id = p_account_id
    ),
    contact_stats AS (
      SELECT
        c.assigned_agent_id AS agent_user_id,
        COUNT(*)::int AS leads_assigned,
        COUNT(*) FILTER (WHERE c.lead_status IN ('contacted','qualified','interested','viewing_scheduled','negotiating','converted','lost'))::int AS leads_contacted,
        COUNT(*) FILTER (WHERE c.lead_status IN ('qualified','interested','viewing_scheduled','negotiating','converted'))::int AS qualified_leads,
        COUNT(*) FILTER (WHERE c.lead_status='converted')::int AS converted_leads,
        COUNT(*) FILTER (WHERE c.lead_status='lost')::int AS lost_leads
      FROM contacts c
      WHERE c.account_id = p_account_id AND c.created_at >= p_start AND c.created_at < p_end AND c.assigned_agent_id IS NOT NULL
      GROUP BY c.assigned_agent_id
    ),
    viewing_stats AS (
      SELECT
        v.assigned_agent_id AS profile_id,
        COUNT(*)::int AS viewings_arranged,
        COUNT(*) FILTER (WHERE v.status='completed')::int AS viewings_completed
      FROM viewings v
      WHERE v.account_id = p_account_id AND v.created_at >= p_start AND v.created_at < p_end AND v.assigned_agent_id IS NOT NULL
      GROUP BY v.assigned_agent_id
    ),
    followup_stats AS (
      SELECT
        f.assigned_agent_id AS agent_user_id,
        COUNT(*) FILTER (WHERE f.status='pending' AND f.due_at < NOW())::int AS overdue_followups
      FROM follow_ups f
      WHERE f.account_id = p_account_id AND f.assigned_agent_id IS NOT NULL
      GROUP BY f.assigned_agent_id
    )
    SELECT
      ap.user_id AS agent_user_id,
      ap.profile_id,
      ap.agent_name,
      COALESCE(cs.leads_assigned,0) AS leads_assigned,
      COALESCE(cs.leads_contacted,0) AS leads_contacted,
      COALESCE(cs.qualified_leads,0) AS qualified_leads,
      COALESCE(vs.viewings_arranged,0) AS viewings_arranged,
      COALESCE(vs.viewings_completed,0) AS viewings_completed,
      COALESCE(cs.converted_leads,0) AS converted_leads,
      COALESCE(cs.lost_leads,0) AS lost_leads,
      COALESCE(fs.overdue_followups,0) AS overdue_followups
    FROM agent_profiles ap
    LEFT JOIN contact_stats cs ON cs.agent_user_id = ap.user_id
    LEFT JOIN viewing_stats vs ON vs.profile_id = ap.profile_id
    LEFT JOIN followup_stats fs ON fs.agent_user_id = ap.user_id
  ) t;
  RETURN v;
END;
$$;

-- WhatsApp / AI performance (based on available logs)
CREATE OR REPLACE FUNCTION analytics_comms_breakdown(
  p_account_id UUID,
  p_start TIMESTAMPTZ,
  p_end TIMESTAMPTZ
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v JSONB;
BEGIN
  PERFORM analytics_assert_member(p_account_id);
  SELECT jsonb_build_object(
    'incoming_conversations', (
      SELECT COUNT(*)::int FROM conversations c
      WHERE c.account_id=p_account_id AND c.created_at>=p_start AND c.created_at<p_end
    ),
    'incoming_messages', (
      SELECT COUNT(*)::int FROM messages m
      JOIN conversations c ON c.id = m.conversation_id
      WHERE c.account_id=p_account_id AND m.created_at>=p_start AND m.created_at<p_end
        AND m.sender_type='customer'
    ),
    'outbound_messages', (
      SELECT COUNT(*)::int FROM messages m
      JOIN conversations c ON c.id = m.conversation_id
      WHERE c.account_id=p_account_id AND m.created_at>=p_start AND m.created_at<p_end
        AND m.sender_type IN ('agent','bot')
    ),
    'ai_bot_messages', (
      SELECT COUNT(*)::int FROM messages m
      JOIN conversations c ON c.id = m.conversation_id
      WHERE c.account_id=p_account_id AND m.created_at>=p_start AND m.created_at<p_end
        AND m.sender_type='bot'
    ),
    'human_agent_messages', (
      SELECT COUNT(*)::int FROM messages m
      JOIN conversations c ON c.id = m.conversation_id
      WHERE c.account_id=p_account_id AND m.created_at>=p_start AND m.created_at<p_end
        AND m.sender_type='agent'
    ),
    'failed_outbound_messages', (
      SELECT COUNT(*)::int FROM messages m
      JOIN conversations c ON c.id = m.conversation_id
      WHERE c.account_id=p_account_id AND m.created_at>=p_start AND m.created_at<p_end
        AND m.sender_type IN ('agent','bot') AND m.status='failed'
    ),
    'conversations_with_ai_reply', (
      SELECT COUNT(DISTINCT m.conversation_id)::int FROM messages m
      JOIN conversations c ON c.id = m.conversation_id
      WHERE c.account_id=p_account_id AND m.created_at>=p_start AND m.created_at<p_end
        AND m.sender_type='bot'
    ),
    'conversations_with_human_reply', (
      SELECT COUNT(DISTINCT m.conversation_id)::int FROM messages m
      JOIN conversations c ON c.id = m.conversation_id
      WHERE c.account_id=p_account_id AND m.created_at>=p_start AND m.created_at<p_end
        AND m.sender_type='agent'
    ),
    'ai_tool_executions', (
      SELECT COUNT(*)::int FROM ai_tool_executions t
      WHERE t.account_id=p_account_id AND t.created_at>=p_start AND t.created_at<p_end
    ),
    'ai_tool_failures', (
      SELECT COUNT(*)::int FROM ai_tool_executions t
      WHERE t.account_id=p_account_id AND t.created_at>=p_start AND t.created_at<p_end
        AND t.success=false
    ),
    'property_recommendations', (
      SELECT COUNT(*)::int FROM ai_tool_executions t
      WHERE t.account_id=p_account_id AND t.created_at>=p_start AND t.created_at<p_end
        AND t.tool_name IN ('search_properties','recommend_properties')
    )
  ) INTO v;
  RETURN v;
END;
$$;

GRANT EXECUTE ON FUNCTION analytics_assert_member(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION analytics_assert_admin(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION analytics_overview(UUID, TIMESTAMPTZ, TIMESTAMPTZ, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION analytics_property_breakdown(UUID, TIMESTAMPTZ, TIMESTAMPTZ) TO authenticated;
GRANT EXECUTE ON FUNCTION analytics_lead_breakdown(UUID, TIMESTAMPTZ, TIMESTAMPTZ, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION analytics_viewing_breakdown(UUID, TIMESTAMPTZ, TIMESTAMPTZ) TO authenticated;
GRANT EXECUTE ON FUNCTION analytics_agent_performance(UUID, TIMESTAMPTZ, TIMESTAMPTZ) TO authenticated;
GRANT EXECUTE ON FUNCTION analytics_comms_breakdown(UUID, TIMESTAMPTZ, TIMESTAMPTZ) TO authenticated;
