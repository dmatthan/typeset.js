//! Reads EPUB, Word (DOCX), Markdown and plain-text files into the book model.

mod builder;
mod doc;
mod docx;
mod epub;
mod heads;
mod lists;
mod markdown;
mod pictures;
mod text;

pub use typeset_model::Book;

use std::io::Read;
use typeset_model::{Block, Kind, Meta, Section, SectionKind};

/// The version of the importers' output. Raise it with every change after which the same file
/// gives a different book: the reader then imports again the books it has stored. It is the same
/// number as `IMPORTER_VERSION` in app/src/core/types.ts (scripts/rules.mjs checks).
pub const VERSION: u32 = 10;

#[derive(Debug)]
pub enum Error {
    /// The file is damaged or not in a supported format. The message is shown in brackets:
    /// "The book could not be opened (…)."
    Unreadable(&'static str),
    /// No readable text was found.
    Empty,
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Error::Unreadable(m) => write!(f, "{m}"),
            Error::Empty => write!(f, "no readable text was found in it"),
        }
    }
}

impl std::error::Error for Error {}

/// The most one of a book's files may unpack to: a picture, or a page or a stylesheet,
/// which takes many times its size to read. (A file of a megabyte can unpack to a
/// thousand; what its directory says of its size is only what it says.)
pub(crate) const FILE_LIMIT: u64 = 256 << 20;
pub(crate) const TEXT_LIMIT: u64 = 64 << 20;
pub(crate) const TOO_LARGE: &str = "it is too large when unpacked";
pub(crate) const DAMAGED: &str = "it is damaged";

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
        epub::parse(bytes)
    } else if lower.ends_with(".md") || lower.ends_with(".markdown") {
        markdown::parse(bytes, file_name)
    } else {
        text::parse(bytes, file_name)
    }
}

/// A kind of file the importers do not read, told by its first bytes (or a zip's contents),
/// as `Error::Unreadable` has it.
fn foreign(b: &[u8]) -> Option<&'static str> {
    let at = |o: usize, sig: &[u8]| b.len() >= o + sig.len() && &b[o..o + sig.len()] == sig;
    if at(0, b"%PDF") {
        return Some("it is a PDF; the supported formats are EPUB, Word (.docx), Markdown and plain text");
    }
    if at(0, b"\xeaDRMION\xee") || (at(60, b"BOOKMOBI") && kindle_locked(b)) {
        return Some("it is a Kindle book with copy protection; only Amazon's apps and devices can open it");
    }
    if at(60, b"BOOKMOBI") || at(60, b"TEXtREAd") {
        return Some("it is a Kindle book; convert it to EPUB first (Calibre can, if it has no copy protection)");
    }
    if at(0, b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1") {
        return Some(
            "it is an older Word document (.doc), or one with a password; save it as .docx without a password",
        );
    }
    if at(0, b"{\\rtf") {
        return Some("it is in Rich Text Format (.rtf); save it as .docx");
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
            return Some("it is an archive of pictures, such as a comic, and has no text");
        }
    }
    markup(b)
}

const FICTION_BOOK: &str = "it is a FictionBook file (.fb2); convert it to EPUB first (Calibre can)";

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

/// FNV-1a, 64-bit: a book's id (of its file's bytes) and the seed of its blocks' keys (of
/// a file's name, or a path within an EPUB). Stored books, places and notes hold both, so
/// it must never change (tests pin it). Not for security.
pub fn fnv64(bytes: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for &b in bytes {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

/// The key of the `n`th block, counted from 1, of the file or the document whose name's `fnv64` is
/// `file`. Saved notes name their blocks by key, so this must not change either.
pub fn block_key(file: u64, n: u64) -> u64 {
    file ^ n.wrapping_mul(0x9e3779b97f4a7c15)
}

/// The text of a URL's path with its `%xx` escapes decoded. A `%` that begins no escape is kept.
fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex = (b[i] == b'%')
            .then(|| b.get(i + 1..i + 3))
            .flatten()
            .and_then(|h| std::str::from_utf8(h).ok())
            .and_then(|h| u8::from_str_radix(h, 16).ok());
        if let Some(v) = hex {
            out.push(v);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Resolves `rel` against the directory of `base` (both zip paths).
pub(crate) fn resolve(base: &str, rel: &str) -> String {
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

/// The id of the book in a file: what is in it, whatever the file is called.
pub fn id_of(bytes: &[u8]) -> String {
    format!("{:016x}", fnv64(bytes))
}

pub(crate) fn finish_book(source: &[u8], meta: Meta, sections: Vec<Section>) -> Book {
    Book {
        id: id_of(source),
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
            let heading = [s.label, s.title].into_iter().filter(|x| !x.is_empty()).collect::<Vec<_>>();
            part.extend((!heading.is_empty()).then(|| heading.join(" · ")));
        }
    }
    if let Some(last) = out.last_mut() {
        for t in part {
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
    use super::*;

    #[test]
    fn fnv64_is_fnv1a() {
        // FNV-1a 64's published vectors: ids and keys already stored depend on them
        assert_eq!(fnv64(b""), 0xcbf29ce484222325);
        assert_eq!(fnv64(b"a"), 0xaf63dc4c8601ec8c);
        assert_eq!(fnv64(b"foobar"), 0x85944171f73967e8);
    }

    #[test]
    fn escapes_are_decoded_and_anything_else_is_kept() {
        assert_eq!(percent_decode("ch%201.xhtml"), "ch 1.xhtml");
        assert_eq!(percent_decode("caf%C3%A9"), "café");
        // not an escape: a lone %, a % at the end, a % before a character of several bytes
        assert_eq!(percent_decode("100% sure, 5%"), "100% sure, 5%");
        assert_eq!(percent_decode("100%€x"), "100%€x");
        assert_eq!(percent_decode("%zz%4"), "%zz%4");
    }
}
