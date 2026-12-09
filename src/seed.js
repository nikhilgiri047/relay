import { randomBytes } from "node:crypto";
import { subscribes } from "./store.js";

export function demoEndpoints() {
  return [
    {
      id: "demo-receiver",
      url: "http://127.0.0.1:9999/webhook",
      description: "A receiver that is offline on purpose, so retries are visible.",
      secret: "whsec_c2VjcmV0",
      enabled: true,
      topics: ["*"],
    },
    {
      id: "audit-log",
      url: "http://127.0.0.1:9998/audit",
      description: "Subscribed only to audit.* events.",
      secret: "whsec_YXVk",
      enabled: true,
      topics: ["audit.*"],
    },
  ];
}

export function seedDemo(store, actor = "seed") {
  if (store.listEndpoints().length) return 0;
  let created = 0;
  for (const ep of demoEndpoints()) {
    store.createEndpoint(ep, actor);
    created += 1;
  }
  const event = {
    id: "evt_demo_001",
    topic: "user.created",
    payload: { id: "u_42", email: "demo@example.com", plan: "pro" },
    idempotencyKey: "idem_demo_001",
    createdAt: Date.now() / 1000,
  };
  store.createEvent(event, actor);
  for (const ep of store.listEndpoints()) {
    if (!ep.enabled || !subscribes(ep.topics, event.topic)) continue;
    store.createDelivery({
      id: `del_${randomBytes(6).toString("hex")}`,
      eventId: event.id,
      endpointId: ep.id,
      attempt: 1,
      status: "pending",
      nextRetryAt: Date.now() / 1000,
      createdAt: Date.now() / 1000,
    });
  }
  store.record(actor, "demo.seeded", null, { endpoints: created, event: event.id });
  return created;
}
