/* ==========================================================================
   Rustas · Live status (topbar vitals + status flyout + temperature SSE)
   ========================================================================== */

import {
  $, $$, esc, ico, api, state, fmtSize, fmtRate, fmtUptime, PREVIEW_MODE,
} from "./core.js";

let bound = false;
let running = false;
let generation = 0;
let pollTimer = null;
let hwBusy = false;
let tempEs = null;
let tempRetry = null;
let statusKind = null;
let procSeq = { cpu: 0, ram: 0 };

const tempMedia = null;

function closeTempStream() {
  if (tempRetry) {
    clearTimeout(tempRetry);
    tempRetry = null;
  }
  if (tempEs) {
    try { tempEs.close(); } catch (e) {}
    tempEs = null;
  }
}

function latestTemp() {
  const hist = state.tempHist;
  if (Array.isArray(hist) && hist.length) return hist[hist.length - 1];
  if (state.hw && state.hw.cpu_temp != null) return state.hw.cpu_temp;
  if (state.about && state.about.cpu_temp != null) return state.about.cpu_temp;
  return null;
}

function connectTemp(gen) {
  if (!running || gen !== generation) return;
  closeTempStream();
  if (PREVIEW_MODE) return;
  if (typeof window.EventSource === "undefined") return;
  let es;
  try {
    es = new EventSource("/api/temperature/stream");
  } catch (e) {
    return;
  }
  tempEs = es;
  es.addEventListener("point", (ev) => {
    if (gen !== generation) return;
    let p;
    try { p = JSON.parse(ev.data); } catch (e) { return; }
    if (p && p.cpu != null && Number.isFinite(Number(p.cpu))) {
      state.tempHist.push(Number(p.cpu));
      if (state.tempHist.length > 600) state.tempHist.splice(0, state.tempHist.length - 600);
    }
    updateTempDisplays();
  });
  es.onerror = () => {
    try { es.close(); } catch (e) {}
    if (tempEs === es) tempEs = null;
    if (!running || gen !== generation) return;
    if (tempRetry) clearTimeout(tempRetry);
    tempRetry = setTimeout(() => connectTemp(gen), 5000);
  };
}

/* --------------------------------------------------------------------------
   Topbar vitals
   -------------------------------------------------------------------------- */
function renderVitals() {
  const d = state.hw;
  if (!d) return;
  const cpu = Number(d.cpu_percent) || 0;
  const ram = Number(d.mem_percent) || 0;
  const cpuEl = $("#v-cpu");
  const ramEl = $("#v-ram");
  const tempEl = $("#v-temp");
  const diskEl = $("#v-disk");
  const netEl = $("#v-net");
  if (cpuEl) cpuEl.textContent = Math.round(cpu) + "%";
  if (ramEl) ramEl.textContent = Math.round(ram) + "%";

  const t = latestTemp();
  if (tempEl) tempEl.textContent = t != null ? Math.round(t) + "°C" : "--";

  const diskBtn = diskEl ? diskEl.closest(".vital") : null;
  if (diskEl) {
    const disks = Array.isArray(d.disk) ? d.disk : [];
    if (!disks.length) {
      diskEl.textContent = "-";
      if (diskBtn) diskBtn.removeAttribute("data-state");
    } else {
      // 顶栏容量显示「最满的卷」，多卷时不被合计值掩盖；悬停标题列出每个卷。
      const pcts = disks.map((x) => Math.max(0, Math.min(100, Number(x.percent) || 0)));
      const worst = Math.max(...pcts);
      diskEl.textContent = Math.round(worst) + "%";
      if (diskBtn) {
        diskBtn.setAttribute("data-state", worst > 95 ? "crit" : worst > 85 ? "warn" : "ok");
        const parts = disks.map((x, i) => `${x.path || "-"} ${Math.round(pcts[i])}% 已用`);
        diskBtn.title = `存储占用 · 最满的卷 ${Math.round(worst)}%（${disks.length} 个卷）\n${parts.join(" · ")}`;
        diskBtn.setAttribute("aria-label", `存储占用，最满的卷 ${Math.round(worst)}%`);
      }
    }
  }
  if (netEl && d.net) {
    netEl.textContent = `↓${fmtRate(d.net.rx_kbs || 0)} ↑${fmtRate(d.net.tx_kbs || 0)}`;
  }
}

export function renderAboutQuick() {
  const ab = state.about;
  const hw = state.hw;
  if (!ab && !hw) return;
  const tempRow = $("#aq-temp");
  const memRow = $("#aq-mem");
  const upRow = $("#aq-uptime");
  if (tempRow) {
    const t = (hw && hw.cpu_temp != null) ? hw.cpu_temp : (ab && ab.cpu_temp != null ? ab.cpu_temp : latestTemp());
    tempRow.textContent = t != null ? Math.round(Number(t)) + "°C" : "--";
  }
  if (memRow) {
    const total = (ab && ab.mem_total) ? ab.mem_total : (hw && hw.mem_total ? hw.mem_total : 0);
    memRow.textContent = total ? fmtSize(total) : "--";
  }
  if (upRow) {
    upRow.textContent = ab ? fmtUptime(ab.uptime_secs || 0) : "--";
  }
}

/* --------------------------------------------------------------------------
   Temperature chart
   -------------------------------------------------------------------------- */
function drawChart() {
  const svg = $("#temp-chart");
  if (!svg) return;
  const data = state.tempHist;
  const W = 380;
  const H = 132;
  const pad = 8;
  const minY = 20;
  const maxY = 90;
  const range = $("#temp-range");

  if (!Array.isArray(data) || data.length < 2) {
    svg.innerHTML = `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" font-size="11" fill="var(--text-tertiary)">等待采样点…（每 12 秒一个，历史仅存内存）</text>`;
    if (range) range.textContent = "等待采样点";
    return;
  }

  const n = data.length;
  const yOf = (v) => {
    const clamped = Math.min(maxY, Math.max(minY, Number(v)));
    return H - pad - ((clamped - minY) / (maxY - minY)) * (H - pad * 2);
  };
  const pts = [];
  const coords = [];
  for (let i = 0; i < n; i++) {
    const x = pad + (i * (W - pad * 2)) / (n - 1);
    const y = yOf(data[i]);
    coords.push([x, y]);
    pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  const ptsStr = pts.join(" ");
  const area = `<polygon points="${pad},${H - pad} ${ptsStr} ${W - pad},${H - pad}" fill="var(--brand)" opacity=".12"/>`;
  const warnY = yOf(70).toFixed(1);
  const guide = `<line x1="${pad}" y1="${warnY}" x2="${W - pad}" y2="${warnY}" stroke="var(--text-tertiary)" stroke-width="1" stroke-dasharray="4 4" opacity=".55"/>` +
    `<text x="${pad + 3}" y="${Math.max(12, Number(warnY) - 4)}" font-size="9" fill="var(--text-tertiary)">70°C</text>`;
  const line = `<polyline points="${ptsStr}" fill="none" stroke="var(--brand)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  const [lx, ly] = coords[coords.length - 1];
  const dot = `<circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="3.2" fill="var(--tertiary)"/>`;
  svg.innerHTML = area + guide + line + dot;

  if (range) {
    const min = Math.min(...data);
    const max = Math.max(...data);
    const last = data[data.length - 1];
    range.textContent = `最新 ${last.toFixed(1)}°C · 最低 ${min.toFixed(1)}°C · 最高 ${max.toFixed(1)}°C · ${n} 点`;
  }
}

function updateTempDisplays() {
  const t = latestTemp();
  const top = $("#v-temp");
  if (top) top.textContent = t != null ? Math.round(Number(t)) + "°C" : "--";
  if (statusKind === "temp") {
    const val = $("#status-temp-val");
    if (val) val.textContent = t != null ? Number(t).toFixed(1) + "°C" : "--";
    drawChart();
  }
  renderAboutQuick();
}

/* --------------------------------------------------------------------------
   Status flyout
   -------------------------------------------------------------------------- */
function setBar(el, pct) {
  if (!el) return;
  const v = Math.max(0, Math.min(100, Number(pct) || 0));
  el.style.width = v + "%";
  el.classList.remove("warn", "crit");
  if (v > 95) el.classList.add("crit");
  else if (v > 85) el.classList.add("warn");
}

function loadingRow(cols, text) {
  return `<tr><td colspan="${cols}" class="muted">${esc(text)}</td></tr>`;
}

async function loadProcesses(kind) {
  const tbody = kind === "cpu" ? $("#proc-cpu-list") : $("#proc-ram-list");
  if (!tbody) return;
  const my = ++procSeq[kind];
  tbody.innerHTML = loadingRow(2, "加载中…");
  try {
    const list = PREVIEW_MODE
      ? PV_PROCS.slice().sort((a, b) => kind === "cpu" ? b.cpu_percent - a.cpu_percent : b.ram_mb - a.ram_mb).slice(0, 8)
      : await api(`/v1/processes?sort=${kind}&limit=8`);
    if (my !== procSeq[kind]) return;
    const rows = Array.isArray(list) ? list : [];
    if (!rows.length) {
      tbody.innerHTML = loadingRow(2, "暂无进程数据");
      return;
    }
    tbody.innerHTML = rows.map((p) => {
      const value = kind === "cpu"
        ? (Number(p.cpu_percent) || 0).toFixed(1) + "%"
        : fmtSize((Number(p.ram_mb) || 0) * 1048576);
      return `<tr><td title="${esc(p.name || "")}">${esc(p.name || "-")}</td><td class="num">${esc(value)}</td></tr>`;
    }).join("");
  } catch (e) {
    if (my !== procSeq[kind]) return;
    tbody.innerHTML = loadingRow(2, "读取失败：" + (e?.message || "未知错误"));
  }
}

function renderDiskPane() {
  const listEl = $("#status-disk-list");
  const countEl = $("#status-disk-count");
  if (!listEl) return;
  const disks = state.hw && Array.isArray(state.hw.disk) ? state.hw.disk : [];
  if (countEl) countEl.textContent = disks.length ? `${disks.length} 块盘` : "存储卷";
  if (!disks.length) {
    listEl.innerHTML = `<div class="muted" style="padding:8px 2px">未检测到磁盘</div>`;
    return;
  }
  listEl.innerHTML = disks.map((d) => {
    const isSys = d.path === "/";
    const pct = Math.max(0, Math.min(100, Number(d.percent) || 0));
    const cls = pct > 95 ? " crit" : pct > 85 ? " warn" : "";
    const used = fmtSize(d.used);
    const free = fmtSize(d.free);
    const total = fmtSize(d.total);
    return `<div class="pop-disk">
      <div class="pd-head">
        ${ico("i-disk")}
        <span class="pd-mount" title="${esc(d.path || "")}">${esc(d.path || "-")}</span>
        <span class="pd-tag ${isSys ? "sys" : "data"}">${isSys ? "系统盘" : "数据盘"}</span>
        <span class="pd-pct">${Math.round(pct)}%</span>
      </div>
      <div class="bar"><i class="${cls.trim()}" style="width:${pct}%"></i></div>
      <div class="pd-sub">已用 ${esc(used)} · 剩余 ${esc(free)} · 共 ${esc(total)}</div>
    </div>`;
  }).join("");
}

function renderNetPane() {
  const d = state.hw;
  if (!d) return;
  const down = $("#status-net-down");
  const up = $("#status-net-up");
  if (down) down.textContent = "↓ " + fmtRate(d.net?.rx_kbs || 0);
  if (up) up.textContent = "↑ " + fmtRate(d.net?.tx_kbs || 0);
  const tbody = $("#if-list");
  if (!tbody) return;
  const ifs = (Array.isArray(d.ifs) ? d.ifs : []).filter((f) => f && f.name !== "lo");
  if (!ifs.length) {
    tbody.innerHTML = loadingRow(3, "暂无数据");
    return;
  }
  tbody.innerHTML = ifs.map((f) => `<tr>
    <td title="${esc(f.name || "")}">${esc(f.name || "-")}</td>
    <td class="num down">${esc(fmtRate(f.rx_kbps || 0))}</td>
    <td class="num up">${esc(fmtRate(f.tx_kbps || 0))}</td>
  </tr>`).join("");
}

function renderStatusPane(loadProcs = true) {
  if (!statusKind) return;
  const d = state.hw;
  if (statusKind === "cpu") {
    if (d) {
      const cpu = Number(d.cpu_percent) || 0;
      const val = $("#status-cpu-val");
      const sub = $("#status-cpu-sub");
      if (val) val.textContent = cpu.toFixed(1) + "%";
      if (sub) sub.textContent = d.cpu_temp != null ? `温度 ${Number(d.cpu_temp).toFixed(1)}°C` : "";
      setBar($("#status-cpu-bar"), cpu);
    }
    if (loadProcs) loadProcesses("cpu");
  } else if (statusKind === "ram") {
    if (d) {
      const ram = Number(d.mem_percent) || 0;
      const val = $("#status-ram-val");
      const sub = $("#status-ram-sub");
      if (val) val.textContent = ram.toFixed(1) + "%";
      if (sub) sub.textContent = `已用 ${fmtSize(d.mem_used || 0)} / 总容量 ${fmtSize(d.mem_total || 0)}`;
      setBar($("#status-ram-bar"), ram);
    }
    if (loadProcs) loadProcesses("ram");
  } else if (statusKind === "temp") {
    const t = latestTemp();
    const val = $("#status-temp-val");
    if (val) val.textContent = t != null ? Number(t).toFixed(1) + "°C" : "--";
    const sub = $("#status-temp-sub");
    if (sub) sub.textContent = "最近 2 小时";
    drawChart();
  } else if (statusKind === "disk") {
    renderDiskPane();
  } else if (statusKind === "health") {
    // 健康面板由 about.js 的渲染函数维护；打开时读一次只读缓存（不触发体检）
    if (window.__rustasDiskHealthTick) window.__rustasDiskHealthTick();
  } else if (statusKind === "net") {
    renderNetPane();
  }
}

function setActiveStatusTab(kind) {
  $$("#status-tabs [data-status-tab]").forEach((b) => {
    const on = b.dataset.statusTab === kind;
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", String(on));
  });
  $$("#status-flyout [data-status-pane]").forEach((p) => {
    p.classList.toggle("hidden", p.dataset.statusPane !== kind);
  });
  $$("#vitals .vital").forEach((b) => {
    b.classList.toggle("active", b.dataset.kind === kind);
  });
}

function openStatusFlyout(kind) {
  const fly = $("#status-flyout");
  if (!fly) return;
  const k = ["cpu", "ram", "temp", "disk", "health", "net"].includes(kind) ? kind : "cpu";
  statusKind = k;
  fly.classList.remove("hidden");
  setActiveStatusTab(k);
  renderStatusPane(true);
}

function closeStatusFlyout() {
  const fly = $("#status-flyout");
  if (fly) fly.classList.add("hidden");
  statusKind = null;
  $$("#vitals .vital").forEach((b) => b.classList.remove("active"));
}

/* --------------------------------------------------------------------------
   Hardware polling
   -------------------------------------------------------------------------- */
export async function refreshHw() {
  if (hwBusy) return;
  if (!running) return;
  hwBusy = true;
  const gen = generation;
  try {
    const d = await api("/v1/hardware");
    if (gen !== generation) return;
    state.hw = d;
    renderVitals();
    if (statusKind) renderStatusPane(false);
    renderAboutQuick();
  } catch (e) {
    /* Silent: the next 5s poll retries; 401 is already routed by core.api(). */
  } finally {
    if (gen === generation) hwBusy = false;
  }
}

export function initStatus() {
  if (bound) return;
  bound = true;
  if (PREVIEW_MODE) {
    $("#vitals")?.addEventListener("click", (event) => {
      const btn = event.target.closest(".vital[data-kind]");
      if (!btn) return;
      event.stopPropagation();
      const kind = btn.dataset.kind;
      if (statusKind === kind && !$("#status-flyout")?.classList.contains("hidden")) {
        closeStatusFlyout();
      } else {
        openStatusFlyout(kind);
      }
    });
    $("#status-flyout")?.addEventListener("click", (event) => {
      event.stopPropagation();
      const tab = event.target.closest("[data-status-tab]");
      if (tab) {
        statusKind = tab.dataset.statusTab;
        setActiveStatusTab(statusKind);
        renderStatusPane(true);
      }
    });
    $("#vitals-close")?.addEventListener("click", (event) => {
      event.stopPropagation();
      closeStatusFlyout();
    });
    document.addEventListener("click", (event) => {
      if (!statusKind) return;
      if (event.target.closest("#status-flyout") || event.target.closest("#vitals")) return;
      closeStatusFlyout();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && statusKind) closeStatusFlyout();
    });
    return;
  }

  $("#vitals")?.addEventListener("click", (event) => {
    const btn = event.target.closest(".vital[data-kind]");
    if (!btn) return;
    event.stopPropagation();
    const kind = btn.dataset.kind;
    if (statusKind === kind && !$("#status-flyout")?.classList.contains("hidden")) {
      closeStatusFlyout();
    } else {
      openStatusFlyout(kind);
    }
  });

  $("#status-flyout")?.addEventListener("click", (event) => {
    event.stopPropagation();
    const tab = event.target.closest("[data-status-tab]");
    if (tab) {
      statusKind = tab.dataset.statusTab;
      setActiveStatusTab(statusKind);
      renderStatusPane(true);
    }
  });

  $("#vitals-close")?.addEventListener("click", (event) => {
    event.stopPropagation();
    closeStatusFlyout();
  });

  document.addEventListener("click", (event) => {
    if (!statusKind) return;
    if (event.target.closest("#status-flyout") || event.target.closest("#vitals")) return;
    closeStatusFlyout();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (statusKind) closeStatusFlyout();
  });
}

/* preview.html 的本地演示状态：不访问后端，数值仅用于展示。 */
const PV_HW = {
  cpu_percent: 23.4,
  mem_total: 4294967296,
  mem_used: 2147483648,
  mem_percent: 50.0,
  disk: [
    { path: "/", total: 64000000000, used: 56300000000, free: 7700000000, percent: 88.0 },
    { path: "/DATA", total: 4000000000000, used: 1800000000000, free: 2200000000000, percent: 45.0 },
  ],
  net: { rx_kbs: 512.5, tx_kbs: 128.0 },
  cpu_temp: 43.2,
  ifs: [
    { name: "eth0", rx_kbps: 512.5, tx_kbps: 128.0, rx_total: 1000000, tx_total: 200000 },
    { name: "wlan0", rx_kbps: 64.0, tx_kbps: 12.0, rx_total: 200000, tx_total: 30000 },
  ],
};
const PV_PROCS = [
  { pid: 123, name: "rustas", cpu_percent: 3.1, ram_mb: 84.0 },
  { pid: 456, name: "dockerd", cpu_percent: 1.2, ram_mb: 120.0 },
  { pid: 789, name: "smbd", cpu_percent: 0.8, ram_mb: 42.0 },
  { pid: 812, name: "nginx", cpu_percent: 0.4, ram_mb: 18.0 },
  { pid: 845, name: "jellyfin", cpu_percent: 6.2, ram_mb: 310.0 },
  { pid: 901, name: "syncthing", cpu_percent: 0.9, ram_mb: 64.0 },
];
const PV_TEMP_HIST = (() => {
  const out = [];
  const now = Math.floor(Date.now() / 1000);
  for (let i = 59; i >= 0; i--) {
    out.push({ ts: now - i * 120, cpu: 41 + Math.sin(i / 5) * 2.2 + (i % 7 === 0 ? 0.8 : 0) });
  }
  return out;
})();

function pvStartStatus() {
  running = true;
  hwBusy = false;
  state.hw = JSON.parse(JSON.stringify(PV_HW));
  state.tempHist = PV_TEMP_HIST.map((p) => p.cpu);
  renderVitals();
  renderAboutQuick();
}

export function startStatus() {
  if (PREVIEW_MODE) {
    pvStartStatus();
    return;
  }
  if (running) {
    refreshHw();
    return;
  }
  running = true;
  hwBusy = false;
  const gen = ++generation;
  refreshHw();
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    if (running) refreshHw();
  }, 5000);
  connectTemp(gen);
}

export function stopStatus() {
  running = false;
  generation++;
  hwBusy = false;
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  closeTempStream();
  closeStatusFlyout();
}
