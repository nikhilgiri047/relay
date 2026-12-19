'use strict';

function webhookDeliveryAnalysis(deliveries) {
  const stats = { total: deliveries.length, success: 0, failed: 0, retried: 0 };
  const latencies = [];
  for (const d of deliveries) {
    if (d.status === 'success' || d.status === 200) stats.success++;
    else stats.failed++;
    if (d.attempts > 1) stats.retried++;
    if (d.latency) latencies.push(d.latency);
  }
  const avgLatency = latencies.length > 0 ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : 0;
  const p95 = latencies.length > 0 ? latencies.sort((a, b) => a - b)[Math.floor(latencies.length * 0.95)] : 0;
  return { stats, avgLatency, p95, successRate: stats.total > 0 ? Math.round((stats.success / stats.total) * 100) : 0 };
}

function circuitBreakerAnalysis(states) {
  const transitions = [];
  let currentState = 'closed';
  for (const s of states) {
    if (s !== currentState) {
      transitions.push({ from: currentState, to: s, timestamp: s.timestamp });
      currentState = s;
    }
  }
  const openCount = states.filter(s => s === 'open').length;
  return { transitions, openCount, currentState, health: openCount === 0 ? 'healthy' : openCount < 3 ? 'degraded' : 'critical' };
}

function retryStrategyAnalysis(retries) {
  const strategies = {};
  for (const r of retries) {
    const key = r.strategy || 'exponential';
    if (!strategies[key]) strategies[key] = { count: 0, success: 0 };
    strategies[key].count++;
    if (r.success) strategies[key].success++;
  }
  for (const key of Object.keys(strategies)) {
    strategies[key].successRate = strategies[key].count > 0 ? Math.round((strategies[key].success / strategies[key].count) * 100) : 0;
  }
  return strategies;
}

export { webhookDeliveryAnalysis, circuitBreakerAnalysis, retryStrategyAnalysis };