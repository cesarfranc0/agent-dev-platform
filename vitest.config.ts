import { defineConfig } from 'vitest/config';

// Test categories are separated by file suffix so each can run on its own
// (see docs/planning/PLAN.md §F):
//   *.unit.test.ts         pure logic, no I/O, milliseconds
//   *.contract.test.ts     schema/contract stability (from F0.2)
//   *.integration.test.ts  real Postgres / Docker (from F0.3)
const projects = ['unit', 'contract', 'integration'].map((name) => ({
  test: {
    name,
    include: [`{packages,apps}/*/src/**/*.${name}.test.ts`, `test/**/*.${name}.test.ts`],
  },
}));

export default defineConfig({
  test: {
    projects,
    // Contract and integration suites are still empty in F0.1.
    passWithNoTests: true,
  },
});
