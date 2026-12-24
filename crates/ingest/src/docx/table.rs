//! A Word table as it is read: rows of cells, each with its paragraphs; then one block of the
//! model (`Kind::Table`), or, where the table was only a frame, the text that was in it.

use crate::builder::TextBuilder;
use crate::doc::Para;
use typeset_model::TableShape;

/// A paragraph's lines at the end of a cell's text, where a line ends with a sign of its own (the
/// table's lines are its rows).
fn join(cell: &mut TextBuilder, paragraph: &TextBuilder) {
    let mut at = 0;
    for line in paragraph.text().split('\n') {
        if !line.trim().is_empty() {
            cell.newline();
            cell.join(paragraph.part(at, at + line.len()));
        }
        at += line.len() + 1;
    }
}

#[derive(Default)]
pub(super) struct Table {
    /// Its style sets a first row apart, and the table uses that.
    pub styled: bool,
    pub first_row: bool,
    /// Its first row is marked as a head, to be printed again on each page.
    marked: bool,
    rows: Vec<Vec<Cell>>,
}

struct Cell {
    /// The columns it takes.
    span: u8,
    /// A vertically merged cell that continues the one above; its own content is ignored.
    goes_on: bool,
    paras: Vec<Para>,
}

impl Table {
    pub fn row(&mut self) {
        self.rows.push(Vec::new());
    }
    pub fn head(&mut self, on: bool) {
        self.marked |= on && self.rows.len() == 1;
    }
    pub fn cell(&mut self) {
        if self.rows.is_empty() {
            self.row();
        }
        self.rows.last_mut().unwrap().push(Cell { span: 1, goes_on: false, paras: Vec::new() });
    }
    fn last(&mut self) -> Option<&mut Cell> {
        self.rows.last_mut()?.last_mut()
    }
    pub fn span(&mut self, columns: u8) {
        if let Some(c) = self.last() {
            c.span = columns.max(1);
        }
    }
    pub fn goes_on(&mut self, on: bool) {
        if let Some(c) = self.last() {
            c.goes_on = on;
        }
    }
    pub fn fill(&mut self, paras: Vec<Para>) {
        if let Some(c) = self.last().filter(|c| !c.goes_on) {
            c.paras = paras;
        }
    }

    fn has_head(&self) -> bool {
        self.marked || (self.styled && self.first_row)
    }
    /// Whether what is read now is in the table's head.
    pub fn in_head(&self) -> bool {
        self.rows.len() == 1 && self.has_head()
    }

    /// Its cells' paragraphs, one after another.
    pub fn into_text(self) -> Vec<Para> {
        self.rows.into_iter().flatten().flat_map(|c| c.paras).collect()
    }

    /// The table, with the pictures of its cells after it; one of a single column only framed
    /// what it held.
    pub fn into_paras(mut self) -> Vec<Para> {
        let columns = |row: &Vec<Cell>| row.iter().map(|c| u32::from(c.span)).sum::<u32>();
        if self.rows.iter().all(|row| row.len() < 2) {
            return self.into_text();
        }
        let head = self.has_head();
        let mut shape = TableShape::default();
        let (mut b, mut places, mut apart) = (TextBuilder::new(), Vec::new(), Vec::new());
        for (r, row) in self.rows.iter_mut().enumerate() {
            let cols = columns(row);
            let cells: Vec<(u8, TextBuilder)> = row
                .drain(..)
                .map(|c| {
                    let mut text = TextBuilder::new_cell();
                    for p in c.paras {
                        match p {
                            Para::Place(_) => places.push(p),
                            Para::Image(_) => apart.push(p),
                            p => p.into_line().iter().for_each(|line| join(&mut text, line)),
                        }
                    }
                    (c.span, text)
                })
                .collect();
            // (a row of empty cells only makes space)
            if cells.iter().all(|(_, text)| text.is_empty()) {
                continue;
            }
            b.newline();
            for (i, (span, text)) in cells.into_iter().enumerate() {
                if i > 0 {
                    b.cell();
                }
                shape.spans.push(span);
                b.join(text);
            }
            shape.cols = shape.cols.max(cols);
            shape.header_rows |= u32::from(r == 0 && head);
        }
        if !shape.spans.is_empty() {
            places.push(Para::Table(b, shape));
        }
        places.extend(apart);
        places
    }
}
