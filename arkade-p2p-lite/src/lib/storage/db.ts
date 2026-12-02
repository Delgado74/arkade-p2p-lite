/**
 * Apertura única de SQLite. El SDK y las tablas de la app comparten el mismo
 * executor para no abrir dos conexiones al mismo archivo.
 */
import {
  openDatabaseSync,
  type SQLiteBindValue,
  type SQLiteDatabase,
} from 'expo-sqlite';
import type { SQLExecutor } from '@arkade-os/sdk/repositories/sqlite';
import { migrate, type SqlExecutor, type SqlValue } from './migrations';

export const DATABASE_NAME = 'arkade-p2p-lite.db';

let database: SQLiteDatabase | null = null;
let ready: Promise<SQLiteDatabase> | null = null;

/** `expo-sqlite` acepta params como array; lo adaptamos al executor mínimo. */
const asExecutor = (db: SQLiteDatabase): SqlExecutor => ({
  execAsync: source => db.execAsync(source),
  runAsync: (source, params) =>
    db.runAsync(source, params as SQLiteBindValue[]),
  getAllAsync: <T>(source: string, params: SqlValue[]) =>
    db.getAllAsync<T>(source, params as SQLiteBindValue[]),
  getFirstAsync: <T>(source: string, params: SqlValue[]) =>
    db.getFirstAsync<T>(source, params as SQLiteBindValue[]),
});

export function getDatabase(): Promise<SQLiteDatabase> {
  if (ready) return ready;
  ready = (async () => {
    if (!database) {
      database = openDatabaseSync(DATABASE_NAME);
    }
    await migrate(asExecutor(database));
    return database;
  })();
  return ready;
}

export async function getExecutor(): Promise<SqlExecutor> {
  return asExecutor(await getDatabase());
}

/**
 * Executor con la forma que esperan los repositorios SQLite del SDK. Usa la
 * misma conexión que las tablas de la app.
 */
export async function getSdkExecutor(): Promise<SQLExecutor> {
  const db = await getDatabase();
  return {
    run: async (sql, params) => {
      await db.runAsync(sql, (params ?? []) as SQLiteBindValue[]);
    },
    get: async <T = Record<string, unknown>>(sql: string, params?: unknown[]) => {
      const row = await db.getFirstAsync<T>(
        sql,
        (params ?? []) as SQLiteBindValue[]
      );
      return row ?? undefined;
    },
    all: async <T = Record<string, unknown>>(sql: string, params?: unknown[]) =>
      db.getAllAsync<T>(sql, (params ?? []) as SQLiteBindValue[]),
  };
}
