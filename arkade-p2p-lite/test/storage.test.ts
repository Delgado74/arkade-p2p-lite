import { MIGRATIONS, migrate, type SqlExecutor, type SqlValue } from '../src/lib/storage/migrations';
import { SCHEMA_VERSION } from '../src/lib/storage/schema';

class FakeExecutor implements SqlExecutor {
  statements: string[] = [];
  rows: { version: number }[] = [];

  async execAsync(source: string): Promise<void> {
    this.statements.push(source);
  }

  async runAsync(source: string, params: SqlValue[]): Promise<unknown> {
    this.statements.push(source);
    if (source.startsWith('INSERT INTO schema_migrations')) {
      this.rows.push({ version: Number(params[0]) });
    }
    return { changes: 1 };
  }

  async getAllAsync<T>(): Promise<T[]> {
    return [];
  }

  async getFirstAsync<T>(): Promise<T | null> {
    const max = this.rows.reduce((acc, row) => Math.max(acc, row.version), 0);
    return (max === 0 ? null : { version: max }) as T | null;
  }
}

describe('migrations', () => {
  it('has contiguous, unique versions ending at the schema version', () => {
    const versions = MIGRATIONS.map(migration => migration.version);
    expect(versions).toEqual(
      Array.from({ length: versions.length }, (_, index) => index + 1)
    );
    expect(versions.at(-1)).toBe(SCHEMA_VERSION);
  });

  it('creates every table from the data model', () => {
    const sql = MIGRATIONS.map(migration => migration.sql).join('\n');
    for (const table of [
      'wallet_profiles',
      'settings',
      'orders',
      'trades',
      'escrow_agreements',
      'messages',
      'processed_events',
      'outbox',
      'cursors',
      'arbiter_list_cache',
    ]) {
      expect(sql).toContain(`CREATE TABLE IF NOT EXISTS ${table}`);
    }
  });

  it('enables foreign keys and records applied versions', async () => {
    const db = new FakeExecutor();
    const version = await migrate(db);
    expect(version).toBe(SCHEMA_VERSION);
    expect(db.statements.join('\n')).toContain('PRAGMA foreign_keys = ON');
    expect(db.statements.join('\n')).toContain('INSERT INTO schema_migrations');
  });

  it('is idempotent when already at the latest version', async () => {
    const db = new FakeExecutor();
    db.rows.push({ version: SCHEMA_VERSION });
    const before = db.statements.length;
    const version = await migrate(db);
    expect(version).toBe(SCHEMA_VERSION);
    expect(db.statements.slice(before).join('\n')).not.toContain(
      'INSERT INTO schema_migrations'
    );
  });
});
