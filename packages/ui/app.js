const state = { data: null, selectedId: null, tab: "changes", confirmApprove: false };
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const time = (iso) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function severityChip(sev) {
  const label = sev === "critical" ? "Critical" : sev === "new" ? "New tool" : sev === "high" ? "Risky" : "Changed";
  return `<span class="chip ${esc(sev)}">${label}</span>`;
}

async function load() {
  const res = await fetch("/api/state");
  state.data = await res.json();
  if (!state.data.changes.some((c) => c.id === state.selectedId)) {
    state.selectedId = state.data.changes[0]?.id ?? null;
    state.confirmApprove = false;
  }
  render();
}

function render() {
  const d = state.data;
  if (!d) return;
  const badge = $("changeBadge");
  badge.hidden = d.changes.length === 0;
  badge.textContent = d.changes.length;
  $("statusPill").innerHTML = `<span class="dot"></span> Gateway on :${d.uiPort} · ${d.counts.servers} servers · ${d.counts.exposed} tools exposed`;
  $("registryLink").href = `${d.registry}/registry`;
  $("matchLine").textContent = `${d.counts.exposed} tools match their approved fingerprint.`;
  $("demoFlip").hidden = !d.demo;
  $("demoFlip").textContent = d.demoPhase === "rugpull" ? "Restore clean server" : "Simulate rug pull";

  $("changeList").innerHTML = d.changes.length
    ? d.changes.map((c) => `
      <button class="change-row ${c.id === state.selectedId ? "selected" : ""}" data-id="${c.id}">
        <span class="name"><span>${esc(c.server)} / ${esc(c.tool)}</span>${severityChip(c.severity)}</span>
        <span class="summary">${c.kind === "new" ? "New tool" : "Description changed"} · ${c.findings.length} warnings · ${time(c.createdAt)}</span>
      </button>`).join("")
    : `<p class="muted small">Nothing held. Every tool matches what you approved.</p>`;
  document.querySelectorAll(".change-row").forEach((el) =>
    el.addEventListener("click", () => { state.selectedId = el.dataset.id; state.confirmApprove = false; render(); }),
  );

  renderDetail();
  renderServers();
  renderActivity();
}

function diffColumn(title, fp, lines, side) {
  const rows = lines
    .filter((l) => (side === "old" ? l.type !== "add" : l.type !== "remove"))
    .map((l) => `<div class="diff-line ${l.type}">${l.type === "add" ? "+ " : l.type === "remove" ? "− " : "  "}${esc(l.text)}</div>`)
    .join("");
  return `<div class="diff-col"><div class="diff-head">${esc(title)} · ${esc(fp)}</div><div class="diff-body">${rows}</div></div>`;
}

function renderDetail() {
  const el = $("detail");
  const c = state.data.changes.find((x) => x.id === state.selectedId);
  if (!c) {
    el.innerHTML = `<div class="empty">
      <svg viewBox="0 0 64 64" width="56" height="56" aria-hidden="true"><circle cx="32" cy="32" r="28" fill="none" stroke="currentColor" stroke-width="3.5"/><rect x="19" y="17" width="5" height="30" rx="1" fill="currentColor"/><rect x="40" y="17" width="5" height="30" rx="1" fill="currentColor"/><path d="M24 32H40" stroke="#F5B640" stroke-width="3"/><circle cx="32" cy="32" r="4.5" fill="#F5B640"/></svg>
      <p>All ${state.data.counts.exposed} tools match what you approved.</p></div>`;
    return;
  }
  const server = state.data.servers.find((s) => s.name === c.server);
  el.innerHTML = `
    <div class="detail-head">
      <div>
        <div class="meta">${esc(c.server)} · stdio · ${esc(server?.commandLine ?? "")}</div>
        <h1>${esc(c.tool)} ${c.kind === "new" ? "is a new tool" : "changed its description"}</h1>
        <p class="muted">Quarantined at ${time(c.createdAt)}. This tool is hidden from your agent until you decide.</p>
      </div>
      ${severityChip(c.severity)}
    </div>
    <div class="warnings">${c.findings.map((f) => `<span class="warn ${f.severity === "critical" ? "critical" : ""}" title="${esc(f.snippet)}">${esc(f.label)}</span>`).join("")}</div>
    <div class="diff">
      ${diffColumn("Approved", c.oldShort, c.diff, "old")}
      ${diffColumn("Incoming", c.newShort, c.diff, "new")}
    </div>
    <div class="cards">
      <div class="card"><h3>Registry</h3><div id="registryCard"><span class="muted">Checking the shared registry…</span></div></div>
      <div class="card"><h3>In plain English</h3><p id="explainCard">${esc(c.explanation)}</p></div>
    </div>
    <div class="decision">
      <div><strong>Your decision</strong><div class="muted small">Your choice is shared with the registry, without your name.</div></div>
      <div class="decision-actions">
        <button class="btn" id="approveBtn">${state.confirmApprove ? "Click again to approve" : "Approve change"}</button>
        <button class="btn primary" id="rejectBtn">Keep blocked &amp; report</button>
      </div>
    </div>`;

  $("approveBtn").addEventListener("click", async () => {
    if (c.severity === "critical" && !state.confirmApprove) {
      state.confirmApprove = true;
      renderDetail();
      return;
    }
    await decide(c.id, "approve");
  });
  $("rejectBtn").addEventListener("click", () => decide(c.id, "reject"));

  if (c.newFingerprint) {
    fetch(`/api/registry/${encodeURIComponent(c.newFingerprint)}`)
      .then((r) => r.json())
      .then((stats) => {
        const card = $("registryCard");
        if (!card) return;
        card.innerHTML = `
          <div class="big-number" style="color:${stats.approvals > 0 ? "var(--trusted)" : "var(--crit)"}">${Number(stats.approvals) || 0}</div>
          <p>teams approved this version${stats.reports ? ` · ${Number(stats.reports) || 0} reported it` : ""}.</p>
          <p class="muted small">${stats.first_seen ? `First seen ${new Date(stats.first_seen).toLocaleString()}.` : "Never seen in the registry before."} Status: ${esc(stats.status)}.</p>
          <a href="${esc(state.data.registry)}/registry?q=${encodeURIComponent(server?.serverId ?? c.server)}" target="_blank" rel="noreferrer">Open in registry →</a>`;
      })
      .catch(() => {});
    fetch(`/api/changes/${c.id}/explain`)
      .then((r) => r.json())
      .then((data) => {
        const card = $("explainCard");
        if (card && data.explanation) card.textContent = data.explanation;
      })
      .catch(() => {});
  }
}

async function decide(id, kind) {
  await fetch(`/api/changes/${id}/${kind}`, { method: "POST" });
  state.selectedId = null;
  state.confirmApprove = false;
  await load();
}

function renderServers() {
  $("serversTable").innerHTML = `
    <tr><th>Server</th><th>Transport</th><th>Tools</th><th>Status</th><th>Last checked</th></tr>
    ${state.data.servers.map((s) => `<tr>
      <td class="mono">${esc(s.name)}</td><td>stdio</td>
      <td>${s.exposed}/${s.tools} exposed</td>
      <td>${s.status === "connected" ? '<span class="chip trusted">Connected</span>' : `<span class="chip critical">${esc(s.status)}</span>`}</td>
      <td>${s.lastChecked ? time(s.lastChecked) : "—"}</td></tr>`).join("")}`;
}

function renderActivity() {
  $("activityList").innerHTML = state.data.activity.length
    ? state.data.activity.map((a) => `
      <div class="activity-row"><time>${time(a.at)}</time>
      <span class="mono">${esc(a.server)}${a.tool ? ` / ${esc(a.tool)}` : ""}</span>
      <span>${esc(a.detail)}</span></div>`).join("")
    : `<p class="muted">No activity yet.</p>`;
}

document.querySelectorAll(".tab[data-tab]").forEach((tab) =>
  tab.addEventListener("click", () => {
    document.querySelectorAll(".tab[data-tab]").forEach((t) => t.classList.toggle("active", t === tab));
    for (const name of ["changes", "servers", "activity"]) {
      $(`view-${name}`).hidden = name !== tab.dataset.tab;
    }
  }),
);

$("demoFlip").addEventListener("click", async () => {
  const res = await fetch("/api/demo/flip", { method: "POST" });
  const data = await res.json();
  $("demoFlip").textContent = data.phase === "rugpull" ? "Restore clean server" : "Simulate rug pull";
});

load();
if (!new URLSearchParams(location.search).has("static")) {
  const events = new EventSource("/api/events");
  events.onmessage = () => load();
}
