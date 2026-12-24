//! Typesetting: sets a book's text into lines and columns.
//!
//! The result is a compact binary table (see [`encode`]), which the reader reads as typed arrays
//! without copying it.

mod brk;
pub mod fill;
mod hang;
pub mod hyph;
mod items;
mod pre;
pub mod shape;
mod table;

pub use fill::{PLine, Params, SectionLayout, flag};
pub use shape::{Family, Ruler, Typeface, Typo, ignorable};
use typeset_model::{Book, Head, SectionKind};

/// The line height of a chapter head, as a factor of each line's size. app/src/styles/reader.css
/// has the same number, which scripts/rules.mjs checks.
pub const HEAD_LEADING: f32 = 1.2;

pub struct Press {
    tf: Typeface,
    measurer: Option<(String, shape::Measurer)>,
    mono: shape::Mono,
}

impl Press {
    pub fn new(tf: Typeface) -> Press {
        Press { tf, measurer: None, mono: shape::Mono::default() }
    }

    /// Sets the monospaced face, which is used for preformatted text and for code within a
    /// sentence.
    pub fn with_mono(mut self, mono: Option<Typeface>) -> Press {
        self.tf.mono = mono.as_ref().map(|m| m.families.clone()).unwrap_or_default();
        self.mono = shape::Mono::new(mono);
        self
    }

    /// Lays out one section. `hyph` has the hyphenation patterns of the book's language, if there
    /// are any.
    pub fn section(&mut self, book: &Book, index: usize, p: &Params, hyph: Option<&hyph::Patterns>) -> SectionLayout {
        let lang = hyph;
        let blang = &book.meta.lang;
        let stale = self.measurer.as_ref().is_none_or(|(l, m)| m.typo != p.typo || l != blang);
        if stale {
            self.measurer = Some((blang.to_string(), shape::Measurer::new(&self.tf, p.typo, blang)));
        }
        let sec = &book.sections[index];
        // The rows of the chapter head: those of the book's own head, or `p.head_rows` for the
        // reader's, if the book has none (Word, Markdown). A head leaves at least two rows for text
        // below it. In a column of fewer than four rows it gets two rows, and if they fill the
        // column the text starts in the next one.
        let head_rows = match (sec.kind, &sec.head) {
            (SectionKind::Front, _) => 0,
            (_, Some(h)) => self.head_rows(h, p, blang),
            (_, None) => p.head_rows,
        }
        .min(p.rows.max(4) - 2);
        let m = &mut self.measurer.as_mut().unwrap().1;
        fill::layout_section(m, &mut self.mono, sec, &book.images, p, lang, head_rows)
    }

    /// The rows taken by a book's own head. Its lines are broken as the browser breaks them, each
    /// at its own size and in the regular weight, with the line height `HEAD_LEADING`. The space
    /// above and below is added, and the sum is rounded up to whole rows.
    fn head_rows(&self, h: &Head, p: &Params, lang: &str) -> u32 {
        let mut px = (h.above + h.below) * p.typo.size;
        for l in &h.lines {
            let size = p.typo.size * l.size;
            let typo = Typo { size, wght: shape::BODY_WGHT, ls: 0.0, ws: 0.0, ..p.typo };
            let mut m = shape::Measurer::new(&self.tf, typo, lang);
            let spans: Vec<_> = l.block.spans().collect();
            px += brk::count_lines(&mut m, &l.block.text, &spans, p.measure) as f32 * size * HEAD_LEADING;
        }
        (px / p.lh).ceil() as u32
    }

    /// The widths of sample strings in body text, which app/src/reader/calibrate.ts compares with
    /// the browser's: exact, rounded to whole px, and rounded to 1/60 px.
    pub fn probe(&mut self, typo: &Typo, texts: &[&str]) -> Vec<(f32, f32, f32)> {
        let mut exact = shape::Measurer::new(&self.tf, Typo { round: false, app_units: false, ..*typo }, "en");
        let mut rounded = shape::Measurer::new(&self.tf, Typo { round: true, app_units: false, ..*typo }, "en");
        let mut sixtieths = shape::Measurer::new(&self.tf, Typo { round: false, app_units: true, ..*typo }, "en");
        // The strings are measured word by word, as in a layout, and the kerning across spaces is
        // added.
        let w = |m: &mut shape::Measurer, t: &str| -> f32 {
            let words: Vec<&str> = t.split(' ').collect();
            let mut w = words.iter().map(|x| m.width(x, 0)).sum::<f32>() + (words.len() - 1) as f32 * m.width(" ", 0);
            for p in words.windows(2) {
                if let (Some(l), Some(r)) = (p[0].chars().last(), p[1].chars().next()) {
                    w += m.space_kern(l, 0, 0, r, 0);
                }
            }
            w
        };
        texts.iter().map(|t| (w(&mut exact, t), w(&mut rounded, t), w(&mut sixtieths, t))).collect()
    }

    /// Lays out every section, in order.
    pub fn book(&mut self, book: &Book, p: &Params, hyph: Option<&hyph::Patterns>) -> Vec<SectionLayout> {
        (0..book.sections.len()).map(|i| self.section(book, i, p, hyph)).collect()
    }
}

/// The number of 32-bit words per line in the encoded table.
pub const FIELDS: usize = 9;

/// Encodes layouts as little-endian 32-bit words: `[n_sections, (index, cols, n_lines, head_rows) ×
/// n_sections, lines…]`. Each line is `col, row, block, s, e, flags | spaces << 16` as u32, then
/// `x, avail, natural` as f32.
pub fn encode(layouts: &[(u32, &SectionLayout)]) -> Vec<u8> {
    let n_lines: usize = layouts.iter().map(|(_, l)| l.lines.len()).sum();
    let mut out: Vec<u8> = Vec::with_capacity(4 * (1 + 4 * layouts.len() + FIELDS * n_lines));
    let mut put = |v: u32| out.extend_from_slice(&v.to_le_bytes());
    put(layouts.len() as u32);
    for (idx, l) in layouts {
        put(*idx);
        put(l.cols);
        put(l.lines.len() as u32);
        put(l.head_rows);
    }
    for (_, l) in layouts {
        for ln in &l.lines {
            put(ln.col);
            put(ln.row);
            put(ln.block);
            put(ln.s);
            put(ln.e);
            put(ln.flags as u32 | (ln.spaces as u32) << 16);
            put(ln.x.to_bits());
            put(ln.avail.to_bits());
            put(ln.natural.to_bits());
        }
    }
    out
}
