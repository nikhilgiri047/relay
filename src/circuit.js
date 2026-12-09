export function isOpen(endpoint, now = Date.now() / 1000) {
  if (endpoint.circuitState === "closed") return false;
  if (endpoint.circuitState === "open") {
    const opened = endpoint.circuitOpenedAt || 0;
    if (now - opened >= endpoint.circuitCooldown) {
      endpoint.circuitState = "half_open";
      return false;
    }
    return true;
  }
  return false; // half_open allows a probe
}

export function recordSuccess(endpoint) {
  endpoint.consecutiveFailures = 0;
  endpoint.circuitState = "closed";
  endpoint.circuitOpenedAt = null;
}

export function recordFailure(endpoint, now = Date.now() / 1000) {
  endpoint.consecutiveFailures = (endpoint.consecutiveFailures || 0) + 1;
  if (endpoint.circuitState === "half_open") {
    endpoint.circuitState = "open";
    endpoint.circuitOpenedAt = now;
    return;
  }
  if (endpoint.consecutiveFailures >= endpoint.circuitThreshold) {
    endpoint.circuitState = "open";
    endpoint.circuitOpenedAt = now;
  }
}
