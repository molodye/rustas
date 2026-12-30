/* ==========================================================================
   Rustas · SSH terminal
   Local xterm.js + fit addon, password over the first WebSocket frame,
   binary keyboard input and JSON text resize control frames.
   ========================================================================== */

import {
  $, $$, esc, ico, apiJSON, toast, copyText, bindPasswordToggles,
  PREVIEW_MODE,
} from "./core.js";

const USER_KEY = "rustas-term-user";
const PORT_KEY = "rustas-term-port";
const DEFAULT_USER = "root";
const DEFAULT_PORT = "22";
const MIN_FONT = 10;
const MAX_FONT = 24;

let bound = false;
let term = null;
let fitAddon = null;
let ws = null;
let wsTimer = null;
let connecting = false;
let cols = 120;
let rows = 32;
let fontSize = 14;
let fitPending = false;
let resizeObserver = null;
let session = null; // { username, password, port }
let pvTimer = null;

function isActiveView() {
  return !!$("#view-terminal")?.classList.contains("active");
}

function workspaceVisible() {
  return isActiveView() && !$("#term-workspace")?.classList.contains("hidden");
}

function storedUser() {
  try {
    return localStorage.getItem(USER_KEY) || DEFAULT_USER;
  } catch (e) {
    return DEFAULT_USER;
  }
}

function storedPort() {
  try {
    return localStorage.getItem(PORT_KEY) || DEFAULT_PORT;
  } catch (e) {
    return DEFAULT_PORT;
  }
}

function saveEndpoint(user, port) {
  try {
    localStorage.setItem(USER_KEY, user);
    localStorage.setItem(PORT_KEY, port);
  } catch (e) {}
}

/* --------------------------------------------------------------------------
   Status chrome
   -------------------------------------------------------------------------- */
function setSessionChip(label, tone) {
  const pill = $("#term-status-pill");
  if (pill) {
    pill.className = "chip " + (tone || "neutral");
    pill.innerHTML = `<span class="dot"></span>${esc(label)}`;
  }
  const state = $("#term-session-state");
  if (state) {
    state.className = "chip " + (tone || "neutral");
    state.textContent = label;
  }
}

function setPulse(kind) {
  const pulse = $("#term-pulse");
  if (!pulse) return;
  pulse.classList.remove("connecting", "connected", "ended");
  if (kind) pulse.classList.add(kind);
}

function setStatus(kind) {
  if (kind === "connecting") {
    setSessionChip("连接中", "warn");
    setPulse("connecting");
  } else if (kind === "connected") {
    setSessionChip("已连接", "ok");
    setPulse("connected");
  } else if (kind === "ended") {
    setSessionChip("已断开", "err");
    setPulse("ended");
  } else {
    setSessionChip("未连接", "neutral");
    setPulse("");
  }
}

function showEndedBar() {
  $("#term-ended-bar")?.classList.remove("hidden");
}

function hideEndedBar() {
  $("#term-ended-bar")?.classList.add("hidden");
}

function showTermError(message) {
  const box = $("#term-error");
  if (!box) return;
  box.innerHTML = `${ico("i-warning")}<span>${esc(message)}</span>`;
  box.classList.remove("hidden");
}

function clearTermError() {
  const box = $("#term-error");
  if (!box) return;
  box.innerHTML = "";
  box.classList.add("hidden");
}

function updateDims() {
  const el = $("#term-dims");
  if (el) el.textContent = `${cols} × ${rows}`;
}

/* --------------------------------------------------------------------------
   xterm.js
   -------------------------------------------------------------------------- */
function xtermTheme() {
  return {
    background: "#0b0f14",
    foreground: "#e6edf5",
    cursor: "#5b9dff",
    cursorAccent: "#0b0f14",
    selectionBackground: "rgba(91, 157, 255, 0.35)",
    black: "#0b0f14",
    red: "#ff7b72",
    green: "#7ee787",
    yellow: "#e3b341",
    blue: "#79c0ff",
    magenta: "#d2a8ff",
    cyan: "#76e3ea",
    white: "#e6edf5",
    brightBlack: "#6e7681",
    brightRed: "#ffa198",
    brightGreen: "#56d364",
    brightYellow: "#e3b341",
    brightBlue: "#a5d6ff",
    brightMagenta: "#e2c5ff",
    brightCyan: "#9aeaf0",
    brightWhite: "#ffffff",
  };
}

function ensureTerminal() {
  if (term) return true;
  if (typeof window.Terminal !== "function") {
    toast("终端组件加载失败：未找到本地 xterm.js", "err");
    return false;
  }
  const container = $("#term-container");
  if (!container) return false;
  try {
    term = new window.Terminal({
      cursorBlink: true,
      cursorStyle: "bar",
      fontSize,
      fontFamily: "'Cascadia Mono', 'Cascadia Code', 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace",
      theme: xtermTheme(),
      scrollback: 5000,
      convertEol: false,
      allowTransparency: false,
    });
  } catch (e) {
    toast("终端初始化失败：" + (e?.message || "未知错误"), "err");
    term = null;
    return false;
  }
  if (window.FitAddon && typeof window.FitAddon.FitAddon === "function") {
    try {
      fitAddon = new window.FitAddon.FitAddon();
      term.loadAddon(fitAddon);
    } catch (e) {
      fitAddon = null;
    }
  }
  term.open(container);
  term.onData((data) => {
    if (PREVIEW_MODE) {
      pvTermInput(data);
      return;
    }
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    // Keyboard input goes out as a binary frame (UTF-8 encoded bytes).
    ws.send(new TextEncoder().encode(data));
  });
  term.onResize(({ cols: c, rows: r }) => {
    if (Number.isFinite(c) && Number.isFinite(r)) {
      cols = c;
      rows = r;
      updateDims();
      sendResize();
    }
  });
  updateDims();
  return true;
}

function fitTerminal() {
  if (!term || !fitAddon || !workspaceVisible()) return;
  const container = $("#term-container");
  if (!container || container.clientWidth <= 0 || container.clientHeight <= 0) return;
  try {
    fitAddon.fit();
  } catch (e) {
    /* container may have been hidden between checks */
  }
}

function scheduleFit() {
  if (fitPending) return;
  fitPending = true;
  window.requestAnimationFrame(() => {
    fitPending = false;
    fitTerminal();
  });
}

function sendResize() {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  try {
    // Text frame control message understood by ssh.rs; terminal bytes stay binary.
    ws.send(JSON.stringify({ type: "resize", cols, rows }));
  } catch (e) {}
}

/* --------------------------------------------------------------------------
   WebSocket session
   -------------------------------------------------------------------------- */
function clearWsTimer() {
  if (wsTimer) {
    clearTimeout(wsTimer);
    wsTimer = null;
  }
}

function pvClearTimer() {
  if (pvTimer) {
    clearTimeout(pvTimer);
    pvTimer = null;
  }
}

/* preview.html 的本地演示 shell：不建立 WebSocket，不触达后端。 */
let pvBuffer = "";
function pvTermInput(data) {
  if (!term || !session) return;
  if (data === "\r" || data === "\n") {
    const cmd = pvBuffer.trim();
    pvBuffer = "";
    term.writeln("");
    if (cmd === "clear") {
      term.clear();
    } else if (cmd === "neofetch") {
      pvWriteNeofetch();
    } else if (cmd === "ls") {
      term.writeln("docs  media  photos  etc  readme.md  home-video.mp4  archive.tar.gz");
    } else if (cmd === "whoami" || cmd === "id") {
      term.writeln(cmd === "whoami" ? session.username : "uid=0(root) gid=0(root) groups=0(root)");
    } else if (cmd === "hostname") {
      term.writeln("NanoPC-T4");
    } else if (cmd === "uname -a") {
      term.writeln("Linux NanoPC-T4 6.1.0-18-arm64 #1 SMP Debian 6.1.0-18 aarch64 GNU/Linux");
    } else if (cmd === "pwd") {
      term.writeln("/root");
    } else if (cmd === "df -h") {
      term.writeln("Filesystem      Size  Used Avail Use% Mounted on");
      term.writeln("/dev/sda1        59G   28G   31G  48% /");
      term.writeln("/dev/sdb1       7.3T  4.1T  3.2T  57% /DATA");
    } else if (cmd === "help") {
      term.writeln("样板间演示 Shell：支持 ls / pwd / whoami / hostname / uname -a / df -h / neofetch / clear。");
    } else if (cmd === "exit") {
      term.writeln("logout");
      pvTermEnded();
      return;
    } else if (cmd) {
      term.writeln("bash: " + cmd + ": command not found（样板间演示 Shell，输入 help 查看可用命令）");
    }
    pvPrompt();
    return;
  }
  if (data === "\x7f" || data === "\b") {
    if (pvBuffer.length) {
      pvBuffer = pvBuffer.slice(0, -1);
      term.write("\b \b");
    }
    return;
  }
  if (data >= " " && data !== "\x7f") {
    pvBuffer += data;
    term.write(data);
  }
}

function pvPrompt() {
  if (!term || !session) return;
  term.write(`\x1b[32m${session.username}@NanoPC-T4\x1b[0m:\x1b[34m~\x1b[0m$ `);
}

function pvWriteNeofetch() {
  const rows = [
    "\x1b[36m        .-/+oossssoo+\\-.\x1b[0m       root@NanoPC-T4",
    "\x1b[36m    .:+ssssssssssssssssss+:\x1b[0m      ----------------",
    "\x1b[36m  .+ssssssssssssssssssssssss+.\x1b[0m    OS: Debian GNU/Linux 12 (bookworm)",
    "\x1b[36m +sssssssssssssssssssssssssssss+\x1b[0m   Host: FriendlyElec NanoPC-T4",
    "\x1b[36m .sssssssssssssssssssssssssssss.\x1b[0m   Kernel: 6.1.0-18-arm64",
    "\x1b[36m +sssssssssssssssssssssssssssss+\x1b[0m   CPU: ARM Cortex-A72 (6) @ 1.8GHz",
    "\x1b[36m  .+ssssssssssssssssssssssss+.\x1b[0m    Memory: 2.1GiB / 4.0GiB",
    "\x1b[36m    .:+ssssssssssssssssss+:\x1b[0m      Docker: 24.0.7",
    "\x1b[36m        .-/+oossssoo+\\-.\x1b[0m       Rustas: v0.12.2",
  ];
  rows.forEach((r) => term.writeln(r));
}

function pvTermEnded() {
  pvClearTimer();
  setStatus("ended");
  showEndedBar();
}

function pvConnect(auth) {
  pvClearTimer();
  setStatus("connecting");
  pvTimer = window.setTimeout(() => {
    if (!term || !session) return;
    pvTimer = null;
    setStatus("connected");
    term.writeln("Welcome to Debian GNU/Linux 12 (bookworm) — Rustas 样板间演示终端");
    term.writeln("");
    term.writeln("Last login: Sun Dec 27 10:42:18 2026 from 127.0.0.1");
    pvPrompt();
    try { term.focus(); } catch (e) {}
  }, 380);
}

function closeSocket() {
  pvClearTimer();
  const old = ws;
  ws = null;
  if (old) {
    old.onopen = null;
    old.onmessage = null;
    old.onerror = null;
    old.onclose = null;
    try { old.close(); } catch (e) {}
  }
}

function connectWs(auth) {
  if (!auth) return;
  closeSocket();
  hideEndedBar();
  setStatus("connecting");
  if (PREVIEW_MODE) {
    pvConnect(auth);
    return;
  }

  const proto = location.protocol === "https:" ? "wss" : "ws";
  if (!cols || !rows) {
    cols = 120;
    rows = 32;
  }
  const url = `${proto}://${location.host}/v1/sys/wsssh?username=${encodeURIComponent(auth.username)}&port=${encodeURIComponent(auth.port)}&cols=${cols}&rows=${rows}`;
  let sock;
  try {
    sock = new WebSocket(url);
  } catch (e) {
    toast("无法创建 WebSocket 连接：" + (e?.message || "未知错误"), "err");
    setStatus("ended");
    showEndedBar();
    return;
  }
  sock.binaryType = "arraybuffer";
  ws = sock;

  wsTimer = setTimeout(() => {
    if (ws !== sock || sock.readyState === WebSocket.OPEN) return;
    const msg = "连接超时：SSH 会话未能建立。请检查宿主机 sshd 是否正在运行、防火墙是否放行 22 端口，以及容器是否以 --network host 运行。";
    ws = null;
    sock.onopen = null;
    sock.onmessage = null;
    sock.onerror = null;
    sock.onclose = null;
    try { sock.close(); } catch (e) {}
    clearWsTimer();
    if (term) term.writeln(`\r\n\x1b[31m${msg}\x1b[0m`);
    setStatus("ended");
    showEndedBar();
    toast(msg, "err", 6000);
  }, 8000);

  sock.onopen = () => {
    if (ws !== sock) return;
    clearWsTimer();
    setStatus("connected");
    // Credentials handshake: password as the first plain-text frame, never in the URL.
    sock.send(auth.password);
    sendResize();
    try { term?.focus(); } catch (e) {}
  };

  sock.onmessage = (ev) => {
    if (ws !== sock || !term) return;
    const data = ev.data;
    if (typeof data === "string") {
      term.write(data);
    } else if (data instanceof ArrayBuffer) {
      term.write(new Uint8Array(data));
    } else if (data instanceof Blob) {
      data.arrayBuffer().then((buf) => {
        if (ws === sock && term) term.write(new Uint8Array(buf));
      }).catch(() => {});
    }
  };

  sock.onerror = () => {
    if (ws !== sock) return;
    clearWsTimer();
    setStatus("ended");
    showEndedBar();
  };

  sock.onclose = () => {
    if (ws !== sock) return;
    clearWsTimer();
    ws = null;
    setStatus("ended");
    showEndedBar();
  };
}

/* --------------------------------------------------------------------------
   Login / disconnect flows
   -------------------------------------------------------------------------- */
function prefillEndpoint() {
  const user = $("#t-user");
  const port = $("#t-port");
  if (user) user.value = session?.username || storedUser();
  if (port) port.value = session?.port || storedPort();
}

function returnToLogin() {
  closeSocket();
  session = null;
  pvBuffer = "";
  setStatus("idle");
  hideEndedBar();
  $("#term-workspace")?.classList.add("hidden");
  $("#term-login")?.classList.remove("hidden");
  const pass = $("#t-pass");
  if (pass) pass.value = "";
  clearTermError();
  prefillEndpoint();
  window.requestAnimationFrame(() => {
    const target = $("#t-pass")?.value !== undefined && storedUser() ? $("#t-pass") : $("#t-user");
    try { target?.focus(); } catch (e) {}
  });
}

function validateEndpoint(username, portRaw) {
  if (!username) {
    showTermError("请输入用户名");
    toast("请输入用户名", "err");
    $("#t-user")?.focus();
    return null;
  }
  if (!/^\d+$/.test(portRaw)) {
    showTermError("端口需为 1–65535 的整数");
    toast("端口需为 1–65535 的整数", "err");
    $("#t-port")?.focus();
    return null;
  }
  const portNum = Number(portRaw);
  if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
    showTermError("端口需为 1–65535 的整数");
    toast("端口需为 1–65535 的整数", "err");
    $("#t-port")?.focus();
    return null;
  }
  return String(portNum);
}

async function handleConnect() {
  if (connecting) return;
  const username = ($("#t-user")?.value || "").trim();
  const password = $("#t-pass")?.value || "";
  const portRaw = ($("#t-port")?.value || "").trim() || DEFAULT_PORT;
  const port = validateEndpoint(username, portRaw);
  if (!port) return;
  if (!password) {
    showTermError("请输入 SSH 密码");
    toast("请输入 SSH 密码", "err");
    $("#t-pass")?.focus();
    return;
  }

  connecting = true;
  saveEndpoint(username, port);
  clearTermError();
  const btn = $("#term-connect");
  const label = $("#term-connect-label");
  if (btn) {
    btn.disabled = true;
    btn.classList.add("loading");
  }
  if (label) label.textContent = "正在验证…";

  try {
    if (!PREVIEW_MODE) {
      const r = await apiJSON("/v1/sys/ssh-login", "POST", { username, password, port });
      if (!r || !r.ok) {
        const msg = "SSH 登录失败：检查用户名/密码/端口，或宿主机 sshd 未运行";
        showTermError(msg);
        toast(msg, "err");
        return;
      }
    } else {
      await new Promise((r) => window.setTimeout(r, 260));
    }
    session = { username, password, port };
    const sessionLabel = $("#term-session-label");
    if (sessionLabel) sessionLabel.textContent = `${username}@127.0.0.1:${port}`;
    clearTermError();
    hideEndedBar();
    $("#term-login")?.classList.add("hidden");
    $("#term-workspace")?.classList.remove("hidden");
    if (!ensureTerminal()) {
      session = null;
      $("#term-workspace")?.classList.add("hidden");
      $("#term-login")?.classList.remove("hidden");
      return;
    }
    try { term.reset(); } catch (e) {}
    setStatus("connecting");
    updateDims();
    window.requestAnimationFrame(() => {
      fitTerminal();
      connectWs(session);
    });
  } catch (e) {
    if (e?.unauthorized) return;
    const msg = e?.message || "未知错误";
    showTermError("验证请求失败：" + msg);
    toast("验证请求失败：" + msg, "err");
  } finally {
    connecting = false;
    if (btn) {
      btn.disabled = false;
      btn.classList.remove("loading");
    }
    if (label) label.textContent = "连接终端";
  }
}

function disconnectSession() {
  closeSocket();
  setStatus("ended");
  showEndedBar();
}

function resetLoginForm() {
  session = null;
  pvBuffer = "";
  closeSocket();
  const user = $("#t-user");
  const port = $("#t-port");
  const pass = $("#t-pass");
  if (user) user.value = "";
  if (port) port.value = DEFAULT_PORT;
  if (pass) pass.value = "";
  try {
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem(PORT_KEY);
  } catch (e) {}
  clearTermError();
  setStatus("idle");
  user?.focus();
}

/* --------------------------------------------------------------------------
   Toolbar actions
   -------------------------------------------------------------------------- */
async function copySelection() {
  const selection = term?.getSelection?.() || "";
  if (!selection) {
    toast("请先在终端中选中要复制的文本", "err");
    return;
  }
  await copyText(selection, "已复制终端选中文本");
  try { term?.focus(); } catch (e) {}
}

async function pasteClipboard() {
  if (!term) return;
  if (!navigator.clipboard || typeof navigator.clipboard.readText !== "function") {
    toast("当前环境无法读取剪贴板，请使用 Ctrl+Shift+V 粘贴", "err");
    return;
  }
  try {
    const text = await navigator.clipboard.readText();
    if (!text) {
      toast("剪贴板为空");
      return;
    }
    term.paste(text);
    try { term.focus(); } catch (e) {}
  } catch (e) {
    toast("无法读取剪贴板，请允许剪贴板权限或使用 Ctrl+Shift+V", "err");
  }
}

function changeFont(delta) {
  const next = Math.max(MIN_FONT, Math.min(MAX_FONT, fontSize + delta));
  if (next === fontSize) return;
  fontSize = next;
  if (term) term.options.fontSize = fontSize;
  scheduleFit();
}

/* --------------------------------------------------------------------------
   Public lifecycle
   -------------------------------------------------------------------------- */
export function enterTerminal() {
  if (workspaceVisible() && term) {
    window.requestAnimationFrame(() => {
      fitTerminal();
      try { term.focus(); } catch (e) {}
    });
  }
}

export function stopTerminal() {
  closeSocket();
  session = null;
  setStatus("idle");
  hideEndedBar();
  $("#term-workspace")?.classList.add("hidden");
  $("#term-login")?.classList.remove("hidden");
  const pass = $("#t-pass");
  if (pass) pass.value = "";
  clearTermError();
  if (term) {
    try { term.reset(); } catch (e) {}
  }
}

export function initTerminal() {
  if (bound) return;
  bound = true;

  const user = $("#t-user");
  const port = $("#t-port");
  if (user && !user.value) user.value = storedUser();
  if (port && !port.value) port.value = storedPort();
  updateDims();
  setStatus("idle");
  clearTermError();
  hideEndedBar();
  bindPasswordToggles($("#view-terminal"));

  $("#term-connect")?.addEventListener("click", handleConnect);
  $("#term-reset")?.addEventListener("click", resetLoginForm);
  $("#term-reconnect")?.addEventListener("click", returnToLogin);
  $("#term-disconnect")?.addEventListener("click", disconnectSession);
  $("#term-clear")?.addEventListener("click", () => {
    if (!term) return;
    term.clear();
    try { term.focus(); } catch (e) {}
  });
  $("#term-copy")?.addEventListener("click", copySelection);
  $("#term-paste")?.addEventListener("click", pasteClipboard);
  $("#term-font-up")?.addEventListener("click", () => changeFont(1));
  $("#term-font-down")?.addEventListener("click", () => changeFont(-1));

  $("#t-user")?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      $("#t-pass")?.focus();
    }
  });
  $("#t-port")?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      $("#t-pass")?.focus();
    }
  });
  $("#t-pass")?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      handleConnect();
    }
  });

  const container = $("#term-container");
  if (container && typeof window.ResizeObserver === "function") {
    resizeObserver = new ResizeObserver(() => {
      if (workspaceVisible()) scheduleFit();
    });
    resizeObserver.observe(container);
  }
  window.addEventListener("resize", () => {
    if (workspaceVisible()) scheduleFit();
  });
  window.addEventListener("rustas:themechange", () => {
    if (term) term.options.theme = xtermTheme();
    if (workspaceVisible()) scheduleFit();
  });
  window.addEventListener("beforeunload", () => {
    closeSocket();
  });
}
