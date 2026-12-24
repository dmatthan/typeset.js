//! Manuscripts as writers send them: Word (written by LibreOffice) and Markdown, the same
//! text (bench/fixtures/manuscript.py). Both come out as the same book.
mod common;
use typeset_model::{Kind, SectionKind, Target, style};

fn book(name: &str) -> typeset_model::Book {
    let p = format!("{}/../../bench/fixtures/{name}", env!("CARGO_MANIFEST_DIR"));
    typeset_ingest::any(&std::fs::read(&p).unwrap(), &p).unwrap()
}

#[test]
fn word_and_markdown_manuscripts_become_the_same_book() {
    for name in ["manuscript.docx", "manuscript.md"] {
        let b = book(name);
        assert_eq!((b.meta.title.as_str(), b.meta.author.as_str()), ("The Lantern Keeper", "Ada Morrow"), "{name}");
        // the title is not a chapter; the two headings are
        assert_eq!(b.sections.len(), 2, "{name}");
        assert!(b.sections.iter().all(|s| s.kind == SectionKind::Chapter));
        assert_eq!(
            (b.sections[0].label.as_str(), b.sections[0].title.as_str()),
            ("Chapter One", "The Harbour"),
            "{name}"
        );
        let blocks = &b.sections[0].blocks;
        let kinds: Vec<Kind> = blocks.iter().map(|b| b.kind).collect();
        assert_eq!(kinds, [Kind::P, Kind::P, Kind::Q, Kind::P, Kind::Break, Kind::P], "{name}");
        // italic and bold runs where the writer put them
        let first = &blocks[0];
        assert!(first.runs.iter().any(|r| r.style & style::ITALIC != 0 && &first.text[r.start as usize..r.end as usize] == "forty years"), "{name}: {:?}", first.runs);
        assert!(blocks[1].runs.iter().any(|r| r.style & style::BOLD != 0), "{name}");
        // footnotes: linked markers, the notes' text
        assert_eq!(b.notes.len(), 2, "{name}");
        assert_eq!(b.notes[0].text, "Some say fifty; the harbour records were lost in the flood.", "{name}");
        assert!(matches!(first.links[0].to, Target::Note(0)));
        assert!(matches!(blocks[5].links[0].to, Target::Note(1)));
        // list items
        assert_eq!(b.sections[1].blocks.iter().filter(|b| b.kind == Kind::Li).count(), 2, "{name}");
    }
    // small capitals survive from Word (Markdown has none)
    let d = book("manuscript.docx");
    assert!(d.sections[0].blocks[5].runs.iter().any(|r| r.style & style::SMALLCAPS != 0));
}

#[test]
fn markdown_keeps_its_links_to_the_web_and_mail_and_nothing_else() {
    let md = "# One\n\nSee [the archive](https://example.org/a?b=1), <https://example.org/auto>, [write](mailto:a@example.org), [a script](javascript:alert(1)) and [a page](other.md).\n";
    let b = typeset_ingest::any(md.as_bytes(), "post.md").unwrap();
    let p = &b.sections[0].blocks[0];
    let urls: Vec<(&str, &str)> = p
        .links
        .iter()
        .filter_map(|l| match &l.to {
            Target::Url(u) => Some((&p.text[l.start as usize..l.end as usize], u.as_str())),
            _ => None,
        })
        .collect();
    assert_eq!(
        urls,
        [
            ("the archive", "https://example.org/a?b=1"),
            ("https://example.org/auto", "https://example.org/auto"),
            ("write", "mailto:a@example.org")
        ]
    );
    // the others' words stay, as words
    assert!(p.text.contains("a script and a page."), "{}", p.text);
}

#[test]
fn markdown_front_matter_is_only_a_block_of_fields_and_a_rule_between_parts_is_not_one() {
    // a manuscript that opens with a rule, and has another further down: nothing between is lost
    let md = "---\n# One\n\nThe first words.\n\n---\n\nThe second part.\n";
    let b = typeset_ingest::any(md.as_bytes(), "post.md").unwrap();
    let text: Vec<&str> = b.sections.iter().flat_map(|s| s.blocks.iter().map(|b| b.text.as_str())).collect();
    assert!(text.contains(&"The first words.") && text.contains(&"The second part."), "{text:?}");
    // fields still give the title and author, and are not read as text
    let md = "---\ntitle: The Harbour\nauthor: A. Writer\n---\n\n# One\n\nWords.\n";
    let b = typeset_ingest::any(md.as_bytes(), "post.md").unwrap();
    assert_eq!((b.meta.title.as_str(), b.meta.author.as_str()), ("The Harbour", "A. Writer"));
    assert!(b.sections.iter().all(|s| s.blocks.iter().all(|b| !b.text.contains("title:"))));
}

/// A file's sections as read: each its part, label and title, then its blocks by kind and text.
fn told(bytes: &[u8], name: &str) -> Vec<(String, Vec<String>)> {
    let b = typeset_ingest::any(bytes, name).unwrap();
    let names = |s: &typeset_model::Section| {
        [&s.part, &s.label, &s.title].into_iter().filter(|x| !x.is_empty()).cloned().collect::<Vec<_>>().join(" / ")
    };
    b.sections
        .iter()
        .map(|s| (names(s), s.blocks.iter().map(|b| format!("{:?} {}", b.kind, b.text)).collect()))
        .collect()
}
/// The blocks of a file of one section.
fn blocks(bytes: &[u8], name: &str) -> Vec<String> {
    told(bytes, name).swap_remove(0).1
}
/// The text a style is on, throughout.
fn styled(bytes: &[u8], name: &str, style: u8) -> Vec<String> {
    let b = typeset_ingest::any(bytes, name).unwrap();
    let all = b.sections.iter().flat_map(|s| &s.blocks);
    all.flat_map(|b| b.spans().filter(|s| s.2 & style != 0).map(|(s, e, _)| b.text[s..e].to_string())).collect()
}

fn para(inside: &str) -> String {
    format!("<w:p>{inside}</w:p>")
}
fn run(text: &str) -> String {
    format!("<w:r><w:t xml:space=\"preserve\">{text}</w:t></w:r>")
}
/// A text box, as Word writes it: once for itself, and once for older programs.
fn boxed(inside: &str) -> String {
    let b = format!("<w:txbxContent>{inside}</w:txbxContent>");
    format!(
        "<w:r><mc:AlternateContent><mc:Choice><w:drawing>{b}</w:drawing></mc:Choice><mc:Fallback><w:pict>{b}</w:pict></mc:Fallback></mc:AlternateContent></w:r>"
    )
}

#[test]
fn a_text_box_in_word_keeps_the_paragraph_it_is_in() {
    let body = para(
        &(run("Before the box, ") + &boxed(&(para(&run("Boxed.")) + &para(&run("Twice.")))) + &run("and after it.")),
    );
    let z = common::docx(&body, "T", "A");
    assert_eq!(blocks(&z, "a.docx"), ["P Before the box, and after it.", "P Boxed.", "P Twice."]);
}

#[test]
fn a_word_files_characters_by_number_hidden_text_and_ended_lists() {
    let hidden = r#"<w:r><w:rPr><w:vanish/></w:rPr><w:t>Hidden. </w:t></w:r>"#;
    let listed = |id: u8, text: &str| {
        para(&format!(r#"<w:pPr><w:pStyle w:val="L"/><w:numPr><w:numId w:val="{id}"/></w:numPr></w:pPr>{}"#, run(text)))
    };
    let body = para(&(run("It&#8217;s Caf&#xE9; &amp; bar. ") + hidden + &run("Shown.")))
        + &listed(3, "An item")
        + &listed(0, "No item");
    let z = common::docx(&body, "War &amp; Peace &#8212; I", "Smith &amp; Jones");
    assert_eq!(blocks(&z, "a.docx"), ["P It’s Café & bar. Shown.", "Li An item", "P No item"]);
    let b = typeset_ingest::any(&z, "a.docx").unwrap();
    assert_eq!((&*b.meta.title, &*b.meta.author), ("War & Peace — I", "Smith & Jones"));
}

#[test]
fn a_heading_with_nothing_under_it_is_the_next_ones_part() {
    let md = "# Part One\n\n# Chapter 1\n\nWords.\n\n# Chapter 2\n\nMore.\n\n# Part Two\n\n# The Return\n\n# Chapter 3\n\nStill more.\n\n# The End\n";
    let want = [
        ("Part One / Chapter 1", "P Words."),
        ("Chapter 2", "P More."),
        ("Part Two · The Return / Chapter 3", "P Still more."),
    ];
    let got = told(md.as_bytes(), "a.md");
    let firsts: Vec<(&str, &str)> = got.iter().map(|(n, b)| (&**n, &*b[0])).collect();
    assert_eq!(firsts, want);
    // (one at the end has no next: it is the last line)
    assert_eq!(got[2].1[1], "H The End");
    // a heading with no words adds nothing to the part
    let got = told(b"# Part One\n\n#\n\n# Chapter 1\n\nWords.\n", "a.md");
    assert_eq!(got[0].0, "Part One / Chapter 1");
    let txt = "Someone called.\n\nHELP!\n\nCOME HERE!\n\nNobody came.";
    let got = told(txt.as_bytes(), "a.txt");
    assert_eq!(got[1], ("Help! / Come Here!".into(), vec!["P Nobody came.".into()]));
}

#[test]
fn a_markdown_item_keeps_its_text_beside_what_is_inside_it() {
    let md = "- parent\n  - child\n- quoting\n  > said\n- coding\n  ```\n  x = 1\n  ```\n  and after\n\nEnd.[^1]\n\n[^1]: A note\n    - with an item\n";
    assert_eq!(
        blocks(md.as_bytes(), "a.md"),
        ["Li parent", "Li child", "Li quoting", "Q said", "Li coding", "Pre x = 1", "Li and after", "P End.1"]
    );
    assert_eq!(typeset_ingest::any(md.as_bytes(), "a.md").unwrap().notes[0].text, "A note\nwith an item");
}

#[test]
fn markdown_front_matter_with_a_list_and_the_item_after_it() {
    let md = "---\ntitle: The Harbour\ntags:\n  - sea\n- land\n# a remark\nauthor: A. Writer\n---\n- An item first\n\nThen words.\n";
    let b = typeset_ingest::any(md.as_bytes(), "a.md").unwrap();
    assert_eq!((&*b.meta.title, &*b.meta.author), ("The Harbour", "A. Writer"));
    assert_eq!(blocks(md.as_bytes(), "a.md"), ["Li An item first", "P Then words."]);
}

#[test]
fn markdowns_html_and_tables_are_read() {
    let md = "One<br>two <sup>up</sup>.\n\n<div align=\"center\">\n<p>In a <b>block</b></p><p>of HTML</p>\n</div>\n\n<!-- not this -->\n\n| Name | Born |\n|---|---|\n| Ann | *1800* |\n| Bob | |\n";
    assert_eq!(
        blocks(md.as_bytes(), "a.md"),
        ["P One\ntwo up.", "P In a block", "P of HTML", "Table Name\tBorn\nAnn\t1800\nBob\t"]
    );
    let b = typeset_ingest::any(md.as_bytes(), "a.md").unwrap();
    let t = b.sections[0].blocks[3].table.as_ref().unwrap();
    assert_eq!((t.cols, t.header_rows, &t.spans[..]), (2, 1, &[1, 1, 1, 1, 1, 1][..]));
    assert_eq!(styled(md.as_bytes(), "a.md", typeset_model::style::SUP), ["up"]);
}

#[test]
fn a_scene_break_is_known_by_its_signs_in_every_format() {
    let stars = "*       *       *       *       *";
    let word = [stars, "One.", "#", "Two.", "~", "Three.", "* * *"].map(|t| para(&run(t))).concat();
    let word = common::docx(&word, "T", "A");
    let txt = format!("CHAPTER I\n\n{stars}\n\nOne.\n\n#\n\nTwo.\n\n---\n\nThree.\n\n* * *\n\nCHAPTER II\n\nFour.");
    for (bytes, name) in [(&word[..], "a.docx"), (txt.as_bytes(), "a.txt")] {
        // those at a chapter's start and end part nothing
        assert_eq!(blocks(bytes, name), ["P One.", "Break ", "P Two.", "Break ", "P Three."], "{name}");
    }
}

#[test]
fn a_book_without_a_title_is_called_by_its_files_name() {
    for (file, title) in [
        ("moby-dick", "moby dick"),
        ("the_well-known_man", "the well-known man"),
        ("The Well-Known Man", "The Well-Known Man"),
        ("Vol. 2", "Vol. 2"),
    ] {
        for extension in ["txt", "md"] {
            let book = typeset_ingest::any(b"Words.", &format!("texts/{file}.{extension}")).unwrap();
            assert_eq!(book.meta.title, title, "{extension}");
        }
    }
    assert_eq!(typeset_ingest::any(b"Words.", "Vol. 2").unwrap().meta.title, "Vol. 2");
}

#[test]
fn a_text_without_headings_is_cut_into_parts_by_its_length_in_words() {
    let short = "A line of talk.\n\n".repeat(100);
    let long = ("Words of a paragraph. ".repeat(50) + "\n\n").repeat(30);
    for name in ["a.txt", "a.md"] {
        assert_eq!(told(short.as_bytes(), name).len(), 1, "{name}");
        let parts: Vec<String> = told(long.as_bytes(), name).into_iter().map(|(part, _)| part).collect();
        assert_eq!(parts, ["Part 1", "Part 2", "Part 3"], "{name}");
    }
}

#[test]
fn a_long_text_under_one_heading_keeps_it_over_its_first_part() {
    let long = ("Words of a paragraph. ".repeat(50) + "\n\n").repeat(30);
    let heads = |txt: &str| -> Vec<[String; 3]> {
        let b = typeset_ingest::any(txt.as_bytes(), "a.txt").unwrap();
        b.sections.into_iter().map(|s| [s.part, s.label, s.title]).collect()
    };
    let part = |part: &str, label: &str| [part.to_string(), label.to_string(), String::new()];
    let rest = [part("", "Part 2"), part("", "Part 3")];
    let named = heads(&format!("THE YELLOW WALLPAPER\n\n{long}"));
    assert_eq!((&named[0], &named[1..]), (&part("The Yellow Wallpaper", "Part 1"), &rest[..]));
    // without a heading there is nothing to keep, and a short text has no made-up one
    let bare = heads(&long);
    assert_eq!((&bare[0], &bare[1..]), (&part("", "Part 1"), &rest[..]));
    assert_eq!(heads("Words of a paragraph."), [part("", "")]);
}

#[test]
fn a_plain_texts_header_is_only_at_its_start() {
    let txt = "Title: The Interview\nDate: May\nAuthor: B. Writer\n\nHe sat down.\n\nInterviewer: Why?\n\nAuthor: Because it was there.\n\nTitle: a word I dislike.";
    let b = typeset_ingest::any(txt.as_bytes(), "a.txt").unwrap();
    assert_eq!((&*b.meta.title, &*b.meta.author), ("The Interview", "B. Writer"));
    assert_eq!(
        blocks(txt.as_bytes(), "a.txt"),
        ["P He sat down.", "P Interviewer: Why?", "P Author: Because it was there.", "P Title: a word I dislike."]
    );
}

#[test]
fn a_word_of_roman_letters_is_no_number_and_a_files_name_no_italics() {
    let txt = "The colours were\n\nVivid.\n\nMild.\n\nIn my_notes.txt and your_notes.txt, he _did_ say (_so_), ____ and all.\n\nIV.\n\nThe fourth part, at last, of what there was to say.";
    let got = told(txt.as_bytes(), "a.txt");
    assert_eq!(
        got[0].1,
        [
            "P The colours were",
            "P Vivid.",
            "P Mild.",
            "P In my_notes.txt and your_notes.txt, he did say (so), ____ and all."
        ]
    );
    assert_eq!(got.len(), 2);
    let italic = styled(txt.as_bytes(), "a.txt", typeset_model::style::ITALIC);
    assert_eq!(italic, ["did", "so"]);
}

#[test]
fn a_markdown_item_loses_no_words_around_headings_rules_and_code() {
    // a heading, a rule, then inline code, a note and a link as the first thing after a code block
    let md = "# One\n\n- Intro\n  ## Sub\n  more\n- Before\n  ***\n  after\n- Code\n  ```\n  x\n  ```\n  `foo` bar\n- Note\n  ```\n  y\n  ```\n  [^1] said\n- Link\n  ```\n  z\n  ```\n  [here](https://example.org) it is\n\n# Two\n\nEnd.\n\n[^1]: A note.\n";
    assert_eq!(
        blocks(md.as_bytes(), "a.md"),
        [
            "Li Intro",
            "H Sub",
            "Li more",
            "Li Before",
            "Break ",
            "Li after",
            "Li Code",
            "Pre x",
            "Li foo bar",
            "Li Note",
            "Pre y",
            "Li 1 said",
            "Li Link",
            "Pre z",
            "Li here it is",
        ]
    );
    let b = typeset_ingest::any(md.as_bytes(), "a.md").unwrap();
    let links = b.sections.iter().flat_map(|s| &s.blocks).map(|b| b.links.len()).sum::<usize>();
    assert_eq!(links, 2, "the note and the link lead somewhere");
}

#[test]
fn a_chapters_opening_keeps_the_styles_of_its_words() {
    let md = "# One\n\nHarbour[^1] lay still.\n\n# Two\n\nTHE *CAT* **SAT** down.\n\n[^1]: A note.\n";
    let on = |bit| styled(md.as_bytes(), "a.md", bit);
    use typeset_model::style::{BOLD, ITALIC, SUP};
    assert_eq!((on(SUP), on(ITALIC), on(BOLD)), (vec!["1".into()], vec!["Cat".into()], vec!["Sat".into()]));
}

#[test]
fn a_heading_in_capitals_among_others_that_are_not_is_as_written() {
    let titles = |md: &str| -> Vec<String> {
        typeset_ingest::any(md.as_bytes(), "a.md").unwrap().sections.iter().map(|s| s.title.clone()).collect()
    };
    assert_eq!(titles("# Install\n\nWords.\n\n# FAQ\n\nMore.\n"), ["Install", "FAQ"]);
    assert_eq!(titles("# FAQ\n\nWords.\n"), ["FAQ"]);
    // a manuscript whose headings are all in capitals
    assert_eq!(titles("# THE HARBOUR\n\nWords.\n\n# A STORM\n\nMore.\n"), ["The Harbour", "A Storm"]);
}
