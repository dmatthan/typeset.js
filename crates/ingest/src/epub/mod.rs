//! EPUB 2 and 3 into the book model.
//!
//! Sections follow the table of contents: every TOC target (a file, or an element id
//! inside one) starts a section. Without a usable TOC, each spine document is one.

use crate::builder::TextBuilder;
use crate::heads;
use crate::{Error, finish_book, percent_decode, resolve};
use ego_tree::{NodeId, NodeRef};
use scraper::{ElementRef, Html, Node};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{Cursor, Read};
use typeset_model::{Block, Head, HeadLine, Kind, Meta, Section, SectionKind, style};

mod blocks;
mod css;
mod images;
mod links;
mod list;
mod math;
mod package;
mod rich;
mod sections;
mod source;
mod state;
mod xhtml;

use images::*;
use links::*;
use list::Lists;
use sections::*;
use state::*;
use xhtml::*;

/// The most a book's files may unpack to, all told.
const BOOK_LIMIT: u64 = 1 << 30;

struct Zip<'a> {
    z: zip::ZipArchive<Cursor<&'a [u8]>>,
    /// What is left of `BOOK_LIMIT`, and whether a file went past it, or its own limit.
    left: u64,
    over: bool,
}

impl Zip<'_> {
    fn bytes(&mut self, path: &str) -> Option<Vec<u8>> {
        self.unpack(path, crate::FILE_LIMIT)
    }

    fn unpack(&mut self, path: &str, most: u64) -> Option<Vec<u8>> {
        let name = if self.z.index_for_name(path).is_some() { path.to_string() } else { percent_decode(path) };
        let most = most.min(self.left);
        let mut out = Vec::new();
        self.z.by_name(&name).ok()?.take(most + 1).read_to_end(&mut out).ok()?;
        self.over |= out.len() as u64 > most;
        self.left = self.left.saturating_sub(out.len() as u64);
        (!self.over).then_some(out)
    }

    /// A file as text: UTF-8, UTF-16 by its mark, or an older book's Latin-1 (`text::decode`).
    fn text(&mut self, path: &str) -> Option<String> {
        let b = self.unpack(path, crate::TEXT_LIMIT)?;
        // (nearly every one is UTF-8, and is not copied to be read as it)
        match String::from_utf8(b) {
            Ok(s) => Some(match s.strip_prefix('\u{feff}') {
                Some(rest) => rest.to_string(),
                None => s,
            }),
            Err(e) => {
                let b = e.into_bytes();
                Some(crate::text::decode(&b).unwrap_or_else(|| String::from_utf8_lossy(&b).into_owned()))
            }
        }
    }
}

const VOID: &[&str] =
    &["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"];

/// XHTML allows `<a id="x"/>`; an HTML parser reads that as an open tag that swallows
/// everything after it. Expands self-closing non-void tags to an explicit pair.
fn expand_self_closing(src: &str) -> std::borrow::Cow<'_, str> {
    let b = src.as_bytes();
    let mut out = String::new();
    let mut last = 0;
    let mut i = 0;
    while let Some(tag) = src[i..].find('<') {
        i += tag;
        if !b.get(i + 1).is_some_and(u8::is_ascii_alphabetic) {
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
    if last == 0 {
        return src.into();
    }
    out.push_str(&src[last..]);
    out.into()
}

/// The most levels of elements kept of a page or a drawing. The functions that read one call
/// themselves for each level, and running out of stack ends the engine.
const DEEPEST: usize = 256;

fn document(src: &str) -> Html {
    flattened(Html::parse_document(src))
}

/// Moves what is nested deeper than `DEEPEST` up to that level, in the same order, as browsers do
/// (Blink at 512).
fn flattened(mut doc: Html) -> Html {
    let mut below = vec![(doc.tree.root().id(), 0)];
    while let Some((id, depth)) = below.pop() {
        let mut next = doc.tree.get(id).and_then(|n| n.first_child()).map(|c| c.id());
        while let Some(child) = next {
            if depth < DEEPEST {
                below.push((child, depth + 1));
            } else {
                // what it holds goes after it, and is looked at in its turn
                let held: Vec<_> = doc.tree.get(child).into_iter().flat_map(|c| c.children()).map(|c| c.id()).collect();
                for h in held.into_iter().rev() {
                    doc.tree.get_mut(child).expect("a child just met").insert_id_after(h);
                }
            }
            next = doc.tree.get(child).and_then(|c| c.next_sibling()).map(|c| c.id());
        }
    }
    doc
}

/// Whether an element is called `name`, with a namespace's prefix or without: `<opf:item>` is
/// an `item`, as XML has it.
fn named(e: &ElementRef, name: &str) -> bool {
    let (n, name) = (e.value().name().as_bytes(), name.as_bytes());
    n.len().checked_sub(name.len()).is_some_and(|before| {
        n[before..].eq_ignore_ascii_case(name) && before.checked_sub(1).is_none_or(|i| n[i] == b':')
    })
}

fn elements<'a>(doc: &'a Html, name: &'a str) -> impl Iterator<Item = ElementRef<'a>> + 'a {
    doc.root_element().descendent_elements().filter(move |e| named(e, name))
}

/// Whether a shop's DRM locks the book: its encryption.xml enciphers more than fonts
/// (the IDPF's and Adobe's obfuscation of a font, for its licence, is not a lock), or it
/// carries Apple's (sinf.xml).
fn locked(z: &mut Zip) -> bool {
    if z.text("META-INF/sinf.xml").is_some() {
        return true;
    }
    let Some(enc) = z.text("META-INF/encryption.xml") else { return false };
    let d = document(&enc);
    elements(&d, "encrypteddata").any(|e| {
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
    let mut z = Zip { z, left: BOOK_LIMIT, over: false };
    let container = z.text("META-INF/container.xml").ok_or(Error::Unreadable("it has no META-INF/container.xml"))?;
    if locked(&mut z) {
        return Err(Error::Unreadable("it has copy protection (DRM); only books without DRM can be opened"));
    }
    let cdoc = document(&container);
    let opf_path = elements(&cdoc, "rootfile")
        .find_map(|e| e.attr("full-path").map(str::to_string))
        .ok_or(Error::Unreadable("META-INF/container.xml names no package file"))?;
    let opf_src = z.text(&opf_path).ok_or(Error::Unreadable("its package file is missing"))?;
    let opf = document(&expand_self_closing(&opf_src));
    let meta = package::meta(&opf);
    let fixed = package::fixed(&opf);
    let manifest = package::manifest(&opf, &opf_path);
    let (spine, apart) = package::spine(&opf, &manifest);
    let paths: Vec<&str> = spine.iter().chain(&apart).map(|s| s.path.as_str()).collect();
    let toc = package::toc(&mut z, &opf, &manifest, &paths);
    let mut ex = extract(&mut z, &spine, &apart, &toc);
    if z.over {
        return Err(Error::Unreadable(crate::TOO_LARGE));
    }
    let raw = std::mem::take(&mut ex.sections);
    let read: Vec<u64> = raw.iter().flat_map(|s| s.blocks.iter().map(|b| b.block.key)).collect();
    let mut sections = shape_sections(raw, &meta, &ex.refs, fixed);
    if sections.is_empty() {
        return Err(Error::Empty);
    }
    let images = load_images(&mut z, &ex.pictures.list, &ex.pictures.rich, &mut sections);
    if z.over {
        return Err(Error::Unreadable(crate::TOO_LARGE));
    }
    let notes = resolve_links(&mut sections, &ex.refs, &read);
    let mut book = finish_book(bytes, meta, sections);
    book.rtl = package::rtl(&opf) && !down_the_page(&book);
    book.notes = notes;
    book.images = images;
    book.leading = ex.spacing.leading();
    book.sources = ex.sources;
    Ok(book)
}

/// Whether most of a book's letters are Han or kana. One whose pages turn from right to left
/// is then set in vertical lines, and as it is set across here, left to right, so its pages turn.
fn down_the_page(book: &crate::Book) -> bool {
    let letters = book.sections.iter().flat_map(|s| &s.blocks).flat_map(|b| b.text.chars());
    let (all, han) = letters
        .filter(|c| c.is_alphabetic())
        .fold((0, 0), |(all, han), c| (all + 1, han + usize::from(typeset_model::unspaced(c) == 1)));
    han * 2 > all
}

/// The spine's documents walked in order into sections, each with the publisher's styles
/// it links and holds, and starting the sections its table of contents entries name (each
/// document one of its own when the book has no table of contents). Then those the book says
/// are not in the reading order (`apart`: notes, answers) that it names or links to, a
/// section each at its end.
fn extract(z: &mut Zip, spine: &[package::Spot], apart: &[package::Spot], toc: &[TocEntry]) -> Extractor {
    let mut ex = Extractor::default();
    let toc_by_file: HashMap<&str, Vec<&TocEntry>> = toc.iter().fold(HashMap::new(), |mut m, t| {
        m.entry(t.file.as_str()).or_default().push(t);
        m
    });
    let mut sheets: HashMap<String, css::Sheet> = HashMap::new();
    let mut raw_sheets: HashMap<String, Vec<(String, String)>> = HashMap::new();
    for (i, package::Spot { path, source }) in spine.iter().chain(apart).enumerate() {
        let (apart, named) = (i >= spine.len(), toc_by_file.contains_key(path.as_str()));
        if apart && !named && !ex.refs.lead_to(path) {
            continue;
        }
        let Some(src) = z.text(path) else { continue };
        let doc = document(&expand_self_closing(&src));
        // (a larger copy of a picture, a page of its own: the reader enlarges it itself)
        if apart && !named && elements(&doc, "body").next().is_some_and(|b| text_of(b).is_empty()) {
            continue;
        }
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
        let mut rules: Vec<(String, String)> = linked
            .iter()
            .flat_map(|p| {
                raw_sheets
                    .entry(p.clone())
                    .or_insert_with(|| z.text(p).map(|t| css::raw_rules(&t)).unwrap_or_default())
                    .clone()
            })
            .collect();
        for st in elements(&doc, "style") {
            rules.extend(css::raw_rules(&st.text().collect::<String>()));
        }
        let body = elements(&doc, "body").next().unwrap_or(doc.root_element());
        // the document's own semantics: its body's, or its first section's
        let matter = apart
            || matter_of(&body)
            || body
                .descendants()
                .filter_map(ElementRef::wrap)
                .find(|e| matches!(e.value().name(), "section" | "article"))
                .is_some_and(|e| matter_of(&e));
        ex.doc = Doc::new(path, matter, rules);
        if let Some(es) = toc_by_file.get(path.as_str()) {
            for e in es {
                match &e.frag {
                    Some(f) => {
                        ex.doc.targets.insert(f.clone(), e.label.clone());
                    }
                    None => ex.start_section(Some(e.label.clone()), matter),
                }
            }
        } else if apart || toc.is_empty() {
            ex.start_section(None, matter);
        }
        ex.walk(body, Ctx::default());
        ex.flush_para(Ctx::default());
        ex.sources.push(source::filled(source, &doc, &src, &ex.doc.origins));
    }
    css::set(ById::default());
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
