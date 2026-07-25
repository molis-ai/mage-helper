//! 本机真 Key + 真 IM 烟测 CLI。
//! 用法：`cargo run --bin smoke_key_im` 或 `app/scripts/smoke-key-im.sh`
//! 退出码：0 = 全 skip 或至少部分真实成功；1 = 有凭证但探测失败。

fn main() {
    let report = app_lib::run_smoke_blocking();
    report.print_human();
    if report.hard_fail {
        std::process::exit(1);
    }
    // 全 skip 也 exit 0，但 stdout 含 SMOKE_SKIP / 缺少凭证，不冒充业务成功
    std::process::exit(0);
}
