//! What the importer's tests share: a book made to order.
use std::io::Write;

/// A zip of these files, an EPUB's first two before them; its package file is `opf`.
pub fn zipped(opf: &str, files: &[(String, Vec<u8>)]) -> Vec<u8> {
    let container = r#"<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPF" media-type="application/oebps-package+xml"/></rootfiles></container>"#;
    let container = container.replace("OPF", opf);
    let mut all: Vec<(&str, &[u8])> =
        vec![("mimetype", b"application/epub+zip"), ("META-INF/container.xml", container.as_bytes())];
    all.extend(files.iter().map(|(n, b)| (n.as_str(), b.as_slice())));
    archive(&all)
}

/// An archive of these files.
pub fn archive(files: &[(&str, &[u8])]) -> Vec<u8> {
    let mut z = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    for (name, bytes) in files {
        z.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
        z.write_all(bytes).unwrap();
    }
    z.finish().unwrap().into_inner()
}

/// A minimal EPUB of one chapter (a page of text, then `body`) under `heading`, with a style
/// sheet the chapter links.
#[allow(dead_code)]
pub fn epub_full(title: &str, heading: &str, body: &str, css: Option<&str>) -> Vec<u8> {
    epub_with(title, heading, body, css, &[])
}

/// The same with files of its own beside the chapter.
#[allow(dead_code)]
pub fn epub_with(title: &str, heading: &str, body: &str, css: Option<&str>, files: &[(&str, Vec<u8>)]) -> Vec<u8> {
    let mut all: Vec<(String, Vec<u8>)> = Vec::new();
    let mut put = |name: &str, s: &str| all.push((name.into(), s.into()));
    put(
        "OEBPS/content.opf",
        &format!(
            r#"<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">t</dc:identifier><dc:title>{title}</dc:title><dc:language>en</dc:language></metadata><manifest><item id="c" href="c.xhtml" media-type="application/xhtml+xml"/><item id="s" href="css/style.css" media-type="text/css"/></manifest><spine><itemref idref="c"/></spine></package>"#
        ),
    );
    // (with a page of text: the importer leaves out a heading with nothing under it)
    let page = "<p>".to_string() + &"Words of a chapter long enough to be one. ".repeat(60) + "</p>";
    put("OEBPS/css/style.css", css.unwrap_or(""));
    put(
        "OEBPS/c.xhtml",
        &format!(
            r#"<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>T</title><link rel="stylesheet" type="text/css" href="css/style.css"/></head><body><h1>{heading}</h1>{page}{body}</body></html>"#
        ),
    );
    all.extend(files.iter().map(|(name, bytes)| (format!("OEBPS/{name}"), bytes.clone())));
    zipped("OEBPS/content.opf", &all)
}

/// An EPUB of these sections, each a document (its body): named in the book's contents, or
/// not where the name is empty.
#[allow(dead_code)]
pub fn book_of(title: &str, author: &str, sections: &[(&str, String)], files: &[(&str, &[u8])]) -> Vec<u8> {
    let mut all: Vec<(String, Vec<u8>)> = files.iter().map(|(name, b)| (name.to_string(), b.to_vec())).collect();
    let mut put = |name: &str, s: String| all.push((name.into(), s.into()));
    let html = |body: &str| {
        format!(
            r#"<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>T</title></head><body>{body}</body></html>"#
        )
    };
    let (mut items, mut refs, mut nav) = (String::new(), String::new(), String::new());
    for (i, (name, body)) in sections.iter().enumerate() {
        items += &format!(r#"<item id="c{i}" href="c{i}.xhtml" media-type="application/xhtml+xml"/>"#);
        refs += &format!(r#"<itemref idref="c{i}"/>"#);
        if !name.is_empty() {
            nav += &format!(r#"<li><a href="c{i}.xhtml">{name}</a></li>"#);
        }
        put(&format!("c{i}.xhtml"), html(body));
    }
    put("nav.xhtml", html(&format!(r#"<nav epub:type="toc"><ol>{nav}</ol></nav>"#)));
    put(
        "content.opf",
        format!(
            r#"<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">t</dc:identifier><dc:title>{title}</dc:title><dc:creator>{author}</dc:creator><dc:language>en</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>{items}</manifest><spine>{refs}</spine></package>"#
        ),
    );
    zipped("content.opf", &all)
}

/// The same EPUB with one of its files changed.
#[allow(dead_code)]
pub fn edited(epub: &[u8], name: &str, change: impl Fn(String) -> String) -> Vec<u8> {
    changed(epub, name, |b| change(String::from_utf8(b).unwrap()).into_bytes())
}

/// The same EPUB with other bytes for one of its files.
#[allow(dead_code)]
pub fn with(epub: &[u8], name: &str, bytes: &[u8]) -> Vec<u8> {
    changed(epub, name, |_| bytes.to_vec())
}

fn changed(epub: &[u8], name: &str, change: impl Fn(Vec<u8>) -> Vec<u8>) -> Vec<u8> {
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(epub)).unwrap();
    let files: Vec<(String, Vec<u8>)> = (0..z.len())
        .map(|i| {
            let mut f = z.by_index(i).unwrap();
            let mut b = Vec::new();
            std::io::Read::read_to_end(&mut f, &mut b).unwrap();
            (f.name().unwrap().into_owned(), b)
        })
        .map(|(n, b)| if n == name { (n, change(b)) } else { (n, b) })
        .collect();
    archive(&files.iter().map(|(n, b)| (n.as_str(), b.as_slice())).collect::<Vec<_>>())
}

/// A Word file of this body, its title and author as written in its properties.
#[allow(dead_code)]
pub fn docx(body: &str, title: &str, author: &str) -> Vec<u8> {
    docx_with(body, title, author, &[])
}

/// The same, with these parts too, or in place of its own.
#[allow(dead_code)]
pub fn docx_with(body: &str, title: &str, author: &str, parts: &[(&str, &[u8])]) -> Vec<u8> {
    let mut z = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let ns = r#"xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:dc="http://purl.org/dc/elements/1.1/""#;
    for (name, bytes) in [
        (
            "[Content_Types].xml",
            r#"<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>"#.into(),
        ),
        (
            "word/_rels/document.xml.rels",
            r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>"#
                .into(),
        ),
        ("word/document.xml", format!("<w:document {ns}><w:body>{body}</w:body></w:document>")),
        (
            "word/styles.xml",
            format!(
                r#"<w:styles {ns}><w:style w:styleId="H1"><w:name w:val="heading 1"/></w:style><w:style w:styleId="L"><w:name w:val="List Paragraph"/></w:style></w:styles>"#
            ),
        ),
        ("docProps/core.xml", format!("<cp {ns}><dc:title>{title}</dc:title><dc:creator>{author}</dc:creator></cp>")),
    ]
    .into_iter()
    .filter(|(name, _)| parts.iter().all(|p| p.0 != *name))
    .map(|(name, xml)| (name, xml.into_bytes()))
    .chain(parts.iter().map(|&(name, bytes)| (name, bytes.to_vec())))
    {
        z.start_file(name, zip::write::SimpleFileOptions::default()).unwrap();
        z.write_all(&bytes).unwrap();
    }
    z.finish().unwrap().into_inner()
}

/// A PNG's head (all an importer reads of one): `w` by `h`.
#[allow(dead_code)]
pub fn png(w: u32, h: u32) -> Vec<u8> {
    let mut b = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR".to_vec();
    b.extend(w.to_be_bytes());
    b.extend(h.to_be_bytes());
    b.extend([8, 6, 0, 0, 0, 0, 0, 0, 0]);
    b
}
