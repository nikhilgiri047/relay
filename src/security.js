import { createHash, randomBytes } from "node:crypto";

export const SCOPES = ["admin", "sdk"];
const SCOPE_RANK = { sdk: 1, admin: 2 };

export function generateKey(scope) {
  if (!SCOPES.includes(scope)) throw new Error(`unknown scope '${scope}'`);
  return `rl_${scope}_${randomBytes(24).toString("base64url")}`;
}

export function digestKey(plaintext, pepper) {
  return createHash("sha256").update(`${pepper}:${plaintext}`, "utf8").digest("hex");
}

export function scopeAllows(actual, required) {
  return (SCOPE_RANK[actual] || 0) >= (SCOPE_RANK[required] || 99);
}

export class RateLimiter {
  constructor(perMinute, burst = null) {
    this.rate = Math.max(1, perMinute) / 60;
    this.capacity = Math.max(1, burst !== null ? burst : Math.max(1, perMinute));
    this._state = new Map();
  }

  consume(identity, cost = 1.0) {
    const now = Date.now() / 1000;
    const key = String(identity || "?");
    const existing = this._state.get(key);
    let tokens = existing ? existing[0] : this.capacity;
    const updated = existing ? existing[1] : now;
    tokens = Math.min(this.capacity, tokens + (now - updated) * this.rate);
    if (tokens >= cost) {
      this._state.set(key, [tokens - cost, now]);
      return { allowed: true, remaining: Math.trunc(tokens - cost), retryAfter: 0 };
    }
    this._state.set(key, [tokens, now]);
    const retryAfter = this.rate ? (cost - tokens) / this.rate : 60;
    return { allowed: false, remaining: Math.trunc(tokens), retryAfter: Math.round(retryAfter * 100) / 100 };
  }
}
