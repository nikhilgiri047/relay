# Benchmarks

Measured locally with the included script (`scripts/benchmark.js`). Numbers are a point-in-time baseline on this machine, not a guarantee; re-run the script to reproduce.

## Machine / runtime

From the benchmark run:

```
machine: 12th Gen Intel(R) Core(TM) i3-12100 x8 cores, 16.9GB RAM, win32 x64, Node v22.23.2
```

(OS-reported RAM via Node `os.totalmem()` on this host: 15.7 GiB; benchmark line prints 16.9GB as `(totalmem/1e9).toFixed(1)`.)

## Results (fresh run, this session)

Command:

```bash
node --no-warnings scripts/benchmark.js
```

Output:

```
machine: 12th Gen Intel(R) Core(TM) i3-12100 x8 cores, 16.9GB RAM, win32 x64, Node v22.23.2
sign: 223,611 ops/s (20000 ops in 0.09s, checksum 20000)
verify: 184,637 ops/s (20000 ops in 0.11s, checksum 20000)
publish+dispatch (mem sqlite): 10,492 ops/s (2000 ops in 0.19s, checksum 2000)
HTTP GET /health (keep-alive off, sequential fetch): 96 req/s (500 req in 5.22s)
done.
```

Exit code: 0.

## Method

- **sign / verify**: 20,000 iterations each over a fixed 38-byte JSON payload and a `whsec_` secret, using the real `sign()`/`verify()` implementation (`v1` HMAC-SHA256). `verify` is measured with `tolerance=300` and `nowSeconds` pinned to the signed timestamp so the check is deterministic. The checksum equals the iteration count (every result truthy/valid).
- **publish+dispatch (mem sqlite)**: 2,000 iterations. For each iteration: create an event row in an in-memory `node:sqlite` database and dispatch it to one subscribed endpoint via `Worker.dispatchEvent()` (delivery row inserted). Measures store+dispatch path, not network delivery. Checksum = number of iterations that produced exactly 1 delivery.
- **HTTP GET /health**: 500 sequential `fetch` requests to a real ephemeral `node:http` server created by `createApp()` (worker disabled, demo seed off, rate limit raised for the bench). This is a **sequential, keep-alive-off client loop** (one request awaited at a time), so it reflects end-to-end per-request latency under a single client, not the server's maximum concurrent throughput.

## Notes / limits

- Results vary with machine load, Node version, and OS scheduler. The signing numbers are CPU-bound; the SQLite number is dominated by synchronous in-process DB writes; the HTTP number is dominated by per-request overhead in a single-client sequential loop.
- No external services, no network recipients, no Docker — the benchmark runs fully offline.
