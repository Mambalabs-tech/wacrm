-- ============================================================
-- 071_ai_deepseek_provider.sql — DeepSeek as a first-class provider
-- ============================================================
-- Additive: existing OpenAI, Anthropic, and OpenAI-compatible rows are
-- unaffected. DeepSeek uses its own fixed official endpoint, so it does
-- NOT require `base_url` (the openai_compatible check still only applies
-- to that provider).

ALTER TABLE ai_configs
  DROP CONSTRAINT IF EXISTS ai_configs_provider_check;

ALTER TABLE ai_configs
  ADD CONSTRAINT ai_configs_provider_check
  CHECK (provider IN ('openai', 'anthropic', 'openai_compatible', 'deepseek'));

ALTER TABLE ai_usage_log
  DROP CONSTRAINT IF EXISTS ai_usage_log_provider_check;

ALTER TABLE ai_usage_log
  ADD CONSTRAINT ai_usage_log_provider_check
  CHECK (provider IN ('openai', 'anthropic', 'openai_compatible', 'deepseek'));
