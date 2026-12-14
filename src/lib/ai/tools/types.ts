import type { SupabaseClient } from '@supabase/supabase-js'
import type { AiToolDefinition } from '../types'

export interface ToolContext {
  db: SupabaseClient
  accountId: string
  conversationId: string
  contactId: string
  /** Current AI reply count for the conversation (for handoff summary). */
  replyCount: number
}

export interface ToolExecutionResult {
  ok: boolean
  data?: unknown
  error?: string
}

export interface AiTool {
  name: string
  definition: AiToolDefinition
  execute: (ctx: ToolContext, args: unknown) => Promise<ToolExecutionResult>
}
