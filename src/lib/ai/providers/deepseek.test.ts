import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEEPSEEK_CHAT_COMPLETIONS_URL, generateDeepSeek } from './deepseek'
import type { ProviderArgs } from './shared'
import { AiError } from '../types'

function args(overrides: Partial<ProviderArgs> = {}): ProviderArgs {
  return {
    apiKey: 'sk-deepseek-test',
    model: 'deepseek-flash',
    systemPrompt: 'You are a helpful assistant.',
    messages: [{ role: 'user', content: 'Hello' }],
    timeoutMs: 30_000,
    ...overrides,
  }
}

function okResponse(json: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => json,
  } as unknown as Response
}

function errResponse(status: number, json: unknown): Response {
  return {
    ok: false,
    status,
    json: async () => json,
  } as unknown as Response
}

beforeEach(() => vi.stubGlobal('fetch', vi.fn()))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('generateDeepSeek', () => {
  it('calls the fixed official endpoint and returns text + usage', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({
        choices: [{ message: { content: 'Hello from DeepSeek' } }],
        usage: { prompt_tokens: 11, completion_tokens: 5, total_tokens: 16 },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const result = await generateDeepSeek(args())

    expect(result).toEqual({
      text: 'Hello from DeepSeek',
      usage: { promptTokens: 11, completionTokens: 5, totalTokens: 16 },
    })
    const [url, opts] = fetchMock.mock.calls[0]
    expect(url).toBe(DEEPSEEK_CHAT_COMPLETIONS_URL)
    expect(url).toBe('https://api.deepseek.com/chat/completions')
    expect(opts.headers.Authorization).toBe('Bearer sk-deepseek-test')
    const body = JSON.parse(opts.body)
    expect(body.model).toBe('deepseek-flash')
    expect(body.max_tokens).toBe(1024)
    expect(body.stream).toBe(false)
    expect(body.response_format).toBeUndefined()
  })

  it('honors the configured model instead of hardcoding one', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({ choices: [{ message: { content: 'ok' } }] }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await generateDeepSeek(args({ model: 'deepseek-v4-pro' }))

    expect(JSON.parse(fetchMock.mock.calls[0][1].body).model).toBe('deepseek-v4-pro')
  })

  it('requests JSON mode and guarantees the prompt mentions json', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({
        choices: [{ message: { content: '{"intent":"greeting"}' } }],
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const result = await generateDeepSeek(args({ responseFormat: 'json' }))

    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.response_format).toEqual({ type: 'json_object' })
    expect(body.messages[0].content.toLowerCase()).toContain('json')
    expect(() => JSON.parse(result.text)).not.toThrow()
  })

  it('does not duplicate the json instruction when the prompt already has it', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({ choices: [{ message: { content: '{}' } }] }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await generateDeepSeek(
      args({
        systemPrompt: 'Reply as a JSON object with a summary field.',
        responseFormat: 'json',
      }),
    )

    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.messages[0].content).toBe(
      'Reply as a JSON object with a summary field.',
    )
  })

  it('maps a 401 to invalid_key', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        errResponse(401, { error: { message: 'Authentication Fails' } }),
      ),
    )
    await expect(generateDeepSeek(args())).rejects.toMatchObject({
      code: 'invalid_key',
      status: 401,
    })
  })

  it('maps a 429 to rate_limited', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        errResponse(429, { error: { message: 'Rate limit reached' } }),
      ),
    )
    await expect(generateDeepSeek(args())).rejects.toMatchObject({
      code: 'rate_limited',
      status: 502,
    })
  })

  it('maps a timeout to a typed timeout error', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockRejectedValue(
          new DOMException('The operation timed out.', 'TimeoutError'),
        ),
    )
    await expect(generateDeepSeek(args())).rejects.toMatchObject({
      code: 'timeout',
      status: 504,
    })
  })

  it('maps a connection failure to a network error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new TypeError('fetch failed')),
    )
    await expect(generateDeepSeek(args())).rejects.toMatchObject({
      code: 'network_error',
      status: 502,
    })
  })

  it('treats whitespace-only content (non-JSON in JSON mode) as empty', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        okResponse({ choices: [{ message: { content: '   ' } }] }),
      ),
    )
    await expect(
      generateDeepSeek(args({ responseFormat: 'json' })),
    ).rejects.toBeInstanceOf(AiError)
  })

  it('logs failures without leaking the API key or request body', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        errResponse(500, { error: { message: 'server exploded' } }),
      ),
    )

    await expect(generateDeepSeek(args())).rejects.toBeInstanceOf(AiError)

    expect(warn).toHaveBeenCalled()
    for (const line of warn.mock.calls.map((c) => c.join(' '))) {
      expect(line).not.toContain('sk-deepseek-test')
      expect(line).not.toContain('You are a helpful assistant')
    }
  })
})
