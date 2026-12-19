# Prior Art and Gap Analysis: Relay

Relay sits next to established tools in this space. This page describes what common
alternatives cover and where Relay adds value.

## Capability comparison

| Capability | Relay | Typical alternative |
| --- | :---: | :---: |
| Inspect and replay every failure locally | Yes | Dashboard or logs only |
| Circuit breaker per endpoint | Yes | External service |
| One process, one SQLite file | Yes | Queue plus database |

## The gap this project closes

A delivery engine is only useful when you can see what happened to each leg. Relay keeps publish, dispatch, worker, audit, and a live SSE ticker in one process — so a local run or a single container is enough to inspect and replay failures.

## What is intentionally out of scope

- No hosted service, user accounts, or cloud sync.
- No telemetry: all analysis runs locally on your machine.
- Input formats and languages are limited to those listed in the README.

## Status

This gap analysis is reviewed with each release. Comments and corrections are welcome in
[Discussions](https://github.com/nikhilgiri047/relay/discussions).
