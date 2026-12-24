//! Markdown (CommonMark, with footnotes): headings make the chapters, `*` and `_` italics,
//! `**` bold, `>` quotations, `---` scene breaks, code blocks preformatted text, links to
//! the web and mail (others are left as their words). Straight quotes and dashes are made
//! typographic; tables are tables, and of HTML the text is kept. A front matter block (`---` …
//! `---`) may give `title`, `author` and `lang`.

use crate::Error;
use crate::builder::TextBuilder;
use crate::doc::{Doc, Para, assemble};
use crate::lists::{BULLET, DEEPEST};
use pulldown_cmark::{Event, HeadingLevel, Options, Parser, Tag, TagEnd};
use typeset_model::{Item, Meta, TableShape, Target, style};

pub fn parse(bytes: &[u8], name: &str) -> Result<crate::Book, Error> {
    let src = crate::text::decode(bytes).ok_or(Error::Unreadable("it is not text"))?.replace("\r\n", "\n");
    let mut meta = Meta::default();
    let body = front_matter(&src, &mut meta);
    let opts = Options::ENABLE_FOOTNOTES
        | Options::ENABLE_SMART_PUNCTUATION
        | Options::ENABLE_STRIKETHROUGH
        | Options::ENABLE_TABLES;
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
    assemble(bytes, name, Doc { meta, paras, notes, images: Vec::new() })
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
    /// The lists it is in: the number of each one's next item, if it counts.
    lists: Vec<Option<u64>>,
    /// How many list items are open, and the marker of the newest one until its first text uses it.
    item: usize,
    marker: Option<String>,
    in_note: Option<usize>,
    heading: Option<u8>,
    code: Option<String>,
    linked: bool,
    /// The table being read: its shape so far, and the cells its row has.
    table: Option<(TableShape, u32)>,
    /// The HTML being read.
    html: Option<String>,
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
            Event::Rule => {
                self.close();
                self.paras.push(Para::Break);
            }
            Event::Text(t) => {
                if let Some(c) = self.code.as_mut() {
                    c.push_str(&t);
                } else {
                    let st = self.st;
                    self.text().push(&t, st);
                }
            }
            Event::Html(t) => {
                if let Some(h) = self.html.as_mut() {
                    h.push_str(&t);
                }
            }
            Event::InlineHtml(t) => self.tagged(&t),
            Event::Code(t) => {
                let st = self.st | style::CODE;
                self.text().push(&t, st);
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
                let (i, st) = (self.note_of(&l), self.st | style::SUP);
                let b = self.text();
                b.begin_link(Target::Note(i as u32));
                b.push(&(i + 1).to_string(), st);
                b.end_link();
            }
            _ => {}
        }
    }

    /// The open text. One is begun where none is: a list item's text can continue after a block
    /// inside the item.
    fn text(&mut self) -> &mut TextBuilder {
        self.cur.get_or_insert_default()
    }

    /// The text begun and not ended, as a paragraph: what comes now is a block of its own.
    fn close(&mut self) {
        if let Some(b) = self.cur.take()
            && !b.is_empty()
        {
            self.paragraph(b);
        }
    }

    /// An HTML tag in a line of text: a break, or a style.
    fn tagged(&mut self, tag: &str) {
        let name = tag.trim_start_matches(['<', '/']).trim_end_matches(['>', '/', ' ']).to_ascii_lowercase();
        let bit = match name.as_str() {
            "br" => {
                if let Some(b) = self.cur.as_mut() {
                    b.newline();
                }
                return;
            }
            "i" | "em" => style::ITALIC,
            "b" | "strong" => style::BOLD,
            "sup" => style::SUP,
            "sub" => style::SUB,
            "s" | "del" | "strike" => style::STRUCK,
            "code" | "kbd" | "samp" | "tt" => style::CODE,
            _ => return,
        };
        self.st = if tag.starts_with("</") { self.st & !bit } else { self.st | bit };
    }

    /// The text of a block of HTML: a paragraph for each block element in it.
    fn block_html(&mut self, html: &str) {
        const BLOCKS: &[&str] = &["p", "div", "br", "li", "tr", "td", "h1", "h2", "h3", "h4", "h5", "h6", "section"];
        let doc = scraper::Html::parse_fragment(html);
        for edge in doc.root_element().traverse() {
            let (node, open) = match edge {
                ego_tree::iter::Edge::Open(n) => (n, true),
                ego_tree::iter::Edge::Close(n) => (n, false),
            };
            match node.value() {
                scraper::Node::Element(e) if BLOCKS.contains(&e.name()) => self.close(),
                scraper::Node::Text(t) if open => {
                    let inside = node.parent().and_then(|p| p.value().as_element().map(|e| e.name()));
                    if !matches!(inside, Some("script" | "style")) {
                        self.cur.get_or_insert_default().push(&crate::text::smart_quotes(t), self.st);
                    }
                }
                _ => {}
            }
        }
        self.close();
    }

    fn start(&mut self, tag: Tag) {
        if matches!(
            tag,
            Tag::BlockQuote(_)
                | Tag::Item
                | Tag::CodeBlock(_)
                | Tag::Table(_)
                | Tag::HtmlBlock
                | Tag::Heading { .. }
                | Tag::Paragraph
        ) {
            self.close();
        }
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
            Tag::List(from) => self.lists.push(from),
            Tag::Item => {
                self.item += 1;
                self.marker = Some(match self.lists.last_mut() {
                    Some(Some(n)) => {
                        *n += 1;
                        format!("{}.", *n - 1)
                    }
                    _ => BULLET.into(),
                });
                self.cur = Some(TextBuilder::new());
            }
            Tag::HtmlBlock => self.html = Some(String::new()),
            Tag::Table(_) => {
                self.table = Some((TableShape { header_rows: 1, ..TableShape::default() }, 0));
                self.cur = Some(TextBuilder::new());
            }
            Tag::TableHead | Tag::TableRow => {
                if let (Some((_, cells)), Some(b)) = (self.table.as_mut(), self.cur.as_mut()) {
                    *cells = 0;
                    b.newline();
                }
            }
            Tag::TableCell => {
                if let (Some((shape, cells)), Some(b)) = (self.table.as_mut(), self.cur.as_mut()) {
                    if *cells > 0 {
                        b.cell();
                    }
                    *cells += 1;
                    shape.cols = shape.cols.max(*cells);
                    shape.spans.push(1);
                    if shape.spans.len() == *cells as usize {
                        self.st |= style::BOLD;
                    }
                }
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
            Tag::Strikethrough => self.st |= style::STRUCK,
            Tag::Link { dest_url, .. } if typeset_model::outward(&dest_url) => {
                self.text().begin_link(Target::Url(dest_url.into_string()));
                self.linked = true;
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
            TagEnd::List(_) => _ = self.lists.pop(),
            TagEnd::Item => {
                self.close();
                self.item = self.item.saturating_sub(1);
            }
            TagEnd::HtmlBlock => {
                if let Some(h) = self.html.take() {
                    self.block_html(&h);
                }
            }
            TagEnd::TableHead => self.st &= !style::BOLD,
            TagEnd::Table => {
                if let (Some((shape, _)), Some(b)) = (self.table.take(), self.cur.take()) {
                    if self.in_note.is_some() {
                        self.paragraph(b);
                    } else {
                        self.paras.push(Para::Table(b, shape));
                    }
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
            TagEnd::Strikethrough => self.st &= !style::STRUCK,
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
            nb.append(&t, &r, l);
        } else if self.quote > 0 {
            self.paras.push(Para::Quote(b));
        } else if self.item > 0 {
            let depth = self.lists.len().saturating_sub(1).min(DEEPEST as usize) as u8;
            self.paras.push(Para::Item(b, Item { depth, marker: self.marker.take().unwrap_or_default() }));
        } else {
            self.paras.push(Para::P(b));
        }
    }
}

/// A YAML-like front matter block: `title:`, `author:`, `lang:`; the rest of the text. Only
/// a block of fields is one (what is under a field, its list or its lines set in, with it):
/// a manuscript may open with a rule, and have another further on.
fn front_matter<'a>(src: &'a str, meta: &mut Meta) -> &'a str {
    let Some(rest) = src.strip_prefix("---\n") else { return src };
    let mut at = 0;
    let mut fields: Vec<(&str, &str)> = Vec::new();
    for line in rest.split_inclusive('\n') {
        at += line.len();
        let l = line.trim_end();
        if l == "---" {
            for (k, v) in fields {
                let v = v.trim().trim_matches(['"', '\'']).to_string();
                match k.to_ascii_lowercase().as_str() {
                    "title" => meta.title = v,
                    "author" => meta.author = v,
                    "lang" | "language" => meta.lang = v,
                    _ => {}
                }
            }
            return &rest[at..];
        }
        let field = l
            .split_once(':')
            .filter(|(k, _)| !k.is_empty() && k.chars().all(|c| c.is_alphanumeric() || c == '_' || c == '-'));
        match field {
            Some(f) => fields.push(f),
            None if l.is_empty() || (!fields.is_empty() && l.starts_with([' ', '\t', '#'])) => {}
            None if !fields.is_empty() && l.starts_with("- ") => {}
            None => return src,
        }
    }
    src
}
