/**
 * Migraciones idempotentes. El runner recibe un executor mínimo para poder
 * probarse en Node sin `expo-sqlite`.
 */
import {
  MIGRATION_001,
  MIGRATION_002,
  MIGRATION_003,
  SCHEMA_VERSION,
} from './schema';

export type SqlValue = string | number | null | Uint8Array;

/** Subconjunto de `expo-sqlite` que usa la app. */
export interface SqlExecutor {
  execAsync(source: string): Promise<void>;
  runAsync(source: string, params: SqlValue[]): Promise<unknown>;
  getAllAsync<T>(source: string, params: SqlValue[]): Promise<T[]>;
  getFirstAsync<T>(source: string, params: SqlValue[]): Promise<T | null>;
}

export type Migration = { version: number; sql: string };

export const MIGRATIONS: readonly Migration[] = [
  { version: 1, sql: MIGRATION_001 },
  { version: 2, sql: MIGRATION_002 },
  { version: 3, sql: MIGRATION_003 },
];

const ISO = () => new Date().toISOString();

/**
 * Aplica las migraciones pendientes y devuelve la versión resultante.
 * `PRAGMA foreign_keys` debe activarse en cada conexión.
 */
export async function migrate(executor: SqlExecutor): Promise<number> {
  await executor.execAsync('PRAGMA journal_mode = WAL;');
  await executor.execAsync('PRAGMA foreign_keys = ON;');
  await executor.execAsync(
    'CREATE TABLE IF NOT EXISTS schema_migrations (' +
      'version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);'
  );

  const row = await executor.getFirstAsync<{ version: number | null }>(
    'SELECT MAX(version) AS version FROM schema_migrations',
    []
  );
  let current = row?.version ?? 0;

  for (const migration of MIGRATIONS) {
    if (migration.version <= current) continue;
    await executor.execAsync(migration.sql);
    await executor.runAsync(
      'INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)',
      [migration.version, ISO()]
    );
    current = migration.version;
  }

  if (current !== SCHEMA_VERSION) {
    throw new Error(
      `Esquema local en v${current}; se esperaba v${SCHEMA_VERSION}.`
    );
  }
  return current;
}
