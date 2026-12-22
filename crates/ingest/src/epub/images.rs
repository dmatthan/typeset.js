//! The images an EPUB's text met: read, measured, and those too small to show left out.
use super::*;

/// Reads and measures the images the walk met. Ones that cannot be shown, or are mere
/// icons (Gutenberg's "enlarge" buttons, ornaments under 24 px), lose their blocks.
pub(super) fn load_images(
    z: &mut Zip,
    found: &[(String, String, f32)],
    rich: &[String],
    sections: &mut [Section],
) -> Vec<typeset_model::Image> {
    // only images whose blocks survived shaping (a dropped title page takes its art along)
    let used: HashSet<u32> = sections.iter().flat_map(|s| &s.blocks).filter_map(|b| b.image).collect();
    let mut out: Vec<typeset_model::Image> = Vec::new();
    let mut remap: Vec<Option<u32>> = Vec::with_capacity(found.len());
    for (i, (path, alt, density)) in found.iter().enumerate() {
        let img = (|| {
            if !used.contains(&(i as u32)) {
                return None;
            }
            if let Some(n) = path.strip_prefix("rich:").and_then(|n| n.parse::<usize>().ok()) {
                return Some(rich_image(alt, rich.get(n)?.clone()));
            }
            if path.to_ascii_lowercase().contains("enlarge") {
                return None;
            }
            let bytes = z.bytes(path)?;
            if bytes.len() > 20_000_000 {
                return None;
            }
            if let Some(xhtml) = drawing(&bytes) {
                return Some(rich_image(alt, xhtml));
            }
            let mime = match imagesize::image_type(&bytes).ok()? {
                imagesize::ImageType::Png => "image/png",
                imagesize::ImageType::Jpeg => "image/jpeg",
                imagesize::ImageType::Gif => "image/gif",
                imagesize::ImageType::Webp => "image/webp",
                _ => return None,
            };
            let d = imagesize::blob_size(&bytes).ok()?;
            let (w, h) = ((d.width as f32 / density).round() as u32, (d.height as f32 / density).round() as u32);
            if w < 24 || h < 24 {
                return None;
            }
            // Gutenberg names images by number and repeats it as their description
            let alt = if alt.chars().all(|c| c.is_ascii_digit() || c.is_whitespace() || c == '_') {
                String::new()
            } else {
                alt.clone()
            };
            Some(typeset_model::Image { mime: mime.into(), w, h, alt, bytes })
        })();
        remap.push(img.map(|i| {
            out.push(i);
            out.len() as u32 - 1
        }));
    }
    for sec in sections.iter_mut() {
        sec.blocks.retain_mut(|b| match b.image {
            Some(i) => match remap.get(i as usize).copied().flatten() {
                Some(j) => {
                    b.image = Some(j);
                    true
                }
                None => false,
            },
            None => b.kind != Kind::Image,
        });
    }
    out
}

/// A rich block: its XHTML, its size not known until a browser draws it.
fn rich_image(alt: &str, xhtml: String) -> typeset_model::Image {
    typeset_model::Image { mime: typeset_model::RICH.into(), w: 0, h: 0, alt: alt.into(), bytes: xhtml.into_bytes() }
}

/// An SVG file as a rich block, so that it holds only what draws and is inked for the paper
/// it is on, as a drawing in the text is. None for what is no SVG, or only frames a picture,
/// or is an icon.
fn drawing(bytes: &[u8]) -> Option<String> {
    let text = std::str::from_utf8(bytes).ok().filter(|t| t.contains("<svg"))?;
    let doc = Html::parse_fragment(text);
    let svg = elements(&doc, "svg").next().filter(rich::is_figure_svg)?;
    let px = |n: &str| svg.attr(n).and_then(|v| v.trim().trim_end_matches("px").parse::<f32>().ok());
    if [px("width"), px("height")].into_iter().flatten().any(|v| v < 24.0) {
        return None;
    }
    let rules: Vec<_> = elements(&doc, "style").flat_map(|s| css::raw_rules(&s.text().collect::<String>())).collect();
    Some(rich::fragment(&svg, &rules))
}
