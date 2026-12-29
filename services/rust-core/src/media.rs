use std::io::Cursor;

use axum::{
    body::Bytes,
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use image::{
    codecs::{gif::GifEncoder, jpeg::JpegEncoder, png::PngEncoder, webp::WebPEncoder},
    ExtendedColorType, Frame, ImageEncoder, ImageFormat, ImageReader, Limits,
};
use serde_json::json;
use sha2::{Digest, Sha256};

pub const MAX_IMAGE_BYTES: usize = 10 * 1024 * 1024; // 10 MB
pub const MAX_IMAGE_WIDTH: u32 = 8192;
pub const MAX_IMAGE_HEIGHT: u32 = 8192;
pub const MAX_DECODE_ALLOC_BYTES: u64 = 64 * 1024 * 1024; // 64 MB

#[derive(Debug)]
pub struct SanitizedImage {
    pub bytes: Vec<u8>,
    pub mime: &'static str,
    pub sha256_hex: String,
    pub width: u32,
    pub height: u32,
    pub blur_score: f64,
    pub is_blurry: bool,
    pub is_blank: bool,
    pub phash_hex: String,
}

/// Computes lightweight deterministic image quality signals directly from the decoded pixels:
/// - Laplacian variance on a small grayscale thumbnail (blur indicator)
/// - Grayscale stddev (blank/solid frame indicator)
/// - 64-bit average perceptual hash (duplicate photo detection)
fn compute_image_quality(img: &image::DynamicImage) -> (f64, bool, bool, String) {
    use image::imageops::FilterType;

    // 1. 8x8 average hash (aHash / pHash-lite)
    let small8 = img.resize_exact(8, 8, FilterType::Triangle).to_luma8();
    let pixels8 = small8.as_raw();
    let mean8: f64 = pixels8.iter().map(|&v| v as f64).sum::<f64>() / 64.0;
    let mut hash: u64 = 0;
    for (i, &v) in pixels8.iter().enumerate() {
        if (v as f64) >= mean8 {
            hash |= 1u64 << (63 - i);
        }
    }
    let phash_hex = format!("{hash:016x}");

    // 2. Grayscale stddev + Laplacian variance on <= 128x128 thumbnail
    let thumb = img.thumbnail(128, 128).to_luma8();
    let tw = thumb.width() as usize;
    let th = thumb.height() as usize;
    let raw = thumb.as_raw();
    if raw.is_empty() {
        return (0.0, true, true, phash_hex);
    }

    let n = raw.len() as f64;
    let mean = raw.iter().map(|&v| v as f64).sum::<f64>() / n;
    let var = raw
        .iter()
        .map(|&v| {
            let d = v as f64 - mean;
            d * d
        })
        .sum::<f64>()
        / n;
    let stddev = var.sqrt();
    let is_blank = stddev < 3.0;

    if tw < 3 || th < 3 {
        return (0.0, true, is_blank, phash_hex);
    }

    let mut lap_sum = 0.0_f64;
    let mut lap_sq_sum = 0.0_f64;
    let mut count = 0.0_f64;
    for y in 1..(th - 1) {
        for x in 1..(tw - 1) {
            let c = raw[y * tw + x] as f64;
            let n_up = raw[(y - 1) * tw + x] as f64;
            let n_dn = raw[(y + 1) * tw + x] as f64;
            let n_lt = raw[y * tw + (x - 1)] as f64;
            let n_rt = raw[y * tw + (x + 1)] as f64;
            let lap = n_up + n_dn + n_lt + n_rt - 4.0 * c;
            lap_sum += lap;
            lap_sq_sum += lap * lap;
            count += 1.0;
        }
    }
    let lap_mean = lap_sum / count;
    let blur_score = ((lap_sq_sum / count) - (lap_mean * lap_mean)).max(0.0);
    let rounded_blur = (blur_score * 100.0).round() / 100.0;
    let is_blurry = rounded_blur < 25.0;

    (rounded_blur, is_blurry, is_blank, phash_hex)
}

#[derive(Debug)]
pub enum MediaError {
    Empty,
    TooLarge,
    InvalidImage(String),
    EncodeFailed(String),
}

pub fn sanitize_image_bytes(input: &[u8]) -> Result<SanitizedImage, MediaError> {
    if input.is_empty() {
        return Err(MediaError::Empty);
    }
    if input.len() > MAX_IMAGE_BYTES {
        return Err(MediaError::TooLarge);
    }

    let format = image::guess_format(input)
        .map_err(|e| MediaError::InvalidImage(format!("Unrecognized image format: {e}")))?;

    if !matches!(
        format,
        ImageFormat::Jpeg | ImageFormat::Png | ImageFormat::WebP | ImageFormat::Gif
    ) {
        return Err(MediaError::InvalidImage(
            "Invalid image content. Please upload a valid JPEG, PNG, WebP, or GIF image."
                .to_string(),
        ));
    }

    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_IMAGE_WIDTH);
    limits.max_image_height = Some(MAX_IMAGE_HEIGHT);
    limits.max_alloc = Some(MAX_DECODE_ALLOC_BYTES);

    let mut reader = ImageReader::with_format(Cursor::new(input), format);
    reader.limits(limits);

    // Decoding into a raw pixel buffer drops all EXIF, GPS, IPTC, XMP, comments, and trailing polyglot bytes.
    let img = reader
        .decode()
        .map_err(|e| MediaError::InvalidImage(format!("Invalid or unsafe image payload: {e}")))?;

    let width = img.width();
    let height = img.height();

    if width == 0 || height == 0 || width > MAX_IMAGE_WIDTH || height > MAX_IMAGE_HEIGHT {
        return Err(MediaError::InvalidImage(format!(
            "Image dimensions {width}x{height} exceed allowed limits."
        )));
    }

    let mut out = Vec::new();
    let mime: &'static str;

    match format {
        ImageFormat::Jpeg => {
            let rgb = img.to_rgb8();
            let encoder = JpegEncoder::new_with_quality(&mut out, 88);
            encoder
                .write_image(rgb.as_raw(), width, height, ExtendedColorType::Rgb8)
                .map_err(|e| MediaError::EncodeFailed(e.to_string()))?;
            mime = "image/jpeg";
        }
        ImageFormat::Png => {
            let rgba = img.to_rgba8();
            let encoder = PngEncoder::new(&mut out);
            encoder
                .write_image(rgba.as_raw(), width, height, ExtendedColorType::Rgba8)
                .map_err(|e| MediaError::EncodeFailed(e.to_string()))?;
            mime = "image/png";
        }
        ImageFormat::WebP => {
            let rgba = img.to_rgba8();
            let encoder = WebPEncoder::new_lossless(&mut out);
            if encoder
                .encode(rgba.as_raw(), width, height, ExtendedColorType::Rgba8)
                .is_ok()
            {
                mime = "image/webp";
            } else {
                out.clear();
                let png_encoder = PngEncoder::new(&mut out);
                png_encoder
                    .write_image(rgba.as_raw(), width, height, ExtendedColorType::Rgba8)
                    .map_err(|e| MediaError::EncodeFailed(e.to_string()))?;
                mime = "image/png";
            }
        }
        ImageFormat::Gif => {
            let rgba = img.to_rgba8();
            let mut encoder = GifEncoder::new(&mut out);
            encoder
                .encode_frame(Frame::new(rgba))
                .map_err(|e| MediaError::EncodeFailed(e.to_string()))?;
            mime = "image/gif";
        }
        _ => unreachable!(),
    }

    let (blur_score, is_blurry, is_blank, phash_hex) = compute_image_quality(&img);

    let sha256_hex = hex::encode(Sha256::digest(&out));

    Ok(SanitizedImage {
        bytes: out,
        mime,
        sha256_hex,
        width,
        height,
        blur_score,
        is_blurry,
        is_blank,
        phash_hex,
    })
}

pub async fn sanitize_handler(body: Bytes) -> Response {
    let input = body.to_vec();
    let result = tokio::task::spawn_blocking(move || sanitize_image_bytes(&input)).await;

    match result {
        Ok(Ok(sanitized)) => {
            let mut headers = HeaderMap::new();
            headers.insert(header::CONTENT_TYPE, HeaderValue::from_static(sanitized.mime));
            headers.insert(
                "x-sanitized-mime",
                HeaderValue::from_static(sanitized.mime),
            );
            if let Ok(v) = HeaderValue::from_str(&sanitized.sha256_hex) {
                headers.insert("x-content-sha256", v);
            }
            if let Ok(v) = HeaderValue::from_str(&sanitized.width.to_string()) {
                headers.insert("x-image-width", v);
            }
            if let Ok(v) = HeaderValue::from_str(&sanitized.height.to_string()) {
                headers.insert("x-image-height", v);
            }
            headers.insert("x-metadata-stripped", HeaderValue::from_static("true"));
            if let Ok(v) = HeaderValue::from_str(&format!("{:.2}", sanitized.blur_score)) {
                headers.insert("x-image-blur-score", v);
            }
            headers.insert(
                "x-image-is-blurry",
                HeaderValue::from_static(if sanitized.is_blurry { "true" } else { "false" }),
            );
            headers.insert(
                "x-image-is-blank",
                HeaderValue::from_static(if sanitized.is_blank { "true" } else { "false" }),
            );
            if let Ok(v) = HeaderValue::from_str(&sanitized.phash_hex) {
                headers.insert("x-image-phash", v);
            }
            (StatusCode::OK, headers, sanitized.bytes).into_response()
        }
        Ok(Err(MediaError::Empty)) => (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Uploaded file is empty." })),
        )
            .into_response(),
        Ok(Err(MediaError::TooLarge)) => (
            StatusCode::PAYLOAD_TOO_LARGE,
            Json(json!({ "error": "File too large. Maximum size is 10MB." })),
        )
            .into_response(),
        Ok(Err(MediaError::InvalidImage(msg))) => (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": msg })),
        )
            .into_response(),
        Ok(Err(MediaError::EncodeFailed(msg))) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Failed to re-encode image: {msg}") })),
        )
            .into_response(),
        Err(join_err) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Image worker error: {join_err}") })),
        )
            .into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgb, RgbImage, Rgba, RgbaImage};

    #[test]
    fn strips_exif_from_jpeg_and_keeps_valid_image() {
        let mut img = RgbImage::new(8, 8);
        for pixel in img.pixels_mut() {
            *pixel = Rgb([120, 45, 200]);
        }
        let mut raw_jpeg = Vec::new();
        JpegEncoder::new_with_quality(&mut raw_jpeg, 90)
            .write_image(img.as_raw(), 8, 8, ExtendedColorType::Rgb8)
            .unwrap();

        // Inject synthetic EXIF APP1 marker right after SOI (FF D8)
        let exif_payload = b"Exif\0\0GPS_SECRET_21.1458_79.0882";
        let seg_len = (exif_payload.len() + 2) as u16;
        let mut jpeg_with_exif = Vec::new();
        jpeg_with_exif.extend_from_slice(&raw_jpeg[..2]);
        jpeg_with_exif.extend_from_slice(&[0xFF, 0xE1]);
        jpeg_with_exif.extend_from_slice(&seg_len.to_be_bytes());
        jpeg_with_exif.extend_from_slice(exif_payload);
        jpeg_with_exif.extend_from_slice(&raw_jpeg[2..]);

        // Also append trailing polyglot payload
        jpeg_with_exif.extend_from_slice(b"<script>alert(1)</script>");

        let sanitized = sanitize_image_bytes(&jpeg_with_exif).unwrap();
        assert_eq!(sanitized.mime, "image/jpeg");
        assert_eq!(sanitized.width, 8);
        assert_eq!(sanitized.height, 8);
        assert!(!sanitized.bytes.windows(10).any(|w| w == b"GPS_SECRET"));
        assert!(!sanitized.bytes.windows(8).any(|w| w == b"<script>"));
        assert_eq!(sanitized.sha256_hex.len(), 64);

        // Verify output decodes cleanly
        let decoded = image::load_from_memory(&sanitized.bytes).unwrap();
        assert_eq!(decoded.width(), 8);
        assert_eq!(decoded.height(), 8);
    }

    #[test]
    fn sanitizes_png_and_drops_trailing_bytes() {
        let mut img = RgbaImage::new(4, 4);
        for pixel in img.pixels_mut() {
            *pixel = Rgba([10, 200, 30, 255]);
        }
        let mut raw_png = Vec::new();
        PngEncoder::new(&mut raw_png)
            .write_image(img.as_raw(), 4, 4, ExtendedColorType::Rgba8)
            .unwrap();
        raw_png.extend_from_slice(b"TRAILING_POLYGLOT_DATA");

        let sanitized = sanitize_image_bytes(&raw_png).unwrap();
        assert_eq!(sanitized.mime, "image/png");
        assert!(!sanitized
            .bytes
            .windows(17)
            .any(|w| w == b"TRAILING_POLYGLOT"));
    }

    #[test]
    fn rejects_empty_and_fake_images() {
        assert!(matches!(sanitize_image_bytes(&[]), Err(MediaError::Empty)));
        assert!(matches!(
            sanitize_image_bytes(b"MZ-fake-executable-payload"),
            Err(MediaError::InvalidImage(_))
        ));
        assert!(matches!(
            sanitize_image_bytes(b"<html>not an image</html>"),
            Err(MediaError::InvalidImage(_))
        ));
    }

    #[test]
    fn verify_repair_flags_exact_reuse_crop_gps_mismatch_and_missing_exif_uncertainty() {
        let mut before = RgbImage::new(64, 64);
        for (x, y, p) in before.enumerate_pixels_mut() {
            *p = Rgb([(x * 4) as u8, (y * 4) as u8, (((x + y) * 2) % 255) as u8]);
        }
        let mut before_png = Vec::new();
        PngEncoder::new(&mut before_png)
            .write_image(before.as_raw(), 64, 64, ExtendedColorType::Rgb8)
            .unwrap();

        // 1. Exact reuse -> SUSPICIOUS_EVIDENCE
        let reuse = evaluate_repair_verification(&VerifyRepairRequest {
            before_base64: Some(base64_encode_std(&before_png)),
            after_base64: base64_encode_std(&before_png),
            known_sha256s: vec![],
            known_phashes: vec![],
            report_lat: Some(21.1458),
            report_lng: Some(79.0882),
            capture_lat: Some(21.1458),
            capture_lng: Some(79.0882),
            exif_present: true,
        })
        .unwrap();
        assert_eq!(reuse.status, "SUSPICIOUS_EVIDENCE");
        assert!(reuse.exact_reuse_detected);

        // 2. Different plausible repair with missing EXIF -> NOT fraud! INSUFFICIENT_EVIDENCE / PLAUSIBLE uncertainty
        let mut after = RgbImage::new(64, 64);
        for (x, y, p) in after.enumerate_pixels_mut() {
            *p = Rgb([200u8.saturating_sub((x * 2) as u8), (y * 3) as u8, 40]);
        }
        let mut after_png = Vec::new();
        PngEncoder::new(&mut after_png)
            .write_image(after.as_raw(), 64, 64, ExtendedColorType::Rgb8)
            .unwrap();
        let no_exif = evaluate_repair_verification(&VerifyRepairRequest {
            before_base64: Some(base64_encode_std(&before_png)),
            after_base64: base64_encode_std(&after_png),
            known_sha256s: vec![],
            known_phashes: vec![],
            report_lat: Some(21.1458),
            report_lng: Some(79.0882),
            capture_lat: None,
            capture_lng: None,
            exif_present: false,
        })
        .unwrap();
        assert_ne!(no_exif.status, "SUSPICIOUS_EVIDENCE");
        assert!(!no_exif.missing_evidence.is_empty());

        // 3. Far GPS -> LOCATION_MISMATCH
        let far_gps = evaluate_repair_verification(&VerifyRepairRequest {
            before_base64: Some(base64_encode_std(&before_png)),
            after_base64: base64_encode_std(&after_png),
            known_sha256s: vec![],
            known_phashes: vec![],
            report_lat: Some(21.1458),
            report_lng: Some(79.0882),
            capture_lat: Some(21.25),
            capture_lng: Some(79.20),
            exif_present: true,
        })
        .unwrap();
        assert_eq!(far_gps.status, "LOCATION_MISMATCH");
        assert!(far_gps.distance_meters.unwrap() > 1000.0);
    }
}

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine as _;
use serde::{Deserialize, Serialize};

#[cfg(test)]
fn base64_encode_std(bytes: &[u8]) -> String {
    B64.encode(bytes)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifyRepairRequest {
    #[serde(default)]
    pub before_base64: Option<String>,
    pub after_base64: String,
    #[serde(default)]
    pub known_sha256s: Vec<String>,
    #[serde(default)]
    pub known_phashes: Vec<String>,
    #[serde(default)]
    pub report_lat: Option<f64>,
    #[serde(default)]
    pub report_lng: Option<f64>,
    #[serde(default)]
    pub capture_lat: Option<f64>,
    #[serde(default)]
    pub capture_lng: Option<f64>,
    #[serde(default)]
    pub exif_present: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifyRepairResponse {
    pub status: &'static str,
    pub after_sha256: String,
    pub after_phash: String,
    pub exact_reuse_detected: bool,
    pub crop_similarity_detected: bool,
    pub min_phash_distance: Option<u32>,
    pub distance_meters: Option<f64>,
    pub blur_score: f64,
    pub is_blurry: bool,
    pub is_blank: bool,
    pub visible_changes: Vec<String>,
    pub matching_info: Vec<String>,
    pub suspicious_info: Vec<String>,
    pub missing_evidence: Vec<String>,
    pub uncertainty: Vec<String>,
    pub recommended_next_action: String,
}

fn ahash_u64(img: &image::DynamicImage) -> u64 {
    use image::imageops::FilterType;
    let small = img.resize_exact(8, 8, FilterType::Triangle).to_luma8();
    let px = small.as_raw();
    let mean: f64 = px.iter().map(|&v| v as f64).sum::<f64>() / 64.0;
    let mut h = 0u64;
    for (i, &v) in px.iter().enumerate() {
        if (v as f64) >= mean {
            h |= 1u64 << (63 - i);
        }
    }
    h
}

fn region_hashes(img: &image::DynamicImage) -> Vec<u64> {
    let w = img.width();
    let h = img.height();
    let mut out = vec![ahash_u64(img)];
    if w >= 16 && h >= 16 {
        let cw = (w * 3) / 4;
        let ch = (h * 3) / 4;
        let dx = w - cw;
        let dy = h - ch;
        for (ox, oy) in [(0, 0), (dx, 0), (0, dy), (dx, dy), (dx / 2, dy / 2)] {
            out.push(ahash_u64(&img.crop_imm(ox, oy, cw, ch)));
        }
    }
    out
}

fn hamming(a: u64, b: u64) -> u32 {
    (a ^ b).count_ones()
}

pub fn evaluate_repair_verification(
    req: &VerifyRepairRequest,
) -> Result<VerifyRepairResponse, MediaError> {
    let after_bytes = B64
        .decode(req.after_base64.trim())
        .map_err(|_| MediaError::InvalidImage("Invalid base64 after-image".to_string()))?;
    let after_sanitized = sanitize_image_bytes(&after_bytes)?;
    let after_img = image::load_from_memory(&after_sanitized.bytes)
        .map_err(|e| MediaError::InvalidImage(e.to_string()))?;
    let after_hash = ahash_u64(&after_img);
    let after_regions = region_hashes(&after_img);

    let mut exact_reuse = req
        .known_sha256s
        .iter()
        .any(|h| h.eq_ignore_ascii_case(&after_sanitized.sha256_hex));
    let mut crop_similarity = false;
    let mut min_dist: Option<u32> = None;

    let mut visible_changes = Vec::new();
    let mut matching_info = Vec::new();
    let mut suspicious_info = Vec::new();
    let mut missing_evidence = Vec::new();
    let mut uncertainty = Vec::new();

    if exact_reuse {
        suspicious_info.push("After-repair photo matches a previously submitted image SHA-256 hash exactly.".to_string());
    }

    for kh in &req.known_phashes {
        if let Ok(parsed) = u64::from_str_radix(kh.trim(), 16) {
            let d = hamming(after_hash, parsed);
            min_dist = Some(min_dist.map_or(d, |cur| cur.min(d)));
            if d <= 4 {
                crop_similarity = true;
                suspicious_info.push(format!("High perceptual similarity (Hamming distance {d}) to a previously uploaded image."));
            }
        }
    }

    if let Some(ref b64_before) = req.before_base64 {
        if let Ok(before_bytes) = B64.decode(b64_before.trim()) {
            if let Ok(before_san) = sanitize_image_bytes(&before_bytes) {
                if before_san.sha256_hex == after_sanitized.sha256_hex {
                    exact_reuse = true;
                    suspicious_info.push("After-repair photo is byte-for-byte identical to the before-repair photo.".to_string());
                } else if let Ok(before_img) = image::load_from_memory(&before_san.bytes) {
                    let b_hash = ahash_u64(&before_img);
                    let direct_d = hamming(b_hash, after_hash);
                    min_dist = Some(min_dist.map_or(direct_d, |cur| cur.min(direct_d)));
                    if direct_d <= 3 {
                        crop_similarity = true;
                        suspicious_info.push(format!("After photo is nearly identical to the before photo (pHash distance {direct_d})."));
                    } else if direct_d >= 12 {
                        visible_changes.push(format!("Noticeable visual change detected between before and after images (pHash distance {direct_d})."));
                    } else {
                        uncertainty.push(format!("Moderate visual similarity (pHash distance {direct_d}); similar surroundings do not alone prove reuse."));
                    }

                    // 5-region cropped reuse check
                    for br in region_hashes(&before_img) {
                        for ar in &after_regions {
                            if br != b_hash && *ar != after_hash {
                                let cd = hamming(br, *ar);
                                if cd <= 2 && direct_d <= 8 {
                                    crop_similarity = true;
                                }
                            }
                        }
                    }
                    if crop_similarity && direct_d > 3 {
                        suspicious_info.push("Possible cropped/reframed reuse of before-repair photo detected.".to_string());
                    }
                }
            }
        }
    } else {
        missing_evidence.push("No original before-repair photo available for direct comparison.".to_string());
    }

    let mut distance_meters: Option<f64> = None;
    let mut gps_mismatch = false;
    match (req.report_lat, req.report_lng, req.capture_lat, req.capture_lng) {
        (Some(rlat), Some(rlng), Some(clat), Some(clng)) => {
            let d = crate::geo::haversine_distance(rlat, rlng, clat, clng);
            distance_meters = Some((d * 10.0).round() / 10.0);
            if d > 300.0 {
                gps_mismatch = true;
                suspicious_info.push(format!("After-repair capture coordinates are {d:.0}m away from reported grievance location (>300m threshold)."));
            } else {
                matching_info.push(format!("Capture GPS consistent with reported site ({d:.0}m away)."));
            }
        }
        _ => {
            missing_evidence.push("Capture GPS coordinates missing; location consistency could not be verified.".to_string());
        }
    }

    if !req.exif_present {
        missing_evidence.push("Image metadata (EXIF) absent; note that missing metadata is treated as uncertainty, not fraud.".to_string());
        uncertainty.push("Cannot confirm capture timestamp from file metadata.".to_string());
    }

    if after_sanitized.is_blank || after_sanitized.is_blurry {
        missing_evidence.push("Submitted after-repair image is blurry or blank.".to_string());
    } else {
        matching_info.push(format!("Image sharpness OK (blur score {:.1}).", after_sanitized.blur_score));
    }

    let status = if exact_reuse || crop_similarity {
        "SUSPICIOUS_EVIDENCE"
    } else if gps_mismatch {
        "LOCATION_MISMATCH"
    } else if after_sanitized.is_blank || after_sanitized.is_blurry {
        "INSUFFICIENT_EVIDENCE"
    } else if !missing_evidence.is_empty() && req.before_base64.is_none() {
        "INSUFFICIENT_EVIDENCE"
    } else if !visible_changes.is_empty() && !gps_mismatch {
        "PLAUSIBLE_REPAIR"
    } else {
        "HUMAN_REVIEW_REQUIRED"
    };

    let recommended_next_action = match status {
        "SUSPICIOUS_EVIDENCE" => "Hold closure and route to Admin human review; request fresh on-site photo.",
        "LOCATION_MISMATCH" => "Confirm site coordinates with field officer before approving repair.",
        "INSUFFICIENT_EVIDENCE" => "Request clearer after-repair photo or supporting before/location evidence.",
        "PLAUSIBLE_REPAIR" => "Automated checks look plausible; Admin human sign-off is still required before closing.",
        _ => "Manual human review required to verify repair completion.",
    }
    .to_string();

    Ok(VerifyRepairResponse {
        status,
        after_sha256: after_sanitized.sha256_hex,
        after_phash: after_sanitized.phash_hex,
        exact_reuse_detected: exact_reuse,
        crop_similarity_detected: crop_similarity,
        min_phash_distance: min_dist,
        distance_meters,
        blur_score: after_sanitized.blur_score,
        is_blurry: after_sanitized.is_blurry,
        is_blank: after_sanitized.is_blank,
        visible_changes,
        matching_info,
        suspicious_info,
        missing_evidence,
        uncertainty,
        recommended_next_action,
    })
}

pub async fn verify_repair_handler(
    Json(req): Json<VerifyRepairRequest>,
) -> (StatusCode, Json<serde_json::Value>) {
    match evaluate_repair_verification(&req) {
        Ok(res) => (StatusCode::OK, Json(json!(res))),
        Err(err) => (StatusCode::BAD_REQUEST, Json(json!({ "error": format!("{err:?}") }))),
    }
}
