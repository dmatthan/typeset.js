//! Links between the parts of an EPUB: notes found and made notes, references kept.
use super::*;
use crate::builder::add_style;

/// Turns the links found into notes and cross-references. A link is a note reference
/// when it says so (EPUB 3 `noteref`), or when its text is a short marker ("12", "[3]",
/// "*") and its target is a note: marked as one, or linking straight back to the
/// reference (Gutenberg's "return"). A note's text runs from its target to the block that
/// links back (at most a few blocks on). Everything else that lands in the book is a
/// cross-reference; links to the web are kept as such.
/// `read`: every block's key as read, those of headings and of pages left out among them: a
/// link to one of these leads to the text after it.
pub(super) fn resolve_links(sections: &mut [Section], refs: &Refs, read: &[u64]) -> Vec<typeset_model::Note> {
    use typeset_model::{Link, Note, Target};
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
        for (_, _, p) in links {
            if let Some(t) = p.split('|').nth(1) {
                back.entry(t).or_default().push(*key);
            }
        }
    }
    let short = |label: &str| {
        let l = label.trim().trim_matches(['[', ']', '(', ')', '{', '}']);
        !l.is_empty() && l.chars().count() <= 4 && l.chars().all(|c| c.is_alphanumeric() || "*†‡§¶‖#".contains(c))
    };
    let mut notes: Vec<Note> = Vec::new();
    let mut note_of: HashMap<String, u32> = HashMap::new();
    let mut resolved: Vec<(u64, Vec<Link>, Vec<(u32, u32)>)> = Vec::new();
    for &(si, bi) in &order {
        let b = block(&sections[si], bi);
        let Some(raw) = refs.links.get(&b.key) else { continue };
        let mut links = Vec::new();
        let mut sup = Vec::new();
        for (s, e, p) in raw {
            let parts: Vec<&str> = p.splitn(3, '|').collect();
            if parts[0] == "u" {
                if typeset_model::outward(parts[1]) {
                    links.push(Link { start: *s, end: *e, to: Target::Url(parts[1].to_string()) });
                }
                continue;
            }
            let (explicit, target, own) = (parts[0] == "1", parts[1], parts.get(2).copied().unwrap_or(""));
            let label = b.text.get(*s as usize..*e as usize).unwrap_or("");
            // a note: printed nowhere (an aside), or printed in the book
            let note_idx = if let Some(i) = note_of.get(target) {
                Some(*i)
            } else if let Some((t, r)) = refs.asides.get(target).filter(|_| explicit || short(label)) {
                notes.push(trimmed(t.clone(), r.clone(), label));
                Some(notes.len() as u32 - 1)
            } else if let Some(tk) = refs.key_of(target) {
                let start = pos.get(&tk).copied();
                // the block within a few after the target that links back to this reference
                let back_at = start.and_then(|st| {
                    let from = back.get(own).filter(|_| !own.is_empty())?;
                    (st..(st + 8).min(order.len()))
                        .find(|&i| from.contains(&block(&sections[order[i].0], order[i].1).key))
                });
                let marked = refs.notelike(target);
                if let Some(st) = start.filter(|_| explicit || (short(label) && (back_at.is_some() || marked))) {
                    let end = back_at.unwrap_or(st);
                    notes.push(note_text(sections, &order[st..=end], label));
                    notes.last_mut().unwrap().at = text_at.get(&tk).copied();
                    Some(notes.len() as u32 - 1)
                } else {
                    links.extend(text_at.get(&tk).map(|k| Link { start: *s, end: *e, to: Target::Block(*k) }));
                    None
                }
            } else {
                None
            };
            if let Some(i) = note_idx {
                note_of.insert(target.to_string(), i);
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
        let sec = &mut sections[si];
        let n = heads(sec);
        let b = match &mut sec.head {
            Some(h) if bi < n => &mut h.lines[bi].block,
            _ => &mut sec.blocks[bi - n],
        };
        for (s, e) in sup {
            // a note marker is set as a superscript unless it is already raised
            if !b.spans().any(|(a, z, st)| a < e as usize && z > s as usize && st & (style::SUP | style::SUB) != 0) {
                add_style(b, s, e, style::SUP);
            }
        }
        arrows_back(b, &links);
        b.links = links;
    }
    notes
}

/// The arrow that leads back from a printed note, "↩", becomes "↑": the same to a reader, as many
/// bytes, and in the typefaces a book is set in, where the other brings a whole face for itself.
/// (Once the notes are made: a note's end is known by that arrow.)
fn arrows_back(b: &mut Block, links: &[typeset_model::Link]) {
    for l in links {
        let (s, e) = (l.start as usize, l.end as usize);
        if b.text.get(s..e).is_some_and(|t| t.trim_end_matches('\u{FE0E}') == "↩") {
            b.text.replace_range(s..s + '↩'.len_utf8(), "↑");
        }
    }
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

/// A note's text from the blocks it is printed in, joined by line breaks.
pub(super) fn note_text(sections: &[Section], blocks: &[(usize, usize)], label: &str) -> typeset_model::Note {
    let mut b = TextBuilder::new();
    for (n, &(si, bi)) in blocks.iter().enumerate() {
        let blk = block(&sections[si], bi);
        if n > 0 {
            b.newline();
        }
        for (s, e, st) in blk.spans() {
            b.push(blk.text.get(s..e).unwrap_or(""), st);
        }
    }
    let (text, runs) = b.finish();
    trimmed(text, runs, label)
}

/// A note of this text, the link back to its reference and the printed label at its head
/// left out.
fn trimmed(mut text: String, mut runs: Vec<typeset_model::Run>, label: &str) -> typeset_model::Note {
    // the printed label and backlink words at the head or end: "101 (return)", "↩︎"
    let lab = label.trim().trim_matches(['[', ']', '(', ')']);
    let mut cut = 0;
    let head = text.trim_start();
    let lead = text.len() - head.len();
    let mut h = head;
    for strip in [lab, "(return)", "return", "Return", "↩︎", "↩", ".", ")", "]", ":"] {
        h = h.trim_start();
        if !strip.is_empty()
            && h.starts_with(strip)
            && (strip != lab || h[strip.len()..].starts_with([' ', '.', ')', ']', '\n', '(']))
        {
            h = &h[strip.len()..];
        }
    }
    let h2 = h.trim_start().trim_start_matches("()").trim_start();
    cut += lead + (head.len() - h2.len());
    for tail in ["↩︎", "↩", "(return)", "Return to text", "return"] {
        let t = text.trim_end();
        if t.ends_with(tail) {
            text.truncate(t.len() - tail.len());
        }
    }
    let t = text.trim_end().len();
    text.truncate(t);
    // Gutenberg wraps each note in brackets: "[ A considerable portion … ]"
    if text[cut.min(text.len())..].trim_start().starts_with('[') && text.ends_with(']') {
        text.pop();
        cut = text.len() - text[cut..].trim_start()[1..].trim_start().len();
    }
    if cut > 0 && cut <= text.len() {
        text.drain(..cut);
        runs = runs
            .into_iter()
            .filter_map(|r| {
                let (s, e) =
                    (r.start.saturating_sub(cut as u32), r.end.saturating_sub(cut as u32).min(text.len() as u32));
                (e > s).then_some(typeset_model::Run { start: s, end: e, style: r.style })
            })
            .collect();
    } else {
        runs.retain_mut(|r| {
            r.end = r.end.min(text.len() as u32);
            r.start < r.end
        });
    }
    typeset_model::Note { label: label.trim().to_string(), text, runs, at: None }
}
