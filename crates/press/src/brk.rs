//! Paragraph breaking: Knuth–Plass over boxes, glue and penalties (D. E. Knuth and M. F.
//! Plass, "Breaking Paragraphs into Lines", Software: Practice and Experience 11, 1981).
//! A paragraph is a list of items: boxes (words, fixed width), glue (spaces, which stretch
//! and shrink) and penalties (places a line may end, at a cost, such as a hyphen). Of every
//! way to break it into lines, the breaker finds the one whose lines together cost least.
//!
//! Pass 1 breaks without hyphenation at a tight tolerance; pass 2 adds hyphenation and
//! loosens; pass 3 is a first-fit that never fails (overfull lines are allowed only
//! when a single word is wider than the measure).

use crate::hyph::Patterns;
use crate::shape::Measurer;
use rustc_hash::FxHashMap;
use typeset_model::style;
use unicode_linebreak::{BreakOpportunity, linebreaks};

const INF: f32 = 10_000.0;
const FILL: f32 = 1.0e6;
const LINE_PENALTY: f64 = 10.0;
/// High on purpose: Literata's word space is narrow (0.2 em), so with TeX's usual 50 the
/// breaker hyphenated 16% of lines. At 1500 it is about 6% (Middlemarch, 30.5 em
/// measure), with the median word space stretched by 29%.
const HYPHEN_PENALTY: f32 = 1500.0;
const EXPLICIT_HYPHEN_PENALTY: f32 = 50.0;
const DOUBLE_HYPHEN_DEMERITS: f64 = 3000.0;
const FINAL_HYPHEN_DEMERITS: f64 = 5000.0;
const FITNESS_DEMERITS: f64 = 100.0;

#[derive(Clone, Copy, Debug)]
enum K {
    Box,
    Glue {
        y: f32,
        z: f32,
    },
    /// A possible break. `post` is width the next line gains if the break is taken (the
    /// start of a hyphenated word, drawn on its own).
    Pen {
        p: f32,
        flag: bool,
        post: f32,
    },
}

#[derive(Clone, Copy, Debug)]
pub(crate) struct Item {
    k: K,
    w: f32,
    /// Byte range of the text this item covers.
    s: u32,
    e: u32,
}

impl Item {
    fn is_box(&self) -> bool {
        matches!(self.k, K::Box)
    }
}

/// How a paragraph should be set.
#[derive(Clone, Copy, Debug)]
pub struct Shape {
    /// Width available to the first line and to the rest, in px.
    pub first: f32,
    pub rest: f32,
    pub justify: bool,
    pub hyphenate: bool,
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
}

/// Style lookup over a paragraph's spans.
pub struct Spans<'a> {
    pub spans: &'a [(usize, usize, u8)],
}

impl Spans<'_> {
    /// Width of text[a..b], shaping each style piece on its own.
    pub fn width(&self, m: &mut Measurer, text: &str, a: usize, b: usize) -> f32 {
        let mut w = 0.0;
        for &(s, e, st) in self.spans {
            if e <= a {
                continue;
            }
            if s >= b {
                break;
            }
            w += m.width(&text[s.max(a)..e.min(b)], st);
        }
        w
    }

    fn style_at(&self, i: usize) -> u8 {
        self.spans.iter().find(|&&(s, e, _)| s <= i && i < e).map(|x| x.2).unwrap_or(0)
    }

    pub fn single_style(&self, a: usize, b: usize) -> Option<u8> {
        let mut found = None;
        for &(s, e, st) in self.spans {
            if e <= a || s >= b {
                continue;
            }
            if s > a || e < b {
                return None;
            }
            found = Some(st);
        }
        found
    }
}

/// A book's own word on where a word may be hyphenated.
const SOFT_HYPHEN: char = '\u{ad}';

fn items(
    m: &mut Measurer,
    text: &str,
    breaks: &[(usize, BreakOpportunity)],
    spans: &Spans,
    sh: &Shape,
    hyph: Option<&Patterns>,
    lang: Option<&Patterns>,
) -> Vec<Item> {
    let mut out: Vec<Item> = Vec::with_capacity(text.len() / 3);
    let space = m.space;
    // a justified line's spaces only stretch, never shrink (as Apple Books sets one: TeX's
    // third of a space less read as crowded lines beside it)
    let (y, z) = if sh.justify { (space * 0.5, 0.0) } else { (0.0, 0.0) };
    let rag = space * 4.0;
    // the last word space's style and width (measured again only when the style changes)
    let mut last_space = (0u8, space);
    let mut prev = 0usize;
    // Some faces kern across the word space, and browsers then shape the whole run. That
    // kerning belongs to the space's glue: it vanishes with the glue at a line break, as
    // the space does. (glue item, last character before the space, its style, the space's)
    let mut pending: Option<(usize, char, u8, u8)> = None;
    for (i, &(idx, op)) in breaks.iter().enumerate() {
        // a dash ends a line and never starts one: it stays with the word before it, but
        // where the two are wider than a line together
        if let Some(&(next, _)) = breaks.get(i + 1)
            && text[idx..].starts_with('—')
            && !text[..idx].ends_with(char::is_whitespace)
            && spans.width(m, text, prev, prev + text[prev..next].trim_end().len()) <= sh.first.min(sh.rest)
        {
            continue;
        }
        let seg = &text[prev..idx];
        // only ASCII spaces are word spaces; a thin or non-breaking space is part of the word
        let content_len = seg.trim_end_matches([' ', '\t', '\n', '\r', '\u{2028}']).len();
        let (cs, ce) = (prev, prev + content_len);
        if ce > cs {
            if let (Some((gi, lc, sl, ss)), Some(rc)) = (pending.take(), text[cs..].chars().next()) {
                out[gi].w += m.space_kern(lc, sl, ss, rc, spans.style_at(cs));
                // and before it, the same (see below)
                if m.system_set(rc, spans.style_at(cs) & typeset_model::style::ITALIC != 0)
                    && !m.system_set(lc, sl & typeset_model::style::ITALIC != 0)
                {
                    out[gi].w += m.size * 0.05;
                }
            }
            push_word(&mut out, m, text, spans, (cs, ce), hyph, lang, sh.first.min(sh.rest));
        }
        let has_space = ce < idx && text[ce..idx].contains([' ', '\t']);
        let forced = op == BreakOpportunity::Mandatory;
        pending = None;
        if forced {
            out.push(Item { k: K::Glue { y: FILL, z: 0.0 }, w: 0.0, s: ce as u32, e: idx as u32 });
            out.push(Item { k: K::Pen { p: -INF, flag: false, post: 0.0 }, w: 0.0, s: ce as u32, e: idx as u32 });
        } else if has_space {
            // the space in its text's own style: an italic's may be wider
            let st = spans.style_at(ce);
            if st != last_space.0 {
                last_space = (st, m.width(" ", st));
            }
            let w = last_space.1;
            if sh.justify {
                out.push(Item { k: K::Glue { y, z }, w, s: ce as u32, e: idx as u32 });
            } else {
                // ragged right: the line's stretch lives only at its end
                out.push(Item { k: K::Glue { y: rag, z: 0.0 }, w: 0.0, s: ce as u32, e: ce as u32 });
                out.push(Item { k: K::Pen { p: 0.0, flag: false, post: 0.0 }, w: 0.0, s: ce as u32, e: ce as u32 });
                out.push(Item { k: K::Glue { y: -rag, z: 0.0 }, w, s: ce as u32, e: idx as u32 });
            }
            if let Some(lc) = text[cs..ce].chars().last() {
                pending = Some((out.len() - 1, lc, spans.style_at(ce - lc.len_utf8()), st));
                // after text set in a system fallback font (CJK), the browser may set the space
                // and what follows it in that font, whose widths are unknowable here: allow for it
                if m.system_set(lc, spans.style_at(ce - lc.len_utf8()) & typeset_model::style::ITALIC != 0) {
                    let i = out.len() - 1;
                    out[i].w += m.size * 0.05;
                }
            }
        } else if ce > cs {
            // break after a hyphen or dash with no space; after a soft hyphen, which shows
            // as one (where the text is not hyphenated, only if the word fits no line)
            let explicit = text[cs..ce].ends_with(['-', '\u{2010}']);
            let (p, w) = match text[cs..ce].ends_with(SOFT_HYPHEN) {
                true if hyph.is_some() => (HYPHEN_PENALTY, m.hyphen),
                true => (EMERGENCY_PENALTY, m.hyphen),
                false if explicit => (EXPLICIT_HYPHEN_PENALTY, 0.0),
                false => (0.0, 0.0),
            };
            let flag = explicit || w > 0.0;
            out.push(Item { k: K::Pen { p, flag, post: 0.0 }, w, s: ce as u32, e: ce as u32 });
        }
        prev = idx;
    }
    out
}

/// Where a line may break: Unicode's rules, and where they leave whole what print breaks:
/// after a dash, a quotation's opening mark next; and inside a web address, after each slash
/// and before each dot, but never between the two slashes after its scheme.
fn opportunities(text: &str) -> Vec<(usize, BreakOpportunity)> {
    let mut out: Vec<(usize, BreakOpportunity)> = linebreaks(text).collect();
    let quoted = |s: &str| {
        let word = s.trim_start_matches(['“', '‘', '«', '‹', '"', '\'', '’']);
        word.len() < s.len() && word.starts_with(char::is_alphanumeric)
    };
    let dashes = text.match_indices('—').map(|(i, d)| i + d.len());
    out.extend(dashes.filter(|&i| quoted(&text[i..])).map(|i| (i, BreakOpportunity::Allowed)));
    if !text.contains("://") && !text.contains("www.") {
        out.sort_by_key(|&(k, _)| k);
        return out;
    }
    let mut at = 0;
    for word in text.split_inclusive(char::is_whitespace) {
        let w = word.trim_end();
        if w.contains("://") || w.starts_with("www.") {
            let cs: Vec<(usize, char)> = w.char_indices().collect();
            for (i, &(j, c)) in cs.iter().enumerate() {
                let next = cs.get(i + 1).map(|x| x.1);
                let after_slash = c == '/' && next.is_some_and(|n| n != '/');
                let before_dot = c == '.' && i > 0 && next.is_some();
                let pos = if after_slash {
                    at + j + 1
                } else if before_dot {
                    at + j
                } else {
                    continue;
                };
                if !out.iter().any(|&(k, _)| k == pos) {
                    out.push((pos, BreakOpportunity::Allowed));
                }
            }
        }
        at += word.len();
    }
    out.sort_by_key(|&(k, _)| k);
    out
}

/// Penalty of a break inside a word too wide for any line: allowed, never preferred.
const EMERGENCY_PENALTY: f32 = 3000.0;

/// Where the word at `s..e` may be hyphenated (byte offsets into `text`), if anywhere. What an
/// apostrophe divides (l’électricité, children’s) is a word each to the patterns. Of each, its
/// letters, without the punctuation at its ends and a note's mark: at least six, in one
/// style, no capitals after the first.
pub(crate) fn syllable_cuts(text: &str, spans: &Spans, (s, e): (usize, usize), lang: &Patterns) -> Vec<usize> {
    let mut cuts = Vec::new();
    if e - s < 6 {
        return cuts;
    }
    let mut end = s;
    for part in text[s..e].split_inclusive(['\'', '’']) {
        let from = end;
        end += part.len();
        let mark = |i: usize| spans.style_at(i) & (style::SUP | style::SUB) != 0;
        let mut letters = part.char_indices().map(|(i, c)| (from + i, c)).filter(|(_, c)| c.is_alphabetic());
        let Some((a, first)) = letters.next() else { continue };
        let (last, c) = letters.rfind(|&(i, _)| !mark(i)).unwrap_or((a, first));
        let b = last + c.len_utf8();
        let core = &text[a..b];
        if core.chars().count() < 6
            || !core.chars().all(char::is_alphabetic)
            || core.chars().skip(1).any(char::is_uppercase)
            || spans.single_style(a, b).is_none_or(|st| st & style::CODE != 0)
        {
            continue;
        }
        let syll = lang.syllables(core);
        let mut at = a;
        cuts.extend(syll[..syll.len() - 1].iter().map(|s| {
            at += s.len();
            at
        }));
    }
    cuts
}

/// Words cut already, by style: the boxes and breaks of each, from its start.
pub(crate) type Cut = Vec<FxHashMap<Box<str>, Box<[Item]>>>;

/// A word as boxes with the breaks it allows between them (`cut_word`). What becomes of the
/// usual one, of one style, narrower than a line and hyphenated by its language, is the same
/// wherever it stands, so it is worked out once.
#[allow(clippy::too_many_arguments)]
fn push_word(
    out: &mut Vec<Item>,
    m: &mut Measurer,
    text: &str,
    spans: &Spans,
    (cs, ce): (usize, usize),
    hyph: Option<&Patterns>,
    lang: Option<&Patterns>,
    limit: f32,
) {
    let word = &text[cs..ce];
    let style = spans.single_style(cs, ce).filter(|_| hyph.is_some() && !by_book(text, (cs, ce)));
    let Some(st) = style.filter(|&st| m.width(word, st) <= limit) else {
        return cut_word(out, m, text, spans, (cs, ce), hyph, lang, limit);
    };
    let i = usize::from(st);
    if m.cut.get(i).is_none_or(|words| !words.contains_key(word)) {
        let (mut items, whole) = (Vec::new(), [(0, word.len(), st)]);
        cut_word(&mut items, m, word, &Spans { spans: &whole }, (0, word.len()), hyph, lang, limit);
        if m.cut.len() <= i {
            m.cut.resize_with(i + 1, FxHashMap::default);
        }
        m.cut[i].insert(word.into(), items.into());
    }
    let at = cs as u32;
    out.extend(m.cut[i][word].iter().map(|it| Item { s: it.s + at, e: it.e + at, ..*it }));
}

/// A word its book hyphenates is hyphenated there only.
fn by_book(text: &str, (cs, ce): (usize, usize)) -> bool {
    text[..ce].ends_with(SOFT_HYPHEN) || text[..cs].ends_with(SOFT_HYPHEN)
}

/// A word as boxes with the breaks between them. Normally those are its hyphenation
/// points (with `hyph`); a word wider than any line (a long compound, a rule of dashes, a
/// URL) breaks at its hyphens (with `lang`, even where hyphenation is otherwise off) if
/// they are enough, and otherwise also between any two of its characters without a
/// hyphen, never preferred, so no line is ever wider than its measure.
#[allow(clippy::too_many_arguments)]
fn cut_word(
    out: &mut Vec<Item>,
    m: &mut Measurer,
    text: &str,
    spans: &Spans,
    (cs, ce): (usize, usize),
    hyph: Option<&Patterns>,
    lang: Option<&Patterns>,
    limit: f32,
) {
    let full = spans.width(m, text, cs, ce);
    let word = &text[cs..ce];
    let over = full > limit;
    let syl_lang = if over { hyph.or(lang) } else { hyph };
    let syl: Vec<usize> = match syl_lang {
        Some(l) if !by_book(text, (cs, ce)) => syllable_cuts(text, spans, (cs, ce), l),
        _ => Vec::new(),
    };
    // a word too wide that its hyphens can set breaks only at them; one they cannot also
    // breaks anywhere, never preferred. (offset, with a hyphen)
    let syllables_do = over && !syl.is_empty() && {
        let mut a = cs;
        let mut ok = true;
        for (i, &c) in syl.iter().chain(std::iter::once(&ce)).enumerate() {
            let hyphen = if i < syl.len() { m.hyphen } else { 0.0 };
            ok &= spans.width(m, text, a, c) + hyphen <= limit;
            a = c;
        }
        ok
    };
    let cuts: Vec<(usize, bool)> = if over && !syllables_do {
        word.char_indices()
            .skip(1)
            .filter(|&(_, c)| !combining(c))
            .map(|(i, _)| (cs + i, syl.binary_search(&(cs + i)).is_ok()))
            .collect()
    } else {
        syl.iter().map(|&c| (c, true)).collect()
    };
    if cuts.is_empty() {
        out.push(Item { k: K::Box, w: full, s: cs as u32, e: ce as u32 });
        return;
    }
    if cuts.len() < 2 * STRETCH {
        push_pieces(out, m, text, spans, (cs, ce), full, &cuts);
        return;
    }
    // Each cut below is measured with all of the word either side of it, so a word of
    // thousands of characters (encoded data, a page with no spaces) is taken a stretch at a
    // time. What the letters either side of a stretch's end are kerned by is in the box
    // after it, and taken back if the line is broken there.
    let mut a = cs;
    for part in cuts.chunks(STRETCH) {
        let &(b, hyphen) = part.last().expect("a chunk is never empty");
        let w = spans.width(m, text, a, b);
        push_pieces(out, m, text, spans, (a, b), w, &part[..part.len() - 1]);
        let near = |i: usize, by: isize| {
            let step = |j: usize| if by < 0 { text.floor_char_boundary(j - 1) } else { text.ceil_char_boundary(j + 1) };
            (0..by.abs()).fold(i, |j, _| if (by < 0 && j > cs) || (by > 0 && j < ce) { step(j) } else { j })
        };
        let (l, r) = (near(b, -4), near(b, 4));
        let join = spans.width(m, text, l, r) - spans.width(m, text, l, b) - spans.width(m, text, b, r);
        let (p, w) = if hyphen { (HYPHEN_PENALTY, m.hyphen) } else { (EMERGENCY_PENALTY, 0.0) };
        out.push(Item { k: K::Pen { p, flag: hyphen, post: -join }, w, s: b as u32, e: b as u32 });
        out.push(Item { k: K::Box, w: join, s: b as u32, e: b as u32 });
        a = b;
    }
    let w = spans.width(m, text, a, ce);
    out.push(Item { k: K::Box, w, s: a as u32, e: ce as u32 });
}

/// The most cuts of a word measured together (`cut_word`).
const STRETCH: usize = 64;

/// A word, or a stretch of a long one, `full` wide, as its pieces between `cuts`.
fn push_pieces(
    out: &mut Vec<Item>,
    m: &mut Measurer,
    text: &str,
    spans: &Spans,
    (cs, ce): (usize, usize),
    full: f32,
    cuts: &[(usize, bool)],
) {
    let mut pieces: Vec<(usize, usize, f32)> = Vec::with_capacity(cuts.len() + 1);
    let mut a = cs;
    for c in cuts.iter().map(|c| c.0).chain(std::iter::once(ce)) {
        pieces.push((a, c, spans.width(m, text, a, c)));
        a = c;
    }
    // scale pieces so they sum to the whole word (kerning and ligatures across cuts)
    let sum: f32 = pieces.iter().map(|p| p.2).sum();
    let k = if sum > 0.0 { full / sum } else { 1.0 };
    // At a break the browser draws the word's two parts each on its own, so their widths
    // differ from their shares of the whole word (kerning and ligatures across the cut, and
    // rounding): the break carries both corrections, which count only if it is taken.
    let hw = m.hyphen;
    let mut scaled_prefix = 0.0;
    for (i, &(a, b, w)) in pieces.iter().enumerate() {
        if i > 0 {
            let pre = spans.width(m, text, cs, a) - scaled_prefix;
            let post = spans.width(m, text, a, ce) - (full - scaled_prefix);
            let hyphen = cuts[i - 1].1;
            let (p, w) = if hyphen { (HYPHEN_PENALTY, hw + pre) } else { (EMERGENCY_PENALTY, pre) };
            out.push(Item { k: K::Pen { p, flag: hyphen, post }, w, s: a as u32, e: a as u32 });
        }
        out.push(Item { k: K::Box, w: w * k, s: a as u32, e: b as u32 });
        scaled_prefix += w * k;
    }
}

/// Combining marks stay with the character before them.
fn combining(c: char) -> bool {
    matches!(c as u32, 0x300..=0x36F | 0x1AB0..=0x1AFF | 0x1DC0..=0x1DFF | 0x20D0..=0x20FF | 0xFE20..=0xFE2F | 0xFE00..=0xFE0F | 0x200D)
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

/// The least-demerits breaks of `its` (item indices), or None when no way of breaking it
/// keeps every line's badness within `tolerance`.
fn knuth_plass(its: &[Item], sh: &Shape, tolerance: f64) -> Option<Vec<usize>> {
    let sums = sums(its);
    let width = |line: u32| if line == 0 { sh.first } else { sh.rest };
    // every break found (the paragraph's start first), and those a line may still start
    // after (`active`), each with the first item of the line after it (`starts`)
    let mut nodes: Vec<Node> =
        vec![Node { at: usize::MAX, line: 0, fit: 1, total: 0.0, prev: u32::MAX, hyph: false, post: 0.0 }];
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
            let fit = if ratio < -0.5 {
                0
            } else if ratio <= 0.5 {
                1
            } else if ratio <= 1.0 {
                2
            } else {
                3
            };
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
fn first_fit(its: &[Item], sh: &Shape) -> Vec<usize> {
    let sums = sums(its);
    let mut out = Vec::new();
    let mut st = line_start(its, usize::MAX);
    let mut line = 0u32;
    let mut last_ok: Option<usize> = None;
    let mut post = 0.0f32;
    let post_of = |i: usize| if let K::Pen { post, .. } = its[i].k { post } else { 0.0 };
    let mut b = 0;
    while b < its.len() {
        let (pw, forced, legal) = match its[b].k {
            K::Pen { p, .. } => (its[b].w, p <= -INF, p < INF),
            K::Glue { .. } => (0.0, false, b > 0 && its[b - 1].is_box()),
            K::Box => (0.0, false, false),
        };
        if legal {
            let l = if line == 0 { sh.first } else { sh.rest };
            let w = sums.w[b] - sums.w[st] + pw + post;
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
                post = 0.0;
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
    let sh = Shape { first: f32::INFINITY, rest: f32::INFINITY, justify: false, hyphenate: false };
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
    let (its, brks) = match knuth_plass(&its, sh, tol1) {
        Some(b) => (its, b),
        None => {
            let hy = if sh.hyphenate { lang } else { None };
            let its2 = if hy.is_some() { items(m, text, &breaks, &sp, sh, hy, lang) } else { its };
            match knuth_plass(&its2, sh, if sh.justify { 2000.0 } else { 5000.0 }) {
                Some(b) => (its2, b),
                None => {
                    let b = first_fit(&its2, sh);
                    (its2, b)
                }
            }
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
        lines.push(Line { s, e, hyph, natural, spaces, justify: sh.justify && !forced && li + 1 < brks.len() });
        prev = b;
    }
    lines
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::shape::{Measurer, Typeface, Typo};

    fn faces() -> Typeface {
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
                let sh = Shape { first: 900.0, rest: 900.0, justify, hyphenate: false };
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
        let sh = Shape { first: 320.0, rest: 320.0, justify: true, hyphenate: false };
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
            let sh = Shape { first: rest - 20.0, rest, justify: true, hyphenate: true };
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
        let sh = Shape { first: 560.0 - 25.0, rest: 560.0, justify: true, hyphenate: true };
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
        let sh = Shape { first: 260.0, rest: 260.0, justify: true, hyphenate: false };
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
            let sh = Shape { first: w, rest: w, justify, hyphenate: false };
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
    fn a_word_is_hyphenated_either_side_of_an_apostrophe_and_without_its_notes_mark() {
        let cut = |lang: &str, text: &str, spans: &[(usize, usize, u8)]| {
            let cuts = syllable_cuts(text, &Spans { spans }, (0, text.len()), &crate::hyph::patterns(lang));
            let ends = cuts.iter().copied().chain([text.len()]);
            let starts = [0].into_iter().chain(cuts.iter().copied());
            starts.zip(ends).map(|(a, b)| &text[a..b]).collect::<Vec<_>>().join("-")
        };
        let plain = |lang: &str, t: &str| cut(lang, t, &[(0, t.len(), 0)]);
        assert_eq!(plain("fr", "l’électricité,"), "l’élec-tri-ci-té,");
        assert_eq!(plain("it", "«dell'amministrazione»"), "«dell'am-mi-ni-stra-zio-ne»");
        assert_eq!(plain("en", "(children’s"), "(chil-dren’s");
        assert_eq!(plain("en", "couldn’t"), "couldn’t");
        // a figure or a letter above the line is the note's; a word in two styles is left whole
        // (code is never hyphenated)
        assert_eq!(cut("en", "extensive", &[(0, 9, style::CODE)]), "extensive");
        assert_eq!(cut("en", "extensive.12", &[(0, 10, 0), (10, 12, style::SUP)]), "ex-ten-sive.12");
        assert_eq!(cut("en", "extensivea", &[(0, 9, 0), (9, 10, style::SUP)]), "ex-ten-sivea");
        assert_eq!(cut("en", "extensive", &[(0, 2, style::ITALIC), (2, 9, 0)]), "extensive");
        assert_eq!(cut("fr", "l’électricité", &[(0, 4, 0), (4, 17, style::ITALIC)]), "l’élec-tri-ci-té");
    }

    #[test]
    fn a_word_too_wide_breaks_at_its_hyphens_when_they_are_enough() {
        let f = faces();
        let mut m = Measurer::new(&f, Typo::plain(15.0, false), "en");
        let t = "Temperature";
        // hyphenation off for the paragraph: the word still takes its hyphens, not a cut
        // between any two letters
        let sh = Shape { first: 60.0, rest: 60.0, justify: false, hyphenate: false };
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
        let sh = Shape { first: 300.0, rest: 300.0, justify: true, hyphenate: true };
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
        let sh = Shape { first: 500.0, rest: 470.0, justify: false, hyphenate: false };
        let lines = break_lines(&mut m, text, &spans, &sh, None);
        assert_eq!(lines.len(), 2);
        assert_eq!(&text[lines[0].s as usize..lines[0].e as usize], "Since I can do no good because a woman,");
    }
}
