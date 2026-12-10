//! EPUB 2 and 3 into the book model.
//!
//! Sections follow the table of contents: every TOC target (a file, or an element id
//! inside one) starts a section. Without a usable TOC, each spine document is one.

use crate::builder::TextBuilder;
use crate::css;
use crate::heads;
use crate::rich;
use crate::{Error, finish_book, fnv64};
use scraper::{ElementRef, Html, Node};
use std::collections::{HashMap, HashSet};
use std::io::{Cursor, Read};
use typeset_model::{Block, Head, HeadLine, Kind, Meta, Section, SectionKind, percent_decode, style};

mod blocks;
mod images;
mod links;
mod package;
mod sections;
mod xhtml;

use images::*;
use links::*;
use sections::*;
use xhtml::*;

struct Zip<'a> {
    z: zip::ZipArchive<Cursor<&'a [u8]>>,
}

impl Zip<'_> {
    fn bytes(&mut self, path: &str) -> Option<Vec<u8>> {
        let name = if self.z.index_for_name(path).is_some() { path.to_string() } else { percent_decode(path) };
        let mut f = self.z.by_name(&name).ok()?;
        let mut out = Vec::with_capacity(f.size() as usize);
        f.read_to_end(&mut out).ok()?;
        Some(out)
    }

    fn text(&mut self, path: &str) -> Option<String> {
        let name = if self.z.index_for_name(path).is_some() { path.to_string() } else { percent_decode(path) };
        let mut f = self.z.by_name(&name).ok()?;
        let mut s = String::with_capacity(f.size() as usize);
        let mut bytes = Vec::with_capacity(f.size() as usize);
        f.read_to_end(&mut bytes).ok()?;
        match String::from_utf8(bytes) {
            Ok(t) => s.push_str(&t),
            Err(e) => s.push_str(&String::from_utf8_lossy(e.as_bytes())),
        }
        Some(s)
    }
}

const VOID: &[&str] =
    &["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"];

/// XHTML allows `<a id="x"/>`; an HTML parser reads that as an open tag that swallows
/// everything after it. Expands self-closing non-void tags to an explicit pair.
fn expand_self_closing(src: &str) -> std::borrow::Cow<'_, str> {
    if !src.contains("/>") {
        return src.into();
    }
    let b = src.as_bytes();
    let mut out = String::with_capacity(src.len() + 256);
    let mut last = 0;
    let mut i = 0;
    while i < b.len() {
        if b[i] != b'<' || i + 1 >= b.len() || !b[i + 1].is_ascii_alphabetic() {
            i += 1;
            continue;
        }
        // find the end of this tag, skipping quoted attribute values
        let mut j = i + 1;
        let mut quote = 0u8;
        while j < b.len() {
            let c = b[j];
            if quote != 0 {
                if c == quote {
                    quote = 0;
                }
            } else if c == b'"' || c == b'\'' {
                quote = c;
            } else if c == b'>' {
                break;
            }
            j += 1;
        }
        if j >= b.len() {
            break;
        }
        if b[j - 1] == b'/' {
            let name_end =
                (i + 1..j).find(|&k| !(b[k].is_ascii_alphanumeric() || b[k] == b':' || b[k] == b'-')).unwrap_or(j);
            let name = &src[i + 1..name_end];
            if !VOID.iter().any(|v| v.eq_ignore_ascii_case(name)) {
                out.push_str(&src[last..j - 1]);
                out.push_str("></");
                out.push_str(name);
                out.push('>');
                last = j + 1;
            }
        }
        i = j + 1;
    }
    out.push_str(&src[last..]);
    out.into()
}

/// Resolves `rel` against the directory of `base` (both zip paths).
fn resolve(base: &str, rel: &str) -> String {
    let rel = percent_decode(rel);
    let mut parts: Vec<&str> = base.split('/').collect();
    parts.pop();
    for seg in rel.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            s => parts.push(s),
        }
    }
    parts.join("/")
}

fn elements<'a>(doc: &'a Html, name: &'a str) -> impl Iterator<Item = ElementRef<'a>> + 'a {
    doc.root_element().descendent_elements().filter(move |e| e.value().name().eq_ignore_ascii_case(name))
}

/// Whether a shop's DRM locks the book: its encryption.xml enciphers more than fonts
/// (the IDPF's and Adobe's obfuscation of a font, for its licence, is not a lock), or it
/// carries Apple's (sinf.xml).
fn locked(z: &mut Zip) -> bool {
    if z.text("META-INF/sinf.xml").is_some() {
        return true;
    }
    let Some(enc) = z.text("META-INF/encryption.xml") else { return false };
    let d = Html::parse_document(&enc);
    let named =
        |e: &ElementRef, n: &str| e.value().name().rsplit(':').next().is_some_and(|l| l.eq_ignore_ascii_case(n));
    d.root_element().descendent_elements().filter(|e| named(e, "encrypteddata")).any(|e| {
        let alg = e
            .descendent_elements()
            .find(|m| named(m, "encryptionmethod"))
            .and_then(|m| m.attr("algorithm"))
            .unwrap_or("");
        !(alg.contains("idpf.org/2008/embedding") || alg.contains("ns.adobe.com/pdf/enc#RC"))
    })
}

fn text_of(e: ElementRef) -> String {
    e.text().collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ")
}

struct TocEntry {
    file: String,
    frag: Option<String>,
    label: String,
}

pub fn parse(bytes: &[u8]) -> Result<crate::Book, Error> {
    let z = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|_| Error::Unreadable("it is not a zip archive"))?;
    let mut z = Zip { z };
    let container = z.text("META-INF/container.xml").ok_or(Error::Unreadable("it has no META-INF/container.xml"))?;
    if locked(&mut z) {
        return Err(Error::Unreadable(
            "it is locked by the shop that sold it (DRM), and only books without DRM are read here",
        ));
    }
    let cdoc = Html::parse_document(&container);
    let opf_path = elements(&cdoc, "rootfile")
        .find_map(|e| e.attr("full-path").map(str::to_string))
        .ok_or(Error::Unreadable("its container names no package file"))?;
    let opf_src = z.text(&opf_path).ok_or(Error::Unreadable("its package file is missing"))?;
    let opf = Html::parse_document(&opf_src);
    let meta = package::meta(&opf);
    let manifest = package::manifest(&opf, &opf_path);
    let spine = package::spine(&opf, &manifest);
    let toc = package::toc(&mut z, &opf, &manifest, &spine);
    let mut ex = extract(&mut z, &spine, &toc);
    let raw = std::mem::take(&mut ex.sections);
    let mut sections = shape_sections(raw, &meta);
    if sections.is_empty() {
        return Err(Error::Empty);
    }
    let images = load_images(&mut z, &ex.images, &ex.rich, &mut sections);
    let notes = resolve_links(&mut sections, &mut ex);
    let cover = package::cover(&mut z, &opf, &manifest);
    let mut book = finish_book(bytes, meta, sections);
    book.cover = cover;
    book.notes = notes;
    book.images = images;
    book.leading = ex.leading();
    Ok(book)
}

/// The spine's documents walked in order into sections, each with the publisher's styles
/// it links and holds, and starting the sections its table of contents entries name (each
/// document one of its own when the book has no table of contents).
fn extract(z: &mut Zip, spine: &[String], toc: &[TocEntry]) -> Extractor {
    let mut ex = Extractor::default();
    let toc_by_file: HashMap<&str, Vec<&TocEntry>> = toc.iter().fold(HashMap::new(), |mut m, t| {
        m.entry(t.file.as_str()).or_default().push(t);
        m
    });
    let mut sheets: HashMap<String, css::Sheet> = HashMap::new();
    let mut raw_sheets: HashMap<String, Vec<(String, String)>> = HashMap::new();
    for path in spine {
        let Some(src) = z.text(path) else { continue };
        let doc = Html::parse_document(&expand_self_closing(&src));
        // the publisher's styles, as far as they hide text or style it (css.rs): the
        // sheets the document links, each read once, then its own <style> elements
        let mut own: Vec<css::Sheet> = Vec::new();
        let mut linked: Vec<String> = Vec::new();
        for l in elements(&doc, "link") {
            if l.attr("rel").is_some_and(|r| r.to_ascii_lowercase().contains("stylesheet"))
                && let Some(h) = l.attr("href")
            {
                let p = resolve(path, split_href(h).0);
                if !sheets.contains_key(&p) {
                    let parsed = z.text(&p).map(|t| css::parse_sheet(&t)).unwrap_or_default();
                    sheets.insert(p.clone(), parsed);
                }
                linked.push(p);
            }
        }
        for st in elements(&doc, "style") {
            own.push(css::parse_sheet(&st.text().collect::<String>()));
        }
        let all: Vec<&css::Sheet> = linked.iter().filter_map(|p| sheets.get(p)).chain(own.iter()).collect();
        css::set(css::cascade(&doc, &all));
        ex.rules = linked
            .iter()
            .flat_map(|p| {
                raw_sheets
                    .entry(p.clone())
                    .or_insert_with(|| z.text(p).map(|t| css::raw_rules(&t)).unwrap_or_default())
                    .clone()
            })
            .collect();
        for st in elements(&doc, "style") {
            ex.rules.extend(css::raw_rules(&st.text().collect::<String>()));
        }
        ex.file = fnv64(path.as_bytes());
        ex.ordinal = 0;
        ex.path = path.clone();
        ex.targets.clear();
        let body = elements(&doc, "body").next().unwrap_or(doc.root_element());
        // the document's own semantics: its body's, or its first section's
        ex.doc_matter = matter_of(&body)
            || body
                .descendants()
                .filter_map(ElementRef::wrap)
                .find(|e| matches!(e.value().name(), "section" | "article"))
                .is_some_and(|e| matter_of(&e));
        if let Some(es) = toc_by_file.get(path.as_str()) {
            for e in es {
                match &e.frag {
                    Some(f) => {
                        ex.targets.insert(f.clone(), e.label.clone());
                    }
                    None => ex.start_section(Some(e.label.clone()), ex.doc_matter),
                }
            }
        } else if toc.is_empty() {
            ex.start_section(None, ex.doc_matter);
        }
        ex.walk(body, Ctx::default());
        ex.flush_para(Ctx::default());
    }
    css::set(HashMap::new());
    ex
}

fn split_href(h: &str) -> (&str, Option<String>) {
    match h.split_once('#') {
        Some((f, frag)) => (f, if frag.is_empty() { None } else { Some(percent_decode(frag)) }),
        None => (h, None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn apparatus_by_semantics() {
        let doc = Html::parse_document(
            r#"<body><section epub:type="colophon">a</section><section role="doc-endnotes">b</section><section epub:type="preface">c</section><section epub:type="chapter">d</section><section epub:type="bodymatter">e</section></body>"#,
        );
        let got: Vec<bool> = elements(&doc, "section").map(|e| matter_of(&e)).collect();
        assert_eq!(got, [true, true, false, false, false]);
    }

    #[test]
    fn expands_self_closing() {
        assert_eq!(
            expand_self_closing(r#"<h2><a id="x"/>Hi<br/></h2><p a='/>'/>"#),
            r#"<h2><a id="x"></a>Hi<br/></h2><p a='/>'></p>"#
        );
    }

    #[test]
    fn resolves_paths() {
        assert_eq!(resolve("OEBPS/content.opf", "text/ch1.xhtml"), "OEBPS/text/ch1.xhtml");
        assert_eq!(resolve("OEBPS/text/nav.xhtml", "../ch%201.xhtml"), "OEBPS/ch 1.xhtml");
    }
}
