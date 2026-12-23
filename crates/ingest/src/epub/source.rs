//! Where the blocks of a document stand in it, in the steps an EPUB CFI counts by (`Source`).
//! The walk (xhtml.rs) says which node each piece of text came from. Here the document is
//! gone through once, counting, and the places of those nodes are kept.
use super::*;
use crate::builder::Origin;
use typeset_model::{Element, Mark, Source};

/// `named` (where the spine names the document) with its elements and its blocks' marks:
/// `src` is the document as written, `origins` its blocks'.
pub(super) fn filled(named: &Source, doc: &Html, src: &str, origins: &[(u64, Vec<Origin>)]) -> Source {
    let mut count = Count {
        wanted: origins.iter().flat_map(|(_, o)| o).map(|o| (o.node, None)).collect(),
        // (the parser gives a table's rows a `tbody` where the book has none, which it cannot
        // tell apart: a document that writes none has only the parser's)
        tbody: src.split('<').any(|tag| tag.starts_with("tbody")),
        elements: Vec::new(),
    };
    count.element(doc.root_element(), 0, 0);
    let Count { wanted, elements, .. } = count;

    // of the elements, those that hold what a block came from
    let mut kept = vec![false; elements.len()];
    for (element, ..) in wanted.values().flatten() {
        let mut at = *element;
        while !std::mem::replace(&mut kept[at as usize], true) {
            at = elements[at as usize].parent;
        }
    }
    let mut place = vec![0; elements.len()];
    let mut out = named.clone();
    for (i, e) in elements.into_iter().enumerate().filter(|(i, _)| kept[*i]) {
        place[i] = out.elements.len() as u32;
        out.elements.push(Element { parent: place[e.parent as usize], ..e });
    }
    for (key, origins) in origins {
        let mut marks: Vec<Mark> = Vec::new();
        for o in origins {
            let Some((element, step, before)) = wanted[&o.node] else { continue };
            let off = if step == 0 { 0 } else { before + o.off };
            let mark = Mark { at: o.at, element: place[element as usize], step, off };
            // (an element is one thing, however many pieces its text came in)
            if step > 0 || marks.last().is_none_or(|m| (m.element, m.step) != (mark.element, 0)) {
                marks.push(mark);
            }
        }
        if !marks.is_empty() {
            out.blocks.push((*key, marks));
        }
    }
    out
}

struct Count {
    /// The nodes blocks came from: the element (its place in `elements`), which of its
    /// texts (0: the element itself), and how much of that text comes before the node.
    wanted: ById<Option<(u32, u32, u32)>>,
    tbody: bool,
    elements: Vec<Element>,
}

impl Count {
    fn element(&mut self, e: ElementRef, parent: u32, step: u32) {
        let at = self.elements.len() as u32;
        self.elements.push(Element { parent, step, id: e.value().id().unwrap_or_default().to_string() });
        if let Some(w) = self.wanted.get_mut(&e.id()) {
            *w = Some((at, 0, 0));
        }
        self.inside(e, at, &mut (1, 0));
    }

    /// Counts what `e` holds as the element `at`'s, from the text `next` on: which it is, and
    /// how much of it has been (a comment parts it, for the parser only).
    fn inside(&mut self, e: ElementRef, at: u32, next: &mut (u32, u32)) {
        for child in e.children() {
            if let Some(t) = child.value().as_text() {
                if let Some(w) = self.wanted.get_mut(&child.id()) {
                    *w = Some((at, next.0, next.1));
                }
                next.1 += typeset_model::utf16::u16_len(t);
            } else if let Some(c) = ElementRef::wrap(child) {
                if c.value().name() == "tbody" && !self.tbody {
                    self.inside(c, at, next);
                    continue;
                }
                self.element(c, at, next.0 + 1);
                *next = (next.0 + 2, 0);
            }
        }
    }
}
