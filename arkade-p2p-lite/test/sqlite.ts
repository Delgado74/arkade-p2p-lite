import initSqlJs, { type Database } from 'sql.js';
import { MIGRATIONS } from '../src/lib/storage/migrations';
import type { SqlExecutor, SqlValue } from '../src/lib/storage/migrations';

/** SQLite real en memoria para probar repositorios y coordinación de comercio. */
export async function createTestDatabase(): Promise<{
  db: SqlExecutor;
  raw: Database;
}> {
  const SQL = await initSqlJs();
  const raw = new SQL.Database();
  // Se aplican todas las migraciones, igual que en el dispositivo.
  for (const migration of MIGRATIONS) raw.exec(migration.sql);
  return {
    raw,
    db: {
      execAsync: async source => {
        raw.exec(source);
      },
      runAsync: async (source, params: SqlValue[]) => {
        raw.run(source, params as never);
        return { changes: raw.getRowsModified() };
      },
      getFirstAsync: async <T>(source: string, params: SqlValue[]) => {
        const statement = raw.prepare(source);
        try {
          statement.bind(params as never);
          if (!statement.step()) return null;
          return statement.getAsObject() as T;
        } finally {
          statement.free();
        }
      },
      getAllAsync: async <T>(source: string, params: SqlValue[]) => {
        const statement = raw.prepare(source);
        const rows: T[] = [];
        try {
          statement.bind(params as never);
          while (statement.step()) {
            rows.push(statement.getAsObject() as T);
          }
          return rows;
        } finally {
          statement.free();
        }
      },
    },
  };
}
