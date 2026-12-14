-- ============================================================
-- 072_ai_tool_executions.sql — AI agent tool execution log
-- ============================================================
-- Additive. Records server-side AI tool calls for audit/debugging.
-- No secrets or raw provider credentials are stored.

CREATE TABLE IF NOT EXISTS ai_tool_executions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  contact_id      UUID REFERENCES contacts(id) ON DELETE SET NULL,
  tool_name       TEXT NOT NULL,
  input           JSONB NOT NULL DEFAULT '{}'::jsonb,
  output          JSONB,
  status          TEXT NOT NULL CHECK (status IN ('ok', 'error')),
  error_message   TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_tool_exec_account_created
  ON ai_tool_executions(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_tool_exec_conversation
  ON ai_tool_executions(conversation_id, created_at DESC);

ALTER TABLE ai_tool_executions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ai_tool_executions_select ON ai_tool_executions;
CREATE POLICY ai_tool_executions_select ON ai_tool_executions FOR SELECT
  USING (is_account_member(account_id));

-- Inserts happen from trusted server code (service role / server actions).
-- No direct client insert policy.
