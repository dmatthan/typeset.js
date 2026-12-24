//! Compares the layout of several books, at two sizes and measures, with the records in
//! `tests/baselines/`: the place, flags and natural width of each line. A change that moves or
//! alters a line fails here, and the message has the book, the setting, the section, and the line
//! before and after. If the change is intended, this command writes the records again, and the diff
//! shows what changed:
//!
//!     BLESS=1 cargo test -p typeset-engine --test baselines
use std::fmt::Write;
use typeset_model::{Block, Book, Kind, Rule, Section, SectionKind, Setting};
use typeset_press::hyph::Patterns;
use typeset_press::{Params, Press, SectionLayout, Typeface, Typo};

const ROOT: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../..");

/// The books, and how many sections of each: the first of a novel (paragraphs, dialogue, a chapter
/// head), and two books made for these tests (verse, lists, quotations and code; tables).
const BOOKS: [(&str, usize); 3] = [("thursday.epub", 4), ("rich.epub", usize::MAX), ("tables.epub", usize::MAX)];

/// A book made of the kinds of block that the fixtures do not have: headings, quotations, list
/// items, signatures, section breaks (with the reader's mark and with a rule), and paragraphs that
/// the book itself sets (indented, spaced, ragged).
fn every_kind() -> Book {
    let long = "A paragraph long enough to be broken over several lines at either measure, and to be \
        hyphenated somewhere in its course, unremarkably and indistinguishably.";
    let block = |kind: Kind, text: &str| Block::new(0, kind, text.into(), vec![]);
    let set = |indent: f32, above: f32, ragged: bool| Block {
        set: Some(Setting { indent, above, ragged }),
        ..block(Kind::P, long)
    };
    let blocks = vec![
        block(Kind::H, "A head long enough that it wraps on the narrower of the two measures"),
        block(Kind::P, long),
        block(Kind::P, long),
        block(Kind::Q, long),
        block(Kind::Li, long),
        block(Kind::Li, "A short item"),
        block(Kind::Break, ""),
        block(Kind::P, long),
        Block { rule: Some(Rule { width: 0.4, align: 1 }), ..block(Kind::Break, "") },
        Block { rule: Some(Rule { width: 0.25, align: 2 }), ..block(Kind::Break, "") },
        set(2.0, 1.2, false),
        set(0.0, 0.0, true),
        block(Kind::Sign, "The Undersigned, Somewhere"),
    ];
    let section = Section {
        kind: SectionKind::Front,
        part: String::new(),
        label: String::new(),
        num: String::new(),
        title: String::new(),
        blocks,
        head: None,
    };
    Book {
        id: "kinds".into(),
        meta: Default::default(),
        sections: vec![section],
        notes: vec![],
        images: vec![],
        leading: None,
        rtl: false,
        sources: vec![],
    }
}

/// A wide page and a phone's: name, size, measure and rows.
const SETTINGS: [(&str, f32, f32, u32); 2] = [("wide", 19.0, 580.0, 24), ("narrow", 17.0, 330.0, 20)];

fn press() -> (Press, Option<Patterns>) {
    let font = |n: &str| std::fs::read(format!("{ROOT}/assets/fonts/{n}")).unwrap();
    let press = Press::new(Typeface::single(vec![font("Literata.ttf"), font("Literata-Italic.ttf")]).unwrap());
    let hyph = Patterns::new("en", std::fs::read(format!("{ROOT}/assets/hyph/en.bin")).unwrap());
    (press, hyph)
}

fn params(size: f32, measure: f32, rows: u32) -> Params {
    Params {
        typo: Typo::plain(size, false),
        measure,
        rows,
        head_rows: 7,
        lh: size * 1.5,
        link_runs: false,
        justify: true,
        hyphenate: true,
    }
}

/// The text of a line, from its UTF-16 range in the block.
fn text(book: &Book, section: usize, block: u32, s: u32, e: u32) -> String {
    let units: Vec<u16> = book.sections[section].blocks[block as usize].text.encode_utf16().collect();
    String::from_utf16_lossy(&units[s as usize..(e as usize).min(units.len())])
}

/// The record of a section: its columns and head rows, then one entry for each line. An entry has
/// the line's column and row, its block and range, its flags and natural width, and the first
/// characters of its text.
fn record(book: &Book, section: usize, l: &SectionLayout) -> String {
    let mut out = format!("§{section} cols {} head_rows {}\n", l.cols, l.head_rows);
    for (i, ln) in l.lines.iter().enumerate() {
        let start: String = text(book, section, ln.block, ln.s, ln.e).chars().take(28).collect();
        writeln!(
            out,
            "{i} c{} r{} b{} {}-{} f{:x} w{:.1} {:?}",
            ln.col, ln.row, ln.block, ln.s, ln.e, ln.flags, ln.natural, start
        )
        .unwrap();
    }
    out
}

#[test]
fn books_set_as_recorded() {
    let (mut press, hyph) = press();
    let bless = std::env::var_os("BLESS").is_some();
    let mut failed = Vec::new();
    let read = |file: &str| typeset_ingest::any(&std::fs::read(format!("{ROOT}/bench/fixtures/{file}")).unwrap(), file);
    let books = BOOKS.iter().map(|&(file, upto)| (file, read(file).unwrap(), upto));
    for (file, book, upto) in books.chain([("kinds", every_kind(), usize::MAX)]) {
        for (name, size, measure, rows) in SETTINGS {
            let p = params(size, measure, rows);
            let now: String = (0..book.sections.len().min(upto))
                .map(|s| record(&book, s, &press.section(&book, s, &p, hyph.as_ref())))
                .collect();
            let path =
                format!("{}/tests/baselines/{}-{name}.txt", env!("CARGO_MANIFEST_DIR"), file.trim_end_matches(".epub"));
            if bless {
                std::fs::write(&path, &now).unwrap();
                continue;
            }
            let was = std::fs::read_to_string(&path).unwrap_or_default();
            if let Some(d) = first_difference(&was, &now) {
                failed.push(format!("{file}, {name} ({size} px, {measure} px): {d}"));
            }
        }
    }
    assert!(
        failed.is_empty(),
        "the layout changed (if this is intended, BLESS=1 cargo test -p typeset-engine --test baselines writes the records again):\n{}",
        failed.join("\n")
    );
}

/// The first difference between two records: the section, and the line in each.
fn first_difference(was: &str, now: &str) -> Option<String> {
    if was.is_empty() {
        return Some("no record yet".into());
    }
    let (mut section, mut a, mut b) = (String::new(), was.lines(), now.lines());
    loop {
        match (a.next(), b.next()) {
            (None, None) => return None,
            (x, y) if x == y => {
                if let Some(head) = x.filter(|l| l.starts_with('§')) {
                    section = head.split(' ').next().unwrap_or("").into();
                }
            }
            (x, y) => {
                let line = |l: Option<&str>| l.unwrap_or("(none)").to_string();
                let at = y.or(x).and_then(|l| l.split(' ').next()).unwrap_or("");
                return Some(format!("section {section}, line {at}:\n  was {}\n  now {}", line(x), line(y)));
            }
        }
    }
}
