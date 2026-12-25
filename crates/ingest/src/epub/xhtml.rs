//! Reads each XHTML document into blocks with their styled text, notes and pictures.
use super::*;

/// A section as found, before headings are interpreted.
pub(super) struct RawSection {
    pub(super) toc_label: Option<String>,
    pub(super) blocks: Vec<RawBlock>,
    /// Whether the book marks it as apparatus (`matter_of`), such as a copyright page or endnotes,
    /// which is not numbered and has no chapter head.
    pub(super) matter: bool,
}

/// Whether an element's semantics (EPUB 3 `epub:type`, DPUB-ARIA `role`) make it
/// apparatus rather than something to read as a chapter. Prefaces, introductions,
/// appendices and the like stay chapters: they are read.
pub(super) fn matter_of(e: &ElementRef) -> bool {
    const APPARATUS: &[&str] = &[
        "imprint",
        "colophon",
        "copyright-page",
        "titlepage",
        "halftitlepage",
        "seriespage",
        "dedication",
        "epigraph",
        "endnotes",
        "footnotes",
        "rearnotes",
        "loi",
        "lot",
        "index",
        "credits",
        "contributors",
        "other-credits",
        "errata",
        "acknowledgments",
        "toc",
    ];
    let t = e.attr("epub:type").unwrap_or("");
    let r = e.attr("role").unwrap_or("");
    t.split_whitespace().any(|w| APPARATUS.contains(&w))
        || r.split_whitespace().any(|w| w.strip_prefix("doc-").is_some_and(|w| APPARATUS.contains(&w)))
}

pub(super) struct RawBlock {
    pub(super) block: Block,
    /// A heading as the book sets it (`head_metrics`).
    pub(super) head: Option<HeadMetrics>,
}

/// A heading's size and the space above and below it, in the text's em, and where it is
/// set across the measure (`HeadLine::align`).
#[derive(Clone, Copy)]
pub(super) struct HeadMetrics {
    pub(super) size: f32,
    pub(super) above: f32,
    pub(super) below: f32,
    pub(super) align: u8,
}

#[derive(Clone, Copy, Default)]
pub(super) struct Ctx {
    pub(super) quote: bool,
    /// In a list's item, and how deep the list is.
    pub(super) item: Option<u8>,
    /// Inside an `hgroup`: its paragraphs are lines of the heading (a subtitle).
    pub(super) hgroup: bool,
}

/// Reads the documents in order: the sections so far, the paragraph being read, and the rest of the
/// state (state.rs).
#[derive(Default)]
pub(super) struct Extractor {
    pub(super) sections: Vec<RawSection>,
    pub(super) para: Option<Text>,
    pub(super) doc: Doc,
    pub(super) refs: Refs,
    pub(super) lists: Lists,
    pub(super) pictures: Pictures,
    pub(super) spacing: Spacing,
    pub(super) sources: Vec<typeset_model::Source>,
}

/// What the functions that collect inline text find besides the text, and the document it is in.
pub(super) struct Inl<'a, 'e> {
    pub(super) doc: &'a Doc,
    pub(super) ids: Vec<(String, bool)>,
    pub(super) met: Vec<Met<'e>>,
}

/// Inline content that is not text: a picture, or a drawing or formula to be kept as a rich block
/// (rich.rs). Each is set after the paragraph it is in.
pub(super) enum Met<'e> {
    Picture(Picture, NodeId),
    Drawn(ElementRef<'e>),
}

/// The picture that an element of the document at `path` shows: of the files that a `srcset`
/// offers, the one for the highest pixel density.
pub(super) fn picture_of(e: &ElementRef, path: &str) -> Option<Picture> {
    // an `object` is described by its content
    let alt = if e.value().name() == "object" { text_of(*e) } else { e.attr("alt").unwrap_or("").trim().to_string() };
    // an SVG `image` has its file in `href`, in XLink's namespace in most books
    let src = match e.value().name() {
        "image" => e.value().attrs().find(|(k, _)| k.ends_with("href")).map(|(_, v)| v),
        "object" => e.attr("data"),
        _ => e.attr("src"),
    };
    let mut best: Option<(&str, f32)> = src.map(|s| (s, 1.0));
    if let Some(set) = e.attr("srcset") {
        for c in set.split(',') {
            let mut it = c.split_whitespace();
            if let (Some(u), d) = (it.next(), it.next()) {
                let d = d.and_then(|d| d.strip_suffix('x')).and_then(|d| d.parse::<f32>().ok()).unwrap_or(1.0);
                if best.is_none_or(|b| d > b.1) {
                    best = Some((u, d));
                }
            }
        }
    }
    let (src, density) = best?;
    if src.starts_with("data:") || src.contains("://") {
        return None;
    }
    Some(Picture::File { path: resolve(path, src), alt, density })
}

pub(super) const SKIP: &[&str] = &["script", "style", "head", "title", "video", "audio", "iframe", "canvas", "nav"];
pub(super) const BLOCK: &[&str] = &[
    "p",
    "div",
    "section",
    "article",
    "blockquote",
    "ul",
    "ol",
    "li",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "pre",
    "figure",
    "figcaption",
    "header",
    "footer",
    "main",
    "dl",
    "dt",
    "dd",
    "hr",
    "center",
    "address",
    "aside",
    "body",
    "hgroup",
    "table",
];
pub(super) const SKIP_CLASSES: &[&str] = &["pg-boilerplate", "pagenum", "pageno", "page-number", "x-ebookmaker-cover"];

pub(super) fn has_class(e: &ElementRef, list: &[&str]) -> bool {
    e.value().classes().any(|c| list.iter().any(|l| c.eq_ignore_ascii_case(l)))
}

pub(super) fn is_verse(e: &ElementRef) -> bool {
    let word = |c: &str| c.split(|c: char| !c.is_alphabetic()).any(|w| matches!(w, "verse" | "verses" | "lg"));
    // (a word in a line of text is none: a Bible's numbers)
    !matches!(e.value().name(), "span" | "sup" | "a" | "b" | "i" | "em" | "strong" | "small")
        && e.value().classes().any(|c| {
            let c = c.to_ascii_lowercase();
            c.contains("poem") || c.contains("stanza") || c.contains("poetry") || word(&c)
        })
}

/// A heading's level, h1 to h6.
fn heading_level(name: &str) -> Option<usize> {
    name.strip_prefix('h').and_then(|d| d.parse().ok()).filter(|d| (1..=6).contains(d))
}

impl Extractor {
    pub(super) fn start_section(&mut self, label: Option<String>, matter: bool) {
        self.flush_para(Ctx::default());
        self.sections.push(RawSection { toc_label: label, blocks: Vec::new(), matter });
    }

    pub(super) fn push(&mut self, kind: Kind, b: Text) -> Option<u64> {
        if b.is_empty() && kind != Kind::Break && kind != Kind::Image {
            return None;
        }
        if self.sections.is_empty() {
            self.sections.push(RawSection { toc_label: None, blocks: Vec::new(), matter: self.doc.matter });
        }
        let origins = b.origins();
        let (text, runs, links) = b.finish_with_links();
        let key = self.doc.next_key();
        self.doc.origins.push((key, origins));
        self.refs.block(key, &self.doc.path, links);
        self.sections
            .last_mut()
            .unwrap()
            .blocks
            .push(RawBlock { block: Block::new(key, kind, text, runs), head: None });
        Some(key)
    }

    /// The block just pushed.
    pub(super) fn last(&mut self) -> &mut Block {
        &mut self.last_raw().block
    }

    fn last_raw(&mut self) -> &mut RawBlock {
        self.sections.last_mut().and_then(|s| s.blocks.last_mut()).expect("a block was just pushed")
    }

    /// Adds an element as a rich block (rich.rs): an image whose bytes are its XHTML. The block's
    /// text is the element's, for search and for screen readers.
    pub(super) fn rich(&mut self, e: ElementRef) {
        self.see_id(&e, false);
        let picture = self.drawn(e);
        self.push_image(picture, e.id());
    }

    fn drawn(&self, e: ElementRef) -> Picture {
        let text: String = e.text().collect::<Vec<_>>().join(" ").split_whitespace().collect::<Vec<_>>().join(" ");
        let alt = e.attr("alttext").or(e.attr("aria-label")).map(str::to_string).unwrap_or(text);
        Picture::Rich { xhtml: self.doc.fragment(&e), alt }
    }

    pub(super) fn push_image(&mut self, img: Picture, node: NodeId) {
        let mut b = Text::new();
        b.from(node);
        b.push(img.alt(), 0);
        let idx = self.pictures.add(img);
        if self.push(Kind::Image, b).is_some() {
            self.last().image = Some(idx);
        }
    }

    /// Records what was found with inline text: ids for the next block, and pictures for after it.
    pub(super) fn absorb(&mut self, ids: Vec<(String, bool)>, met: Vec<Met>) {
        for (place, notelike) in ids {
            self.refs.see(place, notelike);
        }
        for m in met {
            let (picture, node) = match m {
                Met::Picture(p, node) => (p, node),
                Met::Drawn(e) => (self.drawn(e), e.id()),
            };
            self.pictures.wait(picture, node);
        }
    }

    /// Records an element's id, if it has one, for the next block.
    pub(super) fn see_id(&mut self, e: &ElementRef, notelike: bool) {
        if let Some(id) = e.value().id() {
            self.refs.see(self.doc.place(id), notelike);
        }
    }

    pub(super) fn flush_para(&mut self, ctx: Ctx) {
        if let Some(b) = self.para.take() {
            let kind = match ctx {
                Ctx { item: Some(_), .. } => Kind::Li,
                Ctx { quote: true, .. } => Kind::Q,
                _ => Kind::P,
            };
            if self.push(kind, b).is_some() {
                self.listed(ctx, 0.0);
                if kind == Kind::Q {
                    let above = self.spacing.above(0.0);
                    self.last().set = Some(typeset_model::Setting { indent: 0.0, above, ragged: false });
                }
                self.spacing.leave(0.0);
            }
        }
        for (img, node) in self.pictures.waited() {
            self.push_image(img, node);
        }
    }

    pub(super) fn check_target(&mut self, e: &ElementRef) {
        if let Some(id) = e.value().id()
            && let Some(label) = self.doc.targets.remove(id)
        {
            self.start_section(Some(label), matter_of(e));
        }
    }

    /// Starts a section before `e` if an entry of the table of contents points at something inside
    /// it, such as an anchor in a heading or a table's row, as `e` is set as one block.
    fn check_within(&mut self, e: &ElementRef) {
        let ids = e.descendent_elements().filter_map(|d| d.value().id());
        let found: Vec<String> = ids.filter_map(|id| self.doc.targets.remove(id)).collect();
        if let Some(label) = found.into_iter().next() {
            self.start_section(Some(label), matter_of(e));
        }
    }

    pub(super) fn walk(&mut self, el: ElementRef, ctx: Ctx) {
        for child in el.children() {
            match child.value() {
                Node::Text(t) => {
                    if !t.trim().is_empty() {
                        let p = self.para.get_or_insert_with(Text::new);
                        p.from(child.id());
                        p.push(t, 0);
                    } else if let Some(p) = self.para.as_mut() {
                        p.push(" ", 0);
                    }
                }
                Node::Element(_) => {
                    let e = ElementRef::wrap(child).unwrap();
                    let name = e.value().name().to_ascii_lowercase();
                    if e.attr("id") == Some("pg-header")
                        || e.attr("id") == Some("pg-footer")
                        || has_class(&e, SKIP_CLASSES)
                        || self.doc.styles.hidden(&e)
                    {
                        continue;
                    }
                    // footnotes kept out of the flow (EPUB 3's; a chapter's, together at
                    // its end): kept as notes
                    if (name == "aside" || has_class(&e, &["footnotes"])) && self.notes_apart(e) {
                        continue;
                    }
                    if name == "figcaption" {
                        self.flush_para(ctx);
                        self.caption(e);
                        continue;
                    }
                    // what the press cannot set from text: drawn as the publisher made it
                    // (a formula in a line of text is set in it: `inline`)
                    if (name == "table" && rich::is_diagram_table(&e))
                        || (name == "math" && self.para.as_ref().is_none_or(Text::is_empty))
                    {
                        self.flush_para(ctx);
                        self.check_within(&e);
                        self.rich(e);
                        continue;
                    }
                    if name == "table" {
                        self.flush_para(ctx);
                        self.check_within(&e);
                        self.table(e);
                        continue;
                    }
                    if name == "pre" {
                        self.flush_para(ctx);
                        self.check_within(&e);
                        self.pre(e);
                        continue;
                    }
                    if SKIP.contains(&name.as_str()) {
                        continue;
                    }
                    if !BLOCK.contains(&name.as_str()) && !is_verse(&e) {
                        // a picture in block position stands where it is
                        if matches!(name.as_str(), "img" | "picture" | "svg" | "object") {
                            self.flush_para(ctx);
                        }
                        // inline content in block position joins the open paragraph
                        if contains_target(&e, &self.doc.targets) {
                            self.flush_para(ctx);
                            self.check_target(&e);
                        }
                        let mut cx = Inl { doc: &self.doc, ids: vec![], met: vec![] };
                        let p = self.para.get_or_insert_with(Text::new);
                        inline_element(e, p, 0, &mut cx);
                        let Inl { ids, met, .. } = cx;
                        self.absorb(ids, met);
                        continue;
                    }
                    self.flush_para(ctx);
                    self.check_target(&e);
                    if heading_level(&name).is_some() {
                        self.check_within(&e);
                    }
                    if e.value().id().is_some() {
                        self.see_id(&e, notelike(&e));
                    }
                    self.block(e, &name, ctx);
                }
                _ => {}
            }
        }
    }

    /// Keeps `e` as notes to be opened from their references: `e` itself, or the notes in it if it
    /// has no text outside them. Returns false for anything else, which is text like any other.
    fn notes_apart(&mut self, e: ElementRef) -> bool {
        let own = |e: &ElementRef| matches!(e.value().name(), "aside" | "li") && e.value().id().is_some();
        let notes: Vec<ElementRef> =
            if own(&e) && notelike(&e) { vec![e] } else { e.descendent_elements().filter(own).collect() };
        let ids: HashSet<NodeId> = notes.iter().map(|n| n.id()).collect();
        let within = |t: &NodeRef<Node>| t.ancestors().any(|a| ids.contains(&a.id()));
        let said = |t: &NodeRef<Node>| t.value().as_text().is_some_and(|s| !s.trim().is_empty());
        if notes.is_empty() || e.descendants().filter(said).any(|t| !within(&t)) {
            return false;
        }
        for n in notes {
            let mut b = Text::new();
            let mut cx = Inl { doc: &self.doc, ids: vec![], met: vec![] };
            inline(n, &mut b, 0, &mut cx);
            self.refs.asides.insert(self.doc.place(n.value().id().unwrap_or_default()), b.finish_with_links());
        }
        true
    }

    /// Appends the text inside `e`, and records what else is found there.
    pub(super) fn collect(&mut self, e: ElementRef, b: &mut Text, st: u8) {
        let st = css::apply(st, self.doc.styles.of(&e));
        let mut cx = Inl { doc: &self.doc, ids: vec![], met: vec![] };
        inline(e, b, st, &mut cx);
        let Inl { ids, met, .. } = cx;
        self.absorb(ids, met);
    }

    /// Reads a block element: a rule, a heading, verse, a block of text, or a container of blocks.
    pub(super) fn block(&mut self, e: ElementRef, name: &str, ctx: Ctx) {
        if name == "hr" {
            return self.rule(e);
        }
        if heading_level(name).is_some() || (ctx.hgroup && name == "p") {
            return self.heading(e, ctx);
        }
        if is_verse(&e) {
            return self.verse(e, ctx);
        }
        let has_block_child = e.child_elements().any(|c| {
            let n = c.value().name().to_ascii_lowercase();
            BLOCK.contains(&n.as_str()) || is_verse(&c) || contains_target(&c, &self.doc.targets)
        });
        // of a quotation and a list inside each other, the inner one counts
        let ctx = match name {
            "li" => Ctx { quote: false, item: Some(self.lists.item(&e, self.doc.styles.of(&e).marks)), ..ctx },
            "blockquote" => Ctx { quote: true, item: None, ..ctx },
            "hgroup" => Ctx { hgroup: true, ..ctx },
            _ => ctx,
        };
        if !has_block_child {
            return self.text(e, name, ctx);
        }
        let list = matches!(name, "ol" | "ul");
        if !list && name != "blockquote" {
            self.walk(e, ctx);
            return self.flush_para(ctx);
        }
        // a browser's own margins are 1 em around a quotation or a list, and none around a list
        // inside another
        let (p, own) = (self.doc.styles.of(&e), if ctx.item.is_some() { 0.0 } else { 1.0 });
        if list {
            self.lists.begin(&e, p.marks);
        }
        self.spacing.begin(p.margin_top.unwrap_or(own));
        self.walk(e, ctx);
        self.flush_para(ctx);
        if list {
            self.lists.end();
        }
        self.spacing.end(p.margin_bottom.unwrap_or(own));
    }

    /// Gives the block just added its place in a list, if it is in one, and the space above it.
    /// `top` is its own margin.
    fn listed(&mut self, ctx: Ctx, top: f32) {
        if let Some(depth) = ctx.item {
            let (item, above) = (self.lists.place(depth), self.spacing.above(top));
            let block = self.last();
            block.item = Some(item);
            block.set = Some(typeset_model::Setting { indent: 0.0, above, ragged: false });
        }
    }

    /// An `hr`: a line of the width and alignment that the book gives, by default centred and as
    /// wide as the text, as in a browser. If its border is hidden, it is the reader's own break.
    fn rule(&mut self, e: ElementRef) {
        let p = self.doc.styles.of(&e);
        if self.push(Kind::Break, Text::new()).is_some() && p.border.unwrap_or(true) {
            let rule = typeset_model::Rule {
                width: p.width.unwrap_or(1.0).clamp(0.05, 1.0),
                align: u8::from(p.centred.unwrap_or(true)),
            };
            self.last().rule = Some(rule);
        }
    }

    /// A heading, with its size and the space around it as the book sets them. It inherits the
    /// styles of the elements around it, such as the small capitals of an `hgroup`.
    fn heading(&mut self, e: ElementRef, ctx: Ctx) {
        let inherited = e
            .ancestors()
            .filter_map(ElementRef::wrap)
            .take_while(|a| a.value().name() != "body")
            .collect::<Vec<_>>()
            .iter()
            .rev()
            .fold(0, |st, a| css::apply(st, self.doc.styles.of(a)));
        let mut b = Text::new();
        self.collect(e, &mut b, inherited);
        if self.push(Kind::H, b).is_some() {
            let m = head_metrics(&e, &self.doc.styles);
            self.spacing.leave(m.below);
            self.last_raw().head = Some(m);
        }
        self.flush_para(ctx);
    }

    /// Verse: a stanza container walked into, so each stanza is its own block; a stanza's
    /// last line that starts with a dash is its attribution.
    fn verse(&mut self, e: ElementRef, ctx: Ctx) {
        if e.child_elements().any(|c| is_verse(&c) && BLOCK.contains(&c.value().name())) {
            self.walk(e, ctx);
            return;
        }
        let mut b = Text::new();
        self.collect(e, &mut b, 0);
        let text = b.text().trim_end_matches([' ', '\n']);
        let (lines, attrib) = match text.rfind('\n') {
            Some(i) if text[i + 1..].trim_start().starts_with(['—', '-']) => (i, Some(i + 1)),
            _ => (text.len(), None),
        };
        self.push(Kind::Verse, b.part(0, lines));
        if let Some(a) = attrib {
            self.push(Kind::Attrib, b.part(a, text.len()));
        }
    }

    /// A block of text: a list item, a quotation, centred or right-aligned text, a signature, or a
    /// paragraph.
    fn text(&mut self, e: ElementRef, name: &str, ctx: Ctx) {
        let mut b = Text::new();
        self.collect(e, &mut b, 0);
        let p = self.doc.styles.of(&e);
        let kind = kind_of(e, ctx, p.align);
        let pushed = self.push(kind, b).is_some();
        if pushed && matches!(kind, Kind::P | Kind::Q) {
            self.setting(e, &p);
        }
        if pushed {
            let own = if matches!(name, "p" | "blockquote") { 1.0 } else { 0.0 };
            self.listed(ctx, p.margin_top.unwrap_or(own));
            self.spacing.leave(p.margin_bottom.unwrap_or(own));
        }
        self.flush_para(ctx);
    }

    /// Records how the book sets the paragraph just added: the inherited indent, the space above
    /// after margins collapse, and whether it is ragged in a justified text. Also counts its line
    /// height towards the book's.
    fn setting(&mut self, e: ElementRef, p: &css::Props) {
        let styles = &self.doc.styles;
        let indent = styles.inherited(&e, |p| p.indent).unwrap_or(0.0);
        let leading = styles.inherited(&e, |p| p.leading).unwrap_or(0.0);
        let above = self.spacing.above(p.margin_top.unwrap_or(1.0));
        let aligned = |e: ElementRef| styles.inherited(&e, |p| p.align);
        let body = e.ancestors().filter_map(ElementRef::wrap).find(|a| a.value().name() == "body");
        let ragged = aligned(e) == Some(3) && body.is_some_and(|b| aligned(b) == Some(0));
        let block = self.last();
        block.set = Some(typeset_model::Setting { indent, above, ragged });
        let bytes = block.text.len();
        self.spacing.count(leading, bytes);
    }
}

/// A heading's size and the space above and below it, in the text's em, as a browser sets them at
/// the top of a page. Sizes multiply from the body down, and h1 to h6 have the browser's own where
/// the book gives none. Above are the top paddings of the heading and of each element that it is
/// the first in; a margin is dropped at the top of a page. Below are the bottom paddings of the
/// heading and of each element that it is the last in, and the largest of their bottom margins, as
/// margins collapse.
fn head_metrics(e: &ElementRef, styles: &css::Styles) -> HeadMetrics {
    // the browser's own size and margins of h1 to h6
    const UA: [(f32, f32); 6] = [(2.0, 0.67), (1.5, 0.83), (1.17, 1.0), (1.0, 1.33), (0.83, 1.67), (0.67, 2.33)];
    let ua = |el: &ElementRef| heading_level(el.value().name()).map(|d| UA[d - 1]);
    let mut chain = vec![*e];
    while let Some(p) = chain.last().unwrap().parent().and_then(ElementRef::wrap).filter(|p| p.value().name() != "body")
    {
        chain.push(p);
    }
    // each one's size in the text's em, from the body down
    let mut sizes = vec![1.0f32; chain.len()];
    let mut acc = 1.0;
    for i in (0..chain.len()).rev() {
        acc *= styles.of(&chain[i]).size.or(ua(&chain[i]).map(|u| u.0)).unwrap_or(1.0);
        sizes[i] = acc;
    }
    // whether the heading is the first and the last thing in an element of the chain
    let opens = |i: usize| i == 0 || !chain[i - 1].prev_siblings().any(|s| ElementRef::wrap(s).is_some());
    let closes = |i: usize| i == 0 || !chain[i - 1].next_siblings().any(|s| ElementRef::wrap(s).is_some());
    let above = (0..chain.len())
        .take_while(|&i| opens(i))
        .map(|i| styles.of(&chain[i]).padding_top.unwrap_or(0.0) * sizes[i])
        .sum();
    let (mut margin, mut padding) = (0f32, 0f32);
    for i in (0..chain.len()).take_while(|&i| closes(i)) {
        let p = styles.of(&chain[i]);
        margin = margin.max(p.margin_bottom.or(ua(&chain[i]).map(|u| u.1)).unwrap_or(0.0) * sizes[i]);
        padding += p.padding_bottom.unwrap_or(0.0) * sizes[i];
    }
    // at the start unless centred or at the end, as a heading's line is not justified
    let align = styles.inherited(e, |p| p.align).filter(|a| matches!(a, 1 | 2)).unwrap_or(0);
    HeadMetrics { size: sizes[0], above, below: margin + padding, align }
}

pub(super) fn contains_target(e: &ElementRef, targets: &HashMap<String, String>) -> bool {
    if targets.is_empty() {
        return false;
    }
    e.value().id().is_some_and(|id| targets.contains_key(id))
        || e.descendent_elements().any(|d| d.value().id().is_some_and(|id| targets.contains_key(id)))
}

/// Appends the text inside `e` in style `st`. What else is found there is added to `cx`.
pub(super) fn inline<'e>(e: ElementRef<'e>, b: &mut Text, st: u8, cx: &mut Inl<'_, 'e>) {
    for child in e.children() {
        match child.value() {
            Node::Text(t) => {
                b.from(child.id());
                b.push(t, st);
            }
            Node::Element(_) => inline_element(ElementRef::wrap(child).unwrap(), b, st, cx),
            _ => {}
        }
    }
}

fn inline_element<'e>(c: ElementRef<'e>, b: &mut Text, st: u8, cx: &mut Inl<'_, 'e>) {
    let n = c.value().name().to_ascii_lowercase();
    if let Some(id) = c.value().id() {
        cx.ids.push((cx.doc.place(id), notelike(&c)));
    }
    if n == "img" || n == "image" {
        cx.met.extend(picture_of(&c, &cx.doc.path).map(|p| Met::Picture(p, c.id())));
        return;
    }
    if SKIP.contains(&n.as_str()) || has_class(&c, SKIP_CLASSES) || cx.doc.styles.hidden(&c) {
        return;
    }
    // a drawing, or the pictures an SVG only frames
    if n == "svg" {
        cx.met.extend(
            c.descendent_elements()
                .filter(|d| d.value().name() == "image")
                .filter_map(|d| picture_of(&d, &cx.doc.path).map(|p| Met::Picture(p, d.id()))),
        );
        if rich::is_figure_svg(&c) {
            cx.met.push(Met::Drawn(c));
        }
        return;
    }
    if n == "math" {
        if math::displayed(&c) {
            cx.met.push(Met::Drawn(c));
        } else {
            b.from(c.id());
            math::text(c, b, st);
        }
        return;
    }
    // (another kind of object gives way to what is inside it)
    if n == "object" && c.attr("type").is_some_and(|t| t.starts_with("image/")) {
        cx.met.extend(picture_of(&c, &cx.doc.path).map(|p| Met::Picture(p, c.id())));
        return;
    }
    // a reading (ruby) follows what it is over in parentheses, unless the book gives its own
    if n == "rt" && c.prev_siblings().find_map(ElementRef::wrap).is_none_or(|s| s.value().name() != "rp") {
        b.from(c.id());
        b.push("(", st);
        inline(c, b, st, cx);
        b.from(c.id());
        b.push(")", st);
        return;
    }
    // a table inside a cell is read as text, cell by cell
    if n == "td" || n == "th" {
        b.push(" ", st);
    }
    let s = match n.as_str() {
        "br" => {
            b.newline();
            return;
        }
        // (emphasis in italic type is set roman, as a typesetter would: a title
        // in an italic passage still stands out)
        "em" | "i" | "cite" | "dfn" | "var" => st ^ style::ITALIC,
        "strong" | "b" => st | style::BOLD,
        "sup" => st | style::SUP,
        "sub" => st | style::SUB,
        "s" | "del" | "strike" => st | style::STRUCK,
        "code" | "kbd" | "samp" | "tt" => st | style::CODE,
        _ if c.value().classes().any(|k| {
            let k = k.to_ascii_lowercase();
            k == "smcap" || k == "smcaps" || k == "sc" || k.contains("smallcap") || k.contains("small-caps")
        }) =>
        {
            st | style::SMALLCAPS
        }
        _ => st,
    };
    let s = css::apply(s, cx.doc.styles.of(&c));
    let link = if n == "a" { link_of(&c, &cx.doc.path) } else { None };
    let linked = link.is_some();
    if let Some(l) = link {
        b.begin_link(l);
    }
    if BLOCK.contains(&n.as_str()) {
        b.newline();
        inline(c, b, s, cx);
        b.newline();
    } else {
        inline(c, b, s, cx);
    }
    if linked {
        b.end_link();
    }
}

/// The kind of a block of text: by the alignment that a style sheet gives it, or else by its class.
fn kind_of(e: ElementRef, ctx: Ctx, align: Option<u8>) -> Kind {
    let class = |words: &[&str]| {
        e.value().classes().flat_map(|c| c.split(|c: char| !c.is_alphabetic())).any(|w| words.contains(&w))
    };
    if ctx.item.is_some() {
        Kind::Li
    } else if ctx.quote {
        Kind::Q
    } else if align == Some(1)
        || (align.is_none() && e.value().classes().any(|c| c.contains("center") || c.contains("centre")))
    {
        Kind::Center
    } else if align == Some(2) {
        Kind::Attrib
    } else if align.is_none() && class(&["right", "sign", "signed", "signature"]) {
        Kind::Sign
    } else {
        Kind::P
    }
}
