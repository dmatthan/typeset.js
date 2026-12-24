//! Breaks paragraphs into lines with the Knuth-Plass algorithm (D. E. Knuth and M. F. Plass,
//! "Breaking Paragraphs into Lines", Software: Practice and Experience 11, 1981). A paragraph is a
//! list of items: boxes (words, of fixed width), glue (spaces, which here only stretch) and
//! penalties (places where a line may end at a cost, such as a hyphen). The algorithm finds the
//! breaks with the lowest total cost.
//!
//! The first pass has no hyphenation and a low tolerance for stretched spaces. The second adds
//! hyphenation and has a higher tolerance. The last resort is first fit, which always succeeds. A
//! line is then wider than the measure only if it has no earlier break.

use crate::hang::{Hang, hangs};
use crate::hyph::Patterns;
use crate::items::{INF, Item, K, Spans, items, opportunities, unspaced};
use crate::shape::Measurer;
use unicode_linebreak::BreakOpportunity;

const LINE_PENALTY: f64 = 10.0;
const DOUBLE_HYPHEN_DEMERITS: f64 = 3000.0;
const FINAL_HYPHEN_DEMERITS: f64 = 5000.0;
const FITNESS_DEMERITS: f64 = 100.0;

/// How a paragraph is set.
#[derive(Clone, Copy, Debug)]
pub struct Shape {
    /// The width available to the first line and to the other lines, in px.
    pub first: f32,
    pub rest: f32,
    pub justify: bool,
    pub hyphenate: bool,
    /// Punctuation at the ends of a line hangs outside the column (hang.rs).
    pub hang: bool,
    /// The paragraph is a list item, and its marker is drawn before the first line. The start of
    /// that line does not hang, because the marker would move with it, and the markers of a list
    /// are aligned.
    pub mark: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Line {
    /// Byte range in the paragraph's text, without the space at its end.
    pub s: u32,
    pub e: u32,
    /// The line ends in a hyphen that is not in the text, or at a soft hyphen.
    pub hyph: bool,
    /// Natural width in px, with the added hyphen.
    pub natural: f32,
    /// The number of word spaces on the line.
    pub spaces: u16,
    /// The line is stretched to the measure: every line of a justified paragraph but the last.
    pub justify: bool,
    pub hang: Hang,
}

#[derive(Clone, Copy)]
/// A feasible break: a place where a line can end, with the cheapest way to reach it for one
/// fitness class (an "active node" in the paper).
struct Node {
    /// The item index of the break, or usize::MAX for the start of the paragraph.
    at: usize,
    /// The number of lines before the break, which is also the index of the line after it.
    line: u32,
    /// How loose the line ending here is: 0 decent, 1 loose, 2 very loose. The paper's class for
    /// tight lines is not needed, because spaces do not shrink.
    fit: u8,
    /// The sum of the demerits of all lines up to here, which the algorithm minimises.
    total: f64,
    /// The break before the line that ends here, as an index into the nodes.
    prev: u32,
    /// Whether the line that ends here ends in a hyphen.
    hyph: bool,
    /// What is added to the width of the line after this break (see `K::Pen::post`).
    post: f32,
}

/// Running totals over the items: entry `i` is the total before item `i`. The width and the stretch
/// of a line are then one subtraction each. The totals are f64, because in a block of a few hundred
/// thousand characters the steps between f32 values are larger than the stretch of a word space.
struct Sums {
    /// Natural width of boxes and glue.
    w: Vec<f64>,
    /// Stretch of the glue (y in the paper).
    y: Vec<f64>,
}

impl Sums {
    /// The natural width of the items from `a` up to `b`.
    fn width(&self, a: usize, b: usize) -> f32 {
        (self.w[b] - self.w[a]) as f32
    }
    fn stretch(&self, a: usize, b: usize) -> f32 {
        (self.y[b] - self.y[a]) as f32
    }
}

fn sums(its: &[Item]) -> Sums {
    let n = its.len();
    let (mut w, mut y) = (Vec::with_capacity(n + 1), Vec::with_capacity(n + 1));
    let (mut a, mut b) = (0f64, 0f64);
    for it in its {
        w.push(a);
        y.push(b);
        match it.k {
            K::Box => a += f64::from(it.w),
            K::Glue { y } => {
                a += f64::from(it.w);
                b += f64::from(y);
            }
            K::Pen { .. } => {}
        }
    }
    w.push(a);
    y.push(b);
    Sums { w, y }
}

/// The first item of the line after a break at `at`. Glue and penalties at the start of a line are
/// skipped, except a forced break.
fn line_start(its: &[Item], at: usize) -> usize {
    let mut i = if at == usize::MAX { 0 } else { at + 1 };
    while i < its.len() && !its[i].is_box() {
        if let K::Pen { p, .. } = its[i].k
            && p <= -INF
        {
            break;
        }
        i += 1;
    }
    i
}

/// The fitness class (`Node::fit`) of a line with this adjustment ratio.
fn fitness(ratio: f64) -> u8 {
    match ratio {
        r if r <= 0.5 => 0,
        r if r <= 1.0 => 1,
        _ => 2,
    }
}

/// The breaks of `its` with the lowest total demerits, as item indices. None if every way of
/// breaking it has a line whose badness is above `tolerance`.
fn knuth_plass(its: &[Item], hangs: &[Hang], sh: &Shape, tolerance: f64) -> Option<Vec<usize>> {
    let sums = sums(its);
    let hung = |i: usize| hangs.get(i.min(its.len())).copied().unwrap_or_default();
    let width = |line: u32| if line == 0 { sh.first } else { sh.rest };
    // `nodes` has every break found, first the start of the paragraph. `active` has those after
    // which a line may still start, and `starts` the first item of each such line.
    let mut nodes: Vec<Node> = vec![Node {
        at: usize::MAX,
        line: 0,
        fit: 0,
        total: 0.0,
        prev: u32::MAX,
        hyph: false,
        post: -hung(usize::MAX).1,
    }];
    let mut active: Vec<u32> = vec![0];
    let mut starts: Vec<usize> = vec![line_start(its, usize::MAX)];
    for b in 0..its.len() {
        // A line may end at a penalty, or at glue directly after a box. The width of a penalty (a
        // hyphen) is added to the line that ends there, and `post` to the next line.
        let (pen_width, penalty, flag, post) = match its[b].k {
            K::Pen { p, flag, post } => (its[b].w, p, flag, post),
            K::Glue { .. } if b > 0 && its[b - 1].is_box() => (0.0, 0.0, false, 0.0),
            _ => continue,
        };
        let (pen_width, post) = (pen_width - hung(b).0, post - hung(b).1);
        let forced = penalty <= -INF;
        // The cheapest line ending here for each fitness class: the total demerits, and the node it
        // starts from.
        let mut best: [Option<(f64, u32)>; 3] = [None; 3];
        let mut i = 0;
        while i < active.len() {
            let from = active[i] as usize;
            let start = starts[i];
            let node = nodes[from];
            // The line from `node` to here: its natural width, and its adjustment ratio, which is
            // the share of its glue's stretch that it needs. A line before a forced break is not
            // stretched, so its ratio is 0.
            let natural = sums.width(start, b) + pen_width + node.post;
            let measure = width(node.line);
            let over = natural > measure;
            let ratio = if forced || natural == measure {
                0.0
            } else {
                let stretch = sums.stretch(start, b);
                if stretch > 0.0 { f64::from((measure - natural) / stretch) } else { f64::from(INF) }
            };
            // A line that is too wide here is too wide at every later break, so no more lines start
            // at `node`. No line continues past a forced break either.
            if over || forced {
                active.swap_remove(i);
                starts.swap_remove(i);
            } else {
                i += 1;
            }
            // Badness is 100 r³ for the ratio r. A line whose badness is above the tolerance is
            // left out.
            let badness = 100.0 * ratio.powi(3);
            if over || badness > tolerance {
                continue;
            }
            // The demerits of a line are (`LINE_PENALTY` + badness)², plus the square of its
            // penalty. More are added for a second hyphenated line in a row, for a hyphen before
            // the last line, and for a line much looser or tighter than the one before it.
            let mut demerits = (LINE_PENALTY + badness).powi(2);
            if !forced {
                demerits += f64::from(penalty).powi(2);
            }
            if flag && node.hyph {
                demerits += DOUBLE_HYPHEN_DEMERITS;
            }
            if forced && node.hyph {
                demerits += FINAL_HYPHEN_DEMERITS;
            }
            let fit = fitness(ratio);
            if (fit as i32 - node.fit as i32).abs() > 1 {
                demerits += FITNESS_DEMERITS;
            }
            let total = node.total + demerits;
            if best[fit as usize].is_none_or(|(t, _)| total < t) {
                best[fit as usize] = Some((total, from as u32));
            }
        }
        // Each fitness class with a line ending here gives a node, after which lines may start.
        for (fit, cheapest) in best.iter().enumerate() {
            if let Some((total, from)) = *cheapest {
                let line = nodes[from as usize].line + 1;
                nodes.push(Node { at: b, line, fit: fit as u8, total, prev: from, hyph: flag, post });
                active.push((nodes.len() - 1) as u32);
                starts.push(line_start(its, b));
            }
        }
        // No line can start anywhere, so the paragraph cannot be broken within the tolerance.
        if active.is_empty() {
            return None;
        }
    }
    // The last forced break ends the paragraph. The breaks are followed back from its best node.
    let end = its.len() - 1;
    let best = nodes.iter().enumerate().filter(|(_, n)| n.at == end).min_by(|a, b| a.1.total.total_cmp(&b.1.total))?.0;
    let mut out = Vec::new();
    let mut n = best as u32;
    while n != 0 && n != u32::MAX {
        out.push(nodes[n as usize].at);
        n = nodes[n as usize].prev;
    }
    out.reverse();
    Some(out)
}

/// Breaks each line at the last place where it fits. Always succeeds.
fn first_fit(its: &[Item], hangs: &[Hang], sh: &Shape) -> Vec<usize> {
    let sums = sums(its);
    let hung = |i: usize| hangs.get(i.min(its.len())).copied().unwrap_or_default();
    let mut out = Vec::new();
    let mut st = line_start(its, usize::MAX);
    let mut line = 0u32;
    let mut last_ok: Option<usize> = None;
    let mut post = -hung(usize::MAX).1;
    let post_of = |i: usize| if let K::Pen { post, .. } = its[i].k { post - hung(i).1 } else { -hung(i).1 };
    let mut b = 0;
    while b < its.len() {
        let (pw, forced, legal) = match its[b].k {
            K::Pen { p, .. } => (its[b].w, p <= -INF, true),
            K::Glue { .. } => (0.0, false, b > 0 && its[b - 1].is_box()),
            K::Box => (0.0, false, false),
        };
        if legal {
            let l = if line == 0 { sh.first } else { sh.rest };
            let w = sums.width(st, b) + pw - hung(b).0 + post;
            if w > l && last_ok.is_some() {
                let k = last_ok.take().unwrap();
                out.push(k);
                post = post_of(k);
                st = line_start(its, k);
                line += 1;
                b = k + 1;
                continue;
            }
            if forced {
                out.push(b);
                post = post_of(b);
                st = line_start(its, b);
                line += 1;
                last_ok = None;
            } else {
                last_ok = Some(b);
            }
        }
        b += 1;
    }
    out
}

/// The width of `text` without added breaks: that of its widest line as written. It is summed from
/// the same items as in `break_lines`, which therefore adds no break at a measure of this width.
pub fn unbroken(m: &mut Measurer, text: &str, spans: &[(usize, usize, u8)]) -> f32 {
    let sh =
        Shape { first: f32::INFINITY, rest: f32::INFINITY, justify: false, hyphenate: false, hang: false, mark: false };
    let its = items(m, text, &opportunities(text), &Spans { spans }, &sh, None, None);
    let sums = sums(&its);
    let (mut widest, mut start) = (0f32, line_start(&its, usize::MAX));
    for (b, it) in its.iter().enumerate() {
        if matches!(it.k, K::Pen { p, .. } if p <= -INF) {
            widest = widest.max(sums.width(start, b));
            start = line_start(&its, b);
        }
    }
    widest
}

/// The number of lines in which the browser sets `text` in a box `measure` px wide. Each line takes
/// as many words as fit. A word wider than the box starts on a new line and is broken at any
/// character (`overflow-wrap: anywhere`).
pub fn count_lines(m: &mut Measurer, text: &str, spans: &[(usize, usize, u8)], measure: f32) -> usize {
    let sp = Spans { spans };
    let (mut lines, mut x, mut from) = (1, 0.0, 0);
    for (to, op) in opportunities(text) {
        let end = from + unspaced(&text[from..to]).len();
        let word = sp.width(m, text, from, end);
        if x > 0.0 && x + word > measure {
            (lines, x) = (lines + 1, 0.0);
        }
        if word <= measure {
            x += word;
        } else {
            for (i, c) in text[from..end].char_indices() {
                let w = sp.width(m, text, from + i, from + i + c.len_utf8());
                if x + w > measure {
                    (lines, x) = (lines + 1, 0.0);
                }
                x += w;
            }
        }
        if op == BreakOpportunity::Mandatory && to < text.len() {
            (lines, x) = (lines + 1, 0.0);
        } else {
            x += sp.width(m, text, end, to);
        }
        from = to;
    }
    lines
}

/// Breaks a paragraph into lines.
pub fn break_lines(
    m: &mut Measurer,
    text: &str,
    spans: &[(usize, usize, u8)],
    sh: &Shape,
    lang: Option<&Patterns>,
) -> Vec<Line> {
    let sp = Spans { spans };
    if text.trim().is_empty() {
        return Vec::new();
    }
    let breaks = opportunities(text);
    let its = items(m, text, &breaks, &sp, sh, None, lang);
    let tol1 = if sh.justify { 400.0 } else { 1000.0 };
    let hung = hangs(m, &its, text, &sp, sh);
    let (its, hung, brks) = match knuth_plass(&its, &hung, sh, tol1) {
        Some(b) => (its, hung, b),
        None => {
            let hy = if sh.hyphenate { lang } else { None };
            let its2 = if hy.is_some() { items(m, text, &breaks, &sp, sh, hy, lang) } else { its };
            let hung = hangs(m, &its2, text, &sp, sh);
            let brks = knuth_plass(&its2, &hung, sh, if sh.justify { 2000.0 } else { 5000.0 })
                .unwrap_or_else(|| first_fit(&its2, &hung, sh));
            (its2, hung, brks)
        }
    };
    let mut lines = Vec::with_capacity(brks.len());
    let mut prev = usize::MAX;
    for (li, &b) in brks.iter().enumerate() {
        let st = line_start(&its, prev);
        let mut natural = if prev == usize::MAX {
            0.0
        } else if let K::Pen { post, .. } = its[prev].k {
            post
        } else {
            0.0
        };
        let mut spaces = 0u16;
        let (mut s, mut e) = (u32::MAX, 0u32);
        // Glue directly before the break is not part of the line.
        let mut last_box = st;
        for i in st..b.min(its.len()) {
            if its[i].is_box() {
                last_box = i;
            }
        }
        for i in st..=last_box.min(its.len().saturating_sub(1)) {
            let it = &its[i];
            match it.k {
                K::Box => {
                    natural += it.w;
                    s = s.min(it.s);
                    e = e.max(it.e);
                }
                K::Glue { .. } => {
                    if it.w > 0.0 {
                        natural += it.w;
                        spaces += 1;
                    }
                }
                K::Pen { .. } => {}
            }
        }
        let hyph = matches!(its[b].k, K::Pen { flag: true, .. }) && its[b].w > 0.0;
        // The width of the penalty: a hyphen, and the difference in width of a word's first part
        // when it is drawn on its own.
        if let K::Pen { .. } = its[b].k {
            natural += its[b].w;
        }
        let forced = matches!(its[b].k, K::Pen { p, .. } if p <= -INF);
        if s == u32::MAX {
            s = its.get(st).map(|i| i.s).unwrap_or(0);
            e = s;
        }
        let at = |i: usize| hung.get(i.min(its.len())).copied().unwrap_or_default();
        let justify = sh.justify && !forced && li + 1 < brks.len();
        lines.push(Line { s, e, hyph, natural, spaces, justify, hang: (at(prev).1, at(b).0) });
        prev = b;
    }
    lines
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::shape::{Measurer, Typeface, Typo};
    use typeset_model::style;

    pub(crate) fn faces() -> Typeface {
        let d = concat!(env!("CARGO_MANIFEST_DIR"), "/../../assets/fonts/");
        Typeface::single(vec![
            std::fs::read(format!("{d}Literata.ttf")).unwrap(),
            std::fs::read(format!("{d}Literata-Italic.ttf")).unwrap(),
        ])
        .unwrap()
    }

    /// A space is measured in the face of its text. In Newsreader, the italic's space is wider than
    /// the upright's.
    #[test]
    fn a_space_is_measured_in_its_own_style() {
        let d = concat!(env!("CARGO_MANIFEST_DIR"), "/../../assets/fonts/");
        let font = |n: &str| std::fs::read(format!("{d}{n}")).unwrap();
        let f = Typeface::single(vec![font("Newsreader.ttf"), font("Newsreader-Italic.ttf")]).unwrap();
        let mut m = Measurer::new(&f, Typo::plain(20.0, true), "en");
        let text = "the man who shrieks at corruption";
        let words = |m: &mut Measurer, st: u8| text.split(' ').map(|w| m.width(w, st)).sum::<f32>();
        for st in [0, typeset_model::style::ITALIC] {
            for justify in [true, false] {
                let sh = Shape { first: 900.0, rest: 900.0, justify, hyphenate: false, hang: false, mark: false };
                let lines = break_lines(&mut m, text, &[(0, text.len(), st)], &sh, None);
                assert_eq!(lines.len(), 1);
                assert_eq!(lines[0].natural, words(&mut m, st) + 5.0 * m.width(" ", st), "style {st}");
            }
        }
        assert!(m.width(" ", typeset_model::style::ITALIC) > m.width(" ", 0));
    }

    /// Encoded data, or a page of text without spaces: twice the length takes twice the work and
    /// not four times. The widths of the lines are right.
    #[test]
    fn a_word_of_any_length_is_broken_in_time_that_grows_with_it() {
        let f = faces();
        let sh = Shape { first: 320.0, rest: 320.0, justify: true, hyphenate: false, hang: false, mark: false };
        let mut work = Vec::new();
        for n in [2_000, 4_000] {
            let text: String = "QmFzZTY0IFRva2VuVAWo".chars().cycle().take(n).collect();
            let mut m = Measurer::new(&f, Typo::plain(16.0, false), "en");
            let lines = break_lines(&mut m, &text, &[(0, n, 0)], &sh, None);
            work.push(m.measured());
            let mut at = 0;
            for l in &lines {
                assert_eq!(l.s as usize, at);
                at = l.e as usize;
                let drawn = m.width(&text[l.s as usize..at], 0);
                assert!(drawn <= 320.0 && (drawn - l.natural).abs() < 0.1, "{drawn} for {}", l.natural);
            }
            assert_eq!(at, n);
        }
        assert!(work[1] < work[0] * 3 && work[1] < 4_000 * 200, "{work:?}");
    }

    /// The cuts of a word are cached (`push_word`). A cached word is broken in the same way as a
    /// new one: in another style, in a narrower column, or with soft hyphens in the text.
    #[test]
    fn a_word_met_before_is_broken_as_if_new() {
        let (f, en) = (faces(), crate::hyph::english());
        let plain = "extraordinary circumstances notwithstanding, an extraordinary incomprehensibility";
        let soft = "extra\u{ad}ordinary circum\u{ad}stances, an extraordinary incomprehensibility";
        let i = style::ITALIC;
        let spans = [vec![(0, plain.len(), 0)], vec![(0, plain.len(), i)], vec![(0, 5, i), (5, plain.len(), 0)]];
        let mut met = Measurer::new(&f, Typo::plain(19.0, false), "en");
        let mut hyphened = 0;
        for rest in [230.0, 60.0, 120.0, 230.0] {
            let sh = Shape { first: rest - 20.0, rest, justify: true, hyphenate: true, hang: false, mark: false };
            for (text, spans) in spans.iter().map(|s| (plain, s.clone())).chain([(soft, vec![(0, soft.len(), 0)])]) {
                let mut new = Measurer::new(&f, Typo::plain(19.0, false), "en");
                let lines = break_lines(&mut met, text, &spans, &sh, Some(&en));
                assert_eq!(lines, break_lines(&mut new, text, &spans, &sh, Some(&en)), "{text} at {rest}, {spans:?}");
                hyphened += lines.iter().filter(|l| l.hyph).count();
            }
        }
        assert!(hyphened > 10, "{hyphened} lines end in a hyphen");
    }

    #[test]
    fn breaks_cover_text_and_fit() {
        let f = faces();
        let mut m = Measurer::new(&f, Typo::plain(19.0, false), "en");
        let text = "The suburb of Saffron Park lay on the sunset side of London, as red and ragged as a cloud of sunset. It was built of a bright brick throughout; its sky-line was fantastic, and even its ground plan was wild. It had been the outburst of a speculative builder, faintly tinged with art, who called its architecture sometimes Elizabethan and sometimes Queen Anne, apparently under the impression that the two sovereigns were identical.";
        let spans = [(0, text.len(), 0u8)];
        let sh = Shape { first: 560.0 - 25.0, rest: 560.0, justify: true, hyphenate: true, hang: false, mark: false };
        let lines = break_lines(&mut m, text, &spans, &sh, Some(&crate::hyph::english()));
        assert!(lines.len() >= 5, "{}", lines.len());
        for (i, l) in lines.iter().enumerate() {
            let avail = if i == 0 { sh.first } else { sh.rest };
            // Spaces only stretch, as in Apple Books. Lines whose spaces shrink by a third look
            // crowded.
            assert!(l.natural <= avail + 0.01, "line {i} shrunk: {} > {avail}", l.natural);
            if l.justify {
                assert!(l.natural > avail * 0.85, "line {i} too loose: {}", l.natural);
            }
        }
        // The lines together have all of the text.
        let mut at = 0;
        for l in &lines {
            assert!(text[at as usize..l.s as usize].trim().is_empty());
            at = l.e;
        }
        assert_eq!(lines.last().unwrap().e as usize, text.len());
        assert!(!lines.last().unwrap().justify);
    }

    #[test]
    fn an_address_breaks_after_its_slashes_and_before_its_dots_never_inside_its_double_slash() {
        let f = faces();
        let mut m = Measurer::new(&f, Typo::plain(16.0, false), "en");
        let text = "Translated by Levvy, at https://apurpleblob.wordpress.com/2016/09/14/nirvana-in-fire-chapter-one-modified-version/ with thanks.";
        let spans = [(0, text.len(), 0u8)];
        let sh = Shape { first: 260.0, rest: 260.0, justify: true, hyphenate: false, hang: false, mark: false };
        let lines = break_lines(&mut m, text, &spans, &sh, None);
        for l in &lines {
            assert!(l.natural <= 260.01, "overfull: {:?}", &text[l.s as usize..l.e as usize]);
        }
        let ends: Vec<&str> = lines.iter().map(|l| text[l.s as usize..l.e as usize].trim_end()).collect();
        // The address breaks after a slash or before a dot, but not between its two slashes.
        assert!(
            ends.iter().any(|e| e.ends_with('/') && !e.ends_with("//"))
                || ends.iter().skip(1).any(|e| e.starts_with('.')),
            "{ends:?}"
        );
        // It breaks at no other place: every line ends at a space, a slash or a hyphen, or before a
        // dot.
        assert!(
            ends.iter().zip(ends.iter().skip(1)).all(|(a, b)| a.ends_with(['/', '-', ',', ' '])
                || b.starts_with('.')
                || text[..].contains(&format!("{a} {b}"))),
            "{ends:?}"
        );
        assert!(!ends.iter().any(|e| e.ends_with("https:/")), "{ends:?}");
        // The lines are filled: only the last one is shorter than half the measure.
        assert!(lines[..lines.len() - 1].iter().all(|l| l.natural > 130.0), "{ends:?}");
    }

    #[test]
    fn a_dash_stays_with_the_word_before_it_where_the_two_fit_a_line() {
        let f = faces();
        let mut m = Measurer::new(&f, Typo::plain(16.0, false), "en");
        let text = "He paused—then went on—slowly at first—and said it—all of it—“aloud”—to nobody—";
        let spans = [(0, text.len(), 0u8)];
        let mut set = |w: f32, justify: bool| -> Vec<&str> {
            let sh = Shape { first: w, rest: w, justify, hyphenate: false, hang: false, mark: false };
            let lines = break_lines(&mut m, text, &spans, &sh, None);
            lines.iter().map(|l| text[l.s as usize..l.e as usize].trim_end()).collect()
        };
        let mut ended = 0;
        for w in 80..400 {
            let lines = set(w as f32, w % 2 == 0);
            assert!(!lines.iter().any(|l| l.starts_with('—')), "{w}: {lines:?}");
            ended += lines[..lines.len() - 1].iter().filter(|l| l.ends_with('—')).count();
        }
        assert!(ended > 0);
        // An opening quotation mark stays with its word.
        assert!((80..400).any(|w| set(w as f32, false).iter().any(|l| l.starts_with("“aloud"))));
        // In a cell too narrow for "paused—", the dash goes to the next line and the word is not
        // cut.
        assert_eq!(set(56.0, false)[1..3], ["paused", "—then"]);
    }

    #[test]
    fn a_word_too_wide_breaks_at_its_hyphens_when_they_are_enough() {
        let f = faces();
        let mut m = Measurer::new(&f, Typo::plain(15.0, false), "en");
        let t = "Temperature";
        // Hyphenation is off for the paragraph. A word that is too wide is still broken at its
        // hyphenation points and not between any two letters.
        let sh = Shape { first: 60.0, rest: 60.0, justify: false, hyphenate: false, hang: false, mark: false };
        let lines = break_lines(&mut m, t, &[(0, t.len(), 0)], &sh, Some(&crate::hyph::english()));
        assert!(lines.len() >= 2);
        assert!(
            lines[..lines.len() - 1].iter().all(|l| l.hyph),
            "{:?}",
            lines.iter().map(|l| &t[l.s as usize..l.e as usize]).collect::<Vec<_>>()
        );
        assert!(lines.iter().all(|l| l.natural + if l.hyph { m.hyphen } else { 0.0 } <= 60.0));
    }

    #[test]
    fn a_word_wider_than_the_measure_breaks_inside() {
        let f = faces();
        let mut m = Measurer::new(&f, Typo::plain(19.0, false), "en");
        let text = "Before ——————————————————————————————————————————————————— after.";
        let spans = [(0, text.len(), 0u8)];
        let sh = Shape { first: 300.0, rest: 300.0, justify: true, hyphenate: true, hang: false, mark: false };
        let lines = break_lines(&mut m, text, &spans, &sh, Some(&crate::hyph::english()));
        assert!(lines.len() >= 3);
        for l in &lines {
            assert!(l.natural <= 300.0 + 0.01, "overfull: {}", l.natural);
        }
    }

    /// A chapter written as one paragraph with line breaks between its parts. The last part is
    /// broken as it would be on its own, whatever the number of breaks before it.
    #[test]
    fn text_after_many_forced_breaks_is_broken_as_on_its_own() {
        let f = faces();
        let mut m = Measurer::new(&f, Typo::plain(18.0, false), "en");
        let part = "The suburb of Saffron Park lay on the sunset side of London, as red and ragged as a cloud of sunset. It was built of a bright brick throughout; its sky-line was fantastic, and even its ground plan was wild. It had been the outburst of a speculative builder, faintly tinged with art, who called its architecture sometimes Elizabethan and sometimes Queen Anne.";
        let ends = |lines: &[Line], from: usize| lines.iter().map(|l| l.e as usize - from).collect::<Vec<_>>();
        let en = crate::hyph::english();
        for (breaks, w) in [(1, 440.0), (40, 440.0), (40, 500.0), (40, 560.0), (400, 440.0)] {
            let sh = Shape { first: w, rest: w, justify: true, hyphenate: true, hang: false, mark: false };
            let alone = break_lines(&mut m, part, &[(0, part.len(), 0)], &sh, Some(&en));
            let before = "A line.\n".repeat(breaks);
            let text = format!("{before}{part}");
            let lines = break_lines(&mut m, &text, &[(0, text.len(), 0)], &sh, Some(&en));
            assert_eq!(ends(&lines[breaks..], before.len()), ends(&alone, 0), "{breaks} breaks before, {w} px wide");
        }
    }

    #[test]
    fn ragged_and_forced_lines() {
        let f = faces();
        let mut m = Measurer::new(&f, Typo::plain(19.0, false), "en");
        let text = "Since I can do no good because a woman,\nReach constantly at something that is near it.";
        let spans = [(0, text.len(), 0u8)];
        let sh = Shape { first: 500.0, rest: 470.0, justify: false, hyphenate: false, hang: false, mark: false };
        let lines = break_lines(&mut m, text, &spans, &sh, None);
        assert_eq!(lines.len(), 2);
        assert_eq!(&text[lines[0].s as usize..lines[0].e as usize], "Since I can do no good because a woman,");
    }
}
