//! Markdown (CommonMark, with footnotes): headings make the chapters, `*` and `_` italics,
//! `**` bold, `>` quotations, `---` scene breaks, code blocks preformatted text, links to
//! the web and mail (others are left as their words). Straight quotes and dashes are made
//! typographic. A front matter block (`---` … `---`) may give `title`, `author` and `lang`.

use crate::Error;
use crate::builder::TextBuilder;
use crate::doc::{Doc, Para, assemble};
use pulldown_cmark::{Event, HeadingLevel, Options, Parser, Tag, TagEnd};
use typeset_model::{Meta, style};

pub fn parse(bytes: &[u8], name: &str) -> Result<crate::Book, Error> {
    let src = crate::text::decode(bytes).ok_or(Error::Unreadable("it is not text"))?.replace("\r\n", "\n");
    let mut meta = Meta::default();
    let body = front_matter(&src, &mut meta);
    let opts = Options::ENABLE_FOOTNOTES | Options::ENABLE_SMART_PUNCTUATION | Options::ENABLE_STRIKETHROUGH;
    let mut r = Reader::default();
    for ev in Parser::new_ext(body, opts) {
        r.event(ev);
    }
    let Reader { paras, mut notes, labels, .. } = r;
    // labels in the order the notes are first referred to; definitions never referred to
    // are kept, numbered after
    while notes.len() < labels.len() {
        let n = notes.len() + 1;
        notes.push((n.to_string(), TextBuilder::new()));
    }
    assemble(bytes, name, Doc { meta, paras, notes })
}

/// The document as its events come: the blocks so far, the notes by number, and what is
/// being built (a paragraph-like block, and where it goes).
#[derive(Default)]
struct Reader {
    paras: Vec<Para>,
    notes: Vec<(String, TextBuilder)>,
    /// The notes' labels, by number: in the order they are first referred to or defined.
    labels: Vec<String>,
    cur: Option<TextBuilder>,
    /// The style of the text now: italic, bold, as the emphasis around it says.
    st: u8,
    quote: usize,
    item: usize,
    in_note: Option<usize>,
    heading: Option<u8>,
    code: Option<String>,
    linked: bool,
}

impl Reader {
    /// A note's number, from its label (a new label, the next number).
    fn note_of(&mut self, l: &str) -> usize {
        match self.labels.iter().position(|x| x == l) {
            Some(i) => i,
            None => {
                self.labels.push(l.to_string());
                self.labels.len() - 1
            }
        }
    }

    fn event(&mut self, ev: Event) {
        match ev {
            Event::Start(tag) => self.start(tag),
            Event::End(tag) => self.end(tag),
            Event::Rule => self.paras.push(Para::Break),
            Event::Text(t) => {
                if let Some(c) = self.code.as_mut() {
                    c.push_str(&t);
                } else if let Some(b) = self.cur.as_mut() {
                    b.push(&t, self.st);
                }
            }
            Event::Code(t) => {
                if let Some(b) = self.cur.as_mut() {
                    b.push(&t, self.st);
                }
            }
            Event::SoftBreak => {
                if let Some(b) = self.cur.as_mut() {
                    b.push(" ", self.st);
                }
            }
            Event::HardBreak => {
                if let Some(b) = self.cur.as_mut() {
                    b.newline();
                }
            }
            Event::FootnoteReference(l) => {
                let i = self.note_of(&l);
                if let Some(b) = self.cur.as_mut() {
                    b.begin_link(format!("n:{i}"));
                    b.push(&(i + 1).to_string(), self.st | style::SUP);
                    b.end_link();
                }
            }
            _ => {}
        }
    }

    fn start(&mut self, tag: Tag) {
        match tag {
            Tag::Heading { level, .. } => {
                self.heading = Some(match level {
                    HeadingLevel::H1 => 1,
                    HeadingLevel::H2 => 2,
                    HeadingLevel::H3 => 3,
                    HeadingLevel::H4 => 4,
                    HeadingLevel::H5 => 5,
                    HeadingLevel::H6 => 6,
                });
                self.cur = Some(TextBuilder::new());
            }
            Tag::Paragraph => self.cur = Some(TextBuilder::new()),
            Tag::BlockQuote(_) => self.quote += 1,
            Tag::Item => {
                self.item += 1;
                self.cur = Some(TextBuilder::new());
            }
            Tag::CodeBlock(_) => self.code = Some(String::new()),
            Tag::FootnoteDefinition(l) => {
                let i = self.note_of(&l);
                while self.notes.len() <= i {
                    self.notes.push((String::new(), TextBuilder::new()));
                }
                self.notes[i].0 = (i + 1).to_string();
                self.in_note = Some(i);
            }
            Tag::Emphasis => self.st |= style::ITALIC,
            Tag::Strong => self.st |= style::BOLD,
            Tag::Link { dest_url, .. } => {
                if let Some(b) = self.cur.as_mut().filter(|_| typeset_model::outward(&dest_url)) {
                    b.begin_link(format!("u:{dest_url}"));
                    self.linked = true;
                }
            }
            _ => {}
        }
    }

    fn end(&mut self, tag: TagEnd) {
        match tag {
            TagEnd::Heading(_) => {
                if let (Some(l), Some(b)) = (self.heading.take(), self.cur.take()) {
                    self.paras.push(Para::Heading(l, b));
                }
            }
            TagEnd::Paragraph => {
                if let Some(b) = self.cur.take() {
                    self.paragraph(b);
                }
            }
            TagEnd::BlockQuote(_) => self.quote = self.quote.saturating_sub(1),
            TagEnd::Item => {
                self.item = self.item.saturating_sub(1);
                if let Some(b) = self.cur.take()
                    && !b.is_empty()
                {
                    self.paras.push(Para::Item(b));
                }
            }
            TagEnd::CodeBlock => {
                if let Some(c) = self.code.take() {
                    self.paras.push(Para::Pre(c.trim_end().to_string()));
                }
            }
            TagEnd::FootnoteDefinition => self.in_note = None,
            TagEnd::Emphasis => self.st &= !style::ITALIC,
            TagEnd::Strong => self.st &= !style::BOLD,
            TagEnd::Link => {
                if let Some(b) = self.cur.as_mut().filter(|_| self.linked) {
                    b.end_link();
                }
                self.linked = false;
            }
            _ => {}
        }
    }

    /// A paragraph ended: into the note it is in (a footnote of several paragraphs runs
    /// on, a line apart), else a quotation's, a list item's, or a paragraph of its own.
    fn paragraph(&mut self, b: TextBuilder) {
        if let Some(n) = self.in_note {
            let nb = &mut self.notes[n].1;
            if !nb.is_empty() {
                nb.newline();
            }
            let (t, r, l) = b.finish_with_links();
            nb.append(&t, &r, &l);
        } else if self.quote > 0 {
            self.paras.push(Para::Quote(b));
        } else if self.item > 0 {
            self.paras.push(Para::Item(b));
        } else {
            self.paras.push(Para::P(b));
        }
    }
}

/// A YAML-like front matter block: `title:`, `author:`, `lang:`; the rest of the text. Only
/// a block of fields is one: a manuscript may open with a rule, and have another further on.
fn front_matter<'a>(src: &'a str, meta: &mut Meta) -> &'a str {
    let Some(rest) = src.strip_prefix("---\n") else { return src };
    let Some(end) = rest.find("\n---") else { return src };
    let field = |l: &str| {
        l.split_once(':')
            .is_some_and(|(k, _)| !k.is_empty() && k.chars().all(|c| c.is_alphanumeric() || c == '_' || c == '-'))
    };
    if !rest[..end].lines().all(|l| l.trim().is_empty() || field(l)) {
        return src;
    }
    for line in rest[..end].lines() {
        if let Some((k, v)) = line.split_once(':') {
            let v = v.trim().trim_matches(['"', '\'']).to_string();
            match k.trim().to_ascii_lowercase().as_str() {
                "title" => meta.title = v,
                "author" => meta.author = v,
                "lang" | "language" => meta.lang = v,
                _ => {}
            }
        }
    }
    rest[end + 4..].trim_start_matches(['-', '\n'])
}
