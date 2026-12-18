import { z } from 'zod';

// The approved commands for a repository (ROADMAP F1.2). This is the security
// boundary for "what runs in the sandbox": agents can only ask to run one of
// these by name (`run_tests`, …); they can never supply or change the argv.
// Only an operator sets it, when registering the repository.
//
// Commands are argument arrays, executed directly, never through a shell, so
// `;`, `|`, `$(…)` and friends have no special meaning. The executable must be
// on a short allowlist, which rules out `sh -c`, `bash`, `curl` and the like.

export const COMMAND_KEYS = ['test', 'lint', 'typecheck'] as const;
export type CommandKey = (typeof COMMAND_KEYS)[number];

export const ALLOWED_EXECUTABLES = ['npm', 'npx', 'node'] as const;

const arg = z
  .string()
  .min(1, 'arguments must not be empty')
  .max(200)
  // Control characters (newlines, NUL, escapes) have no use in an argument.
  // eslint-disable-next-line no-control-regex
  .regex(/^[^\u0000-\u001f\u007f]*$/, 'arguments must not contain control characters');

export const ArgvSchema = z
  .array(arg)
  .min(1)
  .max(20)
  .refine((argv) => (ALLOWED_EXECUTABLES as readonly string[]).includes(argv[0]!), {
    message: `the executable must be one of: ${ALLOWED_EXECUTABLES.join(', ')} (argv arrays only, never a shell string)`,
  });

export const RepositoryCommandsSchema = z
  .partialRecord(z.enum(COMMAND_KEYS), ArgvSchema)
  .refine((commands) => commands.test !== undefined, {
    message: "a 'test' command is required",
  });
export type RepositoryCommands = z.infer<typeof RepositoryCommandsSchema>;

/** Defaults for the node-npm ecosystem; the repository must define these npm scripts. */
export const DEFAULT_NODE_NPM_COMMANDS = {
  test: ['npx', 'vitest', 'run', '--reporter=json'],
  lint: ['npm', 'run', 'lint'],
  typecheck: ['npm', 'run', 'typecheck'],
} satisfies RepositoryCommands;
