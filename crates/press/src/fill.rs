//! Breaks a section's blocks into lines and places the lines in columns with a fixed number of
//! rows. All vertical space is a whole number of rows, so the lines of all columns are at the same
//! heights.

use crate::brk::{Shape, break_lines};
use crate::hyph::Patterns;
use crate::items::spans_of;
use crate::shape::{Measurer, Mono, Typo};
use typeset_model::utf16::U16Cursor;
use typeset_model::{Block, Image, Kind, Section, style};

#[derive(Clone, Copy, Debug)]
pub struct Params {
    /// Size, weights, spacing and font axes.
    pub typo: Typo,
    /// Column width in px.
    pub measure: f32,
    /// Rows in a column.
    pub rows: u32,
    /// Rows of the reader's own chapter head, at the top of the chapter's first column. The reader
    /// sets its own head if the book gives none.
    pub head_rows: u32,
    /// Row height in px. An image takes a whole number of rows.
    pub lh: f32,
    /// Whether the browser shapes each inline element on its own, so that there is no kerning
    /// across the edge of a link. WebKit does and Chromium does not. app/src/reader/calibrate.ts
    /// measures it.
    pub link_runs: bool,
    pub justify: bool,
    pub hyphenate: bool,
}

pub mod flag {
    pub const JUSTIFY: u16 = 1;
    pub const HYPH: u16 = 2;
    pub const RIGHT: u16 = 4;
    pub const CENTER: u16 = 8;
    pub const HEAD: u16 = 16;
    pub const BREAK: u16 = 128;
    /// First line of its block.
    pub const FIRST: u16 = 256;
    /// First line of a list item, whose marker is drawn before it.
    pub const BULLET: u16 = 512;
    /// The first row of an image. `x`, `avail` and `natural` are the left edge, width and height of
    /// the image in px, and `spaces` is the number of rows it takes. Its other rows are `IMAGE_ROW`
    /// lines.
    pub const IMAGE: u16 = 1024;
    pub const IMAGE_ROW: u16 = 2048;
    /// A line of a table cell, ragged right. `x` and `avail` are the left edge and width of the
    /// cell.
    pub const CELL: u16 = 4096;
    /// On the same row of the grid as the line before it. The cells of a table row are set like
    /// this.
    pub const SAME_ROW: u16 = 8192;
    /// A hairline at the top of its row, `avail` px wide: between the rows of a table, or the rule
    /// that a book draws as a section break.
    pub const RULE: u16 = 16384;
    /// The line has its own type size, and `spaces` is that size in sixteenths of a px instead of
    /// the number of spaces. Used for preformatted text, which is in the monospaced face, and for a
    /// table that is set smaller to fit the measure.
    pub const SIZED: u16 = 32768;
}

/// A line with its place on the grid of columns and rows.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PLine {
    pub col: u32,
    pub row: u32,
    /// Index of the block in the section.
    pub block: u32,
    /// UTF-16 range in the block's text.
    pub s: u32,
    pub e: u32,
    /// Left edge and available width, in px.
    pub x: f32,
    pub avail: f32,
    pub natural: f32,
    pub spaces: u16,
    pub flags: u16,
}

#[derive(Clone, Debug, Default)]
pub struct SectionLayout {
    pub cols: u32,
    pub lines: Vec<PLine>,
    /// The rows that the chapter's head takes at the top of the first column, 0 for front matter.
    /// The text starts on the next row.
    pub head_rows: u32,
}

/// The lines of a paragraph, and the rules for placing them in columns. The spaces are in rows.
pub(crate) struct Para {
    pub(crate) lines: Vec<PLine>,
    pub(crate) space_before: u32,
    pub(crate) space_after: u32,
    pub(crate) keep_with_next: bool,
    /// The paragraph is kept in one column if it fits in one: a picture, a section break,
    /// preformatted text, a row of a table.
    pub(crate) whole: bool,
}

impl Para {
    /// The rows that the lines take. The cells of one row of a table share it.
    fn height(&self) -> u32 {
        self.lines.iter().filter(|l| l.flags & flag::SAME_ROW == 0).count() as u32
    }
    /// The empty rows between this paragraph and the next.
    fn gap(&self, next: &Para) -> u32 {
        self.space_after.max(next.space_before)
    }
    fn is_picture(&self) -> bool {
        self.lines.first().is_some_and(|l| l.flags & flag::IMAGE != 0)
    }
}

const EM_INDENT: f32 = 1.3;
/// The gap between a list item's marker and its text, in em. Must match the CSS (`.bul`).
const MARK_GAP: f32 = 0.45;
const EM_QUOTE: f32 = 1.4;
const EM_VERSE: f32 = 1.2;
const EM_VERSE_HANG: f32 = 1.3;

/// A block's style spans, with the `add` styles added to each. With `link_runs`, spans are also cut
/// at the edges of links, so that the text on the two sides is measured separately, as the browser
/// draws it (see `Params::link_runs`).
pub(crate) fn spans_with(b: &typeset_model::Block, add: u8, link_runs: bool) -> Vec<(usize, usize, u8)> {
    let mut out: Vec<(usize, usize, u8)> = b.spans().map(|(s, e, st)| (s, e, st | add)).collect();
    if link_runs && !b.links.is_empty() {
        let mut cuts: Vec<usize> = b.links.iter().flat_map(|l| [l.start as usize, l.end as usize]).collect();
        cuts.sort_unstable();
        cuts.dedup();
        let mut split = Vec::with_capacity(out.len() + cuts.len());
        for (s, e, st) in out {
            let mut a = s;
            for &c in cuts.iter().filter(|&&c| c > s && c < e) {
                split.push((a, c, st));
                a = c;
            }
            split.push((a, e, st));
        }
        out = split;
    }
    out
}

/// The spans of `s..e`, with offsets from `s`.
pub(crate) fn spans_within(spans: &[(usize, usize, u8)], s: usize, e: usize) -> Vec<(usize, usize, u8)> {
    spans_of(spans, s, e).iter().map(|&(a, z, st)| (a.max(s) - s, z.min(e) - s, st)).collect()
}

/// The breaker's lines as lines of a block. The first is at `x.0` and the others at `x.1`. `base`
/// is the offset in the block at which the broken text starts. All lines get `flags`, except that
/// only the first line of the block keeps `BULLET`. That line also gets `FIRST`.
fn place_lines(
    lines: Vec<crate::brk::Line>,
    cur: &mut U16Cursor,
    base: usize,
    x: (f32, f32),
    flags: u16,
    block: u32,
    measure: f32,
) -> impl Iterator<Item = PLine> {
    lines.into_iter().enumerate().map(move |(i, l)| {
        let x = if i == 0 { x.0 } else { x.1 };
        let mut f = flags;
        if l.justify {
            f |= flag::JUSTIFY;
        }
        if l.hyph {
            f |= flag::HYPH;
        }
        if i == 0 && base == 0 {
            f |= flag::FIRST;
        } else {
            f &= !flag::BULLET;
        }
        let (s, e) = (cur.at(base + l.s as usize), cur.at(base + l.e as usize));
        // The line's box is widened by what hangs at its two ends.
        let (start, end) = l.hang;
        let (x, avail) = (x - start, measure - x + start + end);
        PLine { col: 0, row: 0, block, s, e, x, avail, natural: l.natural, spaces: l.spaces, flags: f }
    })
}

/// A line without text: a row of an image after the first, a section break, or a rule.
pub(crate) fn bare(block: u32, x: f32, avail: f32, flags: u16) -> PLine {
    PLine { col: 0, row: 0, block, s: 0, e: 0, x, avail, natural: 0.0, spaces: 0, flags }
}

/// An image, centred, and scaled down if it is larger than the measure or the column. Its height is
/// rounded up to whole rows. The first line has the size of the image and its number of rows, and
/// the other lines reserve those rows. `fit_pictures` may scale it down further.
fn set_image(b: &Block, bi: u32, images: &[Image], p: &Params) -> Para {
    // The greatest height in rows: one fewer than the column has, and at least one.
    let most = p.rows.max(2) - 1;
    let (iw, ih) = b
        .image
        .and_then(|i| images.get(i as usize))
        .filter(|i| i.w > 0 && i.h > 0)
        .map(|i| (i.w as f32, i.h as f32))
        .unwrap_or((p.measure, p.measure * 0.6));
    let mut w = iw.min(p.measure);
    let mut h = w * ih / iw;
    let max_h = most as f32 * p.lh;
    if h > max_h {
        h = max_h;
        w = h * iw / ih;
    }
    let span = ((h / p.lh).ceil() as u32).clamp(1, most);
    let first = PLine {
        col: 0,
        row: 0,
        block: bi,
        s: 0,
        e: 0,
        x: ((p.measure - w) / 2.0).max(0.0),
        avail: w,
        natural: h,
        spaces: span as u16,
        flags: flag::IMAGE | flag::FIRST,
    };
    let lines = std::iter::once(first).chain((1..span).map(|_| bare(bi, 0.0, p.measure, flag::IMAGE_ROW))).collect();
    Para { lines, space_before: 1, space_after: 1, keep_with_next: false, whole: true }
}

/// A section break, which takes two rows. The reader's own mark is on the first. If the book draws
/// a rule instead, it is at the top of the second, with the width and alignment that the book
/// gives.
fn set_break(b: &Block, bi: u32, p: &Params) -> Para {
    let lines = match b.rule {
        Some(r) => {
            let w = (r.width * p.measure).round();
            let x = match r.align {
                1 => ((p.measure - w) / 2.0).round(),
                2 => p.measure - w,
                _ => 0.0,
            };
            vec![bare(bi, 0.0, p.measure, flag::BREAK), bare(bi, x, w, flag::RULE)]
        }
        None => vec![
            bare(bi, 0.0, p.measure, flag::BREAK | flag::CENTER | flag::FIRST),
            bare(bi, 0.0, p.measure, flag::BREAK),
        ],
    };
    Para { lines, space_before: 0, space_after: 0, keep_with_next: false, whole: true }
}

/// Verse. Each of its lines is broken separately, ragged right and without hyphenation. The lines
/// are indented, and where one wraps, its continuation is indented further.
fn set_verse(m: &mut Measurer, b: &Block, bi: u32, p: &Params) -> Para {
    let em = p.typo.size;
    let (x1, x2) = (EM_VERSE * em, (EM_VERSE + EM_VERSE_HANG) * em);
    let sh = Shape {
        first: p.measure - x1,
        rest: p.measure - x2,
        justify: false,
        hyphenate: false,
        hang: false,
        mark: false,
    };
    let spans = spans_with(b, 0, p.link_runs);
    let mut lines = Vec::new();
    let mut cur = U16Cursor::new(&b.text);
    let mut base = 0usize;
    for line in b.text.split('\n') {
        let broken = break_lines(m, line, &spans_within(&spans, base, base + line.len()), &sh, None);
        lines.extend(place_lines(broken, &mut cur, base, (x1, x2), 0, bi, p.measure));
        base += line.len() + 1;
    }
    Para { lines, space_before: 1, space_after: 1, keep_with_next: false, whole: false }
}

/// The indent of each block in px, which is 0 for a block that is not a list item. An item is
/// indented by one step for each list it is in. The step is the width of the list's widest marker
/// plus the gap after it, and at least `EM_INDENT`. The total is at most half the measure.
fn list_indents(m: &mut Measurer, blocks: &[Block], p: &Params) -> Vec<f32> {
    let em = p.typo.size;
    let mut out = vec![0.0; blocks.len()];
    // A stack of ranges of blocks, each with a depth. Every run of items at that depth or deeper is
    // indented by one step. A run with deeper items is pushed again for the next depth.
    let depth = |b: &Block| (b.kind == Kind::Li).then(|| b.listed().0);
    let mut lists: Vec<(std::ops::Range<usize>, u8)> = vec![(0..blocks.len(), 0)];
    while let Some((range, at)) = lists.pop() {
        let mut i = range.start;
        while i < range.end {
            let inside = |j: usize| depth(&blocks[j]).is_some_and(|d| d >= at);
            if !inside(i) {
                i += 1;
                continue;
            }
            let end = (i..range.end).find(|&j| !inside(j)).unwrap_or(range.end);
            let its_own = (i..end).filter(|&j| depth(&blocks[j]) == Some(at));
            let widest = its_own.map(|j| m.width(blocks[j].listed().1, 0)).fold(0.0, f32::max);
            for x in &mut out[i..end] {
                *x += (widest + MARK_GAP * em).max(EM_INDENT * em);
            }
            if (i..end).any(|j| depth(&blocks[j]) > Some(at)) {
                lists.push((i..end, at + 1));
            }
            i = end;
        }
    }
    for x in &mut out {
        *x = x.min(p.measure / 2.0);
    }
    out
}

/// Breaks the blocks of a section into lines, without placing them in columns.
fn set_paras(
    m: &mut Measurer,
    mono: &mut Mono,
    sec: &Section,
    images: &[Image],
    p: &Params,
    lang: Option<&Patterns>,
) -> Vec<Para> {
    let em = p.typo.size;
    let mut out: Vec<Para> = Vec::with_capacity(sec.blocks.len());
    // The kind of the block before.
    let mut before = None;
    // Whether the block before is one that a caption can belong to, or a caption of one.
    let mut captioned = false;
    let indents = list_indents(m, &sec.blocks, p);
    for (bi, b) in sec.blocks.iter().enumerate() {
        let hung = indents[bi];
        let bi = bi as u32;
        // Breaks the block's text. `x` is the indent of the first line and of the other lines.
        let text = |m: &mut Measurer, add: u8, x: (f32, f32), sh: (bool, bool), lang: Option<&Patterns>, flags: u16| {
            let (justify, hyphenate) = sh;
            let sh = Shape {
                first: p.measure - x.0,
                rest: p.measure - x.1,
                justify,
                hyphenate,
                hang: matches!(b.kind, Kind::P | Kind::Q | Kind::Li),
                mark: flags & flag::BULLET != 0,
            };
            let lines = break_lines(m, &b.text, &spans_with(b, add, p.link_runs), &sh, lang);
            Para {
                lines: place_lines(lines, &mut U16Cursor::new(&b.text), 0, x, flags, bi, p.measure).collect(),
                space_before: 0,
                space_after: 0,
                keep_with_next: false,
                whole: false,
            }
        };
        let mut para = match b.kind {
            Kind::Pre => crate::pre::set_pre(m, mono, b, bi, p),
            Kind::Table => {
                let mut rows = crate::table::set_table(m, b, bi, p, lang);
                if let Some(first) = rows.first_mut() {
                    first.space_before = 1;
                }
                if let Some(last) = rows.last_mut() {
                    last.space_after = 1;
                }
                out.extend(rows);
                before = Some(b.kind);
                captioned = true;
                continue;
            }
            Kind::Image => set_image(b, bi, images, p),
            Kind::Break => set_break(b, bi, p),
            Kind::Verse => set_verse(m, b, bi, p),
            Kind::H => Para {
                space_before: 1,
                keep_with_next: true,
                ..text(m, style::BOLD, (0.0, 0.0), (false, false), None, flag::HEAD)
            },
            Kind::Attrib | Kind::Sign | Kind::Center | Kind::Caption => {
                let (add, f) = match b.kind {
                    Kind::Attrib => (0, flag::RIGHT),
                    Kind::Sign => (style::SMALLCAPS, flag::RIGHT),
                    // Centred text has only the styles that the book gives it.
                    _ => (0, flag::CENTER),
                };
                let spaced = u32::from(matches!(b.kind, Kind::Center | Kind::Caption));
                Para { space_before: spaced, space_after: spaced, ..text(m, add, (0.0, 0.0), (false, false), None, f) }
            }
            Kind::P | Kind::Q | Kind::Li => {
                // A paragraph that the book sets ragged in a justified text stays ragged.
                let justify = p.justify && !b.set.is_some_and(|s| s.ragged);
                // The space above is rounded to whole rows, so half a row becomes one.
                let above = b.set.map_or(0, |s| (s.above * em / p.lh).round() as u32);
                // The indent that the book gives. If it gives none, the reader indents a paragraph
                // that follows another of the same kind.
                let own = if before == Some(b.kind) { EM_INDENT } else { 0.0 };
                let indent = b.set.map_or(own, |s| s.indent) * em;
                // A negative indent is a hanging one: all lines but the first are indented by it,
                // up to half the measure.
                let (first, rest) = (indent.max(0.0), (-indent).clamp(0.0, p.measure / 2.0));
                let (x1, x2, f) = match b.kind {
                    Kind::Q => (EM_QUOTE * em + first, EM_QUOTE * em + rest, 0),
                    Kind::Li => (hung, hung, flag::BULLET),
                    _ => (first, rest, 0),
                };
                Para { space_before: above, ..text(m, 0, (x1, x2), (justify, p.hyphenate), lang, f) }
            }
        };
        before = Some(b.kind);
        // An attribution is kept with the verse before it, and the space after the verse is moved
        // to after the attribution.
        if b.kind == Kind::Attrib
            && let Some(prev) = out.last_mut()
            && prev.space_after > 0
        {
            para.space_after = prev.space_after;
            prev.space_after = 0;
            prev.keep_with_next = true;
        }
        // A caption is kept with the picture, table or listing above it, or else with the next
        // block.
        if b.kind == Kind::Caption {
            para.whole = true;
            match out.last_mut() {
                Some(prev) if captioned => prev.keep_with_next = true,
                _ => para.keep_with_next = true,
            }
        }
        captioned = matches!(b.kind, Kind::Image | Kind::Pre) || (captioned && b.kind == Kind::Caption);
        if !para.lines.is_empty() {
            out.push(para);
        }
    }
    out
}

/// Scales down each picture that leaves too little room in its column for what is kept with it: a
/// heading above it, its captions, and the chapter's head if they are directly below that. The
/// picture keeps at least half the column. If that is not enough, it is placed without the
/// chapter's head, and if that is not enough either, it keeps its size and its captions are split.
fn fit_pictures(paras: &mut [Para], p: &Params, head_rows: u32) {
    let rows = p.rows.max(1);
    let mut start = 0;
    while start < paras.len() {
        let kept = paras[start..].iter().take_while(|x| x.keep_with_next).count();
        let end = (start + kept + 1).min(paras.len());
        let group = &mut paras[start..end];
        let head = if start == 0 { head_rows } else { 0 };
        start = end;
        let Some(i) = group.iter().position(Para::is_picture) else { continue };
        let height = group[i].height();
        let others = group.iter().map(Para::height).sum::<u32>() - height
            + group.windows(2).map(|w| w[0].gap(&w[1])).sum::<u32>();
        let room = [head + others, others]
            .map(|taken| rows.saturating_sub(taken))
            .into_iter()
            .find(|&room| height <= room || room * 2 >= rows);
        match room {
            Some(room) if height > room => {
                let lines = &mut group[i].lines;
                let first = &mut lines[0];
                let h = room as f32 * p.lh;
                first.avail *= h / first.natural;
                first.natural = h;
                first.x = ((p.measure - first.avail) / 2.0).max(0.0);
                first.spaces = room as u16;
                lines.truncate(room as usize);
            }
            Some(_) => {}
            None => group[i + 1..].iter_mut().for_each(|caption| caption.whole = false),
        }
    }
}

/// The rows needed to keep the first paragraph with the next one: its height, the space between
/// them, and two rows of the next, or all rows of a next that is not split. If the next is itself
/// kept with the one after it, that one is counted in the same way. The result is at least the
/// first paragraph's height plus two rows. If the total is more than a column has, the result is
/// that minimum.
fn with_next(paras: &[Para], rows: u32) -> u32 {
    let mut need = 0;
    for (p, next) in paras.iter().zip(&paras[1..]) {
        need += p.height() + p.gap(next);
        if need > rows {
            break;
        }
        if !next.keep_with_next {
            let all = next.height();
            need += if next.whole && all <= rows { all } else { all.min(2) };
            break;
        }
    }
    let least = paras[0].height() + 2;
    if need > rows { least } else { need.max(least) }
}

/// Places paragraphs in columns.
fn pour(paras: Vec<Para>, p: &Params, head_rows: u32) -> SectionLayout {
    let rows = p.rows.max(1);
    let mut col = 0u32;
    let mut row = head_rows;
    let mut lines: Vec<PLine> = Vec::with_capacity(paras.iter().map(|x| x.lines.len()).sum());
    let mut pending_after = 0u32;
    let n = paras.len();
    for (i, para) in paras.iter().enumerate() {
        let gap = para.space_before.max(pending_after);
        pending_after = para.space_after;
        if row > 0 && gap > 0 {
            // The space above a paragraph is dropped at the top of a column and directly below the
            // head.
            if !(head_rows > 0 && col == 0 && row == head_rows) {
                row += gap;
            }
        }
        if row >= rows {
            col += 1;
            row = 0;
        }
        // A group is the lines on one row of the grid: the cells of a table row, or one line of
        // prose.
        let mut groups: Vec<std::ops::Range<usize>> = Vec::new();
        for (j, l) in para.lines.iter().enumerate() {
            if l.flags & flag::SAME_ROW != 0 && !groups.is_empty() {
                groups.last_mut().unwrap().end = j + 1;
            } else {
                groups.push(j..j + 1);
            }
        }
        let total = groups.len() as u32;
        // A paragraph taller than a column is split, even if it would otherwise be kept whole.
        let whole = para.whole && total <= rows;
        let rem = rows - row;
        if whole && total > rem {
            col += 1;
            row = 0;
        }
        if para.keep_with_next && i + 1 < n && with_next(&paras[i..], rows) > rows - row && row > 0 {
            col += 1;
            row = 0;
        }
        let mut left = groups.as_slice();
        while !left.is_empty() {
            let rem = (rows - row) as usize;
            let mut k = left.len().min(rem);
            if k < left.len() {
                // No orphans: if only the first line fits at the foot of a column, it moves to the
                // next column.
                if k == 1 && row > 0 {
                    k = 0;
                }
                // No widows: the last line does not go to the next column alone, unless only two
                // lines fit in this one.
                if left.len() - k == 1 && k >= 3 {
                    k -= 1;
                }
            }
            for g in &left[..k] {
                for l in &para.lines[g.clone()] {
                    let mut l = *l;
                    l.col = col;
                    l.row = row;
                    lines.push(l);
                }
                row += 1;
            }
            left = &left[k..];
            if !left.is_empty() || row >= rows {
                col += 1;
                row = 0;
            }
        }
    }
    let cols = if row == 0 && col > 0 { col } else { col + 1 };
    SectionLayout { cols: cols.max(1), lines, head_rows }
}

/// Breaks a section into lines and places them in columns, below a head of `head_rows` rows.
pub fn layout_section(
    m: &mut Measurer,
    mono: &mut Mono,
    sec: &Section,
    images: &[Image],
    p: &Params,
    lang: Option<&Patterns>,
    head_rows: u32,
) -> SectionLayout {
    let mut paras = set_paras(m, mono, sec, images, p, lang);
    fit_pictures(&mut paras, p, head_rows);
    pour(paras, p, head_rows)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::shape::Typeface;
    use typeset_model::{Block, Section, SectionKind};

    fn face(files: &[&str]) -> Typeface {
        let d = concat!(env!("CARGO_MANIFEST_DIR"), "/../../assets/fonts/");
        Typeface::single(files.iter().map(|f| std::fs::read(format!("{d}{f}")).unwrap()).collect()).unwrap()
    }

    /// The parameters of these tests: type of 19 px on rows of 28 px, at the given measure.
    fn params(measure: f32) -> Params {
        Params {
            typo: Typo::plain(19.0, false),
            measure,
            rows: 30,
            head_rows: 0,
            lh: 28.0,
            link_runs: false,
            justify: true,
            hyphenate: true,
        }
    }

    /// A measurer with Literata at the size in `p`.
    fn literata(p: &Params) -> Measurer {
        Measurer::new(&face(&["Literata.ttf"]), p.typo, "en")
    }

    /// A chapter with one block.
    fn alone(block: Block) -> Section {
        Section {
            kind: SectionKind::Chapter,
            part: String::new(),
            label: String::new(),
            num: String::new(),
            title: String::new(),
            blocks: vec![block],
            head: None,
        }
    }

    /// The layout of a block of preformatted text on its own, at a measure of 400 px. Also returns
    /// the parameters and the monospaced face, to measure with.
    fn preformatted(text: &str) -> (SectionLayout, Params, Mono) {
        let p = params(400.0);
        let mut mono = Mono::new(Some(face(&["JetBrainsMono.ttf"])));
        (
            layout_section(
                &mut literata(&p),
                &mut mono,
                &alone(Block::new(1, Kind::Pre, text.into(), vec![])),
                &[],
                &p,
                None,
                0,
            ),
            p,
            mono,
        )
    }

    #[test]
    fn preformatted_lines_keep_their_spaces_and_fit() {
        let text = "  Lat.    Summer   Winter\n\n  50 N      15.2     3.1\n".to_string() + &"0123456789 ".repeat(20);
        let (lay, p, _) = preformatted(&text);
        let pre: Vec<&PLine> = lay.lines.iter().filter(|l| l.flags & flag::SIZED != 0).collect();
        // The whole block has one size. The long line wraps, because the size does not go below
        // 0.55 em.
        let size = pre[0].spaces as f32 / 16.0;
        assert!(pre.iter().all(|l| l.spaces == pre[0].spaces));
        assert!((19.0 * 0.55..=19.0 * 0.82).contains(&size), "{size}");
        assert!(pre.iter().all(|l| l.natural <= l.avail), "{:?}", pre.iter().map(|l| l.natural).collect::<Vec<_>>());
        // Each source line is there, the empty one too, and the long one takes several lines.
        let u16s: Vec<u16> = text.encode_utf16().collect();
        let got: Vec<String> =
            pre.iter().map(|l| String::from_utf16(&u16s[l.s as usize..l.e as usize]).unwrap()).collect();
        assert_eq!(got[0], "  Lat.    Summer   Winter");
        assert_eq!(got[1], "");
        assert!(got.len() >= 5, "{got:?}");
        // The long line wraps at its spaces, which are dropped at the end of a line. No number is
        // divided, and the lines after the first are indented.
        assert_eq!(got[3..].join(" ").trim_end(), "0123456789 ".repeat(20).trim_end());
        assert!(got[3..].iter().all(|l| l.trim_end().split(' ').all(|n| n == "0123456789")));
        assert!(pre[3].x == 0.0 && pre[4..].iter().all(|l| l.x > 0.0 && l.x + l.avail <= p.measure + 0.01));
        assert!(pre[0].flags & flag::FIRST != 0 && pre[1].flags & flag::FIRST == 0);
    }

    #[test]
    fn a_long_unbroken_preformatted_line_is_cut_in_few_measurements() {
        // Minified code or base64: one line without spaces, far wider than any measure. The end of
        // each piece is found by a search. Going back one character at a time would shape every
        // prefix of the line, which takes minutes, and cache each of them.
        let text = "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo".repeat(400);
        let t = std::time::Instant::now();
        let (lay, _, mut mono) = preformatted(&text);
        assert!(t.elapsed().as_secs_f32() < 2.0, "{:?}", t.elapsed());
        let pre: Vec<&PLine> = lay.lines.iter().filter(|l| l.flags & flag::SIZED != 0).collect();
        // Every piece fits, and with one more character it would not.
        assert!(pre.iter().all(|l| l.natural <= l.avail));
        let u16s: Vec<u16> = text.encode_utf16().collect();
        let size = pre[0].spaces as f32 / 16.0;
        for l in &pre[..pre.len() - 1] {
            let longer = String::from_utf16(&u16s[l.s as usize..l.e as usize + 1]).unwrap();
            assert!(mono.width(size, false, false, &longer).unwrap() > l.avail);
        }
        assert_eq!(pre.iter().map(|l| (l.e - l.s) as usize).sum::<usize>(), u16s.len());
    }

    /// A chapter with one table of `cols` columns. In `text`, '\n' separates rows and '\t' cells.
    fn table(text: &str, cols: u32) -> Section {
        alone(Block {
            table: Some(typeset_model::TableShape { cols, header_rows: 0, spans: vec![] }),
            ..Block::new(1, Kind::Table, text.into(), vec![])
        })
    }

    #[test]
    fn a_table_too_wide_for_the_measure_is_set_smaller_before_its_words_break() {
        let p = params(560.0);
        let mut m = literata(&p);
        let mut mono = Mono::default();
        // The widest words of the six columns are together wider than the measure at 19 px, but not
        // at 15 px.
        let row = "Temperature\tPressure\tHumidity\tVisibility\tDirection\tVelocity";
        let wide = table(&format!("{row}\n1\t2\t3\t4\t5\t6"), 6);
        let lay = layout_section(&mut m, &mut mono, &wide, &[], &p, None, 0);
        let cells: Vec<&PLine> = lay.lines.iter().filter(|l| l.flags & flag::CELL != 0 && l.e > l.s).collect();
        assert!(cells.iter().all(|l| l.flags & flag::SIZED != 0));
        let size = cells[0].spaces as f32 / 16.0;
        assert!(size < 19.0 && size >= (19.0f32 * 0.75).ceil() && size.fract() == 0.0, "{size}");
        // At the smaller size no word is broken: twelve cells give twelve lines.
        assert_eq!(cells.len(), 12);
        assert!(cells.iter().all(|l| l.natural <= l.avail + 0.01 && l.x + l.avail <= p.measure + 0.01));
        // A table that fits is set at the size of the text.
        let narrow = table("One\tTwo\nThree\tFour", 2);
        let lay = layout_section(&mut m, &mut mono, &narrow, &[], &p, None, 0);
        assert!(lay.lines.iter().all(|l| l.flags & flag::SIZED == 0));
    }

    #[test]
    fn a_spanning_cell_widens_its_columns_into_the_room_left() {
        let p = params(560.0);
        let mut m = literata(&p);
        let mut sec = table("1.0\t2.0\t3.0\nA spanning cell of some length\t4.0", 3);
        sec.blocks[0].table.as_mut().unwrap().spans = vec![1, 1, 1, 2, 1];
        let lay = layout_section(&mut m, &mut Mono::default(), &sec, &[], &p, None, 0);
        let text = &sec.blocks[0].text;
        let start = text.find("A spanning").unwrap() as u32;
        let lines: Vec<&PLine> =
            lay.lines.iter().filter(|l| l.flags & flag::CELL != 0 && l.s >= start && l.s < start + 30).collect();
        assert_eq!(lines.len(), 1, "the spanning cell on one line");
        assert!(lines[0].natural <= lines[0].avail);
    }
}
