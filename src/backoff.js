export const DEFAULT_BASE = 5.0;
export const DEFAULT_CAP = 3600.0;
export const DEFAULT_DEADLINE = 86400.0; // 24h

export function delayForAttempt(attempt, { base = DEFAULT_BASE, cap = DEFAULT_CAP, jitter = true, rng = Math.random } = {}) {
  if (attempt <= 1) return 0;
  const exponent = Math.min(20, attempt - 1);
  const raw = base * 2 ** exponent;
  const capped = Math.min(cap, raw);
  if (!jitter) return capped;
  return rng() * capped; // full jitter: uniform(0, capped)
}

export function nextRetryTime(createdAt, attempt, { now = Date.now() / 1000, base = DEFAULT_BASE, cap = DEFAULT_CAP, deadline = DEFAULT_DEADLINE, jitter = true, rng = Math.random } = {}) {
  if (now - createdAt >= deadline) return null;
  const delay = delayForAttempt(attempt, { base, cap, jitter, rng });
  const candidate = now + delay;
  if (candidate - createdAt > deadline) return null;
  return candidate;
}
