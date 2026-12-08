import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GENERATED_FILES, renderToolsJson } from './generate.ts';

const root = resolve(import.meta.dirname, '../../..');
const readCommitted = (path: string) => readFileSync(join(root, path), 'utf8');

type ToolEntry = { name: string; version: string; input_schema: unknown; output_schema: unknown };
const toolsOf = (json: string) => (JSON.parse(json) as { tools: ToolEntry[] }).tools;

describe('generated agent docs', () => {
  // Runs first on purpose: a schema change without a version bump should be
  // reported as such, not as a generic "file is stale".
  it('every tool whose schema changed also changed its version', () => {
    const committed = new Map(
      toolsOf(readCommitted('docs/agent/tools.json')).map((t) => [t.name, t]),
    );
    const unbumped = toolsOf(renderToolsJson())
      .filter((tool) => {
        const before = committed.get(tool.name);
        if (!before || before.version !== tool.version) return false;
        const schemas = (t: ToolEntry) => JSON.stringify([t.input_schema, t.output_schema]);
        return schemas(before) !== schemas(tool);
      })
      .map((tool) => tool.name);
    expect(unbumped, `Schema changed without a version bump: ${unbumped.join(', ')}`).toEqual([]);
  });

  it.each(Object.keys(GENERATED_FILES))('%s matches a fresh generation', (path) => {
    const render = GENERATED_FILES[path] as () => string;
    expect(readCommitted(path), `${path} is stale: run \`npm run generate\``).toBe(render());
  });
});

describe('tools.json', () => {
  const tools = new Map(toolsOf(renderToolsJson()).map((t) => [t.name, t]));
  type Schema = { required?: string[]; properties: Record<string, { untrusted?: boolean }> };

  it('marks untrusted fields in the JSON Schema agents receive', () => {
    const output = tools.get('get_issue')?.output_schema as Schema;
    expect(output.properties['body']?.untrusted).toBe(true);
    expect(output.properties['url']?.untrusted).toBeUndefined();
  });

  it('does not require arguments that have defaults', () => {
    const input = tools.get('list_files')?.input_schema as Schema;
    expect(input.required).toEqual(['run_id']);
  });
});
