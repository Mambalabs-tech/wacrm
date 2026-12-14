import type { AiToolDefinition } from '../types'
import type { AiTool, ToolContext, ToolExecutionResult } from './types'
import { searchPropertiesTool } from './search-properties'
import { getPropertyTool } from './get-property'
import { updateLeadTool } from './update-lead'
import { addTagTool } from './add-tag'
import { handoffToAgentTool } from './handoff-to-agent'
import { bookViewingTool } from './book-viewing'

const TOOLS: Record<string, AiTool> = {
  [searchPropertiesTool.name]: searchPropertiesTool,
  [getPropertyTool.name]: getPropertyTool,
  [updateLeadTool.name]: updateLeadTool,
  [addTagTool.name]: addTagTool,
  [handoffToAgentTool.name]: handoffToAgentTool,
  [bookViewingTool.name]: bookViewingTool,
}

export function getAgentToolDefinitions(): AiToolDefinition[] {
  return Object.values(TOOLS).map((t) => t.definition)
}

function safeJson(value: unknown): unknown {
  try {
    return JSON.parse(JSON.stringify(value))
  } catch {
    return String(value)
  }
}

async function logExecution(
  ctx: ToolContext,
  toolName: string,
  input: unknown,
  result: ToolExecutionResult,
): Promise<void> {
  try {
    await ctx.db.from('ai_tool_executions').insert({
      account_id: ctx.accountId,
      conversation_id: ctx.conversationId,
      contact_id: ctx.contactId,
      tool_name: toolName,
      input: safeJson(input) ?? {},
      output: safeJson(result.data ?? null),
      status: result.ok ? 'ok' : 'error',
      error_message: result.error ?? null,
    })
  } catch (err) {
    // Logging must never break the agent flow.
    console.warn('[ai tools] failed to log tool execution', {
      tool: toolName,
      error: err instanceof Error ? err.message : String(err),
    })
  }
}

/**
 * Execute an allow-listed tool by name. Unknown tools are rejected.
 * All executions are logged (without secrets).
 */
export async function executeAgentTool(
  ctx: ToolContext,
  name: string,
  rawArgs: unknown,
): Promise<ToolExecutionResult> {
  const tool = TOOLS[name]
  if (!tool) {
    const result = { ok: false as const, error: `Unknown tool: ${name}` }
    await logExecution(ctx, name, rawArgs, result)
    return result
  }

  let result: ToolExecutionResult
  try {
    result = await tool.execute(ctx, rawArgs)
  } catch (err) {
    result = {
      ok: false,
      error: err instanceof Error ? err.message : 'Tool execution failed',
    }
  }

  await logExecution(ctx, name, rawArgs, result)
  return result
}
