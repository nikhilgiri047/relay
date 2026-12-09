# API

Base URL: `http://127.0.0.1:8000` (default). All JSON responses use `Content-Type: application/json; charset=utf-8`.

## Auth

- When **no API keys exist**, the API runs in open-dev mode (no key required; actor reported as `open-dev`).
- When keys exist, send a key via `X-API-Key: <key>` or `Authorization: Bearer <key>`.
- Scopes: `sdk` (read/publish/stream) and `admin` (endpoint create/update/delete, key management, replay). A missing/invalid key returns `401 unauthorized`; insufficient scope returns `403 forbidden`.

Rate limit: token bucket, default 600 requests/minute per identity (`429 rate_limited` with `retryAfter`).

## Error envelope

```json
{ "error": { "code": "invalid_input", "message": "topic is required", "fields": [{"path":"topic","message":"topic is required"}] } }
```

Common codes: `invalid_request` (bad JSON), `invalid_input` (422 validation), `unauthorized` (401), `forbidden` (403), `not_found` (404), `conflict` (409, e.g. duplicate endpoint id), `payload_too_large` (413), `rate_limited` (429).

## Routes

### Health / meta
- `GET /api/v1/health` → `{ status, version, endpoints }`
- `GET /api/v1/meta` → `{ version, authMode: "open-dev"|"key-required" }`
- `GET /api/v1/stream` (SSE, `sdk`) → `event: <type>` / `data: <json>` stream. Emits `connected`, `deliveries.snapshot`, and change events (`endpoint.created|updated|deleted`, `event.created`, `delivery.created`). Keepalive comments every 25s.

### Endpoints (transponders)
- `GET /api/v1/endpoints` (`sdk`) → `{ results: [endpoint] }`
- `POST /api/v1/endpoints` (`admin`) — create.
  ```json
  {
    "id": "billing-hook",
    "url": "https://example.com/webhook",
    "description": "optional",
    "secret": "whsec_...",        
    "enabled": true,
    "topics": ["order.*"],
    "timeout": 10,
    "maxAttempts": 8
  }
  ```
  `id` must match `^[a-z0-9][a-z0-9._-]{0,63}$`. `url` must be http(s). Defaults: enabled true, topics `[*]`, timeout 10, maxAttempts 8. Returns `201` with the endpoint.
- `GET /api/v1/endpoints/:id` (`sdk`)
- `PATCH /api/v1/endpoints/:id` (`admin`) — partial update of `url, description, secret, enabled, topics, timeout, maxAttempts`. Returns updated endpoint.
- `DELETE /api/v1/endpoints/:id` (`admin`) — deletes endpoint and its deliveries. Returns `204`.

Endpoint shape (response): `{ id, url, description, enabled, topics, timeout, maxAttempts, circuitState, consecutiveFailures, createdAt, updatedAt }`.

### Events
- `POST /api/v1/events` (`sdk`) — publish and dispatch.
  ```json
  { "topic": "order.paid", "payload": {"order":"o_1"}, "idempotencyKey": "optional-key" }
  ```
  - New event: `201` `{ "event": {...}, "duplicate": false }` and a pending delivery is created per enabled subscribed endpoint.
  - Reused idempotency key: `200` `{ "event": {...}, "duplicate": true }` (no new dispatch).
- `GET /api/v1/events?limit=50` (`sdk`) → `{ results: [event] }` (newest first, limit <= 200).
- `GET /api/v1/events/:id` (`sdk`) → `{ event, deliveries: [...] }`.

### Deliveries
- `GET /api/v1/deliveries?endpoint=<id>&status=<pending|success|failed|dead>&limit=100` (`sdk`) → `{ results: [delivery] }`.
- `GET /api/v1/deliveries/:id` (`sdk`) → delivery.
- `POST /api/v1/deliveries/:id/replay` (`admin`) → `201` new pending delivery (fresh attempt 1) for the same event/endpoint. Also accepted as `POST /api/v1/dead-letters/:id/replay`.
- `GET /api/v1/dead-letters?limit=100` (`sdk`) → `{ results: [delivery] }` (status `dead`).

Delivery shape: `{ id, eventId, endpointId, attempt, status, statusCode, latencyMs, error, nextRetryAt, createdAt, finishedAt }`.

### Stats / audit / keys
- `GET /api/v1/stats` (`sdk`) → `{ endpoints, events, deliveries: {<status>: n}, deadLetters, evaluation: { since, total, byStatus, byEndpoint } }`.
- `GET /api/v1/audit?limit=60&entity=<id>` (`sdk`) → `{ results: [{ id, ts, actor, action, entity, detail }] }`.
- `GET /api/v1/keys` (`admin`) → `{ results: [{ id, name, scope, createdAt, lastUsedAt }] }` (no digests).
- `POST /api/v1/keys` (`admin`) → `201` `{ id, name, scope, key }` (plaintext `key` is returned once).
  ```json
  { "name": "ops", "scope": "admin" }
  ```
- `DELETE /api/v1/keys/:id` (`admin`) → `204`.

### Docs
- `GET /api/v1/openapi.json` — small OpenAPI 3.1 document.
- `GET /api/docs` — minimal HTML doc page.

## Delivery signing (what the receiver gets)

For each attempt Relay POSTs the JSON payload body with:

```
Content-Type: application/json
User-Agent: Relay/1.0
webhook-id: msg_<eventId>
webhook-timestamp: <unix-seconds>
webhook-signature: v1,<base64 hmac-sha256(secret, "<webhook-id>.<webhook-timestamp>.<body>")>
```

`webhook-id` is stable per event (retries keep it); `webhook-timestamp` is the attempt time. Receivers should verify the signature and reject timestamps outside their tolerance window (Standard Webhooks guidance: 5 minutes), and dedupe by `webhook-id`.
