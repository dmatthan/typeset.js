//! A Word file's lists (word/numbering.xml): how each marks its items, and where each has
//! counted to.

use super::styles::{attr, local};
use crate::lists::{BULLET, DEEPEST, Marks, Numerals};
use quick_xml::events::Event;
use quick_xml::reader::Reader;
use std::collections::HashMap;
use typeset_model::Item;

/// The levels Word has.
const LEVELS: usize = 9;

#[derive(Default)]
pub(crate) struct Numbering {
    /// Each definition's levels, by its id.
    defined: HashMap<String, Vec<Level>>,
    /// Each list's definition, and the levels it begins again, at what.
    lists: HashMap<String, List>,
    /// Where each definition's levels have counted to: lists that share one go on from each other.
    at: HashMap<String, [Option<i32>; LEVELS]>,
}

#[derive(Default)]
struct List {
    defined: String,
    again: Vec<(usize, i32)>,
}

#[derive(Clone)]
struct Level {
    start: i32,
    marks: Marks,
    /// What is written, `%1` for the first level's number ("%1.", "(%2)", "%1.%2").
    text: String,
}

impl Default for Level {
    fn default() -> Self {
        Level { start: 1, marks: Marks::Number(Numerals::Decimal), text: String::new() }
    }
}

impl Numbering {
    pub(crate) fn read(xml: &str) -> Numbering {
        let mut out = Numbering::default();
        let mut r = Reader::from_str(xml);
        let (mut definition, mut list, mut level) = (String::new(), String::new(), 0);
        loop {
            let e = match r.read_event() {
                Ok(Event::Start(e)) | Ok(Event::Empty(e)) => e,
                Ok(Event::Eof) | Err(_) => break,
                _ => continue,
            };
            let val = || attr(&e, "val").unwrap_or_default();
            let ilvl = || attr(&e, "ilvl").and_then(|v| v.parse::<usize>().ok()).filter(|&l| l < LEVELS);
            match local(e.name().as_ref()) {
                "abstractNum" => {
                    definition = attr(&e, "abstractNumId").unwrap_or_default();
                    out.defined.insert(definition.clone(), vec![Level::default(); LEVELS]);
                }
                "num" => {
                    // (what follows is this list's, and no definition's)
                    definition.clear();
                    list = attr(&e, "numId").unwrap_or_default();
                    out.lists.insert(list.clone(), List::default());
                }
                "abstractNumId" => {
                    if let Some(l) = out.lists.get_mut(&list) {
                        l.defined = val();
                    }
                }
                "lvlOverride" | "lvl" => level = ilvl().unwrap_or(level),
                "startOverride" => {
                    if let (Some(l), Ok(n)) = (out.lists.get_mut(&list), val().parse()) {
                        l.again.push((level, n));
                    }
                }
                n @ ("start" | "numFmt" | "lvlText") => {
                    let Some(l) = out.defined.get_mut(&definition).map(|d| &mut d[level]) else { continue };
                    match n {
                        "start" => l.start = val().parse().unwrap_or(1),
                        "lvlText" => l.text = val(),
                        _ => {
                            l.marks = match val().as_str() {
                                "none" => Marks::None,
                                "bullet" => Marks::Bullet,
                                "lowerLetter" => Marks::Number(Numerals::Letters),
                                "upperLetter" => Marks::Number(Numerals::Capitals),
                                "lowerRoman" => Marks::Number(Numerals::SmallRoman),
                                "upperRoman" => Marks::Number(Numerals::Roman),
                                _ => Marks::Number(Numerals::Decimal),
                            }
                        }
                    }
                }
                _ => {}
            }
        }
        out
    }

    /// The next item of list `id` at `level`: its place, and its number counted.
    pub(crate) fn item(&mut self, id: &str, level: usize) -> Item {
        let level = level.min(LEVELS - 1);
        let item = |marker: String| Item { depth: (level as u8).min(DEEPEST), marker };
        let Some(list) = self.lists.get_mut(id) else { return item(BULLET.into()) };
        let Some(levels) = self.defined.get(&list.defined) else { return item(BULLET.into()) };
        let at = self.at.entry(list.defined.clone()).or_default();
        // (a list that begins again does so once, at its first item)
        for (l, n) in list.again.drain(..) {
            at[l] = Some(n - 1);
        }
        at[level] = Some(at[level].map_or(levels[level].start, |n| n.saturating_add(1)));
        at[level + 1..].fill(None);
        item(match levels[level].marks {
            Marks::None => String::new(),
            Marks::Bullet => BULLET.into(),
            Marks::Number(_) => (1..=LEVELS).fold(levels[level].text.clone(), |text, l| {
                let (n, level) = (at[l - 1], &levels[l - 1]);
                let Marks::Number(numerals) = level.marks else { return text };
                text.replace(&format!("%{l}"), &numerals.write(n.unwrap_or(level.start)))
            }),
        })
    }
}

#[test]
fn a_words_list_counts_as_word_does() {
    let level = |i: usize, fmt: &str, text: &str| {
        format!(
            r#"<w:lvl w:ilvl="{i}"><w:start w:val="1"/><w:numFmt w:val="{fmt}"/><w:lvlText w:val="{text}"/></w:lvl>"#
        )
    };
    let mut n = Numbering::read(&format!(
        r#"<w:numbering xmlns:w="w"><w:abstractNum w:abstractNumId="7">{}{}{}</w:abstractNum>
        <w:num w:numId="1"><w:abstractNumId w:val="7"/></w:num>
        <w:num w:numId="2"><w:abstractNumId w:val="7"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num></w:numbering>"#,
        level(0, "decimal", "%1."),
        level(1, "lowerLetter", "(%2)"),
        level(2, "lowerRoman", "%1.%3")
    ));
    let mut mark = |id: &str, l: usize| n.item(id, l).marker;
    assert_eq!([mark("1", 0), mark("1", 1), mark("1", 1), mark("1", 2)], ["1.", "(a)", "(b)", "1.i"]);
    assert_eq!([mark("1", 0), mark("1", 1)], ["2.", "(a)"]);
    // the second list begins again; the first goes on from it (they share what counts them)
    assert_eq!([mark("2", 0), mark("2", 0), mark("1", 0)], ["1.", "2.", "3."]);
    assert_eq!(mark("9", 1), "•");
}
