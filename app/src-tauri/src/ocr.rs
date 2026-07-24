//! 图片/截图 → 文字，进入 Case material。
//! 失败不阻断纯文本拆局；无 Key 时给出明确错误。

use crate::domain::Material;
use crate::services::{add_case_material, new_id, now_iso};
use base64::Engine;

/// 测试/桩：UTF-8 文本前缀，表示「已识别」fixture
pub const OCR_STUB_PREFIX: &str = "MAGE_OCR_STUB\n";

/// 将识别结果整理成 material
pub fn material_from_ocr_text(text: &str, source: &str) -> Material {
    let body = text.trim();
    Material {
        id: new_id("mat-ocr"),
        kind: "ocr".into(),
        raw: format!("【图片识别·{source}】\n{body}"),
        parsed: Some(format!("ocr:{source}")),
        local_only: true,
    }
}

/// 纯函数：从字节尝试得到文字（不调网络）。
/// - 若整体是合法 UTF-8 且像文本 → 直接用
/// - 若以 OCR_STUB_PREFIX 开头 → 取后续为识别结果（单测用）
/// - 否则返回 Err（需 vision / 外部 OCR）
pub fn ocr_bytes_offline(bytes: &[u8]) -> Result<String, String> {
    if bytes.is_empty() {
        return Err("空图片".into());
    }
    // PNG/JPEG magic → 非离线可识别
    let is_png = bytes.starts_with(&[0x89, b'P', b'N', b'G']);
    let is_jpeg = bytes.starts_with(&[0xFF, 0xD8, 0xFF]);
    let is_gif = bytes.starts_with(b"GIF8");
    let is_webp = bytes.len() > 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP";

    if let Ok(s) = std::str::from_utf8(bytes) {
        let t = s.trim();
        if let Some(rest) = t.strip_prefix(OCR_STUB_PREFIX) {
            let r = rest.trim();
            if r.is_empty() {
                return Err("OCR stub 无正文".into());
            }
            return Ok(r.to_string());
        }
        // 纯文本误标为图片：多行或较长则接受
        if !is_png && !is_jpeg && !is_gif && !is_webp && !t.contains('\0') {
            let n = t.chars().count();
            if t.contains('\n') || n >= 12 {
                return Ok(t.to_string());
            }
        }
    }

    if is_png || is_jpeg || is_gif || is_webp {
        return Err(
            "图片需视觉模型识别：请在设置配置 API Key 后重试，或改用粘贴文字。".into(),
        );
    }
    Err("无法识别的图片数据".into())
}

/// 识别后写入 case 材料
pub fn ocr_to_case_material(case_id: &str, bytes: &[u8], source: &str) -> Result<crate::domain::Case, String> {
    let text = ocr_bytes_offline(bytes).map_err(|e| {
        format!("{e}（原事情与已有材料保留，可继续纯文字拆局）")
    })?;
    let mat = material_from_ocr_text(&text, source);
    add_case_material(case_id, mat)
}

/// base64 输入（FE 常用）
pub fn ocr_base64_to_case(
    case_id: &str,
    b64: &str,
    source: &str,
) -> Result<crate::domain::Case, String> {
    let cleaned = b64
        .trim()
        .strip_prefix("data:")
        .and_then(|s| s.split(',').nth(1))
        .unwrap_or(b64.trim());
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(cleaned)
        .or_else(|_| base64::engine::general_purpose::STANDARD_NO_PAD.decode(cleaned))
        .map_err(|e| format!("base64 解码失败: {e}"))?;
    ocr_to_case_material(case_id, &bytes, source)
}

/// 仅识别不入库（给 FE 预览）
pub fn ocr_base64_preview(b64: &str) -> Result<String, String> {
    let cleaned = b64
        .trim()
        .strip_prefix("data:")
        .and_then(|s| s.split(',').nth(1))
        .unwrap_or(b64.trim());
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(cleaned)
        .or_else(|_| base64::engine::general_purpose::STANDARD_NO_PAD.decode(cleaned))
        .map_err(|e| format!("base64 解码失败: {e}"))?;
    ocr_bytes_offline(&bytes)
}

/// 极简 1×1 PNG（用于「出图/字节非空」类测试与占位）
pub fn minimal_png_bytes() -> Vec<u8> {
    // 89-byte 1x1 transparent PNG
    vec![
        0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44,
        0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1F,
        0x15, 0xC4, 0x89, 0x00, 0x00, 0x00, 0x0A, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9C, 0x63, 0x00,
        0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00, 0x00, 0x00, 0x00, 0x49,
        0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
    ]
}

#[allow(dead_code)]
pub fn ocr_note_timestamp() -> String {
    now_iso()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::create_rescue_case;
    use crate::store::test_env::with_temp_data_dir;

    #[test]
    fn stub_and_png_paths() {
        let t = ocr_bytes_offline(format!("{OCR_STUB_PREFIX}老板催进度").as_bytes()).unwrap();
        assert!(t.contains("老板催进度"));
        let png = minimal_png_bytes();
        assert!(png.starts_with(&[0x89, b'P', b'N', b'G']));
        let err = ocr_bytes_offline(&png).unwrap_err();
        assert!(err.contains("视觉") || err.contains("Key") || err.contains("文字"), "{err}");
    }

    #[test]
    fn ocr_stub_to_case_material() {
        with_temp_data_dir(|| {
            let c = create_rescue_case("ocr测".into(), vec![], None).unwrap();
            let bytes = format!("{OCR_STUB_PREFIX}截图里写：周三前交付").into_bytes();
            let next = ocr_to_case_material(&c.id, &bytes, "drop").unwrap();
            assert!(next.materials.iter().any(|m| m.raw.contains("周三前交付")));
            // 失败路径不擦除 case
            let png = minimal_png_bytes();
            let e = ocr_to_case_material(&c.id, &png, "drop").unwrap_err();
            assert!(e.contains("保留") || e.contains("视觉"), "{e}");
            let still = crate::services::get_case(&c.id).unwrap();
            assert!(still.materials.iter().any(|m| m.raw.contains("周三前")));
        });
    }
}
