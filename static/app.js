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
  stream.onopen = () => { dot.className = "live-dot on"; label.textContent = "live · tower feed"; };
  stream.onerror = () => { dot.className = "live-dot err"; label.textContent = "feed reconnecting…"; };
  stream.onmessage = (ev) => {
    let msg = null;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg?.type === "connected") return;
    if (Array.isArray(msg)) {
      // deliveries.snapshot
      const latest = msg[0];
      if (latest) pushTicker(`${latest.status} ${latest.id} · try ${latest.attempt}`, latest.status);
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
  try {
    const data = await api("/api/v1/events", { method: "POST", body: JSON.stringify(body) });
    out.className = "publish-result ok";
    out.textContent = data.duplicate ? `Duplicate suppressed · ${data.event.id}` : `Dispatched · ${data.event.id} · ${data.topic}`;
    toast(data.duplicate ? "Duplicate suppressed (idempotent)." : "Event transmitted.");
    pushTicker(`TX ${data.event.topic}`);
    loadDeliveries(true); loadDead(true); loadAudit(true);
  } catch (err) {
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

async function init() {
  bind();
  try {
    const meta = await api("/api/v1/meta");
    $("#auth-badge").textContent = meta.authMode === "open-dev" ? "open dev" : "key required";
  } catch {}
  await loadEndpoints();
  await Promise.allSettled([loadDead(true), loadAudit(true)]);
  connectStream();
}
init();
