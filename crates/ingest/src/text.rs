//! Plain text: paragraphs are separated by blank lines; chapter headings are short
//! lines like "CHAPTER IV" or all-capital titles. Gutenberg's licence is cut off.

use crate::builder::{TextBuilder, apply_lead_in};
use crate::heads;
use crate::{Error, finish_book, fnv64};
use typeset_model::{Block, Kind, Meta, Section, SectionKind, style};

/// A text file's characters: UTF-8 (with or without its mark; a damaged byte costs one
/// character), UTF-16 with its mark, or else Windows-1252 (old text files, Latin-1 among
/// them). Nothing if it is not text: NUL bytes, or more than one character in a hundred a
/// control character.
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
    let raw = decode(bytes).ok_or(Error::Unreadable(
        "it is not a book or a text in a form read here (EPUB, Word, Markdown or plain text)",
    ))?;
    let raw = raw.replace("\r\n", "\n").replace('\r', "\n");
    let (meta, text) = header(&raw, name);
    let paras = paragraphs(text);
    let mut sections = crate::parted(chapters(&paras, fnv64(name.as_bytes())));
    // one long unbroken text: cut it into parts of about 2,600 words
    if sections.len() < 2 && paras.len() > 60 {
        let all: Vec<Block> = sections.drain(..).flat_map(|s| s.blocks).collect();
        sections = crate::parts(all, true);
    }
    if sections.is_empty() {
        return Err(Error::Empty);
    }
    for s in &mut sections {
        if let Some(b) = s.blocks.iter_mut().find(|b| b.kind == Kind::P) {
            apply_lead_in(b);
        }
    }
    Ok(finish_book(bytes, meta, sections))
}

/// The text's metadata ("Title:" and "Author:" in its header; else the title from the
/// file's name), and the text itself: after the header, and between Gutenberg's start and
/// end markers, where it has them.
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
        let stem = name.rsplit('/').next().unwrap_or(name);
        let stem = stem.trim_end_matches(".txt").trim_end_matches(".text");
        meta.title = stem.replace(['_', '-'], " ");
    }
    (meta, text)
}

/// Where the header a text opens with ends: its first lines, each a field ("Title: …",
/// "Date: …"), the title or the author among them; 0 if it has none.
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
        // (a blank line may part the title from the author, nothing else)
        if ours(l) || (field(l) && !parted) {
            end = at;
        } else if !l.trim().is_empty() {
            break;
        }
        parted = l.trim().is_empty();
    }
    if raw[..end].lines().any(ours) { end } else { 0 }
}

/// The text's paragraphs: parted by blank lines, their lines joined; in a text with
/// hardly a blank line, one a line.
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

/// A paragraph that is a chapter's head: short, and a head by its words ("CHAPTER IV",
/// "IV." alone), or in capitals.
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

/// The paragraphs as chapters: each head starts one (a number alone taking the short line
/// after it as its title), the text before the first an "Opening"; a line of asterisks is
/// a break. Block keys from the file's (`file`) and each block's place.
fn chapters(paras: &[String], file: u64) -> Vec<Section> {
    let mut ord = 0u64;
    let mut block = |kind: Kind, s: &str| {
        ord += 1;
        let mut b = TextBuilder::new();
        push_marked(&mut b, &smart_quotes(s));
        let (t, r) = b.finish();
        Block::new(file ^ ord.wrapping_mul(0x9e3779b97f4a7c15), kind, t, r)
    };
    let chapter = |label: String, num: String, title: String| Section {
        kind: SectionKind::Chapter,
        part: String::new(),
        label,
        num,
        title,
        blocks: Vec::new(),
        head: None,
    };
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
            sections.push(chapter(String::new(), "1".into(), "Opening".into()));
        }
        let kind = if p.trim().chars().all(|c| c == '*' || c.is_whitespace()) { Kind::Break } else { Kind::P };
        let b = if kind == Kind::Break { Block::new(0, Kind::Break, String::new(), vec![]) } else { block(Kind::P, p) };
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

/// _underscored_ text is italic: from an underscore before a word to the next one after a
/// word (those in a file's name, or a line to write on, are what they are).
fn push_marked(b: &mut TextBuilder, s: &str) {
    let cs: Vec<char> = s.chars().collect();
    let around = |i: usize| (if i == 0 { ' ' } else { cs[i - 1] }, *cs.get(i + 1).unwrap_or(&' '));
    let word = |c: char| !c.is_whitespace() && c != '_';
    let opens = |i: usize| cs[i] == '_' && !around(i).0.is_alphanumeric() && around(i).0 != '_' && word(around(i).1);
    let closes = |i: usize| cs[i] == '_' && word(around(i).0) && !around(i).1.is_alphanumeric() && around(i).1 != '_';
    let (mut i, mut from) = (0, 0);
    while i < cs.len() {
        if opens(i)
            && let Some(end) = (i + 1..cs.len()).find(|&j| closes(j))
        {
            b.push(&cs[from..i].iter().collect::<String>(), 0);
            b.push(&cs[i + 1..end].iter().collect::<String>(), style::ITALIC);
            (i, from) = (end + 1, end + 1);
        } else {
            i += 1;
        }
    }
    b.push(&cs[from..].iter().collect::<String>(), 0);
}

pub fn smart_quotes(s: &str) -> String {
    let s = s.replace("--", "—");
    let cs: Vec<char> = s.chars().collect();
    let mut out = String::with_capacity(s.len() + 8);
    for (i, &c) in cs.iter().enumerate() {
        let prev = if i > 0 { cs[i - 1] } else { ' ' };
        let open = prev.is_whitespace() || matches!(prev, '(' | '[' | '{' | '—' | '“' | '‘');
        match c {
            '"' => out.push(if open { '“' } else { '”' }),
            '\'' => {
                out.push(if open && !prev.is_alphanumeric() && prev != '“' || prev == '“' { '‘' } else { '’' })
            }
            _ => out.push(c),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quotes() {
        assert_eq!(smart_quotes(r#"He said "it's 'fine' -- really""#), "He said “it’s ‘fine’ — really”");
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
