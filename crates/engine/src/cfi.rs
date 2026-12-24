//! Reads and writes EPUB CFIs (canonical fragment identifiers,
//! <https://idpf.org/epub/linking/cfi/>), which name a place in a book's text in the same way for
//! every EPUB reader.
//!
//! In `epubcfi(/6/4[chap01]!/4/10/3:10)`, each number is a step to a child. Elements are counted 2,
//! 4, 6…, and the texts between them 1, 3, 5…. `/6` is the spine of the package file, and `/4` is
//! its second item, which names a document. In the document, `/4` is the body, `/10` is its fifth
//! element, `/3` is the second text in that element, and `:10` is an offset of 10 UTF-16 units. A
//! range has the common part of its two ends first: `epubcfi(/6/4!/4/10,/1:3,/3:10)`.
//!
//! The importer stores where the text of each block is in its document (`Source`). A CFI into
//! content that the importer left out resolves to the next text that was kept. If a step has an id,
//! the id takes precedence over the number, because it stays the same when elements are added or
//! removed before it. Times, points in a picture and text assertions are parsed and ignored.

use serde::Serialize;
use std::collections::HashMap;
use std::iter::Peekable;
use std::str::Chars;
use typeset_model::utf16::{byte_at, u16_len};
use typeset_model::{Block, Book, Mark, Source};

/// A place in the book: a section, a block's key (in hex, as in the reader's anchors), and a UTF-16
/// offset in the block. The block may be a line of the chapter's head, which is not among the
/// blocks of its section.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Spot {
    pub sec: usize,
    pub key: String,
    pub off: u32,
}

/// A block's key, and a UTF-16 offset in its text.
pub type Place = (u64, u32);

/// Writes and reads the CFIs of one book. It has every block by its key, with its section, and also
/// the blocks of the chapters' heads.
pub struct Cfis<'a> {
    book: &'a Book,
    blocks: HashMap<u64, (usize, &'a Block)>,
}

impl<'a> Cfis<'a> {
    pub fn new(book: &'a Book) -> Self {
        let mut blocks = HashMap::new();
        for (i, s) in book.sections.iter().enumerate() {
            let heads = s.head.iter().flat_map(|h| h.lines.iter().map(|l| &l.block));
            blocks.extend(heads.chain(&s.blocks).map(|b| (b.key, (i, b))));
        }
        Cfis { book, blocks }
    }

    /// The CFI of the text between two places, or of one place if the two are the same. None for a
    /// book without CFIs (Word, Markdown) and for a block that is not in the book.
    pub fn write(&self, from: Place, to: Place) -> Option<String> {
        let start = self.steps(from, false)?;
        if from == to {
            return Some(format!("epubcfi({})", start.concat()));
        }
        let end = self.steps(to, true)?;
        // Each end keeps at least one step of its own, because other EPUB readers need one.
        let most = start.len().min(end.len()) - 1;
        let shared = (0..most).take_while(|&i| start[i] == end[i]).count();
        Some(format!("epubcfi({},{},{})", start[..shared].concat(), start[shared..].concat(), end[shared..].concat()))
    }

    /// The places that a CFI names: one, or the two ends of a range. None if it is not a CFI, or if
    /// the book has no CFIs.
    pub fn read(&self, cfi: &str) -> Option<Vec<Spot>> {
        parse(cfi)?.iter().map(|p| self.find(p)).collect()
    }

    /// The steps to a place, as text. If the place is an `end` between two texts, it is given as
    /// the end of the first and not as the start of the second.
    fn steps(&self, (key, off): Place, end: bool) -> Option<Vec<String>> {
        let (_, block) = self.blocks.get(&key)?;
        let at = byte_at(&block.text, off);
        let of = |s: &'a Source| s.blocks.iter().find(|(k, _)| *k == key).map(|(_, marks)| (s, marks));
        let (source, marks) = self.book.sources.iter().find_map(of)?;
        let past = |m: &Mark| if end { m.at as usize >= at } else { m.at as usize > at };
        let m = marks.iter().rev().find(|m| !past(m)).or(marks.first())?;

        let mut out = Vec::new();
        if m.step > 0 {
            let into = block.text.get(m.at as usize..at).map_or(0, u16_len);
            out.push(format!("/{}:{}", m.step, m.off + into));
        }
        let mut i = m.element as usize;
        while i > 0 {
            let e = &source.elements[i];
            out.push(format!("/{}{}", e.step, bracketed(&e.id)));
            i = e.parent as usize;
        }
        out.push(format!("/{}{}!", source.item, bracketed(&source.id)));
        out.push(format!("/{}", source.spine));
        out.reverse();
        Some(out)
    }

    /// The place that a path leads to: the text that it names, otherwise the next text that was
    /// kept, otherwise the end of the book.
    fn find(&self, path: &Path) -> Option<Spot> {
        let sources = &self.book.sources;
        let item = path.parts.first()?.last()?;
        let named = sources.iter().find(|s| !item.id.is_empty() && s.id == item.id);
        let named = named.or_else(|| sources.iter().find(|s| s.item == item.n));
        // The documents that come later in the spine.
        let first = named.map_or(item.n, |s| s.item);
        let mut later: Vec<&Source> = sources.iter().filter(|s| s.item > first).collect();
        later.sort_by_key(|s| s.item);

        let (key, at) = named
            .and_then(|s| self.near(s, &led(s, path)))
            .or_else(|| later.into_iter().find_map(|s| self.near(s, &Way::default())))
            .or_else(|| {
                let last = self.book.sections.last()?.blocks.last()?;
                (!sources.is_empty()).then_some((last.key, last.text.len()))
            })?;
        let (sec, block) = self.blocks[&key];
        Some(Spot { sec, key: format!("{key:016x}"), off: u16_len(&block.text[..at]) })
    }

    /// The place `to` in a document, or the first kept text after it, as a block's key and a byte
    /// in its text.
    fn near(&self, source: &Source, to: &Way) -> Option<(u64, usize)> {
        let mut before: Option<(u32, u64, usize)> = None;
        let mut after: Option<(Way, u64, usize)> = None;
        for (key, marks) in &source.blocks {
            let Some((_, block)) = self.blocks.get(key) else { continue };
            for (i, m) in marks.iter().enumerate() {
                let mut steps = way(source, m.element);
                steps.extend((m.step > 0).then_some(m.step));
                let (at, here) = (m.at as usize, (steps, m.off));
                if m.step > 0 && here.0 == to.0 && here.1 <= to.1 {
                    // At most to the end of the kept text, which can be shorter than the
                    // document's: runs of spaces are collapsed, and some characters are left out.
                    let end = marks.get(i + 1).map_or(block.text.len(), |n| n.at as usize);
                    if before.is_none_or(|(off, ..)| m.off >= off) {
                        before = Some((m.off, *key, at + byte_at(&block.text[at..end], to.1 - m.off)));
                    }
                } else if here >= *to && after.as_ref().is_none_or(|(a, ..)| here < *a) {
                    after = Some((here, *key, at));
                }
            }
        }
        before.map(|(_, key, at)| (key, at)).or(after.map(|(_, key, at)| (key, at)))
    }
}

fn bracketed(id: &str) -> String {
    if id.is_empty() {
        return String::new();
    }
    let escaped = id.chars().flat_map(|c| "^[](),;=".contains(c).then_some('^').into_iter().chain([c]));
    format!("[{}]", escaped.collect::<String>())
}

/// A place in a document: the steps to it, and the offset in the last one.
type Way = (Vec<u32>, u32);

fn way(source: &Source, element: u32) -> Vec<u32> {
    let mut out = Vec::new();
    let mut i = element as usize;
    while i > 0 {
        out.push(source.elements[i].step);
        i = source.elements[i].parent as usize;
    }
    out.reverse();
    out
}

/// The place in a document that a path leads to.
fn led(source: &Source, path: &Path) -> Way {
    let mut to = Vec::new();
    for s in path.parts.get(1).into_iter().flatten() {
        to.push(s.n);
        if !s.id.is_empty()
            && let Some(i) = source.elements.iter().position(|e| e.id == s.id)
        {
            to = way(source, i as u32);
        }
    }
    (to, path.off)
}

/// A step of a CFI, and the id given with it (empty if there is none).
#[derive(Clone, Debug, PartialEq)]
struct Step {
    n: u32,
    id: String,
}

/// A path of a CFI: its steps in the package file, and then those in each document.
#[derive(Clone, Debug, Default, PartialEq)]
struct Path {
    parts: Vec<Vec<Step>>,
    off: u32,
}

/// The paths of a CFI: one, or two for a range.
fn parse(cfi: &str) -> Option<Vec<Path>> {
    let inner = cfi.trim().strip_prefix("epubcfi(")?.strip_suffix(')')?;
    let mut rest = inner.chars().peekable();
    let mut shared = Path { parts: vec![Vec::new()], off: 0 };
    path(&mut rest, &mut shared)?;
    if rest.peek().is_none() {
        return Some(vec![shared]);
    }
    let mut ends = vec![shared.clone(), shared];
    for end in &mut ends {
        rest.next_if_eq(&',')?;
        path(&mut rest, end)?;
    }
    rest.peek().is_none().then_some(ends)
}

fn path(rest: &mut Peekable<Chars>, to: &mut Path) -> Option<()> {
    loop {
        match rest.peek() {
            Some('/') => {
                rest.next();
                let n = number(rest)?;
                let id = bracket(rest)?;
                to.parts.last_mut()?.push(Step { n, id });
            }
            Some('!') => {
                rest.next();
                to.parts.push(Vec::new());
            }
            Some(':') => {
                rest.next();
                to.off = number(rest)?;
                bracket(rest)?;
            }
            Some('~' | '@') => {
                rest.next();
                while rest.next_if(|c| c.is_ascii_digit() || matches!(c, '.' | ':')).is_some() {}
                bracket(rest)?;
            }
            None | Some(',') => return Some(()),
            Some(_) => return None,
        }
    }
}

fn number(rest: &mut Peekable<Chars>) -> Option<u32> {
    let mut digits = String::new();
    while let Some(d) = rest.next_if(char::is_ascii_digit) {
        digits.push(d);
    }
    digits.parse().ok()
}

/// The text in brackets, without its parameters (`;s=b`). Empty if there are no brackets.
fn bracket(rest: &mut Peekable<Chars>) -> Option<String> {
    let (mut said, mut params) = (String::new(), false);
    if rest.next_if_eq(&'[').is_none() {
        return Some(said);
    }
    loop {
        let c = match rest.next()? {
            ']' => return Some(said),
            '^' => rest.next()?,
            ';' => {
                params = true;
                continue;
            }
            c => c,
        };
        if !params {
            said.push(c);
        }
    }
}
