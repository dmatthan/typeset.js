//! A character taken apart (Unicode's compatibility decomposition: a letter and its accents, a
//! ligature's letters), for find. The browser has the tables for it, a twentieth of the
//! engine every reader would download, so in one it is asked; elsewhere a crate does it. (The two
//! differ only in characters newer than the browser.)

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
