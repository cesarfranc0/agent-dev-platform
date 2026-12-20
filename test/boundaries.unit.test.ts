import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Package boundary check (PLAN §D).
 *
 * npm's shared node_modules lets any package import anything that happens to be
 * installed. This test makes the intended architecture executable:
 *   1. every bare import is declared in the package's own package.json
 *      (test files and shared test suites, *.test.ts and *.suite.ts, may also
 *      use the root devDependencies, e.g. vitest);
 *   2. internal (@adp/*) dependencies follow the allowed direction below;
 *   3. relative imports never reach into another package's folder.
 */

// Which internal packages each package may depend on. Adding a package forces
// a conscious decision here.
const ALLOWED_INTERNAL: Record<string, string[]> = {
  '@adp/contracts': [],
  '@adp/core': ['@adp/contracts'],
  '@adp/db': ['@adp/contracts'],
  '@adp/evals': [],
  '@adp/github': ['@adp/core'],
  '@adp/server': ['@adp/contracts', '@adp/core', '@adp/db', '@adp/github'],
  '@adp/tools': ['@adp/contracts', '@adp/core', '@adp/db', '@adp/github'],
};

const root = resolve(import.meta.dirname, '..');

type PackageJson = {
  name: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};
const readJson = (file: string) => JSON.parse(readFileSync(file, 'utf8')) as PackageJson;
const rootPkg = readJson(join(root, 'package.json'));

const workspaceDirs = ['packages', 'apps'].flatMap((group) => {
  try {
    return readdirSync(join(root, group)).map((name) => join(root, group, name));
  } catch {
    return []; // e.g. apps/ does not exist yet
  }
});

const IMPORT_PATTERN =
  /(?:^|\s)(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|^\s*import\s*['"]([^'"]+)['"]/gm;

function extractImports(source: string): string[] {
  return [...source.matchAll(IMPORT_PATTERN)].map((m) => (m[1] ?? m[2] ?? m[3]) as string);
}

/** 'zod' → 'zod', '@scope/pkg/sub' → '@scope/pkg', 'node:fs' → null, './x' → null */
function packageNameOf(specifier: string): string | null {
  if (specifier.startsWith('.') || specifier.startsWith('node:')) return null;
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? `${parts[0]}/${parts[1]}` : (parts[0] ?? null);
}

describe('import extraction', () => {
  it('finds static, re-export, dynamic and side-effect imports', () => {
    const source = [
      "import { z } from 'zod';",
      "import type { Logger } from 'pino';",
      "export { x } from './x.ts';",
      "const m = await import('@adp/core');",
      "import 'reflect-metadata';",
    ].join('\n');
    expect(extractImports(source)).toEqual([
      'zod',
      'pino',
      './x.ts',
      '@adp/core',
      'reflect-metadata',
    ]);
  });

  it('maps specifiers to package names', () => {
    expect(packageNameOf('zod')).toBe('zod');
    expect(packageNameOf('@adp/core/sub')).toBe('@adp/core');
    expect(packageNameOf('node:fs')).toBeNull();
    expect(packageNameOf('./local.ts')).toBeNull();
  });
});

describe.each(workspaceDirs.map((dir) => [relative(root, dir), dir]))(
  'package %s',
  (_label, dir) => {
    const pkg = readJson(join(dir, 'package.json'));
    const declared = new Set(Object.keys(pkg.dependencies ?? {}));
    const rootDev = new Set(Object.keys(rootPkg.devDependencies ?? {}));
    const files = readdirSync(join(dir, 'src'), { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.ts'))
      .map((f) => join(dir, 'src', f));

    it('is listed in ALLOWED_INTERNAL', () => {
      expect(Object.keys(ALLOWED_INTERNAL)).toContain(pkg.name);
    });

    it('only depends on allowed internal packages', () => {
      const internal = [...declared].filter((d) => d.startsWith('@adp/'));
      for (const dep of internal) expect(ALLOWED_INTERNAL[pkg.name] ?? []).toContain(dep);
    });

    it('imports only what it declares', () => {
      const problems: string[] = [];
      for (const file of files) {
        const isTest = /\.(test|suite)\.ts$/.test(file);
        for (const specifier of extractImports(readFileSync(file, 'utf8'))) {
          const name = packageNameOf(specifier);
          if (specifier.startsWith('.')) {
            const target = resolve(dirname(file), specifier);
            if (!target.startsWith(dir + '/'))
              problems.push(`${relative(root, file)}: '${specifier}' leaves the package`);
          } else if (name && !declared.has(name) && !(isTest && rootDev.has(name))) {
            problems.push(`${relative(root, file)}: '${name}' is not declared in package.json`);
          }
        }
      }
      expect(problems).toEqual([]);
    });
  },
);
