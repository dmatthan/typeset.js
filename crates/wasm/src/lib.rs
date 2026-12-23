//! The engine for the browser, run inside a Web Worker.

use std::rc::Rc;
use std::sync::Mutex;
use typeset_engine::{Engine as Inner, Request};
use wasm_bindgen::prelude::*;

/// The last panic's message and place. The build aborts on a panic (the instance traps,
/// and the engine object stays borrowed for good), so the worker reads this afterwards to
/// say what went wrong, then starts a new instance.
static PANIC: Mutex<String> = Mutex::new(String::new());

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_namespace = console, js_name = error)]
    fn console_error(s: &str);

    /// The page's ruler (app/src/core/ruler.ts): NaN where it cannot measure.
    pub type Ruler;
    #[wasm_bindgen(method)]
    fn width(this: &Ruler, text: &str, px: f32, wght: f32, italic: bool, sans: bool) -> f32;
}

struct Device(Ruler);
impl typeset_engine::Ruler for Device {
    fn width(&self, text: &str, px: f32, wght: f32, italic: bool, sans: bool) -> Option<f32> {
        Some(self.0.width(text, px, wght, italic, sans)).filter(|w| w.is_finite())
    }
}

/// The importer's version (`typeset_ingest::VERSION`).
#[wasm_bindgen(js_name = importerVersion)]
pub fn importer_version() -> u32 {
    typeset_engine::IMPORTER_VERSION
}

/// Records panics (see `PANIC`); called once, after the module is loaded.
#[wasm_bindgen(js_name = catchPanics)]
pub fn catch_panics() {
    std::panic::set_hook(Box::new(|info| {
        let msg = info.to_string();
        console_error(&msg);
        if let Ok(mut p) = PANIC.lock() {
            *p = msg;
        }
    }));
}

/// The message of the panic that stopped this instance, if one did.
#[wasm_bindgen(js_name = lastPanic)]
pub fn last_panic() -> String {
    PANIC.lock().map(|p| p.clone()).unwrap_or_default()
}

#[wasm_bindgen]
pub struct Engine(Inner);

#[wasm_bindgen]
impl Engine {
    #[wasm_bindgen(constructor)]
    #[expect(clippy::new_without_default, reason = "JavaScript makes an engine with `new`; a Default would go unused")]
    pub fn new() -> Engine {
        Engine(Inner::new())
    }

    /// What measures text in the device's own faces; given before the first layout.
    #[wasm_bindgen(js_name = setRuler)]
    pub fn set_ruler(&mut self, ruler: Ruler) {
        self.0.set_ruler(Rc::new(Device(ruler)));
    }

    /// Adds one font file to a family.
    #[wasm_bindgen(js_name = addFont)]
    pub fn add_font(&mut self, family: &str, bytes: Vec<u8>) -> Result<(), JsError> {
        self.0.add_font(family, bytes).map_err(|e| JsError::new(&e))
    }

    /// Adds a language's hyphenation patterns (`/hyph/<code>.bin`).
    #[wasm_bindgen(js_name = addPatterns)]
    pub fn add_patterns(&mut self, code: &str, bytes: Vec<u8>) -> Result<(), JsError> {
        self.0.add_patterns(code, bytes).map_err(|e| JsError::new(&e))
    }

    /// The language whose patterns a book needs and the engine lacks, if any.
    #[wasm_bindgen(js_name = patternsWanted)]
    pub fn patterns_wanted(&self, id: &str) -> Option<String> {
        self.0.patterns_wanted(id).map(str::to_string)
    }

    /// What a book needs beyond its theme's face (JSON; see `Engine::font_needs`).
    #[wasm_bindgen(js_name = fontNeeds)]
    pub fn font_needs(&self, id: &str, family: &str) -> Option<String> {
        self.0.font_needs(id, family)
    }

    /// The book has characters beyond the bundled faces' core files.
    #[wasm_bindgen(js_name = extWanted)]
    pub fn ext_wanted(&self, id: &str) -> bool {
        self.0.ext_wanted(id)
    }

    /// Whether a family has small capitals of its own; none if it has not been added.
    #[wasm_bindgen(js_name = smallCaps)]
    pub fn small_caps(&self, family: &str) -> Option<bool> {
        self.0.small_caps(family)
    }

    /// Reads an EPUB or text file and returns the book id.
    pub fn import(&mut self, bytes: &[u8], name: &str) -> Result<String, JsError> {
        self.0.import(bytes, name).map_err(|e| JsError::new(&e))
    }

    pub fn import_chapters(&mut self, bytes: &[u8], name: &str, from: u32, to: u32) -> Result<String, JsError> {
        self.0.import_chapters(bytes, name, from as usize, to as usize).map_err(|e| JsError::new(&e))
    }

    pub fn restore(&mut self, bytes: &[u8]) -> Result<String, JsError> {
        self.0.restore(bytes).map_err(|e| JsError::new(&e))
    }

    pub fn save(&self, id: &str) -> Option<Vec<u8>> {
        self.0.save(id)
    }

    /// Images found at import: how many, and each one's bytes and type.
    #[wasm_bindgen(js_name = imageCount)]
    pub fn image_count(&self, id: &str) -> usize {
        self.0.book(id).map(|b| b.images.len()).unwrap_or(0)
    }

    #[wasm_bindgen(js_name = imageBytes)]
    pub fn image_bytes(&self, id: &str, idx: usize) -> Option<Vec<u8>> {
        self.0.image(id, idx).map(|i| i.bytes.clone())
    }

    /// Sizes measured by the reader for rich blocks: `[index, w, h] × n`, flattened.
    #[wasm_bindgen(js_name = setImageSizes)]
    pub fn set_image_sizes(&mut self, id: &str, sizes: &[u32]) -> bool {
        let s: Vec<(u32, u32, u32)> = sizes.as_chunks::<3>().0.iter().map(|c| (c[0], c[1], c[2])).collect();
        self.0.set_image_sizes(id, &s)
    }

    #[wasm_bindgen(js_name = imageMime)]
    pub fn image_mime(&self, id: &str, idx: usize) -> Option<String> {
        self.0.image(id, idx).map(|i| i.mime.clone())
    }

    pub fn has(&self, id: &str) -> bool {
        self.0.has(id)
    }

    pub fn forget(&mut self, id: &str) {
        self.0.forget(id)
    }

    #[wasm_bindgen(js_name = bookJson)]
    pub fn book_json(&self, id: &str) -> Option<String> {
        self.0.book_json(id)
    }

    /// Find in book: `[total, phrase, (sec, block, s, e, near) × hits]`.
    pub fn find(&mut self, id: &str, query: &str, limit: usize) -> Option<Vec<u32>> {
        self.0.find(id, query, limit)
    }

    /// Places notes on a book: `anchors` and the result are JSON (see `typeset_engine::anchor`).
    pub fn place(&self, id: &str, anchors: &str) -> Result<String, JsError> {
        let a: Vec<typeset_engine::anchor::Anchor> =
            serde_json::from_str(anchors).map_err(|e| JsError::new(&e.to_string()))?;
        let p = self.0.place(id, &a).ok_or_else(|| JsError::new("missing book"))?;
        serde_json::to_string(&p).map_err(|e| JsError::new(&e.to_string()))
    }

    /// The EPUB CFIs of stretches of the text, `[[[key, offset], [key, offset]], …]`, null for
    /// each that has none; both ways JSON (see `typeset_engine::cfi`).
    pub fn cfis(&self, id: &str, of: &str) -> Result<String, JsError> {
        let of: Vec<((String, u32), (String, u32))> =
            serde_json::from_str(of).map_err(|e| JsError::new(&e.to_string()))?;
        let place = |(key, off): &(String, u32)| (u64::from_str_radix(key, 16).unwrap_or_default(), *off);
        let of: Vec<_> = of.iter().map(|(from, to)| (place(from), place(to))).collect();
        let cfis = self.0.cfis(id, &of).ok_or_else(|| JsError::new("missing book"))?;
        serde_json::to_string(&cfis).map_err(|e| JsError::new(&e.to_string()))
    }

    /// The places a CFI names, one or a stretch's two (JSON); none if it leads nowhere here.
    #[wasm_bindgen(js_name = findCfi)]
    pub fn find_cfi(&self, id: &str, cfi: &str) -> Option<String> {
        serde_json::to_string(&self.0.find_cfi(id, cfi)?).ok()
    }

    /// Exact and rounded widths of each probe string, flattened.
    /// `request` is the layout request as JSON.
    pub fn probe(&mut self, request: &str, texts: Vec<String>) -> Result<Vec<f32>, JsError> {
        let r: Request = serde_json::from_str(request).map_err(|e| JsError::new(&e.to_string()))?;
        let t: Vec<&str> = texts.iter().map(String::as_str).collect();
        Ok(self.0.probe(&r, &t).map_err(|e| JsError::new(&e))?.into_iter().flat_map(|(a, b, c)| [a, b, c]).collect())
    }

    pub fn layout(&mut self, id: &str, sections: &[u32], request: &str) -> Result<Vec<u8>, JsError> {
        let r: Request = serde_json::from_str(request).map_err(|e| JsError::new(&e.to_string()))?;
        self.0.layout(id, sections, &r).map_err(|e| JsError::new(&e))
    }
}

/// Panics, or runs out of stack, for the tests of what the page does when the engine fails: in an engine built
/// for the tests only (the `test-hooks` feature), never one that ships.
#[cfg(feature = "test-hooks")]
#[wasm_bindgen(js_name = faultForTest)]
pub fn fault_for_test(overflow: bool) {
    fn deeper(n: u64) -> u64 {
        let here = std::hint::black_box([n; 64]);
        deeper(n + 1) + here[n as usize % 64]
    }
    if overflow {
        std::hint::black_box(deeper(0));
    }
    panic!("a fault made on purpose");
}
