//! The engine for the browser, which runs it in a Web Worker (app/src/core/worker.ts).

use std::rc::Rc;
use std::sync::Mutex;
use typeset_engine::{Engine as Inner, Request};
use wasm_bindgen::prelude::*;

/// The message and the place of the last panic. A panic aborts: the instance traps, and the engine
/// object stays borrowed. The worker then reads this message, reports it, and starts a new
/// instance.
static PANIC: Mutex<String> = Mutex::new(String::new());

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_namespace = console, js_name = error)]
    fn console_error(s: &str);

    /// The page's ruler (app/src/core/ruler.ts). It returns NaN where it cannot measure.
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

/// The version of the importers' output (`typeset_ingest::VERSION`).
#[wasm_bindgen(js_name = importerVersion)]
pub fn importer_version() -> u32 {
    typeset_engine::IMPORTER_VERSION
}

/// The id that the book of a file will have (`typeset_engine::book_id`), without importing the
/// file.
#[wasm_bindgen(js_name = bookId)]
pub fn book_id(bytes: &[u8], from: Option<u32>, to: Option<u32>) -> String {
    typeset_engine::book_id(bytes, from.zip(to).map(|(a, b)| (a as usize, b as usize)))
}

/// Installs a hook that logs the message of a panic and stores it in `PANIC`. Called once, after
/// the module is loaded.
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

/// The message of the panic that stopped this instance. Empty if there was none.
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

    /// Sets what measures text in the fonts of the device. It has to be set before the first
    /// layout.
    #[wasm_bindgen(js_name = setRuler)]
    pub fn set_ruler(&mut self, ruler: Ruler) {
        self.0.set_ruler(Rc::new(Device(ruler)));
    }

    /// Adds a font file to a family.
    #[wasm_bindgen(js_name = addFont)]
    pub fn add_font(&mut self, family: &str, bytes: Vec<u8>) -> Result<(), JsError> {
        self.0.add_font(family, bytes).map_err(|e| JsError::new(&e))
    }

    /// Adds the hyphenation patterns of a language (`/hyph/<code>.bin`).
    #[wasm_bindgen(js_name = addPatterns)]
    pub fn add_patterns(&mut self, code: &str, bytes: Vec<u8>) -> Result<(), JsError> {
        self.0.add_patterns(code, bytes).map_err(|e| JsError::new(&e))
    }

    /// The language code of the patterns that a book needs and the engine does not have.
    #[wasm_bindgen(js_name = patternsWanted)]
    pub fn patterns_wanted(&self, id: &str) -> Option<String> {
        self.0.patterns_wanted(id).map(str::to_string)
    }

    /// Imports a book's file, in any format that the importers know, and returns the book's id.
    pub fn import(&mut self, bytes: &[u8], name: &str) -> Result<String, JsError> {
        self.0.import(bytes, name).map_err(|e| JsError::new(&e))
    }

    /// The same, but keeps only the chapters `from` to `to`, counted from 1.
    #[wasm_bindgen(js_name = importChapters)]
    pub fn import_chapters(&mut self, bytes: &[u8], name: &str, from: u32, to: u32) -> Result<String, JsError> {
        self.0.import_chapters(bytes, name, from as usize, to as usize).map_err(|e| JsError::new(&e))
    }

    pub fn restore(&mut self, bytes: &[u8]) -> Result<String, JsError> {
        self.0.restore(bytes).map_err(|e| JsError::new(&e))
    }

    pub fn save(&self, id: &str) -> Option<Vec<u8>> {
        self.0.save(id)
    }

    /// The number of images in a book. `imageBytes` and `imageMime` return the bytes and the type
    /// of each.
    #[wasm_bindgen(js_name = imageCount)]
    pub fn image_count(&self, id: &str) -> usize {
        self.0.book(id).map(|b| b.images.len()).unwrap_or(0)
    }

    #[wasm_bindgen(js_name = imageBytes)]
    pub fn image_bytes(&self, id: &str, idx: usize) -> Option<Vec<u8>> {
        self.0.image(id, idx).map(|i| i.bytes.clone())
    }

    /// Sets the sizes of rich blocks, which the reader measures: `[index, w, h] × n`, flattened.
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

    /// Searches a book. Returns `[total, phrase, (sec, block, s, e) × hits]`.
    pub fn find(&mut self, id: &str, query: &str, limit: usize) -> Option<Vec<u32>> {
        self.0.find(id, query, limit)
    }

    /// Finds the places of highlights in a book. `anchors` and the result are JSON (see
    /// `typeset_engine::anchor`).
    pub fn place(&self, id: &str, anchors: &str) -> Result<String, JsError> {
        let a: Vec<typeset_engine::anchor::Anchor> =
            serde_json::from_str(anchors).map_err(|e| JsError::new(&e.to_string()))?;
        let p = self.0.place(id, &a).ok_or_else(|| JsError::new("no book with this id is loaded"))?;
        serde_json::to_string(&p).map_err(|e| JsError::new(&e.to_string()))
    }

    /// The EPUB CFIs of ranges of the text, or null for a range that has none. `of` is JSON,
    /// `[[[key, offset], [key, offset]], …]`, and so is the result (see `typeset_engine::cfi`).
    pub fn cfis(&self, id: &str, of: &str) -> Result<String, JsError> {
        let of: Vec<((String, u32), (String, u32))> =
            serde_json::from_str(of).map_err(|e| JsError::new(&e.to_string()))?;
        let place = |(key, off): &(String, u32)| (u64::from_str_radix(key, 16).unwrap_or_default(), *off);
        let of: Vec<_> = of.iter().map(|(from, to)| (place(from), place(to))).collect();
        let cfis = self.0.cfis(id, &of).ok_or_else(|| JsError::new("no book with this id is loaded"))?;
        serde_json::to_string(&cfis).map_err(|e| JsError::new(&e.to_string()))
    }

    /// The places that a CFI names, as JSON: one, or the two ends of a range. None if it names no
    /// place in this book.
    #[wasm_bindgen(js_name = findCfi)]
    pub fn find_cfi(&self, id: &str, cfi: &str) -> Option<String> {
        serde_json::to_string(&self.0.find_cfi(id, cfi)?).ok()
    }

    /// Three widths for each sample string, flattened: exact, on whole px, on 1/60 px. `request` is
    /// the layout request as JSON.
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

/// Panics, or overflows the stack, so that the tests can check what the page does when the engine
/// fails. Only in engines built for the tests, with the `test-hooks` feature.
#[cfg(feature = "test-hooks")]
#[wasm_bindgen(js_name = faultForTest)]
pub fn fault_for_test(overflow: bool) {
    #[allow(unconditional_recursion)] // the purpose is to run out of stack
    fn deeper(n: u64) -> u64 {
        let here = std::hint::black_box([n; 64]);
        deeper(n + 1) + here[n as usize % 64]
    }
    if overflow {
        std::hint::black_box(deeper(0));
    }
    panic!("a fault made on purpose");
}
