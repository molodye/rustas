use axum::Router;
use rustas::api::router::build_router;
use rustas::service::shares::{ensure_dav_listen, init_samba_main};

#[tokio::main]
async fn main() {
    // CLI dispatch: `rustas` alone = start the service (default),
    // `rustas reset-password` = interactive account reset, then exit.
    // Used as: docker exec -it rustas rustas reset-password
    let mut args = std::env::args().skip(1);
    if let Some(cmd) = args.next() {
        match cmd.as_str() {
            "reset-password" => {
                rustas::api::auth::cli_reset();
                return;
            }
            "reset-smb" => {
                rustas::service::shares::cli_reset_smb();
                return;
            }
            "version" | "--version" => {
                // smoke-test entry: `docker run --rm img rustas version` must
                // print and exit 0 — proves the binary runs on this arch/glibc
                println!("{}", rustas::api::monitor::rustas_version_pub());
                return;
            }
            other => {
                eprintln!("未知命令: {}\n用法: rustas [reset-password | reset-smb | version]", other);
                std::process::exit(2);
            }
        }
    }

    tracing_subscriber::fmt()
        .with_max_level(tracing::Level::INFO)
        .init();

    // ensure /etc/samba/smb.conf includes smb.casa.conf before smbd starts
    init_samba_main();
    ensure_dav_listen();
    // /etc is not a volume: rebuild share configs from shares.json on every
    // boot (a rebuilt container would otherwise lose all SMB/DAV sharing)
    let boot_shares = rustas::api::router::load_shares_for_bootstrap();
    rustas::service::shares::ensure_apache_umask();
    rustas::service::shares::sync_share_configs(&boot_shares);
    // permission model bootstrap (idempotent): data group + setgid on data
    // trees, `nas` SMB account (persisted in the samba volume), 30-day trash
    rustas::service::shares::bootstrap_permissions();
    let _ = tokio::task::spawn_blocking(rustas::api::file::clean_old_trash);
    // monthly disk checkup: load last snapshot, re-probe SMART every 30 days.
    // Page views NEVER touch the disks — they only ever read the cache.
    rustas::api::monitor::spawn_disk_checkup_task();
    // re-arm trash purge every 24h (startup run alone would let bins grow
    // forever on always-on machines)
    tokio::spawn(async {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(24 * 3600)).await;
            let _ = tokio::task::spawn_blocking(rustas::api::file::clean_old_trash).await;
        }
    });

    // temperature ring-buffer sampler (12s tick, in-memory only, never persisted)
    tokio::spawn(rustas::api::monitor::temperature_task());
    // process tick sampler (5s tick, in-memory only, feeds /v1/processes)
    tokio::spawn(rustas::api::monitor::processes_task());
    // crash/recover monitor (30s tick; restore persisted history first)
    rustas::api::notify::init();
    tokio::spawn(rustas::api::notify::sampler_tick());

    let app: Router = build_router();
    let addr = "0.0.0.0:8084";

    tracing::info!("Rustas listening on {}", addr);

    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("bind failed");
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<std::net::SocketAddr>(),
    )
    .await
    .unwrap();
}