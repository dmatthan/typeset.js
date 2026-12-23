//! Which faces a stretch of a book is set in, and in what characters: what the page asks its
//! typefaces for (app/src/core/fonts.ts), section by section, and nothing besides.
use std::collections::HashSet;
use typeset_model::{Block, Book, Kind, Section, SectionKind, spans, style};
use typeset_press::ignorable;

/// A face as text asks for one: `ITALIC` and `BOLD` as they are in `typeset_model::style`;
/// the monospaced one; one at the regular weight whatever the theme's (a chapter's head).
const ITALIC: u8 = style::ITALIC;
const BOLD: u8 = style::BOLD;
const MONO: u8 = 4;
const REGULAR: u8 = 8;
const FACES: usize = 12;

/// Each face used, with its characters beyond ASCII (which every face has), each once.
pub type Faces = Vec<(u8, String)>;

/// The characters met so far, by face.
struct Met {
    used: [Option<String>; FACES],
    /// A bit for each of the first 65,536 characters, which are nearly all there are, by face.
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

    /// A stretch of text in a style. A face without small capitals has them made of its
    /// capitals, which may be others (ß, SS).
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

    /// A block's text, every run in its own face, with `add` over all of it.
    fn block(&mut self, b: &Block, add: u8, at: u8) {
        for (s, e, st) in b.spans() {
            self.run(&b.text[s..e], st | add, at);
        }
    }

    fn take(self) -> Faces {
        self.used.into_iter().enumerate().filter_map(|(i, s)| Some((i as u8, s?))).collect()
    }
}

/// What a section's page is drawn in: its text, the marks the reader sets (a list's, a
/// break's), its head.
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
    // (drawn at the regular weight, and measured at the text's)
    for l in s.head.iter().flat_map(|h| &h.lines) {
        m.block(&l.block, 0, REGULAR);
        m.block(&l.block, 0, 0);
    }
    m.take()
}

/// What of a book is in no section: its title, its notes (shown over the page).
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
