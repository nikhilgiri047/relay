<div align="center">
  <img src="docs/banner.svg" alt="Relay banner" width="100%" />
</div>

<p align="center">
  <a href="https://github.com/nikhilgiri047/relay/actions/workflows/ci.yml"><img src="https://github.com/nikhilgiri047/relay/actions/workflows/ci.yml/badge.svg" alt="CI status" /></a>
  <a href="https://github.com/nikhilgiri047/relay/releases"><img src="https://img.shields.io/github/v/release/nikhilgiri047/relay?color=7c3aed&label=release" alt="Latest release" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-22c55e.svg" alt="MIT license" /></a>
  <img src="https://img.shields.io/badge/runtime-Node.js%2022%2B-339933?logo=node.js&logoColor=white" alt="Node.js 22+" />
  <a href="https://github.com/nikhilgiri047/relay/stargazers"><img src="https://img.shields.io/github/stars/nikhilgiri047/relay?style=social" alt="GitHub stars" /></a>
</p>

<h3 align="center">A self-hosted webhook delivery engine: signing, retries, circuit breakers, dead letters.</h3>

<p align="center">Self-hosted webhook delivery engine: HMAC-SHA256 signing, exponential backoff, circuit breaker, dead-letter replay, and SSE control tower.</p>

<p align="center">
  <a href="#quick-start"><strong>Quick start</strong></a> &middot;
  <a href="#key-features"><strong>Features</strong></a> &middot;
  <a href="#how-it-works"><strong>How it works</strong></a> &middot;
  <a href="https://github.com/nikhilgiri047/relay/discussions"><strong>Discussions</strong></a>
</p>

<p align="center">
  <img src="docs/screenshots/overview.png" alt="Relay dashboard" width="100%" />
</p>

## Why Relay?

A delivery engine is only useful when you can see what happened to each leg. Relay keeps publish, dispatch, worker, audit, and a live SSE ticker in one process — so a local run or a single container is enough to inspect and replay failures.

| | Relay | Typical alternative |
| --- | :---: | :---: |
| Inspect and replay every failure locally | Yes | Dashboard or logs only |
| Circuit breaker per endpoint | Yes | External service |
| One process, one SQLite file | Yes | Queue plus database |

## Who it's for

- Teams needing webhook delivery without a SaaS subscription
- Developers building event-driven systems locally
- Anyone who wants to inspect and replay failed deliveries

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

```bash
npm install
npm test
npm start
```

A local control tower at http://127.0.0.1:8000 with demo endpoints and a sample event.

## Usage

```bash
node src/main.js
npm run lint
```

## How it works

The analysis is deterministic and explainable. Core building blocks:

- HMAC-SHA256 signature verification
- Exponential backoff with full jitter
- Circuit breaker state machine

Every result is computed locally. No cloud calls, no telemetry, no hidden heuristics.

## Documentation

- [`docs/`](docs/) — architecture, API, and benchmarks (API.md, ARCHITECTURE.md, BENCHMARKS.md, DESIGN.md)
- [PRIOR_ART.md](PRIOR_ART.md) — prior art and where this project adds value
- [SECURITY.md](SECURITY.md) — how to report a vulnerability
- [CONTRIBUTING.md](CONTRIBUTING.md) — development setup and pull request rules
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) — community standards

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first, run the test suite, and keep changes focused.

## License

MIT &copy; [nikhilgiri047](https://github.com/nikhilgiri047/relay). See [LICENSE](LICENSE).
