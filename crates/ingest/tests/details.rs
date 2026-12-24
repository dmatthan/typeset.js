//! Ways of writing an EPUB that lost its text or its order: numbered verses, contents
//! entries that point inside a heading, other encodings, empty tags, tables' spans.
mod common;
use common::{book_of, edited};
use typeset_model::{Book, Kind};

const TEXT: &str = "<p>Words of a chapter long enough to be one, and then some more of them to be sure of it.</p>";

fn read(epub: &[u8]) -> Book {
    typeset_ingest::any(epub, "b.epub").unwrap()
}
fn one(body: &str) -> Vec<u8> {
    book_of("A Book", "Ann Author", &[("Chapter One", format!("<h1>Chapter One</h1>{TEXT}{body}"))], &[])
}
/// The blocks after the chapter's text.
fn after(b: &Book) -> &[typeset_model::Block] {
    &b.sections[0].blocks[1..]
}

#[test]
fn a_verses_number_is_part_of_its_paragraph() {
    let b = read(&one(
        r#"<p><span class="verse">1</span> In the beginning. <span class="verse">2</span> And the earth.</p><p class="reverse universe">Prose.</p><div class="verse">A line<br/>and another</div>"#,
    ));
    let got: Vec<(Kind, &str)> = after(&b).iter().map(|b| (b.kind, &*b.text)).collect();
    assert_eq!(
        got,
        [(Kind::P, "1 In the beginning. 2 And the earth."), (Kind::P, "Prose."), (Kind::Verse, "A line\nand another")]
    );
}

#[test]
fn a_contents_entry_that_points_inside_a_heading_begins_its_chapter_there() {
    let body = format!(
        r#"<h2><a id="a"></a>The First</h2>{TEXT}<h2>The <b id="b">Second</b></h2>{TEXT}<p><a id="c"></a>THE THIRD begins with a paragraph.</p>{TEXT}<table><tr id="d"><td>The Fourth</td><td>1</td></tr></table>{TEXT}"#
    );
    let z = edited(&book_of("A Book", "Ann Author", &[("X", body)], &[]), "nav.xhtml", |s| {
        let li = |id: &str, name: &str| format!("<li><a href=\"c0.xhtml#{id}\">{name}</a></li>");
        let all = [li("a", "The First"), li("b", "The Second"), li("c", "The Third"), li("d", "The Fourth")].concat();
        s.replace("<li><a href=\"c0.xhtml\">X</a></li>", &all)
    });
    let b = read(&z);
    let got: Vec<(&str, &str)> =
        b.sections.iter().map(|s| (&*s.title, s.blocks[0].text.split(' ').next().unwrap())).collect();
    assert_eq!(got, [("The First", "Words"), ("The Second", "Words"), ("The Third", "THE"), ("The Fourth", "The")]);
}

#[test]
fn a_document_that_the_spine_names_twice_is_read_once() {
    // its blocks would have the same keys the second time, and highlights are kept by key
    let refs = r#"<itemref idref="c0"/><itemref idref="c1"/>"#;
    let sections = [("One", "<p>First.</p>".to_string()), ("Two", "<p>Second.</p>".to_string())];
    let book = common::book_of("T", "A", &sections, &[]);
    let b = read(&common::edited(&book, "content.opf", |opf| opf.replace(refs, &refs.repeat(3))));
    let titles: Vec<&str> = b.sections.iter().map(|s| s.title.as_str()).collect();
    assert_eq!((titles, b.sources.len()), (vec!["One", "Two"], 2));
}

#[test]
fn a_document_in_another_encoding_is_read_in_it() {
    let page = |enc: &str| {
        format!(
            "<?xml version=\"1.0\" encoding=\"{enc}\"?><html><body><h1>Café</h1><p>“Déjà vu,” she said — {TEXT}</p></body></html>"
        )
    };
    let latin = |s: &str| -> Vec<u8> {
        s.chars()
            .map(|c| match c {
                '“' => 0x93,
                '”' => 0x94,
                '—' => 0x97,
                c => u8::try_from(c as u32).unwrap(),
            })
            .collect()
    };
    let wide = |s: &str, big: bool| -> Vec<u8> {
        std::iter::once(0xfeff)
            .chain(s.encode_utf16())
            .flat_map(|u| if big { u.to_be_bytes() } else { u.to_le_bytes() })
            .collect()
    };
    let bom = |s: &str| [b"\xef\xbb\xbf".to_vec(), s.into()].concat();
    for (name, bytes) in [
        ("iso-8859-1", latin(&page("iso-8859-1"))),
        ("windows-1252", latin(&page("windows-1252"))),
        ("said to be utf-8", latin(&page("utf-8"))),
        ("utf-16le", wide(&page("utf-16"), false)),
        ("utf-16be", wide(&page("utf-16"), true)),
        ("utf-8 with its mark", bom(&page("utf-8"))),
        ("utf-8 with a byte of it damaged", [page("utf-8").as_bytes(), b"\xff"].concat()),
    ] {
        let z = common::with(&book_of("A Book", "Ann Author", &[("", String::new())], &[]), "c0.xhtml", &bytes);
        let b = read(&z);
        assert_eq!(b.sections[0].title, "Café", "{name}");
        assert!(
            b.sections[0].blocks[0].text.starts_with("“Déjà vu,” she said —"),
            "{name}: {}",
            b.sections[0].blocks[0].text
        );
    }
}

#[test]
fn a_title_is_parted_from_its_subtitle_but_not_from_a_number() {
    let told = |title: &str| {
        let b = read(&book_of(title, "Ann Author", &[("One", "<p>Words of a chapter.</p>".into())], &[]));
        (b.meta.title, b.meta.subtitle)
    };
    let pair = |title: &str, subtitle: &str| (title.to_string(), subtitle.to_string());
    assert_eq!(told("Walden; Or, Life in the Woods"), pair("Walden", "Or, Life in the Woods"));
    assert_eq!(told("Emma: A Novel"), pair("Emma", "A Novel"));
    assert_eq!(told("2001: A Space Odyssey"), pair("2001: A Space Odyssey", ""));
}

#[test]
fn an_empty_author_is_none() {
    let z = edited(&one(""), "content.opf", |s| {
        s.replace("<dc:creator>Ann Author</dc:creator>", "<dc:creator/><dc:date>2020-01-01</dc:date>")
    });
    let b = read(&z);
    assert_eq!((&*b.meta.author, &*b.meta.year, &*b.meta.lang), ("", "2020", "en"));
}

#[test]
fn a_tables_spacer_rows_go_and_its_tall_cells_hold_their_place() {
    let b = read(&one(r#"<table><tr><th>Name</th><th>Born</th><th>Died</th></tr><tr><td colspan="3"></td></tr>
        <tr><td rowspan="2">Ann</td><td>1800</td><td>1850</td></tr><tr><td>or 1801</td><td rowspan="0">?</td></tr>
        <tr><td colspan="2">Bob</td></tr></table>"#));
    let t = after(&b)[0].table.as_ref().unwrap();
    assert_eq!(after(&b)[0].text, "Name\tBorn\tDied\nAnn\t1800\t1850\n\tor 1801\t?\nBob\t");
    assert_eq!((t.cols, t.header_rows, &t.spans[..]), (3, 1, &[1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 1][..]));
}
