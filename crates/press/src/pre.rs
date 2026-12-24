//! A code block set on the press's rows: in the monospace face, at the largest size up to
//! 0.82 of the text's at which its longest line fits the measure; a line still too wide
//! wraps at its last space that fits (or, with none, where it must), and goes on hung two
//! characters in.

use crate::fill::{PLine, Para, Params, flag};
use crate::shape::{CODE_SCALE, Measurer, Mono};
use typeset_model::Block;
use typeset_model::utf16::U16Cursor;

/// A code block's lines, whole (never split across columns), a row above and below.
pub(crate) fn set_pre(m: &mut Measurer, mono: &mut Mono, b: &Block, bi: u32, p: &Params) -> Para {
    let em = p.typo.size;
    // the largest size, up to CODE_SCALE of the text's, at which the longest line fits the measure
    // (the face's advance is 0.6 em); below 0.55, lines wrap instead
    let longest = b.text.split('\n').map(|l| l.chars().count()).max().unwrap_or(1).max(1) as f32;
    let fit = p.measure / (longest * 0.6) * 0.99;
    let size = (((em * CODE_SCALE).min(fit) * 4.0).floor() / 4.0).max((em * 0.55 * 4.0).ceil() / 4.0);
    let wide = |t: &str, mono: &mut Mono, m: &mut Measurer| {
        mono.width(size, p.typo.round, p.typo.app_units, t).unwrap_or_else(|| m.width(t, 0) * size / em)
    };
    let mut cur = U16Cursor::new(&b.text);
    let mut lines = Vec::new();
    let mut at = 0usize;
    let hang = mono.width(size, p.typo.round, p.typo.app_units, "  ").unwrap_or(size * 1.2);
    for line in b.text.split('\n') {
        let mut start = at;
        let end = at + line.len();
        let mut x = 0.0;
        let mut chars = line.chars().count();
        loop {
            let room = p.measure - x;
            let rest = &b.text[start..end];
            let end_of = |n: usize| rest.char_indices().nth(n).map_or(end, |(i, _)| start + i);
            let guess = ((room / (size * 0.6)) as usize).clamp(1, chars.max(1));
            let lo = longest_fit(chars, guess, |n| wide(&b.text[start..end_of(n)], mono, m) <= room);
            let mut stop = end_of(lo);
            if stop == start {
                stop = end.min(start + b.text[start..].chars().next().map(char::len_utf8).unwrap_or(0));
            }
            let mut next = stop;
            if stop < end {
                if let Some(sp) = Some(stop)
                    .filter(|&i| b.text[i..].starts_with(' '))
                    .or_else(|| b.text[start..stop].rfind(' ').map(|i| start + i))
                    .filter(|&i| !b.text[start..i].trim_start().is_empty())
                {
                    stop = b.text[start..sp].trim_end_matches(' ').len() + start;
                    next = sp;
                }
                next += b.text[next..end].len() - b.text[next..end].trim_start_matches(' ').len();
            }
            let w = if stop > start { wide(&b.text[start..stop], mono, m) } else { 0.0 };
            let f = if start == 0 { flag::SIZED | flag::FIRST } else { flag::SIZED };
            lines.push(PLine {
                col: 0,
                row: 0,
                block: bi,
                s: cur.at(start),
                e: cur.at(stop),
                x,
                avail: room,
                natural: w,
                spaces: (size * 16.0) as u16,
                flags: f,
            });
            if next >= end {
                break;
            }
            chars -= b.text[start..next].chars().count();
            start = next;
            x = hang;
        }
        at = end + 1;
    }
    Para { lines, space_before: 1, space_after: 1, keep_with_next: false, whole: true }
}

/// The most characters of a piece, of `chars` in all, that fit (`fits(n)`: the first `n`
/// do). A piece only widens as it grows, so its length is searched for from `guess` (the
/// face's advance), outward and then by halves: a line many times the measure costs a few
/// measurements, not one per character.
fn longest_fit(chars: usize, guess: usize, mut fits: impl FnMut(usize) -> bool) -> usize {
    // `lo` characters fit, `hi` do not
    let (mut lo, mut hi) = (0, chars + 1);
    let mut step = 1;
    if fits(guess) {
        lo = guess;
        while lo < chars {
            let n = (lo + step).min(chars);
            if !fits(n) {
                hi = n;
                break;
            }
            lo = n;
            step *= 2;
        }
    } else {
        hi = guess;
        while hi > step {
            let n = hi - step;
            if fits(n) {
                lo = n;
                break;
            }
            hi = n;
            step *= 2;
        }
    }
    while lo + 1 < hi {
        let mid = (lo + hi) / 2;
        if fits(mid) {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    lo
}
