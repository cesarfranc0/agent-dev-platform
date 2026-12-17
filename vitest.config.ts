import { defineConfig } from 'vitest/config';

// Test categories are separated by file suffix so each can run on its own
// (see docs/planning/PLAN.md §F):
//   *.unit.test.ts         pure logic, no I/O, milliseconds
//   *.contract.test.ts     schema/contract stability
//   *.integration.test.ts  real Postgres (and Docker sandboxes, from Phase 2)
//   *.live.test.ts         real external services (GitHub); needs credentials,
//                          so it never runs in `npm run verify`
const include = (name: string) => [
  `{packages,apps}/*/src/**/*.${name}.test.ts`,
  `test/**/*.${name}.test.ts`,
];

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: include('unit') } },
      { test: { name: 'contract', include: include('contract') } },
      {
        test: {
          name: 'integration',
          include: include('integration'),
          // Migrates the template database once per run (packages/db/src/testing.ts).
          globalSetup: ['test/integration-setup.ts'],
        },
      },
      {
        test: { name: 'live', include: include('live'), testTimeout: 30_000, hookTimeout: 60_000 },
      },
    ],
  },
});
