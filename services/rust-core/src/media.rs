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
}
