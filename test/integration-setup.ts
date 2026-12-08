// Vitest global setup for the integration project: runs once per test run,
// before any integration test file, and migrates the template database that
// each test file copies (see packages/db/src/testing.ts).
import { prepareTemplateDatabase } from '@adp/db/testing';

export default async function setup(): Promise<void> {
  await prepareTemplateDatabase();
}
