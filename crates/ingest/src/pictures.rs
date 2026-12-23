//! What a picture's own bytes say of it, whatever kind of file it came in.

/// The most a picture may hold, in bytes.
pub(crate) const LIMIT: usize = 20_000_000;

/// A picture's type and its size in pixels: of the types a browser shows, and not too large.
pub(crate) fn measured(bytes: &[u8]) -> Option<(&'static str, f32, f32)> {
    if bytes.len() > LIMIT {
        return None;
    }
    let mime = match imagesize::image_type(bytes).ok()? {
        imagesize::ImageType::Png => "image/png",
        imagesize::ImageType::Jpeg => "image/jpeg",
        imagesize::ImageType::Gif => "image/gif",
        imagesize::ImageType::Webp => "image/webp",
        _ => return None,
    };
    let d = imagesize::blob_size(bytes).ok()?;
    Some((mime, d.width as f32, d.height as f32))
}

/// A picture to be shown `w` by `h` CSS px: none for a mere icon.
pub(crate) fn shown(mime: &str, w: f32, h: f32, alt: String, bytes: Vec<u8>) -> Option<typeset_model::Image> {
    let (w, h) = (w.round() as u32, h.round() as u32);
    (w >= 24 && h >= 24).then(|| typeset_model::Image { mime: mime.into(), w, h, alt, bytes })
}
