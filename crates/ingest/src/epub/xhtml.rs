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
    pub(super) li: bool,
    /// Inside an `hgroup`: its paragraphs are lines of the heading (a subtitle).
    pub(super) hgroup: bool,
}

#[derive(Default)]
pub(super) struct Extractor {
    pub(super) sections: Vec<RawSection>,
    /// The document being read is apparatus (`matter_of` its body or first section).
    pub(super) doc_matter: bool,
    pub(super) targets: HashMap<String, String>,
    pub(super) file: u64,
    pub(super) ordinal: u64,
    pub(super) para: Option<TextBuilder>,
    /// The document being read (zip path), against which links resolve.
    pub(super) path: String,
    /// Ids seen since the last block, and every id as `path#id` → the block it opens.
    pub(super) pending_ids: Vec<String>,
    pub(super) ids: HashMap<String, IdInfo>,
    pub(super) first_of_file: HashMap<String, u64>,
    /// Links as found, per block key: range and payload (see `Inl::link`).
    pub(super) raw_links: HashMap<u64, Vec<(u32, u32, String)>>,
    /// Footnotes printed nowhere in the flow (EPUB 3 asides): `path#id` → text.
    pub(super) asides: HashMap<String, (String, Vec<typeset_model::Run>, Vec<(u32, u32, String)>)>,
    /// Images to read once the walk is done: path, description, pixel density.
    pub(super) images: Vec<(String, String, f32)>,
    /// The bottom margin of the block last set, in the text's em: the next paragraph's top
    /// margin meets it (`Setting::above`).
    pub(super) below: f32,
    /// The text of the paragraphs set at each leading (a hundredth, 0 for none or the
    /// browser's own), in bytes: the book's own leading is the most text's (`leading`).
    pub(super) leadings: HashMap<u32, usize>,
    /// Images met inside a paragraph, set after it.
    pub(super) after_para: Vec<(String, String, f32)>,
    /// Rich blocks' XHTML (`rich:<n>` among the images), and the rules of the document
    /// being read, as written, for them.
    pub(super) rich: Vec<String>,
    pub(super) rules: Vec<(String, String)>,
}

#[derive(Clone, Copy)]
pub(super) struct IdInfo {
    pub(super) key: Option<u64>,
    /// The element says it is a note (epub:type, role or class).
    pub(super) notelike: bool,
}

/// What inline text collection notices besides the text.
pub(super) struct Inl<'a> {
    pub(super) path: &'a str,
    pub(super) ids: Vec<(String, bool)>,
    pub(super) images: Vec<(String, String, f32)>,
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
    let alt = e.attr("alt").unwrap_or("").trim().to_string();
    let mut best: Option<(&str, f32)> = e.attr("src").map(|s| (s, 1.0));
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

pub(super) const SKIP: &[&str] = &[
    "script", "style", "head", "title", "svg", "math", "video", "audio", "iframe", "object", "picture", "canvas", "nav",
];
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
    "body",
    "hgroup",
    "table",
];
pub(super) const SKIP_CLASSES: &[&str] =
    &["pg-boilerplate", "pagenum", "pageno", "page-number", "footnotes", "x-ebookmaker-cover"];

pub(super) fn has_class(e: &ElementRef, list: &[&str]) -> bool {
    e.value().classes().any(|c| list.iter().any(|l| c.eq_ignore_ascii_case(l)))
}

pub(super) fn is_verse(e: &ElementRef) -> bool {
    e.value().classes().any(|c| {
        let c = c.to_ascii_lowercase();
        c.contains("poem") || c.contains("stanza") || c.contains("verse") || c.contains("poetry") || c == "lg"
    })
}

pub(super) fn is_noteref(e: &ElementRef) -> bool {
    e.attr("epub:type").is_some_and(|t| t.contains("noteref")) || e.attr("role") == Some("doc-noteref")
}

impl Extractor {
    /// The leading the book sets its text in: the most text's, where that is one it says.
    pub(super) fn leading(&self) -> Option<f32> {
        let (&at, _) = self.leadings.iter().max_by_key(|&(k, n)| (n, k))?;
        (at > 0).then(|| at as f32 / 100.0)
    }

    pub(super) fn start_section(&mut self, label: Option<String>, matter: bool) {
        self.flush_para(Ctx::default());
        self.sections.push(RawSection { toc_label: label, blocks: Vec::new(), matter });
    }

    pub(super) fn push(&mut self, kind: Kind, b: TextBuilder) -> Option<u64> {
        if b.is_empty() && kind != Kind::Break && kind != Kind::Image {
            return None;
        }
        if self.sections.is_empty() {
            self.sections.push(RawSection { toc_label: None, blocks: Vec::new(), matter: self.doc_matter });
        }
        let (text, runs, links) = b.finish_with_links();
        self.ordinal += 1;
        let key = self.file ^ self.ordinal.wrapping_mul(0x9e3779b97f4a7c15);
        for id in self.pending_ids.drain(..) {
            if let Some(i) = self.ids.get_mut(&id) {
                i.key.get_or_insert(key);
            }
        }
        self.first_of_file.entry(self.path.clone()).or_insert(key);
        if !links.is_empty() {
            self.raw_links.insert(key, links);
        }
        self.sections
            .last_mut()
            .unwrap()
            .blocks
            .push(RawBlock { block: Block::new(key, kind, text, runs), head: None });
        Some(key)
    }

    /// A rich block (rich.rs): kept as an image whose bytes are its XHTML; its text is
    /// what it says, for find and for a screen reader.
    pub(super) fn rich(&mut self, e: ElementRef) {
        if let Some(id) = e.value().id() {
            let full = format!("{}#{}", self.path, id);
            self.see_id(full, false);
        }
        let text: String = e.text().collect::<Vec<_>>().join(" ").split_whitespace().collect::<Vec<_>>().join(" ");
        let alt = e.attr("alttext").or(e.attr("aria-label")).map(str::to_string).unwrap_or(text);
        let n = self.rich.len();
        self.rich.push(rich::fragment(&e, &self.rules));
        self.push_image((format!("rich:{n}"), alt, 1.0));
    }

    pub(super) fn push_image(&mut self, img: (String, String, f32)) {
        let mut b = TextBuilder::new();
        b.push(&img.1, 0);
        let idx = self.images.len() as u32;
        self.images.push(img);
        if self.push(Kind::Image, b).is_some() {
            self.sections.last_mut().unwrap().blocks.last_mut().unwrap().block.image = Some(idx);
        }
    }

    /// Takes what inline collection noticed: ids for the next block, images for after it.
    pub(super) fn absorb(&mut self, cx: Inl) {
        for (id, nl) in cx.ids {
            self.see_id(id, nl);
        }
        self.after_para.extend(cx.images);
    }

    pub(super) fn see_id(&mut self, full: String, notelike: bool) {
        self.ids.entry(full.clone()).or_insert(IdInfo { key: None, notelike });
        self.pending_ids.push(full);
    }

    pub(super) fn flush_para(&mut self, ctx: Ctx) {
        if let Some(b) = self.para.take() {
            self.push(if ctx.quote { Kind::Q } else { Kind::P }, b);
        }
        for img in std::mem::take(&mut self.after_para) {
            self.push_image(img);
        }
    }

    pub(super) fn check_target(&mut self, e: &ElementRef) {
        if let Some(id) = e.value().id()
            && let Some(label) = self.targets.remove(id)
        {
            self.start_section(Some(label), matter_of(e));
        }
    }

    pub(super) fn walk(&mut self, el: ElementRef, ctx: Ctx) {
        for child in el.children() {
            match child.value() {
                Node::Text(t) => {
                    if !t.trim().is_empty() {
                        self.para.get_or_insert_with(TextBuilder::new).push(t, 0);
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
                    // a footnote kept out of the flow (EPUB 3): kept as a note
                    if name == "aside" {
                        if let (true, Some(id)) = (notelike(&e), e.value().id()) {
                            let mut b = TextBuilder::new();
                            let mut cx = Inl { path: &self.path, ids: vec![], images: vec![] };
                            inline(e, &mut b, 0, &mut cx);
                            self.asides.insert(format!("{}#{}", self.path, id), b.finish_with_links());
                        }
                        continue;
                    }
                    if name == "figure" || name == "img" {
                        self.flush_para(ctx);
                        self.figure(e);
                        continue;
                    }
                    // what the press cannot set from text: drawn as the publisher made it
                    if (name == "table" && rich::is_diagram_table(&e))
                        || (name == "svg" && rich::is_figure_svg(&e))
                        || name == "math"
                    {
                        self.flush_para(ctx);
                        self.rich(e);
                        continue;
                    }
                    if name == "table" {
                        self.flush_para(ctx);
                        self.table(e);
                        continue;
                    }
                    if name == "pre" {
                        self.flush_para(ctx);
                        self.pre(e);
                        continue;
                    }
                    if SKIP.contains(&name.as_str()) {
                        continue;
                    }
                    if !BLOCK.contains(&name.as_str()) && !is_verse(&e) {
                        // inline content in block position joins the open paragraph
                        if contains_target(&e, &self.targets) {
                            self.flush_para(ctx);
                            self.check_target(&e);
                        }
                        let path = std::mem::take(&mut self.path);
                        let mut cx = Inl { path: &path, ids: vec![], images: vec![] };
                        let p = self.para.get_or_insert_with(TextBuilder::new);
                        inline(e, p, 0, &mut cx);
                        let cx = Inl { path: "", ids: cx.ids, images: cx.images };
                        self.path = path;
                        self.absorb(cx);
                        continue;
                    }
                    self.flush_para(ctx);
                    self.check_target(&e);
                    if let Some(id) = e.value().id() {
                        let full = format!("{}#{}", self.path, id);
                        self.see_id(full, notelike(&e));
                    }
                    self.block(e, &name, ctx);
                }
                _ => {}
            }
        }
    }

    /// Text collected inline from `e`, with what it noticed absorbed.
    pub(super) fn collect(&mut self, e: ElementRef, b: &mut TextBuilder, st: u8) {
        let st = css::apply(st, css::of(&e));
        let path = std::mem::take(&mut self.path);
        let mut cx = Inl { path: &path, ids: vec![], images: vec![] };
        inline(e, b, st, &mut cx);
        let cx = Inl { path: "", ids: cx.ids, images: cx.images };
        self.path = path;
        self.absorb(cx);
    }

    /// A block element, by what it is: a rule, a heading, verse, a container of blocks
    /// (walked into), or a block of text.
    pub(super) fn block(&mut self, e: ElementRef, name: &str, ctx: Ctx) {
        if name == "hr" {
            return self.rule(e);
        }
        if name.strip_prefix('h').and_then(|d| d.parse::<u8>().ok()).is_some() || (ctx.hgroup && name == "p") {
            return self.heading(e, ctx);
        }
        if is_verse(&e) {
            return self.verse(e, ctx);
        }
        let has_block_child = e.child_elements().any(|c| {
            let n = c.value().name().to_ascii_lowercase();
            BLOCK.contains(&n.as_str()) || is_verse(&c) || contains_target(&c, &self.targets)
        });
        if has_block_child {
            let c =
                Ctx { quote: ctx.quote || name == "blockquote", li: ctx.li, hgroup: ctx.hgroup || name == "hgroup" };
            self.walk(e, c);
            self.flush_para(c);
            return;
        }
        self.text(e, name, ctx);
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
            self.sections.last_mut().unwrap().blocks.last_mut().unwrap().block.rule = Some(rule);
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
            self.below = m.below;
            self.sections.last_mut().unwrap().blocks.last_mut().unwrap().head = Some(m);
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
        let (text, runs) = b.finish();
        let (lines, attrib) = match text.rfind('\n') {
            Some(i) if text[i + 1..].trim_start().starts_with(['—', '-']) => (i, Some(i + 1)),
            _ => (text.len(), None),
        };
        let mut v = TextBuilder::new();
        push_slice(&mut v, &text, &runs, 0, lines);
        self.push(Kind::Verse, v);
        if let Some(a) = attrib {
            let mut t = TextBuilder::new();
            push_slice(&mut t, &text, &runs, a, text.len());
            self.push(Kind::Attrib, t);
        }
    }

    /// A block of text: a list item, a quotation, centred or right-aligned text, a signature,
    /// or a paragraph as its book sets it; and the space it leaves below.
    fn text(&mut self, e: ElementRef, name: &str, ctx: Ctx) {
        let mut b = TextBuilder::new();
        self.collect(e, &mut b, 0);
        let kind = kind_of(e, name, ctx);
        let pushed = self.push(kind, b).is_some();
        let p = css::of(&e);
        if pushed && kind == Kind::P {
            self.setting(e, &p);
        }
        if pushed {
            self.below = p.margin_bottom.unwrap_or(if name == "p" { 1.0 } else { 0.0 });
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
        let above = p.margin_top.unwrap_or(1.0).max(self.below);
        let block = &mut self.sections.last_mut().unwrap().blocks.last_mut().unwrap().block;
        let aligned = |from: ElementRef| {
            std::iter::once(from).chain(from.ancestors().filter_map(ElementRef::wrap)).find_map(|a| css::of(&a).align)
        };
        let body = e.ancestors().filter_map(ElementRef::wrap).find(|a| a.value().name() == "body");
        let ragged = aligned(e) == Some(3) && body.is_some_and(|b| aligned(b) == Some(0));
        block.set = Some(typeset_model::Setting { indent, above, ragged });
        // (line-height inherited too, from as far as the root)
        let leading = std::iter::once(e)
            .chain(e.ancestors().filter_map(ElementRef::wrap))
            .find_map(|a| css::of(&a).leading)
            .unwrap_or(0.0);
        *self.leadings.entry((leading * 100.0).round() as u32).or_default() += block.text.len();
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
    let ua = |el: &ElementRef| {
        el.value()
            .name()
            .strip_prefix('h')
            .and_then(|d| d.parse::<usize>().ok())
            .filter(|d| (1..=6).contains(d))
            .map(|d| UA[d - 1])
    };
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

pub(super) fn push_slice(b: &mut TextBuilder, text: &str, runs: &[typeset_model::Run], from: usize, to: usize) {
    let mut at = from;
    for r in runs {
        let (s, e) = ((r.start as usize).max(from), (r.end as usize).min(to));
        if s >= e {
            continue;
        }
        if s > at {
            push_lines(b, &text[at..s], 0);
        }
        push_lines(b, &text[s..e], r.style);
        at = e;
    }
    if at < to {
        push_lines(b, &text[at..to], 0);
    }
}

pub(super) fn push_lines(b: &mut TextBuilder, s: &str, st: u8) {
    for (i, l) in s.split('\n').enumerate() {
        if i > 0 {
            b.newline();
        }
        b.push(l, st);
    }
}

pub(super) fn inline(e: ElementRef, b: &mut TextBuilder, st: u8, cx: &mut Inl) {
    for child in e.children() {
        match child.value() {
            Node::Text(t) => b.push(t, st),
            Node::Element(_) => {
                let c = ElementRef::wrap(child).unwrap();
                let n = c.value().name().to_ascii_lowercase();
                if let Some(id) = c.value().id() {
                    cx.ids.push((format!("{}#{}", cx.path, id), notelike(&c)));
                }
                if n == "img" {
                    if let Some(src) = image_src(&c, cx.path) {
                        cx.images.push(src);
                    }
                    continue;
                }
                if SKIP.contains(&n.as_str()) || has_class(&c, SKIP_CLASSES) || css::hidden(&c) {
                    continue;
                }
                // a table inside a cell is read as text, cell by cell
                if n == "td" || n == "th" {
                    b.push(" ", st);
                }
                let s = match n.as_str() {
                    "br" => {
                        b.newline();
                        continue;
                    }
                    // (emphasis in italic type is set roman, as a typesetter would: a title
                    // in an italic passage still stands out)
                    "em" | "i" | "cite" | "dfn" | "var" => st ^ style::ITALIC,
                    "strong" | "b" => st | style::BOLD,
                    "sup" => st | style::SUP,
                    "sub" => st | style::SUB,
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
                // a link: "u|url" for the web, else "<1 if marked a note reference>|<target path#frag>|<own path#id>"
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
            _ => {}
        }
    }
}

/// What a block of text is: the publisher's alignment where a style sheet gives it, else
/// what its class says.
fn kind_of(e: ElementRef, name: &str, ctx: Ctx) -> Kind {
    let align = css::of(&e).align;
    if name == "li" {
        Kind::Li
    } else if ctx.quote || name == "blockquote" {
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
