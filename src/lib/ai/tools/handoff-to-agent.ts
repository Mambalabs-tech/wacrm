import type { AiTool } from './types'
import { buildHandoffSummary } from '../handoff'

export const handoffToAgentTool: AiTool = {
  name: 'handoff_to_agent',
  definition: {
    name: 'handoff_to_agent',
    description:
      'Hand the conversation over to a human agent. Use when the customer asks for a human/agent, when you cannot confidently answer, when a booking/viewing needs human confirmation, or when the request is outside available inventory/policy. This disables AI auto-reply for the conversation.',
    parameters: {
      type: 'object',
      properties: {
        reason: { type: 'string', description: 'Short internal reason for the handoff.' },
      },
      additionalProperties: false,
    },
  },
  async execute(ctx, args) {
    const a = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>
    const reason = typeof a.reason === 'string' ? a.reason.trim().slice(0, 300) : ''

    // Read conversation for current state/summary context.
    const { data: conv, error: convErr } = await ctx.db
      .from('conversations')
      .select('id, account_id, ai_autoreply_disabled, ai_handoff_summary, assigned_agent_id')
      .eq('id', ctx.conversationId)
      .eq('account_id', ctx.accountId)
      .maybeSingle()
    if (convErr) throw convErr
    if (!conv) return { ok: false, error: 'Conversation not found.' }

    // Load configured handoff target (existing behavior).
    const { data: cfg } = await ctx.db
      .from('ai_configs')
      .select('handoff_agent_id')
      .eq('account_id', ctx.accountId)
      .maybeSingle()

    const summaryBase = buildHandoffSummary({
      messages: [{ role: 'user', content: reason || 'Customer requested human assistance.' }],
      replyCount: ctx.replyCount,
    })
    const summary = reason ? `${summaryBase} Reason: ${reason}` : summaryBase

    const { error: updErr } = await ctx.db
      .from('conversations')
      .update({
        ai_autoreply_disabled: true,
        ai_handoff_summary: summary,
      })
      .eq('id', ctx.conversationId)
      .eq('account_id', ctx.accountId)
    if (updErr) throw updErr

    const handoffAgentId = (cfg as any)?.handoff_agent_id ?? null
    let assignedTo: string | null = null
    if (handoffAgentId && !conv.assigned_agent_id) {
      const { data: assigned } = await ctx.db
        .from('conversations')
        .update({ assigned_agent_id: handoffAgentId })
        .eq('id', ctx.conversationId)
        .eq('account_id', ctx.accountId)
        .is('assigned_agent_id', null)
        .select('assigned_agent_id')
        .maybeSingle()
      assignedTo = (assigned as any)?.assigned_agent_id ?? null
    }

    return {
      ok: true,
      data: {
        handed_off: true,
        already_disabled: !!conv.ai_autoreply_disabled,
        assigned_to: assignedTo ?? (conv.assigned_agent_id as string | null),
      },
    }
  },
}
