import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import Database from 'better-sqlite3';
import { EXPECTED_TABLES, MIGRATIONS, SCHEMA_VERSION, missingTables, openDatabase, runMigrations, schemaVersion } from '../db';

const dir = mkdtempSync(path.join(tmpdir(), 'agt-db-test-'));
after(() => rmSync(dir, { recursive: true, force: true }));

describe('database migrations', () => {
  it('numbers migrations consecutively from 1', () => {
    assert.deepEqual(MIGRATIONS.map((migration) => migration.version), MIGRATIONS.map((_, index) => index + 1));
    assert.equal(SCHEMA_VERSION, MIGRATIONS.length);
  });

  it('creates the full schema on an empty database', () => {
    const db = openDatabase(path.join(dir, 'empty.sqlite'));
    try {
      assert.equal(schemaVersion(db), SCHEMA_VERSION);
      assert.deepEqual(missingTables(db), []);
      assert.ok(EXPECTED_TABLES.length > 0);
    } finally {
      db.close();
    }
  });

  it('creates STRICT tables with record timestamps (DATA-8)', () => {
    const db = openDatabase(path.join(dir, 'strict.sqlite'));
    try {
      for (const table of EXPECTED_TABLES) {
        const sql = (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) as { sql: string }).sql;
        assert.match(sql, /\) STRICT$/, `${table} is STRICT`);
        assert.match(sql, /created_at TEXT NOT NULL/, `${table} has created_at`);
      }
    } finally {
      db.close();
    }
  });

  it('refuses a database newer than the application supports', () => {
    const db = new Database(path.join(dir, 'newer.sqlite'));
    try {
      db.pragma(`user_version = ${SCHEMA_VERSION + 1}`);
      assert.throws(() => runMigrations(db), /newer than this application supports/);
    } finally {
      db.close();
    }
  });
});
