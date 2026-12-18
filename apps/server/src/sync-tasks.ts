import type { TaskStatus } from '@adp/contracts';
import { sha256Hex, statusAfterSync, type Logger } from '@adp/core';
import { auditEvents, repositories, tasks, type Database } from '@adp/db';
import { isGitHubError, type GitHubClient, type Issue } from '@adp/github';
import { and, eq, sql } from 'drizzle-orm';
import { parseFullName } from './register-repository.ts';

// Issue ingestion (ROADMAP F1.3): turns a registered repository's open GitHub
// issues into tasks. Each task keeps a snapshot of the issue, so a run (and an
// eval) sees exactly the text it was given, even if the issue changes later.
//
// Issue titles and bodies are written by anyone who can open an issue. They are
// stored as data and later shown to agents labeled UNTRUSTED (see the tool
// contracts); nothing here ever interprets them.
//
// Safe to run twice, or twice at once: inserts skip existing tasks, and every
// update only applies if the row is still in the state this sync read.

export type SyncResult = {
  repository: string;
  created: number;
  updated: number;
  closed: number;
  reopened: number;
  unchanged: number;
  /** Tasks with an agent working on them; their snapshot and status were left alone. */
  inProgress: number;
};

export class SyncError extends Error {
  readonly problem: 'not_registered' | 'github_access';
  constructor(problem: SyncError['problem'], message: string) {
    super(message);
    this.name = 'SyncError';
    this.problem = problem;
  }
}

type Task = typeof tasks.$inferSelect;

function snapshotOf(issue: Issue) {
  return {
    issueNodeId: issue.nodeId,
    title: issue.title,
    bodySnapshot: issue.body,
    bodySha256: sha256Hex(issue.body),
    labels: issue.labels,
    authorAssociation: issue.authorAssociation,
    authorLogin: issue.author,
    issueUrl: issue.url,
  };
}

function snapshotChanged(task: Task, issue: Issue): boolean {
  return (
    task.title !== issue.title ||
    task.bodySha256 !== sha256Hex(issue.body) ||
    task.authorAssociation !== issue.authorAssociation ||
    task.labels.join('\n') !== issue.labels.join('\n')
  );
}

export async function syncTasks(
  deps: { db: Database; github: GitHubClient; logger: Logger },
  input: { fullName: string; actorId: string },
): Promise<SyncResult> {
  const ref = parseFullName(input.fullName);
  const [repository] = await deps.db
    .select()
    .from(repositories)
    .where(
      and(
        sql`lower(${repositories.owner}) = lower(${ref.owner})`,
        sql`lower(${repositories.name}) = lower(${ref.name})`,
      ),
    );
  if (!repository) {
    throw new SyncError(
      'not_registered',
      `${ref.owner}/${ref.name} is not registered. Run: npm run adp -- repo add ${ref.owner}/${ref.name}`,
    );
  }

  let issues: Issue[];
  try {
    issues = await deps.github.listOpenIssues({ owner: repository.owner, name: repository.name });
  } catch (error) {
    if (isGitHubError(error, 'not_found') || isGitHubError(error, 'unauthorized')) {
      throw new SyncError(
        'github_access',
        `The platform's token can't read issues of ${ref.owner}/${ref.name}.`,
      );
    }
    throw error;
  }

  const result: SyncResult = {
    repository: `${repository.owner}/${repository.name}`,
    created: 0,
    updated: 0,
    closed: 0,
    reopened: 0,
    unchanged: 0,
    inProgress: 0,
  };

  // One transaction: a sync that fails halfway leaves nothing half-applied.
  await deps.db.transaction(async (tx) => {
    const audit = (action: string, taskId: string, metadata: Record<string, unknown>) =>
      tx.insert(auditEvents).values({
        actorType: 'human',
        actorId: input.actorId,
        action,
        targetType: 'task',
        targetId: taskId,
        metadata,
      });

    /** Updates a task only if it's unchanged since we read it. True if it applied. */
    const updateIfUnchanged = async (task: Task, values: Partial<typeof tasks.$inferInsert>) => {
      const rows = await tx
        .update(tasks)
        .set({ ...values, updatedAt: new Date() })
        .where(
          and(
            eq(tasks.id, task.id),
            eq(tasks.status, task.status),
            eq(tasks.snapshotAt, task.snapshotAt),
          ),
        )
        .returning({ id: tasks.id });
      return rows.length === 1;
    };

    const existing = new Map(
      (await tx.select().from(tasks).where(eq(tasks.repositoryId, repository.id))).map((t) => [
        t.issueNumber,
        t,
      ]),
    );
    const now = new Date();

    for (const issue of issues) {
      const task = existing.get(issue.number);
      if (!task) {
        const [inserted] = await tx
          .insert(tasks)
          .values({
            repositoryId: repository.id,
            issueNumber: issue.number,
            snapshotAt: now,
            ...snapshotOf(issue),
          })
          .onConflictDoNothing({ target: [tasks.repositoryId, tasks.issueNumber] })
          .returning();
        if (inserted) {
          await audit('task.created', inserted.id, {
            issue_number: issue.number,
            body_sha256: inserted.bodySha256,
            author_association: issue.authorAssociation,
          });
          result.created++;
        } else {
          result.unchanged++; // another sync created it a moment ago
        }
        continue;
      }

      if (task.status === 'IN_PROGRESS') {
        // A run is using this snapshot. Changing it now would change the task
        // under the agent's feet; the next sync after the run picks up edits.
        result.inProgress++;
        continue;
      }

      const status: TaskStatus = statusAfterSync(task.status, true);
      const changed = snapshotChanged(task, issue);
      if (!changed && status === task.status) {
        result.unchanged++;
        continue;
      }
      const applied = await updateIfUnchanged(task, {
        status,
        ...(changed ? { ...snapshotOf(issue), snapshotAt: now } : {}),
      });
      if (!applied) {
        result.unchanged++; // another sync updated it first
        continue;
      }
      if (changed) {
        await audit('task.snapshot_updated', task.id, {
          issue_number: issue.number,
          previous_body_sha256: task.bodySha256,
          body_sha256: sha256Hex(issue.body),
          title_changed: task.title !== issue.title,
        });
        result.updated++;
      }
      if (status !== task.status) {
        await audit('task.reopened', task.id, {
          issue_number: issue.number,
          previous_status: task.status,
        });
        result.reopened++;
      }
    }

    // Tasks whose issue is no longer open were closed (or deleted, or moved).
    const open = new Set(issues.map((i) => i.number));
    for (const task of existing.values()) {
      if (open.has(task.issueNumber)) continue;
      if (task.status === 'IN_PROGRESS') {
        result.inProgress++;
        continue;
      }
      const status = statusAfterSync(task.status, false);
      if (status === task.status) {
        result.unchanged++;
        continue;
      }
      if (await updateIfUnchanged(task, { status })) {
        await audit('task.closed', task.id, {
          issue_number: task.issueNumber,
          previous_status: task.status,
        });
        result.closed++;
      } else {
        result.unchanged++;
      }
    }
  });

  deps.logger.info({ ...result }, 'tasks synced');
  return result;
}
