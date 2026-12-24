//! Finds the place of a highlight in a book, or in a later version of the book. Bookmarks and the
//! reading position are found in the same way.
//!
//! An anchor has the place where the highlight was (block key, UTF-16 offsets), its text (`quote`),
//! a few characters before and after it (`prefix`, `suffix`), and optionally its position in the
//! book (`pos`, 0 to 1). There are four outcomes, tried in this order:
//!
//! 1. **same**: the quote is at the stored place.
//! 2. **moved**: the exact quote, folded as for searching, is elsewhere in its block or in the
//!    book. Of several occurrences, the one whose context and position agree best is taken.
//! 3. **changed**: the quote was reworded. The place is the stretch of a paragraph that has most of
//!    its words, if it has enough of them and agrees clearly better than any other stretch.
//! 4. **lost**: the quote was not found. This is preferred to a place that is probably wrong.

use crate::find::{fold_block, fold_str};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use typeset_model::{Book, unspaced, weight, within_word};

#[derive(Deserialize, Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Anchor {
    /// Block key in hex, as in the reader's own anchors.
    pub key: String,
    pub s: u32,
    pub e: u32,
    pub quote: String,
    /// The text before and after the quote. Empty at the edge of a paragraph, and None if it is not
    /// known, as for a highlight that a page gives only as text.
    #[serde(default)]
    pub prefix: Option<String>,
    #[serde(default)]
    pub suffix: Option<String>,
    /// Position in the book, counted in blocks (0 to 1), if known.
    #[serde(default)]
    pub pos: Option<f32>,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum How {
    Same,
    Moved,
    Changed,
    Lost,
}

#[derive(Serialize, Clone, Debug)]
pub struct Placed {
    pub key: String,
    pub s: u32,
    pub e: u32,
    pub how: How,
}

struct Folded {
    key: u64,
    /// Index of the block in reading order.
    n: usize,
    /// Index among the blocks with text, as in `Index::words`.
    w: usize,
    text: String,
    map: Vec<u32>,
}

/// Finds places in one book. It has the blocks by key and, once it is needed, an index of the
/// folded text.
pub struct Anchorer<'a> {
    book: &'a Book,
    by_key: HashMap<u64, (usize, usize)>,
    total: usize,
    index: std::cell::OnceCell<Index>,
}

/// The folded text and the words of every block, and for each word the blocks that have it.
struct Index {
    blocks: Vec<Folded>,
    words: Vec<Vec<(usize, usize)>>,
    postings: HashMap<String, Vec<u32>>,
}

/// How far the end of `a` agrees with the end of `b`: the number of equal characters, as a share of
/// the shorter one. If both are empty (at the edge of a paragraph) the result is only 0.5, because
/// many paragraphs start with the same word.
fn tail_agree(a: &str, b: &str) -> f32 {
    let n = a.chars().rev().zip(b.chars().rev()).take_while(|(x, y)| x == y).count();
    let len = a.chars().count().min(b.chars().count());
    // A length under 12 counts as 12, because a few characters are weak evidence.
    if a.is_empty() && b.is_empty() {
        0.5
    } else if len == 0 {
        0.0
    } else {
        n as f32 / len.max(12) as f32
    }
}
fn head_agree(a: &str, b: &str) -> f32 {
    let n = a.chars().zip(b.chars()).take_while(|(x, y)| x == y).count();
    let len = a.chars().count().min(b.chars().count());
    if a.is_empty() && b.is_empty() {
        0.5
    } else if len == 0 {
        0.0
    } else {
        n as f32 / len.max(12) as f32
    }
}

/// Folds a context in the same way as a block's text, but keeps a space at its start. Folding drops
/// a leading space, and in the block there is one before the context.
fn fold_ctx(s: &str) -> String {
    let f = fold_block(s).0;
    if s.starts_with(char::is_whitespace) { format!(" {f}") } else { f }
}

/// A quote of this length (in letters, see `weight`) is enough evidence by itself. For a shorter
/// one the context has to agree.
const LONG: usize = 24;
/// How far a highlight of a whole short paragraph may have moved, in paragraphs, or a tenth of the
/// book if that is more. It has no context to distinguish it from the same words elsewhere.
const NEAR: f32 = 20.0;
/// The length of context that the reader stores on each side, in characters (`CONTEXT` in
/// app/src/reader/annotations.ts). A shorter one reached the edge of its paragraph.
const EDGE: usize = 32;

/// The byte ranges of the words in folded text.
fn words(t: &str) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    let mut start = None;
    for (i, c) in t.char_indices() {
        if c.is_alphanumeric() {
            start.get_or_insert(i);
        } else if let Some(s) = start.take() {
            out.push((s, i));
        }
    }
    if let Some(s) = start {
        out.push((s, t.len()));
    }
    out
}

/// Whether two adjacent characters are both there and belong to one word.
fn joined(a: Option<char>, b: Option<char>) -> bool {
    a.zip(b).is_some_and(|(a, b)| within_word(a, b))
}

impl<'a> Anchorer<'a> {
    pub fn new(book: &'a Book) -> Anchorer<'a> {
        let mut by_key = HashMap::new();
        let mut total = 0;
        for (si, sec) in book.sections.iter().enumerate() {
            for (bi, b) in sec.blocks.iter().enumerate() {
                by_key.insert(b.key, (si, bi));
                total += 1;
            }
        }
        Anchorer { book, by_key, total: total.max(1), index: std::cell::OnceCell::new() }
    }

    fn index(&self) -> &Index {
        self.index.get_or_init(|| {
            let mut blocks = Vec::new();
            let mut n = 0;
            for sec in &self.book.sections {
                for b in &sec.blocks {
                    if !b.text.is_empty() {
                        let (text, map) = fold_block(&b.text);
                        blocks.push(Folded { key: b.key, n, w: blocks.len(), text, map });
                    }
                    n += 1;
                }
            }
            let words: Vec<Vec<(usize, usize)>> = blocks.iter().map(|f| words(&f.text)).collect();
            let mut postings: HashMap<String, Vec<u32>> = HashMap::new();
            for (bi, (f, ws)) in blocks.iter().zip(&words).enumerate() {
                for &(s, e) in ws {
                    let p = postings.entry(f.text[s..e].to_string()).or_default();
                    if p.last() != Some(&(bi as u32)) {
                        p.push(bi as u32);
                    }
                }
            }
            Index { blocks, words, postings }
        })
    }

    fn block_text(&self, key: u64) -> Option<&str> {
        let &(s, b) = self.by_key.get(&key)?;
        Some(&self.book.sections[s].blocks[b].text)
    }

    /// The place of an anchor in this book, and how it was found (the four steps of the module).
    pub fn place(&self, a: &Anchor) -> Placed {
        let lost = || Placed { key: a.key.clone(), s: a.s, e: a.e, how: How::Lost };
        if let Some(p) = self.same(a) {
            return p;
        }
        let Some(note) = Note::new(a, self.total) else { return lost() };
        let ix = self.index();
        self.moved(&note, ix).or_else(|| self.changed(&note, ix)).unwrap_or_else(lost)
    }

    /// 1. The stored place, if the quote is there and its context agrees. For a short quote the
    ///    context has to agree almost completely: keys depend on the position of a block, so in a
    ///    later version another paragraph may have this one's key.
    fn same(&self, a: &Anchor) -> Option<Placed> {
        let t = u64::from_str_radix(&a.key, 16).ok().and_then(|k| self.block_text(k))?;
        let u: Vec<u16> = t.encode_utf16().collect();
        if (a.e as usize) > u.len() || a.s >= a.e || String::from_utf16_lossy(&u[a.s as usize..a.e as usize]) != a.quote
        {
            return None;
        }
        let before = String::from_utf16_lossy(&u[..a.s as usize]);
        let after = String::from_utf16_lossy(&u[a.e as usize..]);
        // The context is compared by characters only. If anything near the quote has changed, the
        // search below compares every candidate.
        let ctx = tail_agree(&before, a.prefix.as_deref()?) + head_agree(&after, a.suffix.as_deref()?);
        let long = weight(&a.quote) >= LONG;
        (ctx >= if long { 1.2 } else { 1.8 }).then(|| Placed { key: a.key.clone(), s: a.s, e: a.e, how: How::Same })
    }

    /// 2. The exact quote, in its block or anywhere else. If the quote is made of whole words, only
    ///    the blocks with its rarest word are searched. A match is accepted in one of these cases:
    ///
    /// - It is the only match, and the quote is long or has no context.
    /// - Its context agrees. The old key is not counted as evidence, because in a later version it
    ///   may belong to another paragraph.
    /// - It is a whole paragraph, the only one with this text, and near its old place.
    fn moved(&self, note: &Note, ix: &Index) -> Option<Placed> {
        let q = note.q.as_str();
        let qw = note.words();
        let whole_words = note.starts_word && note.ends_word && !q.chars().any(|c| unspaced(c) != 0);
        let found: Option<Vec<&Vec<u32>>> = qw.iter().map(|w| ix.postings.get(*w)).collect();
        let look: Vec<&Folded> = match found.and_then(|f| f.into_iter().min_by_key(|p| p.len())) {
            Some(p) if whole_words => p.iter().map(|&b| &ix.blocks[b as usize]).collect(),
            _ => ix.blocks.iter().collect(),
        };
        let mut best: Option<(f32, f32, &Folded, usize, usize)> = None;
        let mut count = 0;
        // Paragraphs with exactly the quote as their text, for a highlight of a whole paragraph.
        let mut alike: Vec<&Folded> = Vec::new();
        for f in look {
            // The quote has to match whole words, so that "a" does not match every letter a.
            let at_edge = |i: usize, j: usize| {
                !(note.starts_word && joined(f.text[..i].chars().next_back(), q.chars().next()))
                    && !(note.ends_word && joined(q.chars().next_back(), f.text[j..].chars().next()))
            };
            if note.whole && f.text == q {
                alike.push(f);
            }
            for (i, _) in f.text.match_indices(q).filter(|&(i, _)| at_edge(i, i + q.len())) {
                count += 1;
                let c = note.ctx(ix, f, i, i + q.len());
                let rank = c * 2.0 + note.nearness(f);
                if best.is_none_or(|b| rank > b.0) {
                    best = Some((rank, c, f, i, i + q.len()));
                }
            }
        }
        if let [f] = alike[..]
            && note.pos.is_none_or(|at| (f.n as f32 - at * note.total).abs() <= NEAR.max(note.total / 10.0))
        {
            return Some(Placed { key: format!("{:016x}", f.key), s: f.map[0], e: f.map[q.len()], how: How::Moved });
        }
        let (_, c, f, i, j) = best?;
        let tiny = q.chars().count() < 4;
        let enough = if note.long {
            0.6
        } else if tiny {
            1.5
        } else {
            1.2
        };
        ((count == 1 && (note.long || note.bare())) || c >= enough).then(|| Placed {
            key: format!("{:016x}", f.key),
            s: f.map[i],
            e: f.map[j],
            how: How::Moved,
        })
    }

    /// 3. The reworded quote: the stretch of a block that has most of its words. Stretches that
    ///    have nearly as many are compared by their context and position. The best one is accepted
    ///    if its context agrees well and, if there are others, clearly better than the next.
    fn changed(&self, note: &Note, ix: &Index) -> Option<Placed> {
        let qw = note.words();
        let n = qw.len();
        if n < 3 {
            return None;
        }
        // The distinct words of the quote, and how often each occurs in it.
        let mut distinct: Vec<&str> = Vec::new();
        let mut need: Vec<i32> = Vec::new();
        for w in &qw {
            match distinct.iter().position(|d| d == w) {
                Some(i) => need[i] += 1,
                None => {
                    distinct.push(w);
                    need.push(1);
                }
            }
        }
        // The blocks that have enough of the distinct words.
        let mut hits: HashMap<u32, usize> = HashMap::new();
        for w in &distinct {
            for &b in ix.postings.get(*w).map(Vec::as_slice).unwrap_or(&[]) {
                *hits.entry(b).or_insert(0) += 1;
            }
        }
        let floor = (distinct.len() as f32 * 0.6).ceil() as usize;
        let mut cands: Vec<(f32, &Folded, usize, usize)> = hits
            .iter()
            .filter(|&(_, &h)| h >= floor)
            .filter_map(|(&b, _)| {
                let f = &ix.blocks[b as usize];
                let (sim, _, i, j) = note.window(ix, f, &distinct, &need)?;
                Some((sim, f, i, j))
            })
            .collect();
        // The most similar first, and equal ones in reading order, so that the result does not
        // depend on the order of the hash map.
        cands.sort_by(|x, y| y.0.total_cmp(&x.0).then(x.1.n.cmp(&y.1.n)));
        let &(top, ..) = cands.first()?;
        if top < 0.6 {
            return None;
        }
        let mut close: Vec<(f32, f32, &Folded, usize, usize)> = cands
            .iter()
            .filter(|c| c.0 >= top - 0.15)
            .map(|&(sim, f, i, j)| (note.ctx(ix, f, i, j), sim, f, i, j))
            .collect();
        close.sort_by(|x, y| (y.0 * 2.0 + note.nearness(y.2)).total_cmp(&(x.0 * 2.0 + note.nearness(x.2))));
        let (c, _, f, i, j) = close[0];
        let next = close.get(1).map(|x| x.0).unwrap_or(0.0);
        // A reworded passage still has most of the words around it. A passage with a different
        // context only happens to have the same words.
        (c >= if n <= 3 { 1.2 } else { 0.8 } && (close.len() == 1 || c - next >= 0.4)).then(|| Placed {
            key: format!("{:016x}", f.key),
            s: f.map[i],
            e: f.map[j],
            how: How::Changed,
        })
    }
}

/// An anchor prepared for the search: its quote and context folded in the same way as the blocks,
/// the words of the context, and the place where it was.
struct Note {
    key: Option<u64>,
    pos: Option<f32>,
    total: f32,
    /// Whether the quote is long enough to be evidence by itself (`LONG`).
    long: bool,
    /// Whether the quote is the whole text of its paragraph.
    whole: bool,
    /// Whether the quote starts and ends at the edge of a word. A user may select a part of one.
    starts_word: bool,
    ends_word: bool,
    q: String,
    before: Option<Side>,
    after: Option<Side>,
}

/// The context on one side of a quote.
struct Side {
    text: String,
    /// At most five words, from the quote outwards.
    words: Vec<String>,
    /// Whether the context reached the edge of its paragraph, which it did if it is shorter than
    /// `EDGE`.
    edge: bool,
}

impl Side {
    fn new(context: &str, before: bool) -> Side {
        let text = fold_ctx(context);
        // The words are split here once. Those of the blocks are in the index, so nothing is split
        // or allocated for a candidate.
        let mut words: Vec<String> =
            text.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).map(str::to_string).collect();
        if before {
            words.reverse();
        }
        words.truncate(5);
        Side { edge: !text.is_empty() && context.chars().count() < EDGE, text, words }
    }
}

impl Note {
    /// None if nothing is left of the quote when it is folded, because it cannot be searched for.
    fn new(a: &Anchor, total: usize) -> Option<Note> {
        let q = fold_str(&a.quote);
        if q.is_empty() {
            return None;
        }
        let (prefix, suffix) = (a.prefix.as_deref(), a.suffix.as_deref());
        Some(Note {
            key: u64::from_str_radix(&a.key, 16).ok(),
            pos: a.pos,
            total: total as f32,
            long: weight(&a.quote) >= LONG,
            whole: prefix.unwrap_or_default().is_empty() && suffix.unwrap_or_default().is_empty(),
            starts_word: !joined(prefix.and_then(|p| p.chars().next_back()), a.quote.chars().next()),
            ends_word: !joined(a.quote.chars().next_back(), suffix.and_then(|s| s.chars().next())),
            before: prefix.map(|p| Side::new(p, true)),
            after: suffix.map(|s| Side::new(s, false)),
            q,
        })
    }

    /// Whether nothing is known of the text around the quote.
    fn bare(&self) -> bool {
        self.before.is_none() && self.after.is_none()
    }

    /// The words of the quote.
    fn words(&self) -> Vec<&str> {
        words(&self.q).iter().map(|&(s, e)| &self.q[s..e]).collect()
    }

    /// How well the words beside a place in a block agree with the context on that side: the share
    /// of `want` that is among the block's six words nearest to `from`, before it or after it.
    fn agree_words(ix: &Index, f: &Folded, want: &[String], from: usize, before: bool) -> f32 {
        let ws = &ix.words[f.w];
        // The six words of the block on that side.
        let near: Vec<&str> = if before {
            let k = ws.partition_point(|w| w.1 <= from);
            ws[k.saturating_sub(6)..k].iter().rev().map(|&(s, e)| &f.text[s..e]).collect()
        } else {
            let k = ws.partition_point(|w| w.0 < from);
            ws[k..(k + 6).min(ws.len())].iter().map(|&(s, e)| &f.text[s..e]).collect()
        };
        if want.is_empty() {
            return if near.is_empty() { 0.5 } else { 0.0 };
        }
        let mut used = [false; 6];
        let mut m = 0;
        for w in want {
            if let Some(i) = near.iter().enumerate().position(|(i, h)| !used[i] && *h == w.as_str()) {
                used[i] = true;
                m += 1;
            }
        }
        m as f32 / want.len().max(3) as f32
    }

    /// How well the context of the bytes `i..j` of a block agrees with that of the anchor, from 0
    /// to 2. This decides whether a match is accepted. A side agrees completely if the stored
    /// context reached the edge of its paragraph and the block has the same text up to its edge
    /// ("Oh!" said Syme.).
    fn ctx(&self, ix: &Index, f: &Folded, i: usize, j: usize) -> f32 {
        let before = self.before.as_ref().map(|Side { text, words, edge }| {
            if *edge && f.text[..i] == **text {
                return 1.0;
            }
            let near = &f.text[f.text.floor_char_boundary(i.saturating_sub(text.len() + 8))..i];
            tail_agree(near, text).max(Note::agree_words(ix, f, words, i, true))
        });
        let after = self.after.as_ref().map(|Side { text, words, edge }| {
            if *edge && f.text[j..] == **text {
                return 1.0;
            }
            let near = &f.text[j..f.text.ceil_char_boundary((j + text.len() + 8).min(f.text.len()))];
            head_agree(near, text).max(Note::agree_words(ix, f, words, j, false))
        });
        // A side that is not known counts as the other one.
        before.or(after).unwrap_or(0.0) + after.or(before).unwrap_or(0.0)
    }

    /// How near a block is to the old place, from 0 to 2: one for the same key, and up to one for
    /// the position in the book. It is used only to rank matches, with half the weight of the
    /// context.
    fn nearness(&self, f: &Folded) -> f32 {
        let mut p = if self.key == Some(f.key) { 1.0 } else { 0.0 };
        if let Some(at) = self.pos {
            p += 1.0 - ((f.n as f32 / self.total) - at).abs().min(1.0);
        }
        p
    }

    /// The stretch of a block that is most like the reworded quote: its similarity, its context
    /// (`ctx`) and its bytes. Windows with as many words as the quote, two fewer and two more are
    /// moved over the block's words, and the quote's words in them are counted. `distinct` has
    /// those words, and `need` how often each occurs in the quote. Of equally similar windows, the
    /// one whose context agrees best is taken.
    fn window(&self, ix: &Index, f: &Folded, distinct: &[&str], need: &[i32]) -> Option<(f32, f32, usize, usize)> {
        let n = self.words().len();
        let ws = &ix.words[f.w];
        // For each word of the block, its index in `distinct`, if it has one.
        let ids: Vec<Option<usize>> =
            ws.iter().map(|&(s, e)| distinct.iter().position(|d| *d == &f.text[s..e])).collect();
        let mut top: Option<(f32, f32, usize, usize)> = None;
        for len in [n.saturating_sub(2).max(1), n, n + 2] {
            if len > ws.len() {
                continue;
            }
            let mut cnt = vec![0i32; distinct.len()];
            let mut m = 0i32;
            for st in 0..=ws.len() - len {
                if st == 0 {
                    for id in ids[..len].iter().flatten() {
                        cnt[*id] += 1;
                        if cnt[*id] <= need[*id] {
                            m += 1;
                        }
                    }
                } else {
                    if let Some(id) = ids[st - 1] {
                        if cnt[id] <= need[id] {
                            m -= 1;
                        }
                        cnt[id] -= 1;
                    }
                    if let Some(id) = ids[st + len - 1] {
                        cnt[id] += 1;
                        if cnt[id] <= need[id] {
                            m += 1;
                        }
                    }
                }
                // The number of shared words is divided by the longer of the two lengths, so that a
                // longer window has no advantage.
                let sim = m as f32 / len.max(n) as f32;
                let (i, j) = (ws[st].0, ws[st + len - 1].1);
                if top.is_none_or(|t| sim > t.0 + 1e-6) {
                    top = Some((sim, self.ctx(ix, f, i, j), i, j));
                } else if top.is_some_and(|t| sim > t.0 - 1e-6) {
                    let c = self.ctx(ix, f, i, j);
                    if c > top.unwrap().1 {
                        top = Some((sim, c, i, j));
                    }
                }
            }
        }
        top
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn book(texts: &[&str]) -> Book {
        let blocks = texts
            .iter()
            .enumerate()
            .map(|(i, t)| typeset_model::Block::new(i as u64 + 1, typeset_model::Kind::P, t.to_string(), vec![]))
            .collect();
        Book {
            id: "b".into(),
            meta: Default::default(),
            sections: vec![typeset_model::Section {
                kind: typeset_model::SectionKind::Chapter,
                part: String::new(),
                label: String::new(),
                num: "1".into(),
                title: String::new(),
                blocks,
                head: None,
            }],
            notes: vec![],
            images: vec![],
            leading: None,
            rtl: false,
            sources: vec![],
        }
    }

    #[test]
    fn a_reworded_short_passage_is_followed() {
        let b = book(&[
            "He put it up on the shelf and left it there.",
            "“Oh, yes, sir,” said the other eagerly, “the Thursday costume very quite warm, sir. It fastens to the chin.”",
            "Nothing else.",
        ]);
        let a = Anchor {
            key: format!("{:016x}", 9u64),
            s: 0,
            e: 13,
            quote: "It fastens up".into(),
            prefix: Some("day costume is quite warm, sir. ".into()),
            suffix: Some(" to the chin.”".into()),
            pos: Some(0.5),
        };
        let p = Anchorer::new(&b).place(&a);
        assert_eq!((p.how, p.key.as_str()), (How::Changed, "0000000000000002"));
    }

    fn anchor(quote: &str, prefix: &str, suffix: &str, pos: f32) -> Anchor {
        let (key, e) = (format!("{:016x}", 99u64), quote.encode_utf16().count() as u32);
        let (prefix, suffix) = (Some(prefix.into()), Some(suffix.into()));
        Anchor { key, s: 0, e, quote: quote.into(), prefix, suffix, pos: Some(pos) }
    }

    /// Where an anchor is placed: the number of the paragraph, and the text there.
    fn lands(texts: &[&str], a: &Anchor) -> Option<(usize, String)> {
        let p = Anchorer::new(&book(texts)).place(a);
        let n = u64::from_str_radix(&p.key, 16).unwrap() as usize;
        (p.how != How::Lost).then(|| {
            let u: Vec<u16> = texts[n - 1].encode_utf16().collect();
            (n, String::from_utf16(&u[p.s as usize..p.e as usize]).unwrap())
        })
    }

    #[test]
    fn a_whole_short_paragraph_is_followed_if_it_is_the_only_one() {
        let a = anchor("“No, never.”", "", "", 0.5);
        let on = |n| Some((n, "“No, never.”".to_string()));
        assert_eq!(lands(&["One more line.", "Will you?", "“No, never.”", "He left."], &a), on(3));
        // The same words inside another paragraph are not a match, and do not prevent one.
        assert_eq!(lands(&["“No, never.” He sat.", "Will you?", "“No, never.”", "He left."], &a), on(3));
        assert_eq!(lands(&["He said “No, never.” and left.", "Will you?", "He left."], &a), None);
        // Of two equal paragraphs, the right one is not known.
        assert_eq!(lands(&["“No, never.”", "Will you?", "“No, never.”"], &a), None);
        // Far from the old place, the words are more likely those of another paragraph.
        let mut far = vec!["Something else was said."; 80];
        far[79] = "“No, never.”";
        assert_eq!(lands(&far, &a), None);
    }

    /// A highlight that a page gives without its context. A short text is found if it occurs once.
    #[test]
    fn a_text_without_context_is_found_where_it_occurs_once() {
        let a = |quote: &str, prefix: Option<&str>| Anchor {
            key: "0".into(),
            quote: quote.into(),
            prefix: prefix.map(Into::into),
            ..Anchor::default()
        };
        let texts = ["The first words.", "The second words, and others.", "The last words, and others."];
        assert_eq!(lands(&texts, &a("second words", None)), Some((2, "second words".into())));
        assert_eq!(lands(&texts, &a("words, and others", None)), None);
        // The text on one side is enough to tell two places apart.
        assert_eq!(lands(&texts, &a("words, and others", Some("The last "))), Some((3, "words, and others".into())));
        // An empty context is that of a whole paragraph, and is not the same as none.
        assert_eq!(lands(&texts, &anchor("second words", "", "", 0.5)), None);
    }

    /// Chinese, Japanese and Thai have no spaces between words, so there are letters directly
    /// before and after a quote. In other scripts a user may select a part of a word.
    #[test]
    fn a_quote_inside_a_run_of_letters_is_followed() {
        let a = anchor("時習", "子曰：學而", "之，不亦說乎？", 0.0);
        assert_eq!(lands(&["新序。", "子曰：學而時習之，不亦說乎？"], &a), Some((2, "時習".into())));
        // Another paragraph has the first words as a separate run of letters.
        let a = anchor("猫、名前", "吾輩は", "はまだ無い。", 0.0);
        assert_eq!(lands(&["猫。", "吾輩は猫、名前はまだ無い。"], &a), Some((2, "猫、名前".into())));
        let a = anchor("graph", "It was a type set by photo", "ic means, as they said.", 0.0);
        assert_eq!(
            lands(&["New.", "It was a type set by photographic means, as they said."], &a),
            Some((2, "graph".into()))
        );
        // A quote that is a whole word is not found inside another word.
        let a = anchor("he", "and then ", " went", 0.0);
        assert_eq!(lands(&["and then the went"], &a), None);
    }
}
