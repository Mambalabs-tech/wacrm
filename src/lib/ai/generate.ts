import {
  AiError,
  type AgentMessage,
  type AiConfig,
  type AiToolDefinition,
  type AiUsage,
  type ChatMessage,
  type GenerateResult,
} from './types'
import { HANDOFF_SENTINEL, aiRequestTimeoutMs } from './defaults'
import { generateOpenAi } from './providers/openai'
import { generateOpenAiCompatible } from './providers/openai-compatible'
import { generateAnthropic } from './providers/anthropic'
import { generateDeepSeek } from './providers/deepseek'

export interface GenerateArgs {
  config: AiConfig
  /** Fully-built system prompt (see `buildSystemPrompt`). */
  systemPrompt: string
  /** Recent conversation turns, oldest first. */
  messages: Array<ChatMessage | AgentMessage>
  /** Opt into provider JSON mode (currently DeepSeek). Text generation
   *  callers leave this unset. */
  responseFormat?: 'json'
  /** Tool definitions for the agent loop (DeepSeek). */
  tools?: AiToolDefinition[]
}

/**
 * Generate the next reply from the account's configured provider.
 * Dispatches to the right adapter, then parses the handoff sentinel out
 * of the raw text. Throws `AiError` on any provider/network failure.
 */
export async function generateReply(args: GenerateArgs): Promise<GenerateResult> {
  const { config, systemPrompt, messages, responseFormat, tools } = args
  const timeoutMs = aiRequestTimeoutMs()
  const providerArgs = {
    apiKey: config.apiKey,
    model: config.model,
    systemPrompt,
    messages,
    timeoutMs,
    baseUrl: config.baseUrl,
    responseFormat,
    tools,
  }

  if (tools && tools.length > 0 && config.provider !== 'deepseek') {
    throw new AiError('Tool calling is currently supported only for DeepSeek in this agent flow.', {
      code: 'unsupported_tool_calling',
      status: 400,
    })
  }

  let result: { text: string; usage: AiUsage | null; toolCalls?: any[] }
  switch (config.provider) {
    case 'openai':
      result = await generateOpenAi(providerArgs)
      break
    case 'openai_compatible':
      result = await generateOpenAiCompatible(providerArgs)
      break
    case 'anthropic':
      result = await generateAnthropic(providerArgs)
      break
    case 'deepseek':
      result = await generateDeepSeek(providerArgs)
      break
    default:
      throw new AiError(`Unsupported AI provider: ${config.provider}`, {
        code: 'unsupported_provider',
        status: 400,
      })
  }

  return parseGeneration(result.text, result.usage, result.toolCalls)
}

/**
 * Split the raw model output into `{ text, handoff, usage }`. The
 * sentinel can appear alone or trailing a partial reply; either way we
 * treat the turn as a handoff and strip the marker from any remaining
 * text. `usage` is passed straight through (null when the provider
 * didn't report it).
 */
export function parseGeneration(
  raw: string,
  usage: AiUsage | null = null,
  toolCalls?: import('./types').AiToolCall[],
): GenerateResult {
  const handoff = raw.includes(HANDOFF_SENTINEL)
  const text = raw.split(HANDOFF_SENTINEL).join('').trim()
  return { text, handoff, usage, ...(toolCalls && toolCalls.length > 0 ? { toolCalls } : {}) }
}
