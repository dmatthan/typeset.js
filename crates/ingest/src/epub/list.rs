//! Numbers the items of an EPUB's lists as a browser does, by HTML's `start`, `reversed`, `value`
//! and `type` and by the `list-style` of the style sheets.

use super::ElementRef;
use crate::lists::{BULLET, DEEPEST, Marks, Numerals};
use typeset_model::Item;

#[derive(Default)]
pub(super) struct Lists {
    open: Vec<List>,
    /// The marker of the newest item, until its first block uses it.
    marker: Option<String>,
}

struct List {
    next: i32,
    step: i32,
    marks: Marks,
}

impl Lists {
    /// Begins a list, whose styles may give it markers (`styled`).
    pub(super) fn begin(&mut self, e: &ElementRef, styled: Option<Marks>) {
        let number = |a: &str| e.attr(a).and_then(|v| v.trim().parse::<i32>().ok());
        let ordered = e.value().name() == "ol";
        let step = if ordered && e.attr("reversed").is_some() { -1 } else { 1 };
        let items = || e.child_elements().filter(|c| c.value().name() == "li").count() as i32;
        let its_own = match e.attr("type") {
            _ if !ordered => Marks::Bullet,
            Some("a") => Marks::Number(Numerals::Letters),
            Some("A") => Marks::Number(Numerals::Capitals),
            Some("i") => Marks::Number(Numerals::SmallRoman),
            Some("I") => Marks::Number(Numerals::Roman),
            _ => Marks::Number(Numerals::Decimal),
        };
        self.open.push(List {
            next: number("start").unwrap_or_else(|| if step < 0 { items() } else { 1 }),
            step,
            marks: styled.unwrap_or(its_own),
        });
    }

    pub(super) fn end(&mut self) {
        self.open.pop();
    }

    /// Begins an item, whose own styles may give it a marker (`styled`). Returns its depth.
    pub(super) fn item(&mut self, e: &ElementRef, styled: Option<Marks>) -> u8 {
        self.marker = Some(match self.open.last_mut() {
            Some(list) => {
                let n = e.attr("value").and_then(|v| v.trim().parse().ok()).unwrap_or(list.next);
                list.next = n.saturating_add(list.step);
                styled.unwrap_or(list.marks).of(n)
            }
            None => BULLET.into(),
        });
        (self.open.len().saturating_sub(1)).min(DEEPEST as usize) as u8
    }

    /// The depth and marker of a block in the item. The first block has the marker.
    pub(super) fn place(&mut self, depth: u8) -> Item {
        Item { depth, marker: self.marker.take().unwrap_or_default() }
    }
}
