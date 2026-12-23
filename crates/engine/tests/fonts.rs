//! Which typefaces a book asks for, and the letters its theme's face lacks, set in another.
use typeset_engine::{Engine, Request};

fn file(name: &str) -> Vec<u8> {
    std::fs::read(format!("{}/../../assets/fonts/{name}", env!("CARGO_MANIFEST_DIR"))).unwrap()
}

/// An engine with Literata whole, and a book of `text`.
fn reading(text: &str) -> (Engine, String) {
    let mut e = Engine::new();
    e.add_font("Literata", file("Literata.ttf")).unwrap();
    e.add_font("Literata~ext", file("Literata.ext.ttf")).unwrap();
    let id = e.import(text.as_bytes(), "a.txt").unwrap();
    (e, id)
}

fn needs(e: &Engine, id: &str) -> serde_json::Value {
    serde_json::from_str(&e.font_needs(id, "Literata").unwrap()).unwrap()
}

#[test]
fn a_book_asks_for_the_letters_its_face_lacks_and_where_they_are() {
    // (an arrow back from a note, as Standard Ebooks ends each: with the invisible sign that
    // asks for its plain form; no face's core has it)
    let (e, id) = reading("A note on the text. \u{21a9}\u{fe0e}");
    assert_eq!(needs(&e, &id), serde_json::json!({ "fallback": "\u{21a9}", "core": false, "pre": false }));
    // nothing to draw: nothing to fetch
    let (e, id) = reading("A heart\u{fe0e} and a joiner\u{2060}.");
    assert_eq!(needs(&e, &id), serde_json::json!({ "fallback": "", "core": false, "pre": false }));
    // a face with nothing of its own (one not installed): the fallback's letters, core and all
    let (e, id) = reading("Plain.");
    let all: serde_json::Value = serde_json::from_str(&e.font_needs(&id, "Nowhere").unwrap()).unwrap();
    assert_eq!(all["core"], true);
}

#[test]
fn a_fallback_sets_its_letters_with_its_extension_alone() {
    let (mut e, _) = reading("A line of text.");
    let mut r = Request::plain(19.0, 580.0, 24);
    r.font = vec!["Literata".into(), "Inter".into()];
    e.add_font("Inter~ext", file("Inter.ext.ttf")).unwrap();
    let alone = e.probe(&r, &["\u{21a9}"]).unwrap();
    e.add_font("Inter", file("Inter.ttf")).unwrap();
    assert_eq!(alone, e.probe(&r, &["\u{21a9}"]).unwrap());
}

#[test]
fn what_a_book_is_written_in_is_known_again_once_it_changes() {
    // (a letter past the first 65,536 characters among them)
    let (mut e, id) = reading("Ἀθῆναι, 𝔄 and again Ἀ𝔄.");
    let ext = |e: &Engine, id: &str| {
        serde_json::from_str::<serde_json::Value>(&e.book_json(id).unwrap()).unwrap()["ext"].clone()
    };
    assert_eq!(ext(&e, &id), "Ἀθῆναι𝔄");
    let mut book = e.book(&id).unwrap().clone();
    book.sections[0].blocks[0].text = "Plain.".into();
    e.insert(book);
    assert_eq!(ext(&e, &id), "");
    e.forget(&id);
    assert!(!e.ext_wanted(&id));
}
