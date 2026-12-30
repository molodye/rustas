/* ==========================================================================
   Rustas · Files view
   Grid/list browsing, permission zones, clipboard, inspector.
   ========================================================================== */

import {
  $, $$, esc, ico, toast, state, api, apiJSON,
  fmtSize, fmtEpoch, baseName, parentPath, joinPath,
  zoneWritable, zoneLabel, zoneChip, zoneMark, ftypeOf,
  openDialog, confirmDialog, closeDialog, openMenu, copyText, navigate,
  PREVIEW_MODE, previewToast,
} from "./core.js";
import { createShare, deleteShare, loadSharesMap, enterShares, shareByProto, notifySharesChanged } from "./shares.js";
import { enterPolicy, openPolicyForPath } from "./about.js";


/* --------------------------------------------------------------------------
   preview.html demo filesystem（仅当 core.PREVIEW_MODE 为 true 时使用）
   结构与 /v1/file 返回保持一致，方便用同一套渲染逻辑展示。
   -------------------------------------------------------------------------- */
const PV_FS = {};
const PV_TS = Math.floor(Date.now() / 1000);

function pvParent(path) {
  if (!path || path === "/") return "/";
  const i = path.lastIndexOf("/");
  return i <= 0 ? "/" : path.slice(0, i);
}

function pvName(path) {
  if (!path || path === "/") return "/";
  return path.slice(path.lastIndexOf("/") + 1);
}

function pvAdd(path, isdir, size, zone, shared = false) {
  if (path === "/") return null;
  const name = pvName(path);
  const parent = pvParent(path);
  const list = PV_FS[parent] || (PV_FS[parent] = []);
  const existing = list.find((x) => x.name === name);
  const item = {
    name,
    isdir: !!isdir,
    path,
    size: isdir ? 0 : Number(size) || 0,
    modified: PV_TS - (list.length * 3600 * 7) - 1800,
    extensions: { share: { shared: !!shared } },
    zone: zone || "data",
  };
  if (existing) Object.assign(existing, item);
  else list.push(item);
  if (isdir && !PV_FS[path]) PV_FS[path] = [];
  return item;
}

/* 往已有目录追加一个条目（不像 pvAdd 那样覆盖同名项）。 */
function pvInsert(parent, name, isdir, size, itemLike) {
  const list = PV_FS[parent] || (PV_FS[parent] = []);
  const path = (parent === "/" ? "" : parent) + "/" + name;
  if (list.some((x) => x.name === name)) throw new Error("目标名称已存在");
  const item = {
    ...(itemLike || {}),
    name,
    isdir: !!isdir,
    path,
    size: isdir ? 0 : Number(size) || 0,
    modified: PV_TS - (list.length * 3600 * 5) - 600,
    extensions: { share: { shared: false } },
    zone: "data",
  };
  list.push(item);
  if (isdir && !PV_FS[path]) PV_FS[path] = [];
  return item;
}

function pvInitFs() {
  if (Object.keys(PV_FS).length) return;
  PV_FS["/"] = [
    { name: "docs", isdir: true, path: "/docs", size: 0, modified: PV_TS - 86000, extensions: { share: { shared: true } }, zone: "data" },
    { name: "media", isdir: true, path: "/media", size: 0, modified: PV_TS - 43200, extensions: { share: { shared: false } }, zone: "data" },
    { name: "photos", isdir: true, path: "/photos", size: 0, modified: PV_TS - 7200, extensions: { share: { shared: false } }, zone: "data" },
    { name: "etc", isdir: true, path: "/etc", size: 0, modified: PV_TS - 190000, extensions: {}, zone: "protected" },
    { name: "usr", isdir: true, path: "/usr", size: 0, modified: PV_TS - 190000, extensions: {}, zone: "protected" },
    { name: "var", isdir: true, path: "/var", size: 0, modified: PV_TS - 190000, extensions: {}, zone: "protected" },
    { name: "boot", isdir: true, path: "/boot", size: 0, modified: PV_TS - 190000, extensions: {}, zone: "protected" },
    { name: "config", isdir: true, path: "/config", size: 0, modified: PV_TS - 190000, extensions: {}, zone: "editable" },
    { name: "readme.md", isdir: false, path: "/readme.md", size: 1832, modified: PV_TS - 3600, extensions: { share: { shared: false } }, zone: "data" },
    { name: "home-video.mp4", isdir: false, path: "/home-video.mp4", size: 482344960, modified: PV_TS - 18000, extensions: { share: { shared: false } }, zone: "data" },
    { name: "archive.tar.gz", isdir: false, path: "/archive.tar.gz", size: 10485760, modified: PV_TS - 90000, extensions: {}, zone: "data" },
  ];
  PV_FS["/docs"] = [
    { name: "guide.pdf", isdir: false, path: "/docs/guide.pdf", size: 234567, modified: PV_TS - 12000, extensions: {}, zone: "data" },
    { name: "notes.txt", isdir: false, path: "/docs/notes.txt", size: 512, modified: PV_TS - 5000, extensions: {}, zone: "data" },
    { name: "budget-2026.xlsx", isdir: false, path: "/docs/budget-2026.xlsx", size: 24500, modified: PV_TS - 300000, extensions: {}, zone: "data" },
    { name: "contract.docx", isdir: false, path: "/docs/contract.docx", size: 48200, modified: PV_TS - 400000, extensions: {}, zone: "data" },
  ];
  PV_FS["/media"] = [
    { name: "Movies", isdir: true, path: "/media/Movies", size: 0, modified: PV_TS - 60000, extensions: {}, zone: "data" },
    { name: "Music", isdir: true, path: "/media/Music", size: 0, modified: PV_TS - 70000, extensions: {}, zone: "data" },
    { name: "interstellar.2014.mkv", isdir: false, path: "/media/interstellar.2014.mkv", size: 12884901888, modified: PV_TS - 800000, extensions: {}, zone: "data" },
    { name: "podcast-ep12.mp3", isdir: false, path: "/media/podcast-ep12.mp3", size: 48234496, modified: PV_TS - 90000, extensions: {}, zone: "data" },
  ];
  PV_FS["/photos"] = [
    { name: "2026-spring", isdir: true, path: "/photos/2026-spring", size: 0, modified: PV_TS - 30000, extensions: {}, zone: "data" },
    { name: "cover.png", isdir: false, path: "/photos/cover.png", size: 3481600, modified: PV_TS - 7200, extensions: {}, zone: "data" },
    { name: "family.jpg", isdir: false, path: "/photos/family.jpg", size: 2252800, modified: PV_TS - 72100, extensions: {}, zone: "data" },
  ];
  PV_FS["/etc"] = [
    { name: "apt", isdir: true, path: "/etc/apt", size: 0, modified: PV_TS - 200000, extensions: {}, zone: "editable" },
    { name: "samba", isdir: true, path: "/etc/samba", size: 0, modified: PV_TS - 200000, extensions: {}, zone: "editable" },
    { name: "hosts", isdir: false, path: "/etc/hosts", size: 412, modified: PV_TS - 200000, extensions: {}, zone: "protected" },
    { name: "shadow", isdir: false, path: "/etc/shadow", size: 1024, modified: PV_TS - 200000, extensions: {}, zone: "forbidden" },
    { name: "ssh", isdir: true, path: "/etc/ssh", size: 0, modified: PV_TS - 200000, extensions: {}, zone: "forbidden" },
  ];
  PV_FS["/etc/ssh"] = [
    { name: "sshd_config", isdir: false, path: "/etc/ssh/sshd_config", size: 3272, modified: PV_TS - 200000, extensions: {}, zone: "forbidden" },
    { name: "ssh_host_ed25519_key", isdir: false, path: "/etc/ssh/ssh_host_ed25519_key", size: 411, modified: PV_TS - 200000, extensions: {}, zone: "forbidden" },
  ];
  PV_FS["/usr"] = [
    { name: "local", isdir: true, path: "/usr/local", size: 0, modified: PV_TS - 200000, extensions: {}, zone: "protected" },
  ];
  PV_FS["/usr/local"] = [
    { name: "bin", isdir: true, path: "/usr/local/bin", size: 0, modified: PV_TS - 200000, extensions: {}, zone: "protected" },
  ];
  PV_FS["/var"] = [
    { name: "lib", isdir: true, path: "/var/lib", size: 0, modified: PV_TS - 200000, extensions: {}, zone: "protected" },
  ];
  PV_FS["/var/lib"] = [
    { name: "rustas", isdir: true, path: "/var/lib/rustas", size: 0, modified: PV_TS - 200000, extensions: {}, zone: "forbidden" },
  ];
  PV_FS["/var/lib/rustas"] = [
    { name: "file-policy.json", isdir: false, path: "/var/lib/rustas/file-policy.json", size: 96, modified: PV_TS - 200000, extensions: {}, zone: "forbidden" },
  ];
  PV_FS["/boot"] = [];
  PV_FS["/etc/apt"] = [
    { name: "sources.list", isdir: false, path: "/etc/apt/sources.list", size: 2048, modified: PV_TS - 200000, extensions: {}, zone: "editable" },
    { name: "sources.list.d", isdir: true, path: "/etc/apt/sources.list.d", size: 0, modified: PV_TS - 200000, extensions: {}, zone: "editable" },
  ];
  PV_FS["/etc/samba"] = [
    { name: "smb.conf", isdir: false, path: "/etc/samba/smb.conf", size: 4096, modified: PV_TS - 200000, extensions: {}, zone: "editable" },
  ];
  PV_FS["/config"] = [
    { name: "proxy.json", isdir: false, path: "/config/proxy.json", size: 1220, modified: PV_TS - 120000, extensions: {}, zone: "editable" },
  ];
}

function pvFilesFor(path) {
  pvInitFs();
  const list = (PV_FS[path] || []).slice().sort((a, b) => (Number(b.isdir) - Number(a.isdir)) || a.name.localeCompare(b.name, "zh-Hans-CN"));
  return { content: list, total: list.length, index: 1, size: 1000 };
}

function pvZoneFor(path) {
  if (path === "/") return "data";
  // the parent's listing carries the authoritative per-item zone chip
  const parent = pvParent(path);
  const name = pvName(path);
  const hit = (PV_FS[parent] || []).find((x) => x.name === name);
  if (hit?.zone) return hit.zone;
  if (path === "/etc" || path === "/etc/apt" || path === "/etc/samba") return "protected";
  if (path.startsWith("/etc/")) return "protected";
  return "data";
}

function pvAddFolder(parent, name) {
  pvInitFs();
  const path = (parent === "/" ? "" : parent) + "/" + name;
  pvAdd(path, true, 0, "data");
  return path;
}

function pvAddFile(parent, name, size) {
  pvInitFs();
  const path = (parent === "/" ? "" : parent) + "/" + name;
  pvAdd(path, false, size, "data");
  return path;
}

function pvDeleteItems(paths) {
  pvInitFs();
  (paths || []).forEach((path) => {
    const parent = pvParent(path);
    const name = pvName(path);
    const list = PV_FS[parent] || [];
    const idx = list.findIndex((x) => x.name === name);
    if (idx >= 0) list.splice(idx, 1);
    // 目录删除时同步移除子树
    Object.keys(PV_FS).forEach((k) => {
      if (k === path || k.startsWith(path + "/")) delete PV_FS[k];
    });
  });
}

function pvMoveItem(from, to) {
  pvInitFs();
  const srcParent = pvParent(from);
  const dstParent = pvParent(to);
  const srcName = pvName(from);
  const dstName = pvName(to);
  const list = PV_FS[srcParent] || [];
  const item = list.find((x) => x.name === srcName);
  if (!item) throw new Error("源项目不存在");
  const targetList = PV_FS[dstParent] || (PV_FS[dstParent] = []);
  if (srcParent === dstParent) {
    if (targetList.some((x) => x.name === dstName && x !== item)) throw new Error("目标名称已存在");
    item.name = dstName;
    item.path = to;
  } else {
    if (targetList.some((x) => x.name === dstName)) throw new Error("目标名称已存在");
    list.splice(list.indexOf(item), 1);
    const moved = pvInsert(dstParent, dstName, item.isdir, item.size, item);
    moved.modified = item.modified;
  }
  if (item.isdir) {
    const oldPrefix = from + "/";
    const nextPrefix = to + "/";
    Object.keys(PV_FS).forEach((k) => {
      if (k === from) {
        PV_FS[to] = PV_FS[k];
        delete PV_FS[k];
      } else if (k.startsWith(oldPrefix)) {
        PV_FS[nextPrefix + k.slice(oldPrefix.length)] = PV_FS[k];
        delete PV_FS[k];
      }
    });
    Object.values(PV_FS).forEach((arr) => {
      arr.forEach((x) => {
        if (x.path === from) x.path = to;
        else if (x.path.startsWith(oldPrefix)) x.path = nextPrefix + x.path.slice(oldPrefix.length);
      });
    });
  }
}

function pvCopyItem(from, to) {
  pvInitFs();
  const srcParent = pvParent(from);
  const dstParent = pvParent(to);
  const srcName = pvName(from);
  const dstName = pvName(to);
  const item = (PV_FS[srcParent] || []).find((x) => x.name === srcName);
  if (!item) throw new Error("源项目不存在");
  const copied = pvInsert(dstParent, dstName, item.isdir, item.size, item);
  copied.modified = item.modified;
  if (item.isdir) {
    const oldPrefix = from + "/";
    const nextPrefix = to + "/";
    PV_FS[to] = [];
    Object.keys(PV_FS).forEach((k) => {
      if (k.startsWith(oldPrefix)) {
        PV_FS[nextPrefix + k.slice(oldPrefix.length)] = PV_FS[k].map((x) => ({
          ...x,
          path: nextPrefix + x.path.slice(oldPrefix.length),
        }));
      }
    });
  }
}

const READONLY_MSG = "系统区只读：写入被保护（可在「编辑区域」标签中开放具体路径）";
const FORBIDDEN_MSG = "黑名单文件：不可读取或下载（确需处理请前往终端）";
const LAYOUT_KEY = "rustas-fileview";

let bound = false;
let loadSeq = 0;
let currentPath = "/";
let currentZone = "data";
let items = [];
let itemMap = new Map();
let sel = new Set();
let clip = null;
let layout = "grid";
try { layout = localStorage.getItem(LAYOUT_KEY) === "list" ? "list" : "grid"; } catch (e) {}

function normalizePath(path) {
  let p = String(path || "/").trim();
  if (!p) return "/";
  if (!p.startsWith("/")) p = "/" + p;
  p = p.replace(/\/{2,}/g, "/");
  if (p.length > 1) p = p.replace(/\/+$/, "");
  return p || "/";
}

function isWritable(zone = currentZone) {
  return zoneWritable(zone);
}

function isSharedItem(it) {
  return !!(it && it.extensions && it.extensions.share && it.extensions.share.shared);
}

/** True when the directory has at least one share (SMB or WebDAV). */
function hasAnyShare(path) {
  const { smb, webdav } = shareByProto(path);
  return !!(smb || webdav);
}

/** Short label for the dir's protocol chips: "SMB", "WebDAV", "SMB+WebDAV". */
function shareProtoLabel(path) {
  const { smb, webdav } = shareByProto(path);
  if (smb && webdav) return "SMB + WebDAV";
  if (webdav) return "WebDAV";
  return "SMB";
}

/** Chips shown next to a shared item (one per protocol). */
function shareChips(path) {
  const { smb, webdav } = shareByProto(path);
  const out = [];
  if (smb) out.push(`<span class="chip brand" title="已通过 SMB 共享">${ico("i-share")}SMB</span>`);
  if (webdav) out.push(`<span class="chip neutral" title="已通过 WebDAV 共享">${ico("i-globe")}WebDAV</span>`);
  return out.join("");
}

function updateClip() {
  const hint = $("#files-clip-hint");
  if (hint) {
    if (clip) {
      hint.textContent = `剪贴板：${clip.mode === "cut" ? "剪切" : "复制"} ${clip.path}（点击取消）`;
      hint.title = "点击清空剪贴板";
      hint.style.cursor = "pointer";
    } else {
      hint.textContent = "";
      hint.title = "";
      hint.style.cursor = "";
    }
  }
  const btn = $("#btn-paste");
  const label = $("#btn-paste-label");
  if (btn) btn.classList.toggle("hidden", !(clip && isWritable()));
  if (label && clip) label.textContent = `粘贴到此处（${clip.mode === "cut" ? "剪切" : "复制"}）`;
}

function updateControls() {
  const writable = isWritable();
  const upload = $("#btn-upload");
  const folder = $("#btn-new-folder");
  if (upload) {
    upload.dataset.writable = String(writable);
    upload.setAttribute("aria-disabled", String(!writable));
  }
  if (folder) {
    folder.dataset.writable = String(writable);
    folder.setAttribute("aria-disabled", String(!writable));
  }

  const shareBtn = $("#btn-share-dir");
  const shareLabel = $("#btn-share-label");
  const canShareHere = currentPath !== "/" && writable;
  if (shareBtn) {
    shareBtn.classList.toggle("hidden", !canShareHere);
    const shared = hasAnyShare(currentPath);
    const both = shareProtoLabel(currentPath) === "SMB + WebDAV";
    shareBtn.classList.toggle("tonal", shared);
    shareBtn.classList.toggle("ghost", !shared);
    shareBtn.title = shared
      ? `当前目录已共享（${shareProtoLabel(currentPath)}）。点击管理或取消共享`
      : "共享当前目录（SMB 或 WebDAV）";
    shareBtn.dataset.shared = shared ? (both ? "both" : "one") : "none";
  }
  if (shareLabel) {
    shareLabel.textContent = hasAnyShare(currentPath) ? "管理共享" : "共享此目录";
  }

  updateClip();

  const delBtn = $("#btn-delete-sel");
  const delLabel = $("#btn-delete-sel-label");
  const showDel = sel.size > 0 && writable;
  if (delBtn) delBtn.classList.toggle("hidden", !showDel);
  if (delLabel) delLabel.textContent = `删除 (${sel.size})`;

  const up = $("#files-up");
  if (up) {
    up.disabled = currentPath === "/";
  }

  const meta = $("#files-selection-meta");
  if (meta) {
    if (!sel.size) meta.textContent = "";
    else if (sel.size === 1) meta.textContent = "已选择 1 项";
    else meta.textContent = `已选择 ${sel.size} 项`;
  }
  const count = $("#files-count");
  if (count && Number.isFinite(Number(count.dataset.total || ""))) {
    // Text already written during render; keep unchanged.
  }
}

function fcItemClass(it) {
  if (it.isdir) return "dir";
  return ftypeOf(it.name).cls;
}

function fcItemIcon(it) {
  if (it.isdir) return "i-folder";
  return ftypeOf(it.name).icon;
}

function fcItemTypeLabel(it) {
  if (it.isdir) return "文件夹";
  return ftypeOf(it.name).label;
}

/* 权限区域附加标识：网格 / 列表 / 面包屑 / 提示条统一用同一套带色标识，
   与「数据区 / 可编辑 / 系统区只读 / 受保护」四类权限一一对应。 */
function zoneTag(zone, { full = false } = {}) {
  const z = zone || "data";
  const meta = {
    data: { icon: "i-folder", short: "可写", full: "数据区 · 可写", tip: "数据区：天然可写、可上传、可删除" },
    editable: { icon: "i-edit", short: "可编辑", full: "可编辑 · 可写", tip: "可编辑区：系统区白名单路径，已开放写入" },
    protected: { icon: "i-lock", short: "只读", full: "系统区 · 只读", tip: "系统区只读：可浏览、下载、复制" },
    forbidden: { icon: "i-shield", short: "黑名单", full: "黑名单 · 不可读", tip: "黑名单区：可浏览目录与文件名，但不可读取、下载或写入；如需处理请用终端" },
  }[z] || { icon: "i-folder", short: "可写", full: "数据区", tip: "数据区" };
  return `<span class="chip zone-chip zone-${z}" data-zone="${z}" title="${esc(meta.tip)}">${ico(meta.icon)}${esc(full ? meta.full : meta.short)}</span>`;
}

function fcMetaChips(it) {
  const zone = it.zone || "data";
  const parts = [];
  if (it.isdir && shareByProto(it.path).smb || it.isdir && shareByProto(it.path).webdav) {
    parts.push(shareChips(it.path));
  } else if (isSharedItem(it)) {
    parts.push(`<span class="chip brand" title="已共享">${ico("i-share")}共享</span>`);
  }
  if (zone !== "data") parts.push(zoneTag(zone));
  return parts.join("");
}

function listZoneMark(zone) {
  if (!zone || zone === "data") return "";
  const icon = zone === "editable" ? "i-edit" : zone === "forbidden" ? "i-shield" : "i-lock";
  const tip = zone === "editable" ? "可编辑区：已开放写入" : zone === "forbidden" ? "黑名单区：不可读取、下载或写入" : "系统只读区";
  return `<span class="l-zone-mark" data-zone="${esc(zone)}" title="${esc(tip)}">${ico(icon)}</span>`;
}

function tileHtml(it) {
  const zone = it.zone || "data";
  const cls = fcItemClass(it);
  const selected = sel.has(it.path);
  const icon = fcItemIcon(it);
  const typeTip = fcItemTypeLabel(it);
  const shared = isSharedItem(it) || (it.isdir && hasAnyShare(it.path));
  if (it.up) {
    return `<div class="tile dir up" role="button" tabindex="0" data-path="${esc(it.path)}" data-isdir="true" data-zone="data" title="返回上一级" aria-label="返回上一级">
      <span class="t-ico-wrap"><span class="t-ico">${ico("i-arrow-up")}</span></span>
      <div class="t-name">..</div>
    </div>`;
  }
  return `<div class="tile ${cls}${selected ? " selected" : ""}${zone === "forbidden" ? " forbidden" : ""}" role="button" tabindex="0"
      data-path="${esc(it.path)}" data-isdir="${it.isdir ? "true" : "false"}" data-zone="${esc(zone)}"
      title="${esc(it.name)}（${esc(typeTip)}）" aria-pressed="${selected ? "true" : "false"}">
    <span class="t-check" aria-hidden="true">${ico("i-check")}</span>
    <button class="t-dots" type="button" data-dots title="操作" aria-label="${esc(it.name)} 的操作">${ico("i-more")}</button>
    <span class="t-ico-wrap"><span class="t-ico">${ico(icon)}</span>${zoneMark(zone)}</span>
    <div class="t-name">${esc(it.name)}</div>
    <div class="t-meta">${it.isdir ? shareChips(it.path) : shared ? `<span class="chip brand">${ico("i-share")}共享</span>` : ""}${zone !== "data" ? zoneTag(zone) : ""}</div>
  </div>`;
}

function rowHtml(it) {
  const zone = it.zone || "data";
  const cls = fcItemClass(it);
  const selected = sel.has(it.path);
  const icon = fcItemIcon(it);
  const typeTip = fcItemTypeLabel(it);
  const shared = isSharedItem(it) || (it.isdir && hasAnyShare(it.path));
  if (it.up) {
    return `<div class="list-row dir up" role="button" tabindex="0" data-path="${esc(it.path)}" data-isdir="true" data-zone="data" title="返回上一级">
      <span class="l-name-wrap">
        <span class="l-ico-wrap"><span class="l-ico">${ico("i-arrow-up")}</span></span>
        <span class="l-name">..</span>
        <span class="l-badges"></span>
      </span>
      <span class="l-size">—</span>
      <span class="l-modified">—</span>
      <span></span>
    </div>`;
  }
  const size = it.isdir ? "—" : fmtSize(it.size);
  const modified = fmtEpoch(it.modified, "—");
  const badges = [];
  if (it.isdir) badges.push(shareChips(it.path));
  else if (shared) badges.push(`<span class="chip brand">${ico("i-share")}共享</span>`);
  badges.push(zoneTag(zone));
  return `<div class="list-row ${cls}${selected ? " selected" : ""}" role="button" tabindex="0"
      data-path="${esc(it.path)}" data-isdir="${it.isdir ? "true" : "false"}" data-zone="${esc(zone)}"
      title="${esc(it.name)}（${esc(typeTip)}）" aria-pressed="${selected ? "true" : "false"}">
    <span class="l-name-wrap">
      <span class="l-ico-wrap"><span class="l-ico">${ico(icon)}</span>${listZoneMark(zone)}</span>
      <span class="l-name">${esc(it.name)}</span>
      <span class="l-badges">${badges.join("")}</span>
    </span>
    <span class="l-size">${esc(size)}</span>
    <span class="l-modified">${esc(modified)}</span>
    <button class="l-dots" type="button" data-dots title="操作" aria-label="${esc(it.name)} 的操作">${ico("i-more")}</button>
  </div>`;
}

function gridMessage(kind, title, text, retry = false) {
  const errorCls = kind === "error" ? " error" : "";
  return `<div class="grid-msg${errorCls}">
    <span class="empty-ico">${ico(kind === "error" ? "i-warning" : "i-folder")}</span>
    <strong>${esc(title)}</strong>
    <span>${esc(text)}</span>
    ${retry ? `<button class="btn outline small" type="button" data-files-act="retry">${ico("i-refresh")}重试</button>` : ""}
  </div>`;
}

function listMessage(kind, title, text, retry = false) {
  const errorCls = kind === "error" ? " error" : "";
  return `<div class="list-msg${errorCls}">
    <span class="empty-ico">${ico(kind === "error" ? "i-warning" : "i-folder")}</span>
    <strong>${esc(title)}</strong>
    <span>${esc(text)}</span>
    ${retry ? `<button class="btn outline small" type="button" data-files-act="retry">${ico("i-refresh")}重试</button>` : ""}
  </div>`;
}

function applyLayout() {
  const grid = $("#files-grid");
  const list = $("#files-list");
  if (!grid || !list) return;
  grid.classList.toggle("hidden", layout === "list");
  list.classList.toggle("hidden", layout !== "list");
  $$("#file-view-toggle [data-layout]").forEach((b) => {
    b.setAttribute("aria-pressed", String(b.dataset.layout === layout));
  });
}

function renderBreadcrumb() {
  const bc = $("#files-breadcrumb");
  if (!bc) return;
  const parts = currentPath.split("/").filter(Boolean);
  let html = `<button class="crumb${parts.length ? "" : " current"}" type="button" data-crumb-path="/"${parts.length ? "" : ' aria-current="page"'}>${ico("i-home", "ico-sm")}<span>根目录</span></button>`;
  let acc = "";
  parts.forEach((part, i) => {
    acc += "/" + part;
    const last = i === parts.length - 1;
    html += `<span class="crumb-sep" aria-hidden="true">/</span>`;
    html += `<button class="crumb${last ? " current" : ""}" type="button" data-crumb-path="${esc(acc)}"${last ? ' aria-current="page"' : ""} title="${esc(acc)}"><span>${esc(part)}</span></button>`;
  });
  html += `<span class="crumb-chips">${zoneTag(currentZone, { full: true })}</span>`;
  bc.innerHTML = html;
}

function renderZoneBanner() {
  const host = $("#files-zone-banner");
  if (!host) return;
  if (currentZone === "protected") {
    host.innerHTML = `<div class="infobar neutral">
      ${ico("i-lock")}
      <div class="ib-main">
        <div class="ib-title">系统区只读 <span class="ib-zone-mark" data-zone="protected">只读</span></div>
        <div class="ib-desc">此目录下的内容可以浏览、下载、复制路径或复制；重命名、剪切、删除与上传等写入操作受保护。 <button class="btn tonal small" type="button" data-files-act="go-policy">${ico("i-shield", "ico-sm")}开放此路径</button></div>
      </div>
    </div>`;
  } else if (currentZone === "editable") {
    host.innerHTML = `<div class="infobar purple">
      ${ico("i-edit")}
      <div class="ib-main">
        <div class="ib-title">可编辑区 <span class="ib-zone-mark" data-zone="editable">可写</span></div>
        <div class="ib-desc">此路径已加入可编辑区白名单，可写、可删除与重命名；黑名单文件（密钥、密码等）始终不可触碰。</div>
      </div>
    </div>`;
  } else if (currentZone === "forbidden") {
    host.innerHTML = `<div class="infobar danger">
      ${ico("i-shield")}
      <div class="ib-main">
        <div class="ib-title">黑名单区 <span class="ib-zone-mark" data-zone="forbidden">黑名单</span></div>
        <div class="ib-desc">此目录只展示文件名与元数据：内容不可读取、不可下载，也不可加入可编辑区。确需处理请前往「终端」（nsenter / chroot 宿主机 root 操作）。</div>
      </div>
    </div>`;
  } else {
    host.innerHTML = "";
  }
}

function paintItems() {
  const grid = $("#files-grid");
  const list = $("#files-list");
  if (!grid || !list) return;
  const listItems = [];
  if (currentPath !== "/") {
    listItems.push({ up: true, path: parentPath(currentPath), name: "..", isdir: true, zone: "data", size: 0, modified: "0", extensions: {} });
  }
  listItems.push(...items);

  if (!items.length) {
    grid.innerHTML = listItems.map(tileHtml).join("") +
      gridMessage("empty", "此文件夹为空", "还没有文件。可点击上方「上传文件」或「新建文件夹」。");
    list.innerHTML = `<div class="list-head"><span>名称</span><span>大小</span><span>修改时间</span><span></span></div>` +
      listItems.map(rowHtml).join("") +
      listMessage("empty", "此文件夹为空", "还没有文件。可点击上方「上传文件」或「新建文件夹」。");
  } else {
    grid.innerHTML = listItems.map(tileHtml).join("");
    list.innerHTML = `<div class="list-head"><span>名称</span><span>大小</span><span>修改时间</span><span></span></div>` +
      listItems.map(rowHtml).join("");
  }
  updateControls();
}

function showLoadError(message) {
  const grid = $("#files-grid");
  const list = $("#files-list");
  if (grid) grid.innerHTML = gridMessage("error", "目录加载失败", message || "未知错误", true);
  if (list) {
    list.innerHTML = `<div class="list-head"><span>名称</span><span>大小</span><span>修改时间</span><span></span></div>` +
      listMessage("error", "目录加载失败", message || "未知错误", true);
  }
  const count = $("#files-count");
  if (count) {
    count.textContent = "";
    delete count.dataset.total;
  }
  items = [];
  itemMap = new Map();
  sel.clear();
  renderInspector();
  updateControls();
}

function showLoading() {
  const grid = $("#files-grid");
  const list = $("#files-list");
  if (grid) grid.innerHTML = `<div class="grid-msg"><span class="spinner"></span><span>正在读取目录…</span></div>`;
  if (list) {
    list.innerHTML = `<div class="list-head"><span>名称</span><span>大小</span><span>修改时间</span><span></span></div>` +
      `<div class="list-msg"><span class="spinner"></span><span>正在读取目录…</span></div>`;
  }
}

async function loadFiles() {
  const my = ++loadSeq;
  const grid = $("#files-grid");
  const list = $("#files-list");
  applyLayout();
  showLoading();
  const refreshBtn = $("#files-refresh");
  if (refreshBtn) refreshBtn.disabled = true;
  try {
    let data;
    let zone;
    if (PREVIEW_MODE) {
      data = pvFilesFor(currentPath);
      zone = pvZoneFor(currentPath);
    } else {
      [data, zone] = await Promise.all([
        api(`/v1/file?path=${encodeURIComponent(currentPath)}&index=1&size=1000`),
        api(`/v1/file/zone?path=${encodeURIComponent(currentPath)}`),
      ]);
    }
    if (my !== loadSeq) return;
    currentZone = typeof zone === "string" && zone ? zone : "data";
    items = Array.isArray(data?.content) ? data.content.map((it) => ({
      ...it,
      zone: it.zone || "data",
    })) : [];
    itemMap = new Map(items.map((it) => [it.path, it]));
    // Keep only selections that still exist in this directory.
    Array.from(sel).forEach((p) => { if (!itemMap.has(p)) sel.delete(p); });
    const count = $("#files-count");
    if (count) {
      const total = Number.isFinite(Number(data?.total)) ? Number(data.total) : items.length;
      count.textContent = `${total} 项`;
      count.dataset.total = String(total);
    }
    if (grid && list) {
      renderBreadcrumb();
      renderZoneBanner();
      paintItems();
      renderInspector();
    }
    // Refresh share markers silently when a directory contains folder rows.
    if (items.some((it) => it.isdir)) {
      loadSharesMap().then(() => {
        if (my !== loadSeq) return;
        updateControls();
        paintItems();
        renderInspector();
        if (shareDialog && shareDialog.dirPath === currentPath) {
          const body = shareDialog.ctx.dialogEl.querySelector(".dialog-body");
          if (body) body.innerHTML = shareDialog.render();
        }
      }).catch(() => {});
    }
  } catch (e) {
    if (my !== loadSeq) return;
    currentZone = "data";
    renderBreadcrumb();
    renderZoneBanner();
    showLoadError(e?.message || "加载失败");
    if (!e?.unauthorized) {
      // Only surface a toast for unexpected failures; the inline state has retry.
      toast("目录加载失败：" + (e?.message || "未知错误"), "err");
    }
  } finally {
    if (my === loadSeq && refreshBtn) refreshBtn.disabled = false;
  }
}

function syncSelectionDom() {
  $$("#files-grid .tile, #files-list .list-row").forEach((el) => {
    const p = el.dataset.path;
    if (!p || el.classList.contains("up")) return;
    const on = sel.has(p);
    el.classList.toggle("selected", on);
    if (!el.classList.contains("up")) el.setAttribute("aria-pressed", String(on));
  });
}

function toggleSelect(it) {
  if (!it || it.up) return;
  // Blacklisted items are "visible but not downloadable/readable": they can be
  // selected (Inspector shows metadata + copy path), read/download stay blocked.
  if (sel.has(it.path)) sel.delete(it.path);
  else sel.add(it.path);
  syncSelectionDom();
  updateControls();
  renderInspector();
  if (sel.size) showInspectorPane();
}

function openItem(it) {
  if (!it) return;
  if (it.isdir) {
    currentPath = normalizePath(it.path);
    sel.clear();
    loadFiles();
  } else {
    toggleSelect(it);
  }
}

function handleContainerActivate(source) {
  if (!source || typeof source.closest !== "function") return;
  if (source.closest("[data-dots]")) return;
  const target = source.closest(".tile, .list-row");
  if (!target) return;
  const p = target.dataset.path;
  if (!p) return;
  if (target.classList.contains("up")) {
    currentPath = normalizePath(p);
    sel.clear();
    loadFiles();
    return;
  }
  const it = itemMap.get(p);
  if (it) openItem(it);
}

function openRowMenu(anchor, it) {
  if (!it) return;
  const zone = it.zone || "data";
  const writable = zoneWritable(zone);
  if (zone === "forbidden") {
    openMenu(anchor, [
      { heading: it.name },
      { label: "复制路径", icon: "i-copy", onClick: () => copyText(it.path, "路径已复制") },
      { sep: true },
      { label: "黑名单文件：不可读取/下载", icon: "i-lock", onClick: () => toast(FORBIDDEN_MSG, "err") },
    ]);
    return;
  }
  const sp = it.isdir ? shareByProto(it.path) : { smb: null, webdav: null };
  const menu = [
    { heading: it.name },
    { label: "下载", icon: "i-download", onClick: () => downloadItem(it) },
    { label: "拷贝路径", icon: "i-copy", onClick: () => copyText(it.path, "路径已复制") },
    { label: "复制", icon: "i-copy", onClick: () => setClip("copy", it) },
  ];
  if (writable) {
    menu.push({ label: "重命名", icon: "i-edit", onClick: () => renameDialog(it) });
    menu.push({ label: "剪切", icon: "i-cut", onClick: () => setClip("cut", it) });
  }
  if (it.isdir && it.path !== "/" && writable) {
    menu.push({
      label: sp.smb ? "取消 SMB 共享" : "共享此目录（SMB）",
      icon: "i-share",
      onClick: () => toggleShare(it.path, "smb"),
    });
    menu.push({
      label: sp.webdav ? "取消 WebDAV 共享" : "共享此目录（WebDAV）",
      icon: "i-globe",
      onClick: () => toggleShare(it.path, "webdav"),
    });
  }
  menu.push({ sep: true });
  if (writable) {
    menu.push({ label: "删除", icon: "i-trash", danger: true, onClick: () => deleteOne(it) });
  } else {
    menu.push({
      label: "系统区只读",
      icon: "i-lock",
      onClick: () => toast(READONLY_MSG, "err"),
    });
  }
  openMenu(anchor, menu);
}

function downloadItem(it) {
  if (!it) return;
  if ((it.zone || "data") === "forbidden") {
    toast(FORBIDDEN_MSG, "err");
    return;
  }
  if (PREVIEW_MODE) {
    toast(`样板间不提供真实下载（演示）：${it.path}`, "ok");
    return;
  }
  window.open(`/v1/file/download?path=${encodeURIComponent(it.path)}`, "_blank", "noopener");
}

function setClip(mode, it) {
  clip = { mode, path: it.path, isdir: !!it.isdir };
  toast(mode === "cut" ? "已剪切，切换目录后粘贴" : "已复制，切换目录后粘贴", "ok");
  updateControls();
  renderInspector();
}

/** Share/unshare a directory for ONE protocol. `protocol` undefined →
 *  create an SMB share (or, when the dir is shared at all, open the picker). */
async function toggleShare(dirPath, protocol) {
  if (!dirPath || dirPath === "/") return;
  const zone = currentZone;
  if (!zoneWritable(zone) && !(itemMap.get(dirPath)?.zone && zoneWritable(itemMap.get(dirPath).zone))) {
    toast(READONLY_MSG, "err");
    return;
  }
  const proto = String(protocol || "").toLowerCase();
  if (proto === "smb" || proto === "webdav") {
    const existing = shareByProto(dirPath)[proto];
    if (existing) {
      const pLabel = proto === "webdav" ? "WebDAV" : "SMB";
      const name = existing.name || baseName(dirPath) || "共享";
      const ok = await confirmDialog({
        title: `取消 ${pLabel} 共享`,
        message: `确定取消 ${pLabel} 共享「${name}」？`,
        detail: "取消后仅该协议的客户端无法继续访问此目录（另一协议的共享不受影响）；目录中的文件不会被删除。",
        confirmText: "取消共享",
        cancelText: "保留共享",
        danger: true,
        icon: "i-share",
      });
      if (!ok) return;
      const done = await deleteShare(existing, { fromShares: false });
      if (done) {
        await loadFiles();
        notifySharesChanged();
      }
    } else {
      const done = await createShare(dirPath, proto);
      if (done) {
        await loadFiles();
        notifySharesChanged();
      }
    }
    return;
  }
  // No explicit protocol: if the dir already has any share, ask what to do.
  const cur = shareByProto(dirPath);
  if (cur.smb || cur.webdav) {
    openShareDialog(dirPath);
    return;
  }
  const done = await createShare(dirPath, "smb");
  if (done) {
    await loadFiles();
    notifySharesChanged();
  }
}

let shareDialog = null; // { dirPath, ctx, render } while the protocol picker is open

/** Small dialog with one row per protocol: share / unshare that protocol. */
function openShareDialog(dirPath) {
  const name = baseName(dirPath) || dirPath;
  const render = () => {
    const sp = shareByProto(dirPath);
    const row = (proto, label, icon, share) => `<div class="share-proto-row" data-share-proto="${proto}">
      <span class="spr-ico">${ico(icon)}</span>
      <span class="spr-main"><span class="spr-label">${label}</span>
        <span class="spr-sub">${share ? `已共享为「${esc(share.name)}」` : proto === "webdav" ? "http://主机:1445/dav/…" : "\\主机\\共享名"}</span>
      </span>
      <button class="btn small ${share ? "outline" : "tonal"}" type="button" data-share-toggle="${proto}">${share ? "取消共享" : "共享"}</button>
    </div>`;
    return `<p>目录 <code>${esc(dirPath)}</code> 可分别通过一种协议共享；SMB 与 WebDAV 互不影响。</p>
      <div class="share-proto-list">${row("smb", "SMB（Samba）", "i-folder-shared", sp.smb)}${row("webdav", "WebDAV", "i-globe", sp.webdav)}</div>
      <div class="dialog-note">${ico("i-info")}<span>客户端连接使用与 Rustas 相同的登录账号和密码。</span></div>`;
  };
  openDialog({
    title: `共享「${name}」`,
    icon: "i-share",
    bodyHtml: render(),
    actions: [{ label: "关闭", kind: "ghost", value: null }],
    onMount(ctx) {
      shareDialog = { dirPath, ctx, render };
      ctx.dialogEl.addEventListener("click", async (event) => {
        const btn = event.target.closest("[data-share-toggle]");
        if (!btn) return;
        const p = btn.dataset.shareToggle;
        ctx.setBusy(btn, true);
        try {
          const sp = shareByProto(dirPath);
          const existing = sp[p];
          if (existing) {
            const ok = await deleteShare(existing, { fromShares: false });
            if (!ok) return;
          } else {
            const ok = await createShare(dirPath, p);
            if (!ok) return;
          }
          await loadFiles();
          notifySharesChanged();
          if (shareDialog && shareDialog.dirPath === dirPath) {
            const body = shareDialog.ctx.dialogEl.querySelector(".dialog-body");
            if (body) body.innerHTML = render();
          }
        } finally {
          ctx.setBusy(btn, false);
        }
      });
    },
  }).then(() => {
    if (shareDialog && shareDialog.dirPath === dirPath) shareDialog = null;
  });
}

async function uploadFile(file) {
  if (!isWritable()) {
    toast(READONLY_MSG, "err");
    return;
  }
  if (!file) return;
  const btn = $("#btn-upload");
  const label = $("#btn-upload-label");
  if (btn) btn.classList.add("loading");
  if (label) label.textContent = "上传中…";
  const fd = new FormData();
  fd.append("file", file);
  try {
    if (PREVIEW_MODE) {
      window.setTimeout(() => {
        pvAddFile(currentPath, file.name, file.size || 0);
        toast("上传成功：" + file.name + "（样板间演示）", "ok");
        if (btn) btn.classList.remove("loading");
        if (label) label.textContent = "上传文件";
        loadFiles();
      }, 520);
      return;
    }
    await api(`/v1/file/upload?path=${encodeURIComponent(currentPath)}`, { method: "POST", body: fd });
    toast("上传成功：" + file.name, "ok");
    await loadFiles();
  } catch (e) {
    toast("上传失败：" + (e?.message || "未知错误"), "err");
  } finally {
    if (btn) btn.classList.remove("loading");
    if (label) label.textContent = "上传文件";
  }
}

function newFolderDialog() {
  if (!isWritable()) {
    toast(READONLY_MSG, "err");
    return;
  }
  const base = currentPath;
  openDialog({
    title: "新建文件夹",
    icon: "i-folder-plus",
    bodyHtml: `<p>将在 <code>${esc(base === "/" ? "/" : base + "/")}</code> 下创建新文件夹。</p>
      <div class="field">
        <label for="new-folder-name">文件夹名称</label>
        <input id="new-folder-name" class="input" type="text" maxlength="255" autocomplete="off" spellcheck="false" placeholder="输入文件夹名称" autofocus>
      </div>`,
    actions: [
      { label: "取消", kind: "ghost", value: null },
      {
        label: "创建",
        kind: "primary",
        icon: "i-plus",
        onClick: async (ctx) => {
          const input = $("#new-folder-name", ctx.dialogEl);
          const name = (input?.value || "").trim();
          if (!name) throw new Error("请输入文件夹名称");
          if (name === "." || name === ".." || /[\/\\]/.test(name)) throw new Error("文件夹名称不能包含斜杠，也不能是 . 或 ..");
          const target = (base === "/" ? "/" : base + "/") + name;
          ctx.setBusy(ctx.button, true);
          ctx.setError("");
          try {
            if (PREVIEW_MODE) {
              pvAddFolder(base === "/" ? "/" : base, name);
            } else {
              await apiJSON("/v1/folder", "POST", { path: target });
            }
          } catch (e) {
            ctx.setError(e?.message || "创建失败");
            return false;
          } finally {
            ctx.setBusy(ctx.button, false);
          }
          toast("创建成功", "ok");
          loadFiles();
          return true;
        },
      },
    ],
    onMount(ctx) {
      const input = $("#new-folder-name", ctx.dialogEl);
      if (input) input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          ctx.buttons[1]?.click();
        }
      });
    },
  });
}

function renameDialog(it) {
  const zone = it.zone || "data";
  if (!zoneWritable(zone)) {
    toast(READONLY_MSG, "err");
    return;
  }
  openDialog({
    title: "重命名",
    icon: "i-edit",
    bodyHtml: `<p>当前路径：<code>${esc(it.path)}</code></p>
      <div class="field">
        <label for="rename-input">新名称</label>
        <input id="rename-input" class="input" type="text" maxlength="255" autocomplete="off" spellcheck="false" value="${esc(it.name)}" autofocus>
      </div>`,
    actions: [
      { label: "取消", kind: "ghost", value: null },
      {
        label: "保存",
        kind: "primary",
        icon: "i-check",
        onClick: async (ctx) => {
          const input = $("#rename-input", ctx.dialogEl);
          const nn = (input?.value || "").trim();
          if (!nn) throw new Error("请输入新名称");
          if (nn === it.name) return true;
          if (nn === "." || nn === ".." || /[\/\\]/.test(nn)) throw new Error("名称不能包含斜杠，也不能是 . 或 ..");
          const parentDir = parentPath(it.path);
          const target = PREVIEW_MODE
            ? (parentDir === "/" ? "" : parentDir.replace(/\/+$/, "")) + "/" + nn
            : joinPath(parentDir, nn);
          ctx.setBusy(ctx.button, true);
          ctx.setError("");
          try {
            if (PREVIEW_MODE) {
              pvMoveItem(it.path, target);
            } else {
              await apiJSON("/v1/batch/move", "POST", { from: it.path, to: target });
            }
          } catch (e) {
            ctx.setError(e?.message || "重命名失败");
            return false;
          } finally {
            ctx.setBusy(ctx.button, false);
          }
          sel.clear();
          toast("已重命名", "ok");
          loadFiles();
          return true;
        },
      },
    ],
    onMount(ctx) {
      const input = $("#rename-input", ctx.dialogEl);
      if (input) {
        input.focus();
        input.select();
        input.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            ctx.buttons[1]?.click();
          }
        });
      }
    },
  });
}

async function deleteOne(it) {
  const zone = it.zone || "data";
  if (!zoneWritable(zone)) {
    toast(READONLY_MSG, "err");
    return;
  }
  const msg = `确定删除 ${it.path} ？` + (it.isdir ? "（目录连同其全部内容将被删除）" : "");
  const ok = await confirmDialog({
    title: "删除确认",
    message: msg,
    detail: "删除的内容会移入回收站并保留 30 天，之后自动清理。",
    confirmText: "删除",
    cancelText: "取消",
    danger: true,
    icon: "i-trash",
  });
  if (!ok) return;
  try {
    if (PREVIEW_MODE) {
      pvDeleteItems([it.path]);
    } else {
      await api("/v1/batch/delete", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: [{ path: it.path }] }),
      });
    }
    sel.delete(it.path);
    toast("已删除", "ok");
    await loadFiles();
  } catch (e) {
    toast("删除失败：" + (e?.message || "未知错误"), "err");
  }
}

async function deleteSelected() {
  if (!sel.size) return;
  if (!isWritable()) {
    toast(READONLY_MSG, "err");
    return;
  }
  const paths = Array.from(sel);
  const ok = await confirmDialog({
    title: "批量删除",
    message: `确定删除选中的 ${paths.length} 个项目？`,
    detail: "选中的文件与目录会移入回收站并保留 30 天；目录会连同其全部内容一并删除。",
    confirmText: `删除 ${paths.length} 项`,
    cancelText: "取消",
    danger: true,
    icon: "i-trash",
  });
  if (!ok) return;
  try {
    if (PREVIEW_MODE) {
      pvDeleteItems(paths);
    } else {
      await api("/v1/batch/delete", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: paths.map((p) => ({ path: p })) }),
      });
    }
    sel.clear();
    toast("已删除", "ok");
    await loadFiles();
  } catch (e) {
    toast("删除失败：" + (e?.message || "未知错误"), "err");
  }
}

async function pasteClip() {
  if (!clip) return;
  if (!isWritable()) {
    toast(READONLY_MSG, "err");
    return;
  }
  const name = baseName(clip.path);
  const target = PREVIEW_MODE
    ? (currentPath === "/" ? "" : currentPath.replace(/\/+$/, "")) + "/" + name
    : joinPath(currentPath, name);
  if (target === clip.path) {
    toast("源与目标是同一位置", "err");
    return;
  }
  const mode = clip.mode;
  const url = mode === "copy" ? "/v1/batch/copy" : "/v1/batch/move";
  const pasteBtn = $("#btn-paste");
  if (pasteBtn) pasteBtn.classList.add("loading");
  try {
    if (PREVIEW_MODE) {
      if (mode === "cut") pvMoveItem(clip.path, target);
      else pvCopyItem(clip.path, target);
    } else {
      await apiJSON(url, "POST", { from: clip.path, to: target });
    }
    toast("已粘贴", "ok");
    if (mode === "cut") clip = null;
    await loadFiles();
  } catch (e) {
    toast("粘贴失败：" + (e?.message || "未知错误"), "err");
  } finally {
    if (pasteBtn) pasteBtn.classList.remove("loading");
    updateControls();
  }
}

/* --------------------------------------------------------------------------
   Inspector
   -------------------------------------------------------------------------- */
function actionBtn(act, label, icon, kind, extra = "") {
  return `<button class="btn ${kind}${extra ? " " + extra : ""}" type="button" data-insp-act="${act}">${ico(icon)}<span>${esc(label)}</span></button>`;
}

function renderInspector() {
  const host = $("#files-inspector-body");
  if (!host) return;
  if (!sel.size) {
    host.innerHTML = `<div class="insp-empty">
      <span class="empty-ico">${ico("i-info")}</span>
      <strong>选择文件查看详情</strong>
      <p>点击文件可查看属性并进行下载、复制、重命名或删除；点击文件夹进入目录。</p>
    </div>`;
    return;
  }

  const selected = Array.from(sel).map((p) => itemMap.get(p)).filter(Boolean);
  if (!selected.length) {
    sel.clear();
    renderInspector();
    return;
  }

  if (selected.length > 1) {
    const writable = selected.every((it) => zoneWritable(it.zone || "data"));
    const totalSize = selected.reduce((sum, it) => sum + (it.isdir ? 0 : Number(it.size) || 0), 0);
    const names = selected.map((it) => it.name).join("、");
    host.innerHTML = `
      <div class="insp-hero">
        <span class="insp-icon" data-zone="data" data-type="file">${ico("i-check-circle")}</span>
        <div class="insp-hero-main">
          <div class="insp-name">已选择 ${selected.length} 项</div>
          <div class="insp-path" title="${esc(names)}">${esc(names)}</div>
          <div class="insp-tags"><span class="chip brand">${ico("i-check")}多选</span></div>
        </div>
      </div>
      <div class="insp-section">
        <div class="insp-section-title">选择摘要</div>
        <div class="detail-grid">
          <div class="k">文件数</div><div class="v">${selected.length} 项</div>
          <div class="k">文件总大小</div><div class="v">${esc(fmtSize(totalSize))}</div>
        </div>
      </div>
      <div class="insp-section">
        <div class="insp-section-title">批量操作</div>
        <div class="insp-actions">
          ${actionBtn("copy-paths", "复制所选路径", "i-copy", "outline")}
          ${actionBtn("clear-sel", "取消选择", "i-close", "ghost")}
        </div>
      </div>
      ${writable
        ? `<div class="insp-actions"><button class="btn danger" type="button" data-insp-act="delete-sel">${ico("i-trash")}删除所选（${selected.length}）</button></div>`
        : `<div class="insp-note">${ico("i-lock")} 所选项目中包含只读区域的内容，仅可复制路径，无法批量删除。</div>`}
    `;
    return;
  }

  const it = selected[0];
  const zone = it.zone || "data";
  const writable = zoneWritable(zone);
  const forbidden = zone === "forbidden";
  const ft = it.isdir ? { cls: "dir", icon: "i-folder", label: "文件夹" } : ftypeOf(it.name);
  const sp = shareByProto(it.path);
  const shared = !!(sp.smb || sp.webdav);
  const modified = fmtEpoch(it.modified, "—");
  const tags = [
    `<span class="chip neutral">${ico(ft.icon)}${esc(ft.label)}</span>`,
    `<span class="chip zone-chip" data-zone="${esc(zone)}" title="权限区域：${esc(zoneLabel(zone))}">${ico(zone === "forbidden" ? "i-lock" : zone === "editable" ? "i-edit" : zone === "protected" ? "i-lock" : "i-folder")}${esc(zoneLabel(zone))}</span>`,
    it.isdir ? shareChips(it.path) : "",
  ].filter(Boolean).join("");

  const actions = [];
  if (forbidden) {
    actions.push(actionBtn("copy-path", "拷贝路径", "i-copy", "outline", "span-2"));
  } else {
    actions.push(actionBtn("download", "下载", "i-download", "tonal"));
    actions.push(actionBtn("copy-path", "拷贝路径", "i-copy", "outline"));
    actions.push(actionBtn("copy", "复制", "i-copy", "outline"));
  }
  if (writable) {
    actions.push(actionBtn("cut", "剪切", "i-cut", "outline"));
    actions.push(actionBtn("rename", "重命名", "i-edit", "outline"));
    if (it.isdir && it.path !== "/") {
      actions.push(actionBtn("share-smb", sp.smb ? "取消 SMB 共享" : "共享（SMB）", "i-share", sp.smb ? "outline" : "tonal"));
      actions.push(actionBtn("share-webdav", sp.webdav ? "取消 WebDAV 共享" : "共享（WebDAV）", "i-globe", sp.webdav ? "outline" : "tonal"));
    }
    actions.push(actionBtn("delete", "删除", "i-trash", "danger", "span-2"));
  }

  let note;
  if (forbidden) {
    note = `<div class="insp-note">${ico("i-shield")} 黑名单区：仅可查看名称与位置，内容不可读取、复制或下载；也不能加入可编辑区。确需处理请前往「终端」。</div>`;
  } else if (zone === "protected") {
    note = `<div class="insp-note">${ico("i-lock")} 系统区只读：可下载、复制路径或复制到剪贴板。如需写入，请切换到「编辑区域」标签，把具体子路径加入白名单。</div>`;
  } else if (zone === "editable") {
    note = `<div class="insp-note">${ico("i-edit")} 可编辑区：已开放写入，可重命名、剪切与删除；黑名单文件仍受保护。</div>`;
  } else {
    note = `<div class="insp-note">${ico("i-info")} 数据区：可自由读写。删除的内容会移入回收站并保留 30 天。</div>`;
  }

  host.innerHTML = `
    <div class="insp-hero">
      <span class="insp-icon" data-zone="${esc(zone)}" data-type="${esc(ft.cls)}">${ico(ft.icon)}</span>
      <div class="insp-hero-main">
        <div class="insp-name">${esc(it.name)}</div>
        <div class="insp-path" title="${esc(it.path)}">${esc(it.path)}</div>
        <div class="insp-tags">${tags}</div>
      </div>
    </div>
    <div class="insp-section">
      <div class="insp-section-title">属性</div>
      <div class="detail-grid">
        <div class="k">类型</div><div class="v">${esc(ft.label)}</div>
        <div class="k">大小</div><div class="v">${it.isdir ? "—" : esc(fmtSize(it.size))}</div>
        <div class="k">修改时间</div><div class="v">${esc(modified)}</div>
        <div class="k">权限区域</div><div class="v"><span class="zone-chip" data-zone="${esc(zone)}"><span class="zone-dot"></span>${esc(zoneLabel(zone))} · ${writable ? "可写" : forbidden ? "只读（不可下载）" : "只读"}</span></div>
        <div class="k">共享状态</div><div class="v">${it.isdir ? (shared ? `已共享（${esc(shareProtoLabel(it.path))}）` : "未共享") : "—"}</div>
      </div>
    </div>
    ${actions.length ? `<div class="insp-section"><div class="insp-section-title">操作</div><div class="insp-actions grid2">${actions.join("")}</div></div>` : ""}
    ${note}
  `;
}

function handleInspectorClick(event) {
  const btn = event.target.closest("[data-insp-act]");
  if (!btn) return;
  const act = btn.dataset.inspAct;
  if (act === "clear-sel") {
    sel.clear();
    syncSelectionDom();
    updateControls();
    renderInspector();
    return;
  }
  if (act === "delete-sel") {
    deleteSelected();
    return;
  }
  if (act === "copy-paths") {
    const paths = Array.from(sel);
    if (paths.length) copyText(paths.join("\n"), `已复制 ${paths.length} 条路径`);
    return;
  }
  const selected = Array.from(sel).map((p) => itemMap.get(p)).filter(Boolean);
  if (selected.length !== 1) return;
  const it = selected[0];
  const zone = it.zone || "data";
  if (act === "download") downloadItem(it);
  else if (act === "copy-path") copyText(it.path, "路径已复制");
  else if (act === "copy") setClip("copy", it);
  else if (act === "cut") setClip("cut", it);
  else if (act === "rename") renameDialog(it);
  else if (act === "share-smb") toggleShare(it.path, "smb");
  else if (act === "share-webdav") toggleShare(it.path, "webdav");
  else if (act === "share") toggleShare(it.path);
  else if (act === "delete") deleteOne(it);
}

/* --------------------------------------------------------------------------
   Files sub-tabs: browse | shares | policy（沿用 Docker 的 tablist 模式）
   -------------------------------------------------------------------------- */
let filesTab = "browse";

export function setFilesTab(tab, { focus = false } = {}) {
  const next = tab === "shares" || tab === "policy" ? tab : "browse";
  const changed = next !== filesTab;
  filesTab = next;
  state.filesTab = next;
  $$("#view-files [data-files-tab]").forEach((b) => {
    const on = b.dataset.filesTab === filesTab;
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", String(on));
    b.tabIndex = on ? 0 : -1;
  });
  ["browse", "shares", "policy"].forEach((name) => {
    $("#files-panel-" + name)?.classList.toggle("hidden", name !== filesTab);
  });
  $$("#view-files .files-tab-only").forEach((el) => {
    el.classList.toggle("hidden", el.dataset.filesTabOnly !== filesTab);
  });
  if (filesTab === "shares") {
    if (changed || !$("#shares-list")?.children.length) enterShares();
  }
  if (filesTab === "policy") enterPolicy();
  if (focus) $("#policy-path")?.focus();
}

function openPolicyPanel({ prefill = "" } = {}) {
  setFilesTab("policy", { focus: true });
  openPolicyForPath(prefill);
}

function handleZoneBannerClick(event) {
  const btn = event.target.closest("[data-files-act]");
  if (!btn) return;
  if (btn.dataset.filesAct === "go-policy") {
    const prefill = currentZone === "protected" && currentPath !== "/" ? currentPath : "";
    openPolicyPanel({ prefill });
    return;
  }
  if (btn.dataset.filesAct === "go-about") navigate("about");
  if (btn.dataset.filesAct === "retry") loadFiles();
}

function showInspectorPane() {
  const split = $("#files-split");
  if (split) split.classList.add("inspector-open");
  if (window.matchMedia("(max-width: 1120px)").matches) {
    $("#inspector-scrim")?.classList.add("show");
  }
}

function toggleInspector() {
  const split = $("#files-split");
  const scrim = $("#inspector-scrim");
  if (!split) return;
  const open = !split.classList.contains("inspector-open");
  split.classList.toggle("inspector-open", open);
  const narrow = window.matchMedia("(max-width: 1120px)").matches;
  if (scrim) scrim.classList.toggle("show", open && narrow);
}

function closeInspector() {
  $("#files-split")?.classList.remove("inspector-open");
  $("#inspector-scrim")?.classList.remove("show");
}

export function enterFiles(opts = {}) {
  if (!opts || !opts.tab) setFilesTab("browse");
  if (opts && typeof opts.path === "string" && opts.path) {
    const next = normalizePath(opts.path);
    if (next !== currentPath) {
      currentPath = next;
      sel.clear();
    }
    if (next !== currentPath || filesTab === "browse") loadFiles();
  } else if (filesTab === "browse") {
    loadFiles();
  }
  if (opts && opts.tab) setFilesTab(opts.tab);
  if (!currentPath.startsWith("/")) currentPath = "/" + currentPath;
  if (filesTab === "policy") enterPolicy();
}

export function initFiles() {
  if (bound) return;
  bound = true;

  const grid = $("#files-grid");
  const list = $("#files-list");
  [grid, list].forEach((container) => {
    if (!container) return;
    container.addEventListener("click", (event) => {
      const dots = event.target.closest("[data-dots]");
      if (dots) {
        event.stopPropagation();
        const tile = dots.closest(".tile, .list-row");
        const it = tile ? itemMap.get(tile.dataset.path) : null;
        if (it) openRowMenu(dots, it);
        return;
      }
      const retry = event.target.closest('[data-files-act="retry"]');
      if (retry) {
        loadFiles();
        return;
      }
      handleContainerActivate(event.target);
    });
    container.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      if (event.target.closest("button")) return;
      const target = event.target.closest(".tile, .list-row");
      if (!target || event.target !== target) return;
      event.preventDefault();
      handleContainerActivate(event.target);
    });
  });

  $("#files-breadcrumb")?.addEventListener("click", (event) => {
    const crumb = event.target.closest("[data-crumb-path]");
    if (!crumb) return;
    const p = crumb.dataset.crumbPath;
    if (!p || p === currentPath) return;
    currentPath = normalizePath(p);
    sel.clear();
    loadFiles();
  });

  $("#files-up")?.addEventListener("click", () => {
    const next = parentPath(currentPath);
    if (next === currentPath) return;
    currentPath = next;
    sel.clear();
    loadFiles();
  });

  $("#files-refresh")?.addEventListener("click", () => {
    loadFiles();
  });

  $("#file-view-toggle")?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-layout]");
    if (!btn) return;
    layout = btn.dataset.layout === "list" ? "list" : "grid";
    try { localStorage.setItem(LAYOUT_KEY, layout); } catch (e) {}
    applyLayout();
  });

  $("#btn-upload")?.addEventListener("click", () => {
    if (!isWritable()) {
      toast(READONLY_MSG, "err");
      return;
    }
    $("#file-upload-input")?.click();
  });

  $("#file-upload-input")?.addEventListener("change", (event) => {
    const input = event.currentTarget;
    const file = input.files && input.files[0];
    if (file) uploadFile(file);
    input.value = "";
  });

  $("#btn-new-folder")?.addEventListener("click", newFolderDialog);
  const filesTablist = $("#view-files .tablist");
  filesTablist?.addEventListener("click", (event) => {
    const tab = event.target.closest("[data-files-tab]");
    if (tab) setFilesTab(tab.dataset.filesTab);
  });
  filesTablist?.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const tabs = $$("#view-files [data-files-tab]");
    const cur = tabs.findIndex((t) => t.dataset.filesTab === filesTab);
    if (cur < 0) return;
    event.preventDefault();
    const next = tabs[(cur + (event.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
    setFilesTab(next.dataset.filesTab);
    next.focus();
  });
  $("#btn-share-dir")?.addEventListener("click", () => toggleShare(currentPath));
  $("#btn-paste")?.addEventListener("click", pasteClip);
  $("#btn-delete-sel")?.addEventListener("click", deleteSelected);

  $("#files-clip-hint")?.addEventListener("click", () => {
    if (!clip) return;
    clip = null;
    toast("已清空剪贴板");
    updateControls();
    renderInspector();
  });

  window.addEventListener("rustas:policy-change", () => {
    if (state.view === "files") loadFiles();
  });

  $("#files-zone-banner")?.addEventListener("click", handleZoneBannerClick);
  $("#files-inspector-body")?.addEventListener("click", handleInspectorClick);
  $("#files-inspector-btn")?.addEventListener("click", toggleInspector);
  $$("#view-files [data-close-inspector]").forEach((btn) => btn.addEventListener("click", closeInspector));

  // Seed labels and layout before the first fetch completes.
  setFilesTab("browse");
  applyLayout();
  renderBreadcrumb();
  renderInspector();
  updateControls();
}
