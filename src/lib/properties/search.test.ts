import { describe, expect, it, vi } from 'vitest'
import { searchPropertiesForAccount } from './search'

function makeDb(result: { data?: any[]; count?: number; error?: any } = {}) {
  const calls: any[] = []
  const chain: any = {}
  const methods = ['from', 'select', 'eq', 'ilike', 'gte', 'lte', 'contains', 'textSearch', 'order', 'limit']
  for (const m of methods) {
    chain[m] = (...args: any[]) => { calls.push([m, ...args]); return chain }
  }
  chain.then = undefined
  // Make awaitable at the end (limit returns chain; query is awaited)
  chain.order = (...args: any[]) => { calls.push(['order', ...args]); return chain }
  chain.limit = (...args: any[]) => {
    calls.push(['limit', ...args])
    return Promise.resolve({ data: result.data ?? [], count: result.count ?? 0, error: result.error ?? null })
  }
  return { chain, calls }
}

describe('searchPropertiesForAccount', () => {
  it('scopes by account and defaults to available status', async () => {
    const { chain, calls } = makeDb({ data: [], count: 0 })
    await searchPropertiesForAccount(chain as any, 'acct-1', { location: 'Kilimani', bedrooms: 2 })
    expect(calls).toContainEqual(['from', 'properties'])
    expect(calls).toContainEqual(['eq', 'account_id', 'acct-1'])
    expect(calls).toContainEqual(['eq', 'status', 'available'])
    expect(calls).toContainEqual(['gte', 'bedrooms', 2])
    expect(calls.some((c) => c[0] === 'textSearch' && c[1] === 'search_vector' && c[2] === 'Kilimani')).toBe(true)
  })

  it('applies structured filters (rent, type, budget, bathrooms, size, amenities)', async () => {
    const { chain, calls } = makeDb({ data: [], count: 0 })
    await searchPropertiesForAccount(chain as any, 'acct-2', {
      listing_type: 'rent',
      property_type: 'apartment',
      min_price: 50000,
      max_price: 150000,
      bathrooms: 2,
      min_size_sqm: 80,
      max_size_sqm: 200,
      amenities: ['Parking', 'Gym', 'parking'],
    })
    expect(calls).toContainEqual(['eq', 'listing_type', 'rent'])
    expect(calls).toContainEqual(['eq', 'property_type', 'apartment'])
    expect(calls).toContainEqual(['gte', 'price', 50000])
    expect(calls).toContainEqual(['lte', 'price', 150000])
    expect(calls).toContainEqual(['gte', 'bathrooms', 2])
    expect(calls).toContainEqual(['gte', 'size_sqm', 80])
    expect(calls).toContainEqual(['lte', 'size_sqm', 200])
    expect(calls).toContainEqual(['contains', 'features', ['parking', 'gym']])
  })

  it('does not default status when explicit status is provided', async () => {
    const { chain, calls } = makeDb({ data: [], count: 0 })
    await searchPropertiesForAccount(chain as any, 'acct-3', { status: 'off_market' })
    expect(calls).toContainEqual(['eq', 'status', 'off_market'])
    // should not also force available
    expect(calls.filter((c) => c[0] === 'eq' && c[1] === 'status').length).toBe(1)
  })
})
