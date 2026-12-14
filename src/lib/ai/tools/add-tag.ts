import type { AiTool } from './types'
import { addContactTagAndDispatch } from '@/lib/contacts/tag-events'

async function resolveTagId(
  db: import('@supabase/supabase-js').SupabaseClient,
  accountId: string,
  tagName: string,
): Promise<string> {
  const name = tagName.trim()
  const key = name.toLowerCase()

  const { data: existing, error: findErr } = await db
    .from('tags')
    .select('id, name')
    .eq('account_id', accountId)
    .ilike('name', name)
    .limit(20)

  if (findErr) throw findErr
  const match = (existing ?? []).find((t: any) => String(t.name).trim().toLowerCase() === key)
  if (match?.id) return match.id as string

  const { data: created, error: insErr } = await db
    .from('tags')
    .insert({ account_id: accountId, name })
    .select('id')
    .single()

  if (!insErr && created?.id) return created.id as string

  // Race: re-read.
  const { data: raced } = await db
    .from('tags')
    .select('id, name')
    .eq('account_id', accountId)
    .ilike('name', name)
    .limit(20)
  const racedMatch = (raced ?? []).find((t: any) => String(t.name).trim().toLowerCase() === key)
  if (racedMatch?.id) return racedMatch.id as string

  throw insErr ?? new Error('Failed to resolve tag')
}

export const addTagTool: AiTool = {
  name: 'add_tag',
  definition: {
    name: 'add_tag',
    description:
      'Add a tag to the current customer/lead contact. Use for preferences or lifecycle labels (e.g. "2-bedroom", "kilimani", "budget-100k", "viewing-requested"). Idempotent.',
    parameters: {
      type: 'object',
      properties: {
        tag: { type: 'string', description: 'Tag name to add.' },
      },
      required: ['tag'],
      additionalProperties: false,
    },
  },
  async execute(ctx, args) {
    const a = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>
    const tagName = typeof a.tag === 'string' ? a.tag.trim() : ''
    if (!tagName) return { ok: false, error: 'tag is required.' }
    if (tagName.length > 80) return { ok: false, error: 'tag is too long.' }

    // Ensure contact belongs to account.
    const { data: contact, error: contactErr } = await ctx.db
      .from('contacts')
      .select('id')
      .eq('id', ctx.contactId)
      .eq('account_id', ctx.accountId)
      .maybeSingle()
    if (contactErr) throw contactErr
    if (!contact) return { ok: false, error: 'Contact not found.' }

    const tagId = await resolveTagId(ctx.db, ctx.accountId, tagName)
    const result = await addContactTagAndDispatch({
      db: ctx.db,
      accountId: ctx.accountId,
      contactId: ctx.contactId,
      tagId,
      context: { conversation_id: ctx.conversationId, vars: { source: 'ai_agent' } },
    })

    return { ok: true, data: { tag: tagName, tag_id: tagId, ...result } }
  },
}
