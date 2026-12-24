//! A paragraph as the breaker takes it (brk.rs): its words as boxes, its spaces as glue, and the
//! places a line may end, each at what it costs: between words, after a dash, at a hyphen, and
//! where nothing else fits, anywhere.

use crate::brk::Shape;
use crate::hyph::Patterns;
use crate::shape::Measurer;
use rustc_hash::FxHashMap;
use typeset_model::style;
use unicode_linebreak::{BreakOpportunity, linebreaks};

pub(crate) const INF: f32 = 10_000.0;
/// High on purpose: Literata's word space is narrow (0.2 em), so with TeX's usual 50 the
/// breaker hyphenated 16% of lines. At 1500 it is about 6% (Middlemarch, 30.5 em
/// measure), with the median word space stretched by 29%.
const HYPHEN_PENALTY: f32 = 1500.0;
const EXPLICIT_HYPHEN_PENALTY: f32 = 50.0;

#[derive(Clone, Copy, Debug)]
pub(crate) enum K {
    Box,
    /// A word space: what it may stretch by. (None shrinks: a justified line's spaces shrunk by
    /// TeX's third read as crowded.)
    Glue {
        y: f32,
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
    pub(crate) k: K,
    pub(crate) w: f32,
    /// Byte range of the text this item covers.
    pub(crate) s: u32,
    pub(crate) e: u32,
}

impl Item {
    pub(crate) fn is_box(&self) -> bool {
        matches!(self.k, K::Box)
    }
}

/// Style lookup over a paragraph's spans.
pub struct Spans<'a> {
    pub spans: &'a [(usize, usize, u8)],
}

impl Spans<'_> {
    /// Width of text[a..b], shaping each style piece on its own.
    pub fn width(&self, m: &mut Measurer, text: &str, a: usize, b: usize) -> f32 {
        let mut w = 0.0;
        for &(s, e, st) in spans_of(self.spans, a, b) {
            w += m.width(&text[s.max(a)..e.min(b)], st);
        }
        w
    }

    pub(crate) fn style_at(&self, i: usize) -> u8 {
        spans_of(self.spans, i, i + 1).first().map_or(0, |x| x.2)
    }

    /// The one style all of `a..b` is in, if it is in one.
    pub fn single_style(&self, a: usize, b: usize) -> Option<u8> {
        match spans_of(self.spans, a, b) {
            &[(s, e, st)] if s <= a && b <= e => Some(st),
            _ => None,
        }
    }
}

/// The spans that have some of `a..b` in them. Spans are in the order of the text and none
/// overlaps another, so they are searched for by halves: a block may have thousands.
pub(crate) fn spans_of(spans: &[(usize, usize, u8)], a: usize, b: usize) -> &[(usize, usize, u8)] {
    // (most paragraphs are one span)
    if let &[(s, e, _)] = spans
        && s <= a
        && b <= e
    {
        return spans;
    }
    let from = spans.partition_point(|&(_, e, _)| e <= a);
    let to = from + spans[from..].partition_point(|&(s, ..)| s < b);
    &spans[from..to]
}

/// `text` without the word spaces it ends in. (A thin or a non-breaking space is part of its
/// word.)
pub(crate) fn unspaced(text: &str) -> &str {
    text.trim_end_matches([' ', '\t', '\n', '\r', '\u{2028}'])
}

/// A book's own word on where a word may be hyphenated.
pub(crate) const SOFT_HYPHEN: char = '\u{ad}';

pub(crate) fn items(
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
    let y = space * 0.5;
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
        let content_len = unspaced(seg).len();
        let (cs, ce) = (prev, prev + content_len);
        if ce > cs {
            if let (Some((gi, lc, sl, ss)), Some(rc)) = (pending.take(), text[cs..].chars().next()) {
                out[gi].w += m.space_kern(lc, sl, ss, rc, spans.style_at(cs));
                // and before it, the same (see below)
                if m.system_set(rc, spans.style_at(cs) & typeset_model::style::ITALIC != 0)
                    && !m.system_set(lc, sl & typeset_model::style::ITALIC != 0)
                {
                    out[gi].w += m.typo.size * 0.05;
                }
            }
            push_word(&mut out, m, text, spans, (cs, ce), hyph, lang, sh.first.min(sh.rest));
        }
        let has_space = ce < idx && text[ce..idx].contains([' ', '\t']);
        let forced = op == BreakOpportunity::Mandatory;
        pending = None;
        if forced {
            out.push(Item { k: K::Pen { p: -INF, flag: false, post: 0.0 }, w: 0.0, s: ce as u32, e: idx as u32 });
        } else if has_space {
            // the space in its text's own style: an italic's may be wider
            let st = spans.style_at(ce);
            if st != last_space.0 {
                last_space = (st, m.width(" ", st));
            }
            let w = last_space.1;
            if sh.justify {
                out.push(Item { k: K::Glue { y }, w, s: ce as u32, e: idx as u32 });
            } else {
                // ragged right: the line's stretch lives only at its end
                out.push(Item { k: K::Glue { y: rag }, w: 0.0, s: ce as u32, e: ce as u32 });
                out.push(Item { k: K::Pen { p: 0.0, flag: false, post: 0.0 }, w: 0.0, s: ce as u32, e: ce as u32 });
                out.push(Item { k: K::Glue { y: -rag }, w, s: ce as u32, e: idx as u32 });
            }
            if let Some(lc) = text[cs..ce].chars().last() {
                pending = Some((out.len() - 1, lc, spans.style_at(ce - lc.len_utf8()), st));
                // after text set in a system fallback font (CJK), the browser may set the space
                // and what follows it in that font, whose widths are unknowable here: allow for it
                if m.system_set(lc, spans.style_at(ce - lc.len_utf8()) & typeset_model::style::ITALIC != 0) {
                    let i = out.len() - 1;
                    out[i].w += m.typo.size * 0.05;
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
pub(crate) fn opportunities(text: &str) -> Vec<(usize, BreakOpportunity)> {
    let mut out: Vec<(usize, BreakOpportunity)> = linebreaks(text).collect();
    let quoted = |s: &str| {
        let word = s.trim_start_matches(['“', '‘', '«', '‹', '"', '\'', '’']);
        word.len() < s.len() && word.starts_with(char::is_alphanumeric)
    };
    let dashes = text.match_indices('—').map(|(i, d)| i + d.len());
    out.extend(dashes.filter(|&i| quoted(&text[i..])).map(|i| (i, BreakOpportunity::Allowed)));
    if text.contains("://") || text.contains("www.") {
        out.extend(in_addresses(text).map(|i| (i, BreakOpportunity::Allowed)));
    }
    // (Unicode's first where two are at one place: the sort keeps their order)
    out.sort_by_key(|&(k, _)| k);
    out.dedup_by_key(|&mut (k, _)| k);
    out
}

/// Where the web addresses in `text` may break: after a slash not followed by another, and
/// before a dot.
fn in_addresses(text: &str) -> impl Iterator<Item = usize> + '_ {
    let mut at = 0;
    let words = text.split_inclusive(char::is_whitespace).map(move |word| {
        at += word.len();
        (at - word.len(), word.trim_end())
    });
    words.filter(|(_, w)| w.contains("://") || w.starts_with("www.")).flat_map(|(at, w)| {
        let pairs = w.char_indices().zip(w.chars().skip(1).map(Some).chain([None]));
        pairs.filter_map(move |((i, c), next)| match (c, next) {
            ('/', Some(n)) if n != '/' => Some(at + i + 1),
            ('.', Some(_)) if i > 0 => Some(at + i),
            _ => None,
        })
    })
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

#[cfg(test)]
mod tests {
    use super::*;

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
}
