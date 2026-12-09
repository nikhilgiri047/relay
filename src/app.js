import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { extname, join } from "node:path";
import { Database } from "./db.js";
import { Store, StoreError, ModelError, endpointToDict, eventToDict, deliveryToDict, newId, subscribes } from "./store.js";
import { Metrics } from "./metrics.js";
import { RateLimiter, generateKey, digestKey, scopeAllows } from "./security.js";
import { Worker } from "./worker.js";
import { seedDemo } from "./seed.js";

export const VERSION = "1.0.0";

const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
};

export function createApp(config) {
  const database = new Database(config.databasePath);
  const store = new Store(database);
  const metrics = new Metrics();
  const limiter = new RateLimiter(config.rateLimitPerMinute);
  const worker = new Worker(store, { pollInterval: config.workerPoll, metrics });
  const staticDir = join(config.rootDir, "static");
  const sseClients = new Set();

  function broadcast(type, data) {
    const payload = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of sseClients) {
      try { res.write(payload); } catch { /* client gone */ }
    }
  }

  function json(res, status, body, extraHeaders = {}) {
    const buf = Buffer.from(JSON.stringify(body), "utf8");
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": buf.length,
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "same-origin",
      "Permissions-Policy": "geolocation=(), microphone=(), camera=()",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, X-API-Key, Authorization",
      ...extraHeaders,
    });
    res.end(buf);
  }

  function errorJson(res, status, code, message, extra = {}) {
    json(res, status, { error: { code, message, ...extra } });
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on("data", (chunk) => {
        size += chunk.length;
        if (size > config.maxBodyBytes) {
          reject(Object.assign(new Error("payload_too_large"), { status: 413, code: "payload_too_large", message: "request body is too large" }));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on("end", () => resolve(Buffer.concat(chunks)));
      req.on("error", reject);
    });
  }

  async function readJson(req) {
    const buf = await readBody(req);
    if (buf.length === 0) return {};
    try {
      return JSON.parse(buf.toString("utf8"));
    } catch {
      throw Object.assign(new Error("invalid json"), { status: 400, code: "invalid_request", message: "request body is not valid JSON" });
    }
  }

  function presentedKey(req) {
    const header = req.headers["x-api-key"];
    if (header) return String(header).trim();
    const auth = req.headers["authorization"] || "";
    if (auth.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();
    return null;
  }

  function requireScope(req, scope = "sdk") {
    if (store.keyCount() === 0) return "open-dev";
    const presented = presentedKey(req);
    if (!presented) {
      const err = new Error("an API key is required (X-API-Key)");
      err.status = 401; err.code = "unauthorized";
      throw err;
    }
    const record = store.keyByDigest(digestKey(presented, config.pepper));
    if (!record) {
      const err = new Error("the API key is not valid");
      err.status = 401; err.code = "unauthorized";
      throw err;
    }
    if (!scopeAllows(record.scope, scope)) {
      const err = new Error(`this key has scope '${record.scope}', which cannot perform '${scope}' actions`);
      err.status = 403; err.code = "forbidden";
      throw err;
    }
    return `key:${record.name}`;
  }

  function validateEndpointCreate(body) {
    const errors = [];
    const b = body || {};
    if (!b.id || typeof b.id !== "string") errors.push({ path: "id", message: "id is required" });
    if (!b.url || typeof b.url !== "string") errors.push({ path: "url", message: "url is required" });
    if (b.timeout !== undefined && (b.timeout < 1 || b.timeout > 60)) errors.push({ path: "timeout", message: "timeout must be 1..60" });
    if (b.maxAttempts !== undefined && (b.maxAttempts < 1 || b.maxAttempts > 50)) errors.push({ path: "maxAttempts", message: "maxAttempts must be 1..50" });
    return errors;
  }

  async function handleApi(req, res, url, segments) {
    const method = req.method;
    const path = url.pathname;

    // GET /api/v1/health
    if (path === "/api/v1/health" && method === "GET") {
      return json(res, 200, { status: "ok", version: VERSION, endpoints: store.listEndpoints().length });
    }
    if (path === "/api/v1/meta" && method === "GET") {
      return json(res, 200, {
        version: VERSION,
        authMode: store.keyCount() === 0 ? "open-dev" : "key-required",
        rateLimitPerMinute: config.rateLimitPerMinute,
        workerEnabled: config.workerEnabled,
        features: ["signed-payloads", "exponential-backoff", "circuit-breaker", "dead-letters", "idempotency", "replay", "sse-stream"],
      });
    }
    if (path === "/api/v1/stream" && method === "GET") {
      requireScope(req, "sdk");
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        "X-Content-Type-Options": "nosniff",
      });
      res.write(`data: ${JSON.stringify({ type: "connected", version: VERSION })}\n\n`);
      sseClients.add(res);
      const keepalive = setInterval(() => { try { res.write(": keepalive\n\n"); } catch {} }, 25000);
      req.on("close", () => { clearInterval(keepalive); sseClients.delete(res); });
      return;
    }

    // endpoints
    if (path === "/api/v1/endpoints" && method === "GET") {
      requireScope(req, "sdk");
      return json(res, 200, { results: store.listEndpoints().map(endpointToDict) });
    }
    if (path === "/api/v1/endpoints" && method === "POST") {
      const actor = requireScope(req, "admin");
      const body = await readJson(req);
      const errs = validateEndpointCreate(body);
      if (errs.length) return errorJson(res, 422, "invalid_input", errs[0].message, { fields: errs });
      const ep = {
        id: body.id,
        url: body.url,
        description: body.description || "",
        secret: body.secret || "",
        enabled: body.enabled !== false,
        topics: Array.isArray(body.topics) && body.topics.length ? body.topics : ["*"],
        timeout: body.timeout ?? 10,
        maxAttempts: body.maxAttempts ?? body.max_attempts ?? 8,
      };
      const created = store.createEndpoint(ep, actor);
      broadcast("endpoint.created", endpointToDict(created));
      return json(res, 201, endpointToDict(created));
    }

    const epMatch = path.match(/^\/api\/v1\/endpoints\/([^/]+)$/);
    if (epMatch) {
      const id = decodeURIComponent(epMatch[1]);
      if (method === "GET") {
        requireScope(req, "sdk");
        const ep = store.getEndpoint(id);
        if (!ep) return errorJson(res, 404, "not_found", `endpoint '${id}' does not exist`);
        return json(res, 200, endpointToDict(ep));
      }
      if (method === "PATCH") {
        const actor = requireScope(req, "admin");
        const body = await readJson(req);
        const ep = store.getEndpoint(id);
        if (!ep) return errorJson(res, 404, "not_found", `endpoint '${id}' does not exist`);
        const fields = {};
        const map = { url: "url", description: "description", secret: "secret", enabled: "enabled", topics: "topics", timeout: "timeout", maxAttempts: "maxAttempts", max_attempts: "maxAttempts" };
        for (const [k, v] of Object.entries(body)) {
          if (k in map && v !== undefined) fields[map[k]] = v;
        }
        const updated = store.updateEndpoint(id, fields);
        store.record(actor, "endpoint.updated", id, fields);
        broadcast("endpoint.updated", endpointToDict(updated));
        return json(res, 200, endpointToDict(updated));
      }
      if (method === "DELETE") {
        const actor = requireScope(req, "admin");
        store.deleteEndpoint(id, actor);
        broadcast("endpoint.deleted", { id });
        res.writeHead(204); return res.end();
      }
    }

    // events
    if (path === "/api/v1/events" && method === "POST") {
      requireScope(req, "sdk");
      const body = await readJson(req);
      if (!body.topic) return errorJson(res, 422, "invalid_input", "topic is required", { fields: [{ path: "topic", message: "topic is required" }] });
      if (body.idempotencyKey || body.idempotency_key) {
        const key = body.idempotencyKey || body.idempotency_key;
        const existing = store.findEventByIdempotency(key);
        if (existing) return json(res, 200, { event: eventToDict(existing), duplicate: true });
      }
      const event = {
        id: newId("evt"),
        topic: body.topic,
        payload: body.payload || {},
        idempotencyKey: body.idempotencyKey || body.idempotency_key || "",
        createdAt: Date.now() / 1000,
      };
      store.createEvent(event, "sdk");
      const deliveries = [];
      for (const ep of store.listEndpoints()) {
        if (!ep.enabled || !subscribes(ep.topics, event.topic)) continue;
        const d = { id: newId("del"), eventId: event.id, endpointId: ep.id, attempt: 1, status: "pending", nextRetryAt: Date.now() / 1000, createdAt: Date.now() / 1000 };
        store.createDelivery(d);
        deliveries.push(d);
      }
      broadcast("event.created", { event: eventToDict(event), deliveries: deliveries.map(deliveryToDict) });
      return json(res, 201, { event: eventToDict(event), duplicate: false });
    }
    if (path === "/api/v1/events" && method === "GET") {
      requireScope(req, "sdk");
      const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit") || 50)));
      return json(res, 200, { results: store.listEvents(limit).map(eventToDict) });
    }
    const evMatch = path.match(/^\/api\/v1\/events\/([^/]+)$/);
    if (evMatch && method === "GET") {
      requireScope(req, "sdk");
      const id = decodeURIComponent(evMatch[1]);
      const ev = store.getEvent(id);
      if (!ev) return errorJson(res, 404, "not_found", `event '${id}' does not exist`);
      const deliveries = store.listDeliveries({ eventId: id, limit: 500 });
      return json(res, 200, { event: eventToDict(ev), deliveries: deliveries.map(deliveryToDict) });
    }

    // deliveries
    if (path === "/api/v1/deliveries" && method === "GET") {
      requireScope(req, "sdk");
      const endpoint = url.searchParams.get("endpoint") || null;
      const status = url.searchParams.get("status") || null;
      const limit = Math.min(500, Math.max(1, Number(url.searchParams.get("limit") || 100)));
      return json(res, 200, { results: store.listDeliveries({ endpointId: endpoint, status, limit }).map(deliveryToDict) });
    }
    const replayMatch = path.match(/^\/api\/v1\/(?:deliveries|dead-letters)\/([^/]+)\/replay$/);
    if (replayMatch && method === "POST") {
      const actor = requireScope(req, "admin");
      const id = decodeURIComponent(replayMatch[1]);
      const original = store.getDelivery(id);
      if (!original) return errorJson(res, 404, "not_found", `delivery '${id}' does not exist`);
      const nd = { id: newId("del"), eventId: original.eventId, endpointId: original.endpointId, attempt: 1, status: "pending", nextRetryAt: Date.now() / 1000, createdAt: Date.now() / 1000 };
      store.createDelivery(nd);
      store.record(actor, "delivery.replayed", nd.id, { from: id });
      broadcast("delivery.created", deliveryToDict(nd));
      return json(res, 201, deliveryToDict(nd));
    }
    const delMatch = path.match(/^\/api\/v1\/deliveries\/([^/]+)$/);
    if (delMatch && method === "GET") {
      requireScope(req, "sdk");
      const id = decodeURIComponent(delMatch[1]);
      const d = store.getDelivery(id);
      if (!d) return errorJson(res, 404, "not_found", `delivery '${id}' does not exist`);
      return json(res, 200, deliveryToDict(d));
    }
    if (path === "/api/v1/dead-letters" && method === "GET") {
      requireScope(req, "sdk");
      const limit = Math.min(500, Math.max(1, Number(url.searchParams.get("limit") || 100)));
      return json(res, 200, { results: store.listDeliveries({ status: "dead", limit }).map(deliveryToDict) });
    }

    if (path === "/api/v1/stats" && method === "GET") {
      requireScope(req, "sdk");
      return json(res, 200, { endpoints: store.listEndpoints().length, evaluation: metrics.snapshot(), ...store.stats() });
    }

    if (path === "/api/v1/keys" && method === "GET") {
      requireScope(req, "admin");
      return json(res, 200, { results: store.listKeys() });
    }
    if (path === "/api/v1/keys" && method === "POST") {
      requireScope(req, "admin");
      const body = await readJson(req);
      if (!body.name) return errorJson(res, 422, "invalid_input", "name is required", { fields: [{ path: "name", message: "name is required" }] });
      const scope = body.scope || "sdk";
      const plaintext = generateKey(scope);
      const record = store.createKey(body.name, scope, digestKey(plaintext, config.pepper));
      return json(res, 201, { ...record, key: plaintext });
    }
    const keyMatch = path.match(/^\/api\/v1\/keys\/([^/]+)$/);
    if (keyMatch && method === "DELETE") {
      const actor = requireScope(req, "admin");
      const id = decodeURIComponent(keyMatch[1]);
      if (!store.revokeKey(id, actor)) return errorJson(res, 404, "not_found", `key '${id}' does not exist`);
      res.writeHead(204); return res.end();
    }

    if (path === "/api/v1/audit" && method === "GET") {
      requireScope(req, "sdk");
      const limit = Math.min(500, Math.max(1, Number(url.searchParams.get("limit") || 60)));
      const entity = url.searchParams.get("entity") || null;
      return json(res, 200, { results: store.auditLog(limit, entity) });
    }

    return errorJson(res, 404, "not_found", `no route for ${method} ${path}`);
  }

  async function serveStatic(req, res, pathname) {
    let file = pathname === "/" ? "/index.html" : pathname;
    file = file.replace(/\.\./g, "");
    const full = join(staticDir, file);
    if (!existsSync(full)) {
      // SPA fallback for non-api paths
      if (!pathname.startsWith("/api/") && req.method === "GET") {
        file = "/index.html";
      } else {
        return errorJson(res, 404, "not_found", "not found");
      }
    }
    const ext = extname(file === "/index.html" ? "/index.html" : full);
    try {
      const data = await readFile(join(staticDir, file === "/index.html" ? "index.html" : file));
      res.writeHead(200, {
        "Content-Type": MIME[ext] || "application/octet-stream",
        "Content-Security-Policy": CSP,
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
      });
      res.end(data);
    } catch {
      return errorJson(res, 404, "not_found", "not found");
    }
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const origin = req.headers["origin"];
    // CORS preflight
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, X-API-Key, Authorization",
        "Access-Control-Max-Age": "86400",
      });
      return res.end();
    }
    // rate limit (skip stream)
    if (url.pathname !== "/api/v1/stream") {
      const identity = req.headers["x-api-key"] || req.socket.remoteAddress || "?";
      const { allowed, retryAfter } = limiter.consume(String(identity));
      if (!allowed) {
        res.writeHead(429, { "Content-Type": "application/json", "Retry-After": String(Math.max(1, Math.trunc(retryAfter))) });
        return res.end(JSON.stringify({ error: { code: "rate_limited", message: "too many requests, slow down" } }));
      }
    }
    try {
      if (url.pathname.startsWith("/api/v1/")) {
        if (url.pathname === "/api/v1/openapi.json") {
          return json(res, 200, openapiSpec());
        }
        if (url.pathname === "/api/docs") {
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          return res.end(docsHtml());
        }
        await handleApi(req, res, url, url.pathname.split("/").filter(Boolean));
      } else {
        await serveStatic(req, res, url.pathname);
      }
    } catch (err) {
      if (err instanceof StoreError) return errorJson(res, 409, "conflict", err.message);
      if (err instanceof ModelError) return errorJson(res, 422, "invalid_input", err.message);
      if (err && err.status) return errorJson(res, err.status, err.code || "error", err.message);
      console.error(err);
      return errorJson(res, 500, "internal_error", "internal server error");
    }
  });

  return { server, store, worker, database, metrics, limiter, config, broadcast, version: VERSION };
}

function openapiSpec() {
  return {
    openapi: "3.1.0",
    info: { title: "Relay", version: VERSION, description: "Self-hosted webhook delivery engine." },
    paths: {
      "/api/v1/health": { get: { summary: "Health", responses: { "200": { description: "ok" } } } },
      "/api/v1/endpoints": { get: { summary: "List endpoints" }, post: { summary: "Create endpoint" } },
      "/api/v1/events": { get: { summary: "List events" }, post: { summary: "Publish event" } },
      "/api/v1/deliveries": { get: { summary: "List deliveries" } },
      "/api/v1/dead-letters": { get: { summary: "Dead letters" } },
      "/api/v1/stats": { get: { summary: "Stats" } },
      "/api/v1/keys": { get: { summary: "List keys" }, post: { summary: "Create key" } },
      "/api/v1/audit": { get: { summary: "Audit log" } },
      "/api/v1/stream": { get: { summary: "SSE stream" } },
    },
  };
}

function docsHtml() {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Relay API</title>
<style>body{font-family:system-ui,sans-serif;margin:2rem;line-height:1.6;color:#111}code{background:#eee;padding:.1em .3em;border-radius:3px}</style></head>
<body><h1>Relay API</h1><p>REST surface under <code>/api/v1</code>. Full spec: <a href="/api/openapi.json">openapi.json</a>.</p>
<ul>${["GET /health","GET /meta","GET /endpoints","POST /endpoints","GET /events","POST /events","GET /deliveries","GET /dead-letters","POST /deliveries/:id/replay","GET /stats","GET /keys","POST /keys","DELETE /keys/:id","GET /audit","GET /stream (SSE)"].map((r)=>`<li><code>${r}</code></li>`).join("")}</ul></body></html>`;
}

export async function startApp(config) {
  const ctx = createApp(config);
  if (config.seedDemo) {
    const seeded = seedDemo(ctx.store);
    if (seeded) console.log(`seeded ${seeded} demo endpoints`);
  }
  if (config.workerEnabled) {
    ctx.worker.start();
    // announce deliveries roughly: poll broadcast is fine for one-process demo
    setInterval(() => {
      try {
        const recent = ctx.store.listDeliveries({ limit: 5 });
        ctx.broadcast("deliveries.snapshot", recent.map((d) => deliveryToDict(d)));
      } catch {}
    }, 3000).unref?.();
  }
  return ctx;
}
