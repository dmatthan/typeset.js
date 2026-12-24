//! Reads the declarations of a publisher's style sheets that the reader follows: what is hidden,
//! such as a heading for Kindle only or a page number for print; italic, bold, small capitals and
//! raised or lowered text, which most commercial EPUBs give by class and not by tag; alignment,
//! indents, margins, list markers and the size of headings; and the line height, which a theme may
//! use. Typefaces, colours and the size of the text are the reader's own.
//!
//! Selectors are matched by scraper, the HTML parser, and mean what they mean in a browser. Rules
//! are applied by specificity, then by their order, then the element's own `style` attribute.
//! `@media` rules for print or for Kindle are left out, and so are rules on pseudo-elements such as
//! `::before`, which do not change the text.

use super::state::ById;
use crate::lists::{Marks, Numerals};
use scraper::{ElementRef, Html, Selector};
use std::collections::HashMap;
use std::rc::Rc;

/// What a rule (or the cascade) says of an element; `None` where it says nothing.
#[derive(Debug, Default, Clone, Copy, PartialEq)]
pub(crate) struct Props {
    pub hidden: Option<bool>,
    pub italic: Option<bool>,
    pub bold: Option<bool>,
    pub smcp: Option<bool>,
    pub struck: Option<bool>,
    /// 1 superscript, -1 subscript, 0 on the baseline.
    pub va: Option<i8>,
    /// A block's alignment: 0 justified, 1 centred, 2 at the end, 3 at the start (left).
    pub align: Option<u8>,
    /// For a chapter's head: its size as a factor of its parent's, and the space above and
    /// below it (margins, paddings) in its own em.
    pub size: Option<f32>,
    pub margin_top: Option<f32>,
    pub padding_top: Option<f32>,
    pub margin_bottom: Option<f32>,
    pub padding_bottom: Option<f32>,
    /// A paragraph's first-line indent, in its em.
    pub indent: Option<f32>,
    /// Its line-height as a factor of its size; 0 for `normal` (the browser's own).
    pub leading: Option<f32>,
    /// For a rule (`hr`): whether its border shows, its width as a share of its parent's,
    /// and whether it is centred (`margin: auto`, as a browser's own is).
    pub border: Option<bool>,
    pub width: Option<f32>,
    pub centred: Option<bool>,
    /// What marks a list's items.
    pub marks: Option<Marks>,
}

impl Props {
    fn any(&self) -> bool {
        *self != Props::default()
    }
    fn over(&mut self, o: &Props) {
        self.hidden = o.hidden.or(self.hidden);
        self.italic = o.italic.or(self.italic);
        self.bold = o.bold.or(self.bold);
        self.smcp = o.smcp.or(self.smcp);
        self.struck = o.struck.or(self.struck);
        self.va = o.va.or(self.va);
        self.align = o.align.or(self.align);
        self.size = o.size.or(self.size);
        self.margin_top = o.margin_top.or(self.margin_top);
        self.padding_top = o.padding_top.or(self.padding_top);
        self.margin_bottom = o.margin_bottom.or(self.margin_bottom);
        self.padding_bottom = o.padding_bottom.or(self.padding_bottom);
        self.indent = o.indent.or(self.indent);
        self.leading = o.leading.or(self.leading);
        self.border = o.border.or(self.border);
        self.width = o.width.or(self.width);
        self.centred = o.centred.or(self.centred);
        self.marks = o.marks.or(self.marks);
    }
}

/// A rule of a style sheet: its selector, the selector's specificity, and what it declares.
pub(crate) struct Rule {
    about: Selector,
    weight: (u16, u16, u16),
    says: Props,
}

/// A sheet's rules, indexed by the class or element name in the last part of the selector, so that
/// only likely rules are tried on an element. `rest` holds the others.
#[derive(Default)]
pub(crate) struct Sheet {
    /// Every style rule as written, as (selector, declarations), for rich blocks (`rich.rs`).
    pub written: Vec<(String, String)>,
    /// Those that declare something the reader follows, one for each selector.
    rules: Vec<Rule>,
    names: HashMap<String, Vec<usize>>,
    classes: HashMap<String, Vec<usize>>,
    rest: Vec<usize>,
}

impl Sheet {
    fn add(&mut self, selector: &str, says: Props) {
        let Ok(about) = Selector::parse(selector) else { return };
        let last = selector.rsplit(|c: char| c.is_ascii_whitespace() || ">+~".contains(c)).next().unwrap_or_default();
        let name = last.split(['.', '#', ':']).next().unwrap_or_default();
        let class = last.split_once('.').and_then(|(_, c)| c.split(['.', '#', ':']).next());
        let of = if selector.contains(['(', '[', '|', '\\', '*']) {
            &mut self.rest
        } else if let Some(class) = class {
            self.classes.entry(class.to_string()).or_default()
        } else if !name.is_empty() {
            self.names.entry(name.to_ascii_lowercase()).or_default()
        } else {
            &mut self.rest
        };
        of.push(self.rules.len());
        self.rules.push(Rule { about, weight: specificity(selector), says });
    }

    /// The rules matching `e`, except those in `rest`.
    fn about<'a>(&'a self, e: &'a ElementRef) -> impl Iterator<Item = usize> + 'a {
        let name = self.names.get(&e.value().name().to_ascii_lowercase());
        let classes = e.value().classes().filter_map(|c| self.classes.get(c));
        name.into_iter().chain(classes).flatten().copied().filter(|&i| self.rules[i].about.matches(e))
    }
}

/// Reads a style sheet (a file's, or a `<style>` element's).
pub(crate) fn parse_sheet(src: &str) -> Sheet {
    let mut out = Sheet::default();
    each_rule(&strip_comments(src), &mut |selectors, inside| {
        out.written.push((selectors.to_string(), inside.trim().to_string()));
        let props = declarations(inside);
        if props.any() {
            selectors.split(',').map(str::trim).filter(|s| of_elements(s)).for_each(|s| out.add(s, props));
        }
    });
    out
}

fn strip_comments(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find("/*") {
        out.push_str(&rest[..i]);
        rest = rest[i + 2..].find("*/").map(|j| &rest[i + 2 + j + 2..]).unwrap_or("");
    }
    out.push_str(rest);
    out
}

/// The inside of the block that `s` begins in, and what comes after the '}' that ends it.
fn block(s: &str) -> (&str, &str) {
    let mut depth = 1;
    for (i, c) in s.match_indices(['{', '}']) {
        depth = if c == "{" { depth + 1 } else { depth - 1 };
        if depth == 0 {
            return (&s[..i], &s[i + 1..]);
        }
    }
    (s, "")
}

/// Each style rule of a sheet, as (selector, declarations), in order. At-rules without a block
/// (@import, @charset, @namespace) are skipped. The rules inside a group that applies to a screen
/// (`@media`, `@supports`) are read as if they stood outside it: groups can be nested to any
/// depth, so this neither recurses into one nor looks for its end.
fn each_rule<'a>(s: &'a str, f: &mut impl FnMut(&'a str, &'a str)) {
    let (mut rest, mut groups) = (s.trim_start(), 0);
    loop {
        let at_rule = rest.starts_with('@');
        let ends = |c: char| c == '{' || (c == ';' && at_rule) || (c == '}' && groups > 0);
        let Some(end) = rest.find(ends) else { return };
        let (prelude, mut after) = (rest[..end].trim(), &rest[end + 1..]);
        match (rest.as_bytes()[end], prelude.strip_prefix('@')) {
            (b'}', _) => groups -= 1,
            (b';', _) => {}
            (_, Some(name)) if group_applies(&name.to_ascii_lowercase()) => groups += 1,
            (_, name) => {
                let (inside, left) = block(after);
                after = left;
                if name.is_none() {
                    f(prelude, inside);
                }
            }
        }
        rest = after.trim_start();
    }
}

/// Whether an at-rule, given in lower case without its '@', is a group whose rules are used.
fn group_applies(rule: &str) -> bool {
    rule.strip_prefix("media").is_some_and(media_applies) || rule.starts_with("supports")
}

/// Whether a selector is about elements as they are printed: not about a pseudo-element, or about
/// what the user points at or has visited.
fn of_elements(selector: &str) -> bool {
    const NOT: &[&str] =
        &["::", ":before", ":after", ":first-letter", ":first-line", ":hover", ":focus", ":active", ":visited"];
    let selector = selector.to_ascii_lowercase();
    !selector.is_empty() && !NOT.iter().any(|p| selector.contains(p))
}

/// `@media` for screens (or all): not print, not Kindle (`amzn-kf8`, `amzn-mobi`).
fn media_applies(q: &str) -> bool {
    !(q.contains("amzn")
        || q.contains("kindle")
        || (q.contains("print") && !q.contains("screen"))
        || q.contains("speech"))
}

pub(crate) fn declarations(src: &str) -> Props {
    let mut p = Props::default();
    for d in src.split(';') {
        let Some((name, value)) = d.split_once(':') else { continue };
        let name = name.trim().to_ascii_lowercase();
        let v = value.to_ascii_lowercase().replace("!important", "");
        let v = v.trim();
        match name.as_str() {
            "display" => p.hidden = Some(v == "none"),
            "visibility" => p.hidden = Some(v == "hidden" || v == "collapse"),
            "font-style" => p.italic = Some(v.starts_with("italic") || v.starts_with("oblique")),
            "font-weight" => p.bold = weight(v),
            "font-variant" | "font-variant-caps" => p.smcp = Some(v.contains("small-caps")),
            // (drawn through all that is inside: nothing there takes it away)
            "text-decoration" | "text-decoration-line" if v.contains("line-through") => p.struck = Some(true),
            "text-align" => {
                p.align = match v {
                    "center" | "-webkit-center" => Some(1),
                    "right" | "end" => Some(2),
                    "justify" => Some(0),
                    "left" | "start" => Some(3),
                    _ => None,
                }
            }
            "list-style-type" | "list-style" => p.marks = v.split_whitespace().find_map(marks),
            "vertical-align" => {
                p.va = match v {
                    "super" | "text-top" => Some(1),
                    "sub" | "text-bottom" => Some(-1),
                    "baseline" => Some(0),
                    _ => None,
                }
            }
            "font-size" => p.size = size(v),
            "margin-top" => p.margin_top = length(v),
            "padding-top" => p.padding_top = length(v),
            "margin-bottom" => p.margin_bottom = length(v),
            "padding-bottom" => p.padding_bottom = length(v),
            "text-indent" => p.indent = length(v),
            "line-height" => p.leading = leading(v),
            "margin" => {
                (p.margin_top, p.margin_bottom) = top_bottom(v);
                p.centred = across(v).map(|x| x == "auto");
            }
            "margin-left" | "margin-right" => p.centred = Some(v == "auto"),
            "border" | "border-top" | "border-bottom" | "border-style" | "border-top-style" => {
                p.border = Some(shows(v))
            }
            "width" => p.width = v.strip_suffix('%').and_then(|x| x.trim().parse::<f32>().ok()).map(|x| x / 100.0),
            "padding" => (p.padding_top, p.padding_bottom) = top_bottom(v),
            "font" => {
                for w in v.split_whitespace() {
                    // (`size/line-height`)
                    if let Some((_, lh)) = w.split_once('/') {
                        p.leading = leading(lh);
                    }
                    match w {
                        "italic" | "oblique" => p.italic = Some(true),
                        "small-caps" => p.smcp = Some(true),
                        _ => {
                            if let Some(b) = weight(w).filter(|_| w != "normal") {
                                p.bold = Some(b);
                            }
                        }
                    }
                }
            }
            _ => {}
        }
    }
    p
}

/// A length in em: em (and rem, the text's), px and pt at a browser's 16 px; none for a
/// percentage (of a width, for a margin) or what cannot be read.
fn length(v: &str) -> Option<f32> {
    let n = |s: &str| s.trim().parse::<f32>().ok();
    if v == "0" {
        return Some(0.0);
    }
    if let Some(x) = v.strip_suffix("rem").or_else(|| v.strip_suffix("em")) {
        return n(x);
    }
    if let Some(x) = v.strip_suffix("px") {
        return n(x).map(|x| x / 16.0);
    }
    v.strip_suffix("pt").and_then(n).map(|x| x / 12.0)
}

/// A line-height as a factor of the element's size: a number, a percentage, a length in em
/// (px and pt at a browser's 16); 0 for `normal`.
fn leading(v: &str) -> Option<f32> {
    if v == "normal" {
        return Some(0.0);
    }
    if let Some(x) = v.strip_suffix('%') {
        return x.trim().parse::<f32>().ok().map(|x| x / 100.0);
    }
    v.parse::<f32>().ok().or_else(|| length(v)).filter(|x| *x > 0.0)
}

/// A margin shorthand's right side (one value: it; two or three: the second; four: the
/// second, the right).
fn across(v: &str) -> Option<&str> {
    let w: Vec<&str> = v.split_whitespace().collect();
    match w.len() {
        1 => Some(w[0]),
        2..=4 => Some(w[1]),
        _ => None,
    }
}

/// Whether a border so written draws a line: not `none`, `hidden`, or a width of nothing.
fn shows(v: &str) -> bool {
    !v.split_whitespace().any(|w| matches!(w, "none" | "hidden")) && !matches!(v, "0" | "0px" | "0em")
}

/// A shorthand's top and bottom: one or two values, the first both; three or four, the
/// first and the third.
fn top_bottom(v: &str) -> (Option<f32>, Option<f32>) {
    let w: Vec<&str> = v.split_whitespace().collect();
    match w.len() {
        1 | 2 => (length(w[0]), length(w[0])),
        3 | 4 => (length(w[0]), length(w[2])),
        _ => (None, None),
    }
}

/// A font size as a factor of the parent's: a length in em, a percentage, or a keyword
/// (the absolute ones taken against the text's, as a book's heads are).
fn size(v: &str) -> Option<f32> {
    if let Some(x) = v.strip_suffix('%') {
        return x.trim().parse::<f32>().ok().map(|x| x / 100.0);
    }
    match v {
        "xx-small" => Some(0.6),
        "x-small" => Some(0.75),
        "small" | "smaller" => Some(0.89),
        "medium" => Some(1.0),
        "large" | "larger" => Some(1.2),
        "x-large" => Some(1.5),
        "xx-large" => Some(2.0),
        "xxx-large" => Some(3.0),
        _ => length(v),
    }
}

fn weight(v: &str) -> Option<bool> {
    match v {
        "bold" | "bolder" => Some(true),
        "normal" | "lighter" => Some(false),
        _ => v.parse::<u32>().ok().map(|n| n >= 600),
    }
}

/// (ids, classes and attributes and pseudo-classes, elements), counted from the text.
fn specificity(sel: &str) -> (u16, u16, u16) {
    let (mut a, mut b, mut c) = (0, 0, 0);
    let mut chars = sel.chars().peekable();
    let mut prev_boundary = true;
    while let Some(ch) = chars.next() {
        match ch {
            '#' => a += 1,
            '.' | '[' | ':' => b += 1,
            ' ' | '>' | '+' | '~' | '(' | ')' | '*' => {}
            _ if prev_boundary && ch.is_ascii_alphabetic() => c += 1,
            _ => {}
        }
        prev_boundary = matches!(ch, ' ' | '>' | '+' | '~' | '(');
        if ch == '[' {
            for x in chars.by_ref() {
                if x == ']' {
                    break;
                }
            }
        }
    }
    (a, b, c)
}

/// The styles of a document: its sheets, and what they say of each of its elements.
#[derive(Default)]
pub(crate) struct Styles {
    sheets: Vec<Rc<Sheet>>,
    of: ById<Props>,
}

impl Styles {
    pub fn new(doc: &Html, sheets: Vec<Rc<Sheet>>) -> Styles {
        Styles { of: cascade(doc, &sheets), sheets }
    }

    /// What the styles say of an element itself, without what it inherits.
    pub fn of(&self, e: &ElementRef) -> Props {
        self.of.get(&e.id()).copied().unwrap_or_default()
    }

    /// An inherited property: that of the element, or else of the nearest one around it that has
    /// it.
    pub fn inherited<T>(&self, e: &ElementRef, property: impl Fn(Props) -> Option<T>) -> Option<T> {
        std::iter::once(*e).chain(e.ancestors().filter_map(ElementRef::wrap)).find_map(|a| property(self.of(&a)))
    }

    /// Whether the element is not shown (`display: none`, `visibility: hidden`).
    pub fn hidden(&self, e: &ElementRef) -> bool {
        self.of(e).hidden == Some(true)
    }

    /// The rules of the sheets as written, as (selector, declarations).
    pub fn written(&self) -> impl Iterator<Item = &(String, String)> {
        self.sheets.iter().flat_map(|s| &s.written)
    }
}

/// What the rules that match an element say of it, for each element that has any. Inheritance is
/// left to the caller.
fn cascade(doc: &Html, sheets: &[Rc<Sheet>]) -> ById<Props> {
    // (each rule by its place among all of them)
    let from: Vec<usize> = sheets
        .iter()
        .scan(0, |n, s| {
            *n += s.rules.len();
            Some(*n - s.rules.len())
        })
        .collect();
    let mut hits: ById<Vec<(usize, &Rule)>> = ById::default();
    for (sheet, from) in sheets.iter().zip(&from) {
        for &i in &sheet.rest {
            for el in doc.select(&sheet.rules[i].about) {
                hits.entry(el.id()).or_default().push((from + i, &sheet.rules[i]));
            }
        }
    }
    let mut out: ById<Props> = ById::default();
    for el in doc.root_element().descendent_elements() {
        let mut hit = hits.remove(&el.id()).unwrap_or_default();
        for (sheet, from) in sheets.iter().zip(&from) {
            hit.extend(sheet.about(&el).map(|i| (from + i, &sheet.rules[i])));
        }
        hit.sort_by_key(|(at, rule)| (rule.weight, *at));
        let mut p = Props::default();
        for (_, rule) in &hit {
            p.over(&rule.says);
        }
        // an element's own style attribute comes last
        if let Some(own) = el.attr("style") {
            p.over(&declarations(own));
        }
        if p.any() {
            out.insert(el.id(), p);
        }
    }
    out
}

/// A style (typeset_model::style) as an element's own declarations change it.
pub(crate) fn apply(st: u8, p: Props) -> u8 {
    use typeset_model::style::*;
    let mut st = st;
    let mut set = |on: Option<bool>, bit: u8| match on {
        Some(true) => st |= bit,
        Some(false) => st &= !bit,
        None => {}
    };
    set(p.italic, ITALIC);
    set(p.bold, BOLD);
    set(p.smcp, SMALLCAPS);
    set(p.struck, STRUCK);
    match p.va {
        Some(1) => st = (st | SUP) & !SUB,
        Some(-1) => st = (st | SUB) & !SUP,
        Some(_) => st &= !(SUP | SUB),
        None => {}
    }
    st
}

/// The markers that a word of a `list-style` stands for. None for a word that is not a type, such
/// as `inside`, and for numerals that the reader does not write.
fn marks(v: &str) -> Option<Marks> {
    Some(match v {
        "none" => Marks::None,
        "disc" | "circle" | "square" => Marks::Bullet,
        "decimal" | "decimal-leading-zero" => Marks::Number(Numerals::Decimal),
        "lower-alpha" | "lower-latin" => Marks::Number(Numerals::Letters),
        "upper-alpha" | "upper-latin" => Marks::Number(Numerals::Capitals),
        "lower-roman" => Marks::Number(Numerals::SmallRoman),
        "upper-roman" => Marks::Number(Numerals::Roman),
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_what_matters_and_skips_the_rest() {
        let s = parse_sheet(
            "@charset \"utf-8\"; /* a comment { } */ @import url(x.css);
             p.hide, .x { display: none; margin: 0 }
             span.it { font-style: italic }
             .b { font-weight: 700 } .n { font-weight: 400 }
             .sc { font-variant: small-caps }
             @media amzn-kf8 { .k { display: none } }
             @media screen { .s { display: none } }
             h1::before { content: 'x'; display: none }
             .f { font: italic bold 1em serif }
             .m { margin: 1em 0 2em }
             .c { color: red }",
        );
        let get = |sel: &str| s.rules.iter().find(|r| Selector::parse(sel).is_ok_and(|x| x == r.about)).map(|r| r.says);
        assert_eq!(get("p.hide").unwrap().hidden, Some(true));
        assert_eq!(get(".x").unwrap().hidden, Some(true));
        assert_eq!(get("span.it").unwrap().italic, Some(true));
        assert_eq!(get(".b").unwrap().bold, Some(true));
        assert_eq!(get(".n").unwrap().bold, Some(false));
        assert_eq!(get(".sc").unwrap().smcp, Some(true));
        assert!(get(".k").is_none(), "Kindle-only rules are not this reader's");
        assert_eq!(get(".s").unwrap().hidden, Some(true));
        assert!(get("h1::before").is_none());
        assert_eq!(get(".f").unwrap(), Props { italic: Some(true), bold: Some(true), ..Props::default() });
        // (the space around a chapter's head: a shorthand's top and its bottom)
        assert_eq!((get(".m").unwrap().margin_top, get(".m").unwrap().margin_bottom), (Some(1.0), Some(2.0)));
        assert!(get(".c").is_none(), "rules that change nothing here are not kept");
    }

    #[test]
    fn specificity_then_order_then_the_element_itself() {
        let doc = Html::parse_document(
            r#"<html><body><p class="a b" id="p">x</p><p class="a" style="font-style: italic">y</p></body></html>"#,
        );
        let sheet = parse_sheet(
            "p.a { font-style: italic } .a { font-style: normal } #p { display: none } .a.b { font-style: normal }",
        );
        let c = cascade(&doc, &[sheet.into()]);
        let ps: Vec<_> = doc.select(&Selector::parse("p").unwrap()).collect();
        assert_eq!(c[&ps[0].id()], Props { hidden: Some(true), italic: Some(false), ..Props::default() });
        // p.a (0,1,1) beats .a (0,1,0); the style attribute beats both
        assert_eq!(c[&ps[1].id()].italic, Some(true));
        assert_eq!(specificity("div#x .a > p:first-child[lang]"), (1, 3, 2));
    }

    #[test]
    fn a_rule_is_found_whatever_its_selector_asks_for() {
        let doc = Html::parse_document(
            r#"<html lang="en"><body><section id="s"><P class="a b">x<em class="A">y</em><i>z</i></P>
            <p epub:type="note" class="c.d">x</p><svg><linearGradient class="a"/></svg></section></body></html>"#,
        );
        let selectors = [
            "p",
            "P",
            ".a",
            ".A",
            ".a.b",
            "p.b",
            ".b.a",
            "p.a > em",
            "p>em",
            "p em + i",
            "em~i",
            "#s",
            "#s .a",
            "#s.a",
            "section#s",
            ".a:first-child",
            "p:first-child",
            ":first-child",
            "p:not(.a)",
            "[lang] i",
            "p[class]",
            "*",
            "* i",
            "*.a",
            ".c\\.d",
            "linearGradient",
            "lineargradient.a",
            ":root",
            "html p",
        ];
        for sel in selectors {
            let sheet = parse_sheet(&format!("{sel} {{ font-style: italic }}"));
            let mut found: Vec<_> = cascade(&doc, &[sheet.into()]).into_keys().collect();
            let mut are: Vec<_> = doc.select(&Selector::parse(sel).unwrap()).map(|e| e.id()).collect();
            found.sort();
            are.sort();
            assert_eq!(found, are, "{sel}");
        }
    }
}
