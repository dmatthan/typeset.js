//! What kind of file an import was given, from its contents.
use std::io::Read;

/// The message for a file of a kind that the importers do not read, told by its first bytes or by
/// the files in a zip archive.
pub(crate) fn foreign(b: &[u8]) -> Option<&'static str> {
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

/// Whether a Kindle book is encrypted. Its first record says how, 0 standing for not at all, and
/// the file's table of records begins with the offset of that record.
fn kindle_locked(b: &[u8]) -> bool {
    let first = b.get(78..82).map_or(0, |x| u32::from_be_bytes([x[0], x[1], x[2], x[3]]) as usize);
    first >= 82 && first.checked_add(12).and_then(|o| b.get(o..o + 2)).is_some_and(|x| x != [0, 0])
}

/// The message for a file of markup, whose tags would otherwise be read as the book's words. It is
/// told by the beginning of the file. Markdown can begin with some HTML, but not with these.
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

pub(crate) fn is_docx(bytes: &[u8]) -> bool {
    zip::ZipArchive::new(std::io::Cursor::new(bytes)).is_ok_and(|mut z| z.by_name("word/document.xml").is_ok())
}
