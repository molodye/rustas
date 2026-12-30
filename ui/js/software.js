/* ==========================================================================
   Rustas · Software view
   "My apps" list, host search-to-pin, folded read-only system components,
   inspector and service actions.
   ========================================================================== */

import {
  $, $$, esc, ico, api, apiJSON, toast, fmtSize, portHint, confirmDialog,
  PREVIEW_MODE,
} from "./core.js";
import { refreshNotif } from "./notifications.js";
import { enterServices, stopServices } from "./services.js";

const SW_ACT_NAMES = {
  start: "启动",
  stop: "停止",
  restart: "重启",
  upgrade: "升级",
  "backup-config": "备份配置",
  uninstall: "卸载",
  pin: "加入我的应用",
  ignore: "标记系统组件",
  auto: "恢复自动分类",
};

const SW_ICONS = [
  ["qbittorrent", "i-download"],
  ["transmission", "i-download"],
  ["aria2", "i-download"],
  ["samba", "i-folder-shared"],
  ["smbd", "i-folder-shared"],
  ["nfs", "i-folder-shared"],
  ["syncthing", "i-refresh"],
  ["nginx", "i-network"],
  ["apache2", "i-network"],
  ["caddy", "i-network"],
  ["frpc", "i-network"],
  ["frps", "i-network"],
  ["udpxy", "i-network"],
  ["mosquitto", "i-network"],
  ["jellyfin", "i-file-video"],
  ["emby", "i-file-video"],
  ["minidlna", "i-file-video"],
  ["plex", "i-file-video"],
  ["ffmpeg", "i-file-video"],
  ["sshd", "i-terminal"],
];

function swIconFor(pkg) {
  const k = String(pkg || "").toLowerCase();
  for (const [needle, icon] of SW_ICONS) {
    if (k.includes(needle)) return icon;
  }
  return "i-apps";
}

let bound = false;
let loadSeq = 0;

/* preview.html 的本地演示数据（不触达后端）。 */
const PV_SOFTWARE = [
  { pkg: "nginx", name: "nginx", desc: "small, powerful, scalable web/proxy server", version: "1.22.1-9", size: "1.2 MB", installed_at: "2026-01-02", running: true, uptime: "2 天", ports: ["80/tcp", "443/tcp"], unit: "nginx.service", webui_port: null, kind: "app", pinned: false },
  { pkg: "samba", name: "samba", desc: "SMB/CIFS file, print, and login server for Unix", version: "4.17.12", size: "18.7 MB", installed_at: "2025-12-11", running: true, uptime: "3 天", ports: ["445/tcp", "139/tcp"], unit: "smbd.service", webui_port: null, kind: "app", pinned: false },
  { pkg: "qbittorrent-nox", name: "qBittorrent", desc: "bittorrent client (web UI)", version: "4.5.2", size: "4.0 MB", installed_at: "2026-02-01", running: false, uptime: "", ports: [], unit: "qbittorrent-nox.service", webui_port: 8080, kind: "app", pinned: true },
  { pkg: "jellyfin", name: "jellyfin", desc: "The Free Software Media System", version: "10.8.10", size: "20.0 MB", installed_at: "2026-01-15", running: true, uptime: "5 天", ports: ["8096/tcp"], unit: "jellyfin.service", webui_port: 8096, kind: "app", pinned: true },
  { pkg: "syncthing", name: "syncthing", desc: "decentralized file sync", version: "1.27.2", size: "8.6 MB", installed_at: "2026-01-20", running: true, uptime: "1 天", ports: ["8384/tcp", "22000/tcp"], unit: "syncthing.service", webui_port: 8384, kind: "app", pinned: true },
  { pkg: "openssh-server", name: "openssh-server", desc: "secure shell (SSH) server", version: "9.2p1", size: "1.5 MB", installed_at: "2025-11-20", running: true, uptime: "10 天", ports: ["22/tcp"], unit: "ssh.service", webui_port: null, kind: "system", pinned: false },
  { pkg: "cron", name: "cron", desc: "process scheduling daemon", version: "3.0-3", size: "160 KB", installed_at: "2025-11-20", running: true, uptime: "10 天", ports: [], unit: "cron.service", webui_port: null, kind: "system", pinned: false },
  { pkg: "smbclient", name: "smbclient", desc: "command-line SMB/CIFS client", version: "4.17.12", size: "2.1 MB", installed_at: "2025-12-11", running: false, uptime: "", ports: [], unit: "", webui_port: null, kind: "system", pinned: false },
];
const PV_SEARCH = [
  { pkg: "jellyfin", desc: "The Free Software Media System", version: "10.8.10", size_kb: 20480, is_app: true },
  { pkg: "transmission-daemon", desc: "fast, easy, free BitTorrent client", version: "3.00", size_kb: 1500, is_app: false },
  { pkg: "nginx", desc: "small, powerful, scalable web/proxy server", version: "1.22.1-9", size_kb: 1200, is_app: true },
  { pkg: "syncthing", desc: "decentralized file sync", version: "1.27.2", size_kb: 8600, is_app: true },
];
function pvSoftwarePkg(pkg) {
  return PV_SOFTWARE.find((x) => x.pkg === pkg) || null;
}
let allData = null;
let cache = new Map();
let counts = { app: 0, system: 0 };
let apps = [];
let selectedPkg = null;
let sysOpen = false;
let sysState = "idle"; // idle | loading | ready | error
let sysError = "";
let sysQuery = "";
let sysSearchTimer = null;
let searchTimer = null;
let searchSeq = 0;
let searchHits = [];
const busyPkgs = new Set();

function isNarrow() {
  return window.matchMedia("(max-width: 1120px)").matches;
}

function showInspectorPane() {
  const split = $("#software-split");
  if (!split) return;
  split.classList.add("inspector-open");
  if (isNarrow()) $("#inspector-scrim")?.classList.add("show");
}

function closeInspector() {
  $("#software-split")?.classList.remove("inspector-open");
  $("#inspector-scrim")?.classList.remove("show");
}

function toggleInspector() {
  const split = $("#software-split");
  if (!split) return;
  const open = !split.classList.contains("inspector-open");
  split.classList.toggle("inspector-open", open);
  const scrim = $("#inspector-scrim");
  if (scrim) scrim.classList.toggle("show", open && isNarrow());
}

function findItem(pkg) {
  if (!pkg) return null;
  if (cache.has(pkg)) return cache.get(pkg);
  if (allData && Array.isArray(allData.items)) {
    const hit = allData.items.find((s) => s.pkg === pkg);
    if (hit) return hit;
  }
  return null;
}

function stateText(s) {
  if (s.running) return s.uptime ? `运行中 · ${s.uptime}` : "运行中";
  return "未运行";
}

/* --------------------------------------------------------------------------
   Row templates
   -------------------------------------------------------------------------- */
function actBtn(pkg, act, label, kind = "ghost", extra = "", icon = "") {
  return `<button class="btn small ${kind}${extra ? " " + extra : ""}" type="button" data-sw-act="${esc(act)}" data-sw-pkg="${esc(pkg)}">${icon ? ico(icon, "ico-sm") : ""}${esc(label)}</button>`;
}

function swRow(s, readOnly = false) {
  const pkg = s.pkg || "";
  const selected = selectedPkg === pkg;
  const chips = [];
  if (Array.isArray(s.ports) && s.ports.length) {
    chips.push(`<span class="chip neutral">${ico("i-network")}${s.ports.length} 端口</span>`);
  }
  if (s.pinned) chips.push(`<span class="chip purple">手动分类</span>`);

  const actions = [];
  if (readOnly) {
    actions.push(actBtn(pkg, "pin", "加入我的应用", "tonal"));
  } else {
    if (s.running) {
      actions.push(actBtn(pkg, "stop", "停止", "tonal"));
    } else if (s.unit) {
      actions.push(actBtn(pkg, "start", "启动", "tonal"));
    }
    if (s.unit && s.running) actions.push(actBtn(pkg, "restart", "重启", "ghost"));
    actions.push(actBtn(pkg, "upgrade", "升级", "ghost"));
    actions.push(actBtn(pkg, "backup-config", "备份配置", "ghost"));
    actions.push(actBtn(pkg, "uninstall", "卸载", "danger"));
    if (s.webui_port) actions.push(actBtn(pkg, "open", "打开", "ghost"));
  }
  actions.push(actBtn(pkg, "detail", "详情", "outline"));

  return `<div class="sw-row${selected ? " selected" : ""}" role="button" tabindex="0" data-sw-pkg="${esc(pkg)}" aria-pressed="${selected ? "true" : "false"}">
    <span class="sw-ico${s.running ? " on" : " off"}">${ico(swIconFor(pkg))}</span>
    <span class="sw-main">
      <span class="sw-name-line"><span class="sw-name">${esc(s.name || pkg)}</span>${chips.join("")}</span>
      <span class="sw-desc">${esc(s.desc || "—")}</span>
    </span>
    <span class="sw-state${s.running ? " ok" : ""}"><span class="dot"></span>${esc(stateText(s))}</span>
    <span class="sw-actions">${actions.join("")}</span>
  </div>`;
}

function emptyAppsHtml() {
  return `<div class="sw-empty">
    <span class="empty-ico">${ico("i-apps")}</span>
    <strong>还没有添加应用</strong>
    <p>在上方搜索框输入软件名（如 nginx / samba / qBittorrent），搜索结果点击即可加入「我的应用」，解锁启动、升级、卸载等操作。</p>
  </div>`;
}

function errorAppsHtml(message) {
  return `<div class="sw-empty">
    <span class="empty-ico">${ico("i-warning")}</span>
    <strong>读取软件清单失败</strong>
    <p>${esc(message || "未知错误")}</p>
    <button class="btn outline small" type="button" data-sw-retry>${ico("i-refresh")}重试</button>
  </div>`;
}

/* --------------------------------------------------------------------------
   System components fold
   -------------------------------------------------------------------------- */
function sysCount() {
  if (allData && Array.isArray(allData.items)) {
    return allData.items.filter((s) => s.kind === "system").length;
  }
  return Number(counts?.system) || 0;
}

function renderSysFold() {
  const host = $("#sw-sys-box");
  if (!host) return;
  const n = sysCount();
  let body = "";
  if (sysOpen) {
    body = `<div class="sys-fold-body">
      <div class="sys-search-row">
        ${ico("i-search")}
        <input id="sw-sys-search" class="input" type="text" placeholder="搜索系统组件…" autocomplete="off" spellcheck="false" value="${esc(sysQuery)}" aria-label="搜索系统组件">
      </div>
      <div class="sys-list" id="sw-sys-list"></div>
    </div>`;
  }
  host.innerHTML = `<div class="sw-sys-fold${sysOpen ? " open" : ""}">
    <button class="sys-fold-head" type="button" data-sw-sys-toggle aria-expanded="${sysOpen ? "true" : "false"}">
      <span class="sys-fold-ico">${ico("i-server")}</span>
      <span class="sys-fold-text">
        <span class="sys-fold-title">系统组件（${n}）</span>
        <span class="sys-fold-sub">${sysOpen ? "默认只读，点击收起列表" : "默认隐藏且只读；展开后可查看并加入「我的应用」"}</span>
      </span>
      <span class="chip neutral">${sysOpen ? "收起" : "显示"}</span>
      <svg class="ico fold-chev" aria-hidden="true"><use href="#i-chevron-down"/></svg>
    </button>
    ${body}
  </div>`;
  if (sysOpen) renderSysList();
}

function sysFilteredItems() {
  const list = allData && Array.isArray(allData.items) ? allData.items.filter((s) => s.kind === "system") : [];
  const q = sysQuery.trim().toLowerCase();
  if (!q) return list;
  return list.filter((s) => String(s.pkg || "").toLowerCase().includes(q) || String(s.desc || "").toLowerCase().includes(q));
}

function renderSysList() {
  const host = $("#sw-sys-list");
  if (!host) return;
  if (sysState === "loading") {
    host.innerHTML = `<div class="sys-msg"><span class="spinner"></span> 正在读取系统组件…</div>`;
    return;
  }
  if (sysState === "error") {
    host.innerHTML = `<div class="sys-msg">读取失败：${esc(sysError || "未知错误")}
      <button class="btn outline small" type="button" data-sw-sys-retry>${ico("i-refresh")}重试</button></div>`;
    return;
  }
  if (sysState !== "ready") {
    host.innerHTML = `<div class="sys-msg">正在准备系统组件…</div>`;
    return;
  }
  const shown = sysFilteredItems();
  const q = sysQuery.trim();
  if (!shown.length) {
    host.innerHTML = `<div class="sys-msg">${q ? `没有匹配“${esc(q)}”的组件` : "没有系统组件记录"}</div>`;
    return;
  }
  host.innerHTML = shown.map((s) => swRow(s, true)).join("");
}

async function loadSystemData() {
  if (sysState === "loading") return;
  sysState = "loading";
  sysError = "";
  if (sysOpen) renderSysFold();
  try {
    const d = PREVIEW_MODE
      ? { items: PV_SOFTWARE.map((x) => ({ ...x })), counts: { app: PV_SOFTWARE.filter((x) => x.kind === "app").length, system: PV_SOFTWARE.filter((x) => x.kind === "system").length }, source: "dpkg" }
      : await api("/v1/software?scope=all");
    allData = d && Array.isArray(d.items) ? d : { items: [], counts: {}, source: "" };
    if (allData.counts) counts = allData.counts;
    sysState = "ready";
  } catch (e) {
    allData = null;
    sysState = "error";
    sysError = e?.message || "未知错误";
  }
  if (sysOpen) renderSysFold();
}

function toggleSys() {
  sysOpen = !sysOpen;
  if (!sysOpen) {
    renderSysFold();
    return;
  }
  if (sysState === "error") {
    sysState = "idle";
    sysError = "";
  }
  renderSysFold();
  if (!allData && sysState !== "loading") {
    loadSystemData();
  } else {
    renderSysList();
  }
}

/* --------------------------------------------------------------------------
   Main list load
   -------------------------------------------------------------------------- */
function renderList() {
  const listHost = $("#sw-apps");
  const note = $("#sw-note");
  const count = $("#sw-apps-count");
  if (count) count.textContent = String(apps.length);
  if (note) {
    note.textContent = apps.length
      ? `我的应用 ${apps.length} 个 · 系统组件 ${Number(counts?.system) || 0} 个默认隐藏（展开下方查看）`
      : "还没有添加应用——用上方搜索框找到你装的软件，点击即可加入";
  }
  if (listHost) {
    listHost.innerHTML = apps.length ? apps.map((s) => swRow(s, false)).join("") : emptyAppsHtml();
  }
  renderSysFold();
  renderInspector();
}

async function loadSoftware({ spin = false } = {}) {
  const my = ++loadSeq;
  const refreshBtn = $("#sw-refresh");
  if (spin && refreshBtn) {
    refreshBtn.disabled = true;
    refreshBtn.classList.add("loading");
  }
  allData = null;
  sysOpen = false;
  sysState = "idle";
  sysError = "";
  sysQuery = "";
  const host = $("#sw-apps");
  const note = $("#sw-note");
  if (note) note.textContent = "正在读取宿主机软件清单…";
  if (host && !cache.size) {
    host.innerHTML = `<div class="sw-empty"><span class="spinner"></span><span>正在读取宿主机软件清单…</span></div>`;
  }
  try {
    const d = PREVIEW_MODE
      ? { items: PV_SOFTWARE.filter((x) => x.kind === "app").map((x) => ({ ...x })), counts: { app: PV_SOFTWARE.filter((x) => x.kind === "app").length, system: PV_SOFTWARE.filter((x) => x.kind === "system").length }, source: "dpkg" }
      : await api("/v1/software");
    if (my !== loadSeq) return;
    const items = d && Array.isArray(d.items) ? d.items : [];
    counts = d?.counts || { app: 0, system: 0 };
    apps = items.filter((s) => s.kind === "app");
    cache = new Map(items.map((s) => [s.pkg, s]));
    if (selectedPkg && !cache.has(selectedPkg)) selectedPkg = null;
    renderList();
    if (spin && refreshBtn) refreshBtn.classList.remove("loading");
  } catch (e) {
    if (my !== loadSeq) return;
    apps = [];
    cache = new Map();
    counts = { app: 0, system: 0 };
    sysState = "idle";
    const countEl = $("#sw-apps-count");
    if (countEl) countEl.textContent = "–";
    if (note) note.textContent = "无法读取软件清单";
    if (host) host.innerHTML = errorAppsHtml(e?.message || "未知错误");
    renderSysFold();
    renderInspector();
  } finally {
    if (my === loadSeq && refreshBtn) {
      refreshBtn.disabled = false;
      refreshBtn.classList.remove("loading");
    }
  }
}

/* --------------------------------------------------------------------------
   Inspector
   -------------------------------------------------------------------------- */
function emptyInspectorHtml() {
  return `<div class="insp-empty">
    <span class="empty-ico">${ico("i-apps")}</span>
    <strong>选择软件查看详情</strong>
    <p>点击左侧任意应用或系统组件，查看版本、服务状态、监听端口与可用操作。</p>
  </div>`;
}

function portsHtml(s) {
  const ports = Array.isArray(s.ports) ? s.ports : [];
  if (!ports.length) {
    return `<span class="muted">无（${s.running ? "进程未监听端口" : "未运行"}）</span>`;
  }
  return `<div class="ports-wrap">${ports.map((p) => `<span class="sw-port" title="${esc(portHint(p))}">${ico("i-network")}${esc(p)}<i class="sw-ph">${esc(portHint(p))}</i></span>`).join("")}</div>`;
}

function inspectorActionsHtml(s) {
  const pkg = s.pkg;
  const acts = [];
  if (s.kind === "system") {
    acts.push(actBtn(pkg, "pin", "加入我的应用", "tonal", "span-2"));
  } else {
    if (s.running) acts.push(actBtn(pkg, "stop", "停止", "tonal"));
    else if (s.unit) acts.push(actBtn(pkg, "start", "启动", "tonal"));
    if (s.unit && s.running) acts.push(actBtn(pkg, "restart", "重启", "outline"));
    acts.push(actBtn(pkg, "upgrade", "升级", "outline"));
    acts.push(actBtn(pkg, "backup-config", "备份配置", "outline"));
    if (s.webui_port) acts.push(actBtn(pkg, "open", "打开 WebUI", "tonal", "", "i-external"));
    acts.push(actBtn(pkg, "uninstall", "卸载", "danger", "span-2", "i-trash"));
    acts.push(actBtn(pkg, "ignore", "不是我装的", "ghost", "span-2"));
    if (s.pinned) acts.push(actBtn(pkg, "auto", "恢复自动分类", "ghost", "span-2"));
  }
  return acts.length ? `<div class="insp-section"><div class="insp-section-title">操作</div><div class="insp-actions grid2">${acts.join("")}</div></div>` : "";
}

function inspectorNote(s) {
  if (s.kind === "system") {
    return "系统组件默认只读；如确属你安装的应用，点「加入我的应用」解锁操作按钮。";
  }
  if (s.unit) {
    return "启停通过宿主 systemd 执行；升级在宿主 chroot 中 apt 完成；备份配置仅打包配置文件（≤512KB/个）；卸载保留数据目录与用户数据。";
  }
  return "该软件无服务单元（可能手动运行），支持升级、备份配置与卸载。";
}

function renderInspector() {
  const host = $("#sw-inspector-body");
  if (!host) return;
  const s = findItem(selectedPkg);
  if (!s) {
    host.innerHTML = emptyInspectorHtml();
    return;
  }
  const kindLabel = s.kind === "system" ? "系统组件" : "应用";
  const rows = [
    ["名称", esc(s.name || "-")],
    ["描述", s.desc ? esc(s.desc) : `<span class="muted">-</span>`],
    ["版本", s.version ? esc(s.version) : `<span class="muted">-</span>`],
    ["安装大小", s.size ? esc(s.size) : `<span class="muted">-</span>`],
    ["最近更新", s.installed_at ? esc(s.installed_at) : `<span class="muted">-</span>`],
    ["分类", `${kindLabel}${s.pinned ? ' <span class="muted">（手动指定）</span>' : ""}`],
    ["服务单元", s.unit ? esc(s.unit) : `<span class="muted">无（非系统服务）</span>`],
    ["监听端口", portsHtml(s)],
    ["状态", s.running ? `<span class="chip ok"><span class="dot"></span>正在运行</span>` : `<span class="chip neutral"><span class="dot"></span>未运行</span>`],
    ["运行时长", s.running ? esc(s.uptime || "-") : `<span class="muted">-</span>`],
  ];
  const tags = [];
  tags.push(`<span class="chip ${s.kind === "system" ? "neutral" : "brand"}">${esc(kindLabel)}</span>`);
  tags.push(`<span class="chip ${s.running ? "ok" : "neutral"}"><span class="dot"></span>${s.running ? "运行中" : "未运行"}</span>`);
  if (s.pinned) tags.push(`<span class="chip purple">手动指定</span>`);
  if (s.webui_port) tags.push(`<span class="chip webui">${ico("i-globe")}WebUI :${esc(s.webui_port)}</span>`);

  host.innerHTML = `
    <div class="insp-hero">
      <span class="insp-icon" data-zone="${s.running ? "data" : "protected"}" data-type="app">${ico(swIconFor(s.pkg))}</span>
      <div class="insp-hero-main">
        <div class="insp-name">${esc(s.name || s.pkg || "-")}</div>
        <div class="insp-path" title="${esc(s.pkg || "")}">${esc(s.pkg || "")}</div>
        <div class="insp-tags">${tags.join("")}</div>
      </div>
    </div>
    <div class="insp-section">
      <div class="insp-section-title">软件信息</div>
      <div class="detail-grid">${rows.map(([k, v]) => `<div class="k">${esc(k)}</div><div class="v">${v}</div>`).join("")}</div>
    </div>
    ${inspectorActionsHtml(s)}
    <div class="insp-note">${ico(s.kind === "system" ? "i-lock" : "i-info")} ${esc(inspectorNote(s))}</div>
  `;
}

function syncSelectedRows() {
  $$("#sw-apps .sw-row, #sw-sys-box .sw-row").forEach((row) => {
    const on = !!selectedPkg && row.dataset.swPkg === selectedPkg;
    row.classList.toggle("selected", on);
    row.setAttribute("aria-pressed", String(on));
  });
}

function selectSoftware(pkg, { openPane = true } = {}) {
  const s = findItem(pkg);
  if (!s) return;
  selectedPkg = pkg;
  syncSelectedRows();
  renderInspector();
  if (openPane) showInspectorPane();
}

/* --------------------------------------------------------------------------
   Service actions
   -------------------------------------------------------------------------- */
function markBusy(pkg, action, busy) {
  $$("#view-software [data-sw-act][data-sw-pkg]").forEach((btn) => {
    if (btn.dataset.swPkg !== pkg || btn.dataset.swAct !== action) return;
    btn.classList.toggle("loading", busy);
    btn.disabled = busy;
  });
}

function confirmSpecFor(pkg, action) {
  if (action === "stop") {
    return {
      title: "停止服务",
      message: `确定停止 ${pkg} 服务？停止后该软件暂停工作，可再点「启动」恢复。`,
      confirmText: "停止服务",
      icon: "i-stop",
    };
  }
  if (action === "upgrade") {
    return {
      title: "升级软件",
      message: `确定升级 ${pkg} ？将在宿主机执行 chroot apt-get install --only-upgrade ${pkg}。`,
      detail: "升级期间服务可能短暂中断，请耐心等待。",
      confirmText: "开始升级",
      icon: "i-upgrade",
    };
  }
  if (action === "backup-config") {
    return {
      title: "备份配置",
      message: `确定备份 ${pkg} 的配置文件？`,
      detail: "仅打包配置（/etc 下与 .conf/.service 等，单文件 ≤512KB），不备份数据，存储不会膨胀。",
      confirmText: "开始备份",
      icon: "i-archive",
    };
  }
  if (action === "uninstall") {
    return {
      title: "卸载软件",
      message: `确定卸载 ${pkg} ？`,
      detail: `将在宿主机执行 apt-get purge：删除程序本体与服务单元；数据目录（/var/lib/${pkg}）与非包内用户数据不会删除，配置文件会先自动备份到 rustas 数据卷。`,
      confirmText: "卸载软件",
      danger: true,
      icon: "i-trash",
    };
  }
  if (action === "pin") {
    return {
      title: "加入我的应用",
      message: `确定把 ${pkg} 加入「我的应用」？`,
      detail: "它将出现在软件面板并可执行启停、升级、卸载等操作。",
      confirmText: "加入我的应用",
      icon: "i-plus",
    };
  }
  if (action === "ignore") {
    return {
      title: "不是我装的",
      message: `确定把 ${pkg} 移出「我的应用」？`,
      detail: "它将归入系统组件（只读），随时可在系统组件区再「加入我的应用」。",
      confirmText: "移出我的应用",
      icon: "i-folder",
    };
  }
  return null;
}

async function doSwAct(pkg, action) {
  if (!pkg || busyPkgs.has(pkg)) return;
  busyPkgs.add(pkg);
  markBusy(pkg, action, true);
  const actName = SW_ACT_NAMES[action] || action;
  try {
    let msg;
    if (PREVIEW_MODE) {
      const item = pvSoftwarePkg(pkg);
      const texts = {
        pin: `${pkg} 已加入我的应用`, ignore: `${pkg} 已标记为系统组件`, auto: `${pkg} 已恢复自动分类`,
        "backup-config": "/var/lib/rustas/backups/config-preview.tar.gz", uninstall: "ok",
      };
      if (item) {
        if (action === "pin") { item.kind = "app"; item.pinned = true; }
        else if (action === "ignore") { item.kind = "system"; item.pinned = true; }
        else if (action === "auto") { item.pinned = false; }
        else if (action === "stop") { item.running = false; item.uptime = ""; }
        else if (action === "start" || action === "restart") { item.running = true; item.uptime = "刚刚"; }
        else if (action === "uninstall") {
          const i = PV_SOFTWARE.indexOf(item);
          if (i >= 0) PV_SOFTWARE.splice(i, 1);
        }
      }
      msg = texts[action] || "ok";
      if (action === "backup-config" || action === "uninstall" || action === "restart" || action === "start" || action === "stop") {
        await new Promise((r) => window.setTimeout(r, 320));
      }
    } else {
      msg = await api(`/v1/software/${encodeURIComponent(pkg)}/${encodeURIComponent(action)}`, { method: "POST" });
    }
    const text = typeof msg === "string" ? msg : "";
    if (action === "pin" || action === "ignore" || action === "auto") {
      toast(`${pkg}：${text || "完成"}`, "ok");
      allData = null;
      sysState = "idle";
      selectedPkg = null;
      loadSoftware();
    } else if (action === "backup-config") {
      toast(`备份完成：${text || "ok"}${PREVIEW_MODE ? "（样板间演示）" : "（详见通知中心）"}`, "ok");
      if (!PREVIEW_MODE) refreshNotif();
      loadSoftware();
    } else if (action === "uninstall") {
      toast(`${pkg} 已卸载${PREVIEW_MODE ? "（样板间演示）" : "，详见通知"}`, "ok");
      if (!PREVIEW_MODE) refreshNotif();
      loadSoftware();
    } else {
      toast(`${pkg} ${actName}完成${text ? "：" + text : ""}`, "ok");
      loadSoftware();
    }
  } catch (e) {
    toast(`${pkg} ${actName}失败：${e?.message || "未知错误"}`, "err");
    if (String(e?.message || "").includes("系统")) loadSoftware();
  } finally {
    busyPkgs.delete(pkg);
    markBusy(pkg, action, false);
  }
}

async function swAct(pkg, action) {
  if (!pkg || busyPkgs.has(pkg)) return;
  const spec = confirmSpecFor(pkg, action);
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
  await doSwAct(pkg, action);
}

function swOpenUi(s) {
  if (!s || !s.webui_port) return;
  window.open(`http://${location.hostname}:${s.webui_port}`, "_blank");
}

/* --------------------------------------------------------------------------
   Catalog (local package index) + package-manager jobs
   -------------------------------------------------------------------------- */
let catalog = null;
let catalogSeq = 0;
let jobTimer = null;
let activeJob = null;

/* preview 用的本地索引演示数据（可安装的包） */
const PV_CATALOG = [
  { name: "jq", version: "1.7.1", description: "Lightweight and flexible command-line JSON processor", installed: false, repo: "main" },
  { name: "htop", version: "3.3.0", description: "Interactive process viewer", installed: false, repo: "main" },
  { name: "ripgrep", version: "14.1.0", description: "Line-oriented search tool that recursively searches directories", installed: false, repo: "universe" },
  { name: "neovim", version: "0.10.0", description: "Vim-fork focused on extensibility and usability", installed: false, repo: "universe" },
  { name: "nginx", version: "1.22.1-9", description: "A high performance web server and a reverse proxy server", installed: true, repo: "main" },
  { name: "curl", version: "8.5.0", description: "Command line tool for transferring data with URL syntax", installed: true, repo: "main" },
  { name: "btop", version: "1.3.2", description: "Resource monitor that shows usage and stats for processor, memory, disks, network and processes", installed: false, repo: "universe" },
];

function pvCatalogStatus(extra = {}) {
  const total = PV_CATALOG.length;
  return {
    pm: "apt", supported: true, reason: "", hint: "", pretty_name: "Debian GNU/Linux 12 (bookworm)",
    os_id: "debian", os_like: [], total,
    installed_total: PV_CATALOG.filter((e) => e.installed).length,
    built_at: Math.floor(Date.now() / 1000), source_mtime: Math.floor(Date.now() / 1000) - 86400 * 3,
    index_empty: false, stale: false, stale_days: 3, active_job: null, ...extra,
  };
}

function fmtAge(secs) {
  const s = Math.max(0, Number(secs) || 0);
  if (s < 60) return "刚刚";
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小时前`;
  return `${Math.floor(s / 86400)} 天前`;
}

async function loadCatalog() {
  const my = ++catalogSeq;
  try {
    const d = PREVIEW_MODE ? pvCatalogStatus() : await api("/v1/software/catalog");
    if (my !== catalogSeq) return;
    catalog = d || null;
    renderCatalog();
  } catch (e) {
    if (my !== catalogSeq) return;
    catalog = null;
    renderCatalog(e?.message || "");
  }
}

function renderCatalog(errMsg = "") {
  const chip = $("#sw-pm-chip");
  const text = $("#sw-catalog-text");
  const refresh = $("#sw-index-refresh");
  const job = $("#sw-job");
  if (!chip || !text) return;
  if (!catalog) {
    chip.className = "chip neutral";
    chip.textContent = errMsg ? "索引不可用" : "检测包管理器…";
    chip.innerHTML = `${errMsg ? ico("i-warning") : ""}${esc(errMsg ? "索引不可用" : "检测包管理器…")}`;
    text.innerHTML = errMsg ? `<span class="sw-catalog-warn">${esc(errMsg)}</span>` : "";
    if (refresh) refresh.disabled = !!activeJob;
    return;
  }
  const pmNames = { apt: "apt", dnf: "dnf", pacman: "pacman", unsupported: "不受支持" };
  const pm = pmNames[catalog.pm] || catalog.pm || "未知";
  if (!catalog.supported) {
    chip.className = "chip warn";
    chip.innerHTML = `${ico("i-warning")}${esc(pm)}`;
    const hint = catalog.hint ? ` · ${esc(catalog.hint)}` : "";
    text.innerHTML = `<span class="sw-catalog-warn">${esc(catalog.reason || "当前系统不支持包管理")}${hint}</span>`;
  } else {
    chip.className = "chip ok";
    chip.innerHTML = `${ico("i-check")}${esc(pm)} · ${esc(catalog.pretty_name || catalog.os_id || "")}`;
    const parts = [];
    parts.push(`<span class="sw-cat-num"><b>${catalog.total}</b> 个索引包</span>`);
    parts.push(`<span class="sw-cat-num"><b>${catalog.installed_total}</b> 已安装</span>`);
    if (catalog.index_empty) {
      parts.push(`<span class="sw-catalog-warn">${ico("i-warning", "ico-sm")}本地索引为空，点击「刷新软件源」拉取软件源缓存</span>`);
    } else if (catalog.source_mtime) {
      parts.push(`<span class="sw-cat-time" title="本地索引文件更新时间">索引 ${esc(fmtAge(Math.floor(Date.now() / 1000) - Number(catalog.source_mtime || 0)))}${catalog.stale ? " · 建议刷新" : ""}</span>`);
    }
    text.innerHTML = parts.join('<span class="sw-cat-sep">·</span>');
  }
  if (catalog.stale && catalog.supported && !catalog.index_empty) {
    text.insertAdjacentHTML("beforeend", ` ${ico("i-warning", "ico-sm")}<span class="sw-catalog-warn">索引已 ${Number(catalog.stale_days) || 7}+ 天未更新，建议刷新软件源</span>`);
  }
  if (refresh) {
    const refreshing = !!activeJob && !activeJob.done && activeJob.kind === "refresh";
    refresh.disabled = !!activeJob || !catalog.supported;
    refresh.classList.toggle("loading", refreshing);
    const label = $("#sw-index-refresh-label");
    if (label) label.textContent = refreshing ? "正在刷新…" : "刷新软件源";
    refresh.title = catalog.supported ? "刷新软件源缓存（联网）并重建本地索引" : (catalog.reason || "当前系统不支持");
  }
  if (job) job.classList.toggle("hidden", !activeJob);
}

function fmtJobLog(log) {
  const lines = String(log || "").split("\n");
  return lines.slice(-8).join("\n");
}

function renderJob() {
  const box = $("#sw-job");
  if (!box) return;
  if (!activeJob) {
    box.classList.add("hidden");
    box.innerHTML = "";
    return;
  }
  const j = activeJob;
  const running = !j.done;
  const kindLabel = j.kind === "install" ? `安装 ${j.pkg}` : j.kind === "remove" ? `卸载 ${j.pkg}` : "刷新软件源";
  const cls = running ? "running" : j.ok ? "ok" : "err";
  box.className = `sw-job ${cls}`;
  box.innerHTML = `
    <span class="sw-job-ico">${running ? '<span class="spinner sm"></span>' : ico(j.ok ? "i-check-circle" : "i-error")}</span>
    <span class="sw-job-main">
      <span class="sw-job-title">${esc(kindLabel)}${running ? " · 进行中…" : j.ok ? " · 完成" : " · 失败"}</span>
      <span class="sw-job-msg">${esc(j.message || (running ? "正在执行，请稍候…" : ""))}</span>
      ${j.log ? `<pre class="sw-job-log">${esc(fmtJobLog(j.log))}</pre>` : ""}
    </span>
    ${running ? "" : `<button class="icon-btn small" type="button" data-sw-act="dismiss-job" aria-label="关闭任务提示">${ico("i-close", "ico-sm")}</button>`}
  `;
}

function stopJobPoll() {
  if (jobTimer) {
    window.clearTimeout(jobTimer);
    jobTimer = null;
  }
}

async function pollJob() {
  const j = activeJob;
  if (!j || j.done) return;
  try {
    const next = PREVIEW_MODE
      ? (() => {
          j._tick = (j._tick || 0) + 1;
          if (j._tick >= 3) {
            return { ...j, done: true, ok: true, state: "done", message: j.kind === "install" ? `${j.pkg} 安装完成` : j.kind === "remove" ? `${j.pkg} 已卸载` : "完成，索引已重建", log: (j.log || "") + "\n(demo) done" };
          }
          return { ...j, log: (j.log || "") + "\n(demo) working…" };
        })()
      : await api(`/v1/software/jobs/${encodeURIComponent(j.id)}`);
    if (!activeJob || activeJob.id !== j.id) return;
    activeJob = next;
    renderJob();
    if (next.done) {
      stopJobPoll();
      if (next.ok) {
        toast(next.message || "完成", "ok");
        await afterPackageChange(next);
      } else {
        toast(next.message || "操作失败", "err");
      }
      return;
    }
  } catch (e) {
    if (!activeJob || activeJob.id !== j.id) return;
    activeJob = { ...j, done: true, ok: false, state: "failed", message: e?.message || "查询任务失败" };
    renderJob();
    return;
  }
  jobTimer = window.setTimeout(pollJob, 800);
}

function startJobTracking(jobId) {
  stopJobPoll();
  activeJob = { id: jobId, kind: activeJob?.kind || "", pkg: activeJob?.pkg || "", done: false, ok: false, message: "正在执行…", log: "" };
  renderJob();
  pollJob();
}

async function afterPackageChange(job) {
  if (PREVIEW_MODE) {
    if (job.kind === "install") {
      const e = PV_CATALOG.find((x) => x.name === job.pkg);
      if (e) e.installed = true;
      if (!pvSoftwarePkg(job.pkg) && e) {
        // newly installed package joins 我的应用 as a user app (demo parity with apt)
        PV_SOFTWARE.push({
          pkg: e.name, name: e.name, desc: e.description, version: e.version, size: "—",
          installed_at: "刚刚", running: false, uptime: "", ports: [],
          unit: `${e.name}.service`, webui_port: null, kind: "app", pinned: true,
        });
      }
    } else if (job.kind === "remove") {
      const e = PV_CATALOG.find((x) => x.name === job.pkg);
      if (e) e.installed = false;
      // only rows created by a preview install carry installed_at "刚刚"
      const i = PV_SOFTWARE.findIndex((x) => x.pkg === job.pkg && x.installed_at === "刚刚");
      if (i >= 0) PV_SOFTWARE.splice(i, 1);
    }
    catalog = null;
    renderCatalog();
    await loadCatalog();
  } else {
    await loadCatalog();
  }
  allData = null;
  sysState = "idle";
  try { await loadSoftware(); } catch (e) {}
  const q = ($("#sw-search")?.value || "").trim();
  if (q) {
    if (searchTimer) clearTimeout(searchTimer);
    runSearch(q);
  }
}

async function startIndexRefresh() {
  if (activeJob && !activeJob.done) {
    toast("已有包管理任务在运行，请等待它结束", "warn");
    return;
  }
  if (!catalog?.supported) {
    toast(catalog?.reason || "当前系统不支持包管理", "err");
    return;
  }
  const ok = await confirmDialog({
    title: "刷新软件源",
    message: "将执行包管理器刷新源命令（需要联网），完成后重建本地索引。",
    detail: catalog.pm === "apt" ? "apt-get update" : catalog.pm === "dnf" ? "dnf makecache" : "pacman -Sy",
    confirmText: "刷新",
    icon: "i-refresh",
  });
  if (!ok) return;
  if (PREVIEW_MODE) {
    activeJob = { id: "pv-refresh", kind: "refresh", pkg: "", done: false, ok: false, message: "正在刷新软件源并重建索引…", log: "(demo) reading package lists…", _tick: 0 };
    renderJob();
    stopJobPoll();
    // simulate completion
    pollJob();
    return;
  }
  try {
    const res = await apiJSON("/v1/software/catalog/refresh", "POST", {});
    const jobId = typeof res === "string" ? res : (res?.job_id || "");
    if (!jobId) throw new Error("服务未返回任务 ID");
    activeJob = { id: jobId, kind: "refresh", pkg: "", done: false, ok: false, message: "正在刷新软件源并重建索引…", log: "" };
    renderJob();
    pollJob();
  } catch (e) {
    toast("刷新失败：" + (e?.message || "未知错误"), "err");
  }
}

async function startInstall(pkg) {
  if (!pkg || activeJob && !activeJob.done) {
    if (activeJob && !activeJob.done) toast("已有包管理任务在运行，请等待它结束", "warn");
    return;
  }
  if (!catalog?.supported) {
    toast(catalog?.reason || "当前系统不支持包管理", "err");
    return;
  }
  const hit = searchHits.find((h) => h.pkg === pkg);
  if (!hit || hit.installed) return;
  const ok = await confirmDialog({
    title: "安装软件包",
    message: `确定安装 ${pkg}${hit.version ? " " + hit.version : ""} ？`,
    detail: `将在宿主机通过 ${catalog.pm} 安装（来源仓库：${hit.repo || "本地索引"}）。安装过程会输出日志，完成后自动刷新索引与已安装列表。`,
    confirmText: "安装",
    icon: "i-download",
  });
  if (!ok) return;
  if (PREVIEW_MODE) {
    activeJob = { id: "pv-install-" + pkg, kind: "install", pkg, done: false, ok: false, message: `正在安装 ${pkg}…`, log: `(demo) apt-get install -y ${pkg}`, _tick: 0 };
    renderJob();
    renderSearchHits(searchHits);
    pollJob();
    return;
  }
  try {
    const res = await apiJSON(`/v1/software/${encodeURIComponent(pkg)}/install`, "POST", {});
    const jobId = typeof res === "string" ? res : (res?.job_id || "");
    if (!jobId) throw new Error("服务未返回任务 ID");
    activeJob = { id: jobId, kind: "install", pkg, done: false, ok: false, message: `正在安装 ${pkg}…`, log: "" };
    renderJob();
    renderSearchHits(searchHits);
    pollJob();
  } catch (e) {
    toast(`安装 ${pkg} 失败：${e?.message || "未知错误"}`, "err");
  }
}

async function startRemove(pkg) {
  if (!pkg || activeJob && !activeJob.done) {
    if (activeJob && !activeJob.done) toast("已有包管理任务在运行，请等待它结束", "warn");
    return;
  }
  if (!catalog?.supported) {
    toast(catalog?.reason || "当前系统不支持包管理", "err");
    return;
  }
  const hit = searchHits.find((h) => h.pkg === pkg);
  if (!hit || !hit.installed) return;
  const ok = await confirmDialog({
    title: "卸载软件包",
    message: `确定卸载 ${pkg} ？`,
    detail: `将在宿主机执行 ${catalog.pm === "apt" ? "apt-get remove（保留配置文件）" : catalog.pm === "dnf" ? "dnf remove" : "pacman -R"}。只会卸载搜索中选中的这个包名，不接受任意命令。`,
    confirmText: "卸载",
    danger: true,
    icon: "i-trash",
  });
  if (!ok) return;
  if (PREVIEW_MODE) {
    activeJob = { id: "pv-remove-" + pkg, kind: "remove", pkg, done: false, ok: false, message: `正在卸载 ${pkg}…`, log: `(demo) ${catalog.pm} remove ${pkg}`, _tick: 0 };
    renderJob();
    renderSearchHits(searchHits);
    pollJob();
    return;
  }
  try {
    const res = await apiJSON(`/v1/software/${encodeURIComponent(pkg)}/remove`, "POST", {});
    const jobId = typeof res === "string" ? res : (res?.job_id || "");
    if (!jobId) throw new Error("服务未返回任务 ID");
    activeJob = { id: jobId, kind: "remove", pkg, done: false, ok: false, message: `正在卸载 ${pkg}…`, log: "" };
    renderJob();
    renderSearchHits(searchHits);
    pollJob();
  } catch (e) {
    toast(`卸载 ${pkg} 失败：${e?.message || "未知错误"}`, "err");
  }
}

/* --------------------------------------------------------------------------
   Search-to-pin + index install/remove
   -------------------------------------------------------------------------- */
function setSearchHitsOpen(open) {
  const box = $("#sw-search-hits");
  const input = $("#sw-search");
  if (box) box.classList.toggle("hidden", !open);
  if (input) input.setAttribute("aria-expanded", String(open));
}

function hitRowHtml(h) {
  const meta = [h.version, h.size_kb ? fmtSize(h.size_kb * 1024) : ""].filter(Boolean).map(esc).join(" · ");
  const busy = (activeJob && !activeJob.done && activeJob.pkg === h.pkg) || busyPkgs.has(h.pkg);
  let badge;
  if (h.installed && h.is_app) badge = `<span class="chip ok">${ico("i-check")}已在应用列表</span>`;
  else if (h.installed) badge = `<span class="chip neutral">${ico("i-check")}已安装</span>`;
  else badge = `<span class="chip brand">${ico("i-download")}未安装</span>`;
  let act = "";
  if (busy) act = `<span class="spinner sm" aria-label="处理中"></span>`;
  else if (h.installed) act = `<button class="btn small ghost" type="button" data-hit-remove="${esc(h.pkg)}">${ico("i-trash", "ico-sm")}卸载</button>`;
  else act = `<button class="btn small tonal" type="button" data-hit-install="${esc(h.pkg)}">${ico("i-download", "ico-sm")}安装</button>`;
  return `<div class="search-hit${h.installed ? " installed" : ""}" role="option" tabindex="0" data-hit-pkg="${esc(h.pkg)}" data-hit-installed="${h.installed ? "1" : "0"}">
    <span class="hit-ico">${ico(swIconFor(h.pkg))}</span>
    <span class="hit-main">
      <span class="hit-name">${esc(h.pkg)}</span>
      <span class="hit-desc">${esc(h.desc || "—")}</span>
    </span>
    <span class="hit-meta">
      ${badge}
      <span>${meta}</span>
      ${h.repo ? `<span class="hit-repo" title="来源仓库">${ico("i-server", "ico-sm")}${esc(h.repo)}</span>` : ""}
    </span>
    <span class="hit-action">${act}</span>
  </div>`;
}

function renderSearchHits(hits) {
  const box = $("#sw-search-hits");
  if (!box) return;
  if (!hits.length) {
    box.innerHTML = `<div class="search-empty">本地索引中没有匹配的软件包<br><span class="search-empty-sub">搜索仅匹配已安装软件与本地索引，不访问网络；可点击「刷新软件源」更新索引。</span></div>`;
  } else {
    const installed = hits.filter((h) => h.installed);
    const installable = hits.filter((h) => !h.installed);
    let html = "";
    if (installed.length) {
      html += `<div class="search-group-title">${ico("i-check-circle", "ico-sm")}已安装 <span>${installed.length}</span></div>`;
      html += installed.map(hitRowHtml).join("");
    }
    if (installable.length) {
      html += `<div class="search-group-title">${ico("i-download", "ico-sm")}本地索引可安装 <span>${installable.length}</span></div>`;
      html += installable.map(hitRowHtml).join("");
    }
    box.innerHTML = html;
  }
  setSearchHitsOpen(true);
}

function clearSearch({ focus = false } = {}) {
  if (searchTimer) {
    clearTimeout(searchTimer);
    searchTimer = null;
  }
  searchSeq++;
  searchHits = [];
  const input = $("#sw-search");
  const clearBtn = $("#sw-search-clear");
  if (input) input.value = "";
  if (clearBtn) clearBtn.classList.add("hidden");
  setSearchHitsOpen(false);
  if (focus) input?.focus();
}

async function runSearch(q) {
  const my = ++searchSeq;
  try {
    let hits;
    if (PREVIEW_MODE) {
      const needle = q.trim().toLowerCase();
      const installedHits = PV_SEARCH.filter((h) => h.pkg.toLowerCase().includes(needle) || String(h.desc || "").toLowerCase().includes(needle));
      const seen = new Set(installedHits.map((h) => h.pkg));
      const indexHits = PV_CATALOG.filter((c) => !seen.has(c.name) && (c.name.toLowerCase().includes(needle) || String(c.description || "").toLowerCase().includes(needle)))
        .map((c) => ({ pkg: c.name, desc: c.description, version: c.version, size_kb: 0, is_app: false, installed: c.installed, repo: c.repo, from_index: true }));
      hits = installedHits.map((h) => {
        const c = PV_CATALOG.find((x) => x.name === h.pkg);
        return { ...h, installed: true, repo: c?.repo || "", from_index: true };
      }).concat(indexHits);
    } else {
      hits = await api(`/v1/software/search?q=${encodeURIComponent(q)}`);
    }
    if (my !== searchSeq) return;
    if (($("#sw-search")?.value || "").trim() !== q) return;
    searchHits = Array.isArray(hits) ? hits : [];
    if (PREVIEW_MODE) {
      searchHits = searchHits.map((h) => ({
        ...h,
        is_app: !!pvSoftwarePkg(h.pkg) && pvSoftwarePkg(h.pkg).kind === "app",
        installed: h.installed !== undefined ? !!h.installed : !!pvSoftwarePkg(h.pkg),
      }));
    }
    renderSearchHits(searchHits);
  } catch (e) {
    if (my !== searchSeq) return;
    setSearchHitsOpen(false);
    toast("搜索失败：" + (e?.message || "未知错误"), "err");
  }
}

function onSearchInput() {
  const input = $("#sw-search");
  const clearBtn = $("#sw-search-clear");
  const q = (input?.value || "").trim();
  if (clearBtn) clearBtn.classList.toggle("hidden", !input?.value);
  if (searchTimer) clearTimeout(searchTimer);
  if (!q) {
    searchSeq++;
    searchHits = [];
    setSearchHitsOpen(false);
    return;
  }
  searchTimer = setTimeout(() => runSearch(q), 300);
}

async function addFromSearch(pkg) {
  if (!pkg || busyPkgs.has(pkg)) return;
  busyPkgs.add(pkg);
  setSearchHitsOpen(false);
  try {
    if (PREVIEW_MODE) {
      let item = pvSoftwarePkg(pkg);
      if (!item) {
        const hit = PV_SEARCH.find((h) => h.pkg === pkg);
        if (hit) {
          item = {
            pkg, name: pkg, desc: hit.desc, version: hit.version,
            size: fmtSize(hit.size_kb * 1024), installed_at: "2026-02-10",
            running: false, uptime: "", ports: [], unit: `${pkg}.service`,
            webui_port: null, kind: "app", pinned: true,
          };
          PV_SOFTWARE.push(item);
        }
      } else {
        item.kind = "app"; item.pinned = true;
      }
    } else {
      await apiJSON(`/v1/software/${encodeURIComponent(pkg)}/pin`, "POST", {});
    }
    toast(`已加入我的应用：${pkg}`, "ok");
    allData = null;
    sysState = "idle";
    await loadSoftware();
  } catch (e) {
    toast(e?.message || "添加失败", "err");
    await loadSoftware();
  } finally {
    busyPkgs.delete(pkg);
  }
}

function pickSearchHit(pkg) {
  const hit = searchHits.find((h) => h.pkg === pkg);
  if (hit && hit.installed && !hit.is_app) {
    // installed package not yet in 我的应用 → keep the original "add to apps" flow
    clearSearch();
    addFromSearch(pkg);
    return;
  }
  if (!hit || hit.installed) return;
  startInstall(pkg);
}

/* --------------------------------------------------------------------------
   Event handlers
   -------------------------------------------------------------------------- */
function handleActionButton(btn) {
  const pkg = btn.dataset.swPkg;
  const act = btn.dataset.swAct;
  if (!pkg || !act) return;
  if (act === "detail") {
    selectSoftware(pkg, { openPane: true });
    return;
  }
  if (act === "open") {
    const s = findItem(pkg);
    if (s) swOpenUi(s);
    return;
  }
  swAct(pkg, act);
}

function handleRowActivate(row) {
  if (!row || !row.dataset.swPkg) return;
  selectSoftware(row.dataset.swPkg, { openPane: true });
}

/* --------------------------------------------------------------------------
   Public lifecycle
   -------------------------------------------------------------------------- */
let swTab = "software";

export function setSoftwareTab(tab) {
  const next = tab === "services" ? "services" : "software";
  swTab = next;
  $$("#view-software [data-sw-tab]").forEach((b) => {
    const on = b.dataset.swTab === swTab;
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", String(on));
    b.tabIndex = on ? 0 : -1;
  });
  $("#sw-panel-software")?.classList.toggle("hidden", swTab !== "software");
  $("#sw-panel-services")?.classList.toggle("hidden", swTab !== "services");
  $$("#view-software .sw-tab-only").forEach((el) => {
    el.classList.toggle("hidden", el.dataset.swTabOnly !== swTab);
  });
  if (swTab === "services") {
    try { enterServices(); } catch (e) { console.error(e); }
  } else {
    try { stopServices(); } catch (e) {}
  }
}

export function enterSoftware(opts = {}) {
  if (opts && (opts.tab === "services" || opts.tab === "software")) {
    setSoftwareTab(opts.tab);
    if (opts.tab === "software") loadSoftware();
    return;
  }
  setSoftwareTab("software");
  loadSoftware();
}

export function initSoftware() {
  if (bound) return;
  bound = true;

  renderInspector();
  renderSysFold();
  renderJob();
  loadCatalog();

  // re-check the package-manager catalog each time the software view gains focus

  const swTablist = $("#view-software .tablist");
  swTablist?.addEventListener("click", (event) => {
    const tab = event.target.closest("[data-sw-tab]");
    if (tab) setSoftwareTab(tab.dataset.swTab);
  });
  swTablist?.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const tabs = $$("#view-software [data-sw-tab]");
    const cur = tabs.findIndex((t) => t.dataset.swTab === swTab);
    if (cur < 0) return;
    event.preventDefault();
    const next = tabs[(cur + (event.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
    setSoftwareTab(next.dataset.swTab);
    next.focus();
  });

  $("#sw-refresh")?.addEventListener("click", () => loadSoftware({ spin: true }));
  $("#sw-inspector-btn")?.addEventListener("click", toggleInspector);
  $$("#view-software [data-close-inspector]").forEach((btn) => btn.addEventListener("click", closeInspector));

  const appsHost = $("#sw-apps");
  appsHost?.addEventListener("click", (event) => {
    const retry = event.target.closest("[data-sw-retry]");
    if (retry) {
      loadSoftware({ spin: true });
      return;
    }
    const btn = event.target.closest("[data-sw-act]");
    if (btn) {
      event.stopPropagation();
      handleActionButton(btn);
      return;
    }
    const row = event.target.closest(".sw-row[data-sw-pkg]");
    if (row) handleRowActivate(row);
  });
  appsHost?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    if (event.target.closest("button")) return;
    const row = event.target.closest(".sw-row[data-sw-pkg]");
    if (!row || event.target !== row) return;
    event.preventDefault();
    handleRowActivate(row);
  });

  const sysBox = $("#sw-sys-box");
  sysBox?.addEventListener("click", (event) => {
    if (event.target.closest("[data-sw-sys-toggle]")) {
      toggleSys();
      return;
    }
    if (event.target.closest("[data-sw-sys-retry]")) {
      sysState = "idle";
      loadSystemData();
      return;
    }
    const btn = event.target.closest("[data-sw-act]");
    if (btn) {
      event.stopPropagation();
      handleActionButton(btn);
      return;
    }
    const row = event.target.closest(".sw-row[data-sw-pkg]");
    if (row) handleRowActivate(row);
  });
  sysBox?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    if (event.target.closest("button") || event.target.closest("input")) return;
    const row = event.target.closest(".sw-row[data-sw-pkg]");
    if (!row || event.target !== row) return;
    event.preventDefault();
    handleRowActivate(row);
  });
  sysBox?.addEventListener("input", (event) => {
    const input = event.target.closest("#sw-sys-search");
    if (!input) return;
    sysQuery = input.value;
    if (sysSearchTimer) clearTimeout(sysSearchTimer);
    sysSearchTimer = setTimeout(() => {
      sysSearchTimer = null;
      renderSysList();
    }, 250);
  });

  $("#sw-inspector-body")?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-sw-act]");
    if (btn) handleActionButton(btn);
  });

  const searchInput = $("#sw-search");
  searchInput?.addEventListener("input", onSearchInput);
  searchInput?.addEventListener("focus", () => {
    if (!catalog && !PREVIEW_MODE) loadCatalog();
    if ((searchInput.value || "").trim() && searchHits.length) setSearchHitsOpen(true);
  });
  searchInput?.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      setSearchHitsOpen(false);
      searchInput.blur();
    } else if (event.key === "Enter" && searchHits.length) {
      event.preventDefault();
      pickSearchHit(searchHits[0].pkg);
    }
  });
  $("#sw-search-clear")?.addEventListener("click", () => clearSearch({ focus: true }));

  const hitsBox = $("#sw-search-hits");
  hitsBox?.addEventListener("click", (event) => {
    const inst = event.target.closest("[data-hit-install]");
    if (inst) {
      event.stopPropagation();
      startInstall(inst.dataset.hitInstall);
      return;
    }
    const rem = event.target.closest("[data-hit-remove]");
    if (rem) {
      event.stopPropagation();
      startRemove(rem.dataset.hitRemove);
      return;
    }
    const hit = event.target.closest(".search-hit[data-hit-pkg]");
    if (hit) pickSearchHit(hit.dataset.hitPkg);
  });
  hitsBox?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    if (event.target.closest("button")) return;
    const hit = event.target.closest(".search-hit[data-hit-pkg]");
    if (!hit) return;
    event.preventDefault();
    pickSearchHit(hit.dataset.hitPkg);
  });

  $("#sw-index-refresh")?.addEventListener("click", startIndexRefresh);
  $("#sw-job")?.addEventListener("click", (event) => {
    if (event.target.closest('[data-sw-act="dismiss-job"]')) {
      stopJobPoll();
      activeJob = null;
      renderJob();
    }
  });

  document.addEventListener("click", (event) => {
    const box = $("#sw-search-hits");
    const input = $("#sw-search");
    if (!box || box.classList.contains("hidden")) return;
    if (box.contains(event.target) || event.target === input) return;
    setSearchHitsOpen(false);
  });
}
