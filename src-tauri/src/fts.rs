//! The library's full-text index in FTS5's terms: what a book's paragraphs are indexed as,
//! and a search as its expressions. The index only narrows down where to look: find's own
//! matching (`typeset_engine::search`) says what is found.
use typeset_engine::find::fold_str;
use typeset_model::Book;

/// Text as it is indexed and looked for: folded, and each character of a script written
/// without spaces a word of its own (FTS5 takes a run of them for one word, and finds
/// a word only by its beginning).
fn words(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in fold_str(s).chars() {
        if typeset_model::unspaced(c) > 0 {
            out.extend([' ', c, ' ']);
        } else {
            out.push(c);
        }
    }
    out
}

/// Each paragraph's text for the full-text index: (section, block, text).
pub fn rows(book: &Book) -> impl Iterator<Item = (u32, u32, String)> + '_ {
    book.sections.iter().enumerate().flat_map(|(si, sec)| {
        sec.blocks
            .iter()
            .enumerate()
            .filter(|(_, b)| !b.text.is_empty())
            .map(move |(bi, b)| (si as u32, bi as u32, words(&b.text)))
    })
}

/// FTS5 expressions for a query: the phrase (its last word may be the
/// start of a longer one, as find allows), and every word anywhere in a paragraph. None
/// for a query with no words (punctuation alone): such a query finds nothing here.
pub fn queries(query: &str) -> Option<(String, String)> {
    let q = words(query);
    // FTS5's tokenizer splits at anything not a letter or digit; the exact pass afterwards
    // restores what the split loses ("don't" is "don" "t" here)
    let tokens: Vec<&str> = q.split(|c: char| !c.is_alphanumeric()).filter(|t| !t.is_empty()).collect();
    if tokens.is_empty() {
        return None;
    }
    let phrase = format!("\"{}\" *", tokens.join(" "));
    let words = tokens.iter().map(|t| format!("\"{t}\" *")).collect::<Vec<_>>().join(" AND ");
    Some((phrase, words))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_query_as_a_phrase_and_as_every_word() {
        assert_eq!(
            queries("Anarchist  po").unwrap(),
            ("\"anarchist po\" *".to_string(), "\"anarchist\" * AND \"po\" *".to_string())
        );
        assert_eq!(queries("Don’t").unwrap().0, "\"don t\" *");
        assert_eq!(queries("時習").unwrap().0, "\"時 習\" *");
        assert!(queries("— …").is_none());
    }
}
