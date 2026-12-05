import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { dbPath } from './paths.ts';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS signals (
  id          INTEGER PRIMARY KEY,
  source      TEXT NOT NULL,
  external_id TEXT NOT NULL,
  kind        TEXT NOT NULL,
  session_id  TEXT,
  project     TEXT,
  ts          TEXT,
  text        TEXT NOT NULL,
  context     TEXT,
  rule_id     INTEGER REFERENCES rules(id),
  UNIQUE (source, external_id)
);
CREATE TABLE IF NOT EXISTS rules (
  id         INTEGER PRIMARY KEY,
  key        TEXT NOT NULL UNIQUE,
  text       TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'candidate',
  scope      TEXT NOT NULL DEFAULT 'global',
  kind        TEXT NOT NULL DEFAULT 'unsure',
  kind_source TEXT NOT NULL DEFAULT 'heuristic',
  kind_reason TEXT,
  origin      TEXT NOT NULL DEFAULT 'learned',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS scan_state (
  file  TEXT PRIMARY KEY,
  size  INTEGER NOT NULL,
  mtime REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS injections (
  id         INTEGER PRIMARY KEY,
  ts         TEXT NOT NULL,
  session_id TEXT,
  project    TEXT,
  rule_ids   TEXT NOT NULL,
  chars      INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS reads (
  session_id TEXT NOT NULL,
  file       TEXT NOT NULL,
  range_key  TEXT NOT NULL,
  mtime      REAL NOT NULL,
  size       INTEGER NOT NULL,
  ts         TEXT NOT NULL,
  PRIMARY KEY (session_id, file, range_key)
);
CREATE TABLE IF NOT EXISTS sessions (
  session_id      TEXT PRIMARY KEY,
  project         TEXT,
  transcript_path TEXT,
  context_tokens  INTEGER NOT NULL DEFAULT 0,
  warned_tokens   INTEGER NOT NULL DEFAULT 0,
  last_ts         TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS saver_events (
  id          INTEGER PRIMARY KEY,
  ts          TEXT NOT NULL,
  session_id  TEXT,
  project     TEXT,
  kind        TEXT NOT NULL,
  detail      TEXT,
  saved_chars INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS remember_offers (
  id         INTEGER PRIMARY KEY,
  ts         TEXT NOT NULL,
  session_id TEXT,
  text       TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS procedures (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  scope       TEXT NOT NULL DEFAULT 'global',
  description TEXT NOT NULL,
  body        TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  UNIQUE (name, scope)
);
CREATE INDEX IF NOT EXISTS signals_rule ON signals(rule_id);
CREATE INDEX IF NOT EXISTS sessions_project ON sessions(project, last_ts);
`;

export type Db = DatabaseSync;

export function openDb(path: string = dbPath()): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  migrate(db);
  return db;
}

/** Add columns introduced after a database was first created. */
const RULE_COLUMNS: Record<string, string> = {
  kind: `TEXT NOT NULL DEFAULT 'unsure'`,
  kind_source: `TEXT NOT NULL DEFAULT 'heuristic'`,
  kind_reason: `TEXT`,
  origin: `TEXT NOT NULL DEFAULT 'learned'`,
};

function migrate(db: DatabaseSync): void {
  const existing = new Set((db.prepare(`PRAGMA table_info(rules)`).all() as { name: string }[]).map((c) => c.name));
  for (const [col, def] of Object.entries(RULE_COLUMNS)) {
    if (!existing.has(col)) db.exec(`ALTER TABLE rules ADD COLUMN ${col} ${def}`);
  }
}

export function transaction<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
