//! What the walk through an EPUB's documents (xhtml.rs, `Extractor`) keeps as it goes, by
//! what each part is for: the document being read, ids and the links to them, pictures, and
//! the space between blocks. Each keeps its own rules in its methods.
use super::rich;
use crate::builder::Origin;
use ego_tree::NodeId;
use scraper::ElementRef;
use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};
use typeset_model::Run;

/// What is known of a document's nodes. (Their ids are numbers from 1 on, looked up for every
/// element several times over: spread by one multiplication, not by the standard hash, which
/// guards against keys an attacker chooses.)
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

/// The document being read. The next one's takes its place whole, so nothing of a document
/// is left to the one after it.
#[derive(Default)]
pub(super) struct Doc {
    /// Its zip path, against which links resolve.
    pub(super) path: String,
    /// It is apparatus (`matter_of` its body or first section).
    pub(super) matter: bool,
    /// Ids where an entry of the table of contents begins → the entry's label, until met.
    pub(super) targets: HashMap<String, String>,
    /// The rules of its styles, as written, for its rich blocks.
    rules: Vec<(String, String)>,
    /// Its path's hash and the blocks it has given: a block's key is made of the two.
    hash: u64,
    blocks: u64,
    /// Where each block's text came from, by its key (source.rs).
    pub(super) origins: Vec<(u64, Vec<Origin>)>,
}

impl Doc {
    pub(super) fn new(path: &str, matter: bool, rules: Vec<(String, String)>) -> Doc {
        let hash = crate::fnv64(path.as_bytes());
        Doc { path: path.to_string(), matter, rules, hash, ..Doc::default() }
    }

    /// The key of the next block (its place in the document).
    pub(super) fn next_key(&mut self) -> u64 {
        self.blocks += 1;
        self.hash ^ self.blocks.wrapping_mul(0x9e3779b97f4a7c15)
    }

    /// An id in it as links name it, `path#id`.
    pub(super) fn place(&self, id: &str) -> String {
        format!("{}#{}", self.path, id)
    }

    /// An element of it as XHTML of its own, with the rules that style it.
    pub(super) fn fragment(&self, e: &ElementRef) -> String {
        rich::fragment(e, &self.rules)
    }
}

/// A link as found in a block: its range and payload (see `Inl::link`).
pub(super) type RawLink = (u32, u32, String);

struct IdInfo {
    /// The block it opens, once there is one.
    key: Option<u64>,
    /// The element says it is a note (epub:type, role or class).
    notelike: bool,
}

/// Ids and what they open, and the links to them, over the whole book: an id seen waits for
/// the next block, which it opens (one at a document's end, the next document's first).
#[derive(Default)]
pub(super) struct Refs {
    waiting: Vec<String>,
    /// By `path#id`.
    ids: HashMap<String, IdInfo>,
    /// Each document's first block, by path.
    first: HashMap<String, u64>,
    /// By the key of the block they are in.
    pub(super) links: HashMap<u64, Vec<RawLink>>,
    /// Footnotes kept out of the text (EPUB 3 asides): `path#id` → text, runs and links.
    pub(super) asides: HashMap<String, (String, Vec<Run>, Vec<RawLink>)>,
}

impl Refs {
    /// An id met at `place` (`path#id`): the next block's.
    pub(super) fn see(&mut self, place: String, notelike: bool) {
        self.ids.entry(place.clone()).or_insert(IdInfo { key: None, notelike });
        self.waiting.push(place);
    }

    /// A block set, in the document at `path`: the ids waiting open it (an id met twice
    /// keeps its first).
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

    /// The block a link's target opens: an id's (`path#id`), or a document's first.
    pub(super) fn key_of(&self, target: &str) -> Option<u64> {
        if target.contains('#') { self.ids.get(target)?.key } else { self.first.get(target).copied() }
    }

    /// Whether a link leads into the document at `path`.
    pub(super) fn lead_to(&self, path: &str) -> bool {
        let into = |p: &str| p.split('|').nth(1).is_some_and(|t| t.split('#').next() == Some(path));
        self.links.values().flatten().any(|(_, _, p)| into(p))
    }

    pub(super) fn notelike(&self, target: &str) -> bool {
        self.ids.get(target).is_some_and(|i| i.notelike)
    }
}

/// A picture to read once the walk is done: path, description, pixel density.
pub(super) type Picture = (String, String, f32);

/// The book's pictures in order; a block names its own by its place here.
#[derive(Default)]
pub(super) struct Pictures {
    pub(super) list: Vec<Picture>,
    /// Rich blocks' XHTML: the picture `rich:<n>` is the nth.
    pub(super) rich: Vec<String>,
    /// Met inside the open paragraph, set after it.
    waiting: Vec<(Picture, NodeId)>,
}

impl Pictures {
    pub(super) fn add(&mut self, p: Picture) -> u32 {
        self.list.push(p);
        self.list.len() as u32 - 1
    }

    /// A rich block as a picture (to be added like any other).
    pub(super) fn of_rich(&mut self, xhtml: String, alt: String) -> Picture {
        self.rich.push(xhtml);
        (format!("rich:{}", self.rich.len() - 1), alt, 1.0)
    }

    /// A picture met, and the element it is.
    pub(super) fn wait(&mut self, met: Picture, node: NodeId) {
        self.waiting.push((met, node));
    }

    pub(super) fn waited(&mut self) -> Vec<(Picture, NodeId)> {
        std::mem::take(&mut self.waiting)
    }
}

/// The space between blocks, and the leading, as the book sets them.
#[derive(Default)]
pub(super) struct Spacing {
    /// The bottom margin of the last block that has one to give, in the text's em.
    below: f32,
    /// The top margin of a list begun, until its first text is set under it.
    begun: f32,
    /// The text of the paragraphs set at each leading (a hundredth, 0 for none or the
    /// browser's own), in bytes.
    leadings: HashMap<u32, usize>,
}

impl Spacing {
    /// A block set, with the margin below it.
    pub(super) fn leave(&mut self, below: f32) {
        self.below = below;
    }

    /// A list begun, with the margin above it; and ended, with the one below.
    pub(super) fn begin(&mut self, above: f32) {
        self.begun = self.begun.max(above);
    }
    pub(super) fn end(&mut self, below: f32) {
        self.below = self.below.max(below);
    }

    /// The space above a paragraph (`Setting::above`): its top margin and the bottom one
    /// before it meet, as a browser's do.
    pub(super) fn above(&mut self, top: f32) -> f32 {
        top.max(self.below).max(std::mem::take(&mut self.begun))
    }

    pub(super) fn count(&mut self, leading: f32, bytes: usize) {
        *self.leadings.entry((leading * 100.0).round() as u32).or_default() += bytes;
    }

    /// The leading the book sets its text in: the most text's, where that is one it says.
    pub(super) fn leading(&self) -> Option<f32> {
        let (&at, _) = self.leadings.iter().max_by_key(|&(k, n)| (n, k))?;
        (at > 0).then(|| at as f32 / 100.0)
    }
}
