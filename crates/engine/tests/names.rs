//! A file's book is known by what is in the file, without its being read: the browser keeps
//! books by that name, and does not read again one it has.
use typeset_engine::{Engine, book_id};

#[test]
fn a_book_has_the_id_its_file_said_it_would() {
    let dir = format!("{}/../../bench/fixtures", env!("CARGO_MANIFEST_DIR"));
    let mut seen = 0;
    for path in std::fs::read_dir(dir).unwrap().map(|e| e.unwrap().path()) {
        let name = path.file_name().unwrap().to_str().unwrap();
        if !name.ends_with(".epub") && !name.ends_with(".docx") {
            continue;
        }
        let bytes = std::fs::read(&path).unwrap();
        assert_eq!(Engine::new().import(&bytes, name).unwrap(), book_id(&bytes, None), "{name}");
        seen += 1;
    }
    assert!(seen > 3);
    // (text in another encoding, too: the file's own bytes, not what they were read as)
    for (bytes, name) in
        [(&b"Caf\xe9.\n\nMore."[..], "a.txt"), (b"\xef\xbb\xbf# One\n\nText.\n\n# Two\n\nText.", "a.md")]
    {
        assert_eq!(Engine::new().import(bytes, name).unwrap(), book_id(bytes, None), "{name}");
    }
    let two = b"# One\n\nText.\n\n# Two\n\nText.";
    let part = Engine::new().import_chapters(two, "a.md", 2, 2).unwrap();
    assert_eq!(part, book_id(two, Some((2, 2))));
    assert_ne!(part, book_id(two, None));
}
