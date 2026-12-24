//! Sets a table on the rows of the grid, as one paragraph for each row of the table. Its columns
//! get their widths in the way browsers do it, and the breaker of the text breaks the cells.

use crate::brk::{Line, break_lines};
use crate::fill::{PLine, Para, Params, bare, flag, spans_with, spans_within};
use crate::hyph::Patterns;
use crate::items::{SOFT_HYPHEN, opportunities, syllable_cuts, unspaced};
use crate::shape::Measurer;
use typeset_model::Block;
use typeset_model::utf16::U16Cursor;

/// Sets a table, as one paragraph for each of its rows. A column has a least width, that of its
/// widest word, and a greatest width, that of its widest cell without added breaks. If the greatest
/// widths fit the measure, the columns have them. Otherwise the room that the least widths leave is
/// shared out. If the least widths do not fit either, they are scaled down and words are broken.
/// The cells are set ragged right.
pub(crate) fn set_table(m: &mut Measurer, b: &Block, bi: u32, p: &Params, lang: Option<&Patterns>) -> Vec<Para> {
    let shape = b.table.clone().unwrap_or_default();
    let spans = spans_with(b, 0, p.link_runs);
    let cells = cells(b, &shape.spans);
    let n = shape.cols.max(cells.iter().map(|c| c.col + c.span).max().unwrap_or(1)) as usize;
    let t = Table { b, bi, spans: &spans, cells: &cells, n, lang };
    let (gutter, bounds, mut small) = t.fit(m, p);
    let sized = small.as_ref().map(|sm| (sm.typo.size * 16.0) as u16);
    let m: &mut Measurer = match small.as_mut() {
        Some(sm) => sm,
        None => m,
    };
    // With so many columns that the gaps would fill the measure, the gaps get half of it.
    let gutter = gutter.min(p.measure * 0.5 / t.gaps().max(1.0));
    let avail = p.measure - gutter * t.gaps();
    let widths = widths(bounds, avail, m.typo.size, gutter, n);
    t.rows(m, p, &widths, gutter, sized, shape.header_rows)
}

/// A cell: its table row, its first column, the number of columns it spans, and its byte range in
/// the block's text.
#[derive(Clone, Copy)]
struct Cell {
    row: u32,
    col: u32,
    span: u32,
    s: usize,
    e: usize,
}

/// The cells of a table. In the block's text, each line is a table row, and tabs separate the
/// cells. `spans` has the number of columns of each cell, and a cell that is not in it has one.
fn cells(b: &Block, spans: &[u8]) -> Vec<Cell> {
    let mut cells = Vec::new();
    let (mut k, mut at) = (0usize, 0usize);
    for (ri, row) in b.text.split('\n').enumerate() {
        let (mut col, mut a) = (0u32, at);
        for cell in row.split('\t') {
            let span = spans.get(k).copied().unwrap_or(1).max(1) as u32;
            cells.push(Cell { row: ri as u32, col, span, s: a, e: a + cell.len() });
            col += span;
            k += 1;
            a += cell.len() + 1;
        }
        at += row.len() + 1;
    }
    cells
}

/// The least and the greatest width of each column (`lo`, `hi`), from the cells that span one
/// column. `spanning` has the other cells: the first column, the column after the last, and the
/// least and greatest width of the cell.
struct Bounds {
    lo: Vec<f32>,
    hi: Vec<f32>,
    spanning: Vec<(usize, usize, f32, f32)>,
}

/// Where the text of a cell may be divided when its least width is measured.
#[derive(Clone, Copy, PartialEq)]
enum Divide {
    /// At spaces.
    Words,
    /// At every place where a line may end: also after the hyphen of a compound, and between
    /// Chinese characters.
    Lines,
    /// Also at the hyphenation points of words.
    Syllables,
}

/// What all steps of setting a table use.
struct Table<'a> {
    b: &'a Block,
    bi: u32,
    spans: &'a [(usize, usize, u8)],
    cells: &'a [Cell],
    n: usize,
    lang: Option<&'a Patterns>,
}

impl Table<'_> {
    /// The number of gaps between columns.
    fn gaps(&self) -> f32 {
        (self.n as f32 - 1.0).max(0.0)
    }

    /// The least and greatest widths of the columns. A least width is that of the widest piece when
    /// cells are divided at `at`. A greatest width is that of the widest line, with only the breaks
    /// that are in the text.
    fn bounds(&self, m: &mut Measurer, at: Divide) -> Bounds {
        let (text, n) = (&self.b.text, self.n);
        let mut out = Bounds { lo: vec![0f32; n], hi: vec![0f32; n], spanning: Vec::new() };
        for &Cell { col: c, span, s, e, .. } in self.cells {
            if e <= s {
                continue;
            }
            let longest = crate::brk::unbroken(m, &text[s..e], &spans_within(self.spans, s, e));
            let widest = self.least(m, (s, e), at);
            if span == 1 {
                out.lo[c as usize] = out.lo[c as usize].max(widest);
                out.hi[c as usize] = out.hi[c as usize].max(longest);
            } else {
                out.spanning.push((c as usize, (c + span) as usize, widest, longest));
            }
        }
        out
    }

    /// The width of the widest piece of `s..e`, divided at `divide`.
    fn least(&self, m: &mut Measurer, (s, e): (usize, usize), divide: Divide) -> f32 {
        let text = &self.b.text;
        let sp = crate::items::Spans { spans: self.spans };
        let lang = self.lang.filter(|_| divide == Divide::Syllables);
        let mut widest = 0f32;
        let mut a = s;
        for (at, _) in opportunities(&text[s..e]) {
            let end = s + at;
            let spaced = end == e || text[..end].ends_with(char::is_whitespace);
            let soft = text[..end].ends_with(SOFT_HYPHEN);
            let whole = match divide {
                Divide::Words => !spaced,
                // A dash stays with the word before it, as in `items`.
                _ => !spaced && (text[end..].starts_with('—') || (soft && lang.is_none())),
            };
            if whole {
                continue;
            }
            let word = (a, a + unspaced(&text[a..end]).len());
            let cuts = lang.map_or(Vec::new(), |l| syllable_cuts(text, &sp, word, l));
            for (i, c) in cuts.iter().copied().chain(std::iter::once(word.1)).enumerate() {
                let hyphen = if i < cuts.len() || soft { m.hyphen } else { 0.0 };
                widest = widest.max(sp.width(m, text, a, c) + hyphen);
                a = c;
            }
            a = end;
        }
        widest
    }

    /// The gap between columns at the type size `size`, if the columns are `least` px wide
    /// together: one em, or as little as half an em if the table fits only then. None if it does
    /// not fit.
    fn gutter(&self, least: f32, size: f32, measure: f32) -> Option<f32> {
        let gaps = self.gaps();
        if least + size * gaps <= measure {
            Some(size)
        } else if least + size * 0.5 * gaps <= measure {
            Some(if gaps > 0.0 { (measure - least) / gaps } else { size })
        } else {
            None
        }
    }

    /// The gap between columns, the bounds of the columns, and a measurer if the table is not set
    /// at the size of the text. The first of these at which the table fits is taken:
    ///
    /// - the size of the text, with cells divided at spaces, and then wherever a line may end;
    /// - a smaller size in whole px, down to 0.75 of the text's, with words also hyphenated from
    ///   0.85 of it down;
    /// - the smallest size, with words broken where necessary and gaps of half an em.
    fn fit(&self, m: &mut Measurer, p: &Params) -> (f32, Bounds, Option<Measurer>) {
        let em = p.typo.size;
        for divide in [Divide::Words, Divide::Lines] {
            let bounds = self.bounds(m, divide);
            if let Some(g) = self.gutter(bounds.lo.iter().sum(), em, p.measure) {
                return (g, bounds, None);
            }
        }
        let floor = (em * 0.75).ceil();
        let hyph_from = (em * 0.85).floor();
        let mut size = (em - 1.0).floor().max(floor);
        loop {
            let mut sm = m.at_size(size);
            let whole = self.bounds(&mut sm, Divide::Lines);
            let mut got = self.gutter(whole.lo.iter().sum(), size, p.measure).map(|g| (g, whole));
            if got.is_none() && (size <= hyph_from || size <= floor) {
                let hyphenated = self.bounds(&mut sm, Divide::Syllables);
                // At the smallest size, words are broken where necessary, and the gaps are half an
                // em.
                let g =
                    self.gutter(hyphenated.lo.iter().sum(), size, p.measure).or((size <= floor).then_some(size * 0.5));
                got = g.map(|g| (g, hyphenated));
            }
            if let Some((g, bounds)) = got {
                return (g, bounds, Some(sm));
            }
            size = (size - 1.0).max(floor);
        }
    }

    /// Each table row as a paragraph that is not split. A header row is kept with the next row.
    fn rows(
        &self,
        m: &mut Measurer,
        p: &Params,
        widths: &[f32],
        gutter: f32,
        sized: Option<u16>,
        header_rows: u32,
    ) -> Vec<Para> {
        let n = self.n;
        let mut x = vec![0f32; n + 1];
        for i in 0..n {
            x[i + 1] = x[i] + widths[i] + gutter;
        }
        let table_w = (x[n] - gutter).min(p.measure);
        let mut cur = U16Cursor::new(&self.b.text);
        let nrows = self.cells.iter().map(|c| c.row).max().map(|r| r + 1).unwrap_or(0);
        (0..nrows)
            .map(|r| {
                let set = self.cell_lines(m, r, p, widths, &x, gutter);
                let lines = self.grid(r, &set, &mut cur, table_w, sized);
                Para { lines, space_before: 0, space_after: 0, keep_with_next: r < header_rows, whole: true }
            })
            .collect()
    }

    /// The cells of table row `r`, broken to the width of their columns. Each has its left edge,
    /// its width, its lines, and the byte where its text starts.
    fn cell_lines(
        &self,
        m: &mut Measurer,
        r: u32,
        p: &Params,
        widths: &[f32],
        x: &[f32],
        gutter: f32,
    ) -> Vec<(f32, f32, Vec<Line>, usize)> {
        let (em, n) = (m.typo.size, self.n);
        let mut set = Vec::new();
        for &Cell { col: c, span, s, e, .. } in self.cells.iter().filter(|c| c.row == r) {
            let (c, span) = (c as usize, span as usize);
            // The widths are added up and not computed from positions, because a rounding error
            // could make the cell narrower than a word that is exactly as wide as its column.
            let end = (c + span).min(n);
            let w = (widths[c..end].iter().sum::<f32>() + gutter * (end - c - 1) as f32).max(em).min(p.measure - x[c]);
            let sh = crate::brk::Shape {
                first: w,
                rest: w,
                justify: false,
                hyphenate: w < em * 14.0,
                hang: false,
                mark: false,
            };
            let lines = if e > s {
                break_lines(
                    m,
                    &self.b.text[s..e],
                    &spans_within(self.spans, s, e),
                    &sh,
                    if sh.hyphenate { self.lang } else { None },
                )
            } else {
                Vec::new()
            };
            set.push((x[c], w, lines, s));
        }
        set
    }

    /// The lines of table row `r`, one grid row after another. The first grid row starts with a
    /// rule, except in the first row of the table. In each, the cells follow one another, and all
    /// but the first item have `SAME_ROW`.
    fn grid(
        &self,
        r: u32,
        set: &[(f32, f32, Vec<Line>, usize)],
        cur: &mut U16Cursor,
        table_w: f32,
        sized: Option<u16>,
    ) -> Vec<PLine> {
        let mut lines = Vec::new();
        let height = set.iter().map(|c| c.2.len()).max().unwrap_or(0).max(1);
        for line in 0..height {
            let mut grid_row: Vec<PLine> = Vec::new();
            if line == 0 && r > 0 {
                grid_row.push(bare(self.bi, 0.0, table_w, flag::RULE));
            }
            for (cx, w, cell, base) in set {
                if let Some(l) = cell.get(line) {
                    let s = cur.at(base + l.s as usize);
                    let e = cur.at(base + l.e as usize);
                    let mut f = if l.hyph { flag::CELL | flag::HYPH } else { flag::CELL };
                    if sized.is_some() {
                        f |= flag::SIZED;
                    }
                    grid_row.push(PLine {
                        col: 0,
                        row: 0,
                        block: self.bi,
                        s,
                        e,
                        x: *cx,
                        avail: *w,
                        natural: l.natural,
                        spaces: sized.unwrap_or(l.spaces),
                        flags: f,
                    });
                }
            }
            // A table row without text still takes a row of the grid.
            if grid_row.is_empty() {
                grid_row.push(bare(self.bi, 0.0, 0.0, flag::CELL));
            }
            for (j, mut pl) in grid_row.into_iter().enumerate() {
                if j > 0 {
                    pl.flags |= flag::SAME_ROW;
                }
                lines.push(pl);
            }
        }
        lines
    }
}

/// The widths of the columns in `avail` px. They are the greatest widths if those fit, otherwise
/// widths between the least and the greatest, otherwise the least scaled down. A column has at
/// least one em, or an equal share of `avail` if that is less. A spanning cell that is wider than
/// its columns then widens them equally by the room that is left. The cells with the shortest spans
/// come first.
fn widths(bounds: Bounds, avail: f32, em: f32, gutter: f32, n: usize) -> Vec<f32> {
    let Bounds { lo, hi, mut spanning } = bounds;
    let (sl, sh): (f32, f32) = (lo.iter().sum(), hi.iter().sum());
    let mut widths: Vec<f32> = if sh <= avail {
        hi.clone()
    } else if sl <= avail && sh > sl {
        let t = (avail - sl) / (sh - sl);
        lo.iter().zip(&hi).map(|(a, z)| a + (z - a) * t).collect()
    } else if sl > 0.0 {
        lo.iter().map(|a| a * avail / sl).collect()
    } else {
        vec![avail / n as f32; n]
    };
    // An empty column has the width `least`, which the wider columns give up in proportion.
    let least = em.min(avail / n as f32);
    for w in widths.iter_mut() {
        *w = w.max(least);
    }
    let (sum, over): (f32, f32) = (widths.iter().sum(), widths.iter().map(|w| w - least).sum());
    if sum > avail && over > 0.0 {
        for w in widths.iter_mut() {
            *w -= (*w - least) * ((sum - avail) / over).min(1.0);
        }
    }
    spanning.sort_by_key(|s| s.1 - s.0);
    for &(c, e, _, longest) in &spanning {
        let e = e.min(n);
        let have: f32 = widths[c..e].iter().sum::<f32>() + gutter * (e - c - 1) as f32;
        let slack = avail - widths.iter().sum::<f32>();
        // A hundredth of a px more, so that rounding does not make the cell narrower than its text.
        let add = (longest - have + 0.01).min(slack);
        if add > 0.0 {
            for w in &mut widths[c..e] {
                *w += add / (e - c) as f32;
            }
        }
    }
    widths
}
