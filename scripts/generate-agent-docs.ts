// Writes the agent-facing docs generated from @adp/contracts (see docs/agent/).
// Run with `npm run generate` after changing any tool or error contract.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { GENERATED_FILES } from '@adp/contracts';

const root = join(import.meta.dirname, '..');

for (const [path, render] of Object.entries(GENERATED_FILES)) {
  const target = join(root, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, render());
  console.log(`wrote ${path}`);
}
