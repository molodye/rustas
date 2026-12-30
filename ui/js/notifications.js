/* ==========================================================================
   Rustas · Notification center
   SSE live stream, history drawer, crash alarm mode.
   ========================================================================== */

import {
  $, $$, esc, ico, api, apiJSON, toast, confirmDialog,
  fmtTimeShort, fmtEpoch, navigate, PREVIEW_MODE,
} from "./core.js";

let bound = false;
let running = false;
let generation = 0;
let events = [];
let unread = 0;
let es = null;
let retryTimer = null;
let mode = "list"; // list | detail | alert
let alertEvent = null;

/* preview.html 的本地演示通知（不触达后端）。 */
function pvSeedEvents() {
  const now = Math.floor(Date.now() / 1000);
  return [
    {
      id: "pv-n1", kind: "crash", target_kind: "container", target: "qbittorrent",
      title: "qbittorrent 容器意外停止", detail: ["退出码 137（可能被 OOM 或手动停止）", "可前往 Docker 页尝试启动"],
      ts: now - 120, read: false, count: 1,
    },
    {
      id: "pv-n2", kind: "recover", target_kind: "container", target: "nginx",
      title: "容器已恢复运行", detail: ["此前异常停止，现已自动恢复"],
      ts: now - 900, read: false, count: 1,
    },
    {
      id: "pv-n3", kind: "recover", target_kind: "system", target: "磁盘健康",
      title: "系统告警：CPU 温度偏高", detail: ["CPU 温度曾达到 86°C，回落后自动复位"],
      ts: now - 3600, read: true, count: 1,
    },
    {
      id: "pv-n4", kind: "recover", target_kind: "software", target: "samba",
      title: "软件配置已备份", detail: ["已打包 /etc/samba 下的配置文件到 rustas 数据卷"],
      ts: now - 7200, read: true, count: 1,
    },
    {
      id: "pv-n5", kind: "recover", target_kind: "container", target: "jellyfin",
      title: "容器已恢复运行", detail: ["此前异常停止"],
      ts: now - 86400, read: true, count: 2,
    },
  ];
}

function kindName(e) {
  if (e && e.target_kind === "container") return "容器";
  if (e && e.target_kind === "system") return "系统";
  return "软件";
}

function isDrawerOpen() {
  return !$("#notif-drawer")?.classList.contains("hidden");
}

function updateBell() {
  const badge = $("#notif-badge");
  if (!badge) return;
  if (unread > 0) {
    badge.textContent = unread > 9 ? "9+" : String(unread);
    badge.classList.remove("hidden");
  } else {
    badge.textContent = "0";
    badge.classList.add("hidden");
  }
  const btn = $("#notif-btn");
  if (btn) btn.setAttribute("aria-label", unread > 0 ? `打开通知中心（${unread} 条未读）` : "打开通知中心");
}

function recomputeUnread() {
  unread = events.filter((e) => !e.read).length;
  updateBell();
}

function upsertEvent(e) {
  if (!e) return;
  const i = events.findIndex((x) => String(x.id) === String(e.id));
  if (i >= 0) events[i] = { ...events[i], ...e };
  else events.unshift(e);
  recomputeUnread();
}

function setDrawerVisibility(show) {
  const drawer = $("#notif-drawer");
  const scrim = $("#notif-scrim");
  if (drawer) {
    drawer.classList.toggle("hidden", !show);
    drawer.setAttribute("aria-hidden", String(!show));
  }
  if (scrim) scrim.classList.toggle("hidden", !show);
  const btn = $("#notif-btn");
  if (btn) btn.setAttribute("aria-expanded", String(show));
}

function hideAlertActions() {
  const actions = $("#notif-alert-actions");
  if (actions) {
    actions.classList.add("hidden");
    actions.innerHTML = "";
  }
}

function setHeadActionsVisible(visible) {
  $("#notif-clear")?.classList.toggle("hidden", !visible);
  $("#notif-close")?.classList.toggle("hidden", !visible);
}

function closeNotifDrawer(force = false) {
  if (alertEvent && mode === "alert" && !force) return;
  const drawer = $("#notif-drawer");
  if (drawer) {
    drawer.classList.remove("alerting");
    drawer.classList.add("hidden");
    drawer.setAttribute("aria-hidden", "true");
  }
  const scrim = $("#notif-scrim");
  if (scrim) scrim.classList.add("hidden");
  hideAlertActions();
  setHeadActionsVisible(true);
  if (alertEvent && force) alertEvent = null;
  mode = "list";
  const btn = $("#notif-btn");
  if (btn) btn.setAttribute("aria-expanded", "false");
}

function renderListBody() {
  const body = $("#notif-body");
  if (!body) return;
  if (!events.length) {
    body.innerHTML = `<div class="nf-empty">暂无通知——软件与容器都在安静运行</div>`;
    return;
  }
  body.innerHTML = events.map((e) => {
    const crash = e.kind === "crash";
    const unreadDot = e.read ? "" : `<span class="nf-unread" title="未读"></span>`;
    const countChip = Number(e.count) > 1 ? ` <span class="chip brand">×${esc(e.count)}</span>` : "";
    return `<div class="nf-item" role="button" tabindex="0" data-notif-id="${esc(e.id)}">
      <span class="nf-ico ${crash ? "crash" : "recover"}">${ico(crash ? "i-warning" : "i-check-circle")}</span>
      <span class="nf-main">
        <span class="nf-title">${unreadDot}${esc(e.title || "通知")}${countChip}</span>
        <span class="nf-sub">${esc(kindName(e))} · ${esc(e.target || "-")}</span>
      </span>
      <span class="nf-time">${esc(fmtTimeShort(e.ts))}</span>
    </div>`;
  }).join("");
}

function setListChrome() {
  const drawer = $("#notif-drawer");
  if (drawer) drawer.classList.remove("alerting");
  $("#notif-back")?.classList.add("hidden");
  $("#notif-markread")?.classList.remove("hidden");
  setHeadActionsVisible(true);
  hideAlertActions();
  const heading = $("#notif-heading");
  if (heading) heading.textContent = "通知中心";
  const sub = $("#notif-sub");
  if (sub) sub.textContent = "服务异常与恢复记录";
}

function renderNotifList() {
  if (alertEvent && mode === "alert") return;
  mode = "list";
  setListChrome();
  renderListBody();
}

function openNotifList() {
  const drawer = $("#notif-drawer");
  if (!drawer) return;
  if (alertEvent && mode === "alert" && isDrawerOpen()) {
    // The crash alert must be acknowledged explicitly before returning to the list.
    return;
  }
  if (alertEvent && mode === "alert") {
    showNotifAlert(alertEvent);
    return;
  }
  if (PREVIEW_MODE && !events.length) {
    events = pvSeedEvents();
    recomputeUnread();
  }
  setDrawerVisibility(true);
  renderNotifList();
  if (!PREVIEW_MODE) refreshNotif();
}

/** preview.html 专用：直接打开通知列表（使用本地演示通知）。 */
export function openPreviewList() {
  events = pvSeedEvents();
  recomputeUnread();
  alertEvent = null;
  mode = "list";
  openNotifList();
}

/** preview.html 专用：直接演示 kind=crash 的阻断式报警。 */
export function openPreviewAlert() {
  events = pvSeedEvents();
  recomputeUnread();
  const crash = events.find((e) => e.kind === "crash") || events[0];
  showNotifAlert(crash);
}

function openNotifDetail(id) {
  const e = events.find((x) => String(x.id) === String(id));
  if (!e) return;
  mode = "detail";
  const drawer = $("#notif-drawer");
  if (drawer) drawer.classList.remove("alerting");
  setDrawerVisibility(true);
  $("#notif-back")?.classList.remove("hidden");
  $("#notif-markread")?.classList.add("hidden");
  setHeadActionsVisible(true);
  hideAlertActions();
  const heading = $("#notif-heading");
  if (heading) heading.textContent = e.title || "通知详情";
  const sub = $("#notif-sub");
  if (sub) sub.textContent = `${kindName(e)} · ${e.target || "-"}`;

  const crash = e.kind === "crash";
  const lines = (Array.isArray(e.detail) ? e.detail : []).map((l) => `<div class="nf-dline">${esc(l)}</div>`).join("");
  const jumpTarget = e.target_kind === "container" ? "docker" : e.target_kind === "software" ? "software" : "about";
  const jumpLabel = e.target_kind === "container" ? "前往 Docker 页查看" : e.target_kind === "software" ? "前往软件页查看" : "前往关于本机查看";
  const body = $("#notif-body");
  if (body) {
    body.innerHTML = `<div class="nf-detail">
      <div class="nf-item" style="cursor:default">
        <span class="nf-ico ${crash ? "crash" : "recover"}">${ico(crash ? "i-warning" : "i-check-circle")}</span>
        <span class="nf-main">
          <span class="nf-title">${esc(e.title || "通知")}${Number(e.count) > 1 ? ` <span class="chip brand">×${esc(e.count)}</span>` : ""}</span>
          <span class="nf-sub">${esc(kindName(e))} · 检测于 ${esc(fmtEpoch(e.ts, "—"))}</span>
        </span>
      </div>
      ${lines}
      <div class="nf-dline"><button class="btn tonal" type="button" data-notif-jump="${esc(jumpTarget)}">${ico("i-arrow-up")}${esc(jumpLabel)}</button></div>
    </div>`;
  }

  if (!e.read) {
    e.read = true;
    recomputeUnread();
    if (!PREVIEW_MODE) {
      apiJSON("/v1/notifications/read", "POST", { ids: [e.id] }).catch(() => {
        e.read = false;
        recomputeUnread();
      });
    }
  }
}

function showNotifAlert(e) {
  if (!e) return;
  alertEvent = e;
  mode = "alert";
  const drawer = $("#notif-drawer");
  if (!drawer) return;
  setDrawerVisibility(true);
  drawer.classList.add("alerting");
  $("#notif-back")?.classList.add("hidden");
  $("#notif-markread")?.classList.add("hidden");
  setHeadActionsVisible(false);
  const heading = $("#notif-heading");
  if (heading) heading.textContent = "意外停止";
  const sub = $("#notif-sub");
  if (sub) sub.textContent = "检测到服务异常停止，请确认后继续";

  const actions = $("#notif-alert-actions");
  if (actions) {
    actions.innerHTML = `<button class="btn primary" type="button" data-notif-ack>${ico("i-check")}知道了</button>`;
    actions.classList.remove("hidden");
  }

  const crash = e.kind === "crash";
  const lines = (Array.isArray(e.detail) ? e.detail : []).map((l) => `<div class="nf-dline">${esc(l)}</div>`).join("");
  const body = $("#notif-body");
  if (body) {
    body.innerHTML = `<div class="nf-item" style="cursor:default">
        <span class="nf-ico ${crash ? "crash" : "recover"}">${ico(crash ? "i-warning" : "i-check-circle")}</span>
        <span class="nf-main">
          <span class="nf-title">${esc(e.title || "服务意外停止")}</span>
          <span class="nf-sub">${esc(kindName(e))} · ${esc(e.target || "-")} · 检测于 ${esc(fmtTimeShort(e.ts))}</span>
        </span>
      </div>
      <div class="nf-detail">
        ${lines}
        <div class="nf-dline">时间：${esc(fmtEpoch(e.ts, "—"))}</div>
      </div>`;
  }
  const ack = actions?.querySelector("[data-notif-ack]");
  if (ack) {
    try { ack.focus({ preventScroll: true }); } catch (err) {}
  }
}

async function ackNotifAlert(btn) {
  const e = alertEvent;
  if (!e) {
    closeNotifDrawer(true);
    return;
  }
  if (btn) {
    btn.disabled = true;
    btn.classList.add("loading");
  }
  if (PREVIEW_MODE) {
    e.read = true;
    recomputeUnread();
    alertEvent = null;
    hideAlertActions();
    closeNotifDrawer(true);
    toast("已确认报警（样板间，仅本地状态变化）", "ok");
    return;
  }
  try {
    await apiJSON("/v1/notifications/read", "POST", { ids: [e.id] });
    e.read = true;
  } catch (err) {
    // Acknowledging locally still dismisses the blocking alert; the next refresh reconciles.
  } finally {
    recomputeUnread();
    alertEvent = null;
    hideAlertActions();
    closeNotifDrawer(true);
  }
  refreshNotif();
}

function jumpFromNotification(target) {
  closeNotifDrawer(true);
  if (target === "docker" || target === "software" || target === "about") navigate(target);
}

export async function refreshNotif() {
  if (PREVIEW_MODE) return;
  try {
    const d = await api("/v1/notifications");
    events = Array.isArray(d?.events) ? d.events : [];
    unread = Number.isFinite(Number(d?.unread)) ? Number(d.unread) : events.filter((e) => !e.read).length;
    updateBell();
    if (isDrawerOpen() && mode === "list") renderNotifList();
  } catch (e) {
    /* Silent: SSE or the next refresh will retry. */
  }
}

function connectStream(gen) {
  if (!running || gen !== generation) return;
  if (typeof window.EventSource === "undefined") return;
  if (es) {
    try { es.close(); } catch (e) {}
    es = null;
  }
  let stream;
  try {
    stream = new EventSource("/v1/notifications/stream");
  } catch (e) {
    return;
  }
  es = stream;
  stream.addEventListener("notif", (ev) => {
    if (gen !== generation) return;
    let e;
    try { e = JSON.parse(ev.data); } catch (err) { return; }
    if (!e) return;
    upsertEvent(e);
    if (e.kind === "crash") {
      showNotifAlert(e);
    } else if (isDrawerOpen() && mode === "list") {
      renderListBody();
    }
    refreshNotif();
  });
  stream.onerror = () => {
    try { stream.close(); } catch (e) {}
    if (es === stream) es = null;
    if (!running || gen !== generation) return;
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = setTimeout(() => connectStream(gen), 8000);
  };
}

export function initNotifications() {
  if (bound) return;
  bound = true;

  $("#notif-btn")?.addEventListener("click", (event) => {
    event.stopPropagation();
    openNotifList();
  });

  $("#notif-close")?.addEventListener("click", () => closeNotifDrawer());
  $("#notif-scrim")?.addEventListener("click", () => closeNotifDrawer());

  $("#notif-back")?.addEventListener("click", () => {
    if (alertEvent && mode === "alert") return;
    renderNotifList();
    refreshNotif();
  });

  $("#notif-markread")?.addEventListener("click", async () => {
    try {
      if (!PREVIEW_MODE) await apiJSON("/v1/notifications/read", "POST", {});
      events.forEach((e) => { e.read = true; });
      unread = 0;
      updateBell();
      if (mode === "list") renderListBody();
      toast("全部通知已标记为已读", "ok");
    } catch (e) {
      toast("标记已读失败：" + (e?.message || "未知错误"), "err");
    }
  });

  $("#notif-clear")?.addEventListener("click", async () => {
    const ok = await confirmDialog({
      title: "清空通知",
      message: "确定清空全部通知记录？",
      detail: "清空后无法恢复；所有历史通知与未处理报警都会被移除。",
      confirmText: "清空通知",
      cancelText: "取消",
      danger: true,
      icon: "i-trash",
    });
    if (!ok) return;
    try {
      if (!PREVIEW_MODE) await api("/v1/notifications/clear", { method: "POST" });
      events = [];
      unread = 0;
      if (alertEvent) alertEvent = null;
      updateBell();
      const drawer = $("#notif-drawer");
      if (drawer) drawer.classList.remove("alerting");
      hideAlertActions();
      if (isDrawerOpen()) {
        mode = "list";
        setListChrome();
        renderListBody();
      }
      toast("通知已清空", "ok");
      if (!PREVIEW_MODE) refreshNotif();
    } catch (e) {
      toast("清空失败：" + (e?.message || "未知错误"), "err");
    }
  });

  $("#notif-body")?.addEventListener("click", (event) => {
    if (alertEvent && mode === "alert") return;
    const jump = event.target.closest("[data-notif-jump]");
    if (jump) {
      jumpFromNotification(jump.dataset.notifJump);
      return;
    }
    const item = event.target.closest(".nf-item[data-notif-id]");
    if (item) openNotifDetail(item.dataset.notifId);
  });

  $("#notif-body")?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    if (alertEvent && mode === "alert") return;
    const item = event.target.closest(".nf-item[data-notif-id]");
    if (!item) return;
    event.preventDefault();
    openNotifDetail(item.dataset.notifId);
  });

  $("#notif-alert-actions")?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-notif-ack]");
    if (btn) ackNotifAlert(btn);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!isDrawerOpen()) return;
    if (alertEvent && mode === "alert") return;
    if (mode === "detail") {
      renderNotifList();
    } else {
      closeNotifDrawer(true);
    }
  });
}

export function startNotifications() {
  if (PREVIEW_MODE) {
    running = false;
    events = pvSeedEvents();
    recomputeUnread();
    return;
  }
  if (running) {
    refreshNotif();
    return;
  }
  running = true;
  const gen = ++generation;
  updateBell();
  refreshNotif();
  connectStream(gen);
}

export function stopNotifications() {
  running = false;
  generation++;
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  if (es) {
    try { es.close(); } catch (e) {}
    es = null;
  }
  alertEvent = null;
  mode = "list";
  setDrawerVisibility(false);
  const drawer = $("#notif-drawer");
  if (drawer) drawer.classList.remove("alerting");
  hideAlertActions();
  events = [];
  unread = 0;
  updateBell();
}
