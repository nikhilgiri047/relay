import { test } from "node:test";
import assert from "node:assert/strict";
import { delayForAttempt, nextRetryTime } from "../src/backoff.js";
import { isOpen, recordFailure, recordSuccess } from "../src/circuit.js";

test("backoff: first attempt immediate, exponential without jitter", () => {
  assert.equal(delayForAttempt(1, { jitter: false }), 0);
  assert.equal(delayForAttempt(2, { jitter: false }), 10); // 5 * 2^1
  assert.equal(delayForAttempt(3, { jitter: false }), 20);
  assert.equal(delayForAttempt(4, { jitter: false }), 40);
});

test("backoff: capped at cap, full jitter within [0, capped]", () => {
  assert.equal(delayForAttempt(20, { jitter: false }), 3600);
  const d = delayForAttempt(5, { rng: () => 0.5 });
  assert.equal(d, 40); // capped 80 * 0.5
  for (let i = 0; i < 200; i++) {
    const j = delayForAttempt(4, {});
    assert.ok(j >= 0 && j <= 80, `jitter out of range: ${j}`);
  }
});

test("backoff: deadline stops retries", () => {
  const created = 1000;
  assert.equal(nextRetryTime(created, 2, { now: created + 90000, jitter: false }), null);
  const nxt = nextRetryTime(created, 2, { now: created, jitter: false });
  assert.equal(nxt, created + 10);
});

function ep(over = {}) {
  return { circuitState: "closed", consecutiveFailures: 0, circuitOpenedAt: null, circuitThreshold: 5, circuitCooldown: 60, ...over };
}

test("circuit: opens after threshold consecutive failures", () => {
  const e = ep();
  for (let i = 0; i < 4; i++) recordFailure(e, 1000);
  assert.equal(e.circuitState, "closed");
  recordFailure(e, 1000);
  assert.equal(e.circuitState, "open");
  assert.equal(isOpen(e, 1030), true);
});

test("circuit: half-open probe after cooldown, success closes, failure reopens", () => {
  const e = ep({ circuitState: "open", consecutiveFailures: 5, circuitOpenedAt: 1000 });
  assert.equal(isOpen(e, 1059), true);
  assert.equal(isOpen(e, 1060), false);
  assert.equal(e.circuitState, "half_open");
  recordSuccess(e);
  assert.equal(e.circuitState, "closed");
  assert.equal(e.consecutiveFailures, 0);

  const e2 = ep({ circuitState: "half_open", consecutiveFailures: 5, circuitOpenedAt: 1000 });
  recordFailure(e2, 2000);
  assert.equal(e2.circuitState, "open");
  assert.equal(e2.circuitOpenedAt, 2000);
});
