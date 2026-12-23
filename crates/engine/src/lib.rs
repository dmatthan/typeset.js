//! The engine the reader calls, through WASM: books and fonts in memory, each book's layouts
//! kept for the setting it was last laid out at (one: a WASM engine's memory never shrinks).

pub mod anchor;
pub mod cfi;
pub mod find;

use rustc_hash::FxHashMap;
use std::cell::OnceCell;
use std::rc::Rc;
use std::sync::Arc;
pub use typeset_model::Book;
pub use typeset_press::{Params, Ruler};
/// What the importer makes of a file, as a number (`typeset_ingest::VERSION`).
pub const IMPORTER_VERSION: u32 = typeset_ingest::VERSION;
use typeset_press::hyph::Patterns;
use typeset_press::{Family, Press, SectionLayout, Typeface, Typo};

/// What the reader asks a layout for: the page geometry and the theme's type. Every field,
/// as `LayoutParams` sends it (app/src/core/types.ts): one missing, or one this does not
/// know, is an error, not a default (tests/layout_params.rs holds the two to one record).
#[derive(serde::Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    pub size: f32,
    pub measure: f32,
    pub rows: u32,
    pub head_rows: u32,
    /// Row height, px (images are fitted to whole rows).
    pub lh: f32,
    pub justify: bool,
    pub hyphenate: bool,
    pub round: bool,
    /// Glyph advances rounded to 1/60 px (Firefox; see `Typo::app_units`).
    pub app_units: bool,
    /// Families in fallback order; unknown ones are skipped, and none at all means
    /// the default.
    pub font: Vec<String>,
    /// The page's own fallback after them is a sans, not a serif.
    pub sans: bool,
    pub wght: f32,
    pub bold: f32,
    /// Letter spacing and extra word spacing, px.
    pub ls: f32,
    pub ws: f32,
    /// Further axis settings, e.g. `["SOFT", 50]`.
    pub axes: Vec<(String, f32)>,
    /// How the renderer kerns around word spaces (see `Typo::space_kern`).
    pub space_kern: u8,
    /// The renderer shapes each inline element on its own (see `Params::link_runs`).
    pub link_runs: bool,
}

fn body() -> f32 {
    typeset_press::shape::BODY_WGHT
}
fn bold() -> f32 {
    typeset_press::shape::BOLD_WGHT
}

impl Request {
    pub fn plain(size: f32, measure: f32, rows: u32) -> Request {
        Request {
            size,
            measure,
            rows,
            head_rows: 7,
            lh: size * 1.5,
            justify: true,
            hyphenate: true,
            round: false,
            app_units: false,
            font: vec![],
            sans: false,
            wght: body(),
            bold: bold(),
            ls: 0.0,
            ws: 0.0,
            axes: vec![],
            space_kern: 0,
            link_runs: false,
        }
    }

    fn typo(&self) -> Typo {
        let mut axes = [(0u32, 0.0f32); 4];
        for (slot, (t, v)) in axes.iter_mut().zip(self.axes.iter().filter(|(t, _)| t.len() == 4)) {
            let b = t.as_bytes();
            *slot = (u32::from_be_bytes([b[0], b[1], b[2], b[3]]), *v);
        }
        Typo {
            size: self.size,
            wght: self.wght,
            bold: self.bold,
            ls: self.ls,
            ws: self.ws,
            sans: self.sans,
            axes,
            round: self.round,
            app_units: self.app_units,
            space_kern: self.space_kern,
        }
    }

    fn params(&self) -> Params {
        Params {
            typo: self.typo(),
            measure: self.measure,
            rows: self.rows,
            head_rows: self.head_rows,
            lh: if self.lh > 0.0 { self.lh } else { self.size * 1.5 },
            link_runs: self.link_runs,
            justify: self.justify,
            hyphenate: self.hyphenate,
        }
    }
}

pub const DEFAULT_FAMILY: &str = "Literata";
/// The face of preformatted text.
pub const MONO_FAMILY: &str = "JetBrains Mono";

/// A book's sections as laid out for one request: another request's take their place.
struct Layouts {
    request: Request,
    sections: FxHashMap<u32, SectionLayout>,
}

impl Layouts {
    fn of(r: &Request) -> Layouts {
        Layouts { request: r.clone(), sections: FxHashMap::default() }
    }
}

pub struct Engine {
    families: FxHashMap<String, Arc<Family>>,
    /// One press per typeface (fallback chain).
    presses: FxHashMap<Vec<String>, Press>,
    books: FxHashMap<String, Book>,
    /// The characters each book is written in, found when first asked for (`letters`).
    letters: FxHashMap<String, OnceCell<Vec<char>>>,
    /// Each book's layouts, as last asked for.
    cache: FxHashMap<String, Layouts>,
    /// Folded text for find, built on a book's first search.
    finders: FxHashMap<String, find::Index>,
    /// Hyphenation patterns by language code (`typeset_press::hyph`).
    patterns: FxHashMap<&'static str, Patterns>,
    /// For text in a face of the device's own.
    ruler: Option<Rc<dyn Ruler>>,
}

impl Default for Engine {
    fn default() -> Self {
        Engine::new()
    }
}

impl Engine {
    /// An engine with no fonts: add them with [`Engine::add_font`].
    pub fn new() -> Engine {
        Engine {
            families: FxHashMap::default(),
            presses: FxHashMap::default(),
            books: FxHashMap::default(),
            letters: FxHashMap::default(),
            cache: FxHashMap::default(),
            finders: FxHashMap::default(),
            patterns: FxHashMap::default(),
            ruler: None,
        }
    }

    /// What measures text none of the theme's faces has; given before the first layout.
    pub fn set_ruler(&mut self, ruler: Rc<dyn Ruler>) {
        self.ruler = Some(ruler);
    }

    /// Adds a language's hyphenation patterns (`assets/hyph/<code>.bin`).
    pub fn add_patterns(&mut self, code: &str, bytes: Vec<u8>) -> Result<(), String> {
        let code = typeset_press::hyph::LANGS
            .iter()
            .copied()
            .find(|l| *l == code)
            .ok_or_else(|| format!("no patterns for {code}"))?;
        let pat = Patterns::new(code, bytes).ok_or("unreadable hyphenation patterns")?;
        self.patterns.insert(code, pat);
        // layouts made without them are stale
        self.cache.clear();
        Ok(())
    }

    /// The language whose patterns a book needs and the engine lacks, if any (the worker
    /// fetches them before the first layout).
    pub fn patterns_wanted(&self, id: &str) -> Option<&'static str> {
        let code = typeset_press::hyph::lang_code(&self.books.get(id)?.meta.lang)?;
        (!self.patterns.contains_key(code)).then_some(code)
    }

    /// Adds a font file to a family (created on first use).
    pub fn add_font(&mut self, family: &str, bytes: Vec<u8>) -> Result<(), String> {
        let fam = self.families.entry(family.to_string()).or_default();
        if !Arc::make_mut(fam).add(bytes) {
            return Err(format!("a font file for {family} could not be read"));
        }
        // anything set with this family is stale (an extension changes every chain it joins)
        if family.starts_with(MONO_FAMILY) || family.ends_with("~ext") {
            self.presses.clear();
        } else {
            self.presses.retain(|k, _| !k.iter().any(|f| f == family));
        }
        self.cache.clear();
        Ok(())
    }

    fn has_family(&self, family: &str) -> bool {
        self.families.get(family).is_some_and(|f| !f.files.is_empty())
    }

    /// Whether a family has small capitals of its own (else the press and the page make them
    /// from its capitals); none if the engine has not got it.
    pub fn small_caps(&self, family: &str) -> Option<bool> {
        self.families.get(family).map(|f| f.smcp())
    }

    /// The press for a request's typeface: its known families in order.
    fn press(&mut self, font: &[String]) -> Result<&mut Press, String> {
        // each family followed by its extension, if loaded: the page picks between a bundled
        // face's two files by unicode-range, which is this order (fonts.css)
        let mut chain: Vec<String> = Vec::new();
        // (a fallback face may have come with its extension alone: `font_needs`)
        for f in font {
            chain.extend([f.clone(), format!("{f}~ext")].into_iter().filter(|f| self.has_family(f)));
        }
        if chain.is_empty() {
            chain.push(DEFAULT_FAMILY.to_string());
        }
        if !self.presses.contains_key(&chain) {
            let fams = chain.iter().filter_map(|f| self.families.get(f).cloned()).collect();
            let tf = Typeface::new(fams).ok_or("no fonts are loaded")?.with_ruler(self.ruler.clone());
            let mono_ext = format!("{MONO_FAMILY}~ext");
            let mono = self.families.get(MONO_FAMILY).filter(|f| !f.files.is_empty()).and_then(|f| {
                Typeface::new([Some(f.clone()), self.families.get(&mono_ext).cloned()].into_iter().flatten().collect())
            });
            self.presses.insert(chain.clone(), Press::new(tf).with_mono(mono));
        }
        Ok(self.presses.get_mut(&chain).unwrap())
    }

    /// Reads an EPUB or text file; returns the new book's id.
    pub fn import(&mut self, bytes: &[u8], name: &str) -> Result<String, String> {
        let book = typeset_ingest::any(bytes, name).map_err(|e| e.to_string())?;
        Ok(self.insert(book))
    }

    /// Reads a file and keeps only chapters `from` to `to` (counted from 1): an extract for
    /// a page, a sample (typeset.js). Its own id, so it never stands in for the whole book.
    pub fn import_chapters(&mut self, bytes: &[u8], name: &str, from: usize, to: usize) -> Result<String, String> {
        let mut book = typeset_ingest::any(bytes, name).map_err(|e| e.to_string())?;
        book.keep_chapters(from, to)?;
        book.id = format!("{}-{from}-{to}", book.id);
        Ok(self.insert(book))
    }

    pub fn insert(&mut self, mut book: Book) -> String {
        book.repair();
        let id = book.id.clone();
        self.cache.remove(&id);
        self.finders.remove(&id);
        self.letters.insert(id.clone(), OnceCell::new());
        self.books.insert(id.clone(), book);
        id
    }

    /// Restores a book saved with [`Engine::save`].
    pub fn restore(&mut self, bytes: &[u8]) -> Result<String, String> {
        let book = Book::restore(bytes).map_err(|e| format!("a saved book is damaged ({e})"))?;
        Ok(self.insert(book))
    }

    pub fn save(&self, id: &str) -> Option<Vec<u8>> {
        self.books.get(id).and_then(Book::save)
    }

    /// The sizes the reader measured for images it draws itself (rich blocks): CSS px at
    /// their natural width. Layouts made with the old sizes are dropped.
    pub fn set_image_sizes(&mut self, id: &str, sizes: &[(u32, u32, u32)]) -> bool {
        let Some(b) = self.books.get_mut(id) else { return false };
        for &(i, w, h) in sizes {
            if let Some(img) = b.images.get_mut(i as usize) {
                (img.w, img.h) = (w, h);
            }
        }
        self.cache.remove(id);
        true
    }

    /// An image found at import (only until the book is saved and restored: the page
    /// stores image bytes itself).
    pub fn image(&self, id: &str, idx: usize) -> Option<&typeset_model::Image> {
        self.books.get(id).and_then(|b| b.images.get(idx)).filter(|i| !i.bytes.is_empty())
    }

    pub fn has(&self, id: &str) -> bool {
        self.books.contains_key(id)
    }

    pub fn book(&self, id: &str) -> Option<&Book> {
        self.books.get(id)
    }

    pub fn forget(&mut self, id: &str) {
        self.books.remove(id);
        self.cache.remove(id);
        self.finders.remove(id);
        self.letters.remove(id);
    }

    /// The book as the frontend reads it (JSON, UTF-16 offsets).
    pub fn book_json(&self, id: &str) -> Option<String> {
        let b = self.books.get(id)?;
        let mut js = typeset_model::js::to_js(b);
        js.ext = self.beyond_core(id).take(4000).collect();
        serde_json::to_string(&js).ok()
    }

    /// What a book needs beyond its theme's face, which must be loaded (with its extension,
    /// if the book wants one): its characters that face lacks, each once (the fallback faces
    /// are fetched only for these); whether any is among the core characters (else the
    /// fallbacks' extensions alone have them); and whether it has preformatted text (the
    /// monospaced face). JSON `{ "fallback": "…", "core": bool, "pre": bool }`.
    pub fn font_needs(&self, id: &str, family: &str) -> Option<String> {
        let b = self.books.get(id)?;
        let fams: Vec<&Arc<Family>> =
            [self.families.get(family), self.families.get(&format!("{family}~ext"))].into_iter().flatten().collect();
        let lacks = |c: &char| !c.is_whitespace() && !fams.iter().any(|f| f.covers(*c));
        let fallback: String = self.letters(id).iter().filter(|c| lacks(c)).take(2000).collect();
        let pre = b.sections.iter().any(|s| s.blocks.iter().any(|x| x.kind == typeset_model::Kind::Pre));
        let core = fallback.chars().any(in_core);
        serde_json::to_string(&serde_json::json!({ "fallback": fallback, "core": core, "pre": pre })).ok()
    }

    /// The book has characters beyond the bundled fonts' core files: their extensions
    /// (`Name~ext`) are wanted for it.
    pub fn ext_wanted(&self, id: &str) -> bool {
        self.beyond_core(id).next().is_some()
    }

    /// A book's characters that no core file has.
    fn beyond_core(&self, id: &str) -> impl Iterator<Item = char> {
        self.letters(id).iter().copied().filter(|&c| !in_core(c))
    }

    /// Every character of a book that is drawn, each once, in the order they come. (One reading
    /// of its text: which typefaces it needs is asked several times as it opens.)
    fn letters(&self, id: &str) -> &[char] {
        let (Some(b), Some(known)) = (self.books.get(id), self.letters.get(id)) else { return &[] };
        known.get_or_init(|| {
            // (a bit for each of the first 65,536 characters, which are nearly all there are)
            let (mut seen, mut rest) = (vec![0u64; 1024], rustc_hash::FxHashSet::default());
            let mut out = Vec::new();
            b.each_text(|t| {
                for c in t.chars() {
                    let n = c as usize;
                    let new = match seen.get_mut(n / 64) {
                        Some(bits) => {
                            let was = *bits;
                            *bits |= 1 << (n % 64);
                            *bits != was
                        }
                        None => rest.insert(c),
                    };
                    if new && !c.is_control() && !typeset_press::ignorable(c) {
                        out.push(c);
                    }
                }
            });
            out
        })
    }

    /// Finds `query` in a book. Encoded as u32s: `[total, phrase, (sec, block, s, e, near) × hits]`,
    /// offsets UTF-16 within the block.
    pub fn find(&mut self, id: &str, query: &str, limit: usize) -> Option<Vec<u32>> {
        let book = self.books.get(id)?;
        let ix = self.finders.entry(id.to_string()).or_insert_with(|| find::Index::build(book));
        let f = ix.find(query, limit);
        let mut out = Vec::with_capacity(2 + f.hits.len() * 5);
        out.extend([f.total, f.phrase as u32]);
        for h in f.hits {
            out.extend([h.sec, h.block, h.s, h.e, h.near as u32]);
        }
        Some(out)
    }

    /// Places notes on a book (see `anchor`): where each belongs now, and how it was found.
    pub fn place(&self, id: &str, anchors: &[anchor::Anchor]) -> Option<Vec<anchor::Placed>> {
        let book = self.books.get(id)?;
        let a = anchor::Anchorer::new(book);
        Some(anchors.iter().map(|x| a.place(x)).collect())
    }

    /// The CFIs of stretches of the book's text, each from a place to another (`cfi`).
    pub fn cfis(&self, id: &str, of: &[(cfi::Place, cfi::Place)]) -> Option<Vec<Option<String>>> {
        let cfis = cfi::Cfis::new(self.books.get(id)?);
        Some(of.iter().map(|&(from, to)| cfis.write(from, to)).collect())
    }

    /// The places a CFI names in the book: one, or a stretch's two ends.
    pub fn find_cfi(&self, id: &str, cfi: &str) -> Option<Vec<cfi::Spot>> {
        cfi::Cfis::new(self.books.get(id)?).read(cfi)
    }

    /// (exact, whole px, 1/60 px) widths of probe strings, for calibrating against the browser.
    pub fn probe(&mut self, r: &Request, texts: &[&str]) -> Result<Vec<(f32, f32, f32)>, String> {
        let typo = r.typo();
        Ok(self.press(&r.font)?.probe(&typo, texts))
    }

    /// Lays out the given sections (all when empty) and returns the encoded table.
    pub fn layout(&mut self, id: &str, sections: &[u32], r: &Request) -> Result<Vec<u8>, String> {
        let p = r.params();
        let missing: Vec<u32> = {
            let book = self.books.get(id).ok_or("missing book")?;
            let entry = self.cache.entry(id.to_string()).or_insert_with(|| Layouts::of(r));
            if entry.request != *r {
                *entry = Layouts::of(r);
            }
            let want: Vec<u32> =
                if sections.is_empty() { (0..book.sections.len() as u32).collect() } else { sections.to_vec() };
            want.into_iter()
                .filter(|s| (*s as usize) < book.sections.len() && !entry.sections.contains_key(s))
                .collect()
        };
        if !missing.is_empty() {
            let book = self.books.remove(id).ok_or("missing book")?;
            let hyph = typeset_press::hyph::lang_code(&book.meta.lang).and_then(|c| self.patterns.get(c)).cloned();
            let laid = self.press(&r.font).map(|press| {
                missing.iter().map(|&s| (s, press.section(&book, s as usize, &p, hyph.as_ref()))).collect::<Vec<_>>()
            });
            self.books.insert(id.to_string(), book);
            self.cache.get_mut(id).unwrap().sections.extend(laid?);
        }
        let book = &self.books[id];
        let entry = &self.cache[id];
        let want: Vec<u32> =
            if sections.is_empty() { (0..book.sections.len() as u32).collect() } else { sections.to_vec() };
        let refs: Vec<(u32, &SectionLayout)> =
            want.iter().filter_map(|s| entry.sections.get(s).map(|l| (*s, l))).collect();
        Ok(typeset_press::encode(&refs))
    }
}

/// The core files' ranges (`core-ranges.txt`, which scripts/subset-fonts.py splits the faces by).
fn core_ranges() -> &'static [(u32, u32)] {
    static R: std::sync::OnceLock<Vec<(u32, u32)>> = std::sync::OnceLock::new();
    R.get_or_init(|| {
        include_str!("../core-ranges.txt")
            .lines()
            .map(|l| l.split('#').next().unwrap_or("").trim())
            .filter(|l| !l.is_empty())
            .filter_map(|l| {
                let (a, b) = l.split_once('-').unwrap_or((l, l));
                Some((u32::from_str_radix(a, 16).ok()?, u32::from_str_radix(b, 16).ok()?))
            })
            .collect()
    })
}

fn in_core(c: char) -> bool {
    core_ranges().iter().any(|&(a, z)| (a..=z).contains(&(c as u32)))
}

#[cfg(test)]
mod cache_tests {
    use super::*;

    /// The layouts kept are those of one setting: asked for again as it was, what is there
    /// stays; asked for with anything about it changed, it is laid out again.
    #[test]
    fn layouts_are_kept_for_the_last_setting_alone() {
        let root = concat!(env!("CARGO_MANIFEST_DIR"), "/../..");
        let mut e = Engine::new();
        e.add_font("Literata", std::fs::read(format!("{root}/assets/fonts/Literata.ttf")).unwrap()).unwrap();
        let book = typeset_ingest::any(b"# One\n\nA line.\n\n# Two\n\nAnother.\n", "t.md").unwrap();
        let id = e.insert(book);
        let kept = |e: &Engine| {
            let mut k: Vec<u32> = e.cache[&id].sections.keys().copied().collect();
            k.sort();
            k
        };
        let r = Request { font: vec!["Literata".into()], ..Request::plain(19.0, 580.0, 24) };
        e.layout(&id, &[0], &r).unwrap();
        e.layout(&id, &[1], &r.clone()).unwrap();
        assert_eq!(kept(&e), [0, 1]);
        for other in [
            Request { ws: 0.5, ..r.clone() },
            Request { axes: vec![("SOFT".into(), 50.0)], ..r.clone() },
            Request { link_runs: true, ..r.clone() },
        ] {
            e.layout(&id, &[0, 1], &r).unwrap();
            e.layout(&id, &[1], &other).unwrap();
            assert_eq!(kept(&e), [1], "{other:?}");
        }
    }
}
