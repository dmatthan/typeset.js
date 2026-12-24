//! Word documents (`.docx`, as Word, Google Docs, Pages and LibreOffice write them).
//!
//! Headings are known by their styles' built-in names ("heading 1", "Title") or outline
//! levels, which Word keeps in English whatever language it runs in; quotations, captions and
//! list paragraphs likewise. A run's italic, bold, small capitals and superscript come from its
//! paragraph's style, its own style and its direct formatting, in that order. Tables,
//! pictures and links keep their places. Footnotes and endnotes become the book's notes.
//! Tracked deletions are left out and insertions kept; comments, field codes and hidden text
//! are skipped.

mod numbering;
mod styles;
mod table;
mod walk;

use crate::builder::TextBuilder;
use crate::doc::{Doc, Para, assemble};
use crate::{Error, pictures, resolve};
use quick_xml::events::Event;
use quick_xml::reader::Reader;
use std::collections::HashMap;
use std::io::Read;
use styles::{attr, entity, local};
use typeset_model::{Image, Meta, Run};
use walk::{Picture, Walk};

type Zip<'a> = zip::ZipArchive<std::io::Cursor<&'a [u8]>>;

/// A file of the archive, of at most `limit` bytes; or why it cannot be read.
fn bytes(z: &mut Zip, path: &str, limit: u64) -> Result<Vec<u8>, &'static str> {
    let mut out = Vec::new();
    let file = z.by_name(path).map_err(|_| crate::DAMAGED)?;
    file.take(limit + 1).read_to_end(&mut out).map_err(|_| crate::DAMAGED)?;
    if out.len() as u64 <= limit { Ok(out) } else { Err(crate::TOO_LARGE) }
}

fn read(z: &mut Zip, path: &str) -> Result<String, &'static str> {
    String::from_utf8(bytes(z, path, crate::TEXT_LIMIT)?).map_err(|_| crate::DAMAGED)
}

/// What the ids in a part's text stand for: an address outside the file, or a file in it.
fn relations(z: &mut Zip, part: &str) -> HashMap<String, String> {
    let mut out = HashMap::new();
    let Ok(xml) = read(z, &format!("word/_rels/{part}.rels")) else { return out };
    let mut r = Reader::from_str(&xml);
    loop {
        match r.read_event() {
            Ok(Event::Start(e) | Event::Empty(e)) if local(e.name().as_ref()) == "Relationship" => {
                if let (Some(id), Some(to)) = (attr(&e, "Id"), attr(&e, "Target")) {
                    let outside = attr(&e, "TargetMode").is_some_and(|m| m == "External");
                    let base = if to.starts_with('/') { "" } else { "word/document.xml" };
                    out.insert(id, if outside { to } else { resolve(base, &to) });
                }
            }
            Ok(Event::Eof) | Err(_) => return out,
            _ => {}
        }
    }
}

pub fn parse(source: &[u8], name: &str) -> Result<crate::Book, Error> {
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(source))
        .map_err(|_| Error::Unreadable("it is not a Word document"))?;
    if z.index_for_name("word/document.xml").is_none() {
        return Err(Error::Unreadable("it is not a Word document"));
    }
    let body = read(&mut z, "word/document.xml").map_err(Error::Unreadable)?;
    let (styles, lang) = read(&mut z, "word/styles.xml").map(|x| styles::styles(&x)).unwrap_or_default();
    let lists = read(&mut z, "word/numbering.xml").map(|x| numbering::Numbering::read(&x)).unwrap_or_default();
    let mut walk = Walk { styles: &styles, lists, refs: Vec::new(), pictures: Vec::new() };
    let mut paras = walk.part(&body, &relations(&mut z, "document.xml")).paras;
    let images = load(&mut z, std::mem::take(&mut walk.pictures), &mut paras);
    let notes = notes(&mut z, &mut walk);
    let mut meta = Meta { lang: lang.split('-').next().unwrap_or("").to_string(), ..Meta::default() };
    if let Ok(core) = read(&mut z, "docProps/core.xml") {
        properties(&core, &mut meta);
    }
    assemble(source, name, Doc { meta, paras, notes, images })
}

/// The notes the text refers to, in the order it does: each its paragraphs' text, a line apart.
fn notes(z: &mut Zip, walk: &mut Walk) -> Vec<(String, TextBuilder)> {
    // (a note may refer to another: the text's own are what the book has)
    let refs = walk.refs.clone();
    let mut notes: Vec<(String, TextBuilder)> = (1..=refs.len()).map(|i| (i.to_string(), TextBuilder::new())).collect();
    for (endnote, part) in [(false, "footnotes.xml"), (true, "endnotes.xml")] {
        let Ok(xml) = read(z, &format!("word/{part}")) else { continue };
        for (id, paras) in walk.part(&xml, &relations(z, part)).notes {
            let Some(i) = refs.iter().position(|(e, r)| *e == endnote && *r == id) else { continue };
            let note = &mut notes[i].1;
            for line in paras.into_iter().filter_map(Para::into_line) {
                if !note.is_empty() {
                    note.newline();
                }
                let (text, runs, _) = line.finish_with_links();
                // the note's own marker (the footnoteRef's superscript number) is not part of it
                let lead = (text.len() - text.trim_start().len()) as u32;
                let less = |r: &Run| Run {
                    start: r.start.saturating_sub(lead),
                    end: r.end.saturating_sub(lead),
                    style: r.style,
                };
                note.append(text.trim_start(), &runs.iter().map(less).collect::<Vec<_>>(), vec![]);
            }
        }
    }
    notes
}

/// The pictures the text shows; one no browser shows, or a mere icon, leaves it.
fn load(z: &mut Zip, met: Vec<Picture>, paras: &mut Vec<Para>) -> Vec<Image> {
    let mut images = Vec::new();
    let at: Vec<Option<u32>> = met
        .into_iter()
        .map(|p| {
            let bytes = bytes(z, &p.path, pictures::LIMIT as u64).ok()?;
            let (mime, w, h) = pictures::measured(&bytes)?;
            // (as wide as the text draws it, in its own proportions)
            let width = p.width.filter(|w| *w > 0.0).unwrap_or(w);
            images.push(pictures::shown(mime, width, h * width / w, p.alt, bytes)?);
            Some(images.len() as u32 - 1)
        })
        .collect();
    paras.retain_mut(|p| match p {
        Para::Image(i) => match at[*i as usize] {
            Some(to) => {
                *i = to;
                true
            }
            None => false,
        },
        _ => true,
    });
    images
}

/// The title and the author, from what the file says of itself.
fn properties(core: &str, meta: &mut Meta) {
    let mut r = Reader::from_str(core);
    let mut said = String::new();
    loop {
        match r.read_event() {
            Ok(Event::Start(_)) => said.clear(),
            Ok(Event::Text(t)) => said.push_str(&t.xml10_content()),
            Ok(Event::GeneralRef(g)) => said.extend(entity(&g)),
            Ok(Event::End(e)) => {
                let v = std::mem::take(&mut said).trim().to_string();
                match local(e.name().as_ref()) {
                    "title" if !v.is_empty() => meta.title = v,
                    "creator" if !v.is_empty() => meta.author = v,
                    _ => {}
                }
            }
            Ok(Event::Eof) | Err(_) => return,
            _ => {}
        }
    }
}
