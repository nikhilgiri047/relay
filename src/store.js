import { randomBytes } from "node:crypto";

export class StoreError extends Error {}
export class ModelError extends Error {}

const KEY_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

function nowSeconds() {
  return Date.now() / 1000;
}

function endpointFromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    url: row.url,
    description: row.description,
    secret: row.secret,
    enabled: !!row.enabled,
    topics: JSON.parse(row.topics),
    timeout: row.timeout,
    maxAttempts: row.max_attempts,
    circuitState: row.circuit_state,
    consecutiveFailures: row.consecutive_failures,
    circuitOpenedAt: row.circuit_opened_at,
    circuitThreshold: row.circuit_threshold,
    circuitCooldown: row.circuit_cooldown,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function eventFromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    topic: row.topic,
    payload: JSON.parse(row.payload),
    idempotencyKey: row.idempotency_key,
    createdAt: row.created_at,
  };
}

function deliveryFromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    eventId: row.event_id,
    endpointId: row.endpoint_id,
    attempt: row.attempt,
    status: row.status,
    statusCode: row.status_code,
    latencyMs: row.latency_ms,
    error: row.error,
    nextRetryAt: row.next_retry_at,
    createdAt: row.created_at,
    finishedAt: row.finished_at,
  };
}

export function endpointToDict(ep) {
  return {
    id: ep.id,
    url: ep.url,
    description: ep.description,
    enabled: ep.enabled,
    topics: [...ep.topics],
    timeout: ep.timeout,
    maxAttempts: ep.maxAttempts,
    circuitState: ep.circuitState,
    consecutiveFailures: ep.consecutiveFailures,
    createdAt: ep.createdAt,
    updatedAt: ep.updatedAt,
  };
}

export function eventToDict(ev) {
  return {
    id: ev.id,
    topic: ev.topic,
    payload: ev.payload,
    idempotencyKey: ev.idempotencyKey,
    createdAt: ev.createdAt,
  };
}

export function deliveryToDict(d) {
  return {
    id: d.id,
    eventId: d.eventId,
    endpointId: d.endpointId,
    attempt: d.attempt,
    status: d.status,
    statusCode: d.statusCode,
    latencyMs: d.latencyMs,
    error: d.error,
    nextRetryAt: d.nextRetryAt,
    createdAt: d.createdAt,
    finishedAt: d.finishedAt,
  };
}

export function subscribes(topics, topic) {
  if (!topics || topics.length === 0) return true;
  if (topics.includes("*")) return true;
  return topics.some((p) => p === topic || (p.endsWith(".*") && topic.startsWith(p.slice(0, -1))));
}

export function newId(prefix) {
  return `${prefix}_${randomBytes(8).toString("hex")}`;
}

export class Store {
  constructor(database) {
    this.db = database;
    this._cache = new Map();
  }

  // ---- endpoints ----
  getEndpoint(id) {
    const cached = this._cache.get(id);
    if (cached) return cached;
    const row = this.db.queryOne("SELECT * FROM endpoints WHERE id = ?", [id]);
    const ep = endpointFromRow(row);
    if (ep) this._cache.set(id, ep);
    return ep;
  }

  listEndpoints() {
    return this.db.query("SELECT * FROM endpoints ORDER BY created_at").map(endpointFromRow);
  }

  createEndpoint(ep, actor = "system") {
    if (!KEY_RE.test(ep.id)) throw new ModelError("endpoint id must be a lowercase slug");
    if (this.db.queryOne("SELECT 1 FROM endpoints WHERE id = ?", [ep.id])) {
      throw new StoreError(`endpoint '${ep.id}' already exists`);
    }
    if (!String(ep.url).startsWith("http://") && !String(ep.url).startsWith("https://")) {
      throw new ModelError("endpoint url must start with http:// or https://");
    }
    const now = nowSeconds();
    this.db.transaction(() => {
      this.db.execute(
        "INSERT INTO endpoints (id, url, description, secret, enabled, topics, timeout, max_attempts, circuit_state, consecutive_failures, circuit_opened_at, circuit_threshold, circuit_cooldown, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
          ep.id,
          ep.url,
          ep.description || "",
          ep.secret || "",
          ep.enabled === false ? 0 : 1,
          JSON.stringify(ep.topics && ep.topics.length ? ep.topics : ["*"]),
          ep.timeout ?? 10,
          ep.maxAttempts ?? 8,
          ep.circuitState || "closed",
          ep.consecutiveFailures || 0,
          ep.circuitOpenedAt ?? null,
          ep.circuitThreshold ?? 5,
          ep.circuitCooldown ?? 60,
          now,
          now,
        ],
      );
    });
    this._cache.delete(ep.id);
    this.record(actor, "endpoint.created", ep.id, { url: ep.url });
    return this.getEndpoint(ep.id);
  }

  updateEndpoint(id, fields) {
    const ep = this.getEndpoint(id);
    if (!ep) throw new StoreError(`endpoint '${id}' does not exist`);
    const allowed = new Set(["url", "description", "secret", "enabled", "topics", "timeout", "maxAttempts", "circuitState", "consecutiveFailures", "circuitOpenedAt"]);
    for (const [k, v] of Object.entries(fields)) {
      if (allowed.has(k)) ep[k] = v;
    }
    const now = nowSeconds();
    this.db.transaction(() => {
      this.db.execute(
        "UPDATE endpoints SET url=?, description=?, secret=?, enabled=?, topics=?, timeout=?, max_attempts=?, circuit_state=?, consecutive_failures=?, circuit_opened_at=?, updated_at=? WHERE id=?",
        [ep.url, ep.description, ep.secret, ep.enabled ? 1 : 0, JSON.stringify(ep.topics), ep.timeout, ep.maxAttempts, ep.circuitState, ep.consecutiveFailures, ep.circuitOpenedAt, now, id],
      );
    });
    this._cache.delete(id);
    return this.getEndpoint(id);
  }

  deleteEndpoint(id, actor = "system") {
    if (!this.getEndpoint(id)) throw new StoreError(`endpoint '${id}' does not exist`);
    this.db.transaction(() => {
      this.db.execute("DELETE FROM deliveries WHERE endpoint_id = ?", [id]);
      this.db.execute("DELETE FROM endpoints WHERE id = ?", [id]);
    });
    this._cache.delete(id);
    this.record(actor, "endpoint.deleted", id);
  }

  // ---- events ----
  createEvent(ev, actor = "system") {
    const now = ev.createdAt || nowSeconds();
    this.db.transaction(() => {
      this.db.execute("INSERT INTO events (id, topic, payload, idempotency_key, created_at) VALUES (?, ?, ?, ?, ?)", [
        ev.id,
        ev.topic,
        JSON.stringify(ev.payload),
        ev.idempotencyKey || "",
        now,
      ]);
    });
    this.record(actor, "event.created", ev.id, { topic: ev.topic });
    return { ...ev, createdAt: now };
  }

  getEvent(id) {
    return eventFromRow(this.db.queryOne("SELECT * FROM events WHERE id = ?", [id]));
  }

  findEventByIdempotency(key) {
    if (!key) return null;
    return eventFromRow(this.db.queryOne("SELECT * FROM events WHERE idempotency_key = ? ORDER BY created_at LIMIT 1", [key]));
  }

  listEvents(limit = 50) {
    return this.db.query("SELECT * FROM events ORDER BY created_at DESC LIMIT ?", [limit]).map(eventFromRow);
  }

  // ---- deliveries ----
  createDelivery(d) {
    const created = d.createdAt || nowSeconds();
    this.db.transaction(() => {
      this.db.execute(
        "INSERT INTO deliveries (id, event_id, endpoint_id, attempt, status, status_code, latency_ms, error, next_retry_at, created_at, finished_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [d.id, d.eventId, d.endpointId, d.attempt, d.status, d.statusCode ?? null, d.latencyMs ?? null, d.error || "", d.nextRetryAt ?? null, created, d.finishedAt ?? null],
      );
    });
    return { ...d, createdAt: created };
  }

  getDelivery(id) {
    return deliveryFromRow(this.db.queryOne("SELECT * FROM deliveries WHERE id = ?", [id]));
  }

  updateDelivery(d) {
    this.db.transaction(() => {
      this.db.execute("UPDATE deliveries SET attempt=?, status=?, status_code=?, latency_ms=?, error=?, next_retry_at=?, finished_at=? WHERE id=?", [
        d.attempt,
        d.status,
        d.statusCode ?? null,
        d.latencyMs ?? null,
        d.error || "",
        d.nextRetryAt ?? null,
        d.finishedAt ?? null,
        d.id,
      ]);
    });
  }

  listDeliveries({ endpointId = null, status = null, limit = 100, eventId = null } = {}) {
    const clauses = [];
    const params = [];
    if (endpointId) { clauses.push("endpoint_id = ?"); params.push(endpointId); }
    if (status) { clauses.push("status = ?"); params.push(status); }
    if (eventId) { clauses.push("event_id = ?"); params.push(eventId); }
    let sql = "SELECT * FROM deliveries";
    if (clauses.length) sql += ` WHERE ${clauses.join(" AND ")}`;
    sql += " ORDER BY created_at DESC LIMIT ?";
    params.push(limit);
    return this.db.query(sql, params).map(deliveryFromRow);
  }

  pendingDeliveries(now, limit = 50) {
    return this.db
      .query("SELECT * FROM deliveries WHERE status = 'pending' AND (next_retry_at IS NULL OR next_retry_at <= ?) ORDER BY created_at LIMIT ?", [now, limit])
      .map(deliveryFromRow);
  }

  // ---- keys ----
  keyCount() {
    const row = this.db.queryOne("SELECT COUNT(*) AS n FROM api_keys");
    return row ? Number(row.n) : 0;
  }

  listKeys() {
    return this.db.query("SELECT id, name, scope, created_at, last_used_at FROM api_keys ORDER BY created_at").map((r) => ({
      id: r.id,
      name: r.name,
      scope: r.scope,
      createdAt: r.created_at,
      lastUsedAt: r.last_used_at,
    }));
  }

  createKey(name, scope, digest) {
    const keyId = randomBytes(6).toString("hex");
    this.db.execute("INSERT INTO api_keys (id, name, scope, digest, created_at) VALUES (?, ?, ?, ?, ?)", [keyId, name, scope, digest, nowSeconds()]);
    this.record("system", "key.created", keyId, { scope });
    return { id: keyId, name, scope };
  }

  revokeKey(keyId, actor = "system") {
    const row = this.db.queryOne("SELECT id FROM api_keys WHERE id = ?", [keyId]);
    if (!row) return false;
    this.db.execute("DELETE FROM api_keys WHERE id = ?", [keyId]);
    this.record(actor, "key.revoked", keyId);
    return true;
  }

  keyByDigest(digest) {
    const row = this.db.queryOne("SELECT id, name, scope FROM api_keys WHERE digest = ?", [digest]);
    if (!row) return null;
    this.db.execute("UPDATE api_keys SET last_used_at = ? WHERE id = ?", [nowSeconds(), row.id]);
    return { id: row.id, name: row.name, scope: row.scope };
  }

  // ---- audit ----
  record(actor, action, entity = null, detail = null) {
    this.db.execute("INSERT INTO audit (ts, actor, action, entity, detail) VALUES (?, ?, ?, ?, ?)", [
      nowSeconds(),
      actor,
      action,
      entity,
      JSON.stringify(detail || {}),
    ]);
  }

  auditLog(limit = 50, entity = null) {
    const lim = Math.max(1, Math.min(Number(limit) || 50, 500));
    const rows = entity
      ? this.db.query("SELECT * FROM audit WHERE entity = ? ORDER BY id DESC LIMIT ?", [entity, lim])
      : this.db.query("SELECT * FROM audit ORDER BY id DESC LIMIT ?", [lim]);
    return rows.map((r) => ({ id: r.id, ts: r.ts, actor: r.actor, action: r.action, entity: r.entity, detail: JSON.parse(r.detail || "{}") }));
  }

  stats() {
    const endpoints = this.db.queryOne("SELECT COUNT(*) AS n FROM endpoints");
    const events = this.db.queryOne("SELECT COUNT(*) AS n FROM events");
    const deliveries = this.db.query("SELECT status, COUNT(*) AS n FROM deliveries GROUP BY status");
    const dead = this.db.queryOne("SELECT COUNT(*) AS n FROM deliveries WHERE status = 'dead'");
    const byStatus = {};
    for (const r of deliveries) byStatus[r.status] = Number(r.n);
    return {
      endpoints: endpoints ? Number(endpoints.n) : 0,
      events: events ? Number(events.n) : 0,
      deliveries: byStatus,
      deadLetters: dead ? Number(dead.n) : 0,
    };
  }
}
