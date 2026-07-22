use keyring::Entry;

/// 凭证存取：用 OS 钥匙串（macOS Keychain）。
/// service 固定，user 用 provider id 区分。
/// 注意 keyring v4：删除用 delete_credential（不是 delete_password）。
const SERVICE: &str = "workplace-assistant";

pub fn save_key(provider: &str, key: &str) -> Result<(), String> {
    Entry::new(SERVICE, provider)
        .map_err(|e| e.to_string())?
        .set_password(key)
        .map_err(|e| e.to_string())
}

/// 读 key；未存返回 None（NoEntry 等错误一律视为未存）。
pub fn get_key(provider: &str) -> Result<Option<String>, String> {
    match Entry::new(SERVICE, provider)
        .map_err(|e| e.to_string())?
        .get_password()
    {
        Ok(k) => Ok(Some(k)),
        Err(_) => Ok(None),
    }
}

pub fn delete_key(provider: &str) -> Result<(), String> {
    match Entry::new(SERVICE, provider)
        .map_err(|e| e.to_string())?
        .delete_credential()
    {
        Ok(()) => Ok(()),
        // 不存在视为已删除
        Err(_) => Ok(()),
    }
}
