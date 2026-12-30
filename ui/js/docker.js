/* ==========================================================================
   Rustas · Docker view
   Containers, images, inspector, WebUI links, config backup.
   ========================================================================== */

import {
  $, $$, esc, ico, api, apiJSON, toast, state,
  portHint, openDialog, confirmDialog,
  PREVIEW_MODE,
} from "./core.js";
import { refreshNotif } from "./notifications.js";

let bound = false;
let loadSeq = 0;

/* preview.html 的本地演示数据（不触达后端）。 */
const PV_CONTAINERS = [
  { id: "pv-c-rustas", name: "rustas", image: "rustas:latest", state: "running", status: "Up 3 days" },
  { id: "pv-c-nginx", name: "nginx", image: "nginx:alpine", state: "running", status: "Up 2 hours" },
  { id: "pv-c-qb", name: "qbittorrent", image: "linuxserver/qbittorrent:latest", state: "exited", status: "Exited (0) 5 hours ago" },
  { id: "pv-c-jellyfin", name: "jellyfin", image: "jellyfin/jellyfin:latest", state: "running", status: "Up 1 day" },
  { id: "pv-c-syncthing", name: "syncthing", image: "syncthing/syncthing:latest", state: "running", status: "Up 12 hours" },
];
const PV_IMAGES = [
  { id: "pv-i-rustas", refs: "rustas:latest", used: true, size: "82.4 MB" },
  { id: "pv-i-nginx", refs: "nginx:alpine, nginx:latest", used: true, size: "42.6 MB" },
  { id: "pv-i-qb", refs: "linuxserver/qbittorrent:latest", used: true, size: "186 MB" },
  { id: "pv-i-jellyfin", refs: "jellyfin/jellyfin:latest", used: true, size: "420 MB" },
  { id: "pv-i-old", refs: "oldimage:1.0", used: false, size: "120 MB" },
];
const PV_WEBUI = [
  { container: "nginx", lan: "http://192.168.1.10:8080", wan: "", note: "管理面板" },
  { container: "qbittorrent", lan: "http://192.168.1.10:8081", wan: "", note: "下载管理" },
  { container: "jellyfin", lan: "http://192.168.1.10:8096", wan: "", note: "媒体中心" },
];
const PV_INSPECT = {
  "pv-c-rustas": {
    Name: "/rustas", Id: "pv-c-rustas", Created: "2026-01-01T00:00:00Z",
    State: { Status: "running", Running: true },
    Config: { Image: "rustas:latest", Cmd: ["rustas"], Env: ["TZ=Asia/Shanghai", "RUSTAS_VERSION=v0.12.2"] },
    HostConfig: { PortBindings: { "8084/tcp": [{ HostPort: "8084" }] }, Binds: ["/:/host", "rustas-data:/var/lib/rustas"], RestartPolicy: { Name: "unless-stopped" } },
    NetworkSettings: { Networks: { host: { IPAddress: "" } } },
    _rustas_size: "96.4 MB (virtual 180.2 MB)",
  },
  "pv-c-nginx": {
    Name: "/nginx", Id: "pv-c-nginx", Created: "2026-01-08T00:00:00Z",
    State: { Status: "running", Running: true },
    Config: { Image: "nginx:alpine", Cmd: ["nginx", "-g", "daemon off;"], Env: ["TZ=Asia/Shanghai"] },
    HostConfig: { PortBindings: { "80/tcp": [{ HostPort: "8080" }] }, Binds: ["/DATA/www:/usr/share/nginx/html"], RestartPolicy: { Name: "unless-stopped" } },
    NetworkSettings: { Networks: { bridge: { IPAddress: "172.17.0.3" } } },
    _rustas_size: "18.2 MB (virtual 74.0 MB)",
  },
  "pv-c-qb": {
    Name: "/qbittorrent", Id: "pv-c-qb", Created: "2026-01-05T00:00:00Z",
    State: { Status: "exited", Running: false },
    Config: { Image: "linuxserver/qbittorrent:latest", Cmd: ["/init"], Env: ["TZ=Asia/Shanghai", "PUID=1001", "PGID=1001"] },
    HostConfig: { PortBindings: { "8080/tcp": [{ HostPort: "8081" }] }, Binds: ["/DATA/downloads:/downloads"], RestartPolicy: { Name: "unless-stopped" } },
    NetworkSettings: { Networks: { bridge: { IPAddress: "" } } },
    _rustas_size: "42.8 MB (virtual 186 MB)",
  },
  "pv-c-jellyfin": {
    Name: "/jellyfin", Id: "pv-c-jellyfin", Created: "2026-01-02T00:00:00Z",
    State: { Status: "running", Running: true },
    Config: { Image: "jellyfin/jellyfin:latest", Cmd: ["/jellyfin/jellyfin"], Env: ["TZ=Asia/Shanghai"] },
    HostConfig: { PortBindings: { "8096/tcp": [{ HostPort: "8096" }] }, Binds: ["/DATA/media:/media"], RestartPolicy: { Name: "unless-stopped" } },
    NetworkSettings: { Networks: { bridge: { IPAddress: "172.17.0.4" } } },
    _rustas_size: "112 MB (virtual 420 MB)",
  },
  "pv-c-syncthing": {
    Name: "/syncthing", Id: "pv-c-syncthing", Created: "2026-01-03T00:00:00Z",
    State: { Status: "running", Running: true },
    Config: { Image: "syncthing/syncthing:latest", Cmd: ["/bin/syncthing"], Env: ["TZ=Asia/Shanghai"] },
    HostConfig: { PortBindings: { "8384/tcp": [{ HostPort: "8384" }], "22000/tcp": [{ HostPort: "22000" }] }, Binds: ["/DATA/sync:/var/syncthing"], RestartPolicy: { Name: "unless-stopped" } },
    NetworkSettings: { Networks: { host: { IPAddress: "" } } },
    _rustas_size: "38.6 MB (virtual 142 MB)",
  },
};

function pvInspectFor(id) {
  const c = PV_CONTAINERS.find((x) => x.id === id);
  if (!c) return null;
  if (PV_INSPECT[id]) {
    PV_INSPECT[id].Name = "/" + c.name;
    PV_INSPECT[id].State = { Status: c.state, Running: c.state === "running" };
    return PV_INSPECT[id];
  }
  return PV_INSPECT["pv-c-nginx"];
}
let containers = [];
let images = [];
let containersLoaded = false;
let imagesLoaded = false;
let activeTab = "containers";
let selectedId = null;
let inspectSeq = 0;
let backupBusy = false;
const actionBusy = new Set();

function isNarrow() {
  return window.matchMedia("(max-width: 1120px)").matches;
}

function showInspectorPane() {
  const split = $("#docker-split");
  if (split) split.classList.add("inspector-open");
  if (isNarrow()) $("#inspector-scrim")?.classList.add("show");
}

function emptyInspectorHtml() {
  return `<div class="insp-empty">
    <span class="empty-ico">${ico("i-container")}</span>
    <strong>选择容器查看详情</strong>
    <p>点击左侧任意容器行，查看镜像、状态、端口映射、挂载目录与启动命令。</p>
  </div>`;
}

function renderInspectorEmpty() {
  const body = $("#docker-inspector-body");
  if (body) body.innerHTML = emptyInspectorHtml();
}

function webuiFor(name) {
  return state.webuiCache && state.webuiCache[name] ? state.webuiCache[name] : null;
}

/* --------------------------------------------------------------------------
   Container list
   -------------------------------------------------------------------------- */
function containerStateClass(c) {
  const running = c.state === "running";
  return running ? "ok" : "off";
}

function containerRowHtml(c) {
  const running = c.state === "running";
  const selected = selectedId === c.id;
  const name = c.name || c.id;
  const webui = webuiFor(name);
  const hasWebui = !!(webui && (webui.lan || webui.wan));
  const id = esc(c.id);
  const statusText = c.status || c.state || "unknown";
  return `<div class="res-row container-grid container-row${selected ? " selected" : ""}" role="button" tabindex="0" data-container-id="${id}" aria-pressed="${selected ? "true" : "false"}">
    <div class="c-name">
      <button class="res-name-btn" type="button" data-container-name="${esc(name)}" title="${hasWebui ? "打开 WebUI" : "未配置 WebUI 地址，点击设置"}">
        <span class="res-ico${running ? " on" : ""}">${ico("i-container")}</span>
        <span class="res-name-text">${esc(name)}</span>
        ${hasWebui ? `<span class="chip brand webui" title="${esc(webui.lan || webui.wan || "")}">${ico("i-globe")}WebUI</span>` : ""}
      </button>
      <button class="icon-btn small res-gear" type="button" data-edit-webui="${esc(name)}" title="编辑 WebUI 地址" aria-label="编辑 ${esc(name)} 的 WebUI 地址">${ico("i-settings", "ico-sm")}</button>
    </div>
    <span class="c-image" title="${esc(c.image || "")}">${esc(c.image || "-")}</span>
    <span class="c-state"><span class="state-chip ${running ? "ok" : "off"}"><span class="dot"></span>${esc(statusText)}</span></span>
    <div class="c-actions res-actions">
      <button class="btn small tonal res-action-primary" type="button" data-container-act="${running ? "stop" : "start"}" data-id="${id}">${ico(running ? "i-stop" : "i-play", "ico-sm")}${running ? "停止" : "启动"}</button>
      <button class="btn small ghost" type="button" data-container-act="restart" data-id="${id}">${ico("i-restart", "ico-sm")}重启</button>
      <button class="btn small ghost" type="button" data-container-act="inspect" data-id="${id}">${ico("i-info", "ico-sm")}详情</button>
      <button class="btn small ghost" type="button" data-container-act="update" data-id="${id}">${ico("i-upgrade", "ico-sm")}升级</button>
      <button class="btn small ghost" type="button" data-container-act="open" data-id="${id}">${ico("i-external", "ico-sm")}打开</button>
      <button class="btn small danger" type="button" data-container-act="delete" data-id="${id}">${ico("i-trash", "ico-sm")}删除</button>
    </div>
  </div>`;
}

function renderContainers() {
  const host = $("#docker-containers-list");
  const count = $("#docker-count-containers");
  if (count) count.textContent = containersLoaded ? String(containers.length) : "–";
  if (!host) return;
  if (!containers.length) {
    host.innerHTML = `<div class="resource-list">
      <div class="res-msg">
        <span class="empty-ico">${ico("i-container")}</span>
        <strong>暂无容器</strong>
        <span>Docker 中还没有容器。可在宿主机用 <code>docker run</code> 或 compose 创建后刷新。</span>
        <button class="btn outline small" type="button" data-docker-act="refresh">${ico("i-refresh")}刷新</button>
      </div>
    </div>`;
    return;
  }
  host.innerHTML = `<div class="resource-list">
    <div class="res-head container-grid">
      <span class="h-name">名称</span>
      <span class="h-image">镜像</span>
      <span class="h-state">状态</span>
      <span class="h-actions">操作</span>
    </div>
    ${containers.map(containerRowHtml).join("")}
  </div>`;
}

function renderContainerError(message) {
  const host = $("#docker-containers-list");
  const count = $("#docker-count-containers");
  if (count) count.textContent = "–";
  containers = [];
  containersLoaded = false;
  if (selectedId) {
    selectedId = null;
    renderInspectorEmpty();
  }
  if (!host) return;
  host.innerHTML = `<div class="resource-list">
    <div class="res-msg error">
      <span class="empty-ico">${ico("i-warning")}</span>
      <strong>无法读取容器</strong>
      <span>${esc(message || "Docker 服务不可用")}</span>
      <button class="btn outline small" type="button" data-docker-act="retry-containers">${ico("i-refresh")}重试</button>
    </div>
  </div>`;
}

/* --------------------------------------------------------------------------
   Image list
   -------------------------------------------------------------------------- */
function imageRowHtml(img) {
  const used = !!img.used;
  const id = esc(img.id);
  return `<div class="res-row image-grid" data-image-id="${id}">
    <span class="i-refs">${esc(img.refs || "(无标签)")}</span>
    <span class="i-size">${esc(img.size || "-")}</span>
    <span class="i-used"><span class="chip ${used ? "ok" : "neutral"}">${used ? "使用中" : "未使用"}</span></span>
    <span class="i-actions">
      ${used ? "" : `<button class="btn small danger" type="button" data-image-delete="${id}">${ico("i-trash", "ico-sm")}删除</button>`}
    </span>
  </div>`;
}

function renderImages() {
  const host = $("#docker-images-list");
  const count = $("#docker-count-images");
  if (count) count.textContent = imagesLoaded ? String(images.length) : "–";
  if (!host) return;
  if (!images.length) {
    host.innerHTML = `<div class="resource-list">
      <div class="res-msg">
        <span class="empty-ico">${ico("i-layers")}</span>
        <strong>暂无镜像</strong>
        <span>本机还没有可列出的 Docker 镜像。</span>
        <button class="btn outline small" type="button" data-docker-act="refresh">${ico("i-refresh")}刷新</button>
      </div>
    </div>`;
    return;
  }
  host.innerHTML = `<div class="resource-list">
    <div class="res-head image-grid">
      <span class="h-refs">仓库 / 标签</span>
      <span class="h-size">大小</span>
      <span class="h-used">使用状态</span>
      <span class="h-actions">操作</span>
    </div>
    ${images.map(imageRowHtml).join("")}
  </div>`;
}

function renderImageError(message) {
  const host = $("#docker-images-list");
  const count = $("#docker-count-images");
  if (count) count.textContent = "–";
  images = [];
  imagesLoaded = false;
  if (!host) return;
  host.innerHTML = `<div class="resource-list">
    <div class="res-msg error">
      <span class="empty-ico">${ico("i-warning")}</span>
      <strong>无法读取镜像</strong>
      <span>${esc(message || "Docker 服务不可用")}</span>
      <button class="btn outline small" type="button" data-docker-act="retry-images">${ico("i-refresh")}重试</button>
    </div>
  </div>`;
}

/* --------------------------------------------------------------------------
   Loading
   -------------------------------------------------------------------------- */
function showInitialLoading() {
  const ch = $("#docker-containers-list");
  const ih = $("#docker-images-list");
  if (ch && !containersLoaded) {
    ch.innerHTML = `<div class="resource-list"><div class="res-msg"><span class="spinner"></span><span>正在读取容器…</span></div></div>`;
  }
  if (ih && !imagesLoaded) {
    ih.innerHTML = `<div class="resource-list"><div class="res-msg"><span class="spinner"></span><span>正在读取镜像…</span></div></div>`;
  }
}

function renderDockerAlert(errors) {
  const host = $("#docker-alert");
  if (!host) return;
  if (!errors.length) {
    host.innerHTML = "";
    return;
  }
  const first = errors[0];
  const title = errors.length >= 2 ? "无法访问 Docker 服务" : "部分 Docker 数据读取失败";
  host.innerHTML = `<div class="infobar danger">
    ${ico("i-warning")}
    <div class="ib-main">
      <div class="ib-title">${esc(title)}</div>
      <div class="ib-desc">${esc(first)}</div>
      <div class="ib-actions">
        <button class="btn outline small" type="button" data-docker-act="refresh">${ico("i-refresh")}重试</button>
      </div>
    </div>
  </div>`;
}

async function loadDocker({ spin = false } = {}) {
  const my = ++loadSeq;
  const refreshBtn = $("#docker-refresh");
  if (spin && refreshBtn) refreshBtn.disabled = true;
  showInitialLoading();
  const cRes = PREVIEW_MODE ? { status: "fulfilled", value: PV_CONTAINERS } : await api("/v1/docker/containers").then((value) => ({ status: "fulfilled", value }), (reason) => ({ status: "rejected", reason }));
  const iRes = PREVIEW_MODE ? { status: "fulfilled", value: PV_IMAGES } : await api("/v1/docker/images").then((value) => ({ status: "fulfilled", value }), (reason) => ({ status: "rejected", reason }));
  const wRes = PREVIEW_MODE ? { status: "fulfilled", value: PV_WEBUI } : await api("/v1/webui").then((value) => ({ status: "fulfilled", value }), (reason) => ({ status: "rejected", reason }));
  if (my !== loadSeq) return;
  if (refreshBtn) refreshBtn.disabled = false;

  if (wRes.status === "fulfilled") {
    const next = {};
    (Array.isArray(wRes.value) ? wRes.value : []).forEach((e) => {
      if (e && e.container && ((e.lan && e.lan.trim()) || (e.wan && e.wan.trim()))) next[e.container] = e;
    });
    state.webuiCache = next;
  }

  const errors = [];
  if (cRes.status === "fulfilled") {
    containers = Array.isArray(cRes.value) ? cRes.value : [];
    containersLoaded = true;
    if (selectedId && !containers.some((c) => c.id === selectedId)) {
      selectedId = null;
      inspectSeq++;
      renderInspectorEmpty();
    }
    renderContainers();
  } else {
    const msg = cRes.reason?.message || "请求失败";
    errors.push("容器：" + msg);
    renderContainerError(msg);
  }

  if (iRes.status === "fulfilled") {
    images = Array.isArray(iRes.value) ? iRes.value : [];
    imagesLoaded = true;
    renderImages();
  } else {
    const msg = iRes.reason?.message || "请求失败";
    errors.push("镜像：" + msg);
    renderImageError(msg);
  }
  renderDockerAlert(errors);
}

/* --------------------------------------------------------------------------
   Tabs
   -------------------------------------------------------------------------- */
function setDockerTab(tab) {
  activeTab = tab === "images" ? "images" : "containers";
  $$("[data-docker-tab]").forEach((b) => {
    const on = b.dataset.dockerTab === activeTab;
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", String(on));
  });
  const cp = $("#docker-panel-containers");
  const ip = $("#docker-panel-images");
  if (cp) cp.classList.toggle("hidden", activeTab !== "containers");
  if (ip) ip.classList.toggle("hidden", activeTab !== "images");
}

/* --------------------------------------------------------------------------
   Inspector
   -------------------------------------------------------------------------- */
function detailRow(k, v) {
  return `<div class="k">${esc(k)}</div><div class="v">${v}</div>`;
}

function renderInspect(data) {
  const body = $("#docker-inspector-body");
  if (!body) return;
  const c = data || {};
  const cfg = c.Config || {};
  const hostc = c.HostConfig || {};
  const net = c.NetworkSettings || {};
  const name = (c.Name || "").replace(/^\//, "") || cfg.Hostname || "-";
  const running = c.State && (c.State.Running || c.State.Status === "running");

  let netMode = "bridge";
  let ip = "-";
  const rawMode = hostc.NetworkMode;
  if (rawMode && rawMode !== "default") netMode = String(rawMode);
  if (net.Networks && typeof net.Networks === "object") {
    Object.keys(net.Networks).forEach((n) => {
      const v = net.Networks[n];
      if (v && v.IPAddress) {
        if (!hostc.NetworkMode || hostc.NetworkMode === "default") netMode = String(n);
        ip = String(v.IPAddress);
      }
    });
  }
  if (netMode === "host") ip = "（与宿主机相同）";

  const rows = [];
  rows.push(detailRow("名称", esc(name)));
  rows.push(detailRow("镜像", esc(cfg.Image || "-")));
  rows.push(detailRow("状态", esc(c.State && c.State.Status ? c.State.Status : "-")));
  if (c._rustas_size) {
    rows.push(detailRow("占用空间", esc(String(c._rustas_size).replace("(virtual", "· 虚拟 ("))));
  }
  rows.push(detailRow("网络模式", esc(netMode)));
  rows.push(detailRow("IP 地址", esc(ip)));

  const ports = [];
  if (hostc.PortBindings && typeof hostc.PortBindings === "object") {
    Object.keys(hostc.PortBindings).forEach((k) => {
      const arr = hostc.PortBindings[k];
      if (arr && arr[0] && arr[0].HostPort) {
        const proto = k.includes("/") ? k.split("/")[1] : "tcp";
        const hint = portHint(`${arr[0].HostPort}/${proto}`);
        ports.push(`<div class="port-line"><span>外部 ${esc(arr[0].HostPort)} → 内部 ${esc(k)} (${esc(proto)})</span>${hint ? `<span class="sw-port"><i class="sw-ph">${esc(hint)}</i></span>` : ""}</div>`);
      }
    });
  }
  rows.push(detailRow("端口映射", ports.length ? ports.join("") : `<span class="muted">无显式映射</span>`));

  const binds = Array.isArray(hostc.Binds) ? hostc.Binds : [];
  rows.push(detailRow("文件夹映射", binds.length ? binds.map((b) => `<div>${esc(b)}</div>`).join("") : `<span class="muted">无</span>`));
  rows.push(detailRow("重启策略", esc((hostc.RestartPolicy && hostc.RestartPolicy.Name) || "no")));
  rows.push(detailRow("创建时间", esc(String(c.Created || "-").replace("T", " ").slice(0, 19))));

  let cmd = "";
  if (Array.isArray(cfg.Cmd)) cmd = cfg.Cmd.join(" ");
  else if (typeof cfg.Cmd === "string") cmd = cfg.Cmd;
  if (cmd) rows.push(detailRow("启动命令", esc(cmd)));

  body.innerHTML = `
    <div class="insp-hero">
      <span class="insp-icon" data-zone="${running ? "data" : "protected"}" data-type="container">${ico("i-container")}</span>
      <div class="insp-hero-main">
        <div class="insp-name">${esc(name)}</div>
        <div class="insp-path">${esc(c.Image || cfg.Image || "")}</div>
        <div class="insp-tags">
          <span class="chip ${running ? "ok" : "neutral"}">${esc(c.State && c.State.Status ? c.State.Status : "unknown")}</span>
          ${c._rustas_size ? `<span class="chip neutral">${ico("i-layers")}${esc(String(c._rustas_size).replace("(virtual", "· 虚拟 ("))}</span>` : ""}
        </div>
      </div>
    </div>
    <div class="insp-section">
      <div class="insp-section-title">运行信息</div>
      <div class="detail-grid">${rows.join("")}</div>
    </div>
    ${ports.length ? `<div class="insp-note">${ico("i-info")} 如需修改外部端口：重建容器时用 <code>-p 新端口:内部端口</code> 即可（内部端口固定，外部端口可自定义）。</div>` : ""}
  `;
}

async function inspectContainer(id, { openPane = true } = {}) {
  if (!id) return;
  selectedId = id;
  $$("#docker-containers-list .container-row").forEach((row) => {
    const on = row.dataset.containerId === id;
    row.classList.toggle("selected", on);
    row.setAttribute("aria-pressed", String(on));
  });
  const body = $("#docker-inspector-body");
  if (body) body.innerHTML = `<div class="insp-loading"><span class="spinner"></span>正在读取容器详情…</div>`;
  if (openPane) showInspectorPane();
  const my = ++inspectSeq;
  try {
    const data = PREVIEW_MODE
      ? pvInspectFor(id)
      : await api(`/v1/docker/containers/${encodeURIComponent(id)}/inspect`);
    if (my !== inspectSeq) return;
    if (!data) throw new Error("容器不存在");
    renderInspect(data);
  } catch (e) {
    if (my !== inspectSeq) return;
    if (body) body.innerHTML = `<div class="insp-error">读取容器详情失败：${esc(e?.message || "未知错误")}</div>`;
  }
}

/* --------------------------------------------------------------------------
   Container actions
   -------------------------------------------------------------------------- */
function findContainer(id) {
  return containers.find((c) => c.id === id) || null;
}

async function actContainer(id, act, btn) {
  const key = `${id}:${act}`;
  if (actionBusy.has(key)) return;
  actionBusy.add(key);
  if (btn) btn.classList.add("loading");
  try {
    if (PREVIEW_MODE) {
      const c = PV_CONTAINERS.find((x) => x.id === id);
      if (c) {
        if (act === "stop") { c.state = "exited"; c.status = "Exited (0) just now"; }
        else if (act === "start" || act === "restart") { c.state = "running"; c.status = "Up just now"; }
      }
    } else {
      await api(`/v1/docker/containers/${encodeURIComponent(id)}/${act}`, { method: "POST" });
    }
    const actNames = { start: "启动", stop: "停止", restart: "重启" };
    toast((actNames[act] || act) + "成功", "ok");
    await loadDocker();
  } catch (e) {
    toast(e?.message || `${act} 失败`, "err");
  } finally {
    actionBusy.delete(key);
    if (btn) btn.classList.remove("loading");
  }
}

async function deleteContainer(c) {
  const name = c.name || c.id;
  const ok = await confirmDialog({
    title: "删除容器",
    message: `确定删除容器「${name}」？`,
    detail: "仅删除容器本身及其容器内可写层数据；挂载的宿主目录（bind mount）与命名数据卷不会被删除，数据原地保留。运行中的容器会先停止。",
    confirmText: "删除容器",
    cancelText: "取消",
    danger: true,
    icon: "i-trash",
  });
  if (!ok) return;
  toast("正在删除容器（运行中会先停止）…");
  try {
    if (PREVIEW_MODE) {
      const idx = PV_CONTAINERS.findIndex((x) => x.id === c.id);
      if (idx >= 0) PV_CONTAINERS.splice(idx, 1);
    } else {
      await api(`/v1/docker/containers/${encodeURIComponent(c.id)}/delete`, { method: "POST" });
    }
    toast("容器已删除；宿主目录数据已保留", "ok");
    if (selectedId === c.id) {
      selectedId = null;
      inspectSeq++;
      renderInspectorEmpty();
    }
    await loadDocker();
  } catch (e) {
    toast(e?.message || "删除失败", "err");
  }
}

async function updateContainer(c) {
  const name = c.name || c.id;
  const isSelf = /^rustas/i.test(name);
  const message = isSelf
    ? "这是 rustas 自身。将通过 Watchtower 拉取最新镜像并重建本容器：升级过程中【页面会失去连接】并在容器重建时自动断开，属正常现象——等待约 10 秒后刷新页面即可使用新版本。若新版本无法启动，可在 T4 上把运行命令中的版本标签换回旧版即可回滚。确定继续？"
    : "将通过 Watchtower 拉取该容器镜像的最新版本并按原配置重建（CLI 与 compose 部署的容器均适用）。升级期间服务会短暂中断；挂载了卷/目录的数据不受影响，未挂载的容器内数据会丢失。确定继续？";
  const ok = await confirmDialog({
    title: isSelf ? "升级 rustas 自身" : "升级容器",
    message,
    detail: isSelf
      ? "升级期间页面断开属正常现象；等待约 10 秒后刷新页面。"
      : "拉取镜像可能需要几分钟，请勿重复提交。",
    confirmText: "开始升级",
    cancelText: "取消",
    danger: true,
    icon: "i-upgrade",
    wide: true,
  });
  if (!ok) return;
  toast(isSelf ? "正在升级 rustas 自身，页面即将断开，请稍候约 10 秒后刷新..." : "升级中，拉取镜像可能需要几分钟...");
  try {
    const d = PREVIEW_MODE
      ? { name: c.name, log: "pulled（样板间演示）" }
      : await api(`/v1/docker/containers/${encodeURIComponent(c.id)}/update`, { method: "POST" });
    toast(`升级完成：${(d && d.log) || "done"}`, "ok");
    loadDocker();
  } catch (e) {
    toast(isSelf ? "连接已断开（升级进行中），请约 10 秒后刷新页面" : (e?.message || "升级失败"), "err");
  }
}

/* --------------------------------------------------------------------------
   WebUI configuration & navigation
   -------------------------------------------------------------------------- */
function openWebUiEditor(name) {
  const m = webuiFor(name) || { lan: "", wan: "", note: "" };
  openDialog({
    title: `WebUI 地址 · ${name}`,
    icon: "i-globe",
    wide: true,
    bodyHtml: `<p>配置后点击容器名称即可打开 WebUI。内网地址会先探测 1.5 秒，不可达时自动回退到外网地址。</p>
      <div class="field">
        <label for="wu-lan">内网地址（局域网优先使用，可留空）</label>
        <input id="wu-lan" class="input" type="url" placeholder="http://192.168.1.100:8080" value="${esc(m.lan || "")}" autocomplete="off" spellcheck="false" autofocus>
      </div>
      <div class="field">
        <label for="wu-wan">外网 / 域名地址（内网不通时使用，可留空）</label>
        <input id="wu-wan" class="input" type="url" placeholder="https://qb.example.org" value="${esc(m.wan || "")}" autocomplete="off" spellcheck="false">
      </div>
      <div class="field">
        <label for="wu-note">备注（可选）</label>
        <input id="wu-note" class="input" type="text" maxlength="120" placeholder="例如：qBittorrent 下载管理" value="${esc(m.note || "")}" autocomplete="off">
      </div>
      <div class="dialog-note">${ico("i-info")}<span>两个地址都留空并保存 = 清除该容器的跳转配置。配置保存在 rustas 数据卷里，重启不丢。</span></div>`,
    actions: [
      { label: "取消", kind: "ghost", value: null },
      {
        label: "保存",
        kind: "primary",
        icon: "i-check",
        onClick: async (ctx) => {
          const lan = ($("#wu-lan", ctx.dialogEl)?.value || "").trim().replace(/\/+$/, "");
          const wan = ($("#wu-wan", ctx.dialogEl)?.value || "").trim().replace(/\/+$/, "");
          const note = ($("#wu-note", ctx.dialogEl)?.value || "").trim();
          for (const u of [lan, wan]) {
            if (!u) continue;
            if (!/^https?:\/\//.test(u)) throw new Error("地址必须以 http:// 或 https:// 开头");
            try { new URL(u); } catch (e) { throw new Error("请输入有效的 URL，例如 http://192.168.1.100:8080"); }
          }
          ctx.setBusy(ctx.button, true);
          ctx.setError("");
          let e;
          try {
            if (PREVIEW_MODE) {
              PV_WEBUI = PV_WEBUI.filter((x) => x.container !== name);
              if (lan || wan) PV_WEBUI.push({ container: name, lan, wan, note });
              e = { container: name, lan, wan, note };
            } else {
              e = await apiJSON(`/v1/webui/${encodeURIComponent(name)}`, "POST", { lan, wan, note });
            }
          } catch (err) {
            ctx.setError("保存失败：" + (err?.message || "未知错误"));
            return false;
          } finally {
            ctx.setBusy(ctx.button, false);
          }
          const hasUrl = !!(e && (e.lan || e.wan));
          if (hasUrl) state.webuiCache[name] = e;
          else delete state.webuiCache[name];
          toast(hasUrl ? "WebUI 地址已保存" : `已清除 ${name} 的 WebUI 配置`, "ok");
          loadDocker();
          return true;
        },
      },
    ],
    onMount(ctx) {
      const inputs = $$("input", ctx.dialogEl);
      inputs.forEach((input) => input.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") {
          ev.preventDefault();
          ctx.buttons[1]?.click();
        }
      }));
    },
  });
}

function pingUrl(url, ms) {
  return new Promise((resolve) => {
    const ctl = new AbortController();
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => {
      try { ctl.abort(); } catch (e) {}
      done(false);
    }, ms);
    fetch(url, { mode: "no-cors", signal: ctl.signal })
      .then(() => done(true))
      .catch(() => done(false));
  });
}

function clickContainerName(name) {
  if (!name) return;
  const m = webuiFor(name);
  if (!m || (!m.lan && !m.wan)) {
    openWebUiEditor(name);
    return;
  }
  if (!m.lan) {
    window.open(m.wan, "_blank", "noopener");
    return;
  }
  const tab = window.open("about:blank", "_blank");
  let done = false;
  const go = (url) => {
    if (done || !url) return;
    done = true;
    try {
      if (tab) tab.location.href = url;
      else window.open(url, "_blank");
    } catch (e) {
      window.open(url, "_blank");
    }
  };
  pingUrl(m.lan, 1500).then((ok) => go(ok ? m.lan : (m.wan || m.lan)));
}

/* --------------------------------------------------------------------------
   Backup & image deletion
   -------------------------------------------------------------------------- */
async function backupConfigs() {
  if (backupBusy) return;
  const ok = await confirmDialog({
    title: "备份容器配置",
    message: "备份全部容器的配置？",
    detail: "将导出容器 inspect JSON 等配置并打包到 rustas 数据卷；不包含挂载目录与数据卷中的业务数据。备份完成后会在通知中心留档。",
    confirmText: "开始备份",
    cancelText: "取消",
    icon: "i-archive",
  });
  if (!ok) return;
  backupBusy = true;
  const btn = $("#docker-backup");
  const label = $("#docker-backup-label");
  if (btn) btn.classList.add("loading");
  if (label) label.textContent = "备份中…";
  try {
    const d = PREVIEW_MODE
      ? { path: "/var/lib/rustas/backups/docker-preview.tar.gz", containers: PV_CONTAINERS.length, size: 135680, at: Math.floor(Date.now() / 1000) }
      : await api("/v1/docker/backup", { method: "POST" });
    toast(`备份完成：${d?.path || ""}（样板间演示）`, "ok");
    if (!PREVIEW_MODE) refreshNotif();
  } catch (e) {
    toast("备份失败：" + (e?.message || "未知错误"), "err");
  } finally {
    backupBusy = false;
    if (btn) btn.classList.remove("loading");
    if (label) label.textContent = "备份配置";
  }
}

async function deleteImage(img) {
  const refs = img.refs || img.id;
  const ok = await confirmDialog({
    title: "删除镜像",
    message: `确定删除镜像 ${refs} ？`,
    detail: "该镜像的所有标签（如 v0.9 / latest）将一并删除；不会影响正在运行的容器。",
    confirmText: "删除镜像",
    cancelText: "取消",
    danger: true,
    icon: "i-layers",
  });
  if (!ok) return;
  try {
    if (PREVIEW_MODE) {
      const idx = PV_IMAGES.findIndex((x) => x.id === img.id);
      if (idx >= 0) PV_IMAGES.splice(idx, 1);
    } else {
      await api(`/v1/docker/images/${encodeURIComponent(img.id)}`, { method: "DELETE" });
    }
    toast("镜像已删除", "ok");
    await loadDocker();
  } catch (e) {
    toast(e?.message || "删除镜像失败", "err");
  }
}

/* --------------------------------------------------------------------------
   Binds
   -------------------------------------------------------------------------- */
function toggleDockerInspector() {
  const split = $("#docker-split");
  if (!split) return;
  const open = !split.classList.contains("inspector-open");
  split.classList.toggle("inspector-open", open);
  const scrim = $("#inspector-scrim");
  if (scrim) scrim.classList.toggle("show", open && isNarrow());
}

function closeDockerInspector() {
  $("#docker-split")?.classList.remove("inspector-open");
  $("#inspector-scrim")?.classList.remove("show");
}

export function enterDocker() {
  loadDocker();
}

export function initDocker() {
  if (bound) return;
  bound = true;

  renderInspectorEmpty();
  setDockerTab("containers");

  $(".tablist[aria-label='Docker 资源']")?.addEventListener("click", (event) => {
    const tab = event.target.closest("[data-docker-tab]");
    if (tab) setDockerTab(tab.dataset.dockerTab);
  });

  $("#docker-refresh")?.addEventListener("click", () => loadDocker({ spin: true }));
  $("#docker-backup")?.addEventListener("click", backupConfigs);
  $("#docker-inspector-btn")?.addEventListener("click", toggleDockerInspector);
  $$("#view-docker [data-close-inspector]").forEach((btn) => btn.addEventListener("click", closeDockerInspector));

  $("#docker-containers-list")?.addEventListener("click", (event) => {
    const nameBtn = event.target.closest("[data-container-name]");
    if (nameBtn) {
      event.stopPropagation();
      clickContainerName(nameBtn.dataset.containerName);
      return;
    }
    const gear = event.target.closest("[data-edit-webui]");
    if (gear) {
      event.stopPropagation();
      openWebUiEditor(gear.dataset.editWebui);
      return;
    }
    const actBtn = event.target.closest("[data-container-act]");
    if (actBtn) {
      event.stopPropagation();
      const id = actBtn.dataset.id;
      const c = findContainer(id);
      const act = actBtn.dataset.containerAct;
      if (act === "start" || act === "stop" || act === "restart") {
        actContainer(id, act, actBtn);
      } else if (act === "inspect") {
        inspectContainer(id);
      } else if (act === "update") {
        if (c) updateContainer(c);
      } else if (act === "open") {
        if (c) clickContainerName(c.name);
      } else if (act === "delete") {
        if (c) deleteContainer(c);
      }
      return;
    }
    const action = event.target.closest("[data-docker-act]");
    if (action) {
      const a = action.dataset.dockerAct;
      if (a === "refresh" || a === "retry-containers") loadDocker({ spin: true });
      return;
    }
    const row = event.target.closest(".container-row");
    if (row) inspectContainer(row.dataset.containerId);
  });

  $("#docker-containers-list")?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const row = event.target.closest(".container-row");
    if (!row || event.target !== row) return;
    event.preventDefault();
    inspectContainer(row.dataset.containerId);
  });

  $("#docker-images-list")?.addEventListener("click", (event) => {
    const del = event.target.closest("[data-image-delete]");
    if (del) {
      const img = images.find((x) => String(x.id) === del.dataset.imageDelete);
      if (img) deleteImage(img);
      return;
    }
    const action = event.target.closest("[data-docker-act]");
    if (action) {
      const a = action.dataset.dockerAct;
      if (a === "refresh" || a === "retry-images") loadDocker({ spin: true });
    }
  });
}
