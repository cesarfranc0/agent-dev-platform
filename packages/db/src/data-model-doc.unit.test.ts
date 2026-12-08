import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import * as schema from './schema.ts';

// Keeps docs/architecture/data-model.md honest: every table in the schema has
// an entity in the diagram, and the diagram has no tables that don't exist.
const doc = readFileSync(
  join(import.meta.dirname, '../../../docs/architecture/data-model.md'),
  'utf8',
);

const schemaTables = Object.values(schema as Record<string, unknown>)
  .filter((value): value is PgTable => value instanceof PgTable)
  .map((table) => getTableConfig(table).name)
  .sort();

const documentedTables = [...doc.matchAll(/^ {2}([a-z_]+) \{$/gm)].map((m) => m[1]).sort();

describe('data model documentation', () => {
  it('documents exactly the tables in the schema', () => {
    expect(documentedTables).toEqual(schemaTables);
  });
});
