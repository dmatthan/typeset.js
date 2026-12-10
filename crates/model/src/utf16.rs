//! UTF-16 offsets: JavaScript indexes strings in UTF-16 units, the model in UTF-8 bytes.

/// UTF-16 length of `s`.
pub fn u16_len(s: &str) -> u32 {
    s.chars().map(|c| c.len_utf16() as u32).sum()
}

/// Maps byte offsets to UTF-16 offsets for one string. `at(b)` must be called with
/// non-decreasing `b` for O(n) total work.
pub struct U16Cursor<'a> {
    s: &'a str,
    byte: usize,
    u16: u32,
}

impl<'a> U16Cursor<'a> {
    pub fn new(s: &'a str) -> Self {
        U16Cursor { s, byte: 0, u16: 0 }
    }
    pub fn at(&mut self, b: usize) -> u32 {
        if b < self.byte {
            self.byte = 0;
            self.u16 = 0;
        }
        if self.s.is_ascii() {
            return b as u32;
        }
        self.u16 += u16_len(&self.s[self.byte..b]);
        self.byte = b;
        self.u16
    }
}
