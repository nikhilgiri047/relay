import { test } from "node:test";
import assert from "node:assert/strict";
import { Database } from "../src/db.js";
import { Store, subscribes } from "../src/store.js";
import { Worker } from "../src/worker.js";
import { verify } from "../src/signing.js";

function freshStore() {
  return new Store(new Database(":memory:"));
}

test("store: endpoint CRUD, duplicate and bad url rejected, topics subscription", () => {
  const store = freshStore();
  const ep = store.createEndpoint({ id: "hooks-a", url: "https://example.com/hook", topics: ["user.*"], secret: "whsec_c2VjcmV0" });
  assert.equal(ep.id, "hooks-a");
  assert.throws(() => store.createEndpoint({ id: "hooks-a", url: "https://x.example" }), /already exists/);
  assert.throws(() => store.createEndpoint({ id: "bad-url", url: "ftp://x" }), /http/);
  assert.throws(() => store.createEndpoint({ id: "Bad_ID", url: "https://x.example" }), /slug/);
  assert.equal(subscribes(["user.*"], "user.*"), true);
  assert.equal(subscribes(["*"], "anything"), true);
  assert.equal(subscribes([], "anything"), true);
  assert.equal(subscribes(["audit.*"], "user.created"), false);
  assert.equal(subscribes(["order.*"], "order.paid"), true);
  assert.equal(subscribes(["order.*"], "orderx.paid"), false);
  const updated = store.updateEndpoint("hooks-a", { enabled: false });
  assert.equal(updated.enabled, false);
  store.deleteEndpoint("hooks-a");
  assert.equal(store.getEndpoint("hooks-a"), null);
});

test("store: idempotency lookup and audit trail", () => {
  const store = freshStore();
  store.createEvent({ id: "evt_1", topic: "user.created", payload: { a: 1 }, idempotencyKey: "idem_1", createdAt: 1000 });
  assert.equal(store.findEventByIdempotency("idem_1").id, "evt_1");
  assert.equal(store.findEventByIdempotency(""), null);
  const log = store.auditLog(10);
  assert.ok(log.some((r) => r.action === "event.created"));
});

test("worker: successful delivery is signed Standard-Webhooks style", async () => {
  const store = freshStore();
  store.createEndpoint({ id: "ok-hook", url: "https://example.com/hook", secret: "whsec_c2VjcmV0", topics: ["*"] });
  const seen = [];
  const worker = new Worker(store, {
    sender: async (url, headers, body, timeout) => {
      seen.push({ url, headers, body: body.toString("utf8"), timeout });
      return { statusCode: 200, text: "ok" };
    },
  });
  const event = { id: "evt_ok", topic: "user.created", payload: { id: "u_1" }, idempotencyKey: "", createdAt: Date.now() / 1000 };
  store.createEvent(event, "test");
  const created = worker.dispatchEvent(event);
  assert.equal(created.length, 1);
  const attempted = await worker.processOnce();
  assert.equal(attempted, 1);
  const d = store.getDelivery(created[0].id);
  assert.equal(d.status, "success");
  assert.equal(d.statusCode, 200);
  // receiver-side verification with the endpoint secret
  const h = seen[0].headers;
  assert.equal(verify("whsec_c2VjcmV0", h["webhook-id"], Number(h["webhook-timestamp"]), Buffer.from(seen[0].body), h["webhook-signature"]), true);
});

test("worker: failures retry with backoff then go dead at maxAttempts", async () => {
  const store = freshStore();
  store.createEndpoint({ id: "flaky", url: "https://example.com/flaky", secret: "s", topics: ["*"], maxAttempts: 2 });
  const worker = new Worker(store, { sender: async () => ({ statusCode: 500, text: "boom" }) });
  const event = { id: "evt_flaky", topic: "order.paid", payload: {}, idempotencyKey: "", createdAt: Date.now() / 1000 };
  store.createEvent(event, "test");
  const [d0] = worker.dispatchEvent(event);
  await worker.processOnce();
  let d = store.getDelivery(d0.id);
  assert.equal(d.status, "pending");
  assert.equal(d.attempt, 2);
  assert.ok(d.nextRetryAt >= d.createdAt);
  // force due and fail again -> dead (attempt 2 >= maxAttempts 2)
  d.nextRetryAt = Date.now() / 1000 - 1;
  store.updateDelivery(d);
  await worker.processOnce();
  d = store.getDelivery(d0.id);
  assert.equal(d.status, "dead");
  assert.ok(store.listDeliveries({ status: "dead" }).length >= 1);
});

test("worker: disabled endpoint deliveries go dead without sending", async () => {
  const store = freshStore();
  store.createEndpoint({ id: "off-hook", url: "https://example.com/off", secret: "s", topics: ["*"], enabled: false });
  let sent = 0;
  const worker = new Worker(store, { sender: async () => { sent++; return { statusCode: 200, text: "" }; } });
  store.createEvent({ id: "evt_off", topic: "x.y", payload: {}, idempotencyKey: "", createdAt: Date.now() / 1000 }, "test");
  // dispatchEvent skips disabled; craft delivery manually to exercise worker guard
  store.createDelivery({ id: "del_off", eventId: "evt_off", endpointId: "off-hook", attempt: 1, status: "pending", nextRetryAt: Date.now() / 1000, createdAt: Date.now() / 1000 });
  await worker.processOnce();
  assert.equal(sent, 0);
  assert.equal(store.getDelivery("del_off").status, "dead");
});
