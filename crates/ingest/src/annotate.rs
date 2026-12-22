//! Readers' notes put into the writer's own Word file, as Word comments by their readers on
//! the words they were made on. Word, Google Docs, LibreOffice, Pages and Scrivener all
//! read these, so the notes arrive where the writer works.
//!
//! The words are found in the file again (the quote, and the words either side to choose
//! between repeats), not looked up by position: the file may be a later draft than the
//! one the readers read. A note not found is said so, never guessed. Only the body is
//! annotated (`word/document.xml`); the file is otherwise copied as it was.

use crate::docx::{entity, local, read, toggle};
use crate::esc;
use quick_xml::events::Event;
use quick_xml::reader::Reader;
use std::io::Write;

/// A note to place: the words, a little either side, who made it, what it says. Read as
/// the reader sends it (JSON): the words either side and the date may be left out.
#[derive(Debug, Clone, Default, serde::Deserialize)]
pub struct Comment {
    pub quote: String,
    #[serde(default)]
    pub prefix: String,
    #[serde(default)]
    pub suffix: String,
    pub author: String,
    pub text: String,
    /// RFC 3339, as Word writes it ("2026-10-15T12:00:00Z")
    #[serde(default)]
    pub date: String,
}

#[derive(Debug)]
pub struct Annotated {
    pub bytes: Vec<u8>,
    /// how many were placed, and which were not (their indices)
    pub placed: usize,
    pub unplaced: Vec<usize>,
}

#[derive(Debug)]
pub enum Error {
    NotWord,
    Damaged(String),
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        match self {
            Error::NotWord => write!(f, "this is not a Word document"),
            Error::Damaged(s) => write!(f, "the Word document is damaged ({s})"),
        }
    }
}

const W: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const REL_COMMENTS: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments";
const CT_COMMENTS: &str = "application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml";

/// A piece of a paragraph's text as it stands in the file: one `<w:t>`'s content.
struct Piece {
    /// characters of the paragraph's text it holds
    from: usize,
    to: usize,
    /// its content in the XML (escaped), and its opening tag
    content: (usize, usize),
    tag: (usize, usize),
    /// the run it is in: where it begins and ends, and its properties as written
    run: (usize, usize),
    rpr: String,
}

struct Para {
    text: Vec<char>,
    pieces: Vec<Piece>,
}

/// The body's paragraphs: their text (as the importer reads it: what is not shown
/// left out) and where each piece of it stands in the XML.
fn paragraphs(xml: &str) -> Vec<Para> {
    let mut r = Reader::from_str(xml);
    let mut sc = Scan::default();
    loop {
        let before = r.buffer_position() as usize;
        let ev = r.read_event();
        let after = r.buffer_position() as usize;
        match ev {
            Ok(Event::Start(e)) => sc.start(local(e.name().as_ref()), before, after),
            Ok(Event::Empty(e)) => match local(e.name().as_ref()) {
                "fldChar" => {
                    let kind = e
                        .attributes()
                        .flatten()
                        .find(|a| local(a.key.as_ref()) == "fldCharType")
                        .map(|a| a.value.into_owned());
                    match kind.as_deref() {
                        Some("begin") => sc.field_code = true,
                        Some("separate") | Some("end") => sc.field_code = false,
                        _ => {}
                    }
                }
                // (as the importer reads them: a tab or a line break is a space)
                "vanish" if sc.rpr_start.is_some() && toggle(&e) => sc.hidden = true,
                "tab" | "br" | "cr" if sc.shown() && !sc.in_ppr => sc.push_char(' '),
                "noBreakHyphen" if sc.shown() => sc.push_char('-'),
                _ => {}
            },
            Ok(Event::End(e)) => sc.end(local(e.name().as_ref()), &xml[..after]),
            Ok(Event::Text(t)) if sc.in_t && sc.shown() => {
                sc.text(&t.xml10_content(), before, after);
            }
            Ok(Event::GeneralRef(g)) if sc.in_t && sc.shown() => {
                sc.entity(entity(&g).unwrap_or('\u{FFFD}'), before, after);
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }
    sc.out
}

/// What scanning the body keeps: the paragraphs so far, the one being read, the run and
/// `<w:t>` it is in (where they begin, the run's properties as written), and whether the
/// text now is deleted or a field's code.
#[derive(Default)]
struct Scan {
    out: Vec<Para>,
    para: Option<Para>,
    /// The paragraphs a text box interrupts, each with its run as far as it was read.
    outer: Vec<(Para, usize, String, Vec<usize>)>,
    /// In what the file gives older programs in place of something (a text box again).
    fallback: usize,
    run_start: usize,
    rpr: String,
    rpr_start: Option<usize>,
    t_tag: (usize, usize),
    in_t: bool,
    deleted: usize,
    field_code: bool,
    /// the pieces of the run being read: their run ends where it does
    open_pieces: Vec<usize>,
    in_ppr: bool,
    /// The run is hidden text.
    hidden: bool,
}

impl Scan {
    /// Whether text here is the document's, as the importer reads it.
    fn shown(&self) -> bool {
        self.fallback == 0 && self.deleted == 0 && !self.field_code && !self.hidden
    }

    fn start(&mut self, name: &str, before: usize, after: usize) {
        self.fallback += usize::from(name == "Fallback");
        if self.fallback > 0 {
            return;
        }
        match name {
            "p" => {
                if let Some(p) = self.para.replace(Para { text: Vec::new(), pieces: Vec::new() }) {
                    let run = (std::mem::take(&mut self.rpr), std::mem::take(&mut self.open_pieces));
                    self.outer.push((p, self.run_start, run.0, run.1));
                }
            }
            "r" => {
                self.run_start = before;
                self.hidden = false;
                self.rpr.clear();
                self.open_pieces.clear();
            }
            "pPr" => self.in_ppr = true,
            "rPr" if !self.in_ppr => self.rpr_start = Some(before),
            "t" => {
                self.in_t = true;
                self.t_tag = (before, after);
            }
            "del" | "moveFrom" => self.deleted += 1,
            _ => {}
        }
    }

    /// An element closed, the XML read up to its end (`upto`).
    fn end(&mut self, name: &str, upto: &str) {
        let after = upto.len();
        if self.fallback > 0 {
            self.fallback -= usize::from(name == "Fallback");
            return;
        }
        match name {
            "pPr" => self.in_ppr = false,
            "rPr" => {
                if let Some(s) = self.rpr_start.take() {
                    self.rpr = upto[s..].to_string();
                }
            }
            "t" => self.in_t = false,
            "r" => {
                if let Some(p) = self.para.as_mut() {
                    for &i in &self.open_pieces {
                        p.pieces[i].run.1 = after;
                    }
                }
                self.open_pieces.clear();
            }
            "del" | "moveFrom" => self.deleted = self.deleted.saturating_sub(1),
            "p" => {
                if let Some(p) = self.para.take() {
                    self.out.push(p);
                }
                if let Some((p, start, rpr, open)) = self.outer.pop() {
                    (self.para, self.run_start, self.rpr, self.open_pieces) = (Some(p), start, rpr, open);
                }
            }
            _ => {}
        }
    }

    /// A character the file writes as an element (a tab, a break, a hyphen): in the text,
    /// in no piece.
    fn push_char(&mut self, c: char) {
        if let Some(p) = self.para.as_mut() {
            p.text.push(c);
        }
    }

    /// A `<w:t>`'s text, bytes `before..after` of the XML: a piece of its own.
    fn text(&mut self, s: &str, before: usize, after: usize) {
        if let Some(p) = self.para.as_mut() {
            let from = p.text.len();
            p.text.extend(s.chars());
            let to = p.text.len();
            self.open_pieces.push(p.pieces.len());
            p.pieces.push(Piece {
                from,
                to,
                content: (before, after),
                tag: self.t_tag,
                run: (self.run_start, after),
                rpr: self.rpr.clone(),
            });
        }
    }

    /// An entity inside the text: part of the piece before it (or its own).
    fn entity(&mut self, c: char, before: usize, after: usize) {
        let Some(p) = self.para.as_mut() else { return };
        let from = p.text.len();
        p.text.push(c);
        let to = p.text.len();
        match p.pieces.last_mut() {
            Some(last) if last.content.1 == before && last.tag == self.t_tag => {
                last.to = to;
                last.content.1 = after;
            }
            _ => {
                self.open_pieces.push(p.pieces.len());
                p.pieces.push(Piece {
                    from,
                    to,
                    content: (before, after),
                    tag: self.t_tag,
                    run: (self.run_start, after),
                    rpr: self.rpr.clone(),
                });
            }
        }
    }
}

/// A character's form for finding words again: quotes, dashes and spaces as plain ones.
fn plain(c: char) -> char {
    match c {
        '\u{2018}' | '\u{2019}' | '\u{201B}' | '\u{2032}' => '\'',
        '\u{201C}' | '\u{201D}' | '\u{201F}' | '\u{2033}' => '"',
        '\u{2010}' | '\u{2011}' | '\u{2012}' | '\u{2013}' | '\u{2014}' | '\u{2212}' => '-',
        '\u{00A0}' | '\u{2007}' | '\u{202F}' | '\t' | '\n' => ' ',
        _ => c,
    }
}

/// Text in a findable form, with each kept character's place in the original; digits are
/// left out when `digits` is false (the importer puts footnote numbers into the text).
fn folded(chars: &[char], digits: bool) -> (Vec<char>, Vec<usize>) {
    let mut out = Vec::new();
    let mut at = Vec::new();
    for (i, &c) in chars.iter().enumerate() {
        if !digits && c.is_ascii_digit() {
            continue;
        }
        let c = plain(c);
        if c == ' ' && out.last() == Some(&' ') {
            continue;
        }
        out.push(c);
        at.push(i);
    }
    (out, at)
}

fn find_all(hay: &[char], needle: &[char]) -> Vec<usize> {
    if needle.is_empty() || needle.len() > hay.len() {
        return Vec::new();
    }
    (0..=hay.len() - needle.len()).filter(|&i| hay[i..i + needle.len()] == *needle).collect()
}

/// How far two strings agree from their ends (the words before) or starts (after), a space
/// there aside: a reader may have taken it with the words.
fn agree_back(a: &[char], b: &[char]) -> usize {
    agree(a.iter().rev(), b.iter().rev())
}
fn agree_fwd(a: &[char], b: &[char]) -> usize {
    agree(a.iter(), b.iter())
}
fn agree<'a>(a: impl Iterator<Item = &'a char>, b: impl Iterator<Item = &'a char>) -> usize {
    let (a, b) = (a.skip_while(|c| **c == ' '), b.skip_while(|c| **c == ' '));
    a.zip(b).take_while(|(x, y)| x == y).count()
}

/// Where a note's words are: (paragraph, first character, end), the best agreeing with
/// the words either side; or none. (A short quotation must agree with some of them.)
fn locate(paras: &[Para], c: &Comment) -> Option<(usize, usize, usize)> {
    let q: Vec<char> = c.quote.trim().chars().collect();
    if q.is_empty() {
        return None;
    }
    for digits in [true, false] {
        let (qf, _) = folded(&q, digits);
        let (pf, _) = folded(&c.prefix.chars().collect::<Vec<_>>(), digits);
        let (sf, _) = folded(&c.suffix.chars().collect::<Vec<_>>(), digits);
        // a few common words are in many places: only what was around them says which
        let letters = |s: &[char]| s.iter().filter(|c| **c != ' ').count();
        let around = if qf.len() < 24 { (letters(&pf) + letters(&sf)).min(8) } else { 0 };
        if qf.iter().filter(|c| !c.is_whitespace()).count() < 2 {
            continue;
        }
        let mut best: Option<(usize, usize, usize, usize)> = None;
        for (pi, p) in paras.iter().enumerate() {
            let (hay, at) = folded(&p.text, digits);
            for i in find_all(&hay, &qf) {
                let (before, after) = (&hay[..i], &hay[i + qf.len()..]);
                let (back, fwd) = (agree_back(before, &pf), agree_fwd(after, &sf));
                let score = back + fwd;
                // (part of a longer word only where the note was on part of it)
                let inside = |a: Option<&char>, b: Option<&char>| {
                    a.is_some_and(|c| c.is_alphanumeric()) && b.is_some_and(|c| c.is_alphanumeric())
                };
                if score < around
                    || (back == 0 && inside(before.last(), qf.first()))
                    || (fwd == 0 && inside(qf.last(), after.first()))
                {
                    continue;
                }
                let start = at[i];
                let end = at[i + qf.len() - 1] + 1;
                if best.is_none_or(|b| score > b.0) {
                    best = Some((score, pi, start, end));
                }
            }
        }
        if let Some((_, pi, s, e)) = best {
            return Some((pi, s, e));
        }
    }
    None
}

/// A character offset inside a piece's escaped content, as a byte offset into the XML.
fn byte_at(xml: &str, piece: &Piece, ch: usize) -> usize {
    let mut n = piece.from;
    let mut i = piece.content.0;
    let end = piece.content.1;
    let b = xml.as_bytes();
    while i < end && n < ch {
        if b[i] == b'&' {
            i = xml[i..end].find(';').map_or(end, |k| i + k + 1);
        } else {
            i += xml[i..].chars().next().map_or(1, |c| c.len_utf8());
        }
        n += 1;
    }
    i
}

/// The readers' notes, as Word comments in the writer's file.
pub fn annotate(docx: &[u8], comments: &[Comment]) -> Result<Annotated, Error> {
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(docx)).map_err(|_| Error::NotWord)?;
    let doc = read(&mut z, "word/document.xml").ok_or(Error::NotWord)?;
    let rels = read(&mut z, "word/_rels/document.xml.rels").ok_or(Error::Damaged("no relationships".into()))?;
    let types = read(&mut z, "[Content_Types].xml").ok_or(Error::Damaged("no content types".into()))?;
    let existing = read(&mut z, "word/comments.xml");
    let first_id = next_id(existing.as_deref());
    let paras = paragraphs(&doc);
    let m = marks(&doc, &paras, comments, first_id);
    let out = marked(&doc, m.edits, m.preserve);
    let comments_xml = comments_part(comments, &m.placed, first_id, existing.as_deref());
    let (rels, types) = linked(rels, types);
    let bytes = rezip(
        &mut z,
        &[
            ("word/document.xml", out.as_str()),
            ("word/_rels/document.xml.rels", rels.as_str()),
            ("[Content_Types].xml", types.as_str()),
            ("word/comments.xml", comments_xml.as_str()),
        ],
    )?;
    Ok(Annotated { bytes, placed: m.placed.len(), unplaced: m.unplaced })
}

/// The first comment id after any the file has already.
fn next_id(existing: Option<&str>) -> i64 {
    existing.map_or(0, |x| {
        x.match_indices("w:id=\"")
            .filter_map(|(i, m)| x[i + m.len()..].split('"').next()?.parse::<i64>().ok())
            .max()
            .map_or(0, |m| m + 1)
    })
}

/// Where the comments' marks go, and which comments were placed and which not.
struct Marks {
    /// every place a mark goes: (byte, order, text)
    edits: Vec<(usize, u8, String)>,
    /// the `<w:t>` tags that must keep their spaces, a run being split inside them
    preserve: Vec<(usize, usize)>,
    placed: Vec<usize>,
    unplaced: Vec<usize>,
}

/// Each comment found again and its range marked: its start and end at the edge of a run,
/// or inside a piece's text, which splits its run there (the same properties on both sides).
fn marks(doc: &str, paras: &[Para], comments: &[Comment], first_id: i64) -> Marks {
    let mut m = Marks { edits: Vec::new(), preserve: Vec::new(), placed: Vec::new(), unplaced: Vec::new() };
    for (i, c) in comments.iter().enumerate() {
        let Some((pi, s, e)) = locate(paras, c) else {
            m.unplaced.push(i);
            continue;
        };
        let id = first_id + m.placed.len() as i64;
        let p = &paras[pi];
        let start = format!("<w:commentRangeStart w:id=\"{id}\"/>");
        let end = format!("<w:commentRangeEnd w:id=\"{id}\"/><w:r><w:commentReference w:id=\"{id}\"/></w:r>");
        for (ch, mark, is_start) in [(s, start, true), (e, end, false)] {
            // the piece the mark falls in, or at the edge of
            let k = if is_start {
                p.pieces.iter().position(|x| x.to > ch)
            } else {
                p.pieces.iter().rposition(|x| x.from < ch)
            };
            let Some(k) = k else { continue };
            let x = &p.pieces[k];
            let order = if is_start { 1 } else { 0 };
            if (is_start && ch <= x.from) || (!is_start && ch >= x.to) {
                // at a run's edge: before its run, or after it
                m.edits.push((if is_start { x.run.0 } else { x.run.1 }, order, mark));
            } else {
                let at = byte_at(doc, x, ch);
                m.edits.push((at, order, format!("</w:t></w:r>{mark}<w:r>{}<w:t xml:space=\"preserve\">", x.rpr)));
                m.preserve.push(x.tag);
            }
        }
        m.placed.push(i);
    }
    m
}

/// The document with its marks, put in from the end so earlier offsets hold (at one place:
/// ends before starts, as written; a tag's rewrite is its own range).
fn marked(doc: &str, edits: Vec<(usize, u8, String)>, mut preserve: Vec<(usize, usize)>) -> String {
    let mut out = doc.to_string();
    preserve.sort();
    preserve.dedup();
    let mut all: Vec<(usize, usize, u8, String)> = edits.into_iter().map(|(at, o, s)| (at, at, o, s)).collect();
    for (a, b) in preserve {
        all.push((a, b, 2, "<w:t xml:space=\"preserve\">".into()));
    }
    all.sort_by(|x, y| y.0.cmp(&x.0).then(y.2.cmp(&x.2)));
    for (a, b, _, s) in all {
        out.replace_range(a..b, &s);
    }
    out
}

/// The comments part: the file's own comments, if it has any, and the placed ones after
/// them, each with its reader's name, initials and date, a paragraph a line.
fn comments_part(comments: &[Comment], placed: &[usize], first_id: i64, existing: Option<&str>) -> String {
    let mut body = String::new();
    for (n, &i) in placed.iter().enumerate() {
        let c = &comments[i];
        let initials: String = c.author.split_whitespace().filter_map(|w| w.chars().next()).take(3).collect();
        let date = if c.date.is_empty() { String::new() } else { format!(" w:date=\"{}\"", esc(&c.date)) };
        body.push_str(&format!(
            "<w:comment w:id=\"{}\" w:author=\"{}\" w:initials=\"{}\"{date}>",
            first_id + n as i64,
            esc(&c.author),
            esc(&initials)
        ));
        for line in c.text.split('\n') {
            body.push_str(&format!("<w:p><w:r><w:t xml:space=\"preserve\">{}</w:t></w:r></w:p>", esc(line)));
        }
        body.push_str("</w:comment>");
    }
    match existing {
        Some(x) if x.contains("</w:comments>") => x.replacen("</w:comments>", &format!("{body}</w:comments>"), 1),
        _ => format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<w:comments xmlns:w=\"{W}\">{body}</w:comments>"
        ),
    }
}

/// The document's relationships and the file's content types, each naming the comments
/// part unless it does already.
fn linked(rels: String, types: String) -> (String, String) {
    let rels = if rels.contains(REL_COMMENTS) {
        rels
    } else {
        rels.replacen("</Relationships>", &format!("<Relationship Id=\"rIdTypesetComments\" Type=\"{REL_COMMENTS}\" Target=\"comments.xml\"/></Relationships>"), 1)
    };
    let types = if types.contains("/word/comments.xml") {
        types
    } else {
        types.replacen(
            "</Types>",
            &format!("<Override PartName=\"/word/comments.xml\" ContentType=\"{CT_COMMENTS}\"/></Types>"),
            1,
        )
    };
    (rels, types)
}

/// The file again: every part as it was, those `now` names as they are now (one it did not
/// have, the comments, at the end).
fn rezip(z: &mut zip::ZipArchive<std::io::Cursor<&[u8]>>, now: &[(&str, &str)]) -> Result<Vec<u8>, Error> {
    let damaged = |e: &dyn std::fmt::Display| Error::Damaged(e.to_string());
    let mut w = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    let mut wrote = vec![false; now.len()];
    for i in 0..z.len() {
        let name = z.by_index(i).map_err(|e| damaged(&e))?.name().map_err(|e| damaged(&e))?.to_string();
        match now.iter().position(|(n, _)| *n == name) {
            Some(k) => {
                wrote[k] = true;
                w.start_file(name, opts).map_err(|e| damaged(&e))?;
                w.write_all(now[k].1.as_bytes()).map_err(|e| damaged(&e))?;
            }
            None => {
                let f = z.by_index_raw(i).map_err(|e| damaged(&e))?;
                w.raw_copy_file(f).map_err(|e| damaged(&e))?;
            }
        }
    }
    for (k, (name, s)) in now.iter().enumerate() {
        if !wrote[k] {
            w.start_file(*name, opts).map_err(|e| damaged(&e))?;
            w.write_all(s.as_bytes()).map_err(|e| damaged(&e))?;
        }
    }
    Ok(w.finish().map_err(|e| damaged(&e))?.into_inner())
}
