//! Files that once crashed the importer (a crash on the web stops the engine), made small.
mod common;
use common::epub_full;

/// A minimal EPUB of one chapter with this body.
fn epub_of(body: &str) -> Vec<u8> {
    epub_titled("T", "One", body)
}

/// The same, with the book's title and the chapter's heading.
fn epub_titled(title: &str, heading: &str, body: &str) -> Vec<u8> {
    epub_full(title, heading, body, None)
}

/// Every run and link of every block lies on the block's own characters.
fn sound(b: &typeset_model::Book) {
    for blk in b.sections.iter().flat_map(|s| &s.blocks) {
        let ok = |a: u32, z: u32| {
            a <= z
                && z as usize <= blk.text.len()
                && blk.text.is_char_boundary(a as usize)
                && blk.text.is_char_boundary(z as usize)
        };
        for r in &blk.runs {
            assert!(ok(r.start, r.end), "run {r:?} in {:?}", blk.text);
        }
        for l in &blk.links {
            assert!(ok(l.start, l.end), "link {}..{} in {:?}", l.start, l.end, blk.text);
        }
    }
}

#[test]
fn a_table_cell_with_line_breaks_keeps_its_links_and_styles_in_place() {
    // (Gutenberg's illustrated books: "Full Size<br/>&#160;&#160; <a>Original Archive</a>")
    let body = r##"<p>Text <a href="#n">1</a>.</p><table><tr><td><b>Full</b><br/>Size&#160;&#160;<a href="#x">Original</a></td><td>B<br/><i>two</i></td></tr></table><p id="x">Target.</p><p id="n">Note.</p>"##;
    let b = typeset_ingest::any(&epub_of(body), "t.epub").unwrap();
    sound(&b);
    let t = b.sections.iter().flat_map(|s| &s.blocks).find(|b| b.kind == typeset_model::Kind::Table).unwrap();
    assert_eq!(t.text, "Full\u{2028}Size\u{a0}\u{a0}Original\tB\u{2028}two");
    let l = &t.links[0];
    assert_eq!(&t.text[l.start as usize..l.end as usize], "Original");
    let it = t.runs.iter().find(|r| r.style & typeset_model::style::ITALIC != 0).unwrap();
    assert_eq!(&t.text[it.start as usize..it.end as usize], "two");
}

#[test]
fn a_story_printed_whole_under_the_books_title_is_the_book() {
    // (Gutenberg's "The Yellow Wallpaper": one section, headed with the title. Taken for a title
    // page it would be left out, and the book would have "no readable text")
    let story = "<hr/>".to_string() + &"<p>It is very seldom that mere ordinary people like John and myself secure ancestral halls for the summer.</p>".repeat(60);
    let b =
        typeset_ingest::any(&epub_titled("The Yellow Wallpaper", "The Yellow Wallpaper", &story), "t.epub").unwrap();
    assert_eq!(b.sections.len(), 1);
    assert_eq!(b.sections[0].kind, typeset_model::SectionKind::Chapter);
    assert_eq!(b.sections[0].blocks[0].kind, typeset_model::Kind::P);
}

#[test]
fn a_document_of_headings_only_reads_them_as_text() {
    // (Word files where every line is styled "Title": as chapters they were all empty)
    let b = typeset_ingest::any(
        b"# Sample Word Document\n\n# This is a sample document having bookmarks.\n\n# And a third line.\n",
        "notes.md",
    )
    .unwrap();
    let text: Vec<&str> = b.sections.iter().flat_map(|s| &s.blocks).map(|b| b.text.as_str()).collect();
    assert_eq!(text, ["Sample Word Document", "This is a sample document having bookmarks.", "And a third line."]);
}

#[test]
fn files_that_are_not_books_say_what_they_are() {
    // (the messages reach readers on any site the package is on: they name no product)
    let err = |b: &[u8], n: &str| {
        let e = typeset_ingest::any(b, n).err().map(|e| e.to_string()).unwrap_or_default();
        assert!(!e.contains("Volumen"), "{e}");
        assert!(!e.ends_with('.'), "shown in brackets, before a full stop: {e}");
        e
    };
    assert!(err(b"%PDF-1.7\n\x00\x01binary", "a.pdf").starts_with("it is a PDF"));
    assert!(err(b"\xff\xd8\xff\xe0\x00\x10JFIF", "IMG_0001.jpg").starts_with("it is an image"));
    assert!(err(b"\xff\xd8\xff\xe0\x00\x10JFIF", "book.epub").starts_with("it is an image"));
    let mut mobi = vec![0u8; 80];
    mobi[60..68].copy_from_slice(b"BOOKMOBI");
    assert!(err(&mobi, "b.azw3").starts_with("it is a Kindle book;"));
    // (its first record, at the place its table gives, says whether it is locked; a table that
    // points past the end says nothing)
    mobi.resize(82, 0);
    mobi[78..82].copy_from_slice(&82u32.to_be_bytes());
    assert!(err(&mobi, "b.azw3").starts_with("it is a Kindle book;"));
    mobi.resize(100, 0);
    assert!(err(&mobi, "b.azw3").starts_with("it is a Kindle book;"));
    mobi[95] = 2;
    assert!(err(&mobi, "b.azw3").starts_with("it is a Kindle book with copy protection"));
    // markup that is no Markdown: its tags were read as the book's words
    let fb2 = "<?xml version=\"1.0\"?>\n<FictionBook xmlns=\"http://www.gribuser.ru/xml/fictionbook/2.0\"><body/></FictionBook>";
    assert!(err(fb2.as_bytes(), "a.fb2").starts_with("it is a FictionBook"));
    assert!(err(&common::archive(&[("a.fb2", fb2.as_bytes())]), "a.fb2.zip").starts_with("it is a FictionBook"));
    assert!(err(b"\xef\xbb\xbf\n<!DOCTYPE html><html><p>Hello.</p></html>", "a.html").starts_with("it is a web page"));
    assert!(err(b"<html><p>Hello.</p></html>", "a.txt").starts_with("it is a web page"));
    assert!(err(b"<?xml version=\"1.0\"?><html/>", "a.xhtml").starts_with("it is a web page"));
    assert!(err(b"<?xml version=\"1.0\"?><note/>", "a.xml").starts_with("it is an XML file"));
    let pages = common::archive(&[("1.jpg", b"JPG"), ("in/2.PNG", b"PNG")]);
    assert!(err(&pages, "a.cbz").starts_with("it is an archive of pictures"));
    // (Markdown may begin with a piece of HTML)
    assert!(typeset_ingest::any(b"<div align=\"center\">\n\n# One\n\n</div>\n\nWords.", "a.md").is_ok());
    assert!(err(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1\x00\x00", "draft.doc").starts_with("it is an older Word document"));
    assert!(err(b"{\\rtf1\\ansi hello}", "draft.rtf").starts_with("it is in Rich Text Format"));
    // bytes that are no text at all
    let noise: Vec<u8> = (0..4000u32).map(|i| (i.wrapping_mul(2654435761) >> 13) as u8).collect();
    assert!(err(&noise, "x.bin").starts_with("it is not a book"));
}

#[test]
fn old_text_files_and_utf16_ones_read_as_written() {
    let text = |b: &[u8]| typeset_ingest::any(b, "t.txt").unwrap().sections[0].blocks[0].text.clone();
    // Windows-1252: curly quotes, a dash, an e acute
    assert_eq!(text(b"\x93Caf\xe9\x94 \x97 open."), "\u{201c}Café\u{201d} \u{2014} open.");
    let mut u16le = vec![0xff, 0xfe];
    u16le.extend("Hello, world.".encode_utf16().flat_map(u16::to_le_bytes));
    assert_eq!(text(&u16le), "Hello, world.");
    assert_eq!(text(b"\xef\xbb\xbfWith a mark."), "With a mark.");
}

#[test]
fn the_publishers_styles_hide_what_they_hide_and_style_what_they_style() {
    // (an InDesign-style book: a layout note hidden by its class, styles by class, a
    // Kindle-only heading, a page number hidden inline)
    let css = r#"
        .layout { display: none }
        span.it, .emph { font-style: italic }
        .bd { font-weight: 700 }
        .sc { font-variant: small-caps }
        p.epigraph { font-style: italic }
        @media amzn-kf8 { .kindle { display: none } }
        @media print { .screen-only { display: none } }
    "#;
    let body = r#"<p class="layout">LAYOUT 2</p>
        <p>He said <span class="it">never</span> and <span class="bd">always</span>, in <span class="sc">Rome</span>.<span style="display:none">p. 12</span></p>
        <p class="epigraph">All is <span style="font-style: normal">opinion</span>.</p>
        <p class="kindle">Shown here.</p><p class="screen-only">Also shown.</p>"#;
    let b = typeset_ingest::any(&epub_full("T", "One", body, Some(css)), "t.epub").unwrap();
    let text: Vec<&str> = b.sections.iter().flat_map(|s| &s.blocks).map(|b| b.text.as_str()).collect();
    assert!(!text.iter().any(|t| t.contains("LAYOUT")), "{text:?}");
    let said = b.sections.iter().flat_map(|s| &s.blocks).find(|b| b.text.starts_with("He said")).unwrap();
    assert_eq!(said.text, "He said never and always, in Rome.");
    let styled = |w: &str, bit: u8| {
        let at = said.text.find(w).unwrap() as u32;
        said.runs.iter().any(|r| r.start <= at && r.end >= at + w.len() as u32 && r.style & bit != 0)
    };
    assert!(styled("never", typeset_model::style::ITALIC));
    assert!(styled("always", typeset_model::style::BOLD));
    assert!(styled("Rome", typeset_model::style::SMALLCAPS));
    let epi = b.sections.iter().flat_map(|s| &s.blocks).find(|b| b.text.starts_with("All is")).unwrap();
    // the paragraph is italic, the word set upright within it is not
    let it: String = epi
        .runs
        .iter()
        .filter(|r| r.style & typeset_model::style::ITALIC != 0)
        .map(|r| &epi.text[r.start as usize..r.end as usize])
        .collect();
    assert!(it.starts_with("All is") && !it.contains("opinion"), "{it:?}");
    assert!(text.contains(&"Shown here.") && text.contains(&"Also shown."));
}

#[test]
fn what_the_press_cannot_set_is_kept_as_drawn_and_tables_of_data_stay_tables() {
    let path = format!("{}/../../bench/fixtures/rich.epub", env!("CARGO_MANIFEST_DIR"));
    let b = typeset_ingest::any(&std::fs::read(path).unwrap(), "rich.epub").unwrap();
    let blocks: Vec<_> = b.sections.iter().flat_map(|s| &s.blocks).collect();
    let rich: Vec<_> = blocks
        .iter()
        .filter_map(|x| x.image)
        .map(|i| &b.images[i as usize])
        .filter(|i| i.mime == typeset_model::RICH)
        .collect();
    assert_eq!(rich.len(), 3, "the genealogy, the figure, the formula");
    let tree = String::from_utf8(rich[0].bytes.clone()).unwrap();
    // well-formed, its tree's lines from the style sheet, their colour the ink's, no faces
    assert!(
        tree.contains("<table class=\"genealogy\">") && tree.contains("td.br { border-right: 1px solid currentColor;"),
        "{tree}"
    );
    assert!(!tree.contains("Garamond") && !tree.contains("#333"));
    assert!(rich[0].alt.contains("Edward III") && rich[0].alt.contains("John of Gaunt"));
    assert!(String::from_utf8(rich[1].bytes.clone()).unwrap().contains("<svg xmlns=\"http://www.w3.org/2000/svg\""));
    assert!(
        String::from_utf8(rich[2].bytes.clone())
            .unwrap()
            .contains("<math xmlns=\"http://www.w3.org/1998/Math/MathML\"")
    );
    assert_eq!((rich[0].w, rich[0].h), (0, 0), "measured by the reader");
    assert!(blocks.iter().any(|x| x.kind == typeset_model::Kind::Table && x.text.starts_with("Reign\tBegan")));
}

#[test]
fn the_publishers_alignment_centres_and_sets_right_without_adding_italic() {
    let css = ".c { text-align: center } .r { text-align: right } p.centre-ish { text-align: left }";
    let body = r#"<p class="c">To my brother</p><p class="r">London, 1910.</p><p class="center centre-ish">Not centred: the sheet says left.</p><p class="c"><i>In italic</i> as written.</p>"#;
    let b = typeset_ingest::any(&epub_full("T", "One", body, Some(css)), "t.epub").unwrap();
    let find = |t: &str| b.sections.iter().flat_map(|s| &s.blocks).find(|x| x.text.starts_with(t)).unwrap();
    assert_eq!(find("To my brother").kind, typeset_model::Kind::Center);
    assert!(
        find("To my brother").runs.iter().all(|r| r.style & typeset_model::style::ITALIC == 0),
        "centred, upright as written"
    );
    assert_eq!(find("London").kind, typeset_model::Kind::Attrib);
    assert_eq!(find("Not centred").kind, typeset_model::Kind::P);
    let it = find("In italic");
    assert_eq!(it.kind, typeset_model::Kind::Center);
    assert!(
        it.runs.iter().any(|r| r.style & typeset_model::style::ITALIC != 0
            && &it.text[r.start as usize..r.end as usize] == "In italic")
    );
}

/// However deep a page is nested, what it says is read: walking it takes no more of the
/// stack than a page has levels (a stack that runs out ends the process).
#[test]
fn a_page_nested_thousands_deep_is_read_in_order() {
    let deep = |tag: &str, inside: &str| {
        let n = 5_000;
        format!("{}{inside}{}", format!("<{tag}>").repeat(n), format!("</{tag}>").repeat(n))
    };
    let body = format!(
        "<p>Before.</p>{}<p>A {} b.</p>{}<p>After.</p>",
        deep("div", "one <p>Two.</p> three"),
        deep("span", "four"),
        deep("blockquote", "<p>Five.</p>"),
    );
    let b = typeset_ingest::any(&epub_of(&body), "t.epub").unwrap();
    let text: Vec<&str> = b.sections.iter().flat_map(|s| &s.blocks).map(|b| b.text.as_str()).collect();
    let at = text.iter().position(|t| *t == "Before.").unwrap();
    // (which words are a paragraph is not kept so deep, only their order)
    assert_eq!(text[at..].join(" "), "Before. one Two. three A four b. Five. After.");
}

#[test]
fn a_small_file_that_unpacks_to_far_more_than_a_book_is_refused() {
    // (a chapter of spaces packs a thousand times smaller: 80 MB of it is refused before it
    // is read as a page, which would take many times that)
    let spaces = " ".repeat(80 << 20);
    let book = epub_of(&format!("<p>{spaces}</p>"));
    let word = common::docx(&format!("<w:p><w:r><w:t>{spaces}</w:t></w:r></w:p>"), "T", "A");
    for (bytes, name) in [(book, "a.epub"), (word, "a.docx")] {
        assert!(bytes.len() < 1 << 20);
        let start = std::time::Instant::now();
        let e = typeset_ingest::any(&bytes, name).unwrap_err().to_string();
        assert!(e.contains("too large"), "{name}: {e}");
        assert!(start.elapsed().as_secs() < 5, "{name}: {:?}", start.elapsed());
    }
}

#[test]
fn a_class_makes_a_signature_only_by_a_whole_word() {
    let of = |class: &str| {
        let bytes = epub_of(&format!(r#"<p class="{class}">Ann Author, 1851</p>"#));
        let b = typeset_ingest::any(&bytes, "b.epub").unwrap();
        b.sections.iter().flat_map(|s| &s.blocks).find(|x| x.text.starts_with("Ann Author")).unwrap().kind
    };
    for class in ["copyright", "design-note", "assigned"] {
        assert_eq!(of(class), typeset_model::Kind::P, "{class}");
    }
    for class in ["right", "signature", "text-right", "sign"] {
        assert_eq!(of(class), typeset_model::Kind::Sign, "{class}");
    }
}

#[test]
fn a_word_file_that_cannot_be_read_says_why() {
    let err = |b: &[u8]| typeset_ingest::any(b, "a.docx").err().unwrap().to_string();
    // damaged: its text does not match its checksum
    let mut z = common::archive(&[("word/document.xml", b"<w:document>words words words</w:document>")]);
    let at = 30 + "word/document.xml".len();
    z[at + 8] ^= 1;
    assert_eq!(err(&z), "it is damaged");
    assert_eq!(err(&common::archive(&[("a.xml", b"<a/>")])), "it is not a Word document");
    // (Word keeps a document with a password in the container of its older format)
    assert!(err(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1").contains("password"));
}

/// Reads a book with the stack that the engine has as WebAssembly, and in time that a file of a
/// few megabytes can be expected to take.
fn bounded(bytes: Vec<u8>, name: &'static str) -> typeset_model::Book {
    let start = std::time::Instant::now();
    let import = move || typeset_ingest::any(&bytes, name).unwrap();
    let book = std::thread::Builder::new().stack_size(1 << 20).spawn(import).unwrap().join().unwrap();
    assert!(start.elapsed().as_secs() < 10, "{:?}", start.elapsed());
    book
}

fn texts(b: &typeset_model::Book) -> Vec<&str> {
    b.sections.iter().flat_map(|s| &s.blocks).map(|b| b.text.as_str()).collect()
}

#[test]
fn style_rules_nested_thousands_deep_are_read() {
    let n = 100_000;
    let css = format!(
        "{}.a {{ font-style: italic }}{}.b {{ font-weight: bold }}",
        "@media screen {".repeat(n / 2) + &"@supports (color: red) {".repeat(n / 2),
        "}".repeat(n)
    );
    let b = bounded(epub_full("T", "One", r#"<p class="a">In a.</p><p class="b">In b.</p>"#, Some(&css)), "t.epub");
    let style = |t: &str| {
        let block = b.sections[0].blocks.iter().find(|x| x.text == t).unwrap();
        block.runs.iter().map(|r| r.style).collect::<Vec<_>>()
    };
    assert_eq!(style("In a."), [typeset_model::style::ITALIC]);
    assert_eq!(style("In b."), [typeset_model::style::BOLD]);
}

#[test]
fn a_drawing_nested_thousands_deep_is_kept() {
    let n = 100_000;
    let svg = format!(r#"<svg viewBox="0 0 9 9">{}<path d="M0 0L9 9"/>{}</svg>"#, "<g>".repeat(n), "</g>".repeat(n));
    let page = r#"<p><img src="d.svg" alt="A line"/></p>"#;
    let b = bounded(common::epub_with("T", "One", page, None, &[("d.svg", svg.into_bytes())]), "t.epub");
    assert_eq!(b.images.len(), 1);
    assert!(String::from_utf8(b.images[0].bytes.clone()).unwrap().contains(r#"<path d="M0 0L9 9">"#));
}

/// A Word file's tables and text boxes, deeper than Word nests them.
#[test]
fn a_word_file_nested_thousands_deep_is_read() {
    let p = |t: &str| format!("<w:p><w:r><w:t>{t}</w:t></w:r></w:p>");
    let n = 50_000;
    let table = format!("<w:tbl><w:tr><w:tc>{}", p("In."));
    let tables = table.repeat(n) + &"</w:tc></w:tr></w:tbl>".repeat(n);
    let box_ = "<w:p><w:r><w:t>In.</w:t></w:r><w:r><w:txbxContent>";
    let boxes = box_.repeat(n) + &"</w:txbxContent></w:r></w:p>".repeat(n);
    for body in [tables, boxes] {
        let b = bounded(common::docx(&[p("Before."), body, p("After.")].concat(), "T", "A"), "t.docx");
        let t = texts(&b);
        assert_eq!((t[0], t[1], t[t.len() - 1]), ("Before.", "In.", "After."));
    }
}

#[test]
fn a_word_file_cut_short_in_a_part_for_older_programs_is_read() {
    let body = "<w:tbl><w:tr><w:tc><w:p><w:r><w:t>In a cell.</w:t></w:r></w:p><mc:Fallback>";
    let cut = format!("<w:document><w:body>{body}");
    let b = bounded(common::docx_with("", "T", "A", &[("word/document.xml", cut.as_bytes())]), "t.docx");
    assert_eq!(texts(&b), ["In a cell."]);
}

/// The time a file takes grows with its size, not with the square of it.
#[test]
fn a_long_run_of_one_thing_takes_no_longer_than_other_text() {
    let words = "<p>Words of a chapter long enough to be one, and to be kept.</p>".repeat(3);
    let n = 400_000;
    let of = |page: String| (common::book_of("T", "A", &[("One", page + &words)], &[]), "t.epub");
    let css = format!("{}{}.a {{ font-style: italic }}", "@a;".repeat(n), "@a{}".repeat(n));
    let files: [(&str, (Vec<u8>, &'static str)); 7] = [
        ("openings of italic", (" _a".repeat(n).into_bytes(), "t.txt")),
        ("rules in Markdown", (("---\n\n".repeat(n) + "Words.").into_bytes(), "t.md")),
        ("at-rules", (epub_full("T", "One", "", Some(&css)), "t.epub")),
        ("rules", of("<hr/>".repeat(n))),
        ("headings", of("<h2>Two</h2>".repeat(n / 2))),
        ("blank lines", of(format!("<pre>{}End</pre>", "\n".repeat(n)))),
        ("notes", of(format!("<aside><ol>{}</ol></aside>", r#"<li id="n">A note.</li>"#.repeat(n)))),
    ];
    for (what, (bytes, name)) in files {
        println!("{what}");
        bounded(bytes, name);
    }
}
