import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/app.js";

let ctx;
let base;
let dir;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "relay-test-"));
  const config = loadConfig({
    dataDir: dir,
    databasePath: join(dir, "test.db"),
    pepper: "test-pepper",
    seedDemo: false,
    workerEnabled: false,
    rateLimitPerMinute: 100000,
  });
  ctx = createApp(config);
  await new Promise((resolve) => ctx.server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${ctx.server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => ctx.server.close(resolve));
  ctx.database.close();
  rmSync(dir, { recursive: true, force: true });
});

async function req(method, path, body, headers = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text }; }
  return { status: res.status, json, headers: res.headers };
}

test("health + meta", async () => {
  const h = await req("GET", "/api/v1/health");
  assert.equal(h.status, 200);
  assert.equal(h.json.status, "ok");
  const m = await req("GET", "/api/v1/meta");
  assert.equal(m.json.authMode, "open-dev");
  assert.ok(m.json.features.includes("sse-stream"));
});

test("endpoint CRUD + validation errors", async () => {
  const bad = await req("POST", "/api/v1/endpoints", { url: "https://x.example" });
  assert.equal(bad.status, 422);
  const created = await req("POST", "/api/v1/endpoints", { id: "api-hook", url: "https://example.com/api", secret: "whsec_c2VjcmV0", topics: ["order.*"] });
  assert.equal(created.status, 201);
  assert.equal(created.json.id, "api-hook");
  const dup = await req("POST", "/api/v1/endpoints", { id: "api-hook", url: "https://example.com/other" });
  assert.equal(dup.status, 409);
  const got = await req("GET", "/api/v1/endpoints/api-hook");
  assert.equal(got.status, 200);
  const patched = await req("PATCH", "/api/v1/endpoints/api-hook", { enabled: false });
  assert.equal(patched.json.enabled, false);
  const missing = await req("GET", "/api/v1/endpoints/nope");
  assert.equal(missing.status, 404);
});

test("publish: dispatches only to subscribed endpoints, idempotency suppresses duplicate", async () => {
  // api-hook subscribes to order.* but is disabled above; re-enable
  await req("PATCH", "/api/v1/endpoints/api-hook", { enabled: true });
  const p1 = await req("POST", "/api/v1/events", { topic: "order.paid", payload: { n: 1 }, idempotencyKey: "idem_api_1" });
  assert.equal(p1.status, 201);
  assert.equal(p1.json.duplicate, false);
  const p2 = await req("POST", "/api/v1/events", { topic: "order.paid", payload: { n: 2 }, idempotencyKey: "idem_api_1" });
  assert.equal(p2.json.duplicate, true);
  assert.equal(p2.json.event.id, p1.json.event.id);
  const deliveries = await req("GET", `/api/v1/deliveries?endpoint=api-hook`);
  assert.ok(deliveries.json.results.length >= 1);
  const evt = await req("GET", `/api/v1/events/${p1.json.event.id}`);
  assert.equal(evt.json.event.id, p1.json.event.id);
  assert.ok(Array.isArray(evt.json.deliveries));
});

test("replay creates a fresh pending delivery; dead-letters endpoint responds", async () => {
  const list = await req("GET", "/api/v1/deliveries?endpoint=api-hook&limit=1");
  const id = list.json.results[0].id;
  const replay = await req("POST", `/api/v1/deliveries/${id}/replay`, {});
  assert.equal(replay.status, 201);
  assert.notEqual(replay.json.id, id);
  assert.equal(replay.json.status, "pending");
  const dead = await req("GET", "/api/v1/dead-letters");
  assert.equal(dead.status, 200);
  assert.ok(Array.isArray(dead.json.results));
});

test("api keys: open-dev allows bootstrap, then key-required enforces scopes", async () => {
  const created = await req("POST", "/api/v1/keys", { name: "ci", scope: "sdk" });
  assert.equal(created.status, 201);
  const sdkKey = created.json.key;
  assert.ok(sdkKey.startsWith("rl_sdk_"));
  const noKey = await req("GET", "/api/v1/endpoints");
  assert.equal(noKey.status, 401);
  const sdkOk = await req("GET", "/api/v1/endpoints", undefined, { "X-API-Key": sdkKey });
  assert.equal(sdkOk.status, 200);
  const sdkForbidden = await req("POST", "/api/v1/endpoints", { id: "forbidden-hook", url: "https://e.example" }, { "X-API-Key": sdkKey });
  assert.equal(sdkForbidden.status, 403);
  const revoked = await req("DELETE", `/api/v1/keys/${created.json.id}`, undefined, { "X-API-Key": sdkKey });
  assert.equal(revoked.status, 403); // sdk cannot revoke
});

test("static shell + CSP headers served at /", async () => {
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-security-policy") || "", /default-src 'self'/);
  const html = await res.text();
  assert.match(html, /control tower/i);
  assert.match(html, /app\.js/);
});

test("unknown route 404 envelope", async () => {
  const r = await req("GET", "/api/v1/does-not-exist");
  assert.equal(r.status, 404);
  assert.equal(r.json.error.code, "not_found");
});
