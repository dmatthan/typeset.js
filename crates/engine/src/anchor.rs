//! Placing a note on a book: the same book, or a later draft of it. A note keeps where
//! it was (block key, UTF-16 offsets), the words it covers (`quote`) and a little on
//! either side (`prefix`, `suffix`), and optionally how far through the book it was
//! (`pos`, 0–1). In order, it is placed:
//!
//! 1. **same**: its words are where it says;
//! 2. **moved**: its words are found exactly (folded as find folds) elsewhere in its
//!    block, or anywhere in the book — the occurrence whose surroundings and position
//!    agree best;
//! 3. **changed**: the words were reworded; the stretch of a paragraph sharing most of
//!    its words, if it shares enough and clearly more than any other stretch;
//! 4. **lost**: nowhere. A note left unplaced is better than one put on the wrong words.

use crate::find::{fold_block, fold_str};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use typeset_model::{Book, unspaced, weight, within_word};

#[derive(Deserialize, Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Anchor {
    /// Block key, hex (as the reader's anchors name blocks).
    pub key: String,
    pub s: u32,
    pub e: u32,
    pub quote: String,
    #[serde(default)]
    pub prefix: String,
    #[serde(default)]
    pub suffix: String,
    /// How far through the book it was, by blocks (0–1), if known.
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
    /// Index among the blocks with text (its words in `Index::words`).
    w: usize,
    text: String,
    map: Vec<u32>,
}

/// A book made ready to place notes on: blocks by key, and (when first needed) every
/// block's folded text.
pub struct Anchorer<'a> {
    book: &'a Book,
    by_key: HashMap<u64, (usize, usize)>,
    total: usize,
    index: std::cell::OnceCell<Index>,
}

/// Every block's folded text and words, and for each word the blocks that have it.
struct Index {
    blocks: Vec<Folded>,
    words: Vec<Vec<(usize, usize)>>,
    postings: HashMap<String, Vec<u32>>,
}

/// How far the end of `a` agrees with the end of `b`, as a share of the shorter. Two
/// empty ends (both at a paragraph's edge) agree only by half: many paragraphs start
/// with the same word.
fn tail_agree(a: &str, b: &str) -> f32 {
    let n = a.chars().rev().zip(b.chars().rev()).take_while(|(x, y)| x == y).count();
    let len = a.chars().count().min(b.chars().count());
    // (a short context agrees for less: a few characters are weak evidence)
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

/// Context folded as the block text is, keeping a space at its start (folding alone
/// drops a leading space, but in the block the space is there before the context).
fn fold_ctx(s: &str) -> String {
    let f = fold_block(s).0;
    if s.starts_with(char::is_whitespace) { format!(" {f}") } else { f }
}

/// A quote this long (in letters: `weight`) is its own evidence; a shorter one needs its
/// surroundings to agree.
const LONG: usize = 24;
/// How far a short paragraph marked whole may have moved, in paragraphs (or a tenth of the
/// book, if that is more): it has no surroundings to tell it from another's same words.
const NEAR: f32 = 20.0;
/// Characters of context a note keeps either side (annotations.ts `CTX`): one with fewer
/// reached its paragraph's edge.
const EDGE: usize = 32;

/// Words of folded text, with their byte ranges.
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

/// Whether two characters side by side, if both are there, are in one word.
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

    /// Where a note goes on this book, and how it was found (the module's four steps).
    pub fn place(&self, a: &Anchor) -> Placed {
        let lost = || Placed { key: a.key.clone(), s: a.s, e: a.e, how: How::Lost };
        if let Some(p) = self.same(a) {
            return p;
        }
        let Some(note) = Note::new(a, self.total) else { return lost() };
        let ix = self.index();
        self.moved(&note, ix).or_else(|| self.changed(&note, ix)).unwrap_or_else(lost)
    }

    /// 1. Where it says — and, for a short quote, with its surroundings: in a later draft
    ///    keys are by place, so another paragraph may now have this one's key.
    fn same(&self, a: &Anchor) -> Option<Placed> {
        let t = u64::from_str_radix(&a.key, 16).ok().and_then(|k| self.block_text(k))?;
        let u: Vec<u16> = t.encode_utf16().collect();
        if (a.e as usize) > u.len() || a.s >= a.e || String::from_utf16_lossy(&u[a.s as usize..a.e as usize]) != a.quote
        {
            return None;
        }
        let before = String::from_utf16_lossy(&u[..a.s as usize]);
        let after = String::from_utf16_lossy(&u[a.e as usize..]);
        // (by characters only: nothing near it may have changed for this shortcut;
        // otherwise the search below weighs every candidate)
        let ctx = tail_agree(&before, &a.prefix) + head_agree(&after, &a.suffix);
        let long = weight(&a.quote) >= LONG;
        (ctx >= if long { 1.2 } else { 1.8 }).then(|| Placed { key: a.key.clone(), s: a.s, e: a.e, how: How::Same })
    }

    /// 2. Its exact words, in its block or anywhere. Only blocks with its rarest word are looked
    ///    in, where it is whole words and the book has each of them. A match is taken when:
    ///    - it is the only one, and long enough to be no accident; or
    ///    - the words around it agree (its old key is no evidence: in a later draft that may name
    ///      another paragraph); or
    ///    - it is a whole paragraph, the only one of its words, near its old place.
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
        // paragraphs that are the quote and nothing else, for a note on one
        let mut alike: Vec<&Folded> = Vec::new();
        for f in look {
            // (a quote is whole words: "a" is the word, not every letter a)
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
        ((count == 1 && note.long) || c >= enough).then(|| Placed {
            key: format!("{:016x}", f.key),
            s: f.map[i],
            e: f.map[j],
            how: How::Moved,
        })
    }

    /// 3. Reworded: the window of a block's words sharing most of the quote's. The stretches
    ///    close to the best by words are told apart by their surroundings (and place): the
    ///    one taken must agree well, and clearly better than the rest unless it is the only
    ///    one close.
    fn changed(&self, note: &Note, ix: &Index) -> Option<Placed> {
        let qw = note.words();
        let n = qw.len();
        if n < 3 {
            return None;
        }
        // the quote's distinct words, and how often each is wanted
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
        // blocks that have enough of its distinct words at all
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
        // (best first; equal ones in reading order, so the outcome never depends on the
        // order a hash map hands them over)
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
        // (a reworded passage keeps most of the words around it; one whose surroundings are
        // all different is somewhere else that happens to share its words)
        (c >= if n <= 3 { 1.2 } else { 0.8 } && (close.len() == 1 || c - next >= 0.4)).then(|| Placed {
            key: format!("{:016x}", f.key),
            s: f.map[i],
            e: f.map[j],
            how: How::Changed,
        })
    }
}

/// A note made ready to be looked for: its quote and context folded as the blocks are, the
/// context's words, and where it was.
struct Note {
    key: Option<u64>,
    pos: Option<f32>,
    total: f32,
    /// A quote long enough to be its own evidence.
    long: bool,
    /// The quote is all its paragraph says.
    whole: bool,
    /// Whether the quote began and ended where a word does (a reader may mark part of one).
    starts_word: bool,
    ends_word: bool,
    q: String,
    pre: String,
    suf: String,
    /// The context's words, nearest the quote first, five a side.
    pre_w: Vec<String>,
    suf_w: Vec<String>,
    /// A context shorter than the context kept reached its paragraph's edge.
    pre_edge: bool,
    suf_edge: bool,
}

impl Note {
    /// None for a quote with nothing in it once folded: it cannot be looked for.
    fn new(a: &Anchor, total: usize) -> Option<Note> {
        let q = fold_str(&a.quote);
        if q.is_empty() {
            return None;
        }
        let (pre, suf) = (fold_ctx(&a.prefix), fold_ctx(&a.suffix));
        // (the note's own context words, nearest the quote first, split once; the block's
        //  words are known by position, so nothing is split or allocated per candidate)
        let pick = |t: &str, before: bool| -> Vec<String> {
            let ws: Vec<&str> = t.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).collect();
            let it: Vec<&str> =
                if before { ws.iter().rev().take(5).copied().collect() } else { ws.iter().take(5).copied().collect() };
            it.into_iter().map(str::to_string).collect()
        };
        Some(Note {
            key: u64::from_str_radix(&a.key, 16).ok(),
            pos: a.pos,
            total: total as f32,
            long: weight(&a.quote) >= LONG,
            whole: a.prefix.is_empty() && a.suffix.is_empty(),
            starts_word: !joined(a.prefix.chars().next_back(), a.quote.chars().next()),
            ends_word: !joined(a.quote.chars().next_back(), a.suffix.chars().next()),
            pre_w: pick(&pre, true),
            suf_w: pick(&suf, false),
            pre_edge: !pre.is_empty() && a.prefix.chars().count() < EDGE,
            suf_edge: !suf.is_empty() && a.suffix.chars().count() < EDGE,
            q,
            pre,
            suf,
        })
    }

    /// The quote's words.
    fn words(&self) -> Vec<&str> {
        words(&self.q).iter().map(|&(s, e)| &self.q[s..e]).collect()
    }

    /// How well the words on one side of a place in a block (from `from`, `before` it or
    /// after) agree with the note's context words there: the share of `want` found among
    /// the block's six nearest words.
    fn agree_words(ix: &Index, f: &Folded, want: &[String], from: usize, before: bool) -> f32 {
        let ws = &ix.words[f.w];
        // six words of the block on that side of the quote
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

    /// How well an occurrence's surroundings, bytes `i..j` of a block, agree with the
    /// note's (0–2): this decides. The same words edge to edge, where the note's context
    /// reached its paragraph's edge, are whole agreement ("Oh!" said Syme.).
    fn ctx(&self, ix: &Index, f: &Folded, i: usize, j: usize) -> f32 {
        let (pre, suf) = (&self.pre, &self.suf);
        let clip_b = &f.text[f.text.floor_char_boundary(i.saturating_sub(pre.len() + 8))..i];
        let clip_a = &f.text[j..f.text.ceil_char_boundary((j + suf.len() + 8).min(f.text.len()))];
        let b = if self.pre_edge && f.text[..i] == **pre {
            1.0
        } else {
            tail_agree(clip_b, pre).max(Note::agree_words(ix, f, &self.pre_w, i, true))
        };
        let e = if self.suf_edge && f.text[j..] == **suf {
            1.0
        } else {
            head_agree(clip_a, suf).max(Note::agree_words(ix, f, &self.suf_w, j, false))
        };
        b + e
    }

    /// Where a block is against where the note was: its old block, near its old place
    /// (0–2). This only breaks ties.
    fn nearness(&self, f: &Folded) -> f32 {
        let mut p = if self.key == Some(f.key) { 1.0 } else { 0.0 };
        if let Some(at) = self.pos {
            p += 1.0 - ((f.n as f32 / self.total) - at).abs().min(1.0);
        }
        p
    }

    /// The stretch of a block most like the reworded quote: a window of the quote's length
    /// (and a little either side) slid over the block's words, counting as it goes the
    /// quote's words it holds (`distinct`, each wanted `need` times); of windows equally
    /// like it, the one whose surroundings agree most. Its likeness, context, and bytes.
    fn window(&self, ix: &Index, f: &Folded, distinct: &[&str], need: &[i32]) -> Option<(f32, f32, usize, usize)> {
        let n = self.words().len();
        let ws = &ix.words[f.w];
        // each word as the quote's word it is, if any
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
                // shared words over the longer of the two, so a window is not rewarded for
                // being longer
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

/// A block's position in reading order as a share of the book, for `Anchor::pos`.
pub fn pos_of(book: &Book, key: u64) -> Option<f32> {
    let mut n = 0;
    let mut at = None;
    for sec in &book.sections {
        for b in &sec.blocks {
            if b.key == key {
                at = Some(n);
            }
            n += 1;
        }
    }
    at.map(|a| a as f32 / n.max(1) as f32)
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
            prefix: "day costume is quite warm, sir. ".into(),
            suffix: " to the chin.”".into(),
            pos: Some(0.5),
        };
        let p = Anchorer::new(&b).place(&a);
        assert_eq!((p.how, p.key.as_str()), (How::Changed, "0000000000000002"));
    }

    fn anchor(quote: &str, prefix: &str, suffix: &str, pos: f32) -> Anchor {
        let (key, e) = (format!("{:016x}", 99u64), quote.encode_utf16().count() as u32);
        Anchor { key, s: 0, e, quote: quote.into(), prefix: prefix.into(), suffix: suffix.into(), pos: Some(pos) }
    }

    /// Where a note lands: the number of its paragraph and the words it is on.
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
        // the words inside another paragraph are not it, nor do they stand in its way
        assert_eq!(lands(&["“No, never.” He sat.", "Will you?", "“No, never.”", "He left."], &a), on(3));
        assert_eq!(lands(&["He said “No, never.” and left.", "Will you?", "He left."], &a), None);
        // one of two alike: which is not known
        assert_eq!(lands(&["“No, never.”", "Will you?", "“No, never.”"], &a), None);
        // far from where it was, it is more likely another's words
        let mut far = vec!["Something else was said."; 80];
        far[79] = "“No, never.”";
        assert_eq!(lands(&far, &a), None);
    }

    /// Chinese, Japanese and Thai put no spaces between words, so a quote's neighbours are
    /// letters; and a reader may select part of a word.
    #[test]
    fn a_quote_inside_a_run_of_letters_is_followed() {
        let a = anchor("時習", "子曰：學而", "之，不亦說乎？", 0.0);
        assert_eq!(lands(&["新序。", "子曰：學而時習之，不亦說乎？"], &a), Some((2, "時習".into())));
        // (though another paragraph has the words as a run of their own)
        let a = anchor("猫、名前", "吾輩は", "はまだ無い。", 0.0);
        assert_eq!(lands(&["猫。", "吾輩は猫、名前はまだ無い。"], &a), Some((2, "猫、名前".into())));
        let a = anchor("graph", "It was a type set by photo", "ic means, as they said.", 0.0);
        assert_eq!(
            lands(&["New.", "It was a type set by photographic means, as they said."], &a),
            Some((2, "graph".into()))
        );
        // a whole word is still not found inside another
        let a = anchor("he", "and then ", " went", 0.0);
        assert_eq!(lands(&["and then the went"], &a), None);
    }
}
