//! The importers' toolkit: a block's text and style runs built from styled pieces, a
//! style added over a range, and a chapter's opening words set in small capitals.

use typeset_model::{Block, Kind, Run, style};

/// Builds block text and runs from styled pieces, merging neighbours with one style
/// and collapsing whitespace the way HTML does.
#[derive(Default, Clone)]
pub(crate) struct TextBuilder {
    text: String,
    runs: Vec<Run>,
    pending_space: bool,
    /// Links recorded while building: byte range and a payload the importer reads back.
    pub links: Vec<(u32, u32, String)>,
    /// A link being built: where it starts (once its first text arrives) and its payload.
    open_link: Option<(Option<u32>, String)>,
}

impl TextBuilder {
    pub fn new() -> Self {
        Self::default()
    }

    /// Appends text, collapsing whitespace as HTML does: only ASCII whitespace collapses.
    /// Non-breaking, thin and other typographic spaces are text and are kept. A space held
    /// between two zero-width no-break spaces (Standard Ebooks' "word&#xFEFF; &#xFEFF;…") is
    /// a non-breaking space; other U+FEFF (a deprecated joiner, never drawn) is dropped.
    pub fn push(&mut self, s: &str, style: u8) {
        let normalised;
        let s = if s.contains('\u{feff}') {
            normalised = s.replace("\u{feff} \u{feff}", "\u{a0}").replace('\u{feff}', "");
            normalised.as_str()
        } else {
            s
        };
        for (i, piece) in s.split([' ', '\t', '\n', '\r', '\x0c']).enumerate() {
            if i > 0 {
                self.pending_space = true;
            }
            if piece.is_empty() {
                continue;
            }
            if self.pending_space && !self.text.is_empty() && !self.text.ends_with(['\n', '\t']) {
                self.raw(" ", 0);
            }
            self.pending_space = false;
            self.raw(piece, style);
        }
    }

    /// Appends text built elsewhere (a table cell), its runs and links shifted along.
    pub fn append(&mut self, text: &str, runs: &[Run], links: &[(u32, u32, String)]) {
        let base = self.text.len() as u32;
        self.text.push_str(text);
        self.runs.extend(runs.iter().map(|r| Run { start: r.start + base, end: r.end + base, style: r.style }));
        self.links.extend(links.iter().map(|(s, e, p)| (s + base, e + base, p.clone())));
        self.pending_space = false;
    }

    /// The boundary between two table cells (a tab; see `Kind::Table`).
    pub fn cell(&mut self) {
        while self.text.ends_with(' ') {
            self.text.pop();
        }
        let len = self.text.len() as u32;
        for r in self.runs.iter_mut() {
            r.end = r.end.min(len);
        }
        self.runs.retain(|r| r.start < r.end);
        self.text.push('\t');
        self.pending_space = false;
    }

    /// A hard line break (verse lines, <br>).
    pub fn newline(&mut self) {
        while self.text.ends_with(' ') {
            self.text.pop();
            if let Some(r) = self.runs.last_mut()
                && r.end as usize > self.text.len()
            {
                r.end = self.text.len() as u32;
            }
        }
        if !self.text.is_empty() && !self.text.ends_with('\n') {
            self.text.push('\n');
        }
        self.pending_space = false;
    }

    /// Starts a link over the text pushed until `end_link`.
    pub fn begin_link(&mut self, payload: String) {
        self.open_link = Some((None, payload));
    }

    pub fn end_link(&mut self) {
        if let Some((Some(s), payload)) = self.open_link.take() {
            let e = self.text.trim_end_matches([' ', '\n']).len() as u32;
            if e > s {
                self.links.push((s, e, payload));
            }
        }
    }

    /// The text so far.
    pub fn text(&self) -> &str {
        &self.text
    }

    fn raw(&mut self, s: &str, style: u8) {
        let start = self.text.len() as u32;
        // a link starts at its first text, not at the space set before it
        if let Some((st @ None, _)) = self.open_link.as_mut()
            && s != " "
        {
            *st = Some(start);
        }
        self.text.push_str(s);
        let end = self.text.len() as u32;
        if style == 0 {
            return;
        }
        if let Some(r) = self.runs.last_mut() {
            if r.style == style && r.end == start {
                r.end = end;
                return;
            }
            // a space between two runs of one style joins them
            if r.style == style && r.end + 1 == start && &self.text[r.end as usize..start as usize] == " " {
                r.end = end;
                return;
            }
        }
        self.runs.push(Run { start, end, style });
    }

    pub fn is_empty(&self) -> bool {
        self.text.trim().is_empty()
    }

    pub fn finish(self) -> (String, Vec<Run>) {
        let (t, r, _) = self.finish_with_links();
        (t, r)
    }

    pub fn finish_with_links(mut self) -> (String, Vec<Run>, Vec<(u32, u32, String)>) {
        while self.text.ends_with([' ', '\n']) {
            self.text.pop();
        }
        let len = self.text.len() as u32;
        self.runs.retain_mut(|r| {
            r.end = r.end.min(len);
            r.start < r.end
        });
        self.links.retain_mut(|l| {
            l.1 = l.1.min(len);
            l.0 < l.1
        });
        (self.text, self.runs, self.links)
    }
}

/// Adds `add` to the style of text[s..e), splitting runs as needed.
pub(crate) fn add_style(block: &mut Block, s: u32, e: u32, add: u8) {
    let mut out: Vec<Run> = Vec::with_capacity(block.runs.len() + 2);
    let mut at = s;
    for r in block.runs.drain(..) {
        if r.end <= s || r.start >= e {
            out.push(r);
            continue;
        }
        if r.start < s {
            out.push(Run { start: r.start, end: s, style: r.style });
        }
        let (a, z) = (r.start.max(s), r.end.min(e));
        if a > at {
            out.push(Run { start: at, end: a, style: add });
        }
        out.push(Run { start: a, end: z, style: r.style | add });
        at = z;
        if r.end > e {
            out.push(Run { start: e, end: r.end, style: r.style });
        }
    }
    if at < e {
        out.push(Run { start: at, end: e, style: add });
    }
    out.sort_by_key(|r| r.start);
    block.runs = out;
}

/// Marks the opening words of a chapter's first paragraph as small capitals: a run of
/// capitalised words if the text starts with one (Gutenberg's "SYME was…"), otherwise
/// the first word.
pub(crate) fn apply_lead_in(block: &mut Block) {
    if block.kind != Kind::P || block.text.is_empty() {
        return;
    }
    let t = &block.text;
    let mut i = 0;
    // skip an opening quote
    for c in t.chars() {
        if matches!(c, '“' | '‘' | '"' | '\'') {
            i += c.len_utf8();
        } else {
            break;
        }
    }
    let start = i;
    let rest = &t[start..];
    let word_end = |s: &str| {
        s.find(|c: char| c.is_whitespace() || matches!(c, ',' | '.' | ';' | ':' | '!' | '?' | '—' | '”' | '’'))
            .unwrap_or(s.len())
    };
    let mut end = start;
    let mut caps_end = start;
    let mut p = 0;
    loop {
        let w = &rest[p..];
        let we = word_end(w);
        let word = &w[..we];
        let letters = word.chars().filter(|c| c.is_alphabetic()).count();
        if letters >= 2 && word.chars().all(|c| !c.is_lowercase()) {
            caps_end = start + p + we;
            if w[we..].starts_with(' ') {
                p += we + 1;
                continue;
            }
        }
        break;
    }
    if caps_end > start {
        end = caps_end;
    } else {
        end += word_end(rest);
    }
    if end <= start {
        return;
    }
    // lowercase the shouted words: small caps of lowercase look the same and keep the
    // first capital
    if caps_end > start {
        let lead: String = {
            let seg = &block.text[start..end];
            let mut out = String::with_capacity(seg.len());
            for (wi, w) in seg.split(' ').enumerate() {
                if wi > 0 {
                    out.push(' ');
                }
                let mut cs = w.chars();
                if let Some(f) = cs.next() {
                    out.push(f);
                    out.extend(cs.flat_map(char::to_lowercase));
                }
            }
            out
        };
        if lead.len() == end - start {
            block.text.replace_range(start..end, &lead);
        }
    }
    let (s, e) = (start as u32, end as u32);
    let mut runs: Vec<Run> = Vec::with_capacity(block.runs.len() + 1);
    let mut placed = false;
    for r in block.runs.drain(..) {
        if r.end <= s {
            runs.push(r);
        } else if r.start >= e {
            if !placed {
                runs.push(Run { start: s, end: e, style: style::SMALLCAPS });
                placed = true;
            }
            runs.push(r);
        } else {
            // overlap: combine styles over the overlap, keep the rest
            if r.start < s {
                runs.push(Run { start: r.start, end: s, style: r.style });
            }
            if !placed {
                runs.push(Run { start: s, end: e, style: style::SMALLCAPS | r.style });
                placed = true;
            }
            if r.end > e {
                runs.push(Run { start: e, end: r.end, style: r.style });
            }
        }
    }
    if !placed {
        runs.push(Run { start: s, end: e, style: style::SMALLCAPS });
    }
    block.runs = runs;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builder_collapses_space_and_merges_runs() {
        let mut b = TextBuilder::new();
        b.push("  Hello\n  ", 0);
        b.push("brave", style::ITALIC);
        b.push(" ", style::ITALIC);
        b.push("new", style::ITALIC);
        b.push(" world ", 0);
        let (t, r) = b.finish();
        assert_eq!(t, "Hello brave new world");
        assert_eq!(r, vec![Run { start: 6, end: 15, style: style::ITALIC }]);
    }

    #[test]
    fn lead_in_shouted_words() {
        let mut b = Block::new(0, Kind::P, "THE suburb of Saffron Park lay".into(), vec![]);
        apply_lead_in(&mut b);
        assert_eq!(b.text, "The suburb of Saffron Park lay");
        assert_eq!(b.runs, vec![Run { start: 0, end: 3, style: style::SMALLCAPS }]);
        let mut b = Block::new(0, Kind::P, "“SYME WAS here,” he said".into(), vec![]);
        apply_lead_in(&mut b);
        assert_eq!(&b.text[b.runs[0].start as usize..b.runs[0].end as usize], "Syme Was");
    }

    #[test]
    fn typographic_spaces_are_kept() {
        let mut b = TextBuilder::new();
        b.push("Mr.\u{a0}Brooke, 10\u{2009}000 —  stone\u{feff} \u{feff}…", 0);
        let (t, _) = b.finish();
        assert_eq!(t, "Mr.\u{a0}Brooke, 10\u{2009}000 — stone\u{a0}…");
    }

    #[test]
    fn links_cover_their_text() {
        let mut b = TextBuilder::new();
        b.push("See note", 0);
        b.push(" ", 0);
        b.begin_link("x".into());
        b.push("12", style::SUP);
        b.end_link();
        b.push(" here.", 0);
        let (t, _, l) = b.finish_with_links();
        assert_eq!(&t[l[0].0 as usize..l[0].1 as usize], "12");
    }

    #[test]
    fn style_added_over_a_range() {
        let mut b = Block::new(0, Kind::P, "abcdefgh".into(), vec![Run { start: 2, end: 5, style: style::ITALIC }]);
        add_style(&mut b, 4, 7, style::SUP);
        assert_eq!(
            b.runs,
            vec![
                Run { start: 2, end: 4, style: 1 },
                Run { start: 4, end: 5, style: 9 },
                Run { start: 5, end: 7, style: 8 }
            ]
        );
    }

    #[test]
    fn lead_in_plain_word() {
        let mut b = Block::new(0, Kind::P, "Miss Brooke had".into(), vec![]);
        apply_lead_in(&mut b);
        assert_eq!(b.runs, vec![Run { start: 0, end: 4, style: style::SMALLCAPS }]);
    }
}
