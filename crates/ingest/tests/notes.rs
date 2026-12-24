//! Notes and links found however a book keeps them, and none lost with what they are in.
mod common;
use common::book_of;
use typeset_model::{Block, Book, Target};

fn read(sections: &[(&str, String)]) -> Book {
    typeset_ingest::any(&book_of("A Book", "Ann Author", sections, &[]), "b.epub").unwrap()
}

fn chapter(body: &str) -> String {
    format!("<h1>Chapter One</h1><p>{}</p>{body}", "Words of a chapter long enough to be one. ".repeat(5))
}

/// Every block of the book, its chapters' heads among them.
fn all(b: &Book) -> Vec<&Block> {
    b.sections
        .iter()
        .flat_map(|s| s.head.iter().flat_map(|h| h.lines.iter().map(|l| &l.block)).chain(&s.blocks))
        .collect()
}

/// What each link of the book is on, and the note it opens ("→" and the block's, elsewhere).
fn links(b: &Book) -> Vec<(String, String)> {
    let to = |t: &Target| match t {
        Target::Note(i) => b.notes[*i as usize].text.clone(),
        Target::Block(k) => {
            let mut text = b.sections.iter().flat_map(|s| &s.blocks);
            format!("→ {}", text.find(|x| x.key == *k).map_or("nowhere", |x| &x.text))
        }
        Target::Url(u) => u.clone(),
    };
    all(b)
        .iter()
        .flat_map(|x| x.links.iter().map(|l| (x.text[l.start as usize..l.end as usize].into(), to(&l.to))))
        .collect()
}
fn pair(a: &str, b: &str) -> (String, String) {
    (a.into(), b.into())
}
fn says(b: &Book, text: &str) -> bool {
    all(b).iter().any(|x| x.text.contains(text))
}

#[test]
fn pandocs_notes_at_a_chapters_end_are_notes() {
    let b = read(&[(
        "Chapter One",
        chapter(
            r##"<p>A claim.<a href="#fn1" class="footnote-ref" id="fnref1" epub:type="noteref"><sup>1</sup></a> Another.<a href="#fn2" class="footnote-ref" id="fnref2" epub:type="noteref"><sup>2</sup></a></p><p>As in <a href="#fn1">the first note</a>.</p>
            <section id="footnotes" class="footnotes footnotes-end-of-document" epub:type="footnotes"><hr/><ol>
            <li id="fn1"><p>Its source.<a href="#fnref1" class="footnote-back">↩︎</a></p></li>
            <li id="fn2"><p>Another,</p><p>at length.<a href="#fnref2" class="footnote-back">↩︎</a></p></li></ol></section>"##,
        ),
    )]);
    assert_eq!(
        links(&b),
        [pair("1", "Its source."), pair("2", "Another,\nat length."), pair("the first note", "Its source.")]
    );
    // (a marker is raised, words that lead to a note are not)
    let raised: Vec<&str> =
        all(&b).iter().flat_map(|x| x.spans().filter(|s| s.2 != 0).map(|(s, e, _)| &x.text[s..e])).collect();
    assert_eq!(raised, ["1", "2"]);
    // (opened from their markers, not printed as well)
    assert!(!says(&b, "Its source"));
}

#[test]
fn notes_a_book_prints_together_without_naming_each_stay_in_its_text() {
    let b = read(&[(
        "Chapter One",
        chapter(
            r##"<p>A claim.<a href="#n1" id="r1">1</a></p><div class="footnotes"><p><a id="n1" href="#r1">1</a> Its source.</p><p>And more of it.</p></div>"##,
        ),
    )]);
    assert_eq!(links(&b)[0], pair("1", "Its source."));
    assert!(says(&b, "And more of it."));
}

#[test]
fn an_aside_that_is_no_note_is_part_of_the_text() {
    let b = read(&[(
        "Chapter One",
        chapter(
            r##"<aside class="sidebar"><h2>On Whales</h2><p>They are large.</p></aside><div><aside>Alone in a box.</aside></div>
            <p>See.<a epub:type="noteref" href="#n">*</a></p><div><aside epub:type="footnote" id="n"><p>A note.</p></aside></div>"##,
        ),
    )]);
    let text: Vec<&str> = b.sections[0].blocks[1..].iter().map(|b| &*b.text).collect();
    assert_eq!(text, ["On Whales", "They are large.", "Alone in a box.", "See.*"]);
    assert_eq!(links(&b), [pair("*", "A note.")]);
}

#[test]
fn a_note_in_a_chapters_heading_in_verse_and_in_a_table_opens() {
    let b = read(&[(
        "",
        format!(
            r##"<h1>Chapter One<a epub:type="noteref" href="#n1"><sup>1</sup></a></h1><p>{}</p>
            <div class="poem">A line of verse<br/>and one more<a epub:type="noteref" href="#n2">2</a><br/>— Its poet<a epub:type="noteref" href="#n3">3</a></div>
            <table><tr><td>Ann</td><td>1800<a epub:type="noteref" href="#n4">4</a></td></tr></table>
            <aside epub:type="footnote" id="n1">On the name.</aside><aside epub:type="footnote" id="n2">On the line.</aside>
            <aside epub:type="footnote" id="n3">On the poet.</aside><aside epub:type="footnote" id="n4">Or 1801.</aside>"##,
            "Words of a chapter long enough to be one. ".repeat(5)
        ),
    )]);
    // (the marker is no part of the chapter's name)
    assert_eq!((&*b.sections[0].label, &*b.sections[0].title), ("Chapter One", ""));
    let notes = [("1", "On the name."), ("2", "On the line."), ("3", "On the poet."), ("4", "Or 1801.")];
    assert_eq!(links(&b), notes.map(|(marker, note)| pair(marker, note)));
}

#[test]
fn a_web_address_is_kept_whole() {
    let address = "https://example.org/list?titles=One|Two";
    let b = read(&[("Chapter One", chapter(&format!(r#"<p>See <a href="{address}">both</a>.</p>"#)))]);
    assert_eq!(links(&b), [pair("both", address)]);
}

#[test]
fn a_link_to_a_heading_leads_to_the_text_under_it() {
    let named = |n: &str| format!("<h1 id=\"h\">{n}</h1><p>{n} begins. {}</p>", "Words enough. ".repeat(10));
    let b = read(&[
        ("Chapter One", chapter(r##"<p><a href="c2.xhtml#h">Chapter Two</a>, <a href="c1.xhtml#h">Part Two</a></p>"##)),
        ("Part Two", "<h1 id=\"h\">Part Two</h1>".into()),
        ("Chapter Two", named("Two")),
    ]);
    let to: Vec<String> = links(&b).into_iter().map(|(_, to)| to.chars().take(12).collect()).collect();
    assert_eq!(to, ["→ Two begins", "→ Two begins"]);
}

#[test]
fn notes_in_a_document_out_of_the_reading_order_are_read_when_a_link_leads_there() {
    let mut z = book_of(
        "A Book",
        "Ann Author",
        &[
            ("Chapter One", chapter(r##"<p>A claim.<a epub:type="noteref" href="c1.xhtml#n1">1</a></p>"##)),
            ("", r##"<h1>Notes</h1><p id="n1">1. Its source.</p>"##.into()),
            ("", "<p>The answers to the quiz, which nothing leads to.</p>".into()),
            ("Chapter Two", chapter("")),
        ],
        &[],
    );
    z = common::edited(&z, "content.opf", |s| {
        s.replace(r#"idref="c1""#, r#"idref="c1" linear="no""#).replace(r#"idref="c2""#, r#"idref="c2" linear="no""#)
    });
    let b = typeset_ingest::any(&z, "b.epub").unwrap();
    assert_eq!(links(&b), [pair("1", "Its source.")]);
    assert_eq!(b.sections.iter().map(|s| &*s.title).collect::<Vec<_>>().last(), Some(&"Notes"));
    assert_eq!(b.sections.len(), 3);
    assert!(!says(&b, "quiz"));
}

#[test]
fn the_link_back_from_a_printed_note_leads_to_its_reference() {
    let references = [
        r##"<a id="r1" href="#n1">1</a>"##,
        // (its type has "note" in it, but it is not one)
        r##"<a id="r1" href="#n1" epub:type="noteref">1</a>"##,
        // the id on an element around it
        r##"<sup id="r1"><a href="#n1">1</a></sup>"##,
        // and on an empty one before it
        r##"<a id="r1"></a><a href="#n1">1</a>"##,
    ];
    for reference in references {
        let body =
            format!(r##"<p>A claim.{reference}</p><p>Between.</p><p><a id="n1" href="#r1">1</a> Its source.</p>"##);
        let b = read(&[("Chapter One", chapter(&body))]);
        assert_eq!(links(&b), [pair("1", "Its source."), pair("1", "→ A claim.1")], "{reference}");
        assert_eq!(b.notes.len(), 1);
    }
}

#[test]
fn only_a_link_back_is_left_out_of_a_note() {
    let note = |id: u8, words: &str| format!(r##"<p><a id="n{id}" href="#r{id}">{id}</a> {words}</p>"##);
    let refs =
        r##"<p>One<a id="r1" href="#n1">1</a> two<a id="r2" href="#n2">2</a> three<a id="r3" href="#n3">3</a>.</p>"##;
    let body = refs.to_string()
        + &note(1, "Returns of the Census, 1851.")
        + &note(2, "He did not return")
        + &note(3, r##"Calls f(). (<a href="#r3">return</a>)"##);
    let b = read(&[("Chapter One", chapter(&body))]);
    let texts: Vec<&str> = b.notes.iter().map(|n| &*n.text).collect();
    assert_eq!(texts, ["Returns of the Census, 1851.", "He did not return", "Calls f()."]);
}
