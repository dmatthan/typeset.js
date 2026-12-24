//! Column filling: a section's paragraphs, broken into lines, poured into columns of
//! a fixed number of rows. All vertical space is whole rows, so every column bottom
//! lines up.

use crate::brk::{Shape, break_lines};
use crate::hyph::Patterns;
use crate::items::spans_of;
use crate::shape::{Measurer, Mono, Typo};
use typeset_model::utf16::U16Cursor;
use typeset_model::{Block, Image, Kind, Section, style};

#[derive(Clone, Copy, Debug)]
pub struct Params {
    /// Size, weights, spacing and axes.
    pub typo: Typo,
    /// Column width in px.
    pub measure: f32,
    /// Rows per column.
    pub rows: u32,
    /// Rows the chapter head takes at the top of a chapter's first column.
    pub head_rows: u32,
    /// Height of a row in px (images are fitted to whole rows).
    pub lh: f32,
    /// The renderer shapes each inline element on its own, so kerning does not cross a
    /// link's edge (WebKit; Chromium shapes across). Calibration finds out.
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
    /// The first line of a list's item: its mark hangs before it.
    pub const BULLET: u16 = 512;
    /// An image: `x`, `avail` and `natural` are its left, width and height in px, and
    /// `spaces` the rows it spans; the rows after it are `IMAGE_ROW` lines.
    pub const IMAGE: u16 = 1024;
    pub const IMAGE_ROW: u16 = 2048;
    /// A line of a table cell (set ragged at `x` within the cell's width).
    pub const CELL: u16 = 4096;
    /// On the same grid row as the line before it (the cells of a table row).
    pub const SAME_ROW: u16 = 8192;
    /// A table's rule: a hairline across `avail` at the top of its row.
    pub const RULE: u16 = 16384;
    /// Set at its own size, in `spaces` (sixteenths of a px) instead of a count of spaces:
    /// preformatted text (in the monospaced face), and the cells of a table set smaller to
    /// fit the measure.
    pub const SIZED: u16 = 32768;
}

/// One set line, positioned on the column grid.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PLine {
    pub col: u32,
    pub row: u32,
    /// Block index within the section.
    pub block: u32,
    /// UTF-16 range in the block text.
    pub s: u32,
    pub e: u32,
    /// Left offset and available width, px.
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
    /// The rows the chapter's head takes at the top of its first column (none for front
    /// matter): the text begins on the row after it.
    pub head_rows: u32,
}

/// Paragraph-level result before filling: lines plus the rules for placing them.
pub(crate) struct Para {
    pub(crate) lines: Vec<PLine>,
    pub(crate) space_before: u32,
    pub(crate) space_after: u32,
    pub(crate) keep_with_next: bool,
    /// Never split: a picture, a break, preformatted text, a table's row.
    pub(crate) whole: bool,
}

const EM_INDENT: f32 = 1.3;
/// Between a list item's mark and its text. Must match the CSS (`.bul`).
const MARK_GAP: f32 = 0.45;
const EM_QUOTE: f32 = 1.4;
const EM_VERSE: f32 = 1.2;
const EM_VERSE_HANG: f32 = 1.3;

/// A block's style spans, with `add` styles. When the renderer shapes each inline element
/// on its own (`Params::link_runs`: WebKit), spans are also cut at link edges, so text on
/// either side is measured apart, as it will be drawn (no kerning across the edge).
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

/// The styles of `s..e` of a text, counted from its start.
pub(crate) fn spans_within(spans: &[(usize, usize, u8)], s: usize, e: usize) -> Vec<(usize, usize, u8)> {
    spans_of(spans, s, e).iter().map(|&(a, z, st)| (a.max(s) - s, z.min(e) - s, st)).collect()
}

/// Lines from the line breaker placed in a block: at `x.0` the first, `x.1` the rest, their
/// UTF-16 range from `base` in its text, with `flags` (the first marked as the block's start,
/// a bullet only on it).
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
        // (what hangs is in the margins: the line's box reaches out to hold it)
        let (start, end) = l.hang;
        let (x, avail) = (x - start, measure - x + start + end);
        PLine { col: 0, row: 0, block, s, e, x, avail, natural: l.natural, spaces: l.spaces, flags: f }
    })
}

/// A line that holds no text: an image's further rows, a break's, a rule.
pub(crate) fn bare(block: u32, x: f32, avail: f32, flags: u16) -> PLine {
    PLine { col: 0, row: 0, block, s: 0, e: 0, x, avail, natural: 0.0, spaces: 0, flags }
}

/// An image fitted to the measure and to a column, rounded up to whole rows, centred: its
/// first row holds it (its size, and the rows it spans), the rest are kept for it.
fn set_image(b: &Block, bi: u32, images: &[Image], p: &Params) -> Para {
    // (a column of one row: the picture has it)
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

/// A break: two rows, the reader's mark on the first, or the rule its book draws between
/// them (at its width and place, drawn as a table's rule is, at the second's top).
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

/// Verse: each of its lines broken on its own, ragged and unhyphenated, indented, and hung
/// further where it wraps.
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

/// How far each list item is set in, px (0 for what is none): a step for each list it is in,
/// wide enough for the widest mark of that list, which hangs in it. All of them at most half
/// the measure.
fn list_indents(m: &mut Measurer, blocks: &[Block], p: &Params) -> Vec<f32> {
    let em = p.typo.size;
    let mut out = vec![0.0; blocks.len()];
    // stretches of blocks in one list, and how deep it is: each adds its step, and what is
    // deeper in it is a stretch of its own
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

/// Sets one section's paragraphs into lines (no columns yet).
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
    // (the house's indent: none after a head, a break or anything but a paragraph, or at the start)
    let mut no_indent = true;
    let indents = list_indents(m, &sec.blocks, p);
    for (bi, b) in sec.blocks.iter().enumerate() {
        let hung = indents[bi];
        let bi = bi as u32;
        // a block of text broken over the measure, at `x` (first line, the rest)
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
                no_indent = true;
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
            Kind::Attrib | Kind::Sign | Kind::Center => {
                let (add, f) = match b.kind {
                    Kind::Attrib => (0, flag::RIGHT),
                    Kind::Sign => (style::SMALLCAPS, flag::RIGHT),
                    // (centred as the publisher centred it; italic only where its text is)
                    _ => (0, flag::CENTER),
                };
                let spaced = u32::from(b.kind == Kind::Center);
                Para { space_before: spaced, space_after: spaced, ..text(m, add, (0.0, 0.0), (false, false), None, f) }
            }
            Kind::P | Kind::Q | Kind::Li => {
                // (a paragraph its book sets ragged apart from a justified text stays so)
                let justify = p.justify && !b.set.is_some_and(|s| s.ragged);
                // (its space above in whole rows: half a row or more is one)
                let above = b.set.map_or(0, |s| (s.above * em / p.lh).round() as u32);
                let (x1, x2, f) = match (b.kind, b.set) {
                    (Kind::Q, _) => (EM_QUOTE * em, EM_QUOTE * em, 0),
                    (Kind::Li, _) => (hung, hung, flag::BULLET),
                    // a paragraph as its book sets it
                    (_, Some(s)) => (s.indent * em, 0.0, 0),
                    // the house's: indented unless it follows a head, a break or the start
                    _ => (if no_indent { 0.0 } else { EM_INDENT * em }, 0.0, 0),
                };
                Para { space_before: above, ..text(m, 0, (x1, x2), (justify, p.hyphenate), lang, f) }
            }
        };
        no_indent = b.kind != Kind::P;
        // attribution belongs with its verse: move the verse's space after past it
        if b.kind == Kind::Attrib
            && let Some(prev) = out.last_mut()
            && prev.space_after > 0
        {
            para.space_after = prev.space_after;
            prev.space_after = 0;
            prev.keep_with_next = true;
        }
        if !para.lines.is_empty() {
            out.push(para);
        }
    }
    out
}

/// The rows a paragraph kept with the next needs: its own and two more, or, if that is
/// more, the space after it and all of a next kept whole, or what the next needs if it is
/// kept with its own. (Where all that is more than a column, two rows must do.)
fn with_next(paras: &[Para], rows: u32) -> u32 {
    let height = |p: &Para| p.lines.iter().filter(|l| l.flags & flag::SAME_ROW == 0).count() as u32;
    let mut need = 0;
    for (p, next) in paras.iter().zip(&paras[1..]) {
        need += height(p) + p.space_after.max(next.space_before);
        if need > rows {
            break;
        }
        if !next.keep_with_next {
            let all = height(next);
            need += if next.whole && all <= rows { all } else { all.min(2) };
            break;
        }
    }
    let least = height(&paras[0]) + 2;
    if need > rows { least } else { need.max(least) }
}

/// Pours paragraphs into columns.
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
            // a gap the head or column start already provides is not added again
            if !(head_rows > 0 && col == 0 && row == head_rows) {
                row += gap;
            }
        }
        if row >= rows {
            col += 1;
            row = 0;
        }
        // a group is the lines that share a grid row (a table row's cells); for prose, one line
        let mut groups: Vec<std::ops::Range<usize>> = Vec::new();
        for (j, l) in para.lines.iter().enumerate() {
            if l.flags & flag::SAME_ROW != 0 && !groups.is_empty() {
                groups.last_mut().unwrap().end = j + 1;
            } else {
                groups.push(j..j + 1);
            }
        }
        let total = groups.len() as u32;
        // kept whole only if it can be: taller than a column, it splits like prose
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
                // orphan: one line alone at a column foot moves on with the rest
                if k == 1 && row > 0 {
                    k = 0;
                }
                // widow: leave at least two lines for the next column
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

/// Sets a section's paragraphs and pours them into columns under a head of `head_rows`.
pub fn layout_section(
    m: &mut Measurer,
    mono: &mut Mono,
    sec: &Section,
    images: &[Image],
    p: &Params,
    lang: Option<&Patterns>,
    head_rows: u32,
) -> SectionLayout {
    let paras = set_paras(m, mono, sec, images, p, lang);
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

    /// The press as these tests set text: 19 px on rows of 28, `measure` wide.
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

    /// Words measured in Literata at `p`'s size.
    fn literata(p: &Params) -> Measurer {
        Measurer::new(&face(&["Literata.ttf"]), p.typo, "en")
    }

    /// A chapter of one block.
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

    /// A block of preformatted text set alone, in a measure of 400 px; the monospaced face
    /// it was set in, to measure with.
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
        // one size for the whole block: too long a line for any size wraps rather than shrinks past
        // 0.55 em
        let size = pre[0].spaces as f32 / 16.0;
        assert!(pre.iter().all(|l| l.spaces == pre[0].spaces));
        assert!((19.0 * 0.55..=19.0 * 0.82).contains(&size), "{size}");
        assert!(pre.iter().all(|l| l.natural <= l.avail), "{:?}", pre.iter().map(|l| l.natural).collect::<Vec<_>>());
        // the source lines and the blank one survive, and the long one wraps into several
        let u16s: Vec<u16> = text.encode_utf16().collect();
        let got: Vec<String> =
            pre.iter().map(|l| String::from_utf16(&u16s[l.s as usize..l.e as usize]).unwrap()).collect();
        assert_eq!(got[0], "  Lat.    Summer   Winter");
        assert_eq!(got[1], "");
        assert!(got.len() >= 5, "{got:?}");
        // wrapped at spaces (which go, as at any line's end), whole numbers kept, hung
        assert_eq!(got[3..].join(" ").trim_end(), "0123456789 ".repeat(20).trim_end());
        assert!(got[3..].iter().all(|l| l.trim_end().split(' ').all(|n| n == "0123456789")));
        assert!(pre[3].x == 0.0 && pre[4..].iter().all(|l| l.x > 0.0 && l.x + l.avail <= p.measure + 0.01));
        assert!(pre[0].flags & flag::FIRST != 0 && pre[1].flags & flag::FIRST == 0);
    }

    #[test]
    fn a_long_unbroken_preformatted_line_is_cut_in_few_measurements() {
        // minified code or base64: one line, no spaces, far wider than any measure. Each
        // piece's end is searched for, not walked back to a character at a time (which
        // shaped every prefix of the line: minutes, and a cache entry each)
        let text = "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo".repeat(400);
        let t = std::time::Instant::now();
        let (lay, _, mut mono) = preformatted(&text);
        assert!(t.elapsed().as_secs_f32() < 2.0, "{:?}", t.elapsed());
        let pre: Vec<&PLine> = lay.lines.iter().filter(|l| l.flags & flag::SIZED != 0).collect();
        // every piece fits, and is as long as fits: one more character would not
        assert!(pre.iter().all(|l| l.natural <= l.avail));
        let u16s: Vec<u16> = text.encode_utf16().collect();
        let size = pre[0].spaces as f32 / 16.0;
        for l in &pre[..pre.len() - 1] {
            let longer = String::from_utf16(&u16s[l.s as usize..l.e as usize + 1]).unwrap();
            assert!(mono.width(size, false, false, &longer).unwrap() > l.avail);
        }
        assert_eq!(pre.iter().map(|l| (l.e - l.s) as usize).sum::<usize>(), u16s.len());
    }

    /// A chapter of one table of `cols` columns (rows by '\n', cells by '\t').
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
        // six columns whose widest words fill more than the measure at 19 px, less at 15
        let row = "Temperature\tPressure\tHumidity\tVisibility\tDirection\tVelocity";
        let wide = table(&format!("{row}\n1\t2\t3\t4\t5\t6"), 6);
        let lay = layout_section(&mut m, &mut mono, &wide, &[], &p, None, 0);
        let cells: Vec<&PLine> = lay.lines.iter().filter(|l| l.flags & flag::CELL != 0 && l.e > l.s).collect();
        assert!(cells.iter().all(|l| l.flags & flag::SIZED != 0));
        let size = cells[0].spaces as f32 / 16.0;
        assert!(size < 19.0 && size >= (19.0f32 * 0.75).ceil() && size.fract() == 0.0, "{size}");
        // smaller, every word stays whole: twelve cells, twelve lines
        assert_eq!(cells.len(), 12);
        assert!(cells.iter().all(|l| l.natural <= l.avail + 0.01 && l.x + l.avail <= p.measure + 0.01));
        // a table that fits is set at the text's size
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
