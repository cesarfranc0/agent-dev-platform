// Applies pending migrations to the database in DATABASE_URL.
import { createDatabase, loadDatabaseUrl, runMigrations } from '@adp/db';

const { db, close } = createDatabase(loadDatabaseUrl());
try {
  await runMigrations(db);
  console.log('migrations applied');
} finally {
  await close();
}
