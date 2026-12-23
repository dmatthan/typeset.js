//! The walk through each XHTML document: blocks, their styled text, notes, pictures.
use super::*;

/// A section as found, before headings are interpreted.
pub(super) struct RawSection {
    pub(super) toc_label: Option<String>,
    pub(super) blocks: Vec<RawBlock>,
    /// The book says this is apparatus, not reading (an imprint, a colophon, a copyright
    /// page, endnotes: `matter_of`): unnumbered, without a chapter head.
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

/// The walk: the sections as they fill, the paragraph being gathered, and what it keeps
/// (state.rs).
#[derive(Default)]
pub(super) struct Extractor {
    pub(super) sections: Vec<RawSection>,
    pub(super) para: Option<TextBuilder>,
    pub(super) doc: Doc,
    pub(super) refs: Refs,
    pub(super) lists: Lists,
    pub(super) pictures: Pictures,
    pub(super) spacing: Spacing,
    pub(super) sources: Vec<typeset_model::Source>,
}

/// What inline text collection notices besides the text.
pub(super) struct Inl<'a, 'e> {
    pub(super) path: &'a str,
    pub(super) ids: Vec<(String, bool)>,
    pub(super) met: Vec<Met<'e>>,
}

/// What inline content holds that is not text: a picture, or a drawing or formula to be
/// drawn as it is (rich.rs). Each is set after the paragraph it is in.
pub(super) enum Met<'e> {
    Picture(Picture, NodeId),
    Drawn(ElementRef<'e>),
}

pub(super) fn notelike(e: &ElementRef) -> bool {
    let check = |e: &ElementRef| {
        let t = e.attr("epub:type").unwrap_or("");
        let r = e.attr("role").unwrap_or("");
        t.contains("note")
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

/// An image element's source as a zip path, its description, and the pixel density of
/// the source chosen (the densest a srcset offers).
pub(super) fn image_src(e: &ElementRef, path: &str) -> Option<(String, String, f32)> {
    // (an object is described by what is inside it)
    let alt = if e.value().name() == "object" { text_of(*e) } else { e.attr("alt").unwrap_or("").trim().to_string() };
    // (an SVG `image` names its file by `href`, in XLink's namespace in most books; an
    // `object` by `data`)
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
    let (src, d) = best?;
    if src.starts_with("data:") || src.contains("://") {
        return None;
    }
    Some((resolve(path, src), alt, d))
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

pub(super) fn is_noteref(e: &ElementRef) -> bool {
    e.attr("epub:type").is_some_and(|t| t.contains("noteref")) || e.attr("role") == Some("doc-noteref")
}

impl Extractor {
    pub(super) fn start_section(&mut self, label: Option<String>, matter: bool) {
        self.flush_para(Ctx::default());
        self.sections.push(RawSection { toc_label: label, blocks: Vec::new(), matter });
    }

    pub(super) fn push(&mut self, kind: Kind, b: TextBuilder) -> Option<u64> {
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

    /// A rich block (rich.rs): kept as an image whose bytes are its XHTML; its text is
    /// what it says, for find and for a screen reader.
    pub(super) fn rich(&mut self, e: ElementRef) {
        self.see_id(&e, false);
        let picture = self.drawn(e);
        self.push_image(picture, e.id());
    }

    fn drawn(&mut self, e: ElementRef) -> Picture {
        let text: String = e.text().collect::<Vec<_>>().join(" ").split_whitespace().collect::<Vec<_>>().join(" ");
        let alt = e.attr("alttext").or(e.attr("aria-label")).map(str::to_string).unwrap_or(text);
        self.pictures.of_rich(self.doc.fragment(&e), alt)
    }

    pub(super) fn push_image(&mut self, img: Picture, node: NodeId) {
        let mut b = TextBuilder::new();
        b.from(node);
        b.push(&img.1, 0);
        let idx = self.pictures.add(img);
        if self.push(Kind::Image, b).is_some() {
            self.last().image = Some(idx);
        }
    }

    /// Takes what inline collection noticed: ids for the next block, what it met that is no
    /// text for after it.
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

    /// An element's id, if it has one: the next block's.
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

    /// Where a contents entry points inside `e` (an anchor in a heading, a table's row), its
    /// section begins with `e`: a block set whole cannot be parted.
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
                        let p = self.para.get_or_insert_with(TextBuilder::new);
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
                        || css::hidden(&e)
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
                        || (name == "math" && self.para.as_ref().is_none_or(TextBuilder::is_empty))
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
                        let mut cx = Inl { path: &self.doc.path, ids: vec![], met: vec![] };
                        let p = self.para.get_or_insert_with(TextBuilder::new);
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

    /// Keeps `e` as notes to be opened from their references: itself, or each of what it
    /// holds, when that is all it holds. Otherwise it is text like any other (false).
    fn notes_apart(&mut self, e: ElementRef) -> bool {
        let own = |e: &ElementRef| matches!(e.value().name(), "aside" | "li") && e.value().id().is_some();
        let notes: Vec<ElementRef> =
            if own(&e) && notelike(&e) { vec![e] } else { e.descendent_elements().filter(own).collect() };
        let within = |t: &NodeRef<Node>| t.ancestors().any(|a| notes.iter().any(|n| n.id() == a.id()));
        let said = |t: &NodeRef<Node>| t.value().as_text().is_some_and(|s| !s.trim().is_empty());
        if notes.is_empty() || e.descendants().filter(said).any(|t| !within(&t)) {
            return false;
        }
        for n in notes {
            let mut b = TextBuilder::new();
            let mut cx = Inl { path: &self.doc.path, ids: vec![], met: vec![] };
            inline(n, &mut b, 0, &mut cx);
            self.refs.asides.insert(self.doc.place(n.value().id().unwrap_or_default()), b.finish());
        }
        true
    }

    /// Text collected inline from `e`, with what it noticed absorbed.
    pub(super) fn collect(&mut self, e: ElementRef, b: &mut TextBuilder, st: u8) {
        let st = css::apply(st, css::of(&e));
        let mut cx = Inl { path: &self.doc.path, ids: vec![], met: vec![] };
        inline(e, b, st, &mut cx);
        let Inl { ids, met, .. } = cx;
        self.absorb(ids, met);
    }

    /// A block element, by what it is: a rule, a heading, verse, a container of blocks
    /// (walked into), or a block of text.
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
        // (a quotation in a list's item is a quotation, a list in a quotation a list)
        let ctx = match name {
            "li" => Ctx { quote: false, item: Some(self.lists.item(&e)), ..ctx },
            "blockquote" => Ctx { quote: true, item: None, ..ctx },
            "hgroup" => Ctx { hgroup: true, ..ctx },
            _ => ctx,
        };
        if !has_block_child {
            return self.text(e, name, ctx);
        }
        if !matches!(name, "ol" | "ul") {
            self.walk(e, ctx);
            return self.flush_para(ctx);
        }
        // (a browser's own margins: an em around a list, none around one in another)
        let (p, own) = (css::of(&e), if ctx.item.is_some() { 0.0 } else { 1.0 });
        self.lists.begin(&e);
        self.spacing.begin(p.margin_top.unwrap_or(own));
        self.walk(e, ctx);
        self.flush_para(ctx);
        self.lists.end();
        self.spacing.end(p.margin_bottom.unwrap_or(own));
    }

    /// The block just pushed, in its place in the list it is in, if it is in one, and the space
    /// above it (`top`, its own margin).
    fn listed(&mut self, ctx: Ctx, top: f32) {
        if let Some(depth) = ctx.item {
            let (item, above) = (self.lists.place(depth), self.spacing.above(top));
            let block = self.last();
            block.item = Some(item);
            block.set = Some(typeset_model::Setting { indent: 0.0, above, ragged: false });
        }
    }

    /// A line where its border shows (a browser's own does: centred, the full width), its
    /// width and place as the book gives them; none, the reader's own break.
    fn rule(&mut self, e: ElementRef) {
        let p = css::of(&e);
        if self.push(Kind::Break, TextBuilder::new()).is_some() && p.border.unwrap_or(true) {
            let rule = typeset_model::Rule {
                width: p.width.unwrap_or(1.0).clamp(0.05, 1.0),
                align: u8::from(p.centred.unwrap_or(true)),
            };
            self.last().rule = Some(rule);
        }
    }

    /// A heading, with its size and the space around it as the book sets them (what the
    /// elements around it say flows into it, as a browser's would: a group's small capitals
    /// into its subtitle).
    fn heading(&mut self, e: ElementRef, ctx: Ctx) {
        let inherited = e
            .ancestors()
            .filter_map(ElementRef::wrap)
            .take_while(|a| a.value().name() != "body")
            .collect::<Vec<_>>()
            .iter()
            .rev()
            .fold(0, |st, a| css::apply(st, css::of(a)));
        let mut b = TextBuilder::new();
        self.collect(e, &mut b, inherited);
        if self.push(Kind::H, b).is_some() {
            let m = head_metrics(&e);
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
        let mut b = TextBuilder::new();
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

    /// A block of text: a list item, a quotation, centred or right-aligned text, a signature,
    /// or a paragraph as its book sets it; and the space it leaves below.
    fn text(&mut self, e: ElementRef, name: &str, ctx: Ctx) {
        let mut b = TextBuilder::new();
        self.collect(e, &mut b, 0);
        let kind = kind_of(e, ctx);
        let pushed = self.push(kind, b).is_some();
        let p = css::of(&e);
        if pushed && kind == Kind::P {
            self.setting(e, &p);
        }
        if pushed {
            let own = if name == "p" { 1.0 } else { 0.0 };
            self.listed(ctx, p.margin_top.unwrap_or(own));
            self.spacing.leave(p.margin_bottom.unwrap_or(own));
        }
        self.flush_para(ctx);
    }

    /// The paragraph just pushed, as its book sets it: its indent (inherited, the nearest
    /// that says; the browser's none), the space above (its top margin, the browser's 1 em,
    /// meeting the bottom one of the block before), ragged where the book sets it at the
    /// start apart from a justified text (its body's, the text's own: which a theme
    /// decides); and its line height counted toward the book's.
    fn setting(&mut self, e: ElementRef, p: &css::Props) {
        let indent = std::iter::once(e)
            .chain(e.ancestors().filter_map(ElementRef::wrap))
            .find_map(|a| css::of(&a).indent)
            .unwrap_or(0.0);
        let above = self.spacing.above(p.margin_top.unwrap_or(1.0));
        let aligned = |from: ElementRef| {
            std::iter::once(from).chain(from.ancestors().filter_map(ElementRef::wrap)).find_map(|a| css::of(&a).align)
        };
        let body = e.ancestors().filter_map(ElementRef::wrap).find(|a| a.value().name() == "body");
        let ragged = aligned(e) == Some(3) && body.is_some_and(|b| aligned(b) == Some(0));
        let block = self.last();
        block.set = Some(typeset_model::Setting { indent, above, ragged });
        let bytes = block.text.len();
        // (line-height inherited too, from as far as the root)
        let leading = std::iter::once(e)
            .chain(e.ancestors().filter_map(ElementRef::wrap))
            .find_map(|a| css::of(&a).leading)
            .unwrap_or(0.0);
        self.spacing.count(leading, bytes);
    }
}

/// A heading's size and the space above and below it, in the text's em, as a browser sets
/// them on a page: its size against its parents' up to the body (the browser's own for h1
/// to h6 where the book gives none); above, the top paddings of the heading and of each
/// element it opens (a group, a section; their margins are dropped at the page's top, where
/// a head is); below, the largest bottom margin (margins meet, as a browser's do) and every
/// bottom padding, of the heading and of each element it closes. Each in its own em.
fn head_metrics(e: &ElementRef) -> HeadMetrics {
    // the browser's: size and margins, h1 to h6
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
        acc *= css::of(&chain[i]).size.or(ua(&chain[i]).map(|u| u.0)).unwrap_or(1.0);
        sizes[i] = acc;
    }
    // (an element opens its parent only as its first, and closes it only as its last)
    let opens = |i: usize| i == 0 || !chain[i - 1].prev_siblings().any(|s| ElementRef::wrap(s).is_some());
    let closes = |i: usize| i == 0 || !chain[i - 1].next_siblings().any(|s| ElementRef::wrap(s).is_some());
    let above = (0..chain.len())
        .take_while(|&i| opens(i))
        .map(|i| css::of(&chain[i]).padding_top.unwrap_or(0.0) * sizes[i])
        .sum();
    let (mut margin, mut padding) = (0f32, 0f32);
    for i in (0..chain.len()).take_while(|&i| closes(i)) {
        let p = css::of(&chain[i]);
        margin = margin.max(p.margin_bottom.or(ua(&chain[i]).map(|u| u.1)).unwrap_or(0.0) * sizes[i]);
        padding += p.padding_bottom.unwrap_or(0.0) * sizes[i];
    }
    // (text-align inherited, from as far as the root; the start where nothing says, or
    // justified, which a heading's line cannot be)
    let align = std::iter::once(*e)
        .chain(e.ancestors().filter_map(ElementRef::wrap))
        .find_map(|a| css::of(&a).align)
        .filter(|a| matches!(a, 1 | 2))
        .unwrap_or(0);
    HeadMetrics { size: sizes[0], above, below: margin + padding, align }
}

pub(super) fn contains_target(e: &ElementRef, targets: &HashMap<String, String>) -> bool {
    if targets.is_empty() {
        return false;
    }
    e.value().id().is_some_and(|id| targets.contains_key(id))
        || e.descendent_elements().any(|d| d.value().id().is_some_and(|id| targets.contains_key(id)))
}

/// The text inside `e`, in style `st`, with what it holds that is not text noted in `cx`.
pub(super) fn inline<'e>(e: ElementRef<'e>, b: &mut TextBuilder, st: u8, cx: &mut Inl<'_, 'e>) {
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

fn inline_element<'e>(c: ElementRef<'e>, b: &mut TextBuilder, st: u8, cx: &mut Inl<'_, 'e>) {
    let n = c.value().name().to_ascii_lowercase();
    if let Some(id) = c.value().id() {
        cx.ids.push((format!("{}#{}", cx.path, id), notelike(&c)));
    }
    if n == "img" || n == "image" {
        cx.met.extend(image_src(&c, cx.path).map(|p| Met::Picture(p, c.id())));
        return;
    }
    if SKIP.contains(&n.as_str()) || has_class(&c, SKIP_CLASSES) || css::hidden(&c) {
        return;
    }
    // a drawing, or the pictures an SVG only frames
    if n == "svg" {
        cx.met.extend(
            c.descendent_elements()
                .filter(|d| d.value().name() == "image")
                .filter_map(|d| image_src(&d, cx.path).map(|p| Met::Picture(p, d.id()))),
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
        cx.met.extend(image_src(&c, cx.path).map(|p| Met::Picture(p, c.id())));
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
    let s = css::apply(s, css::of(&c));
    // a link: "u|url" for the web, else
    // "<1 if marked a note reference>|<target path#frag>|<own path#id>"
    let link = if n == "a" {
        c.attr("href").map(|h| {
            if h.contains("://") || h.starts_with("mailto:") {
                format!("u|{h}")
            } else {
                let (f, frag) = split_href(h);
                let file = if f.is_empty() { cx.path.to_string() } else { resolve(cx.path, f) };
                let own = c.value().id().map(|i| format!("{}#{}", cx.path, i)).unwrap_or_default();
                format!(
                    "{}|{}{}|{}",
                    is_noteref(&c) as u8,
                    file,
                    frag.map(|f| format!("#{f}")).unwrap_or_default(),
                    own
                )
            }
        })
    } else {
        None
    };
    if let Some(l) = &link {
        b.begin_link(l.clone());
    }
    if BLOCK.contains(&n.as_str()) {
        b.newline();
        inline(c, b, s, cx);
        b.newline();
    } else {
        inline(c, b, s, cx);
    }
    if link.is_some() {
        b.end_link();
    }
}

/// What a block of text is: the publisher's alignment where a style sheet gives it, else
/// what its class says.
fn kind_of(e: ElementRef, ctx: Ctx) -> Kind {
    let align = css::of(&e).align;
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
    } else if align.is_none()
        && e.value().classes().any(|c| c.contains("right") || c.contains("signature") || c.contains("sign"))
    {
        Kind::Sign
    } else {
        Kind::P
    }
}
