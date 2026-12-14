import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/contacts/tag-events', () => ({
  addContactTagAndDispatch: vi.fn().mockResolvedValue({ added: true, dispatched: false }),
}))

import { executeAgentTool, getAgentToolDefinitions } from './registry'

function makeDb() {
  const calls: any[] = []
  const chain: any = {
    from: (table: string) => { calls.push({ table }); return chain },
    select: () => chain,
    insert: () => chain,
    update: () => chain,
    eq: () => chain,
    is: () => chain,
    ilike: () => chain,
    in: () => chain,
    gte: () => chain,
    lte: () => chain,
    contains: () => chain,
    textSearch: () => chain,
    order: () => chain,
    limit: () => chain,
    maybeSingle: async () => ({ data: null, error: null }),
    single: async () => ({ data: null, error: null }),
  }
  return { db: chain as any, calls }
}

describe('AI tool registry', () => {
  it('exposes the required allow-listed tools', () => {
    const names = getAgentToolDefinitions().map((t) => t.name).sort()
    expect(names).toEqual([
      'add_tag',
      'book_viewing',
      'get_property',
      'handoff_to_agent',
      'search_properties',
      'update_lead',
    ])
  })

  it('rejects unknown tools and logs the attempt', async () => {
    const { db } = makeDb()
    const result = await executeAgentTool(
      { db, accountId: 'acct1', conversationId: 'conv1', contactId: 'c1', replyCount: 0 },
      'drop_database',
      { sql: 'DROP TABLE properties' },
    )
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/Unknown tool/)
  })

  it('validates search_properties filters', async () => {
    const { db } = makeDb()
    const result = await executeAgentTool(
      { db, accountId: 'acct1', conversationId: 'conv1', contactId: 'c1', replyCount: 0 },
      'search_properties',
      { min_price: 500, max_price: 100 },
    )
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/min_price/)
  })

  it('validates get_property id', async () => {
    const { db } = makeDb()
    const result = await executeAgentTool(
      { db, accountId: 'acct1', conversationId: 'conv1', contactId: 'c1', replyCount: 0 },
      'get_property',
      { property_id: '../not-a-uuid' },
    )
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/UUID/)
  })

  it('requires date/time for book_viewing', async () => {
    const { db } = makeDb()
    const result = await executeAgentTool(
      { db, accountId: 'acct1', conversationId: 'conv1', contactId: 'c1', replyCount: 0 },
      'book_viewing',
      { property_id: '11111111-1111-1111-1111-111111111111' },
    )
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/date and time/i)
  })
})
