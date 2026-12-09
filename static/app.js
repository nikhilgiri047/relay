const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

let endpoints = [];
let selectedId = null;
let deliveries = [];
let dead = [];
let audit = [];
let searchTerm = "";
let stream = null;
let tickerItems = [];

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function callsign(id) {
  return String(id || "").split("-").map((p) => p.slice(0, 3).toUpperCase()).join("·").slice(0, 14) || "—";
}
function fmtTime(ts) {
  if (!ts) return "—";
  const d = new Date(ts * 1000);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.remove("show"), 2600);
}

async function api(path, opts = {}) {
  const res = await fetch(path, { headers: { "Content-Type": "application/json", ...(opts.headers || {}) }, ...opts });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
  return data;
}

function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem("relay-theme", t); } catch {}
}
function initTheme() {
  let t = null;
  try { t = localStorage.getItem("relay-theme"); } catch {}
  if (!t) t = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  applyTheme(t);
}
initTheme();

/* ---- ticker ---- */
function pushTicker(text, cls) {
  tickerItems.unshift({ text, cls });
  tickerItems = tickerItems.slice(0, 6);
  const el = $("#ticker");
  if (!el) return;
  el.innerHTML = tickerItems.map((i) => `<span class="${esc(i.cls || "")}">${esc(i.text)}</span>`).join("");
}

/* ---- SSE ---- */
function connectStream() {
  if (stream) stream.close();
  const dot = $("#live-dot"), label = $("#live-label");
  try {
    stream = new EventSource("/api/v1/stream");
  } catch {
    label.textContent = "stream unavailable";
    return;
  }
  stream.onopen = () => { dot.className = "live-dot on"; label.textContent = "live · tower feed"; const f = $("#foot-live"); if (f) f.textContent = "feed: live"; };
  stream.onerror = () => { dot.className = "live-dot err"; label.textContent = "feed reconnecting…"; const f = $("#foot-live"); if (f) f.textContent = "feed: reconnecting"; };
  stream.onmessage = (ev) => {
    let msg = null;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg?.type === "connected") return;
    if (Array.isArray(msg)) {
      // deliveries.snapshot
      const latest = msg[0];
      if (latest) { const k = latest.id + latest.status + latest.attempt; if (k !== lastSnapKey) { lastSnapKey = k; pulseActivity(latest.status === "failed" || latest.status === "dead" ? 2 : 1); } pushTicker(`${latest.status} ${latest.id} · try ${latest.attempt}`, latest.status); }
      if (selectedId) loadDeliveries(true);
      loadDead(true);
      return;
    }
    pushTicker(JSON.stringify(msg).slice(0, 60));
  };
  for (const type of ["endpoint.created", "endpoint.updated", "endpoint.deleted", "event.created", "delivery.created"]) {
    stream.addEventListener(type, async (ev) => {
      pushTicker(type);
      await loadEndpoints(true);
      if (selectedId) loadDeliveries(true);
      loadDead(true); loadAudit(true);
    });
  }
}

/* ---- endpoints ---- */
function filteredEndpoints() {
  if (!searchTerm) return endpoints;
  const q = searchTerm.toLowerCase();
  return endpoints.filter((e) => e.id.toLowerCase().includes(q) || (e.url || "").toLowerCase().includes(q) || (e.description || "").toLowerCase().includes(q));
}

function renderEndpoints() {
  const list = $("#endpoint-list");
  const count = $("#endpoint-count");
  const items = filteredEndpoints();
  count.textContent = `${items.length} transponder${items.length === 1 ? "" : "s"}`;
  if (!items.length) {
    list.innerHTML = `<li class="empty-note">No transponders ${searchTerm ? "match that callsign" : "filed yet"}. File a flight plan to begin.</li>`;
    return;
  }
  list.innerHTML = items.map((e, i) => `
    <li class="transponder" role="option" tabindex="-1" data-id="${esc(e.id)}" aria-selected="${e.id === selectedId}" style="animation-delay:${(i * 45)}ms">
      <div class="cs">${esc(callsign(e.id))} <span style="color:var(--muted);font-weight:400">· ${esc(e.id)}</span></div>
      <div class="u">${esc(e.url)}</div>
      <div class="meta">
        <span class="pill ${esc(e.circuitState || "closed")}">${esc(e.circuitState || "closed")}</span>
        <span class="pill">${esc((e.topics || []).join(", "))}</span>
        ${e.enabled ? "" : `<span class="pill off">grounded</span>`}
      </div>
    </li>`).join("");
  list.querySelectorAll(".transponder").forEach((el) => {
    el.addEventListener("click", () => selectEndpoint(el.dataset.id));
  });
  updateHud();
}

async function loadEndpoints(quiet = false) {
  if (!quiet) $("#endpoint-list").innerHTML = `<li class="skel"></li><li class="skel"></li>`;
  try {
    const data = await api("/api/v1/endpoints");
    endpoints = data.results || [];
    renderEndpoints();
    if (selectedId && endpoints.some((e) => e.id === selectedId)) renderDetail();
    else if (endpoints.length && !selectedId) selectEndpoint(endpoints[0].id);
    else if (!endpoints.length) renderDetail();
  } catch (err) {
    toast(err.message);
  }
}

function current() { return endpoints.find((e) => e.id === selectedId) || null; }

function renderDetail() {
  const ep = current();
  const empty = $("#empty-state"), detail = $("#endpoint-detail");
  if (!ep) { empty.hidden = false; detail.hidden = true; return; }
  empty.hidden = true; detail.hidden = false;
  $("#endpoint-callsign").textContent = callsign(ep.id);
  $("#endpoint-name").textContent = ep.id;
  $("#endpoint-url").textContent = ep.url;
  $("#endpoint-description").textContent = ep.description || "";
  $("#endpoint-topics").innerHTML = (ep.topics || []).map((t) => `<span class="tag">${esc(t)}</span>`).join("");
  $("#enabled-toggle").checked = !!ep.enabled;
  const badge = $("#circuit-badge");
  badge.textContent = ep.circuitState || "closed";
  badge.className = `circuit-badge ${ep.circuitState || "closed"}`;
  $("#ep-url").value = ep.url || "";
  $("#ep-description").value = ep.description || "";
  $("#ep-secret").value = ep.secret || "";
  $("#ep-topics").value = (ep.topics || []).join(", ");
  $("#ep-timeout").value = ep.timeout ?? 10;
  $("#ep-max-attempts").value = ep.maxAttempts ?? 8;
  const rl = $("#route-label"); if (rl) rl.textContent = callsign(ep.id);
  const rs = $("#route-state"); if (rs) { rs.textContent = ep.enabled ? `LINK ${callsign(ep.id)}` : "GROUNDED"; rs.classList.toggle("live", !!ep.enabled); }
  scopeSelectedId = ep.id;
}

function selectEndpoint(id) {
  selectedId = id;
  renderEndpoints();
  renderDetail();
  loadDeliveries();
}

function legHtml(d, showReplay) {
  return `
  <li class="leg">
    <div>
      <div class="id">${esc(d.id)} <span style="color:var(--muted)">· attempt ${esc(d.attempt)}</span></div>
      <div class="sub">${esc(d.eventId)} → ${esc(d.endpointId)} · ${d.statusCode ? "HTTP " + esc(d.statusCode) : ""} ${d.latencyMs != null ? "· " + esc(d.latencyMs) + "ms" : ""}</div>
      <div class="sub">${esc(d.error || (d.nextRetryAt ? "next " + fmtTime(d.nextRetryAt) : ""))} · ${fmtTime(d.createdAt)}</div>
      ${showReplay ? `<button class="btn btn-ghost btn-sm replay-btn" data-replay="${esc(d.id)}">Replay leg</button>` : ""}
    </div>
    <span class="stat ${esc(d.status)}">${esc(d.status)}</span>
  </li>`;
}

async function loadDeliveries(quiet = false) {
  const list = $("#delivery-list");
  if (!selectedId) return;
  if (!quiet) list.innerHTML = `<li class="skel"></li><li class="skel"></li>`;
  try {
    const status = $("#delivery-status-filter")?.value || "";
    const qs = new URLSearchParams({ endpoint: selectedId, limit: "100" });
    if (status) qs.set("status", status);
    const data = await api(`/api/v1/deliveries?${qs}`);
    deliveries = data.results || [];
    list.innerHTML = deliveries.length ? deliveries.map((d) => legHtml(d, d.status === "dead")).join("") : `<li class="empty-note">No legs flown yet. Transmit an event to dispatch the first leg.</li>`;
    bindReplay(list);
    refreshStats();
  } catch (err) { toast(err.message); }
}

async function loadDead(quiet = false) {
  const list = $("#dead-list");
  if (!quiet) list.innerHTML = `<li class="skel"></li>`;
  try {
    const data = await api("/api/v1/dead-letters?limit=50");
    dead = data.results || [];
    list.innerHTML = dead.length ? dead.map((d) => legHtml(d, true)).join("") : `<li class="empty-note">Vault empty — nothing has gone dead.</li>`;
    bindReplay(list);
    refreshStats();
  } catch (err) { /* quiet background */ }
}

async function loadAudit(quiet = false) {
  const list = $("#audit-list");
  if (!quiet) list.innerHTML = `<li class="skel"></li>`;
  try {
    const data = await api("/api/v1/audit?limit=40");
    audit = data.results || [];
    list.innerHTML = audit.length ? audit.map((a) => `<li><b>${esc(a.action)}</b> ${esc(a.entity || "")} · ${esc(a.actor)} · ${fmtTime(a.ts)}</li>`).join("") : `<li class="empty-note">Tape is blank.</li>`;
  } catch {}
}

function bindReplay(root) {
  root.querySelectorAll("[data-replay]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        await api(`/api/v1/deliveries/${encodeURIComponent(btn.dataset.replay)}/replay`, { method: "POST", body: "{}" });
        toast("Leg replayed — back on the ladder.");
        loadDeliveries(true); loadDead(true); loadAudit(true);
      } catch (err) { toast(err.message); }
    });
  });
}

/* ---- actions ---- */
async function publish() {
  const topic = $("#event-topic").value.trim();
  let payload;
  try { payload = JSON.parse($("#event-payload").value || "{}"); }
  catch { toast("Cargo must be valid JSON."); return; }
  const idem = $("#event-idempotency").value.trim();
  const body = { topic, payload };
  if (idem) body.idempotencyKey = idem;
  const out = $("#publish-result");
  out.className = "publish-result"; out.textContent = "Transmitting…";
  const pubBtn = $("#publish-btn"); if (pubBtn) pubBtn.classList.add("busy"); playTxPulse();
  try {
    const data = await api("/api/v1/events", { method: "POST", body: JSON.stringify(body) });
    out.className = "publish-result ok";
    out.textContent = data.duplicate ? `Duplicate suppressed · ${data.event.id}` : `Dispatched · ${data.event.id} · ${data.topic}`;
    toast(data.duplicate ? "Duplicate suppressed (idempotent)." : "Event transmitted.");
    pushTicker(`TX ${data.event.topic}`);
    if (pubBtn) pubBtn.classList.remove("busy");
    loadDeliveries(true); loadDead(true); loadAudit(true); refreshStats(true);
  } catch (err) {
    if (pubBtn) pubBtn.classList.remove("busy");
    out.className = "publish-result bad"; out.textContent = err.message;
  }
}

async function saveEndpoint() {
  const ep = current(); if (!ep) return;
  const topics = $("#ep-topics").value.split(",").map((s) => s.trim()).filter(Boolean);
  const body = {
    url: $("#ep-url").value.trim(),
    description: $("#ep-description").value,
    secret: $("#ep-secret").value,
    topics: topics.length ? topics : ["*"],
    timeout: Number($("#ep-timeout").value || 10),
    maxAttempts: Number($("#ep-max-attempts").value || 8),
  };
  try {
    await api(`/api/v1/endpoints/${encodeURIComponent(ep.id)}`, { method: "PATCH", body: JSON.stringify(body) });
    toast("Flight plan filed.");
    await loadEndpoints(true);
  } catch (err) { toast(err.message); }
}

/* ---- wiring ---- */
function bind() {
  $("#theme-toggle").addEventListener("click", () => {
    applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
  });
  $("#search").addEventListener("input", (e) => { searchTerm = e.target.value.trim(); renderEndpoints(); });
  $("#new-endpoint-btn").addEventListener("click", () => $("#new-endpoint-dialog").showModal());
  $("#ne-cancel").addEventListener("click", () => $("#new-endpoint-dialog").close());
  $("#shortcuts-btn").addEventListener("click", () => $("#shortcuts-dialog").showModal());
  $("#publish-btn").addEventListener("click", publish);
  $("#save-endpoint-btn").addEventListener("click", saveEndpoint);
  $("#delete-endpoint-btn").addEventListener("click", async () => {
    const ep = current(); if (!ep) return;
    if (!confirm(`Ground transponder ${ep.id}? Its deliveries will be removed.`)) return;
    try {
      await api(`/api/v1/endpoints/${encodeURIComponent(ep.id)}`, { method: "DELETE" });
      selectedId = null;
      toast("Transponder grounded.");
      await loadEndpoints(true);
    } catch (err) { toast(err.message); }
  });
  $("#enabled-toggle").addEventListener("change", async (e) => {
    const ep = current(); if (!ep) return;
    try {
      await api(`/api/v1/endpoints/${encodeURIComponent(ep.id)}`, { method: "PATCH", body: JSON.stringify({ enabled: e.target.checked }) });
      toast(e.target.checked ? "Back on frequency." : "Grounded (disabled).");
      loadEndpoints(true);
    } catch (err) { toast(err.message); e.target.checked = !e.target.checked; }
  });
  $("#delivery-status-filter").addEventListener("change", () => loadDeliveries());
  $("#refresh-deliveries").addEventListener("click", () => loadDeliveries());
  $("#refresh-dead").addEventListener("click", () => loadDead());
  $("#refresh-audit").addEventListener("click", () => loadAudit());
  $("#new-endpoint-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const topics = $("#ne-topics").value.split(",").map((s) => s.trim()).filter(Boolean);
    const body = {
      id: $("#ne-id").value.trim(),
      url: $("#ne-url").value.trim(),
      description: $("#ne-description").value,
      secret: $("#ne-secret").value,
      topics: topics.length ? topics : ["*"],
    };
    try {
      const created = await api("/api/v1/endpoints", { method: "POST", body: JSON.stringify(body) });
      $("#new-endpoint-dialog").close();
      toast(`Flight plan filed for ${created.id}.`);
      selectedId = created.id;
      await loadEndpoints(true);
    } catch (err) { toast(err.message); }
  });

  document.addEventListener("keydown", (e) => {
    const tag = (e.target.tagName || "").toLowerCase();
    const typing = ["input", "textarea", "select"].includes(tag) || e.target.isContentEditable;
    if (e.key === "Escape") {
      for (const d of $$("dialog")) if (d.open) d.close();
      return;
    }
    if (typing) return;
    const items = filteredEndpoints();
    const idx = items.findIndex((x) => x.id === selectedId);
    if (e.key === "/" ) { e.preventDefault(); $("#search").focus(); }
    else if (e.key === "t") applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
    else if (e.key === "?") $("#shortcuts-dialog").showModal();
    else if (e.key === "p") { if (current()) publish(); else $("#new-endpoint-btn").focus(); }
    else if (e.key === "j" || e.key === "ArrowDown") { e.preventDefault(); const n = items[Math.min(items.length - 1, idx + 1)]; if (n) selectEndpoint(n.id); }
    else if (e.key === "k" || e.key === "ArrowUp") { e.preventDefault(); const n = items[Math.max(0, idx - 1)]; if (n) selectEndpoint(n.id); }
  });
}

/* ---- living tower: HUD, radar scope, activity, TX pulse ---- */
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
let scopeSelectedId = null;
let sweepAngle = -Math.PI / 2;
let lastStatsAt = 0;
let statsBusy = false;
let lastSnapKey = "";
let lastDeliveredTotal = null;
const activityData = new Array(48).fill(0);

function animateCount(el, to) {
  if (!el) return;
  const from = Number(el.dataset.v || 0);
  el.dataset.v = to;
  if (reducedMotion || from === to) { el.textContent = to; return; }
  const t0 = performance.now(), dur = 650;
  (function step(t) { const k = Math.min(1, (t - t0) / dur); const e = 1 - Math.pow(1 - k, 3); el.textContent = Math.round(from + (to - from) * e); if (k < 1) requestAnimationFrame(step); })(t0);
}

function drawActivity() {
  const c = $("#activity-canvas"); if (!c) return;
  const ctx = c.getContext("2d"), W = c.width, H = c.height;
  ctx.clearRect(0, 0, W, H);
  const cs = getComputedStyle(document.documentElement);
  const ok = cs.getPropertyValue("--ok").trim() || "#137333";
  const bad = cs.getPropertyValue("--danger").trim() || "#b3261e";
  const mut = cs.getPropertyValue("--muted").trim() || "#5a6f64";
  const max = 3;
  ctx.beginPath();
  activityData.forEach((v, i) => { const x = i / (activityData.length - 1) * W; const y = H - 6 - (Math.min(v, max) / max) * (H - 16); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
  ctx.strokeStyle = mut; ctx.lineWidth = 1.6; ctx.stroke();
  activityData.forEach((v, i) => { if (!v) return; const x = i / (activityData.length - 1) * W; const y = H - 6 - (Math.min(v, max) / max) * (H - 16); ctx.beginPath(); ctx.arc(x, y, 2.6, 0, 7); ctx.fillStyle = v === 2 ? bad : ok; ctx.fill(); });
}

function pulseActivity(kind) {
  activityData.push(kind); activityData.shift();
  const cap = $("#activity-cap");
  if (cap) cap.textContent = kind === 2 ? "signal lost · retry scheduled" : "signal locked · leg in flight";
  drawActivity();
}

async function refreshStats(force = false) {
  const now = Date.now();
  if (statsBusy || (!force && now - lastStatsAt < 1500)) return;
  statsBusy = true; lastStatsAt = now;
  try {
    const s = await api("/api/v1/stats");
    const eps = s.endpoints ?? endpoints.length;
    const del = s.deliveries || {};
    const pending = del.pending || 0, success = del.success || 0, deadN = s.deadLetters ?? del.dead ?? 0;
    animateCount($("#stat-endpoints"), eps);
    animateCount($("#stat-pending"), pending);
    animateCount($("#stat-success"), success);
    animateCount($("#stat-dead"), deadN);
    const healthy = endpoints.filter((e) => e.enabled && (e.circuitState || "closed") === "closed").length;
    const subE = $("#stat-endpoints-sub"); if (subE) subE.textContent = `${endpoints.filter((e) => e.enabled).length} on frequency`;
    const subP = $("#stat-pending-sub"); if (subP) subP.textContent = pending ? "legs in flight" : "sky is clear";
    const pct = eps ? Math.round(healthy / eps * 100) : 100;
    const ring = $("#readiness-ring");
    if (ring) { const C = 226.2; ring.style.strokeDashoffset = String(C - C * pct / 100); ring.classList.toggle("warn", pct >= 50 && pct < 100); ring.classList.toggle("bad", !!eps && pct < 50); }
    const pctEl = $("#readiness-pct"); if (pctEl) pctEl.textContent = eps ? pct + "%" : "—";
    const rt = $("#readiness-title"); if (rt) rt.textContent = !eps ? "No transponders filed" : pct === 100 ? "Tower fully ready" : pct >= 50 ? "Partial coverage" : "Tower degraded";
    const rs2 = $("#readiness-sub"); if (rs2) rs2.textContent = eps ? `${healthy} of ${eps} transponders healthy` : "file a flight plan to begin";
    if (lastDeliveredTotal !== null && success > lastDeliveredTotal) pulseActivity(1);
    else if (lastDeliveredTotal !== null && success < lastDeliveredTotal) pulseActivity(2);
    lastDeliveredTotal = success;
  } catch { /* quiet background */ } finally { statsBusy = false; }
}

function updateHud() {
  const hc = $("#hud-contacts");
  if (hc) hc.textContent = `${endpoints.length} CONTACT${endpoints.length === 1 ? "" : "S"}`;
  const sm = $("#scope-mode");
  if (sm) sm.textContent = reducedMotion ? "HOLD" : "TRACK";
  if (reducedMotion) drawScope(0);
}

function hash01(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return ((h >>> 0) % 10000) / 10000; }
function contactColor(ep) {
  if (!ep.enabled) return "#8a9a91";
  const st = ep.circuitState || "closed";
  if (st === "open") return "#ff5a4d";
  if (st === "half_open") return "#ffc53d";
  return "#2ee6a8";
}
function contactPos(ep, R, cx, cy) {
  const ang = hash01(ep.id) * Math.PI * 2;
  const rad = R * (0.3 + 0.62 * hash01(ep.id + ":r"));
  return { ang, x: cx + Math.cos(ang) * rad, y: cy + Math.sin(ang) * rad };
}

function drawScope(t) {
  const c = $("#scope-canvas"); if (!c) return;
  const ctx = c.getContext("2d"), W = c.width, H = c.height, cx = W / 2, cy = H / 2, R = W / 2 - 14;
  const dark = document.documentElement.dataset.theme === "dark";
  ctx.clearRect(0, 0, W, H);
  ctx.strokeStyle = dark ? "rgba(120,180,150,.28)" : "rgba(20,70,50,.22)";
  ctx.lineWidth = 1.4;
  [0.25, 0.5, 0.75, 1].forEach((f) => { ctx.beginPath(); ctx.arc(cx, cy, R * f, 0, Math.PI * 2); ctx.stroke(); });
  ctx.beginPath(); ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy); ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R); ctx.stroke();
  ctx.fillStyle = dark ? "rgba(160,200,180,.75)" : "rgba(30,80,60,.7)";
  ctx.font = "600 17px ui-monospace, monospace"; ctx.textAlign = "center";
  ctx.fillText("N", cx, cy - R + 22); ctx.fillText("S", cx, cy + R - 8); ctx.fillText("E", cx + R - 14, cy + 6); ctx.fillText("W", cx - R + 14, cy + 6);
  if (!reducedMotion) sweepAngle += 0.006;
  const baseA = dark ? 0.2 : 0.12;
  for (let i = 0; i < 30; i++) {
    const a0 = sweepAngle - (i + 1) * 0.014, a1 = sweepAngle - i * 0.014;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, R, a0, a1); ctx.closePath();
    ctx.fillStyle = `rgba(46,230,168,${baseA * (1 - i / 30)})`; ctx.fill();
  }
  ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(sweepAngle) * R, cy + Math.sin(sweepAngle) * R);
  ctx.strokeStyle = "rgba(46,230,168,.9)"; ctx.lineWidth = 2; ctx.stroke();
  endpoints.forEach((ep) => {
    const { ang, x, y } = contactPos(ep, R, cx, cy);
    let d = (ang - sweepAngle) % (Math.PI * 2); if (d < 0) d += Math.PI * 2;
    const glow = reducedMotion ? 0.85 : Math.max(0.25, 1 - d / (Math.PI * 2) * 0.75);
    const col = contactColor(ep);
    const sel = ep.id === scopeSelectedId;
    ctx.save(); ctx.globalAlpha = glow;
    if (!reducedMotion) {
      const pr = (t / 2200 + hash01(ep.id)) % 1;
      ctx.beginPath(); ctx.arc(x, y, 4 + pr * 16, 0, 7); ctx.strokeStyle = col; ctx.globalAlpha = glow * (1 - pr) * 0.8; ctx.lineWidth = 1.4; ctx.stroke(); ctx.globalAlpha = glow;
    }
    ctx.beginPath(); ctx.arc(x, y, sel ? 6 : 4.5, 0, 7); ctx.fillStyle = col; ctx.shadowColor = col; ctx.shadowBlur = sel ? 16 : 9; ctx.fill(); ctx.shadowBlur = 0;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(ang) * 16, y + Math.sin(ang) * 16); ctx.strokeStyle = col; ctx.lineWidth = 1.6; ctx.stroke();
    ctx.font = "700 15px ui-monospace, monospace";
    ctx.fillStyle = dark ? "rgba(220,245,232,.95)" : "rgba(10,50,35,.9)";
    ctx.textAlign = "center";
    const lx = Math.max(36, Math.min(W - 36, x + Math.cos(ang) * 30));
    const ly = Math.max(20, Math.min(H - 12, y + Math.sin(ang) * 30));
    ctx.fillText(callsign(ep.id), lx, ly + 5);
    ctx.restore();
  });
  if (!reducedMotion) requestAnimationFrame(drawScope);
}

function bindScopeClick() {
  const c = $("#scope-canvas"); if (!c) return;
  c.addEventListener("click", (ev) => {
    const r = c.getBoundingClientRect();
    const x = (ev.clientX - r.left) / r.width * c.width, y = (ev.clientY - r.top) / r.height * c.height;
    const cx = c.width / 2, cy = c.height / 2, R = c.width / 2 - 14;
    let best = null, bd = 1e9;
    endpoints.forEach((ep) => { const p = contactPos(ep, R, cx, cy); const d = Math.hypot(p.x - x, p.y - y); if (d < bd) { bd = d; best = ep; } });
    if (best && bd < 42) selectEndpoint(best.id);
  });
}
bindScopeClick();
if (!reducedMotion) requestAnimationFrame(drawScope);

function tickClock() {
  const s = new Date().toLocaleTimeString([], { hour12: false });
  const a = $("#live-clock"); if (a) a.textContent = s;
  const b = $("#hud-clock"); if (b) b.textContent = s;
}
tickClock(); setInterval(tickClock, 1000);

function playTxPulse() {
  pulseActivity(1);
  const panel = $("#tx-panel"), meter = $("#tx-meter"), map = document.querySelector(".route-map"), rs = $("#route-state");
  if (panel) { panel.classList.remove("firing"); void panel.offsetWidth; panel.classList.add("firing"); setTimeout(() => panel.classList.remove("firing"), 750); }
  if (map) { map.classList.remove("firing"); void map.offsetWidth; map.classList.add("firing"); setTimeout(() => map.classList.remove("firing"), 1300); }
  if (meter) { meter.textContent = "TRANSMITTING"; meter.classList.add("firing"); setTimeout(() => { meter.textContent = "READY"; meter.classList.remove("firing"); }, 1400); }
  if (rs) { rs.textContent = "TX IN PROGRESS"; rs.classList.add("live"); }
}

async function init() {
  bind();
  try {
    const meta = await api("/api/v1/meta");
    $("#auth-badge").textContent = meta.authMode === "open-dev" ? "open dev" : "key required";
  } catch {}
  await loadEndpoints();
  await Promise.allSettled([loadDead(true), loadAudit(true)]);
  connectStream();
  refreshStats(true);
  drawActivity();
  if (reducedMotion) drawScope(0);
}
init();
