# Rustas

<img src="ui/assets/favicon.svg" width="64" height="64" alt="Rustas">

**Light-NAS playground · a fairly complete NAS dashboard** — one container bundles files, SMB/WebDAV shares, Docker containers & images, package installation, systemd services, a terminal and monitoring into a Fluent 2 workbench.

### Why Rustas

- **🟢 Native RISC-V (plus arm64 / amd64)**: CI builds `linux/arm64`, `linux/amd64` and `linux/riscv64` images from `rust:trixie` and pushes them to GHCR with a `rustas version` smoke test on each arch; one image covers x86 boxes, ARM SBCs and RISC-V boards.
- **🔗 One share, one protocol**: share a folder in one click as SMB (`\\host\name`) or WebDAV (`http://host:1445/dav/name`) — both can exist for the same folder. All shares are writable; the client username and password **are the Rustas login**, no second share password.
- **📦 Docker containers & images at a glance**: state / start / stop / restart, **one-click upgrade** (wakes Watchtower for a single run), data-safe removal, merged-tag image list (used/unused marks), inspect details (network / ports / mounts / real disk usage) and direct links to a container's WebUI.
- **🧩 Simple software management**: auto-detects apt / dnf / pacman, **offline** search over the local package index, one-click install / remove / refresh sources with live job logs and a 300 ms debounce; dpkg apps are classified by the "show what I installed, apps not components" six-layer rule, with start / stop / upgrade / config backup / uninstall.
- **🖥 systemd services**: filterable list, inline start/stop/restart/backup buttons, details + last 50 log lines (no environment variables), mask / unmask, backup / download / restore / export. "Remove unit" only removes unit declarations under `/etc/systemd/system` following the standard unit-uninstall flow (no package uninstalled, no data deleted).
- **🛡 Four zone model**: data zone writable · allow-listed sub-paths writable · system zone read-only · blacklist names only; deletes go to a 30-day recycle bin; `/` is browse-only; whole top-level system directories and sensitive subtrees cannot be allow-listed, and blacklisted parents can never be overridden.
- **🧱 Single binary + no-build frontend**: Rust axum backend, native ES modules and a vendored xterm.js — no database, no CDN, no web fonts, no Node build; one `docker run --network host` is all you need, data volumes survive rebuilds.
- **🖼 Multi-arch, multi-scene**: built for headless Linux (servers / SBCs / routers / old PCs) — the Web UI is everything; Fluent 2 with four theme variants, second-level tabs, a right-hand Inspector and a double-click `preview.html` showcase.

> **Rustas vs Rustasa**: two separate products — Rustas is the fuller NAS dashboard (this repo, `ghcr.io/molodye/rustas`); Rustasa is the archived lightweight CasaOS-lite (`molodye/rustasa`, Debian/dpkg only).

> **Rustas 与 Rustasa** 是两个独立产品：Rustas 是功能较全的 NAS 面板（本仓库，`ghcr.io/molodye/rustas`）；Rustasa 是已归档的轻量 CasaOS 精简版（`molodye/rustasa`，仅 Debian 系 dpkg）。

[中文](README.md) | **English** | [Live showcase](ui/preview.html) | [Release notes](RELEASE_NOTES_v0.12.md)

---

### Table of contents

- [Why Rustas](#why-rustas)
- [Features](#features)
  - [File manager](#-file-manager)
  - [Sharing](#-sharing)
  - [Docker panel](#-docker-panel)
  - [Software panel (host apps)](#-software-panel-host-apps)
  - [System services (systemd)](#-system-services-systemd)
  - [SSH web terminal](#-ssh-web-terminal)
  - [Monitoring](#-monitoring)
  - [Notification center](#-notification-center)
  - [Account (single user)](#-account-single-user)
  - [Interface](#-interface)
- [Frontend architecture](#frontend-architecture)
- [Static showcase (preview.html)](#static-showcase-previewhtml)
- [Quick start](#quick-start)
- [Reset the account password (WebUI / SMB / WebDAV share one account)](#reset-the-account-password-webui--smb--webdav-share-one-account)
- [Ports](#ports)
- [Building](#building)
- [Design principles](#design-principles)
- [Project layout](#project-layout)
- [Verification status and known limits](#verification-status-and-known-limits)
- [Acknowledgements / references](#acknowledgements--references)
- [Credits](#credits)
- [License](#license)

---

### Features

#### 📁 File manager
- Full-disk access: `/` is browsable, including system directories and every mounted disk (new disks appear automatically, zero config).
- **Four permission zones with colour tags**: **Data** (always writable · blue) → **Editable** (allow-listed sub-paths of the system zone, writable · purple) → **System read-only** (grey, browse/download/copy) → **Blacklist** (`shadow`, `.ssh`, `*.pem/*.key`, `/var/lib/rustas`… · red). Grid / list / breadcrumb / Inspector all use the same tags.
- **Every file is visible** (names / sizes / times inside blacklisted dirs too); blacklisted files can show name and location and you can copy their path, but their **content cannot be read, downloaded or written** — use the Terminal if you really need to. Blacklisted paths can never be allow-listed.
- **Specific sub-paths** inside protected zones can be allow-listed in the **Edit zone** tab (default: `/etc/apt/sources.list(.d)`). Whole top-level directories (`/etc`, `/usr`, `/var`…) and sensitive subtrees (`/etc/systemd`, `/etc/ssh`…) are rejected by the backend (`can_add_editable`); editing `file-policy.json` by hand is filtered again on save.
- **Edit zone tab**: three clickable zone cards — **Editable** (allow-listed paths: open in file browser / remove / add), **System** (existing top-level dirs such as `/etc`, `/usr`, `/var`, `/boot` — listed from constants, no disk scan; each card carries the allow-listed sub-paths and a small "add to allow-list" form), **Blacklist** (blacklisted dir entries + filename rules, display only). Entries come from `GET /v1/file/zone-entries` built from constants in `file_policy.rs`; no recursive scanning, and no extra filter control in the file browser.
- `/` is browse-only; a directory can never be copied/moved into itself; mount points cannot be deleted as a whole.
- Delete moves items to the **recycle bin** (`.rustas-trash`, auto-purged after 30 days; deleting in the system zone is blocked and never goes to the bin).
- Fluent 2 grid and list views with upload / new folder / rename / cut / copy / paste / delete; CommandBar for common actions, right-hand Inspector for details; write buttons are disabled in read-only zones and rows only carry a zone badge.
- One-click folder **zip download** (pure Rust deflate, with size guard).
- Per-item ⋮ menu; the top bar can share the current directory.

**Files second-level tabs** (same pattern as Docker): `Browse | Shared (share badge) | Edit zone (writable + allow-list count)` — upload / new folder only appear in Browse; Shared absorbs the old top-level Shares view; Edit zone hosts allow-list management.

#### 🔗 Sharing
- **One share = one protocol (v0.12.2)**: pick **SMB** or **WebDAV** when creating a share; the card shows only that protocol (no more "unified nas identity" chips). The same directory may have one SMB share and one WebDAV share; old dual-protocol records are split automatically on first load after upgrading (names suffixed when needed), so existing clients keep working.
- **Always writable**: all shares are writable; the old `read_only` option is gone and legacy read-only shares become writable on upgrade. Use client-side or Syncthing folder types for one-way sync.
- **One account: the share account = the Rustas login account (v0.12.2)**: connect SMB and WebDAV with **exactly the same username and password as the WebUI** (the account created during setup, `admin` by default). There are no `nas` / `dav` share accounts and no "set SMB password" dialog any more; changing the password in the WebUI or via the reset command updates the Samba passdb and WebDAV `dav.htpasswd` automatically. On the first login after upgrading, share credentials are rebuilt for the current login account.
  - SMB: `\\host\sharename`, `valid users = <your login>` plus `guest ok = No`; new files 0664, new directories 2775 (setgid) so app containers with `PGID=1001` can collaborate; config validated with `testparm`.
  - WebDAV: `http://host:1445/dav/<sharename>`, served by apache2 with Basic auth (username/password = Rustas login). It listens on **1445** only (not port 80), avoiding the frequent clash on 8081 with download tools / NAS admin pages.
- **One command to recover a forgotten password**: `docker exec -it rustas rustas reset-password` (interactive) **resets the WebUI login, the SMB credentials and the WebDAV credentials together** and invalidates the old password and every logged-in session. No second share-password reset command is needed; `rustas reset-smb` is kept for compatibility and is equivalent to `reset-password`.
- **Share safety**: only data-zone directories can be shared (system zone / blacklist / symlink escapes are refused); names are limited to letters, digits, `.`, `_`, `-`; SMB and WebDAV share one name namespace (no duplicates); configs are validated with `testparm` / `configtest` before taking effect, so one bad share never breaks the others; shares are restored after a container rebuild.

#### 🐳 Docker panel
- Container list: state, start / stop / restart.
- **One-click upgrade**: wakes Watchtower for a single run and exits automatically (works for CLI- and compose-created containers).
- **Container removal**: `docker rm` without `-v` — bind mounts and named volumes stay, so removal is reversible.
- **Config backup**: export every container's full inspect JSON into the data volume (config only, not data).
- **Details**: slide-over pane with network mode / IP / port bindings / mounts / actual container disk usage.
- **WebUI link**: clicking a container name opens its WebUI (LAN address first, falling back if unreachable); addresses can be customised and persist.
- Image list: tags of the same image merged, used / unused marks, unused images removable.
- Tabs: Containers / Images.

#### 📦 Software panel (host apps)
**Software second-level tabs**: `Software | System services (systemd)`

- Classifies host packages by the rule **"show everything I installed, apps only — no components"** with six layers: user override > system core (Essential/required) > built-in app table (80+ NAS apps) > infrastructure table > service units > the rest.
- **Apps**: running state / uptime / listening-port ownership; start / stop / restart / upgrade / backup config / uninstall / open WebUI.
- **System components**: collapsed and read-only by default; expand and "add to my apps" to unlock actions; in app details "not installed by me" moves it back.
- Manual overrides persist in the data volume (survive rebuilds) and fail safe.
- **Safety in depth**: actions on system components always return 403; core packages (libc6…) can never be uninstalled even if wrongly tagged.
- Data safety: uninstall = back up config first, then `apt-get purge`; `/var/lib` data directories are moved and kept — user data is never deleted.
- Newly installed services (e.g. `apt install unbound`) show up under Apps with no configuration.

##### Local package-index search + one-click install (new in v0.12)
- **Detects the distro package manager** from `/etc/os-release` (host `/host/etc/os-release` first): **apt** (Debian/Ubuntu), **dnf** (Fedora/RHEL/Rocky/Alma), **pacman** (Arch/Manjaro); SteamOS (`ID=steamos`) gets a Discover / Flatpak hint and no install; Alpine / OpenWrt / openSUSE / Gentoo / NixOS are reported as unsupported.
- **Local index, offline search**: parses the package manager's own local metadata — apt `/var/lib/apt/lists/*Packages(.gz|.xz|.zst|.lz4)`, dnf `/var/cache/dnf/*/repodata/primary.xml*` (incl. libdnf5 cache), pacman `/var/lib/pacman/sync/*.db` — into an in-memory index `{name, version, description, installed, repo}`. Search matches in memory only and **never touches the network**; ranking is name-prefix > name-contains > description-contains, installed first.
- **No second search API**: extends `GET /v1/software/search?q=` — keeps installed hits and appends installable index hits (`installed` / `repo` / `from_index`). 300 ms debounce; results split into "Installed" and "Installable from local index" with name, description, version, badges, source repo and install/remove buttons; installed-but-not-in-my-apps packages keep the old "click to add" flow.
- **Install / remove**: per distro runs `apt-get install -y` / `apt-get remove -y`, `dnf install -y` / `dnf remove -y`, `pacman -S --noconfirm` / `pacman -R --noconfirm` — argv arrays only, no shell, executed via `chroot /host`. The POST returns a job id immediately; the UI **polls** `/v1/software/jobs/:id` every 800 ms for live logs; one global job at a time avoids package-manager lock conflicts; the index is rebuilt afterwards.
- **Refresh sources button**: apt `apt-get update` / dnf `dnf makecache` / pacman `pacman -Sy`, then rebuild the index. A light one-line info strip under the search box shows package manager, index count, installed count, index time and "Refresh sources"; on boot, an index older than 7 days or empty shows a "refresh suggested" hint (hint only, never auto-networked).
- **Security**: strict package-name validation; install only packages present in the loaded index and remove only packages in the installed set; no argument or command injection; logged-in admins only.

#### 🖥 System services (systemd) — Software page "System services" tab
- **List**: unit name, Description, Active state (active / inactive / failed / activating / deactivating with colour badges), SubState, uptime (from `ActiveEnterTimestampMonotonic`), `MemoryCurrent` (human-readable); default order **failed → active → others**, then by name.
- **Filter & refresh**: state filter (all / failed / running / stopped / custom) + name/description filter; polls every 8 s (toggleable, only while the tab is active and the page visible), or refresh manually; prefers `systemctl --output=json`, falling back to `--no-legend --plain` parsing.
- **Inline row actions (v0.12.1)**: each row offers start/stop, restart, backup, remove unit (custom units only) and a details chevron, using the same confirm + API flow as the detail pane. Masked rows only show "Unmask" and "Backup"; on narrow screens (≤900 px) inline buttons hide and only the chevron stays.
- **Actions**: start / stop / restart / enable / disable / mask / unmask, all through `nsenter -t 1 … systemctl` with a confirm dialog; `--no-block` on start/stop/restart; masked units cannot be started until unmasked; write actions are globally serialised; clear errors for missing units, permissions and unreachable systemd (404 / 403 / 503 / 409).
- **Remove unit (standard systemd unit uninstall — not uninstalling software)**: the button reads "Remove unit (backup first)". Only custom units under `/etc/systemd/system/` that `dpkg-query -S` / `rpm -qf` / `pacman -Qo` confirm are **not owned by a package** can be removed: auto backup, best-effort stop/disable, delete the unit file (including the mask symlink to `/dev/null`) and its drop-in directory, then `daemon-reload`. **No package is uninstalled, no app data or config is deleted.** System units in `/usr/lib/systemd/system` cannot be removed — use mask or uninstall the package in the Software page; package-owned units are refused with the package name.
- **Details**: name, Description, Loaded, unit path (custom/system tag), enabled, Active/SubState, MainPID, Tasks, Memory, CPUUsageNSec, start time, Result (highlighted on failure), ExecStart, Restart policy, Timeout, last 50 log lines (`journalctl -u <unit> -n 50 --no-pager`); **environment variables are never requested or returned**.
- **Backup / restore / export / download**: always backs up the unit file and drop-ins under `/etc` and `/run`; **extra config files are ticked or typed manually in the backup dialog** (no guessing; only regular files under `/etc`, `/usr/local/etc`, `/opt`, no symlinks or `..`, 512 KB per file / 2 MB total). Archives are `.tar.gz` under `/var/lib/rustas/backups/systemd/` (0600, the dialog warns they may contain secrets). The detail pane lists backups and can **download** them (`GET /v1/services/:unit/backup/:id`); **restore is for custom units only**: writes unit, drop-ins and extras back, `daemon-reload`, and restarts the service if it was active before; system-unit backups can only be exported/downloaded; "Export unit file" shows the text and offers the `.service` download.

#### 🖥 SSH web terminal
- Host shell straight from the browser via WebSocket + system ssh byte forwarding.
- Connection pre-check and disconnect watchdog.

#### 🌡 Monitoring
- **Top-bar live vitals**: temperature / CPU / memory / storage / network with hover popovers.
- **Temperature**: sampled every 12 s, 600-point ring (~2 h history), SSE push, pure SVG sparkline with no chart library.
- **CPU / memory**: top process list; **storage**: per-volume cards and usage bars (system/data badges); **health**: summary score + warning text + "Check now" plus per-disk SMART rows (device / model / temp / status / note) and last check time; **network**: per-NIC rates.
- **About**: OS / kernel / Docker version / host IP.

#### 🔔 Notification center
- Every 30 s compares container and app states: an **unexpected stop** raises an instant alert ("Got it" dismisses), recovery logs a grey message.
- **System alerts**: disk ≥92 % (<85 % clears), CPU temp ≥85 °C (<75 °C clears), hysteresis to prevent spam.
- All actions leave a trace (container removed / config backup / app uninstall with data paths kept); repeated crashes fold as ×N.
- Last 50 entries persist in the data volume; 🔔 unread dot in the top bar, SSE in real time.

#### 👤 Account (single user)
- First visit forces creating an admin (argon2id hash, never plaintext) and logs in.
- 7-day sliding session in an HttpOnly cookie; 5 wrong passwords from one IP lock it for 5 minutes.
- The same account is used for WebUI, SMB and WebDAV (v0.12.2); see "Reset the account password" below.

```bash
docker exec -it rustas rustas reset-password
```

Interactive reset; the old password and all sessions die immediately; pressing Enter generates a 12-character random password. SMB and WebDAV credentials are reset too.

#### 🎨 Interface
- **Microsoft Fluent 2 × home NAS workbench**: horizontal Masthead with pill navigation instead of the old sidebar; CommandBar, grid/list, right-hand Inspector, ContentDialog, InfoBar, Toast, MenuFlyout, TabList and Flyout share one Fluent component language.
- **Top-level navigation**: Files · Docker · Software · Terminal · About (Shares moved into the Files second-level tabs).
- **Second-level tabs**: `Browse / Shared / Edit zone` (Files), `Software / System services` (Software), `Containers / Images` (Docker); Shared, Edit zone and System services carry small badges (share / writable + count / systemd).
- **Four theme choices**: top-bar button toggles light / dark; the **account menu → Appearance** offers a four-way segment (system / light / dark / mint). `data-theme` (`light` / `dark` / `mint`) and the `rustas:themechange` event drive every view; mint is a Fluent 2 light variant (canvas `#eaf4ee`, white cards) changing only surface material — brand blue `#5b9dff` and semantic colours stay. Below 1120 px the detail pane becomes a right drawer with scrim (close button, scrim click, Escape).
- **Top-bar status pills**: one metric per pill. **Storage** shows the fullest volume (>85 % amber, >95 % red; title lists every volume) and opens the Storage flyout; **Health** shows the disk health score (`--` / ok green / warning amber / failing red) and opens the Health flyout with summary, per-disk SMART and "Check now". On boot the cached checkup is read only (no probe); when a probe finishes both the pill and the panel update. Multi-disk capacities and health stay visible per disk.
- **Information architecture (re-arranged)**: About keeps only the "Device & system" card (three-column table) — no appearance, edit form or disk list; appearance lives in the account menu, editable zone in the Files "Edit zone" tab, disk health in the top-bar Health pill.
- **Brand lockup**: the R icon (original SVG path, gradient rounded square, white R) is identical on gate / topbar / About with gradient ids `r-logo-grad-gate` / `r-logo-grad-top` / `r-logo-grad-about`; favicon unchanged; the wordmark is `Rust` in black plus the last two letters `a` and `s` in the same `--brand-blue:#5b9dff` (since v0.12.2), independent of theme.
- No framework / chart library / icon font: pure CSS design tokens and inline SVG symbols; destructive actions keep a ContentDialog, `kind=crash` notifications keep the auto-alert mode (only "Got it" dismisses).

### Frontend architecture

- **No build chain**: native ES modules (`ui/js/*.js`: core / shares / files / docker / notifications / status / software / services / terminal / about / app) and layered CSS (`base.css` tokens, `shell.css` Masthead and overlays, `views*.css` views), served directly by the Rust backend with `ServeDir::new("ui")`; `Dockerfile` copies `ui` to `/ui`.
- **No CDN / no external runtime**: no Node, no web fonts, no CDN scripts; xterm.js and the fit addon are vendored under `ui/vendor/` (MIT licences in `ui/vendor/LICENSE-xterm`, `LICENSE-xterm-addon-fit`).
- **Fluent 2 tokens**: `ui/css/base.css` defines the type ramp, 4/6/8 radii, 4–40 px spacing, standard/decelerate/accelerate curves and light/dark surfaces, text, strokes, brand and semantic colours; `--brand-blue:#5b9dff` and `--brand-ink:#000000` are theme-independent.
- **Responsive**: top navigation wraps and scrolls horizontally on narrow screens; file / Docker / software / service details switch to a fixed drawer at ≤1120 px; the terminal uses the local fit addon, sends keystrokes as WebSocket binary frames and PTY resizes as JSON text frames `{"type":"resize","cols":N,"rows":M}`.

### Static showcase (preview.html)

`ui/preview.html` is a **standalone showcase** in a single file:

- Open it by double-clicking (`file://`) or from any static server. It bundles the `ui/js` preview modules as a classic `<script>` to dodge the `file://` ES-module CORS restriction; CSS and the local xterm still load relatively.
- It is generated from `ui/js/*` + `ui/css/*`; regenerate `ui/preview.html` after editing sources.
- No backend, no login, no `/v1/*` or `/api/*` requests:
  - It pretends to be a logged-in admin and opens the app shell; the login / setup gate is not shown (kept in `index.html`).
  - All data is the modules' `PREVIEW_MODE` demo data: files (with the four zone tags), shares, Docker containers / images / inspect, software and search (local index and install jobs), services (list / detail / logs / backups / actions), demo shell (`ls` / `pwd` / `whoami` / `uname -a` / `df -h` / `neofetch` / `clear`), About and disk health, notifications (incl. `kind=crash`), top-bar vitals.
- The top notice bar toggles light / dark; the bottom-right "Component demo" panel pops Toasts, ContentDialogs (normal / confirm / danger / form / WebUI address), notifications, themes and brand colours.
- Interactions (copy/paste / rename / new folder / delete, Docker start/stop/remove, software start/search/install jobs, service start/stop/mask/export/backup/remove confirms, notification read/clear…) really mutate the in-page demo data and reset on refresh; nothing is written to disk or hits a backend.
- Showcase-only styles live in `ui/css/preview.css`, its bootstrap in `ui/js/preview.js` (neither is loaded by the real WebUI); the mint theme lives in `ui/css/theme-mint.css` and is loaded by both `index.html` and `preview.html`.
- Unlike the old `preview_index.html` (single file intercepting fetch), this showcase reuses the real `ui/js/*` view modules and short-circuits the network only via `PREVIEW_MODE`.

### Quick start

#### Recommended: `--network host` (shares listen directly on host ports)

```bash
docker run -d \
  --name rustas \
  --privileged \
  --network host \
  --pid=host \
  -v /:/host \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v rustas-data:/var/lib/rustas \
  -v rustas-samba:/var/lib/samba \
  ghcr.io/molodye/rustas:latest
```

Open `http://HOST-IP:8084` and create the admin account on first visit; SMB is `\\HOST-IP\sharename`, WebDAV is `http://HOST-IP:1445/dav/<sharename>`.

#### Bridge network: write your own port mappings (external ports are changeable)

`--privileged` does not require `--network host`: on the default bridge network publish the ports with `-p`. **The left side is the host (external) port, the right side is the container port**; changing the left number changes the external port — never change the right one:

```bash
docker run -d \
  --name rustas \
  --privileged \
  --pid=host \
  -p 8084:8084 \
  -p 445:445 \
  -p 139:139 \
  -p 137:137/udp \
  -p 1445:1445 \
  -v /:/host \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v rustas-data:/var/lib/rustas \
  -v rustas-samba:/var/lib/samba \
  ghcr.io/molodye/rustas:latest
```

| Purpose | Container port (fixed) | Example external mapping | Notes |
|---|---|---|---|
| WebUI / API | `8084/tcp` | `-p 8084:8084` (or `-p 4450:8084`) | Open the left-hand port in the browser |
| SMB | `445/tcp` | `-p 445:445` (or `-p 1445:445`) | SMB clients connect to the external port; change the left side if 445 is taken |
| SMB (legacy discovery) | `139/tcp` / `137-138/udp` | `-p 139:139 -p 137:137/udp -p 138:138/udp` | Modern SMB only needs 445; add when network discovery is wanted |
| WebDAV | `1445/tcp` | `-p 1445:1445` (or `-p 8145:1445`) | The LAN URL uses the **external** port: `http://host:8145/dav/<sharename>` |

> **Note**: `-p 8084:8084` above means "external = container port". To change an external port edit only the left side, e.g. `-p 4450:8084` (replace `-p 8084:8084` with it — do not write both); `-p 8145:1445` changes the WebDAV external port, `-p 1445:445` the SMB one. SMB over Docker bridge relies on host kernel port forwarding and some distros handle 445 poorly — `--network host` is recommended.

> **Flags**
> - `--privileged`: needed to manage smbd / apache2 / Docker / host package managers, read SMART and `/proc`; independent of host networking.
> - `--network host` (recommended): listens directly on host ports (WebUI 8084 / WebDAV 1445 / SMB 445) with no `-p` and no notion of "external ports".
> - `-v /:/host`: data source for the file manager, software panel and local index (full-disk read/write).
> - `--pid=host`: app start/stop, system services (nsenter into host systemd) and the CPU/memory top list rely on it.
> - `rustas-data` volume: account credentials, shares, WebUI addresses, software overrides, file policy, software/service backups — **survives container rebuilds**.
> - `rustas-samba` volume: Samba passdb, so share credentials survive rebuilds (the account is the Rustas login account).
> - The host must run sshd for the SSH terminal.
> - Package install/remove runs on the host and needs apt / dnf / pacman plus local index caches.

**Image tags**:

```
ghcr.io/molodye/rustas:latest    # always latest
ghcr.io/molodye/rustas:v0.12.2   # versioned image for rollback
```

> The archived `rustasa-lite` (`rustasa`) images remain at `ghcr.io/molodye/rustasa:latest` / `:v0.11.4`; Rustas is the new image repository — pull `ghcr.io/molodye/rustas` on first deployment.

> One-time setup before the first pull: GitHub → Packages → `rustas` → Package settings → **Public**.

#### Automatic container upgrade: options and recommendation

Rustas is itself a Docker container, so "auto-upgrade" is not just an updater inside it — a container cannot safely rebuild itself. Four mature approaches:

| Approach | How it works | Pros | Cons | Fits |
|---|---|---|---|---|
| **Watchtower (recommended start)** | Run `containrrr/watchtower --interval 86400 --cleanup rustas` on the host (or `nickfedor/watchtower`, the community fork continuing after the original stopped in 2025) | Zero Rustas code changes; pulls the new image and recreates the container with its original `docker run` config, keeping `rustas-data` / `rustas-samba`; the Docker panel already upgrades other containers the same way; `--monitor-only` for notifications only | One extra host container; no version pin (`latest` moves), no auto rollback; a few seconds of WebUI downtime; `-p` flags reused as-is on bridge networks | Most `--network host` setups |
| **Rustas "Check for update / Upgrade now" button (self-upgrade)** (v0.12 already has container upgrade; extend it to self) | Rustas calls the Docker API: pull `ghcr.io/molodye/rustas:<tag>` → create `rustas-next` with the current `HostConfig` → stop old, start new; on failure restart the old one | One click in the panel with progress and rollback; can be notify-only | Rustas needs access to **its own** container (`--privileged` + docker.sock already there); must handle "removing myself" (the request dies); only upgrades `latest` or an explicit tag | Users who want a WebUI button |
| **Watchtower HTTP API mode** | Host Watchtower started with `--http-api-token`; the panel's "Check for update" button calls its API for one update | Logic stays on the host; reuses an existing Watchtower | Still needs Watchtower on the host; button disabled without it | Existing Watchtower users |
| **CI build + manual `docker compose pull`** | CI builds multi-arch images on each tag; users run `docker compose pull && up -d` | Most controllable; roll back to any old tag; no extra daemon | Manual | Conservative users who do not want auto-upgrades |

**Recommendation**:

1. **Short term (default)**: document an optional Watchtower one-liner in Quick start (targets only the `rustas` container, `--cleanup` removes old images, `--interval 86400` checks once a day) and mention that rolling back a `latest` auto-upgrade means going back to an old tag. Rustas itself enables **no** auto-upgrade by default.
2. **Mid term (in-panel)**: add "Check for Rustas update" in About / System settings — read-only GHCR latest-tag lookup compared with the current version; "Upgrade now" runs approach 2 (pull → create `rustas-next` with the same `HostConfig` → stop old, start new, keeping the old container and image for rollback).
3. **Not recommended**: a background thread inside Rustas doing `docker pull` self-upgrades (half-way failures without rollback), or silent `latest` auto-upgrades without any notice — diagnosis and rollback get expensive.

> Note: a Rustas upgrade recreates the container; `rustas-data` / `rustas-samba` survive and shares are rebuilt from `shares.json` on boot. If the login session is lost after the upgrade, simply log in again (sessions are in memory).

### Reset the account password (WebUI / SMB / WebDAV share one account)

- **In the WebUI**: account menu (top right) → Change password. Saving updates Samba and WebDAV automatically; there is no separate share password to set.
- **Forgot the password** (the only CLI entry point):

```bash
docker exec -it rustas rustas reset-password
```

Enter a new username and password interactively (Enter generates a 12-character random password). The command **resets all three at once**:

1. the WebUI login password (old password and every logged-in session die immediately),
2. the SMB password (Samba passdb, account = the new username),
3. the WebDAV password (`/var/lib/rustas/dav.htpasswd`).

> Since v0.12.2 there is no second share-password reset command. The old `rustas reset-smb` still runs, but it is equivalent to `reset-password` (it resets the whole login account) and is kept only for compatibility.

### Ports

| Service | Container port | Access with `--network host` |
|---|---|---|
| WebUI / API | 8084 | `http://host:8084` |
| WebDAV | **1445** (since v0.12.2; was 8081) | `http://host:1445/dav/<sharename>` |
| SMB | 445 | `\\host\sharename` |
| NetBIOS | 137/138/139 | Optional; modern SMB only uses 445 |

> On bridge networks these ports are mapped with `docker run -p external:container`; external ports are free (see the bridge example above) — after changing them, clients must use the external port in URLs / SMB.

### Building

GitHub Actions builds `linux/arm64`, `linux/amd64` and `linux/riscv64` images and pushes them to GHCR (docs-only changes such as READMEs or images do not trigger a build, saving CI minutes); `v*` tags also publish versioned images, with the version baked in at compile time (visible in About). The frontend is just static files under `ui/`; no Node / npm is needed in the Docker build. The image ships `xz-utils` / `zstd` / `lz4` to unpack the latest index formats of host package managers.

### Design principles

- **Data safety first**: removing a container or uninstalling software never touches user data; config operations only back up config.
- **Single binary + local static UI**: Rust axum backend and `ui/` static files — no CDN, no Node build chain, no external services.
- **Read-only file collection**: monitoring reads `/proc`, `/sys` and the dpkg database only — no daemon; the Docker version comes from `GET /version` on `/var/run/docker.sock`, falling back to the `docker` CLI with a diagnostic placeholder.
- **Local first, network only on demand**: the package index is parsed from host-local metadata and search never hits the network; only explicit install / remove / refresh-sources go online, all behind a second confirmation.
- **Temperature lives in memory only**: the ring resets on rebuild by design (nothing written to SD/eMMC).

### Project layout

```
src/
  main.rs           # entry: CLI dispatch / serve 0.0.0.0:8084
  state.rs          # CasaOS-compatible Result{success,message,data}
  api/
    router.rs       # routes + auth middleware
    file.rs         # browse/edit/upload/download(zip)/batch operations
    share.rs        # SMB + WebDAV share management
    software.rs     # software panel: dpkg parsing + process/port ownership + service actions + host exec wrapper
    software_policy.rs  # app/system component classification (pure functions + unit tests)
    pkgindex.rs     # v0.12: distro detection + apt/dnf/pacman local index parsing + in-memory search + package jobs
    services.rs     # v0.12: systemd list/detail/logs/actions + unit backup(restore)/export
    docker.rs       # Docker container/image panel
    monitor.rs      # hardware collection + temperature ring + SSE + Docker socket probe
    notify.rs       # notification center: state compare + alerts + SSE
    auth.rs         # single-user account: argon2id / sessions / brute-force guard
    ssh.rs          # SSH web terminal (WS binary input + JSON resize frames)
    webui.rs        # container WebUI address map
  service/
    shares.rs       # smb.conf / dav.conf generation and reload
ui/
  index.html        # Fluent 2 single-page shell + SVG symbols + overlays
  preview.html      # standalone showcase (single classic script, opens from file://, no backend/login)
  assets/favicon.svg
  css/              # base / shell / views / views2 / views3 / theme-mint / preview
  js/               # core + 10 view modules (incl. services.js) + app / preview entries
  vendor/           # vendored xterm.js / addon-fit / licences
Dockerfile          # multi-stage build (COPY ui /ui)
.github/workflows/  # CI (three-architecture image build)
```

### Verification status and known limits

- This project started as a Fluent 2 refactor copy (`rustasa_fluent2`) renamed to `rustas` and is now an independent full product; the old `rustasa-lite` stays as history and is no longer merged.
- v0.12.2 was compiled locally with `rustc 1.100.1`: `cargo check --offline` passes (only unused-function warnings remain) and `cargo test --lib` **passes all 55 unit tests** (os-release detection, apt/dnf/pacman index parsing, search ranking, command construction, unit validation, systemctl output parsing, tar/gzip round trips, allow-list guards, share protocol migration…). The UI was checked view by view with a dependency-free mock backend and headless Chromium (second-level tabs, zone tags, index search → install job → state refresh, inline service actions, detail/logs/export/backup/mask/remove confirms, edit-zone cards and sub-directory allow-listing, single-protocol share cards and dialog, same-colour wordmark, narrow drawer, zero console errors). A real distro still needs `cargo build --release` / Docker build and on-device verification before release.
- Real apt / dnf / pacman behaviour (index formats of each distro) and real systemd end-to-end still need checking on target machines; those package managers were not installed in the build environment.
- Real Samba / WebDAV / Docker / SSH / SMART end-to-end behaviour and permissions remain subject to on-device verification on the target NAS; the refactor did not change the permission model (single user, data zone free read/write, system zone read-only, blacklist never overridable, 30-day recycle bin, SMB / WebDAV / WebUI all sharing the `data` group). SMB over Docker bridge can be flaky on some distros — `--network host` is recommended.
- `ui/preview.html` was verified with a plain static server and headless Chromium: zero `/v1` `/api` requests, no console errors; edit-zone cards and entries, opening a directory in the file browser, blacklist allow-list refusal, listed blacklist names with only "Copy path" in the Inspector, share cards without writable markers and with a single protocol, the borderless software source strip under the search box, and service backup dialog extra files / mask / unmask / export dialogs all work.

### Acknowledgements / references

Rustas is an independent NAS tool written from scratch in Rust, **without copying any CasaOS source code**.

The following interaction ideas are inspired by and credited to [CasaOS](https://github.com/IceWhaleTech/CasaOS):

- file browsing interaction and the writable-root model
- the "shared" badge on shared folders
- generating `smb.casa.conf` and reloading smbd
- SSH terminal (WebSocket + PTY) interaction
- CPU / memory monitoring presentation
- the `{ success, message, data }` response envelope

CasaOS is Apache-2.0; Rustas is also Apache-2.0 and is not an official CasaOS project.

### Credits

Built by the requester and several AIs:

- **molodye (requirements / product direction)**: proposed the "lightweight CasaOS-lite" idea and grew it into a full NAS dashboard (Rustas = "light-NAS playground", separate from the archived Rustasa); chose the technical route (Rust first, lightweight); defined scope (files / SMB+WebDAV / SSH / CPU+storage+network monitoring / Docker panel / package-index install / systemd management / notifications); decided key behaviours such as full-disk read/write; ran GitHub Actions builds and NanoPi T4 hardware tests.
- **DeepSeek (initial implementation / UI advisor)**: wrote the first full codebase — Rust backend (files / shares / SSH / monitoring / Docker), single-page WebUI, Dockerfile and GitHub Actions CI — and iterated through several review rounds (SSH rewrite, share persistence, image panel…); joined the MD3 showcase architecture review.
- **opencode (GLM-driven: code review / quality gate / v0.9 UI / v0.10 account and software panel)**: reviewed the code line by line against official APIs; found compile errors (axum routes, tokio Stream, WebSocket Clone) and functional bugs (Samba config not applied, WebDAV port clash, disk capacity, network offset); fixed them and revised deployment docs; landed MD3 in the real WebUI; implemented the v0.10 single-user account and host software panel.
- **opencode (DeepSeek V4.1 Flash-driven: Fluent 2 refactor + v0.12 features)**: rebuilt the whole WebUI in Fluent 2 in the `rustas_fluent2` copy; v0.12 added Files/Software second-level tabs, file zone badges, local package-index search with install/remove/refresh (apt/dnf/pacman), systemd service management (detail/logs/actions/backup/restore/remove rules), single-protocol SMB/WebDAV shares with one login account, and the same-colour wordmark — all verified with a mock backend and headless Chromium.

All code is AI-written: **DeepSeek** wrote the first version and iterations, **opencode** reviewed, fixed, landed v0.9 UI, the Fluent 2 refactor and v0.12 features, and **molodye** defined requirements, decisions and verification.

Thanks to [CasaOS](https://github.com/IceWhaleTech/CasaOS) for the design ideas (see "Acknowledgements / references").

### License

Apache-2.0
