//! The book model: what ingest produces, press lays out and the reader renders.
//!
//! Text is plain UTF-8 per block; inline styling is a list of runs over byte ranges.
//! Everything the frontend receives is converted to UTF-16 offsets at the boundary
//! (`js` module, with `utf16`), because that is how JavaScript indexes strings.

use serde::{Deserialize, Serialize};

pub mod js;
pub mod utf16;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Book {
    /// Content hash of the source file, hex. Stable across re-imports of the same file.
    pub id: String,
    pub meta: Meta,
    pub sections: Vec<Section>,
    /// Footnotes and endnotes, by index (`Target::Note`).
    pub notes: Vec<Note>,
    /// Images' sizes and descriptions, by index (`Block::image`); their bytes are stored
    /// apart from the model.
    pub images: Vec<Image>,
    /// The line height that an EPUB's styles give most of its text, as a factor of the text's size.
    /// A theme may use it.
    pub leading: Option<f32>,
    /// Whether the pages turn from right to left, as the spine of a Hebrew, Arabic or manga EPUB
    /// can say.
    pub rtl: bool,
    /// Where the text is in each document of an EPUB, for CFIs (`typeset_engine::cfi`). Empty for
    /// the other formats.
    pub sources: Vec<Source>,
}

/// A document of an EPUB, and where the text of the book's blocks is in it. Steps are counted as in
/// a CFI: the elements in an element are its steps 2, 4, 6…, and the texts between them 1, 3, 5…
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Source {
    /// CFI steps of the `spine` element and of this document's `itemref`.
    pub spine: u32,
    pub item: u32,
    /// The itemref's id, or empty.
    pub id: String,
    /// The elements the blocks came from and their ancestors, parents first. The root is its own
    /// parent.
    pub elements: Vec<Element>,
    /// By the key of each block, in the document's order.
    pub blocks: Vec<(u64, Vec<Mark>)>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Element {
    /// Its parent, as an index in `Source::elements`.
    pub parent: u32,
    pub step: u32,
    /// Its id, or empty.
    pub id: String,
}

/// From byte `at` to the next mark, the block's text is copied unchanged from this position in the
/// document.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct Mark {
    pub at: u32,
    /// The element that holds the text, as an index in `Source::elements`.
    pub element: u32,
    /// Which text of that element. 0 stands for the whole element: a picture, a formula or
    /// preformatted text.
    pub step: u32,
    /// How far into that text, in UTF-16 units.
    pub off: u32,
}

/// A note a marker in the text refers to.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Note {
    /// The marker as printed ("12", "*").
    pub label: String,
    pub text: String,
    pub runs: Vec<Run>,
    /// The block where the note itself is printed in the book, if it is (endnotes).
    pub at: Option<u64>,
}

/// An image's type when it is a rich block: XHTML drawn by the reader (ingest's epub/rich.rs).
pub const RICH: &str = "application/xhtml+xml";

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Image {
    pub mime: String,
    /// Pixel size, and the size it is meant to be shown at in CSS px (smaller for images
    /// made for high-density screens).
    pub w: u32,
    pub h: u32,
    pub alt: String,
    /// Never serialised: stored apart (see `Book::images`).
    #[serde(skip)]
    pub bytes: Vec<u8>,
}

/// Where a link goes.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub enum Target {
    Note(u32),
    /// Another place in the book: the block with this key.
    Block(u64),
    /// An address outside the book: only those `outward` allows.
    Url(String),
}

/// An address a book may link to outside itself: the web and mail, nothing that runs or
/// opens on the reader's own machine.
pub fn outward(url: &str) -> bool {
    let u = url.trim_start().to_ascii_lowercase();
    ["https://", "http://", "mailto:"].iter().any(|p| u.starts_with(p))
}

/// A link over a byte range of a block's text.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Link {
    pub start: u32,
    pub end: u32,
    pub to: Target,
}

/// A saved book starts with this tag; the last byte is the format number.
const SAVE_MAGIC: &[u8; 4] = b"VOL\x07";
const SAVE_MAGIC_V5: &[u8; 4] = b"VOL\x05";
const SAVE_MAGIC_V3: &[u8; 4] = b"VOL\x03";

/// `[start, end)` moved onto `text`'s characters: inside it, on character boundaries
/// (outward), or `None` if nothing is left.
fn on_chars(text: &str, start: u32, end: u32) -> Option<(u32, u32)> {
    let mut a = (start as usize).min(text.len());
    let mut z = (end as usize).min(text.len());
    while !text.is_char_boundary(a) {
        a -= 1;
    }
    while !text.is_char_boundary(z) {
        z += 1;
    }
    (a < z).then_some((a as u32, z as u32))
}

impl Book {
    /// Keeps only chapters `from` to `to` (counted from 1), front matter and all else
    /// left out: an extract, a sample.
    pub fn keep_chapters(&mut self, from: usize, to: usize) -> Result<(), String> {
        let mut n = 0;
        self.sections.retain(|s| {
            if s.kind != SectionKind::Chapter {
                return false;
            }
            n += 1;
            n >= from && n <= to
        });
        if self.sections.is_empty() {
            return Err(format!("the book has no chapter {from}"));
        }
        Ok(())
    }

    /// Puts every style run and link back onto its block's characters. Importers keep
    /// them there; this makes a mistake in one a matter of a misplaced italic, not of a
    /// slice through the middle of a character (a crash, and on the web a dead engine).
    /// Returns how many had to be moved or dropped.
    pub fn repair(&mut self) -> usize {
        let mut fixed = 0;
        let mut fix = |text: &str, s: &mut u32, e: &mut u32| -> bool {
            match on_chars(text, *s, *e) {
                Some(r) if r == (*s, *e) => true,
                Some((a, z)) => {
                    (*s, *e) = (a, z);
                    fixed += 1;
                    true
                }
                None => {
                    fixed += 1;
                    false
                }
            }
        };
        for b in self.sections.iter_mut().flat_map(|s| s.blocks.iter_mut()) {
            let t = b.text.as_str();
            b.runs.retain_mut(|r| fix(t, &mut r.start, &mut r.end));
            b.links.retain_mut(|l| fix(t, &mut l.start, &mut l.end));
        }
        for n in &mut self.notes {
            let t = n.text.as_str();
            n.runs.retain_mut(|r| fix(t, &mut r.start, &mut r.end));
        }
        fixed
    }

    pub fn save(&self) -> Option<Vec<u8>> {
        // the book, then its list items by their place (few blocks are one)
        let items: Vec<(usize, usize, &Item)> = (self.sections.iter().enumerate())
            .flat_map(|(s, x)| x.blocks.iter().enumerate().filter_map(move |(b, x)| Some((s, b, x.item.as_ref()?))))
            .collect();
        let mut out = SAVE_MAGIC.to_vec();
        out.extend(postcard::to_allocvec(&(self, items)).ok()?);
        Some(out)
    }

    /// Reads a saved book of this form or of an earlier release's (`earlier`); any other
    /// is refused, and the book is imported again from its file.
    pub fn restore(bytes: &[u8]) -> Result<Book, String> {
        let read = |bytes: &[u8]| {
            let (mut book, items): (Book, Vec<(usize, usize, Item)>) =
                postcard::from_bytes(bytes).map_err(|e| e.to_string())?;
            for (s, b, item) in items {
                book.sections.get_mut(s).and_then(|s| s.blocks.get_mut(b)).ok_or("a list item is nowhere")?.item =
                    Some(item);
            }
            Ok(book)
        };
        if let Some(rest) = bytes.strip_prefix(SAVE_MAGIC) {
            return read(rest);
        }
        if let Some(rest) = bytes.strip_prefix(SAVE_MAGIC_V5) {
            // form 5 ends before `rtl`, `sources` and the list items: false, none and none
            return read(&[rest, &[0, 0, 0]].concat());
        }
        if let Some(rest) = bytes.strip_prefix(SAVE_MAGIC_V3) {
            let v3: earlier::V3 = postcard::from_bytes(rest).map_err(|e| e.to_string())?;
            return Ok(v3.into());
        }
        Err("saved in a form no release wrote; import the book's file again".into())
    }
}

mod earlier;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Meta {
    pub title: String,
    pub subtitle: String,
    pub author: String,
    pub year: String,
    /// BCP 47, e.g. "en".
    pub lang: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub enum SectionKind {
    /// Dedication, epigraph, preface: before the first chapter, no chapter head.
    Front,
    Chapter,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Section {
    pub kind: SectionKind,
    /// The part this section opens, e.g. "Book I · Miss Brooke"; empty for most.
    pub part: String,
    /// "Chapter IV", "Part II" or empty.
    pub label: String,
    /// Short number for lists: "IV", "2".
    pub num: String,
    pub title: String,
    pub blocks: Vec<Block>,
    /// The chapter's head as an EPUB sets it. None for the other formats, whose styles are not a
    /// book's design: the reader sets a head of its own from `label` and `title`. The table of
    /// contents and the running heads use those two in any case.
    pub head: Option<Head>,
}

/// A chapter's head as its book set it: the lines as written (their case, breaks, small
/// capitals and italics in the runs) and their sizes, and the space above and below it, all
/// in the text's em (the book's styles, the browser's defaults where it gives none). Above
/// is paddings only: a head begins a page, where a margin is dropped (as a browser
/// paginates, and Apple Books' Original shows).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Head {
    pub lines: Vec<HeadLine>,
    pub above: f32,
    pub below: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct HeadLine {
    pub block: Block,
    pub size: f32,
    /// Where it is set across the measure: 0 at the start (a browser's own, where the book
    /// says nothing), 1 centred, 2 at the end.
    pub align: u8,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[repr(u8)]
pub enum Kind {
    /// Running paragraph; indented unless it follows a heading, break or the start.
    P = 0,
    /// Subheading inside a chapter.
    H = 1,
    /// Block quotation.
    Q = 2,
    /// List item.
    Li = 3,
    /// Verse: lines separated by '\n', each broken on its own with a hanging indent.
    Verse = 4,
    /// Attribution under verse or a quote, set right.
    Attrib = 5,
    /// Signature, set right in small capitals.
    Sign = 6,
    /// A centred line or paragraph (a dedication): its styles are its own.
    Center = 7,
    /// Section break (⁂). Has no text.
    Break = 8,
    /// An image (`Block::image`); its text is the image's description, not printed.
    Image = 9,
    /// A table (`Block::table`): its text is its cells, a tab between cells and a line
    /// break between rows.
    Table = 10,
    /// Preformatted text: its lines and spaces as written, set in a monospaced face.
    Pre = 11,
    /// The caption of a picture, a table or a listing, above or below it. Centred, in its own
    /// styles.
    Caption = 12,
}

/// A table's shape; its cells are its block's text (see `Kind::Table`).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct TableShape {
    /// Columns: the most cells in a row, by their spans.
    pub cols: u32,
    /// Header rows (`th`), set in bold.
    pub header_rows: u32,
    /// Each cell's column span, in reading order.
    pub spans: Vec<u8>,
}

pub mod style {
    pub const ITALIC: u8 = 1;
    pub const BOLD: u8 = 2;
    /// All small capitals (c2sc + smcp).
    pub const SMALLCAPS: u8 = 4;
    pub const SUP: u8 = 8;
    pub const SUB: u8 = 16;
    /// Struck through.
    pub const STRUCK: u8 = 32;
    /// Code in a sentence: in the monospaced face, upright, whatever else it is.
    pub const CODE: u8 = 64;
}

/// A styled byte range of a block's text. Runs never overlap and are sorted.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub struct Run {
    pub start: u32,
    pub end: u32,
    pub style: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Block {
    /// Stable identity from the block's place in the source (document and ordinal).
    pub key: u64,
    pub kind: Kind,
    pub text: String,
    pub runs: Vec<Run>,
    pub links: Vec<Link>,
    /// For `Kind::Image`: the index in `Book::images`.
    pub image: Option<u32>,
    /// For `Kind::Table`: its shape.
    pub table: Option<TableShape>,
    /// How an EPUB sets the paragraph. None for the other formats, which are set by the reader's
    /// own rules.
    pub set: Option<Setting>,
    /// For `Kind::Break`: the line that the book draws, if it draws one. Else the break is a ⁂.
    pub rule: Option<Rule>,
    /// For `Kind::Li`: its depth and marker. None stands for a bullet at the outermost depth.
    /// `Book::save` writes these apart from the blocks.
    #[serde(skip)]
    pub item: Option<Item>,
}

/// A list item's depth (0 is outermost) and its marker ("3.", "b)", "•"). The marker is empty for
/// later paragraphs of an item and for lists without markers.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Item {
    pub depth: u8,
    pub marker: String,
}

/// A line drawn across the text: its width as a share of the measure, and its alignment: 0 at the
/// start, 1 centred, 2 at the end.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct Rule {
    pub width: f32,
    pub align: u8,
}

/// A paragraph's first-line indent and the space above it after margins collapse, in em, and
/// whether the book sets it ragged in an otherwise justified text. A negative indent is a hanging
/// one: the first line begins at the edge of the text and the others are indented.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct Setting {
    pub indent: f32,
    pub above: f32,
    pub ragged: bool,
}

impl Block {
    pub fn new(key: u64, kind: Kind, text: String, runs: Vec<Run>) -> Self {
        Block { key, kind, text, runs, links: Vec::new(), image: None, table: None, set: None, rule: None, item: None }
    }

    /// How deep in lists it is, and its marker (`item`).
    pub fn listed(&self) -> (u8, &str) {
        self.item.as_ref().map_or((0, "•"), |i| (i.depth, &i.marker))
    }

    /// Its text in stretches of one style (`spans`).
    pub fn spans(&self) -> impl Iterator<Item = (usize, usize, u8)> + '_ {
        spans(&self.text, &self.runs)
    }
}

/// Style at every byte boundary is resolved by walking runs; this yields
/// maximal (start, end, style) spans covering the whole text.
pub fn spans(text: &str, runs: &[Run]) -> impl Iterator<Item = (usize, usize, u8)> + use<> {
    let len = text.len();
    let mut out = Vec::with_capacity(runs.len() * 2 + 1);
    let mut at = 0usize;
    for r in runs {
        let (s, e) = (r.start as usize, r.end as usize);
        if s > at {
            out.push((at, s, 0));
        }
        if e > s {
            out.push((s, e, r.style));
        }
        at = e;
    }
    if at < len {
        out.push((at, len, 0));
    }
    out.into_iter()
}

impl Book {
    pub fn words(&self) -> usize {
        self.sections.iter().flat_map(|s| &s.blocks).filter(|b| b.kind != Kind::Image).map(|b| words(&b.text)).sum()
    }
}

/// Words in a text: what lies between spaces, and in writing without spaces, about what
/// a word is worth there (Chinese and Japanese: two characters; Thai, Lao, Khmer and
/// Burmese: five). Counting by spaces alone made a Chinese paragraph one word.
pub fn words(s: &str) -> usize {
    let (mut n, mut word, mut han, mut sea) = (0usize, false, 0usize, 0usize);
    for c in s.chars() {
        // (nearly every character: before the first writing without spaces)
        if c < '\u{0E00}' {
            let space = c.is_whitespace();
            n += usize::from(!space && !word);
            word = !space;
            continue;
        }
        match unspaced(c) {
            1 => han += 1,
            2 => sea += 1,
            // (East Asian punctuation parts words as a space does)
            _ if c.is_whitespace() || (c as u32 >= 0x2E80 && !c.is_alphanumeric()) => word = false,
            _ if !word => {
                n += 1;
                word = true;
            }
            _ => {}
        }
        if unspaced(c) != 0 {
            word = false;
        }
    }
    n + han.div_ceil(2) + sea.div_ceil(5)
}

/// Whether `b` after `a` goes on with the same word, as far as letters tell: writing without
/// spaces does not say where its words begin.
pub fn within_word(a: char, b: char) -> bool {
    a.is_alphanumeric() && b.is_alphanumeric() && unspaced(a) == 0 && unspaced(b) == 0
}

/// How much text is there, in letters: a Chinese or Japanese character says about what two
/// letters do.
pub fn weight(s: &str) -> usize {
    s.chars().map(|c| if unspaced(c) == 1 { 2 } else { 1 }).sum()
}

/// 1: Han and kana; 2: the scripts of South-East Asia written without spaces; 0: others.
pub fn unspaced(c: char) -> u8 {
    match c as u32 {
        0x3040..=0x30FF
        | 0x31F0..=0x31FF
        | 0x3400..=0x4DBF
        | 0x4E00..=0x9FFF
        | 0xF900..=0xFAFF
        | 0xFF66..=0xFF9F
        | 0x20000..=0x3134F => 1,
        0x0E00..=0x0EFF | 0x1000..=0x109F | 0x1780..=0x17FF => 2,
        _ => 0,
    }
}

#[cfg(test)]
mod repair_tests {
    use super::*;

    #[test]
    fn runs_and_links_off_the_characters_are_put_back_on_them() {
        // "a\u{a0}b": the no-break space is bytes 1..3
        let mut b = Block::new(
            1,
            Kind::P,
            "a\u{a0}b".into(),
            vec![Run { start: 2, end: 4, style: 1 }, Run { start: 9, end: 12, style: 2 }],
        );
        b.links = vec![Link { start: 0, end: 2, to: Target::Note(0) }];
        let mut book = Book {
            id: "x".into(),
            meta: Meta::default(),
            sections: vec![Section {
                kind: SectionKind::Chapter,
                part: String::new(),
                label: String::new(),
                num: "1".into(),
                title: String::new(),
                blocks: vec![b],
                head: None,
            }],
            notes: vec![],
            images: vec![],
            leading: None,
            rtl: false,
            sources: vec![],
        };
        assert_eq!(book.repair(), 3);
        let b = &book.sections[0].blocks[0];
        assert_eq!(b.runs, vec![Run { start: 1, end: 4, style: 1 }]);
        assert_eq!((b.links[0].start, b.links[0].end), (0, 3));
        assert_eq!(book.repair(), 0);
    }
}

#[cfg(test)]
mod words_tests {
    use super::words;

    #[test]
    fn counts_words_with_and_without_spaces() {
        // spaced text as before: whatever lies between spaces, a lone dash too
        assert_eq!(words("The fox didn't run — twice."), 6);
        assert_eq!(words("  "), 0);
        // Chinese: 11 characters, about six words; the punctuation counts for nothing
        assert_eq!(words("子曰：「學而時習之，不亦說乎？」"), 6);
        // Japanese, mixed with digits
        assert_eq!(words("第1章 吾輩は猫である。"), 6);
        // Thai: 10 letters, two words' worth
        assert_eq!(words("สวัสดีครับ"), 2);
    }
}
