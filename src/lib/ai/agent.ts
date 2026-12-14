import { generateReply } from './generate'
import type { AgentMessage, AiConfig, AiUsage, ChatMessage, GenerateResult } from './types'
import { getAgentToolDefinitions, executeAgentTool, type ToolContext } from './tools'

const MAX_TOOL_ROUNDS = 6

function sumUsage(usages: Array<AiUsage | null | undefined>): AiUsage | null {
  let prompt = 0
  let completion = 0
  let total = 0
  let any = false
  for (const u of usages) {
    if (!u) continue
    any = true
    prompt += u.promptTokens
    completion += u.completionTokens
    total += u.totalTokens
  }
  return any ? { promptTokens: prompt, completionTokens: completion, totalTokens: total } : null
}

function toolResultContent(result: unknown): string {
  try {
    return JSON.stringify(result)
  } catch {
    return JSON.stringify({ ok: false, error: 'Unserializable tool result' })
  }
}

export interface AgentPropertyImage {
  propertyId: string
  title: string
  storagePath: string
}

export interface AgentRunResult extends GenerateResult {
  /** True when a handoff tool was executed (conversation already marked). */
  handoffToolUsed: boolean
  /** Property images surfaced by get_property (for optional WhatsApp media sends). */
  propertyImages?: AgentPropertyImage[]
}

/**
 * Run a bounded tool-calling agent loop. Only DeepSeek tool calling is
 * enabled by generateReply; other providers will throw if tools are passed.
 */
export async function runPropertyAgent(args: {
  config: AiConfig
  systemPrompt: string
  messages: ChatMessage[]
  toolContext: ToolContext
}): Promise<AgentRunResult> {
  const { config, systemPrompt, messages, toolContext } = args
  const tools = getAgentToolDefinitions()
  const transcript: AgentMessage[] = messages.map((m) => ({ role: m.role, content: m.content }))
  const usages: Array<AiUsage | null | undefined> = []
  let handoffToolUsed = false
  const propertyImages: AgentPropertyImage[] = []

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const result = await generateReply({
      config,
      systemPrompt,
      messages: transcript,
      tools,
    })
    usages.push(result.usage)

    const toolCalls = result.toolCalls ?? []
    if (toolCalls.length === 0) {
      return { ...result, usage: sumUsage(usages), handoffToolUsed, propertyImages: propertyImages.length ? propertyImages : undefined }
    }

    // Record assistant tool-call message.
    transcript.push({
      role: 'assistant',
      content: result.text || null,
      tool_calls: toolCalls,
    })

    for (const call of toolCalls) {
      let parsedArgs: unknown = {}
      try {
        parsedArgs = call.arguments ? JSON.parse(call.arguments) : {}
      } catch {
        parsedArgs = { __invalid_json__: call.arguments }
      }

      const toolResult = await executeAgentTool(toolContext, call.name, parsedArgs)
      if (call.name === 'handoff_to_agent' && toolResult.ok) {
        handoffToolUsed = true
      }
      if (call.name === 'get_property' && toolResult.ok) {
        const data = toolResult.data as any
        const imgs = Array.isArray(data?.images) ? data.images : []
        for (const img of imgs) {
          if (img?.storage_path && propertyImages.length < 4) {
            propertyImages.push({ propertyId: String(data.id ?? ''), title: String(data.title ?? 'Property'), storagePath: String(img.storage_path) })
          }
        }
      }

      transcript.push({
        role: 'tool',
        tool_call_id: call.id,
        name: call.name,
        content: toolResultContent(toolResult),
      })
    }

    // If handoff tool was used, stop. The tool already applied the
    // existing handover DB updates; the caller preserves the normal
    // handoff flow (no duplicate handoff, no unsafe send).
    if (handoffToolUsed) {
      return {
        text: '',
        handoff: true,
        usage: sumUsage(usages),
        handoffToolUsed: true,
        propertyImages: propertyImages.length ? propertyImages : undefined,
      }
    }
  }

  return {
    text: 'I can help with that. Could you share a bit more detail so I can find the best match?',
    handoff: false,
    usage: sumUsage(usages),
    handoffToolUsed: false,
    propertyImages: propertyImages.length ? propertyImages : undefined,
  }
}
