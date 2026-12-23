//! EPUB CFIs (canonical fragment identifiers, <https://idpf.org/epub/linking/cfi/>): a place
//! in a book's text as any EPUB reader names it, `epubcfi(/6/4[chap01]!/4/10/3:10)`: the
//! package file's 6th child (its spine) and that one's 4th, which names a document; in it,
//! the body's 10th child, its third text, after 10 UTF-16 units. A stretch of text has what
//! its two ends share first: `epubcfi(/6/4!/4/10,/1:3,/3:10)`.
//!
//! The importer keeps where each block's text stands in its document (`Source`). A place in
//! what it left out is the next text there is; an id given with a step wins over the
//! step, as elements put in or taken out before it do not move it. What places nothing in
//! text (times, points of a picture, the text said to be there) is read and passed over.

use serde::Serialize;
use std::collections::HashMap;
use std::iter::Peekable;
use std::str::Chars;
use typeset_model::utf16::{byte_at, u16_len};
use typeset_model::{Block, Book, Mark, Source};

/// A place in the book: a block's key (hex, as the reader's anchors name blocks), and how
/// far into it (UTF-16). A chapter's head has a block that is not one of its section's.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Spot {
    pub sec: usize,
    pub key: String,
    pub off: u32,
}

/// A block's key, and an offset (UTF-16) in its text.
pub type Place = (u64, u32);

/// A book made ready for its CFIs: every block by its key, with its section, the chapters'
/// heads' too.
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

    /// The CFI of the text between two places in the book, or of the first alone where they
    /// are one. None for a book with no CFIs (Word, Markdown), and for a block not in it.
    pub fn write(&self, from: Place, to: Place) -> Option<String> {
        let start = self.steps(from, false)?;
        if from == to {
            return Some(format!("epubcfi({})", start.concat()));
        }
        let end = self.steps(to, true)?;
        // (each end keeps a step of its own: readers look for one)
        let most = start.len().min(end.len()) - 1;
        let shared = (0..most).take_while(|&i| start[i] == end[i]).count();
        Some(format!("epubcfi({},{},{})", start[..shared].concat(), start[shared..].concat(), end[shared..].concat()))
    }

    /// The places a CFI names: one, or a stretch's two ends. None if it is not a CFI, or the
    /// book has none.
    pub fn read(&self, cfi: &str) -> Option<Vec<Spot>> {
        parse(cfi)?.iter().map(|p| self.find(p)).collect()
    }

    /// The steps to a place, as written; an `end` is where the text before it ends, not
    /// where what follows begins.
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

    /// Where a CFI's path leads: into the text it names, or, where that was left out, to the
    /// next there is; past all of it, to the end.
    fn find(&self, path: &Path) -> Option<Spot> {
        let sources = &self.book.sources;
        let item = path.parts.first()?.last()?;
        let named = sources.iter().find(|s| !item.id.is_empty() && s.id == item.id);
        let named = named.or_else(|| sources.iter().find(|s| s.item == item.n));
        // (the documents after it: those the spine names later)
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

    /// The place in a document's kept text at `to`, or the first after it: a block's key and
    /// a byte of its text.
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
                    // (as far as what is kept goes: spaces run together, a character left out)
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

/// Where in a document something is: the steps to it, and how far into it.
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

/// The way a path takes in its document.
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

/// A step of a CFI, and the id it says is there (empty if none).
#[derive(Clone, Debug, PartialEq)]
struct Step {
    n: u32,
    id: String,
}

/// A path of a CFI: its steps in the package file, then in each document it goes on into.
#[derive(Clone, Debug, Default, PartialEq)]
struct Path {
    parts: Vec<Vec<Step>>,
    off: u32,
}

/// A CFI's paths: one, or a stretch's two.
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

/// What is said in brackets, if anything is, up to its parameters (`;s=b`).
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
