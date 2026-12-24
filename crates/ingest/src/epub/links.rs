//! Links between the parts of an EPUB: notes found and made notes, references kept.
use super::*;
use crate::builder::add_style;
use typeset_model::{Link, Note, Run, Target};

/// Whether an element, or one of the two around it, is marked as a note.
pub(super) fn notelike(e: &ElementRef) -> bool {
    let check = |e: &ElementRef| {
        let t = e.attr("epub:type").unwrap_or("");
        let r = e.attr("role").unwrap_or("");
        // (a type may be several words; a reference is not a note)
        t.split_whitespace().any(|t| t.contains("note") && t != "noteref")
            || r.contains("footnote")
            || r.contains("endnote")
            || e.value().classes().any(|c| {
                let c = c.to_ascii_lowercase();
                c.contains("footnote") || c.contains("endnote") || c == "foot" || c == "note"
            })
    };
    if check(e) {
        return true;
    }
    let mut p = e.parent().and_then(ElementRef::wrap);
    for _ in 0..2 {
        match p {
            Some(x) if check(&x) => return true,
            Some(x) => p = x.parent().and_then(ElementRef::wrap),
            None => break,
        }
    }
    false
}

/// Where a link leads, as its document says it.
#[derive(Clone)]
pub(super) enum LinkTo {
    Web(String),
    Place {
        /// A document's path, or `path#id`.
        to: String,
        /// The `path#id` that a link back to this link has, if it has an id.
        own: Option<String>,
        /// Whether the link is marked as a reference to a note.
        noteref: bool,
    },
}

impl LinkTo {
    /// The place in the book, if it leads to one.
    pub(super) fn place(&self) -> Option<&str> {
        match self {
            LinkTo::Web(_) => None,
            LinkTo::Place { to, .. } => Some(to),
        }
    }
}

/// The text of a block of an EPUB, with its links as they are in the document.
pub(super) type Text = TextBuilder<LinkTo>;

/// Where the link `a`, in the document at `path`, leads.
pub(super) fn link_of(a: &ElementRef, path: &str) -> Option<LinkTo> {
    let href = a.attr("href")?;
    if href.contains("://") || href.starts_with("mailto:") {
        return Some(LinkTo::Web(href.into()));
    }
    let (file, frag) = split_href(href);
    let file = if file.is_empty() { path.to_string() } else { resolve(path, file) };
    let frag = frag.map(|f| format!("#{f}")).unwrap_or_default();
    let own = own_id(a).map(|i| format!("{path}#{i}"));
    Some(LinkTo::Place { to: file + &frag, own, noteref: is_noteref(a) })
}

/// The id a link back to the link `a` has: its own, that of an inline element holding only it,
/// or that of an empty element just before it.
fn own_id<'a>(a: &ElementRef<'a>) -> Option<&'a str> {
    let around = || {
        let e = a.parent().and_then(ElementRef::wrap).filter(|e| !BLOCK.contains(&e.value().name()))?;
        e.value().id().filter(|_| e.text().eq(a.text()))
    };
    let before = || {
        let e = a.prev_sibling().and_then(ElementRef::wrap)?;
        e.value().id().filter(|_| !e.has_children())
    };
    a.value().id().or_else(around).or_else(before)
}

/// Whether a link is marked as a reference to a note.
fn is_noteref(e: &ElementRef) -> bool {
    e.attr("epub:type").is_some_and(|t| t.contains("noteref")) || e.attr("role") == Some("doc-noteref")
}

/// Turns the links found into notes and cross-references. A link is a note reference
/// when it says so (EPUB 3 `noteref`), or when its text is a short marker ("12", "[3]",
/// "*") and its target is a note: marked as one, or linking straight back to the
/// reference (Gutenberg's "return"). A note's text runs from its target to the block that
/// links back (at most a few blocks on). Everything else that lands in the book is a
/// cross-reference; links to the web are kept as such.
/// `read`: every block's key as read, those of headings and of pages left out among them: a
/// link to one of these leads to the text after it.
pub(super) fn resolve_links(sections: &mut [Section], refs: &Refs, read: &[u64]) -> Vec<Note> {
    // where every block is, in reading order (a chapter's head first, its lines by place;
    // its text's blocks after them)
    let mut order: Vec<(usize, usize)> = Vec::new();
    let mut pos: HashMap<u64, usize> = HashMap::new();
    for (si, sec) in sections.iter().enumerate() {
        for bi in 0..heads(sec) + sec.blocks.len() {
            pos.insert(block(sec, bi).key, order.len());
            order.push((si, bi));
        }
    }
    let mut text_at: HashMap<u64, u64> = HashMap::new();
    let mut next = None;
    for k in read.iter().rev() {
        next = pos.get(k).filter(|&&i| order[i].1 >= heads(&sections[order[i].0])).map(|_| *k).or(next);
        text_at.extend(next.map(|n| (*k, n)));
    }
    // which blocks link to which ids (to find links back)
    let mut back: HashMap<&str, Vec<u64>> = HashMap::new();
    for (key, links) in &refs.links {
        for place in links.iter().filter_map(|(_, _, to)| to.place()) {
            back.entry(place).or_default().push(*key);
        }
    }
    let short = |label: &str| {
        let l = label.trim().trim_matches(['[', ']', '(', ')', '{', '}']);
        !l.is_empty() && l.chars().count() <= 4 && l.chars().all(|c| c.is_alphanumeric() || "*†‡§¶‖#".contains(c))
    };
    let mut notes: Vec<Note> = Vec::new();
    // by target: the note, and where in `order` it is printed (nowhere: an empty range)
    let mut note_of: HashMap<&str, (u32, std::ops::Range<usize>)> = HashMap::new();
    // the blocks of each printed note, with the blocks its references are in
    let mut referred: HashSet<(u64, u64)> = HashSet::new();
    let mut resolved: Vec<(u64, Vec<Link>, Vec<(u32, u32)>)> = Vec::new();
    for &(si, bi) in &order {
        let b = block(&sections[si], bi);
        let Some(raw) = refs.links.get(&b.key) else { continue };
        let mut links = Vec::new();
        let mut sup = Vec::new();
        for (s, e, to) in raw {
            let (target, own, explicit) = match to {
                LinkTo::Place { to, own, noteref } => (to.as_str(), own.as_deref(), *noteref),
                LinkTo::Web(url) => {
                    if typeset_model::outward(url) {
                        links.push(Link { start: *s, end: *e, to: Target::Url(url.clone()) });
                    }
                    continue;
                }
            };
            let label = b.text.get(*s as usize..*e as usize).unwrap_or("");
            // whether a link leads back here: to this reference, or to the block it is in
            let leads_back = |l: &LinkTo| l.place().is_some_and(|to| Some(to) == own || refs.key_of(to) == Some(b.key));
            // a note: printed nowhere (an aside), or printed in the book
            let found = if let Some(n) = note_of.get(target) {
                Some(n.clone())
            } else if let Some((text, runs, found)) = refs.asides.get(target).filter(|_| explicit || short(label)) {
                let mut note = Printed::default();
                note.add(text, runs, found, leads_back);
                notes.push(note.finish(label));
                Some((notes.len() as u32 - 1, 0..0))
            } else if let Some(tk) = refs.key_of(target) {
                let start = pos.get(&tk).copied();
                // the block within a few after the target that links back to this reference
                let back_at = start.and_then(|st| {
                    let from = back.get(own?)?;
                    (st..(st + 8).min(order.len()))
                        .find(|&i| from.contains(&block(&sections[order[i].0], order[i].1).key))
                });
                let marked = refs.notelike(target);
                // (a short link in a note to where it is referred to is the link back)
                let is_note =
                    explicit || (short(label) && !referred.contains(&(b.key, tk)) && (back_at.is_some() || marked));
                if let Some(st) = start.filter(|_| is_note) {
                    let mut note = Printed::default();
                    let at = st..back_at.unwrap_or(st) + 1;
                    for &(si, bi) in &order[at.clone()] {
                        let blk = block(&sections[si], bi);
                        note.add(&blk.text, &blk.runs, refs.links.get(&blk.key).map_or(&[], |l| l), leads_back);
                    }
                    notes.push(Note { at: text_at.get(&tk).copied(), ..note.finish(label) });
                    Some((notes.len() as u32 - 1, at))
                } else {
                    links.extend(text_at.get(&tk).map(|k| Link { start: *s, end: *e, to: Target::Block(*k) }));
                    None
                }
            } else {
                None
            };
            if let Some((i, at)) = found {
                referred.extend(order[at.clone()].iter().map(|&(si, bi)| (block(&sections[si], bi).key, b.key)));
                note_of.insert(target, (i, at));
                links.push(Link { start: *s, end: *e, to: Target::Note(i) });
                if explicit || short(label) {
                    sup.push((*s, *e));
                }
            }
        }
        resolved.push((b.key, links, sup));
    }
    for (key, links, sup) in resolved {
        let (si, bi) = order[pos[&key]];
        set_links(block_mut(&mut sections[si], bi), links, sup);
    }
    notes
}

/// Gives a block its links, and sets those in `raised` as superscripts, unless they are already
/// raised or lowered.
fn set_links(b: &mut Block, links: Vec<Link>, raised: Vec<(u32, u32)>) {
    for (s, e) in raised {
        if !b.spans().any(|(a, z, st)| a < e as usize && z > s as usize && st & (style::SUP | style::SUB) != 0) {
            add_style(b, s, e, style::SUP);
        }
    }
    b.links = links;
}

/// The lines of a section's head.
fn heads(sec: &Section) -> usize {
    sec.head.as_ref().map_or(0, |h| h.lines.len())
}

/// A section's block by its place, its head's lines counted before its text.
fn block(sec: &Section, i: usize) -> &Block {
    match &sec.head {
        Some(h) if i < h.lines.len() => &h.lines[i].block,
        _ => &sec.blocks[i - heads(sec)],
    }
}

fn block_mut(sec: &mut Section, i: usize) -> &mut Block {
    let n = heads(sec);
    match &mut sec.head {
        Some(h) if i < n => &mut h.lines[i].block,
        _ => &mut sec.blocks[i - n],
    }
}

/// A note's text as it is collected from the blocks it is printed in.
#[derive(Default)]
struct Printed {
    text: Text,
    /// The words of the links that led back to the reference, which are left out.
    back: Vec<String>,
}

impl Printed {
    /// Adds a block on a line of its own, without the links in it that lead back.
    fn add(&mut self, text: &str, runs: &[Run], links: &[RawLink], leads_back: impl Fn(&LinkTo) -> bool) {
        if !self.text.is_empty() {
            self.text.newline();
        }
        let mut skip = Vec::new();
        for (s, e, _) in links.iter().filter(|l| leads_back(&l.2)) {
            let (s, e) = (*s as usize, *e as usize);
            let Some(words) = text.get(s..e) else { continue };
            self.back.push(words.to_string());
            // (with the brackets it is in)
            let bracketed = text[..s].ends_with(['(', '[']) && text[e..].starts_with([')', ']']);
            skip.push(if bracketed { (s - 1, e + 1) } else { (s, e) });
        }
        for (s, e, style) in typeset_model::spans(text, runs) {
            let mut at = s;
            for &(from, to) in skip.iter().filter(|l| l.0 < e && l.1 > s) {
                self.lines(&text[at..from.max(at)], style);
                at = to.min(e);
            }
            self.lines(&text[at..e], style);
        }
    }

    fn lines(&mut self, text: &str, style: u8) {
        for (i, line) in text.split('\n').enumerate() {
            if i > 0 {
                self.text.newline();
            }
            self.text.push(line, style);
        }
    }

    /// The note, without what a book prints around its text: the reference's label, arrows, and
    /// the brackets Project Gutenberg puts it in.
    fn finish(self, label: &str) -> Note {
        let bare = |s: &str| s.trim().trim_matches(['[', ']', '(', ')']).to_string();
        let (mut text, mut runs) = self.text.finish();
        // (a label that was itself the link back is gone already)
        let printed = Some(bare(label)).filter(|l| !self.back.iter().any(|b| bare(b) == *l)).unwrap_or_default();
        let mut rest = text.as_str();
        for strip in [&printed, "↩︎", "↩", ".", ")", "]", ":"] {
            rest = rest.trim_start();
            // (a label is a word of its own: "3" is not the start of "3rd")
            let whole = |r: &str| strip != printed || r.is_empty() || r.starts_with([' ', '.', ')', ']', '\n', '(']);
            rest = rest.strip_prefix(strip).filter(|r| whole(r)).unwrap_or(rest);
        }
        let mut cut = text.len() - rest.trim_start().len();
        let after = |c: char| c.is_whitespace() || matches!(c, '↩' | '\u{fe0e}');
        let mut end = text.trim_end_matches(after).len().max(cut);
        // "[ A considerable portion … ]"
        if let Some(inner) = text[cut..end].strip_prefix('[').and_then(|t| t.strip_suffix(']')) {
            end -= 1;
            cut = end - inner.trim_start().len();
        }
        text.truncate(end);
        text.drain(..cut);
        runs.retain_mut(|r| {
            r.start = r.start.saturating_sub(cut as u32);
            r.end = r.end.saturating_sub(cut as u32).min(text.len() as u32);
            r.start < r.end
        });
        Note { label: label.trim().to_string(), text, runs, at: None }
    }
}
