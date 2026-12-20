import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { COMMON_ERRORS } from './tool-definition.ts';
import { TOOL_NAMES } from './tool-names.ts';
import { getIssue, getTask, listTasks, TOOL_DEFINITIONS } from './tools.ts';

// Rules every tool must follow (docs/notes/F0.2b-approach.md). Agents rely on
// them, so they are contract tests rather than conventions.
const byName = TOOL_DEFINITIONS.map((tool) => [tool.name, tool] as const);

describe('tool registry', () => {
  it('has unique tool names', () => {
    const names = TOOL_DEFINITIONS.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('defines every listed tool except the ones explicitly deferred', () => {
    const defined = new Set<string>(TOOL_DEFINITIONS.map((t) => t.name));
    const missing = TOOL_NAMES.filter((name) => !defined.has(name));
    // Changing this list should be a deliberate act (M2 / Phase 6).
    expect(missing).toEqual(['run_linter', 'run_typecheck', 'run_verification']);
  });
});

describe.each(byName)('tool %s', (_name, tool) => {
  const inputKeys = Object.keys(tool.input.shape);

  it('has a semver version and an informative, bounded description', () => {
    expect(tool.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(tool.description.length).toBeGreaterThanOrEqual(40);
    expect(tool.description.length).toBeLessThanOrEqual(1024);
  });

  it('requires at least one scope', () => {
    expect(tool.requiredScopes.length).toBeGreaterThan(0);
  });

  it('is run-scoped if and only if it takes a run_id', () => {
    expect(tool.runStates !== null).toBe(inputKeys.includes('run_id'));
  });

  it('takes an idempotency_key when it changes GitHub', () => {
    if (tool.sideEffects.includes('github')) expect(inputKeys).toContain('idempotency_key');
  });

  it('lists only tool-specific errors, without duplicates', () => {
    expect(new Set(tool.errors).size).toBe(tool.errors.length);
    for (const code of tool.errors) expect(COMMON_ERRORS).not.toContain(code);
  });

  it('only allows write side effects for tools with a write-capable scope', () => {
    const readOnlyScopes = ['task:read', 'repo:read'];
    if (tool.requiredScopes.every((s) => readOnlyScopes.includes(s))) {
      expect(tool.sideEffects).toEqual([]);
    }
  });
});

describe('untrusted text', () => {
  // Text written by GitHub users reaches agents only through fields marked
  // UNTRUSTED, so an agent (and its prompt) can tell data from instructions.
  type Node = { properties?: Record<string, Node>; items?: Node; [key: string]: unknown };
  /** The JSON Schema node at a path of property names, stepping into array items. */
  const field = (schema: z.ZodType, path: readonly string[]) =>
    path.reduce<Node>(
      (node, key) => (node.items ?? node).properties![key]!,
      z.toJSONSchema(schema, { io: 'output' }) as Node,
    );

  it.each([
    ['list_tasks', ['tasks', 'title'], listTasks.output],
    ['get_task', ['issue', 'title'], getTask.output],
    ['get_issue', ['title'], getIssue.output],
    ['get_issue', ['body'], getIssue.output],
  ] as const)('%s marks %j as untrusted', (_tool, path, schema) => {
    const node = field(schema, path);
    expect(node['untrusted']).toBe(true);
    expect(String(node['description'])).toMatch(/^UNTRUSTED:/);
  });
});
