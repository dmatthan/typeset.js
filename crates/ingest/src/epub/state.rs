//! What `Extractor` (xhtml.rs) keeps while it reads an EPUB's documents: the document being read,
//! ids and the links to them, pictures, and the space between blocks.
use super::{LinkTo, css, rich};
use crate::builder::Origin;
use ego_tree::NodeId;
use scraper::ElementRef;
use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};
use typeset_model::Run;

/// A map by a document's nodes. Their ids are small numbers and are looked up several times for
/// every element, so one multiplication spreads them, which is faster than the standard hash.
pub(crate) type ById<T> = HashMap<NodeId, T, BuildHasherDefault<Spread>>;

#[derive(Default)]
pub(crate) struct Spread(u64);

impl Hasher for Spread {
    fn write(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.write_usize(b.into());
        }
    }
    fn write_usize(&mut self, n: usize) {
        self.0 = (self.0 ^ n as u64).wrapping_mul(0x9e37_79b9_7f4a_7c15);
    }
    fn finish(&self) -> u64 {
        self.0
    }
}

/// What is kept while one document is read. The next document starts with a new `Doc`.
#[derive(Default)]
pub(super) struct Doc {
    /// Its zip path, against which links resolve.
    pub(super) path: String,
    /// Whether it is apparatus, by the semantics of its body or first section (`matter_of`).
    pub(super) matter: bool,
    /// The labels of the entries of the table of contents that point into it, by the id each points
    /// at. An entry is removed when its section starts.
    pub(super) targets: HashMap<String, String>,
    pub(super) styles: css::Styles,
    /// The hash of its path and the number of blocks read so far, which block keys are made from.
    hash: u64,
    blocks: u64,
    /// Where each block's text came from, by its key (source.rs).
    pub(super) origins: Vec<(u64, Vec<Origin>)>,
}

impl Doc {
    pub(super) fn new(path: &str, matter: bool, styles: css::Styles) -> Doc {
        let hash = crate::fnv64(path.as_bytes());
        Doc { path: path.to_string(), matter, styles, hash, ..Doc::default() }
    }

    /// The key of the next block, made from its place in the document.
    pub(super) fn next_key(&mut self) -> u64 {
        self.blocks += 1;
        crate::block_key(self.hash, self.blocks)
    }

    /// The name that links have for an id in it: `path#id`.
    pub(super) fn place(&self, id: &str) -> String {
        format!("{}#{}", self.path, id)
    }

    /// An element as a rich block's XHTML, with the rules that style it.
    pub(super) fn fragment(&self, e: &ElementRef) -> String {
        rich::fragment(e, self.styles.written())
    }
}

/// A link found in a block, by the bytes that it is on.
pub(super) type RawLink = (u32, u32, LinkTo);

struct IdInfo {
    /// The first block after it, once there is one.
    key: Option<u64>,
    /// Whether the element is marked as a note, by its `epub:type`, role or class.
    notelike: bool,
}

/// The ids and links of the whole book. An id stands for the first block after it, which can be in
/// the next document if the id is at the end of one.
#[derive(Default)]
pub(super) struct Refs {
    /// The ids since the last block.
    waiting: Vec<String>,
    /// By `path#id`.
    ids: HashMap<String, IdInfo>,
    /// Each document's first block, by path.
    first: HashMap<String, u64>,
    /// By the key of the block they are in.
    pub(super) links: HashMap<u64, Vec<RawLink>>,
    /// The text, runs and links of footnotes that are not printed in the text, by `path#id`.
    pub(super) asides: HashMap<String, (String, Vec<Run>, Vec<RawLink>)>,
}

impl Refs {
    /// Records the id at `place` (`path#id`), which stands for the next block.
    pub(super) fn see(&mut self, place: String, notelike: bool) {
        self.ids.entry(place.clone()).or_insert(IdInfo { key: None, notelike });
        self.waiting.push(place);
    }

    /// Records a new block in the document at `path`, for the ids since the last one. An id that
    /// is used twice stands for the first.
    pub(super) fn block(&mut self, key: u64, path: &str, links: Vec<RawLink>) {
        for place in self.waiting.drain(..) {
            if let Some(i) = self.ids.get_mut(&place) {
                i.key.get_or_insert(key);
            }
        }
        self.first.entry(path.to_string()).or_insert(key);
        if !links.is_empty() {
            self.links.insert(key, links);
        }
    }

    /// The block that a link to `target` leads to: an id's (`path#id`), or a document's first.
    pub(super) fn key_of(&self, target: &str) -> Option<u64> {
        if target.contains('#') { self.ids.get(target)?.key } else { self.first.get(target).copied() }
    }

    /// Whether a link leads into the document at `path`.
    pub(super) fn lead_to(&self, path: &str) -> bool {
        let mut places = self.links.values().flatten().filter_map(|(_, _, to)| to.place());
        places.any(|place| place.split('#').next() == Some(path))
    }

    pub(super) fn notelike(&self, target: &str) -> bool {
        self.ids.get(target).is_some_and(|i| i.notelike)
    }
}

/// A picture of the text, with its description.
pub(super) enum Picture {
    /// A file of the book, read once the walk is done, and the pixel density that it is meant for.
    File { path: String, alt: String, density: f32 },
    /// A rich block (rich.rs), as XHTML.
    Rich { xhtml: String, alt: String },
}

impl Picture {
    pub(super) fn alt(&self) -> &str {
        match self {
            Picture::File { alt, .. } | Picture::Rich { alt, .. } => alt,
        }
    }
}

/// The book's pictures in order. A picture's block has its index in `list`.
#[derive(Default)]
pub(super) struct Pictures {
    pub(super) list: Vec<Picture>,
    /// Pictures inside the paragraph being read, which are set after it.
    waiting: Vec<(Picture, NodeId)>,
}

impl Pictures {
    pub(super) fn add(&mut self, p: Picture) -> u32 {
        self.list.push(p);
        self.list.len() as u32 - 1
    }

    /// Keeps a picture, and the element it is, until the end of the paragraph.
    pub(super) fn wait(&mut self, met: Picture, node: NodeId) {
        self.waiting.push((met, node));
    }

    pub(super) fn waited(&mut self) -> Vec<(Picture, NodeId)> {
        std::mem::take(&mut self.waiting)
    }
}

/// The space between blocks and the line height, as the book sets them.
#[derive(Default)]
pub(super) struct Spacing {
    /// The bottom margin of the last block that has one to give, in the text's em.
    below: f32,
    /// The top margin of a list or a quotation, until its first block.
    begun: f32,
    /// How many bytes of text have each line height, in hundredths. 0 stands for the browser's own.
    leadings: HashMap<u32, usize>,
}

impl Spacing {
    /// Records the margin below a new block.
    pub(super) fn leave(&mut self, below: f32) {
        self.below = below;
        self.begun = 0.0;
    }

    /// Begins a list or a quotation, with the margin above it. `end` has the one below.
    pub(super) fn begin(&mut self, above: f32) {
        self.begun = self.begun.max(above);
    }
    pub(super) fn end(&mut self, below: f32) {
        self.below = self.below.max(below);
    }

    /// The space above a paragraph (`Setting::above`), after its top margin and the bottom margin
    /// before it collapse.
    pub(super) fn above(&mut self, top: f32) -> f32 {
        top.max(self.below).max(std::mem::take(&mut self.begun))
    }

    pub(super) fn count(&mut self, leading: f32, bytes: usize) {
        *self.leadings.entry((leading * 100.0).round() as u32).or_default() += bytes;
    }

    /// The line height of most of the text, if the book sets it.
    pub(super) fn leading(&self) -> Option<f32> {
        let (&at, _) = self.leadings.iter().max_by_key(|&(k, n)| (n, k))?;
        (at > 0).then(|| at as f32 / 100.0)
    }
}
