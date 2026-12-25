//! Makes a book of a manuscript. The importers for Word (`docx/`) and Markdown (`markdown.rs`) read
//! a file into a `Doc`, whose headings divide it into chapters here. Plain text (`text.rs`) finds
//! its own chapters, and shares the rules for scene breaks, titles and long texts.

use crate::builder::{TextBuilder, apply_lead_in};
use crate::{Error, block_key, finish_book, fnv64, heads};
use std::collections::HashMap;
use typeset_model::{Block, Book, Image, Item, Kind, Link, Meta, Note, Section, SectionKind, TableShape, Target};

pub(crate) enum Para {
    /// A heading of this level (1 the highest; a document title is 0).
    Heading(u8, TextBuilder),
    P(TextBuilder),
    Quote(TextBuilder),
    Item(TextBuilder, Item),
    /// Code or preformatted text: lines and spaces kept.
    Pre(String),
    /// A table: its cells by rows, as `Kind::Table` has them.
    Table(TextBuilder, TableShape),
    /// A figure's or a table's caption.
    Caption(TextBuilder),
    /// A picture, by its place in `Doc::images`.
    Image(u32),
    /// The name that links have for the next paragraph.
    Place(String),
    /// A scene break.
    Break,
}

impl Para {
    /// The paragraph as a line of text, for a table's cell or a note, which hold only text.
    pub fn into_line(self) -> Option<TextBuilder> {
        match self {
            Para::Heading(_, b) | Para::P(b) | Para::Quote(b) | Para::Caption(b) => Some(b),
            Para::Item(b, item) if item.marker.is_empty() || b.is_empty() => Some(b),
            Para::Item(b, item) => {
                let mut line = TextBuilder::new();
                line.push(&format!("{}\u{a0}", item.marker), 0);
                line.join(b);
                Some(line)
            }
            _ => None,
        }
    }
}

/// A manuscript: what the file says about itself, its paragraphs, its footnotes, its pictures.
pub(crate) struct Doc {
    pub meta: Meta,
    pub paras: Vec<Para>,
    pub notes: Vec<(String, TextBuilder)>,
    pub images: Vec<Image>,
}

/// Whether a paragraph is a scene break as writers type one: only asterisks, or up to 12 of the
/// signs in use for it. A longer row of the others can be a line to write on.
pub(crate) fn is_break(t: &str) -> bool {
    let signs = || t.chars().filter(|c| !c.is_whitespace());
    let known = |c| matches!(c, '*' | '#' | '~' | '⁂' | '•' | '·' | '◆' | '❦' | '§' | '+' | '-' | '_' | '=');
    signs().next().is_some() && (signs().all(|c| c == '*') || (signs().count() <= 12 && signs().all(known)))
}

/// Where a link to the place called `name` leads (`Para::Place`). It has a hash of the name until
/// every block has its key, which `lead` then puts there.
pub(crate) fn to_place(name: &str) -> Target {
    Target::Block(fnv64(name.as_bytes()))
}

fn block(b: TextBuilder, kind: Kind, key: u64) -> Block {
    let (text, runs, links) = b.finish_with_links();
    let links = links.into_iter().map(|(start, end, to)| Link { start, end, to }).collect();
    Block { links, ..Block::new(key, kind, text, runs) }
}

pub(crate) fn assemble(source: &[u8], name: &str, mut doc: Doc) -> Result<Book, Error> {
    take_title(&mut doc, name);
    headings_as_text(&mut doc.paras);
    // chapters are the highest headings left; deeper ones are headings within them
    let chap = doc.paras.iter().filter_map(|p| if let Para::Heading(l, _) = p { Some(*l) } else { None }).min();
    let (mut sections, places) = chapters(doc.paras, chap, fnv64(name.as_bytes()), &doc.images);
    lead(&mut sections, &places);
    let mut book = finished(source, doc.meta, sections, chap.is_none())?;
    book.notes = doc
        .notes
        .into_iter()
        .map(|(label, b)| {
            let (text, runs) = b.finish();
            Note { label, text, runs, at: None }
        })
        .collect();
    book.images = doc.images;
    Ok(book)
}

/// Takes the document's title out of its text: a heading of level 0, or the only heading of the
/// highest level if it is before any text. If the file's properties have no title, that is the
/// book's, or else the file's name is. The language is English if the file names none.
fn take_title(doc: &mut Doc, name: &str) {
    let levels: Vec<u8> =
        doc.paras.iter().filter_map(|p| if let Para::Heading(l, _) = p { Some(*l) } else { None }).collect();
    let top = levels.iter().copied().filter(|&l| l > 0).min();
    let first_text = doc.paras.iter().position(|p| !matches!(p, Para::Heading(..) | Para::Place(_)));
    let mut title_at = doc.paras.iter().position(|p| matches!(p, Para::Heading(0, _)));
    if title_at.is_none()
        && let Some(t) = top
    {
        let n = levels.iter().filter(|&&l| l == t).count();
        let at = doc.paras.iter().position(|p| matches!(p, Para::Heading(l, _) if *l == t));
        if n == 1 && levels.iter().any(|&l| l > t) && at.is_some_and(|a| first_text.is_none_or(|f| a < f)) {
            title_at = at;
        }
    }
    if let Some(i) = title_at
        && let Para::Heading(_, b) = doc.paras.remove(i)
    {
        let (t, _) = b.finish();
        if doc.meta.title.trim().is_empty() {
            doc.meta.title = t;
        }
    }
    if doc.meta.title.trim().is_empty() {
        doc.meta.title = title_of(name);
    }
    if doc.meta.lang.is_empty() {
        doc.meta.lang = "en".into();
    }
}

/// Makes paragraphs of the headings of a document that has nothing else, as when every line is
/// styled "Heading 1". As chapters they would all be empty.
fn headings_as_text(paras: &mut [Para]) {
    if !paras.iter().any(|p| match p {
        Para::P(b) | Para::Quote(b) | Para::Item(b, _) | Para::Caption(b) => !b.is_empty(),
        Para::Pre(t) => !t.trim().is_empty(),
        Para::Table(..) | Para::Image(_) => true,
        _ => false,
    }) {
        for p in paras {
            if let Para::Heading(_, b) = p {
                *p = Para::P(std::mem::take(b));
            }
        }
    }
}

/// The paragraphs as chapters, and the key of the block at each `Para::Place`, by the hash of its
/// name. Each heading of level `chap` starts a chapter, and the text before the first is a section
/// of its own. Empty paragraphs are left out. Block keys are made from `file` and each block's
/// place.
fn chapters(paras: Vec<Para>, chap: Option<u8>, file: u64, images: &[Image]) -> (Vec<Section>, HashMap<u64, u64>) {
    let mut ord = 0u64;
    let mut key = || {
        ord += 1;
        block_key(file, ord)
    };
    // headings that are all in capitals are set in title case; one in capitals among others that
    // are not, such as "FAQ", is kept as written
    let titles = paras.iter().filter_map(|p| match p {
        Para::Heading(l, b) if Some(*l) == chap => Some(b.text()),
        _ => None,
    });
    let capitals = titles.clone().count() > 1 && !titles.into_iter().any(|t| t.contains(char::is_lowercase));
    let mut sections: Vec<Section> = Vec::new();
    let (mut places, mut named) = (HashMap::new(), Vec::new());
    for p in paras {
        if let Para::Place(name) = &p {
            named.push(fnv64(name.as_bytes()));
            continue;
        }
        if let Para::Heading(l, b) = &p
            && Some(*l) == chap
        {
            let (t, _) = b.clone().finish();
            let h = heads::parse(&t);
            let n = sections.iter().filter(|s| s.kind == SectionKind::Chapter).count() + 1;
            let (label, title) = match (h.label.is_empty(), capitals) {
                (false, _) => (h.label, h.title),
                (true, true) => (String::new(), heads::tidy(&t)),
                (true, false) => (String::new(), t),
            };
            let num = if h.num.is_empty() { n.to_string() } else { h.num };
            sections.push(section(SectionKind::Chapter, label, num, title));
            continue;
        }
        if sections.is_empty() {
            // text before the first chapter: an opening section of its own
            let kind = if chap.is_some() { SectionKind::Front } else { SectionKind::Chapter };
            sections.push(section(kind, String::new(), "1".into(), String::new()));
        }
        let blk = match p {
            Para::Heading(_, b) => block(b, Kind::H, key()),
            Para::P(b) if is_break(b.text()) => Block::new(0, Kind::Break, String::new(), vec![]),
            Para::P(b) => block(b, Kind::P, key()),
            Para::Quote(b) => block(b, Kind::Q, key()),
            Para::Item(b, item) => Block { item: Some(item), ..block(b, Kind::Li, key()) },
            Para::Pre(t) => Block::new(key(), Kind::Pre, t, vec![]),
            Para::Table(b, shape) => {
                let mut t = block(b, Kind::Table, key());
                t.table = Some(shape);
                t
            }
            Para::Caption(b) => block(b, Kind::Caption, key()),
            Para::Image(i) => {
                let alt = images[i as usize].alt.clone();
                Block { image: Some(i), ..Block::new(key(), Kind::Image, alt, vec![]) }
            }
            Para::Break => Block::new(0, Kind::Break, String::new(), vec![]),
            Para::Place(_) => continue,
        };
        if !matches!(blk.kind, Kind::Break | Kind::Image) && blk.text.is_empty() {
            continue;
        }
        if blk.kind != Kind::Break {
            places.extend(named.drain(..).map(|name| (name, blk.key)));
        }
        sections.last_mut().unwrap().blocks.push(blk);
    }
    (sections, places)
}

/// Points each link in the text at its block. A link whose target does not exist is removed and its
/// text stays.
fn lead(sections: &mut [Section], places: &HashMap<u64, u64>) {
    for b in sections.iter_mut().flat_map(|s| &mut s.blocks) {
        b.links.retain_mut(|l| match &mut l.to {
            Target::Block(name) => places.get(name).map(|key| *name = *key).is_some(),
            _ => true,
        });
    }
}

/// A section without text: a chapter, or what comes before the first.
pub(crate) fn section(kind: SectionKind, label: String, num: String, title: String) -> Section {
    Section { kind, part: String::new(), label, num, title, blocks: Vec::new(), head: None }
}

/// The title of a book that has none in its text: its file's name without the extension. An
/// underscore stands for a space, and so does a hyphen if the name has neither of the two.
pub(crate) fn title_of(file_name: &str) -> String {
    let name = file_name.rsplit(['/', '\\']).next().unwrap_or(file_name);
    let name = name.rsplit_once('.').filter(|(_, extension)| !extension.contains(' ')).map_or(name, |(n, _)| n);
    if name.contains([' ', '_']) { name.replace('_', " ") } else { name.replace('-', " ") }
}

/// A manuscript or a plain text as a book, from its sections in order. `whole` says that no
/// headings divide it, in which case a long one is cut into parts.
pub(crate) fn finished(source: &[u8], meta: Meta, mut sections: Vec<Section>, whole: bool) -> Result<Book, Error> {
    for s in &mut sections {
        trim_breaks(&mut s.blocks);
    }
    let mut sections = parted(sections);
    if whole && let Some(only) = sections.pop() {
        sections = in_parts(only);
    }
    if sections.is_empty() {
        return Err(Error::Empty);
    }
    for s in sections.iter_mut().filter(|s| s.kind == SectionKind::Chapter) {
        if let Some(b) = s.blocks.iter_mut().find(|b| b.kind == Kind::P) {
            apply_lead_in(b);
        }
    }
    Ok(finish_book(source, meta, sections))
}

/// Removes the scene breaks at the start and the end of a chapter, where they part nothing.
pub(crate) fn trim_breaks(blocks: &mut Vec<Block>) {
    blocks.drain(..blocks.iter().take_while(|b| b.kind == Kind::Break).count());
    blocks.truncate(blocks.iter().rposition(|b| b.kind != Kind::Break).map_or(0, |last| last + 1));
}

/// Joins headings that have no text under them to the next chapter, as its part ("Part One", then
/// "Chapter 1"). Trailing ones become the last lines of the text.
fn parted(sections: Vec<Section>) -> Vec<Section> {
    let mut out: Vec<Section> = Vec::new();
    let mut part: Vec<String> = Vec::new();
    let mut key = 0;
    for mut s in sections {
        if !s.blocks.is_empty() {
            s.part = joined(&std::mem::take(&mut part));
            key = s.blocks.last().map_or(key, |b| b.key);
            out.push(s);
        } else {
            part.extend(Some(joined(&[s.label, s.title])).filter(|heading| !heading.is_empty()));
        }
    }
    if let Some(last) = out.last_mut() {
        for t in part {
            key = fnv64(&key.to_le_bytes());
            last.blocks.push(Block::new(key, Kind::H, t, vec![]));
        }
    }
    out
}

/// Several names in one line, without the empty ones.
fn joined(names: &[String]) -> String {
    let names: Vec<&str> = names.iter().map(String::as_str).filter(|n| !n.is_empty()).collect();
    names.join(" · ")
}

/// Cuts a text of more than 5,000 words into parts of about 2,600, called "Part 1", "Part 2"… Its
/// heading, if it has one, is put over the first. No part starts with a scene break.
fn in_parts(whole: Section) -> Vec<Section> {
    let words = |b: &Block| typeset_model::words(&b.text);
    if whole.blocks.iter().map(words).sum::<usize>() <= 5000 {
        return vec![whole];
    }
    let mut out: Vec<Section> = Vec::new();
    let mut n = 0;
    for b in whole.blocks {
        if out.is_empty() || (n > 2600 && b.kind != Kind::Break) {
            let part = (out.len() + 1).to_string();
            out.push(section(SectionKind::Chapter, format!("Part {part}"), part, String::new()));
            n = 0;
        }
        n += words(&b);
        out.last_mut().unwrap().blocks.push(b);
    }
    out[0].part = joined(&[whole.part, whole.label, whole.title]);
    out
}
