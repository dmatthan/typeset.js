//! An EPUB's package file: its metadata, its manifest, its spine, its table of contents
//! (EPUB 3's nav, else NCX) and its cover.

use super::{TocEntry, Zip, document, elements, expand_self_closing, resolve, split_href, text_of};
use scraper::{ElementRef, Html};
use std::collections::{HashMap, HashSet};
use typeset_model::Meta;

/// A file the manifest lists: where it is, what it is, what the package says of it.
pub(super) struct Item {
    pub(super) href: String,
    pub(super) media: String,
    pub(super) props: String,
}

/// The book's title, author, year and language (English when it names none); a title with
/// a short part after " / ", ": " or "; " is a title and its subtitle.
pub(super) fn meta(opf: &Html) -> Meta {
    let meta_of = |n: &str| elements(opf, n).map(text_of).find(|t| !t.is_empty()).unwrap_or_default();
    let mut meta = Meta {
        title: meta_of("dc:title"),
        author: meta_of("dc:creator"),
        year: meta_of("dc:date").chars().take(4).collect(),
        lang: meta_of("dc:language"),
        subtitle: String::new(),
    };
    if meta.lang.is_empty() {
        meta.lang = "en".into();
    }
    if let Some((t, sub)) =
        meta.title.split_once(" / ").or_else(|| meta.title.split_once(": ")).or_else(|| meta.title.split_once("; "))
        && !t.is_empty()
        && sub.len() < 80
    {
        let (t, sub) = (t.to_string(), sub.to_string());
        meta.title = t;
        meta.subtitle = sub;
    }
    meta
}

/// Whether the book's maker laid out its pages (EPUB 3's `rendition:layout`, or the older
/// `fixed-layout`). One page set so in a book that flows is read as the rest.
pub(super) fn fixed(opf: &Html) -> bool {
    elements(opf, "meta").any(|e| {
        // (a `meta` is empty in HTML, as which this is parsed: what it holds comes after it)
        let says = |v: &str| e.next_sibling().and_then(|n| n.value().as_text()).is_some_and(|t| t.trim() == v);
        (e.attr("property") == Some("rendition:layout") && says("pre-paginated"))
            || (e.attr("name") == Some("fixed-layout") && e.attr("content") == Some("true"))
    })
}

/// Whether the spine says its pages turn from right to left.
pub(super) fn rtl(opf: &Html) -> bool {
    elements(opf, "spine").any(|e| e.attr("page-progression-direction") == Some("rtl"))
}

/// The manifest's files by id, their paths resolved from the package file's.
pub(super) fn manifest(opf: &Html, opf_path: &str) -> HashMap<String, Item> {
    let mut manifest = HashMap::new();
    for e in elements(opf, "item") {
        if let (Some(id), Some(href)) = (e.attr("id"), e.attr("href")) {
            manifest.insert(
                id.to_string(),
                Item {
                    href: resolve(opf_path, href),
                    media: e.attr("media-type").unwrap_or("").to_string(),
                    props: e.attr("properties").unwrap_or("").to_string(),
                },
            );
        }
    }
    manifest
}

/// The spine's documents: those read in order, or (not `linear`) those it says are not.
pub(super) fn spine(opf: &Html, manifest: &HashMap<String, Item>, linear: bool) -> Vec<String> {
    elements(opf, "itemref")
        .filter(|e| (e.attr("linear") != Some("no")) == linear)
        .filter_map(|e| e.attr("idref"))
        .filter_map(|id| manifest.get(id))
        .filter(|m| m.media.contains("html") || m.media.contains("xml"))
        .map(|m| m.href.clone())
        .collect()
}

/// The table of contents: EPUB 3's nav, else NCX; only entries that point into the
/// spine, the first one per target (the sections come in the spine's order, each file's
/// entries with it).
pub(super) fn toc(z: &mut Zip, opf: &Html, manifest: &HashMap<String, Item>, spine: &[String]) -> Vec<TocEntry> {
    let mut toc = nav(z, manifest);
    if toc.is_empty() {
        toc = ncx(z, opf, manifest);
    }
    let in_spine: HashSet<&str> = spine.iter().map(String::as_str).collect();
    let mut seen = HashSet::new();
    toc.retain(|t| in_spine.contains(t.file.as_str()) && seen.insert((t.file.clone(), t.frag.clone())));
    toc
}

/// EPUB 3's table of contents: the nav document's toc nav (or its first), every link in it.
fn nav(z: &mut Zip, manifest: &HashMap<String, Item>) -> Vec<TocEntry> {
    let mut toc = Vec::new();
    if let Some(nav) = manifest.values().find(|m| m.props.split_whitespace().any(|p| p == "nav"))
        && let Some(src) = z.text(&nav.href)
    {
        let d = document(&expand_self_closing(&src));
        let navs: Vec<ElementRef> = elements(&d, "nav").collect();
        let toc_nav = navs
            .iter()
            .find(|n| n.attr("epub:type").or_else(|| n.attr("type")).unwrap_or("").contains("toc"))
            .or(navs.first());
        if let Some(n) = toc_nav {
            for a in n.descendent_elements().filter(|e| e.value().name() == "a") {
                if let Some(href) = a.attr("href") {
                    let (f, frag) = split_href(href);
                    toc.push(TocEntry { file: resolve(&nav.href, f), frag, label: text_of(a) });
                }
            }
        }
    }
    toc
}

/// EPUB 2's table of contents: the NCX the spine names (or the manifest's one), its
/// navigation points.
fn ncx(z: &mut Zip, opf: &Html, manifest: &HashMap<String, Item>) -> Vec<TocEntry> {
    let mut toc = Vec::new();
    let ncx = elements(opf, "spine")
        .find_map(|e| e.attr("toc"))
        .and_then(|id| manifest.get(id))
        .map(|m| m.href.clone())
        .or_else(|| manifest.values().find(|m| m.media == "application/x-dtbncx+xml").map(|m| m.href.clone()));
    if let Some(p) = ncx
        && let Some(src) = z.text(&p)
    {
        let d = document(&expand_self_closing(&src));
        for np in elements(&d, "navpoint") {
            let label = np.descendent_elements().find(|e| e.value().name() == "text").map(text_of).unwrap_or_default();
            if let Some(src) =
                np.descendent_elements().find(|e| e.value().name() == "content").and_then(|e| e.attr("src"))
            {
                let (f, frag) = split_href(src);
                toc.push(TocEntry { file: resolve(&p, f), frag, label });
            }
        }
    }
    toc
}

/// The cover: an item marked cover-image (EPUB 3), else the one <meta name="cover">
/// names; a picture (not SVG) under 8 MB.
pub(super) fn cover(z: &mut Zip, opf: &Html, manifest: &HashMap<String, Item>) -> Option<typeset_model::Cover> {
    let item = manifest.values().find(|m| m.props.split_whitespace().any(|p| p == "cover-image")).or_else(|| {
        elements(opf, "meta")
            .find(|e| e.attr("name") == Some("cover"))
            .and_then(|e| e.attr("content"))
            .and_then(|id| manifest.get(id))
    });
    item.filter(|m| m.media.starts_with("image/") && !m.media.contains("svg"))
        .and_then(|m| z.bytes(&m.href).map(|b| typeset_model::Cover { mime: m.media.clone(), bytes: b }))
        .filter(|c| c.bytes.len() < 8_000_000)
}
