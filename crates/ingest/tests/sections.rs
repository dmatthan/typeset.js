//! Which of a book's sections are kept: all that say something. A cover, a title page, a
//! list of the chapters and a heading with nothing under it are left out.
mod common;
use common::book_of;
use typeset_model::{Book, Kind, SectionKind};

const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\x02\x58\0\0\x03\x20\x08\x06\0\0\0";

/// A page of a chapter's text under a heading.
fn chapter(title: &str) -> String {
    format!("<h1>{title}</h1><p>{}</p>", "Words of a chapter long enough to be one. ".repeat(20))
}

/// A book by Ann Author, each of its sections a document its contents names (or not).
fn read(title: &str, sections: &[(&str, String)]) -> Book {
    typeset_ingest::any(&book_of(title, "Ann Author", sections, &[("p.png", PNG)]), "b.epub").unwrap()
}

/// Each section: "front" or its number, its part, label and title, and how it begins.
fn told(b: &Book) -> Vec<String> {
    b.sections
        .iter()
        .map(|s| {
            let kind = if s.kind == SectionKind::Front { "front: " } else { "" };
            let part = if s.part.is_empty() { String::new() } else { format!("({}) ", s.part) };
            let name = [s.label.as_str(), s.title.as_str()].into_iter().filter(|x| !x.is_empty()).collect::<Vec<_>>();
            let text = s.blocks.iter().map(|b| if b.kind == Kind::Image { "[picture]" } else { &b.text });
            let text: String = text.collect::<Vec<_>>().join(" / ").chars().take(40).collect();
            format!("{kind}{part}{} = {text}", name.join(" · "))
        })
        .collect()
}
const WORDS: &str = "Words of a chapter long enough to be one";

#[test]
fn a_chapter_with_contents_in_its_name_is_a_chapter() {
    let b = read(
        "Essays",
        &[
            (
                "Contents",
                "<h1>Contents</h1><p>Civilization and Its Discontents</p><p>A Pocket and Its Contents</p>".into(),
            ),
            ("Civilization and Its Discontents", chapter("Civilization and Its Discontents")),
            ("A Pocket and Its Contents", chapter("A Pocket and Its Contents")),
        ],
    );
    assert_eq!(
        b.sections.iter().map(|s| &*s.title).collect::<Vec<_>>(),
        ["Civilization and Its Discontents", "A Pocket and Its Contents"]
    );
}

#[test]
fn a_list_of_the_chapters_is_left_out_whatever_it_is_called() {
    let list = "<p>PREFACE</p><p>CHAPTER I. A Long Way From Home</p><p>CHAPTER II. A Longer Way Back Again to It</p><p>CHAPTER III. Home</p><p>And an index</p>";
    let b = read(
        "Essays",
        &[
            ("Detailed Contents. Essays", format!("<h1>Detailed Contents. Essays</h1>{list}")),
            ("Essays", format!("<h1>Essays</h1>{list}")),
            ("Chapter I", chapter("Chapter I")),
        ],
    );
    assert_eq!(told(&b), [format!("Chapter I = {}", &WORDS[..40])]);
}

#[test]
fn a_chapter_of_a_few_words_is_kept() {
    let b = read(
        "The Journey",
        &[
            ("Darl", chapter("Darl")),
            ("Vardaman", "<h1>Vardaman</h1><p>My mother is a fish.</p>".into()),
            ("Chapter 19", "<h1>Chapter 19</h1><p>He wept.</p>".into()),
        ],
    );
    assert_eq!(told(&b)[1..], ["Vardaman = My mother is a fish.", "Chapter 19 = He wept."]);
}

#[test]
fn a_short_dedication_and_epigraph_are_front_matter() {
    let b = read(
        "The Journey",
        &[
            ("", "<p>For whom, if not for you?</p>".into()),
            ("Title Page", "<h1>The Journey</h1><p>Ann Author</p><p>Small Press</p>".into()),
            ("Dedication", "<p>To my mother, who read it first</p>".into()),
            ("Chapter I", chapter("Chapter I")),
        ],
    );
    assert_eq!(
        told(&b)[..2],
        ["front: Dedication = For whom, if not for you?", "front: Dedication = To my mother, who read it first"]
    );
    assert_eq!(b.sections.len(), 3);
}

#[test]
fn a_map_in_a_book_of_words_is_kept_and_its_cover_is_not() {
    let picture = r#"<div><img src="p.png" alt=""/></div>"#;
    let b = read(
        "The Journey",
        &[
            ("Cover", picture.into()),
            ("A Map of the Island", picture.into()),
            ("Chapter I", chapter("Chapter I")),
            ("", picture.into()),
            ("Chapter II", chapter("Chapter II")),
            ("Chapter III", chapter("Chapter III")),
            ("Chapter IV", chapter("Chapter IV")),
            ("Chapter V", chapter("Chapter V")),
            ("Back Cover", picture.into()),
        ],
    );
    // (a plate between two chapters goes with the one before it)
    let told = told(&b);
    assert_eq!(told[0], "A Map of the Island = [picture]");
    assert_eq!(told.len(), 6, "{told:?}");
    assert_eq!(b.sections[1].blocks.last().unwrap().kind, Kind::Image);
}

#[test]
fn the_poem_a_book_is_named_after_is_a_chapter() {
    let b = read(
        "Ariel",
        &[
            ("Ariel", "<h1>Ariel</h1><p>Ann Author</p>".into()),
            ("Morning Song", chapter("Morning Song")),
            ("Ariel", "<h1>Ariel</h1><p>Stasis in the dark.</p><p>Then the blue pour of tor and distances.</p>".into()),
        ],
    );
    assert_eq!(told(&b)[1..], ["Ariel = Stasis in the dark. / Then the blue pour"]);
}

#[test]
fn a_chapter_whose_name_begins_as_the_book_does_is_a_chapter() {
    let text = "<p>She walked alone that day, as on most days, along the wall and the water.</p><p>She did not look back, not once, until the light had gone from the hill.</p>";
    let b = read(
        "She",
        &[
            ("She, by Ann Author", "<h1>She</h1><p>by Ann Author</p>".into()),
            ("She Walks Alone", format!("<h1>She Walks Alone</h1>{text}")),
            ("Sheep", format!("<h1>Sheep</h1>{text}")),
        ],
    );
    assert_eq!(
        told(&b),
        [
            "She Walks Alone = She walked alone that day, as on most da",
            "Sheep = She walked alone that day, as on most da"
        ]
    );
}

#[test]
fn a_part_is_carried_to_its_first_chapter_with_the_line_under_it() {
    let b = read(
        "The Journey",
        &[
            ("Part One", "<h1>Part One</h1>".into()),
            ("Chapter I", chapter("Chapter I")),
            ("Part Two", "<h1>Part Two</h1><p>The Way Back</p>".into()),
            ("Chapter II", chapter("Chapter II")),
        ],
    );
    assert_eq!(b.sections.iter().map(|s| &*s.part).collect::<Vec<_>>(), ["Part One", "Part Two · The Way Back"]);
}
