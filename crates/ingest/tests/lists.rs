//! Lists: how deep each item is and what marks it, the same from an EPUB, Markdown and Word,
//! and in the EPUB a sample of them is written as.
mod common;
use typeset_model::{Book, Kind};

/// Each block of the last section: a list's item as its depth, its mark and its text; another
/// as its text.
fn items(b: &Book) -> Vec<String> {
    let blocks = &b.sections.last().unwrap().blocks;
    let said = |b: &typeset_model::Block| match b.kind {
        Kind::Li => format!("{} [{}] {}", b.listed().0, b.listed().1, b.text),
        _ => b.text.clone(),
    };
    blocks.iter().map(said).collect()
}

/// What a chapter's body in an EPUB comes out as, after words enough to make it a chapter; and
/// once more from the EPUB written of it.
fn epub(body: &str, css: Option<&str>) -> Vec<String> {
    let words = format!("<p>{}</p>", "Words of a chapter. ".repeat(80));
    let book = typeset_ingest::epub(&common::epub_full("T", "One", &(words + body), css)).unwrap();
    let again = typeset_ingest::epub(&typeset_ingest::write::epub(&book).unwrap()).unwrap();
    assert_eq!(items(&again), items(&book), "written and read again");
    items(&book).into_iter().skip_while(|t| !t.starts_with("Words of a chapter.")).skip(1).collect()
}

const LIST: [&str; 7] = [
    "0 [1.] First",
    "0 [2.] Second",
    "1 [•] inner",
    "1 [•] another",
    "0 [] and more of the second",
    "0 [3.] Third",
    "After.",
];

#[test]
fn a_list_is_the_same_from_each_kind_of_file() {
    let html = "<ol><li>First</li><li><p>Second</p><ul><li>inner</li><li><p>another</p></li></ul>\
        <p>and more of the second</p></li><li>Third</li></ol><p>After.</p>";
    assert_eq!(epub(html, None), LIST);

    let md =
        "# One\n\n1. First\n2. Second\n\n   - inner\n   - another\n\n   and more of the second\n\n3. Third\n\nAfter.\n";
    assert_eq!(items(&typeset_ingest::any(md.as_bytes(), "a.md").unwrap()), LIST);

    let p = |pr: &str, t: &str| format!("<w:p><w:pPr>{pr}</w:pPr><w:r><w:t>{t}</w:t></w:r></w:p>");
    let num = |level: u8| format!(r#"<w:numPr><w:ilvl w:val="{level}"/><w:numId w:val="4"/></w:numPr>"#);
    let body = [
        p(r#"<w:pStyle w:val="H1"/>"#, "One"),
        p(&num(0), "First"),
        p(&num(0), "Second"),
        p(&num(1), "inner"),
        p(&num(1), "another"),
        p(r#"<w:pStyle w:val="L"/>"#, "and more of the second"),
        p(&num(0), "Third"),
        p("", "After."),
    ];
    let numbering = r#"<w:numbering xmlns:w="w"><w:abstractNum w:abstractNumId="0">
        <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl>
        <w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="o"/></w:lvl></w:abstractNum>
        <w:num w:numId="4"><w:abstractNumId w:val="0"/></w:num></w:numbering>"#;
    let docx = common::docx_with(&body.concat(), "T", "A", &[("word/numbering.xml", numbering.as_bytes())]);
    assert_eq!(items(&typeset_ingest::any(&docx, "a.docx").unwrap()), LIST);
}

#[test]
fn an_epubs_list_counts_and_is_marked_as_a_browser_would() {
    let got = epub(
        r#"<ol start="9"><li>a</li><li>b</li><li value="20">c</li><li>d</li></ol>
        <p>-</p><ol type="i" reversed="reversed"><li>a</li><li>b</li><li>c</li></ol>
        <p>-</p><ol class="alpha"><li>a</li><li>b</li></ol>
        <p>-</p><ul class="bare"><li>a</li><li>b</li></ul>
        <p>-</p><ul><li>a<ol><li>b<ul><li>c</li></ul></li></ol></li></ul>"#,
        Some(".alpha { list-style: inside upper-alpha } .bare { list-style-type: none }"),
    );
    let want = "0 [9.] a|0 [10.] b|0 [20.] c|0 [21.] d|-|0 [iii.] a|0 [ii.] b|0 [i.] c|-|0 [A.] a|0 [B.] b\
        |-|0 [] a|0 [] b|-|0 [•] a|1 [1.] b|2 [•] c";
    assert_eq!(got.join("|"), want);
}

#[test]
fn a_quotation_in_a_list_is_a_quotation_and_a_list_in_one_a_list() {
    let got = epub(
        "<ul><li>said:<blockquote><p>quoted</p></blockquote>and on</li></ul>\
        <blockquote><p>quoted</p><ol><li>one</li></ol></blockquote>",
        None,
    );
    assert_eq!(got, ["0 [•] said:", "quoted", "0 [] and on", "quoted", "0 [1.] one"]);
}

#[test]
fn a_list_has_the_space_around_it_its_book_gives_it() {
    let above = |css: Option<&str>| {
        let body = "<p>Before.</p><ul><li>a</li><li>b<ul><li>c</li></ul></li></ul><p>After.</p>";
        let words = format!("<p>{}</p>", "Words of a chapter. ".repeat(80));
        let book = typeset_ingest::epub(&common::epub_full("T", "One", &(words + body), css)).unwrap();
        let blocks = &book.sections.last().unwrap().blocks;
        blocks[blocks.len() - 4..].iter().map(|b| b.set.unwrap().above).collect::<Vec<_>>()
    };
    // (a browser's own: an em around the list, none in it)
    assert_eq!(above(None), [1.0, 0.0, 0.0, 1.0]);
    assert_eq!(above(Some("p { margin: 0 } ul { margin: 0.5em 0 2em } ul ul { margin: 0 }")), [0.5, 0.0, 0.0, 2.0]);
}
