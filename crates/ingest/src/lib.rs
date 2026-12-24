//! Reads EPUB, Word (DOCX), Markdown and plain-text files into the book model.

mod builder;
mod doc;
mod docx;
mod epub;
mod heads;
mod kinds;
mod lists;
mod markdown;
mod pictures;
mod text;

pub use typeset_model::Book;

use typeset_model::{Meta, Section};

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

/// The most bytes that a file in an archive may unpack to. It is counted while unpacking, as the
/// size that the archive gives can be wrong.
pub(crate) const FILE_LIMIT: u64 = 256 << 20;
/// The same for a page or a style sheet, which takes many times its size in memory to read.
pub(crate) const TEXT_LIMIT: u64 = 64 << 20;
pub(crate) const TOO_LARGE: &str = "it is too large when unpacked";
pub(crate) const DAMAGED: &str = "it is damaged";

/// Reads a file of any supported format. The file's name says which it is; a zip archive with
/// another name is a Word file if it has a Word body, else an EPUB.
pub fn any(bytes: &[u8], file_name: &str) -> Result<Book, Error> {
    let lower = file_name.to_ascii_lowercase();
    if let Some(what) = kinds::foreign(bytes) {
        return Err(Error::Unreadable(what));
    }
    let zip = bytes.starts_with(b"PK\x03\x04");
    if lower.ends_with(".docx") || (zip && !lower.ends_with(".epub") && kinds::is_docx(bytes)) {
        docx::parse(bytes, file_name)
    } else if lower.ends_with(".epub") || zip {
        epub::parse(bytes)
    } else if lower.ends_with(".md") || lower.ends_with(".markdown") {
        markdown::parse(bytes, file_name)
    } else {
        text::parse(bytes, file_name)
    }
}

/// FNV-1a, 64 bits. A book's id is made from the hash of its file, and its blocks' keys from the
/// hash of the file's name or of a path in an EPUB. Saved books, places and notes hold ids and
/// keys, so the function must never change. It is not for security.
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

/// A book's id: a hash of the file's bytes. The file name is not part of it.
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
