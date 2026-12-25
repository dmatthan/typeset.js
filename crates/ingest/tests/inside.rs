//! What a block holds inside beside its words is kept: pictures however they are framed,
//! drawings and formulas, whatever a figure is made of, and the style, links and breaks of
//! text that stands beside blocks.
mod common;
use common::{epub_with, png};
use typeset_model::{Block, Book, RICH, style};

const LINE_ART: &str = r#"<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80" onload="alert(1)"><style>.l { stroke: red }</style><script>alert(2)</script><path class="l" d="M0 0h9"/></svg>"#;

fn read(body: &str) -> Book {
    let files =
        [("p.png", png(300, 200)), ("enlarged-heart.png", png(80, 90)), ("art.svg", LINE_ART.as_bytes().to_vec())];
    typeset_ingest::any(&epub_with("A Book", "Chapter One", body, None, &files), "b.epub").unwrap()
}

/// The blocks after the chapter's page of text.
fn blocks(b: &Book) -> &[Block] {
    let all = &b.sections[0].blocks;
    let at = all.iter().position(|b| b.text.starts_with("Words of a chapter")).unwrap();
    &all[at + 1..]
}

/// Each block's kind and text; a picture's its size, a drawing's "drawn".
fn told(b: &Book) -> Vec<String> {
    blocks(b)
        .iter()
        .map(|x| match x.image.map(|i| &b.images[i as usize]) {
            Some(i) if i.mime == RICH => "drawn".into(),
            Some(i) => format!("{}x{} {}", i.w, i.h, i.alt).trim_end().into(),
            None => format!("{:?} {}", x.kind, x.text),
        })
        .collect()
}

const FRAMED: &str = r#"<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 3 2"><image width="3" height="2" xlink:href="p.png"/></svg>"#;
const DRAWN: &str =
    r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><path d="M0 0h9"/><text>A</text></svg>"#;
const FORMULA: &str = r#"<math xmlns="http://www.w3.org/1998/Math/MathML"><msup><mi>a</mi><mn>2</mn></msup><mo>+</mo><msup><mi>b</mi><mn>2</mn></msup><mo>=</mo><mfrac><mrow><mi>c</mi><mo>−</mo><mn>1</mn></mrow><mi>sin</mi></mfrac></math>"#;

#[test]
fn a_picture_is_kept_however_it_is_framed() {
    assert_eq!(told(&read(&format!("<div>{FRAMED}</div>"))), ["300x200"]);
    assert_eq!(told(&read(FRAMED)), ["300x200"]);
    assert_eq!(
        told(&read(&format!("<figure>{FRAMED}<figcaption>Fig. 1</figcaption></figure>"))),
        ["300x200", "Caption Fig. 1"]
    );
    let picture = r#"<picture><source srcset="p.webp"/><img src="p.png" alt="A hill"/></picture>"#;
    assert_eq!(told(&read(&format!("<p>See {picture}.</p>"))), ["P See .", "300x200 A hill"]);
    assert_eq!(told(&read(&format!("<div><p>One.</p>{picture}</div>"))), ["P One.", "300x200 A hill"]);
    assert_eq!(told(&read(r#"<p><object data="p.png" type="image/png">A hill</object></p>"#)), ["300x200 A hill"]);
}

#[test]
fn a_picture_is_kept_whatever_its_file_is_called() {
    assert_eq!(told(&read(r#"<p><img src="enlarged-heart.png" alt="A heart"/></p>"#)), ["80x90 A heart"]);
}

/// Line art in a file of its own is drawn as a drawing in the text is, and holds as little.
#[test]
fn a_picture_may_be_an_svg_file() {
    let b = read(r#"<p><img src="art.svg" alt="Lines"/></p>"#);
    assert_eq!(told(&b), ["drawn"]);
    assert_eq!(b.images[0].alt, "Lines");
    let drawn = String::from_utf8(b.images[0].bytes.clone()).unwrap();
    assert!(drawn.contains(".l { stroke: red }") && drawn.contains("<path"), "{drawn}");
    assert!(!drawn.contains("alert"), "{drawn}");
}

#[test]
fn a_drawing_or_a_formula_alone_in_a_block_is_drawn() {
    for inside in [DRAWN, FORMULA] {
        assert_eq!(told(&read(&format!("<div>{inside}</div>"))), ["drawn"]);
        assert_eq!(
            told(&read(&format!("<div><p>One.</p><div><span>{inside}</span></div></div>"))),
            ["P One.", "drawn"]
        );
    }
    let display = FORMULA.replace("<math ", r#"<math display="block" "#);
    assert_eq!(told(&read(&format!("<p>So {display}</p>"))), ["P So", "drawn"]);
}

/// A sentence keeps its formula, set in its line: powers raised, letters in italic, a
/// fraction on one line.
#[test]
fn a_formula_in_a_sentence_is_set_in_it() {
    let b = read(&format!("<p>Let {FORMULA} be the area.</p>"));
    assert_eq!(told(&b), ["P Let a2 + b2 = (c − 1)/sin be the area."]);
    let p = &blocks(&b)[0];
    let styled: Vec<_> = p.runs.iter().map(|r| (&p.text[r.start as usize..r.end as usize], r.style)).collect();
    let (i, s) = (style::ITALIC, style::SUP);
    assert_eq!(styled, [("a", i), ("2", s), ("b", i), ("2", s), ("c", i)]);
}

/// A table's cells keep theirs, though they hold nothing else.
#[test]
fn a_formula_in_a_cell_stays_in_it() {
    let x = "<math><mi>x</mi></math>";
    let y = r#"<math display="block"><mi>y</mi></math>"#;
    let b = read(&format!("<table><tr><td>{x}</td><td>{y}</td></tr><tr><td>{y}</td><td>{x}</td></tr></table>"));
    assert_eq!(told(&b), ["Table x\ty\ny\tx"]);
}

#[test]
fn a_figure_keeps_whatever_it_is_made_of() {
    let b = read(
        "<figure><figcaption>Listing 1</figcaption><pre>let x = 1;\n  x</pre></figure>\
         <figure><table><tr><td>a</td><td>b</td></tr></table></figure>\
         <div><figure><blockquote><p>Said.</p></blockquote><p>By one.</p></figure></div>",
    );
    assert_eq!(told(&b), ["Caption Listing 1", "Pre let x = 1;\n  x", "Table a\tb", "Q Said.", "P By one."]);
}

#[test]
fn a_table_keeps_its_caption() {
    let b = read("<table><caption>Tides at <em>Dover</em></caption><tr><td>a</td><td>b</td></tr></table>");
    assert_eq!(told(&b), ["Caption Tides at Dover", "Table a\tb"]);
}

/// Text beside blocks, in no paragraph of its own, is text like any other.
#[test]
fn text_beside_blocks_keeps_its_style_links_and_breaks() {
    let b = read(r#"<div>One <em>two</em> <a href="https://example.com/">three</a><br/>four<p>Five.</p></div>"#);
    assert_eq!(told(&b), ["P One two three\nfour", "P Five."]);
    let p = &blocks(&b)[0];
    assert_eq!(p.runs.len(), 1);
    assert_eq!((&p.text[p.runs[0].start as usize..p.runs[0].end as usize], p.runs[0].style), ("two", style::ITALIC));
    assert_eq!(p.links.len(), 1);
}

/// A reading over its characters (ruby) follows them in parentheses, the book's own where it
/// gives them.
#[test]
fn a_reading_follows_its_characters_in_parentheses() {
    let b = read("<p><ruby>猫<rt>ねこ</rt></ruby>と<ruby>犬<rp>（</rp><rt>いぬ</rt><rp>）</rp></ruby>。</p>");
    assert_eq!(told(&b), ["P 猫(ねこ)と犬（いぬ）。"]);
}
