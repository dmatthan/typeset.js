//! Hyphenation with Liang's patterns, in the compact automata of the `hypher` crate (Laurenz Mädje,
//! MIT/Apache), whose algorithm is reproduced here. The crate builds every language into the
//! binary, which is 600 KB for the fifteen languages here, or 40% of the engine in WebAssembly.
//! Here the automata are data files instead (`assets/hyph/<code>.bin`), and the reader fetches only
//! the one for the book's language. scripts/hyph.mjs takes the files from a pinned version of the
//! crate.

use std::rc::Rc;

/// The patterns of one language.
#[derive(Clone)]
pub struct Patterns {
    data: Rc<[u8]>,
    /// The least number of letters after a hyphen.
    least: usize,
}

/// The languages that have patterns, by ISO 639-1 code.
pub const LANGS: &[&str] = &["en", "de", "fr", "es", "it", "pt", "nl", "sv", "da", "no", "fi", "pl", "cs", "ru", "la"];

/// The languages that need at least three letters after a hyphen, according to the authors of the
/// patterns (`hyphenmins` in hyph-utf8). The others need two. All need two before it.
const THREE: &[&str] = &["en", "pt", "cs"];

/// The patterns for a book's language, as a code in `LANGS`. `lang` may have a two-letter code or
/// either three-letter code of ISO 639-2 (deu, ger). A book that gives no language is taken to be
/// English. None if there are no patterns.
pub fn lang_code(lang: &str) -> Option<&'static str> {
    let primary = lang.split(['-', '_']).next().unwrap_or("").to_ascii_lowercase();
    let code = match primary.as_str() {
        "" | "eng" => "en",
        "deu" | "ger" => "de",
        "fra" | "fre" => "fr",
        "spa" => "es",
        "ita" => "it",
        "por" => "pt",
        "nld" | "dut" => "nl",
        "swe" => "sv",
        "dan" => "da",
        "nb" | "nn" | "nor" | "nob" | "nno" => "no",
        "fin" => "fi",
        "pol" => "pl",
        "ces" | "cze" => "cs",
        "rus" => "ru",
        "lat" => "la",
        c => c,
    };
    LANGS.iter().copied().find(|l| *l == code)
}

impl Patterns {
    /// Reads the patterns of `lang` (one of `LANGS`). None if `bytes` is another kind of file: some
    /// hosts answer with an HTML page and status 200 when a file is missing.
    pub fn new(lang: &str, bytes: Vec<u8>) -> Option<Patterns> {
        let least = if THREE.contains(&lang) { 3 } else { 2 };
        State::root(&bytes)?;
        Some(Patterns { data: bytes.into(), least })
    }

    /// Divides `word` where it may be hyphenated. The first and last pieces have at least as many
    /// letters as the language needs.
    pub fn syllables<'w>(&self, word: &'w str) -> Vec<&'w str> {
        let data = &self.data[..];
        let Some(root) = State::root(data) else { return vec![word] };
        let dotted = lowercase_and_dot(word);
        let (min_idx, max_idx) = char_to_byte_bounds(word, 2, self.least);
        let mut levels = vec![0u8; word.len().saturating_sub(1)];
        for start in 0..dotted.len() {
            if !is_char_boundary(dotted[start]) {
                continue;
            }
            let mut state = root;
            for &b in &dotted[start..] {
                let Some(next) = state.transition(b) else { break };
                state = next;
                for (offset, level) in state.levels() {
                    let split = start + offset;
                    if split >= min_idx && split <= max_idx {
                        let slot = &mut levels[split - 2];
                        *slot = (*slot).max(level);
                    }
                }
            }
        }
        // A break is allowed where the level is odd.
        let mut out = Vec::new();
        let mut from = 0;
        for (i, &l) in levels.iter().enumerate() {
            if l % 2 == 1 {
                out.push(&word[from..i + 1]);
                from = i + 1;
            }
        }
        out.push(&word[from..]);
        out
    }
}

fn lowercase_and_dot(word: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(word.len() + 2);
    out.push(b'.');
    for mut c in word.chars() {
        let mut lower = c.to_lowercase();
        if let (Some(l), None) = (lower.next(), lower.next()) {
            // Only if the lower case takes the same number of bytes, so that offsets are also valid
            // in `word`.
            if l.len_utf8() == c.len_utf8() {
                c = l;
            }
        }
        let mut buf = [0u8; 4];
        out.extend_from_slice(c.encode_utf8(&mut buf).as_bytes());
    }
    out.push(b'.');
    out
}

fn char_to_byte_bounds(word: &str, left: usize, right: usize) -> (usize, usize) {
    let min_idx = 1 + word.chars().take(left).map(char::len_utf8).sum::<usize>();
    let max_idx = 1 + word.len() - word.chars().rev().take(right).map(char::len_utf8).sum::<usize>();
    (min_idx, max_idx)
}

fn is_char_boundary(b: u8) -> bool {
    (b as i8) >= -0x40
}

/// A node of the automaton, with its levels, its transitions and their targets.
#[derive(Clone, Copy)]
struct State<'a> {
    data: &'a [u8],
    addr: usize,
    stride: usize,
    levels: &'a [u8],
    trans: &'a [u8],
    targets: &'a [u8],
}

impl<'a> State<'a> {
    /// The first node, whose address is at the start of the file.
    fn root(data: &'a [u8]) -> Option<Self> {
        Self::at(data, u32::from_be_bytes(*data.first_chunk()?) as usize)
    }

    /// The node at `addr`. None if there is no complete node, because the file is damaged or of
    /// another kind.
    fn at(data: &'a [u8], addr: usize) -> Option<Self> {
        let node = data.get(addr..)?;
        let mut pos = 0;
        let mut byte = || {
            pos += 1;
            node.get(pos - 1).copied().map(usize::from)
        };
        let head = byte()?;
        let stride = (head >> 5) & 3;
        let mut count = head & 31;
        if count == 31 {
            count = byte()?;
        }
        let mut levels: &[u8] = &[];
        if head >> 7 != 0 {
            let (high, low) = (byte()?, byte()?);
            let offset = high << 4 | low >> 4;
            levels = data.get(offset..offset + (low & 15))?;
        }
        let trans = node.get(pos..pos + count)?;
        let targets = node.get(pos + count..pos + count + stride * count)?;
        Some(Self { data, addr, stride, levels, trans, targets })
    }

    fn transition(self, b: u8) -> Option<Self> {
        let idx = self.trans.iter().position(|&x| x == b)?;
        let offset = self.stride * idx;
        let delta = from_be_bytes(&self.targets[offset..offset + self.stride]);
        Self::at(self.data, self.addr.checked_add_signed(delta)?)
    }

    fn levels(self) -> impl Iterator<Item = (usize, u8)> + 'a {
        let mut offset = 0;
        self.levels.iter().map(move |&packed| {
            offset += usize::from(packed / 10);
            (offset, packed % 10)
        })
    }
}

fn from_be_bytes(buf: &[u8]) -> isize {
    match buf.len() {
        1 => i8::from_be_bytes([buf[0]]) as isize,
        2 => i16::from_be_bytes([buf[0], buf[1]]) as isize,
        3 => ((usize::from(buf[0]) << 16 | usize::from(buf[1]) << 8 | usize::from(buf[2])) as isize) - (1 << 23),
        _ => 0,
    }
}

#[cfg(test)]
pub(crate) fn patterns(lang: &str) -> Patterns {
    let file = format!("{}/../../assets/hyph/{lang}.bin", env!("CARGO_MANIFEST_DIR"));
    Patterns::new(lang, std::fs::read(file).unwrap()).unwrap()
}
#[cfg(test)]
pub(crate) fn english() -> Patterns {
    patterns("en")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_language_by_any_of_its_codes() {
        for (lang, code) in [
            ("en-GB", Some("en")),
            ("DE_at", Some("de")),
            ("nb", Some("no")),
            ("ger", Some("de")),
            ("deu", Some("de")),
            ("fra-CA", Some("fr")),
            ("", Some("en")),
            // fil is Filipino and not Finnish, est is Estonian and not Spanish.
            ("fil", None),
            ("est", None),
            ("enm", None),
            ("ja", None),
        ] {
            assert_eq!(lang_code(lang), code, "{lang}");
        }
    }

    /// Files that are not patterns: an HTML page from the host, a truncated file, and a damaged
    /// one.
    #[test]
    fn a_file_that_is_not_patterns_is_refused_or_hyphenates_nothing_that_panics() {
        assert!(Patterns::new("en", b"<!doctype html><title>Not here</title>".to_vec()).is_none());
        let file = std::fs::read(concat!(env!("CARGO_MANIFEST_DIR"), "/../../assets/hyph/en.bin")).unwrap();
        for at in (0..file.len()).step_by(97) {
            let mut damaged = file.clone();
            damaged[at] ^= 0xff;
            for bytes in [file[..at].to_vec(), damaged] {
                if let Some(p) = Patterns::new("en", bytes) {
                    assert_eq!(p.syllables("extraordinary").concat(), "extraordinary");
                }
            }
        }
    }

    #[test]
    fn as_hypher_does() {
        let en = english();
        let h = |w: &str| en.syllables(w).join("-");
        assert_eq!(h("extensive"), "ex-ten-sive");
        assert_eq!(h("Probability"), "Prob-a-bil-ity");
        assert_eq!(h("hello"), "hello");
        assert_eq!(h("recognize"), "rec-og-nize");
        let de = patterns("de");
        assert_eq!(de.syllables("Eingabeaufforderung").join("-"), "Ein-ga-be-auf-for-de-rung");
        // German allows two letters after a hyphen, and English needs three.
        assert_eq!(de.syllables("Straße").join("-"), "Stra-ße");
        assert_eq!(h("nobody"), "no-body");
        assert_eq!(lang_code("en-GB"), Some("en"));
        assert_eq!(lang_code("nb"), Some("no"));
        assert_eq!(lang_code("ja"), None);
    }
}
