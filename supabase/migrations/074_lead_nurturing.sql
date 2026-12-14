-- ============================================================
-- Lead nurturing / follow-ups / saved searches (Phase 5)
-- ============================================================
-- Additive migration. Reuses existing contacts, properties,
-- conversations, automations, and WhatsApp infrastructure.

-- Extend contacts with lead profile fields (preserve existing data).
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS lead_status TEXT NOT NULL DEFAULT 'new'
  CHECK (lead_status IN ('new','contacted','qualified','interested','viewing_scheduled','negotiating','converted','lost','inactive'));
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS preferred_location TEXT;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS budget_min NUMERIC;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS budget_max NUMERIC;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS preferred_listing_type TEXT CHECK (preferred_listing_type IN ('rent','sale'));
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS preferred_property_type TEXT;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS preferred_bedrooms INTEGER;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS preferred_bathrooms NUMERIC;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS preferred_amenities TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS timeline TEXT;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS preferred_contact_method TEXT;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS assigned_agent_id UUID REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS last_interaction_at TIMESTAMPTZ;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS next_follow_up_at TIMESTAMPTZ;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS marketing_opt_in BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS marketing_opted_out_at TIMESTAMPTZ;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS lead_notes TEXT;

CREATE INDEX IF NOT EXISTS idx_contacts_account_lead_status ON contacts(account_id, lead_status);
CREATE INDEX IF NOT EXISTS idx_contacts_account_next_follow_up ON contacts(account_id, next_follow_up_at) WHERE next_follow_up_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_contacts_account_last_interaction ON contacts(account_id, last_interaction_at);

-- Saved property searches / preferences.
CREATE TABLE IF NOT EXISTS saved_searches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL,
  name TEXT,
  location TEXT,
  listing_type TEXT CHECK (listing_type IN ('rent','sale')),
  property_type TEXT,
  min_price NUMERIC,
  max_price NUMERIC,
  bedrooms INTEGER,
  bathrooms NUMERIC,
  amenities TEXT[] NOT NULL DEFAULT '{}',
  is_active BOOLEAN NOT NULL DEFAULT true,
  marketing_consent BOOLEAN NOT NULL DEFAULT false,
  last_notified_at TIMESTAMPTZ,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT saved_searches_contact_same_account_fkey
    FOREIGN KEY (contact_id, account_id) REFERENCES contacts(id, account_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_saved_searches_account_active ON saved_searches(account_id, is_active);
CREATE INDEX IF NOT EXISTS idx_saved_searches_contact ON saved_searches(contact_id, is_active);

ALTER TABLE saved_searches ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "saved_searches_select" ON saved_searches;
DROP POLICY IF EXISTS "saved_searches_insert" ON saved_searches;
DROP POLICY IF EXISTS "saved_searches_update" ON saved_searches;
DROP POLICY IF EXISTS "saved_searches_delete" ON saved_searches;
CREATE POLICY "saved_searches_select" ON saved_searches FOR SELECT USING (is_account_member(account_id, 'viewer'));
CREATE POLICY "saved_searches_insert" ON saved_searches FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY "saved_searches_update" ON saved_searches FOR UPDATE USING (is_account_member(account_id, 'agent')) WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY "saved_searches_delete" ON saved_searches FOR DELETE USING (is_account_member(account_id, 'admin'));
REVOKE ALL ON saved_searches FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON saved_searches TO authenticated;

DROP TRIGGER IF EXISTS update_saved_searches_updated_at ON saved_searches;
CREATE TRIGGER update_saved_searches_updated_at BEFORE UPDATE ON saved_searches FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Follow-up tasks / workflows.
CREATE TABLE IF NOT EXISTS follow_ups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL,
  property_id UUID,
  viewing_id UUID REFERENCES viewings(id) ON DELETE SET NULL,
  assigned_agent_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  kind TEXT NOT NULL DEFAULT 'manual'
    CHECK (kind IN ('new_enquiry','interested','after_viewing','inactive','viewing_reminder','manual','property_match')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','processing','sent','completed','cancelled','failed','skipped')),
  due_at TIMESTAMPTZ NOT NULL,
  channel TEXT NOT NULL DEFAULT 'whatsapp' CHECK (channel IN ('whatsapp','internal')),
  message_template TEXT,
  ai_prompt_context JSONB NOT NULL DEFAULT '{}'::jsonb,
  generated_message TEXT,
  last_error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  sent_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT follow_ups_contact_same_account_fkey
    FOREIGN KEY (contact_id, account_id) REFERENCES contacts(id, account_id) ON DELETE CASCADE,
  CONSTRAINT follow_ups_property_same_account_fkey
    FOREIGN KEY (property_id, account_id) REFERENCES properties(id, account_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_follow_ups_account_due ON follow_ups(account_id, status, due_at ASC);
CREATE INDEX IF NOT EXISTS idx_follow_ups_due_pending ON follow_ups(status, due_at ASC) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_follow_ups_contact ON follow_ups(contact_id, due_at DESC);
CREATE INDEX IF NOT EXISTS idx_follow_ups_agent ON follow_ups(assigned_agent_id, status, due_at ASC) WHERE assigned_agent_id IS NOT NULL;

ALTER TABLE follow_ups ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "follow_ups_select" ON follow_ups;
DROP POLICY IF EXISTS "follow_ups_insert" ON follow_ups;
DROP POLICY IF EXISTS "follow_ups_update" ON follow_ups;
DROP POLICY IF EXISTS "follow_ups_delete" ON follow_ups;
CREATE POLICY "follow_ups_select" ON follow_ups FOR SELECT USING (is_account_member(account_id, 'viewer'));
CREATE POLICY "follow_ups_insert" ON follow_ups FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY "follow_ups_update" ON follow_ups FOR UPDATE USING (is_account_member(account_id, 'agent')) WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY "follow_ups_delete" ON follow_ups FOR DELETE USING (is_account_member(account_id, 'admin'));
REVOKE ALL ON follow_ups FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON follow_ups TO authenticated;

DROP TRIGGER IF EXISTS update_follow_ups_updated_at ON follow_ups;
CREATE TRIGGER update_follow_ups_updated_at BEFORE UPDATE ON follow_ups FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Delivery/alert dedupe log for property-match alerts.
CREATE TABLE IF NOT EXISTS property_alert_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  saved_search_id UUID NOT NULL REFERENCES saved_searches(id) ON DELETE CASCADE,
  property_id UUID NOT NULL,
  contact_id UUID NOT NULL,
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent','failed','skipped')),
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT property_alert_deliveries_property_same_account_fkey
    FOREIGN KEY (property_id, account_id) REFERENCES properties(id, account_id) ON DELETE CASCADE,
  CONSTRAINT property_alert_deliveries_contact_same_account_fkey
    FOREIGN KEY (contact_id, account_id) REFERENCES contacts(id, account_id) ON DELETE CASCADE,
  UNIQUE (saved_search_id, property_id)
);

CREATE INDEX IF NOT EXISTS idx_property_alert_deliveries_account ON property_alert_deliveries(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_property_alert_deliveries_contact ON property_alert_deliveries(contact_id, created_at DESC);

ALTER TABLE property_alert_deliveries ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "property_alert_deliveries_select" ON property_alert_deliveries;
CREATE POLICY "property_alert_deliveries_select" ON property_alert_deliveries FOR SELECT USING (is_account_member(account_id, 'viewer'));
REVOKE ALL ON property_alert_deliveries FROM anon, authenticated;
GRANT SELECT ON property_alert_deliveries TO authenticated;

-- Scheduler config (simple per-account; single row per account).
CREATE TABLE IF NOT EXISTS nurturing_settings (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  followups_enabled BOOLEAN NOT NULL DEFAULT true,
  inactive_days INTEGER NOT NULL DEFAULT 14 CHECK (inactive_days > 0 AND inactive_days <= 365),
  new_enquiry_delay_hours INTEGER NOT NULL DEFAULT 2 CHECK (new_enquiry_delay_hours >= 0 AND new_enquiry_delay_hours <= 720),
  interested_delay_hours INTEGER NOT NULL DEFAULT 24 CHECK (interested_delay_hours >= 0 AND interested_delay_hours <= 720),
  post_viewing_delay_hours INTEGER NOT NULL DEFAULT 2 CHECK (post_viewing_delay_hours >= 0 AND post_viewing_delay_hours <= 720),
  max_followups_per_contact_per_week INTEGER NOT NULL DEFAULT 2 CHECK (max_followups_per_contact_per_week > 0 AND max_followups_per_contact_per_week <= 20),
  tone TEXT NOT NULL DEFAULT 'professional' CHECK (tone IN ('professional','friendly','casual')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE nurturing_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "nurturing_settings_select" ON nurturing_settings;
DROP POLICY IF EXISTS "nurturing_settings_insert" ON nurturing_settings;
DROP POLICY IF EXISTS "nurturing_settings_update" ON nurturing_settings;
CREATE POLICY "nurturing_settings_select" ON nurturing_settings FOR SELECT USING (is_account_member(account_id, 'viewer'));
CREATE POLICY "nurturing_settings_insert" ON nurturing_settings FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY "nurturing_settings_update" ON nurturing_settings FOR UPDATE USING (is_account_member(account_id, 'admin')) WITH CHECK (is_account_member(account_id, 'admin'));
REVOKE ALL ON nurturing_settings FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON nurturing_settings TO authenticated;

DROP TRIGGER IF EXISTS update_nurturing_settings_updated_at ON nurturing_settings;
CREATE TRIGGER update_nurturing_settings_updated_at BEFORE UPDATE ON nurturing_settings FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Lead activity history.
CREATE TABLE IF NOT EXISTS lead_activities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL,
  property_id UUID,
  viewing_id UUID REFERENCES viewings(id) ON DELETE SET NULL,
  follow_up_id UUID REFERENCES follow_ups(id) ON DELETE SET NULL,
  actor_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT lead_activities_contact_same_account_fkey
    FOREIGN KEY (contact_id, account_id) REFERENCES contacts(id, account_id) ON DELETE CASCADE,
  CONSTRAINT lead_activities_property_same_account_fkey
    FOREIGN KEY (property_id, account_id) REFERENCES properties(id, account_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_lead_activities_account_created ON lead_activities(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_lead_activities_contact_created ON lead_activities(contact_id, created_at DESC);

ALTER TABLE lead_activities ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "lead_activities_select" ON lead_activities;
DROP POLICY IF EXISTS "lead_activities_insert" ON lead_activities;
CREATE POLICY "lead_activities_select" ON lead_activities FOR SELECT USING (is_account_member(account_id, 'viewer'));
CREATE POLICY "lead_activities_insert" ON lead_activities FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
REVOKE ALL ON lead_activities FROM anon, authenticated;
GRANT SELECT, INSERT ON lead_activities TO authenticated;
