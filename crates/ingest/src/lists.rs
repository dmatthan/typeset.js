//! What marks a list's items, as text: a bullet, or a number in the list's own numerals. Every
//! importer's lists (EPUB, Markdown, Word) are marked here.

/// The marker of every bulleted list. It stands for discs, circles and squares, and for Word's
/// bullets, which are characters of a symbol font.
pub(crate) const BULLET: &str = "•";

/// The deepest list level kept; deeper lists use this one.
pub(crate) const DEEPEST: u8 = 8;

/// How a list marks its items.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Marks {
    None,
    Bullet,
    Number(Numerals),
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Numerals {
    Decimal,
    /// a, b … z, aa
    Letters,
    Capitals,
    /// i, ii, iii
    SmallRoman,
    Roman,
}

impl Marks {
    /// Item `n`, as a browser marks it.
    pub(crate) fn of(self, n: i32) -> String {
        match self {
            Marks::None => String::new(),
            Marks::Bullet => BULLET.into(),
            Marks::Number(as_) => format!("{}.", as_.write(n)),
        }
    }
}

impl Numerals {
    /// `n` in these numerals; in figures where they have none for it (0, below it, past 3999).
    pub(crate) fn write(self, n: i32) -> String {
        match self {
            Numerals::Letters if n > 0 => letters(n),
            Numerals::Capitals if n > 0 => letters(n).to_uppercase(),
            Numerals::SmallRoman if (1..4000).contains(&n) => roman(n).to_lowercase(),
            Numerals::Roman if (1..4000).contains(&n) => roman(n),
            _ => n.to_string(),
        }
    }
}

fn letters(mut n: i32) -> String {
    let mut out = Vec::new();
    while n > 0 {
        n -= 1;
        out.push(char::from(b'a' + (n % 26) as u8));
        n /= 26;
    }
    out.iter().rev().collect()
}

fn roman(mut n: i32) -> String {
    const SIGNS: [(i32, &str); 13] = [
        (1000, "M"),
        (900, "CM"),
        (500, "D"),
        (400, "CD"),
        (100, "C"),
        (90, "XC"),
        (50, "L"),
        (40, "XL"),
        (10, "X"),
        (9, "IX"),
        (5, "V"),
        (4, "IV"),
        (1, "I"),
    ];
    let mut out = String::new();
    for (v, s) in SIGNS {
        while n >= v {
            out.push_str(s);
            n -= v;
        }
    }
    out
}

#[test]
fn numbers_in_a_lists_own_numerals() {
    let write = |as_: Numerals, ns: &[i32]| ns.iter().map(|&n| as_.write(n)).collect::<Vec<_>>().join(" ");
    assert_eq!(write(Numerals::Letters, &[1, 26, 27, 52, 53, 703]), "a z aa az ba aaa");
    assert_eq!(write(Numerals::Roman, &[1, 4, 9, 14, 40, 1999, 4000]), "I IV IX XIV XL MCMXCIX 4000");
    assert_eq!(write(Numerals::SmallRoman, &[8, 0, -2]), "viii 0 -2");
    assert_eq!(Marks::Number(Numerals::Capitals).of(3), "C.");
}
