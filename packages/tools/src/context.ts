import type { ToolErrorEnvelope, ToolName } from '@adp/contracts';
import type { Database } from '@adp/db';

// What every tool handler receives (PLAN §G). Handlers only do the tool's own
// job: input validation, authentication, scope checks and recording happen
// around them in the executor pipeline (F3.1).

export type ToolContext = {
  db: Database;
  requestId: string;
  /**
   * Repositories the calling agent may read, already decided from its grants
   * (F3.0). Handlers filter by it and report anything outside it exactly like
   * something that doesn't exist, so an agent can't probe for other repositories.
   */
  readableRepositoryIds: readonly string[];
};

export type ToolResult<O> = { ok: true; output: O } | { ok: false; error: ToolErrorEnvelope };

export const ok = <O>(output: O): ToolResult<O> => ({ ok: true, output });

export type Handler<I, O> = (ctx: ToolContext, input: I) => Promise<ToolResult<O>>;

export const errorContext = (tool: ToolName, ctx: ToolContext) => ({
  tool,
  request_id: ctx.requestId,
});
