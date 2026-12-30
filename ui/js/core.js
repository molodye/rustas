/* ==========================================================================
   Rustas · core utilities
   Shared state, API client, formatters, icons, dialogs, menus, theme.
   ========================================================================== */

export function $(sel, root = document) { return root.querySelector(sel); }
export function $$(sel, root = document) { return Array.from(root.querySelectorAll(sel)); }

export function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[c]));
}

export function ico(id, extra = "") {
  return `<svg class="ico${extra ? " " + extra : ""}" aria-hidden="true"><use href="#${id}"/></svg>`;
}

/** Shared cross-view UI state. */
export const state = {
  view: "files",
  filesTab: "browse",
  sharesMap: {},
  sharesList: [],
  webuiCache: {},
  about: null,
  hw: null,
  tempHist: [],
};

/* --------------------------------------------------------------------------
   Toast
   -------------------------------------------------------------------------- */
export const PREVIEW_MODE = (() => {
  try {
    return typeof document !== "undefined" && document.documentElement.classList.contains("preview-mode");
  } catch (e) {
    return false;
  }
})();

export function previewToast(message, type = "ok", duration = 3200) {
  if (typeof document === "undefined") return;
  let wrap = $("#preview-toast-wrap");
  if (!wrap) {
    wrap = document.createElement("div");
    wrap.id = "preview-toast-wrap";
    wrap.className = "preview-toast-wrap";
    wrap.setAttribute("aria-live", "polite");
    document.body.appendChild(wrap);
  }
  const el = document.createElement("div");
  el.className = "preview-toast" + (type ? " " + type : "");
  el.textContent = String(message ?? "");
  wrap.appendChild(el);
  window.setTimeout(() => el.remove(), Math.max(1400, duration));
}

export function toast(message, type = "", duration = 3400) {
  const host = $("#toast-container");
  if (!host) return;
  while (host.children.length >= 4) host.firstElementChild.remove();
  const el = document.createElement("div");
  el.className = "toast" + (type ? " " + type : "");
  el.textContent = String(message ?? "");
  host.appendChild(el);
  window.setTimeout(() => {
    el.classList.add("out");
    window.setTimeout(() => el.remove(), 200);
  }, Math.max(1200, duration));
}

/* --------------------------------------------------------------------------
   API
   -------------------------------------------------------------------------- */
let unauthorizedHandler = null;
let unauthorizedLock = 0;

export function setUnauthorizedHandler(fn) {
  unauthorizedHandler = fn;
}

function triggerUnauthorized(message) {
  const now = Date.now();
  if (now - unauthorizedLock < 1200) return;
  unauthorizedLock = now;
  if (typeof unauthorizedHandler === "function") unauthorizedHandler(message);
}

export async function api(url, options = {}) {
  let res;
  try {
    res = await fetch(url, options);
  } catch (e) {
    throw new Error("无法连接服务，请检查网络或容器状态");
  }
  let payload;
  try {
    payload = await res.json();
  } catch (e) {
    if (res.status === 401) {
      triggerUnauthorized("未登录");
      throw new Error("未登录");
    }
    throw new Error(`服务返回异常响应（HTTP ${res.status}）`);
  }
  const msg = typeof payload?.message === "string" ? payload.message : "";
  const credentialFailure = /未登录|会话已过期/.test(msg);
  if ((res.status === 401 || payload?.success === 401 || credentialFailure) && !/旧密码错误/.test(msg)) {
    triggerUnauthorized(msg || "未登录");
    const err = new Error(msg || "未登录");
    err.unauthorized = true;
    throw err;
  }
  if (payload?.success !== 200) {
    throw new Error(msg || `请求失败（${payload?.success ?? res.status}）`);
  }
  return payload.data;
}

export function apiJSON(url, method = "POST", data = {}) {
  return api(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

/* --------------------------------------------------------------------------
   Formatting helpers
   -------------------------------------------------------------------------- */
export function fmtSize(bytes) {
  const b = Number(bytes);
  if (!Number.isFinite(b) || b <= 0) return "0 B";
  if (b >= 1e12) return (b / 1e12).toFixed(2) + " TB";
  if (b >= 1e9) return (b / 1e9).toFixed(1) + " GB";
  if (b >= 1e6) return (b / 1e6).toFixed(1) + " MB";
  if (b >= 1e3) return (b / 1e3).toFixed(1) + " KB";
  return Math.round(b) + " B";
}

export function fmtRate(kb) {
  const n = Number(kb) || 0;
  if (n >= 1048576) return (n / 1048576).toFixed(1) + " GB/s";
  if (n >= 1024) return (n / 1024).toFixed(1) + " MB/s";
  return Math.max(0, n).toFixed(0) + " KB/s";
}

export function fmtUptime(seconds) {
  const s = Math.max(0, Number(seconds) || 0);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const out = [];
  if (d) out.push(d + " 天");
  if (h) out.push(h + " 小时");
  out.push(m + " 分钟");
  return out.join(" ");
}

function pad2(n) {
  return n < 10 ? "0" + n : String(n);
}

/** Format epoch seconds (or numeric string) as local YYYY-MM-DD HH:mm. */
export function fmtEpoch(ts, fallback = "—") {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  const d = new Date(n * 1000);
  if (Number.isNaN(d.getTime())) return fallback;
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function fmtTimeShort(ts) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return "—";
  const d = new Date(n * 1000);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  if (d.getFullYear() === now.getFullYear()) {
    return `${d.getMonth() + 1}月${d.getDate()}日 ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function baseName(path) {
  const parts = String(path || "").split("/").filter(Boolean);
  return parts.length ? parts[parts.length - 1] : "/";
}

export function parentPath(path) {
  const p = String(path || "/");
  if (p === "/" || !p) return "/";
  const i = p.lastIndexOf("/");
  return i <= 0 ? "/" : p.slice(0, i);
}

export function joinPath(dir, name) {
  const base = !dir || dir === "/" ? "/" : String(dir).replace(/\/+$/, "/");
  return base === "/" ? "/" + name : base + name;
}

/* --------------------------------------------------------------------------
   Permission zones + file types
   -------------------------------------------------------------------------- */
export function zoneWritable(zone) {
  return zone === "data" || zone === "editable";
}

export function zoneLabel(zone) {
  return {
    data: "数据区",
    protected: "系统区（只读）",
    editable: "可编辑区",
    forbidden: "黑名单区（只读）",
  }[zone] || "数据区";
}

export function zoneChip(zone, includeProtected = true) {
  if (zone === "editable") return `<span class="chip purple">${ico("i-edit")}可编辑</span>`;
  if (zone === "forbidden") return `<span class="chip err">${ico("i-lock")}黑名单</span>`;
  if (zone === "protected" && includeProtected) return `<span class="chip neutral">${ico("i-lock")}系统区只读</span>`;
  return "";
}

export function zoneMark(zone) {
  if (!zone || zone === "data") return "";
  const icon = zone === "editable" ? "i-edit" : "i-lock";
  const tip = zone === "editable" ? "可编辑区：已开放写入" : zone === "forbidden" ? "黑名单区：不可读取、下载或写入" : "系统只读区";
  return `<span class="t-zone-mark" data-zone="${esc(zone)}" title="${esc(tip)}">${ico(icon, "ico-sm")}</span>`;
}

export function ftypeOf(name) {
  const lower = String(name || "").toLowerCase();
  const ext = lower.includes(".") ? lower.split(".").pop() : "";
  if (/\.(tar\.gz|tar\.xz|tar\.bz2|tar\.zst)$/.test(lower)) return { cls: "zip", icon: "i-file-zip", label: "压缩包" };
  if (["jpg", "jpeg", "png", "gif", "webp", "bmp", "svg", "ico", "heic", "avif", "tiff", "tif"].includes(ext)) return { cls: "img", icon: "i-file-image", label: "图片" };
  if (["mp4", "mkv", "avi", "mov", "webm", "flv", "m4v", "wmv", "mpg", "mpeg", "rmvb", "ts"].includes(ext)) return { cls: "video", icon: "i-file-video", label: "视频" };
  if (["mp3", "flac", "wav", "aac", "ogg", "m4a", "opus", "ape", "wma"].includes(ext)) return { cls: "audio", icon: "i-file-audio", label: "音频" };
  if (["zip", "rar", "7z", "tar", "gz", "bz2", "xz", "zst", "iso", "dmg"].includes(ext)) return { cls: "zip", icon: "i-file-zip", label: "压缩包" };
  if (ext === "pdf") return { cls: "pdf", icon: "i-file-pdf", label: "PDF 文档" };
  if (["xls", "xlsx", "csv", "ods"].includes(ext)) return { cls: "sheet", icon: "i-file-sheet", label: "表格" };
  if (["ppt", "pptx", "odp"].includes(ext)) return { cls: "slide", icon: "i-file-slide", label: "演示文稿" };
  if (["doc", "docx", "odt", "txt", "md", "log", "rtf"].includes(ext)) return { cls: "doc", icon: "i-file-doc", label: "文档" };
  if (["js", "mjs", "cjs", "ts", "tsx", "jsx", "py", "sh", "rs", "go", "c", "cpp", "h", "hpp", "java", "html", "css", "json", "yml", "yaml", "toml", "conf", "ini", "lua", "sql", "xml"].includes(ext)) return { cls: "code", icon: "i-file-code", label: "代码" };
  return { cls: "file", icon: "i-file", label: "文件" };
}

/* Port purpose hints (shared by Docker inspector and Software inspector). */
const PORT_HINTS = {
  "80/tcp": "HTTP 网页", "443/tcp": "HTTPS 网页", "8080/tcp": "WebUI 管理页", "8081/tcp": "WebUI 备用", "1445/tcp": "WebDAV 共享",
  "8384/tcp": "Syncthing 网页管理", "9091/tcp": "Transmission 网页管理", "8096/tcp": "Jellyfin/Emby 网页",
  "8920/tcp": "Emby 网页", "8200/tcp": "DLNA 媒体发现", "6881/tcp": "BT 数据传输", "6881/udp": "BT 数据传输",
  "6800/tcp": "aria2 RPC 控制", "445/tcp": "SMB 文件共享", "139/tcp": "SMB（旧协议）", "137/udp": "NetBIOS 名称",
  "138/udp": "NetBIOS 数据", "2049/tcp": "NFS 文件共享", "22/tcp": "SSH 远程登录", "53/tcp": "DNS 解析",
  "53/udp": "DNS 解析", "67/udp": "DHCP 分配", "123/udp": "NTP 对时", "1900/udp": "DLNA/SSDP 发现",
  "22000/tcp": "Syncthing 数据同步", "22000/udp": "Syncthing 数据同步", "21027/udp": "Syncthing 局域网发现",
  "9993/udp": "ZeroTier 虚拟网", "51820/udp": "WireGuard 隧道", "1194/udp": "OpenVPN 隧道",
  "3306/tcp": "MySQL 数据库", "5432/tcp": "PostgreSQL 数据库", "6379/tcp": "Redis 缓存", "9050/tcp": "Tor SOCKS",
  "32400/tcp": "Plex 媒体", "5000/tcp": "群晖兼容页", "9000/tcp": "管理面板", "9090/tcp": "管理面板",
  "3000/tcp": "Web 应用", "8000/tcp": "Web 应用", "8888/tcp": "Web 应用", "5678/tcp": "自动化流程",
  "1883/tcp": "MQTT 消息", "8883/tcp": "MQTT（TLS）", "8123/tcp": "Home Assistant",
};

export function portHint(port) {
  const key = String(port || "").trim();
  if (PORT_HINTS[key]) return PORT_HINTS[key];
  const n = key.split("/")[0];
  if (PORT_HINTS[n + "/tcp"]) return PORT_HINTS[n + "/tcp"];
  if (PORT_HINTS[n + "/udp"]) return PORT_HINTS[n + "/udp"];
  const num = Number(n);
  if (Number.isFinite(num)) {
    if (num < 1024) return "系统服务端口";
    if (num >= 49152) return "临时/动态端口";
  }
  return "应用端口";
}

/* --------------------------------------------------------------------------
   Dialog system (Fluent 2 ContentDialog)
   -------------------------------------------------------------------------- */
let dialogCtx = null;
let dialogResolver = null;

function focusedElement() {
  return document.activeElement instanceof HTMLElement ? document.activeElement : null;
}

export function closeDialog(value = null) {
  const modal = $("#modal");
  const ctx = dialogCtx;
  if (!modal || modal.classList.contains("hidden")) return;
  modal.classList.add("hidden");
  modal.setAttribute("aria-hidden", "true");
  const dialog = $("#dialog");
  if (dialog) dialog.innerHTML = "";
  document.body.classList.remove("modal-open");
  dialogCtx = null;
  const resolve = dialogResolver;
  dialogResolver = null;
  if (ctx?.opts?.returnFocus !== false && ctx?.lastFocus && document.contains(ctx.lastFocus)) {
    try { ctx.lastFocus.focus({ preventScroll: true }); } catch (e) {}
  }
  if (resolve) resolve(value);
}

/**
 * Open a centered Fluent ContentDialog.
 * Returns a Promise resolved with the clicked action's `value`, or null on dismiss.
 *
 * actions: [{ label, value, kind: 'primary'|'outline'|'ghost'|'tonal'|'danger'|'err', icon, autofocus, close, onClick }]
 * onClick(ctx) may be async; return false to keep the dialog open. Throwing shows an inline error.
 */
export function openDialog(opts = {}) {
  if (dialogCtx) closeDialog(null);
  const modal = $("#modal");
  const host = $("#dialog");
  if (!modal || !host) return Promise.resolve(null);

  const lastFocus = focusedElement();
  const actions = Array.isArray(opts.actions) ? opts.actions : [];
  host.className = "dialog" + (opts.wide ? " wide" : "");
  host.setAttribute("role", "document");

  const title = `<div class="dialog-title${opts.danger ? " danger" : ""}">${ico(opts.icon || (opts.danger ? "i-warning" : "i-info"))}<span>${esc(opts.title || "")}</span></div>`;
  const errorSlot = `<div class="gate-error hidden" data-dialog-error role="alert"></div>`;
  let bodyHtml = "";
  if (typeof opts.bodyHtml === "string" && opts.bodyHtml) bodyHtml = opts.bodyHtml;
  if (typeof opts.message === "string" && opts.message) {
    bodyHtml += `<p>${esc(opts.message)}</p>`;
  }
  const foot = actions.length
    ? `<div class="dialog-foot">${actions.map((a, i) => {
        const kind = a.kind === "primary" ? " primary" : a.kind === "outline" ? " outline" : a.kind === "tonal" ? " tonal" : a.kind === "danger" || a.kind === "err" || a.kind === "err-filled" ? " err-filled" : a.kind === "danger-ghost" ? " danger" : " ghost";
        return `<button type="button" class="btn${kind}" data-action-index="${i}"${a.autofocus ? " data-autofocus=\"1\"" : ""}>${a.icon ? ico(a.icon) : ""}${esc(a.label)}</button>`;
      }).join("")}</div>`
    : "";
  host.innerHTML = `${title}<div class="dialog-body">${bodyHtml}${errorSlot}</div>${foot}`;
  modal.classList.remove("hidden");
  modal.setAttribute("aria-hidden", "false");
  document.body.classList.add("modal-open");

  const ctx = {
    dialogEl: host,
    bodyEl: host.querySelector(".dialog-body"),
    footerEl: host.querySelector(".dialog-foot"),
    buttons: $$("[data-action-index]", host),
    close: closeDialog,
    lastFocus,
    opts,
    setError(msg) {
      const slot = host.querySelector("[data-dialog-error]");
      if (!slot) return;
      if (!msg) {
        slot.textContent = "";
        slot.classList.add("hidden");
      } else {
        slot.textContent = String(msg);
        slot.classList.remove("hidden");
      }
    },
    setBusy(btn, busy) {
      if (!btn) return;
      btn.classList.toggle("loading", !!busy);
      btn.disabled = !!busy;
      $$("button", host).forEach((b) => {
        if (b !== btn) b.disabled = !!busy;
      });
    },
  };
  dialogCtx = ctx;

  ctx.buttons.forEach((btn, i) => {
    const act = actions[i];
    btn.addEventListener("click", async () => {
      if (btn.disabled) return;
      if (typeof act.onClick === "function") {
        try {
          const result = await act.onClick({ ...ctx, button: btn });
          if (result === false) return;
          if (result !== undefined) ctx.result = result;
        } catch (e) {
          ctx.setError(e?.message || "操作失败");
          return;
        }
      }
      // onClick may stash a result via `ctx.result = ...` or return one; the
      // stored value is what the dialog promise resolves with.
      if (act.close !== false) closeDialog(ctx.result !== undefined ? ctx.result : act.value !== undefined ? act.value : act.label || null);
    });
  });

  if (typeof opts.onMount === "function") {
    try { opts.onMount(ctx); } catch (e) { console.error(e); }
  }

  const focusTarget = host.querySelector("[autofocus]") || host.querySelector("[data-autofocus]") || host.querySelector("input, select, textarea") || host.querySelector("[data-action-index]:last-child") || host;
  window.requestAnimationFrame(() => {
    try { focusTarget.focus({ preventScroll: true }); } catch (e) {}
  });

  return new Promise((resolve) => {
    dialogResolver = resolve;
  });
}

export function confirmDialog({ title, message, detail = "", confirmText = "确定", cancelText = "取消", danger = false, icon, wide = false } = {}) {
  const detailHtml = detail ? `<div class="dialog-note${danger ? " danger" : ""}">${ico("i-info")}<span>${esc(detail)}</span></div>` : "";
  return openDialog({
    title: title || "请确认",
    icon: icon || (danger ? "i-warning" : "i-info"),
    danger,
    wide,
    message: message || "",
    bodyHtml: detailHtml,
    actions: [
      { label: cancelText, value: false, kind: "ghost" },
      { label: confirmText, value: true, kind: danger ? "danger" : "primary", autofocus: true },
    ],
  }).then((v) => v === true);
}

/* Global dialog keyboard + backdrop dismissal. */
document.addEventListener("keydown", (event) => {
  if (!dialogCtx) return;
  const modal = $("#modal");
  if (!modal || modal.classList.contains("hidden")) return;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (dialogCtx.opts.dismissible !== false) closeDialog(null);
    return;
  }
  if (event.key === "Tab") {
    const focusables = $$("button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]", dialogCtx.dialogEl);
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
});
document.addEventListener("mousedown", (event) => {
  if (dialogCtx && event.target && event.target.id === "modal" && dialogCtx.opts.dismissible !== false) {
    closeDialog(null);
  }
});

/* --------------------------------------------------------------------------
   Menu flyout
   -------------------------------------------------------------------------- */
let menuOpenedAt = 0;

export function closeMenu() {
  const el = $("#menu-flyout");
  if (el) el.classList.add("hidden");
}

/** Open the shared MenuFlyout anchored to an element or point. */
export function openMenu(anchor, items, opts = {}) {
  const el = $("#menu-flyout");
  if (!el) return;
  const visibleItems = (items || []).filter(Boolean);
  if (!visibleItems.length) return;
  el.innerHTML = "";
  visibleItems.forEach((item) => {
    if (item.sep) {
      const sep = document.createElement("div");
      sep.className = "menu-sep";
      el.appendChild(sep);
      return;
    }
    if (item.heading) {
      const h = document.createElement("div");
      h.className = "menu-label";
      h.textContent = item.heading;
      el.appendChild(h);
      return;
    }
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "menu-item" + (item.danger ? " danger" : "");
    btn.setAttribute("role", "menuitem");
    if (item.disabled) btn.disabled = true;
    btn.innerHTML = `${item.icon ? ico(item.icon) : ""}<span>${esc(item.label || "")}</span>`;
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (item.disabled) return;
      closeMenu();
      if (typeof item.onClick === "function") item.onClick(ev);
    });
    el.appendChild(btn);
  });

  el.classList.remove("hidden");
  menuOpenedAt = Date.now();

  let x = 0;
  let y = 0;
  const gap = 4;
  if (anchor && typeof anchor.getBoundingClientRect === "function") {
    const r = anchor.getBoundingClientRect();
    x = opts.align === "right" ? r.right - el.offsetWidth : r.left;
    y = r.bottom + gap;
    if (y + el.offsetHeight > window.innerHeight - 8) y = Math.max(8, r.top - el.offsetHeight - gap);
    if (opts.align === "right" && x < 8) x = Math.max(8, r.left);
  } else {
    x = Number(anchor?.x ?? anchor?.clientX ?? 0);
    y = Number(anchor?.y ?? anchor?.clientY ?? 0);
  }
  x = Math.min(Math.max(8, x), Math.max(8, window.innerWidth - el.offsetWidth - 8));
  y = Math.min(Math.max(8, y), Math.max(8, window.innerHeight - el.offsetHeight - 8));
  el.style.left = x + "px";
  el.style.top = y + "px";

  const first = el.querySelector(".menu-item:not([disabled])");
  if (first) {
    try { first.focus({ preventScroll: true }); } catch (e) {}
  }
}

document.addEventListener("click", (event) => {
  if (Date.now() - menuOpenedAt < 80) return;
  const el = $("#menu-flyout");
  if (!el || el.classList.contains("hidden")) return;
  if (!el.contains(event.target)) closeMenu();
});
document.addEventListener("scroll", () => closeMenu(), true);
window.addEventListener("resize", () => closeMenu());

export function bindPasswordToggles(root = document) {
  $$(".password-toggle[data-toggle-pass]", root).forEach((btn) => {
    if (btn.dataset.bound === "1") return;
    btn.dataset.bound = "1";
    btn.addEventListener("click", (event) => {
      event.preventDefault();
      const id = btn.dataset.togglePass;
      const input = id ? document.getElementById(id) : null;
      if (!input) return;
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      btn.setAttribute("aria-label", show ? "隐藏密码" : "显示密码");
      btn.title = show ? "隐藏密码" : "显示密码";
      const use = btn.querySelector("use");
      if (use) use.setAttribute("href", show ? "#i-eye-off" : "#i-eye");
    });
  });
}

export async function copyText(text, okMessage = "已复制") {
  const value = String(text ?? "");
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(value);
      toast(okMessage, "ok");
      return true;
    }
  } catch (e) {
    /* fall through to legacy copy */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = value;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    ta.style.pointerEvents = "none";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    if (ok) {
      toast(okMessage, "ok");
      return true;
    }
  } catch (e) {
    /* ignore */
  }
  toast("复制失败，请手动选择文本复制", "err");
  return false;
}

/* --------------------------------------------------------------------------
   Theme preferences: system / light / dark / mint (薄荷绿)
   -------------------------------------------------------------------------- */
const THEME_KEY = PREVIEW_MODE ? "rustas-preview-theme" : "rustas-theme";
const themeMedia = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
let themeInitialized = false;

const THEME_CHOICES = ["system", "light", "dark", "mint"];
const THEME_LABELS = {
  system: "跟随系统",
  light: "浅色",
  dark: "深色",
  mint: "薄荷绿",
};
const THEME_RESOLVED_LABELS = {
  light: "浅色",
  dark: "深色",
  mint: "薄荷绿",
};
const THEME_COLORS = {
  dark: "#141414",
  mint: "#eaf4ee",
  light: "#0f6cbd",
};

export function normalizeThemePref(pref) {
  if (pref === "teal") return "light";
  return THEME_CHOICES.includes(pref) ? pref : "system";
}

export function getThemePref() {
  try {
    return normalizeThemePref(localStorage.getItem(THEME_KEY));
  } catch (e) {
    return "system";
  }
}

/* Resolve a preference to the concrete data-theme value: "dark" | "mint" | "light". */
export function resolvedTheme(pref = getThemePref()) {
  const normalized = normalizeThemePref(pref);
  if (normalized === "dark" || normalized === "mint") return normalized;
  if (normalized === "light") return "light";
  return themeMedia && themeMedia.matches ? "dark" : "light";
}

export function applyTheme(pref = getThemePref(), persist = false) {
  const normalized = normalizeThemePref(pref);
  const resolved = resolvedTheme(normalized);
  document.documentElement.setAttribute("data-theme", resolved);
  if (persist) {
    try { localStorage.setItem(THEME_KEY, normalized); } catch (e) {}
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", THEME_COLORS[resolved] || THEME_COLORS.light);
  syncThemeControls(normalized);
  window.dispatchEvent(new CustomEvent("rustas:themechange", { detail: { pref: normalized, resolved } }));
  return resolved;
}

export function syncThemeControls(pref = getThemePref()) {
  const normalized = normalizeThemePref(pref);
  const resolved = resolvedTheme(normalized);
  const btn = $("#theme-btn");
  if (btn) {
    // 点一下在 浅色 ↔ 深色 之间切换；薄荷绿是“外观”里的显式选择。
    const next = resolved === "dark" ? "light" : "dark";
    btn.innerHTML = `<svg class="ico" aria-hidden="true"><use href="#${resolved === "dark" ? "i-sun" : "i-moon"}"/></svg>`;
    const prefLabel = THEME_LABELS[normalized] || normalized;
    const resolvedLabel = THEME_RESOLVED_LABELS[resolved] || resolved;
    btn.title = `当前主题：${prefLabel}（${resolvedLabel}）· 点击切换${THEME_LABELS[next]}`;
    btn.setAttribute("aria-label", `切换为${THEME_LABELS[next]}主题`);
  }
  $$("#appearance-controls button[data-theme-choice]").forEach((b) => {
    b.setAttribute("aria-pressed", String(b.dataset.themeChoice === normalized));
  });
}

export function setThemePref(pref, persist = true) {
  return applyTheme(pref, persist);
}

export const THEME_PREF_LABELS = {
  system: "跟随系统",
  light: "浅色",
  dark: "深色",
  mint: "薄荷绿",
};

export function initTheme() {
  applyTheme(getThemePref(), false);
  if (themeInitialized) return;
  themeInitialized = true;
  const btn = $("#theme-btn");
  if (btn) {
    btn.addEventListener("click", () => {
      const current = resolvedTheme(getThemePref());
      // 薄荷绿下点顶栏按钮也回到浅色，避免困在 mint 里
      const next = current === "dark" ? "light" : "dark";
      setThemePref(next, true);
    });
  }
  // 委托到 document：外观分段放在账户菜单里，菜单开合不会丢监听
  document.addEventListener("click", (event) => {
    const choice = event.target.closest("#appearance-controls button[data-theme-choice]");
    if (!choice) return;
    setThemePref(choice.dataset.themeChoice, true);
  });
  const onChange = () => {
    if (getThemePref() === "system") applyTheme("system", false);
  };
  if (themeMedia) {
    if (typeof themeMedia.addEventListener === "function") themeMedia.addEventListener("change", onChange);
    else if (typeof themeMedia.addListener === "function") themeMedia.addListener(onChange);
  }
}

/* --------------------------------------------------------------------------
   Navigation hook (registered by app.js)
   -------------------------------------------------------------------------- */
let navigatorFn = null;

export function setNavigator(fn) {
  navigatorFn = fn;
}

export function navigate(view, opts = {}) {
  if (typeof navigatorFn === "function") navigatorFn(view, opts);
}
