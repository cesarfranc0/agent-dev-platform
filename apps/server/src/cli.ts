import { createLogger } from '@adp/core';
import { createDatabase, loadDatabaseUrl } from '@adp/db';
import { createOctokitGitHub, loadGitHubToken } from '@adp/github';
import { parseArgs } from 'node:util';
import { RegistrationError, registerRepository } from './register-repository.ts';

// Operator command line (ROADMAP F1.2). Agents never get here: these are
// actions only the person running the platform may take.
//
//   npm run adp -- repo add owner/name [--commands '<json>']

const USAGE = `Usage: npm run adp -- repo add <owner/name> [--commands '<json>']`;

export async function main(argv: string[]): Promise<number> {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { commands: { type: 'string' } },
  });
  const [group, action, fullName] = positionals;
  if (group !== 'repo' || action !== 'add' || !fullName) {
    console.error(USAGE);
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
    throw error;
  } finally {
    await close();
  }
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
