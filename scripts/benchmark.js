import { cpus, totalmem, platform, arch } from "node:os";
import { join } from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { sign, verify } from "../src/signing.js";
import { Database } from "../src/db.js";
import { Store } from "../src/store.js";
import { Worker } from "../src/worker.js";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/app.js";

const secret = "whsec_c2VjcmV0";
const body = Buffer.from('{"id":"u_42","email":"demo@example.com"}');
const ts = 1700000000;

function bench(label, n, fn) {
  const t0 = performance.now();
  let acc = 0;
  for (let i = 0; i < n; i++) acc += fn(i) ? 1 : 0;
  const dt = (performance.now() - t0) / 1000;
  console.log(`${label}: ${Math.round(n / dt).toLocaleString()} ops/s (${n} ops in ${dt.toFixed(2)}s, checksum ${acc})`);
  return n / dt;
}

console.log(`machine: ${cpus()[0].model.trim()} x${cpus().length} cores, ${(totalmem() / 1e9).toFixed(1)}GB RAM, ${platform()} ${arch()}, Node ${process.version}`);
bench("sign", 20000, () => sign(secret, "msg_evt_1", ts, body).length > 0);
const sig = sign(secret, "msg_evt_1", ts, body);
bench("verify", 20000, () => verify(secret, "msg_evt_1", ts, body, sig, 300, ts));

// Store publish + dispatch throughput (in-memory SQLite)
const store = new Store(new Database(":memory:"));
store.createEndpoint({ id: "bench-hook", url: "https://example.com/hook", secret, topics: ["*"] });
const worker = new Worker(store, { sender: async () => ({ statusCode: 200, text: "ok" }) });
bench("publish+dispatch (mem sqlite)", 2000, (i) => {
  const ev = { id: `evt_bench_${i}`, topic: "bench.tick", payload: { i }, idempotencyKey: "", createdAt: Date.now() / 1000 };
  store.createEvent(ev, "bench");
  return worker.dispatchEvent(ev).length === 1;
});

// HTTP throughput against ephemeral server
const dir = mkdtempSync(join(tmpdir(), "relay-bench-"));
const config = loadConfig({ dataDir: dir, databasePath: join(dir, "bench.db"), pepper: "bench", seedDemo: false, workerEnabled: false, rateLimitPerMinute: 1000000 });
const ctx = createApp(config);
await new Promise((r) => ctx.server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${ctx.server.address().port}`;
const N = 500;
const t0 = performance.now();
for (let i = 0; i < N; i++) {
  const res = await fetch(`${base}/api/v1/health`);
  if (res.status !== 200) throw new Error(`health ${res.status}`);
  await res.text();
}
const dt = (performance.now() - t0) / 1000;
console.log(`HTTP GET /health (keep-alive off, sequential fetch): ${Math.round(N / dt).toLocaleString()} req/s (${N} req in ${dt.toFixed(2)}s)`);
await new Promise((r) => ctx.server.close(r));
ctx.database.close();
rmSync(dir, { recursive: true, force: true });
console.log("done.");
