-- ============================================================
-- 070_properties.sql — real-estate property inventory (Phase 1)
--
-- Adds the account-scoped property catalogue and its media rows.
-- This is additive: no existing table, policy, or storage bucket is
-- modified, and the WhatsApp / AI / CRM code paths are untouched.
--
-- Tenancy follows the post-017 model exactly:
--   * `account_id` is the isolation key on both tables.
--   * Reads use `is_account_member(account_id)` (any member).
--   * Writes use `is_account_member(account_id, 'agent')`.
--   * Hard deletes use `is_account_member(account_id, 'admin')` —
--     the app additionally requires an admin role before it deletes
--     a property (see src/app/api/properties/[id]/route.ts).
--
-- Cross-account integrity is enforced structurally, not just in the
-- app: property_media references properties on the composite key
-- `(property_id, account_id)`, so a media row can never point at a
-- property in another account. A trigger additionally checks that
-- `assigned_agent_id` and `owner_contact_id` belong to the same
-- account, and that `storage_path` lives under
-- `account-<account_id>/<property_id>/`.
--
-- Media stays private: the bucket is created with `public = FALSE`
-- and is read through the existing `/api/media/<bucket>/<path>`
-- proxy (src/app/api/media/[bucket]/[...path]/route.ts), which
-- signs short-lived URLs after an account-ownership check.
--
-- Idempotent — safe to run more than once.
-- ============================================================

-- ============================================================
-- 1. PROPERTIES
-- ============================================================
CREATE TABLE IF NOT EXISTS properties (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id        UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- Author / audit only. Never used for tenancy.
  created_by        UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  -- Optional agent assignment. Same shape as deals.assigned_to.
  assigned_agent_id UUID REFERENCES profiles(id) ON DELETE SET NULL,
  title             TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  description       TEXT,
  listing_type      TEXT NOT NULL CHECK (listing_type IN ('rent', 'sale')),
  property_type     TEXT NOT NULL CHECK (property_type IN ('apartment', 'house', 'land', 'commercial')),
  status            TEXT NOT NULL DEFAULT 'available'
                      CHECK (status IN ('draft', 'available', 'reserved', 'sold', 'rented', 'off_market')),
  -- NULL is deliberate: "price on request" is a real listing state.
  price             NUMERIC(14, 2) CHECK (price IS NULL OR price >= 0),
  currency          TEXT NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  service_charge    NUMERIC(14, 2) CHECK (service_charge IS NULL OR service_charge >= 0),
  deposit           NUMERIC(14, 2) CHECK (deposit IS NULL OR deposit >= 0),
  bedrooms          INTEGER CHECK (bedrooms IS NULL OR bedrooms >= 0),
  -- numeric so half-baths (1.5) remain representable.
  bathrooms         NUMERIC(4, 1) CHECK (bathrooms IS NULL OR bathrooms >= 0),
  size_sqm          NUMERIC(10, 2) CHECK (size_sqm IS NULL OR size_sqm >= 0),
  area              TEXT,
  address           TEXT,
  latitude          DOUBLE PRECISION CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
  longitude         DOUBLE PRECISION CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180),
  -- Amenities list, e.g. ["parking", "borehole", "gym"]. Array-shaped
  -- so filtering by feature stays simple; JSONB so the shape can grow.
  features          JSONB NOT NULL DEFAULT '[]'::jsonb
                      CHECK (jsonb_typeof(features) = 'array'),
  available_from    DATE,
  owner_contact_id  UUID REFERENCES contacts(id) ON DELETE SET NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Required by the composite FK from property_media. Also lets any
  -- future child table reuse the same structural guard.
  UNIQUE (id, account_id),
  -- Full-text search over the human-readable listing fields. Kept as a
  -- generated column so it is always in sync and needs no app write.
  search_vector     TSVECTOR GENERATED ALWAYS AS (
    to_tsvector(
      'simple',
      coalesce(title, '') || ' ' ||
      coalesce(description, '') || ' ' ||
      coalesce(address, '') || ' ' ||
      coalesce(area, '')
    )
  ) STORED
);

CREATE INDEX IF NOT EXISTS idx_properties_account_status
  ON properties(account_id, status);
CREATE INDEX IF NOT EXISTS idx_properties_account_listing_type
  ON properties(account_id, listing_type);
CREATE INDEX IF NOT EXISTS idx_properties_account_property_type
  ON properties(account_id, property_type);
CREATE INDEX IF NOT EXISTS idx_properties_account_price
  ON properties(account_id, price);
CREATE INDEX IF NOT EXISTS idx_properties_account_area
  ON properties(account_id, lower(area));
CREATE INDEX IF NOT EXISTS idx_properties_account_created
  ON properties(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_properties_search_vector
  ON properties USING GIN (search_vector);

ALTER TABLE properties ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS properties_select ON properties;
DROP POLICY IF EXISTS properties_insert ON properties;
DROP POLICY IF EXISTS properties_update ON properties;
DROP POLICY IF EXISTS properties_delete ON properties;
CREATE POLICY properties_select ON properties FOR SELECT
  USING (is_account_member(account_id));
CREATE POLICY properties_insert ON properties FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY properties_update ON properties FOR UPDATE
  USING (is_account_member(account_id, 'agent'));
CREATE POLICY properties_delete ON properties FOR DELETE
  USING (is_account_member(account_id, 'admin'));

DROP TRIGGER IF EXISTS set_updated_at ON properties;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON properties
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- 2. PROPERTY MEDIA
--
-- `storage_path` is a bucket object path, never a public URL:
--   account-<account_id>/<property_id>/<timestamp>-<basename>.<ext>
-- Private-bucket reads go through the media proxy, so the raw path is
-- safe to store and cheap to sign.
-- ============================================================
CREATE TABLE IF NOT EXISTS property_media (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  property_id  UUID NOT NULL,
  storage_path TEXT NOT NULL CHECK (char_length(storage_path) BETWEEN 1 AND 500),
  kind         TEXT NOT NULL DEFAULT 'image' CHECK (kind IN ('image', 'video', 'document')),
  position     INTEGER NOT NULL DEFAULT 0 CHECK (position >= 0),
  alt_text     TEXT CHECK (alt_text IS NULL OR char_length(alt_text) <= 300),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Composite FK: a media row's account and property must agree.
  -- This is the structural half of the cross-account guard; the
  -- trigger below covers the storage path.
  FOREIGN KEY (property_id, account_id)
    REFERENCES properties(id, account_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_property_media_property
  ON property_media(property_id, position);
CREATE INDEX IF NOT EXISTS idx_property_media_account
  ON property_media(account_id);

ALTER TABLE property_media ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS property_media_select ON property_media;
DROP POLICY IF EXISTS property_media_insert ON property_media;
DROP POLICY IF EXISTS property_media_update ON property_media;
DROP POLICY IF EXISTS property_media_delete ON property_media;
CREATE POLICY property_media_select ON property_media FOR SELECT
  USING (is_account_member(account_id));
CREATE POLICY property_media_insert ON property_media FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY property_media_update ON property_media FOR UPDATE
  USING (is_account_member(account_id, 'agent'));
CREATE POLICY property_media_delete ON property_media FOR DELETE
  USING (is_account_member(account_id, 'agent'));

-- ============================================================
-- 3. SAME-ACCOUNT REFERENCES + STORAGE-PATH GUARD
-- ============================================================
CREATE OR REPLACE FUNCTION public.enforce_property_account_refs()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.assigned_agent_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM profiles p
    WHERE p.id = NEW.assigned_agent_id
      AND p.account_id = NEW.account_id
  ) THEN
    RAISE EXCEPTION 'assigned_agent_id % is not a member of account %',
      NEW.assigned_agent_id, NEW.account_id
      USING ERRCODE = '23514';
  END IF;

  IF NEW.owner_contact_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM contacts c
    WHERE c.id = NEW.owner_contact_id
      AND c.account_id = NEW.account_id
  ) THEN
    RAISE EXCEPTION 'owner_contact_id % is not in account %',
      NEW.owner_contact_id, NEW.account_id
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION public.enforce_property_account_refs() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.enforce_property_account_refs() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS properties_enforce_account_refs ON properties;
CREATE TRIGGER properties_enforce_account_refs
  BEFORE INSERT OR UPDATE OF account_id, assigned_agent_id, owner_contact_id ON properties
  FOR EACH ROW EXECUTE FUNCTION public.enforce_property_account_refs();

CREATE OR REPLACE FUNCTION public.enforce_property_media_path()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  expected_prefix TEXT;
BEGIN
  expected_prefix := 'account-' || NEW.account_id::text || '/' || NEW.property_id::text || '/';

  -- A media row must point into its own property's folder. This blocks
  -- attaching another account's (or another property's) object, even
  -- when the caller can write the row.
  IF NOT starts_with(NEW.storage_path, expected_prefix) THEN
    RAISE EXCEPTION 'storage_path must start with %', expected_prefix
      USING ERRCODE = '23514';
  END IF;

  IF NEW.storage_path LIKE '%..%' THEN
    RAISE EXCEPTION 'storage_path must not contain path traversal'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION public.enforce_property_media_path() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.enforce_property_media_path() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS property_media_enforce_path ON property_media;
CREATE TRIGGER property_media_enforce_path
  BEFORE INSERT OR UPDATE OF account_id, property_id, storage_path ON property_media
  FOR EACH ROW EXECUTE FUNCTION public.enforce_property_media_path();

-- ============================================================
-- 4. EXPLICIT GRANTS
--
-- Migration 064 sets default privileges for the postgres role, but
-- spelling the grants out keeps this migration correct on projects
-- where migrations run under a different role.
-- ============================================================
GRANT SELECT, INSERT, UPDATE, DELETE ON properties TO authenticated;
GRANT ALL ON properties TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON property_media TO authenticated;
GRANT ALL ON property_media TO service_role;

-- ============================================================
-- 5. PRIVATE PROPERTY-MEDIA BUCKET
--
-- Path convention matches the rest of the app:
--   account-<account_id>/<property_id>/<timestamp>-<basename>.<ext>
--
-- Reads are account-member-only. Writes are agent+ only. The API
-- uploads through the service-role client (after its own role check),
-- so these policies are defense in depth for any direct client path.
-- ============================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'property-media',
  'property-media',
  FALSE,
  16777216, -- 16 MB
  ARRAY[
    'image/png', 'image/jpeg', 'image/webp', 'image/avif',
    'video/mp4',
    'application/pdf'
  ]
)
ON CONFLICT (id) DO UPDATE
SET
  public = FALSE,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Members can read property media" ON storage.objects;
CREATE POLICY "Members can read property media"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'property-media'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Agents can upload property media" ON storage.objects;
CREATE POLICY "Agents can upload property media"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'property-media'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
        AND p.account_role IN ('owner', 'admin', 'agent')
    )
  );

DROP POLICY IF EXISTS "Agents can update property media" ON storage.objects;
CREATE POLICY "Agents can update property media"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'property-media'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
        AND p.account_role IN ('owner', 'admin', 'agent')
    )
  );

DROP POLICY IF EXISTS "Agents can delete property media" ON storage.objects;
CREATE POLICY "Agents can delete property media"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'property-media'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
        AND p.account_role IN ('owner', 'admin', 'agent')
    )
  );

-- ============================================================
-- 6. MEMBERSHIP INTEGRITY — INCLUDE PROPERTIES IN THE
--    redeem_invitation DATA GUARD
--
-- redeem_invitation (latest definition: migration 047) refuses to
-- delete the caller's old account when that account still holds
-- domain data, so joining another account can never silently destroy
-- records. The inventory added above is domain data too, so the
-- function is redefined here with `properties` and `property_media`
-- in the guard. Replacing a function is additive: no existing table
-- or policy changes.
-- ============================================================
CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_other_members BOOLEAN;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id
  FOR UPDATE OF p, a;

  IF v_old_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id
      AND user_id <> v_caller_id
  ) INTO v_has_other_members;

  IF v_has_other_members THEN
    RAISE EXCEPTION 'Your account has other members; remove them or transfer ownership before joining another account'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_logs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_pending_executions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flow_runs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM deals WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM api_keys WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM webhook_endpoints WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM quick_replies WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM notifications WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_documents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_chunks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_usage_log WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM properties WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM property_media WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

ALTER FUNCTION public.redeem_invitation(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO authenticated;
