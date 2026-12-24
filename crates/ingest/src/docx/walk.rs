//! A part of a Word file (the body, the notes) read into paragraphs, one element at a time.
//!
//! Text goes into the paragraph open; a paragraph, once closed, to the place open: the part
//! itself, or a note, a table's cell or a text box in it. A box is met in the middle of a
//! paragraph, and what is in it comes after that paragraph; so do its pictures, unless they
//! stand before its text.

use super::numbering::Numbering;
use super::styles::{RunProps, Style, attr, entity, kind_of, local, resolved, toggle};
use super::table::Table;
use crate::builder::TextBuilder;
use crate::doc::{Para, to_place};
use crate::lists::BULLET;
use quick_xml::events::{BytesStart, Event};
use quick_xml::reader::Reader;
use std::collections::HashMap;
use typeset_model::{Item, Target, outward, style};

/// How many notes, cells and text boxes can be open inside each other, which is far more than Word
/// files have. What is nested deeper is skipped. A paragraph is moved once for each of them that it
/// is in, so without a limit the time to read a file would grow with the square of its size.
const DEEPEST: usize = 64;

/// A picture the text shows: its file in the archive, what it is described as, and how wide it is
/// drawn, in CSS px, where the text says.
#[derive(PartialEq)]
pub(super) struct Picture {
    pub path: String,
    pub alt: String,
    pub width: Option<f32>,
}

/// What the parts of a file share as they are read.
pub(super) struct Walk<'s> {
    pub styles: &'s HashMap<String, Style>,
    pub lists: Numbering,
    /// Footnote and endnote ids to note indices, in order of first reference.
    pub refs: Vec<(bool, String)>,
    pub pictures: Vec<Picture>,
}

/// What is read from a part: its paragraphs, and those of each note in it, by its id.
#[derive(Default)]
pub(super) struct Read {
    pub paras: Vec<Para>,
    pub notes: Vec<(String, Vec<Para>)>,
}

/// Where closed paragraphs go.
#[derive(Clone, Copy, PartialEq)]
enum Place {
    Note,
    Cell,
    TextBox,
}

/// A field ("PAGE", "HYPERLINK …"): its code, then what it shows.
struct Field {
    code: String,
    shown: bool,
    linked: bool,
}

#[derive(Default)]
struct Reading<'r> {
    read: Read,
    /// The part's relations: what an id in its text stands for.
    rels: Option<&'r HashMap<String, String>>,
    /// The places open, the innermost last, and what has been put in each.
    places: Vec<(Place, Vec<Para>)>,
    note: Option<String>,
    tables: Vec<Table>,
    p: Option<Open>,
    /// The paragraphs that the open text boxes are in.
    outer: Vec<Option<Open>>,
    in_ppr: bool,
    in_rpr: bool,
    in_text: bool,
    in_code: bool,
    deleted: usize,
    fields: Vec<Field>,
    /// The hyperlinks open: whether each is one the book follows.
    links: Vec<bool>,
    picture: Option<(String, Option<f32>)>,
    /// The elements open in a part that is not read, that part's own among them.
    skipped: usize,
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
    linked: bool,
    before: Vec<Para>,
    after: Vec<Para>,
}

impl Open {
    /// A link to `to` from here on: false where there is one already.
    fn link(&mut self, to: Option<Target>) -> bool {
        let Some(to) = to.filter(|_| !self.linked) else { return false };
        self.b.begin_link(to);
        self.linked = true;
        true
    }
    fn end_link(&mut self) {
        self.b.end_link();
        self.linked = false;
    }
}

impl Reading<'_> {
    fn put(&mut self, paras: impl IntoIterator<Item = Para>) {
        self.places.last_mut().map_or(&mut self.read.paras, |(_, to)| to).extend(paras);
    }
    fn leave(&mut self) -> Vec<Para> {
        self.places.pop().map(|(_, paras)| paras).unwrap_or_default()
    }
    /// Whether what is read now is text the book shows.
    fn seen(&self) -> bool {
        self.deleted == 0 && self.fields.iter().all(|f| f.shown)
    }
    fn related(&self, e: &BytesStart, key: &str) -> Option<String> {
        self.rels?.get(&attr(e, key)?).cloned()
    }
}

/// Where a link to an address leads. None for what is not the web's or the mail's.
fn web(url: &str) -> Option<Target> {
    outward(url).then(|| Target::Url(url.into()))
}

/// Where a field leads: `HYPERLINK "address"`, `HYPERLINK \l "place"`, `REF place \h`.
fn field_link(code: &str) -> Option<Target> {
    let mut words = code.split('"').enumerate().flat_map(|(i, s)| {
        // (what is in quotation marks is one word)
        if i % 2 == 1 { vec![s] } else { s.split_whitespace().collect() }
    });
    match words.next()?.to_ascii_uppercase().as_str() {
        "HYPERLINK" => {
            let (mut to, mut place) = (None, None);
            while let Some(w) = words.next() {
                match w {
                    "\\l" => place = words.next(),
                    "\\o" | "\\t" => _ = words.next(),
                    w if w.starts_with('\\') => {}
                    w => to = Some(w),
                }
            }
            match (to, place) {
                (Some(to), Some(place)) => web(&format!("{to}#{place}")),
                (Some(to), None) => web(to),
                (None, place) => place.map(to_place),
            }
        }
        "REF" => {
            let place = words.next()?;
            words.any(|w| w == "\\h").then(|| to_place(place))
        }
        _ => None,
    }
}

impl Walk<'_> {
    /// A part's paragraphs, and its notes'.
    pub fn part(&mut self, xml: &str, rels: &HashMap<String, String>) -> Read {
        let mut r = Reader::from_str(xml);
        let mut st = Reading { rels: Some(rels), ..Reading::default() };
        loop {
            match &r.read_event() {
                Ok(Event::Start(e)) => self.open(&mut st, e, false),
                Ok(Event::Empty(e)) => self.open(&mut st, e, true),
                Ok(Event::Text(t)) => self.text(&mut st, &t.xml10_content()),
                Ok(Event::GeneralRef(g)) => self.text(&mut st, &entity(g).map(String::from).unwrap_or_default()),
                Ok(Event::End(e)) => self.close(&mut st, local(e.name().as_ref())),
                Ok(Event::Eof) | Err(_) => break,
                _ => {}
            }
        }
        // a file that ends early leaves elements open
        st.skipped = 0;
        self.close(&mut st, "p");
        while let Some((place, _)) = st.places.last() {
            let ends: &[&str] = match place {
                Place::Note => &["footnote"],
                Place::Cell => &["tc", "tbl"],
                Place::TextBox => &["txbxContent", "p"],
            };
            for name in ends {
                self.close(&mut st, name);
            }
        }
        st.read
    }

    fn text(&self, st: &mut Reading, s: &str) {
        if st.skipped > 0 {
        } else if st.in_text {
            self.push(st, s);
        } else if st.in_code
            && let Some(f) = st.fields.last_mut()
        {
            f.code.push_str(s);
        }
    }

    /// An element opened (or `empty`, opened and closed at once).
    fn open(&mut self, st: &mut Reading, e: &BytesStart, empty: bool) {
        let name = e.name();
        let n = local(name.as_ref());
        // `mc:Fallback` holds a second copy of something, for older versions of Word
        let nested = matches!(n, "tbl" | "tc" | "txbxContent" | "footnote" | "endnote");
        let skipped = n == "Fallback" || (nested && st.places.len() >= DEEPEST);
        if st.skipped > 0 || skipped {
            st.skipped += usize::from(!empty);
            return;
        }
        match n {
            "pPr" | "rPr" | "pStyle" | "outlineLvl" | "ilvl" | "numId" => Self::paragraph_property(st, n, e, empty),
            _ if st.in_rpr => {
                if let Some(p) = st.p.as_mut() {
                    match n {
                        "rStyle" => p.rstyle = attr(e, "val"),
                        n => p.direct.read(n, e),
                    }
                }
            }
            "footnote" | "endnote" if !empty => {
                // (a separator is no note)
                st.note = attr(e, "id").filter(|_| attr(e, "type").is_none_or(|t| t == "normal"));
                st.places.push((Place::Note, Vec::new()));
            }
            "tbl" | "tr" | "tc" | "tblStyle" | "tblLook" | "tblHeader" | "gridSpan" | "vMerge" => {
                self.table(st, n, e, empty);
            }
            "p" if !empty => {
                self.close(st, "p");
                st.p = Some(Open::default());
            }
            "txbxContent" if !empty => {
                st.outer.push(st.p.take());
                st.places.push((Place::TextBox, Vec::new()));
            }
            "r" if !empty => {
                if let Some(p) = st.p.as_mut() {
                    (p.rstyle, p.direct) = (None, RunProps::default());
                }
            }
            "del" | "moveFrom" if !empty => st.deleted += 1,
            "t" if !empty => st.in_text = true,
            "tab" if !st.in_ppr => self.push(st, " "),
            "noBreakHyphen" => self.push(st, "\u{2011}"),
            "br" | "cr" if st.seen() && !matches!(attr(e, "type").as_deref(), Some("page" | "column")) => {
                if let Some(p) = st.p.as_mut() {
                    p.b.newline();
                }
            }
            "footnoteReference" | "endnoteReference" if st.seen() => self.note(st, e, n == "endnoteReference"),
            "hyperlink" | "fldChar" | "fldSimple" | "instrText" | "bookmarkStart" => Self::link(st, n, e, empty),
            "drawing" | "pict" | "object" if !empty => st.picture = Some((String::new(), None)),
            "extent" | "docPr" | "blip" | "imagedata" => self.picture(st, n, e),
            _ => {}
        }
    }

    /// A paragraph's properties, and the start of a run's.
    fn paragraph_property(st: &mut Reading, n: &str, e: &BytesStart, empty: bool) {
        match n {
            "pPr" => st.in_ppr = !empty,
            // an `rPr` inside a `pPr` styles the paragraph mark, not the text
            "rPr" => st.in_rpr = !empty && !st.in_ppr,
            _ if !st.in_ppr => {}
            _ => {
                let Some(p) = st.p.as_mut() else { return };
                match n {
                    "pStyle" => p.pstyle = attr(e, "val"),
                    "outlineLvl" => p.outline = attr(e, "val").and_then(|v| v.parse().ok()),
                    "numId" => p.list = attr(e, "val"),
                    _ => p.level = attr(e, "val").and_then(|v| v.parse().ok()),
                }
            }
        }
    }

    /// A table, its rows and cells, and what they say of themselves.
    fn table(&self, st: &mut Reading, n: &str, e: &BytesStart, empty: bool) {
        if n == "tbl" {
            if !empty {
                st.tables.push(Table::default());
            }
            return;
        }
        let Some(t) = st.tables.last_mut() else { return };
        match n {
            "tblStyle" => t.styled = attr(e, "val").is_some_and(|s| resolved(self.styles, &s).head),
            "tblLook" => {
                // (whether its style's first row is used: said by name, or as a bit of a number)
                let bits = attr(e, "val").and_then(|v| u32::from_str_radix(&v, 16).ok()).unwrap_or(0);
                t.first_row = attr(e, "firstRow").map_or(bits & 0x20 != 0, |v| v == "1" || v == "true");
            }
            "tr" if !empty => t.row(),
            "tblHeader" => t.head(toggle(e)),
            "tc" if !empty => {
                t.cell();
                st.places.push((Place::Cell, Vec::new()));
            }
            "gridSpan" => t.span(attr(e, "val").and_then(|v| v.parse().ok()).unwrap_or(1)),
            "vMerge" => t.goes_on(attr(e, "val").as_deref() != Some("restart")),
            _ => {}
        }
    }

    /// Links, by an element or a field, and the places they lead to.
    fn link(st: &mut Reading, n: &str, e: &BytesStart, empty: bool) {
        match n {
            "bookmarkStart" => {
                let place = attr(e, "name").map(Para::Place);
                match st.p.as_mut() {
                    Some(p) => p.before.extend(place),
                    None => st.put(place),
                }
            }
            "hyperlink" if !empty => {
                let place = attr(e, "anchor");
                let to = match (st.related(e, "id"), place) {
                    (Some(url), Some(place)) => web(&format!("{url}#{place}")),
                    (Some(url), None) => web(&url),
                    (None, place) => place.map(|p| to_place(&p)),
                };
                let linked = st.p.as_mut().is_some_and(|p| p.link(to));
                st.links.push(linked);
            }
            "fldSimple" if !empty => {
                let code = attr(e, "instr").unwrap_or_default();
                let linked = st.p.as_mut().is_some_and(|p| p.link(field_link(&code)));
                st.fields.push(Field { code, shown: true, linked });
            }
            "instrText" => st.in_code = !empty,
            "fldChar" => match attr(e, "fldCharType").as_deref() {
                Some("begin") => st.fields.push(Field { code: String::new(), shown: false, linked: false }),
                Some("separate") => {
                    if let Some(f) = st.fields.last_mut() {
                        f.shown = true;
                        f.linked = st.p.as_mut().is_some_and(|p| p.link(field_link(&f.code)));
                    }
                }
                Some("end") => Self::end_field(st),
                _ => {}
            },
            _ => {}
        }
    }

    fn end_field(st: &mut Reading) {
        if let Some(f) = st.fields.pop()
            && f.linked
            && let Some(p) = st.p.as_mut()
        {
            p.end_link();
        }
    }

    /// A note's marker, linked to it.
    fn note(&mut self, st: &mut Reading, e: &BytesStart, endnote: bool) {
        let (Some(id), Some(p)) = (attr(e, "id"), st.p.as_mut()) else { return };
        let known = self.refs.iter().position(|(e, i)| *e == endnote && *i == id);
        let i = known.unwrap_or_else(|| {
            self.refs.push((endnote, id));
            self.refs.len() - 1
        });
        p.b.begin_link(Target::Note(i as u32));
        p.b.push(&(i + 1).to_string(), style::SUP);
        p.b.end_link();
    }

    /// A picture: how wide it is drawn and what it is described as come before its file.
    fn picture(&mut self, st: &mut Reading, n: &str, e: &BytesStart) {
        let Some((alt, width)) = st.picture.as_mut() else { return };
        match n {
            // (914,400 to an inch, 96 px)
            "extent" => *width = attr(e, "cx").and_then(|v| v.parse::<f32>().ok()).map(|emu| emu / 9525.0),
            "docPr" => *alt = attr(e, "descr").unwrap_or_default().trim().to_string(),
            _ => {
                let picture = (alt.clone(), width.take());
                let Some(path) = st.related(e, if n == "blip" { "embed" } else { "id" }).filter(|_| st.seen()) else {
                    return;
                };
                let picture = Picture { path, alt: picture.0, width: picture.1 };
                let i = self.pictures.iter().position(|p| *p == picture).unwrap_or_else(|| {
                    self.pictures.push(picture);
                    self.pictures.len() - 1
                });
                let picture = Para::Image(i as u32);
                match st.p.as_mut() {
                    Some(p) if p.b.is_empty() => p.before.push(picture),
                    Some(p) => p.after.push(picture),
                    None => st.put([picture]),
                }
            }
        }
    }

    /// An element closed.
    fn close(&mut self, st: &mut Reading, name: &str) {
        if st.skipped > 0 {
            st.skipped -= 1;
            return;
        }
        match name {
            "t" => st.in_text = false,
            "instrText" => st.in_code = false,
            "pPr" => st.in_ppr = false,
            "rPr" => st.in_rpr = false,
            "del" | "moveFrom" => st.deleted = st.deleted.saturating_sub(1),
            "drawing" | "pict" | "object" => st.picture = None,
            "fldSimple" => Self::end_field(st),
            "hyperlink" => {
                if st.links.pop() == Some(true)
                    && let Some(p) = st.p.as_mut()
                {
                    p.end_link();
                }
            }
            "p" => {
                if let Some(p) = st.p.take() {
                    let paras = self.paragraph(p);
                    st.put(paras);
                }
            }
            "txbxContent" => {
                let boxed = st.leave();
                st.p = st.outer.pop().flatten();
                match st.p.as_mut() {
                    Some(p) => p.after.extend(boxed),
                    None => st.put(boxed),
                }
            }
            "tc" => {
                let paras = st.leave();
                if let Some(t) = st.tables.last_mut() {
                    t.fill(paras);
                }
            }
            "tbl" => {
                if let Some(t) = st.tables.pop() {
                    // (in a cell, or a note, there is only text)
                    let inside = st.places.iter().any(|(place, _)| matches!(place, Place::Cell | Place::Note));
                    st.put(if inside { t.into_text() } else { t.into_paras() });
                }
            }
            "footnote" | "endnote" => {
                let paras = st.leave();
                st.read.notes.extend(st.note.take().map(|id| (id, paras)));
            }
            _ => {}
        }
    }

    /// A paragraph closed, as what its style says it is: a heading, a quotation, a caption, a
    /// list item, a paragraph; with what stands before it and after. The lines of a printed list
    /// of contents are left out: their pages are the paper's, and the reader has its own.
    fn paragraph(&mut self, p: Open) -> Vec<Para> {
        let Open { b, pstyle, outline, list, level: at, mut before, after, .. } = p;
        let style = pstyle.as_deref().map(|s| resolved(self.styles, s)).unwrap_or_default();
        if style.name.starts_with("toc ") {
            return Vec::new();
        }
        let (level, quote) = kind_of(&style, outline);
        let item = self.item(&style, list, at);
        before.push(match (level, item) {
            (Some(l), _) if !b.is_empty() => Para::Heading(l, b),
            _ if quote => Para::Quote(b),
            _ if style.name == "caption" => Para::Caption(b),
            (_, Some(item)) => Para::Item(b, item),
            _ => Para::P(b),
        });
        before.extend(after);
        before
    }

    /// The depth and the marker of a list item, or None for a paragraph that is not one. The list
    /// is the paragraph's own, or else its style's; list 0 stands for none. A list style that names
    /// no list is for the later paragraphs of an item.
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

    /// Text into the paragraph being read, in its paragraph's, run's and its own direct
    /// styles; bold, in a table's head.
    fn push(&self, st: &mut Reading, s: &str) {
        if !st.seen() || s.is_empty() {
            return;
        }
        let head = st.tables.last().is_some_and(Table::in_head);
        let Some(p) = st.p.as_mut() else { return };
        let of = |s: &Option<String>| s.as_deref().map(|s| resolved(self.styles, s).run).unwrap_or_default();
        let look = of(&p.pstyle).over(of(&p.rstyle)).over(p.direct);
        if look.hidden != Some(true) {
            p.b.push(s, look.style() | if head { style::BOLD } else { 0 });
        }
    }
}
