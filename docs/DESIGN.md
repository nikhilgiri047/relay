# Design

## Problem

Webhooks are easy to send once and hard to deliver reliably. A sender has to sign the payload so the receiver can trust it, retry transient failures without hammering a broken receiver, stop retrying when a receiver is clearly down, keep an auditable record of every attempt, and give an operator a way to see and replay what died. Relay packages that delivery path into one self-hosted process with a UI that makes the state of each "leg" visible.

## Research and prior art

### 1) Standard Webhooks (signing envelope)

The Standard Webhooks specification defines a portable webhook envelope: three headers (`webhook-id`, `webhook-timestamp`, `webhook-signature`), a signed content string of `"<msg_id>.<timestamp>.<payload>"`, and HMAC-SHA256 signatures carried as space-delimited `v1,<base64>` values (symmetric scheme). The `webhook-id` is stable across retries (so receivers can deduplicate); `webhook-timestamp` is the attempt time (integer Unix seconds) and is checked within a tolerance window to limit replay. Secrets are shared as base64 values prefixed with `whsec_` (the signature is computed over the decoded bytes).

- Spec: https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md
- Project/reference libraries: https://github.com/standard-webhooks/standard-webhooks

**How it shaped Relay.** Relay signs every delivery with `webhook-id` = `msg_<eventId>` (stable per event, so a receiver can dedupe retries of the same event), `webhook-timestamp` = attempt time, and `webhook-signature` = `v1,<base64 HMAC-SHA256>`. The secret accepts a `whsec_` base64 form (with a round-trip check) and falls back to UTF-8 for plain secrets. Verification uses a timing-safe compare and a default 300-second tolerance, matching the spec's replay-protection guidance.

### 2) Exponential backoff with jitter

Marc Brooker's AWS Architecture Blog post "Exponential Backoff and Jitter" shows that plain exponential backoff synchronises retries into waves; adding jitter spreads the load. "Full jitter" (`sleep = uniform(0, min(cap, base * 2^n))`) gives the best spread/work trade-off in the post's simulation and is the default recommended pattern. AWS guidance also caps delays and bounds total retry time.

- https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/
- Related: https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter

**How it shaped Relay.** `delayForAttempt` returns `0` for the first attempt, then `uniform(0, min(cap, base * 2^n))` (full jitter) with `base=5s`, `cap=3600s`. `nextRetryTime` enforces a 24-hour deadline from the event's creation (`createdAt`); when the deadline or `maxAttempts` is reached the delivery is marked dead (never silently dropped).

### 3) Circuit breakers and dead letters

The circuit-breaker pattern (closed → open → half-open) stops a caller from hammering a dependency that is already failing; a dead-letter queue preserves failed work for inspection and explicit replay instead of losing it. Relay applies this per endpoint: consecutive failures open the circuit for a cooldown; a half-open probe either closes on success or reopens on failure. Deliveries that exhaust attempts or the deadline go to the dead-letter vault and can be replayed (a replay creates a fresh delivery/leg, it does not mutate the dead one).

## State of the art and how Relay differs

| Concern | Common state of the art | Relay's choice | Why |
|---|---|---|---|
| Signing | Provider-specific HMAC headers (Stripe-style `t=...,v1=...`, etc.) or bespoke schemes | Standard Webhooks (`webhook-id/timestamp/signature`, `v1` HMAC-SHA256, `whsec_` secrets) | A documented, interoperable envelope with stable id/retry semantics and replay tolerance; easy for receivers to verify with the reference libraries. |
| Retry | Exponential backoff, sometimes without jitter; fixed schedules | Full-jitter exponential backoff (base 5s, cap 1h) + 24h deadline + max attempts | Jitter avoids thundering-herd on recovery; the deadline prevents infinite zombie retries; dead-lettering makes exhaustion explicit. |
| Failure isolation | Global retry queues; ad-hoc disable flags | Per-endpoint circuit breaker (closed/open/half_open, threshold 5, cooldown 60s) + manual enable/disable | A bad receiver is isolated without pausing healthy ones; half-open probes recover automatically. |
| Visibility | Logs/metrics only, or hosted dashboards | Live SSE ticker + delivery ladder + dead-letter vault + audit tape in one UI | For a self-hosted engine, the operator needs per-leg state in real time, not just aggregate counters. |
| Stack | Framework app + external DB/queue | Node 22, zero npm deps, `node:http`, built-in `node:sqlite` (WAL), `node:test` | The delivery logic is small and auditable; fewer moving parts and no supply-chain/runtime extras for the core path. |

## Distinctness (per-project)

Relay is deliberately not a reuse of the prior FastAPI/Python/SQLModel-style service pattern (e.g. the Tollgate signal panel). The runtime, storage, transport, and UI are chosen for this problem:

- **Runtime/HTTP:** Node.js 22 ESM with built-in `node:http` (no Express/Fastify), strict CSP/security headers, and a small JSON error envelope.
- **Persistence:** built-in `node:sqlite` `DatabaseSync` in WAL mode (no ORM, no external DB). Schema covers endpoints, events, deliveries, api_keys, audit.
- **Real-time surface:** Server-Sent Events (`/api/v1/stream`) push delivery snapshots and change events to the UI — chosen because delivery status changes continuously and operators benefit from a live feed without polling.
- **Frontend:** a living mission-control scope deck, rebuilt after studying real control-room references — a phosphor radar scope with rotating sweep, range rings, glow trails, and clickable endpoint contacts (in the spirit of the Splunk AirspaceWatch radar scope and the Drone Forge mission-control concept); a readiness HUD (animated ring + count-up stats + live activity sparkline) that answers “can the tower fly?” first, with nominal systems visually quiet and warnings carrying the only warm alarm color; a tower→transponder route arc with a flying marker that fires on Transmit, plus a TX energy pulse; aurora/grid/scanline ambience behind glass panels; staggered reveals throughout; light/dark themes, 180–320ms easing, skeletons, keyboard shortcuts (`j/k`, `/`, `t`, `p`, `?`, `Esc`), focus rings, `prefers-reduced-motion` support (scope holds still), responsive layout checked at 390px with no unclipped horizontal overflow, no CDNs, strict CSP. All original controls, dialogs, and live SSE behaviour are preserved. It is not a dashboard clone of earlier projects.
- **Verification:** `node --test` (the platform's runner) instead of pytest, because the runtime is Node.

## Threat model / limits (honest)

- API keys are bearer secrets (hashed at rest with a pepper); there is no user/session identity system.
- The in-process worker and SQLite are single-node by design. This is correct for a self-hosted/small-team engine; horizontal scaling would need an external queue/lease model.
- SSRF is only partially bounded by requiring `http(s)` URLs; a production deployment should add egress allow/deny rules.
- Delivery uses `fetch` with an abort timeout; very large response bodies are read as text and truncated in the stored error summary.
- Demo endpoints point at localhost ports that are intentionally offline so retry/DLQ behaviour is observable.
