//! How the structure that a book gives is set on the rows of the grid.
//!
//! - A chapter's head takes as many rows as its lines need at their own sizes, with the space above
//!   and below it. The text starts on the next row.
//! - A paragraph has the indent that the book gives, and the space above it in whole rows. A book
//!   that gives neither (Word, Markdown) has the reader's own indent.
//! - A section break that the book draws as a rule is a rule. Any other is the reader's mark, ⁂.
use typeset_model::{Block, Book, Head, HeadLine, Kind, Section, SectionKind};
use typeset_press::fill::{Params, SectionLayout};
use typeset_press::shape::{self, Typeface, Typo};
use typeset_press::{HEAD_LEADING, Press};

fn typeface() -> Typeface {
    let d = concat!(env!("CARGO_MANIFEST_DIR"), "/../../assets/fonts/");
    Typeface::single(vec![std::fs::read(format!("{d}Literata.ttf")).unwrap()]).unwrap()
}

fn press() -> Press {
    Press::new(typeface())
}

fn block(key: u64, kind: Kind, text: &str) -> Block {
    Block::new(key, kind, text.into(), vec![])
}

/// A book with one section.
fn book_of(sec: Section) -> Book {
    Book {
        id: "b".into(),
        meta: Default::default(),
        sections: vec![sec],
        notes: vec![],
        images: vec![],
        leading: None,
        rtl: false,
        sources: vec![],
    }
}

/// A section without a chapter head (front matter), with these blocks.
fn front(blocks: Vec<Block>) -> Section {
    Section {
        kind: SectionKind::Front,
        part: String::new(),
        label: String::new(),
        num: String::new(),
        title: String::new(),
        blocks,
        head: None,
    }
}

/// The parameters of these tests: type of 16 px on 30 rows of 21 px, at the given measure, and
/// `head_rows` rows for the reader's own head.
fn params(measure: f32, head_rows: u32) -> Params {
    Params {
        typo: Typo::plain(16.0, false),
        measure,
        rows: 30,
        head_rows,
        lh: 21.0,
        link_runs: false,
        justify: true,
        hyphenate: false,
    }
}

fn lay(head: Option<Head>, measure: f32) -> (SectionLayout, Params) {
    let text = (0..40)
        .map(|i| {
            block(
                i + 10,
                Kind::P,
                "The suburb of Saffron Park lay on the sunset side of London, as red and ragged as a cloud of sunset.",
            )
        })
        .collect();
    let sec = Section {
        kind: SectionKind::Chapter,
        part: String::new(),
        label: "Chapter I".into(),
        num: "I".into(),
        title: "The Two Poets".into(),
        blocks: text,
        head,
    };
    let p = params(measure, 7);
    (press().section(&book_of(sec), 0, &p, None), p)
}

fn thursday() -> Head {
    Head {
        lines: vec![HeadLine {
            block: block(1, Kind::H, "CHAPTER I.\nTHE TWO POETS OF SAFFRON PARK"),
            size: 1.5,
            align: 1,
        }],
        above: 1.5,
        below: 1.5,
    }
}

/// The row of the first line of the text.
fn first_row(l: &SectionLayout) -> u32 {
    l.lines.iter().filter(|x| x.col == 0).map(|x| x.row).min().unwrap()
}

#[test]
fn the_text_begins_on_the_row_after_the_head() {
    // The measure is wide enough for each of the head's two lines. The head has 1.5 em above and
    // below, and two lines of 1.5 em with the head's line height.
    let (l, p) = lay(Some(thursday()), 2000.0);
    let px = 3.0 * 16.0 + 2.0 * 1.5 * 16.0 * HEAD_LEADING;
    assert_eq!(l.head_rows, (px / p.lh).ceil() as u32);
    assert_eq!(first_row(&l), l.head_rows);
}

#[test]
fn a_head_that_wraps_takes_more_rows() {
    let (wide, _) = lay(Some(thursday()), 2000.0);
    let (narrow, _) = lay(Some(thursday()), 180.0);
    assert!(narrow.head_rows > wide.head_rows, "{} {}", narrow.head_rows, wide.head_rows);
    assert_eq!(first_row(&narrow), narrow.head_rows);
}

/// The rows of a head with one line at the size of the text and no space around it. `typo` is the
/// type of the text.
fn rows_of_head(text: &str, measure: f32, typo: Typo) -> u32 {
    let lines = vec![HeadLine { block: block(1, Kind::H, text), size: 1.0, align: 1 }];
    let sec = Section {
        kind: SectionKind::Chapter,
        head: Some(Head { lines, above: 0.0, below: 0.0 }),
        ..front(vec![block(2, Kind::P, "The suburb of Saffron Park.")])
    };
    let p = Params { typo, lh: typo.size * HEAD_LEADING, ..params(measure, 7) };
    press().section(&book_of(sec), 0, &p, None).head_rows
}

#[test]
fn a_head_breaks_wherever_its_text_may() {
    let plain = Typo::plain(16.0, false);
    // 30 characters of one em each, 20 to a line.
    assert_eq!(rows_of_head(&"聪明的女子".repeat(6), 320.0, plain), 2);
    // A word wider than the measure.
    assert_eq!(rows_of_head(&"m".repeat(40), 320.0, plain), 2);
    // The same after a word that fits: it starts on a new line.
    assert_eq!(rows_of_head(&format!("The {}", "m".repeat(40)), 320.0, plain), 3);
    // After a dash.
    let one = "The suburb of Saffron Park—";
    let wide = shape::Measurer::new(&typeface(), plain, "en").width(one, 0);
    assert_eq!(rows_of_head(&one.repeat(2), wide * 1.5, plain), 2);
}

#[test]
fn a_head_is_measured_in_the_type_it_is_drawn_in() {
    // A head is in the regular weight and without letter or word spacing, whatever the text has
    // (reader.css).
    let plain = Typo::plain(16.0, false);
    let head = "The Two Poets of Saffron Park";
    let measure = shape::Measurer::new(&typeface(), plain, "en").width(head, 0) + 1.0;
    assert_eq!(rows_of_head(head, measure, plain), 1);
    for text in [Typo { wght: 600.0, ..plain }, Typo { ls: 1.0, ..plain }, Typo { ws: 4.0, ..plain }] {
        assert_eq!(rows_of_head(head, measure, text), 1, "{text:?}");
    }
}

#[test]
fn the_name_of_a_part_is_counted_in_the_head_of_its_first_chapter() {
    let typo = Typo::plain(16.0, false);
    let rows = |part: &str, head: Option<Head>, title: &str, head_rows: u32| {
        let sec = Section {
            kind: SectionKind::Chapter,
            part: part.into(),
            label: "Chapter I".into(),
            title: title.into(),
            head,
            ..front(vec![block(2, Kind::P, "The suburb of Saffron Park.")])
        };
        let p = Params { typo, ..params(400.0, head_rows) };
        press().section(&book_of(sec), 0, &p, None).head_rows
    };
    let (short, long) =
        ("Book I · Miss Brooke", "Chapter I · The Extent of the Empire in the Age of the Antonines, Part I");
    let own = |part| rows(part, Some(thursday()), "", 7);
    assert_eq!((own(short) - own(""), own(long) - own("")), (1, 2));
    // The reader's own head has the rows given, and more only if its lines need them.
    let house = |part, title, given| rows(part, None, title, given);
    assert_eq!((house("", "The Two Poets", 4), house(short, "The Two Poets", 7)), (4, 7));
    assert_eq!(house(short, "The Two Poets", 4), 5);
    assert_eq!(house("", &"The Two Poets of Saffron Park, ".repeat(3), 4), 7);
}

#[test]
fn a_book_without_heads_keeps_the_house_rows_and_a_head_leaves_room_for_text() {
    let (l, p) = lay(None, 400.0);
    assert_eq!((l.head_rows, first_row(&l)), (p.head_rows, p.head_rows));
    // A head taller than the page leaves two rows for text.
    let tall = Head {
        lines: vec![HeadLine { block: block(1, Kind::H, "A HEAD"), size: 1.5, align: 1 }],
        above: 60.0,
        below: 0.0,
    };
    let (l, p) = lay(Some(tall), 400.0);
    assert_eq!(l.head_rows, p.rows - 2);
}

/// A chapter of paragraphs of `kind` without a head. Each has the setting given, or the reader's
/// own for None.
fn paras(kind: Kind, sets: &[Option<typeset_model::Setting>]) -> (SectionLayout, Params) {
    let text = sets
        .iter()
        .enumerate()
        .map(|(i, s)| Block {
            set: *s,
            ..block(
                i as u64 + 10,
                kind,
                "The suburb of Saffron Park lay on the sunset side of London, as red and ragged as a cloud of sunset.",
            )
        })
        .collect();
    let p = params(400.0, 0);
    (press().section(&book_of(front(text)), 0, &p, None), p)
}

/// The row and the indent of the first line of each paragraph.
fn firsts(l: &SectionLayout) -> Vec<(u32, f32)> {
    let mut seen = std::collections::BTreeMap::new();
    for x in &l.lines {
        seen.entry(x.block).or_insert((x.row, x.x));
    }
    seen.into_values().collect()
}

#[test]
fn a_paragraph_the_book_sets_takes_its_indent_and_its_space_in_whole_rows() {
    let set = |indent: f32, above: f32| Some(typeset_model::Setting { indent, above, ragged: false });
    // A space of a quarter em is less than half a row and is dropped. A space of one em (16 px) is
    // one row of 21 px.
    let (l, _) = paras(Kind::P, &[set(1.0, 0.25), set(1.0, 0.25), set(0.0, 1.0)]);
    let f = firsts(&l);
    assert_eq!(f.iter().map(|x| x.1).collect::<Vec<_>>(), [16.0, 16.0, 0.0]);
    let rows: Vec<u32> = f.iter().map(|x| x.0).collect();
    // The second paragraph follows directly on the first. The third has one row between.
    let last = |b: u32| l.lines.iter().filter(|x| x.block == b).map(|x| x.row).max().unwrap();
    assert_eq!(rows[1], last(0) + 1);
    assert_eq!(rows[2], last(1) + 2);
}

#[test]
fn paragraphs_no_book_sets_keep_the_house_rule() {
    // The first paragraph is not indented and the second is by 1.3 em, with no space between them.
    let (l, _) = paras(Kind::P, &[None, None]);
    let f = firsts(&l);
    assert_eq!(f.iter().map(|x| x.1).collect::<Vec<_>>(), [0.0, 16.0 * 1.3]);
}

#[test]
fn a_paragraph_of_a_quotation_is_indented_as_one_of_the_text_is() {
    // The whole quotation is inset by 1.4 em.
    let firsts_at = |sets: &[_]| firsts(&paras(Kind::Q, sets).0).iter().map(|x| x.1).collect::<Vec<_>>();
    let inset = 16.0 * 1.4;
    assert_eq!(firsts_at(&[None, None]), [inset, inset + 16.0 * 1.3]);
    let set = |indent: f32| Some(typeset_model::Setting { indent, above: 0.0, ragged: false });
    assert_eq!(firsts_at(&[set(0.0), set(1.0)]), [inset, inset + 16.0]);
}

#[test]
fn a_negative_indent_hangs_the_first_line_and_leaves_none_outside_the_column() {
    let set = |indent: f32| Some(typeset_model::Setting { indent, above: 0.0, ragged: false });
    // The indents of the first line and of the second.
    let lines_at = |kind, indent| {
        let (l, _) = paras(kind, &[set(indent)]);
        assert!(l.lines.iter().all(|x| x.x >= 0.0), "{:?}", l.lines);
        (l.lines[0].x, l.lines[1].x)
    };
    assert_eq!(lines_at(Kind::P, -3.0), (0.0, 48.0));
    let inset = 16.0 * 1.4;
    assert_eq!(lines_at(Kind::Q, -1.0), (inset, inset + 16.0));
    // The other lines keep at least half of the measure of 400 px.
    assert_eq!(lines_at(Kind::P, -20.0), (0.0, 200.0));
}

#[test]
fn a_rule_the_book_draws_is_drawn_between_the_rows_of_its_break_at_its_width_and_place() {
    use typeset_model::Rule;
    use typeset_press::fill::flag;
    let p_ = |k: u64| block(k, Kind::P, "The suburb of Saffron Park lay on the sunset side of London.");
    let brk = |k: u64, rule: Option<Rule>| Block { rule, ..block(k, Kind::Break, "") };
    let blocks = vec![
        p_(1),
        brk(2, Some(Rule { width: 0.3, align: 0 })),
        p_(3),
        brk(4, Some(Rule { width: 0.5, align: 1 })),
        p_(5),
        brk(6, None),
        p_(7),
    ];
    let p = params(400.0, 0);
    let l = press().section(&book_of(front(blocks)), 0, &p, None);
    // The rules as (block, x, width). Each is on the second row of its break.
    let rules: Vec<(u32, f32, f32)> =
        l.lines.iter().filter(|x| x.flags & flag::RULE != 0).map(|x| (x.block, x.x, x.avail)).collect();
    assert_eq!(rules, vec![(1, 0.0, 120.0), (3, 100.0, 200.0)]);
    for b in [1, 3] {
        let rows: Vec<u32> = l.lines.iter().filter(|x| x.block == b).map(|x| x.row).collect();
        assert_eq!(rows.len(), 2, "{b}: {rows:?}");
        assert_eq!(l.lines.iter().find(|x| x.block == b && x.flags & flag::RULE != 0).unwrap().row, rows[0] + 1);
    }
    // A section break without a rule has the reader's mark.
    assert!(l.lines.iter().any(|x| x.block == 5 && x.flags & flag::BREAK != 0 && x.flags & flag::FIRST != 0));
    assert!(!l.lines.iter().any(|x| x.block == 5 && x.flags & flag::RULE != 0));
}

/// A line of code that is too wide wraps at any character, in any script, and no character is lost.
#[test]
fn code_wraps_at_any_character_and_loses_none() {
    for line in ["─".repeat(200), "// ".to_string() + &"слово за словом ".repeat(20), "x".repeat(60) + &"é".repeat(90)]
    {
        let sec = front(vec![block(1, Kind::Pre, &line)]);
        let l = press().section(&book_of(sec), 0, &params(330.0, 0), None);
        let lines: Vec<_> = l.lines.iter().filter(|x| x.e > x.s).collect();
        assert!(lines.len() > 1, "{line}");
        let units: Vec<u16> = line.encode_utf16().collect();
        let mut at = 0;
        for x in lines {
            // Only spaces may be missing between two lines: those at which the line was broken.
            assert!(units[at..x.s as usize].iter().all(|&u| u == b' ' as u16), "{line}");
            assert!(x.natural <= x.avail, "{line}");
            at = x.e as usize;
        }
        assert!(units[at..].iter().all(|&u| u == b' ' as u16), "{line}");
    }
}

/// A German book with its own soft hyphens (U+00AD). A line that ends at one is drawn with a hyphen
/// and has room for it, and no line ends anywhere else in such a word.
#[test]
fn a_line_broken_at_a_soft_hyphen_ends_in_one() {
    use typeset_press::fill::flag;
    let word = "Donau\u{ad}dampf\u{ad}schiff\u{ad}fahrts\u{ad}gesell\u{ad}schafts\u{ad}kapitän";
    let text = format!("Der {word} und die {word} sahen den {word} an der Donau, als der {word} kam.");
    let de = std::fs::read(concat!(env!("CARGO_MANIFEST_DIR"), "/../../assets/hyph/de.bin")).unwrap();
    let de = typeset_press::hyph::Patterns::new("de", de).unwrap();
    for measure in [150.0, 190.0, 230.0, 310.0] {
        for (hyphenate, justify) in [(true, true), (true, false), (false, true)] {
            let p = Params { hyphenate, justify, ..params(measure, 0) };
            let l = press().section(&book_of(front(vec![block(1, Kind::P, &text)])), 0, &p, Some(&de));
            let units: Vec<u16> = text.encode_utf16().collect();
            let mut broken = 0;
            for x in l.lines.iter().take(l.lines.len() - 1) {
                let end = units[x.e as usize - 1];
                let within = units.get(x.e as usize).is_some_and(|&u| u != b' ' as u16);
                assert_eq!(within, end == 0xad, "{measure}: a break elsewhere in the word");
                assert_eq!(x.flags & flag::HYPH != 0, within, "{measure}: no hyphen");
                broken += usize::from(within);
                assert!(x.natural <= x.avail + 0.01, "{measure}: {} in {}", x.natural, x.avail);
            }
            assert!(broken > 1 || (!hyphenate && measure > 300.0), "{measure} {hyphenate}: {broken}");
        }
    }
}

/// A heading is in the same column as the start of the block after it.
#[test]
fn a_heading_stays_with_what_it_heads() {
    let line = |k: u64| block(k, Kind::P, "A line of text.");
    let code = "let a = 1;\n".repeat(9);
    let next: [(&str, Vec<Block>); 5] = [
        ("a picture", vec![Block { image: Some(0), ..block(501, Kind::Image, "") }]),
        ("code", vec![block(501, Kind::Pre, code.trim_end())]),
        (
            "a heading and a picture",
            vec![block(502, Kind::H, "Under"), Block { image: Some(0), ..block(501, Kind::Image, "") }],
        ),
        (
            "a paragraph set apart",
            vec![Block {
                set: Some(typeset_model::Setting { indent: 0.0, above: 3.0, ragged: false }),
                ..block(501, Kind::P, &"More words to fill some lines. ".repeat(9))
            }],
        ),
        ("verse", vec![block(501, Kind::Verse, "One line\nand another\nand a third\nand the last")]),
    ];
    for (what, after) in next {
        for above in 1..60 {
            let mut blocks: Vec<Block> = (0..above).map(|i| line(i + 1)).collect();
            blocks.push(block(500, Kind::H, "A Heading"));
            blocks.extend(after.clone());
            let (head, last) = (above as u32, (blocks.len() - 1) as u32);
            let mut book = book_of(front(blocks));
            book.images = vec![typeset_model::Image { w: 600, h: 400, mime: "image/png".into(), ..Default::default() }];
            let l = press().section(&book, 0, &params(400.0, 0), None);
            let col = |b: u32| l.lines.iter().find(|x| x.block == b).unwrap().col;
            assert_eq!(col(head), col(last), "{what}, after {above} lines");
        }
    }
}

/// A picture taller than the page is scaled to leave room for the heading above it and for its
/// caption, above or below, and they are in one column. It keeps at least half the column.
#[test]
fn a_picture_leaves_room_for_its_heading_and_its_caption() {
    let line = |k: u64| block(k, Kind::P, "A line of text.");
    let plate = || Block { image: Some(0), ..block(501, Kind::Image, "") };
    let heading = || block(500, Kind::H, "A Heading");
    let caption = |k: u64| block(k, Kind::Caption, &"The harbour at dusk, from the south. ".repeat(4));
    let groups: [(&str, Vec<Block>); 5] = [
        ("a heading", vec![heading(), plate()]),
        ("a caption below", vec![plate(), caption(502)]),
        ("a caption above", vec![caption(502), plate()]),
        ("a heading and a caption", vec![heading(), plate(), caption(502)]),
        ("a heading and two captions", vec![heading(), plate(), caption(502), caption(503)]),
    ];
    for (what, group) in groups {
        for above in 0..40 {
            let mut blocks: Vec<Block> = (0..above).map(|i| line(i + 1)).collect();
            blocks.extend(group.clone());
            blocks.push(line(900));
            let mut book = book_of(front(blocks));
            book.images =
                vec![typeset_model::Image { w: 843, h: 1916, mime: "image/png".into(), ..Default::default() }];
            let l = press().section(&book, 0, &params(400.0, 0), None);
            let its: Vec<_> = l
                .lines
                .iter()
                .filter(|x| (above as u32..(above as usize + group.len()) as u32).contains(&x.block))
                .collect();
            assert!(its.iter().all(|x| x.col == its[0].col), "{what}, after {above} lines: in more than one column");
            let picture = its.iter().find(|x| x.flags & typeset_press::flag::IMAGE != 0).unwrap();
            assert!(picture.natural >= 15.0 * 21.0, "{what}: {} px high", picture.natural);
            assert!((picture.natural / picture.avail - 1916.0 / 843.0).abs() < 0.01, "{what}: out of proportion");
        }
    }
}

/// The picture that begins a chapter is on the page of the chapter's head.
#[test]
fn a_picture_that_begins_a_chapter_is_below_its_head() {
    let plate = Block { image: Some(0), ..block(501, Kind::Image, "") };
    let mut sec = front(vec![plate, block(502, Kind::P, "A line of text.")]);
    sec.kind = SectionKind::Chapter;
    sec.title = "The Harbour".into();
    let mut book = book_of(sec);
    book.images = vec![typeset_model::Image { w: 843, h: 1916, mime: "image/png".into(), ..Default::default() }];
    let l = press().section(&book, 0, &params(400.0, 7), None);
    assert!(l.head_rows > 0);
    let picture = l.lines.iter().find(|x| x.flags & typeset_press::flag::IMAGE != 0).unwrap();
    assert_eq!((picture.col, picture.row), (0, l.head_rows), "not below the head");
    assert!(picture.row + picture.spaces as u32 <= 30, "past the foot");
}

/// A caption too long to share a column with its picture is split, and the picture keeps its size.
#[test]
fn a_long_caption_is_split() {
    let plate = Block { image: Some(0), ..block(501, Kind::Image, "") };
    let caption = block(502, Kind::Caption, &"The harbour at dusk, from the south. ".repeat(60));
    let mut book = book_of(front(vec![plate, caption]));
    book.images = vec![typeset_model::Image { w: 400, h: 420, mime: "image/png".into(), ..Default::default() }];
    let l = press().section(&book, 0, &params(400.0, 0), None);
    let picture = l.lines.iter().find(|x| x.flags & typeset_press::flag::IMAGE != 0).unwrap();
    assert_eq!((picture.avail, picture.natural), (400.0, 420.0));
    let first = l.lines.iter().find(|x| x.block == 1).unwrap();
    assert_eq!(first.col, 0, "the caption begins away from its picture");
}

/// A table with many columns at the width of a phone: every cell is inside the measure and has some
/// width.
#[test]
fn a_wide_table_keeps_inside_the_measure() {
    for n in [6u32, 10, 12, 24, 60] {
        let row = |f: &dyn Fn(u32) -> String| (0..n).map(f).collect::<Vec<_>>().join("\t");
        let text = [row(&|i| format!("Column {i}")), row(&|i| (i * 37).to_string())].join("\n");
        let mut b = block(1, Kind::Table, &text);
        b.table = Some(typeset_model::TableShape { cols: n, header_rows: 1, spans: vec![1; 2 * n as usize] });
        let l = press().section(&book_of(front(vec![b])), 0, &params(330.0, 0), None);
        for x in l.lines.iter().filter(|x| x.e > x.s) {
            assert!(x.avail > 0.0 && x.x >= 0.0 && x.x + x.avail <= 330.01, "{n}: {} + {}", x.x, x.avail);
        }
    }
}

/// In a table with room for its cells, no cell is broken, however the browser rounds advances and
/// kerns around a space.
#[test]
fn a_table_with_room_keeps_every_cell_on_its_line() {
    let cells = ["at high water", "To Avery, W. A.", "9 m", "Ty Vo", "after Y or T, V", "f f f", "A V\u{2028}W A Y"];
    for (round, app_units, space_kern) in [false, true]
        .into_iter()
        .flat_map(|r| [false, true].into_iter().flat_map(move |a| (0..3).map(move |k| (r, a, k))))
    {
        if round && app_units {
            continue;
        }
        for size in [15.0, 16.6, 17.0, 19.0, 23.4] {
            for first in cells {
                let mut b = block(1, Kind::Table, &format!("{first}\tx\ny\tz"));
                b.table = Some(typeset_model::TableShape { cols: 2, header_rows: 0, spans: vec![1; 4] });
                b.runs = vec![typeset_model::Run { start: 3, end: 5, style: typeset_model::style::ITALIC }];
                let typo = Typo { app_units, space_kern, ..Typo::plain(size, round) };
                let l = press().section(&book_of(front(vec![b])), 0, &Params { typo, ..params(560.0, 0) }, None);
                let lines = l.lines.iter().filter(|x| x.e > x.s).count();
                let as_written = 3 + first.split('\u{2028}').count();
                assert_eq!(lines, as_written, "{first:?} at {size}, round {round}, {app_units}, kern {space_kern}");
            }
        }
    }
}

/// A cell breaks at the same places as a paragraph: between any two Chinese characters, and after
/// the hyphens of a compound. The table is not set smaller to avoid such breaks.
#[test]
fn a_table_whose_cells_can_wrap_is_set_at_the_size_of_the_text() {
    let chinese = "她是一个聪明的女子，从小就跟着父亲读书写字，后来又学会了骑马射箭。";
    let compound = "a never-to-be-forgotten-by-anyone-who-was-there evening";
    for cell in [chinese, compound] {
        let mut b = block(1, Kind::Table, &format!("{cell}\t{cell}"));
        b.table = Some(typeset_model::TableShape { cols: 2, header_rows: 0, spans: vec![1; 2] });
        let l = press().section(&book_of(front(vec![b])), 0, &params(330.0, 0), None);
        let lines: Vec<_> = l.lines.iter().filter(|x| x.e > x.s).collect();
        assert!(lines.len() > 4, "{cell}: {} lines", lines.len());
        for x in lines {
            assert_eq!(x.flags & typeset_press::flag::SIZED, 0, "{cell}: set smaller");
            assert!(x.natural <= x.avail + 0.01, "{cell}: {} in {}", x.natural, x.avail);
        }
    }
    // If the table has room for whole words, a compound is not divided.
    let text = "Chapters\tTranslator\tSource\n27\tstar-shadows\tthe first of the many places where it was posted";
    let mut b = block(1, Kind::Table, text);
    b.table = Some(typeset_model::TableShape { cols: 3, header_rows: 0, spans: vec![1; 6] });
    let l = press().section(&book_of(front(vec![b])), 0, &params(330.0, 0), None);
    assert!(l.lines.iter().any(|x| &text[x.s as usize..x.e as usize] == "star-shadows"));
}

/// In a column of a few rows, no line is below the last row, and no text is lost.
#[test]
fn a_column_of_a_few_rows_holds_no_more() {
    let text = "The suburb of Saffron Park lay on the sunset side of London, as red and ragged as a cloud. ".repeat(4);
    let blocks = || {
        let mut table = block(4, Kind::Table, "a\tb\nc\td");
        table.table = Some(typeset_model::TableShape { cols: 2, header_rows: 1, spans: vec![1; 4] });
        vec![
            block(1, Kind::P, &text),
            block(2, Kind::H, "A heading"),
            block(3, Kind::P, &text),
            table,
            block(5, Kind::Break, ""),
            block(6, Kind::Image, ""),
            block(7, Kind::P, &text),
        ]
    };
    let set = |rows: u32| {
        let sec = Section { kind: SectionKind::Chapter, title: "One".into(), ..front(blocks()) };
        press().section(&book_of(sec), 0, &Params { rows, ..params(330.0, 6) }, None)
    };
    let words =
        |l: &SectionLayout| l.lines.iter().filter(|x| x.e > x.s).map(|x| (x.block, x.s, x.e)).collect::<Vec<_>>();
    let all = words(&set(30));
    for rows in 1..8 {
        let l = set(rows);
        let last = l.lines.iter().map(|x| x.row).max().unwrap();
        assert!(last < rows, "{rows} rows: a line in row {last}");
        assert_eq!(words(&l), all, "{rows} rows");
    }
}

/// A list item is indented by the width of its list's widest marker, and an item of an inner list
/// by that of both lists, but by at most half the measure.
#[test]
fn a_lists_items_are_set_in_by_its_widest_mark_and_the_lists_around_it() {
    use typeset_model::Item;
    let item = |depth: u8, marker: &str| Block {
        item: Some(Item { depth, marker: marker.into() }),
        ..block(1, Kind::Li, "An item.")
    };
    let blocks = vec![
        item(0, "1."),
        item(1, "•"),
        item(0, "2."),
        block(1, Kind::P, "Between."),
        item(0, "9."),
        item(0, "1000."),
        item(1, "a)"),
        item(0, ""),
    ];
    let set = |measure: f32| {
        let l = press().section(&book_of(front(blocks.clone())), 0, &params(measure, 0), None);
        l.lines.iter().map(|x| x.x).collect::<Vec<_>>()
    };
    let x = set(400.0);
    let step = 1.3 * 16.0;
    // A bullet is narrower than the least step, and "1." is slightly wider.
    assert!(x[0] >= step && x[0] < 1.1 * step && x[2] == x[0], "{x:?}");
    assert!((x[1] - x[0] - step).abs() < 0.01, "{x:?}");
    assert!(x[4] > 1.5 * step && x[4] == x[5] && x[5] == x[7] && x[6] >= x[5] + step, "{x:?}");
    assert!(set(60.0).iter().all(|&x| x <= 30.0));
}
