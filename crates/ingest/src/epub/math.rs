//! A formula (MathML) in a sentence, set in its line as text: powers and indices raised and
//! lowered, single letters in italic, a fraction or a root on one line. One that stands
//! alone, or is laid out in two dimensions, is drawn instead (rich.rs).
use super::*;

/// Operators set with a space either side, between two things.
const SPACED: &str = "=≠<>≤≥≈≡∼≅∝+−±∓×÷∈∉⊂⊆∪∩∧∨→←↔⇒⇐⇔↦";

/// It is drawn, not set in a line: displayed by its author, a table inside, or alone in its
/// block. One in a table's cell stays there, as the cell's text.
pub(super) fn displayed(e: &ElementRef) -> bool {
    let is = |x: &ElementRef, n: &str| x.value().name().eq_ignore_ascii_case(n);
    let alone = || {
        let block = e.ancestors().filter_map(ElementRef::wrap).find(|a| BLOCK.contains(&a.value().name()));
        block.is_some_and(|b| {
            b.descendants()
                .filter(|n| n.value().as_text().is_some_and(|t| !t.trim().is_empty()))
                .all(|n| n.ancestors().filter_map(ElementRef::wrap).any(|a| a == *e))
        })
    };
    let in_cell = e.ancestors().filter_map(ElementRef::wrap).any(|a| is(&a, "td") || is(&a, "th"));
    !in_cell && (e.attr("display") == Some("block") || e.descendent_elements().any(|d| is(&d, "mtable")) || alone())
}

pub(super) fn text(e: ElementRef, b: &mut TextBuilder, st: u8) {
    let name = e.value().name().to_ascii_lowercase();
    let kids: Vec<ElementRef> = e.child_elements().collect();
    let words = || e.text().collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ");
    let all = |b: &mut TextBuilder| kids.iter().for_each(|&k| text(k, b, st));
    match (name.as_str(), kids.as_slice()) {
        ("mi", _) => {
            let w = words();
            let letter = w.chars().count() == 1 && e.attr("mathvariant") != Some("normal");
            b.push(&w, if letter { st ^ style::ITALIC } else { st });
        }
        ("mo", _) => operator(e, &words(), b, st),
        ("mn" | "mtext" | "ms", _) => b.push(&words(), st),
        ("msup" | "mover", [base, up]) => {
            text(*base, b, st);
            text(*up, b, st | style::SUP);
        }
        ("msub" | "munder", [base, low]) => {
            text(*base, b, st);
            text(*low, b, st | style::SUB);
        }
        ("msubsup" | "munderover", [base, low, up]) => {
            text(*base, b, st);
            text(*low, b, st | style::SUB);
            text(*up, b, st | style::SUP);
        }
        ("mfrac", [over, under]) => {
            grouped(*over, b, st);
            b.push("/", st);
            grouped(*under, b, st);
        }
        ("mroot", [of, index]) => {
            text(*index, b, st | style::SUP);
            b.push("√", st);
            grouped(*of, b, st);
        }
        ("msqrt", _) => {
            b.push(if kids.len() > 1 { "√(" } else { "√" }, st);
            all(b);
            b.push(if kids.len() > 1 { ")" } else { "" }, st);
        }
        ("mfenced", _) => {
            b.push(e.attr("open").unwrap_or("("), st);
            for (i, k) in kids.iter().enumerate() {
                if i > 0 {
                    b.push(", ", st);
                }
                text(*k, b, st);
            }
            b.push(e.attr("close").unwrap_or(")"), st);
        }
        // (the formula itself, then what annotates it: its source in TeX, say)
        ("semantics", [formula, ..]) => text(*formula, b, st),
        ("annotation" | "annotation-xml" | "mphantom", _) => {}
        _ => all(b),
    }
}

/// An operator, spaced where it stands between two things (not a sign before one); those
/// that only mean something to a machine (invisible times, function application) left out.
fn operator(e: ElementRef, w: &str, b: &mut TextBuilder, st: u8) {
    let w = if w == "-" { "−" } else { w };
    let beside = |s: Option<ElementRef>| s.is_some_and(|s| !s.value().name().eq_ignore_ascii_case("mo"));
    let before = beside(e.prev_siblings().find_map(ElementRef::wrap));
    let after = beside(e.next_siblings().find_map(ElementRef::wrap));
    if w.chars().all(|c| ('\u{2061}'..='\u{2064}').contains(&c)) {
        return;
    }
    if before && after && w.chars().all(|c| SPACED.contains(c)) {
        b.push(&format!(" {w} "), st);
    } else {
        b.push(w, st);
    }
}

/// A part of a fraction or a root, in parentheses if it is more than one thing.
fn grouped(e: ElementRef, b: &mut TextBuilder, st: u8) {
    let many = e.value().name().eq_ignore_ascii_case("mrow") && e.child_elements().count() > 1;
    b.push(if many { "(" } else { "" }, st);
    text(e, b, st);
    b.push(if many { ")" } else { "" }, st);
}
