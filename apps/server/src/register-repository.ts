import { DEFAULT_NODE_NPM_COMMANDS, RepositoryCommandsSchema } from '@adp/contracts';
import { auditEvents, PG, pgErrorCode, repositories, type Database } from '@adp/db';
import { isGitHubError, type GitHubClient } from '@adp/github';
import { eq } from 'drizzle-orm';
import { z } from 'zod';

// Repository registration (ROADMAP F1.2): an operator action, never an agent
// tool. It records which GitHub repository the platform manages and the
// approved commands that may run in its sandbox.

export type Repository = typeof repositories.$inferSelect;
export type RegisterResult = { created: boolean; repository: Repository };

export type RegistrationProblem =
  'invalid_name' | 'invalid_commands' | 'not_found' | 'unauthorized' | 'name_taken';

export class RegistrationError extends Error {
  readonly problem: RegistrationProblem;
  constructor(problem: RegistrationProblem, message: string) {
    super(message);
    this.name = 'RegistrationError';
    this.problem = problem;
  }
}

// GitHub's rules: owners are 1–39 alphanumerics or single hyphens; repository
// names are up to 100 of [A-Za-z0-9._-] and can't be '.' or '..'.
const FULL_NAME = /^([A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38})\/([A-Za-z0-9._-]{1,100})$/;

export function parseFullName(fullName: string): { owner: string; name: string } {
  const match = FULL_NAME.exec(fullName.trim());
  if (!match || match[2] === '.' || match[2] === '..') {
    throw new RegistrationError('invalid_name', `Expected owner/name, got '${fullName}'.`);
  }
  return { owner: match[1]!, name: match[2]! };
}

export async function registerRepository(
  deps: { db: Database; github: GitHubClient },
  input: { fullName: string; commands?: unknown; actorId: string },
): Promise<RegisterResult> {
  const ref = parseFullName(input.fullName);

  // Validate before calling GitHub: a bad config never gets near the database.
  // Defaults only when no commands were given at all. An explicit null goes to
  // the schema and is rejected, never silently replaced.
  const parsed = RepositoryCommandsSchema.safeParse(
    input.commands === undefined ? DEFAULT_NODE_NPM_COMMANDS : input.commands,
  );
  if (!parsed.success) {
    throw new RegistrationError('invalid_commands', z.prettifyError(parsed.error));
  }
  const commands = parsed.data;

  let github;
  try {
    github = await deps.github.getRepository(ref);
  } catch (error) {
    if (isGitHubError(error, 'not_found') || isGitHubError(error, 'unauthorized')) {
      throw new RegistrationError(
        error.kind === 'not_found' ? 'not_found' : 'unauthorized',
        `GitHub repository ${ref.owner}/${ref.name} doesn't exist, or the platform's token can't access it.`,
      );
    }
    throw error;
  }

  try {
    return await deps.db.transaction(async (tx) => {
      // ON CONFLICT DO NOTHING makes registering twice, even at the same moment,
      // a no-op: only one insert wins, and only the winner writes an audit event.
      const [inserted] = await tx
        .insert(repositories)
        .values({
          githubRepoId: github.id,
          owner: github.owner,
          name: github.name,
          defaultBranch: github.defaultBranch,
          commands,
        })
        .onConflictDoNothing({ target: repositories.githubRepoId })
        .returning();

      if (!inserted) {
        const [existing] = await tx
          .select()
          .from(repositories)
          .where(eq(repositories.githubRepoId, github.id));
        return { created: false, repository: existing! };
      }

      await tx.insert(auditEvents).values({
        actorType: 'human',
        actorId: input.actorId,
        action: 'repository.registered',
        targetType: 'repository',
        targetId: inserted.id,
        metadata: {
          github_repo_id: github.id,
          full_name: `${github.owner}/${github.name}`,
          commands,
        },
      });
      return { created: true, repository: inserted };
    });
  } catch (error) {
    // Same owner/name (compared case-insensitively, as GitHub does), different
    // GitHub id: the old repository was deleted or renamed and another took
    // its name. A human must sort that out.
    if (pgErrorCode(error) === PG.UNIQUE_VIOLATION) {
      throw new RegistrationError(
        'name_taken',
        `${github.owner}/${github.name} is already registered for a different GitHub repository.`,
      );
    }
    throw error;
  }
}
