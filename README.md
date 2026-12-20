# relay

> **Most webhook tools deliver. Relay delivers, signs, and proves.**

Self-hosted webhook delivery engine: HMAC-SHA256 signing, exponential backoff, circuit breaker, dead-letter replay, and SSE control tower. Zero dependencies. Runs entirely offline.

**Who it's for:** teams needing webhook delivery without a SaaS subscription, developers building event-driven systems locally, and anyone who wants to inspect and replay failed deliveries.

<p align="center">
  <a href="https://github.com/nikhilgiri047/relay/actions/workflows/ci.yml"><img src="https://github.com/nikhilgiri047/relay/actions/workflows/ci.yml/badge.svg" alt="CI status" /></a>
  <a href="https://github.com/nikhilgiri047/relay/releases"><img src="https://img.shields.io/github/v/release/nikhilgiri047/relay?color=7c3aed&label=release" alt="Latest release" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-22c55e.svg" alt="MIT license" /></a>
  <img src="https://img.shields.io/badge/runtime-Node.js%2022%2B-339933?logo=node.js&logoColor=white" alt="Node.js 22+" />
  <img src="https://img.shields.io/badge/dependencies-zero-0ea5e9" alt="Zero dependencies" />
</p>

<p align="center">
  <img src="docs/screenshots/overview.png" alt="Relay dashboard: delivery feed, circuit breaker status, and dead-letter vault" width="100%" />
</p>

### The 5 capabilities

Deliver webhooks and receive:

- **HMAC-SHA256 signing** — Standard Webhooks headers on every delivery
- **Exponential backoff** — full jitter on retries
- **Circuit breaker** — per-endpoint on repeated failures
- **Dead-letter vault** — replay failed deliveries
- **Live delivery feed** — SSE control tower

### What you'll get

Run relay and receive:

- **HMAC-SHA256 signing** — Standard Webhooks headers on every delivery
- **Exponential backoff** — full jitter on retries
- **Per-endpoint circuit breaker** — on repeated failures
- **Dead-letter vault** — replay failed deliveries
- **Live delivery feed** — SSE control tower
- **Open dev mode** and key-required auth modes
- **One SQLite file** — stores endpoints, events, and attempts
- **Zero dependencies** on Node 22+ (built-in http, sqlite, test)

## Contents

- [Why relay?](#why-relay)
- [Key features](#key-features)
- [Quick start](#quick-start)
- [Example output](#example-output)
- [The 5 capabilities](#the-5-capabilities)
- [How it works](#how-it-works)
- [API](#api)
- [Dashboard](#dashboard)
- [Limitations](#limitations)
- [Documentation](#documentation)
- [FAQ](#faq)
- [Getting help](#getting-help)
- [Contributing](#contributing)
- [License](#license)
- [Roadmap](#roadmap)

## Why relay?

A delivery engine is only useful when you can see what happened to each leg. Relay keeps publish, dispatch, worker, audit, and a live SSE ticker in one process — so a local run or a single container is enough to inspect and replay failures.

| | Relay | Typical alternative |
| --- | :---: | :---: |
| Inspect and replay every failure locally | Yes | Dashboard or logs only |
| Circuit breaker per endpoint | Yes | External service |
| One process, one SQLite file | Yes | Queue plus database |
| HMAC-SHA256 signing built-in | Yes | Manual implementation |

## Key features

- HMAC-SHA256 signing with Standard Webhooks headers
- Exponential backoff with full jitter
- Per-endpoint circuit breaker on repeated failures
- Dead-letter vault with replay
- Live delivery feed over SSE
- Open dev mode and key-required auth modes
- One SQLite file stores endpoints, events, and attempts
- Zero dependencies on Node 22+ (built-in http, sqlite, test)

## Quick start

**Requirements:** Node.js 22+. Zero runtime dependencies (built-in node:sqlite).

1. Install:

   ```bash
   npm install
   ```

2. Start the control tower:

   ```bash
   npm start
   ```

   A local control tower at http://127.0.0.1:8000 with demo endpoints and a sample event.

3. Run tests:

   ```bash
   npm test
   ```

## Example output

```
Relay v1.0.0
Control tower: http://127.0.0.1:8000
Endpoints: 3 registered
Events: 12 delivered, 2 failed, 1 dead-lettered

Delivery log:
  1. POST /webhooks/orders → 200 OK (1.2s)
  2. POST /webhooks/orders → 200 OK (0.8s)
  3. POST /webhooks/users  → 500 Error → retry in 2s → 200 OK
  4. POST /webhooks/payments → 503 Service Unavailable → circuit open

Circuit breaker:
  /webhooks/payments: OPEN (3 failures, retry in 30s)

Dead letter:
  1 event waiting for replay
```

## The 5 capabilities

**HMAC-SHA256 signing** — Standard Webhooks headers on every delivery. Verify authenticity with standard signature headers.

**Exponential backoff** — full jitter on retries. Prevents thundering herd on retry.

**Circuit breaker** — per-endpoint on repeated failures. Stops hammering a failing endpoint.

**Dead-letter vault** — replay failed deliveries. Inspect and replay any failed event.

**Live delivery feed** — SSE control tower. Real-time delivery status over server-sent events.

## How it works

The analysis is deterministic and explainable. Core building blocks:

- HMAC-SHA256 signature verification
- Exponential backoff with full jitter
- Circuit breaker state machine
- Dead-letter storage and replay

Every result is computed locally. No cloud calls, no telemetry, no hidden heuristics.

## API

```js
import { publish, dispatch, replay, getCircuitStatus } from 'relay';

const result = publish({ topic: 'orders', payload: { id: 123 } });
console.log(result.eventId, result.deliveries);

const replayed = replay(deadLetterId);
console.log(replayed.success, replayed.attempts);

const circuit = getCircuitStatus('/webhooks/payments');
console.log(circuit.state, circuit.failures, circuit.retryIn);
```

Advanced helpers are available on the same instance: `getDeliveryLog, getEndpointStats, getDeadLetters, getDeliveryFeed`.

## Dashboard

The local dashboard (`ui/dashboard.html`) shows the delivery feed, circuit breaker status, and dead-letter vault. It supports light and dark themes. It runs fully offline: no CDNs, no network calls.

## Limitations

- Input must be webhook event payloads.
- Circuit breaker uses a fixed failure threshold; configurable thresholds are not supported.
- Dead-letter replay requires manual intervention; automatic replay is not supported.
- The dashboard shows sample data; load your own endpoints to see real numbers.

## Documentation

- [`docs/`](docs/) — architecture, API, and benchmarks (API.md, ARCHITECTURE.md, BENCHMARKS.md, DESIGN.md)
- [PRIOR_ART.md](PRIOR_ART.md) — prior art and where this project adds value
- [SECURITY.md](SECURITY.md) — how to report a vulnerability
- [CONTRIBUTING.md](CONTRIBUTING.md) — development setup and pull request rules
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) — community standards

## FAQ

**Does it run in a browser?** The dashboard is plain HTML/CSS/JS and works offline. The relay engine runs on Node.js.

**Can I use it in CI?** Yes. Call the API functions in a Node script and fail the build on delivery failures.

**Does it send data anywhere?** No. All computation runs on your machine.

**Why not just use a webhook service?** Webhook services require a subscription. Relay runs locally with one SQLite file and zero dependencies.

## Getting help

- Open an [issue](https://github.com/nikhilgiri047/relay/issues) for bugs or feature requests.
- Start a [discussion](https://github.com/nikhilgiri047/relay/discussions) for questions.
- See [SECURITY.md](SECURITY.md) to report a vulnerability privately.

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first, run the test suite, and keep changes focused.

```bash
npm install
npm test
```

## License

MIT &copy; [nikhilgiri047](https://github.com/nikhilgiri047/relay). See [LICENSE](LICENSE). This project is free to use, modify, and distribute.

## Roadmap

- [ ] GitHub Action for CI webhook testing
- [ ] Webhook verification helpers for consumers
- [ ] VS Code extension with inline delivery status
- [ ] More delivery strategies (fan-out, batching)

## Star this repo

If relay helps you deliver webhooks reliably, please star the repo. It helps others discover the project.

## Star history

<p align="center">
  <a href="https://star-history.com/#nikhilgiri047/relay&Date"><img src="https://api.star-history.com/svg?repos=nikhilgiri047/relay&type=Date" alt="Star history chart" width="600" /></a>
</p>
