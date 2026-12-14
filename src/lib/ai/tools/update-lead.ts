import type { AiTool } from './types'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function cleanStr(v: unknown, max: number): string | undefined {
  if (v === undefined || v === null) return undefined
  if (typeof v !== 'string') return undefined
  const s = v.trim()
  if (!s) return undefined
  return s.slice(0, max)
}

export const updateLeadTool: AiTool = {
  name: 'update_lead',
  definition: {
    name: 'update_lead',
    description:
      'Update the current customer/lead contact record with confirmed details (name, email, company). Only updates the contact for this conversation. Use only when the customer provides the information.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Customer name.' },
        email: { type: 'string', description: 'Customer email address.' },
        company: { type: 'string', description: 'Customer company name.' },
      },
      additionalProperties: false,
    },
  },
  async execute(ctx, args) {
    const a = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>
    const name = cleanStr(a.name, 200)
    const email = cleanStr(a.email, 254)
    const company = cleanStr(a.company, 200)

    if (name === undefined && email === undefined && company === undefined) {
      return { ok: false, error: 'No valid non-empty fields to update.' }
    }
    if (email && !EMAIL_RE.test(email)) {
      return { ok: false, error: 'Invalid email address.' }
    }

    // Ensure contact belongs to this account (account-scoped authorization).
    const { data: contact, error: findErr } = await ctx.db
      .from('contacts')
      .select('id, account_id, name, email, company')
      .eq('id', ctx.contactId)
      .eq('account_id', ctx.accountId)
      .maybeSingle()
    if (findErr) throw findErr
    if (!contact) return { ok: false, error: 'Contact not found.' }

    const update: Record<string, unknown> = {}
    if (name !== undefined) update.name = name
    if (email !== undefined) update.email = email
    if (company !== undefined) update.company = company

    const { error: updErr } = await ctx.db
      .from('contacts')
      .update(update)
      .eq('id', ctx.contactId)
      .eq('account_id', ctx.accountId)
    if (updErr) throw updErr

    return { ok: true, data: { updated: Object.keys(update), contact_id: ctx.contactId } }
  },
}
