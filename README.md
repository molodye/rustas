# Rustas

<img src="ui/assets/favicon.svg" width="64" height="64" alt="Rustas">

**轻 NAS 玩乐 · 功能较全的 NAS 管理面板** — 一个 Docker 容器，把文件、SMB/WebDAV 共享、Docker 容器与镜像、软件包安装、systemd 服务、终端和监控收进一个 Fluent 2 工作台。

**中文** | [English](README_EN.md) | [在线样板间](ui/preview.html) | [更新日志](RELEASE_NOTES_v0.12.md)

---

## 为什么是 Rustas

- **🟢 原生 RISC-V（以及 arm64 / amd64）**：CI 用 `rust:trixie` 构建 `linux/arm64`、`linux/amd64`、`linux/riscv64` 三架构镜像并推送 GHCR，`rustas version` 在 CI 中冒烟验证；x86 / ARM 小主机 / RISC-V 开发板一个镜像全吃。
- **🔗 文件共享一条共享一种协议**：点一下目录即可共享 —— 选 SMB（`\\主机\名称`）或 WebDAV（`http://主机:1445/dav/名称`），同一目录可各建一条。所有共享统一可写；客户端账号密码**就是 Rustas 登录账号密码**，不再有第二套共享密码。
- **📦 Docker 容器与镜像一览**：容器状态 / 启停 / 重启、**一键升级**（按需唤醒 Watchtower 单次运行）、不删数据的容器删除、多标签合并的镜像列表（used / unused 标注）、inspect 详情（网络 / 端口 / 卷 / 实际占用）与容器 WebUI 直达。
- **🧩 软件包简单操作**：自动识别 apt / dnf / pacman，**离线**搜索本地包索引，一键安装 / 卸载 / 刷新源，带后台任务日志与 300ms 防抖；dpkg 软件按「我安装的都显示，只显示软件不显示组件」六层规则分类，应用可启停 / 升级 / 备份配置 / 卸载。
- **🖥 systemd 服务管理**：列表筛选、行内快捷启停/重启/备份、详情 + 最近 50 行日志（不返回环境变量）、mask / unmask、备份 / 下载 / 恢复 / 导出；「移除单元」只移除 `/etc/systemd/system` 下自成体系的单元声明并按标准卸载流程执行（不卸载软件、不删数据）。
- **🛡 权限四区模型**：数据区可写 · 白名单子路径可写 · 系统区只读 · 黑名单只可看文件名；删除进 30 天回收站；根目录只读；整顶层系统目录与敏感子树不可加白名单，父级黑名单始终不可豁免。
- **🧱 单二进制 + 无构建链前端**：Rust axum 后端 + 原生 ES modules + 本地 xterm.js，无数据库、无 CDN、无外链字体、无 Node 构建；`--network host` 一条 `docker run` 即用，数据卷重建容器不丢。
- **🖼 多架构、多场景**：无桌面 Linux（服务器 / SBC / 软路由 / 旧电脑）专属 —— Web 即全部；Fluent 2 四档主题、二级标签、右侧 Inspector、样板间 `preview.html` 双击即开。

> **Rustas 与 Rustasa** 是两个独立产品：Rustas 是功能较全的 NAS 面板（本仓库，`ghcr.io/molodye/rustas`）；Rustasa 是已归档的轻量 CasaOS 精简版（`molodye/rustasa`，仅 Debian 系 dpkg）。

---

### 目录

- [特色速览](#特色速览)
- [功能](#功能)
  - [文件管理](#-文件管理)
  - [共享](#-共享)
  - [Docker 容器面板](#-docker-容器面板)
  - [软件面板（宿主机应用）](#-软件面板宿主机应用)
  - [系统服务（systemd）](#-系统服务systemd)
  - [SSH 网页终端](#-ssh-网页终端)
  - [监控](#-监控)
  - [通知中心](#-通知中心)
  - [账号体系（单用户）](#-账号体系单用户)
  - [界面](#-界面)
- [界面架构与静态资源](#界面架构与静态资源)
- [在线样板间（preview.html）](#在线样板间previewhtml)
- [快速开始](#快速开始)
- [重置账号密码（WebUI / SMB / WebDAV 共用一套）](#重置账号密码webui--smb--webdav-共用一套)
- [端口](#端口)
- [构建](#构建)
- [设计原则](#设计原则)
- [项目结构](#项目结构)
- [验证状态与已知限制](#验证状态与已知限制)
- [致谢 / 参考](#致谢--参考)
- [项目分工与致谢](#项目分工与致谢)
- [许可](#许可)

### 特色速览

**当前版本 v0.12.2** · Rust 单二进制 · `linux/arm64` `linux/amd64` `linux/riscv64` 三架构镜像 · 一个容器跑起全部功能。

| 场景 | 能做什么 |
|---|---|
| 文件 | 全盘浏览 / 上传 / 重命名 / 复制 / 剪切 / 删除（回收站 30 天）；文件夹一键 zip 下载；四类权限标识（数据区 / 可编辑区 / 系统区只读 / 黑名单） |
| 共享 | SMB 与 WebDAV **各建一条**，卡片只显示对应协议；统一可写；账号密码 = 登录账号密码；忘记密码一条 `reset-password` 同时重置 WebUI / SMB / WebDAV |
| Docker | 容器启停 / 重启 / 一键升级 / 不丢数据删除；镜像多标签合并与 used/unused；inspect 详情；容器 WebUI 直达地址 |
| 软件 | apt / dnf / pacman 自动识别；本地索引离线搜索 + 一键安装 / 卸载 / 刷新源；dpkg 应用按六层规则分类 |
| 服务 | systemd 列表 / 筛选 / 行内操作 / 详情 / 日志 / mask / unmask / 备份 / 下载 / 恢复 / 导出 / 移除单元 |
| 其他 | 网页 SSH 终端；温度 / CPU / 内存 / 存储 / 网速监控；磁盘健康（SMART）；通知中心；单用户登录（argon2id） |

### 功能

#### 📁 文件管理
- 全盘读写：根 `/` 全盘可访问，包括系统目录和所有已挂载的硬盘/固态硬盘，新盘接入自动出现，零配置
- **权限四类模型 + 带色标识**：**数据区**（天然可写 · 蓝标）→ **可编辑区**（系统区白名单路径，可写 · 紫标）→ **系统区只读**（灰标，可浏览/下载/复制）→ **黑名单区**（红标：`shadow`、`.ssh`、`*.pem/*.key`、`/var/lib/rustas` 等）；网格 / 列表 / 面包屑 / Inspector 用同一套标识区分四类
- **文件浏览展示全部文件**（含黑名单目录内的文件名/大小/时间）；黑名单文件**可看名称与位置、可复制路径，但内容不可读取、不可下载、不可写入**，确需处理请走「终端」；黑名单路径不能被加入可编辑区
- 保护区内的**具体子路径**可在「编辑区域」标签页加入白名单（默认已开放 `/etc/apt/sources.list(.d)`）开放写删；`/etc`、`/usr`、`/var` 等整个顶层系统目录、`/etc/systemd`、`/etc/ssh` 等敏感子树不可加入（后端 `can_add_editable` 双保险校验，手改 `file-policy.json` 也会在保存时过滤黑名单）
- **编辑区域标签页**：三张可点击的区域卡片——**可编辑区域**（白名单路径，可点进文件浏览/移除/新增）、**系统区**（实际存在的顶层目录入口：`/etc`、`/usr`、`/var`、`/boot` 等，只列目录不扫描；每张目录卡片下挂已白名单子路径与「加入白名单」小表单）、**黑名单区**（黑名单目录入口 + 文件名规则说明，仅展示、不可加入白名单）；入口列表由后端按 `file_policy.rs` 常量生成（`GET /v1/file/zone-entries`），不做全盘递归扫描。文件浏览工具栏不新增筛选控件，保持干净
- 根目录 `/` 只可浏览，永不可删改；目录不会复制/移动进自身；挂载点不可整体删除
- 删除进**回收站**（`.rustas-trash`，30 天自动清理；系统区删除被拦截不走回收站）
- Fluent 2 网格与列表双视图，支持上传 / 新建 / 重命名 / 剪切 / 复制 / 粘贴 / 删除；CommandBar 提供常用操作，右侧 Inspector 展示详情与单项操作；保护区写按钮置灰提示，行内只标权限角标
- 文件夹一键打包为 **zip 下载**（纯 Rust deflate，容量上限保护）
- 每项右上角 ⋮ 菜单；顶栏可直接「共享当前目录」

**文件页二级标签**（沿用 Docker 的 tab 模式）：`文件浏览 ｜ 已共享（共享） ｜ 编辑区域（可写+白名单计数）`
- 「上传文件」「新建文件夹」只在「文件浏览」下出现；「已共享」收纳原顶级「已共享」视图；「编辑区域」收纳白名单管理；顶部全局导航不再有独立「已共享」项

#### 🔗 共享
- **一条共享一种协议（v0.12.2）**：创建共享时选择 **SMB** 或 **WebDAV**，卡片只显示该协议（SMB 或 WebDAV），不再出现「统一 nas 身份」之类的附加标签；同一目录可分别建一条 SMB 共享和一条 WebDAV 共享，卡片分成两条、各显示各的协议。旧版「同时 SMB + WebDAV」的双协议共享在升级后首次加载时自动拆成 SMB 一条 + WebDAV 一条（名称自动加后缀避免重名），原有客户端无需改动
- **统一可写**：所有共享均为可写，旧的 `read_only` 共享选项已移除，升级后原有只读共享自动变为可写；只读/单向需求请使用客户端或 Syncthing 自身的文件夹类型与版本控制
- **单账号：共享账号 = Rustas 登录账号**（v0.12.2）：SMB 与 WebDAV 客户端连接时填写**与 WebUI 完全相同的用户名和密码**（首次初始化时创建的那个账号，默认用户名 `admin`）。不再有 `nas` / `dav` 之类的独立共享账号，也不再单独设置「SMB 密码」；在 WebUI 修改登录密码、或执行重置命令后，Samba passdb 与 WebDAV `dav.htpasswd` 自动同步。升级后首次登录会按当前登录账号重建共享凭据
  - SMB：`\\主机名\共享名`，`valid users = <你的登录账号>`、`guest ok = No`；新建文件 0664 / 新建目录 2775（setgid），应用容器 `PGID=1001` 即可协作；共享配置经 `testparm` 校验
  - WebDAV：`http://主机:1445/dav/<共享名>`，apache2 托管，Basic 认证（用户名/密码 = Rustas 登录账号）；只监听 **1445** 不占 80 端口（避开默认 8081 与不少下载工具/NAS 管理页的冲突）
- **忘记密码只需要一条命令**：`docker exec -it rustas rustas reset-password`（交互式）——**同时重置** WebUI 登录密码、SMB 与 WebDAV 凭据，旧密码和全部已登录会话立即作废。不再需要第二套共享密码重置命令；`rustas reset-smb` 仅为兼容保留，等价于 `reset-password`
- **共享安全**：仅数据区目录可共享（系统区/黑名单路径/软链逃逸一律拒绝）；共享名限字母数字点下划线连字符；SMB 与 WebDAV 共享名共用一套命名空间不能重名；配置经 `testparm` / `configtest` 校验后生效，坏共享不拖垮其他共享；重建容器后共享自动恢复

#### 🐳 Docker 容器面板
- 容器列表：运行状态 / 启停 / 重启
- **一键升级**：按需唤醒 Watchtower 单次运行，完成自动退出（CLI 与 compose 部署的容器均适用）
- **容器删除**：`docker rm` 不带 `-v`——bind 挂载目录与命名卷数据原地保留，删除可回退
- **备份配置**：一键导出全部容器完整配置（inspect JSON 存入数据卷，只备配置不备数据）
- **详情**：右侧滑出面板，含网络模式 / IP / 端口映射 / 卷映射 / 容器实际占用空间
- **WebUI 导航**：点容器名直达其 WebUI（内网优先，不通自动回落），地址可自定义并持久化
- 镜像列表：同镜像多标签合并显示，标注 used/unused，未使用镜像可删除
- 二级标签：容器 / 镜像

#### 📦 软件面板（宿主机应用）
**软件页二级标签**：`软件 ｜ 系统服务（systemd）`

- 按**「我安装的都显示，只显示软件不显示组件」**分类宿主 dpkg 包，六层判定：用户指定 > 系统核心（Essential/required）> 内置应用表（80+ NAS 应用）> 系统基础设施表 > 服务单元 > 其余
- **应用区**：运行状态 / 运行时长 / 监听端口归属，支持启动 / 停止 / 重启 / 升级 / 备份配置 / 卸载 / 打开 WebUI
- **系统组件区**：默认折叠只读，可展开查看并「加入我的应用」解锁操作；应用详情可「不是我装的」移入
- 手动指定持久化在数据卷（容器重建不丢）；损坏自动降级，绝不崩溃
- **安全双保险**：系统组件操作一律 403；核心包（libc6 等）即使被误指定也禁止卸载
- 数据安全：卸载 = 先备份配置再 `apt-get purge`，`/var/lib` 数据目录自动转移保留，用户数据永不删除
- 新装带服务的软件（如 `apt install unbound`）自动出现在应用区，无需任何配置

##### 本地包索引搜索 + 一键安装（v0.12 新增）
- **自动识别发行版包管理器**（读取 `/etc/os-release`，优先宿主 `/host/etc/os-release`）：**apt**（Debian / Ubuntu 系）· **dnf**（Fedora / RHEL / Rocky / Alma 系）· **pacman**（Arch / Manjaro 系）；SteamOS 检测到 `ID=steamos` 时提示使用 Discover / Flatpak，不提供安装；Alpine / OpenWrt / openSUSE / Gentoo / NixOS 等明确提示不在支持范围
- **纯本地索引、离线搜索**：解析宿主包管理器自己的本地元数据——apt `/var/lib/apt/lists/*Packages(.gz|.xz|.zst|.lz4)`、dnf `/var/cache/dnf/*/repodata/primary.xml*`（含 libdnf5 缓存）、pacman `/var/lib/pacman/sync/*.db`——加载进内存索引 `{name, version, description, installed, repo}`；搜索只做内存匹配、**不访问网络**，结果按「名称前缀 > 名称包含 > 描述包含」排序，已安装优先
- **搜索接口不再造第二套**：扩展现有 `GET /v1/software/search?q=`，保留已安装软件命中，追加本地索引中可安装的包（带 `installed` / `repo` / `from_index` 字段）；搜索框 300ms 防抖；结果分「已安装」「本地索引可安装」两组，展示包名、描述、版本、已安装/未安装徽章、来源仓库与安装/卸载按钮；已安装且未加入「我的应用」的包仍走原「点击加入」流程
- **一键安装 / 卸载**：按发行版调用 `apt-get install -y` / `apt-get remove -y`、`dnf install -y` / `dnf remove -y`、`pacman -S --noconfirm` / `pacman -R --noconfirm`（无 shell 拼接，全部 argv 数组 + `chroot /host` 执行）；POST 立即返回任务 ID，前端 800ms **轮询** `/v1/software/jobs/:id` 展示实时日志；全局单并发任务避免包管理器锁冲突；完成后重建索引并刷新搜索结果
- **刷新源按钮**：apt `apt-get update` / dnf `dnf makecache` / pacman `pacman -Sy`，随后重建索引；搜索框下方一行轻量信息条展示包管理器、索引包数、已安装数、索引更新时间与「刷新软件源」；启动检查索引时间戳，超过 7 天或索引为空时提示「建议刷新源」（只提示，绝不自动联网）
- **安全**：包名严格字符校验 + 仅允许操作**已加载索引中存在**的包（安装）或**已安装集合中**的包（卸载），拒绝任意参数/命令注入；仅已登录管理员可调用

#### 🖥 系统服务（systemd）—— 软件页「系统服务」标签
- **服务列表**：unit name、Description、Active 状态（active / inactive / failed / activating / deactivating，带色徽章）、SubState、运行时长（由 `ActiveEnterTimestampMonotonic` 计算）、内存 `MemoryCurrent`（可读格式）；默认排序 **failed → active → 其他**，同级按名称
- **筛选与刷新**：状态筛选（全部 / 失败 / 运行中 / 未运行 / 自定义）+ 名称描述过滤；每 8 秒自动轮询（可开关，仅标签激活且页面可见时），也可手动刷新；优先 `systemctl --output=json`，版本不支持时回退 `--no-legend --plain` 解析
- **行内快捷操作**（v0.12.1）：服务列表每行右侧直接提供 启动/停止、重启、备份、移除单元（仅自定义单元）、详情箭头，与详情栏走同一套确认与接口流程；被屏蔽（masked）的行只显示「解除屏蔽」与「备份」，不显示启动；窄屏（≤900px）隐藏行内按钮只留箭头
- **操作**：启动 / 停止 / 重启 / 启用 / 禁用 / 屏蔽（`mask`）/ 解除屏蔽（`unmask`），全部经 `nsenter -t 1 … systemctl` 执行并带二次确认；`start/stop/restart` 加 `--no-block` 避免服务卡住时请求长时间挂起；被屏蔽（`masked`）的单元禁止启动，需先解除屏蔽；服务写操作全局互斥，避免删除/恢复/屏蔽并发；对 unit 不存在、权限不足、systemd 不可达给出清晰错误（404 / 403 / 503 / 409）
- **移除单元（标准 systemd 单元卸载流程，不是卸载软件）**：界面按钮为「移除单元（先备份）」。仅 `/etc/systemd/system/` 下且经 `dpkg-query -S` / `rpm -qf` / `pacman -Qo` 确认**不属于软件包**的自定义单元可移除：先自动备份，尽力停止/禁用，删除单元文件（含指向 `/dev/null` 的 mask 软链）与 drop-in，最后 `daemon-reload`。**不卸载软件包、不删除应用数据或配置**；`/usr/lib/systemd/system` 系统单元**不提供移除**，请用「屏蔽（mask）」或到软件页卸载对应软件包；属于软件包的单元会提示包名并拒绝移除文件
- **详情栏**：服务名、Description、Loaded、单元路径（标注自定义/系统）、enabled、Active/SubState、MainPID、Tasks、Memory、CPUUsageNSec、启动时间、Result（失败高亮）、ExecStart、Restart 策略、Timeout、最近 50 行日志（`journalctl -u <unit> -n 50 --no-pager`）；**默认不请求、不返回环境变量**
- **备份 / 恢复 / 导出 / 下载**：固定备份单元文件 + `/etc` 与 `/run` 下的 drop-in 覆盖目录；**附加配置文件由用户在备份弹窗手动勾选或输入路径**（不做自动猜测；仅接受 `/etc`、`/usr/local/etc`、`/opt` 下的普通文件，拒绝软链与 `..`，单文件 512 KB / 合计 2 MB 上限）。归档为 `.tar.gz` 存到 `/var/lib/rustas/backups/systemd/`（0600，弹窗提示可能含环境变量或凭据）。详情栏列出备份，可**下载归档**（`GET /v1/services/:unit/backup/:id`）；**恢复仅限自定义单元**：写回 unit、drop-in 与附加配置后 `daemon-reload`，若恢复前服务在运行则自动 `restart`；系统单元备份只可导出/下载，不可恢复；「导出单元文件」以文本展示并可下载 `.service`

#### 🖥 SSH 网页终端
- 浏览器内直达宿主机 shell，WebSocket + 系统 ssh 双向转发
- 连接预检 + 断线看门狗

#### 🌡 监控
- **顶栏实时状态**：温度 / CPU / 内存 / 存储 / 网速，hover 弹出详情浮层
- **温度**：每 12 秒采样，600 点环形队列（约 2 小时历史），SSE 推送，纯 SVG 曲线零图表库
- **CPU / 内存**：Top 进程列表；**存储**：各卷卡片与使用率进度条（系统盘 / 数据盘徽章）；**健康**：磁盘健康度摘要（分数 + 告警说明 + 「立即体检」）+ 逐盘 SMART 列表（设备 / 型号 / 温度 / 状态徽标 / 备注）与上次体检时间；**网络**：各网卡实时速率
- **关于本机**：系统 / 内核 / Docker 版本 / 主机 IP 一览

#### 🔔 通知中心
- 后台每 30 秒比对容器与软件运行状态：**意外停止**立即弹出报警（点「知道了」关闭），恢复记灰色消息
- **系统级告警**：磁盘水位 ≥92%（<85% 复位）、CPU 温度 ≥85°C（<75°C 复位），滞回防刷屏
- 所有操作留痕（容器删除 / 配置备份 / 软件卸载含数据保留路径）；同目标反复崩溃自动折叠 ×N
- 历史 50 条持久化到数据卷；顶栏 🔔 未读红点，SSE 实时推送

#### 👤 账号体系（单用户）
- 首次打开强制创建管理员（argon2id 哈希，绝不落明文），自动登录
- 7 天滑动会话，HttpOnly Cookie；同 IP 连续错 5 次锁 5 分钟防爆破
- 同一账号同时用于 WebUI、SMB、WebDAV（v0.12.2）；忘记密码见下方「重置账号密码」一节
- 忘记密码（宿主机一条命令自救）：

```bash
docker exec -it rustas rustas reset-password
```

交互式重置，旧密码与全部会话立即作废；新密码直接回车 = 自动生成 12 位随机密码。同时重置 SMB 与 WebDAV 凭据。

#### 🎨 界面
- **Microsoft Fluent 2 × 家用 NAS 工作台**：横向 Masthead 与顶部胶囊导航，不再使用旧版「左栏 + 顶栏」布局；CommandBar、网格 / 列表、右侧 Inspector、ContentDialog、InfoBar、Toast、MenuFlyout、TabList 与 Flyout 统一为一套 Fluent 组件语言
- **顶级导航**：文件 · Docker · 软件 · 终端 · 关于本机（「已共享」移入文件页二级标签）
- **二级标签**：`文件浏览 / 已共享 / 编辑区域`（文件页）、`软件 / 系统服务`（软件页）、`容器 / 镜像`（Docker）——其中「已共享」「编辑区域」「系统服务」额外带小标识（共享 / 可写+计数 / systemd）提升区分度
- **四选主题**：顶栏按钮快捷切换浅色 / 深色；**账户菜单**提供「外观」四档分段（跟随系统 / 浅色 / 深色 / 薄荷绿），`data-theme`（`light` / `dark` / `mint`）与 `rustas:themechange` 事件联动全部视图；薄荷绿是 Fluent 2 亮色变体（canvas `#eaf4ee`、card 保持纯白），只改表面材质、品牌蓝 `#5b9dff` 与语义色不变；窄屏（≤1120px）打开详情自动变为右侧抽屉 + 遮罩，支持关闭按钮、点击遮罩与 Escape 关闭
- **顶栏状态胶囊**：每个胶囊只表达一个指标。**存储占用**胶囊显示「最满的卷」占用率（悬停 title 列出每个卷；>85% 琥珀、>95% 红），点开浮层「存储」看各卷占用条；**健康**胶囊（盾牌图标）单独显示磁盘健康度评分（`--` / `ok` 绿 / `warning` 琥珀 / `failing` 红），点开浮层「健康」看评分摘要、逐盘 SMART 列表（设备 / 型号 / 温度 / 状态 / 备注）与「立即体检」。启动时读一次体检缓存（只读，不触发体检），体检完成后顶栏与面板同步更新；多硬盘时容量不被合计值掩盖，健康也能逐块查看
- **信息架构（自主重排）**：关于本机只保留「设备与系统」单卡（三列数据表），不再放外观、可编辑表单与磁盘列表；外观在账户菜单，可编辑区在文件页「编辑区域」标签，磁盘健康在顶栏健康胶囊
- **品牌锁定**：R 图标（原 SVG 路径、渐变圆角方形、白色 R）在 gate / topbar / 关于本机保持一致，渐变 id 为 `r-logo-grad-gate` / `r-logo-grad-top` / `r-logo-grad-about`；favicon 原样保留；字标 `Rust` 黑色 + 最后两个字母 `a`、`s` 同色 `--brand-blue:#5b9dff`（v0.12.2 起），不随主题变化
- 零框架 / 零图表库 / 零图标字体：纯 CSS Design Tokens + 内联 SVG symbols；危险操作保留 ContentDialog 确认，`kind=crash` 通知保留自动报警模式（仅「知道了」可关闭）

### 界面架构与静态资源

- **无构建链前端**：纯原生 ES modules（`ui/js/*.js`，按视图拆分：core / shares / files / docker / notifications / status / software / services / terminal / about / app）与分层 CSS（`base.css` 设计令牌、`shell.css` Masthead 与浮层、`views*.css` 视图）；由 Rust 后端 `ServeDir::new("ui")` 直接托管，`Dockerfile` 中 `COPY ui /ui`
- **零 CDN / 零外部运行时**：无 Node、无外链字体、无 CDN 脚本；xterm.js 与 fit addon 使用 `ui/vendor/` 本地副本（MIT 许可证保留在 `ui/vendor/LICENSE-xterm`、`LICENSE-xterm-addon-fit`）
- **Fluent 2 tokens**：`ui/css/base.css` 定义 Fluent 2 字号阶梯（caption / body / subtitle / title / display）、4/6/8 圆角、4–40px 间距、标准 / 减速 / 加速曲线、浅色与深色主题表面 / 文本 / 描边 / 品牌与语义色；品牌蓝 `--brand-blue:#5b9dff` 与固定黑色 `--brand-ink:#000000` 独立于主题
- **响应式**：顶部导航在窄屏换行并可横向滚动；≤1120px 文件 / Docker / 软件 / 服务详情切换为固定抽屉；终端使用本地 fit addon 自适应，WS 二进制帧发送键盘输入、JSON 文本帧 `{"type":"resize","cols":N,"rows":M}` 调整 PTY 窗口大小

### 在线样板间（preview.html）

`ui/preview.html` 是**独立展示型样板间**，单文件即可使用：

- `file://` 双击直接打开即可（也兼容任何静态服务器访问）。它把 `ui/js` 的预览模块打包为普通 `<script>`，绕开浏览器对 `file://` 下 ES module 的 CORS 限制；CSS 与本地 xterm 仍从同目录相对路径加载
- 页面由 `ui/js/*` 模块 + `ui/css/*` 生成，改完源文件后重新生成 `ui/preview.html` 即可
- 不需要后端、不需要登录，也不发起任何 `/v1/*`、`/api/*` 请求：
- 角色是「已登录的管理员」，默认进入应用外壳；登录 / 初始化门屏不在样板间内展示（正式 `index.html` 保留）
- 数据全部来自各视图模块在 `PREVIEW_MODE` 下的本地演示数据：文件（含四类权限标识）、共享、Docker 容器 / 镜像 / inspect、软件与搜索（含本地索引与安装任务演示）、系统服务（列表 / 详情 / 日志 / 备份 / 操作演示）、终端演示 Shell（支持 `ls` / `pwd` / `whoami` / `uname -a` / `df -h` / `neofetch` / `clear`）、关于本机与磁盘健康、通知中心（含 `kind=crash` 报警）、顶栏实时状态
- 顶部署名条提供「切换浅色 / 深色」；右下角「组件演示」面板可单独弹出 Toast、ContentDialog（普通 / 确认 / 危险 / 表单 / WebUI 地址）、通知列表 / 报警、主题与品牌色值
- 交互（文件复制粘贴 / 重命名 / 新建 / 删除、Docker 启停 / 删除、软件启停 / 搜索 / 安装任务、服务启停 / 屏蔽 / 导出 / 备份 / 移除确认、通知已读 / 清空等）会真实改动页面内的演示数据，刷新即重置；不写入磁盘、不连接后端
- 样板间额外样式在 `ui/css/preview.css`，引导脚本为 `ui/js/preview.js`（正式 WebUI 不加载这两个文件）；薄荷绿主题在 `ui/css/theme-mint.css`，`index.html` 与 `preview.html` 都加载
- 与旧版 `preview_index.html`（单文件拦截 fetch）不同，本样板间直接复用 `ui/js/*` 视图模块，仅通过 `PREVIEW_MODE` 短路网络请求

### 快速开始

#### 推荐：`--network host`（共享直接监听宿主端口）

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

打开 `http://主机IP:8084`，首次访问创建管理员账号；SMB 直接访问 `\\主机IP\共享名`，WebDAV 直接访问 `http://主机IP:1445/dav/<共享名>`。

#### 桥接网络：自己写端口映射（外部端口可改）

`--privileged` 并不要求 `--network host`：用默认 bridge 网络时，共享端口要自己 `-p` 出来。**左边是宿主机（外部）端口，右边是容器内端口**；改左边的数字即可换外部端口，右边的容器端口不要改：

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

| 用途 | 容器内端口（固定） | 外部端口示例 | 说明 |
|---|---|---|---|
| WebUI / API | `8084/tcp` | `-p 8084:8084`（或 `-p 4450:8084`） | 浏览器打开左边那个端口 |
| SMB | `445/tcp` | `-p 445:445`（或 `-p 1445:445`） | SMB 客户端连外部端口；445 被宿主占用时改左边 |
| SMB（旧探测） | `139/tcp` / `137-138/udp` | `-p 139:139 -p 137:137/udp -p 138:138/udp` | 现代 SMB 只用 445，可省略；网络发现需要时再加 |
| WebDAV | `1445/tcp` | `-p 1445:1445`（或 `-p 8145:1445`） | 内网 URL 的端口写**外部端口**：`http://主机:8145/dav/<共享名>` |

> **注意**：上例 `-p 8084:8084` 是「外部端口 = 容器端口」写法。想换外部端口就只改左边，例如 `-p 4450:8084`（只想改 WebUI 时把 `-p 8084:8084` 换成它，不要两个都写）；`-p 8145:1445` 改 WebDAV 外部端口，`-p 1445:445` 改 SMB 外部端口。SMB 在 Docker bridge 下依赖宿主内核的端口转发，部分发行版对 445 转发支持不佳，优先推荐 `--network host`。

> **参数说明**
> - `--privileged`：管理 smbd / apache2 / Docker / 宿主机包管理器、读取 SMART 与 `/proc` 所需；与是否使用 host 网络无关
> - `--network host`（推荐）：直接监听宿主端口（WebUI 8084 / WebDAV 1445 / SMB 445），无需 `-p` 映射，也不存在「外部端口」概念
> - `-v /:/host`：文件管理、软件面板与本地包索引的数据来源（读写全盘）
> - `--pid=host`：软件启停、系统服务管理（nsenter 进宿主 systemd）与 CPU/内存 Top 进程依赖它
> - `rustas-data` 数据卷：账号凭据、共享记录、WebUI 地址、软件分类、文件策略、软件/服务备份，**重建容器不丢**
> - `rustas-samba` 卷：Samba passdb 数据库，重建容器后共享凭据不丢（账号即 Rustas 登录账号）
> - 宿主机需已运行 sshd 供 SSH 终端连接
> - 软件包安装/卸载运行在宿主机上，需要宿主具备对应包管理器（apt / dnf / pacman 之一）与本地索引缓存

**镜像标签**：

```
ghcr.io/molodye/rustas:latest    # 始终最新
ghcr.io/molodye/rustas:v0.12.2   # 版本镜像，可随时回滚
```

> 旧版 `rustasa-lite`（已归档为 `rustasa`）的历史镜像停留在 `ghcr.io/molodye/rustasa:latest` / `ghcr.io/molodye/rustasa:v0.11.4`；Rustas 是新的镜像仓库，首次部署需按上面的 `docker run` 重新拉取 `ghcr.io/molodye/rustas`。

> 首次拉取前需一次性设置：GitHub → Packages → `rustas` → Package settings → **Public**。

#### 容器自动升级：方案对比与建议

Rustas 自身也是一个 Docker 容器，「自动升级」不是容器里装个 updater 就行，因为容器无法安全地重建自己。业界成熟做法有三类：

| 方案 | 做法 | 优点 | 缺点 | 适用 |
|---|---|---|---|---|
| **Watchtower（推荐起步）** | 宿主机跑一个 `containrrr/watchtower --interval 86400 --cleanup rustas`（或 `nickfedor/watchtower`，原项目 2025 年停更后社区续维护的 fork） | 零 Rustas 代码改动；只拉新镜像、按原 `docker run` 参数重建容器，数据卷 `rustas-data` / `rustas-samba` 保留；Docker 面板里升级其他容器已用同一套；可 `--monitor-only` 只看通知不自动更 | 需要宿主机多跑一个容器；没有版本 pin（`latest` 变就升），无法自动回滚；重建瞬间 WebUI 中断几秒；bridge 网络下 `-p` 参数会被原样沿用 | 大多数 `--network host` 部署 |
| **Rustas 内「检查更新 / 立即升级」按钮（自升级）**（v0.12 已有容器升级按钮，可扩到自身） | Rustas 调 Docker API：拉取 `ghcr.io/molodye/rustas:<tag>` → 用原容器 `HostConfig` 创建新容器 `rustas-next` → 停旧启新；失败则重启旧容器 | 管理员在面板里一键完成，有进度与失败回滚；可只提示不自动（安全） | 需要 Rustas 有权限操作**自己**这个容器（`--privileged` + docker.sock 已有）；需要处理「自己是容器」的边界（删除自己 = 请求中断）；只能升级 `latest` 或显式 tag | 想要 WebUI 一键升级 |
| **Watchtower API 模式（HTTP API）** | 宿主机 Watchtower 开 `--http-api-token`，Rustas 面板的「检查更新」按钮调用其 API 触发一次更新 | 逻辑在宿主机，容器内不需要自己重建自己；可复用既有 Watchtower | 仍需宿主机部署 Watchtower；Rustas 未部署时按钮不可用 | 已用 Watchtower 的用户 |
| **CI 自动构建 + 手动 docker compose pull** | 每次推 tag CI 构建多架构镜像；用户 `docker compose pull && up -d` | 最可控、最新版本可回滚到旧 tag；无额外守护进程 | 需要用户手动 | 不想自动升级的保守用户 |

**建议**：

1. **短期（默认）**：在 README 快速开始里给出可选的 Watchtower 一行命令（只针对 `rustas` 容器，`--cleanup` 清旧镜像，`--interval 86400` 每天检查一次），并提醒 `latest` 自动升级有回滚需改回旧 tag 的成本。Rustas 自身**默认不启用**任何自动升级。
2. **中期（面板内）**：在「关于本机 / 系统设置」加「检查 Rustas 更新」按钮：只读地查 GHCR 最新 tag + 与当前版本比较，显示「有新版本」；管理员点「立即升级」时执行**方案 2**（拉镜像 → 用原 HostConfig 创建 `rustas-next` → 停旧启新，新容器启动后旧容器与旧镜像保留供回滚）。
3. **不建议**：Rustas 内嵌后台线程定时 `docker pull` 自升级（容器内自更新容易半途失败且没有回滚）；也不建议依赖 `latest` 的自动更新而不提示——版本诊断和回滚成本高。

> 注意：Rustas 升级会重建容器，`rustas-data` / `rustas-samba` 卷保留，共享配置启动时从 `shares.json` 重建；升级后若登录态失效需重新登录（会话在内存中）。

### 重置账号密码（WebUI / SMB / WebDAV 共用一套）

- **WebUI 里改**：右上角用户菜单 → 修改密码。保存后自动同步 Samba 与 WebDAV，无需再单独设置共享密码。
- **忘记密码**（唯一命令行入口）：

```bash
docker exec -it rustas rustas reset-password
```

交互式输入新用户名与密码（直接回车自动生成 12 位随机密码）。该命令**同时重置**：

1. WebUI 登录密码（旧密码与全部已登录会话立即作废）
2. SMB 共享密码（Samba passdb，账号 = 新用户名）
3. WebDAV 共享密码（`/var/lib/rustas/dav.htpasswd`）

> v0.12.2 起不再需要第二套共享密码重置命令。旧文档里的 `rustas reset-smb` 仍可执行，但它现在等价于 `reset-password`（同样重置整套登录账号密码），仅为兼容保留。

### 端口

| 服务 | 容器内端口 | `--network host` 下访问 |
|---|---|---|
| WebUI / API | 8084 | `http://主机:8084` |
| WebDAV | **1445**（v0.12.2 起，原 8081） | `http://主机:1445/dav/<共享名>` |
| SMB | 445 | `\\主机\共享名` |
| NetBIOS | 137/138/139 | 可选，现代 SMB 只用 445 |

> bridge 网络下这些端口由 `docker run -p 外部端口:容器端口` 映射，外部端口可任意改（见上文「桥接网络」示例）；改了之后客户端的 URL / SMB 端口要写外部端口。

### 构建

GitHub Actions 自动构建 `linux/arm64, linux/amd64, linux/riscv64` 三架构镜像并推送 GHCR（只改 README/图片等文档文件时不会触发构建，节省 CI 时长）；打 `v*` 标签时额外产出版本镜像，版本号编译期注入（关于本机可见）。前端仅由 `ui/` 静态资源组成，Docker 镜像构建阶段无需 Node / npm。镜像内置 `xz-utils` / `zstd` / `lz4` 以解压宿主包管理器的最新索引格式。

### 设计原则

- **数据安全第一**：容器删除 / 软件卸载永远不碰用户数据；配置类操作只备配置
- **单二进制 + 本地静态 UI**：Rust axum 后端 + `ui/` 本地静态资源（无 CDN、无 Node 构建链、无外部服务依赖）
- **纯文件读采集**：监控数据全部来自 `/proc`、`/sys`、dpkg 数据库的只读访问，零守护进程；Docker 版本优先通过 `/var/run/docker.sock` 的 `GET /version` 探测，失败再回退 `docker` CLI 并给出诊断占位
- **本地优先、按需联网**：包索引解析宿主本地元数据，搜索不访问网络；只有显式的安装 / 卸载 / 刷新源才联网执行，且全部带二次确认
- **温度数据只在内存**：环形队列随容器重建清零，属设计行为（不落盘、不磨损 SD/eMMC）

### 项目结构

```
src/
  main.rs           # 入口：CLI 分发 / 启动 0.0.0.0:8084
  state.rs          # CasaOS 兼容响应 Result{success,message,data}
  api/
    router.rs       # 路由 + 认证中间件
    file.rs         # 文件浏览/编辑/上传/下载(zip)/批量操作
    share.rs        # SMB + WebDAV 共享管理
    software.rs     # 软件面板：dpkg 解析 + 进程/端口归属 + 服务操作 + 宿主执行封装
    software_policy.rs  # 应用/系统组件分类策略（纯函数 + 单元测试）
    pkgindex.rs     # v0.12：发行版检测 + apt/dnf/pacman 本地索引解析 + 内存搜索 + 包管理任务
    services.rs     # v0.12：systemd 服务列表/详情/日志/操作 + 单元备份(恢复)/导出
    docker.rs       # Docker 容器/镜像面板
    monitor.rs      # 硬件采集 + 温度环形队列 + SSE + Docker socket 版本探测
    notify.rs       # 通知中心：状态比对 + 告警 + SSE
    auth.rs         # 单用户账号：argon2id / 会话 / 防爆破
    ssh.rs          # SSH 网页终端（WS 二进制输入 + JSON resize 控制帧）
    webui.rs        # 容器 WebUI 地址映射
  service/
    shares.rs       # smb.conf / dav.conf 生成与重载
ui/
  index.html        # Fluent 2 单页壳 + SVG symbols + 浮层
  preview.html      # 独立展示型样板间（单文件普通脚本，file:// 双击可开，无后端 / 无登录）
  assets/favicon.svg
  css/              # base / shell / views / views2 / views3 / theme-mint / preview
  js/               # core + 10 个视图模块（含 services.js）+ app / preview 入口
  vendor/           # 本地 xterm.js / addon-fit / 许可证
Dockerfile          # 多阶段构建（COPY ui /ui）
.github/workflows/  # CI（三架构镜像构建）
```

### 验证状态与已知限制

- 本项目由 Fluent 2 界面重构副本 `rustasa_fluent2` 改名为 `rustas`，成为独立完整版；旧版 `rustasa-lite` 保留作历史参考，不再合并。
- v0.12.2 已在本地用 `rustc 1.100.1` 实际编译验证：`cargo check --offline` 通过（仅剩若干未使用函数 warning），`cargo test --lib` **55 个单元测试全部通过**（os-release 识别、apt/dnf/pacman 索引解析、搜索排序、命令构造、unit 校验、systemctl 输出解析、tar/gzip 往返、白名单守卫、共享协议迁移等）；前端交互已用无依赖 mock 后端 + Chromium headless 逐视图验证（二级标签、权限标识、索引搜索→安装任务→状态刷新、服务列表行内快捷操作、详情/日志/导出/备份/屏蔽/移除确认、编辑区域三卡片与子目录加入白名单、共享单协议卡片与弹窗、品牌字标同色、窄屏抽屉、无控制台错误）。真实发行版上仍需 `cargo build --release` / Docker 构建与真机验证后再上线。
- 真实 apt / dnf / pacman 包管理器与 systemd 的端到端行为（含不同发行版索引文件格式）仍需在目标机器上逐家族验证；本次未在本环境安装这类包管理器。
- 真实 Samba / WebDAV / Docker / SSH / SMART 的端到端行为与权限模型仍以目标 NAS 真机验证为准；重构未改后端权限模型（单用户、数据区自由读写、系统区只读、黑名单不可豁免、回收站保留 30 天、SMB / WebDAV / WebUI 统一 `data` 组）。Docker bridge 网络下 445 端口转发在部分发行版上不稳，推荐 `--network host`。
- `ui/preview.html` 已用纯静态服务器 + Chromium headless 验证：零 `/v1` `/api` 请求、无控制台异常；编辑区域三卡片切换与入口列表、点目录进入文件浏览、黑名单拒绝加入白名单、黑名单目录可列文件名且 Inspector 仅保留「拷贝路径」、已共享卡片无只读/可写标记仅显示单协议、软件源信息行位于搜索框下方且无卡片边框、服务备份弹窗附加文件 / 屏蔽 / 解除屏蔽 / 导出弹窗均可操作。

### 致谢 / 参考

Rustas 是独立开发的 NAS 管理工具，使用 Rust 从零实现，**未复制 CasaOS 的任何源代码**。

以下交互方式与实现思路参考并致敬了 [CasaOS](https://github.com/IceWhaleTech/CasaOS)：

- 文件浏览交互、根目录可读写的逻辑
- 共享文件夹"共享"角标的交互方式
- SMB 共享（生成 smb.casa.conf 并重载 smbd）的配置方案
- SSH 终端（WebSocket + 伪终端）的交互
- CPU / 内存监控的展示方式
- `{ success, message, data }` 响应格式约定

CasaOS 使用 Apache-2.0。Rustas 亦采用 Apache-2.0，本工具独立开发，并非 CasaOS 官方项目。

### 项目分工与致谢

本项目由"需求提出方"与多个 AI 协作完成：

- **molodye（需求提出 / 产品方向）**：提出"轻量化 CasaOS 精简版"构想并逐步扩展为完整 NAS 管理面板（Rustas 主打「轻 NAS 玩乐」，与归档的 Rustasa 区分为两条产品线）；确定技术路线（Rust 优先、轻量高效）；明确功能范围（文件管理 / SMB+WebDAV 共享 / SSH 终端 / CPU+存储+网速监控 / Docker 容器与镜像面板 / 软件包索引与一键安装 / systemd 服务管理 / 通知中心）；确定全盘可读写等关键设计决策；完成 GitHub Actions 镜像构建与 NanoPi T4 实机测试。
- **DeepSeek（初版代码实现 / UI 设计顾问）**：编写项目初版全部代码——Rust 后端（文件 / 共享 / SSH / 监控 / Docker 模块）、单页 WebUI、Dockerfile 与 GitHub Actions CI；并根据审查意见完成多轮迭代修复（SSH 终端重构、共享持久化、镜像面板等）；参与 MD3 样板间的信息架构评审（存储上顶栏 / 抽屉内容剥离等）。
- **opencode（GLM 驱动，代码审查 / 质量把关 / v0.9 UI 落地 / v0.10 账号体系与软件面板）**：逐行审查全部代码，并对照官方文档核查第三方 API 的真实性；定位出 axum 路由语法、tokio Stream、WebSocket Clone 等编译错误，以及 Samba 配置未生效、WebDAV 端口冲突、磁盘容量统计、网速字段偏移等功能缺陷；给出修复方案并修订部署命令与文档；完成 MD3 视觉体系在真实 WebUI 的落地；实现 v0.10 单用户账号体系与宿主软件一览面板。
- **opencode（DeepSeek V4.1 Flash 驱动，Fluent 2 界面重构 + v0.12 功能扩展）**：在独立副本 `rustas_fluent2` 中完成全部 WebUI 的 Fluent 2 重构；v0.12 完成文件 / 软件页二级标签信息架构、文件权限区域附加标识、本地包索引搜索与一键安装/卸载/刷新源（apt/dnf/pacman）、systemd 系统服务管理（详情/日志/操作/备份恢复/移除规则）、SMB/WebDAV 单协议共享与统一登录账号、品牌字标同色，并用 mock 后端 + Chromium headless 做了逐交互验证。

全部代码由 AI 编写：**DeepSeek** 完成初版与迭代实现，**opencode** 负责审查把关、修正、v0.9 UI 落地、Fluent 2 重构与 v0.12 功能扩展；**molodye** 负责需求定义、决策与验证。

感谢 [CasaOS](https://github.com/IceWhaleTech/CasaOS) 的设计思路（见上文"致谢 / 参考"）。

### 许可

Apache-2.0
