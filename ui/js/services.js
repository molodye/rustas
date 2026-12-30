/* ==========================================================================
   Rustas · System services (systemd) — 软件页「系统服务」二级标签
   List / filter / auto-refresh, detail inspector, journal logs, lifecycle
   actions, custom-unit deletion (with auto backup) and backup/restore.
   Backend: /v1/services*  (all actions run via nsenter into host systemd).
   ========================================================================== */

import {
  $, $$, esc, ico, api, apiJSON, toast, state, confirmDialog, openDialog, PREVIEW_MODE,
} from "./core.js";

const SVC_ACT_NAMES = {
  start: "启动",
  stop: "停止",
  restart: "重启",
  enable: "启用",
  disable: "禁用",
  delete: "删除",
  mask: "屏蔽",
  unmask: "解除屏蔽",
  backup: "备份",
  restore: "恢复",
  export: "导出",
};

const STATE_LABEL = {
  active: "运行中",
  inactive: "未运行",
  failed: "失败",
  activating: "启动中",
  deactivating: "停止中",
  reloading: "重载中",
};

const POLL_MS = 8000;

let bound = false;
let services = [];
let svcAvailable = true;
let svcReason = "";
let listLoaded = false;
let listSeq = 0;
let pollTimer = null;
let autoRefresh = true;
let filter = "all";
let query = "";
let selectedUnit = null;
let detailSeq = 0;
let detailData = null;
let detailLoading = false;
let detailError = "";
let busyUnits = new Set();
let actionBusy = false;

/* --------------------------------------------------------------------------
   preview.html demo data
   -------------------------------------------------------------------------- */
const PV_SERVICES = [
  {
    unit: "nginx.service", description: "A high performance web server and a reverse proxy server",
    load_state: "loaded", active_state: "active", sub_state: "running",
    enabled: "enabled", fragment_path: "/usr/lib/systemd/system/nginx.service",
    active_enter_at: "2026-10-01 08:12:04", uptime_secs: 86400 * 3 + 3600 * 5,
    memory_bytes: 18432000, main_pid: 1203, custom: false, deletable: false, masked: false, owner_package: "nginx",
    result: "success", tasks: 3, cpu_nsec: 1240000000, exec_start: "/usr/sbin/nginx -g daemon on; master_process on;",
    restart: "on-failure", timeout_start_usec: "90000000", timeout_stop_usec: "90000000",
    logs: [
      "[Mon Oct 01 08:12:04 2026] [notice] SIGUSR1 received.  Doing graceful reconfiguration",
      "[Mon Oct 01 08:12:04 2026] [notice] reconfiguring",
      "[Mon Oct 01 08:12:04 2026] [notice] using the \"epoll\" event method",
      "[Mon Oct 01 08:12:04 2026] [notice] nginx/1.22.1",
      "[Mon Oct 01 08:12:05 2026] [notice] start worker processes",
    ],
    backups: [],
  },
  {
    unit: "smbd.service", description: "Samba SMB Daemon",
    load_state: "loaded", active_state: "active", sub_state: "running",
    enabled: "enabled", fragment_path: "/usr/lib/systemd/system/smbd.service",
    active_enter_at: "2026-10-02 09:20:00", uptime_secs: 86400 * 2 + 7200,
    memory_bytes: 24117248, main_pid: 987, custom: false, deletable: false, masked: false,
    result: "success", tasks: 4, cpu_nsec: 880000000, exec_start: "/usr/sbin/smbd --foreground --no-process-group",
    restart: "on-failure", timeout_start_usec: "90000000", timeout_stop_usec: "90000000",
    logs: [
      "[2026/10/02 09:20:00.101234, 0] ../../source3/smbd/server.c:1787(main)",
      "  smbd version 4.17.12-Debian started.",
      "[2026/10/02 09:20:00.101500, 0] ../../source3/smbd/server.c:1789(main)",
      "  Copyright Andrew Tridgell and the Samba Team 1992-2023",
    ],
    backups: [],
  },
  {
    unit: "rustas-demo.service", description: "Custom demo service (user defined)",
    load_state: "loaded", active_state: "failed", sub_state: "failed",
    enabled: "disabled", fragment_path: "/etc/systemd/system/rustas-demo.service",
    active_enter_at: "2026-10-03 21:05:11", uptime_secs: 0,
    memory_bytes: 0, main_pid: 0, custom: true, deletable: true, masked: false,
    result: "exit-code", tasks: 0, cpu_nsec: 340000000,
    exec_start: "/usr/local/bin/rustas-demo --serve",
    restart: "no", timeout_start_usec: "30000000", timeout_stop_usec: "30000000",
    logs: [
      "Oct 03 21:05:10 nas rustas-demo[4412]: starting demo worker",
      "Oct 03 21:05:11 nas rustas-demo[4412]: cannot bind 0.0.0.0:9000: address already in use",
      "Oct 03 21:05:11 nas systemd[1]: rustas-demo.service: Main process exited, code=exited, status=1/FAILURE",
      "Oct 03 21:05:11 nas systemd[1]: rustas-demo.service: Failed with result 'exit-code'.",
    ],
    backups: [
      { id: "rustas-demo-20261001T090000Z", created_at: "2026-10-01 09:00:00", size_bytes: 1520, restorable: true, files: 2, extra: ["/etc/nginx/nginx.conf"] },
    ],
  },
  {
    unit: "cron.service", description: "Regular background program processing daemon",
    load_state: "loaded", active_state: "active", sub_state: "running",
    enabled: "enabled", fragment_path: "/usr/lib/systemd/system/cron.service",
    active_enter_at: "2026-10-01 08:11:58", uptime_secs: 86400 * 3 + 21500,
    memory_bytes: 4096000, main_pid: 812, custom: false, deletable: false, masked: false,
    result: "success", tasks: 1, cpu_nsec: 210000000, exec_start: "/usr/sbin/cron -f",
    restart: "no", timeout_start_usec: "90000000", timeout_stop_usec: "90000000",
    logs: ["Oct 01 08:11:58 nas systemd[1]: Started Regular background program processing daemon."],
    backups: [],
  },
  {
    unit: "docker.service", description: "Docker Application Container Engine",
    load_state: "loaded", active_state: "inactive", sub_state: "dead",
    enabled: "disabled", fragment_path: "/usr/lib/systemd/system/docker.service",
    active_enter_at: "", uptime_secs: 0, memory_bytes: 0, main_pid: 0,
    custom: false, deletable: false, masked: false, result: "success", tasks: 0, cpu_nsec: 0,
    exec_start: "/usr/bin/dockerd -H fd:// --containerd=/run/containerd/containerd.sock",
    restart: "no", timeout_start_usec: "90000000", timeout_stop_usec: "90000000",
    logs: [],
    backups: [],
  },
  {
    unit: "rustas-backup.service", description: "Rustas custom nightly backup job",
    load_state: "loaded", active_state: "inactive", sub_state: "dead",
    enabled: "enabled", fragment_path: "/etc/systemd/system/rustas-backup.service",
    active_enter_at: "", uptime_secs: 0, memory_bytes: 0, main_pid: 0,
    custom: true, deletable: true, masked: false, result: "success", tasks: 0, cpu_nsec: 0,
    exec_start: "/usr/local/bin/rustas-backup --all",
    restart: "no", timeout_start_usec: "30000000", timeout_stop_usec: "30000000",
    logs: [], backups: [],
  },
];

function pvService(unit) {
  return PV_SERVICES.find((s) => s.unit === unit) || null;
}

function pvPushLog(s, text) {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const stamp = `Oct ${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  s.logs = [...(s.logs || []), `${stamp} nas systemd[1]: ${text}`].slice(-60);
}

/* --------------------------------------------------------------------------
   Helpers
   -------------------------------------------------------------------------- */
function fmtDuration(secs) {
  const s = Math.max(0, Math.floor(Number(secs) || 0));
  if (!s) return "—";
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const parts = [];
  if (d) parts.push(`${d} 天`);
  if (h) parts.push(`${h} 小时`);
  if (!d) parts.push(`${m} 分钟`);
  return parts.join(" ");
}

function fmtMem(bytes) {
  const b = Number(bytes) || 0;
  if (b <= 0) return "—";
  if (b >= 1024 ** 3) return (b / 1024 ** 3).toFixed(2) + " GB";
  if (b >= 1024 ** 2) return (b / 1024 ** 2).toFixed(1) + " MB";
  if (b >= 1024) return (b / 1024).toFixed(0) + " KB";
  return b + " B";
}

function fmtNsec(ns) {
  const v = Number(ns) || 0;
  if (v <= 0) return "—";
  if (v >= 1e9) return (v / 1e9).toFixed(2) + " s";
  if (v >= 1e6) return (v / 1e6).toFixed(0) + " ms";
  return (v / 1e3).toFixed(0) + " µs";
}

function stateChip(s) {
  const st = String(s.active_state || "unknown");
  const cls = st === "active" ? "ok" : st === "failed" ? "err" : st === "activating" || st === "deactivating" || st === "reloading" ? "warn" : "neutral";
  const dot = st === "active" || st === "failed" || st === "activating" || st === "deactivating";
  return `<span class="chip ${cls} svc-state" data-state="${esc(st)}">${dot ? '<span class="dot"></span>' : ""}${esc(STATE_LABEL[st] || st)}</span>`;
}

function enabledChip(s) {
  const en = String(s.enabled || "");
  if (s.masked || en === "masked") return `<span class="chip err" title="已被屏蔽（mask）：任何方式都无法启动，包括手动与依赖触发">已屏蔽</span>`;
  if (!en || en === "static" || en === "indirect" || en === "generated" || en === "alias") return "";
  const on = en === "enabled";
  return `<span class="chip ${on ? "brand" : "neutral"}" title="开机自启：${esc(en)}">${on ? "已启用" : "未启用"}</span>`;
}

function sortServices(list) {
  const rank = { failed: 0, activating: 1, active: 2, deactivating: 2, reloading: 2, inactive: 3 };
  return list.slice().sort((a, b) => {
    const ra = rank[a.active_state] ?? 4;
    const rb = rank[b.active_state] ?? 4;
    if (ra !== rb) return ra - rb;
    return String(a.unit).localeCompare(String(b.unit));
  });
}

function counts() {
  const c = { all: services.length, failed: 0, active: 0, inactive: 0, custom: 0 };
  for (const s of services) {
    if (s.active_state === "failed") c.failed++;
    else if (s.active_state === "active" || s.active_state === "activating" || s.active_state === "deactivating" || s.active_state === "reloading") c.active++;
    else c.inactive++;
    if (s.custom) c.custom++;
  }
  return c;
}

function filteredServices() {
  const q = query.trim().toLowerCase();
  return services.filter((s) => {
    if (filter === "failed" && s.active_state !== "failed") return false;
    if (filter === "active" && !["active", "activating", "deactivating", "reloading"].includes(s.active_state)) return false;
    if (filter === "inactive" && ["active", "activating", "deactivating", "reloading", "failed"].includes(s.active_state)) return false;
    if (filter === "custom" && !s.custom) return false;
    if (q && !String(s.unit || "").toLowerCase().includes(q) && !String(s.description || "").toLowerCase().includes(q)) return false;
    return true;
  });
}

/* --------------------------------------------------------------------------
   List
   -------------------------------------------------------------------------- */
function svcAlertHtml(kind, title, text) {
  const icon = kind === "error" ? "i-warning" : "i-info";
  return `<div class="infobar ${kind === "error" ? "danger" : "neutral"}">${ico(icon)}<div class="ib-main"><div class="ib-title">${esc(title)}</div><div class="ib-desc">${esc(text)}</div></div></div>`;
}

function renderCounts() {
  const c = counts();
  const set = (id, v) => { const el = $(id); if (el) el.textContent = String(v); };
  set("#svc-n-all", c.all);
  set("#svc-n-failed", c.failed);
  set("#svc-n-active", c.active);
  set("#svc-n-inactive", c.inactive);
  set("#svc-n-custom", c.custom);
  set("#svc-tab-count", listLoaded ? c.all : "–");
}

function renderFilters() {
  $$("#svc-filters [data-svc-filter]").forEach((b) => {
    const on = b.dataset.svcFilter === filter;
    b.classList.toggle("active", on);
    b.setAttribute("aria-pressed", String(on));
  });
}

/** "移除单元" = remove the systemd unit declaration only (stop/disable →
 *  backup → delete the unit file in /etc/systemd/system → daemon-reload).
 *  It never uninstalls a package, never touches app data. */
function removeUnitLabel() {
  return "移除单元";
}

function renderList() {
  const host = $("#svc-list");
  if (!host) return;
  renderCounts();
  renderFilters();
  if (!listLoaded) {
    host.innerHTML = `<div class="svc-empty"><span class="spinner"></span><span>正在读取 host systemd 服务列表…</span></div>`;
    return;
  }
  if (!svcAvailable) {
    host.innerHTML = `<div class="svc-empty error">${ico("i-warning", "ico-lg")}<strong>无法读取 systemd 服务</strong><span>${esc(svcReason || "宿主 systemd 不可达")}</span><button class="btn outline small" type="button" data-svc-act="retry">${ico("i-refresh")}重试</button></div>`;
    return;
  }
  const list = filteredServices();
  if (!list.length) {
    host.innerHTML = `<div class="svc-empty">${ico("i-server", "ico-lg")}<strong>${query || filter !== "all" ? "没有匹配的服务" : "没有系统服务"}</strong><span>${query || filter !== "all" ? "换一个筛选条件或搜索词试试。" : "宿主机未报告任何 .service 单元。"}</span></div>`;
    return;
  }
  const rows = list.map((s) => {
    const sel = selectedUnit === s.unit;
    const busy = busyUnits.has(s.unit);
    return `<div class="svc-row${sel ? " selected" : ""}${s.active_state === "failed" ? " failed" : ""}" role="button" tabindex="0" data-svc-unit="${esc(s.unit)}" aria-pressed="${sel ? "true" : "false"}">
      <span class="svc-ico${s.active_state === "active" ? " on" : s.active_state === "failed" ? " err" : ""}">${ico(s.custom ? "i-settings" : "i-server")}</span>
      <span class="svc-main">
        <span class="svc-name-line">
          <span class="svc-name" title="${esc(s.unit)}">${esc(s.unit)}</span>
          ${stateChip(s)}
          ${enabledChip(s)}
          ${s.custom ? `<span class="chip purple">自定义</span>` : ""}
        </span>
        <span class="svc-desc">${esc(s.description || "—")}</span>
      </span>
      <span class="svc-metrics">
        <span class="svc-metric" title="运行时长">${ico("i-clock", "ico-sm")}${esc(fmtDuration(s.uptime_secs))}</span>
        <span class="svc-metric" title="内存占用 MemoryCurrent">${ico("i-memory", "ico-sm")}${esc(fmtMem(s.memory_bytes))}</span>
      </span>
      <span class="svc-actions">
        ${busy ? `<span class="spinner sm" aria-label="处理中"></span>` : s.masked ? `
        <button class="btn small outline svc-row-btn" type="button" data-svc-act="unmask" data-svc-unit-btn="${esc(s.unit)}" title="解除屏蔽（unmask）">${ico("i-lock-open", "ico-sm")}解除屏蔽</button>
        <button class="icon-btn small" type="button" data-svc-act="backup" data-svc-unit-btn="${esc(s.unit)}" title="备份单元" aria-label="备份 ${esc(s.unit)}">${ico("i-archive", "ico-sm")}</button>` : `
        <button class="btn small tonal svc-row-btn" type="button" data-svc-act="${s.active_state === "active" || s.active_state === "activating" ? "stop" : "start"}" data-svc-unit-btn="${esc(s.unit)}" title="${s.active_state === "active" || s.active_state === "activating" ? "停止" : "启动"}">${ico(s.active_state === "active" || s.active_state === "activating" ? "i-stop" : "i-play", "ico-sm")}${s.active_state === "active" || s.active_state === "activating" ? "停止" : "启动"}</button>
        ${s.active_state === "active" || s.active_state === "activating" || s.active_state === "failed" ? `<button class="icon-btn small" type="button" data-svc-act="restart" data-svc-unit-btn="${esc(s.unit)}" title="重启" aria-label="重启 ${esc(s.unit)}">${ico("i-restart", "ico-sm")}</button>` : ""}
        <button class="icon-btn small" type="button" data-svc-act="backup" data-svc-unit-btn="${esc(s.unit)}" title="备份单元" aria-label="备份 ${esc(s.unit)}">${ico("i-archive", "ico-sm")}</button>
        ${s.deletable ? `<button class="icon-btn small svc-row-del" type="button" data-svc-act="delete" data-svc-unit-btn="${esc(s.unit)}" title="移除单元（仅移除 systemd 单元声明，不卸载软件）" aria-label="移除 ${esc(s.unit)} 单元">${ico("i-trash", "ico-sm")}</button>` : ""}`}
        <button class="icon-btn small" type="button" data-svc-act="detail" data-svc-unit-btn="${esc(s.unit)}" title="查看详情" aria-label="查看 ${esc(s.unit)} 详情">${ico("i-chevron-right", "ico-sm")}</button>
      </span>
    </div>`;
  }).join("");
  host.innerHTML = `<div class="svc-head"><span>服务单元（${list.length}${list.length !== services.length ? ` / ${services.length}` : ""}）</span><span>运行时长 · 内存</span></div>${rows}`;
  syncSelected();
}

function renderInspectorEmpty(html) {
  const host = $("#svc-inspector-body");
  if (host) host.innerHTML = html || `<div class="insp-empty">
    <span class="empty-ico">${ico("i-server")}</span>
    <strong>选择服务查看详情</strong>
    <p>点击左侧任意服务，查看状态、单元文件路径、启动命令、最近日志，并进行启停、启用、备份或恢复。</p>
  </div>`;
}

async function loadServices({ silent = false } = {}) {
  const my = ++listSeq;
  if (!listLoaded && !silent) renderList();
  try {
    const d = PREVIEW_MODE
      ? { available: true, reason: "", services: PV_SERVICES.map((s) => ({ ...s, backups: (s.backups || []).slice() })) }
      : await api("/v1/services");
    if (my !== listSeq) return;
    svcAvailable = d?.available !== false;
    svcReason = d?.reason || "";
    services = sortServices(Array.isArray(d?.services) ? d.services : []);
    listLoaded = true;
    renderList();
    const alertHost = $("#svc-alert");
    if (alertHost) alertHost.innerHTML = svcAvailable ? "" : svcAlertHtml("error", "systemd 不可达", svcReason || "请确认容器以 --pid=host --privileged 运行，且宿主机由 systemd 引导。");
    if (!svcAvailable) {
      stopPoll();
    }
    // keep the open inspector in sync with the freshest row data
    if (selectedUnit && !detailLoading && !actionBusy) {
      if (!services.some((s) => s.unit === selectedUnit)) {
        selectedUnit = null;
        detailData = null;
        renderInspectorEmpty();
      } else {
        await refreshDetail({ silent: true });
      }
    }
  } catch (e) {
    if (my !== listSeq) return;
    if (!silent || !listLoaded) {
      listLoaded = true;
      svcAvailable = false;
      svcReason = e?.message || "请求失败";
      renderList();
      const alertHost = $("#svc-alert");
      if (alertHost) alertHost.innerHTML = svcAlertHtml("error", "读取服务列表失败", svcReason);
    }
  }
}

/* --------------------------------------------------------------------------
   Detail
   -------------------------------------------------------------------------- */
function detailRow(k, v, full = false) {
  return `<div class="svc-kv${full ? " full" : ""}"><span class="k">${esc(k)}</span><span class="v">${v}</span></div>`;
}

function renderDetail() {
  const host = $("#svc-inspector-body");
  if (!host) return;
  if (!selectedUnit) {
    renderInspectorEmpty();
    return;
  }
  if (detailLoading && !detailData) {
    host.innerHTML = `<div class="insp-loading"><span class="spinner sm"></span>正在读取服务详情…</div>`;
    return;
  }
  if (detailError && !detailData) {
    host.innerHTML = `<div class="insp-error">${ico("i-warning", "ico-sm")} ${esc(detailError)}</div>`;
    return;
  }
  const d = detailData || {};
  const row = services.find((s) => s.unit === selectedUnit) || {};
  const unit = d.unit || row.unit || selectedUnit;
  const failed = d.active_state === "failed" || row.active_state === "failed";
  const active = d.active_state === "active" || row.active_state === "active";
  const enabled = d.enabled || row.enabled || "";
  const custom = d.custom != null ? d.custom : !!row.custom;
  const deletable = d.deletable != null ? d.deletable : !!row.deletable;
  const masked = d.masked != null ? !!d.masked : (!!row.masked || enabled === "masked");
  const ownerPkg = d.owner_package || row.owner_package || "";
  const result = d.result || "success";
  const logs = String(d.logs || "").trimEnd();
  const backups = Array.isArray(d.backups) ? d.backups : [];

  const rows = [
    ["服务名", `<span class="mono">${esc(unit)}</span>`, true],
    ["Description", d.description ? esc(d.description) : `<span class="muted">—</span>`, true],
    ["Loaded", esc(d.load_state || "loaded"), false],
    ["单元路径", d.fragment_path ? `<span class="mono">${esc(d.fragment_path)}</span>${masked ? ' <span class="chip err">已屏蔽</span>' : custom ? ' <span class="chip purple">自定义</span>' : ' <span class="chip neutral">系统单元</span>'}${ownerPkg ? ` <span class="chip neutral">包 ${esc(ownerPkg)}</span>` : ""}` : `<span class="muted">—</span>`, true],
    ["开机自启（enabled）", enabled ? `<span class="chip ${enabled === "enabled" ? "brand" : "neutral"}">${esc(enabled)}</span>` : `<span class="muted">—</span>`, false],
    ["Active / SubState", `${stateChip({ active_state: d.active_state || row.active_state })} <span class="mono">${esc(d.sub_state || row.sub_state || "—")}</span>`, true],
    ["MainPID", `<span class="mono">${esc(String(d.main_pid ?? row.main_pid ?? "—"))}</span>`, false],
    ["Tasks", esc(String(d.tasks ?? "—")), false],
    ["Memory（MemoryCurrent）", esc(fmtMem(d.memory_bytes ?? row.memory_bytes)), false],
    ["CPU（CPUUsageNSec）", esc(fmtNsec(d.cpu_nsec)), false],
    ["启动时间", d.active_enter_at ? esc(d.active_enter_at) : `<span class="muted">—</span>`, false],
    ["Result", failed || (result && result !== "success") ? `<span class="chip err">${esc(result || "failed")}</span>` : `<span class="chip ok">${esc(result || "success")}</span>`, false],
    ["ExecStart", d.exec_start ? `<span class="mono">${esc(d.exec_start)}</span>` : `<span class="muted">—</span>`, true],
    ["Restart 策略", esc(d.restart || "no"), false],
    ["Timeout（Start / Stop）", `${esc(fmtTimeout(d.timeout_start_usec))} / ${esc(fmtTimeout(d.timeout_stop_usec))}`, true],
  ];

  const tags = [
    stateChip({ active_state: d.active_state || row.active_state }),
    enabledChip({ enabled, masked }),
    masked ? "" : (custom ? `<span class="chip purple">自定义单元</span>` : `<span class="chip neutral">系统单元</span>`),
    ownerPkg ? `<span class="chip neutral" title="该单元属于软件包 ${esc(ownerPkg)}，只能启停/屏蔽或到软件页卸载">包 ${esc(ownerPkg)}</span>` : "",
  ].filter(Boolean).join("");

  const acts = [];
  const dis = actionBusy ? "disabled" : "";
  if (masked) {
    // masked units cannot even be started manually: only unmask makes sense
    acts.push(`<button class="btn small tonal" type="button" data-svc-act="unmask" data-svc-unit-btn="${esc(unit)}" ${dis}>${ico("i-lock-open", "ico-sm")}解除屏蔽（unmask）</button>`);
  } else {
    if (active) {
      acts.push(`<button class="btn small tonal" type="button" data-svc-act="stop" data-svc-unit-btn="${esc(unit)}" ${dis}>${ico("i-stop", "ico-sm")}停止</button>`);
      acts.push(`<button class="btn small ghost" type="button" data-svc-act="restart" data-svc-unit-btn="${esc(unit)}" ${dis}>${ico("i-restart", "ico-sm")}重启</button>`);
    } else {
      acts.push(`<button class="btn small tonal" type="button" data-svc-act="start" data-svc-unit-btn="${esc(unit)}" ${dis}>${ico("i-play", "ico-sm")}启动</button>`);
    }
    if (enabled === "enabled") {
      acts.push(`<button class="btn small outline" type="button" data-svc-act="disable" data-svc-unit-btn="${esc(unit)}" ${dis}>禁用开机自启</button>`);
    } else {
      acts.push(`<button class="btn small outline" type="button" data-svc-act="enable" data-svc-unit-btn="${esc(unit)}" ${dis}>启用开机自启</button>`);
    }
    acts.push(`<button class="btn small ghost" type="button" data-svc-act="mask" data-svc-unit-btn="${esc(unit)}" ${dis}>${ico("i-lock", "ico-sm")}屏蔽（mask）</button>`);
  }
  acts.push(`<button class="btn small ghost" type="button" data-svc-act="backup" data-svc-unit-btn="${esc(unit)}" ${dis}>${ico("i-archive", "ico-sm")}备份单元</button>`);
  acts.push(`<button class="btn small ghost" type="button" data-svc-act="export" data-svc-unit-btn="${esc(unit)}" ${dis}>${ico("i-download", "ico-sm")}导出单元文件</button>`);
  if (deletable) {
    acts.push(`<button class="btn small danger" type="button" data-svc-act="delete" data-svc-unit-btn="${esc(unit)}" title="仅移除 systemd 单元声明（/etc/systemd/system），不卸载软件、不删除应用数据" ${dis}>${ico("i-trash", "ico-sm")}移除单元（先备份）</button>`);
  }

  const backupRows = backups.length
    ? backups.map((b) => `<div class="svc-backup-row" data-svc-unit="${esc(unit)}">
        <span class="svc-backup-main">
          <span class="mono">${esc(b.id)}</span>
          <span class="muted">${esc(b.created_at || "")} · ${esc(fmtMem(b.size_bytes))} · ${Number(b.files) || 0} 个文件${(b.extra || []).length ? ` · 附加 ${b.extra.length} 个` : ""}</span>
        </span>
        <span class="svc-backup-btns">
          <a class="btn small outline" href="/v1/services/${encodeURIComponent(unit)}/backup/${encodeURIComponent(b.id)}" data-svc-dl="${esc(b.id)}" download="${esc(b.id)}.tar.gz" title="下载备份归档 .tar.gz">${ico("i-download", "ico-sm")}下载</a>
          ${b.restorable
            ? `<button class="btn small outline" type="button" data-svc-act="restore" data-svc-unit-btn="${esc(unit)}" data-svc-backup="${esc(b.id)}" ${dis}>恢复</button>`
            : `<span class="chip neutral" title="系统自带单元只允许导出/下载，不允许恢复覆盖">仅可导出</span>`}
        </span>
      </div>`).join("")
    : `<div class="muted svc-backup-empty">还没有备份。点击「备份单元」会把单元文件与 drop-in 覆盖目录打包保存（可恢复）。</div>`;

  const logsHtml = logs
    ? `<pre class="svc-logs">${esc(logs)}</pre>`
    : `<div class="muted svc-backup-empty">暂无日志（journalctl -u ${esc(unit)} -n 50 没有输出）。</div>`;

  host.innerHTML = `
    <div class="insp-hero">
      <span class="insp-icon" data-zone="${failed ? "forbidden" : active ? "data" : "protected"}" data-type="app">${ico(custom ? "i-settings" : "i-server")}</span>
      <div class="insp-hero-main">
        <div class="insp-name">${esc(unit)}</div>
        <div class="insp-path" title="${esc(unit)}">${esc(d.description || "—")}</div>
        <div class="insp-tags">${tags}</div>
      </div>
    </div>
    ${detailError ? `<div class="insp-error">${ico("i-warning", "ico-sm")} ${esc(detailError)}</div>` : ""}
    <div class="insp-section">
      <div class="insp-section-title">服务信息</div>
      <div class="svc-kvs">${rows.map(([k, v, full]) => detailRow(k, v, !!full)).join("")}</div>
    </div>
    <div class="insp-section">
      <div class="insp-section-title">操作</div>
      <div class="insp-actions grid2">${acts.join("")}</div>
    </div>
    ${failed ? `<div class="insp-note danger">${ico("i-warning")} 服务处于 failed 状态：Result=${esc(result)}。可先查看下方日志定位原因，再「重启」或「停止」。</div>` : ""}
    ${masked ? `<div class="insp-note">${ico("i-lock")} 该单元已被 mask（屏蔽）：文件仍在，但任何方式都无法启动。如需恢复运行，请先「解除屏蔽」。</div>` : ""}
    ${!masked && ownerPkg ? `<div class="insp-note">${ico("i-server")} 该单元由软件包 <span class="mono">${esc(ownerPkg)}</span> 提供：不提供「移除单元」（避免与包管理冲突），可启停或「屏蔽（mask）」；要彻底移除请到「软件」页卸载该软件包。</div>` : ""}
    ${!masked && !ownerPkg && !deletable ? `<div class="insp-note">${ico("i-lock")} 系统自带单元（/usr/lib/systemd/system）不提供「移除单元」；可启停、启用/禁用、屏蔽（mask）或导出。</div>` : ""}
    <div class="insp-section">
      <div class="insp-section-title">备份与恢复</div>
      ${backupRows}
    </div>
    <div class="insp-section">
      <div class="insp-section-title">最近日志 <span class="muted">（journalctl -u ${esc(unit)} -n 50）</span></div>
      ${logsHtml}
    </div>
  `;
}

function fmtTimeout(usec) {
  const v = Number(usec);
  if (!useNum(v)) return useStr(usec);
  if (v >= 1e6) return (v / 1e6).toFixed(v % 1e6 ? 1 : 0) + " s";
  return (v / 1e3).toFixed(0) + " ms";
}
function useNum(v) { return Number.isFinite(v) && v > 0; }
function useStr(v) { return v ? esc(String(v)) : "—"; }

async function refreshDetail({ silent = false } = {}) {
  if (!selectedUnit) return;
  const unit = selectedUnit;
  const my = ++detailSeq;
  if (!silent) {
    detailLoading = true;
    detailError = "";
    renderDetail();
  }
  try {
    const d = PREVIEW_MODE
      ? (() => { const s = pvService(unit); return s ? { ...s, backups: (s.backups || []).slice() } : null; })()
      : await api(`/v1/services/${encodeURIComponent(unit)}/detail`);
    if (my !== detailSeq || selectedUnit !== unit) return;
    if (!d) {
      detailData = null;
      detailError = "未找到该服务";
    } else {
      detailData = d;
      detailError = "";
      const idx = services.findIndex((s) => s.unit === unit);
      if (idx >= 0) {
        services[idx] = { ...services[idx], ...{
          description: d.description ?? services[idx].description,
          load_state: d.load_state ?? services[idx].load_state,
          active_state: d.active_state ?? services[idx].active_state,
          sub_state: d.sub_state ?? services[idx].sub_state,
          memory_bytes: d.memory_bytes ?? services[idx].memory_bytes,
          uptime_secs: d.uptime_secs ?? services[idx].uptime_secs,
          enabled: d.enabled ?? services[idx].enabled,
          main_pid: d.main_pid ?? services[idx].main_pid,
        } };
      }
    }
  } catch (e) {
    if (my !== detailSeq || selectedUnit !== unit) return;
    detailError = e?.message || "读取服务详情失败";
    if (!detailData) detailData = null;
  } finally {
    if (my === detailSeq && selectedUnit === unit) {
      detailLoading = false;
      renderDetail();
      if (!silent && detailError) toast(detailError, "err");
    }
  }
}

function selectService(unit, { openPane = true } = {}) {
  if (!unit) return;
  selectedUnit = unit;
  detailData = null;
  detailError = "";
  syncSelected();
  if (openPane) showInspectorPane();
  refreshDetail();
}

function syncSelected() {
  $$("#svc-list .svc-row").forEach((row) => {
    const on = !!selectedUnit && row.dataset.svcUnit === selectedUnit;
    row.classList.toggle("selected", on);
    row.setAttribute("aria-pressed", String(on));
  });
}

/* --------------------------------------------------------------------------
   Inspector (narrow drawer) + auto refresh
   -------------------------------------------------------------------------- */
function isNarrow() {
  return window.matchMedia("(max-width: 1120px)").matches;
}
function showInspectorPane() {
  $("#svc-split")?.classList.add("inspector-open");
  if (isNarrow()) $("#inspector-scrim")?.classList.add("show");
}
function closeInspector() {
  $("#svc-split")?.classList.remove("inspector-open");
  $("#inspector-scrim")?.classList.remove("show");
}
function toggleInspector() {
  const split = $("#svc-split");
  if (!split) return;
  const open = !split.classList.contains("inspector-open");
  split.classList.toggle("inspector-open", open);
  const scrim = $("#inspector-scrim");
  if (scrim) scrim.classList.toggle("show", open && isNarrow());
}

function startPoll() {
  if (pollTimer) return;
  pollTimer = window.setInterval(() => {
    if (state.view !== "software") return stopPoll();
    if ($("#sw-panel-services")?.classList.contains("hidden")) return stopPoll();
    if (!autoRefresh || document.hidden || actionBusy) return;
    loadServices({ silent: true });
  }, POLL_MS);
}
function stopPoll() {
  if (pollTimer) {
    window.clearInterval(pollTimer);
    pollTimer = null;
  }
}

export function stopServices() {
  stopPoll();
}

export function enterServices({ reload = true } = {}) {
  if (!bound) initServices();
  if (reload || !listLoaded) loadServices();
  if (autoRefresh) startPoll();
  if (selectedUnit && listLoaded) refreshDetail({ silent: true });
  renderList();
  if (selectedUnit) renderDetail();
  else renderInspectorEmpty();
}

/* --------------------------------------------------------------------------
   Actions
   -------------------------------------------------------------------------- */
function confirmSpec(unit, action, extra = {}) {
  const s = services.find((x) => x.unit === unit);
  const custom = s?.custom ?? false;
  if (action === "start") return { title: "启动服务", message: `确定启动 ${unit} ？`, detail: "将请求宿主 systemd 立即启动该服务。", confirmText: "启动", icon: "i-play" };
  if (action === "stop") return { title: "停止服务", message: `确定停止 ${unit} ？`, detail: "停止后依赖该服务的功能会暂时不可用，可再次启动恢复。", confirmText: "停止服务", icon: "i-stop", danger: true };
  if (action === "restart") return { title: "重启服务", message: `确定重启 ${unit} ？`, detail: "重启期间该服务会短暂中断。", confirmText: "重启", icon: "i-restart" };
  if (action === "enable") return { title: "启用开机自启", message: `确定启用 ${unit} 的开机自启（systemctl enable）？`, detail: "下次开机时 systemd 会自动启动该服务。", confirmText: "启用", icon: "i-check" };
  if (action === "disable") return { title: "禁用开机自启", message: `确定禁用 ${unit} 的开机自启（systemctl disable）？`, detail: "不会立即停止当前运行的进程；下次开机不再自动启动。", confirmText: "禁用", icon: "i-close" };
  if (action === "delete") {
    return {
      title: "移除单元",
      message: `确定移除 ${unit} 的 systemd 单元声明？`,
      detail: "仅移除自定义单元声明（等价于标准 systemd 单元卸载流程）：先自动备份单元文件与 drop-in 覆盖目录，然后尽力停止、禁用，删除 /etc/systemd/system 下的单元文件，最后 daemon-reload。不会卸载软件包、不会删除应用数据或配置文件；系统自带单元（/usr/lib/systemd/system）与软件包提供的单元不提供此操作，可改用「屏蔽（mask）」。",
      confirmText: "备份并移除", icon: "i-trash", danger: true,
    };
  }
  if (action === "mask") return { title: "屏蔽服务（mask）", message: `确定屏蔽 ${unit} ？`, detail: "systemctl mask 会把单元链接到 /dev/null：文件仍在，但任何方式都无法启动（手动、开机自启、依赖触发都不行），比 disable 更彻底。可随时「解除屏蔽」恢复。", confirmText: "屏蔽", icon: "i-lock", danger: true };
  if (action === "unmask") return { title: "解除屏蔽（unmask）", message: `确定解除 ${unit} 的屏蔽？`, detail: "解除后该服务可以再次被启动；开机自启状态（enabled/disabled）不受影响。", confirmText: "解除屏蔽", icon: "i-lock-open" };
  if (action === "backup") return { title: "备份单元", message: `备份 ${unit} ？`, detail: "固定备份单元文件与 /etc、/run 下的 drop-in 覆盖目录；如有额外配置文件（如 /etc/nginx/nginx.conf）请在下方手动勾选或添加路径。打包为 .tar.gz 存到 /var/lib/rustas/backups/systemd/，可能含环境变量或凭据，请妥善保管。", confirmText: "备份", icon: "i-archive" };
  if (action === "export") return { title: "导出单元文件", message: `导出 ${unit} 的单元文件内容？`, detail: "将以文本展示完整单元文件（可能含环境变量或凭据），仅显示在当前会话中，请勿随意外传。", confirmText: "查看内容", icon: "i-eye" };
  if (action === "restore") {
    const b = (detailData?.backups || []).find((x) => x.id === extra.backupId) || { files: 0, extra: [] };
    return { title: "恢复备份", message: `从备份 ${extra.backupId} 恢复 ${unit} ？`, detail: `将把备份中的单元文件、drop-in${b.extra?.length ? ` 与附加配置（${b.extra.length} 个）` : "（以及附加配置文件）"}写回原位置（覆盖当前文件），执行 daemon-reload；若服务恢复前正在运行会自动重启。系统自带单元不允许恢复。`, confirmText: "恢复", icon: "i-refresh", danger: true };
  }
  return null;
}

async function runAction(unit, action, extra = {}) {
  if (!unit || actionBusy) return;
  actionBusy = true;
  busyUnits.add(unit);
  renderList();
  renderDetail();
  const actName = SVC_ACT_NAMES[action] || action;
  try {
    let res;
    if (PREVIEW_MODE) {
      const s = pvService(unit);
      if (!s) throw new Error("未找到该服务");
      await new Promise((r) => window.setTimeout(r, 260));
      if (action === "start") { s.active_state = "active"; s.sub_state = "running"; s.main_pid = 4321; s.uptime_secs = 1; s.memory_bytes = 8388608; s.result = "success"; pvPushLog(s, `Started ${unit}.`); res = "已启动"; }
      else if (action === "stop") { s.active_state = "inactive"; s.sub_state = "dead"; s.main_pid = 0; s.uptime_secs = 0; s.memory_bytes = 0; pvPushLog(s, `Stopped ${unit}.`); res = "已停止"; }
      else if (action === "restart") { s.active_state = "active"; s.sub_state = "running"; s.main_pid = 4322; s.uptime_secs = 1; s.result = "success"; pvPushLog(s, `Restarted ${unit}.`); res = "已重启"; }
      else if (action === "enable") { s.enabled = "enabled"; res = "已启用"; }
      else if (action === "disable") { s.enabled = "disabled"; res = "已禁用"; }
      else if (action === "mask") { s.masked = true; s.enabled = "masked"; s.active_state = "inactive"; s.sub_state = "dead"; pvPushLog(s, `Masked ${unit}.`); res = "已屏蔽（mask）"; }
      else if (action === "unmask") { s.masked = false; s.enabled = "disabled"; pvPushLog(s, `Unmasked ${unit}.`); res = "已解除屏蔽（unmask）"; }
      else if (action === "delete") {
        if (!s.deletable) throw new Error("仅 /etc/systemd/system 下的自定义单元可以移除（系统单元或软件包提供的单元请用屏蔽 mask）");
        const b = { id: `${unit.replace(/\.service$/, "")}-20261001T090000Z`, created_at: "2026-10-01 09:00:00", size_bytes: 1520, restorable: true, files: 2 };
        const i = PV_SERVICES.indexOf(s);
        if (i >= 0) PV_SERVICES.splice(i, 1);
        res = `已备份并删除（备份 ${b.id}）`;
      } else if (action === "backup") {
        if (extra.preAdded) { res = `备份 ${extra.preAdded} 已生成`; }
        else {
          const id = pvAddBackup(unit, extra.extraFiles || []);
          res = `备份 ${id} 已生成`;
        }
      } else if (action === "restore") {
        if (!s.custom) throw new Error("系统自带单元不允许恢复覆盖，仅可导出或下载备份归档");
        pvPushLog(s, `Restored ${unit} from ${extra.backupId}.`);
        res = `已从 ${extra.backupId} 恢复并 daemon-reload`;
      } else if (action === "export") {
        res = `# /etc/systemd/system/${unit}\n[Unit]\nDescription=${s.description}\n[Service]\nExecStart=${s.exec_start}\nRestart=${s.restart}\n[Install]\nWantedBy=multi-user.target\n`;
      }
    } else {
      const url = action === "restore"
        ? `/v1/services/${encodeURIComponent(unit)}/restore`
        : `/v1/services/${encodeURIComponent(unit)}/${encodeURIComponent(action)}`;
      let payload = {};
      if (action === "restore") payload = { backup_id: extra.backupId };
      else if (action === "backup") payload = { extra_files: extra.extraFiles || [] };
      res = await apiJSON(url, "POST", payload);
    }
    if (action === "export") {
      await showExportDialog(unit, String(res || ""));
      toast(`${unit} 单元文件内容已导出（仅当前会话）`, "ok");
      return;
    }
    toast(`${unit}：${typeof res === "string" ? res : actName + "完成"}`, "ok");
    if (action === "delete") {
      selectedUnit = null;
      detailData = null;
    }
    await loadServices({ silent: true });
    if (selectedUnit) await refreshDetail({ silent: true });
    renderList();
    renderDetail();
  } catch (e) {
    toast(`${unit} ${actName}失败：${e?.message || "未知错误"}`, "err");
  } finally {
    actionBusy = false;
    busyUnits.delete(unit);
    renderList();
    renderDetail();
  }
}

async function showExportDialog(unit, content) {
  const base = String(unit).replace(/\.service$/, "");
  const v = await openDialog({
    title: `导出单元文件 · ${unit}`,
    icon: "i-download",
    message: "完整单元文件内容（可能包含环境变量或凭据，请勿随意外传）。",
    bodyHtml: `<pre class="svc-export">${esc(content || "（空）")}</pre>`,
    actions: [
      { label: "关闭", kind: "ghost", value: null },
      { label: "下载 .service 文件", kind: "primary", value: "download", icon: "i-download" },
    ],
  });
  if (v !== "download") return;
  const url = URL.createObjectURL(new Blob([content], { type: "text/plain;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${base}.service`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/** Backup dialog: unit + drop-in are fixed; extra config files are user-selected
 *  (never auto-guessed). Suggested from the literal paths in ExecStart. */
function pvBackupArchive(unit, extraFiles = []) {
  const s = pvService(unit);
  if (!s) return "";
  const pm = "apt"; // preview target is a Debian host
  const lines = [
    `# ${unit} backup archive (preview) — unit + drop-in + extra config files`,
    `# extra_files=${extraFiles.length}`,
    `unit/${unit}`,
    `manifest.json`,
    ...extraFiles.map((p) => `extra${p}`),
    "",
    `[Unit]`,
    `Description=${s.description}`,
    `[Service]`,
    `ExecStart=${s.exec_start}`,
    `Restart=${s.restart}`,
    `[Install]`,
    `WantedBy=multi-user.target`,
  ];
  void pm;
  return lines.join("\n");
}

/** Preview-only download for a backup row: a readable text stand-in for the
 *  real .tar.gz archive (delivered by GET /v1/services/:unit/backup/:id). */
let pvBackupSeq = 0;
function pvAddBackup(unit, extraFiles) {
  const s = pvService(unit);
  pvBackupSeq++;
  const id = `${unit.replace(/\.service$/, "")}-preview-${Date.now().toString(36)}${pvBackupSeq}`;
  s.backups = [{ id, created_at: "刚刚", size_bytes: 1400 + extraFiles.length * 220, restorable: s.custom, files: 2, extra: extraFiles }, ...(s.backups || [])];
  return id;
}

function handleBackupDownload(unit, backupId) {
  const s = pvService(unit);
  const b = (s?.backups || []).find((x) => x.id === backupId) || {};
  const text = pvBackupArchive(unit, b.extra || []);
  const url = URL.createObjectURL(new Blob([text], { type: "application/gzip" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${backupId}.tar.gz`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
  toast(`${backupId}.tar.gz 已下载（样板间为文本示意）`, "ok");
}

async function handleBackup(unit, extra = {}) {
  const row = services.find((x) => x.unit === unit) || {};
  const detail = (detailData && detailData.unit === unit ? detailData : null) || {};
  const exec = String(detail.exec_start || row.exec_start || "");
  const suggested = Array.from(new Set((exec.match(/\/etc\/[A-Za-z0-9_.@\/+-]+/g) || []).filter((p) => !p.endsWith("/"))));
  const lines = suggested.map((p) => `<label class="svc-extra-row"><input type="checkbox" data-extra-suggest value="${esc(p)}"><span class="mono">${esc(p)}</span><span class="muted">从 ExecStart 发现，可选</span></label>`).join("");
  let added = [];
  const v = await openDialog({
    title: `备份单元 · ${unit}`,
    icon: "i-archive",
    message: "固定备份单元文件与 drop-in 覆盖目录；附加配置文件需手动勾选或添加。",
    bodyHtml: `<p>打包为 <code>.tar.gz</code> 存到 <code>/var/lib/rustas/backups/systemd/</code>，可能含环境变量或凭据，请妥善保管。</p>
      ${suggested.length ? `<div class="field"><label>发现的配置文件（可选）</label><div class="svc-extra-list">${lines}</div></div>` : ""}
      <div class="field"><label for="svc-extra-input">额外配置文件路径（仅 /etc、/usr/local/etc、/opt 下的普通文件）</label>
        <div class="policy-add"><input id="svc-extra-input" class="input mono" type="text" placeholder="/etc/nginx/nginx.conf" autocomplete="off" spellcheck="false"><button class="btn outline small" type="button" data-extra-add>添加</button></div>
        <div class="svc-extra-list" id="svc-extra-added"></div></div>`,
    actions: [
      { label: "取消", kind: "ghost", value: null },
      { label: "备份", kind: "primary", icon: "i-archive", onClick: ({ dialogEl }) => ({ picked: $$("[data-extra-suggest]:checked", dialogEl).map((el) => el.value) }) },
    ],
    onMount: (ctx) => {
      const root = ctx.dialogEl;
      const renderAdded = () => {
        const host = root.querySelector("#svc-extra-added");
        if (host) host.innerHTML = added.map((p) => `<span class="chip purple"><span class="mono">${esc(p)}</span><button type="button" class="chip-x" data-extra-rm="${esc(p)}" aria-label="移除 ${esc(p)}">${ico("i-close", "ico-sm")}</button></span>`).join("");
      };
      root.addEventListener("click", (ev) => {
        if (ev.target.closest("[data-extra-add]")) {
          const inp = root.querySelector("#svc-extra-input");
          const p = (inp?.value || "").trim();
          if (!p) return;
          if (!/^\/(etc|usr\/local\/etc|opt)\//.test(p) || p.includes("..")) {
            toast("仅支持 /etc、/usr/local/etc、/opt 下的普通文件路径", "err");
            return;
          }
          if (!added.includes(p)) added.push(p);
          if (inp) inp.value = "";
          renderAdded();
          return;
        }
        const rm = ev.target.closest("[data-extra-rm]");
        if (rm) {
          added = added.filter((x) => x !== rm.dataset.extraRm);
          renderAdded();
        }
      });
    },
  });
  if (!v || typeof v !== "object") return;
  // the dialog DOM is already torn down; the checked suggestions came back as v.picked
  const picked = Array.isArray(v.picked) ? v.picked : [];
  const extraFiles = Array.from(new Set([...picked, ...added]));
  let preAdded = "";
  if (PREVIEW_MODE) preAdded = pvAddBackup(unit, extraFiles);
  await runAction(unit, "backup", { ...extra, extraFiles, preAdded });
}

async function handleAction(unit, action, extra = {}) {
  if (!unit || actionBusy) return;
  if (action === "backup") {
    await handleBackup(unit, extra);
    return;
  }
  const spec = confirmSpec(unit, action, extra);
  if (spec) {
    const ok = await confirmDialog({
      title: spec.title,
      message: spec.message,
      detail: spec.detail || "",
      confirmText: spec.confirmText || "确定",
      cancelText: "取消",
      danger: !!spec.danger,
      icon: spec.icon,
    });
    if (!ok) return;
  }
  await runAction(unit, action, extra);
}

/* --------------------------------------------------------------------------
   Init
   -------------------------------------------------------------------------- */
export function initServices() {
  if (bound) return;
  bound = true;

  renderInspectorEmpty();
  renderList();

  $("#svc-refresh")?.addEventListener("click", () => loadServices({ silent: false }));
  $("#svc-inspector-btn")?.addEventListener("click", toggleInspector);
  $$("#svc-split [data-close-inspector]").forEach((btn) => btn.addEventListener("click", closeInspector));

  const filters = $("#svc-filters");
  filters?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-svc-filter]");
    if (!btn) return;
    filter = btn.dataset.svcFilter || "all";
    renderList();
  });

  $("#svc-search")?.addEventListener("input", (event) => {
    query = event.currentTarget.value || "";
    renderList();
  });

  $("#svc-auto")?.addEventListener("change", (event) => {
    autoRefresh = !!event.currentTarget.checked;
    if (autoRefresh) startPoll();
    else stopPoll();
  });

  const alertHost = $("#svc-alert");
  alertHost?.addEventListener("click", (event) => {
    if (event.target.closest('[data-svc-act="retry"]')) loadServices();
  });

  const list = $("#svc-list");
  list?.addEventListener("click", (event) => {
    const retry = event.target.closest('[data-svc-act="retry"]');
    if (retry) { loadServices(); return; }
    const detailBtn = event.target.closest('[data-svc-act="detail"]');
    if (detailBtn) {
      event.stopPropagation();
      selectService(detailBtn.dataset.svcUnitBtn);
      return;
    }
    // inline row actions (start/stop/restart/backup/delete): same confirm +
    // action pipeline as the detail pane, without changing the selection
    const actBtn = event.target.closest("[data-svc-act][data-svc-unit-btn]");
    if (actBtn) {
      event.stopPropagation();
      handleAction(actBtn.dataset.svcUnitBtn, actBtn.dataset.svcAct, {});
      return;
    }
    const row = event.target.closest(".svc-row[data-svc-unit]");
    if (row) selectService(row.dataset.svcUnit);
  });
  list?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    if (event.target.closest("button")) return;
    const row = event.target.closest(".svc-row[data-svc-unit]");
    if (!row || event.target !== row) return;
    event.preventDefault();
    selectService(row.dataset.svcUnit);
  });

  $("#svc-inspector-body")?.addEventListener("click", (event) => {
    const dl = event.target.closest("[data-svc-dl]");
    if (dl) {
      if (PREVIEW_MODE) {
        event.preventDefault();
        handleBackupDownload(dl.closest(".svc-backup-row")?.dataset.svcUnit || selectedUnit || "", dl.dataset.svcDl);
      }
      return; // real mode: let the <a download> hit /v1/services/:unit/backup/:id
    }
    const btn = event.target.closest("[data-svc-act][data-svc-unit-btn]");
    if (!btn) return;
    const act = btn.dataset.svcAct;
    const unit = btn.dataset.svcUnitBtn;
    if (act === "detail") return;
    handleAction(unit, act, { backupId: btn.dataset.svcBackup || "" });
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopPoll();
    else if (state.view === "software" && !$("#sw-panel-services")?.classList.contains("hidden") && autoRefresh) {
      startPoll();
      loadServices({ silent: true });
    }
  });
}
