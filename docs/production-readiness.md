# Production Readiness (Phase 7)

## Target deployment
- Intended deployment environment: **Cloudflare** (per project instruction).
- This repo is a Next.js 16 App Router app (`next build` / Node runtime routes). Deploying to Cloudflare may require an approved adapter/runtime choice (for example OpenNext for Cloudflare). **No hosting migration or adapter dependency was added in this phase.**

## Required environment variables (minimum)
- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `META_APP_SECRET` (Meta webhook signature verification; fail-closed)
- `META_VERIFY_TOKEN` (Meta webhook verification)
- WhatsApp/Meta credentials as configured by existing app (`WHATSAPP_*` / stored encrypted config)
- DeepSeek/AI provider credentials as configured by existing app (stored encrypted)
- Cron secrets: `AUTOMATION_CRON_SECRET` and/or `VIEWINGS_CRON_SECRET` and/or `NURTURING_CRON_SECRET` (or shared `CRON_SECRET`)

## Cron endpoints (secure)
- `GET /api/automations/cron`
- `GET /api/viewings/cron`
- `GET /api/nurturing/cron`
- Auth: `x-cron-secret: <secret>` or `Authorization: Bearer <secret>`.
- Configure Cloudflare Cron Triggers/external scheduler to call these endpoints over HTTPS with the secret.

## Backups / recovery (verify externally)
- Verify Supabase automated backups/PITR are enabled for the production project.
- Keep migration history in `supabase/migrations/` (source of truth).
- Store env secrets in Cloudflare/Supabase secret managers (not in repo).
- Property media is stored in Supabase Storage private buckets; verify bucket backup/recovery policy.
- Before schema changes: apply additive migrations, verify, then deploy app.

## Security notes
- Webhook signature verification is fail-closed when `META_APP_SECRET` is missing.
- Cron endpoints use timing-safe secret comparison.
- Analytics RPCs enforce account membership; agent performance is admin-only.
- AI/tool calls are server-side and constrained by existing tool registry/validation.
- Do not log API keys/tokens.

## Smoke test checklist
1. WhatsApp inbound webhook accepted only with valid signature.
2. AI reply generates and sends for eligible conversation.
3. Property search returns real inventory only.
4. Viewing request creates `requested` booking; agent confirms/reschedules/cancels/completes.
5. Viewing reminder cron sends inside 24h window only.
6. Nurturing cron schedules/processes due follow-ups; outside 24h window is skipped.
7. STOP/UNSUBSCRIBE opt-out marks contact opted out and cancels pending promotional follow-ups.
8. Analytics totals reconcile with DB records; exports are account-scoped.
