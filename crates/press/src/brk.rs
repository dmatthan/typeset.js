//! Paragraph breaking: Knuth–Plass over boxes, glue and penalties (D. E. Knuth and M. F.
//! Plass, "Breaking Paragraphs into Lines", Software: Practice and Experience 11, 1981).
//! A paragraph is a list of items: boxes (words, fixed width), glue (spaces, which stretch
//! and shrink) and penalties (places a line may end, at a cost, such as a hyphen). Of every
//! way to break it into lines, the breaker finds the one whose lines together cost least.
//!
//! Pass 1 breaks without hyphenation at a tight tolerance; pass 2 adds hyphenation and
//! loosens; pass 3 is a first-fit that never fails (overfull lines are allowed only
//! when a single word is wider than the measure).

use crate::hang::{Hang, hangs};
use crate::hyph::Patterns;
use crate::items::{INF, Item, K, Spans, items, opportunities};
use crate::shape::Measurer;

const LINE_PENALTY: f64 = 10.0;
const DOUBLE_HYPHEN_DEMERITS: f64 = 3000.0;
const FINAL_HYPHEN_DEMERITS: f64 = 5000.0;
const FITNESS_DEMERITS: f64 = 100.0;

/// How a paragraph should be set.
#[derive(Clone, Copy, Debug)]
pub struct Shape {
    /// Width available to the first line and to the rest, in px.
    pub first: f32,
    pub rest: f32,
    pub justify: bool,
    pub hyphenate: bool,
    /// Its lines' punctuation stands partly in the margins (hang.rs).
    pub hang: bool,
    /// A list's mark stands before its first line, whose start then hangs nothing: the marks
    /// of a list are in line, whatever its items begin with.
    pub mark: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Line {
    /// Byte range in the paragraph text, trailing space excluded.
    pub s: u32,
    pub e: u32,
    /// Ends in an inserted hyphen.
    pub hyph: bool,
    /// Natural width including any inserted hyphen, px.
    pub natural: f32,
    /// Inter-word spaces on the line.
    pub spaces: u16,
    /// Stretch it on render (all but the last line of a justified paragraph).
    pub justify: bool,
    pub hang: Hang,
}

#[derive(Clone, Copy)]
/// A feasible break: a place a line can end, reached by the cheapest way there for its
/// fitness class (the paper's "active node", once it is found).
struct Node {
    /// Item index of the break; usize::MAX for the paragraph start.
    at: usize,
    /// Lines before it (the line after it is `line`, counting from 0).
    line: u32,
    /// How loose the line ending here is: 0 tight, 1 decent, 2 loose, 3 very loose.
    fit: u8,
    /// The demerits of all the lines up to here, the sum the breaker minimises.
    total: f64,
    /// The break the line ending here starts after (an index into the nodes).
    prev: u32,
    /// Whether the line ending here ends in a hyphen.
    hyph: bool,
    /// Width the line after this break starts with beyond its items (see `K::Pen::post`).
    post: f32,
}

/// Running sums over the items, so a line's natural width and how far its glue can stretch
/// and shrink are each one subtraction: the totals before item `i` are at `[i]`.
struct Sums {
    /// Natural width (boxes and glue).
    w: Vec<f32>,
    /// Stretchability (the paper's y: glue's stretch).
    y: Vec<f32>,
    /// Shrinkability (the paper's z: glue's shrink).
    z: Vec<f32>,
}

fn sums(its: &[Item]) -> Sums {
    let n = its.len();
    let (mut w, mut y, mut z) = (Vec::with_capacity(n + 1), Vec::with_capacity(n + 1), Vec::with_capacity(n + 1));
    let (mut a, mut b, mut c) = (0.0f32, 0.0f32, 0.0f32);
    for it in its {
        w.push(a);
        y.push(b);
        z.push(c);
        match it.k {
            K::Box => a += it.w,
            K::Glue { y: gy, z: gz } => {
                a += it.w;
                b += gy;
                c += gz;
            }
            K::Pen { .. } => {}
        }
    }
    w.push(a);
    y.push(b);
    z.push(c);
    Sums { w, y, z }
}

/// First item index of a line that follows a break at `at`: discardables are skipped.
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

/// How loose a line of this adjustment ratio is (`Node::fit`).
fn fitness(ratio: f64) -> u8 {
    match ratio {
        r if r < -0.5 => 0,
        r if r <= 0.5 => 1,
        r if r <= 1.0 => 2,
        _ => 3,
    }
}

/// The least-demerits breaks of `its` (item indices), or None when no way of breaking it
/// keeps every line's badness within `tolerance`.
fn knuth_plass(its: &[Item], hangs: &[Hang], sh: &Shape, tolerance: f64) -> Option<Vec<usize>> {
    let sums = sums(its);
    let hung = |i: usize| hangs.get(i.min(its.len())).copied().unwrap_or_default();
    let width = |line: u32| if line == 0 { sh.first } else { sh.rest };
    // every break found (the paragraph's start first), and those a line may still start
    // after (`active`), each with the first item of the line after it (`starts`)
    let mut nodes: Vec<Node> = vec![Node {
        at: usize::MAX,
        line: 0,
        fit: 1,
        total: 0.0,
        prev: u32::MAX,
        hyph: false,
        post: -hung(usize::MAX).1,
    }];
    let mut active: Vec<u32> = vec![0];
    let mut starts: Vec<usize> = vec![line_start(its, usize::MAX)];
    for b in 0..its.len() {
        // a legal break: a penalty not forbidden, or glue just after a box. A penalty's own
        // width (a hyphen) ends the line; `post` begins the next.
        let (pen_width, penalty, flag, post) = match its[b].k {
            K::Pen { p, flag, post } if p < INF => (its[b].w, p, flag, post),
            K::Glue { .. } if b > 0 && its[b - 1].is_box() => (0.0, 0.0, false, 0.0),
            _ => continue,
        };
        let (pen_width, post) = (pen_width - hung(b).0, post - hung(b).1);
        let forced = penalty <= -INF;
        // the cheapest way to end a line here, for each fitness class: (total, from node)
        let mut best: [Option<(f64, u32)>; 4] = [None; 4];
        let mut i = 0;
        while i < active.len() {
            let from = active[i] as usize;
            let start = starts[i];
            let node = nodes[from];
            // the line from `node` to here: its natural width against the measure, and the
            // adjustment ratio, how much of its glue's stretch (> 0) or shrink (< 0) it takes
            let natural = sums.w[b] - sums.w[start] + pen_width + node.post;
            let measure = width(node.line);
            let ratio = if natural < measure {
                let stretch = sums.y[b] - sums.y[start];
                if stretch > 0.0 { ((measure - natural) / stretch) as f64 } else { INF as f64 }
            } else if natural > measure {
                let shrink = sums.z[b] - sums.z[start];
                if shrink > 0.0 { ((measure - natural) / shrink) as f64 } else { -INF as f64 }
            } else {
                0.0
            };
            // a line that would shrink past its glue's limit, from here or any later break,
            // cannot start at `node`; nor can any line pass a forced break
            if ratio < -1.0 || forced {
                active.swap_remove(i);
                starts.swap_remove(i);
            } else {
                i += 1;
            }
            if ratio < -1.0 {
                continue;
            }
            // badness, 100|r|³: how far the spaces are from their natural width. A line
            // beyond the tolerance is no candidate (the paragraph's last line, short and
            // forced, always is)
            let badness = if ratio >= INF as f64 { INF as f64 } else { 100.0 * ratio.abs().powi(3) };
            if badness > tolerance && !(forced && ratio >= 0.0) {
                continue;
            }
            let badness = badness.min(INF as f64);
            // demerits: the line's cost, its badness and penalty squared, more for a second
            // hyphen in a row, a hyphen before the last line, and a line much looser or
            // tighter than the one before
            let mut demerits = (LINE_PENALTY + badness).powi(2);
            if penalty >= 0.0 {
                demerits += (penalty as f64).powi(2);
            } else if penalty > -INF {
                demerits -= (penalty as f64).powi(2);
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
        // the break here becomes a node for each class something reached it in, and lines
        // may start after it
        for (fit, cheapest) in best.iter().enumerate() {
            if let Some((total, from)) = *cheapest {
                let line = nodes[from as usize].line + 1;
                nodes.push(Node { at: b, line, fit: fit as u8, total, prev: from, hyph: flag, post });
                active.push((nodes.len() - 1) as u32);
                starts.push(line_start(its, b));
            }
        }
        // no line can start anywhere: no breaking within the tolerance exists
        if active.is_empty() {
            return None;
        }
    }
    // the last forced break ends the paragraph; take its best node, and follow the breaks
    // back from it to the start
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

/// Greedy first fit: always succeeds.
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
            K::Pen { p, .. } => (its[b].w, p <= -INF, p < INF),
            K::Glue { .. } => (0.0, false, b > 0 && its[b - 1].is_box()),
            K::Box => (0.0, false, false),
        };
        if legal {
            let l = if line == 0 { sh.first } else { sh.rest };
            let w = sums.w[b] - sums.w[st] + pw - hung(b).0 + post;
            let z = sums.z[b] - sums.z[st];
            if w - z > l && last_ok.is_some() {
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

/// How wide `text` is unbroken, its widest line where it has breaks of its own: the very sum
/// `break_lines` holds against a measure, so in one this wide it breaks nowhere else.
pub fn unbroken(m: &mut Measurer, text: &str, spans: &[(usize, usize, u8)]) -> f32 {
    let sh =
        Shape { first: f32::INFINITY, rest: f32::INFINITY, justify: false, hyphenate: false, hang: false, mark: false };
    let its = items(m, text, &opportunities(text), &Spans { spans }, &sh, None, None);
    let sums = sums(&its);
    let (mut widest, mut start) = (0f32, line_start(&its, usize::MAX));
    for (b, it) in its.iter().enumerate() {
        if matches!(it.k, K::Pen { p, .. } if p <= -INF) {
            widest = widest.max(sums.w[b] - sums.w[start]);
            start = line_start(&its, b);
        }
    }
    widest
}

/// Breaks one paragraph of `text` into lines.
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
        // trailing glue before a break is not part of the line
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
        // (a hyphen, or what the word's part before a cut is wider by, drawn on its own)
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

    /// A space is as wide as the face its text is in: Newsreader's italic has a wider one
    /// than its upright.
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

    /// Encoded data, or a page of text with no spaces: twice as long takes twice the work,
    /// not four times, and its lines are as wide as they are said to be.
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

    /// A word is cut once (`push_word`): met again, in another style, in a narrower column or
    /// hyphenated by its book, it is broken as by a measurer that never saw it.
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
            // never tighter than its natural spaces (as Apple Books sets a line: spaces only
            // stretch; shrunk by a third, lines read crowded)
            assert!(l.natural <= avail + 0.01, "line {i} shrunk: {} > {avail}", l.natural);
            if l.justify {
                assert!(l.natural > avail * 0.85, "line {i} too loose: {}", l.natural);
            }
        }
        // lines tile the text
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
        // broken inside the address, at a slash or before a dot, and not between its slashes
        assert!(
            ends.iter().any(|e| e.ends_with('/') && !e.ends_with("//"))
                || ends.iter().skip(1).any(|e| e.starts_with('.')),
            "{ends:?}"
        );
        // and nowhere else inside a word: every line ends at a space, a slash, a hyphen or before a
        // dot
        assert!(
            ends.iter().zip(ends.iter().skip(1)).all(|(a, b)| a.ends_with(['/', '-', ',', ' '])
                || b.starts_with('.')
                || text[..].contains(&format!("{a} {b}"))),
            "{ends:?}"
        );
        assert!(!ends.iter().any(|e| e.ends_with("https:/")), "{ends:?}");
        // and filled: no line of the address shorter than half the measure but the last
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
        // a quotation's mark goes with its word
        assert!((80..400).any(|w| set(w as f32, false).iter().any(|l| l.starts_with("“aloud"))));
        // in a cell too narrow for "paused—", the dash goes over and the word is not cut
        assert_eq!(set(56.0, false)[1..3], ["paused", "—then"]);
    }

    #[test]
    fn a_word_too_wide_breaks_at_its_hyphens_when_they_are_enough() {
        let f = faces();
        let mut m = Measurer::new(&f, Typo::plain(15.0, false), "en");
        let t = "Temperature";
        // hyphenation off for the paragraph: the word still takes its hyphens, not a cut
        // between any two letters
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
