//! systemd services (v0.12) — 软件页「系统服务」二级标签 .
//!
//! Everything runs through `nsenter -t 1 … systemctl` in the host namespace
//! (see `software::nsenter_systemctl`). Read paths parse `systemctl` machine
//! output; writes use fixed argv with a validated `.service` unit name.
//!
//! Safety rules:
//!  * unit names must match `[A-Za-z0-9_.@:-]+` and end with `.service`,
//!    never start with `-`, and contain no `/` or `..`;
//!  * deletion is only allowed for unit files under `/etc/systemd/system`
//!    (or bare-metal `/etc/systemd/system`), never `/usr/lib` / `/lib`;
//!  * backups are `.tar.gz` archives (unit file + drop-in overrides) stored in
//!    `/var/lib/rustas/backups/systemd`; only custom units can be restored;
//!  * `Environment` / `EnvironmentFiles` are never requested or returned by
//!    the detail endpoint (no env leakage by default).

use axum::Json;
use serde::Serialize;
use std::collections::BTreeMap;
use std::io::Write;
use std::path::{Path, PathBuf};

use crate::api::software::{host_root, host_systemd_probe, nsenter_journal, nsenter_systemctl, nsenter_systemctl_raw};

const BACKUP_DIR: &str = "/var/lib/rustas/backups/systemd";
const MAX_BACKUPS_PER_UNIT: usize = 20;
const BACKUP_FILE_CAP: u64 = 512 * 1024;
const BACKUP_TOTAL_CAP: u64 = 2 * 1024 * 1024;
const JOURNAL_LINES: usize = 50;

// ============ validation ============

/// A valid systemd service unit name: `.service` suffix, conservative charset.
pub fn valid_unit(unit: &str) -> bool {
    if unit.is_empty() || unit.len() > 128 || !unit.ends_with(".service") || unit.starts_with('-') {
        return false;
    }
    if unit.contains('/') || unit.contains("..") || unit.contains('\\') {
        return false;
    }
    unit.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | '@' | ':'))
}

/// Only `.service` units are managed here.
fn require_valid_unit(unit: &str) -> Result<(), (i32, String)> {
    if !valid_unit(unit) {
        return Err((400, "非法服务名（仅支持 .service 单元）".into()));
    }
    Ok(())
}

fn auth_ok(headers: &axum::http::HeaderMap) -> bool {
    crate::api::auth::guard(headers).is_ok()
}

// ============ systemctl helpers ============

/// Convert a systemctl failure into a clear (code, message) pair.
fn map_systemctl_error(unit: &str, raw: &str) -> (i32, String) {
    let low = raw.to_lowercase();
    if low.contains("permission denied") || low.contains("access denied") || low.contains("interactive authentication") {
        return (403, "权限不足：需要以 root 运行 Rustas（容器需 --privileged）".into());
    }
    if low.contains("not booted with systemd")
        || low.contains("failed to connect to bus")
        || low.contains("system has not been booted")
        || low.contains("no such file or directory") && low.contains("run/systemd")
    {
        return (503, "宿主 systemd 不可达：请确认容器以 --pid=host --privileged 运行且宿主机由 systemd 引导".into());
    }
    if low.contains("could not be found") || low.contains("not loaded") || low.contains("no such file") || low.contains("not found") {
        return (404, format!("服务不存在或未加载：{}", unit));
    }
    let tail = raw.lines().filter(|l| !l.trim().is_empty()).last().unwrap_or("未知错误");
    (500, format!("systemctl 失败：{}", tail.trim()))
}

/// Probe the host systemd by listing one unit; returns Err with a readable
/// message when systemd is unreachable.
fn probe_systemd() -> Result<(), String> {
    if let Err(e) = host_systemd_probe() {
        return Err(e);
    }
    match nsenter_systemctl_raw(&["list-units", "--type=service", "--all", "--no-legend", "--plain"]) {
        Ok((_, true)) => Ok(()),
        Ok((out, false)) => Err(map_systemctl_error("systemd", &out).1),
        Err(e) => Err(e),
    }
}

fn host_uptime_secs() -> f64 {
    let p = format!("{}/uptime", if Path::new("/host/proc").is_dir() { "/host/proc" } else { "/proc" });
    std::fs::read_to_string(p)
        .ok()
        .and_then(|c| c.split_whitespace().next().and_then(|s| s.parse::<f64>().ok()))
        .unwrap_or(0.0)
}

// ============ list ============

#[derive(Serialize, Clone, Debug, Default)]
pub struct ServiceRow {
    pub unit: String,
    pub description: String,
    pub load_state: String,
    pub active_state: String,
    pub sub_state: String,
    pub enabled: String,
    pub fragment_path: String,
    pub active_enter_at: String,
    pub uptime_secs: u64,
    pub memory_bytes: u64,
    pub main_pid: i64,
    pub custom: bool,
    pub deletable: bool,
    pub masked: bool,
}

#[derive(Serialize, Clone, Debug)]
pub struct ServiceList {
    pub available: bool,
    pub reason: String,
    pub services: Vec<ServiceRow>,
}

/// Host paths (as systemd reports them) that count as "custom" (user-level,
/// deletable). `/etc/systemd/system` lives on the host; in the container we
/// check `/host/etc/systemd/system` when /host exists.
fn host_path_of(path: &str, root: &str) -> Option<PathBuf> {
    if path.is_empty() || !path.starts_with('/') || path.contains("..") {
        return None;
    }
    let rel = path.trim_start_matches('/');
    let candidates = [
        format!("{}/{}", root, rel),
        path.to_string(),
    ];
    for c in candidates {
        if Path::new(&c).exists() {
            return Some(PathBuf::from(c));
        }
    }
    None
}

/// Determine whether a unit's file is a deletable custom unit. `FragmentPath`
/// from systemctl is the authoritative path; we also accept a real file that
/// exists under the host's /etc/systemd/system with the unit's name.
fn is_custom_unit(unit: &str, fragment_path: &str, root: &str) -> bool {
    let candidates = [
        format!("{}/etc/systemd/system/{}", root, unit),
        format!("/etc/systemd/system/{}", unit),
    ];
    for c in &candidates {
        if Path::new(c).is_file() {
            return true;
        }
    }
    // systemd reports e.g. /etc/systemd/system/foo.service (bare) or
    // /usr/lib/systemd/system/foo.service (distro). Trust only /etc.
    let fp = fragment_path.trim();
    if fp == "/dev/null" {
        return false; // masked unit: the file is gone, only the /dev/null link remains
    }
    if fp.starts_with("/etc/systemd/system/") {
        // When /host is mounted, require the host file to exist so container
        // /etc (Rustas' own image) cannot spoof a system unit.
        if !root.is_empty() {
            let host_p = format!("{}{}", root, fp);
            return Path::new(&host_p).is_file();
        }
        return Path::new(fp).is_file();
    }
    false
}

fn parse_list_units_plain(text: &str) -> Vec<(String, String, String, String)> {
    // UNIT LOAD ACTIVE SUB DESCRIPTION... (description may contain spaces)
    let mut out = Vec::new();
    for line in text.lines() {
        let line = line.trim_start();
        if line.is_empty() {
            continue;
        }
        // systemd prefixes failed units with a bullet ("● foo.service"); drop it
        let line = line.strip_prefix('●').unwrap_or(line).trim_start();
        let mut cols = line.split_whitespace();
        let Some(unit) = cols.next() else { continue };
        let load = cols.next().unwrap_or("");
        let active = cols.next().unwrap_or("");
        let sub = cols.next().unwrap_or("");
        if !unit.ends_with(".service") {
            continue;
        }
        let desc = cols.collect::<Vec<_>>().join(" ");
        out.push((unit.to_string(), load.to_string(), active.to_string(), sub.to_string()));
        let _ = desc;
    }
    out
}

fn parse_list_units_json(text: &str) -> Option<Vec<(String, String, String, String)>> {
    let v: serde_json::Value = serde_json::from_str(text).ok()?;
    let arr = v.as_array()?;
    let mut out = Vec::new();
    for it in arr {
        let unit = it.get("unit").and_then(|x| x.as_str()).unwrap_or("");
        if !unit.ends_with(".service") {
            continue;
        }
        out.push((
            unit.to_string(),
            it.get("load").and_then(|x| x.as_str()).unwrap_or("loaded").to_string(),
            it.get("active").and_then(|x| x.as_str()).unwrap_or("inactive").to_string(),
            it.get("sub").and_then(|x| x.as_str()).unwrap_or("dead").to_string(),
        ));
    }
    Some(out)
}

/// Parse `systemctl show <units…>` output: blank-line separated blocks of
/// `Key=Value`, preserving the `Id=` as the unit key.
fn parse_show(text: &str) -> BTreeMap<String, BTreeMap<String, String>> {
    let mut out = BTreeMap::new();
    for block in text.split("\n\n") {
        let mut map = BTreeMap::new();
        for line in block.lines() {
            if let Some((k, v)) = line.split_once('=') {
                map.insert(k.trim().to_string(), v.to_string());
            }
        }
        if let Some(id) = map.get("Id").cloned() {
            out.insert(id, map);
        }
    }
    out
}

fn parse_u64(v: Option<&String>) -> u64 {
    v.and_then(|s| s.trim().parse::<u64>().ok()).unwrap_or(0)
}

/// `MemoryCurrent` uses u64::MAX (18446744073709551615) for "unset".
fn mem_value(map: &BTreeMap<String, String>) -> u64 {
    let v = parse_u64(map.get("MemoryCurrent"));
    if v >= u64::MAX - 4096 {
        0
    } else {
        v
    }
}

fn uptime_from_monotonic(map: &BTreeMap<String, String>, host_uptime: f64) -> u64 {
    let mono_us = parse_u64(map.get("ActiveEnterTimestampMonotonic"));
    if mono_us == 0 || host_uptime <= 0.0 {
        return 0;
    }
    let now_us = (host_uptime * 1_000_000.0) as u64;
    // If the monotonic clock of the host is not comparable (shouldn't happen
    // with --pid=host + nsenter -m), clamp at 0.
    if now_us > mono_us {
        (now_us - mono_us) / 1_000_000
    } else {
        let _ = mono_us; // monotonic is boot-relative; host uptime is too
        0
    }
}

/// Build the service list (blocking). Returns `available=false` + reason when
/// the host systemd cannot be reached — never a hard error for the list.
pub fn read_services() -> ServiceList {
    if let Err(e) = probe_systemd() {
        return ServiceList { available: false, reason: e, services: Vec::new() };
    }
    let root = host_root();
    // Prefer JSON (systemd ≥ 250); fall back to the plain table.
    let raw = match nsenter_systemctl_raw(&[
        "list-units", "--type=service", "--all", "--no-legend", "--plain", "--output=json",
    ]) {
        Ok((out, true)) => parse_list_units_json(&out)
            .unwrap_or_else(|| {
                nsenter_systemctl_raw(&["list-units", "--type=service", "--all", "--no-legend", "--plain"])
                    .ok()
                    .filter(|(_, ok)| *ok)
                    .map(|(o, _)| parse_list_units_plain(&o))
                    .unwrap_or_default()
            }),
        _ => nsenter_systemctl_raw(&["list-units", "--type=service", "--all", "--no-legend", "--plain"])
            .ok()
            .filter(|(_, ok)| *ok)
            .map(|(o, _)| parse_list_units_plain(&o))
            .unwrap_or_default(),
    };
    if raw.is_empty() {
        return ServiceList { available: true, reason: String::new(), services: Vec::new() };
    }
    let units: Vec<&str> = raw.iter().map(|(u, _, _, _)| u.as_str()).collect();
    // `systemctl show` with many units in one call; chunk to keep argv sane.
    let mut props: BTreeMap<String, BTreeMap<String, String>> = BTreeMap::new();
    for chunk in units.chunks(200) {
        let mut args: Vec<&str> = vec![
            "show",
            "--no-pager",
            "--property=Id,Description,LoadState,ActiveState,SubState,UnitFileState,FragmentPath",
            "--property=ActiveEnterTimestamp,ActiveEnterTimestampMonotonic,MemoryCurrent,MainPID,LoadState",
        ];
        args.extend(chunk.iter().copied());
        if let Ok((out, true)) = nsenter_systemctl_raw(&args) {
            for (k, v) in parse_show(&out) {
                props.insert(k, v);
            }
        }
    }
    let host_up = host_uptime_secs();
    let mut services: Vec<ServiceRow> = Vec::with_capacity(raw.len());
    for (unit, load, active, sub) in raw {
        let p = props.get(&unit).cloned().unwrap_or_default();
        let fragment = p.get("FragmentPath").cloned().unwrap_or_default();
        let custom = is_custom_unit(&unit, &fragment, &root);
        let enabled = p.get("UnitFileState").cloned().unwrap_or_default();
        // A masked unit has FragmentPath=/dev/null or LoadState=masked, and
        // UnitFileState=masked. is_custom_unit must not treat that as custom.
        let masked = enabled == "masked"
            || p.get("LoadState").map(|x| x == "masked").unwrap_or(false)
            || fragment == "/dev/null";
        let custom = if masked { false } else { custom };
        services.push(ServiceRow {
            unit: unit.clone(),
            description: p.get("Description").cloned().unwrap_or_default(),
            load_state: p.get("LoadState").cloned().unwrap_or(load),
            active_state: p.get("ActiveState").cloned().unwrap_or(active),
            sub_state: p.get("SubState").cloned().unwrap_or(sub),
            enabled,
            fragment_path: fragment,
            active_enter_at: p.get("ActiveEnterTimestamp").cloned().unwrap_or_default(),
            uptime_secs: uptime_from_monotonic(&p, host_up),
            memory_bytes: mem_value(&p),
            main_pid: parse_u64(p.get("MainPID")) as i64,
            custom,
            deletable: custom,
            masked,
        });
    }
    services.sort_by(|a, b| a.unit.cmp(&b.unit));
    ServiceList { available: true, reason: String::new(), services }
}

pub async fn services_list(
    headers: axum::http::HeaderMap,
) -> Json<crate::state::Result<serde_json::Value>> {
    if !auth_ok(&headers) {
        return Json(crate::state::Result::err(401, "未登录"));
    }
    let list = tokio::task::spawn_blocking(read_services).await.unwrap_or(ServiceList {
        available: false,
        reason: "读取线程异常".into(),
        services: Vec::new(),
    });
    Json(crate::state::Result::ok(serde_json::to_value(list).unwrap_or_default()))
}

// ============ detail ============

fn fmt_timeout_us(usec: u64) -> String {
    // systemd encodes "infinity" as the maximum u64 sentinel
    if usec >= u64::MAX - 4096 {
        return "∞".into();
    }
    if usec % 1_000_000 == 0 {
        format!("{}s", usec / 1_000_000)
    } else if usec >= 1_000_000 {
        format!("{:.1}s", usec as f64 / 1_000_000.0)
    } else {
        format!("{}ms", usec / 1_000)
    }
}

fn first_line(s: &str) -> String {
    s.lines().next().unwrap_or("").trim().to_string()
}

fn safe_exec_start(raw: &str) -> String {
    // ExecStart may be "{ path=/usr/bin/nginx ; argv[]=… }" (systemctl ≥ 240)
    let t = raw.trim();
    if t.starts_with('{') {
        if let Some(p) = t.split("path=").nth(1) {
            let p = p.split(|c: char| c == ' ' || c == ';' || c == '}').next().unwrap_or("").trim();
            if !p.is_empty() {
                return format!("{}（ExecStart 路径）", p);
            }
        }
    }
    t.to_string()
}

/// `systemctl show` for one unit with the exact property list the detail panel
/// needs — importantly WITHOUT Environment / EnvironmentFiles.
fn show_one(unit: &str) -> Result<BTreeMap<String, String>, (i32, String)> {
    let props = "--property=Id,Description,LoadState,ActiveState,SubState,UnitFileState,FragmentPath";
    let props2 = "--property=MainPID,TasksCurrent,MemoryCurrent,CPUUsageNSec,ActiveEnterTimestamp,Result";
    let props3 = "--property=ExecStart,Restart,TimeoutStartUSec,TimeoutStopUSec";
    let (out, ok) = nsenter_systemctl_raw(&["show", "--no-pager", props, props2, props3, unit])
        .map_err(|e| (503, e))?;
    if !ok {
        let (code, msg) = map_systemctl_error(unit, &out);
        return Err((code, msg));
    }
    let mut map = BTreeMap::new();
    for line in out.lines() {
        if let Some((k, v)) = line.split_once('=') {
            map.insert(k.trim().to_string(), v.to_string());
        }
    }
    if map.get("LoadState").map(|s| s == "not-found").unwrap_or(false) {
        return Err((404, format!("服务不存在或未加载：{}", unit)));
    }
    if map.get("ActiveState").map(|s| s.is_empty()).unwrap_or(false) && map.get("Id").is_none() {
        return Err((404, format!("服务不存在或未加载：{}", unit)));
    }
    Ok(map)
}

// ============ backups (tar.gz) ============

/// Minimal ustar writer for the backup archive (relative paths only).
fn tar_add(out: &mut Vec<u8>, name: &str, data: &[u8]) {
    let mut hdr = [0u8; 512];
    let nb = name.as_bytes();
    let n = nb.len().min(100);
    hdr[..n].copy_from_slice(&nb[..n]);
    hdr[100..107].copy_from_slice(b"0000644");
    hdr[108..115].copy_from_slice(b"0000000");
    hdr[116..123].copy_from_slice(b"0000000");
    let size = format!("{:011o}", data.len());
    hdr[124..135].copy_from_slice(size.as_bytes());
    hdr[136..147].copy_from_slice(b"00000000000");
    hdr[156] = b'0';
    hdr[257..263].copy_from_slice(b"ustar\0");
    hdr[263..265].copy_from_slice(b"00");
    let sum: u32 = hdr.iter().map(|&b| b as u32).sum();
    let s = format!("{:06o}\0 ", sum);
    hdr[148..156].copy_from_slice(s.as_bytes());
    out.extend_from_slice(&hdr);
    out.extend_from_slice(data);
    let pad = (512 - data.len() % 512) % 512;
    out.extend(std::iter::repeat(0u8).take(pad));
}

/// Read a tar archive back into `(name, data)` entries (regular files only).
fn tar_read(bytes: &[u8]) -> Vec<(String, Vec<u8>)> {
    let mut out = Vec::new();
    let mut pos = 0usize;
    let mut long_name: Option<String> = None;
    let cstr = |b: &[u8]| -> String {
        let end = b.iter().position(|&c| c == 0).unwrap_or(b.len());
        String::from_utf8_lossy(&b[..end]).to_string()
    };
    while pos + 512 <= bytes.len() {
        let hdr = &bytes[pos..pos + 512];
        if hdr.iter().all(|&b| b == 0) {
            break;
        }
        let mut name = cstr(&hdr[0..100]);
        let prefix = cstr(&hdr[345..500]);
        if !prefix.is_empty() {
            name = format!("{}/{}", prefix, name);
        }
        let size_txt = cstr(&hdr[124..136]);
        let size_txt = size_txt.trim().trim_start_matches('0');
        let size = if size_txt.is_empty() { 0 } else { usize::from_str_radix(size_txt, 8).unwrap_or(0) };
        let tf = hdr[156] as char;
        let data_start = pos + 512;
        let data_end = (data_start + size).min(bytes.len());
        let data = &bytes[data_start..data_end];
        pos += 512 + ((size + 511) / 512) * 512;
        if tf == 'L' {
            long_name = Some(String::from_utf8_lossy(data).trim_end_matches('\0').to_string());
            continue;
        }
        if let Some(ln) = long_name.take() {
            name = ln;
        }
        if tf == '0' || tf == '7' {
            out.push((name, data.to_vec()));
        }
    }
    out
}

fn b64_encode(data: &[u8]) -> String {
    let table = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((data.len() + 2) / 3 * 4);
    for ch in data.chunks(3) {
        let b = [ch[0], *ch.get(1).unwrap_or(&0), *ch.get(2).unwrap_or(&0)];
        let n = ((b[0] as u32) << 16) | ((b[1] as u32) << 8) | b[2] as u32;
        out.push(table[(n >> 18) as usize & 63] as char);
        out.push(table[(n >> 12) as usize & 63] as char);
        out.push(if ch.len() > 1 { table[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if ch.len() > 2 { table[n as usize & 63] as char } else { '=' });
    }
    out
}

fn b64_decode(s: &str) -> Option<Vec<u8>> {
    let clean: Vec<u8> = s.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
    if clean.len() % 4 != 0 {
        return None;
    }
    let val = |c: u8| -> Option<u8> {
        match c {
            b'A'..=b'Z' => Some(c - b'A'),
            b'a'..=b'z' => Some(c - b'a' + 26),
            b'0'..=b'9' => Some(c - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    };
    let mut out = Vec::with_capacity(clean.len() / 4 * 3);
    for ch in clean.chunks(4) {
        let a = val(ch[0])?;
        let b = val(ch[1])?;
        let c = if ch[2] == b'=' { 0 } else { val(ch[2])? };
        let d = if ch[3] == b'=' { 0 } else { val(ch[3])? };
        out.push((a << 2) | (b >> 4));
        if ch[2] != b'=' {
            out.push((b << 4) | (c >> 2));
        }
        if ch[3] != b'=' {
            out.push((c << 6) | d);
        }
    }
    Some(out)
}

fn gz_write(data: &[u8]) -> Result<Vec<u8>, String> {
    let mut enc = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    enc.write_all(data).map_err(|e| format!("gzip 写入失败: {}", e))?;
    enc.finish().map_err(|e| format!("gzip 写入失败: {}", e))
}

fn gz_read(data: &[u8]) -> Result<Vec<u8>, String> {
    use std::io::Read;
    let mut dec = flate2::read::GzDecoder::new(data);
    let mut out = Vec::new();
    dec.read_to_end(&mut out).map_err(|e| format!("gzip 解压失败: {}", e))?;
    Ok(out)
}

fn backup_root() -> PathBuf {
    PathBuf::from(BACKUP_DIR)
}

/// Collect host fs paths for the unit file + its /etc and /run drop-ins as
/// `(host_fs_path, archive_name)` pairs. Distro files under /usr/lib are
/// included for export/archives via the fragment path, but a backup is only
/// restorable when every unit entry lives under /etc/systemd/system.
fn collect_unit_files(unit: &str, fragment_path: &str, root: &str) -> (Vec<(String, String)>, bool) {
    let mut out: Vec<(String, String)> = Vec::new();
    let mut all_etc = true;
    fn add(out: &mut Vec<(String, String)>, all_etc: &mut bool, host_path: String, archive_name: String, is_etc: bool) {
        if out.iter().any(|(p, _)| *p == host_path) {
            return;
        }
        if !is_etc {
            *all_etc = false;
        }
        out.push((host_path, archive_name));
    }
    // 1) the unit file itself: canonical fragment first, then known dirs
    if !fragment_path.is_empty() {
        if let Some(p) = host_path_of(fragment_path, root) {
            add(&mut out, &mut all_etc, p.to_string_lossy().to_string(), format!("unit/{}", unit), fragment_path.starts_with("/etc/systemd/system/"));
        }
    }
    let etc_dirs = [format!("{}/etc/systemd/system", root), "/etc/systemd/system".to_string()];
    for base in &etc_dirs {
        let p = format!("{}/{}", base, unit);
        if Path::new(&p).is_file() {
            add(&mut out, &mut all_etc, p, format!("unit/{}", unit), true);
        }
    }
    // Distro copies are included only when the fragment was not at /etc
    if all_etc {
        for base in [format!("{}/usr/lib/systemd/system", root), format!("{}/lib/systemd/system", root)] {
            let p = format!("{}/{}", base, unit);
            if Path::new(&p).is_file() {
                add(&mut out, &mut all_etc, p, format!("unit/{}", unit), false);
            }
        }
    }
    // 2) drop-in directories under /etc and /run (never /usr/lib defaults)
    for base in [format!("{}/etc/systemd/system", root), "/etc/systemd/system".to_string(), format!("{}/run/systemd/system", root), "/run/systemd/system".to_string()] {
        let d = PathBuf::from(format!("{}/{}.d", base, unit));
        if d.is_dir() {
            let is_etc = base.contains("/etc/");
            walk_dropin(&d, &d, unit, is_etc, &mut out, &mut all_etc);
        }
    }
    // 3) systemctl's own DropInPaths (only /etc and /run entries)
    if let Ok((out_paths, true)) = nsenter_systemctl_raw(&["show", "--no-pager", "--property=DropInPaths", unit]) {
        for l in out_paths.lines() {
            let Some(v) = l.strip_prefix("DropInPaths=") else { continue };
            for p in v.split_whitespace() {
                if !(p.starts_with("/etc/systemd/system/") || p.starts_with("/run/systemd/system/")) {
                    continue;
                }
                if let Some(hp) = host_path_of(p, root) {
                    if hp.is_file() {
                        let Some(dir_idx) = p.find(".service.d/") else { continue };
                        let tail = &p[dir_idx + ".service.d/".len()..];
                        let arc = format!("dropin/{}.d/{}", unit, tail);
                        if !out.iter().any(|(x, _)| *x == hp.to_string_lossy()) {
                            out.push((hp.to_string_lossy().to_string(), arc));
                        }
                    }
                }
            }
        }
    }
    out.sort_by(|a, b| a.1.cmp(&b.1));
    let restorable_now = all_etc && !out.is_empty();
    (out, restorable_now)
}

fn walk_dropin(dir: &Path, base: &Path, unit: &str, is_etc: bool, out: &mut Vec<(String, String)>, all_etc: &mut bool) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let p = e.path();
        if p.is_dir() {
            walk_dropin(&p, base, unit, is_etc, out, all_etc);
        } else if p.is_file() {
            let rel = p.strip_prefix(base).map(|r| r.to_string_lossy().to_string()).unwrap_or_default();
            let hp = p.to_string_lossy().to_string();
            if !out.iter().any(|(x, _)| *x == hp) {
                if !is_etc {
                    *all_etc = false;
                }
                out.push((hp, format!("dropin/{}.d/{}", unit, rel)));
            }
        }
    }
}

/// Serialise service write actions: delete/restore/backup/mask must not race
/// each other on the same host systemd tree.
static SVC_ACTION_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Package (if any) that owns this unit file, queried through the host's own
/// package manager. A "custom" file under /etc/systemd/system can still be
/// shipped by a package (e.g. a vendor .deb); deleting it would fight dpkg.
/// Returns `Some(pkg)` when a package owns it, `None` when unknown/unowned.
fn unit_owner_package(fragment_path: &str, root: &str) -> Option<String> {
    if fragment_path.is_empty() || fragment_path == "/dev/null" {
        return None;
    }
    let root = if root.is_empty() { "/" } else { root };
    // dpkg -S <path>
    if let Ok(out) = crate::api::software::host_cmd(root, &[], &["dpkg-query", "-S", fragment_path]) {
        if out.status.success() {
            let text = String::from_utf8_lossy(&out.stdout);
            if let Some((pkg, _)) = text.trim().split_once(':') {
                let pkg = pkg.trim().trim_end_matches(",arch");
                if !pkg.is_empty() {
                    return Some(pkg.to_string());
                }
            }
        }
    }
    // rpm -qf <path>
    if let Ok(out) = crate::api::software::host_cmd(root, &[], &["rpm", "-qf", "--qf", "%{NAME}", fragment_path]) {
        if out.status.success() {
            let pkg = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if !pkg.is_empty() && !pkg.contains(' ') {
                return Some(pkg);
            }
        }
    }
    // pacman -Qo <path>
    if let Ok(out) = crate::api::software::host_cmd(root, &[], &["pacman", "-Qo", fragment_path]) {
        if out.status.success() {
            let text = String::from_utf8_lossy(&out.stdout);
            // "usr/lib/systemd/system/x.service is owned by pkg 1.0-1"
            if let Some((_, rest)) = text.trim().split_once(" is owned by ") {
                if let Some(pkg) = rest.split_whitespace().next() {
                    if !pkg.is_empty() {
                        return Some(pkg.to_string());
                    }
                }
            }
        }
    }
    None
}

/// Whether systemd currently has this unit masked (UnitFileState=masked or
/// the mask symlink points at /dev/null).
fn unit_is_masked(unit: &str, root: &str) -> bool {
    if let Ok((out, true)) = nsenter_systemctl_raw(&["is-enabled", unit]) {
        if out.lines().any(|l| l.trim() == "masked") {
            return true;
        }
    }
    for base in [format!("{}/etc/systemd/system", root), "/etc/systemd/system".to_string()] {
        let p = PathBuf::from(format!("{}/{}", base, unit));
        if let Ok(md) = std::fs::symlink_metadata(&p) {
            if md.file_type().is_symlink() {
                if let Ok(target) = std::fs::read_link(&p) {
                    if target == Path::new("/dev/null") {
                        return true;
                    }
                }
            }
        }
    }
    false
}

fn backup_id_for(unit: &str) -> String {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let days = now.div_euclid(86400);
    let rem = now.rem_euclid(86400);
    let (h, mi, s) = (rem / 3600, rem % 3600 / 60, rem % 60);
    // civil date from days (UTC) — same math as software::fmt_time
    let z = days + 719468;
    let era = z.div_euclid(146097);
    let doe = z.rem_euclid(146097);
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    format!("{}-{:04}{:02}{:02}T{:02}{:02}{:02}Z", unit.trim_end_matches(".service"), y, m, d, h, mi, s)
}

fn backup_file(unit: &str) -> Option<PathBuf> {
    let dir = backup_root();
    let rd = std::fs::read_dir(&dir).ok()?;
    let prefix = format!("{}-", unit.trim_end_matches(".service"));
    let mut found: Vec<PathBuf> = rd
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.file_name()
                .map(|n| n.to_string_lossy().starts_with(&prefix) && n.to_string_lossy().ends_with(".tar.gz"))
                .unwrap_or(false)
        })
        .collect();
    found.sort();
    found.pop()
}

/// Extra configuration files a user explicitly attached to a unit backup.
/// Only regular files under /etc, /usr/local/etc or /opt are accepted; no
/// symlinks, no `..`, no device/pseudo paths. Returns (host fs path, archive
/// name) or a human error.
fn extra_file_entry(raw: &str, root: &str) -> Result<(String, String, String), String> {
    let norm = crate::api::file::normalize_host_path(raw);
    if norm == "/" || raw.trim() != norm {
        // reject unnormalised input instead of silently rewriting it
        if raw.trim().is_empty() {
            return Err("路径为空".into());
        }
        return Err(format!("路径需为规范化的绝对路径：{}", raw.trim()));
    }
    let allowed = ["/etc/", "/usr/local/etc/", "/opt/"].iter().any(|p| norm.starts_with(p));
    if !allowed {
        return Err(format!("附加配置文件仅允许 /etc、/usr/local/etc、/opt 下的普通文件：{}", norm));
    }
    if norm.split('/').any(|s| s == ".." || s == ".rustas-trash") {
        return Err(format!("非法路径：{}", norm));
    }
    let hp = if root.is_empty() || root == "/" { norm.clone() } else { format!("{}{}", root.trim_end_matches('/'), norm) };
    let md = std::fs::symlink_metadata(&hp).map_err(|_| format!("文件不存在：{}", norm))?;
    if md.file_type().is_symlink() {
        return Err(format!("不允许备份软链接：{}", norm));
    }
    if !md.is_file() {
        return Err(format!("仅支持普通文件（目录请逐个选择其中的文件）：{}", norm));
    }
    if md.len() > BACKUP_FILE_CAP {
        return Err(format!("文件超过单文件大小上限：{}", norm));
    }
    let arc = format!("extra{}", norm);
    Ok((hp, arc, norm))
}

fn backup_archive(unit: &str, fragment_path: &str, root: &str, extra: &[String]) -> Result<(String, String), String> {
    let (files, restorable) = collect_unit_files(unit, fragment_path, root);
    if files.is_empty() {
        return Err("未找到该服务的单元文件".into());
    }
    let mut entries: Vec<(String, Vec<u8>)> = Vec::new();
    let mut total: u64 = 0;
    for (host_path, arc_name) in &files {
        let md = match std::fs::metadata(host_path) {
            Ok(m) => m,
            Err(_) => continue,
        };
        if !md.is_file() || md.len() > BACKUP_FILE_CAP {
            continue;
        }
        if total + md.len() > BACKUP_TOTAL_CAP {
            break;
        }
        if let Ok(data) = std::fs::read(host_path) {
            total += md.len();
            entries.push((arc_name.clone(), data));
        }
    }
    if entries.is_empty() {
        return Err("单元文件无法读取或超过大小上限".into());
    }
    // user-selected extra configuration files (never auto-guessed)
    let mut extras: Vec<serde_json::Value> = Vec::new();
    for raw in extra {
        let Ok((hp, arc, norm)) = extra_file_entry(raw, root) else { continue };
        if entries.iter().any(|(n, _)| n == &arc) {
            continue;
        }
        let Ok(md) = std::fs::metadata(&hp) else { continue };
        if total + md.len() > BACKUP_TOTAL_CAP {
            return Err("附加配置文件总大小超过上限".into());
        }
        let Ok(data) = std::fs::read(&hp) else { continue };
        total += md.len();
        entries.push((arc.clone(), data));
        extras.push(serde_json::json!({"path": norm, "archive": arc}));
    }
    let manifest = serde_json::json!({
        "unit": unit,
        "created_at": crate::api::notify::fmt_hm(crate::api::notify::now_secs()),
        "restorable": restorable,
        "files": entries.len(),
        "extra": extras,
    });
    let manifest_bytes = serde_json::to_vec_pretty(&manifest).unwrap_or_default();
    let mut tar = Vec::new();
    tar_add(&mut tar, "manifest.json", &manifest_bytes);
    for (name, data) in &entries {
        tar_add(&mut tar, name, data);
    }
    let gz = gz_write(&tar)?;
    let id = backup_id_for(unit);
    std::fs::create_dir_all(backup_root()).map_err(|e| format!("创建备份目录失败: {}", e))?;
    // prune old backups for this unit
    let dir = backup_root();
    let prefix = format!("{}-", unit.trim_end_matches(".service"));
    let mut old: Vec<PathBuf> = std::fs::read_dir(&dir)
        .ok()
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.file_name().map(|n| n.to_string_lossy().starts_with(&prefix)).unwrap_or(false))
        .collect();
    old.sort();
    while old.len() >= MAX_BACKUPS_PER_UNIT {
        if let Some(p) = old.first().cloned() {
            let _ = std::fs::remove_file(p);
            old.remove(0);
        } else {
            break;
        }
    }
    // 0600: the archive can contain credentials in Environment=
    let path = dir.join(format!("{}.tar.gz", id));
    let mut opts = std::fs::OpenOptions::new();
    use std::os::unix::fs::OpenOptionsExt;
    opts.write(true).create(true).truncate(true).mode(0o600);
    let mut f = opts.open(&path).map_err(|e| format!("写入备份失败: {}", e))?;
    f.write_all(&gz).map_err(|e| format!("写入备份失败: {}", e))?;
    Ok((id, path.to_string_lossy().to_string()))
}

#[derive(Serialize, Clone, Debug)]
pub struct BackupInfo {
    pub id: String,
    pub created_at: String,
    pub size_bytes: u64,
    pub files: usize,
    pub restorable: bool,
}

fn day_to_str(day: i64) -> String {
    let z = day + 719468;
    let era = z.div_euclid(146097);
    let doe = z.rem_euclid(146097);
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    format!("{:04}-{:02}-{:02}", y, m, d)
}

fn list_backups(unit: &str) -> Vec<BackupInfo> {
    let dir = backup_root();
    let prefix = format!("{}-", unit.trim_end_matches(".service"));
    let Ok(rd) = std::fs::read_dir(&dir) else { return Vec::new() };
    let mut out: Vec<BackupInfo> = Vec::new();
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if !name.starts_with(&prefix) || !name.ends_with(".tar.gz") {
            continue;
        }
        let p = e.path();
        let md = std::fs::metadata(&p).ok();
        let created = md
            .as_ref()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| {
                let secs = d.as_secs() as i64;
                let day = secs.div_euclid(86400);
                let rem = secs.rem_euclid(86400);
                format!("{} {:02}:{:02}", day_to_str(day), rem / 3600, rem % 3600 / 60)
            })
            .unwrap_or_default();
        // read the manifest to count files / check custom-ness
        let mut files = 0usize;
        let mut etc_only = false;
        if let Ok(raw) = std::fs::read(&p) {
            if let Ok(tar) = gz_read(&raw) {
                let entries = tar_read(&tar);
                files = entries.iter().filter(|(n, _)| n != "manifest.json").count();
                if let Some((_, manifest)) = entries.iter().find(|(n, _)| n == "manifest.json") {
                    if let Ok(v) = serde_json::from_slice::<serde_json::Value>(manifest) {
                        etc_only = v.get("restorable").and_then(|r| r.as_bool()).unwrap_or(false);
                    }
                }
            }
        }
        let restorable = etc_only;
        out.push(BackupInfo {
            id: name.trim_end_matches(".tar.gz").to_string(),
            created_at: created,
            size_bytes: md.map(|m| m.len()).unwrap_or(0),
            files,
            restorable,
        });
    }
    out.sort_by(|a, b| b.id.cmp(&a.id));
    out
}

/// Read one backup archive for download (`GET /v1/services/:unit/backup/:id`).
/// Returns the raw .tar.gz bytes; id must match the same strict pattern as
/// restore and belong to this unit.
pub fn backup_bytes(unit: &str, backup_id: &str) -> Result<Vec<u8>, (i32, String)> {
    let dir = backup_root();
    let prefix = format!("{}-", unit.trim_end_matches(".service"));
    if backup_id.is_empty()
        || !backup_id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        || !backup_id.starts_with(&prefix)
    {
        return Err((400, "非法备份 ID".into()));
    }
    std::fs::read(dir.join(format!("{}.tar.gz", backup_id)))
        .map_err(|_| (404, "备份不存在或已过期".into()))
}

fn restore_from_backup(unit: &str, backup_id: &str, root: &str) -> Result<String, (i32, String)> {
    let dir = backup_root();
    let prefix = format!("{}-", unit.trim_end_matches(".service"));
    if !backup_id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') || !backup_id.starts_with(&prefix) {
        return Err((400, "非法备份 ID".into()));
    }
    let path = dir.join(format!("{}.tar.gz", backup_id));
    let raw = std::fs::read(&path).map_err(|_| (404, "备份不存在或已过期".into()))?;
    let tar = gz_read(&raw).map_err(|e| (500, e))?;
    let entries = tar_read(&tar);
    let manifest = entries
        .iter()
        .find(|(n, _)| n == "manifest.json")
        .and_then(|(_, d)| serde_json::from_slice::<serde_json::Value>(d).ok())
        .ok_or((500, "备份缺少 manifest.json".to_string()))?;
    let restorable = manifest.get("restorable").and_then(|r| r.as_bool()).unwrap_or(false);
    if !restorable {
        return Err((403, "该备份包含系统自带单元（/usr/lib），只允许导出、不允许恢复覆盖".into()));
    }
    let etc_base = PathBuf::from(format!("{}/etc/systemd/system", root));
    let etc_base = if etc_base.is_dir() { etc_base } else { PathBuf::from("/etc/systemd/system") };
    // validate every entry maps inside /etc/systemd/system
    let mut writes: Vec<(PathBuf, String, Vec<u8>)> = Vec::new();
    for (name, data) in &entries {
        if name == "manifest.json" {
            continue;
        }
        if let Some(norm) = name.strip_prefix("extra") {
            // user-attached configuration file: written back to its absolute
            // path, only under the same allowlist used at backup time
            if !(norm.starts_with("/etc/") || norm.starts_with("/usr/local/etc/") || norm.starts_with("/opt/")) {
                return Err((400, format!("备份条目路径不合法：{}", name)));
            }
            if norm.split('/').any(|s| s == ".." || s == ".rustas-trash") {
                return Err((400, format!("备份条目路径不合法：{}", name)));
            }
            let target = if root.is_empty() || root == "/" { PathBuf::from(norm) } else { PathBuf::from(format!("{}{}", root.trim_end_matches('/'), norm)) };
            writes.push((target, name.clone(), data.clone()));
            continue;
        }
        let rel = if let Some(r) = name.strip_prefix("unit/") {
            r.to_string()
        } else if let Some(r) = name.strip_prefix("dropin/") {
            r.to_string()
        } else {
            return Err((400, format!("备份条目路径不合法：{}", name)));
        };
        if rel.is_empty() || rel.contains("..") || rel.starts_with('/') || rel.contains('\\') {
            return Err((400, format!("备份条目路径不合法：{}", name)));
        }
        // only the unit's own file and its own .d dir
        let allowed = rel == unit || rel.starts_with(&format!("{}.d/", unit));
        if !allowed {
            return Err((400, format!("备份条目不属于该单元：{}", name)));
        }
        let target = etc_base.join(&rel);
        if !target.starts_with(&etc_base) {
            return Err((400, "备份条目越出 /etc/systemd/system".into()));
        }
        writes.push((target, name.clone(), data.clone()));
    }
    if writes.is_empty() {
        return Err((400, "备份中没有可恢复的文件".into()));
    }
    // atomic-ish write: tmp + rename (same directory)
    let mut restored = 0usize;
    for (target, _name, data) in &writes {
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent).map_err(|e| (500, format!("创建目录失败: {}", e)))?;
        }
        let tmp = target.with_extension("service.rustas-tmp");
        let mut opts = std::fs::OpenOptions::new();
        use std::os::unix::fs::OpenOptionsExt;
        opts.write(true).create(true).truncate(true).mode(0o644);
        let mut f = opts.open(&tmp).map_err(|e| (500, format!("写入临时文件失败: {}", e)))?;
        f.write_all(data).map_err(|e| (500, format!("写入失败: {}", e)))?;
        drop(f);
        std::fs::rename(&tmp, target).map_err(|e| (500, format!("替换文件失败: {}", e)))?;
        restored += 1;
    }
    if let Err(e) = nsenter_systemctl(&["daemon-reload"]) {
        return Err((500, format!("已写入 {} 个文件，但 daemon-reload 失败: {}", restored, e)));
    }
    Ok(format!("已恢复 {} 个文件并 daemon-reload", restored))
}

// ============ detail endpoint ============

fn build_detail(unit: &str) -> Result<serde_json::Value, (i32, String)> {
    if let Err(e) = probe_systemd() {
        return Err((503, e));
    }
    let map = show_one(unit)?;
    let root = host_root();
    let fragment = map.get("FragmentPath").cloned().unwrap_or_default();
    let masked = map.get("UnitFileState").map(|v| v == "masked").unwrap_or(false)
        || map.get("LoadState").map(|v| v == "masked").unwrap_or(false)
        || fragment == "/dev/null";
    let custom = if masked { false } else { is_custom_unit(unit, &fragment, &root) };
    let owner_pkg = if custom { unit_owner_package(&fragment, &root) } else { None };
    let host_up = host_uptime_secs();
    let (logs, log_err) = match nsenter_journal(unit, JOURNAL_LINES) {
        Ok(s) => (s, String::new()),
        Err(e) => (String::new(), e),
    };
    let mut backups: Vec<BackupInfo> = list_backups(unit);
    for b in backups.iter_mut() {
        b.restorable = b.restorable && custom;
    }
    let mut obj = serde_json::Map::new();
    let s = |_k: &str, v: String| serde_json::Value::String(v);
    obj.insert("unit".into(), s("unit", unit.to_string()));
    obj.insert("description".into(), s("description", map.get("Description").cloned().unwrap_or_default()));
    obj.insert("load_state".into(), s("load_state", map.get("LoadState").cloned().unwrap_or_default()));
    obj.insert("active_state".into(), s("active_state", map.get("ActiveState").cloned().unwrap_or_default()));
    obj.insert("sub_state".into(), s("sub_state", map.get("SubState").cloned().unwrap_or_default()));
    obj.insert("enabled".into(), s("enabled", map.get("UnitFileState").cloned().unwrap_or_default()));
    obj.insert("fragment_path".into(), s("fragment_path", fragment));
    obj.insert("active_enter_at".into(), s("active_enter_at", map.get("ActiveEnterTimestamp").cloned().unwrap_or_default()));
    obj.insert("result".into(), s("result", map.get("Result").cloned().unwrap_or_else(|| "success".into())));
    obj.insert("exec_start".into(), s("exec_start", safe_exec_start(map.get("ExecStart").map(|s| s.as_str()).unwrap_or(""))));
    obj.insert("restart".into(), s("restart", map.get("Restart").cloned().unwrap_or_else(|| "no".into())));
    obj.insert("timeout_start_usec".into(), s("timeout_start_usec", map.get("TimeoutStartUSec").cloned().unwrap_or_default()));
    obj.insert("timeout_stop_usec".into(), s("timeout_stop_usec", map.get("TimeoutStopUSec").cloned().unwrap_or_default()));
    obj.insert("uptime_secs".into(), serde_json::json!(uptime_from_monotonic(&map, host_up)));
    obj.insert("memory_bytes".into(), serde_json::json!(mem_value(&map)));
    obj.insert("cpu_nsec".into(), serde_json::json!(parse_u64(map.get("CPUUsageNSec"))));
    obj.insert("main_pid".into(), serde_json::json!(parse_u64(map.get("MainPID"))));
    obj.insert("tasks".into(), serde_json::json!(parse_u64(map.get("TasksCurrent"))));
    obj.insert("masked".into(), serde_json::json!(masked));
    obj.insert("custom".into(), serde_json::json!(custom));
    // A file under /etc/systemd/system that a package owns is NOT deletable
    // through the panel: mask it instead.
    obj.insert("deletable".into(), serde_json::json!(custom && owner_pkg.is_none()));
    obj.insert("owner_package".into(), match owner_pkg {
        Some(p) => serde_json::Value::String(p),
        None => serde_json::Value::Null,
    });
    obj.insert("logs".into(), serde_json::Value::String(logs));
    if !log_err.is_empty() {
        obj.insert("logs_error".into(), serde_json::Value::String(log_err));
    }
    obj.insert("backups".into(), serde_json::to_value(backups).unwrap_or_default());
    Ok(serde_json::Value::Object(obj))
}

pub async fn service_detail(
    headers: axum::http::HeaderMap,
    axum::extract::Path(unit): axum::extract::Path<String>,
) -> Json<crate::state::Result<serde_json::Value>> {
    if !auth_ok(&headers) {
        return Json(crate::state::Result::err(401, "未登录"));
    }
    if let Err((code, e)) = require_valid_unit(&unit) {
        return Json(crate::state::Result::err(code, &e));
    }
    let res = tokio::task::spawn_blocking(move || build_detail(&unit)).await.unwrap_or_else(|e| Err((500, e.to_string())));
    match res {
        Ok(v) => Json(crate::state::Result::ok(v)),
        Err((code, e)) => Json(crate::state::Result::err(code, &e)),
    }
}

/// GET /v1/services/:unit/backup/:id — download a backup archive (.tar.gz).
/// Works for both custom and system units (system units can only be exported
/// this way, never restored). The auth middleware guards the request.
pub async fn backup_download(
    axum::extract::Path((unit, id)): axum::extract::Path<(String, String)>,
) -> axum::response::Response {
    use axum::response::IntoResponse;
    if let Err((code, e)) = require_valid_unit(&unit) {
        return Json(crate::state::Result::<String>::err(code, &e)).into_response();
    }
    match backup_bytes(&unit, &id) {
        Ok(bytes) => {
            let filename = format!("{}.tar.gz", id);
            (
                [
                    (axum::http::header::CONTENT_TYPE, "application/gzip".to_string()),
                    (axum::http::header::CONTENT_DISPOSITION, format!("attachment; filename=\"{}\"", filename)),
                ],
                bytes,
            )
                .into_response()
        }
        Err((code, e)) => Json(crate::state::Result::<String>::err(code, &e)).into_response(),
    }
}

// ============ actions ============

#[derive(serde::Deserialize, Default)]
pub struct ServiceActionReq {
    #[serde(default)]
    pub backup_id: Option<String>,
    /// extra configuration files to include in a backup (user-selected only)
    #[serde(default)]
    pub extra_files: Vec<String>,
}

/// POST /v1/services/:unit/start|stop|restart|enable|disable|delete|backup|restore
pub async fn service_action(
    headers: axum::http::HeaderMap,
    axum::extract::Path((unit, action)): axum::extract::Path<(String, String)>,
    body: Option<axum::Json<ServiceActionReq>>,
) -> Json<crate::state::Result<serde_json::Value>> {
    if !auth_ok(&headers) {
        return Json(crate::state::Result::err(401, "未登录"));
    }
    if let Err((code, e)) = require_valid_unit(&unit) {
        return Json(crate::state::Result::err(code, &e));
    }
    if !matches!(action.as_str(), "start" | "stop" | "restart" | "enable" | "disable" | "mask" | "unmask" | "delete" | "backup" | "restore") {
        return Json(crate::state::Result::err(400, "不支持的操作"));
    }
    let backup_id = body.as_ref().and_then(|b| b.0.backup_id.clone()).unwrap_or_default();
    let extra_files = body.as_ref().map(|b| b.0.extra_files.clone()).unwrap_or_default();
    let u = unit.clone();
    let res: Result<String, (i32, String)> = tokio::task::spawn_blocking(move || -> Result<String, (i32, String)> {
        if let Err(e) = probe_systemd() {
            return Err((503, e));
        }
        let _guard = SVC_ACTION_LOCK.lock().unwrap_or_else(|p| p.into_inner());
        let root = host_root();
        match action.as_str() {
            "backup" => {
                // need the fragment path first (to include symlinked drop-ins)
                let fragment = show_one(&u)
                    .ok()
                    .and_then(|m| m.get("FragmentPath").cloned())
                    .unwrap_or_default();
                let (id, path) = backup_archive(&u, &fragment, &root, &extra_files).map_err(|e| (500, e))?;
                Ok(format!("已备份：{}（{}）", id, path))
            }
            "restore" => {
                if backup_id.is_empty() {
                    return Err((400, "缺少 backup_id".into()));
                }
                let map = show_one(&u).map_err(|e| e)?;
                let fragment = map.get("FragmentPath").cloned().unwrap_or_default();
                // After a delete the unit no longer exists in systemd; the
                // user may restore it by name from the backup list.
                let existed = !fragment.is_empty();
                if existed && !is_custom_unit(&u, &fragment, &root) {
                    return Err((403, "系统自带单元不允许恢复覆盖，仅可导出或下载备份归档".into()));
                }
                let was_active = map.get("ActiveState").map(|s| s == "active" || s == "activating").unwrap_or(false);
                let msg = restore_from_backup(&u, &backup_id, &root)?;
                if existed && was_active {
                    // bring the service back the way it was running before
                    match nsenter_systemctl_raw(&["restart", "--no-block", &u]) {
                        Ok((_, true)) => return Ok(format!("{}；服务已重新启动", msg)),
                        Ok((out, false)) => return Ok(format!("{}；但重新启动失败：{}", msg, out.trim())),
                        Err(e) => return Ok(format!("{}；但重新启动失败：{}", msg, e)),
                    }
                }
                Ok(msg)
            }
            "delete" => {
                let map = show_one(&u).map_err(|e| e)?;
                let fragment = map.get("FragmentPath").cloned().unwrap_or_default();
                let masked = map.get("UnitFileState").map(|v| v == "masked").unwrap_or(false) || fragment == "/dev/null";
                // Only local /etc/systemd/system units are removable. A unit
                // owned by a package (dpkg/rpm/pacman) is never deleted here —
                // mask it instead, so the package DB stays consistent.
                if !masked && !is_custom_unit(&u, &fragment, &root) {
                    return Err((403, "系统自带单元（/usr/lib/systemd/system）不提供移除，可停止、禁用或屏蔽（mask）".into()));
                }
                if let Some(pkg) = unit_owner_package(&fragment, &root) {
                    return Err((403, format!("该单元属于软件包 {}，不提供移除单元（升级/卸载会冲突）；请使用「屏蔽（mask）」或到软件页卸载该软件包", pkg)));
                }
                // 1) backup first (stop/disable happen after the archive exists)
                let (bid, _) = backup_archive(&u, &fragment, &root, &extra_files).map_err(|e| (500, e))?;
                // 2) stop + disable best effort (an already-failed/stopped unit is fine)
                let _ = nsenter_systemctl(&["stop", &u]);
                let _ = nsenter_systemctl(&["disable", &u]);
                // 3) remove unit file (or mask symlink) + drop-in dir under /etc/systemd/system
                let mut removed = 0usize;
                let etc_base = PathBuf::from(format!("{}/etc/systemd/system", root));
                let etc_base = if etc_base.is_dir() { etc_base } else { PathBuf::from("/etc/systemd/system") };
                let unit_file = etc_base.join(&u);
                if !unit_file.starts_with(&etc_base) {
                    return Err((400, "非法单元路径".into()));
                }
                // symlink_metadata: a masked unit is a symlink to /dev/null,
                // which is_file() reports false for.
                match std::fs::symlink_metadata(&unit_file) {
                    Ok(md) if md.file_type().is_symlink() || md.is_file() => {
                        std::fs::remove_file(&unit_file).map_err(|e| (500, format!("删除单元文件失败: {}", e)))?;
                        removed += 1;
                    }
                    _ => {}
                }
                let drop_dir = etc_base.join(format!("{}.d", u));
                if drop_dir.is_dir() {
                    std::fs::remove_dir_all(&drop_dir).map_err(|e| (500, format!("删除 drop-in 失败: {}", e)))?;
                    removed += 1;
                }
                if removed == 0 {
                    return Err((404, "未在 /etc/systemd/system 下找到该单元文件".into()));
                }
                // 4) reload systemd
                if let Err(e) = nsenter_systemctl(&["daemon-reload"]) {
                    return Err((500, format!("已备份并删除（{}），但 daemon-reload 失败: {}", bid, e)));
                }
                Ok(format!("已备份并删除自定义单元（备份 {}）", bid))
            }
            "mask" | "unmask" => {
                let (out, ok) = nsenter_systemctl_raw(&[action.as_str(), &u]).map_err(|e| (503, e))?;
                if !ok {
                    return Err(map_systemctl_error(&u, &out));
                }
                let _ = nsenter_systemctl(&["daemon-reload"]);
                Ok(if action == "mask" { "已屏蔽（mask）：任何方式都无法启动，包括手动与依赖触发" } else { "已解除屏蔽（unmask）" }.to_string())
            }
            act => {
                // start / stop / restart / enable / disable
                if act == "start" || act == "restart" {
                    if unit_is_masked(&u, &root) {
                        return Err((409, format!("{} 已被屏蔽（masked），请先「解除屏蔽」再{}", u, if act == "start" { "启动" } else { "重启" })));
                    }
                }
                // --no-block: never let a hanging service hold the HTTP request;
                // the list/detail refresh right after reports the outcome.
                let mut args: Vec<&str> = vec![act, "--no-block", &u];
                if act == "enable" || act == "disable" {
                    args = vec![act, &u];
                }
                let (out, ok) = nsenter_systemctl_raw(&args).map_err(|e| (503, e))?;
                if !ok {
                    return Err(map_systemctl_error(&u, &out));
                }
                let label = match act {
                    "start" => "已发送启动指令",
                    "stop" => "已发送停止指令",
                    "restart" => "已发送重启指令",
                    "enable" => "已启用开机自启",
                    "disable" => "已禁用开机自启",
                    _ => "完成",
                };
                // enabling/disabling changes state files → refresh manager view
                if act == "enable" || act == "disable" {
                    let _ = nsenter_systemctl(&["daemon-reload"]);
                }
                Ok(label.to_string())
            }
        }
    })
    .await
    .unwrap_or_else(|e| Err((500, e.to_string())));
    match res {
        Ok(msg) => Json(crate::state::Result::ok(serde_json::json!(msg))),
        Err((code, e)) => Json(crate::state::Result::err(code, &e)),
    }
}

// ============ unit tests ============

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unit_validation() {
        for good in ["nginx.service", "smbd.service", "getty@tty1.service", "my-app_2.service", "foo:bar.service"] {
            assert!(valid_unit(good), "{good}");
        }
        for bad in ["", "nginx", "nginx.socket", "-bad.service", "a/b.service", "../x.service", "a b.service", "x;rm.service", "service"] {
            assert!(!valid_unit(bad), "{bad}");
        }
    }

    #[test]
    fn list_units_plain_parsing() {
        let text = "nginx.service loaded active running A high performance web server\n● rustas-demo.service loaded failed failed Custom demo\nssh.service loaded inactive dead OpenBSD Secure Shell server\n";
        let rows = parse_list_units_plain(text);
        assert_eq!(rows.len(), 3);
        assert_eq!(rows[0].0, "nginx.service");
        assert_eq!(rows[0].2, "active");
        assert_eq!(rows[1].0, "rustas-demo.service");
        assert_eq!(rows[1].2, "failed");
        assert_eq!(rows[2].3, "dead");
    }

    #[test]
    fn list_units_json_parsing() {
        let text = r#"[{"unit":"nginx.service","load":"loaded","active":"active","sub":"running","description":"web"},{"unit":"x.socket","load":"loaded","active":"active","sub":"running"}]"#;
        let rows = parse_list_units_json(text).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].0, "nginx.service");
        assert_eq!(rows[0].2, "active");
    }

    #[test]
    fn show_parsing() {
        let text = "Id=nginx.service\nDescription=Web server\nActiveState=active\nMemoryCurrent=18432000\n\nId=smbd.service\nActiveState=failed\nMemoryCurrent=18446744073709551615\n";
        let m = parse_show(text);
        assert_eq!(m.len(), 2);
        assert_eq!(m["nginx.service"]["ActiveState"], "active");
        assert_eq!(mem_value(&m["nginx.service"]), 18432000);
        assert_eq!(mem_value(&m["smbd.service"]), 0);
    }

    #[test]
    fn uptime_from_monotonic_values() {
        let mut m = BTreeMap::new();
        // 100 s after boot, host uptime 200.5 s → 100 s
        m.insert("ActiveEnterTimestampMonotonic".to_string(), "100000000".to_string());
        let up = uptime_from_monotonic(&m, 200.5);
        assert!((up as i64 - 100).abs() <= 1, "got {up}");
        // future/monotonic larger than uptime → 0 (clamped)
        let mut m2 = BTreeMap::new();
        m2.insert("ActiveEnterTimestampMonotonic".to_string(), "999000000".to_string());
        assert_eq!(uptime_from_monotonic(&m2, 1.0), 0);
        // inactive/missing → 0
        let mut m3 = BTreeMap::new();
        m3.insert("ActiveEnterTimestampMonotonic".to_string(), "0".to_string());
        assert_eq!(uptime_from_monotonic(&m3, 100.0), 0);
    }

    #[test]
    fn timeout_formatting() {
        assert_eq!(fmt_timeout_us(90_000_000), "90s");
        assert_eq!(fmt_timeout_us(1_500_000), "1.5s");
        assert_eq!(fmt_timeout_us(500_000), "500ms");
        assert_eq!(fmt_timeout_us(u64::MAX), "∞");
    }

    #[test]
    fn base64_roundtrip() {
        for data in [&b"hello"[..], &b""[..], &[0u8, 255, 1, 2, 3][..]] {
            let enc = b64_encode(data);
            let dec = b64_decode(&enc).unwrap();
            assert_eq!(dec, data);
        }
        assert!(b64_decode("abc").is_none());
    }

    #[test]
    fn tar_roundtrip() {
        let mut tar = Vec::new();
        tar_add(&mut tar, "manifest.json", br#"{"restorable":true}"#);
        tar_add(&mut tar, "unit/demo.service", b"[Service]\nExecStart=/bin/true\n");
        tar_add(&mut tar, "dropin/demo.service.d/override.conf", b"[Service]\nRestart=always\n");
        tar.extend(vec![0u8; 1024]);
        let entries = tar_read(&tar);
        assert_eq!(entries.len(), 3);
        assert_eq!(entries[1].0, "unit/demo.service");
        assert_eq!(entries[2].0, "dropin/demo.service.d/override.conf");
        assert!(entries[2].1.starts_with(b"[Service]"));
    }

    #[test]
    fn gz_roundtrip() {
        let data = b"hello systemd backup";
        let gz = gz_write(data).unwrap();
        assert_eq!(gz_read(&gz).unwrap(), data);
    }

    #[test]
    fn exec_start_normalisation() {
        assert_eq!(safe_exec_start("{ path=/usr/sbin/nginx ; argv[]=/usr/sbin/nginx -g daemon on ; }"), "/usr/sbin/nginx（ExecStart 路径）");
        assert_eq!(safe_exec_start("/usr/bin/true"), "/usr/bin/true");
        assert_eq!(first_line("a\nb"), "a");
    }

    #[test]
    fn custom_unit_detection() {
        let root = "";
        // non-existent files are never custom
        assert!(!is_custom_unit("nonexistent-xyz.service", "/usr/lib/systemd/system/nginx.service", root));
        assert!(!is_custom_unit("nonexistent-xyz.service", "/etc/systemd/system/nonexistent-xyz.service", root));
    }

    #[test]
    fn extra_file_guard_rules() {
        // only regular files under the allowlist; rejected cases never touch fs
        assert!(extra_file_entry("/etc", "/nonexistent-root").is_err());
        assert!(extra_file_entry("/etc/../etc/passwd", "/nonexistent-root").is_err());
        assert!(extra_file_entry("/usr/lib/systemd/system/x.service", "/nonexistent-root").is_err());
        assert!(extra_file_entry("/var/lib/rustas/file-policy.json", "/nonexistent-root").is_err());
        assert!(extra_file_entry("relative/path.conf", "/nonexistent-root").is_err());
        // an allowed-but-missing file reports "does not exist", not a traversal error
        let e = extra_file_entry("/etc/rustas-nonexistent.conf", "/nonexistent-root").unwrap_err();
        assert!(e.contains("不存在"), "{}", e);
    }

    #[test]
    fn masked_unit_is_not_custom() {
        let root = "";
        // systemd reports /dev/null for masked units
        assert!(!is_custom_unit("demo.service", "/dev/null", root));
        assert!(!is_custom_unit("nonexistent-xyz.service", "/usr/lib/systemd/system/nginx.service", root));
    }

}
