#!/usr/bin/env node
import { loadConfig } from "./config.js";
import { startApp } from "./app.js";
import { Database } from "./db.js";
import { Store, subscribes } from "./store.js";
import { seedDemo } from "./seed.js";
import { generateKey, digestKey } from "./security.js";
import { randomBytes } from "node:crypto";

function parseArgs(argv) {
  const args = argv.slice(2);
  const cmd = args[0];
  const get = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const has = (name) => args.includes(name);
  return { cmd, args, get, has };
}

async function main() {
  const { cmd, get, has } = parseArgs(process.argv);
  const config = loadConfig();

  if (!cmd || cmd === "serve") {
    const port = get("--port") ? Number(get("--port")) : config.port;
    const host = get("--host") || config.host;
    config.port = port;
    config.host = host;
    const ctx = await startApp(config);
    ctx.server.listen(port, host, () => {
      console.log(`Relay ${ctx.version} listening on http://${host}:${port}/`);
      console.log(`  data dir: ${config.dataDir}  db: ${config.databasePath}`);
      console.log(`  worker: ${config.workerEnabled ? "on" : "off"}  auth: ${ctx.store.keyCount() === 0 ? "open-dev" : "key-required"}`);
    });
    const shutdown = async () => {
      console.log("\nshutting down…");
      await ctx.worker.stop();
      ctx.server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 2000).unref();
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
    return;
  }

  const store = new Store(new Database(config.databasePath));

  if (cmd === "seed") {
    const count = seedDemo(store, get("--actor") || "cli");
    console.log(count ? `seeded ${count} demo endpoints` : "already populated, nothing to do");
    return;
  }
  if (cmd === "endpoints") {
    for (const ep of store.listEndpoints()) console.log(`${ep.id.padEnd(16)} ${ep.circuitState.padEnd(9)} ${(ep.url || "").slice(0, 60)}`);
    return;
  }
  if (cmd === "publish") {
    const topic = get("--topic");
    if (!topic) { console.error("--topic is required"); process.exit(2); }
    const payload = JSON.parse(get("--payload") || "{}");
    const event = {
      id: `evt_${randomBytes(6).toString("hex")}`,
      topic,
      payload,
      idempotencyKey: get("--idempotency") || "",
      createdAt: Date.now() / 1000,
    };
    store.createEvent(event, "cli");
    let n = 0;
    for (const ep of store.listEndpoints()) {
      const ok = ep.enabled && subscribes(ep.topics, topic);
      if (!ok) continue;
      store.createDelivery({ id: `del_${randomBytes(6).toString("hex")}`, eventId: event.id, endpointId: ep.id, attempt: 1, status: "pending", nextRetryAt: Date.now() / 1000, createdAt: Date.now() / 1000 });
      n += 1;
    }
    console.log(JSON.stringify(event, null, 2));
    console.log(`dispatch: ${n} deliver${n === 1 ? "y" : "ies"}`);
    return;
  }
  if (cmd === "deliveries") {
    const limit = Number(get("--limit") || 20);
    const status = get("--status") || null;
    for (const d of store.listDeliveries({ status, limit })) {
      console.log(`${d.id.padEnd(18)} ${d.status.padEnd(7)} attempt=${d.attempt} code=${d.statusCode ?? "-"} ${String(d.error || "").slice(0, 50)}`);
    }
    return;
  }
  if (cmd === "keys") {
    const action = process.argv[3];
    if (action === "create") {
      const name = get("--name") || "relay";
      const scope = get("--scope") || "sdk";
      const plaintext = generateKey(scope);
      const rec = store.createKey(name, scope, digestKey(plaintext, config.pepper));
      console.log(JSON.stringify({ ...rec, key: plaintext }, null, 2));
      return;
    }
    if (action === "list") {
      for (const k of store.listKeys()) console.log(`${k.id.padEnd(12)} ${k.scope.padEnd(6)} ${k.name}`);
      return;
    }
    if (action === "revoke") {
      const id = process.argv[4];
      console.log(id && store.revokeKey(id) ? "revoked" : "not found");
      return;
    }
    console.error("usage: relay keys create|list|revoke");
    process.exit(2);
  }

  console.error(`unknown command '${cmd}'`);
  console.error("usage: relay [serve|seed|endpoints|publish|deliveries|keys …]");
  process.exit(2);
}

main().catch((err) => { console.error(err); process.exit(1); });
