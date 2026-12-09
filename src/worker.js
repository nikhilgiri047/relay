import { randomBytes } from "node:crypto";
import { nextRetryTime } from "./backoff.js";
import { isOpen, recordFailure, recordSuccess } from "./circuit.js";
import { sign } from "./signing.js";
import { newId, subscribes } from "./store.js";

export class Worker {
  constructor(store, { sender = null, pollInterval = 0.5, metrics = null } = {}) {
    this.store = store;
    this.sender = sender || defaultSender;
    this.pollInterval = pollInterval;
    this.metrics = metrics;
    this._running = false;
    this._timer = null;
  }

  start() {
    this._running = true;
    const tick = async () => {
      if (!this._running) return;
      try {
        await this.processOnce();
      } catch {
        /* loop must survive */
      }
      if (this._running) {
        this._timer = setTimeout(tick, this.pollInterval * 1000);
      }
    };
    this._timer = setTimeout(tick, 10);
  }

  async stop() {
    this._running = false;
    if (this._timer) clearTimeout(this._timer);
    this._timer = null;
  }

  async processOnce() {
    const now = Date.now() / 1000;
    const pending = this.store.pendingDeliveries(now, 50);
    let attempted = 0;
    for (const delivery of pending) {
      const endpoint = this.store.getEndpoint(delivery.endpointId);
      const event = this.store.getEvent(delivery.eventId);
      if (!endpoint || !event) {
        delivery.status = "dead";
        delivery.error = "missing endpoint or event";
        delivery.finishedAt = Date.now() / 1000;
        this.store.updateDelivery(delivery);
        continue;
      }
      if (!endpoint.enabled) {
        delivery.status = "dead";
        delivery.error = "endpoint disabled";
        delivery.finishedAt = Date.now() / 1000;
        this.store.updateDelivery(delivery);
        continue;
      }
      if (isOpen(endpoint, now)) {
        delivery.nextRetryAt = (endpoint.circuitOpenedAt || now) + endpoint.circuitCooldown;
        this.store.updateEndpoint(endpoint.id, {
          circuitState: endpoint.circuitState,
          consecutiveFailures: endpoint.consecutiveFailures,
          circuitOpenedAt: endpoint.circuitOpenedAt,
        });
        this.store.updateDelivery(delivery);
        continue;
      }
      attempted += 1;
      await this._attempt(delivery, endpoint, event);
    }
    return attempted;
  }

  async _attempt(delivery, endpoint, event) {
    const body = Buffer.from(JSON.stringify(event.payload), "utf8");
    const messageId = `msg_${event.id}`;
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = sign(endpoint.secret, messageId, timestamp, body);
    const headers = {
      "Content-Type": "application/json",
      "User-Agent": "Relay/1.0",
      "webhook-id": messageId,
      "webhook-timestamp": String(timestamp),
      "webhook-signature": signature,
    };
    const started = Date.now();
    try {
      const { statusCode, text } = await this.sender(endpoint.url, headers, body, endpoint.timeout);
      delivery.statusCode = statusCode;
      delivery.latencyMs = Math.round((Date.now() - started) * 100) / 100;
      if (statusCode >= 200 && statusCode < 300) {
        delivery.status = "success";
        delivery.finishedAt = Date.now() / 1000;
        this.store.updateDelivery(delivery);
        recordSuccess(endpoint);
        this.store.updateEndpoint(endpoint.id, {
          circuitState: endpoint.circuitState,
          consecutiveFailures: endpoint.consecutiveFailures,
          circuitOpenedAt: endpoint.circuitOpenedAt,
        });
        if (this.metrics) this.metrics.record(endpoint.id, "success");
      } else {
        await this._fail(delivery, endpoint, event, `HTTP ${statusCode}: ${String(text || "").slice(0, 200)}`);
      }
    } catch (err) {
      delivery.latencyMs = Math.round((Date.now() - started) * 100) / 100;
      await this._fail(delivery, endpoint, event, String((err && err.message) || err).slice(0, 300));
    }
  }

  async _fail(delivery, endpoint, event, error) {
    delivery.error = error;
    recordFailure(endpoint);
    this.store.updateEndpoint(endpoint.id, {
      circuitState: endpoint.circuitState,
      consecutiveFailures: endpoint.consecutiveFailures,
      circuitOpenedAt: endpoint.circuitOpenedAt,
    });
    if (this.metrics) this.metrics.record(endpoint.id, "failed");
    if (delivery.attempt >= (endpoint.maxAttempts || 8)) {
      delivery.status = "dead";
      delivery.finishedAt = Date.now() / 1000;
      this.store.updateDelivery(delivery);
      this.store.record("worker", "delivery.dead", delivery.id, { endpoint: endpoint.id, error });
      return;
    }
    delivery.attempt += 1;
    const now = Date.now() / 1000;
    const nxt = nextRetryTime(event.createdAt, delivery.attempt, { now });
    if (nxt === null) {
      delivery.status = "dead";
      delivery.finishedAt = Date.now() / 1000;
      this.store.updateDelivery(delivery);
      this.store.record("worker", "delivery.dead", delivery.id, { endpoint: endpoint.id, reason: "deadline" });
      return;
    }
    delivery.status = "pending";
    delivery.nextRetryAt = nxt;
    this.store.updateDelivery(delivery);
  }

  dispatchEvent(event) {
    const created = [];
    for (const endpoint of this.store.listEndpoints()) {
      if (!endpoint.enabled) continue;
      if (!subscribes(endpoint.topics, event.topic)) continue;
      const d = {
        id: `del_${randomBytes(6).toString("hex")}`,
        eventId: event.id,
        endpointId: endpoint.id,
        attempt: 1,
        status: "pending",
        nextRetryAt: Date.now() / 1000,
        createdAt: Date.now() / 1000,
      };
      this.store.createDelivery(d);
      created.push(d);
    }
    return created;
  }
}

async function defaultSender(url, headers, body, timeoutSeconds) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1, timeoutSeconds) * 1000);
  try {
    const res = await fetch(url, { method: "POST", headers, body, signal: controller.signal });
    const text = await res.text();
    return { statusCode: res.status, text: text.slice(0, 500) };
  } finally {
    clearTimeout(timer);
  }
}
