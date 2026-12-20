import {
  ACTIVE_RUN_STATES,
  TOOL_DEFINITIONS,
  toolError,
  type ActiveRunState,
  type getIssue,
  type getTask,
  type listTasks,
  type ToolName,
} from '@adp/contracts';
import { agentRuns, tasks, type Database } from '@adp/db';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { z } from 'zod';
import { errorContext, ok, type Handler, type ToolContext } from './context.ts';

// list_tasks, get_task and get_issue (ROADMAP F1.3b). Read-only handlers over
// the tasks table. Issue titles and bodies come from the stored snapshot, never
// from GitHub live, and the output schemas mark them UNTRUSTED.

type In<T extends { input: z.ZodType }> = z.output<T['input']>;
type Out<T extends { output: z.ZodType }> = z.input<T['output']>;

/** Run-scoped tools an agent may call in a given run state. */
export function allowedNextTools(state: ActiveRunState): ToolName[] {
  return TOOL_DEFINITIONS.filter((t) => t.runStates?.includes(state)).map((t) => t.name);
}

/** The task, if it exists and the agent may read its repository. */
async function readableTask(ctx: ToolContext, taskId: string) {
  if (ctx.readableRepositoryIds.length === 0) return undefined;
  const [task] = await ctx.db
    .select()
    .from(tasks)
    .where(and(eq(tasks.id, taskId), inArray(tasks.repositoryId, [...ctx.readableRepositoryIds])));
  return task;
}

export const listTasksHandler: Handler<In<typeof listTasks>, Out<typeof listTasks>> = async (
  ctx,
  input,
) => {
  let repositoryIds = [...ctx.readableRepositoryIds];
  if (input.repository_id !== undefined) {
    if (!repositoryIds.includes(input.repository_id)) {
      return {
        ok: false,
        error: toolError(
          'REPOSITORY_NOT_FOUND',
          { repository_id: input.repository_id },
          errorContext('list_tasks', ctx),
        ),
      };
    }
    repositoryIds = [input.repository_id];
  }
  if (repositoryIds.length === 0) return ok({ tasks: [] });

  // "Tasks you can work on": open ones, plus in-progress ones (to resume).
  // DONE and CLOSED tasks are never listed.
  const statuses = input.status ? [input.status] : (['OPEN', 'IN_PROGRESS'] as const);
  const rows = await ctx.db
    .select({
      task_id: tasks.id,
      repository_id: tasks.repositoryId,
      issue_number: tasks.issueNumber,
      title: tasks.title,
      status: tasks.status,
    })
    .from(tasks)
    .where(and(inArray(tasks.repositoryId, repositoryIds), inArray(tasks.status, [...statuses])))
    .orderBy(asc(tasks.createdAt), asc(tasks.issueNumber))
    .limit(input.limit);
  if (rows.length === 0) return ok({ tasks: [] });

  // A second query rather than a correlated EXISTS: Drizzle writes columns
  // without their table inside a hand-written subquery, so "task_id = id"
  // silently compared a run with itself (caught by the integration test).
  const active = await ctx.db
    .selectDistinct({ taskId: agentRuns.taskId })
    .from(agentRuns)
    .where(
      and(
        inArray(
          agentRuns.taskId,
          rows.map((r) => r.task_id),
        ),
        inArray(agentRuns.state, [...ACTIVE_RUN_STATES]),
      ),
    );
  const withActiveRun = new Set(active.map((a) => a.taskId));
  return ok({ tasks: rows.map((r) => ({ ...r, has_active_run: withActiveRun.has(r.task_id) })) });
};

export const getTaskHandler: Handler<In<typeof getTask>, Out<typeof getTask>> = async (
  ctx,
  input,
) => {
  const task = await readableTask(ctx, input.task_id);
  if (!task) return taskNotFound('get_task', ctx, input.task_id);

  const [run] = await activeRun(ctx.db, task.id);
  return ok({
    task_id: task.id,
    repository_id: task.repositoryId,
    issue: { number: task.issueNumber, title: task.title, url: task.issueUrl },
    status: task.status,
    active_run: run
      ? { run_id: run.id, state: run.state, allowed_next_tools: allowedNextTools(run.state) }
      : null,
  });
};

export const getIssueHandler: Handler<In<typeof getIssue>, Out<typeof getIssue>> = async (
  ctx,
  input,
) => {
  const task = await readableTask(ctx, input.task_id);
  if (!task) return taskNotFound('get_issue', ctx, input.task_id);
  return ok({
    number: task.issueNumber,
    title: task.title,
    body: task.bodySnapshot,
    labels: task.labels,
    author_association: task.authorAssociation,
    url: task.issueUrl,
    snapshot_at: task.snapshotAt.toISOString(),
    body_sha256: task.bodySha256,
  });
};

function taskNotFound(tool: ToolName, ctx: ToolContext, taskId: string) {
  return {
    ok: false as const,
    error: toolError('TASK_NOT_FOUND', { task_id: taskId }, errorContext(tool, ctx)),
  };
}

function activeRun(db: Database, taskId: string) {
  return db
    .select({ id: agentRuns.id, state: agentRuns.state })
    .from(agentRuns)
    .where(
      and(eq(agentRuns.taskId, taskId), inArray(agentRuns.state, [...ACTIVE_RUN_STATES])),
    ) as Promise<Array<{ id: string; state: ActiveRunState }>>;
}
