/* ==========================================================================
   Rustas · preview.html bootstrap（仅展示型样板间使用）
   不接入任何后端：直接进入应用外壳，由各视图模块读取 PREVIEW_MODE 下的
   本地演示数据。这里额外提供顶部署名条、样板间面板与组件演示入口。
   正式 WebUI（index.html）不会加载本文件。
   ========================================================================== */

import {
  $, $$, esc, ico, navigate, state, toast, previewToast, openDialog, confirmDialog,
  initTheme, bindPasswordToggles, closeMenu, setNavigator, PREVIEW_MODE,
  normalizeThemePref, resolvedTheme, applyTheme, setThemePref, getThemePref,
} from "./core.js";
import { initFiles, enterFiles } from "./files.js";
import { initShares } from "./shares.js";
import { initDocker, enterDocker } from "./docker.js";
import { initSoftware, enterSoftware } from "./software.js";
import { initServices, enterServices, stopServices } from "./services.js";
import { initTerminal, enterTerminal } from "./terminal.js";
import { initAbout, enterAbout } from "./about.js";
import { initNotifications, startNotifications, openPreviewAlert, openPreviewList } from "./notifications.js";
import { initStatus, startStatus, renderAboutQuick } from "./status.js";

const VIEWS = {
  files: { label: "文件", enter: enterFiles },
  docker: { label: "Docker", enter: enterDocker },
  software: { label: "软件", enter: enterSoftware },
  terminal: { label: "终端", enter: enterTerminal },
  about: { label: "关于本机", enter: enterAbout },
};

const narrowMq = window.matchMedia ? window.matchMedia("(max-width: 1120px)") : null;
let lastNarrow = null;

function closeAllInspectors() {
  ["#files-split", "#docker-split", "#software-split", "#svc-split"].forEach((sel) => {
    $(sel)?.classList.remove("inspector-open");
  });
  $("#inspector-scrim")?.classList.remove("show");
}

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
  document.title = key === "files" ? "Rustas · 样板间" : `${VIEWS[key].label} · Rustas 样板间`;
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
  if (narrow) splits.forEach((sel) => $(sel)?.classList.remove("inspector-open"));
  else splits.forEach((sel) => $(sel)?.classList.add("inspector-open"));
  $("#inspector-scrim")?.classList.remove("show");
}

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
      <div class="field"><label for="cp-old">当前密码</label><input id="cp-old" class="input" type="password" placeholder="当前密码"></div>
      <div class="field"><label for="cp-new">新密码（至少 6 位）</label><input id="cp-new" class="input" type="password" placeholder="新密码"></div>
      <div class="field"><label for="cp-new2">确认新密码</label><input id="cp-new2" class="input" type="password" placeholder="再次输入新密码"></div>
      <div class="dialog-note">${ico("i-info")}<span>样板间只演示表单与校验样式，不会修改任何密码。</span></div>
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
          if (!oldPassword) throw new Error("请输入当前密码");
          if (newPassword !== confirmPassword) throw new Error("两次输入的新密码不一致");
          if (newPassword.length < 6) throw new Error("新密码至少 6 位");
          ctx.setBusy(ctx.button, true);
          await new Promise((r) => window.setTimeout(r, 360));
          ctx.setBusy(ctx.button, false);
          toast("密码已修改（样板间演示）", "ok");
          return true;
        },
      },
    ],
  });
}

function openDemoDialog(kind) {
  if (kind === "info") {
    openDialog({
      title: "ContentDialog · InfoBar",
      icon: "i-info",
      bodyHtml: `<div class="stack">
        <div class="infobar info">${ico("i-info")}<div class="ib-main"><div class="ib-title">Fluent InfoBar</div><div class="ib-desc">用于权限说明、后台提示与结果反馈；危险操作使用 danger 语义色。</div></div></div>
        <div class="infobar warning">${ico("i-warning")}<div class="ib-main"><div class="ib-title">提示信息</div><div class="ib-desc">系统区只读，写入操作会被拦截，可在文件页工具栏「可编辑区」开放指定路径。</div></div></div>
      </div>`,
      actions: [{ label: "知道了", kind: "primary", value: true, autofocus: true }],
    });
    return;
  }
  confirmDialog({
    title: kind === "danger" ? "删除确认" : "确认操作",
    message: kind === "danger" ? "确定删除示例项目「home-video.mp4」？" : "确定执行这个示例操作？",
    detail: kind === "danger"
      ? "删除的内容会移入回收站并保留 30 天，之后自动清理。此弹窗仅用于展示危险操作确认样式。"
      : "这是 ContentDialog 的默认确认样式。",
    confirmText: kind === "danger" ? "删除" : "确定",
    cancelText: "取消",
    danger: kind === "danger",
    icon: kind === "danger" ? "i-trash" : "i-info",
  }).then((ok) => {
    if (ok) toast(kind === "danger" ? "已确认删除（样板间演示）" : "已确认（样板间演示）", "ok");
  });
}

function openUserIdDemoDialog(kind) {
  if (kind === "smb") {
    openDialog({
      title: "设置 SMB 密码",
      icon: "i-key",
      bodyHtml: `<p>为共享账号 <code>nas</code> 设置新密码（至少 8 位）。Windows / macOS 通过 SMB 连接时使用账号 <code>nas</code> 与此密码。</p>
        <div class="field"><label for="pv-smb-1">新密码（至少 8 位）</label>
          <div class="password-field"><input id="pv-smb-1" class="input" type="password" placeholder="输入 SMB 密码"><button type="button" class="password-toggle" data-toggle-pass="pv-smb-1" aria-label="显示密码">${ico("i-eye")}</button></div>
        </div>
        <div class="field"><label for="pv-smb-2">确认密码</label>
          <div class="password-field"><input id="pv-smb-2" class="input" type="password" placeholder="再次输入密码"><button type="button" class="password-toggle" data-toggle-pass="pv-smb-2" aria-label="显示密码">${ico("i-eye")}</button></div>
        </div>`,
      actions: [
        { label: "取消", kind: "ghost", value: null },
        {
          label: "保存密码",
          kind: "primary",
          icon: "i-check",
          onClick: async (ctx) => {
            const p1 = $("#pv-smb-1", ctx.dialogEl)?.value || "";
            const p2 = $("#pv-smb-2", ctx.dialogEl)?.value || "";
            if (p1.length < 8) throw new Error("密码至少需要 8 位");
            if (p1 !== p2) throw new Error("两次输入的密码不一致");
            toast("SMB 密码已设置（样板间演示）", "ok");
            return true;
          },
        },
      ],
      onMount(ctx) { bindPasswordToggles(ctx.dialogEl); },
    });
  } else if (kind === "newfolder") {
    openDialog({
      title: "新建文件夹",
      icon: "i-folder-plus",
      bodyHtml: `<p>将在 <code>/</code> 下创建新文件夹。</p>
        <div class="field"><label for="pv-folder-name">文件夹名称</label><input id="pv-folder-name" class="input" type="text" placeholder="输入文件夹名称"></div>`,
      actions: [
        { label: "取消", kind: "ghost", value: null },
        {
          label: "创建",
          kind: "primary",
          icon: "i-plus",
          onClick: async (ctx) => {
            const name = ($("#pv-folder-name", ctx.dialogEl)?.value || "").trim();
            if (!name) throw new Error("请输入文件夹名称");
            toast("创建成功（样板间演示）", "ok");
            return true;
          },
        },
      ],
    });
  } else {
    openDialog({
      title: "WebUI 地址 · nginx",
      icon: "i-globe",
      wide: true,
      bodyHtml: `<p>配置后点击容器名称即可打开 WebUI。内网地址会先探测 1.5 秒，不可达时自动回退到外网地址。</p>
        <div class="field"><label for="pv-wu-lan">内网地址（局域网优先使用，可留空）</label><input id="pv-wu-lan" class="input" type="url" placeholder="http://192.168.1.100:8080" value="http://192.168.1.10:8080"></div>
        <div class="field"><label for="pv-wu-wan">外网 / 域名地址（内网不通时使用，可留空）</label><input id="pv-wu-wan" class="input" type="url" placeholder="https://qb.example.org"></div>
        <div class="dialog-note">${ico("i-info")}<span>两个地址都留空并保存 = 清除该容器的跳转配置。配置保存在 rustas 数据卷里，重启不丢。</span></div>`,
      actions: [
        { label: "取消", kind: "ghost", value: null },
        { label: "保存", kind: "primary", icon: "i-check", value: true },
      ],
    });
  }
}

/* --------------------------------------------------------------------------
   Component showcase panel
   -------------------------------------------------------------------------- */
function ensurePreviewChrome() {
  const strip = document.createElement("div");
  strip.className = "preview-strip";
  strip.innerHTML = `
    <span class="preview-strip-badge"><span class="dot"></span>样板间</span>
    <span class="preview-strip-text">静态展示 · 演示数据随机生成，所有按钮仅演示界面交互，不连接后端、不写入磁盘。</span>
    <span class="preview-strip-actions">
      <span class="preview-strip-seg segmented" id="pv-strip-theme" role="group" aria-label="预览主题">
        <button type="button" data-pv-theme="light" title="浅色主题">${ico("i-sun", "ico-sm")}<span>浅色</span></button>
        <button type="button" data-pv-theme="dark" title="深色主题">${ico("i-moon", "ico-sm")}<span>深色</span></button>
        <button type="button" data-pv-theme="mint" title="薄荷绿主题">${ico("i-leaf", "ico-sm")}<span>薄荷绿</span></button>
      </span>
      <button class="btn outline small" type="button" id="pv-open-panel">${ico("i-apps")}<span>组件演示</span></button>
    </span>`;
  document.body.insertBefore(strip, document.body.firstChild);

  const fab = document.createElement("button");
  fab.type = "button";
  fab.className = "preview-fab";
  fab.id = "pv-fab";
  fab.innerHTML = `${ico("i-apps")}组件演示`;
  document.body.appendChild(fab);

  const scrim = document.createElement("div");
  scrim.className = "preview-scrim hidden";
  scrim.id = "preview-scrim";
  document.body.appendChild(scrim);

  const panel = document.createElement("aside");
  panel.className = "preview-panel hidden";
  panel.id = "preview-panel";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "样板间组件演示");
  panel.innerHTML = `
    <div class="preview-panel-head">
      <div style="flex:1;min-width:0">
        <h2>组件演示</h2>
        <p>Fluent 2 组件与“样板间”提示一览；按钮只演示界面交互。</p>
      </div>
      <button class="icon-btn small" type="button" id="pv-panel-close" aria-label="关闭组件演示">${ico("i-close")}</button>
    </div>
    <div class="preview-panel-body">
      <div class="pv-banner">${ico("i-info")}<span>本页为独立 preview：没有后端、没有真实磁盘操作；所有数据均为演示数据，状态变化只发生当前浏览器标签页。</span></div>

      <section class="pv-section">
        <h3 class="pv-section-title">反馈 / Feedback</h3>
        <div class="pv-grid">
          <button class="pv-btn" type="button" data-pv-demo="toast-ok">${ico("i-check-circle")}<span class="pv-btn-main">Toast · 成功<small>轻量、自动消失</small></span></button>
          <button class="pv-btn" type="button" data-pv-demo="toast-warn">${ico("i-warning")}<span class="pv-btn-main">Toast · 提示<small>警告语义色</small></span></button>
          <button class="pv-btn" type="button" data-pv-demo="toast-err">${ico("i-error")}<span class="pv-btn-main">Toast · 错误<small>错误语义色</small></span></button>
          <button class="pv-btn" type="button" data-pv-demo="toast-plain">${ico("i-info")}<span class="pv-btn-main">Toast · 普通<small>默认中性样式</small></span></button>
        </div>
      </section>

      <section class="pv-section">
        <h3 class="pv-section-title">ContentDialog</h3>
        <div class="pv-grid">
          <button class="pv-btn" type="button" data-pv-demo="dialog-info">${ico("i-info")}<span class="pv-btn-main">InfoBar + 说明<small>默认确认弹窗</small></span></button>
          <button class="pv-btn" type="button" data-pv-demo="dialog-confirm">${ico("i-check-circle")}<span class="pv-btn-main">确认操作<small>primary 主操作</small></span></button>
          <button class="pv-btn" type="button" data-pv-demo="dialog-danger">${ico("i-trash")}<span class="pv-btn-main">危险确认<small>err-filled 危险按钮</small></span></button>
          <button class="pv-btn" type="button" data-pv-demo="dialog-newfolder">${ico("i-folder-plus")}<span class="pv-btn-main">表单弹窗<small>输入 + 校验</small></span></button>
        </div>
      </section>

      <section class="pv-section">
        <h3 class="pv-section-title">视图内组件</h3>
        <div class="pv-grid">
          <button class="pv-btn" type="button" data-pv-demo="smb-dialog">${ico("i-key")}<span class="pv-btn-main">SMB 密码弹窗<small>密码显示 / 隐藏</small></span></button>
          <button class="pv-btn" type="button" data-pv-demo="webui-dialog">${ico("i-globe")}<span class="pv-btn-main">WebUI 地址弹窗<small>双地址输入</small></span></button>
          <button class="pv-btn" type="button" data-pv-demo="notif-alert">${ico("i-bell")}<span class="pv-btn-main">通知 · 报警模式<small>kind=crash</small></span></button>
          <button class="pv-btn" type="button" data-pv-demo="notif-list">${ico("i-bell")}<span class="pv-btn-main">通知 · 列表抽屉<small>历史通知与详情</small></span></button>
        </div>
      </section>

      <section class="pv-section">
        <h3 class="pv-section-title">主题与品牌</h3>
        <div class="pv-kv"><span class="k">品牌蓝（s）</span><span class="v"><span class="pv-swatch" style="background:#5b9dff"></span>#5b9dff</span></div>
        <div class="pv-kv"><span class="k">品牌黑（Rusta）</span><span class="v"><span class="pv-swatch" style="background:#000000"></span>#000000</span></div>
        <div class="pv-kv"><span class="k">薄荷绿画布（mint）</span><span class="v"><span class="pv-swatch" style="background:#eaf4ee"></span>#eaf4ee</span></div>
        <div class="pv-theme-row">
          <span class="pv-theme-row-label">主题</span>
          <div class="segmented pv-theme-seg" id="pv-theme-seg" role="group" aria-label="预览主题">
            <button type="button" data-pv-theme="system">跟随系统</button>
            <button type="button" data-pv-theme="light">浅色</button>
            <button type="button" data-pv-theme="dark">深色</button>
            <button type="button" data-pv-theme="mint">薄荷绿</button>
          </div>
        </div>
        <div class="pv-kv"><span class="k">当前主题</span><span class="v" id="pv-theme-now">—</span></div>
        <p class="pv-note">四档主题也可在右上角账户菜单 →「外观」切换；顶栏月亮/太阳按钮是浅色 ↔ 深色快捷切换。正式 WebUI 的登录门屏与设置门屏不在本样板间内展示；R 图标、渐变与 favicon 原样保留，字标由 Rusta + s 组成 Rustas。</p>
      </section>
    </div>
    <div class="preview-panel-foot">
      <button class="btn primary small" type="button" id="pv-view-files">${ico("i-folder")}文件</button>
      <button class="btn outline small" type="button" id="pv-view-docker">${ico("i-container")}Docker</button>
      <button class="btn outline small" type="button" id="pv-view-terminal">${ico("i-terminal")}终端</button>
      <button class="btn outline small" type="button" id="pv-view-about">${ico("i-info")}关于本机</button>
    </div>`;
  document.body.appendChild(panel);

  const openPanel = () => {
    panel.classList.remove("hidden");
    scrim.classList.remove("hidden");
    syncThemeLabel();
  };
  const closePanel = () => {
    panel.classList.add("hidden");
    scrim.classList.add("hidden");
  };
  strip.querySelector("#pv-open-panel")?.addEventListener("click", openPanel);
  strip.querySelectorAll("#pv-strip-theme [data-pv-theme]").forEach((b) => {
    b.addEventListener("click", () => setPvTheme(b.dataset.pvTheme));
  });
  fab.addEventListener("click", openPanel);
  panel.querySelector("#pv-panel-close")?.addEventListener("click", closePanel);
  scrim.addEventListener("click", closePanel);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !panel.classList.contains("hidden")) {
      closePanel();
      event.stopImmediatePropagation();
    }
  }, true);
  panel.addEventListener("click", (event) => {
    const nav = event.target.closest("#pv-view-files,#pv-view-docker,#pv-view-terminal,#pv-view-about");
    if (nav) {
      const view = nav.id.replace("pv-view-", "");
      closePanel();
      navigate(view);
      return;
    }
    const themeBtn = event.target.closest("#pv-theme-seg [data-pv-theme]");
    if (themeBtn) {
      setPvTheme(themeBtn.dataset.pvTheme);
      return;
    }
    const btn = event.target.closest("[data-pv-demo]");
    if (!btn) return;
    handleDemo(btn.dataset.pvDemo, openPanel);
  });
  window.addEventListener("rustas:themechange", syncThemeLabel);
  syncThemeLabel();
}

/* 样板间的主题分段是「跟随系统 / 浅色 / 深色 / 薄荷绿」四个按钮。
   "system" 在数据上会解析成 light/dark，但界面上要保留「跟随系统」这个按钮的高亮，
   所以这里额外跟踪一个 effective 值：只有用户显式点了 light/dark/mint 才离开 system；
   从账户菜单或顶栏按钮改主题时，以实际偏好为准。 */
let pvThemeEffective = "system";

function setPvTheme(pref) {
  pvThemeEffective = pref;
  setThemePref(pref, true);
}

function initPreviewThemeBridge() {
  pvThemeEffective = effectiveFromPref(getThemePref());
  window.addEventListener("rustas:themechange", () => {
    pvThemeEffective = effectiveFromPref(getThemePref());
    syncThemeLabel();
  });
}

function effectiveFromPref(pref) {
  return pref === "system" ? "system" : pref;
}

function syncThemeLabel() {
  const pref = getThemePref();
  const resolved = resolvedTheme(pref);
  const effective = pvThemeEffective;
  const now = $("#pv-theme-now");
  if (now) {
    const labels = { system: "跟随系统", light: "浅色", dark: "深色", mint: "薄荷绿" };
    const rlabels = { light: "light", dark: "dark", mint: "mint" };
    now.textContent = pref === "system"
      ? `跟随系统 · ${rlabels[resolved] || resolved}`
      : `${labels[pref] || pref} · ${rlabels[resolved] || resolved}`;
  }
  // 四档分段（面板）：显式选择高亮被点的按钮，「跟随系统」高亮 system 按钮。
  $$("#pv-theme-seg [data-pv-theme]").forEach((b) => {
    b.setAttribute("aria-pressed", String(b.dataset.pvTheme === effective));
  });
  // 三档分段（提示条，没有 system 按钮）：高亮实际解析出的主题。
  $$("#pv-strip-theme [data-pv-theme]").forEach((b) => {
    b.setAttribute("aria-pressed", String(b.dataset.pvTheme === resolved));
  });
}

function toggleTheme() {
  // 与顶栏主题按钮一致：浅色 ↔ 深色；薄荷绿在账户菜单「外观」或组件演示面板里选择。
  $("#theme-btn")?.click();
  window.setTimeout(syncThemeLabel, 0);
}

function handleDemo(kind, openPanel) {
  if (kind === "toast-ok") { previewToast("操作成功：已保存（样板间演示）", "ok"); return; }
  if (kind === "toast-warn") { previewToast("提示：系统区只读，写入被保护", "warn"); return; }
  if (kind === "toast-err") { previewToast("删除失败：示例错误提示", "err"); return; }
  if (kind === "toast-plain") { previewToast("这是一条普通提示 Toast", ""); return; }
  if (kind === "dialog-info") { openDemoDialog("info"); return; }
  if (kind === "dialog-confirm") { openDemoDialog("confirm"); return; }
  if (kind === "dialog-danger") { openDemoDialog("danger"); return; }
  if (kind === "dialog-newfolder") { openDemoDialog("newfolder"); return; }
  if (kind === "smb-dialog") { openUserIdDemoDialog("smb"); return; }
  if (kind === "webui-dialog") { openUserIdDemoDialog("webui"); return; }
  if (kind === "notif-alert") { showNotifDemo("alert"); return; }
  if (kind === "notif-list") { showNotifDemo("list"); return; }
  if (kind === "theme") { toggleTheme(); return; }
  if (openPanel) openPanel();
}

/* 通知中心演示：先在本地演示数据里准备一条列表，再按参数决定直接进入报警模式。 */
function showNotifDemo(mode) {
  $("#preview-panel")?.classList.add("hidden");
  $("#preview-scrim")?.classList.add("hidden");
  try {
    if (mode === "alert") openPreviewAlert();
    else openPreviewList();
  } catch (e) {
    console.error(e);
  }
}

/* --------------------------------------------------------------------------
   Boot
   -------------------------------------------------------------------------- */
function initShell() {
  initTheme();
  initPreviewThemeBridge();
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
      toggleTheme();
    }
    else if (btn.dataset.userAct === "change") openChangePasswordDialog();
    else if (btn.dataset.userAct === "logout") {
      closeUserMenu();
      toast("样板间不执行退出登录（正式 WebUI 会回到登录门屏）", "ok");
    }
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
    if (typeof narrowMq.addEventListener === "function") narrowMq.addEventListener("change", () => syncBreakpoint());
    else if (typeof narrowMq.addListener === "function") narrowMq.addListener(() => syncBreakpoint());
  }
  syncBreakpoint(true);
}

function boot() {
  // 模拟一个已登录的管理员会话：不访问 /v1/auth/*，直接展示应用外壳。
  document.body.classList.add("preview-body");
  document.documentElement.classList.add("preview-mode");
  ensurePreviewChrome();
  const app = $("#app");
  if (app) {
    app.classList.add("preview-app");
    app.classList.remove("hidden");
  }
  const gate = $("#gate");
  if (gate) {
    gate.classList.add("hidden");
    gate.setAttribute("aria-hidden", "true");
  }
  const setChip = (name) => {
    const ucName = $("#uc-name"), ucAv = $("#uc-av"), umName = $("#um-name"), umAv = $("#um-av");
    if (ucName) ucName.textContent = name;
    if (ucAv) ucAv.textContent = name.charAt(0).toUpperCase();
    if (umName) umName.textContent = name;
    if (umAv) umAv.textContent = name.charAt(0).toUpperCase();
  };
  setChip("admin");

  state.view = "files";
  navigate("files");
  startNotifications();
  startStatus();
  renderAboutQuick();
}

if (!PREVIEW_MODE) {
  console.warn("preview.js 只应由 preview.html 加载（需要 <html class=\"preview-mode\">）。");
} else {
  initShell();
  boot();
}
