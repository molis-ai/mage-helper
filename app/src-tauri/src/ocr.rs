//! 图片/截图 → 文字，进入 Case material。
//! 离线 stub / 有 Key 时 vision 兼容接口；失败不毁 Case。

use crate::domain::Material;
use crate::llm::structured;
use crate::services::{add_case_material, new_id};
use crate::state::AppState;
use base64::Engine;
use serde_json::json;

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

fn decode_image_b64(b64: &str) -> Result<(Vec<u8>, String), String> {
    let t = b64.trim();
    let (mime, payload) = if let Some(rest) = t.strip_prefix("data:") {
        let mut parts = rest.splitn(2, ',');
        let meta = parts.next().unwrap_or("image/png;base64");
        let data = parts.next().unwrap_or("");
        let mime = meta
            .split(';')
            .next()
            .unwrap_or("image/png")
            .to_string();
        (mime, data)
    } else {
        ("image/png".into(), t)
    };
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(payload)
        .or_else(|_| base64::engine::general_purpose::STANDARD_NO_PAD.decode(payload))
        .map_err(|e| format!("base64 解码失败: {e}"))?;
    Ok((bytes, mime))
}

/// 构造 vision 请求体（OpenAI 兼容 image_url）；单测可断言 shape
pub fn build_vision_ocr_body(model: &str, data_url: &str) -> serde_json::Value {
    json!({
        "model": model,
        "temperature": 0.2,
        "max_tokens": 2000,
        "messages": [{
            "role": "user",
            "content": [
                {
                    "type": "text",
                    "text": "请识别图片中的全部可见文字（含聊天截图、文档、白板）。只输出识别出的正文，不要解释，不要 markdown 围栏。若几乎无字请回复「（未识别到文字）」。"
                },
                {
                    "type": "image_url",
                    "image_url": { "url": data_url }
                }
            ]
        }]
    })
}

/// 有 Key 时走 vision 兼容 chat；离线 stub 优先
pub async fn ocr_bytes_with_vision(
    state: &AppState,
    bytes: &[u8],
    mime: &str,
    provider: Option<&str>,
    model: Option<&str>,
) -> Result<String, String> {
    if let Ok(t) = ocr_bytes_offline(bytes) {
        return Ok(t);
    }
    // 纯图片 → vision
    let endpoint = structured::resolve_endpoint(provider, model)?;
    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
    let data_url = format!("data:{mime};base64,{b64}");
    let body = build_vision_ocr_body(&endpoint.model, &data_url);
    let url = {
        let b = endpoint.base_url.trim_end_matches('/');
        if b.ends_with("/chat/completions") {
            b.to_string()
        } else {
            format!("{b}/chat/completions")
        }
    };
    let resp = state
        .http
        .post(&url)
        .bearer_auth(&endpoint.api_key)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("视觉 OCR 请求失败: {e}"))?;
    if !resp.status().is_success() {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        return Err(format!(
            "视觉 OCR 失败 HTTP {status}：{}（可改用粘贴文字；事情与材料保留）",
            text.chars().take(200).collect::<String>()
        ));
    }
    let v: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("视觉 OCR 解析失败: {e}"))?;
    let content = v["choices"][0]["message"]["content"]
        .as_str()
        .or_else(|| {
            v["choices"][0]["message"]["content"]
                .as_array()
                .and_then(|arr| {
                    arr.iter()
                        .find_map(|p| p["text"].as_str().map(|s| s))
                })
        })
        .unwrap_or("")
        .trim()
        .to_string();
    if content.is_empty() || content.contains("未识别到文字") {
        return Err("视觉模型未识别到有效文字（可继续纯文字拆局）".into());
    }
    Ok(content)
}

/// 识别后写入 case 材料（离线路径；生产走 ocr_base64_to_case_smart）
#[cfg(test)]
pub fn ocr_to_case_material(case_id: &str, bytes: &[u8], source: &str) -> Result<crate::domain::Case, String> {
    let text = ocr_bytes_offline(bytes).map_err(|e| {
        format!("{e}（原事情与已有材料保留，可继续纯文字拆局）")
    })?;
    let mat = material_from_ocr_text(&text, source);
    add_case_material(case_id, mat)
}

/// 实用路径：离线 stub → 否则 vision → 写入材料
pub async fn ocr_base64_to_case_smart(
    state: &AppState,
    case_id: &str,
    b64: &str,
    source: &str,
    provider: Option<String>,
    model: Option<String>,
) -> Result<crate::domain::Case, String> {
    let (bytes, mime) = decode_image_b64(b64)?;
    let text = match ocr_bytes_offline(&bytes) {
        Ok(t) => t,
        Err(offline_err) => {
            match ocr_bytes_with_vision(
                state,
                &bytes,
                &mime,
                provider.as_deref(),
                model.as_deref(),
            )
            .await
            {
                Ok(t) => t,
                Err(vision_err) => {
                    return Err(format!(
                        "{offline_err}；{vision_err}（原事情与已有材料保留）"
                    ));
                }
            }
        }
    };
    let mat = material_from_ocr_text(&text, source);
    add_case_material(case_id, mat)
}

/// 极简 1×1 PNG（用于「出图/字节非空」类测试与占位）
#[cfg(test)]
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

    #[test]
    fn vision_body_shape_and_smart_stub() {
        let body = build_vision_ocr_body("gpt-test", "data:image/png;base64,AAA");
        assert_eq!(body["model"], "gpt-test");
        let content = body["messages"][0]["content"].as_array().unwrap();
        assert!(content.iter().any(|p| p["type"] == "image_url"));
        assert!(content.iter().any(|p| p["type"] == "text"));

        with_temp_data_dir(|| {
            let c = create_rescue_case("vision-ocr".into(), vec![], None).unwrap();
            let state = AppState::new();
            let b64 = base64::engine::general_purpose::STANDARD
                .encode(format!("{OCR_STUB_PREFIX}截图：客户要改期").as_bytes());
            let rt = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap();
            // FORCE_OFFLINE 下 stub 仍成功（不碰网络）
            let next = rt
                .block_on(ocr_base64_to_case_smart(
                    &state,
                    &c.id,
                    &b64,
                    "paste",
                    None,
                    None,
                ))
                .unwrap();
            assert!(next.materials.iter().any(|m| m.raw.contains("客户要改期")));
        });
    }
}
