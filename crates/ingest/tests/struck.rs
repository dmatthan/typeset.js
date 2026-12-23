//! Text struck through and code in a sentence, from each kind of file.
mod common;
use typeset_model::{Block, style};

/// A block's text with its struck stretches in ~, its code in `, both as they nest.
fn marked(b: &Block) -> String {
    let sign = |st: u8| {
        let struck = if st & style::STRUCK != 0 { "~" } else { "" };
        let code = if st & style::CODE != 0 { "`" } else { "" };
        (format!("{struck}{code}"), format!("{code}{struck}"))
    };
    b.spans().map(|(s, e, st)| format!("{}{}{}", sign(st).0, &b.text[s..e], sign(st).1)).collect()
}

fn read(bytes: &[u8], name: &str) -> Vec<String> {
    let b = typeset_ingest::any(bytes, name).unwrap();
    b.sections.iter().flat_map(|s| &s.blocks).map(marked).collect()
}

#[test]
fn markdown() {
    let text = "Run `cargo test` and ~~never~~ now, <s>not</s> <kbd>Ctrl</kbd>, ~~a `b` c~~.\n\n```\nlet x;\n```\n";
    assert_eq!(
        read(text.as_bytes(), "a.md"),
        ["Run `cargo test` and ~never~ now, ~not~ `Ctrl`, ~a ~~`b`~~ c~.", "let x;"]
    );
}

#[test]
fn epub_by_element_and_by_style_sheet() {
    let body = "<p>One <del>two</del> <strike>three</strike> <code>four</code> <tt>five</tt>.</p>\
                <p>As <span class=\"gone\">was <i>said</i></span> then.</p><pre><code>let x;</code></pre>";
    let css = ".gone { text-decoration: line-through } i { text-decoration: none }";
    let all = read(&common::epub_with("A Book", "One", body, Some(css), &[]), "b.epub");
    let at = all.iter().position(|t| t.starts_with("One ~")).unwrap();
    assert_eq!(all[at..], ["One ~two~ ~three~ `four` `five`.", "As ~was ~~said~ then.", "let x;"]);
}

#[test]
fn word() {
    let run =
        |props: &str, text: &str| format!("<w:r><w:rPr>{props}</w:rPr><w:t xml:space=\"preserve\">{text}</w:t></w:r>");
    let body = [
        run("", "Yes "),
        run("<w:strike/>", "no"),
        run("<w:strike w:val=\"0\"/>", " and "),
        run("<w:dstrike/><w:i/>", "never"),
    ];
    let docx = common::docx(&format!("<w:p>{}</w:p>", body.concat()), "T", "A");
    assert_eq!(read(&docx, "a.docx"), ["Yes ~no~ and ~never~"]);
}
