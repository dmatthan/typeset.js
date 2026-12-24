//! Hanging punctuation: marks at the ends of a line are set partly outside the column, because a
//! line that ends in a full stop otherwise looks shorter than the lines around it. The breaker
//! counts the marks as narrower (brk.rs), and the line's box is widened to hold them (fill.rs).

use crate::brk::Shape;
use crate::items::{INF, Item, K, Spans};
use crate::shape::Measurer;

/// How far a line extends past its box at its start and at its end, in px.
pub type Hang = (f32, f32);

/// How far a character hangs at the start and at the end of a line, as a fraction of its width. The
/// numbers are the defaults of microtype, the TeX package for this.
fn of(c: char) -> Hang {
    match c {
        '.' => (0.0, 0.7),
        ',' | ':' | '-' | '\u{2010}' => (0.0, 0.5),
        ';' => (0.0, 0.3),
        '!' | '?' => (0.0, 0.1),
        '…' => (0.1, 0.2),
        '–' => (0.2, 0.2),
        '—' => (0.15, 0.15),
        '‘' | '’' | '\'' => (0.3, 0.4),
        '“' | '”' | '"' => (0.3, 0.3),
        '‚' | '„' => (0.4, 0.4),
        '‹' => (0.4, 0.3),
        '›' => (0.3, 0.4),
        '«' | '»' => (0.2, 0.2),
        '(' | '[' => (0.1, 0.0),
        ')' | ']' => (0.0, 0.2),
        _ => (0.0, 0.0),
    }
}

/// For each item: how far a line ending there hangs at its end, and how far the next line hangs at
/// its start. The extra last entry is for the paragraph's first line. Empty without `sh.hang`.
pub(crate) fn hangs(m: &mut Measurer, its: &[Item], text: &str, spans: &Spans, sh: &Shape) -> Vec<Hang> {
    if !sh.hang {
        return Vec::new();
    }
    let hyphen = of('-').1 * m.hyphen;
    // Nearly every word begins and ends with a letter, which does not hang.
    let plain = |i: usize| text.as_bytes().get(i).is_none_or(u8::is_ascii_alphanumeric);
    let mut px = |c: char, at: usize, part: f32| match part {
        0.0 => 0.0,
        _ => part * m.width(c.encode_utf8(&mut [0; 4]), spans.style_at(at)),
    };
    let mut out = vec![(0.0, 0.0); its.len() + 1];
    // `end` is how far the last box hangs at the end of a line. `since` is the first item after
    // that box: a line starting after any item from there on starts with the next box.
    let (mut end, mut since) = (0.0, None);
    for (i, it) in its.iter().enumerate() {
        let (s, e) = (it.s as usize, it.e as usize);
        match it.k {
            K::Box => {
                if !plain(s) {
                    let c = text[s..].chars().next().unwrap_or(' ');
                    let start = px(c, s, of(c).0);
                    out[since.unwrap_or(0)..i].iter_mut().for_each(|at| at.1 = start);
                    if since.is_none() && !sh.mark {
                        out[its.len()].1 = start;
                    }
                }
                since = Some(i + 1);
                end = 0.0;
                if sh.justify && e > s && !plain(e - 1) {
                    let c = text[..e].chars().next_back().unwrap_or(' ');
                    end = px(c, e - c.len_utf8(), of(c).1);
                }
            }
            // The last line of a paragraph hangs too, although it is not justified. Otherwise a
            // line that fits only because it hangs would be broken before its end, and an empty
            // line would follow. A line that starts between the last box and this break is empty
            // and hangs nothing, so `since` moves to this item.
            K::Pen { p, .. } if p <= -INF => {
                out[i].0 = std::mem::take(&mut end);
                since = Some(i);
            }
            K::Pen { flag: true, .. } if it.w > 0.0 && sh.justify => out[i].0 = hyphen,
            _ => out[i].0 = end,
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Typo;
    use crate::brk::{break_lines, tests::faces};

    /// Each line has the hang of its first and last characters, and its box is wider by that much.
    #[test]
    fn marks_at_a_lines_ends_hang_in_the_margins() {
        let f = faces();
        let mut m = Measurer::new(&f, Typo::plain(19.0, false), "en");
        let text = "“One, two.” “Three, four.” He said: “Five; six.” “Seven, eight,” said she. “Nine, ten.” “Eleven.” \
                    “Twelve, thirteen,” he said, “fourteen.” “Fifteen, sixteen.” An extraordinary circumstance.";
        let en = crate::hyph::english();
        let mut wide = |c: &str| m.width(c, 0);
        let (quote, stop, comma) = (0.3 * wide("“"), 0.7 * wide("."), 0.5 * wide(","));
        let hyphen = 0.5 * m.hyphen;
        let mut met = [0; 4];
        for rest in (100..300).map(|w| w as f32) {
            let sh = Shape { first: rest, rest, justify: true, hyphenate: true, hang: true, mark: false };
            for l in break_lines(&mut m, text, &[(0, text.len(), 0)], &sh, Some(&en)) {
                let t = &text[l.s as usize..l.e as usize];
                let (start, end) = l.hang;
                assert!(!t.is_empty(), "an empty line at a measure of {rest} px");
                assert_eq!(start, if t.starts_with('“') { quote } else { 0.0 }, "{t} at {rest}");
                assert!(l.natural <= rest + start + end + 0.01, "{t} at {rest}");
                let (kind, want) = match t.chars().next_back() {
                    _ if l.hyph => (Some(0), hyphen),
                    Some('.') => (Some(1), stop),
                    Some(',') => (Some(2), comma),
                    Some('”') => (Some(3), 0.3 * m.width("”", 0)),
                    Some(':' | ';') => continue,
                    _ => (None, 0.0),
                };
                assert_eq!(end, want, "{t} at {rest}");
                kind.into_iter().for_each(|k: usize| met[k] += 1);
            }
            // Ragged lines hang only at the start. Without `hang`, nothing hangs.
            let ragged = Shape { justify: false, ..sh };
            let lines = break_lines(&mut m, text, &[(0, text.len(), 0)], &ragged, None);
            assert!(lines.iter().all(|l| l.hang.1 == 0.0) && lines[0].hang.0 > 0.0);
            let plain = Shape { hang: false, ..sh };
            let lines = break_lines(&mut m, text, &[(0, text.len(), 0)], &plain, None);
            assert!(lines.iter().all(|l| l.hang == (0.0, 0.0)));
        }
        assert!(met.iter().all(|&n| n > 0), "{met:?}");
    }
}
