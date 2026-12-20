import { createLogger } from '@adp/core';
import { createDatabase, loadDatabaseUrl } from '@adp/db';
import { createOctokitGitHub, loadGitHubToken } from '@adp/github';
import { parseArgs } from 'node:util';
import { RegistrationError, registerRepository } from './register-repository.ts';
import { SyncError, syncTasks } from './sync-tasks.ts';

// Operator command line (ROADMAP F1.2). Agents never get here: these are
// actions only the person running the platform may take.
//
//   npm run adp -- repo add owner/name [--commands '<json>']
//   npm run adp -- tasks sync owner/name

const USAGE = [
  'Usage:',
  "  npm run adp -- repo add <owner/name> [--commands '<json>']",
  '  npm run adp -- tasks sync <owner/name>',
].join('\n');

export async function main(argv: string[]): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: { commands: { type: 'string' } },
    });
  } catch (error) {
    // Unknown option, or --commands without a value: a usage error, not a crash.
    console.error(`${error instanceof Error ? error.message : String(error)}\n${USAGE}`);
    return 2;
  }
  const { positionals, values } = parsed;
  // Exactly three words. A stray extra argument (say, JSON without --commands)
  // must not be dropped silently: registration would succeed with the defaults,
  // and registering again later is a no-op that wouldn't correct it.
  const [group, action, fullName] = positionals;
  const command = `${group} ${action}`;
  const known = command === 'repo add' || command === 'tasks sync';
  if (positionals.length !== 3 || !known || !fullName) {
    console.error(USAGE);
    return 2;
  }
  if (command === 'tasks sync' && values.commands !== undefined) {
    console.error(`--commands only applies to 'repo add'.\n${USAGE}`);
    return 2;
  }

  let commands: unknown;
  if (values.commands !== undefined) {
    try {
      commands = JSON.parse(values.commands);
    } catch {
      console.error('--commands must be JSON, e.g. \'{"test": ["npm", "test"]}\'');
      return 2;
    }
  }

  const logger = createLogger({ level: process.env['LOG_LEVEL'] ?? 'error' });
  const { db, close } = createDatabase(loadDatabaseUrl());
  try {
    const github = createOctokitGitHub({ token: loadGitHubToken(), logger });
    if (command === 'tasks sync') {
      const r = await syncTasks({ db, github, logger }, { fullName, actorId: 'operator' });
      console.log(
        `Synced ${r.repository}: ${r.created} created, ${r.updated} updated, ${r.closed} closed, ` +
          `${r.reopened} reopened, ${r.unchanged} unchanged, ${r.inProgress} in progress (left alone)`,
      );
      return 0;
    }
    const { created, repository } = await registerRepository(
      { db, github },
      { fullName, commands, actorId: 'operator' },
    );
    console.log(
      `${created ? 'Registered' : 'Already registered'}: ${repository.owner}/${repository.name} (${repository.id})`,
    );
    for (const [key, argv] of Object.entries(repository.commands))
      console.log(`  ${key.padEnd(10)} ${argv.join(' ')}`);
    return 0;
  } catch (error) {
    if (error instanceof RegistrationError) {
      console.error(`Not registered: ${error.message}`);
      return 1;
    }
    if (error instanceof SyncError) {
      console.error(`Not synced: ${error.message}`);
      return 1;
    }
    throw error;
  } finally {
    await close();
  }
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
