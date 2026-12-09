import { createHmac, timingSafeEqual } from "node:crypto";

export function stripSecret(secret) {
  const value = String(secret || "").trim();
  const body = value.startsWith("whsec_") ? value.slice(6) : value;
  // Providers hand out base64 secrets. Detect a clean base64 string; otherwise treat as UTF-8.
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(body) && body.length % 4 === 0 && body.length >= 4) {
    try {
      const buf = Buffer.from(body, "base64");
      // round-trip check guards against accepting arbitrary ascii as base64
      if (buf.toString("base64").replace(/=+$/, "") === body.replace(/=+$/, "") && buf.length > 0) {
        return buf;
      }
    } catch {
      /* fall through */
    }
  }
  return Buffer.from(body, "utf8");
}

export function sign(secret, messageId, timestamp, body) {
  const key = stripSecret(secret);
  const content = Buffer.concat([Buffer.from(`${messageId}.${timestamp}.`, "utf8"), body]);
  const digest = createHmac("sha256", key).update(content).digest();
  return `v1,${digest.toString("base64")}`;
}

export function verify(secret, messageId, timestamp, body, signature, tolerance = 300, nowSeconds = Math.floor(Date.now() / 1000)) {
  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) return false;
  if (Math.abs(nowSeconds - ts) > tolerance) return false;
  const expected = sign(secret, messageId, ts, body);
  const expectedBuf = Buffer.from(expected, "utf8");
  for (const candidate of String(signature || "").split(/\s+/).filter(Boolean)) {
    const candBuf = Buffer.from(candidate, "utf8");
    if (candBuf.length === expectedBuf.length && timingSafeEqual(candBuf, expectedBuf)) {
      return true;
    }
  }
  return false;
}
