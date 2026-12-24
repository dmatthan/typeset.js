//! UTF-16 offsets: JavaScript indexes strings in UTF-16 units, the model in UTF-8 bytes.

/// UTF-16 length of `s`.
pub fn u16_len(s: &str) -> u32 {
    // (a unit for each character's first byte, and another for one of four bytes)
    s.bytes().map(|b| u32::from(b & 0xc0 != 0x80) + u32::from(b >= 0xf0)).sum()
}

/// The byte `units` UTF-16 units into `s`: its end if it is not so long, and before a
/// character they end within.
pub fn byte_at(s: &str, units: u32) -> usize {
    let mut n = 0;
    let past = |c: char| {
        n += c.len_utf16() as u32;
        n > units
    };
    s.char_indices().zip(s.chars().map(past)).find(|(_, past)| *past).map_or(s.len(), |((i, _), _)| i)
}

/// Maps byte offsets to UTF-16 offsets for one string. `at(b)` must be called with
/// non-decreasing `b` for O(n) total work.
pub struct U16Cursor<'a> {
    s: &'a str,
    ascii: bool,
    byte: usize,
    u16: u32,
}

impl<'a> U16Cursor<'a> {
    pub fn new(s: &'a str) -> Self {
        U16Cursor { s, ascii: s.is_ascii(), byte: 0, u16: 0 }
    }
    pub fn at(&mut self, b: usize) -> u32 {
        if self.ascii {
            return b as u32;
        }
        if b < self.byte {
            self.byte = 0;
            self.u16 = 0;
        }
        self.u16 += u16_len(&self.s[self.byte..b]);
        self.byte = b;
        self.u16
    }
}
