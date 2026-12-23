//! Book files in and out. Reads EPUB, Word (DOCX), Markdown and plain-text files into
//! the book model; writes a book out as an EPUB 3 (`write`).

mod builder;
mod doc;
mod docx;
mod epub;
mod heads;
mod lists;
mod markdown;
mod pictures;
mod text;
pub mod write;

pub use typeset_model::Book;

/// What this importer makes of a file, as a number: raised whenever a book read again
/// would come out differently, so books read by an earlier one are read again from their
/// address. `IMPORTER_VERSION` in app/src/core/types.ts is the same
/// (scripts/rules.mjs checks).
/// 1: before the version was kept. 2: the publisher's styles (hidden text, styles,
/// alignment), rich blocks (diagram tables, SVG, MathML). 3: apparatus by its semantics.
/// 4: writing without spaces (Chinese, Japanese) counted fairly, so its short chapters
/// are not taken for title pages; a book of pictures keeps its pages. 5: rich blocks keep
/// only what draws (rich.rs's lists); links out of a book only to the web and mail
/// (`typeset_model::outward`), and Markdown's kept. 6: a chapter's head as the book wrote
/// it (`Section::head`: its lines, sizes and space; an `hgroup`'s subtitle among them, not
/// in the text). 7: as the book sets it, its text's leading (`Book::leading`), each head
/// line's place across the measure, a paragraph ragged apart from a justified text, and a
/// rule drawn as its `hr` is (`Block::rule`). 8: what a block holds beside its words kept:
/// pictures however framed and SVG files, drawings, formulas (in a sentence, set in it),
/// all a figure is made of; text beside blocks with its style, links and breaks; readings
/// (ruby) in parentheses; short sections, and those named like a contents list or the book,
/// kept when they say something; notes kept together, in headings, in verse and out of the
/// reading order; links to a heading to the text under it; chapters named inside their
/// heading, older encodings, tables' tall cells; every page of a book laid out in pages;
/// which way the pages turn (`Book::rtl`);
/// Word's text boxes, hidden text and numbered characters, Markdown's tables, HTML and
/// nested lists, headings with nothing under them as parts. 9: where the text stands in an
/// EPUB's files (`Book::sources`); text struck through, and code in a sentence; Word's
/// tables, pictures and links, its printed list of contents left out.
pub const VERSION: u32 = 9;
use std::io::Read;
use typeset_model::{Block, Kind, Meta, Section, SectionKind};

#[derive(Debug)]
pub enum Error {
    /// The file is not one the importers read, or is damaged; the message finishes "Couldn't
    /// open it: …".
    Unreadable(&'static str),
    /// No readable text was found.
    Empty,
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Error::Unreadable(m) => write!(f, "{m}."),
            Error::Empty => write!(f, "no readable text was found in it."),
        }
    }
}

impl std::error::Error for Error {}

/// The most one of a book's files may unpack to: a picture, or a page or a stylesheet,
/// which takes many times its size to read. (A file of a megabyte can unpack to a
/// thousand; what its directory says of its size is only what it says.)
pub(crate) const FILE_LIMIT: u64 = 256 << 20;
pub(crate) const TEXT_LIMIT: u64 = 64 << 20;
pub(crate) const TOO_LARGE: &str = "it unpacks to more than a book can hold";

/// Reads an EPUB file.
pub fn epub(bytes: &[u8]) -> Result<Book, Error> {
    epub::parse(bytes)
}

/// Reads a plain-text file (Project Gutenberg conventions understood).
pub fn text(bytes: &[u8], file_name: &str) -> Result<Book, Error> {
    text::parse(bytes, file_name)
}

/// Reads a Word document (DOCX).
pub fn docx(bytes: &[u8], file_name: &str) -> Result<Book, Error> {
    docx::parse(bytes, file_name)
}

/// Reads Markdown (CommonMark with footnotes).
pub fn markdown(bytes: &[u8], file_name: &str) -> Result<Book, Error> {
    markdown::parse(bytes, file_name)
}

/// Picks the reader by file name, falling back to sniffing: a zip with a Word body is a
/// DOCX, any other zip an EPUB.
pub fn any(bytes: &[u8], file_name: &str) -> Result<Book, Error> {
    let lower = file_name.to_ascii_lowercase();
    if let Some(what) = foreign(bytes) {
        return Err(Error::Unreadable(what));
    }
    let zip = bytes.starts_with(b"PK\x03\x04");
    if lower.ends_with(".docx") || (zip && !lower.ends_with(".epub") && is_docx(bytes)) {
        docx::parse(bytes, file_name)
    } else if lower.ends_with(".epub") || zip {
        epub(bytes)
    } else if lower.ends_with(".md") || lower.ends_with(".markdown") {
        markdown::parse(bytes, file_name)
    } else {
        text(bytes, file_name)
    }
}

/// A kind of file the importers do not read, told by its first bytes (or a zip's contents),
/// as the end of "Couldn't open it: …".
fn foreign(b: &[u8]) -> Option<&'static str> {
    let at = |o: usize, sig: &[u8]| b.len() >= o + sig.len() && &b[o..o + sig.len()] == sig;
    if at(0, b"%PDF") {
        return Some(
            "it is a PDF, which fixes its text on pages; books are read here from text that can be set anew (EPUB, Word, Markdown or plain text)",
        );
    }
    if at(0, b"\xeaDRMION\xee") || (at(60, b"BOOKMOBI") && kindle_locked(b)) {
        return Some("it is a Kindle book with copy protection, which only Amazon's apps and readers open");
    }
    if at(60, b"BOOKMOBI") || at(60, b"TEXtREAd") {
        return Some(
            "it is a Kindle book; books are read here as EPUB (Calibre converts Kindle books that have no copy protection)",
        );
    }
    if at(0, b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1") {
        return Some("it is an older Word document (.doc); save it as .docx from Word, Pages or Google Docs");
    }
    if at(0, b"{\\rtf") {
        return Some("it is in Rich Text Format; save it as .docx from the program that made it");
    }
    if at(0, b"\xff\xd8\xff")
        || at(0, b"\x89PNG")
        || at(0, b"GIF8")
        || (at(0, b"RIFF") && at(8, b"WEBP"))
        || (at(4, b"ftyp") && (at(8, b"heic") || at(8, b"heix") || at(8, b"mif1") || at(8, b"avif")))
    {
        return Some("it is an image, not a book");
    }
    if b.starts_with(b"PK\x03\x04") {
        let mut z = zip::ZipArchive::new(std::io::Cursor::new(b)).ok()?;
        if z.by_name("Index/Document.iwa").is_ok() || z.by_name("index.xml").is_ok() {
            return Some("it is a Pages document; in Pages, export it as Word or EPUB");
        }
        let mime = z.by_name("mimetype").ok().and_then(|f| {
            let mut s = String::new();
            f.take(200).read_to_string(&mut s).ok()?;
            Some(s)
        });
        if mime.as_deref().is_some_and(|m| m.starts_with("application/vnd.oasis.opendocument")) {
            return Some("it is an OpenDocument file; save it as Word (.docx)");
        }
        let all = |ends: &[&str]| {
            let names = z.file_names().filter_map(|n| Some(n.ok()?.to_ascii_lowercase()));
            let mut files = names.filter(|n| !n.ends_with('/')).peekable();
            files.peek().is_some() && files.all(|n| ends.iter().any(|e| n.ends_with(e)))
        };
        if all(&[".fb2"]) {
            return Some(FICTION_BOOK);
        }
        if all(&[".jpg", ".jpeg", ".png", ".gif", ".webp", ".avif", "comicinfo.xml"]) {
            return Some("it is an archive of pictures (a comic, perhaps), with no text to set");
        }
    }
    markup(b)
}

const FICTION_BOOK: &str = "it is a FictionBook file (.fb2); books are read here as EPUB (Calibre converts it)";

/// Whether a Kindle book is locked: its first record, whose place is the first in the
/// file's table, says how it is encrypted (0: it is not).
fn kindle_locked(b: &[u8]) -> bool {
    let first = b.get(78..82).map_or(0, |x| u32::from_be_bytes([x[0], x[1], x[2], x[3]]) as usize);
    first >= 82 && first.checked_add(12).and_then(|o| b.get(o..o + 2)).is_some_and(|x| x != [0, 0])
}

/// Markup other than an EPUB's: read as text, its tags would be the book's words. (Told by
/// how the file begins; Markdown may begin with a piece of HTML, but not with these.)
fn markup(b: &[u8]) -> Option<&'static str> {
    let b = b.strip_prefix(b"\xef\xbb\xbf").unwrap_or(b).trim_ascii_start();
    let head = String::from_utf8_lossy(&b[..b.len().min(1000)]).to_ascii_lowercase();
    let xml = head.starts_with("<?xml");
    if head.starts_with("<fictionbook") || (xml && head.contains("<fictionbook")) {
        Some(FICTION_BOOK)
    } else if ["<!doctype html", "<html"].iter().any(|t| head.starts_with(t) || (xml && head.contains(t))) {
        Some("it is a web page; save its text as Word (.docx), Markdown or plain text")
    } else {
        xml.then_some("it is an XML file, not a book")
    }
}

fn is_docx(bytes: &[u8]) -> bool {
    zip::ZipArchive::new(std::io::Cursor::new(bytes)).is_ok_and(|mut z| z.by_name("word/document.xml").is_ok())
}

/// Whether XML has a place for a character (none for a vertical tab, a bell).
pub(crate) fn in_xml(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\r' | ' '..='\u{fffd}' | '\u{10000}'..)
}

/// Text as XML has it, less the characters it has no place for.
pub(crate) fn esc(s: &str) -> String {
    let s: String = s.chars().filter(|&c| in_xml(c)).collect();
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// FNV-1a, 64-bit: a book's id (of its file's bytes) and the seed of its blocks' keys (of
/// a file's name, or a path within an EPUB). Stored books, marks and notes hold both, so
/// it must never change (tests pin it). Not for security.
pub fn fnv64(bytes: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for &b in bytes {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

/// Resolves `rel` against the directory of `base` (both zip paths).
pub(crate) fn resolve(base: &str, rel: &str) -> String {
    let rel = typeset_model::percent_decode(rel);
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

pub(crate) fn finish_book(source: &[u8], meta: Meta, sections: Vec<Section>) -> Book {
    Book {
        id: format!("{:016x}", fnv64(source)),
        meta,
        sections,
        notes: vec![],
        images: vec![],
        leading: None,
        rtl: false,
        sources: vec![],
    }
}

/// A manuscript's chapters, a heading with nothing under it carried to the next one as its
/// part ("Part One", then "Chapter 1"); at the end, the last line of the text.
pub(crate) fn parted(sections: Vec<Section>) -> Vec<Section> {
    let mut out: Vec<Section> = Vec::new();
    let mut part: Vec<String> = Vec::new();
    let mut key = 0;
    for mut s in sections {
        if !s.blocks.is_empty() {
            s.part = std::mem::take(&mut part).join(" · ");
            key = s.blocks.last().map_or(key, |b| b.key);
            out.push(s);
        } else {
            part.push([s.label, s.title].into_iter().filter(|x| !x.is_empty()).collect::<Vec<_>>().join(" · "));
        }
    }
    if let Some(last) = out.last_mut() {
        for t in part.into_iter().filter(|t| !t.is_empty()) {
            key = fnv64(&key.to_le_bytes());
            last.blocks.push(Block::new(key, Kind::H, t, vec![]));
        }
    }
    out
}

/// One long unbroken text (no headings to cut it by) in parts of about 2,600 words, named
/// "Part 1", "Part 2"…, a part never starting on a scene break; or, not `cut`, as one
/// chapter.
pub(crate) fn parts(blocks: Vec<Block>, cut: bool) -> Vec<Section> {
    let mut out: Vec<Section> = Vec::new();
    let mut w = 0;
    for b in blocks {
        if out.is_empty() || (cut && w > 2600 && b.kind != Kind::Break) {
            let n = out.len() + 1;
            out.push(Section {
                kind: SectionKind::Chapter,
                part: String::new(),
                label: if cut { format!("Part {n}") } else { String::new() },
                num: n.to_string(),
                title: String::new(),
                blocks: Vec::new(),
                head: None,
            });
            w = 0;
        }
        w += typeset_model::words(&b.text);
        out.last_mut().unwrap().blocks.push(b);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::fnv64;

    #[test]
    fn fnv64_is_fnv1a() {
        // FNV-1a 64's published vectors: ids and keys already stored depend on them
        assert_eq!(fnv64(b""), 0xcbf29ce484222325);
        assert_eq!(fnv64(b"a"), 0xaf63dc4c8601ec8c);
        assert_eq!(fnv64(b"foobar"), 0x85944171f73967e8);
    }
}
