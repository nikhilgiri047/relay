export class Metrics {
  constructor() {
    this._byStatus = new Map();
    this._byEndpoint = new Map();
    this.since = Date.now() / 1000;
  }

  record(endpoint, status) {
    this._byStatus.set(status, (this._byStatus.get(status) || 0) + 1);
    this._byEndpoint.set(endpoint, (this._byEndpoint.get(endpoint) || 0) + 1);
  }

  snapshot() {
    let total = 0;
    const byStatus = {};
    for (const [k, v] of this._byStatus) { byStatus[k] = v; total += v; }
    const byEndpoint = {};
    for (const [k, v] of this._byEndpoint) byEndpoint[k] = v;
    return { since: this.since, total, byStatus, byEndpoint };
  }
}
