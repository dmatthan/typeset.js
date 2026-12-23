//! Word documents (`.docx`, as Word, Google Docs, Pages and LibreOffice write them).
//!
//! Headings are known by their styles' built-in names ("heading 1", "Title") or outline
//! levels, which Word keeps in English whatever language it runs in; quotations and list
//! paragraphs likewise. A run's italic, bold, small capitals and superscript come from its
//! paragraph's style, its own style and its direct formatting, in that order. Footnotes
//! and endnotes become the book's notes. Tracked deletions are left out and insertions
//! kept; comments, field codes and hidden text are skipped. A text box's paragraphs follow
//! the one it is in.

use crate::Error;
use crate::builder::TextBuilder;
use crate::doc::{Doc, Para, assemble};
use crate::lists::BULLET;
use crate::numbering::Numbering;
use quick_xml::XmlVersion;
use quick_xml::events::{BytesRef, BytesStart, Event};
use quick_xml::reader::Reader;
use std::collections::HashMap;
use std::io::Read;
use typeset_model::{Item, Meta, style};

#[derive(Default, Clone)]
struct Style {
    name: String,
    based_on: Option<String>,
    outline: Option<u8>,
    /// The list its paragraphs are items of (its number in word/numbering.xml, "0" for none),
    /// and at which level.
    list: Option<String>,
    level: Option<usize>,
    /// Run properties: italic, bold, small capitals, vertical alignment (1 sup, 2 sub).
    i: Option<bool>,
    b: Option<bool>,
    sc: Option<bool>,
    va: Option<u8>,
    hidden: Option<bool>,
}

#[derive(Default, Clone, Copy)]
struct RunProps {
    i: Option<bool>,
    b: Option<bool>,
    sc: Option<bool>,
    va: Option<u8>,
    hidden: Option<bool>,
}

impl RunProps {
    fn over(self, top: RunProps) -> RunProps {
        RunProps {
            i: top.i.or(self.i),
            b: top.b.or(self.b),
            sc: top.sc.or(self.sc),
            va: top.va.or(self.va),
            hidden: top.hidden.or(self.hidden),
        }
    }
    fn style(self) -> u8 {
        let mut s = 0;
        if self.i == Some(true) {
            s |= style::ITALIC;
        }
        if self.b == Some(true) {
            s |= style::BOLD;
        }
        if self.sc == Some(true) {
            s |= style::SMALLCAPS;
        }
        match self.va {
            Some(1) => s |= style::SUP,
            Some(2) => s |= style::SUB,
            _ => {}
        }
        s
    }
}

/// A name without its namespace prefix (`w:p` is `p`).
pub(crate) fn local(name: &str) -> &str {
    name.rsplit(':').next().unwrap_or(name)
}

pub(crate) fn attr(e: &BytesStart, key: &str) -> Option<String> {
    e.attributes()
        .flatten()
        .find(|a| local(a.key.as_ref()) == key)
        .and_then(|a| a.normalized_value(XmlVersion::Explicit1_0).ok())
        .map(|v| v.into_owned())
}

/// A toggle property (`<w:i/>`, `<w:i w:val="0"/>`).
fn toggle(e: &BytesStart) -> bool {
    !matches!(attr(e, "val").as_deref(), Some("0") | Some("false") | Some("off") | Some("none"))
}

/// A `vertAlign`: 1 superscript, 2 subscript, 0 neither.
fn raised(e: &BytesStart) -> Option<u8> {
    attr(e, "val").map(|v| match v.as_str() {
        "superscript" => 1,
        "subscript" => 2,
        _ => 0,
    })
}

/// The character an entity in the text stands for: one by number, or one of XML's five.
fn entity(g: &BytesRef) -> Option<char> {
    let name: &str = g;
    match name {
        "amp" => Some('&'),
        "lt" => Some('<'),
        "gt" => Some('>'),
        "quot" => Some('"'),
        "apos" => Some('\''),
        _ => g.resolve_char_ref().ok().flatten(),
    }
}

/// A part of the file, as text (none if it unpacks to more than a book's page may).
fn read(z: &mut zip::ZipArchive<std::io::Cursor<&[u8]>>, path: &str) -> Option<String> {
    let mut s = String::new();
    z.by_name(path).ok()?.take(crate::TEXT_LIMIT + 1).read_to_string(&mut s).ok()?;
    (s.len() as u64 <= crate::TEXT_LIMIT).then_some(s)
}

fn styles(xml: &str) -> (HashMap<String, Style>, String) {
    let mut out: HashMap<String, Style> = HashMap::new();
    let mut lang = String::new();
    let mut r = Reader::from_str(xml);
    let mut cur: Option<(String, Style)> = None;
    let mut in_defaults = false;
    loop {
        match r.read_event() {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) => {
                let n = local(e.name().as_ref()).to_string();
                match n.as_str() {
                    "docDefaults" => in_defaults = true,
                    "style" => cur = Some((attr(&e, "styleId").unwrap_or_default(), Style::default())),
                    "lang" if in_defaults && lang.is_empty() => lang = attr(&e, "val").unwrap_or_default(),
                    _ => {
                        if let Some((_, s)) = cur.as_mut() {
                            match n.as_str() {
                                "name" => s.name = attr(&e, "val").unwrap_or_default().to_lowercase(),
                                "basedOn" => s.based_on = attr(&e, "val"),
                                "outlineLvl" => s.outline = attr(&e, "val").and_then(|v| v.parse().ok()),
                                "numId" => s.list = attr(&e, "val"),
                                "ilvl" => s.level = attr(&e, "val").and_then(|v| v.parse().ok()),
                                "i" => s.i = Some(toggle(&e)),
                                "b" => s.b = Some(toggle(&e)),
                                "smallCaps" => s.sc = Some(toggle(&e)),
                                "vanish" => s.hidden = Some(toggle(&e)),
                                "vertAlign" => s.va = raised(&e),
                                _ => {}
                            }
                        }
                    }
                }
            }
            Ok(Event::End(e)) => match local(e.name().as_ref()) {
                "docDefaults" => in_defaults = false,
                "style" => {
                    if let Some((id, s)) = cur.take() {
                        out.insert(id, s);
                    }
                }
                _ => {}
            },
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }
    (out, lang)
}

/// A style with what it inherits filled in.
fn resolved(styles: &HashMap<String, Style>, id: &str) -> Style {
    let mut chain = Vec::new();
    let mut at = Some(id.to_string());
    while let Some(i) = at {
        if chain.len() > 16 {
            break;
        }
        let Some(s) = styles.get(&i) else { break };
        chain.push(s.clone());
        at = s.based_on.clone();
    }
    let mut out = Style { name: chain.first().map(|s| s.name.clone()).unwrap_or_default(), ..Style::default() };
    for s in chain.iter().rev() {
        out.outline = s.outline.or(out.outline);
        out.list = s.list.clone().or(out.list);
        out.level = s.level.or(out.level);
        out.i = s.i.or(out.i);
        out.b = s.b.or(out.b);
        out.sc = s.sc.or(out.sc);
        out.va = s.va.or(out.va);
        out.hidden = s.hidden.or(out.hidden);
    }
    // a style's own name decides the heading level over an inherited outline
    out
}

fn props(s: &Style) -> RunProps {
    RunProps { i: s.i, b: s.b, sc: s.sc, va: s.va, hidden: s.hidden }
}

/// What a paragraph's style makes it: (heading level, quotation).
fn kind_of(s: &Style, direct_outline: Option<u8>) -> (Option<u8>, bool) {
    let n = s.name.as_str();
    let level = if n == "title" {
        Some(0)
    } else if let Some(d) = n.strip_prefix("heading ").and_then(|d| d.trim().parse::<u8>().ok()) {
        Some(d)
    } else {
        direct_outline.or(s.outline).filter(|&o| o < 9).map(|o| o + 1)
    };
    // "Quote", "Intense Quote" (Word), "Block Quotation" (LibreOffice), "Block Text"
    (level, n.contains("quot") || n == "block text")
}

/// What reading a part's paragraphs keeps: the paragraphs so far (each with the note it is
/// in, in a notes part), the note, paragraph and run being read and their properties, and
/// whether the text now is deleted, a field's code, or text at all.
#[derive(Default)]
struct Reading {
    out: Vec<(Option<String>, Para)>,
    note_id: Option<String>,
    skip_note: bool,
    p: Option<Open>,
    /// The paragraphs a text box interrupts, and those of the boxes met in them.
    outer: Vec<Open>,
    boxed: Vec<(Option<String>, Para)>,
    in_ppr: bool,
    in_rpr: bool,
    deleted: usize,
    field_code: bool,
    in_text: bool,
    /// In what a file gives older programs in place of something (a text box again).
    fallback: usize,
}

/// A paragraph being read: its text, what its properties say, and its run's.
#[derive(Default)]
struct Open {
    b: TextBuilder,
    pstyle: Option<String>,
    outline: Option<u8>,
    /// The list it is an item of, and at which level, over its style's.
    list: Option<String>,
    level: Option<usize>,
    rstyle: Option<String>,
    direct: RunProps,
}

/// Paragraphs of a part of the document (the body, the footnotes): each with its style
/// and text; footnote references become linked markers.
struct Walk<'s> {
    styles: &'s HashMap<String, Style>,
    /// footnote and endnote ids to note indices, in order of first reference
    refs: &'s mut Vec<(bool, String)>,
    lists: &'s mut Numbering,
}

impl Walk<'_> {
    fn note_index(&mut self, endnote: bool, id: String) -> usize {
        match self.refs.iter().position(|(e, i)| *e == endnote && *i == id) {
            Some(i) => i,
            None => {
                self.refs.push((endnote, id));
                self.refs.len() - 1
            }
        }
    }

    /// Its place in a list, if it is an item of one: by its own word, else its style's (number
    /// 0: of none). A style for lists with no number to it is for what goes on under an item.
    fn item(&mut self, style: &Style, list: Option<String>, level: Option<usize>) -> Option<Item> {
        let level = level.or(style.level).unwrap_or(0);
        match list.as_ref().or(style.list.as_ref()).map(String::as_str) {
            Some("0") => None,
            Some(id) => Some(self.lists.item(id, level)),
            None if !style.name.starts_with("list") => None,
            None if style.name.starts_with("list bullet") => Some(Item { depth: 0, marker: BULLET.into() }),
            None => Some(Item { depth: 0, marker: String::new() }),
        }
    }

    /// Paragraphs inside `xml`; in a notes part, grouped by note id.
    fn paragraphs(&mut self, xml: &str, notes_part: bool) -> Vec<(Option<String>, Para)> {
        let mut r = Reader::from_str(xml);
        let mut st = Reading::default();
        loop {
            match &r.read_event() {
                Ok(Event::Start(e)) => self.open(&mut st, e, false, notes_part),
                Ok(Event::Empty(e)) => self.open(&mut st, e, true, notes_part),
                Ok(Event::Text(t)) if st.in_text && st.deleted == 0 && !st.field_code => {
                    let s = t.xml10_content().into_owned();
                    self.push(&mut st, &s);
                }
                Ok(Event::GeneralRef(g)) if st.in_text && st.deleted == 0 && !st.field_code => {
                    self.push(&mut st, &entity(g).map(String::from).unwrap_or_default());
                }
                Ok(Event::End(e)) => self.close(&mut st, local(e.name().as_ref()), notes_part),
                Ok(Event::Eof) | Err(_) => break,
                _ => {}
            }
        }
        st.out
    }

    /// An element opened (or `empty`, opened and closed at once): a note, a paragraph, a
    /// run, their properties, a deletion, a field, text, a tab, a break, a note's marker.
    fn open(&mut self, st: &mut Reading, e: &BytesStart, empty: bool, notes_part: bool) {
        let n = local(e.name().as_ref()).to_string();
        if n == "Fallback" && !empty {
            st.fallback += 1;
        }
        if st.fallback > 0 {
            return;
        }
        match n.as_str() {
            "footnote" | "endnote" if notes_part => {
                st.note_id = attr(e, "id");
                st.skip_note = attr(e, "type").is_some_and(|t| t != "normal");
            }
            "p" if !empty => st.outer.extend(st.p.replace(Open::default())),
            "pPr" if !empty => st.in_ppr = true,
            "rPr" if !empty && !st.in_ppr => st.in_rpr = true,
            "pStyle" | "outlineLvl" | "ilvl" | "numId" if st.in_ppr => {
                let Some(p) = st.p.as_mut() else { return };
                match n.as_str() {
                    "pStyle" => p.pstyle = attr(e, "val"),
                    "outlineLvl" => p.outline = attr(e, "val").and_then(|v| v.parse().ok()),
                    "numId" => p.list = attr(e, "val"),
                    _ => p.level = attr(e, "val").and_then(|v| v.parse().ok()),
                }
            }
            "r" if !empty => {
                if let Some(p) = st.p.as_mut() {
                    (p.rstyle, p.direct) = (None, RunProps::default());
                }
            }
            "rStyle" | "i" | "b" | "smallCaps" | "vanish" | "vertAlign" if st.in_rpr => {
                let Some(p) = st.p.as_mut() else { return };
                match n.as_str() {
                    "rStyle" => p.rstyle = attr(e, "val"),
                    "i" => p.direct.i = Some(toggle(e)),
                    "b" => p.direct.b = Some(toggle(e)),
                    "smallCaps" => p.direct.sc = Some(toggle(e)),
                    "vanish" => p.direct.hidden = Some(toggle(e)),
                    _ => p.direct.va = raised(e),
                }
            }
            "del" | "moveFrom" if !empty => st.deleted += 1,
            "fldChar" => match attr(e, "fldCharType").as_deref() {
                Some("begin") => st.field_code = true,
                Some("separate") | Some("end") => st.field_code = false,
                _ => {}
            },
            "t" if !empty => st.in_text = true,
            "tab" if !st.in_ppr => self.push(st, " "),
            "br" | "cr" => {
                if !matches!(attr(e, "type").as_deref(), Some("page") | Some("column"))
                    && st.deleted == 0
                    && let Some(p) = st.p.as_mut()
                {
                    p.b.newline();
                }
            }
            "noBreakHyphen" => self.push(st, "\u{2011}"),
            "footnoteReference" | "endnoteReference" if st.deleted == 0 => {
                if let Some(id) = attr(e, "id") {
                    let i = self.note_index(n == "endnoteReference", id);
                    if let Some(p) = st.p.as_mut() {
                        p.b.begin_link(format!("n:{i}"));
                        p.b.push(&(i + 1).to_string(), style::SUP);
                        p.b.end_link();
                    }
                }
            }
            _ => {}
        }
    }

    /// An element closed: text, properties, a deletion; a paragraph, as what its style says
    /// it is (a heading, a quotation, a list item, a paragraph; a note's never a heading).
    fn close(&mut self, st: &mut Reading, name: &str, notes_part: bool) {
        if st.fallback > 0 {
            st.fallback -= usize::from(name == "Fallback");
            return;
        }
        match name {
            "t" => st.in_text = false,
            "pPr" => st.in_ppr = false,
            "rPr" => st.in_rpr = false,
            "del" | "moveFrom" => st.deleted = st.deleted.saturating_sub(1),
            "p" => {
                if let Some(Open { b: tb, pstyle, outline, list, level: at, .. }) = st.p.take() {
                    st.p = st.outer.pop();
                    if notes_part && st.skip_note {
                        return;
                    }
                    let style = pstyle.as_deref().map(|s| resolved(self.styles, s)).unwrap_or_default();
                    let (level, quote) = kind_of(&style, outline);
                    let item = self.item(&style, list, at);
                    let para = match level {
                        Some(l) if !tb.is_empty() && !notes_part => Para::Heading(l, tb),
                        _ if quote => Para::Quote(tb),
                        _ => match item {
                            Some(item) => Para::Item(tb, item),
                            None => Para::P(tb),
                        },
                    };
                    // (a box's own are kept until the paragraph it is in has ended)
                    if st.p.is_some() {
                        st.boxed.push((st.note_id.clone(), para));
                    } else {
                        st.out.push((st.note_id.clone(), para));
                        st.out.append(&mut st.boxed);
                    }
                }
            }
            _ => {}
        }
    }

    /// Text into the paragraph being read, in its paragraph's, run's and its own direct
    /// styles (nothing of a deletion or a field code).
    fn push(&self, st: &mut Reading, s: &str) {
        if st.deleted > 0 || st.field_code || st.fallback > 0 || s.is_empty() {
            return;
        }
        let Some(p) = st.p.as_mut() else { return };
        let of = |s: &Option<String>| s.as_deref().map(|s| props(&resolved(self.styles, s))).unwrap_or_default();
        let look = of(&p.pstyle).over(of(&p.rstyle)).over(p.direct);
        if look.hidden != Some(true) {
            p.b.push(s, look.style());
        }
    }
}

pub fn parse(bytes: &[u8], name: &str) -> Result<crate::Book, Error> {
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(bytes))
        .map_err(|_| Error::Unreadable("it is not a Word document"))?;
    let none =
        if z.index_for_name("word/document.xml").is_some() { crate::TOO_LARGE } else { "it is not a Word document" };
    let body = read(&mut z, "word/document.xml").ok_or(Error::Unreadable(none))?;
    let (styles, lang) = read(&mut z, "word/styles.xml").map(|x| styles(&x)).unwrap_or_default();
    let mut refs: Vec<(bool, String)> = Vec::new();
    let mut lists = read(&mut z, "word/numbering.xml").map(|x| Numbering::read(&x)).unwrap_or_default();
    let paras = Walk { styles: &styles, refs: &mut refs, lists: &mut lists }
        .paragraphs(&body, false)
        .into_iter()
        .map(|(_, p)| p)
        .collect::<Vec<_>>();
    // the notes, in the order the text refers to them
    let mut notes: Vec<(String, TextBuilder)> =
        (0..refs.len()).map(|i| ((i + 1).to_string(), TextBuilder::new())).collect();
    for (endnote, part) in [(false, "word/footnotes.xml"), (true, "word/endnotes.xml")] {
        let Some(xml) = read(&mut z, part) else { continue };
        let mut sink = Vec::new();
        let ps = Walk { styles: &styles, refs: &mut sink, lists: &mut lists }.paragraphs(&xml, true);
        for (id, p) in ps {
            let Some(id) = id else { continue };
            let Some(i) = refs.iter().position(|(e, x)| *e == endnote && *x == id) else { continue };
            let tb = match p {
                Para::P(b) | Para::Quote(b) | Para::Item(b, _) | Para::Heading(_, b) => b,
                _ => continue,
            };
            let nb = &mut notes[i].1;
            if !nb.is_empty() {
                nb.newline();
            }
            let (t, r, _) = tb.finish_with_links();
            // the note's own marker (the footnoteRef's superscript number) is not part of it
            nb.append(
                t.trim_start(),
                &r.iter()
                    .map(|x| typeset_model::Run {
                        start: x.start.saturating_sub((t.len() - t.trim_start().len()) as u32),
                        end: x.end.saturating_sub((t.len() - t.trim_start().len()) as u32),
                        style: x.style,
                    })
                    .collect::<Vec<_>>(),
                &[],
            );
        }
    }
    let mut meta = Meta { lang: lang.split('-').next().unwrap_or("").to_string(), ..Meta::default() };
    if let Some(core) = read(&mut z, "docProps/core.xml") {
        let mut r = Reader::from_str(&core);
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
                Ok(Event::Eof) | Err(_) => break,
                _ => {}
            }
        }
    }
    assemble(bytes, name, Doc { meta, paras, notes })
}
