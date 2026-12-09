import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export class ConfigError extends Error {}

const BOOL_TRUE = new Set(["1", "true", "yes", "on"]);

function boolEnv(name, def) {
  const raw = process.env[name];
  if (raw === undefined) return def;
  return BOOL_TRUE.has(raw.trim().toLowerCase());
}

function intEnv(name, def) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return def;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new ConfigError(`${name} must be a number, got '${raw}'`);
  return Math.trunc(n);
}

function floatEnv(name, def) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return def;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new ConfigError(`${name} must be a number, got '${raw}'`);
  return n;
}

export class Config {
  constructor(opts = {}) {
    this.dataDir = opts.dataDir || process.env.RELAY_DATA_DIR || "data";
    this.databasePath = opts.databasePath || process.env.RELAY_DATABASE || join(this.dataDir, "relay.db");
    this.port = opts.port !== undefined ? opts.port : intEnv("RELAY_PORT", 8000);
    this.host = opts.host || process.env.RELAY_HOST || "127.0.0.1";
    this.pepper = opts.pepper || process.env.RELAY_PEPPER || "";
    this.rateLimitPerMinute = opts.rateLimitPerMinute !== undefined ? opts.rateLimitPerMinute : intEnv("RELAY_RATE_LIMIT", 600);
    this.maxBodyBytes = opts.maxBodyBytes !== undefined ? opts.maxBodyBytes : intEnv("RELAY_MAX_BODY_BYTES", 1_000_000);
    this.seedDemo = opts.seedDemo !== undefined ? opts.seedDemo : boolEnv("RELAY_SEED_DEMO", true);
    this.workerEnabled = opts.workerEnabled !== undefined ? opts.workerEnabled : boolEnv("RELAY_WORKER", true);
    this.workerPoll = opts.workerPoll !== undefined ? opts.workerPoll : floatEnv("RELAY_WORKER_POLL", 0.5);
    this.corsOrigins = opts.corsOrigins || (process.env.RELAY_CORS_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
    this.rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
    this._ensurePepper();
  }

  _pepperFile() {
    return join(this.dataDir, ".pepper");
  }

  _ensurePepper() {
    if (this.pepper) return;
    const file = this._pepperFile();
    if (existsSync(file)) {
      try {
        this.pepper = readFileSync(file, "utf8").trim();
        if (this.pepper) return;
      } catch {
        /* fall through */
      }
    }
    this.pepper = randomBytes(16).toString("hex");
    try {
      mkdirSync(this.dataDir, { recursive: true });
      writeFileSync(file, this.pepper + "\n", { mode: 0o600 });
    } catch {
      /* in-memory only (e.g. read-only dir in tests) */
    }
  }
}

export function loadConfig(overrides = {}) {
  return new Config(overrides);
}
