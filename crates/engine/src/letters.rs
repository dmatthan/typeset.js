//! Compatibility decomposition of a character (Unicode's NFKD: a letter and its accents, the
//! letters of a ligature), for searching. In the browser, `String.prototype.normalize` does it,
//! because the tables would add a twentieth to the size of the engine. Other builds use a crate.
//! The two differ only in characters that are newer than the browser.

#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn apart(c: char) -> String {
    let mut out = String::new();
    unicode_normalization::char::decompose_compatible(c, |d| out.push(d));
    out
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apart(c: char) -> String {
    use wasm_bindgen::prelude::wasm_bindgen;
    #[wasm_bindgen]
    extern "C" {
        #[wasm_bindgen(js_namespace = ["String", "prototype", "normalize"], js_name = call)]
        fn normalize(text: &str, form: &str) -> String;
    }
    normalize(c.encode_utf8(&mut [0; 4]), "NFKD")
}
