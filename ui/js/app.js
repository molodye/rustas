/* ==========================================================================
   Rustas · application entry
   Theme, auth gate, user menu, navigation, view lifecycle and session expiry.
   ========================================================================== */

import {
  $, $$, esc, api, apiJSON, toast, state,
  setUnauthorizedHandler, setNavigator, navigate, bindPasswordToggles,
  initTheme, openDialog, closeDialog, closeMenu, getThemePref, resolvedTheme, setThemePref,
} from "./core.js";
import { initShares } from "./shares.js";
import { initFiles, enterFiles } from "./files.js";
import { initDocker, enterDocker } from "./docker.js";
import { initSoftware, enterSoftware } from "./software.js";
import { initServices, enterServices, stopServices } from "./services.js";
import { initTerminal, enterTerminal, stopTerminal } from "./terminal.js";
import { initAbout, enterAbout } from "./about.js";
import {
  initNotifications, startNotifications, stopNotifications,
} from "./notifications.js";
import { initStatus, startStatus, stopStatus } from "./status.js";

const VIEWS = {
  files: { label: "文件", enter: enterFiles },
  docker: { label: "Docker", enter: enterDocker },
  software: { label: "软件", enter: enterSoftware },
  terminal: { label: "终端", enter: enterTerminal },
  about: { label: "关于本机", enter: enterAbout },
};

let gateMode = "login"; // login | setup
let sessionActive = false;
let booting = false;
let lastNarrow = null;
const narrowMq = window.matchMedia ? window.matchMedia("(max-width: 1120px)") : null;

/* --------------------------------------------------------------------------
   Gate
   -------------------------------------------------------------------------- */
function showGateErr(message, withRetry = false) {
  const el = $("#gate-err");
  if (!el) return;
  if (!message) {
    el.textContent = "";
    el.classList.add("hidden");
    return;
  }
  if (withRetry) {
    el.innerHTML = `<span>${esc(message)}</span> <button class="btn outline small" type="button" id="gate-retry">重试</button>`;
  } else {
    el.textContent = message;
  }
  el.classList.remove("hidden");
}

function resetGatePasswordFields() {
  const pass = $("#gate-pass");
  const pass2 = $("#gate-pass2");
  if (pass) {
    pass.value = "";
    pass.type = "password";
  }
  if (pass2) {
    pass2.value = "";
    pass2.type = "password";
  }
  [["#gate-pass-toggle", "#gate-pass"], ["#gate-pass2-toggle", "#gate-pass2"]].forEach(([sel, inputSel]) => {
    const btn = $(sel);
    const use = btn?.querySelector("use");
    if (use) use.setAttribute("href", "#i-eye");
    btn?.setAttribute("aria-label", "显示密码");
    if (btn) btn.title = "显示密码";
    const input = $(inputSel);
    if (input) input.type = "password";
  });
}

function showGateChecking() {
  $("#app")?.classList.add("hidden");
  $("#gate")?.classList.remove("hidden");
  const loading = $("#gate-loading");
  if (loading) {
    loading.innerHTML = `<span class="spinner" aria-hidden="true"></span><span>正在检查登录状态…</span>`;
    loading.classList.remove("hidden");
  }
  $("#gate-form-wrap")?.classList.add("hidden");
  showGateErr("");
}

function enterGate(mode, opts = {}) {
  gateMode = mode === "setup" ? "setup" : "login";
  const isSetup = gateMode === "setup";
  $("#app")?.classList.add("hidden");
  $("#gate")?.classList.remove("hidden");
  $("#gate-loading")?.classList.add("hidden");
  $("#gate-form-wrap")?.classList.remove("hidden");

  const kicker = $("#gate-kicker");
  const title = $("#gate-title");
  const sub = $("#gate-sub");
  const label = $("#gate-btn-label");
  const hint = $("#gate-hint");
  if (kicker) kicker.textContent = isSetup ? "首次设置" : "账户登录";
  if (title) title.textContent = isSetup ? "创建管理员账号" : "欢迎回来";
  if (sub) sub.textContent = isSetup
    ? "首次使用，创建管理员账号（仅此一个账号）"
    : "登录以继续管理你的 NAS。";
  if (label) label.textContent = isSetup ? "创建账号" : "登录";
  if (hint) {
    hint.innerHTML = isSetup
      ? `创建后请妥善保管密码。忘记密码？在宿主机执行 <code>docker exec -it rustas rustas reset-password</code> 即可重置。`
      : `忘记密码？在宿主机执行 <code>docker exec -it rustas rustas reset-password</code> 即可重置。`;
  }
  $("#gate-pass2-field")?.classList.toggle("hidden", !isSetup);

  const user = $("#gate-user");
  if (user) user.value = "";
  resetGatePasswordFields();

  const btn = $("#gate-btn");
  if (btn) {
    btn.disabled = false;
    btn.classList.remove("loading");
  }
  if (opts.error) showGateErr(opts.error, !!opts.retry);
  else showGateErr("");

  window.requestAnimationFrame(() => {
    try { user?.focus({ preventScroll: true }); } catch (e) {}
  });
}

function hideGate() {
  $("#gate")?.classList.add("hidden");
  $("#app")?.classList.remove("hidden");
}

async function rawJson(url, options = {}) {
  const res = await fetch(url, { credentials: "same-origin", ...options });
  let payload = null;
  try { payload = await res.json(); } catch (e) { payload = null; }
  return { res, payload };
}

async function gateSubmit(event) {
  if (event) event.preventDefault();
  const btn = $("#gate-btn");
  if (btn && btn.disabled) return;

  const username = ($("#gate-user")?.value || "").trim();
  const password = $("#gate-pass")?.value || "";
  const password2 = $("#gate-pass2")?.value || "";

  if (!username || !password) {
    showGateErr("请输入用户名和密码");
    return;
  }
  if (gateMode === "setup") {
    if (username.length < 2 || username.length > 32 || !/^[A-Za-z0-9._-]+$/.test(username)) {
      showGateErr("用户名需为 2–32 位字母、数字或 . _ -");
      return;
    }
    if (password.length < 6 || password.length > 128) {
      showGateErr("密码长度需为 6–128 位");
      return;
    }
    if (password !== password2) {
      showGateErr("两次输入的密码不一致");
      return;
    }
  }

  showGateErr("");
  const setup = gateMode === "setup";
  const url = setup ? "/v1/auth/init" : "/v1/auth/login";
  if (btn) {
    btn.disabled = true;
    btn.classList.add("loading");
  }
  try {
    const { res, payload } = await rawJson(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    if (res.ok && (payload?.success === 200 || payload?.success === undefined)) {
      activateSession(username, {
        welcome: setup ? `账号已创建，欢迎 ${username}` : `欢迎回来，${username}`,
      });
    } else {
      const msg = payload?.message
        || (typeof payload?.data === "string" ? payload.data : "")
        || `登录失败（HTTP ${res.status}）`;
      showGateErr(msg);
    }
  } catch (e) {
    showGateErr("网络错误，请重试");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.classList.remove("loading");
    }
  }
}

async function bootstrap() {
  if (booting) return;
  booting = true;
  showGateChecking();
  try {
    const { res, payload } = await rawJson("/v1/auth/state");
    if (!res.ok || payload?.success !== 200) throw new Error("state failed");
    const initialized = !!(payload?.data && payload.data.initialized);
    if (!initialized) {
      enterGate("setup");
      return;
    }
    const who = await rawJson("/v1/auth/whoami");
    const username = who.res.ok && who.payload?.success === 200
      ? who.payload?.data?.username
      : "";
    if (username) {
      activateSession(username);
    } else {
      enterGate("login");
    }
  } catch (e) {
    enterGate("login", {
      error: "无法连接后端服务，请确认容器正在运行",
      retry: true,
    });
  } finally {
    booting = false;
  }
}

/* --------------------------------------------------------------------------
   Session lifecycle
   -------------------------------------------------------------------------- */
function setUserChip(name) {
  const username = String(name || "");
  const initial = username ? username.charAt(0).toUpperCase() : "?";
  const ucName = $("#uc-name");
  const ucAv = $("#uc-av");
  const umName = $("#um-name");
  const umAv = $("#um-av");
  if (ucName) ucName.textContent = username || "管理员";
  if (ucAv) ucAv.textContent = initial;
  if (umName) umName.textContent = username || "管理员";
  if (umAv) umAv.textContent = initial;
}

function activateSession(username, { welcome = "" } = {}) {
  sessionActive = true;
  setUserChip(username);
  hideGate();
  startNotifications();
  startStatus();
  navigate(state.view || "files");
  if (welcome) toast(welcome, "ok", 3200);
}

function closeAllInspectors() {
  ["#files-split", "#docker-split", "#software-split", "#svc-split"].forEach((sel) => {
    $(sel)?.classList.remove("inspector-open");
  });
  $("#inspector-scrim")?.classList.remove("show");
}

function teardownSession() {
  sessionActive = false;
  try { stopNotifications(); } catch (e) {}
  try { stopStatus(); } catch (e) {}
  try { stopTerminal(); } catch (e) {}
  try { stopServices(); } catch (e) {}
  closeDialog(null);
  closeMenu();
  closeUserMenu();
  closeAllInspectors();
}

function handleUnauthorized() {
  if (!sessionActive) {
    if ($("#gate")?.classList.contains("hidden")) enterGate("login");
    return;
  }
  teardownSession();
  enterGate("login");
  toast("会话已过期，请重新登录", "err");
}

/* --------------------------------------------------------------------------
   Navigation
   -------------------------------------------------------------------------- */
function activateView(view, opts = {}) {
  const key = Object.prototype.hasOwnProperty.call(VIEWS, view) ? view : "files";
  state.view = key;
  $$(".nav-item[data-view]").forEach((btn) => {
    const active = btn.dataset.view === key;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
  });
  $$(".view").forEach((sec) => {
    const active = sec.dataset.view === key;
    sec.classList.toggle("active", active);
    if (active) sec.removeAttribute("aria-hidden");
    else sec.setAttribute("aria-hidden", "true");
  });
  closeMenu();
  closeUserMenu();
  if (narrowMq && narrowMq.matches) closeAllInspectors();
  document.title = key === "files" ? "Rustas" : `${VIEWS[key].label} · Rustas`;
  try {
    VIEWS[key].enter(opts || {});
  } catch (e) {
    console.error(e);
  }
}

function syncBreakpoint(initial = false) {
  if (!narrowMq) return;
  const narrow = narrowMq.matches;
  if (!initial && narrow === lastNarrow) return;
  lastNarrow = narrow;
  const splits = ["#files-split", "#docker-split", "#software-split", "#svc-split"];
  if (narrow) {
    splits.forEach((sel) => $(sel)?.classList.remove("inspector-open"));
  } else {
    splits.forEach((sel) => $(sel)?.classList.add("inspector-open"));
  }
  $("#inspector-scrim")?.classList.remove("show");
}

/* --------------------------------------------------------------------------
   User menu / change password / logout
   -------------------------------------------------------------------------- */
function closeUserMenu() {
  $("#user-menu")?.classList.add("hidden");
  $("#user-chip")?.setAttribute("aria-expanded", "false");
}

function toggleUserMenu() {
  const menu = $("#user-menu");
  if (!menu) return;
  if (!menu.classList.contains("hidden")) {
    closeUserMenu();
    return;
  }
  closeMenu();
  menu.classList.remove("hidden");
  $("#user-chip")?.setAttribute("aria-expanded", "true");
}

function openChangePasswordDialog() {
  closeUserMenu();
  openDialog({
    title: "修改密码",
    icon: "i-key",
    bodyHtml: `<div class="stack">
      <div class="field">
        <label for="cp-old">当前密码</label>
        <input id="cp-old" class="input" type="password" autocomplete="current-password" placeholder="当前密码">
      </div>
      <div class="field">
        <label for="cp-new">新密码（至少 6 位）</label>
        <input id="cp-new" class="input" type="password" autocomplete="new-password" placeholder="新密码">
      </div>
      <div class="field">
        <label for="cp-new2">确认新密码</label>
        <input id="cp-new2" class="input" type="password" autocomplete="new-password" placeholder="再次输入新密码">
      </div>
    </div>`,
    actions: [
      { label: "取消", kind: "ghost", value: null },
      {
        label: "确认修改",
        kind: "primary",
        value: true,
        onClick: async (ctx) => {
          const oldPassword = $("#cp-old")?.value || "";
          const newPassword = $("#cp-new")?.value || "";
          const confirmPassword = $("#cp-new2")?.value || "";
          if (!oldPassword) {
            toast("请输入当前密码", "err");
            return false;
          }
          if (newPassword !== confirmPassword) {
            toast("两次输入的新密码不一致", "err");
            return false;
          }
          if (newPassword.length < 6) {
            toast("新密码至少 6 位", "err");
            return false;
          }
          ctx.setBusy(ctx.button, true);
          try {
            await apiJSON("/v1/auth/change", "POST", {
              old_password: oldPassword,
              new_password: newPassword,
            });
            toast("密码已修改", "ok");
            return true;
          } catch (e) {
            if (!e?.unauthorized) toast(e?.message || "修改密码失败", "err");
            return false;
          } finally {
            ctx.setBusy(ctx.button, false);
          }
        },
      },
    ],
  });
}

async function doLogout() {
  closeUserMenu();
  try {
    await fetch("/v1/auth/logout", { method: "POST", credentials: "same-origin" });
  } catch (e) {
    /* even if the request fails (offline), drop the local session UI */
  }
  teardownSession();
  enterGate("login");
  toast("已退出登录");
}

/* --------------------------------------------------------------------------
   Shell binds
   -------------------------------------------------------------------------- */
function initShell() {
  initTheme();
  bindPasswordToggles(document);

  initFiles();
  initShares();
  initDocker();
  initSoftware();
  initServices();
  initTerminal();
  initAbout();
  initNotifications();
  initStatus();

  setNavigator((view, opts) => activateView(view, opts));
  setUnauthorizedHandler(handleUnauthorized);

  $(".top-nav")?.addEventListener("click", (event) => {
    const btn = event.target.closest(".nav-item[data-view]");
    if (!btn) return;
    navigate(btn.dataset.view);
  });
  $("#brand-home")?.addEventListener("click", () => navigate("files", { path: "/" }));

  $("#user-chip")?.addEventListener("click", (event) => {
    event.stopPropagation();
    toggleUserMenu();
  });
  $("#user-menu")?.addEventListener("click", (event) => {
    if (event.target.closest("#appearance-controls")) return; // 主题切换不关闭菜单
    const btn = event.target.closest("[data-user-act]");
    if (!btn) return;
    event.stopPropagation();
    if (btn.dataset.userAct === "theme") {
      const current = resolvedTheme(getThemePref());
      setThemePref(current === "dark" ? "light" : "dark", true);
    }
    else if (btn.dataset.userAct === "change") openChangePasswordDialog();
    else if (btn.dataset.userAct === "logout") doLogout();
  });

  $("#gate-form")?.addEventListener("submit", gateSubmit);
  $("#gate-user")?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    $("#gate-pass")?.focus();
  });
  $("#gate-err")?.addEventListener("click", (event) => {
    if (event.target.closest("#gate-retry")) bootstrap();
  });

  $("#inspector-scrim")?.addEventListener("click", closeAllInspectors);

  document.addEventListener("click", (event) => {
    const menu = $("#user-menu");
    if (!menu || menu.classList.contains("hidden")) return;
    if (event.target.closest("#user-menu") || event.target.closest("#user-chip")) return;
    closeUserMenu();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!$("#user-menu")?.classList.contains("hidden")) {
      closeUserMenu();
      return;
    }
    if (!$("#menu-flyout")?.classList.contains("hidden")) {
      closeMenu();
      return;
    }
    if (narrowMq && narrowMq.matches) {
      const anyOpen = ["#files-split", "#docker-split", "#software-split", "#svc-split"].some(
        (sel) => $(sel)?.classList.contains("inspector-open")
      );
      if (anyOpen) closeAllInspectors();
    }
  });

  if (narrowMq) {
    if (typeof narrowMq.addEventListener === "function") {
      narrowMq.addEventListener("change", () => syncBreakpoint());
    } else if (typeof narrowMq.addListener === "function") {
      narrowMq.addListener(() => syncBreakpoint());
    }
  }
  syncBreakpoint(true);
}

initShell();
bootstrap();
