# Architecture

## Modules

```
src/
  config.js    load/validate env config; generate/persist data/.pepper when unset
  signing.js   Standard Webhooks sign/verify (whsec_ decode, HMAC-SHA256, timing-safe)
  backoff.js   full-jitter exponential delay + 24h deadline
  circuit.js   per-endpoint circuit breaker (closed/open/half_open)
  db.js        node:sqlite DatabaseSync wrapper, WAL, schema + migrations-on-open
  store.js     persistence + domain mapping + audit + idempotency lookup + stats
  security.js  API key generation/digest, scope check, token-bucket rate limiter
  metrics.js   in-memory per-endpoint success/failed counters (snapshot for /stats)
  seed.js      demo endpoints + one sample event (skips non-empty stores)
  worker.js    delivery worker (sign, POST, record outcome, schedule retry / dead-letter)
  app.js       node:http API + static file serving + SSE + auth/rate-limit + error envelope
  main.js      CLI entry (serve/seed/endpoints/publish/deliveries/keys)
static/
  index.html   control-tower shell (no CDN)
  styles.css   light/dark tokens, layout, motion, responsive (360px+)
  app.js       SSE client, endpoint CRUD, publish, replay, keyboard nav, theme toggle
```

## Data model (SQLite, WAL)

- `endpoints` — id (slug PK), url, description, secret, enabled, topics (JSON array), timeout, max_attempts, circuit_state, consecutive_failures, circuit_opened_at, circuit_threshold, circuit_cooldown, created/updated.
- `events` — id, topic, payload (JSON), idempotency_key, created_at. Indexed by idempotency_key.
- `deliveries` — id, event_id, endpoint_id, attempt, status (`pending|success|failed|dead`), status_code, latency_ms, error, next_retry_at, created_at, finished_at. Indexed by (status,next_retry_at) and endpoint.
- `api_keys` — id, name, scope, digest (sha256 peppered), created_at, last_used_at.
- `audit` — append-only action log (ts, actor, action, entity, detail JSON).

## Core flows

### Publish (`POST /api/v1/events`)
1. Auth (`sdk` scope; or open-dev when no keys exist) + rate limit.
2. Validate topic. If `idempotencyKey` is present and already seen, return the existing event (`duplicate: true`).
3. Persist the event and record audit.
4. Dispatch: for each enabled endpoint whose topics match (`*`, exact, or `prefix.*`), create a `pending` delivery (attempt 1, `next_retry_at = now`). (Worker also exposes `dispatchEvent`; the HTTP path creates deliveries directly so the response reflects what was queued.)
5. Broadcast `event.created` over SSE.

### Worker tick (poll, default 0.5s, batch 50)
1. Select pending deliveries whose `next_retry_at <= now`.
2. For each: if endpoint/event missing or endpoint disabled → mark `dead`. If circuit is open → defer `next_retry_at` to circuit cooldown (attempt not consumed) and persist circuit state.
3. Otherwise attempt delivery:
   - body = JSON of `event.payload`.
   - sign with `webhook-id = msg_<eventId>`, current Unix-second timestamp, HMAC-SHA256 over `"<id>.<ts>.<body>"` → `webhook-signature: v1,<base64>`.
   - POST with headers `Content-Type: application/json`, `User-Agent: Relay/1.0`, `webhook-id`, `webhook-timestamp`, `webhook-signature`; abort after endpoint timeout.
   - **2xx:** mark `success`, record success (closes circuit, resets failures), metric + store.
   - **non-2xx / network error:** record failure (increments failures, may open circuit). If `attempt >= maxAttempts` OR the 24h deadline has passed → mark `dead` + audit. Else compute next retry via full-jitter backoff, increment attempt, set `pending` with `next_retry_at`.

### Replay (`POST /api/v1/deliveries/:id/replay` or `/api/v1/dead-letters/:id/replay`)
Admin-only. Loads the original delivery and creates a **new** pending delivery (attempt 1) for the same event/endpoint. The original record is kept for history.

### SSE (`GET /api/v1/stream`)
Authenticated stream. Emits `connected` on open, periodic `deliveries.snapshot` events (latest delivery states) and named change events (`endpoint.*`, `event.created`, `delivery.created`). The UI uses it to refresh lists and the ticker without polling.

## Security controls

- Strict response headers on JSON/static responses: CSP (`default-src 'self'; script-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin`, restrictive `Permissions-Policy`.
- API-key auth with SHA-256(pepper:key) digests; plaintext key returned only at creation. Scopes (`admin` > `sdk`) gate mutating/admin routes.
- Token-bucket rate limiter per client identity.
- Body size cap (`RELAY_MAX_BODY_BYTES`, default 1,000,000 bytes) with 413 on overflow.
- JSON parse/validation errors return a structured error envelope; unknown routes 404.

## Observability / audit

- Append-only `audit` table (actor, action, entity, detail) for endpoint/key/event/replay/dead-letter actions.
- `/api/v1/stats` combines store counts with the in-memory metrics snapshot (success/failed totals and per-endpoint counters).
- The "tower tape" UI panel reads the audit log; the ticker reflects live SSE events.
