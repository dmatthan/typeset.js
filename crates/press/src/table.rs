//! A table set on the press's rows: one paragraph per table row, its columns sized as a
//! browser sizes a table's, each cell broken by the same line breaker as the text.

use crate::brk::{Line, break_lines};
use crate::fill::{PLine, Para, Params, flag, spans_with, spans_within};
use crate::hyph::Patterns;
use crate::items::{SOFT_HYPHEN, opportunities, syllable_cuts, unspaced};
use crate::shape::Measurer;
use typeset_model::Block;
use typeset_model::utf16::U16Cursor;

/// A table, as one paragraph per table row. Columns are sized as browsers size tables:
/// each column wants room for its widest word (min) and for its cells unbroken (max); if
/// the maxima fit the measure they are used, else the room between minima and maxima is
/// shared out, else the minima are scaled down and words break. Every cell is set by the
/// breaker in its column's width, ragged, so a table obeys the same rules as text.
pub(crate) fn set_table(m: &mut Measurer, b: &Block, bi: u32, p: &Params, lang: Option<&Patterns>) -> Vec<Para> {
    let shape = b.table.clone().unwrap_or_default();
    let spans = spans_with(b, 0, p.link_runs);
    let cells = cells(b, &shape.spans);
    let n = shape.cols.max(cells.iter().map(|c| c.col + c.span).max().unwrap_or(1)) as usize;
    let t = Table { b, bi, spans: &spans, cells: &cells, n, lang };
    let (gutter, bounds, mut small) = t.fit(m, p);
    let sized = small.as_ref().map(|sm| (sm.size * 16.0) as u16);
    let m: &mut Measurer = match small.as_mut() {
        Some(sm) => sm,
        None => m,
    };
    // (so many columns that the gaps alone would fill the measure: half of it is theirs)
    let gutter = gutter.min(p.measure * 0.5 / t.gaps().max(1.0));
    let avail = p.measure - gutter * t.gaps();
    let widths = widths(bounds, avail, m.size, gutter, n);
    t.rows(m, p, &widths, gutter, sized, shape.header_rows)
}

/// A cell: its row, its first column and how many it spans, its bytes in the block's text.
#[derive(Clone, Copy)]
struct Cell {
    row: u32,
    col: u32,
    span: u32,
    s: usize,
    e: usize,
}

/// The cells of a table's text: rows a line each, cells parted by tabs, each spanning the
/// columns its shape says (one by default).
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

/// What the columns need: each column's least width and most, from the cells one column
/// wide; and what each spanning cell needs of its columns (first, end, least, most).
struct Bounds {
    lo: Vec<f32>,
    hi: Vec<f32>,
    spanning: Vec<(usize, usize, f32, f32)>,
}

/// Where the text of a cell may be divided to make its column narrower.
#[derive(Clone, Copy, PartialEq)]
enum Divide {
    /// At its spaces.
    Words,
    /// Wherever a line of text may end: at a hyphen in a compound, between Chinese characters.
    Lines,
    /// And at the hyphens its words take.
    Syllables,
}

/// What setting a table reads throughout.
struct Table<'a> {
    b: &'a Block,
    bi: u32,
    spans: &'a [(usize, usize, u8)],
    cells: &'a [Cell],
    n: usize,
    lang: Option<&'a Patterns>,
}

impl Table<'_> {
    /// The gaps between columns: one fewer than the columns.
    fn gaps(&self) -> f32 {
        (self.n as f32 - 1.0).max(0.0)
    }

    /// Each column's least width (its widest piece divided so) and most (its widest line as
    /// written, forced breaks kept), from the cells one column wide; spanning cells widen
    /// theirs afterwards.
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

    /// The width of the widest piece of `s..e`, divided so.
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
                // (a dash stays with the word before it, as in `items`)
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

    /// The gap between columns at `size` for columns `least` wide in all: an em, down to
    /// half of one if that lets whole words fit; none if even that does not.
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

    /// The text's own size if the table fits with its words whole, or divided where lines may
    /// end; else the largest it fits at, a whole px at a time down to 0.75 em; hyphenated, once
    /// already set a little smaller (0.85 em) and the hyphens then let it stay larger; past all
    /// that, words break where they must. Its gutter, its columns' bounds, and its measurer if
    /// not the text's own size.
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
                // at the last size, words break where they must, between half-em gutters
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

    /// Each table row as a paragraph, kept whole (and with the next while a header row).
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

    /// Each cell of row `r` broken in its columns' width: its place, width, lines and the
    /// byte its text starts at.
    fn cell_lines(
        &self,
        m: &mut Measurer,
        r: u32,
        p: &Params,
        widths: &[f32],
        x: &[f32],
        gutter: f32,
    ) -> Vec<(f32, f32, Vec<Line>, usize)> {
        let (em, n) = (m.size, self.n);
        let mut set = Vec::new();
        for &Cell { col: c, span, s, e, .. } in self.cells.iter().filter(|c| c.row == r) {
            let (c, span) = (c as usize, span as usize);
            // summed, not subtracted from positions: a word exactly as wide as its column
            // must not come out a hair wider than it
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

    /// A table row's lines laid out row by row of the grid: a rule above it (not the first),
    /// then each grid row's cells side by side, the first starting the row.
    fn grid(
        &self,
        r: u32,
        set: &[(f32, f32, Vec<Line>, usize)],
        cur: &mut U16Cursor,
        table_w: f32,
        sized: Option<u16>,
    ) -> Vec<PLine> {
        let bare = |x: f32, avail: f32, flags: u16| PLine {
            col: 0,
            row: 0,
            block: self.bi,
            s: 0,
            e: 0,
            x,
            avail,
            natural: 0.0,
            spaces: 0,
            flags,
        };
        let mut lines = Vec::new();
        let height = set.iter().map(|c| c.2.len()).max().unwrap_or(0).max(1);
        for line in 0..height {
            let mut grid_row: Vec<PLine> = Vec::new();
            if line == 0 && r > 0 {
                grid_row.push(bare(0.0, table_w, flag::RULE));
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
            // a grid row with no cell text in it still takes its row
            if grid_row.is_empty() {
                grid_row.push(bare(0.0, 0.0, flag::CELL));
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

/// The columns' widths in `avail`: their most if that fits, else shared between least and
/// most, else their least scaled down; each at least an em, or its even share; then a spanning cell
/// wider than its columns takes what room the table has left, spread over them, narrowest spans
/// first.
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
    // a column with nothing in it still takes a sliver, from what the wider ones have over it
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
        // (a hundredth over, so the sum of floats is not a hair short of the text)
        let add = (longest - have + 0.01).min(slack);
        if add > 0.0 {
            for w in &mut widths[c..e] {
                *w += add / (e - c) as f32;
            }
        }
    }
    widths
}
