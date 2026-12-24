//! Reads plain text. Blank lines separate paragraphs, and short lines such as "CHAPTER IV" or in
//! capitals are chapter headings. The licence of a Project Gutenberg text is left out.

use crate::builder::TextBuilder;
use crate::{Error, block_key, doc, fnv64, heads};
use typeset_model::{Block, Kind, Meta, Section, SectionKind, style};

/// Decodes a text file: UTF-8, in which a damaged byte loses one character, UTF-16 with a byte
/// order mark, or else Windows-1252, which includes Latin-1. None if it is not text: it has NUL
/// bytes, or more than one character in a hundred is a control character.
pub(crate) fn decode(bytes: &[u8]) -> Option<String> {
    let s = if let Some(b) = bytes.strip_prefix(b"\xff\xfe").or_else(|| bytes.strip_prefix(b"\xfe\xff")) {
        let le = bytes[0] == 0xff;
        let u: Vec<u16> = b
            .as_chunks::<2>()
            .0
            .iter()
            .map(|c| if le { u16::from_le_bytes([c[0], c[1]]) } else { u16::from_be_bytes([c[0], c[1]]) })
            .collect();
        String::from_utf16_lossy(&u)
    } else {
        let b = bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes);
        match std::str::from_utf8(b) {
            Ok(s) => s.to_string(),
            Err(_) if b.contains(&0) => return None,
            Err(_) => {
                // UTF-8 with some of it damaged keeps the rest of its accents
                let s = String::from_utf8_lossy(b);
                let (lost, kept) = s
                    .chars()
                    .filter(|c| !c.is_ascii())
                    .fold((0, 0), |(l, k), c| if c == '\u{fffd}' { (l + 1, k) } else { (l, k + 1) });
                if kept > lost { s.into_owned() } else { b.iter().map(|&c| cp1252(c)).collect() }
            }
        }
    };
    let control = s.chars().filter(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t' | '\x0c')).count();
    (control * 100 <= s.chars().count()).then_some(s)
}

fn cp1252(c: u8) -> char {
    const HIGH: [char; 32] = [
        '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8d}', 'Ž', '\u{8f}', '\u{90}', '‘',
        '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u{9d}', 'ž', 'Ÿ',
    ];
    if (0x80..0xa0).contains(&c) { HIGH[c as usize - 0x80] } else { c as char }
}

pub fn parse(bytes: &[u8], name: &str) -> Result<crate::Book, Error> {
    let raw = decode(bytes)
        .ok_or(Error::Unreadable("it is not a book in a supported format (EPUB, Word, Markdown or plain text)"))?;
    let raw = raw.replace("\r\n", "\n").replace('\r', "\n");
    let (meta, text) = header(&raw, name);
    let sections = chapters(&paragraphs(text), fnv64(name.as_bytes()));
    // one section with text is not a division of it
    let whole = sections.iter().filter(|s| s.blocks.iter().any(|b| b.kind != Kind::Break)).count() < 2;
    doc::finished(bytes, meta, sections, whole)
}

/// The title and author, from lines such as "Title: …" in the header, and the text after the
/// header. A Project Gutenberg text is between two markers. Without a title, the file's name is
/// used.
fn header<'a>(raw: &'a str, name: &str) -> (Meta, &'a str) {
    let mut meta = Meta { lang: "en".into(), ..Meta::default() };
    let (head, mut text) = match find_marker(raw, "*** START OF") {
        Some(s) => (&raw[..s], raw[s..].split_once('\n').map_or("", |x| x.1)),
        None => raw.split_at(fields(raw)),
    };
    for l in head.lines() {
        if let Some(t) = l.strip_prefix("Title:") {
            meta.title = t.trim().to_string();
        } else if let Some(a) = l.strip_prefix("Author:") {
            meta.author = a.trim().to_string();
        }
    }
    if let Some(e) = find_marker(text, "*** END OF") {
        text = &text[..e];
    }
    if meta.title.is_empty() {
        meta.title = doc::title_of(name);
    }
    (meta, text)
}

/// The length of the header: lines at the start that are fields such as "Date: …", with a title or
/// an author among them. 0 if there is none.
fn fields(raw: &str) -> usize {
    let field = |l: &str| {
        l.split_once(": ").is_some_and(|(k, v)| {
            k.len() < 24 && v.len() < 100 && k.starts_with(char::is_uppercase) && !k.contains(['.', ',', '"'])
        })
    };
    let ours = |l: &str| l.starts_with("Title:") || l.starts_with("Author:");
    let (mut at, mut end, mut parted) = (0, 0, false);
    for l in raw.split_inclusive('\n') {
        at += l.len();
        // after a blank line, only the title or the author still belong to the header
        if ours(l) || (field(l) && !parted) {
            end = at;
        } else if !l.trim().is_empty() {
            break;
        }
        parted = l.trim().is_empty();
    }
    if raw[..end].lines().any(ours) { end } else { 0 }
}

/// The paragraphs, which blank lines separate, each as one line. In a text with hardly any blank
/// lines, each line is a paragraph.
fn paragraphs(text: &str) -> Vec<String> {
    let lines: Vec<&str> = text.lines().collect();
    let blank = lines.iter().filter(|l| l.trim().is_empty()).count() as f32 / lines.len().max(1) as f32;
    let mut paras: Vec<String> = Vec::new();
    if blank < 0.04 {
        paras = lines.iter().map(|l| l.trim().to_string()).filter(|l| !l.is_empty()).collect();
    } else {
        let mut cur: Vec<&str> = Vec::new();
        for l in lines.iter().chain(std::iter::once(&"")) {
            if l.trim().is_empty() {
                if !cur.is_empty() {
                    paras.push(cur.iter().map(|x| x.trim()).collect::<Vec<_>>().join(" "));
                    cur.clear();
                }
            } else {
                cur.push(l);
            }
        }
    }
    paras
}

/// Whether a paragraph is a chapter heading: a short one in capitals, or that reads as one, such as
/// "Chapter 4" or "IV.".
fn is_head(p: &str) -> bool {
    p.len() < 70 && {
        let h = heads::parse(p);
        !h.label.is_empty()
            || (!h.num.is_empty() && h.title.is_empty())
            || (p.chars().any(|c| c.is_uppercase())
                && !p.chars().any(|c| c.is_lowercase())
                && p.chars().filter(|c| c.is_uppercase()).count() >= 3)
    }
}

/// The paragraphs as chapters. Each heading starts one, and a short line after a heading without a
/// title is its title. The text before the first heading is an "Opening". A text that has no
/// headings is one chapter without a title. Block keys are made from `file` and each block's place.
fn chapters(paras: &[String], file: u64) -> Vec<Section> {
    let mut ord = 0u64;
    let mut block = |s: &str| {
        ord += 1;
        let mut b = TextBuilder::new();
        push_marked(&mut b, &smart_quotes(s));
        let (t, r) = b.finish();
        Block::new(block_key(file, ord), Kind::P, t, r)
    };
    let chapter = |label, num, title| doc::section(SectionKind::Chapter, label, num, title);
    let mut sections: Vec<Section> = Vec::new();
    let mut i = 0;
    while i < paras.len() {
        let p = &paras[i];
        if is_head(p) {
            let mut h = heads::parse(p);
            if h.title.is_empty()
                && let Some(nx) = paras.get(i + 1)
                && nx.len() < 80
                && !nx.ends_with(['.', '!', '?', '”', '"'])
                && !is_head(nx)
            {
                h.title = heads::tidy(&smart_quotes(nx));
                i += 1;
            }
            let n = sections.len() + 1;
            sections.push(chapter(h.label, if h.num.is_empty() { n.to_string() } else { h.num }, h.title));
            i += 1;
            continue;
        }
        if sections.is_empty() {
            let title = if paras.iter().any(|p| is_head(p)) { "Opening" } else { "" };
            sections.push(chapter(String::new(), "1".into(), title.into()));
        }
        let b = if doc::is_break(p) { Block::new(0, Kind::Break, String::new(), vec![]) } else { block(p) };
        sections.last_mut().unwrap().blocks.push(b);
        i += 1;
    }
    sections
}

fn find_marker(t: &str, m: &str) -> Option<usize> {
    let alt = m.replace("*** ", "***");
    t.find(m)
        .or_else(|| t.find(&alt))
        .filter(|&i| t[i..].lines().next().is_some_and(|l| l.contains("PROJECT GUTENBERG")))
}

/// Appends text in which _underscores_ mark italic, from one before a word to the next one after a
/// word. Other underscores, as in a file's name or in a line to write on, are kept.
fn push_marked(b: &mut TextBuilder, s: &str) {
    let cs: Vec<char> = s.chars().collect();
    let around = |i: usize| (if i == 0 { ' ' } else { cs[i - 1] }, *cs.get(i + 1).unwrap_or(&' '));
    let word = |c: char| !c.is_whitespace() && c != '_';
    let opens = |i: usize| cs[i] == '_' && !around(i).0.is_alphanumeric() && around(i).0 != '_' && word(around(i).1);
    let closes = |i: usize| cs[i] == '_' && word(around(i).0) && !around(i).1.is_alphanumeric() && around(i).1 != '_';
    let mut from = 0;
    while let Some(i) = (from..cs.len()).find(|&i| opens(i))
        // with no underscore left that closes one, no later one opens italic either
        && let Some(end) = (i + 1..cs.len()).find(|&j| closes(j))
    {
        b.push(&cs[from..i].iter().collect::<String>(), 0);
        b.push(&cs[i + 1..end].iter().collect::<String>(), style::ITALIC);
        from = end + 1;
    }
    b.push(&cs[from..].iter().collect::<String>(), 0);
}

pub fn smart_quotes(s: &str) -> String {
    let s = s.replace("--", "—");
    let mut out = String::with_capacity(s.len() + 8);
    for c in s.chars() {
        let open = out.chars().last().is_none_or(|p| p.is_whitespace() || "([{—“‘".contains(p));
        out.push(match c {
            '"' if open => '“',
            '"' => '”',
            '\'' if open => '‘',
            '\'' => '’',
            _ => c,
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quotes() {
        assert_eq!(smart_quotes(r#"He said "it's 'fine' -- really""#), "He said “it’s ‘fine’ — really”");
        assert_eq!(smart_quotes(r#"'"Stop!" he said,' she said."#), "‘“Stop!” he said,’ she said.");
        assert_eq!(smart_quotes(r#""'Stop!' he said," she said."#), "“‘Stop!’ he said,” she said.");
    }

    #[test]
    fn chapters_from_text() {
        let t = "Title: A Small Test\nAuthor: Nobody\n\nCHAPTER I\n\nThe First\n\nIt was a _quiet_ day.\n\nAnother.\n\nCHAPTER II\n\nThe Second\n\nMore words here.";
        let b = parse(t.as_bytes(), "x.txt").unwrap();
        assert_eq!(b.meta.title, "A Small Test");
        assert_eq!(b.sections.len(), 2);
        assert_eq!(b.sections[0].title, "The First");
        assert_eq!(b.sections[0].label, "Chapter I");
        assert_eq!(
            b.sections[0].blocks[0].runs.iter().map(|r| r.style).collect::<Vec<_>>(),
            vec![style::SMALLCAPS, style::ITALIC]
        );
    }
}
