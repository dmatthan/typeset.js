//! Sections as found, made into the book's chapters and front matter.
use super::*;

/// Turns found sections into chapters: headings become labels and titles; covers, title
/// pages, lists of the chapters and headings with nothing under them are left out, a part's
/// carried to the chapter after it. Whatever else a section says is kept, however short; of a
/// book whose maker laid out its pages (`fixed`), every page is.
pub(super) fn shape_sections(raw: Vec<RawSection>, meta: &Meta, refs: &Refs, fixed: bool) -> Vec<Section> {
    let (nt, na) = (norm(&meta.title), norm(&meta.author));
    let mut out: Vec<Section> = Vec::new();
    let mut part = String::new();
    // a book of pictures (a comic, a picture book): most of its sections are
    // a picture with a few words or none, and those are its pages, not title pages
    let (little, much): (Vec<_>, Vec<_>) = raw.iter().partition(|rs| prose(&rs.blocks, FEW) < FEW);
    let pictured = little.iter().filter(|rs| rs.blocks.iter().any(|b| b.block.kind == Kind::Image)).count();
    let pictures = pictured > much.len();
    let names: HashSet<String> = raw.iter().filter_map(|rs| rs.toc_label.as_deref()).map(norm).collect();
    for rs in raw {
        let mut blocks = rs.blocks;
        let (heads_text, head) = take_heads(&mut blocks, rs.matter, refs);
        let words = prose(&blocks, FEW);
        let label_src = rs.toc_label.clone().unwrap_or_else(|| heads_text.first().cloned().unwrap_or_default());
        let lt = norm(&label_src);
        // a section named after the book (or its author) is its title page, unless it is
        // long enough to be the work itself: a story printed whole under its title
        let named_book = !lt.is_empty() && (lt == nt || lt == na);
        let names_it = named_book || names_title(&label_src, meta);
        let whole = names_it && prose(&blocks, 1000) >= 1000;
        if matches!(lt.as_str(), "contents" | "tableofcontents")
            || ((named_book && !whole || says_contents(&label_src)) && lists_chapters(&blocks, &names, &lt))
        {
            continue;
        }
        let mut h = name(&label_src, &heads_text);
        let unnamed = h.label.is_empty() && h.title.is_empty() && h.num.is_empty();
        let read = out.iter().any(|s| s.kind == SectionKind::Chapter);
        let picture = blocks.iter().any(|b| b.block.kind == Kind::Image);
        let short = words < FEW && !(fixed || pictures && picture);
        if short {
            // a part's heading ("Book I. Miss Brooke"): carried on, with a line under it
            if !h.label.is_empty() && (words == 0 || (h.title.is_empty() && is_part(&h.label))) {
                let mut lines = blocks.iter().map(|b| b.block.text.trim()).filter(|t| !t.is_empty());
                if let (line, None) = (lines.next(), lines.next()) {
                    let title = if h.title.is_empty() { line.unwrap_or("") } else { &h.title };
                    part = if title.is_empty() { h.label } else { format!("{} · {title}", h.label) };
                    continue;
                }
            }
            let cover = matches!(
                lt.as_str(),
                "cover"
                    | "coverpage"
                    | "frontcover"
                    | "backcover"
                    | "title"
                    | "titlepage"
                    | "halftitle"
                    | "halftitlepage"
            );
            let names_book = named_book
                || blocks.iter().map(|b| norm(&b.block.text)).any(|t| {
                    (!nt.is_empty() && t == nt) || (!na.is_empty() && (t == na || t.strip_prefix("by") == Some(&na)))
                });
            // (before the first chapter: a page with the author's name after it is about them)
            if cover || (!read && names_book) {
                continue;
            }
            if words == 0 && (!picture || (unnamed && !read)) {
                continue;
            }
        }
        let mut blocks: Vec<Block> = blocks.into_iter().map(|b| b.block).collect();
        // no scene break at a section's edges (a rule under a title, before a footer)
        while blocks.first().is_some_and(|b| b.kind == Kind::Break) {
            blocks.remove(0);
        }
        while blocks.last().is_some_and(|b| b.kind == Kind::Break) {
            blocks.pop();
        }
        // a section named after the book is its title page; what survives of it (a
        // dedication, an epigraph) is front matter, not a chapter. Once chapters have begun it
        // is one of them: the title poem, or story
        let title_page = names_it && !whole && !(named_book && read);
        let front = title_page
            || rs.matter
            || matches!(lt.as_str(), "dedication" | "epigraph" | "frontispiece")
            || (short && unnamed && !read);
        if title_page && !fixed {
            match title_page_rest(&mut blocks, meta) {
                Some(named) => h = named,
                None => continue,
            }
        } else if short && unnamed && !read {
            h = front_name(&blocks);
        }
        // (no opening in small capitals the book did not ask for: a book's own is in its text
        // and styles; the reader's house opening is for Word and Markdown)
        // a page of pictures, or of a few words, with no name of its own goes on from the
        // one before
        if (short && read || picture && pictures || fixed)
            && unnamed
            && rs.toc_label.is_none()
            && let Some(last) = out.last_mut()
        {
            last.blocks.extend(blocks);
            continue;
        }
        let n = out.len() + 1;
        out.push(Section {
            kind: if front { SectionKind::Front } else { SectionKind::Chapter },
            part: std::mem::take(&mut part),
            label: h.label,
            num: if h.num.is_empty() { n.to_string() } else { h.num },
            title: h.title,
            blocks,
            head,
        });
    }
    out
}

/// A name as compared: its letters and digits, in lower case.
fn norm(s: &str) -> String {
    s.chars().filter(|c| c.is_alphanumeric()).collect::<String>().to_lowercase()
}

/// Fewer words than this are not enough to be a chapter.
const FEW: usize = 15;

/// The words of a section, its headings aside, counted no further than `enough` (and the end of
/// a block): most have many thousands, and only whether they have a few is asked.
fn prose(blocks: &[RawBlock], enough: usize) -> usize {
    let mut n = 0;
    for b in blocks.iter().filter(|b| b.block.kind != Kind::H) {
        n += typeset_model::words(&b.block.text);
        if n >= enough {
            break;
        }
    }
    n
}

/// The headings a section opens with, as text, and (a chapter's) as the book wrote them,
/// taken out of its blocks: its chapter head (`Section::head`). Apparatus has no chapter
/// head, so its own heading stays in its text ("Colophon", an epigraph poem's title).
fn take_heads(blocks: &mut Vec<RawBlock>, matter: bool, refs: &Refs) -> (Vec<String>, Option<Head>) {
    let mut heads_text: Vec<String> = Vec::new();
    let mut head: Option<Head> = None;
    if matter {
        heads_text.extend(blocks.iter().take_while(|b| b.block.kind == Kind::H).map(|b| named(&b.block, refs)));
    } else {
        while blocks.first().is_some_and(|b| b.block.kind == Kind::H) {
            let rb = blocks.remove(0);
            heads_text.push(named(&rb.block, refs));
            let m = rb.head.unwrap_or(HeadMetrics { size: 1.5, above: 0.0, below: 0.0, align: 1 });
            // (the space above the first line, below the last)
            let h = head.get_or_insert(Head { lines: Vec::new(), above: m.above, below: m.below });
            h.below = m.below;
            h.lines.push(HeadLine { block: rb.block, size: m.size, align: m.align });
        }
    }
    (heads_text, head)
}

/// A heading's text on one line, less the markers of its notes.
fn named(b: &Block, refs: &Refs) -> String {
    let mut text = b.text.clone();
    for (s, e, to) in refs.links.get(&b.key).into_iter().flatten().rev() {
        let (s, e) = (*s as usize, *e as usize);
        let raised = b.spans().any(|(a, z, st)| a <= s && z >= e && st & style::SUP != 0);
        if to.starts_with("1|") || raised {
            text.replace_range(s..e, "");
        }
    }
    text.replace('\n', " ").trim().to_string()
}

/// A section's label, number and title, from its contents entry (or first heading); the
/// heading text may carry a title the entry lacks.
fn name(label_src: &str, heads_text: &[String]) -> heads::Head {
    let mut h = heads::parse(label_src);
    if h.title.is_empty() {
        for t in heads_text {
            let p = heads::parse(t);
            if !p.title.is_empty() && norm(&p.title) != norm(&h.label) {
                h.title = p.title;
                break;
            }
        }
    }
    h
}

/// Whether a name says it is a list of what the book holds ("Detailed Contents").
fn says_contents(label: &str) -> bool {
    label.split(|c: char| !c.is_alphanumeric()).any(|w| w.eq_ignore_ascii_case("contents"))
}

/// Whether most of a section's paragraphs (a table's rows) begin with the name of another
/// section, or as a chapter's does: a list of them. (Verse never is.)
fn lists_chapters(blocks: &[RawBlock], names: &HashSet<String>, own: &str) -> bool {
    let entry = |line: &str| {
        let n = norm(line);
        (n != own && names.contains(&n)) || !heads::parse(line.split(". ").next().unwrap_or(line)).label.is_empty()
    };
    let (mut all, mut listed) = (0, 0);
    for b in blocks.iter().filter(|b| !matches!(b.block.kind, Kind::Break | Kind::Image)) {
        let rows = if b.block.kind == Kind::Table { usize::MAX } else { 1 };
        for line in b.block.text.lines().take(rows) {
            all += 1;
            listed += usize::from(b.block.kind != Kind::Verse && entry(line));
        }
    }
    listed > 1 && listed * 2 > all
}

/// Whether a label is of a division that holds chapters.
fn is_part(label: &str) -> bool {
    ["Part", "Book", "Volume", "Act"].iter().any(|w| label.strip_prefix(w).is_some_and(|r| r.starts_with(' ')))
}

/// Whether `text` is the book's title, alone or with more of a title page after it (its
/// subtitle, "by" its author, whatever a colon or a full stop sets off), and not words that
/// only begin as it does ("She Walks Alone" in the book "She").
fn names_title(text: &str, meta: &Meta) -> bool {
    let (words, title) = (text.split_whitespace().collect::<Vec<_>>(), meta.title.split_whitespace().count());
    if title == 0 || words.len() < title || norm(&words[..title].concat()) != norm(&meta.title) {
        return false;
    }
    let (last, rest) = (words[title - 1], &words[title..]);
    let sub = norm(&meta.subtitle);
    rest.is_empty()
        || (!sub.is_empty() && norm(&rest.concat()).starts_with(&sub))
        || (rest.len() <= 15
            && (last.ends_with([':', '.', ';']) || rest[0].eq_ignore_ascii_case("by") || norm(rest[0]).is_empty()))
}

/// A title page's blocks less the book's title and author at their head: a dedication or
/// front matter, named so, if what is left has words enough (15); none if not.
fn title_page_rest(blocks: &mut Vec<Block>, meta: &Meta) -> Option<heads::Head> {
    let na = norm(&meta.author);
    let title = |b: &Block| {
        let t = norm(&b.text);
        names_title(&b.text, meta) || (!na.is_empty() && (t == na || t.strip_prefix("by") == Some(&na)))
    };
    while blocks.first().is_some_and(title) {
        blocks.remove(0);
    }
    (blocks.iter().map(|b| typeset_model::words(&b.text)).sum::<usize>() >= 15).then(|| front_name(blocks))
}

/// What front matter with no name of its own is called.
fn front_name(blocks: &[Block]) -> heads::Head {
    let first = blocks.iter().map(|b| b.text.to_lowercase()).find(|t| !t.is_empty()).unwrap_or_default();
    let title = if first.starts_with("to ") || first.starts_with("for ") { "Dedication" } else { "Front matter" };
    heads::Head { label: String::new(), num: String::new(), title: title.into() }
}
