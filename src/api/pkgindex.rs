//! Local package index + host package-manager jobs (v0.12).
//!
//! Philosophy: search must be instant and offline. We parse the package
//! manager's OWN local metadata (apt lists / dnf repodata / pacman sync db)
//! into an in-memory catalog; searching is pure in-memory matching and never
//! touches the network. Installs / removals / source refreshes are explicit,
//! user-confirmed jobs whose output is polled by the UI.
//!
//! Supported families (P0): apt (Debian/Ubuntu), dnf (Fedora/RHEL/Rocky/…),
//! pacman (Arch/Manjaro/…). SteamOS is detected and intentionally blocked
//! with a "use Discover / Flatpak" hint. Alpine/OpenWrt and openSUSE are out
//! of scope for now.
//!
//! Security: every package name is validated against a strict charset AND
//! must exist in the loaded index (install) / installed set (remove). Commands
//! are argv arrays executed through `host_cmd` (no shell), one global job at a
//! time (package managers hold locks anyway).

use std::io::Read;
use std::path::Path;
use std::process::Stdio;
use std::sync::{Arc, Mutex, RwLock};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Serialize, Serializer};


/// Package manager family detected from the host's /etc/os-release.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Pm {
    Apt,
    Dnf,
    Pacman,
    Unsupported,
}

impl Serialize for Pm {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(self.name())
    }
}

impl Pm {
    pub fn name(self) -> &'static str {
        match self {
            Pm::Apt => "apt",
            Pm::Dnf => "dnf",
            Pm::Pacman => "pacman",
            Pm::Unsupported => "unsupported",
        }
    }
    pub fn from_name(s: &str) -> Pm {
        match s {
            "apt" => Pm::Apt,
            "dnf" => Pm::Dnf,
            "pacman" => Pm::Pacman,
            _ => Pm::Unsupported,
        }
    }
}

#[derive(Serialize, Clone, Debug)]
pub struct OsRelease {
    pub id: String,
    pub like: Vec<String>,
    pub version_id: String,
    pub pretty_name: String,
}

#[derive(Serialize, Clone, Debug)]
pub struct DistroInfo {
    pub pm: Pm,
    pub supported: bool,
    pub reason: String,
    pub hint: String,
    pub pretty_name: String,
    pub os_id: String,
    pub os_like: Vec<String>,
}

#[derive(Serialize, Clone, Debug)]
pub struct CatalogEntry {
    pub name: String,
    pub version: String,
    pub description: String,
    pub installed: bool,
    pub repo: String,
}

#[derive(Clone, Default)]
pub struct Catalog {
    entries: Vec<CatalogEntry>,
    built_at: i64,
    source_mtime: i64,
    source_files: usize,
}

const CATALOG_STALE_DAYS: i64 = 7;

static CATALOG: RwLock<Option<Arc<Catalog>>> = RwLock::new(None);

fn now_secs() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

// ============ distro detection ============

fn read_os_release() -> Option<String> {
    for p in ["/host/etc/os-release", "/etc/os-release", "/host/usr/lib/os-release", "/usr/lib/os-release"] {
        if let Ok(s) = std::fs::read_to_string(p) {
            return Some(s);
        }
    }
    None
}

fn unquote(v: &str) -> String {
    let v = v.trim();
    if v.len() >= 2 && ((v.starts_with('"') && v.ends_with('"')) || (v.starts_with('\'') && v.ends_with('\''))) {
        v[1..v.len() - 1].to_string()
    } else {
        v.to_string()
    }
}

pub fn parse_os_release(content: &str) -> OsRelease {
    let mut id = String::new();
    let mut like: Vec<String> = Vec::new();
    let mut version_id = String::new();
    let mut pretty_name = String::new();
    for line in content.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let Some((k, v)) = line.split_once('=') else { continue };
        let v = unquote(v);
        match k.trim() {
            "ID" => id = v.to_lowercase(),
            "ID_LIKE" => like = v.split_whitespace().map(|s| s.to_lowercase()).collect(),
            "VERSION_ID" => version_id = v,
            "PRETTY_NAME" | "NAME" => {
                if k.trim() == "PRETTY_NAME" || pretty_name.is_empty() {
                    pretty_name = v;
                }
            }
            _ => {}
        }
    }
    OsRelease { id, like, version_id, pretty_name }
}

/// Map an os-release to a package manager family + human-readable support state.
pub fn detect_from_os_release(os: &OsRelease, has_bin: &dyn Fn(&str) -> bool) -> DistroInfo {
    let id = os.id.as_str();
    let like: Vec<&str> = os.like.iter().map(|s| s.as_str()).collect();
    let mut info = DistroInfo {
        pm: Pm::Unsupported,
        supported: false,
        reason: String::new(),
        hint: String::new(),
        pretty_name: if os.pretty_name.is_empty() { "未知系统".into() } else { os.pretty_name.clone() },
        os_id: os.id.clone(),
        os_like: os.like.clone(),
    };
    if id == "steamos" {
        info.reason = "SteamOS 为只读系统镜像，不提供 pacman 安装/卸载".into();
        info.hint = "请使用 Discover 或 Flatpak 安装应用".into();
        return info;
    }
    let any = |names: &[&str]| -> bool { names.iter().any(|n| like.contains(n)) };
    let pm = if id == "debian" || id == "ubuntu" || id.starts_with("linuxmint") || id == "raspbian" || id == "kali" || any(&["debian", "ubuntu"]) {
        Pm::Apt
    } else if id == "fedora" || id == "rhel" || id == "centos" || id == "rocky" || id == "almalinux" || id == "ol" || any(&["fedora", "rhel", "centos"]) {
        Pm::Dnf
    } else if id == "arch" || id == "manjaro" || id == "endeavouros" || id == "garuda" || id == "cachyos" || any(&["arch"]) {
        Pm::Pacman
    } else if id == "alpine" || id == "openwrt" || id == "opensuse" || id == "suse" || id == "opensuse-leap" || id == "opensuse-tumbleweed" || id == "gentoo" || id == "nixos" || any(&["suse", "opensuse", "alpine", "gentoo", "nixos"]) {
        info.reason = format!("{} 暂不在本版本支持范围（仅支持 apt / dnf / pacman）", info.pretty_name);
        return info;
    } else {
        info.reason = "无法识别的发行版，未找到受支持的包管理器".into();
        return info;
    };
    info.pm = pm;
    let bin = match pm {
        Pm::Apt => "apt-get",
        Pm::Dnf => "dnf",
        Pm::Pacman => "pacman",
        Pm::Unsupported => "",
    };
    if bin.is_empty() || !has_bin(bin) {
        info.reason = format!("未找到 {} 命令", bin);
        return info;
    }
    info.supported = true;
    info
}

/// Detect the host package manager (cached by os-release content? cheap enough).
pub fn detect_pm() -> Pm {
    let content = read_os_release().unwrap_or_default();
    let os = parse_os_release(&content);
    let has = |bin: &str| -> bool {
        let root = crate::api::software::host_root();
        let p = if root.is_empty() { format!("/usr/bin/{}", bin) } else { format!("{}/usr/bin/{}", root, bin) };
        Path::new(&p).exists()
    };
    detect_from_os_release(&os, &has).pm
}

pub fn detect() -> (Pm, DistroInfo) {
    let content = read_os_release().unwrap_or_default();
    let os = parse_os_release(&content);
    let root = crate::api::software::host_root();
    let has = |bin: &str| -> bool {
        let p = if root.is_empty() { format!("/usr/bin/{}", bin) } else { format!("{}/usr/bin/{}", root, bin) };
        Path::new(&p).exists()
    };
    let info = detect_from_os_release(&os, &has);
    (info.pm, info)
}

// ============ decompression helpers ============

fn read_gz(data: &[u8]) -> Result<Vec<u8>, String> {
    let mut dec = flate2::read::GzDecoder::new(data);
    let mut out = Vec::new();
    dec.read_to_end(&mut out).map_err(|e| format!("gzip 解压失败: {}", e))?;
    Ok(out)
}

/// Decompress one of the formats package metadata ships in: plain, gzip,
/// xz/zstd/lz4 via the tiny host tools we bake into the image (`xz`, `zstd`,
/// `lz4`), always with fixed argv and stdin data (never a shell).
fn decompress(name: &str, data: &[u8]) -> Result<Vec<u8>, String> {
    let lower = name.to_lowercase();
    if lower.ends_with(".gz") {
        return read_gz(data);
    }
    if lower.ends_with(".xz") {
        return pipe_through("xz", &["-dc"], data);
    }
    if lower.ends_with(".zst") {
        return pipe_through("zstd", &["-dc", "-q"], data);
    }
    if lower.ends_with(".lz4") {
        return pipe_through("lz4", &["-dc"], data);
    }
    Ok(data.to_vec())
}

fn pipe_through(bin: &str, args: &[&str], data: &[u8]) -> Result<Vec<u8>, String> {
    use std::io::Write;
    let mut child = std::process::Command::new(bin)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("无法启动 {}（容器镜像缺少该解压工具）: {}", bin, e))?;
    if let Some(mut stdin) = child.stdin.take() {
        let d = data.to_vec();
        std::thread::spawn(move || {
            let _ = stdin.write_all(&d);
        });
    }
    let out = child.wait_with_output().map_err(|e| format!("{} 执行失败: {}", bin, e))?;
    if !out.status.success() {
        return Err(format!("{} 解压失败: {}", bin, String::from_utf8_lossy(&out.stderr).trim()));
    }
    Ok(out.stdout)
}

// ============ apt ============

#[derive(Clone, Debug, PartialEq)]
pub struct Stanza {
    pub fields: Vec<(String, String)>,
}

impl Stanza {
    pub fn get(&self, key: &str) -> Option<&str> {
        self.fields.iter().find(|(k, _)| k == key).map(|(_, v)| v.as_str())
    }
}

/// Parse Debian control-file paragraphs (Packages / status / APKINDEX-like
/// `Key: value` stanzas). Only the first line of multi-line fields is kept
/// for Description (continuation lines are ignored).
pub fn parse_stanzas(content: &str) -> Vec<Stanza> {
    let mut out = Vec::new();
    let mut cur: Vec<(String, String)> = Vec::new();
    for line in content.lines() {
        if line.trim().is_empty() {
            if !cur.is_empty() {
                out.push(Stanza { fields: std::mem::take(&mut cur) });
            }
            continue;
        }
        if line.starts_with(' ') || line.starts_with('\t') {
            // continuation: ignore (descriptions keep the synopsis line)
            continue;
        }
        if let Some((k, v)) = line.split_once(':') {
            cur.push((k.trim().to_string(), v.trim().to_string()));
        }
    }
    if !cur.is_empty() {
        out.push(Stanza { fields: cur });
    }
    out
}

/// Extract the source repository from an apt list filename:
/// `archive.ubuntu.com_ubuntu_dists_noble_main_binary-amd64_Packages` →
/// `archive.ubuntu.com/ubuntu noble main` (best-effort, kept short).
pub fn apt_repo_from_filename(name: &str) -> String {
    let base = name.trim_end_matches(".gz").trim_end_matches(".xz").trim_end_matches(".lz4").trim_end_matches(".zst");
    let parts: Vec<&str> = base.split('_').collect();
    let dist_idx = parts.iter().position(|p| *p == "dists");
    if let Some(i) = dist_idx {
        let host = if i >= 2 { format!("{}/{}", parts[0], parts[1]) } else if i >= 1 { parts[0].to_string() } else { String::new() };
        let dist = parts.get(i + 1).copied().unwrap_or("");
        let comp = parts.get(i + 2).copied().unwrap_or("");
        let tail: Vec<&str> = parts.iter().skip(i + 3).copied().collect();
        // skip "main"/"binary-amd64"? keep comp + first binary if present
        let mut s = String::new();
        if !host.is_empty() { s.push_str(&host); }
        if !dist.is_empty() { s.push(' '); s.push_str(dist); }
        if !comp.is_empty() { s.push(' '); s.push_str(comp); }
        if let Some(b) = tail.first().filter(|b| !b.starts_with("binary-") && !b.is_empty()) {
            s.push(' '); s.push_str(b);
        }
        return s;
    }
    // fallback: leading path up to first underscore
    parts.first().copied().unwrap_or(name).to_string()
}

fn apt_lists_dir(root: &str) -> String {
    format!("{}/var/lib/apt/lists", root)
}

fn apt_installed_names(root: &str) -> std::collections::HashSet<String> {
    let mut out = std::collections::HashSet::new();
    let path = format!("{}/var/lib/dpkg/status", root);
    if let Ok(content) = std::fs::read_to_string(&path) {
        for st in parse_stanzas(&content) {
            let pkg = st.get("Package").unwrap_or("");
            let status = st.get("Status").unwrap_or("");
            if !pkg.is_empty() && status.ends_with(" installed") {
                out.insert(pkg.to_string());
            }
        }
    }
    out
}

pub fn parse_apt_lists_dir(dir: &Path) -> Vec<CatalogEntry> {
    let mut out = Vec::new();
    let Ok(rd) = std::fs::read_dir(dir) else { return out };
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        let lower = name.to_lowercase();
        if !(lower.ends_with("packages") || lower.ends_with("packages.gz") || lower.ends_with("packages.xz") || lower.ends_with("packages.lz4") || lower.ends_with("packages.zst")) {
            continue;
        }
        let Ok(raw) = std::fs::read(e.path()) else { continue };
        let Ok(bytes) = decompress(&name, &raw) else { continue };
        let text = String::from_utf8_lossy(&bytes);
        let repo = apt_repo_from_filename(&name);
        for st in parse_stanzas(&text) {
            let pkg = st.get("Package").unwrap_or("").trim();
            if pkg.is_empty() {
                continue;
            }
            let desc = st.get("Description").unwrap_or("").lines().next().unwrap_or("").trim();
            let ver = st.get("Version").unwrap_or("").trim();
            out.push(CatalogEntry {
                name: pkg.to_string(),
                version: ver.to_string(),
                description: truncate_desc(desc),
                installed: false,
                repo: repo.clone(),
            });
        }
    }
    out
}

// ============ dnf ============

fn dnf_cache_dir(root: &str) -> String {
    format!("{}/var/cache/dnf", root)
}
fn libdnf5_cache_dir(root: &str) -> String {
    format!("{}/var/cache/libdnf5", root)
}

/// Minimal XML tag text extractor for primary.xml stanzas:
/// `<package type="rpm"> <name>..</name> <arch>..</arch> <version .../> <description>..</description> ... </package>`
pub fn parse_primary_xml(xml: &str, repo_hint: &str) -> Vec<CatalogEntry> {
    let mut out = Vec::new();
    let mut rest = xml;
    while let Some(start) = rest.find("<package") {
        let after = &rest[start..];
        let Some(end_rel) = after.find("</package>") else { break };
        let block = &after[..end_rel + "</package>".len()];
        rest = &after[end_rel + "</package>".len()..];
        let name = xml_field(block, "name").unwrap_or_default();
        if name.is_empty() {
            continue;
        }
        let arch = xml_field(block, "arch").unwrap_or_default();
        let ver_epoch = xml_attr(&block_tag(block, "version"), "epoch").unwrap_or_default();
        let ver = xml_attr(&block_tag(block, "version"), "ver").unwrap_or_default();
        let rel = xml_attr(&block_tag(block, "version"), "rel").unwrap_or_default();
        let version = {
            let mut v = String::new();
            if !ver_epoch.is_empty() && ver_epoch != "0" { v.push_str(&ver_epoch); v.push(':'); }
            v.push_str(&ver);
            if !rel.is_empty() { v.push('-'); v.push_str(&rel); }
            v
        };
        let desc_raw = xml_field(block, "description").unwrap_or_default();
        let desc = desc_raw.lines().next().unwrap_or("").trim().to_string();
        let repo = xml_field(block, "repo").unwrap_or_else(|| repo_hint.to_string());
        out.push(CatalogEntry {
            name,
            version,
            description: truncate_desc(&desc),
            installed: false,
            repo,
        });
        let _ = arch;
    }
    out
}

fn block_tag<'a>(block: &'a str, tag: &str) -> String {
    let open = format!("<{}", tag);
    let Some(s) = block.find(&open) else { return String::new() };
    let after = &block[s..];
    let Some(e) = after.find('>') else { return String::new() };
    after[..e].to_string()
}

fn xml_attr(open_tag: &str, attr: &str) -> Option<String> {
    let needle = format!("{}=\"", attr);
    let i = open_tag.find(&needle)?;
    let rest = &open_tag[i + needle.len()..];
    let e = rest.find('"')?;
    Some(rest[..e].to_string())
}

fn xml_field(block: &str, tag: &str) -> Option<String> {
    let open = format!("<{}>", tag);
    let close = format!("</{}>", tag);
    let s = block.find(&open)? + open.len();
    let e = block[s..].find(&close)? + s;
    Some(block[s..e].to_string())
}

fn collect_primary_files(dir: &Path, depth: usize, out: &mut Vec<std::path::PathBuf>) {
    if depth > 5 { return; }
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let p = e.path();
        if p.is_dir() {
            collect_primary_files(&p, depth + 1, out);
        } else {
            let n = e.file_name().to_string_lossy().to_lowercase();
            if n.starts_with("primary.xml") {
                out.push(p);
            }
        }
    }
}

/// Parse every repodata primary.xml* under the given cache roots; within each
/// repo directory only the newest primary file is used.
pub fn parse_dnf_caches(roots: &[&Path]) -> Vec<CatalogEntry> {
    let mut out = Vec::new();
    for root in roots {
        let Ok(rd) = std::fs::read_dir(root) else { continue };
        for e in rd.flatten() {
            let repo_dir = e.path();
            if !repo_dir.is_dir() { continue; }
            let mut files = Vec::new();
            collect_primary_files(&repo_dir.join("repodata"), 0, &mut files);
            // newest first
            files.sort_by_key(|p| {
                std::fs::metadata(p).and_then(|m| m.modified()).ok().map(|t| t.duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)).unwrap_or(0)
            });
            files.reverse();
            let repo_hint = repo_dir.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
            for f in files.into_iter().take(1) {
                let Ok(raw) = std::fs::read(&f) else { continue };
                let name = f.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
                let Ok(bytes) = decompress(&name, &raw) else { continue };
                let text = String::from_utf8_lossy(&bytes);
                out.extend(parse_primary_xml(&text, &repo_hint));
            }
        }
    }
    out
}

fn dnf_installed_names(root: &str) -> std::collections::HashSet<String> {
    let mut out = std::collections::HashSet::new();
    // prefer the rpm database sqlite file, fall back to rpm CLI
    let rpmdb = format!("{}/var/lib/rpm", root);
    let roots = if root.is_empty() { "/".to_string() } else { root.to_string() };
    if Path::new(&rpmdb).is_dir() {
        if let Ok(o) = std::process::Command::new("rpm")
            .args(["--root", &roots, "-qa", "--qf", "%{NAME}\n"])
            .output()
        {
            if o.status.success() {
                for l in String::from_utf8_lossy(&o.stdout).lines() {
                    if !l.trim().is_empty() { out.insert(l.trim().to_string()); }
                }
                return out;
            }
        }
    }
    out
}

// ============ pacman ============

/// Parse a pacman .db (tar) buffer: entries like `<pkg>-<ver>/desc` whose
/// content is `%NAME%`, `%VERSION%`, `%DESC%` key sections.
pub fn parse_pacman_db(bytes: &[u8], repo: &str) -> Vec<CatalogEntry> {
    let mut out = Vec::new();
    let mut pos = 0usize;
    let mut longname: Option<String> = None;
    while pos + 512 <= bytes.len() {
        let hdr = &bytes[pos..pos + 512];
        if hdr.iter().all(|&b| b == 0) {
            // end-of-archive or padding: an all-zero header at block boundary ends a run; stop
            break;
        }
        let name_raw = cstr(&hdr[0..100]);
        let size_str = cstr(&hdr[124..136]);
        let typeflag = hdr[156] as char;
        let prefix = cstr(&hdr[345..500]);
        let size_txt = size_str.trim().trim_start_matches('0');
        let size = if size_txt.is_empty() { 0 } else { usize::from_str_radix(size_txt, 8).unwrap_or(0) };
        let mut name = name_raw;
        if !prefix.is_empty() {
            name = format!("{}/{}", prefix, name);
        }
        if typeflag == 'L' {
            // GNU long name: payload is the next entry's real name
            let data = &bytes[pos + 512..(pos + 512 + size).min(bytes.len())];
            longname = Some(String::from_utf8_lossy(data).trim_end_matches('\0').to_string());
            let data_blocks = (size + 511) / 512;
            pos += 512 + data_blocks * 512;
            continue;
        }
        if let Some(ln) = longname.take() {
            name = ln;
        }
        let data_start = pos + 512;
        let data_end = (data_start + size).min(bytes.len());
        let data = &bytes[data_start..data_end];
        let blocks = (size + 511) / 512;
        pos += 512 + blocks * 512;
        if typeflag != '0' && typeflag != '7' {
            continue;
        }
        if !name.ends_with("/desc") && !name.ends_with("/depends") {
            continue;
        }
        if name.ends_with("/depends") {
            continue;
        }
        let text = String::from_utf8_lossy(data);
        let mut pkg = String::new();
        let mut ver = String::new();
        let mut desc = String::new();
        let mut cur = "";
        for line in text.lines() {
            let line = line.trim();
            if line.starts_with('%') && line.ends_with('%') && line.len() > 2 {
                cur = line;
                continue;
            }
            if line.is_empty() { cur = ""; continue; }
            match cur {
                "%NAME%" => pkg = line.to_string(),
                "%VERSION%" => ver = line.to_string(),
                "%DESC%" => if desc.is_empty() { desc = line.to_string(); },
                _ => {}
            }
        }
        if !pkg.is_empty() {
            out.push(CatalogEntry {
                name: pkg,
                version: ver,
                description: truncate_desc(&desc),
                installed: false,
                repo: repo.to_string(),
            });
        }
    }
    out
}

fn cstr(b: &[u8]) -> String {
    let end = b.iter().position(|&c| c == 0).unwrap_or(b.len());
    String::from_utf8_lossy(&b[..end]).to_string()
}

fn pacman_sync_dir(root: &str) -> String {
    format!("{}/var/lib/pacman/sync", root)
}

pub fn parse_pacman_sync_dir(dir: &Path) -> Vec<CatalogEntry> {
    let mut out = Vec::new();
    let Ok(rd) = std::fs::read_dir(dir) else { return out };
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if !name.ends_with(".db") && !name.ends_with(".db.tar.gz") && !name.ends_with(".db.tar.zst") {
            continue;
        }
        let repo = name.split('.').next().unwrap_or(&name).to_string();
        let Ok(raw) = std::fs::read(e.path()) else { continue };
        let Ok(bytes) = decompress(&name, &raw) else { continue };
        out.extend(parse_pacman_db(&bytes, &repo));
    }
    out
}

fn pacman_installed_names(root: &str) -> std::collections::HashSet<String> {
    let mut out = std::collections::HashSet::new();
    let dir = format!("{}/var/lib/pacman/local", root);
    if let Ok(rd) = std::fs::read_dir(&dir) {
        for e in rd.flatten() {
            let desc = e.path().join("desc");
            if let Ok(text) = std::fs::read_to_string(&desc) {
                let mut cur = "";
                for line in text.lines() {
                    let line = line.trim();
                    if line.starts_with('%') && line.ends_with('%') && line.len() > 2 {
                        cur = line;
                        continue;
                    }
                    if cur == "%NAME%" && !line.is_empty() {
                        out.insert(line.to_string());
                        break;
                    }
                }
            }
        }
    }
    out
}

// ============ catalog build ============

fn truncate_desc(s: &str) -> String {
    let s = s.trim();
    if s.chars().count() <= 160 {
        s.to_string()
    } else {
        let mut t: String = s.chars().take(157).collect();
        t.push_str("…");
        t
    }
}

/// Walk a directory (depth-limited) collecting candidate metadata files and
/// the newest mtime among them (used for the "index stale" hint).
fn newest_mtime_in(dir: &Path, max_depth: usize) -> (i64, usize) {
    fn walk(d: &Path, depth: usize, m: usize, newest: &mut i64, count: &mut usize) {
        if depth > m { return; }
        let Ok(rd) = std::fs::read_dir(d) else { return };
        for e in rd.flatten() {
            let p = e.path();
            if let Ok(md) = std::fs::metadata(&p) {
                if md.is_dir() {
                    walk(&p, depth + 1, m, newest, count);
                } else {
                    *count += 1;
                    if let Ok(t) = md.modified() {
                        if let Ok(d) = t.duration_since(UNIX_EPOCH) {
                            let s = d.as_secs() as i64;
                            if s > *newest { *newest = s; }
                        }
                    }
                }
            }
        }
    }
    let mut newest = 0i64;
    let mut count = 0usize;
    walk(dir, 0, max_depth, &mut newest, &mut count);
    (newest, count)
}

/// Build the catalog from the host's local metadata (blocking IO; call from
/// spawn_blocking). Never touches the network.
pub fn build_catalog() -> Catalog {
    let root = crate::api::software::host_root();
    let pm = detect_pm();
    let mut entries: Vec<CatalogEntry> = Vec::new();
    let (source_mtime, source_files) = match pm {
        Pm::Apt => {
            let dir = apt_lists_dir(&root);
            entries = parse_apt_lists_dir(Path::new(&dir));
            let (m, c) = newest_mtime_in(Path::new(&dir), 0);
            (m, c)
        }
        Pm::Dnf => {
            let d1 = dnf_cache_dir(&root);
            let d2 = libdnf5_cache_dir(&root);
            entries = parse_dnf_caches(&[Path::new(&d1), Path::new(&d2)].into_iter().filter(|p| p.is_dir()).collect::<Vec<_>>());
            let (m1, c1) = newest_mtime_in(Path::new(&d1), 4);
            let (m2, c2) = newest_mtime_in(Path::new(&d2), 4);
            (m1.max(m2), c1 + c2)
        }
        Pm::Pacman => {
            let dir = pacman_sync_dir(&root);
            entries = parse_pacman_sync_dir(Path::new(&dir));
            let (m, c) = newest_mtime_in(Path::new(&dir), 0);
            (m, c)
        }
        Pm::Unsupported => (0, 0),
    };
    // installed state per family
    let installed: std::collections::HashSet<String> = match pm {
        Pm::Apt => apt_installed_names(&root),
        Pm::Dnf => dnf_installed_names(&root),
        Pm::Pacman => pacman_installed_names(&root),
        Pm::Unsupported => Default::default(),
    };
    // dedupe by name: prefer installed entry, then first repo seen
    use std::collections::HashMap;
    let mut map: HashMap<String, CatalogEntry> = HashMap::new();
    for mut e in entries {
        e.installed = installed.contains(&e.name);
        match map.get(&e.name) {
            Some(existing) if existing.installed && !e.installed => continue,
            Some(_) => { map.insert(e.name.clone(), e); }
            None => { map.insert(e.name.clone(), e); }
        }
    }
    let mut list: Vec<CatalogEntry> = map.values().cloned().collect();
    list.sort_by(|a, b| a.name.cmp(&b.name));
    // Track which parsed rows came from the package's own metadata. A custom
    // mount point that points at a different (persistent) cache is trusted
    // only when the newest source file is recent — otherwise the mount is
    // likely stale and the live package list wins.
    let source_fresh = source_mtime > 0 && now_secs() - source_mtime < 7 * 86400;
    if !installed.is_empty() && (source_files == 0 || source_fresh) {
        for name in &installed {
            if !map.contains_key(name) {
                list.push(CatalogEntry {
                    name: name.clone(),
                    version: String::new(),
                    description: String::new(),
                    installed: true,
                    repo: "installed".into(),
                });
            }
        }
        list.sort_by(|a, b| a.name.cmp(&b.name));
    }
    Catalog { entries: list, built_at: now_secs(), source_mtime, source_files }
}

/// Return the cached catalog, building it lazily on first use.
pub fn get_catalog() -> Arc<Catalog> {
    if let Some(c) = CATALOG.read().ok().and_then(|g| g.clone()) {
        return c;
    }
    let fresh = Arc::new(build_catalog());
    if let Ok(mut g) = CATALOG.write() {
        *g = Some(fresh.clone());
    }
    fresh
}

/// Rebuild the catalog now and store it.
pub fn rebuild_catalog() -> Arc<Catalog> {
    let fresh = Arc::new(build_catalog());
    if let Ok(mut g) = CATALOG.write() {
        *g = Some(fresh.clone());
    }
    fresh
}

// ============ search ============

#[derive(Serialize, Clone, Debug)]
pub struct CatalogHit {
    pub pkg: String,
    pub desc: String,
    pub version: String,
    pub installed: bool,
    pub repo: String,
    pub is_app: bool,
    pub size_kb: u64,
    /// always true for index rows (lets the UI split "可安装" vs installed)
    pub from_index: bool,
}

/// Pure in-memory search over the catalog: prefix > name substring > desc
/// substring, capped. Installed entries sort before non-installed within a tier.
pub fn search_catalog(cat: &Catalog, q: &str, limit: usize) -> Vec<CatalogHit> {
    let q = q.trim().to_lowercase();
    if q.is_empty() {
        return Vec::new();
    }
    let mut prefix: Vec<CatalogHit> = Vec::new();
    let mut name_sub: Vec<CatalogHit> = Vec::new();
    let mut desc_sub: Vec<CatalogHit> = Vec::new();
    for e in &cat.entries {
        let name_lc = e.name.to_lowercase();
        let hit = || CatalogHit {
            pkg: e.name.clone(),
            desc: e.description.clone(),
            version: e.version.clone(),
            installed: e.installed,
            repo: e.repo.clone(),
            is_app: false,
            size_kb: 0,
            from_index: true,
        };
        if name_lc.starts_with(&q) {
            prefix.push(hit());
        } else if name_lc.contains(&q) {
            name_sub.push(hit());
        } else if e.description.to_lowercase().contains(&q) {
            desc_sub.push(hit());
        }
    }
    let sort_tier = |v: &mut Vec<CatalogHit>| {
        v.sort_by(|a, b| b.installed.cmp(&a.installed).then_with(|| a.pkg.len().cmp(&b.pkg.len())).then_with(|| a.pkg.cmp(&b.pkg)));
    };
    sort_tier(&mut prefix);
    sort_tier(&mut name_sub);
    sort_tier(&mut desc_sub);
    let mut out = Vec::with_capacity(limit);
    for mut tier in [prefix, name_sub, desc_sub] {
        if out.len() >= limit { break; }
        let remain = limit - out.len();
        tier.truncate(remain);
        out.extend(tier);
    }
    out
}

// ============ catalog status endpoint ============

#[derive(Serialize, Clone, Debug)]
pub struct CatalogStatus {
    pub pm: String,
    pub supported: bool,
    pub reason: String,
    pub hint: String,
    pub pretty_name: String,
    pub os_id: String,
    pub os_like: Vec<String>,
    pub total: usize,
    pub installed_total: usize,
    pub built_at: i64,
    pub source_mtime: i64,
    pub index_empty: bool,
    pub stale: bool,
    pub stale_days: i64,
    pub active_job: Option<String>,
}

fn catalog_status_sync(cat: &Catalog) -> CatalogStatus {
    let (_, info) = detect();
    let now = now_secs();
    let stale_days = if cat.source_mtime > 0 { (now - cat.source_mtime) / 86400 } else { 0 };
    CatalogStatus {
        pm: info.pm.name().to_string(),
        supported: info.supported,
        reason: info.reason.clone(),
        hint: info.hint.clone(),
        pretty_name: info.pretty_name.clone(),
        os_id: info.os_id.clone(),
        os_like: info.os_like.clone(),
        total: cat.entries.len(),
        installed_total: cat.entries.iter().filter(|e| e.installed).count(),
        built_at: cat.built_at,
        source_mtime: cat.source_mtime,
        index_empty: cat.entries.is_empty(),
        stale: cat.source_mtime > 0 && stale_days >= CATALOG_STALE_DAYS,
        stale_days,
        active_job: current_job_id(),
    }
}

pub async fn catalog_status() -> serde_json::Value {
    let cat = tokio::task::spawn_blocking(get_catalog).await.unwrap_or_else(|_| Arc::new(Catalog::default()));
    let st = catalog_status_sync(&cat);
    serde_json::to_value(st).unwrap_or_default()
}

// ============ package-manager jobs ============

#[derive(Serialize, Clone, Debug)]
pub struct JobView {
    pub id: String,
    pub kind: String,
    pub pkg: String,
    pub state: String,
    pub exit_code: Option<i32>,
    pub message: String,
    pub log: String,
    pub done: bool,
    pub ok: bool,
    pub created_at: i64,
    pub finished_at: i64,
    pub installed: bool,
}

struct Job {
    id: String,
    kind: String,
    pkg: String,
    state: String, // running | done | failed
    exit_code: Option<i32>,
    message: String,
    log: String,
    done: bool,
    ok: bool,
    created_at: i64,
    finished_at: i64,
    installed: bool,
    /// internal completion flag for the poller thread
    finished: bool,
}

struct JobStore {
    jobs: Vec<Job>,
    current: Option<String>,
}

static JOBS: Mutex<Option<JobStore>> = Mutex::new(None);

fn with_store<T>(f: impl FnOnce(&mut JobStore) -> T) -> T {
    let mut g = JOBS.lock().unwrap_or_else(|e| e.into_inner());
    let store = g.get_or_insert(JobStore { jobs: Vec::new(), current: None });
    // prune old finished jobs (keep last 50, max age 30 min)
    let now = now_secs();
    store.jobs.retain(|j| !j.finished || now - j.finished_at < 1800);
    if store.jobs.len() > 90 {
        let excess = store.jobs.len() - 60;
        store.jobs.drain(0..excess);
    }
    f(store)
}

fn current_job_id() -> Option<String> {
    with_store(|s| s.current.clone())
}

fn push_log(job_id: &str, line: &str, replace_last: bool) {
    with_store(|s| {
        if let Some(j) = s.jobs.iter_mut().find(|j| j.id == job_id) {
            if replace_last {
                if let Some(pos) = j.log.rfind('\n') {
                    j.log.truncate(pos + 1);
                } else {
                    j.log.clear();
                }
            }
            j.log.push_str(line);
            if !line.ends_with('\n') {
                j.log.push('\n');
            }
            // cap log at 16 KB (keep tail)
            if j.log.len() > 16384 {
                let mut cut = j.log.len() - 16384;
                while !j.log.is_char_boundary(cut) { cut += 1; }
                let tail = j.log[cut..].to_string();
                j.log = format!("…（前部输出已省略）\n{}", tail);
            }
        }
    });
}

fn finish_job(job_id: &str, exit_code: Option<i32>, ok: bool, message: String) {
    with_store(|s| {
        if let Some(j) = s.jobs.iter_mut().find(|j| j.id == job_id) {
            j.state = if ok { "done".into() } else { "failed".into() };
            j.exit_code = exit_code;
            j.ok = ok;
            j.done = true;
            j.finished = true;
            j.message = message;
            j.finished_at = now_secs();
            if s.current.as_deref() == Some(job_id) {
                s.current = None;
            }
        }
    });
}

fn job_view(j: &Job) -> JobView {
    JobView {
        id: j.id.clone(),
        kind: j.kind.clone(),
        pkg: j.pkg.clone(),
        state: j.state.clone(),
        exit_code: j.exit_code,
        message: j.message.clone(),
        log: j.log.clone(),
        done: j.done,
        ok: j.ok,
        created_at: j.created_at,
        finished_at: j.finished_at,
        installed: j.installed,
    }
}

pub fn get_job(id: &str) -> Option<JobView> {
    with_store(|s| s.jobs.iter().find(|j| j.id == id).map(job_view))
}

/// Validate a package name for package-manager operations.
pub fn valid_pkg_name(pkg: &str) -> bool {
    if pkg.is_empty() || pkg.len() > 128 || pkg.starts_with('-') || pkg.starts_with('.') {
        return false;
    }
    pkg.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | '+' | ':'))
}

/// Static argv for a pm operation; name is assumed validated.
pub fn cmd_for(pm: Pm, kind: &str, pkg: &str) -> Result<Vec<String>, String> {
    let v: Vec<&str> = match (pm, kind) {
        (Pm::Apt, "install") => vec!["apt-get", "install", "-y", pkg],
        (Pm::Apt, "remove") => vec!["apt-get", "remove", "-y", pkg],
        (Pm::Dnf, "install") => vec!["dnf", "install", "-y", pkg],
        (Pm::Dnf, "remove") => vec!["dnf", "remove", "-y", pkg],
        (Pm::Pacman, "install") => vec!["pacman", "-S", "--noconfirm", pkg],
        (Pm::Pacman, "remove") => vec!["pacman", "-R", "--noconfirm", pkg],
        (Pm::Apt, "refresh") => vec!["apt-get", "update"],
        (Pm::Dnf, "refresh") => vec!["dnf", "makecache"],
        (Pm::Pacman, "refresh") => vec!["pacman", "-Sy"],
        _ => return Err("不支持的包管理器或操作".into()),
    };
    Ok(v.into_iter().map(|s| s.to_string()).collect())
}

fn env_for(pm: Pm) -> Vec<(&'static str, &'static str)> {
    match pm {
        Pm::Apt => vec![
            ("DEBIAN_FRONTEND", "noninteractive"),
            ("DEBIAN_PRIORITY", "critical"),
            ("LC_ALL", "C"),
            ("LANG", "C"),
        ],
        _ => vec![("LC_ALL", "C"), ("LANG", "C")],
    }
}

fn strip_ansi(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            if chars.peek() == Some(&'[') {
                chars.next();
                while let Some(&n) = chars.peek() {
                    chars.next();
                    if ('@'..='~').contains(&n) { break; }
                }
            }
            continue;
        }
        if c == '\r' { continue; }
        out.push(c);
    }
    out
}

/// Start an install/remove/refresh job. Returns the initial JobView or an
/// error tuple (HTTP-like code, message).
pub fn start_job(kind: &str, pkg: &str) -> Result<JobView, (i32, String)> {
    if !matches!(kind, "install" | "remove" | "refresh") {
        return Err((400, "不支持的操作".into()));
    }
    let (pm, info) = detect();
    if !info.supported {
        let msg = if info.hint.is_empty() { info.reason.clone() } else { format!("{}；{}", info.reason, info.hint) };
        return Err((403, msg));
    }
    if kind != "refresh" && !valid_pkg_name(pkg) {
        return Err((400, "非法包名".into()));
    }
    if kind == "install" {
        let cat = get_catalog();
        if !cat.entries.iter().any(|e| e.name == pkg) {
            return Err((403, format!("包 {} 不在本地索引中，禁止安装", pkg)));
        }
    } else if kind == "remove" {
        let cat = get_catalog();
        let installed = cat.entries.iter().any(|e| e.name == pkg && e.installed);
        if !installed {
            // fall back to a live installed check when the index is stale
            let root = crate::api::software::host_root();
            let set = match pm {
                Pm::Apt => apt_installed_names(&root),
                Pm::Pacman => pacman_installed_names(&root),
                Pm::Dnf => dnf_installed_names(&root),
                Pm::Unsupported => Default::default(),
            };
            if !set.contains(pkg) {
                return Err((403, format!("包 {} 未安装，无法卸载", pkg)));
            }
        }
    }
    let args = cmd_for(pm, kind, pkg).map_err(|e| (400, e))?;
    // single concurrent job (package managers lock their databases anyway)
    let job_id = format!("pk-{}-{}", now_secs(), crate::api::router::next_id());
    {
        let mut g = JOBS.lock().unwrap_or_else(|e| e.into_inner());
        let store = g.get_or_insert(JobStore { jobs: Vec::new(), current: None });
        if let Some(cur) = &store.current {
            if store.jobs.iter().any(|j| &j.id == cur && !j.finished) {
                return Err((409, format!("已有包管理任务在运行：{}", cur)));
            }
        }
        store.current = Some(job_id.clone());
        store.jobs.push(Job {
            id: job_id.clone(),
            kind: kind.to_string(),
            pkg: pkg.to_string(),
            state: "running".into(),
            exit_code: None,
            message: "正在执行…".into(),
            log: String::new(),
            done: false,
            ok: false,
            created_at: now_secs(),
            finished_at: 0,
            installed: false,
            finished: false,
        });
    }
    let id2 = job_id.clone();
    let kind2 = kind.to_string();
    let pkg2 = pkg.to_string();
    std::thread::spawn(move || {
        run_job_process(&id2, pm, &kind2, &pkg2, &args);
    });
    let view = get_job(&job_id).ok_or((500, "任务创建失败".to_string()))?;
    Ok(view)
}

pub fn start_pkg_job(kind: &str, pkg: &str) -> Result<JobView, (i32, String)> {
    start_job(kind, pkg)
}

fn run_job_process(job_id: &str, pm: Pm, kind: &str, pkg: &str, args: &[String]) {
    use std::io::{BufRead, BufReader};
    use std::process::Command;
    let root = crate::api::software::host_root();
    let env = env_for(pm);
    let mut cmd = if root.is_empty() {
        let mut c = Command::new("env");
        for (k, v) in &env { c.arg(format!("{}={}", k, v)); }
        c
    } else {
        let mut c = Command::new("chroot");
        c.arg(&root).arg("/usr/bin/env");
        for (k, v) in &env { c.arg(format!("{}={}", k, v)); }
        c
    };
    cmd.args(args);
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            finish_job(job_id, None, false, format!("无法启动 {}：{}", args.first().map(|s| s.as_str()).unwrap_or("命令"), e));
            return;
        }
    };
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let id_a = job_id.to_string();
    let ta = std::thread::spawn(move || {
        if let Some(out) = stdout {
            for line in BufReader::new(out).lines().map_while(Result::ok) {
                let clean = strip_ansi(&line);
                if !clean.trim().is_empty() {
                    push_log(&id_a, &clean, false);
                }
            }
        }
    });
    let id_b = job_id.to_string();
    let tb = std::thread::spawn(move || {
        if let Some(err) = stderr {
            for line in BufReader::new(err).lines().map_while(Result::ok) {
                let clean = strip_ansi(&line);
                if !clean.trim().is_empty() {
                    push_log(&id_b, &clean, false);
                }
            }
        }
    });
    let status = child.wait();
    let _ = ta.join();
    let _ = tb.join();
    match status {
        Ok(st) => {
            let code = st.code();
            let ok = st.success();
            let name = match pm {
                Pm::Apt => if kind == "refresh" { "apt-get update" } else { "apt-get" },
                Pm::Dnf => if kind == "refresh" { "dnf makecache" } else { "dnf" },
                Pm::Pacman => if kind == "refresh" { "pacman -Sy" } else { "pacman" },
                Pm::Unsupported => "包管理器",
            };
            if ok {
                // rebuild the catalog + installed state for the next search
                let cat = rebuild_catalog();
                let installed = cat.entries.iter().any(|e| e.name == pkg && e.installed);
                let msg = match kind {
                    "install" => format!("{} 安装完成", pkg),
                    "remove" => format!("{} 已卸载", pkg),
                    _ => format!("{} 完成，索引已重建（{} 个包）", name, cat.entries.len()),
                };
                with_store(|s| {
                    if let Some(j) = s.jobs.iter_mut().find(|j| j.id == job_id) {
                        j.installed = installed;
                    }
                });
                finish_job(job_id, code.or(Some(0)), true, msg);
            } else {
                let msg = match kind {
                    "install" => format!("{} 安装失败（退出码 {}）", pkg, code.map(|c| c.to_string()).unwrap_or_else(|| "?".into())),
                    "remove" => format!("{} 卸载失败（退出码 {}）", pkg, code.map(|c| c.to_string()).unwrap_or_else(|| "?".into())),
                    _ => format!("{} 失败（退出码 {}）", name, code.map(|c| c.to_string()).unwrap_or_else(|| "?".into())),
                };
                finish_job(job_id, code, false, msg);
            }
        }
        Err(e) => finish_job(job_id, None, false, format!("等待进程失败：{}", e)),
    }
}

// ============ unit tests ============

#[cfg(test)]
mod tests {
    use super::*;

    fn os(content: &str) -> OsRelease {
        parse_os_release(content)
    }

    #[test]
    fn detects_families_and_steamos() {
        let all = |_: &str| true;
        let d = detect_from_os_release(&os("ID=ubuntu\nID_LIKE=debian\nPRETTY_NAME=\"Ubuntu 24.04\"\n"), &all);
        assert_eq!(d.pm, Pm::Apt);
        assert!(d.supported);
        let d = detect_from_os_release(&os("ID=\"rocky\"\nID_LIKE=\"rhel centos fedora\"\n"), &all);
        assert_eq!(d.pm, Pm::Dnf);
        let d = detect_from_os_release(&os("ID=manjaro\nID_LIKE=arch\n"), &all);
        assert_eq!(d.pm, Pm::Pacman);
        let d = detect_from_os_release(&os("ID=steamos\nID_LIKE=arch\n"), &all);
        assert!(!d.supported);
        assert!(d.hint.contains("Flatpak"));
        let d = detect_from_os_release(&os("ID=alpine\n"), &all);
        assert!(!d.supported);
        assert_eq!(d.pm, Pm::Unsupported);
        let d = detect_from_os_release(&os("ID=opensuse-leap\nID_LIKE=\"suse opensuse\"\n"), &all);
        assert!(!d.supported);
        let d = detect_from_os_release(&os("ID=debian\n"), &|_| false);
        assert!(!d.supported);
    }

    #[test]
    fn apt_stanza_and_repo_parsing() {
        let txt = "Package: nginx\nVersion: 1.22.1-9\nDescription: small web server\n Homepage: x\n\nPackage: vim\nVersion: 9.0\nDescription: editor\n\n";
        let st = parse_stanzas(txt);
        assert_eq!(st.len(), 2);
        assert_eq!(st[0].get("Package"), Some("nginx"));
        assert_eq!(st[0].get("Description"), Some("small web server"));
        assert_eq!(apt_repo_from_filename("archive.ubuntu.com_ubuntu_dists_noble_main_binary-amd64_Packages"), "archive.ubuntu.com/ubuntu noble main");
        assert_eq!(apt_repo_from_filename("deb.debian.org_debian_dists_bookworm_main_binary-amd64_Packages.gz"), "deb.debian.org/debian bookworm main");
    }

    #[test]
    fn primary_xml_parsing() {
        let xml = r#"<metadata packages="2"><package type="rpm"><name>htop</name><arch>x86_64</arch><version epoch="0" ver="3.3.0" rel="1.fc40"/><description>Interactive process viewer</description><repo>updates</repo></package><package type="rpm"><name>vim-enhanced</name><arch>x86_64</arch><version epoch="2" ver="9.1" rel="2"/><description>Editor\nmore</description></package></metadata>"#;
        let e = parse_primary_xml(xml, "fedora");
        assert_eq!(e.len(), 2);
        assert_eq!(e[0].name, "htop");
        assert_eq!(e[0].version, "3.3.0-1.fc40");
        assert_eq!(e[0].repo, "updates");
        assert_eq!(e[1].name, "vim-enhanced");
        assert_eq!(e[1].version, "2:9.1-2");
        assert_eq!(e[0].version, "3.3.0-1.fc40");
        assert_eq!(e[1].repo, "fedora");
    }

    /// Build a tiny ustar tar holding `<pkg>/desc` entries to exercise the
    /// pacman parser.
    fn tar_entry(name: &str, data: &[u8]) -> Vec<u8> {
        let mut h = vec![0u8; 512];
        h[..name.len()].copy_from_slice(name.as_bytes());
        h[100..107].copy_from_slice(b"0000644");
        h[108..115].copy_from_slice(b"0000000");
        h[116..123].copy_from_slice(b"0000000");
        h[124..135].copy_from_slice(format!("{:011o}", data.len()).as_bytes());
        h[136..147].copy_from_slice(b"00000000000");
        h[156] = b'0';
        h[257..263].copy_from_slice(b"ustar\0");
        h[263..265].copy_from_slice(b"00");
        let sum: u32 = h.iter().map(|&b| b as u32).sum();
        h[148..156].copy_from_slice(format!("{:06o}\0 ", sum).as_bytes());
        let mut out = h;
        out.extend_from_slice(data);
        let pad = (512 - data.len() % 512) % 512;
        out.extend(std::iter::repeat(0u8).take(pad));
        out
    }

    #[test]
    fn pacman_db_parsing() {
        let desc = "%NAME%\nripgrep\n%VERSION%\n14.1.0-1\n%DESC%\nA search tool that combines grep\n";
        let mut db = Vec::new();
        db.extend(tar_entry("ripgrep-14.1.0-1/desc", desc.as_bytes()));
        db.extend(tar_entry("ripgrep-14.1.0-1/depends", b"%DEPENDS%\ngcc-libs\n"));
        db.extend(vec![0u8; 1024]);
        let e = parse_pacman_db(&db, "extra");
        assert_eq!(e.len(), 1);
        assert_eq!(e[0].name, "ripgrep");
        assert_eq!(e[0].version, "14.1.0-1");
        assert_eq!(e[0].repo, "extra");
        assert_eq!(e[0].description, "A search tool that combines grep");
        assert!(!e[0].installed);
    }

    #[test]
    fn search_ranking_and_limits() {
        let cat = Catalog {
            entries: vec![
                CatalogEntry { name: "nginx".into(), version: "1".into(), description: "web".into(), installed: true, repo: "main".into() },
                CatalogEntry { name: "nginx-common".into(), version: "1".into(), description: "common".into(), installed: false, repo: "main".into() },
                CatalogEntry { name: "foo".into(), version: "1".into(), description: "nginx helper".into(), installed: false, repo: "x".into() },
            ],
            built_at: 0,
            source_mtime: 0,
            source_files: 0,
        };
        let r = search_catalog(&cat, "nginx", 10);
        assert_eq!(r.len(), 3);
        assert_eq!(r[0].pkg, "nginx");
        assert!(r[0].installed);
        assert!(r.iter().all(|h| h.from_index));
        assert_eq!(r[2].pkg, "foo");
        let r = search_catalog(&cat, "NGINX", 2);
        assert_eq!(r.len(), 2);
        assert!(search_catalog(&cat, "  ", 10).is_empty());
        assert!(search_catalog(&cat, "nginx", 0).is_empty());
    }

    #[test]
    fn pkg_name_validation() {
        for good in ["nginx", "libssl3", "g++", "python3.12", "foo_bar", "gcc-12", "pkg:amd64"] {
            assert!(valid_pkg_name(good), "{good}");
        }
        for bad in ["", "-y", "a b", "x;rm -rf /", "a/b", "a&b", "$(id)", "very'long`"] {
            assert!(!valid_pkg_name(bad), "{bad}");
        }
    }

    #[test]
    fn commands_are_fixed_argv() {
        assert_eq!(cmd_for(Pm::Apt, "install", "htop").unwrap(), vec!["apt-get", "install", "-y", "htop"]);
        assert_eq!(cmd_for(Pm::Apt, "remove", "htop").unwrap(), vec!["apt-get", "remove", "-y", "htop"]);
        assert_eq!(cmd_for(Pm::Dnf, "install", "htop").unwrap(), vec!["dnf", "install", "-y", "htop"]);
        assert_eq!(cmd_for(Pm::Pacman, "install", "htop").unwrap(), vec!["pacman", "-S", "--noconfirm", "htop"]);
        assert_eq!(cmd_for(Pm::Pacman, "remove", "htop").unwrap(), vec!["pacman", "-R", "--noconfirm", "htop"]);
        assert_eq!(cmd_for(Pm::Apt, "refresh", "").unwrap(), vec!["apt-get", "update"]);
        assert_eq!(cmd_for(Pm::Dnf, "refresh", "").unwrap(), vec!["dnf", "makecache"]);
        assert_eq!(cmd_for(Pm::Pacman, "refresh", "").unwrap(), vec!["pacman", "-Sy"]);
        assert!(cmd_for(Pm::Unsupported, "install", "htop").is_err());
    }

    #[test]
    fn gz_roundtrip_parses_apt() {
        // verify the flate2 dependency path works without host tools
        use std::io::Write;
        let mut enc = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        enc.write_all(b"Package: busybox\nVersion: 1.36\nDescription: tiny shell\n").unwrap();
        let gz = enc.finish().unwrap();
        let out = read_gz(&gz).unwrap();
        assert!(String::from_utf8_lossy(&out).contains("Package: busybox"));
    }

    #[test]
    fn apt_lists_dir_end_to_end() {
        let dir = std::env::temp_dir().join(format!("rustas-pkgindex-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let content = "Package: jq\nVersion: 1.6\nDescription: lightweight JSON processor\n\n";
        let mut enc = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        std::io::Write::write_all(&mut enc, content.as_bytes()).unwrap();
        std::fs::write(dir.join("deb.debian.org_debian_dists_bookworm_main_binary-amd64_Packages.gz"), enc.finish().unwrap()).unwrap();
        std::fs::write(dir.join("deb.debian.org_debian_dists_bookworm_main_binary-amd64_Translation-en.xz"), b"junk").unwrap();
        let entries = parse_apt_lists_dir(&dir);
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].name, "jq");
        assert_eq!(entries[0].repo, "deb.debian.org/debian bookworm main");
        assert!(!entries[0].installed);
    }
}

// ============ HTTP handlers ============

fn auth_ok(headers: &axum::http::HeaderMap) -> bool {
    crate::api::auth::guard(headers).is_ok()
}

/// GET /v1/software/catalog?refresh=1 — package-manager state, index counts,
/// staleness hint. `refresh=1` forces a local rebuild (no network).
pub async fn catalog_get(
    headers: axum::http::HeaderMap,
    axum::extract::Query(q): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> axum::Json<crate::state::Result<serde_json::Value>> {
    use axum::Json;
    if !auth_ok(&headers) {
        return Json(crate::state::Result::err(401, "未登录"));
    }
    let force = q.get("refresh").map(|v| v == "1" || v == "true").unwrap_or(false);
    let val = tokio::task::spawn_blocking(move || {
        if force {
            rebuild_catalog();
        }
        let cat = get_catalog();
        catalog_status_sync(&cat)
    })
    .await
    .unwrap_or_else(|_| catalog_status_sync(&Catalog::default()));
    Json(crate::state::Result::ok(serde_json::to_value(val).unwrap_or_default()))
}

/// POST /v1/software/catalog/refresh — start "refresh package sources then
/// rebuild the local index" as a job (returns { job_id }).
pub async fn catalog_refresh(
    headers: axum::http::HeaderMap,
) -> axum::Json<crate::state::Result<serde_json::Value>> {
    use axum::Json;
    if !auth_ok(&headers) {
        return Json(crate::state::Result::err(401, "未登录"));
    }
    match start_job("refresh", "") {
        Ok(job) => Json(crate::state::Result::ok(serde_json::json!({ "job_id": job.id }))),
        Err((code, e)) => Json(crate::state::Result::err(code, &e)),
    }
}

/// GET /v1/software/jobs/:id — poll a package-manager job's progress/output.
pub async fn job_get(
    headers: axum::http::HeaderMap,
    axum::extract::Path(id): axum::extract::Path<String>,
) -> axum::Json<crate::state::Result<serde_json::Value>> {
    use axum::Json;
    if !auth_ok(&headers) {
        return Json(crate::state::Result::err(401, "未登录"));
    }
    if id.len() > 80 || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Json(crate::state::Result::err(400, "非法任务 ID"));
    }
    match get_job(&id) {
        Some(v) => Json(crate::state::Result::ok(serde_json::to_value(v).unwrap_or_default())),
        None => Json(crate::state::Result::err(404, "任务不存在或已过期")),
    }
}
