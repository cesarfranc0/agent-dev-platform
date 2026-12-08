// drizzle-kit reads this to generate SQL migrations from the schema.
// Migrations are committed and applied by `npm run db:migrate` (and by tests).
import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './packages/db/src/schema.ts',
  out: './packages/db/migrations',
});
