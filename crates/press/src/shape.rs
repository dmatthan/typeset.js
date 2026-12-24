//! Fonts and the measuring of text. A word is shaped once in each style and size, and its width is
//! kept.
//!
//! A theme sets type in a chain of font families. A character is set in the first family that has
//! it, as in a browser's font fallback. A family has any number of files, static or variable,
//! upright or italic, and the file for a style is chosen by the rules of CSS font matching.

use harfrust::{Direction, Feature, Font, GlyphId, Language, Script, ShapeOptions, ShapePlan, ShaperFont, Tag};
use read_fonts::TableProvider;
use rustc_hash::FxHashMap;
use std::cell::RefCell;
use std::rc::Rc;
use typeset_model::style;

/// A font file of a family.
#[derive(Clone)]
pub struct FontFile {
    font: Font,
    pub italic: bool,
    /// The range of weights: the `wght` axis of a variable font, or the one weight of a static
    /// font.
    pub wmin: f32,
    pub wmax: f32,
    /// Whether the font has small capitals (`smcp`).
    pub smcp: bool,
    /// Bit 3 of the `head` flags: the font asks for whole-pixel sizes, and FreeType draws it at
    /// them.
    pub int_ppem: bool,
}

impl FontFile {
    pub fn new(bytes: Vec<u8>) -> Option<FontFile> {
        let font = Font::new(bytes, 0)?;
        let t = font.tables();
        let os2 = t.os2().ok();
        let mut italic = os2.as_ref().is_some_and(|o| o.fs_selection().bits() & 1 != 0);
        if !italic {
            italic = t.head().ok().is_some_and(|h| h.mac_style().bits() & 2 != 0);
        }
        let weight = os2.as_ref().map(|o| o.us_weight_class() as f32).unwrap_or(400.0);
        let (mut wmin, mut wmax) = (weight, weight);
        if let Ok(fvar) = t.fvar()
            && let Ok(axes) = fvar.axes()
        {
            for a in axes {
                if a.axis_tag() == Tag::new(b"wght") {
                    wmin = a.min_value().to_f32();
                    wmax = a.max_value().to_f32();
                }
            }
        }
        let int_ppem = t.head().ok().is_some_and(|h| h.flags().bits() & 8 != 0);
        let smcp = t
            .gsub()
            .ok()
            .and_then(|g| g.feature_list().ok())
            .is_some_and(|fl| fl.feature_records().iter().any(|r| r.feature_tag() == Tag::new(b"smcp")));
        Some(FontFile { font, italic, wmin, wmax, smcp, int_ppem })
    }

    fn covers(&self, c: char) -> bool {
        self.font.charmap().map_unicode(c).is_some()
    }
}

/// A family: the files that the `@font-face` rules of one name would list.
#[derive(Default, Clone)]
pub struct Family {
    pub files: Vec<FontFile>,
}

impl Family {
    /// A family with these files. Files that cannot be read are left out.
    pub fn of(files: Vec<Vec<u8>>) -> Family {
        let mut f = Family::default();
        for b in files {
            f.add(b);
        }
        f
    }

    pub fn add(&mut self, bytes: Vec<u8>) -> bool {
        match FontFile::new(bytes) {
            Some(f) => {
                self.files.push(f);
                true
            }
            None => false,
        }
    }

    /// The file that CSS font matching takes, without font synthesis. The files of the same slant
    /// are preferred if there are any, and among those the nearest weight by the CSS rules.
    pub fn pick(&self, italic: bool, w: f32) -> Option<&FontFile> {
        let pool: Vec<&FontFile> = if self.files.iter().any(|f| f.italic == italic) {
            self.files.iter().filter(|f| f.italic == italic).collect()
        } else {
            self.files.iter().collect()
        };
        if let Some(f) = pool.iter().find(|f| f.wmin <= w && w <= f.wmax) {
            return Some(f);
        }
        let above = || pool.iter().filter(|f| f.wmin > w).min_by(|a, b| a.wmin.total_cmp(&b.wmin)).copied();
        let below = || pool.iter().filter(|f| f.wmax < w).max_by(|a, b| a.wmax.total_cmp(&b.wmax)).copied();
        if (400.0..=500.0).contains(&w) {
            let near =
                pool.iter().filter(|f| f.wmin > w && f.wmin <= 500.0).min_by(|a, b| a.wmin.total_cmp(&b.wmin)).copied();
            near.or_else(below).or_else(above)
        } else if w < 400.0 {
            below().or_else(above)
        } else {
            above().or_else(below)
        }
    }

    /// Whether a file of the family has `c`.
    pub fn covers(&self, c: char) -> bool {
        self.files.iter().any(|f| f.covers(c))
    }

    pub fn smcp(&self) -> bool {
        self.pick(false, 400.0).is_some_and(|f| f.smcp)
    }
}

/// Measures text that no face of the theme has the characters of (Hebrew, Arabic, Thai). A browser
/// draws it in a font of the device, whose widths only the browser can measure.
pub trait Ruler {
    /// The width in px of `text` at the size `px` and the weight `wght`, in the device's serif or
    /// sans-serif font. None if it cannot be measured.
    fn width(&self, text: &str, px: f32, wght: f32, italic: bool, sans: bool) -> Option<f32>;
}

/// The font families of a theme, in fallback order.
#[derive(Clone)]
pub struct Typeface {
    pub families: Vec<Rc<Family>>,
    /// The monospaced families, for code within a sentence. If there are none, code is measured in
    /// `families`.
    pub mono: Vec<Rc<Family>>,
    /// Measures characters that no family has. Without a ruler, they are as wide as the missing
    /// glyph of the first family, and full-width characters are one em wide.
    pub ruler: Option<Rc<dyn Ruler>>,
}

impl Typeface {
    /// A typeface of one family, without fallback (for tests and tools).
    pub fn single(files: Vec<Vec<u8>>) -> Option<Typeface> {
        Typeface::new(vec![Rc::new(Family::of(files))])
    }

    pub fn new(families: Vec<Rc<Family>>) -> Option<Typeface> {
        if families.is_empty() || families[0].files.is_empty() {
            return None;
        }
        Some(Typeface { families, mono: Vec::new(), ruler: None })
    }

    pub fn with_ruler(self, ruler: Option<Rc<dyn Ruler>>) -> Typeface {
        Typeface { ruler, ..self }
    }
}

/// The type settings of a layout. They must match the CSS with which the reader draws the text.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Typo {
    /// Size of the text in CSS px.
    pub size: f32,
    /// Weight of the text, and of bold text (`<b>`, headings).
    pub wght: f32,
    pub bold: f32,
    /// Letter spacing after every character, and additional space at every word space, in px.
    pub ls: f32,
    pub ws: f32,
    /// Whether the device's font for characters that the theme lacks is sans-serif.
    pub sans: bool,
    /// Settings of other font axes, as tag and value. An entry with tag 0 is unused.
    pub axes: [(u32, f32); 4],
    /// Glyph advances and kerning are rounded to whole px, as in browsers without subpixel
    /// positioning (Chromium on Linux).
    pub round: bool,
    /// The advance of each glyph is rounded to 1/60 px, the unit in which Firefox lays out text.
    /// Not together with `round`.
    pub app_units: bool,
    /// How the browser kerns around word spaces, in faces that kern with the space: 0 not at all, 1
    /// only between a glyph and the space after it (WebKit), 2 on both sides of the space
    /// (Chromium). app/src/reader/calibrate.ts measures it.
    pub space_kern: u8,
}

impl Typo {
    pub fn plain(size: f32, round: bool) -> Typo {
        Typo {
            size,
            wght: BODY_WGHT,
            bold: BOLD_WGHT,
            ls: 0.0,
            ws: 0.0,
            sans: false,
            axes: [(0, 0.0); 4],
            round,
            app_units: false,
            space_kern: 0,
        }
    }

    /// The size and weight at which text with these style bits is drawn.
    fn drawn(&self, bits: u8) -> (f32, f32) {
        let mut px = self.size;
        if bits & I_SCRIPT != 0 {
            px *= SCRIPT_SCALE;
        }
        let mut w = if bits & I_BOLD != 0 { self.bold } else { self.wght };
        if bits & I_SYNTH_SC != 0 {
            px *= SC_SCALE;
            w += SC_WGHT;
        }
        (px, w)
    }
}

/// Default weights, for Literata. A theme sets its own.
pub const BOLD_WGHT: f32 = 650.0;
pub const BODY_WGHT: f32 = 400.0;
/// Size of superscripts and subscripts, as a fraction of the text's. Must match the CSS.
pub const SCRIPT_SCALE: f32 = 0.7;
/// Size of code, as a fraction of the text's, because the letters of the monospaced face are
/// larger. For preformatted text it is the greatest size (pre.rs). Must match the CSS.
pub const CODE_SCALE: f32 = 0.82;
/// Small capitals in a face without `smcp` are capitals at this fraction of the size. They have
/// additional letter spacing (`SC_TRACK`, in em) and weight (`SC_WGHT`), so that their strokes
/// match the lower case. Must match the CSS.
pub const SC_SCALE: f32 = 0.78;
pub const SC_TRACK: f32 = 0.05;
pub const SC_WGHT: f32 = 30.0;

/// The optical size for a font size in CSS px. The CSS sets the same value with
/// `font-variation-settings`, and each font clamps it to its own axis.
pub fn opsz(px: f32) -> f32 {
    px.clamp(6.0, 144.0)
}

/// A length in the 26.6 fixed-point format of FreeType. A value slightly under half a px becomes
/// exactly half and is then rounded up.
fn px26(v: f32) -> f32 {
    (v * 64.0).round() / 64.0
}

/// Keeps the advance of each glyph. A variable font computes it from its variations at every call.
#[derive(Default)]
struct Advances(RefCell<FxHashMap<u32, i32>>);

impl harfrust::FontFuncs for Advances {
    fn nominal_glyphs(&self, font: &ShaperFont, glyphs: harfrust::NominalGlyphs<'_>) -> usize {
        font.default_nominal_glyphs(glyphs)
    }

    fn glyph_h_advance(&self, font: &ShaperFont, glyph: GlyphId) -> i32 {
        *self.0.borrow_mut().entry(glyph.to_u32()).or_insert_with(|| font.default_glyph_h_advance(glyph))
    }
}

struct Inst {
    font: Font,
    advances: Advances,
    plan: ShapePlan,
    plan_sc: ShapePlan,
    scale: f32,
}

/// Style bits of a font instance: italic, bold, script size, synthesised small capitals.
const I_ITALIC: u8 = 1;
const I_BOLD: u8 = 2;
const I_SCRIPT: u8 = 4;
const I_SYNTH_SC: u8 = 8;

/// Measures text at one size, and keeps the font instances and widths for it.
pub struct Measurer {
    tf: Typeface,
    pub typo: Typo,
    insts: FxHashMap<(u8, u8), Inst>,
    /// The family that sets a character, in upright and in italic text.
    cover: FxHashMap<(bool, char), u8>,
    lang: Option<Language>,
    /// Widths by style (the index) and then by text. The text itself is the key, because a hash
    /// does not identify it: in WebAssembly hashes have 32 bits, and some words of a long book have
    /// the same one.
    cache: Vec<FxHashMap<Box<str>, f32>>,
    /// The kerning between a character and the space beside it, by style (`kern`).
    kerns: FxHashMap<(char, bool, u8), f32>,
    /// Words that have been cut for the breaker (`items::push_word`).
    pub(crate) cut: crate::items::Cut,
    /// The measurer for code (`style::CODE`), made when the first code is measured.
    code: Option<Box<Measurer>>,
    buf: Option<harfrust::Buffer>,
    /// Whether small capitals are synthesised, because the first family has none.
    pub synth_sc: bool,
    pub space: f32,
    pub hyphen: f32,
}

fn features(sc: bool, spaced: bool) -> Vec<Feature> {
    let mut f = vec![Feature::new(Tag::new(b"onum"), 1, ..), Feature::new(Tag::new(b"pnum"), 1, ..)];
    if sc {
        f.push(Feature::new(Tag::new(b"smcp"), 1, ..));
        f.push(Feature::new(Tag::new(b"c2sc"), 1, ..));
    }
    // Browsers turn off optional ligatures in letter-spaced text.
    if spaced {
        f.push(Feature::new(Tag::new(b"liga"), 0, ..));
        f.push(Feature::new(Tag::new(b"clig"), 0, ..));
    }
    f
}

fn style_bits(st: u8, synth_sc: bool) -> u8 {
    let mut i = 0;
    if st & style::ITALIC != 0 {
        i |= I_ITALIC;
    }
    if st & style::BOLD != 0 {
        i |= I_BOLD;
    }
    if st & (style::SUP | style::SUB) != 0 {
        i |= I_SCRIPT;
    }
    if synth_sc && st & style::SMALLCAPS != 0 {
        i |= I_SYNTH_SC;
    }
    i
}

/// The number that stands for the system's CJK font, in which browsers set full-width characters
/// that no face of the theme has. Ideographs and kana are one em wide in it.
const SYSTEM_WIDE: u8 = 255;
/// The number that stands for the device's font for all other such characters, if there is a
/// `Ruler`.
const DEVICE: u8 = 254;

/// East Asian wide and full-width characters: ideographs, kana, Hangul and their punctuation.
fn wide(c: char) -> bool {
    matches!(c as u32,
        0x1100..=0x115F | 0x2E80..=0x303E | 0x3041..=0x33FF | 0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xA000..=0xA4CF
        | 0xAC00..=0xD7A3 | 0xF900..=0xFAFF | 0xFE30..=0xFE4F | 0xFF00..=0xFF60 | 0xFFE0..=0xFFE6 | 0x20000..=0x3FFFD)
}

/// Hangul, which in most fonts is narrower than an em (0.92 em in Noto Sans CJK).
fn hangul(c: char) -> bool {
    matches!(c as u32, 0x1100..=0x115F | 0xAC00..=0xD7A3)
}

/// Default-ignorable characters, which browsers do not draw. They include the variation selectors,
/// which choose between the forms of the character before them.
pub fn ignorable(c: char) -> bool {
    matches!(c, '\u{ad}' | '\u{34f}' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{2064}'
        | '\u{fe00}'..='\u{fe0f}' | '\u{feff}' | '\u{e0100}'..='\u{e01ef}')
}

/// Characters that a browser sets in the font of the text around them.
fn neutral(c: char) -> bool {
    matches!(c, ' ' | '\u{a0}' | '\u{ad}' | '\u{200b}'..='\u{200d}' | '\u{2060}' | '\u{feff}')
}

impl Measurer {
    pub fn new(tf: &Typeface, typo: Typo, lang: &str) -> Measurer {
        Measurer::build(tf.clone(), typo, lang.parse().ok())
    }

    /// A measurer with the same faces and settings at another size.
    pub fn at_size(&self, size: f32) -> Measurer {
        Measurer::build(self.tf.clone(), Typo { size, ..self.typo }, self.lang.clone())
    }

    fn build(tf: Typeface, typo: Typo, lang: Option<Language>) -> Measurer {
        let synth_sc = !tf.families[0].smcp();
        let mut m = Measurer {
            tf,
            typo,
            insts: FxHashMap::default(),
            cover: FxHashMap::default(),
            lang,
            cache: Vec::new(),
            kerns: FxHashMap::default(),
            cut: Vec::new(),
            code: None,
            buf: Some(harfrust::Buffer::new()),
            synth_sc,
            space: 0.0,
            hyphen: 0.0,
        };
        m.space = m.width(" ", 0);
        m.hyphen = m.width("-", 0);
        m
    }

    /// The bytes of text measured so far.
    #[cfg(test)]
    pub(crate) fn measured(&self) -> usize {
        self.cache.iter().flat_map(|c| c.keys()).map(|k| k.len()).sum()
    }

    fn inst(&mut self, fam: u8, bits: u8) -> &Inst {
        let (tf, typo, lang) = (&self.tf, &self.typo, &self.lang);
        self.insts.entry((fam, bits)).or_insert_with(|| {
            let (mut px, w) = typo.drawn(bits);
            let family = &tf.families[fam as usize];
            let file =
                family.pick(bits & I_ITALIC != 0, w).or_else(|| family.files.first()).expect("a family with no files");
            let mut vars: Vec<(Tag, f32)> =
                vec![(Tag::new(b"opsz"), opsz(px)), (Tag::new(b"wght"), w.clamp(file.wmin, file.wmax))];
            for &(t, v) in &typo.axes {
                if t != 0 {
                    vars.push((Tag::from_u32(t), v));
                }
            }
            let font = file.font.instance_builder().variations(vars).build();
            // A browser that rounds advances draws a font that asks for whole-pixel sizes at such a
            // size (FreeType), and its advances are those of that size.
            if typo.round && file.int_ppem {
                px = px.round().max(1.0);
            }
            let spaced = typo.ls != 0.0;
            let plan = ShapePlan::new(
                &font,
                Direction::LeftToRight,
                Some(Script::LATIN),
                lang.as_ref(),
                &features(false, spaced),
            );
            let plan_sc = ShapePlan::new(
                &font,
                Direction::LeftToRight,
                Some(Script::LATIN),
                lang.as_ref(),
                &features(true, spaced),
            );
            let scale = px / font.units_per_em() as f32;
            Inst { font, advances: Advances::default(), plan, plan_sc, scale }
        })
    }

    /// The family that sets `c`: the first whose file for this style has it. If none has,
    /// `SYSTEM_WIDE`, `DEVICE`, or the first family with its missing glyph.
    fn family_for(&mut self, italic: bool, c: char) -> u8 {
        if let Some(&f) = self.cover.get(&(italic, c)) {
            return f;
        }
        let w = self.typo.wght;
        let f = match self.tf.families.iter().position(|fam| fam.pick(italic, w).is_some_and(|f| f.covers(c))) {
            Some(i) => i as u8,
            // A full-width character is set in the system's CJK font. Hangul is measured by the
            // ruler if there is one.
            None if wide(c) && !(hangul(c) && self.tf.ruler.is_some()) => SYSTEM_WIDE,
            None if self.tf.ruler.is_some() => DEVICE,
            None => 0,
        };
        self.cover.insert((italic, c), f);
        f
    }

    /// The width of `text` in the style `st`, in px, with letter and word spacing.
    pub fn width(&mut self, text: &str, st: u8) -> f32 {
        if text.is_empty() {
            return 0.0;
        }
        if st & style::CODE != 0 {
            // Code is upright and has no small capitals, as in `styled` in
            // app/src/reader/render.ts.
            return self.code().width(text, st & (style::BOLD | style::SUP | style::SUB));
        }
        if let Some(&w) = self.cache.get(st as usize).and_then(|widths| widths.get(text)) {
            return w;
        }
        let w = self.measure(text, st);
        if self.cache.len() <= st as usize {
            self.cache.resize_with(st as usize + 1, FxHashMap::default);
        }
        self.cache[st as usize].insert(text.into(), w);
        w
    }

    /// The measurer for code: the monospaced families, then the theme's for characters that they
    /// lack.
    fn code(&mut self) -> &mut Measurer {
        self.code.get_or_insert_with(|| {
            let families = self.tf.mono.iter().chain(&self.tf.families).cloned().collect();
            let tf = Typeface { families, mono: Vec::new(), ruler: self.tf.ruler.clone() };
            Box::new(Measurer::new(&tf, Typo { size: self.typo.size * CODE_SCALE, ..self.typo }, "en"))
        })
    }

    fn measure(&mut self, text: &str, st: u8) -> f32 {
        // Characters that browsers do not draw have no width: zero-width spaces and joiners, the
        // BOM, soft hyphens at which no line ends. They are left out, or they would be shaped as
        // missing glyphs.
        let visible;
        let text = if text.chars().any(ignorable) {
            visible = text.chars().filter(|&c| !ignorable(c)).collect::<String>();
            if visible.is_empty() {
                return 0.0;
            }
            visible.as_str()
        } else {
            text
        };
        let bits = style_bits(st, self.synth_sc);
        let upper;
        let text = if bits & I_SYNTH_SC != 0 {
            upper = text.to_uppercase();
            upper.as_str()
        } else {
            text
        };
        let italic = bits & I_ITALIC != 0;
        // The text is split into runs by the family that sets each character.
        let mut w = 0.0;
        let mut clusters = 0usize;
        let mut run_start = 0usize;
        let mut run_fam: Option<u8> = None;
        for (i, c) in text.char_indices() {
            if neutral(c) && run_fam.is_some() {
                continue;
            }
            let f = self.family_for(italic, c);
            match run_fam {
                Some(rf) if rf != f => {
                    let (rw, rc) = self.shape(&text[run_start..i], rf, bits, st);
                    w += rw;
                    clusters += rc;
                    run_start = i;
                    run_fam = Some(f);
                }
                None => run_fam = Some(f),
                _ => {}
            }
        }
        let (rw, rc) = self.shape(&text[run_start..], run_fam.unwrap_or(0), bits, st);
        w += rw;
        clusters += rc;
        let mut ls = self.typo.ls;
        if bits & I_SYNTH_SC != 0 {
            ls += SC_TRACK * SC_SCALE * self.typo.size * if bits & I_SCRIPT != 0 { SCRIPT_SCALE } else { 1.0 };
        }
        let spaces = text.chars().filter(|&c| c == ' ' || c == '\u{a0}').count();
        w + ls * clusters as f32 + self.typo.ws * spaces as f32
    }

    /// The width and the number of clusters of a run of text in one family.
    fn shape(&mut self, text: &str, fam: u8, bits: u8, st: u8) -> (f32, usize) {
        let fam = if fam == DEVICE {
            let (px, w) = self.typo.drawn(bits);
            let ruler = self.tf.ruler.as_ref();
            match ruler.and_then(|r| r.width(text, px, w, bits & I_ITALIC != 0, self.typo.sans)) {
                Some(w) => return (w, text.chars().count()),
                None if text.starts_with(hangul) => SYSTEM_WIDE,
                None => 0,
            }
        } else {
            fam
        };
        if fam == SYSTEM_WIDE {
            let (px, _) = self.typo.drawn(bits);
            let em = if self.typo.round {
                px.round()
            } else if self.typo.app_units {
                (px * 60.0).round() / 60.0
            } else {
                px
            };
            let n = text.chars().count();
            return (em * n as f32, n);
        }
        let round = self.typo.round;
        let app_units = self.typo.app_units;
        let lang = self.lang.clone();
        let mut buf = self.buf.take().unwrap_or_default();
        let inst = self.inst(fam, bits);
        let sc = st & style::SMALLCAPS != 0 && bits & I_SYNTH_SC == 0;
        let shaper = ShaperFont::new(&inst.font).with_font_funcs(Some(&inst.advances));
        buf.clear();
        buf.push_str(text);
        buf.set_direction(Direction::LeftToRight);
        buf.set_script(Some(Script::LATIN));
        buf.set_language(lang);
        let plan = if sc { &inst.plan_sc } else { &inst.plan };
        let out = match harfrust::shape(&shaper, &mut buf, ShapeOptions::new().plan(Some(plan))) {
            Ok(()) => {
                let infos = buf.glyph_infos();
                let mut clusters = 0usize;
                let mut last = u32::MAX;
                for gi in infos {
                    if gi.cluster != last {
                        clusters += 1;
                        last = gi.cluster;
                    }
                }
                // The advance of the glyph in this instance and its kerning are each rounded to
                // whole px, as Chromium does on Linux.
                let w = if round {
                    let gm = inst.font.glyph_metrics();
                    let mut w = 0.0f32;
                    for (gi, gp) in infos.iter().zip(buf.glyph_positions()) {
                        let base = gm.h_advance(harfrust::GlyphId::new(gi.glyph_id));
                        w += px26(base * inst.scale).round() + ((gp.x_advance as f32 - base) * inst.scale).round();
                    }
                    w
                } else if app_units {
                    // The advance of each glyph, with its kerning, is rounded to 1/60 px, as in
                    // Firefox.
                    buf.glyph_positions().iter().map(|p| (p.x_advance as f32 * inst.scale * 60.0).round()).sum::<f32>()
                        / 60.0
                } else {
                    buf.glyph_positions().iter().map(|p| p.x_advance as f32).sum::<f32>() * inst.scale
                };
                (w, clusters)
            }
            Err(_) => (0.0, 0),
        };
        self.buf = Some(buf);
        out
    }

    /// Whether the character is set in the system's CJK font. The width of a space after it is then
    /// not known.
    pub fn system_set(&mut self, c: char, italic: bool) -> bool {
        self.family_for(italic, c) == SYSTEM_WIDE
    }

    /// The kerning across a word space: between the character before it and the space, and between
    /// the space and the character after it. Each counts only if the character and the space have
    /// the same style, because browsers shape each style run on its own. It is zero in faces that
    /// do not kern with the space.
    pub fn space_kern(&mut self, lc: char, sl: u8, ss: u8, rc: char, sr: u8) -> f32 {
        let mode = self.typo.space_kern;
        if mode == 0 {
            return 0.0;
        }
        let before = if sl == ss { self.kern(lc, false, sl) } else { 0.0 };
        let after = if mode == 2 && ss == sr { self.kern(rc, true, sr) } else { 0.0 };
        before + after
    }

    /// The kerning between `c` and the space before it, if `after` is set, or the space after it.
    fn kern(&mut self, c: char, after: bool, st: u8) -> f32 {
        if let Some(&k) = self.kerns.get(&(c, after, st)) {
            return k;
        }
        let mut buf = [0; 4];
        let one: &str = c.encode_utf8(&mut buf);
        let (l, r) = if after { (" ", one) } else { (one, " ") };
        let k = self.width(&format!("{l}{r}"), st) - self.width(l, st) - self.width(r, st);
        self.kerns.insert((c, after, st), k);
        k
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(n: &str) -> Vec<u8> {
        std::fs::read(format!("{}/../../assets/fonts/{n}", env!("CARGO_MANIFEST_DIR"))).unwrap()
    }
    fn fam(files: &[&str]) -> Rc<Family> {
        Rc::new(Family::of(files.iter().map(|f| read(f)).collect()))
    }

    #[test]
    fn static_family_matches_like_css() {
        let f = fam(&[
            "Charis-Regular.ttf",
            "Charis-Medium.ttf",
            "Charis-SemiBold.ttf",
            "Charis-Bold.ttf",
            "Charis-Italic.ttf",
        ]);
        let w = |it: bool, w: f32| f.pick(it, w).map(|x| (x.wmin, x.italic)).unwrap();
        assert_eq!(w(false, 400.0), (400.0, false));
        assert_eq!(w(false, 450.0), (500.0, false)); // 400 to 500: first the nearest heavier weight up to 500
        assert_eq!(w(false, 650.0), (700.0, false)); // above 500: heavier weights first
        assert_eq!(w(false, 350.0), (400.0, false)); // below 400: lighter weights first, then heavier
        assert_eq!(w(true, 700.0), (400.0, true)); // italic text stays with the italic files
        assert!(f.smcp());
    }

    #[test]
    fn fallback_sets_missing_characters_in_the_next_family() {
        // The bundled faces are divided into parts, which are chained in the order in which the
        // page chooses between them. Literata's Cyrillic is in its last part.
        let tf = Typeface::new(vec![
            fam(&["Newsreader.ttf"]),
            fam(&["Newsreader.sym.ttf"]),
            fam(&["Literata.ttf"]),
            fam(&["Literata.ext.ttf"]),
        ])
        .unwrap();
        let mut m = Measurer::new(&tf, Typo::plain(20.0, false), "en");
        assert_eq!(m.family_for(false, 'a'), 0);
        assert_eq!(m.family_for(false, 'Ж'), 3);
        let lit = Typeface::new(vec![fam(&["Literata.ttf"]), fam(&["Literata.ext.ttf"])]).unwrap();
        let mut l = Measurer::new(&lit, Typo::plain(20.0, false), "en");
        // Cyrillic is measured in Literata in both.
        assert!((m.width("Жизнь", 0) - l.width("Жизнь", 0)).abs() < 0.01);
        assert!((m.width("Kiev", 0) - l.width("Kiev", 0)).abs() > 0.1);
        // Newsreader kerns across the space, but only if the browser does.
        assert_eq!(m.space_kern('T', 0, 0, 'A', 0), 0.0);
        let mut k = Measurer::new(&tf, Typo { space_kern: 2, ..Typo::plain(20.0, false) }, "en");
        let mut k1 = Measurer::new(&tf, Typo { space_kern: 1, ..Typo::plain(20.0, false) }, "en");
        assert!(k.space_kern('T', 0, 0, 'A', 0) < -1.0);
        assert!(
            k1.space_kern('T', 0, 0, 'A', 0) > k.space_kern('T', 0, 0, 'A', 0)
                && k1.space_kern('T', 0, 0, 'A', 0) < -0.4
        );
        assert_eq!(l.space_kern('T', 0, 0, 'A', 0), 0.0);
    }

    #[test]
    fn what_no_face_has_is_measured_on_the_device_a_word_at_a_time() {
        /// A ruler with letters 10 px wide, or 15 px in bold. It records each call, and returns
        /// None if its second field is true.
        #[derive(Default)]
        struct Tens(std::cell::RefCell<Vec<String>>, bool);
        impl Ruler for Tens {
            fn width(&self, text: &str, px: f32, wght: f32, italic: bool, sans: bool) -> Option<f32> {
                self.0.borrow_mut().push(format!("{text} {px} {wght} {italic} {sans}"));
                (!self.1).then(|| text.chars().count() as f32 * if wght > 500.0 { 15.0 } else { 10.0 })
            }
        }
        let tf = Typeface::new(vec![fam(&["Literata.ttf"])]).unwrap();
        let on = |r: Rc<Tens>| Measurer::new(&tf.clone().with_ruler(Some(r)), Typo::plain(20.0, false), "he");
        let mut plain = Measurer::new(&tf, Typo::plain(20.0, false), "he");
        let ruler = Rc::new(Tens::default());
        let mut m = on(ruler.clone());
        assert_eq!((m.width("שלום", 0), m.width("שלום", 0), m.width("שלום", style::BOLD)), (40.0, 40.0, 60.0));
        assert_eq!(m.width("של", style::ITALIC | style::SUP), 20.0);
        assert_eq!(*ruler.0.borrow(), ["שלום 20 400 false false", "שלום 20 650 false false", "של 14 400 true false"]);
        // Characters that the theme's face has are measured in it, also next to others.
        assert_eq!(m.width("office", 0), plain.width("office", 0));
        assert!((m.width("של12", 0) - 20.0 - plain.width("12", 0)).abs() < 0.01);
        // Letter spacing is added as in other text.
        let spaced = Typo { ls: 1.0, ..Typo::plain(20.0, false) };
        assert_eq!(Measurer::new(&tf.clone().with_ruler(Some(ruler)), spaced, "he").width("של", 0), 22.0);
        // Hangul is measured by the ruler, and is one em wide if the ruler returns None.
        assert_eq!(on(Rc::new(Tens::default())).width("이야기", 0), 30.0);
        assert_eq!(on(Rc::new(Tens(Default::default(), true))).width("이야기", 0), 60.0);
        assert_eq!(plain.width("이야기", 0), 60.0);
        // A ruler that returns None is the same as no ruler.
        assert_eq!(on(Rc::new(Tens(Default::default(), true))).width("שלום", 0), plain.width("שלום", 0));
    }

    /// Code within a sentence: all characters of the monospaced face have the same width at the
    /// size of code, also in italic. Struck-through text is as wide as without the stroke.
    #[test]
    fn code_is_measured_in_the_monospaced_face() {
        let mut tf = Typeface::single(vec![read("Literata.ttf"), read("Literata-Italic.ttf")]).unwrap();
        let plain = Typo::plain(20.0, false);
        let as_text = Measurer::new(&tf, plain, "en").width("will", style::CODE);
        tf.mono = Typeface::single(vec![read("JetBrainsMono.ttf")]).unwrap().families;
        let mut m = Measurer::new(&tf, plain, "en");
        let one = 0.6 * 20.0 * CODE_SCALE;
        let will = m.width("will", style::CODE);
        assert!((will - 4.0 * one).abs() < 0.01 && as_text < will, "{will}, {as_text} as text, {one} each");
        let italic = style::CODE | style::ITALIC | style::SMALLCAPS;
        assert_eq!(m.width("MiWl", italic), m.width("will", style::CODE));
        assert!((m.width("ab", style::CODE | style::SUP) - 2.0 * one * SCRIPT_SCALE).abs() < 0.01);
        assert_eq!(m.width("struck", style::STRUCK | style::ITALIC), m.width("struck", style::ITALIC));
    }

    #[test]
    fn spacing_and_synthesised_small_caps() {
        let tf = Typeface::single(vec![read("Fraunces.ttf")]).unwrap();
        let mut a = Measurer::new(&tf, Typo::plain(20.0, false), "en");
        let mut b = Measurer::new(&tf, Typo { ls: 1.0, ws: 3.0, ..Typo::plain(20.0, false) }, "en");
        // Every character gets the letter spacing. Ligatures are off in spaced text.
        let plain: f32 = "office".chars().map(|c| a.width(&c.to_string(), 0)).sum();
        assert!((b.width("office", 0) - (plain + 6.0)).abs() < 0.6, "{} vs {}", b.width("office", 0), plain + 6.0);
        assert!((b.space - (a.space + 4.0)).abs() < 0.01);
        assert!(a.synth_sc);
        // Synthesised small capitals are capitals at 0.78 of the size, with additional letter
        // spacing.
        let sc = a.width("Paris", style::SMALLCAPS);
        assert!(sc > a.width("Paris", 0) && sc < a.width("PARIS", 0) * 1.1, "{sc}");
        // Characters that browsers do not draw have no width.
        assert_eq!(a.width("stone\u{feff}", 0), a.width("stone", 0));
        assert_eq!(a.width("\u{2060}\u{200b}", 0), 0.0);
    }
}

/// Measures preformatted text in the monospaced face. It keeps one measurer for each size.
#[derive(Default)]
pub struct Mono {
    tf: Option<Typeface>,
    sizes: FxHashMap<(u32, bool, bool), Measurer>,
}

impl Mono {
    pub fn new(tf: Option<Typeface>) -> Mono {
        Mono { tf, sizes: FxHashMap::default() }
    }

    /// The width of `text` at `size`. None if there is no monospaced face, and the theme's face is
    /// then used.
    pub fn width(&mut self, size: f32, round: bool, app_units: bool, text: &str) -> Option<f32> {
        let tf = self.tf.as_ref()?;
        let m = self
            .sizes
            .entry((size.to_bits(), round, app_units))
            .or_insert_with(|| Measurer::new(tf, Typo { app_units, ..Typo::plain(size, round) }, "en"));
        Some(m.width(text, 0))
    }
}
