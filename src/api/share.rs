use crate::state::Result as CasaResult;
use crate::api::file::normalize_host_path;
use crate::api::router::Share;
use crate::service::shares::{reload_dav, reload_samba, write_dav_config, write_samba_config};
use axum::{
    extract::{Path, State},
    Json,
};
use serde::{Deserialize, Serialize};
use std::sync::Arc;

#[derive(Deserialize)]
pub struct CreateShareReq {
    pub path: Option<String>,
    pub name: Option<String>,
    pub anonymous: Option<bool>,
    /// "smb" (default) or "webdav" — one share is exposed through one protocol.
    pub protocol: Option<String>,
}

#[derive(Deserialize)]
pub struct UpdateShareReq {
    pub name: Option<String>,
}

#[derive(Serialize)]
pub struct ShareResp {
    pub id: String,
    pub name: String,
    pub path: String,
    pub anonymous: bool,
    pub protocol: String,
}

fn normalize_protocol(raw: &str) -> Option<&'static str> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "" | "smb" | "samba" | "cifs" => Some("smb"),
        "webdav" | "dav" => Some("webdav"),
        _ => None,
    }
}

/// Render the SMB and WebDAV views of the share list, write both configs
/// atomically (rollback the first when the second fails).
fn apply_configs(shares: &[Share]) -> Result<(), String> {
    let smb: Vec<(String, String)> = shares
        .iter()
        .filter(|s| s.protocol == "smb")
        .map(|s| (s.name.clone(), s.path.clone()))
        .collect();
    let dav: Vec<(String, String)> = shares
        .iter()
        .filter(|s| s.protocol == "webdav")
        .map(|s| (s.name.clone(), s.path.clone()))
        .collect();
    if let Err(e) = write_samba_config(&smb) {
        return Err(format!("生成 SMB 共享配置失败: {}", e));
    }
    if let Err(e) = write_dav_config(&dav) {
        let _ = write_samba_config(&smb);
        return Err(format!("生成 WebDAV 共享配置失败: {}", e));
    }
    if let Err(e) = reload_samba() {
        tracing::warn!("smbd 重载失败: {}", e);
    }
    if let Err(e) = reload_dav() {
        tracing::warn!("apache2 重载失败: {}", e);
    }
    Ok(())
}

fn resp(s: &Share) -> ShareResp {
    ShareResp {
        id: s.id.clone(),
        name: s.name.clone(),
        path: s.path.clone(),
        anonymous: s.anonymous,
        protocol: s.protocol.clone(),
    }
}

pub async fn get_shares(
    State(state): State<Arc<crate::api::router::AppState>>,
) -> Json<CasaResult<Vec<ShareResp>>> {
    let shares = state.shares.lock().unwrap();
    let out: Vec<ShareResp> = shares
        .iter()
        .map(resp)
        .collect();
    Json(CasaResult::ok(out))
}

pub async fn create_share(
    State(state): State<Arc<crate::api::router::AppState>>,
    Json(body): Json<CreateShareReq>,
) -> Json<CasaResult<ShareResp>> {
    let req_path = normalize_host_path(&body.path.unwrap_or_default());
    if req_path.is_empty() || req_path == "/" {
        return Json(CasaResult::err(400, "path required"));
    }
    if req_path.chars().any(|c| c.is_control()) {
        return Json(CasaResult::err(400, "路径包含控制字符"));
    }
    // 按解析后的真实目标判定 zone：堵住 /DATA/link -> /etc 的软链绕过
    // （file_policy::resolve 会 canonicalize 父目录并拼回文件名）
    let container = match crate::api::file_policy::resolve(&req_path, false) {
        Ok(p) => p,
        Err(e) => {
            let (code, msg) = match e.strip_prefix("403: ") {
                Some(m) => (403, m),
                None => (400, e.as_str()),
            };
            return Json(CasaResult::err(code, msg));
        }
    };
    if !container.starts_with("/host") {
        return Json(CasaResult::err(
            400,
            "软链接指向容器视角路径（仅支持 /host 内的宿主路径）",
        ));
    }
    let canon_host = normalize_host_path(&container.to_string_lossy());
    if canon_host.is_empty() || canon_host == "/" {
        return Json(CasaResult::err(400, "path required"));
    }
    let ed = crate::api::file_policy::load_editable();
    if crate::api::file_policy::zone_of(&canon_host, &ed) != crate::api::file_policy::Zone::Data {
        return Json(CasaResult::err(403, "只能共享数据区的目录（系统区/黑名单路径不可共享）"));
    }
    match std::fs::metadata(&container) {
        Ok(m) if m.is_dir() => {}
        Ok(_) => return Json(CasaResult::err(400, "只能共享目录")),
        Err(_) => return Json(CasaResult::err(400, "path does not exist")),
    }
    // share name lands verbatim in smb.conf [section] and apache Alias — a
    // stray "]" or newline breaks (or injects into) the whole config. Keep it
    // to a conservative charset; the UI shows the name as-is.
    let name = body
        .name
        .clone()
        .unwrap_or_else(|| {
            canon_host.rsplit('/')
                .find(|s| !s.is_empty())
                .unwrap_or("share")
                .to_string()
        });
    if !crate::service::shares::valid_share_name(&name) {
        return Json(CasaResult::err(400, "共享名仅限字母/数字/点/下划线/连字符（≤32 字符）"));
    }

    let protocol = match normalize_protocol(body.protocol.as_deref().unwrap_or("smb")) {
        Some(p) => p.to_string(),
        None => return Json(CasaResult::err(400, "protocol 仅支持 smb 或 webdav")),
    };

    // 重名校验 + 快照，不先改 state：配置写失败时 state 无需回滚
    let share = {
        let shares = state.shares.lock().unwrap();
        if shares.iter().any(|s| s.path == canon_host && s.protocol == protocol) {
            return Json(CasaResult::err(
                400,
                if protocol == "smb" { "该目录已有 SMB 共享" } else { "该目录已有 WebDAV 共享" },
            ));
        }
        if shares.iter().any(|s| s.name.eq_ignore_ascii_case(&name)) {
            return Json(CasaResult::err(400, "同名共享已存在（SMB 与 WebDAV 共享名不能重复）"));
        }
        Share {
            id: format!("{}", crate::api::router::next_id()),
            name: name.clone(),
            path: canon_host.clone(),
            anonymous: body.anonymous.unwrap_or(false),
            protocol: protocol.clone(),
        }
    };

    // 配置先行：单协议只写对应的一份配置，成功才落库
    let mut next: Vec<Share> = state.shares.lock().unwrap().clone();
    next.push(share.clone());
    if let Err(e) = apply_configs(&next) {
        return Json(CasaResult::err(500, &e));
    }
    state.shares.lock().unwrap().push(share.clone());
    crate::api::router::save_shares(&state);
    // 新共享在后台立即统一身份（chgrp data + setgid），不等重启，也不阻塞
    // 当前请求（共享整个 /DATA 等大目录可能耗时很久）
    let root = format!("/host{}", share.path);
    let _ = tokio::task::spawn_blocking(move || {
        crate::service::shares::bootstrap_share_permissions(&root);
    });
    Json(CasaResult::ok(resp(&share)))
}


/// PATCH /v1/samba/shares/:id {name?} — rename a share (protocol is fixed
/// at creation: delete and re-create to move a directory to the other protocol).
pub async fn update_share(
    State(state): State<Arc<crate::api::router::AppState>>,
    Path(id): Path<String>,
    Json(body): Json<UpdateShareReq>,
) -> Json<CasaResult<Vec<ShareResp>>> {
    let new_name = match body.name {
        Some(ref n) => {
            let n = n.trim().to_string();
            if !crate::service::shares::valid_share_name(&n) {
                return Json(CasaResult::err(400, "共享名仅限字母/数字/点/下划线/连字符（≤32 字符）"));
            }
            Some(n)
        }
        None => None,
    };
    let next = {
        let shares = state.shares.lock().unwrap();
        let Some(sid) = shares.iter().position(|s| s.id == id) else {
            return Json(CasaResult::err(404, "share not found"));
        };
        if let Some(ref n) = new_name {
            if shares.iter().any(|o| o.id != id && o.name.eq_ignore_ascii_case(n)) {
                return Json(CasaResult::err(400, "同名共享已存在（SMB 与 WebDAV 共享名不能重复）"));
            }
        }
        let mut next = shares.clone();
        if let Some(ref n) = new_name {
            next[sid].name = n.clone();
        }
        next
    };
    if let Err(e) = apply_configs(&next) {
        return Json(CasaResult::err(500, &e));
    }
    let out: Vec<ShareResp> = {
        let mut shares = state.shares.lock().unwrap();
        if let Some(sid) = shares.iter().position(|s| s.id == id) {
            if let Some(ref n) = new_name {
                shares[sid].name = n.clone();
            }
        }
        shares.iter().map(resp).collect()
    };
    crate::api::router::save_shares(&state);
    Json(CasaResult::ok(out))
}

pub async fn delete_share(
    State(state): State<Arc<crate::api::router::AppState>>,
    Path(id): Path<String>,
) -> Json<CasaResult<String>> {
    // 先构造 next：配置写成功才替换 state
    let next: Vec<Share> = {
        let shares = state.shares.lock().unwrap();
        if !shares.iter().any(|s| s.id == id) {
            return Json(CasaResult::err(404, "share not found"));
        }
        shares.iter().filter(|s| s.id != id).cloned().collect()
    };
    if let Err(e) = apply_configs(&next) {
        return Json(CasaResult::err(500, &e));
    }
    state.shares.lock().unwrap().retain(|s| s.id != id);
    crate::api::router::save_shares(&state);
    Json(CasaResult::ok("deleted".into()))
}

/// Is the share account (the Rustas login user, v0.12.2) present in the
/// samba passdb? Without a passdb entry SMB clients cannot connect at all.
pub fn smb_account_ready() -> bool {
    smb_account_ready_for(&crate::service::shares::share_user())
}

/// Is `user` (the Rustas login username) present in the Samba passdb?
pub fn smb_account_ready_for(user: &str) -> bool {
    let want = if user.trim().is_empty() { "admin" } else { user.trim() };
    std::process::Command::new("pdbedit")
        .args(["-L"])
        .output()
        .map(|o| {
            String::from_utf8_lossy(&o.stdout)
                .lines()
                .any(|l| l.split(':').next().unwrap_or("").trim() == want)
        })
        .unwrap_or(false)
}

pub async fn get_status() -> Json<CasaResult<serde_json::Value>> {
    // Real service status: smbd and apache2 are expected to be running in-container.
    let check = |name: &str| -> bool {
        std::process::Command::new("pgrep")
            .args(["-x", name])
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
    };
    Json(CasaResult::ok(serde_json::json!({
        "smbd_running": check("smbd"),
        "apache_running": check("apache2"),
        "smb_account_ready": smb_account_ready(),
        "dav_account_ready": crate::service::shares::dav_auth_ready(),
        "share_user": crate::service::shares::share_user(),
        "need_init": false,
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn protocol_normalisation() {
        assert_eq!(normalize_protocol(""), Some("smb"));
        assert_eq!(normalize_protocol("SMB"), Some("smb"));
        assert_eq!(normalize_protocol("webdav"), Some("webdav"));
        assert_eq!(normalize_protocol("DAV"), Some("webdav"));
        assert_eq!(normalize_protocol("ftp"), None);
    }
}
