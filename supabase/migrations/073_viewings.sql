-- ============================================================
-- Property viewing bookings / appointments (Phase 4)
-- ============================================================
-- Additive migration. The requested name was 071_viewings.sql, but
-- 071_ai_deepseek_provider.sql already exists; this uses the next
-- available migration number.

-- Composite-key anchors for same-account foreign keys.
ALTER TABLE contacts
  ADD CONSTRAINT contacts_id_account_id_key UNIQUE (id, account_id);

ALTER TABLE profiles
  ADD CONSTRAINT profiles_id_account_id_key UNIQUE (id, account_id);

ALTER TABLE profiles
  ADD CONSTRAINT profiles_user_id_account_id_key UNIQUE (user_id, account_id);

-- ============================================================
-- VIEWINGS
-- ============================================================
CREATE TABLE IF NOT EXISTS viewings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  property_id UUID NOT NULL,
  contact_id UUID NOT NULL,
  -- Assigned agent (profiles.user_id). Nullable until assigned.
  agent_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  scheduled_at TIMESTAMPTZ NOT NULL,
  duration_min INTEGER NOT NULL DEFAULT 30 CHECK (duration_min > 0 AND duration_min <= 1440),
  status TEXT NOT NULL DEFAULT 'requested'
    CHECK (status IN (
      'requested',
      'confirmed',
      'rescheduled',
      'completed',
      'cancelled',
      'no_show'
    )),
  notes TEXT,
  -- User who created the record (customer-request/system/agent action).
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT viewings_property_same_account_fkey
    FOREIGN KEY (property_id, account_id)
    REFERENCES properties (id, account_id)
    ON DELETE CASCADE,
  CONSTRAINT viewings_contact_same_account_fkey
    FOREIGN KEY (contact_id, account_id)
    REFERENCES contacts (id, account_id)
    ON DELETE CASCADE,
  CONSTRAINT viewings_agent_same_account_fkey
    FOREIGN KEY (agent_id, account_id)
    REFERENCES profiles (user_id, account_id)
    ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_viewings_account_scheduled
  ON viewings(account_id, scheduled_at DESC);
CREATE INDEX IF NOT EXISTS idx_viewings_account_status
  ON viewings(account_id, status, scheduled_at ASC);
CREATE INDEX IF NOT EXISTS idx_viewings_property
  ON viewings(property_id, scheduled_at ASC);
CREATE INDEX IF NOT EXISTS idx_viewings_contact
  ON viewings(contact_id, scheduled_at DESC);
CREATE INDEX IF NOT EXISTS idx_viewings_agent
  ON viewings(agent_id, scheduled_at ASC)
  WHERE agent_id IS NOT NULL;
-- Supports conflict/duplicate checks.
CREATE INDEX IF NOT EXISTS idx_viewings_agent_active_time
  ON viewings(account_id, agent_id, scheduled_at)
  WHERE agent_id IS NOT NULL AND status IN ('requested', 'confirmed', 'rescheduled');

ALTER TABLE viewings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "viewings_select" ON viewings;
DROP POLICY IF EXISTS "viewings_insert" ON viewings;
DROP POLICY IF EXISTS "viewings_update" ON viewings;
DROP POLICY IF EXISTS "viewings_delete" ON viewings;

CREATE POLICY "viewings_select" ON viewings FOR SELECT
  USING (is_account_member(account_id, 'viewer'));
CREATE POLICY "viewings_insert" ON viewings FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY "viewings_update" ON viewings FOR UPDATE
  USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY "viewings_delete" ON viewings FOR DELETE
  USING (is_account_member(account_id, 'admin'));

REVOKE ALL ON viewings FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON viewings TO authenticated;

DROP TRIGGER IF EXISTS update_viewings_updated_at ON viewings;
CREATE TRIGGER update_viewings_updated_at
  BEFORE UPDATE ON viewings
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- VIEWING REMINDERS (idempotent delivery tracking)
-- ============================================================
CREATE TABLE IF NOT EXISTS viewing_reminders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  viewing_id UUID NOT NULL REFERENCES viewings(id) ON DELETE CASCADE,
  -- Reminder offset, e.g. 1440 = 24h before, 60 = 1h before.
  minutes_before INTEGER NOT NULL CHECK (minutes_before > 0 AND minutes_before <= 10080),
  due_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'sent', 'failed', 'cancelled', 'skipped')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error TEXT,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (viewing_id, minutes_before)
);

CREATE INDEX IF NOT EXISTS idx_viewing_reminders_due
  ON viewing_reminders(status, due_at ASC)
  WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_viewing_reminders_viewing
  ON viewing_reminders(viewing_id, due_at ASC);
CREATE INDEX IF NOT EXISTS idx_viewing_reminders_account
  ON viewing_reminders(account_id, created_at DESC);

ALTER TABLE viewing_reminders ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "viewing_reminders_select" ON viewing_reminders;
DROP POLICY IF EXISTS "viewing_reminders_insert" ON viewing_reminders;
DROP POLICY IF EXISTS "viewing_reminders_update" ON viewing_reminders;
DROP POLICY IF EXISTS "viewing_reminders_delete" ON viewing_reminders;

CREATE POLICY "viewing_reminders_select" ON viewing_reminders FOR SELECT
  USING (is_account_member(account_id, 'viewer'));
CREATE POLICY "viewing_reminders_insert" ON viewing_reminders FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY "viewing_reminders_update" ON viewing_reminders FOR UPDATE
  USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY "viewing_reminders_delete" ON viewing_reminders FOR DELETE
  USING (is_account_member(account_id, 'admin'));

REVOKE ALL ON viewing_reminders FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON viewing_reminders TO authenticated;

DROP TRIGGER IF EXISTS update_viewing_reminders_updated_at ON viewing_reminders;
CREATE TRIGGER update_viewing_reminders_updated_at
  BEFORE UPDATE ON viewing_reminders
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- NOTIFICATIONS: allow viewing-related types (additive)
-- ============================================================
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN (
    'conversation_assigned',
    'viewing_requested',
    'viewing_confirmed',
    'viewing_rescheduled',
    'viewing_cancelled'
  ));
