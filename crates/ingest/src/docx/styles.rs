//! A Word file's styles: what each says of a paragraph, of the text in it and of a table, with
//! what it inherits; and the small readers of XML the other parts share.

use quick_xml::XmlVersion;
use quick_xml::events::{BytesRef, BytesStart, Event};
use quick_xml::reader::Reader;
use std::collections::HashMap;
use typeset_model::style;

#[derive(Default, Clone)]
pub(super) struct Style {
    pub name: String,
    based_on: Option<String>,
    pub outline: Option<u8>,
    /// The list its paragraphs are items of (its number in word/numbering.xml, "0" for none),
    /// and at which level.
    pub list: Option<String>,
    pub level: Option<usize>,
    pub run: RunProps,
    /// A table's: its first row is set apart, in bold.
    pub head: bool,
}

/// What a run, or a style of one, says of its text: italic, bold, small capitals, struck
/// through, raised or lowered (1, 2), hidden.
#[derive(Default, Clone, Copy)]
pub(super) struct RunProps {
    i: Option<bool>,
    b: Option<bool>,
    sc: Option<bool>,
    struck: Option<bool>,
    va: Option<u8>,
    pub hidden: Option<bool>,
}

impl RunProps {
    pub fn read(&mut self, name: &str, e: &BytesStart) {
        match name {
            "i" => self.i = Some(toggle(e)),
            "b" => self.b = Some(toggle(e)),
            "smallCaps" => self.sc = Some(toggle(e)),
            "strike" | "dstrike" => self.struck = Some(toggle(e)),
            "vertAlign" => self.va = raised(e),
            "vanish" => self.hidden = Some(toggle(e)),
            _ => {}
        }
    }
    pub fn over(self, top: RunProps) -> RunProps {
        RunProps {
            i: top.i.or(self.i),
            b: top.b.or(self.b),
            sc: top.sc.or(self.sc),
            struck: top.struck.or(self.struck),
            va: top.va.or(self.va),
            hidden: top.hidden.or(self.hidden),
        }
    }
    pub fn style(self) -> u8 {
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
        if self.struck == Some(true) {
            s |= style::STRUCK;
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
pub(super) fn local(name: &str) -> &str {
    name.rsplit(':').next().unwrap_or(name)
}

pub(super) fn attr(e: &BytesStart, key: &str) -> Option<String> {
    e.attributes()
        .flatten()
        .find(|a| local(a.key.as_ref()) == key)
        .and_then(|a| a.normalized_value(XmlVersion::Explicit1_0).ok())
        .map(|v| v.into_owned())
}

/// A toggle property (`<w:i/>`, `<w:i w:val="0"/>`).
pub(super) fn toggle(e: &BytesStart) -> bool {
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
pub(super) fn entity(g: &BytesRef) -> Option<char> {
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

/// The styles by their ids, and the language the file's text is in.
pub(super) fn styles(xml: &str) -> (HashMap<String, Style>, String) {
    let mut out: HashMap<String, Style> = HashMap::new();
    let mut lang = String::new();
    let mut r = Reader::from_str(xml);
    let mut cur: Option<(String, Style)> = None;
    let mut in_defaults = false;
    let mut in_first_row = false;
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
                                "tblStylePr" => in_first_row = attr(&e, "type").as_deref() == Some("firstRow"),
                                "b" if in_first_row => s.head = toggle(&e),
                                n => s.run.read(n, &e),
                            }
                        }
                    }
                }
            }
            Ok(Event::End(e)) => match local(e.name().as_ref()) {
                "docDefaults" => in_defaults = false,
                "tblStylePr" => in_first_row = false,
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
pub(super) fn resolved(styles: &HashMap<String, Style>, id: &str) -> Style {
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
        out.run = out.run.over(s.run);
        out.head |= s.head;
    }
    // a style's own name decides the heading level over an inherited outline
    out
}

/// What a paragraph's style makes it: (heading level, quotation).
pub(super) fn kind_of(s: &Style, direct_outline: Option<u8>) -> (Option<u8>, bool) {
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
