import { AiError, type AiToolCall, type ProviderResult } from '../types'
import { MAX_OUTPUT_TOKENS } from '../defaults'
import {
  mergeConsecutive,
  normalizeUsage,
  providerHttpError,
  toNetworkError,
  type ProviderArgs,
} from './shared'
import { getT } from '@/lib/i18n/translate'

const t = getT('LibErrors')

const PROVIDER_NAME = 'DeepSeek'

/**
 * Official DeepSeek endpoint (OpenAI-compatible). Fixed — unlike the
 * `openai_compatible` provider, the user cannot point this elsewhere, so
 * the key can never be sent to an arbitrary host.
 */
export const DEEPSEEK_BASE_URL = 'https://api.deepseek.com'
export const DEEPSEEK_CHAT_COMPLETIONS_URL = `${DEEPSEEK_BASE_URL}/chat/completions`

interface DeepSeekToolCall {
  id?: string
  type?: string
  function?: { name?: string; arguments?: string }
}

interface DeepSeekResponse {
  choices?: {
    message?: { content?: string | null; tool_calls?: DeepSeekToolCall[] }
    finish_reason?: string
  }[]
  usage?: {
    prompt_tokens?: number
    completion_tokens?: number
    total_tokens?: number
  }
}

/**
 * DeepSeek's JSON mode requires the word "json" to appear in the prompt
 * and recommends an example of the desired shape. Callers that opt into
 * `responseFormat: 'json'` may not have written that themselves, so add
 * a minimal instruction when it is missing. This keeps structured output
 * predictable without changing prompts that already ask for JSON.
 */
function withJsonInstruction(systemPrompt: string, messages: ProviderArgs['messages']): string {
  const hasJson =
    /json/i.test(systemPrompt) ||
    messages.some((m) => typeof (m as any).content === 'string' && /json/i.test((m as any).content))
  if (hasJson) return systemPrompt
  return `${systemPrompt}\n\nRespond with a single valid JSON object.`.trim()
}

function toToolCalls(raw: DeepSeekToolCall[] | undefined): AiToolCall[] {
  if (!Array.isArray(raw)) return []
  const out: AiToolCall[] = []
  for (let i = 0; i < raw.length; i++) {
    const tc = raw[i]
    const name = tc.function?.name
    if (!name) continue
    out.push({
      id: tc.id || `toolcall_${i + 1}`,
      name,
      arguments: typeof tc.function?.arguments === 'string' ? tc.function!.arguments! : '{}',
    })
  }
  return out
}

/**
 * Call DeepSeek's Chat Completions endpoint with the caller's own key.
 * Returns the raw assistant text + token usage (handoff parsing happens
 * in `generateReply`). Requests stay server-side; nothing here logs the
 * API key.
 */
export async function generateDeepSeek(args: ProviderArgs): Promise<ProviderResult> {
  const { apiKey, model, systemPrompt, messages, timeoutMs, responseFormat, tools } = args
  const jsonMode = responseFormat === 'json' && !tools?.length

  const body: Record<string, unknown> = {
    model,
    messages: [
      {
        role: 'system',
        content: jsonMode ? withJsonInstruction(systemPrompt, messages) : systemPrompt,
      },
      ...mergeConsecutive(messages as any[]),
    ],
    // DeepSeek uses the OpenAI `max_tokens` field (not OpenAI's newer
    // `max_completion_tokens`) and caps output per the model's limits.
    max_tokens: MAX_OUTPUT_TOKENS,
    stream: false,
  }
  if (jsonMode) body.response_format = { type: 'json_object' }
  if (tools && tools.length > 0) {
    body.tools = tools.map((tool) => ({
      type: 'function',
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      },
    }))
    body.tool_choice = 'auto'
  }

  let res: Response
  try {
    res = await fetch(DEEPSEEK_CHAT_COMPLETIONS_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (err) {
    const mapped = toNetworkError(err)
    // Sanitized breadcrumb: model + error class only, never the key or
    // request body.
    console.warn(`[ai deepseek] request failed (model=${model}, code=${mapped.code})`)
    throw mapped
  }

  if (!res.ok) {
    console.warn(`[ai deepseek] provider error (status=${res.status}, model=${model})`)
    throw await providerHttpError(PROVIDER_NAME, res)
  }

  const data = (await res.json().catch(() => null)) as DeepSeekResponse | null
  const message = data?.choices?.[0]?.message
  const toolCalls = toToolCalls(message?.tool_calls)
  const text = typeof message?.content === 'string' ? message.content : ''

  // Tool call turns may legitimately have no text content.
  if (toolCalls.length === 0) {
    // DeepSeek replaces unrecognized non-JSON output with spaces in JSON
    // mode, so a whitespace-only body is treated as an empty response (the
    // documented failure mode) rather than a valid reply.
    if (!text.trim()) {
      throw new AiError(t('ai.emptyResponse', { provider: PROVIDER_NAME }), {
        code: 'empty_response',
      })
    }
  }

  return {
    text,
    usage: normalizeUsage({
      prompt: data?.usage?.prompt_tokens,
      completion: data?.usage?.completion_tokens,
      total: data?.usage?.total_tokens,
    }),
    ...(toolCalls.length > 0 ? { toolCalls } : {}),
  }
}
