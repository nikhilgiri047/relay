# Relay

Self-hosted webhook delivery engine. Built for developers who need to deliver events to HTTP endpoints with retries, circuit breakers, and dead-letter replay — all in one process.

![tests](https://img.shields.io/badge/tests-22%20passing-brightgreen)
![runtime deps](https://img.shields.io/badge/runtime%20deps-0-blue)
![network](https://img.shields.io/badge/network-offline-lightgrey)
![license](https://img.shields.io/badge/license-MIT-green)

Relay is a small, self-hosted webhook delivery engine. It takes an event, fans it out to subscribed HTTP endpoints, signs every POST with Standard Webhooks HMAC-SHA256 headers, retries with exponential backoff and full jitter, trips a per-endpoint circuit breaker on repeated failures, and parks exhausted attempts in a dead-letter vault for replay. A built-in control-tower UI shows the live delivery feed over SSE.

## Quick start

Requirements: Node.js 22+ (uses the built-in `node:sqlite` module).

```bash
cd relay
npm test          # 22 tests, node --test
npm run lint      # node --check on src + static
npm start         # serves http://127.0.0.1:8000
```

Expected: a local server starts on port 8000 with a control-tower UI showing demo endpoints and a sample event.

## Why it exists

A delivery engine is only useful when you can see what happened to each leg. Relay keeps the whole path in one process — publish, dispatch, worker, audit, and a live SSE ticker — so a local run or a single container is enough to inspect and replay failures. The project is intentionally zero-dependency and Node-native (built-in `node:http`, `node:sqlite`, `node:test`) because the delivery logic is the product, not a framework.

## Who it's for

- Teams needing webhook delivery without a SaaS subscription
- Developers building event-driven systems locally
- Anyone who wants to inspect and replay failed deliveries
- Teams who need HMAC-SHA256 signing with Standard Webhooks format

## Key features

- HMAC-SHA256 signing with Standard Webhooks headers
- Exponential backoff with full jitter
- Per-endpoint circuit breaker on repeated failures
- Dead-letter vault with replay capability
- Live delivery feed over SSE
- Zero dependencies, Node-native (built-in `node:http`, `node:sqlite`, `node:test`)
- Open dev mode and key-required auth modes

## CLI

```bash
node src/main.js serve [--port 8000] [--host 127.0.0.1]
node src/main.js seed [--actor cli]
node src/main.js endpoints
node src/main.js publish --topic order.paid --payload '{"order":"o_1"}' [--idempotency key]
node src/main.js deliveries [--status dead] [--limit 20]
node src/main.js keys create --name ops --scope admin|sdk
node src/main.js keys list
node src/main.js keys revoke <id>
```

## Configuration

| Env var | Default | Meaning |
|---|---:|---|
| `RELAY_PORT` | `8000` | Listen port |
| `RELAY_HOST` | `127.0.0.1` | Bind address (set `0.0.0.0` in a container) |
| `RELAY_DATA_DIR` | `data` | Data directory |
| `RELAY_DATABASE` | `<data>/relay.db` | SQLite file path |
| `RELAY_PEPPER` | generated/stored in `data/.pepper` | Pepper for API-key digests |
| `RELAY_RATE_LIMIT` | `600` | Requests per minute (token bucket) |
| `RELAY_MAX_BODY_BYTES` | `1000000` | Max JSON body size |
| `RELAY_SEED_DEMO` | `true` | Seed demo endpoints on an empty store |
| `RELAY_WORKER` | `true` | Run the delivery worker in-process |
| `RELAY_WORKER_POLL` | `0.5` | Worker poll interval (seconds) |
| `RELAY_CORS_ORIGINS` | empty | Comma-separated allowed CORS origins |

## Auth model

- **Open dev mode** (default when no API keys exist): requests are accepted and attributed as `open-dev` so local use is frictionless.
- **Key-required mode** (after the first key is created): requests must send `X-API-Key: <key>` or `Authorization: Bearer <key>`. Scopes: `sdk` (publish/read) and `admin` (endpoint/key management, replay, delete). Keys are shown once at creation; only a SHA-256 peppered digest is stored.

## Docker

A `Dockerfile` and `docker-compose.yml` are provided. Docker was **not available on the development machine**, so the image build was not executed here; the files follow the same Node 22 / `data` volume layout used locally.

```bash
docker compose up --build
# UI: http://127.0.0.1:8000
```

## Documentation

- [`docs/DESIGN.md`](docs/DESIGN.md) — problem, research, state of the art, and trade-offs
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — modules and data flow
- [`docs/API.md`](docs/API.md) — HTTP API
- [`docs/BENCHMARKS.md`](docs/BENCHMARKS.md) — measured numbers and method

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Security

See [SECURITY.md](SECURITY.md).


## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nikhilgiri047/relay&type=Date)](https://star-history.com/#nikhilgiri047/relay&Date)


## Badges

![stars](https://img.shields.io/github/stars/nikhilgiri047/relay?style=social)
![forks](https://img.shields.io/github/forks/nikhilgiri047/relay?style=social)
![license](https://img.shields.io/github/license/nikhilgiri047/relay)
## License

MIT