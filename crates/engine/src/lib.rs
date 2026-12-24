//! The engine that the reader calls through WebAssembly. It keeps books and fonts in memory, and
//! the layouts of each book for the last request only, because the memory of a WebAssembly instance
//! never shrinks.

pub mod anchor;
pub mod cfi;
pub mod faces;
pub mod find;
mod letters;

use rustc_hash::FxHashMap;
use std::rc::Rc;
use typeset_press::hyph::Patterns;
use typeset_press::{Family, Press, SectionLayout, Typeface, Typo};

pub use typeset_model::Book;
pub use typeset_press::{Params, Ruler};

/// The version of the importers' output (`typeset_ingest::VERSION`).
pub const IMPORTER_VERSION: u32 = typeset_ingest::VERSION;

/// The id that the book of a file has, computed from the file's bytes. An extract of the chapters
/// `from` to `to` has an id of its own.
pub fn book_id(bytes: &[u8], chapters: Option<(usize, usize)>) -> String {
    let id = typeset_ingest::id_of(bytes);
    chapters.map_or(id.clone(), |(from, to)| format!("{id}-{from}-{to}"))
}

/// The parameters of a layout: the page geometry and the theme's type. The fields are those of
/// `LayoutParams` in app/src/core/types.ts, and a missing or unknown field is an error.
/// tests/layout_params.rs checks that both sides have the same fields.
#[derive(serde::Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    pub size: f32,
    pub measure: f32,
    pub rows: u32,
    pub head_rows: u32,
    /// Row height in px. An image takes a whole number of rows.
    pub lh: f32,
    pub justify: bool,
    pub hyphenate: bool,
    pub round: bool,
    /// Glyph advances are rounded to 1/60 px (Firefox; see `Typo::app_units`).
    pub app_units: bool,
    /// Font families in fallback order. Unknown ones are skipped, and if none is known the default
    /// is used.
    pub font: Vec<String>,
    /// Whether the generic font after them is sans-serif.
    pub sans: bool,
    pub wght: f32,
    pub bold: f32,
    /// Letter spacing and additional word spacing, in px.
    pub ls: f32,
    pub ws: f32,
    /// Settings of other font axes, e.g. `["SOFT", 50]`.
    pub axes: Vec<(String, f32)>,
    /// How the browser kerns around word spaces (see `Typo::space_kern`).
    pub space_kern: u8,
    /// Whether the browser shapes each inline element on its own (see `Params::link_runs`).
    pub link_runs: bool,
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
            wght: typeset_press::shape::BODY_WGHT,
            bold: typeset_press::shape::BOLD_WGHT,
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
/// The face of preformatted text and of code.
pub const MONO_FAMILY: &str = "JetBrains Mono";
/// What is added to a family's name for each of its parts, which are one file each: the core, the
/// symbols, and the other characters (app/src/core/fonts.ts).
pub const PARTS: [&str; 3] = ["", "~sym", "~ext"];

/// The sections of a book that are laid out, all for the same request.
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
    families: FxHashMap<String, Rc<Family>>,
    /// One press for each typeface (a chain of families).
    presses: FxHashMap<Vec<String>, Press>,
    books: FxHashMap<String, Book>,
    /// The layouts of each book for its last request.
    cache: FxHashMap<String, Layouts>,
    /// The folded text of each book, for searching. It is built at a book's first search.
    finders: FxHashMap<String, find::Index>,
    /// Hyphenation patterns by language code (`typeset_press::hyph`).
    patterns: FxHashMap<&'static str, Patterns>,
    /// Measures text in the fonts of the device.
    ruler: Option<Rc<dyn Ruler>>,
}

impl Default for Engine {
    fn default() -> Self {
        Engine::new()
    }
}

impl Engine {
    /// An engine without fonts. [`Engine::add_font`] adds them.
    pub fn new() -> Engine {
        Engine {
            families: FxHashMap::default(),
            presses: FxHashMap::default(),
            books: FxHashMap::default(),
            cache: FxHashMap::default(),
            finders: FxHashMap::default(),
            patterns: FxHashMap::default(),
            ruler: None,
        }
    }

    /// Sets the ruler for text that no face of the theme has. It has to be set before the first
    /// layout.
    pub fn set_ruler(&mut self, ruler: Rc<dyn Ruler>) {
        self.ruler = Some(ruler);
    }

    /// Adds the hyphenation patterns of a language (`assets/hyph/<code>.bin`).
    pub fn add_patterns(&mut self, code: &str, bytes: Vec<u8>) -> Result<(), String> {
        let code = typeset_press::hyph::LANGS
            .iter()
            .copied()
            .find(|l| *l == code)
            .ok_or_else(|| format!("no patterns for {code}"))?;
        let pat = Patterns::new(code, bytes).ok_or("unreadable hyphenation patterns")?;
        self.patterns.insert(code, pat);
        // The layouts made without the patterns are out of date.
        self.cache.clear();
        Ok(())
    }

    /// The language code of the patterns that a book needs and the engine does not have. The worker
    /// fetches them before the book's first layout.
    pub fn patterns_wanted(&self, id: &str) -> Option<&'static str> {
        let code = typeset_press::hyph::lang_code(&self.books.get(id)?.meta.lang)?;
        (!self.patterns.contains_key(code)).then_some(code)
    }

    /// Adds a font file to a family. The family is created with its first file.
    pub fn add_font(&mut self, family: &str, bytes: Vec<u8>) -> Result<(), String> {
        let fam = self.families.entry(family.to_string()).or_default();
        if !Rc::make_mut(fam).add(bytes) {
            return Err(format!("a font file for {family} could not be read"));
        }
        // Presses that use the family are out of date. A new part of a family is added to every
        // chain with that family, and every press has the monospaced face, so in these cases all
        // presses are dropped.
        if family.starts_with(MONO_FAMILY) || family.contains('~') {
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

    /// The press for a request's typeface: its known families, in order.
    fn press(&mut self, font: &[String]) -> Result<&mut Press, String> {
        // Each family is followed by its parts that are loaded. The page chooses between the files
        // of a bundled face by unicode-range, and no two of them have the same character
        // (fonts.css). Of a fallback face, only the symbols may be loaded (see `faces`).
        let parts = |f: &str| PARTS.map(|part| format!("{f}{part}")).into_iter().filter(|f| self.has_family(f));
        let mut chain: Vec<String> = font.iter().flat_map(|f| parts(f)).collect();
        if chain.is_empty() {
            chain.push(DEFAULT_FAMILY.to_string());
        }
        if !self.presses.contains_key(&chain) {
            let fams = chain.iter().filter_map(|f| self.families.get(f).cloned()).collect();
            let tf = Typeface::new(fams).ok_or("no fonts are loaded")?.with_ruler(self.ruler.clone());
            let mono = Typeface::new(parts(MONO_FAMILY).filter_map(|f| self.families.get(&f).cloned()).collect())
                .filter(|_| self.has_family(MONO_FAMILY));
            self.presses.insert(chain.clone(), Press::new(tf).with_mono(mono));
        }
        Ok(self.presses.get_mut(&chain).unwrap())
    }

    /// Imports a book's file, in any format that the importers know, and returns the book's id.
    pub fn import(&mut self, bytes: &[u8], name: &str) -> Result<String, String> {
        let book = typeset_ingest::any(bytes, name).map_err(|e| e.to_string())?;
        Ok(self.insert(book))
    }

    /// Imports a file and keeps only the chapters `from` to `to`, counted from 1. The extract has
    /// an id of its own, so that it is not taken for the whole book.
    pub fn import_chapters(&mut self, bytes: &[u8], name: &str, from: usize, to: usize) -> Result<String, String> {
        let mut book = typeset_ingest::any(bytes, name).map_err(|e| e.to_string())?;
        book.keep_chapters(from, to)?;
        book.id = book_id(bytes, Some((from, to)));
        Ok(self.insert(book))
    }

    pub fn insert(&mut self, mut book: Book) -> String {
        book.repair();
        let id = book.id.clone();
        self.cache.remove(&id);
        self.finders.remove(&id);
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

    /// Sets the sizes of rich blocks, which the reader draws itself and measures: index, width and
    /// height in CSS px, at their natural width. Layouts made with the old sizes are dropped.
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

    /// An image that was found at import. None after the book has been saved and restored, because
    /// the page stores the bytes of images itself.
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
    }

    /// The book in the form that the frontend reads: JSON, with UTF-16 offsets.
    pub fn book_json(&self, id: &str) -> Option<String> {
        let b = self.books.get(id)?;
        let mut js = typeset_model::js::to_js(b);
        js.f = faces::beside(b);
        for (to, s) in js.sections.iter_mut().zip(&b.sections) {
            to.f = faces::of_section(s);
        }
        serde_json::to_string(&js).ok()
    }

    /// Searches a book for `query`. Returns `[total, phrase, (sec, block, s, e) × hits]` as u32s,
    /// with UTF-16 offsets in the block.
    pub fn find(&mut self, id: &str, query: &str, limit: usize) -> Option<Vec<u32>> {
        let book = self.books.get(id)?;
        let ix = self.finders.entry(id.to_string()).or_insert_with(|| find::Index::build(book));
        let f = ix.find(query, limit);
        let mut out = Vec::with_capacity(2 + f.hits.len() * 4);
        out.extend([f.total, f.phrase as u32]);
        for h in f.hits {
            out.extend([h.sec, h.block, h.s, h.e]);
        }
        Some(out)
    }

    /// Finds the places of highlights in a book, and how each was found (see `anchor`).
    pub fn place(&self, id: &str, anchors: &[anchor::Anchor]) -> Option<Vec<anchor::Placed>> {
        let book = self.books.get(id)?;
        let a = anchor::Anchorer::new(book);
        Some(anchors.iter().map(|x| a.place(x)).collect())
    }

    /// The CFIs of ranges of a book's text, each given by its two ends (see `cfi`).
    pub fn cfis(&self, id: &str, of: &[(cfi::Place, cfi::Place)]) -> Option<Vec<Option<String>>> {
        let cfis = cfi::Cfis::new(self.books.get(id)?);
        Some(of.iter().map(|&(from, to)| cfis.write(from, to)).collect())
    }

    /// The places that a CFI names in a book: one, or the two ends of a range.
    pub fn find_cfi(&self, id: &str, cfi: &str) -> Option<Vec<cfi::Spot>> {
        cfi::Cfis::new(self.books.get(id)?).read(cfi)
    }

    /// The widths of sample strings (exact, on whole px, on 1/60 px), which
    /// app/src/reader/calibrate.ts compares with the browser's.
    pub fn probe(&mut self, r: &Request, texts: &[&str]) -> Result<Vec<(f32, f32, f32)>, String> {
        let typo = r.typo();
        Ok(self.press(&r.font)?.probe(&typo, texts))
    }

    /// Lays out the given sections, or all if none are given, and returns the encoded table
    /// (`typeset_press::encode`). Sections that are already laid out for the same request are not
    /// laid out again.
    pub fn layout(&mut self, id: &str, sections: &[u32], r: &Request) -> Result<Vec<u8>, String> {
        let p = r.params();
        let missing: Vec<u32> = {
            let book = self.books.get(id).ok_or("no book with this id is loaded")?;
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
            let book = self.books.remove(id).ok_or("no book with this id is loaded")?;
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

#[cfg(test)]
mod cache_tests {
    use super::*;

    /// Layouts are kept for one request. A second call with the same request adds to them, and a
    /// call with any other request replaces them.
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
