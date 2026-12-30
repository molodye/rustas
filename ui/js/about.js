/* ==========================================================================
   Rustas · About / Settings view
   Device & system identity, editable-zone policy, disk health snapshot.
   Disk health GET is cache-only; only the "立即体检" button POSTs refresh.
   ========================================================================== */

import {
  $, $$, esc, ico, api, apiJSON, toast, state, fmtSize, fmtUptime, navigate,
  PREVIEW_MODE,
} from "./core.js";
import { renderAboutQuick } from "./status.js";

const DEFAULT_POLICY = ["/etc/apt/sources.list.d", "/etc/apt/sources.list"];

/* preview.html 的本地演示数据（不触达后端）。 */
const PV_ABOUT = {
  rustas_version: "0.12.2",
  os: "Debian GNU/Linux 12 (bookworm)",
  arch: "aarch64",
  kernel: "6.1.0-18-arm64",
  device: "NanoPC-T4",
  cpu: "ARM Cortex-A72",
  gpu: "Mali-T860",
  ncpu: 6,
  cpu_temp: 43.2,
  mem_total: 4294967296,
  swap_total: 2147483648,
  uptime_secs: 93784,
  host_ip: "192.168.1.10",
  host_ip6: "fe80::1",
  docker_version: "Docker 24.0.7",
  homepage: "https://github.com/molodye/rustas",
};
let PV_POLICY = DEFAULT_POLICY.slice();
let PV_DISK_SNAP = {
  checked_at: 0,
  disks: [],
};
const PV_DISK_FULL = {
  checked_at: Math.floor(Date.now() / 1000),
  disks: [
    { device: "/dev/nvme0n1", model: "Samsung SSD 970 EVO", state: "ok", temp: 36.0, note: "剩余寿命 98%" },
    { device: "/dev/sda", model: "WD Red 4TB", state: "ok", temp: 41.0, note: "通电 1.2 年 · 剩余寿命 97%" },
    { device: "/dev/sdb", model: "Seagate IronWolf 8TB", state: "standby", temp: null, note: "休眠中（未唤醒）" },
    { device: "/dev/sdc", model: "Old Disk 2TB", state: "warning", temp: 51.0, note: "重映射扇区 8" },
  ],
};
const DEFAULT_HOMEPAGE = "https://github.com/molodye/rustas";


let bound = false;
let aboutSeq = 0;
let policySeq = 0;
let diskSeq = 0;
let policyBusy = false;
let diskRefreshing = false;
let pageBusy = false;

function infobar(tone, icon, title, desc, actionHtml = "") {
  return `<div class="infobar ${tone}">
    ${ico(icon)}
    <div class="ib-main">
      <div class="ib-title">${esc(title)}</div>
      ${desc ? `<div class="ib-desc">${esc(desc)}</div>` : ""}
      ${actionHtml ? `<div class="ib-actions">${actionHtml}</div>` : ""}
    </div>
  </div>`;
}

/* --------------------------------------------------------------------------
   About identity table
   -------------------------------------------------------------------------- */
function renderAboutLoading() {
  const table = $("#about-table");
  if (table) {
    table.innerHTML = `<div class="about-loading"><span class="spinner sm"></span><span>正在读取设备与系统信息…</span></div>`;
  }
}

function agRow(key, valueHtml, mono = true) {
  return `<div class="ag-row"><span class="ag-k">${esc(key)}</span><span class="ag-v${mono ? " mono" : ""}">${valueHtml}</span></div>`;
}

function renderAbout(a) {
  const table = $("#about-table");
  const verChip = $("#about-version");
  const homeLink = $("#about-homepage");
  const homepage = a?.homepage || DEFAULT_HOMEPAGE;
  if (homeLink) {
    homeLink.href = homepage;
    homeLink.title = homepage;
  }
  const rawVer = String(a?.rustas_version || "").trim().replace(/^v/i, "");
  if (verChip) verChip.textContent = rawVer ? `v${rawVer}` : "版本未知";

  const cpu = esc(a?.cpu || "-");
  const cores = a?.ncpu != null ? ` × ${esc(a.ncpu)} 核` : "";
  const arch = a?.arch ? ` · ${esc(a.arch)}` : "";
  const temp = a?.cpu_temp != null && Number.isFinite(Number(a.cpu_temp))
    ? `${Math.round(Number(a.cpu_temp))}°C`
    : "--";
  const mem = a?.mem_total != null
    ? fmtSize(a.mem_total) + (a?.swap_total ? `（Swap: ${fmtSize(a.swap_total)}）` : "")
    : "-";
  const ips = [];
  if (a?.host_ip) ips.push(esc(a.host_ip));
  if (a?.host_ip6) ips.push(esc(a.host_ip6));
  const ipHtml = ips.length ? ips.join("<br>") : "-";
  const verText = rawVer ? `v${esc(rawVer)}` : "-";

  if (table) {
    table.innerHTML = [
      agRow("系统", esc(a?.os || "Linux")),
      agRow("设备", esc(a?.device || "-")),
      agRow("内核", esc(a?.kernel || "-")),
      agRow("CPU", `${cpu}${cores}${arch}`),
      agRow("GPU", esc(a?.gpu || "-")),
      agRow("CPU 温度", esc(temp)),
      agRow("内存", esc(mem)),
      agRow("IP 地址", ipHtml),
      agRow("Docker", esc(a?.docker_version || "-")),
      agRow("开机时长", esc(fmtUptime(a?.uptime_secs || 0))),
      agRow("Rustas 版本", verText),
      agRow("项目主页", `<a href="${esc(homepage)}" target="_blank" rel="noopener noreferrer">${esc(homepage)}</a>`),
    ].join("");
  }
  renderAboutQuick();
}

async function loadAbout({ showLoading = false } = {}) {
  const my = ++aboutSeq;
  const errHost = $("#about-error");
  if (errHost) errHost.innerHTML = "";
  if (showLoading || !state.about) renderAboutLoading();
  try {
    const a = PREVIEW_MODE ? PV_ABOUT : await api("/v1/about");
    if (my !== aboutSeq) return;
    state.about = a || {};
    renderAbout(state.about);
    renderAboutQuick();
  } catch (e) {
    if (my !== aboutSeq) return;
    if (errHost) {
      errHost.innerHTML = infobar(
        "danger",
        "i-error",
        "读取设备信息失败",
        e?.message || "未知错误",
        `<button class="btn outline small" type="button" data-about-retry>${ico("i-refresh")}重试</button>`
      );
    }
    const table = $("#about-table");
    if (table && !state.about) {
      table.innerHTML = `<div class="about-loading">${ico("i-warning", "ico-sm")}<span>暂时无法读取设备信息</span></div>`;
    }
  }
}

/* --------------------------------------------------------------------------
   Editable-zone policy — 编辑区域标签页
   Three clickable zone cards (可编辑区域 / 系统区 / 黑名单区) + an inline
   entry list for the selected zone. No whole-disk scanning: the system and
   blacklist entry lists come from the backend's own policy constants
   (GET /v1/file/zone-entries), the editable list from /v1/file/policy.
   -------------------------------------------------------------------------- */
const PV_SYSTEM_DIRS = ["/etc", "/usr", "/bin", "/sbin", "/lib", "/lib64", "/boot", "/opt", "/srv", "/root", "/var"];
const PV_FORBIDDEN_DIRS = [
  { path: "/etc/ssh", exists: true },
  { path: "/etc/ssl/private", exists: false },
  { path: "/etc/sudoers.d", exists: true },
  { path: "/var/lib/rustas", exists: true },
  { path: "/var/lib/samba/private", exists: false },
];
const PV_FORBIDDEN_FILES = ["/etc/shadow", "/etc/shadow-", "/etc/gshadow", "/etc/gshadow-", "/etc/sudoers"];
const PV_FORBIDDEN_RULES = ["**/.ssh", "*.pem", "*.key", "*.crt", "ssh_host_*_key"];
const PV_WHOLE_ROOT_BLOCK = ["/etc", "/usr", "/var", "/bin", "/sbin", "/lib", "/lib64", "/boot", "/opt", "/srv", "/root"];

let policyZone = "editable"; // editable | system | forbidden
let policyWl = null;          // latest allowlist (null until first load)
const PV_FORBIDDEN_SUBTREES = ["/etc/systemd", "/etc/ssh", "/usr/lib/systemd", "/usr/bin", "/usr/sbin", "/usr/lib", "/var/lib/rustas", "/var/lib/samba/private"];
let policyEntries = null;    // last zone-entries payload (system / forbidden)

function updatePolicyBadge(count) {
  const badge = $("#policy-badge");
  if (badge) badge.textContent = count > 0 ? String(count) : "–";
  const zone = $('[data-tab-zone="policy"]');
  if (zone) zone.title = `可写白名单：${count > 0 ? count + " 条路径" : "仅内置默认项"}`;
}

function pvEntries() {
  const wl = policyWl || PV_POLICY;
  return {
    system: PV_SYSTEM_DIRS.map((p) => ({
      path: p, editable: false, status: "readonly",
      allowlisted: wl.filter((e) => e.startsWith(p + "/")).length,
    })),
    forbidden_dirs: PV_FORBIDDEN_DIRS,
    forbidden_files: PV_FORBIDDEN_FILES,
    forbidden_rules: PV_FORBIDDEN_RULES,
  };
}

/** Pure guard mirrored from backend file_policy::can_add_editable (preview + early feedback). */
function checkPolicyPath(raw) {
  const norm = String(raw || "").trim().replace(/^\/host(?=\/|$)/, "").replace(/\/+$/, "") || "/";
  if (norm === "/") return "path required";
  const forbidden = PV_FORBIDDEN_DIRS.map((d) => d.path).concat(PV_FORBIDDEN_FILES);
  if (forbidden.some((p) => norm === p || norm.startsWith(p + "/")) || /(^|\/)\.ssh(\/|$)/.test(norm) || /\.(pem|key|crt)$/i.test(norm) || /(^|\/)ssh_host_.*_key(\.pub)?$/.test(norm)) {
    return "黑名单路径不可加入可编辑区（密码、密钥、.ssh 等永远只读）";
  }
  const sysTop = PV_SYSTEM_DIRS;
  const top = norm.split("/").filter(Boolean)[0] || "";
  if (!sysTop.includes("/" + top)) return "该路径不在系统保护区（数据区本就可写）";
  if (norm === "/" + top) return "不允许把整个顶层系统目录加入可编辑区，请选择具体的子目录";
  const sensitive = ["/etc/systemd", "/etc/sudoers.d", ...PV_FORBIDDEN_SUBTREES];
  if (sensitive.some((p) => norm === p || norm.startsWith(p + "/"))) return `敏感目录 ${norm} 不允许加入可编辑区`;
  return "";
}

function renderPolicyList(list) {
  const rows = Array.isArray(list) ? list : [];
  policyWl = rows.slice();
  const count = $("#policy-count");
  if (count) count.textContent = rows.length ? `${rows.length} 项` : "仅默认项";
  updatePolicyBadge(rows.length);
  const nEd = $("#zp-n-editable");
  if (nEd) nEd.textContent = rows.length ? String(rows.length) : "";
  if (policyZone === "editable") renderPolicyEntries();
}

function policyZoneRows(rows) {
  if (!rows.length) return `<div class="policy-empty">仅内置默认项</div>`;
  return rows.map((raw) => {
    const p = String(raw || "");
    const builtin = DEFAULT_POLICY.includes(p);
    return `<div class="policy-row">
      <button class="policy-path-wrap policy-goto" type="button" data-policy-open="${esc(p)}" title="在文件浏览中打开 ${esc(p)}">${ico(p === "/etc/samba" || p.startsWith("/etc/") ? "i-folder" : "i-edit")}<span class="policy-path">${esc(p)}</span></button>
      ${builtin
        ? `<span class="policy-builtin">内置</span>`
        : `<button class="icon-btn small policy-remove" type="button" data-policy-remove="${esc(p)}" aria-label="移除 ${esc(p)}" title="移出白名单">${ico("i-trash", "ico-sm")}</button>`}
    </div>`;
  }).join("");
}

function renderPolicyEntries() {
  const host = $("#policy-entries");
  if (!host) return;
  const list = (policyWl || PV_POLICY).slice();
  if (policyZone === "editable") {
    host.innerHTML = `
      <div class="policy-cols">
        <div class="policy-col">
          <div class="policy-col-title">可编辑区域 <span class="muted">点击路径进入文件浏览</span></div>
          <div id="policy-list" class="policy-list">${policyZoneRows(list)}</div>
        </div>
        <div class="policy-col">
          <div class="policy-col-title">加入路径</div>
          <form id="policy-form" class="policy-add" novalidate>
            <input id="policy-path" class="input mono" type="text" placeholder="/etc/samba" autocomplete="off" spellcheck="false" aria-label="要加入可编辑区的路径">
            <button class="btn primary" type="submit" id="policy-submit">${ico("i-plus")}加入</button>
          </form>
          <p class="policy-hint">仅接受系统保护区内的<strong>具体子目录</strong>（如 <code>/etc/samba</code>、<code>/usr/local</code>）；<code>/etc</code>、<code>/usr</code> 等整个顶层目录、<code>/etc/systemd</code>、<code>/etc/ssh</code> 等敏感子树与黑名单路径不可加入。在文件浏览的系统区，只读提示条的「开放此路径」会自动切到这里并填入当前目录。</p>
        </div>
      </div>`;
    return;
  }
  const e = policyEntries || pvEntries();
  if (policyZone === "system") {
    const dirs = e.system || [];
    // sub-folders = editable allowlist entries nested under each top-level dir
    const subsOf = (top) => list.filter((p) => p !== top && p.startsWith(top + "/"));
    host.innerHTML = `
      <div class="policy-col-title">系统区顶层目录 <span class="muted">只读；可在每个目录下把具体子目录加入白名单（顶层目录本身永远只读）</span></div>
      <div class="policy-entry-grid">
        ${dirs.map((d) => {
          const subs = subsOf(d.path);
          const subHtml = subs.length
            ? `<div class="policy-subs">${subs.map((p) => `<span class="policy-sub"><button class="policy-sub-open" type="button" data-policy-open="${esc(p)}" title="在文件浏览中打开">${ico("i-folder", "ico-sm")}<span class="mono">${esc(p)}</span></button><button class="icon-btn small policy-sub-rm" type="button" data-policy-remove="${esc(p)}" title="移出白名单" aria-label="移出白名单 ${esc(p)}">${ico("i-close", "ico-sm")}</button></span>`).join("")}</div>`
            : "";
          return `<div class="policy-entry-card">
            <button class="policy-entry policy-entry-main" type="button" data-policy-open="${esc(d.path)}" title="在文件浏览中打开 ${esc(d.path)}">
              <span class="pe-ico">${ico("i-folder")}</span>
              <span class="pe-main"><span class="pe-path mono">${esc(d.path)}</span><span class="pe-sub">${subs.length ? `已白名单 ${subs.length} 条子路径` : "只读"}</span></span>
              <span class="chip neutral">${ico("i-lock")}只读</span>
              ${ico("i-chevron-right", "ico-sm pe-go")}
            </button>
            ${subHtml}
            <form class="policy-sub-add" data-policy-add-parent="${esc(d.path)}" novalidate>
              <input class="input mono" type="text" placeholder="${esc(d.path)}/子目录" aria-label="在 ${esc(d.path)} 下添加子目录到白名单" autocomplete="off" spellcheck="false">
              <button class="btn outline small" type="submit" title="把该子目录加入可编辑区（仅具体子路径，不会开放整个 ${esc(d.path)}）">${ico("i-plus", "ico-sm")}加入白名单</button>
            </form>
          </div>`;
        }).join("") || `<div class="policy-empty">未发现系统目录</div>`}
      </div>`;
    return;
  }
  // forbidden (blacklist)
  const dirs = e.forbidden_dirs || [];
  const files = e.forbidden_files || [];
  const rules = e.forbidden_rules || [];
  host.innerHTML = `
    <div class="policy-col-title">黑名单区 <span class="muted">可进入目录查看文件名；内容不可读取、下载或写入，也不能加入白名单</span></div>
    <div class="policy-entry-grid">
      ${dirs.map((d) => d.exists
        ? `<button class="policy-entry pe-forbidden" type="button" data-policy-open="${esc(d.path)}" title="在文件浏览中打开 ${esc(d.path)}（仅文件名）">
            <span class="pe-ico">${ico("i-shield")}</span>
            <span class="pe-main"><span class="pe-path mono">${esc(d.path)}</span><span class="pe-sub">黑名单目录 · 仅浏览</span></span>
            <span class="chip err">黑名单</span>
            ${ico("i-chevron-right", "ico-sm pe-go")}
          </button>`
        : `<div class="policy-entry pe-forbidden pe-missing" aria-disabled="true">
            <span class="pe-ico">${ico("i-shield")}</span>
            <span class="pe-main"><span class="pe-path mono">${esc(d.path)}</span><span class="pe-sub">本机不存在</span></span>
            <span class="chip neutral">未找到</span>
          </div>`).join("")}
    </div>
    <div class="policy-rules">
      <div class="policy-col-title">文件名规则 <span class="muted">任何位置命中即受保护（数据区可删除但不可读）</span></div>
      <div class="policy-rule-tags">
        ${files.map((f) => `<span class="chip err" title="固定路径"><span class="mono">${esc(f)}</span></span>`).join("")}
        ${rules.map((r) => `<span class="chip err" title="文件名规则"><span class="mono">${esc(r)}</span></span>`).join("")}
      </div>
    </div>`;
}

export function setPolicyZone(zone) {
  policyZone = zone === "system" || zone === "forbidden" ? zone : "editable";
  $$("#view-files [data-policy-zone]").forEach((b) => {
    const on = b.dataset.policyZone === policyZone;
    b.classList.toggle("active", on);
    b.setAttribute("aria-pressed", String(on));
  });
  renderPolicyEntries();
  if (policyZone !== "editable") loadPolicyEntries();
}

export function openPolicyForPath(prefill = "") {
  setPolicyZone("editable");
  const input = $("#policy-path");
  if (input && prefill) {
    input.value = prefill;
    input.focus();
  }
}

/** Called when the 编辑区域 tab becomes visible. */
export function enterPolicy() {
  loadPolicy();
  loadPolicyEntries();
}

async function loadPolicyEntries() {
  try {
    const e = PREVIEW_MODE ? pvEntries() : await api("/v1/file/zone-entries");
    policyEntries = e || null;
    const sysN = $("#zp-n-system");
    if (sysN && e) sysN.textContent = `${(e.system || []).length}`;
    const fbN = $("#zp-n-forbidden");
    if (fbN && e) fbN.textContent = `${(e.forbidden_dirs || []).filter((d) => d.exists).length}`;
    if (policyZone !== "editable") renderPolicyEntries();
  } catch (err) {
    if (policyZone !== "editable") {
      const host = $("#policy-entries");
      if (host) host.innerHTML = `<div class="policy-empty">读取区域入口失败：${esc(err?.message || "未知错误")}</div>`;
    }
  }
}

let policyLoaded = false;
async function loadPolicy({ showLoading = false } = {}) {
  const my = ++policySeq;
  try {
    const list = PREVIEW_MODE ? PV_POLICY.slice() : await api("/v1/file/policy");
    if (my !== policySeq) return;
    policyLoaded = true;
    renderPolicyList(Array.isArray(list) ? list : []);
    loadPolicyEntries();
  } catch (e) {
    if (my !== policySeq) return;
    if (!policyLoaded) {
      const count = $("#policy-count");
      if (count) count.textContent = "读取失败";
      if (policyZone === "editable") {
        const host = $("#policy-list");
        if (host) host.innerHTML = `<div class="policy-empty">${ico("i-warning", "ico-sm")} 读取白名单失败：${esc(e?.message || "未知错误")} <button class="btn ghost small" type="button" data-policy-retry>重试</button></div>`;
      }
    }
  }
}

/* 白名单改变后，如果当前就在文件页，重新拉一次目录与 Inspector 的 zone 标记。 */
function refreshFilesAfterPolicy() {
  window.dispatchEvent(new CustomEvent("rustas:policy-change"));
}

async function addPolicy() {
  if (policyBusy) return;
  const input = $("#policy-path");
  const path = (input?.value || "").trim();
  if (!path) {
    input?.focus();
    return;
  }
  await addPolicyValue(path, { clearInput: input });
}

/** Shared add-to-allowlist flow (uses the same validation + POST endpoint). */
async function addPolicyValue(path, { clearInput = null, highlight = null } = {}) {
  if (policyBusy) return;
  const p = String(path || "").trim();
  if (!p) return;
  const bad = checkPolicyPath(p);
  if (bad) {
    toast(bad, "err");
    return;
  }
  policyBusy = true;
  const btn = highlight?.querySelector("button[type=submit]") || $("#policy-submit");
  if (btn) {
    btn.disabled = true;
    btn.classList.add("loading");
  }
  try {
    let list;
    if (PREVIEW_MODE) {
      const normalized = p.replace(/^\/host(?=\/|$)/, "").replace(/\/+$/, "") || "/";
      if (!PV_POLICY.includes(normalized)) PV_POLICY.push(normalized);
      list = PV_POLICY.slice();
    } else {
      list = await apiJSON("/v1/file/policy", "POST", { path: p });
    }
    toast("已加入可编辑区，立即生效", "ok");
    refreshFilesAfterPolicy();
    if (clearInput) clearInput.value = "";
    policySeq++;
    renderPolicyList(list);
    if (policyZone !== "editable") await loadPolicyEntries();
  } catch (e) {
    toast(e?.message || "加入可编辑区失败", "err");
  } finally {
    policyBusy = false;
    const btn2 = highlight?.querySelector("button[type=submit]") || $("#policy-submit");
    if (btn2) {
      btn2.disabled = false;
      btn2.classList.remove("loading");
    }
  }
}

async function removePolicy(path) {
  if (!path || policyBusy) return;
  policyBusy = true;
  try {
    let list;
    if (PREVIEW_MODE) {
      PV_POLICY = PV_POLICY.filter((x) => x !== path);
      list = PV_POLICY.slice();
    } else {
      list = await api(`/v1/file/policy?path=${encodeURIComponent(path)}`, { method: "DELETE" });
    }
    toast("已移除，恢复默认保护", "ok");
    refreshFilesAfterPolicy();
    policySeq++;
    renderPolicyList(list);
    if (policyZone !== "editable") await loadPolicyEntries();
  } catch (e) {
    toast(e?.message || "移除失败", "err");
  } finally {
    policyBusy = false;
  }
}

/* --------------------------------------------------------------------------
   Disk health (cache-only GET, explicit refresh POST)
   -------------------------------------------------------------------------- */
function renderDiskSnapshot(snap) {
  renderStatusDiskHealth(snap || {});
}

async function loadDiskHealth() {
  const my = ++diskSeq;
  try {
    const snap = PREVIEW_MODE ? PV_DISK_SNAP : await api("/v1/disk-health");
    if (my !== diskSeq) return;
    renderDiskSnapshot(snap || {});
  } catch (e) {
    if (my !== diskSeq) return;
    const sub = $("#status-health-sub");
    if (sub && !sub.textContent) sub.textContent = "读取失败：" + (e?.message || "未知错误");
  }
}

async function refreshDiskHealth() {
  if (diskRefreshing) return;
  diskRefreshing = true;
  const btn = $("#status-health-check");
  if (btn) {
    btn.disabled = true;
    btn.setAttribute("aria-busy", "true");
    btn.classList.add("loading");
  }
  const sub = $("#status-health-sub");
  if (sub) sub.textContent = "正在体检 SMART（休眠盘只报状态不唤醒）…";
  try {
    if (PREVIEW_MODE) {
      await new Promise((resolve) => window.setTimeout(() => {
        PV_DISK_SNAP = JSON.parse(JSON.stringify(PV_DISK_FULL));
        resolve(PV_DISK_SNAP);
      }, 420));
    } else {
      await apiJSON("/v1/disk-health/refresh", "POST", {});
    }
    diskSeq++;
    // Re-read the readonly cache as the source of truth.
    await loadDiskHealth();
    const snap = PREVIEW_MODE ? PV_DISK_SNAP : null;
    if (snap) renderDiskSnapshot(snap);
    toast("磁盘体检完成", "ok");
  } catch (e) {
    if (!e?.unauthorized) toast(e?.message || "磁盘体检失败", "err");
    await loadDiskHealth();
  } finally {
    diskRefreshing = false;
    if (btn) {
      btn.disabled = false;
      btn.removeAttribute("aria-busy");
      btn.classList.remove("loading");
    }
  }
}

/* --------------------------------------------------------------------------
   Page lifecycle
   -------------------------------------------------------------------------- */
async function loadAboutPage({ showLoading = false, manual = false } = {}) {
  if (pageBusy) return;
  pageBusy = true;
  const btn = $("#about-refresh");
  const label = $("#about-refresh-label");
  if (manual) {
    if (btn) {
      btn.disabled = true;
      btn.setAttribute("aria-busy", "true");
      btn.classList.add("loading");
    }
    if (label) label.textContent = "刷新中…";
  }
  try {
    await Promise.allSettled([
      loadAbout({ showLoading }),
      loadPolicy(),
      loadDiskHealth(),
    ]);
  } finally {
    pageBusy = false;
    if (btn) {
      btn.disabled = false;
      btn.removeAttribute("aria-busy");
      btn.classList.remove("loading");
    }
    if (label) label.textContent = "刷新信息";
  }
}

export function enterAbout() {
  loadAboutPage({ showLoading: false });
}

export function initAbout() {
  if (bound) return;
  bound = true;

  $("#about-refresh")?.addEventListener("click", () => loadAboutPage({ showLoading: true, manual: true }));

  $("#about-error")?.addEventListener("click", (event) => {
    if (event.target.closest("[data-about-retry]")) loadAbout({ showLoading: true });
  });

  // 编辑区域 tab: delegated events survive the innerHTML re-renders above
  const policyPanel = $("#files-panel-policy");
  policyPanel?.addEventListener("submit", (event) => {
    if (event.target.closest("#policy-form")) {
      event.preventDefault();
      addPolicy();
      return;
    }
    const subForm = event.target.closest("form[data-policy-add-parent]");
    if (subForm) {
      event.preventDefault();
      const parent = subForm.dataset.policyAddParent || "";
      const inp = subForm.querySelector("input");
      const raw = (inp?.value || "").trim();
      if (!raw) { inp?.focus(); return; }
      // accept both "/etc/foo" and "foo" typed under /etc → parent/foo
      const full = raw.startsWith("/") ? raw : `${parent}/${raw}`;
      addPolicyValue(full, { clearInput: inp, highlight: subForm });
    }
  });
  policyPanel?.addEventListener("click", (event) => {
    const zoneBtn = event.target.closest("[data-policy-zone]");
    if (zoneBtn) {
      setPolicyZone(zoneBtn.dataset.policyZone);
      return;
    }
    if (event.target.closest("[data-policy-retry]")) {
      loadPolicy();
      return;
    }
    const rm = event.target.closest("[data-policy-remove]");
    if (rm) {
      event.stopPropagation();
      removePolicy(rm.dataset.policyRemove);
      return;
    }
    const open = event.target.closest("[data-policy-open]");
    if (open) navigate("files", { tab: "browse", path: open.dataset.policyOpen || "/" });
  });

  window.__rustasDiskHealthTick = () => loadDiskHealth();
  $("#status-health-check")?.addEventListener("click", refreshDiskHealth);
  $("#status-health-list")?.addEventListener("click", (event) => {
    if (event.target.closest("[data-disk-retry]")) loadDiskHealth();
  });

  // Static frame: show a sensible initial state before the first load.
  renderAboutLoading();
  setPolicyZone("editable");
  // 顶栏健康胶囊启动时读一次只读缓存（不触发体检）。
  loadDiskHealth();
}

/* --------------------------------------------------------------------------
   磁盘健康度（顶栏「健康」胶囊 + 状态浮层「健康」面板）
   规则：任一盘 failing = 0 分（故障）；warning 每块 -10 分；standby/unsupported 不计入
   分母（休眠/不支持没有可评估的健康数据）；全部 ok = 100 分。
   体检快照来自 /v1/disk-health 缓存；未体检时显示「--」。
   -------------------------------------------------------------------------- */
const HEALTH_DISK_STATES = {
  ok: { label: "正常", cls: "ok", icon: "i-check-circle" },
  warning: { label: "告警", cls: "warn", icon: "i-warning" },
  failing: { label: "故障", cls: "err", icon: "i-error" },
  standby: { label: "休眠", cls: "neutral", icon: "i-clock" },
  unsupported: { label: "不支持", cls: "neutral", icon: "i-info" },
  error: { label: "读取失败", cls: "neutral", icon: "i-info" },
};

export function diskHealthSummary(snap) {
  const source = snap || PV_DISK_SNAP;
  const disks = Array.isArray(source?.disks) ? source.disks : [];
  if (!disks.length) return { state: "unknown", score: null, bad: 0, worst: null };
  const failing = disks.filter((d) => d.state === "failing");
  const warning = disks.filter((d) => d.state === "warning");
  if (failing.length) {
    return { state: "failing", score: 0, bad: failing.length + warning.length, worst: failing[0].device || "" };
  }
  if (warning.length) {
    return { state: "warning", score: Math.max(0, 100 - warning.length * 10), bad: warning.length, worst: warning[0].device || "" };
  }
  return { state: "ok", score: 100, bad: 0, worst: null };
}

function healthChipTitle(summary, disks) {
  if (summary.state === "unknown") return "磁盘健康度：尚未体检（点击查看逐盘详情）";
  const score = `${summary.score} 分`;
  if (summary.state === "ok") return `磁盘健康度 ${score} · 全部正常（点击查看逐盘详情）`;
  if (summary.state === "warning") return `磁盘健康度 ${score} · ${summary.bad} 块磁盘告警（${summary.worst}）`;
  if (summary.state === "failing") return `磁盘健康度 ${score} · ${summary.bad} 块磁盘异常（${summary.worst}）`;
  return `磁盘健康度 ${score}`;
}

function fmtHealthTime(ts) {
  const n = Number(ts) || 0;
  if (!n) return "";
  try {
    return new Date(n * 1000).toLocaleString("zh-CN", { hour12: false });
  } catch (e) {
    return new Date(n * 1000).toString();
  }
}

/* 顶栏「健康」胶囊 + 浮层「健康」面板（评分、逐盘状态与温度、备注、立即体检）。 */
export function renderStatusDiskHealth(snap) {
  const source = snap && typeof snap === "object" ? snap : {};
  const summary = diskHealthSummary(source);
  const disks = Array.isArray(source.disks) ? source.disks : [];

  /* 顶栏胶囊 */
  const chip = $(".vital-health");
  const chipVal = $("#v-health");
  if (chip) {
    chip.setAttribute("data-state", summary.state);
    chip.title = healthChipTitle(summary, disks);
    chip.setAttribute("aria-label",
      summary.state === "unknown" ? "磁盘健康度：尚未体检" : `磁盘健康度 ${summary.score} 分，${summary.state === "ok" ? "全部正常" : `${summary.bad} 块磁盘需关注`}`);
  }
  if (chipVal) chipVal.textContent = summary.score == null ? "--" : `${summary.score}`;

  /* 浮层健康面板：摘要 */
  const paneVal = $("#status-health-val");
  if (paneVal) {
    paneVal.textContent = summary.score == null ? "--" : `${summary.score} 分`;
    paneVal.setAttribute("data-state", summary.state);
  }
  const sub = $("#status-health-sub");
  if (sub) {
    if (summary.state === "unknown") sub.textContent = "尚未体检——点右侧「立即体检」读取 SMART（休眠盘不唤醒）";
    else if (summary.state === "ok") sub.textContent = "全部磁盘状态正常";
    else if (summary.state === "warning") sub.textContent = `${summary.bad} 块磁盘告警（${summary.worst}）· 建议查看 SMART 详情`;
    else sub.textContent = `${summary.bad} 块磁盘异常（${summary.worst}）· 请立即备份并检查硬盘`;
  }

  /* 浮层健康面板：逐盘列表 */
  const host = $("#status-health-list");
  const countEl = $("#status-health-count");
  if (countEl) countEl.textContent = disks.length ? `${disks.length} 块物理磁盘` : "物理磁盘";
  if (host) {
    if (!disks.length) {
      const checkedAt = Number(source.checked_at) || 0;
      host.innerHTML = `<div class="disk-empty">${ico("i-disk")}<span>${checkedAt
        ? "暂无体检数据——点「立即体检」读一次 SMART（休眠盘不唤醒）"
        : "尚未体检——点「立即体检」读一次 SMART（休眠盘不唤醒）"}</span></div>`;
    } else {
      host.innerHTML = disks.map((d) => {
        const st = HEALTH_DISK_STATES[d.state] || { label: d.state || "未知", cls: "neutral", icon: "i-info" };
        const temp = d.temp != null && Number.isFinite(Number(d.temp))
          ? `<span class="disk-temp mono">${Math.round(Number(d.temp))}°C</span>`
          : `<span class="disk-temp muted">--</span>`;
        const model = d.model ? `<span class="disk-model">${esc(d.model)}</span>` : "";
        return `<div class="disk-row" data-disk-state="${esc(d.state || "")}">
          <div class="disk-main">
            <div class="disk-device">${esc(d.device || "-")}${model}</div>
            <div class="disk-note">${esc(d.note || "")}</div>
          </div>
          ${temp}
          <span class="chip disk-state ${st.cls}">${ico(st.icon, "ico-sm")}${esc(st.label)}</span>
        </div>`;
      }).join("");
    }
  }

  const foot = $("#status-health-foot");
  if (foot) {
    const checkedAt = fmtHealthTime(source.checked_at);
    foot.textContent = checkedAt
      ? `上次体检：${checkedAt} · SMART 只读缓存，点「立即体检」刷新`
      : "尚未体检 · SMART 只读缓存，点「立即体检」刷新";
  }
}

/* 兼容旧调用名（状态浮层打开「健康」面板时由 status.js 触发缓存重读） */
export function updateTopbarHealth(snap) {
  renderStatusDiskHealth(snap);
}

export async function loadPolicy() {
  const my = ++policySeq;
  const host = $("#policy-list");
  if (host) host.innerHTML = `<div class="policy-empty"><span class="spinner sm"></span> 正在读取可编辑区…</div>`;
  try {
    const list = PREVIEW_MODE ? PV_POLICY.slice() : await api("/v1/file/policy");
    if (my !== policySeq) return;
    renderPolicyList(list);
  } catch (e) {
    if (my !== policySeq) return;
    if (host) {
      host.innerHTML = `<div class="policy-empty">读取失败：${esc(e?.message || "未知错误")}
        <button class="btn outline small" type="button" data-policy-retry>${ico("i-refresh")}重试</button></div>`;
    }
  }
}
