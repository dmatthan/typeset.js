//! Lists the faces that each section of a book is set in, with the characters that each face needs,
//! so that the page fetches only those font files (app/src/core/fonts.ts).
use std::collections::HashSet;
use typeset_model::{Block, Book, Kind, Section, SectionKind, spans, style};
use typeset_press::ignorable;

/// The bits of a face. `ITALIC` and `BOLD` are the same as in `typeset_model::style`. `MONO` is the
/// monospaced face. `REGULAR` is the regular weight whatever the theme's weight is, for a chapter's
/// head.
const ITALIC: u8 = style::ITALIC;
const BOLD: u8 = style::BOLD;
const MONO: u8 = 4;
const REGULAR: u8 = 8;
const FACES: usize = 12;

/// The faces used, each with its characters beyond ASCII, without repeats. Every face has ASCII.
pub type Faces = Vec<(u8, String)>;

/// The characters found so far, by face.
struct Met {
    used: [Option<String>; FACES],
    /// A bit for each of the first 65,536 characters, by face. Nearly all text is within them, and
    /// `rest` has the others.
    seen: Vec<u64>,
    rest: HashSet<(u8, char)>,
}

impl Met {
    fn new() -> Met {
        Met { used: Default::default(), seen: vec![0; FACES * 1024], rest: HashSet::new() }
    }

    fn text(&mut self, face: u8, text: &str) {
        if text.is_empty() {
            return;
        }
        let out = self.used[face as usize].get_or_insert_default();
        if text.is_ascii() {
            return;
        }
        for c in text.chars().filter(|c| !c.is_ascii()) {
            let n = c as usize;
            let new = match self.seen.get_mut(face as usize * 1024 + n / 64).filter(|_| n < 65536) {
                Some(bits) => {
                    let was = *bits;
                    *bits |= 1 << (n % 64);
                    *bits != was
                }
                None => self.rest.insert((face, c)),
            };
            if new && !c.is_control() && !ignorable(c) {
                out.push(c);
            }
        }
    }

    /// Adds text in one style. In a face without small capitals they are made from capitals, which
    /// can be other characters (ß becomes SS).
    fn run(&mut self, text: &str, st: u8, at: u8) {
        if st & style::CODE != 0 {
            return self.text(MONO, text);
        }
        let face = st & (ITALIC | BOLD) | at;
        self.text(face, text);
        if st & style::SMALLCAPS != 0 && !text.is_ascii() {
            self.text(face, &text.to_uppercase());
        }
    }

    /// Adds a block's text, each run in its own face. `add` is a style for the whole block.
    fn block(&mut self, b: &Block, add: u8, at: u8) {
        for (s, e, st) in b.spans() {
            self.run(&b.text[s..e], st | add, at);
        }
    }

    fn take(self) -> Faces {
        self.used.into_iter().enumerate().filter_map(|(i, s)| Some((i as u8, s?))).collect()
    }
}

/// The faces of a section: of its text, of the marks that the reader adds (of list items and
/// section breaks), and of its head.
pub fn of_section(s: &Section) -> Faces {
    let mut m = Met::new();
    for b in &s.blocks {
        match b.kind {
            Kind::Pre => m.text(MONO, &b.text),
            Kind::H => m.block(b, BOLD, 0),
            Kind::Sign => m.block(b, style::SMALLCAPS, 0),
            Kind::Break if b.rule.is_none() => m.text(0, "⁂"),
            _ => m.block(b, 0, 0),
        }
        if b.kind == Kind::Li {
            m.text(0, b.listed().1);
        }
    }
    if s.kind != SectionKind::Front {
        for t in [&s.part, &s.label, &s.num, &s.title] {
            m.text(REGULAR, t);
            m.text(REGULAR, &t.to_uppercase());
        }
    }
    for l in s.head.iter().flat_map(|h| &h.lines) {
        m.block(&l.block, 0, REGULAR);
    }
    m.take()
}

/// The faces of the text that is in no section: the book's title, and its notes, which are shown
/// over the page.
pub fn beside(b: &Book) -> Faces {
    let mut m = Met::new();
    m.text(0, &b.meta.title);
    for n in &b.notes {
        for (s, e, st) in spans(&n.text, &n.runs) {
            m.run(&n.text[s..e], st, 0);
        }
    }
    m.take()
}
