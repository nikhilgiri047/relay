import { DatabaseSync } from "node:sqlite";
import { dirname } from "node:path";
import { mkdirSync } from "node:fs";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS endpoints (
    id TEXT PRIMARY KEY,
    url TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    secret TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1,
    topics TEXT NOT NULL DEFAULT '["*"]',
    timeout INTEGER NOT NULL DEFAULT 10,
    max_attempts INTEGER NOT NULL DEFAULT 8,
    circuit_state TEXT NOT NULL DEFAULT 'closed',
    consecutive_failures INTEGER NOT NULL DEFAULT 0,
    circuit_opened_at REAL,
    circuit_threshold INTEGER NOT NULL DEFAULT 5,
    circuit_cooldown INTEGER NOT NULL DEFAULT 60,
    created_at REAL NOT NULL,
    updated_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY,
    topic TEXT NOT NULL,
    payload TEXT NOT NULL,
    idempotency_key TEXT NOT NULL DEFAULT '',
    created_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS events_idem ON events (idempotency_key) WHERE idempotency_key != '';
CREATE TABLE IF NOT EXISTS deliveries (
    id TEXT PRIMARY KEY,
    event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    endpoint_id TEXT NOT NULL REFERENCES endpoints(id) ON DELETE CASCADE,
    attempt INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'pending',
    status_code INTEGER,
    latency_ms REAL,
    error TEXT NOT NULL DEFAULT '',
    next_retry_at REAL,
    created_at REAL NOT NULL,
    finished_at REAL
);
CREATE INDEX IF NOT EXISTS deliveries_status ON deliveries (status, next_retry_at);
CREATE INDEX IF NOT EXISTS deliveries_event ON deliveries (event_id);
CREATE INDEX IF NOT EXISTS deliveries_endpoint ON deliveries (endpoint_id, created_at DESC);
CREATE TABLE IF NOT EXISTS api_keys (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    scope TEXT NOT NULL,
    digest TEXT NOT NULL,
    created_at REAL NOT NULL,
    last_used_at REAL
);
CREATE TABLE IF NOT EXISTS audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts REAL NOT NULL,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    entity TEXT,
    detail TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS audit_ts ON audit (id DESC);
`;

export class Database {
  constructor(path) {
    this.path = String(path);
    if (this.path !== ":memory:") {
      mkdirSync(dirname(this.path), { recursive: true });
    }
    this._db = new DatabaseSync(this.path);
    this._db.exec("PRAGMA journal_mode=WAL");
    this._db.exec("PRAGMA synchronous=NORMAL");
    this._db.exec("PRAGMA foreign_keys=ON");
    this._db.exec(SCHEMA);
  }

  get connection() {
    return this._db;
  }

  query(sql, params = []) {
    return this._db.prepare(sql).all(...params);
  }

  queryOne(sql, params = []) {
    const row = this._db.prepare(sql).get(...params);
    return row === undefined ? null : row;
  }

  execute(sql, params = []) {
    const info = this._db.prepare(sql).run(...params);
    return Number(info.lastInsertRowid);
  }

  transaction(fn) {
    this._db.exec("BEGIN");
    try {
      const result = fn(this._db);
      this._db.exec("COMMIT");
      return result;
    } catch (err) {
      this._db.exec("ROLLBACK");
      throw err;
    }
  }

  close() {
    this._db.close();
  }
}
