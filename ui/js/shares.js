/* ==========================================================================
   Rustas · Shares view (Samba + WebDAV)
   ========================================================================== */

import {
  $, $$, esc, ico, api, apiJSON, toast, state, baseName, navigate,
  openDialog, confirmDialog, bindPasswordToggles, copyText,
  PREVIEW_MODE,
} from "./core.js";

let bound = false;
let loadSeq = 0;

/* preview.html 的本地演示数据（不触达后端）。 */
const PV_SHARES = [
  { id: "pv-sh-docs", name: "docs", path: "/docs", anonymous: false, protocol: "smb" },
  { id: "pv-sh-media", name: "media", path: "/media", anonymous: false, protocol: "webdav" },
];
const PV_SHARE_STATUS = {
  smbd_running: true, apache_running: true,
  smb_account_ready: true, dav_account_ready: true, share_user: "admin", need_init: false,
};

export function protoOf(share) {
  return String(share?.protocol || "smb").toLowerCase() === "webdav" ? "webdav" : "smb";
}

/** All shares pointing at a directory (one per protocol). */
export function sharesAt(path) {
  const list = state.sharesList || [];
  const hit = list.filter((x) => x && x.path === path);
  if (hit.length) return hit;
  const one = state.sharesMap[path];
  return one ? [one] : [];
}

/** Per-protocol lookup for one directory: { smb, webdav }. */
export function shareByProto(path) {
  const out = { smb: null, webdav: null };
  sharesAt(path).forEach((s) => { out[protoOf(s)] = s; });
  return out;
}

function updateSharesMap(list) {
  const next = {};
  (list || []).forEach((s) => {
    if (s && s.path) next[s.path] = s;
  });
  state.sharesMap = next;
  state.sharesList = (list || []).slice();
}

export async function loadSharesMap() {
  const list = PREVIEW_MODE ? PV_SHARES : await api("/v1/samba/shares");
  updateSharesMap(list || []);
  return list || [];
}

function statusTile({ icon, label, value, tone = "off", ok }) {
  const cls = tone === "ok" ? "ok" : tone === "warn" ? "warn" : tone === "brand" ? "brand" : "";
  const dotCls = ok ? "ok" : tone === "warn" ? "warn" : "off";
  return `<div class="status-tile">
    <span class="st-ico ${cls}">${ico(icon)}</span>
    <span class="st-main"><span class="st-label">${esc(label)}</span><span class="st-val">${esc(value)}</span></span>
    <span class="st-dot ${dotCls}" title="${ok ? "正常" : "需要注意"}"></span>
  </div>`;
}

function renderStatus(status) {
  const host = $("#shares-status-grid");
  if (!host) return;
  const st = status || {};
  host.innerHTML = [
    statusTile({
      icon: "i-folder-shared",
      label: "Samba · SMB 共享",
      value: st.smbd_running ? "服务运行中" : "服务未运行",
      tone: st.smbd_running ? "ok" : "warn",
      ok: !!st.smbd_running,
    }),
    statusTile({
      icon: "i-globe",
      label: "Apache · WebDAV",
      value: st.apache_running ? "服务运行中" : "服务未运行",
      tone: st.apache_running ? "ok" : "warn",
      ok: !!st.apache_running,
    }),
  ].join("");
}


function infobar(tone, icon, title, desc, actionHtml = "") {
  return `<div class="infobar ${tone}">
    ${ico(icon)}
    <div class="ib-main">
      <div class="ib-title">${esc(title)}</div>
      <div class="ib-desc">${esc(desc)}</div>
      ${actionHtml ? `<div class="ib-actions">${actionHtml}</div>` : ""}
    </div>
  </div>`;
}

function renderAlerts(status, list) {
  const host = $("#shares-alerts");
  if (!host) return;
  const st = status || {};
  const items = [];
  if (st.smbd_running === false) {
    items.push(
      infobar(
        "danger",
        "i-error",
        "Samba 服务未运行",
        "smbd 当前未运行，SMB 共享暂时不可用。请在宿主机检查 Samba 服务（systemctl status smbd）后点击刷新。"
      )
    );
  }
  if (st.apache_running === false) {
    items.push(
      infobar(
        "warning",
        "i-warning",
        "WebDAV 服务未运行",
        "Apache 当前未运行，/dav 路径的 WebDAV 共享暂时不可用。请检查宿主机 Apache 服务后刷新。"
      )
    );
  }
  const hasSmb = (list || []).some((s) => protoOf(s) === "smb");
  const hasDav = (list || []).some((s) => protoOf(s) === "webdav");
  if (hasSmb && st.smb_account_ready === false) {
    items.push(
      infobar(
        "warning",
        "i-warning",
        "SMB 共享凭据尚未同步",
        `SMB 连接使用 Rustas 登录账号 ${st.share_user || "admin"} 与登录密码。请退出后重新登录一次以同步 Samba 凭据；忘记密码可在宿主机执行 docker exec -it rustas rustas reset-password（会同时重置登录、SMB 与 WebDAV 密码）。`
      )
    );
  }
  if (hasDav && st.dav_account_ready === false) {
    items.push(
      infobar(
        "warning",
        "i-warning",
        "WebDAV 凭据尚未同步",
        "WebDAV 连接使用 Rustas 登录账号与登录密码。请退出后重新登录一次以同步 WebDAV 凭据；或在宿主机执行 docker exec -it rustas rustas reset-password。"
      )
    );
  }
  if (st.need_init) {
    items.push(
      infobar(
        "info",
        "i-info",
        "共享服务需要初始化",
        "Samba / WebDAV 配置尚未完成初始化。创建第一个共享时系统会自动写入所需配置；如仍不可用，请检查宿主机服务。"
      )
    );
  }
  host.innerHTML = items.join("");
}

function shareCard(s) {
  const name = s.name || baseName(s.path) || "共享";
  return `<article class="share-card" data-share-id="${esc(s.id)}">
    <div class="sc-head">
      <span class="sc-ico">${ico("i-folder-shared")}</span>
      <div class="sc-title">
        <div class="sc-name"><span>${esc(name)}</span></div>
        <div class="sc-path-row">
          <span class="sc-path" title="${esc(s.path || "")}">${esc(s.path || "")}</span>
          <button class="icon-btn small sc-copy" type="button" data-act="copy" title="复制路径" aria-label="复制共享路径">${ico("i-copy", "ico-sm")}</button>
        </div>
      </div>
    </div>
    <div class="sc-chips">
      ${protoOf(s) === "webdav"
        ? `<span class="chip neutral">${ico("i-globe")}WebDAV</span>`
        : `<span class="chip brand">${ico("i-folder-shared")}SMB</span>`}
    </div>
    <div class="sc-acts">
      <button class="btn tonal small" type="button" data-act="open">${ico("i-folder")}打开目录</button>
      <button class="btn danger small push-right" type="button" data-act="unshare">${ico("i-trash")}取消共享</button>
    </div>
  </article>`;
}

function sharesEmpty() {
  return `<div class="shares-empty empty-state card" style="padding:42px 24px">
    <span class="empty-ico">${ico("i-folder-shared")}</span>
    <strong>还没有共享目录</strong>
    <p>进入「文件」页打开要共享的文件夹，在目录菜单或右侧「共享」里选择「共享此目录（SMB）」或「共享此目录（WebDAV）」。每条共享只开放一种协议，同目录可分别共享两种。</p>
    <button class="btn primary" type="button" data-share-act="go-files">${ico("i-folder")}去文件页选择目录</button>
  </div>`;
}

function renderShares(list) {
  const host = $("#shares-list");
  if (!host) return;
  if (!list || !list.length) {
    host.innerHTML = sharesEmpty();
    return;
  }
  host.innerHTML = list.map(shareCard).join("");
}

function bindShareCardActions(host) {
  if (host.dataset.bound === "1") return;
  host.dataset.bound = "1";
  host.addEventListener("click", async (event) => {
    const btn = event.target.closest("[data-act]");
    const card = event.target.closest(".share-card");
    if (!btn || !card) return;
    const id = card.dataset.shareId;
    const share = (await getCurrentShares()).find((s) => String(s.id) === String(id));
    if (!share) {
      loadSharesView();
      return;
    }
    const act = btn.dataset.act;
    if (act === "copy") {
      copyText(share.path || "", "共享路径已复制");
    } else if (act === "open") {
      navigate("files", { path: share.path || "/" });
    } else if (act === "unshare") {
      const ok = await confirmDialog({
        title: "取消共享",
        message: `确定取消 ${protoOf(share) === "webdav" ? "WebDAV" : "SMB"} 共享「${share.name || share.path}」？\n\n取消后仅该协议的客户端无法继续访问此目录（另一协议的共享不受影响）；目录中的文件不会被删除。`,
        confirmText: "取消共享",
        cancelText: "保留共享",
        danger: true,
        icon: "i-share",
      });
      if (ok) await deleteShare(share, { fromShares: true });
    }
  });
}

async function getCurrentShares() {
  if (PREVIEW_MODE) return PV_SHARES.slice();
  try {
    return await api("/v1/samba/shares");
  } catch (e) {
    return [];
  }
}


/** Low-level share removal shared by Files and Shares views. */
export async function deleteShare(share, { fromShares = false } = {}) {
  if (!share) return false;
  try {
    if (PREVIEW_MODE) {
      const idx = PV_SHARES.findIndex((x) => String(x.id) === String(share.id));
      if (idx >= 0) PV_SHARES.splice(idx, 1);
    } else {
      await api(`/v1/samba/shares/${encodeURIComponent(share.id)}`, { method: "DELETE" });
    }
    try { await loadSharesMap(); } catch (e) {}
    toast("已取消共享：" + (share.name || share.path), "ok");
    if (fromShares) await loadSharesView();
    return true;
  } catch (e) {
    toast("取消共享失败：" + e.message, "err");
    return false;
  }
}

/** Create a single-protocol share for a data-zone directory.
 *  protocol: "smb" (default) | "webdav". Same directory may be shared once
 *  per protocol; names share one namespace across both protocols. */
export async function createShare(path, protocol = "smb") {
  const proto = String(protocol).toLowerCase() === "webdav" ? "webdav" : "smb";
  const pLabel = proto === "webdav" ? "WebDAV" : "SMB";
  const base = baseName(path) || "share";
  const existing = (PREVIEW_MODE ? PV_SHARES : (state.sharesList || [])).map((s) => s.name.toLowerCase());
  let name = base;
  if (existing.includes(name.toLowerCase())) {
    // the same directory already has the OTHER protocol → suffix the new one
    const suffix = proto === "webdav" ? "dav" : "smb";
    let k = 0;
    do { k += 1; name = `${base.slice(0, 32 - suffix.length - String(k).length)}${suffix}${k}`; }
    while (existing.includes(name.toLowerCase()));
  }
  try {
    if (PREVIEW_MODE) {
      if (!PV_SHARES.some((s) => s.path === path && protoOf(s) === proto)) {
        PV_SHARES.push({ id: "pv-sh-" + Date.now().toString(36), name, path, anonymous: false, protocol: proto });
      }
    } else {
      await apiJSON("/v1/samba/shares", "POST", { path, name, protocol: proto });
    }
    try { await loadSharesMap(); } catch (e) {}
    toast(`已通过 ${pLabel} 共享：${name}`, "ok");
    if (state.view === "shares") loadSharesView();
    return true;
  } catch (e) {
    toast(`${pLabel} 共享失败：${e.message}`, "err");
    return false;
  }
}

/** Files 视图共享标记/菜单变更后通知已打开的「已共享」页刷新。 */
export function notifySharesChanged() {
  if (state.view === "files" && state.filesTab === "shares") loadSharesView();
}

export async function loadSharesView({ spin = false } = {}) {
  const my = ++loadSeq;
  const refreshBtn = $("#shares-refresh");
  if (spin && refreshBtn) refreshBtn.disabled = true;
  if (!spin) {
    const statusHost = $("#shares-status-grid");
    if (statusHost && !statusHost.children.length) {
      statusHost.innerHTML = `<div class="loading-block" style="grid-column:1/-1;padding:12px 2px"><span class="spinner"></span>正在读取共享服务状态…</div>`;
    }
  }
  try {
    const [list, status] = PREVIEW_MODE
      ? [PV_SHARES.slice(), PV_SHARE_STATUS]
      : await Promise.all([api("/v1/samba/shares"), api("/v1/samba/shares/status")]);
    if (my !== loadSeq) return;
    const shares = Array.isArray(list) ? list : [];
    updateSharesMap(shares);
    renderStatus(status);
    renderAlerts(status, shares);
    renderShares(shares);
  } catch (e) {
    if (my !== loadSeq) return;
    const alerts = $("#shares-alerts");
    if (alerts) {
      alerts.innerHTML = infobar("danger", "i-error", "无法读取共享信息", e.message || "请求失败");
    }
    const host = $("#shares-list");
    if (host) {
      host.innerHTML = `<div class="shares-empty res-msg error">
        <span class="empty-ico">${ico("i-warning")}</span>
        <strong>共享列表加载失败</strong>
        <span>${esc(e.message || "未知错误")}</span>
        <button class="btn outline small" type="button" data-share-act="retry">${ico("i-refresh")}重试</button>
      </div>`;
    }
    const statusHost = $("#shares-status-grid");
    if (statusHost) statusHost.innerHTML = "";
  } finally {
    if (my === loadSeq && refreshBtn) refreshBtn.disabled = false;
  }
}

export function enterShares() {
  loadSharesView();
}

export function initShares() {
  if (bound) return;
  bound = true;
  const refresh = $("#shares-refresh");
  if (refresh) refresh.addEventListener("click", () => loadSharesView({ spin: true }));

  const host = $("#shares-list");
  if (host) bindShareCardActions(host);

  const sharesList = $("#shares-list");
  if (sharesList) {
    sharesList.addEventListener("click", (event) => {
      const btn = event.target.closest("[data-share-act]");
      if (!btn) return;
      if (btn.dataset.shareAct === "go-files") navigate("files", { path: "/" });
      if (btn.dataset.shareAct === "retry") loadSharesView();
    });
  }
}
