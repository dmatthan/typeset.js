//! What a file was imported as:
//!
//!     cargo run -p typeset-ingest --example dump -- file [--content [notes] | --styled [bit]]
//!
//! With no option, the book's sections and their blocks. `--content` gives the numbers of its
//! notes, links and pictures, and the first of each (3 notes, unless told how many). `--styled`
//! lists paragraphs that are mostly in one style, to check what a publisher's style sheet did:
//! italic (1, the default), bold (2) or small capitals (4).
use typeset_model::{Book, Target};

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let book = typeset_ingest::any(&std::fs::read(&args[0]).unwrap(), &args[0]).unwrap();
    let number = args.get(2).map(|n| n.parse().unwrap());
    match args.get(1).map(String::as_str) {
        None => structure(&book),
        Some("--content") => content(&book, number.unwrap_or(3)),
        Some("--styled") => styled(&book, number.unwrap_or(1) as u8),
        Some(other) => panic!("there is no option {other}"),
    }
}

fn structure(b: &Book) {
    println!("{} — {} [{}] id {}", b.meta.title, b.meta.author, b.meta.lang, b.id);
    for (si, s) in b.sections.iter().enumerate() {
        println!("§{si} {:?} label={:?} num={:?} title={:?}", s.kind, s.label, s.num, s.title);
        for blk in &s.blocks {
            let styled: Vec<String> = blk
                .runs
                .iter()
                .map(|r| format!("{}:{:?}", r.style, &blk.text[r.start as usize..r.end as usize]))
                .collect();
            println!(
                "   {:?} {:?} {}{}",
                blk.kind,
                blk.text.chars().take(90).collect::<String>(),
                styled.join(" "),
                if blk.links.is_empty() {
                    String::new()
                } else {
                    format!(" links {:?}", blk.links.iter().map(|l| &l.to).collect::<Vec<_>>())
                }
            );
        }
    }
    for n in &b.notes {
        println!("note {}: {}", n.label, n.text);
    }
}

fn content(b: &Book, notes: usize) {
    let blocks = || b.sections.iter().flat_map(|s| &s.blocks);
    let links = |to: fn(&Target) -> bool| blocks().flat_map(|b| &b.links).filter(|l| to(&l.to)).count();
    println!(
        "{} | {} sections | notes {} | note refs {}, cross-refs {}, web links {} | images {} ({} blocks)",
        b.meta.title,
        b.sections.len(),
        b.notes.len(),
        links(|to| matches!(to, Target::Note(_))),
        links(|to| matches!(to, Target::Block(_))),
        links(|to| matches!(to, Target::Url(_))),
        b.images.len(),
        blocks().filter(|b| b.image.is_some()).count()
    );
    for n in b.notes.iter().take(notes) {
        let text: String = n.text.chars().take(160).collect();
        println!("  note [{}] at={} : {}", n.label, n.at.is_some(), text.replace('\n', " ⏎ "));
    }
    let references = blocks().flat_map(|b| b.links.iter().map(move |l| (b, l)));
    if let Some((b, l)) = references.into_iter().find(|(_, l)| matches!(l.to, Target::Note(_))) {
        let before = &b.text[..l.start as usize];
        let from = before.char_indices().rev().nth(50).map_or(0, |(i, _)| i);
        println!("  ref in text: …{}[{}]…", &before[from..], &b.text[l.start as usize..l.end as usize]);
    }
    for i in b.images.iter().take(3) {
        let alt: String = i.alt.chars().take(60).collect();
        println!("  image {}×{} {} {} KB: {alt}", i.w, i.h, i.mime, i.bytes.len() / 1024);
    }
}

fn styled(b: &Book, bit: u8) {
    let mostly = |b: &&typeset_model::Block| {
        let set: u32 = b.runs.iter().filter(|r| r.style & bit != 0).map(|r| r.end - r.start).sum();
        set as usize * 2 > b.text.len() && b.text.len() > 40
    };
    let found: Vec<_> = b.sections.iter().flat_map(|s| &s.blocks).filter(mostly).collect();
    for b in found.iter().take(8) {
        println!("{:?} {}", b.kind, b.text.chars().take(110).collect::<String>());
    }
    println!("{} paragraphs mostly in style {bit}", found.len());
}
