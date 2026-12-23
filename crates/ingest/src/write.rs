//! A book written out as an EPUB 3, from the book model (typeset-model): the text with its styles,
//! headings, quotations, verse, lists, tables, images and notes, in plain XHTML and a
//! small stylesheet. What it is for first: a sample of a few chapters, so an author puts
//! only those online (typeset.js); and it reads back as the same book.

use crate::esc;
use crate::lists::{BULLET, counted};
use std::io::Write;
use typeset_model::{Block, Book, Kind, Section, SectionKind, Target, style};

/// A block's text as XHTML: styles as elements, notes as note references (`notes` gathers
/// the ones this chapter refers to), outside links as links; line breaks as `<br/>`.
fn inline(b: &Block, notes: &mut Vec<u32>) -> String {
    let t = &b.text;
    let mut cuts: Vec<usize> = vec![0, t.len()];
    for r in &b.runs {
        cuts.extend([r.start as usize, r.end as usize]);
    }
    for l in &b.links {
        cuts.extend([l.start as usize, l.end as usize]);
    }
    cuts.retain(|&c| c <= t.len() && t.is_char_boundary(c));
    cuts.sort();
    cuts.dedup();
    let mut out = String::new();
    for w in cuts.windows(2) {
        let (s, e) = (w[0], w[1]);
        if s == e {
            continue;
        }
        let st = b.runs.iter().find(|r| (r.start as usize) <= s && (r.end as usize) >= e).map_or(0, |r| r.style);
        let mut piece = esc(&t[s..e]).replace(['\n', '\u{2028}'], "<br/>");
        for (bit, open, close) in [
            (style::CODE, "<code>", "</code>"),
            (style::SMALLCAPS, "<span class=\"sc\">", "</span>"),
            (style::BOLD, "<b>", "</b>"),
            (style::ITALIC, "<i>", "</i>"),
            (style::SUP, "<sup>", "</sup>"),
            (style::SUB, "<sub>", "</sub>"),
            (style::STRUCK, "<s>", "</s>"),
        ] {
            if st & bit != 0 {
                piece = format!("{open}{piece}{close}");
            }
        }
        match b.links.iter().find(|l| (l.start as usize) <= s && (l.end as usize) >= e).map(|l| &l.to) {
            Some(Target::Note(n)) => {
                if !notes.contains(n) {
                    notes.push(*n);
                }
                piece = format!("<a epub:type=\"noteref\" href=\"#n{n}\">{piece}</a>");
            }
            Some(Target::Url(u)) if typeset_model::outward(u) => {
                piece = format!("<a href=\"{}\">{piece}</a>", esc(u));
            }
            _ => {}
        }
        out.push_str(&piece);
    }
    out
}

/// A table block as a table: rows by '\n', cells by '\t', each cell's column span.
fn table(b: &Block, notes: &mut Vec<u32>) -> String {
    let shape = b.table.clone().unwrap_or_default();
    let mut out = String::from("<table>");
    let mut cell = 0usize;
    let mut row_start = 0usize;
    for (ri, row) in b.text.split('\n').enumerate() {
        out.push_str("<tr>");
        let mut at = row_start;
        for c in row.split('\t') {
            let span = shape.spans.get(cell).copied().unwrap_or(1);
            let tag = if (ri as u32) < shape.header_rows { "th" } else { "td" };
            let sub = part(b, at, at + c.len());
            let span_attr = if span > 1 { format!(" colspan=\"{span}\"") } else { String::new() };
            out.push_str(&format!("<{tag}{span_attr}>{}</{tag}>", inline(&sub, notes)));
            at += c.len() + 1;
            cell += 1;
        }
        out.push_str("</tr>");
        row_start += row.len() + 1;
    }
    out.push_str("</table>");
    out
}

/// The part of a block in [s, e): its text, styles and links, counted from s.
fn part(b: &Block, s: usize, e: usize) -> Block {
    let within = |from: u32, to: u32| {
        let (a, z) = ((from as usize).max(s), (to as usize).min(e));
        (a < z).then(|| ((a - s) as u32, (z - s) as u32))
    };
    let runs = b
        .runs
        .iter()
        .filter_map(|r| within(r.start, r.end).map(|(start, end)| typeset_model::Run { start, end, style: r.style }));
    let links = b.links.iter().filter_map(|l| {
        within(l.start, l.end).map(|(start, end)| typeset_model::Link { start, end, to: l.to.clone() })
    });
    let mut out = Block::new(0, Kind::P, b.text[s..e].to_string(), runs.collect());
    out.links = links.collect();
    out
}

fn ext(mime: &str) -> &str {
    match mime {
        "image/png" => "png",
        "image/gif" => "gif",
        "image/webp" => "webp",
        "image/svg+xml" => "svg",
        _ => "jpg",
    }
}

const RICH: &str = "application/xhtml+xml";

const CSS: &str = "body { font-family: serif; line-height: 1.5; margin: 0 5%; }
h1 { font-size: 1.5em; margin: 2em 0 1.5em; text-align: center; font-weight: normal; }
h1 .label { display: block; font-size: .7em; letter-spacing: .1em; text-transform: uppercase; margin-bottom: .5em; }
h2 { font-size: 1.1em; margin: 1.5em 0 .75em; }
p { margin: 0; text-indent: 1.4em; }
h1 + p, h2 + p, hr + p, blockquote + p, figure + p, table + p, .center, .attrib, .sign, .verse { text-indent: 0; }
.sc { font-variant: small-caps; }
blockquote { margin: 1em 2em; }
.verse { margin: .5em 0 .5em 2em; }
.attrib, .sign { text-align: right; }
.attrib { font-style: italic; }
.sign { font-variant: small-caps; }
.center { text-align: center; }
hr { border: 0; margin: 1.5em 0; text-align: center; }
hr::after { content: '⁂'; }
figure { margin: 1em 0; text-align: center; }
figure img { max-width: 100%; }
table { border-collapse: collapse; margin: 1em auto; }
td, th { border-bottom: 1px solid #ccc; padding: .2em .6em; text-align: left; vertical-align: top; }
aside { font-size: .9em; margin-top: 1em; }
";

/// The book as an EPUB 3 file.
pub fn epub(book: &Book) -> Result<Vec<u8>, String> {
    let lang = if book.meta.lang.is_empty() { "en" } else { book.meta.lang.as_str() };
    let mut files: Vec<(String, Vec<u8>)> = Vec::new();
    let mut nav = String::new();
    let mut spine = String::new();
    let mut manifest = String::new();
    let mut images_used: Vec<u32> = Vec::new();
    for (si, sec) in book.sections.iter().enumerate() {
        let name = format!("s{:03}.xhtml", si + 1);
        let (heading, toc) = names(sec, si);
        let doc = chapter(book, sec, &heading, &toc, lang, &mut images_used);
        files.push((name.clone(), doc.into_bytes()));
        manifest.push_str(&format!("<item id=\"s{si}\" href=\"{name}\" media-type=\"application/xhtml+xml\"/>\n"));
        spine.push_str(&format!("<itemref idref=\"s{si}\"/>\n"));
        nav.push_str(&format!("<li><a href=\"{name}\">{}</a></li>\n", esc(&toc)));
    }
    for i in &images_used {
        let im = &book.images[*i as usize];
        let name = format!("img{i}.{}", ext(&im.mime));
        manifest.push_str(&format!("<item id=\"img{i}\" href=\"{name}\" media-type=\"{}\"/>\n", esc(&im.mime)));
        files.push((name, im.bytes.clone()));
    }
    let title = esc(&book.meta.title);
    let nav_doc = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE html>\n<html xmlns=\"http://www.w3.org/1999/xhtml\" xmlns:epub=\"http://www.idpf.org/2007/ops\" xml:lang=\"{lang}\" lang=\"{lang}\">\n<head><title>{title}</title></head>\n<body><nav epub:type=\"toc\" id=\"toc\"><h1>Contents</h1><ol>\n{nav}</ol></nav></body>\n</html>\n"
    );
    let opf = package(book, lang, &manifest, &spine);
    zipped(&opf, &nav_doc, &files)
}

/// A section's heading as its chapter shows it (its label and title), and as the contents
/// name it ("Chapter 3", "Part 3" when it has neither).
fn names(sec: &Section, si: usize) -> (String, String) {
    let heading = match (sec.label.is_empty(), sec.title.is_empty()) {
        (false, false) => format!("<span class=\"label\">{}</span>{}", esc(&sec.label), esc(&sec.title)),
        (false, true) => esc(&sec.label),
        (true, false) => esc(&sec.title),
        _ => String::new(),
    };
    let toc = [sec.label.as_str(), sec.title.as_str()]
        .iter()
        .filter(|s| !s.is_empty())
        .copied()
        .collect::<Vec<_>>()
        .join(": ");
    let toc = if toc.is_empty() {
        format!("{} {}", if sec.kind == SectionKind::Chapter { "Chapter" } else { "Part" }, si + 1)
    } else {
        toc
    };
    (heading, toc)
}

/// A section as an XHTML document: its heading (a chapter's), its blocks, list items in
/// their lists, and the notes it refers to at its end. The images it shows are added to
/// `images_used`.
fn chapter(book: &Book, sec: &Section, heading: &str, toc: &str, lang: &str, images_used: &mut Vec<u32>) -> String {
    let mut body = String::new();
    let mut notes: Vec<u32> = Vec::new();
    if !heading.is_empty() && sec.kind == SectionKind::Chapter {
        body.push_str(&format!("<h1>{heading}{}</h1>\n", markers(book, sec, &mut notes)));
    }
    let mut lists = Lists::default();
    for b in &sec.blocks {
        let html = block_html(book, b, &mut notes, images_used);
        if b.kind == Kind::Li {
            lists.item(&mut body, b, &html);
        } else {
            lists.close(&mut body, 0);
            body.push_str(&html);
        }
        body.push('\n');
    }
    lists.close(&mut body, 0);
    body.push_str(&notes_html(book, &notes));
    let epub_type = if sec.kind == SectionKind::Chapter { "chapter" } else { "frontmatter" };
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE html>\n<html xmlns=\"http://www.w3.org/1999/xhtml\" xmlns:epub=\"http://www.idpf.org/2007/ops\" xml:lang=\"{lang}\" lang=\"{lang}\">\n<head><title>{}</title><link rel=\"stylesheet\" href=\"style.css\"/></head>\n<body><section epub:type=\"{epub_type}\">\n{body}</section></body>\n</html>\n",
        esc(toc)
    )
}

/// The lists open where a chapter is being written, each with an item open: what is deeper
/// goes in the item it is under.
#[derive(Default)]
struct Lists {
    /// The tag each began with, and the one that ends it.
    open: Vec<(String, &'static str)>,
}

impl Lists {
    /// Ends the lists deeper than `depth`.
    fn close(&mut self, body: &mut String, depth: usize) {
        for (_, end) in self.open.drain(depth.min(self.open.len())..).rev() {
            body.push_str("</li>");
            body.push_str(end);
        }
    }

    fn item(&mut self, body: &mut String, b: &Block, html: &str) {
        const BARE: &str = "<ul style=\"list-style: none\">";
        let (depth, marker) = b.listed();
        let depth = usize::from(depth);
        self.close(body, depth + 1);
        // (a further paragraph of the item before)
        if marker.is_empty() && self.open.len() > depth {
            return body.push_str(html);
        }
        let counted = counted(marker);
        let (begin, end) = match counted {
            Some((kind, _)) => (format!("<ol type=\"{kind}\">"), "</ol>"),
            None if marker == BULLET => ("<ul>".to_string(), "</ul>"),
            None => (BARE.to_string(), "</ul>"),
        };
        if self.open.last().is_some_and(|l| self.open.len() > depth && l.0 != begin) {
            self.close(body, depth);
        }
        if self.open.len() > depth {
            body.push_str("</li>");
        }
        while self.open.len() < depth {
            body.push_str(&format!("{BARE}<li>"));
            self.open.push((BARE.into(), "</ul>"));
        }
        if self.open.len() == depth {
            body.push_str(&begin);
            self.open.push((begin, end));
        }
        match counted {
            Some((_, n)) => body.push_str(&format!("<li value=\"{n}\">{html}")),
            // (a mark HTML has no list for is written with the text)
            None if marker != BULLET && !marker.is_empty() => {
                body.push_str(&format!("<li>{}", html.replacen("<p>", &format!("<p>{} ", esc(marker)), 1)));
            }
            None => body.push_str(&format!("<li>{html}")),
        }
    }
}

/// The markers of the notes on a chapter's heading as its book wrote it (its label and
/// title are without them).
fn markers(book: &Book, sec: &Section, notes: &mut Vec<u32>) -> String {
    let links = sec.head.iter().flat_map(|h| &h.lines).flat_map(|l| &l.block.links);
    links
        .filter_map(|l| if let Target::Note(n) = l.to { Some((n, book.notes.get(n as usize)?)) } else { None })
        .map(|(n, note)| {
            if !notes.contains(&n) {
                notes.push(n);
            }
            format!("<a epub:type=\"noteref\" href=\"#n{n}\"><sup>{}</sup></a>", esc(&note.label))
        })
        .collect()
}

/// A block as XHTML (a list item as its text: `Lists` puts it in its list).
fn block_html(book: &Book, b: &Block, notes: &mut Vec<u32>, images_used: &mut Vec<u32>) -> String {
    match b.kind {
        Kind::P | Kind::Li => format!("<p>{}</p>", inline(b, notes)),
        Kind::H => format!("<h2>{}</h2>", inline(b, notes)),
        Kind::Q => format!("<blockquote><p>{}</p></blockquote>", inline(b, notes)),
        Kind::Verse => format!("<p class=\"verse\">{}</p>", inline(b, notes)),
        Kind::Attrib => format!("<p class=\"attrib\">{}</p>", inline(b, notes)),
        Kind::Sign => format!("<p class=\"sign\">{}</p>", inline(b, notes)),
        Kind::Center => format!("<p class=\"center\">{}</p>", inline(b, notes)),
        Kind::Break => "<hr/>".to_string(),
        Kind::Table => table(b, notes),
        Kind::Pre => format!("<pre>{}</pre>", esc(&b.text)),
        Kind::Image => match b.image.and_then(|i| book.images.get(i as usize).map(|im| (i, im))) {
            Some((_, im)) if im.mime == RICH => format!("<div>{}</div>", String::from_utf8_lossy(&im.bytes)),
            Some((i, im)) if !im.bytes.is_empty() => {
                if !images_used.contains(&i) {
                    images_used.push(i);
                }
                format!("<figure><img src=\"img{i}.{}\" alt=\"{}\"/></figure>", ext(&im.mime), esc(&im.alt))
            }
            _ => String::new(),
        },
    }
}

/// The notes a chapter refers to, each an aside the markers link to.
fn notes_html(book: &Book, notes: &[u32]) -> String {
    let mut out = String::new();
    for n in notes {
        if let Some(note) = book.notes.get(*n as usize) {
            let nb = Block {
                text: note.text.clone(),
                runs: note.runs.clone(),
                ..Block::new(0, Kind::P, String::new(), Vec::new())
            };
            out.push_str(&format!(
                "<aside epub:type=\"footnote\" id=\"n{n}\"><p>{}. {}</p></aside>\n",
                esc(&note.label),
                inline(&nb, &mut Vec::new())
            ));
        }
    }
    out
}

/// The package file: the book's identity, title, author and language, its manifest and
/// its spine.
fn package(book: &Book, lang: &str, manifest: &str, spine: &str) -> String {
    let title = esc(&book.meta.title);
    let turning = if book.rtl { " page-progression-direction=\"rtl\"" } else { "" };
    let author = if book.meta.author.is_empty() {
        String::new()
    } else {
        format!("<dc:creator>{}</dc:creator>\n", esc(&book.meta.author))
    };
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<package xmlns=\"http://www.idpf.org/2007/opf\" version=\"3.0\" unique-identifier=\"id\" xml:lang=\"{lang}\">\n<metadata xmlns:dc=\"http://purl.org/dc/elements/1.1/\">\n<dc:identifier id=\"id\">urn:typeset:{}</dc:identifier>\n<dc:title>{title}</dc:title>\n{author}<dc:language>{lang}</dc:language>\n<meta property=\"dcterms:modified\">2026-01-01T00:00:00Z</meta>\n</metadata>\n<manifest>\n<item id=\"nav\" href=\"nav.xhtml\" media-type=\"application/xhtml+xml\" properties=\"nav\"/>\n<item id=\"css\" href=\"style.css\" media-type=\"text/css\"/>\n{manifest}</manifest>\n<spine{turning}>\n{spine}</spine>\n</package>\n",
        esc(&book.id)
    )
}

/// The EPUB's archive: the mimetype first and unpacked, as the format asks, then the
/// container, the package, the contents, the styles and the book's own files.
fn zipped(opf: &str, nav_doc: &str, files: &[(String, Vec<u8>)]) -> Result<Vec<u8>, String> {
    let mut w = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let stored = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    let deflated = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    let mut put = |name: &str, bytes: &[u8], opts| -> Result<(), String> {
        w.start_file(name, opts).map_err(|e| e.to_string())?;
        w.write_all(bytes).map_err(|e| e.to_string())
    };
    put("mimetype", b"application/epub+zip", stored)?;
    put("META-INF/container.xml", b"<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<container version=\"1.0\" xmlns=\"urn:oasis:names:tc:opendocument:xmlns:container\"><rootfiles><rootfile full-path=\"OEBPS/content.opf\" media-type=\"application/oebps-package+xml\"/></rootfiles></container>\n", deflated)?;
    put("OEBPS/content.opf", opf.as_bytes(), deflated)?;
    put("OEBPS/nav.xhtml", nav_doc.as_bytes(), deflated)?;
    put("OEBPS/style.css", CSS.as_bytes(), deflated)?;
    for (name, bytes) in files {
        put(&format!("OEBPS/{name}"), bytes, deflated)?;
    }
    Ok(w.finish().map_err(|e| e.to_string())?.into_inner())
}

pub fn sample(bytes: &[u8], name: &str, from: usize, to: usize) -> Result<Vec<u8>, String> {
    let mut book = crate::any(bytes, name).map_err(|e| e.to_string())?;
    book.keep_chapters(from, to)?;
    book.id = format!("{}-sample-{from}-{to}", book.id);
    epub(&book)
}
