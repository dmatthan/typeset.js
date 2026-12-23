//! CFIs, held against the books' own files: every place written is looked up in its document
//! by a walk of this test's own (an XML reader's, not the importer's HTML parser), and read
//! back; and those of the specification and of other readers lead where they say.
use quick_xml::{XmlVersion, events::Event, reader::Reader};
use std::collections::HashMap;
use std::io::{Cursor, Read, Write};
use typeset_engine::cfi::{Cfis, Place, Spot};
use typeset_model::{Block, Book, Kind};

/// A document's texts by the steps to them, as the specification counts.
fn texts(xml: &str) -> HashMap<Vec<u32>, String> {
    let mut out: HashMap<Vec<u32>, String> = HashMap::new();
    let mut reader = Reader::from_str(xml);
    reader.config_mut().expand_empty_elements = true;
    // the steps to the open element, each with how many it has had inside
    let mut open: Vec<u32> = Vec::new();
    let mut had: Vec<u32> = vec![0];
    loop {
        let said = match reader.read_event().unwrap() {
            Event::Start(_) => {
                *had.last_mut().unwrap() += 1;
                open.push(had.last().unwrap() * 2);
                had.push(0);
                continue;
            }
            Event::End(_) => {
                open.pop();
                had.pop();
                continue;
            }
            Event::Text(t) => t.xml_content(XmlVersion::Explicit1_0).into_owned(),
            Event::GeneralRef(r) => match r.resolve_char_ref().unwrap() {
                Some(c) => c.to_string(),
                None => match r.as_ref() {
                    "amp" => "&",
                    "lt" => "<",
                    "gt" => ">",
                    "quot" => "\"",
                    "apos" => "'",
                    "nbsp" => "\u{a0}",
                    other => panic!("&{other};"),
                }
                .to_string(),
            },
            Event::Eof => return out,
            _ => continue,
        };
        // (the root is where the steps begin)
        if let Some((_, inside)) = open.split_first() {
            let steps = [inside, &[had.last().unwrap() * 2 + 1]].concat();
            out.entry(steps).or_default().push_str(&said);
        }
    }
}

/// The steps and the offset of a CFI of one place, after its `!`, less the ids.
fn steps(cfi: &str) -> (Vec<u32>, Option<usize>) {
    let mut plain = String::new();
    let (mut inside, mut escaped) = (false, false);
    for c in cfi.split_once('!').unwrap().1.trim_end_matches(')').chars() {
        match c {
            _ if escaped => escaped = false,
            '^' => escaped = true,
            '[' => inside = true,
            ']' => inside = false,
            c if !inside => plain.push(c),
            _ => {}
        }
    }
    let (path, off) = plain.split_once(':').map_or((plain.as_str(), None), |(p, o)| (p, Some(o.parse().unwrap())));
    (path.split('/').skip(1).map(|n| n.parse().unwrap()).collect(), off)
}

fn u16_at(s: &str, byte: usize) -> u32 {
    s[..byte].encode_utf16().count() as u32
}

/// The documents of a book's spine, by the step that names each.
fn documents(epub: &[u8]) -> HashMap<u32, String> {
    let mut z = zip::ZipArchive::new(Cursor::new(epub)).unwrap();
    let mut file = |name: &str| {
        let mut s = String::new();
        z.by_name(name).unwrap_or_else(|e| panic!("{name}: {e}")).read_to_string(&mut s).unwrap();
        s
    };
    let attr = |s: &str, name: &str| -> Option<String> {
        let at = s.find(&format!(" {name}=\""))? + name.len() + 3;
        Some(s[at..at + s[at..].find('"')?].to_string())
    };
    let opf_path = attr(&file("META-INF/container.xml"), "full-path").unwrap();
    let opf = file(&opf_path);
    let tags = |name: &'static str| opf.split('<').filter(move |t| t.starts_with(name)).map(|t| t.replace('\n', " "));
    let hrefs: HashMap<String, String> =
        tags("item ").filter_map(|t| Some((attr(&t, "id")?, attr(&t, "href")?))).collect();
    let dir = opf_path.rsplit_once('/').map_or(String::new(), |(d, _)| format!("{d}/"));
    tags("itemref")
        .enumerate()
        .map(|(i, t)| (2 * (i as u32 + 1), file(&format!("{dir}{}", hrefs[&attr(&t, "idref").unwrap()]))))
        .collect()
}

fn fixture(name: &str) -> Vec<u8> {
    std::fs::read(format!("{}/../../{name}", env!("CARGO_MANIFEST_DIR"))).unwrap()
}

/// Every word of every paragraph: its CFI leads to the same word in the document as an XML
/// reader has it, and back to it in the book.
#[test]
fn every_place_leads_to_its_words_in_the_file_and_back() {
    let names = [
        "bench/fixtures/thursday.epub",
        "bench/fixtures/original.epub",
        "bench/fixtures/rich.epub",
        "bench/fixtures/tables.epub",
        "site/public/sample.epub",
    ];
    std::thread::scope(|scope| {
        for name in names {
            scope.spawn(move || round(name));
        }
    });
}

fn round(name: &str) {
    let epub = fixture(name);
    let book = typeset_ingest::any(&epub, name).unwrap();
    let cfis = Cfis::new(&book);
    let docs: HashMap<u32, _> = documents(&epub).into_iter().map(|(i, d)| (i, texts(&d))).collect();
    let mut words = 0;
    for b in book.sections.iter().flat_map(|s| &s.blocks) {
        if b.text.is_empty() {
            continue;
        }
        let of = book.sources.iter().find(|s| s.blocks.iter().any(|(k, _)| *k == b.key));
        let doc = &docs[&of.unwrap_or_else(|| panic!("{name}: no place for {:?}", b.text)).item];
        // (a book's paragraphs are many: every word of some, the first and last of all)
        let starts: Vec<usize> = b.text.split_word_starts().collect();
        for (i, &at) in starts.iter().enumerate() {
            if i > 0 && i + 1 < starts.len() && b.key % 7 != 0 {
                continue;
            }
            let word = b.text[at..].split(|c: char| !c.is_alphanumeric()).next().unwrap();
            let place = (b.key, u16_at(&b.text, at));
            let cfi = cfis.write(place, place).unwrap();
            if let (path, Some(off)) = steps(&cfi) {
                let units: Vec<u16> =
                    doc.get(&path).unwrap_or_else(|| panic!("{name}: {cfi}")).encode_utf16().collect();
                let there = String::from_utf16_lossy(&units[off..]);
                // (a word in two styles is two texts)
                let seen = there.split(|c: char| !c.is_alphanumeric()).next().unwrap();
                assert!(!seen.is_empty() && word.starts_with(seen), "{name}: {cfi} is {seen:?}, not {word:?}");
                assert_eq!(cfis.read(&cfi).unwrap(), [Spot { off: place.1, ..spot(&book, b) }], "{name}: {cfi}");
                words += 1;
            }
        }
        let end = (b.key, u16_at(&b.text, b.text.len()));
        let cfi = cfis.write((b.key, 0), end).unwrap();
        let ends = cfis.read(&cfi).unwrap();
        if !matches!(b.kind, Kind::Image | Kind::Pre) {
            assert_eq!((&ends[0].key, ends[0].off), (&spot(&book, b).key, 0), "{name}: {cfi}");
            // (what stands for an element ends with it: a formula at a paragraph's end)
            assert!(ends[1].key == ends[0].key && ends[1].off <= end.1, "{name}: {cfi}");
        }
    }
    assert!(words > 50, "{name}: {words} words looked up");
}

trait Words {
    fn split_word_starts(&self) -> impl Iterator<Item = usize>;
}
impl Words for str {
    fn split_word_starts(&self) -> impl Iterator<Item = usize> {
        let mut last = ' ';
        self.char_indices().filter_map(move |(i, c)| {
            let starts = c.is_alphanumeric() && !last.is_alphanumeric();
            last = c;
            starts.then_some(i)
        })
    }
}

fn spot(book: &Book, b: &Block) -> Spot {
    let sec = book.sections.iter().position(|s| s.blocks.iter().any(|x| x.key == b.key)).unwrap();
    Spot { sec, key: format!("{:016x}", b.key), off: 0 }
}

/// The specification's example (its section 2.1's package and document), with a page more so
/// that it is read as a chapter.
fn example() -> Book {
    let opf = r#"<?xml version="1.0"?><package version="2.0" unique-identifier="bookid" xmlns="http://www.idpf.org/2007/opf"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>T</dc:title><dc:language>en</dc:language></metadata><manifest><item id="toc" properties="nav" href="toc.xhtml" media-type="application/xhtml+xml"/><item id="titlepage" href="titlepage.xhtml" media-type="application/xhtml+xml"/><item id="chapter01" href="chapter01.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref id="titleref" idref="titlepage"/><itemref id="chap01ref" idref="chapter01"/></spine></package>"#;
    let page = "Words of a chapter long enough to be one. ".repeat(9);
    let chapter = format!(
        "<html xmlns=\"http://www.w3.org/1999/xhtml\">\n<head>\n<title>…</title>\n</head>\n<body id=\"body01\">\n<p>{page}</p>\n<p>…</p>\n<p>…</p>\n<p>…</p>\n<p id=\"para05\">xxx<em>yyy</em>0123456789</p>\n<p>…</p>\n<p>…</p>\n<img id=\"svgimg\" src=\"foo.svg\" alt=\"…\"/>\n<p>…</p>\n<p>…</p>\n</body>\n</html>"
    );
    let container = r#"<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="p.opf" media-type="application/oebps-package+xml"/></rootfiles></container>"#;
    let title =
        r#"<html xmlns="http://www.w3.org/1999/xhtml"><head><title>T</title></head><body><p>T</p></body></html>"#;
    let mut z = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let files = [
        ("META-INF/container.xml", container),
        ("p.opf", opf),
        ("titlepage.xhtml", title),
        ("chapter01.xhtml", &chapter),
    ];
    for (name, body) in files {
        z.start_file(name, zip::write::SimpleFileOptions::default()).unwrap();
        z.write_all(body.as_bytes()).unwrap();
    }
    typeset_ingest::any(&z.finish().unwrap().into_inner(), "b.epub").unwrap()
}

/// The text a CFI leads to: what follows its place, or what is between its two.
fn text(book: &Book, cfi: &str) -> String {
    let spots = Cfis::new(book).read(cfi).unwrap_or_else(|| panic!("{cfi} is not read"));
    let blocks: Vec<&Block> = book.sections.iter().flat_map(|s| &s.blocks).collect();
    let of = |s: &Spot| blocks.iter().find(|b| format!("{:016x}", b.key) == s.key).unwrap();
    let units = |s: &Spot| of(s).text.encode_utf16().collect::<Vec<u16>>();
    match &spots[..] {
        [at] => String::from_utf16_lossy(&units(at)[at.off as usize..]),
        [a, b] => String::from_utf16_lossy(&units(a)[a.off as usize..b.off as usize]),
        _ => unreachable!(),
    }
}

#[test]
fn the_specifications_own_lead_where_it_says() {
    let book = example();
    for (cfi, there) in [
        ("epubcfi(/6/4[chap01ref]!/4[body01]/10[para05]/3:10)", ""),
        ("epubcfi(/6/4[chap01ref]!/4[body01]/10[para05]/1:0)", "xxxyyy0123456789"),
        ("epubcfi(/6/4[chap01ref]!/4[body01]/10[para05]/2/1:0)", "yyy0123456789"),
        ("epubcfi(/6/4[chap01ref]!/4[body01]/10[para05]/2/1:3)", "0123456789"),
        ("epubcfi(/6/4[chap01ref]!/4[body01]/10[para05]/3:5)", "56789"),
        ("epubcfi(/6/4!/4/10/3:5)", "56789"),
        ("epubcfi(/6/4[chap01ref]!/4[body01]/10[para05]/3:2[xx,y])", "23456789"),
        ("epubcfi(/6/4[chap01ref]!/4[body01]/10[para05]/2/1:2[;s=b])", "y0123456789"),
        ("epubcfi(/6/4[chap01ref]!/4[body01]/10[para05],/2/1:1,/3:4)", "yy0123"),
        ("epubcfi(/6/4[chap01ref]!/4[body01]/10[para05]/3,:1,:4)", "123"),
        // moved: an id wins over its step, a spine's item's too
        ("epubcfi(/6/4!/4/20[para05]/3:5)", "56789"),
        ("epubcfi(/6/14[chap01ref]!/4/10/3:5)", "56789"),
        // an element alone is its beginning
        ("epubcfi(/6/4!/4/10)", "xxxyyy0123456789"),
        ("epubcfi(/6/4!/4/10/2)", "yyy0123456789"),
        // between two paragraphs, and past the end of a text: the next there is, the text's end
        ("epubcfi(/6/4!/4/9:1)", "xxxyyy0123456789"),
        ("epubcfi(/6/4!/4/10/1:90)", "yyy0123456789"),
        ("epubcfi(/6/4!/4/10/3:90)", ""),
        // what was left out (its title page), and what is past the end
        ("epubcfi(/6/8!/4/2/1:0)", ""),
    ] {
        assert_eq!(text(&book, cfi), there, "{cfi}");
    }
    assert!(text(&book, "epubcfi(/6/2[titleref]!/4/2/1:0)").starts_with("Words of a chapter"));
    assert!(text(&book, "epubcfi(/6/4)").starts_with("Words of a chapter"));
}

#[test]
fn what_is_written_is_as_the_specification_has_it() {
    let book = example();
    let b = book.sections.iter().flat_map(|s| &s.blocks).find(|b| b.text.starts_with("xxx")).unwrap();
    let cfi = |s, e| Cfis::new(&book).write((b.key, s), (b.key, e)).unwrap();
    assert_eq!(cfi(11, 11), "epubcfi(/6/4[chap01ref]!/4[body01]/10[para05]/3:5)");
    assert_eq!(cfi(4, 10), "epubcfi(/6/4[chap01ref]!/4[body01]/10[para05],/2/1:1,/3:4)");
    // a stretch that ends with a text ends in it, not where the next begins
    assert_eq!(cfi(0, 3), "epubcfi(/6/4[chap01ref]!/4[body01]/10[para05],/1:0,/1:3)");
}

#[test]
fn what_is_no_cfi_is_refused_and_a_book_without_them_has_none() {
    let book = example();
    for no in [
        "",
        "/6/4!/4",
        "epubcfi()x",
        "epubcfi(/6/4",
        "epubcfi(6/4)",
        "epubcfi(/6/4!/4,/2)",
        "epubcfi(/6/4[a)",
        "epubcfi(/99999999999)",
        "epubcfi(/6/4,/1,/2,/3)",
        "epubcfi()",
    ] {
        assert_eq!(Cfis::new(&book).read(no), None, "{no:?}");
    }
    let md = typeset_ingest::any(b"# One\n\nSome words.\n", "a.md").unwrap();
    let start: Place = (md.sections[0].blocks[0].key, 0);
    let cfis = Cfis::new(&md);
    assert_eq!((cfis.write(start, start), cfis.read("epubcfi(/6/4!/4/2)")), (None, None));
}
