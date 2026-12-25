//! What a Word file holds beside its words: tables, pictures, links to the web and within it.
mod common;
use common::png;
use typeset_model::{Block, Book, Target, style};

const PIC: &str = r#"xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships""#;

fn read(body: &str) -> Book {
    let rels = r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="r1" Target="https://example.org/a?b=1&amp;c=2" TargetMode="External"/>
        <Relationship Id="r2" Target="file:///C:/secret.txt" TargetMode="External"/>
        <Relationship Id="p1" Target="media/image1.png"/><Relationship Id="p2" Target="/word/media/image2.emf"/>
        <Relationship Id="p3" Target="media/icon.png"/></Relationships>"#;
    let styles = r#"<w:styles xmlns:w="w"><w:style w:styleId="H1"><w:name w:val="heading 1"/></w:style>
        <w:style w:styleId="Cap"><w:name w:val="caption"/></w:style><w:style w:styleId="T1"><w:name w:val="toc 1"/></w:style>
        <w:style w:type="table" w:styleId="Grid"><w:name w:val="Table Grid"/></w:style>
        <w:style w:type="table" w:styleId="Fine"><w:name w:val="Fine"/><w:tblStylePr w:type="firstRow"><w:rPr><w:b/></w:rPr></w:tblStylePr></w:style>
        </w:styles>"#;
    let notes = "<w:footnotes xmlns:w=\"w\"><w:footnote w:id=\"2\"><w:tbl><w:tr><w:tc><w:p><w:r><w:t>In a note.</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Beside it.</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:footnote></w:footnotes>";
    let (big, icon) = (png(1200, 800), png(16, 16));
    let docx = common::docx_with(
        body,
        "T",
        "A",
        &[
            ("word/_rels/document.xml.rels", rels.as_bytes()),
            ("word/styles.xml", styles.as_bytes()),
            ("word/footnotes.xml", notes.as_bytes()),
            ("word/media/image1.png", &big),
            ("word/media/image2.emf", b"EMF"),
            ("word/media/icon.png", &icon),
        ],
    );
    typeset_ingest::any(&docx, "a.docx").unwrap()
}

fn blocks(b: &Book) -> Vec<&Block> {
    b.sections.iter().flat_map(|s| &s.blocks).collect()
}
fn told(b: &Book) -> Vec<String> {
    blocks(b).iter().map(|b| format!("{:?} {}", b.kind, b.text)).collect()
}
fn run(text: &str) -> String {
    format!("<w:r><w:t xml:space=\"preserve\">{text}</w:t></w:r>")
}
fn p(inside: &str) -> String {
    format!("<w:p>{inside}</w:p>")
}
fn cell(props: &str, text: &str) -> String {
    format!("<w:tc><w:tcPr>{props}</w:tcPr>{}</w:tc>", p(&run(text)))
}
fn picture(rel: &str, cx: u32) -> String {
    format!(
        r#"<w:r><w:drawing {PIC}><wp:inline><wp:extent cx="{cx}" cy="1"/><wp:docPr id="1" name="Picture 1" descr="A harbour"/><a:graphic><a:blip r:embed="{rel}"/></a:graphic></wp:inline></w:drawing></w:r>"#
    )
}

#[test]
fn a_table_keeps_its_rows_cells_and_spans() {
    let two = format!("<w:tc>{}{}</w:tc>", p(&run("Two")), p("<w:r><w:t>lines</w:t><w:br/><w:t>here</w:t></w:r>"));
    let body = [
        p(&run("Before.")),
        "<w:tbl><w:tblPr><w:tblStyle w:val=\"Grid\"/><w:tblLook w:firstRow=\"1\"/></w:tblPr>".into(),
        format!(
            "<w:tr><w:trPr><w:tblHeader/></w:trPr>{}{}</w:tr>",
            cell("", "Port"),
            cell("<w:gridSpan w:val=\"2\"/>", "Depth")
        ),
        format!("<w:tr>{}{}{two}</w:tr>", cell("<w:vMerge w:val=\"restart\"/>", "Hull"), cell("", "")),
        format!("<w:tr>{}{}{}</w:tr>", cell("", ""), cell("", ""), cell("", "")),
        format!("<w:tr>{}{}{}</w:tr>", cell("<w:vMerge/>", "hidden"), cell("", "9 m"), cell("", "high")),
        "</w:tbl>".into(),
        p(&run("After.")),
    ];
    let b = read(&body.concat());
    let all = blocks(&b);
    assert_eq!(
        told(&b),
        ["P Before.", "Table Port\tDepth\nHull\t\tTwo\u{2028}lines\u{2028}here\n\t9 m\thigh", "P After."]
    );
    let shape = all[1].table.as_ref().unwrap();
    assert_eq!((shape.cols, shape.header_rows, shape.spans.as_slice()), (3, 1, &[1, 2, 1, 1, 1, 1, 1, 1][..]));
    let bold: Vec<&str> =
        all[1].spans().filter(|s| s.2 & style::BOLD != 0).map(|(s, e, _)| &all[1].text[s..e]).collect();
    assert_eq!(bold, ["Port", "Depth"]);
}

#[test]
fn a_first_row_is_a_head_where_the_tables_style_sets_it_apart() {
    let table = |style: &str| {
        let row = |a, b| format!("<w:tr>{}{}</w:tr>", cell("", a), cell("", b));
        let look = format!("<w:tblPr><w:tblStyle w:val=\"{style}\"/><w:tblLook w:val=\"04A0\"/></w:tblPr>");
        read(&format!("<w:tbl>{look}{}{}</w:tbl>", row("a", "b"), row("c", "d")))
    };
    let heads = |b: &Book| blocks(b)[0].table.as_ref().unwrap().header_rows;
    assert_eq!((heads(&table("Fine")), heads(&table("Grid"))), (1, 0));
}

#[test]
fn a_table_that_only_frames_text_is_its_text_and_one_in_a_cell_is_words_there() {
    let framed =
        format!("<w:tbl><w:tr><w:tc>{}{}</w:tc></w:tr></w:tbl>", p(&run("In a frame.")), p(&picture("p1", 5_715_000)));
    assert_eq!(told(&read(&framed)), ["P In a frame.", "Image A harbour"]);
    let inner = format!("<w:tbl><w:tr>{}{}</w:tr></w:tbl>", cell("", "x"), cell("", "y"));
    let outer = format!("<w:tbl><w:tr>{}<w:tc>{inner}{}</w:tc></w:tr></w:tbl>", cell("", "a"), p(""));
    assert_eq!(told(&read(&outer)), ["Table a\tx\u{2028}y"]);
}

#[test]
fn a_picture_is_in_its_place_at_the_size_it_was_given() {
    // (5715000 EMU: 600 px, half the file's own)
    let body = [
        p(&format!("{}{}", run("Seen from the quay."), picture("p1", 5_715_000))),
        p(&format!("<w:pPr><w:pStyle w:val=\"Cap\"/></w:pPr>{}", run("Figure 1: the harbour"))),
        // (what no browser shows, an icon, and one that was deleted)
        p(&format!(
            "{}{}<w:del>{}</w:del>",
            picture("p2", 5_715_000),
            picture("p3", 152_400),
            picture("p1", 5_715_000)
        )),
        p(&run("After.")),
    ];
    let b = read(&body.concat());
    assert_eq!(told(&b), ["P Seen from the quay.", "Image A harbour", "Caption Figure 1: the harbour", "P After."]);
    let i = &b.images[blocks(&b)[1].image.unwrap() as usize];
    assert_eq!((b.images.len(), i.mime.as_str(), i.w, i.h, i.alt.as_str()), (1, "image/png", 600, 400, "A harbour"));
}

#[test]
fn links_lead_to_the_web_and_within_the_file_and_nowhere_else() {
    let rel = "xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"";
    let field = |code: &str, text: &str| {
        format!(
            "<w:r><w:fldChar w:fldCharType=\"begin\"/></w:r><w:r><w:instrText xml:space=\"preserve\">{code}</w:instrText></w:r><w:r><w:fldChar w:fldCharType=\"separate\"/></w:r>{}<w:r><w:fldChar w:fldCharType=\"end\"/></w:r>",
            run(text)
        )
    };
    let body = [
        p(&format!(
            "<w:pPr><w:pStyle w:val=\"T1\"/></w:pPr><w:hyperlink w:anchor=\"_Toc1\">{}{}</w:hyperlink>",
            run("The Harbour "),
            field("PAGEREF _Toc1 \\h", "7")
        )),
        p(&format!(
            "<w:pPr><w:pStyle w:val=\"H1\"/></w:pPr><w:bookmarkStart w:id=\"1\" w:name=\"_Toc1\"/>{}",
            run("The Harbour")
        )),
        p(&run("First words.")),
        p(&format!(
            "See <w:hyperlink {rel} r:id=\"r1\" w:anchor=\"top\">{}</w:hyperlink>{}{}{}{}",
            run("the archive"),
            field(" HYPERLINK \"https://example.org/f\" \\o \"A tip\" ", " a field"),
            format_args!("<w:hyperlink {rel} r:id=\"r2\">{}</w:hyperlink>", run(" a file")),
            format_args!("<w:hyperlink w:anchor=\"_Toc1\">{}</w:hyperlink>", run(" the chapter")),
            format_args!(
                "<w:fldSimple w:instr=\" REF there \\h \">{}</w:fldSimple><w:hyperlink w:anchor=\"gone\">{}</w:hyperlink>",
                run(" below"),
                run(" nowhere")
            )
        )),
        p(&format!(
            "<w:bookmarkStart w:id=\"2\" w:name=\"there\"/>{}<w:r><w:footnoteReference w:id=\"2\"/></w:r>",
            run("There.")
        )),
    ];
    let b = read(&body.concat());
    // (the printed list of contents, its page numbers those of the paper, is left out)
    assert_eq!(told(&b), ["P First words.", "P the archive a field a file the chapter below nowhere", "P There.1"]);
    let all = blocks(&b);
    let links: Vec<(&str, &Target)> =
        all[1].links.iter().map(|l| (&all[1].text[l.start as usize..l.end as usize], &l.to)).collect();
    assert_eq!(
        links,
        [
            ("the archive", &Target::Url("https://example.org/a?b=1&c=2#top".into())),
            ("a field", &Target::Url("https://example.org/f".into())),
            ("the chapter", &Target::Block(all[0].key)),
            ("below", &Target::Block(all[2].key)),
        ]
    );
    // (a note is text alone: a table in it is its cells')
    assert_eq!(b.notes[0].text, "In a note.\nBeside it.");
}

#[test]
fn a_file_a_word_processor_wrote_reads_the_same_way() {
    let file = concat!(env!("CARGO_MANIFEST_DIR"), "/../../bench/fixtures/word.docx");
    let b = typeset_ingest::any(&std::fs::read(file).unwrap(), "word.docx").unwrap();
    assert_eq!(
        told(&b),
        [
            "P The depths are from the survey; for the open water, see the next chapter.",
            "Table Mark\tDepth\nNorth pier\t9 m\tat high water\n\t4 m\tat low water",
            "P Seen from the quay:",
            "Image The harbour at dusk",
            "P Beyond the bar there is nothing to measure. Go back to the harbour.",
        ]
    );
    let all = blocks(&b);
    assert_eq!(all[1].table.as_ref().map(|t| (t.cols, t.header_rows)), Some((3, 1)));
    let to = |i: usize| all[i].links.iter().map(|l| l.to.clone()).collect::<Vec<_>>();
    let survey = Target::Url("https://example.org/survey?year=1901&sheet=2".into());
    assert_eq!((to(0), to(4)), (vec![survey, Target::Block(all[4].key)], vec![Target::Block(all[0].key)]));
    assert_eq!((b.images[0].w, b.images[0].h, b.images[0].alt.as_str()), (480, 280, "The harbour at dusk"));
}
