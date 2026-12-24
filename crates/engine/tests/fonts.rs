//! Tests that the faces listed for each section are right: a section has the same layout with only
//! the font files chosen from them as with all files.
use typeset_engine::faces::{Faces, beside, of_section};
use typeset_engine::{Engine, PARTS, Request};
use typeset_press::Family;

const ITALIC: u8 = 1;
const BOLD: u8 = 2;
const MONO: u8 = 4;
const REGULAR: u8 = 8;

fn root(path: &str) -> Vec<u8> {
    std::fs::read(format!("{}/../../{path}", env!("CARGO_MANIFEST_DIR"))).unwrap()
}
const FONTS: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../assets/fonts");
fn file(name: &str) -> Vec<u8> {
    std::fs::read(format!("{FONTS}/{name}")).unwrap()
}

/// The faces of each section of a Markdown text.
fn faces(text: &str) -> Vec<Faces> {
    let mut e = Engine::new();
    let id = e.import(text.as_bytes(), "a.md").unwrap();
    e.book(&id).unwrap().sections.iter().map(of_section).collect()
}
fn letters(f: &Faces, face: u8) -> Option<&str> {
    f.iter().find(|x| x.0 == face).map(|x| x.1.as_str())
}

#[test]
fn a_section_names_its_faces_and_their_letters_beyond_ascii() {
    let of = faces("# One\n\nPlain é, é again, *itálic* and **bold**.\n\n# Two\n\nOnly ASCII.\n");
    let (one, two) = (&of[of.len() - 2], &of[of.len() - 1]);
    assert_eq!(letters(one, 0), Some("é"));
    assert_eq!(letters(one, ITALIC), Some("á"));
    assert_eq!(letters(one, BOLD), Some(""));
    assert_eq!(letters(two, 0), Some(""));
    assert_eq!((letters(two, ITALIC), letters(two, BOLD), letters(two, MONO)), (None, None, None));
    assert!(letters(two, REGULAR).is_some(), "the section's head has no face");
}

#[test]
fn what_the_reader_adds_is_counted_and_what_no_one_sees_is_not() {
    // A list marker, the mark of a section break, and a letter beyond the first 65,536 characters
    // are included. The variation selector U+FE0E and the word joiner U+2060 are not drawn, and are
    // left out.
    let of = faces("- one\u{2060}\n- two \u{21a9}\u{fe0e} 𝔄𝔄\n\n---\n\n```\nlet é\n```\n");
    let f = of.last().unwrap();
    let mut text: Vec<char> = letters(f, 0).unwrap().chars().collect();
    text.sort();
    assert_eq!(text, ['•', '⁂', '\u{21a9}', '𝔄']);
    assert_eq!(letters(f, MONO), Some("é"));
}

#[test]
fn code_in_a_sentence_asks_for_the_monospaced_face_alone() {
    let of = faces("Run *the `café` tests*.\n");
    let f = of.last().unwrap();
    assert_eq!((letters(f, MONO), letters(f, ITALIC), letters(f, 0)), (Some("é"), Some(""), Some("")));
}

/// The files of the bundled families that these tests use, as the page knows them.
const FILES: [(&str, &str, bool); 6] = [
    ("Newsreader", "Newsreader", false),
    ("Newsreader", "Newsreader-Italic", true),
    ("Literata", "Literata", false),
    ("Literata", "Literata-Italic", true),
    ("Inter", "Inter", false),
    ("Inter", "Inter-Italic", true),
];

/// All files: the name of the family in the engine, whether it is italic, its bytes, and a family
/// with only that file, to look up which characters it has.
fn all_files() -> Vec<(String, bool, Vec<u8>, Family)> {
    let mut out = Vec::new();
    for (family, name, italic) in FILES {
        for part in PARTS {
            let path = format!("{name}{}.ttf", part.replace('~', "."));
            // A face has no file for a part of which it has no characters.
            if !std::fs::exists(format!("{FONTS}/{path}")).unwrap() {
                continue;
            }
            let bytes = file(&path);
            out.push((format!("{family}{part}"), italic, bytes.clone(), Family::of(vec![bytes])));
        }
    }
    out
}

/// The files that the page chooses for these faces (`filesFor` in app/src/core/fonts.ts).
fn chosen(faces: &[Faces], chain: &[&str], files: &[(String, bool, Vec<u8>, Family)]) -> Vec<usize> {
    let mut out = vec![];
    let upright: Faces = vec![(0, String::new())];
    for (face, letters) in faces.iter().chain([&upright]).flatten() {
        let from: Vec<usize> = chain
            .iter()
            .flat_map(|f| PARTS.map(|part| format!("{f}{part}")))
            .filter_map(|f| files.iter().position(|x| x.0 == f && x.1 == (face & ITALIC != 0)))
            .collect();
        if face & MONO == 0 {
            out.push(from[0]);
        }
        out.extend(letters.chars().filter_map(|c| from.iter().copied().find(|&i| files[i].3.covers(c))));
    }
    out.sort();
    out.dedup();
    out
}

#[test]
fn a_section_set_with_its_own_files_is_set_as_with_every_one() {
    let files = all_files();
    let mono = file("JetBrainsMono.ttf");
    let mut fewer = 0;
    for path in ["site/public/sample.epub", "bench/fixtures/thursday.epub", "bench/fixtures/manuscript.md"] {
        for first in ["Newsreader", "Literata", "Inter"] {
            let mut chain = vec![first];
            chain.extend(["Literata", "Inter"].into_iter().filter(|f| *f != first));
            let mut r = Request::plain(19.0, 580.0, 24);
            r.font = chain.iter().map(|f| f.to_string()).collect();
            let engine = |of: &[usize]| {
                let mut e = Engine::new();
                e.add_font("JetBrains Mono", mono.clone()).unwrap();
                for &i in of {
                    e.add_font(&files[i].0, files[i].2.clone()).unwrap();
                }
                let id = e.import(&root(path), path).unwrap();
                (e, id)
            };
            let every: Vec<usize> = (0..files.len()).collect();
            let (mut whole, id) = engine(&every);
            let book = whole.book(&id).unwrap().clone();
            // Sections with the same files are laid out by the same engine.
            let mut by: std::collections::BTreeMap<Vec<usize>, Vec<u32>> = Default::default();
            for (i, s) in book.sections.iter().enumerate() {
                by.entry(chosen(&[of_section(s)], &chain, &files)).or_default().push(i as u32);
            }
            for (of, sections) in by {
                fewer += usize::from(of.len() < 3);
                let (mut some, id) = engine(&of);
                for s in sections {
                    assert!(
                        some.layout(&id, &[s], &r).unwrap() == whole.layout(&id, &[s], &r).unwrap(),
                        "{path}, section {s} in {first}: the layout differs with only the files {of:?}"
                    );
                }
            }
        }
    }
    assert!(fewer > 3, "{fewer} sections need only one or two files");
}

#[test]
fn a_book_names_what_its_title_and_notes_are_set_in() {
    let mut e = Engine::new();
    let id = e.import("---\ntitle: Élan\n---\n\nText.[^1]\n\n[^1]: A nóte, *ìtalic*.\n".as_bytes(), "a.md").unwrap();
    let f = beside(e.book(&id).unwrap());
    assert_eq!(letters(&f, 0), Some("Éó"));
    assert_eq!(letters(&f, ITALIC), Some("ì"));
}
