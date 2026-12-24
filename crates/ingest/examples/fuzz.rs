//! Imports damaged copies of real files and lists each panic, stack overflow and import that
//! does not end: a damaged file has to give an error or a book. Exits 1 if it finds any.
//!
//!     cargo run -p typeset-ingest --example fuzz -- [rounds] file...
//!
//! Most rounds damage one file inside an EPUB or a Word document and pack it again. Damage to the
//! archive itself only makes a file in it fail its checksum, so the importers never parse it; one
//! round in four does that.
//!
//! Each import has a thread of its own, named after the damage, with the 1 MB of stack that the
//! engine has as WebAssembly. An overflow ends the process, and its message gives that name. The
//! damage depends only on the file's name and the round, so running it again repeats a fault.
//!
//! Run it without --release, which leaves out the checks for arithmetic overflow.
use std::collections::BTreeMap;
use std::io::{Cursor, Read, Write};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{LazyLock, Mutex, mpsc};
use std::time::Duration;
use std::{panic, thread};

const STACK: usize = 1 << 20;
/// Far more than any of the files takes, on a slow machine too.
const LIMIT: Duration = Duration::from_secs(20);

/// Openings of what can be nested, or left open, in one of the formats.
const OPENINGS: &[&str] = &[
    "<div>",
    "<span>",
    "<a href='#a'>",
    "<table><tr><td>",
    "<ul><li>",
    "<svg><g>",
    "<math><mrow>",
    "<w:tbl><w:tr><w:tc>",
    "<w:p><w:txbxContent>",
    "<mc:Fallback>",
    "<navPoint>",
    "<!--",
    "@media all{",
    "a:is(",
    "/*",
    "[a](",
    "> - ",
    " _a",
];

/// Each fault by where it is: how often it came, and the first message and damage.
static FAULTS: LazyLock<Mutex<BTreeMap<String, (usize, String)>>> = LazyLock::new(Mutex::default);

fn fault(at: String, first: String) {
    FAULTS.lock().unwrap().entry(at).or_insert((0, first)).0 += 1;
}

/// A file to damage. If it is an archive, `members` has the files in it by extension, one of which
/// is chosen first: a book's one style sheet is then damaged as often as its many pages.
struct Input {
    name: String,
    bytes: Vec<u8>,
    files: Vec<(String, Vec<u8>)>,
    members: Vec<Vec<usize>>,
}

impl Input {
    fn read(path: &str) -> Input {
        let bytes = std::fs::read(path).unwrap();
        let name = std::path::Path::new(path).file_name().unwrap().to_string_lossy().to_string();
        let mut files = Vec::new();
        if let Ok(mut z) = zip::ZipArchive::new(Cursor::new(&bytes)) {
            for i in 0..z.len() {
                let mut f = z.by_index(i).unwrap();
                let mut b = Vec::new();
                f.read_to_end(&mut b).unwrap();
                files.push((f.name().unwrap().into_owned(), b));
            }
        }
        let mut members: BTreeMap<String, Vec<usize>> = BTreeMap::new();
        for (i, (name, _)) in files.iter().enumerate().filter(|(_, (_, b))| !b.is_empty()) {
            if let Some((_, extension)) = name.rsplit_once('.') {
                members.entry(extension.to_string()).or_default().push(i);
            }
        }
        Input { name, bytes, files, members: members.into_values().collect() }
    }

    /// The copies made in a round, each under its name, and what was done to them.
    fn damaged(&self, round: usize) -> (String, Vec<(String, Vec<u8>)>) {
        let mut rnd = Random(typeset_ingest::fnv64(format!("{} {round}", self.name).as_bytes()) | 1);
        if self.members.is_empty() || round.is_multiple_of(4) {
            let mut b = self.bytes.clone();
            let how = if round == 0 { "whole".into() } else { damage(&mut b, &mut rnd) };
            let text = self.name.replace('.', "_") + ".txt";
            return (format!("{}, {how}", self.name), vec![(self.name.clone(), b.clone()), (text, b)]);
        }
        let kind = &self.members[rnd.below(self.members.len())];
        let one = kind[rnd.below(kind.len())];
        let mut b = self.files[one].1.clone();
        let how = damage(&mut b, &mut rnd);
        let mut z = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let stored = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
        for (i, (name, bytes)) in self.files.iter().enumerate() {
            z.start_file(name.as_str(), stored).unwrap();
            z.write_all(if i == one { &b } else { bytes }).unwrap();
        }
        let packed = z.finish().unwrap().into_inner();
        (format!("{}, {} {how}", self.name, self.files[one].0), vec![(self.name.clone(), packed)])
    }
}

/// Changes `b` in one of a few ways, and says how.
fn damage(b: &mut Vec<u8>, rnd: &mut Random) -> String {
    let at = rnd.below(b.len());
    let piece = at..(at + 1 + rnd.below(64)).min(b.len());
    let how = match rnd.below(7) {
        0 => {
            b.truncate(at);
            "cut"
        }
        1 => {
            for _ in 0..=rnd.below(8) {
                let i = rnd.below(b.len());
                // ASCII, as a byte that is no UTF-8 makes most files unreadable as a whole
                b[i] = rnd.below(128) as u8;
            }
            "changed"
        }
        2 => {
            b[piece].fill(0xff);
            "overwritten"
        }
        3 => {
            b.drain(piece);
            "a piece removed"
        }
        4 => {
            let piece = b[piece].to_vec();
            let to = rnd.below(b.len());
            b.splice(to..to, piece);
            "a piece copied"
        }
        5 => {
            let pieces = b[piece].repeat(rnd.below(5_000));
            b.splice(at..at, pieces);
            "a piece repeated"
        }
        _ => {
            // between two elements, rules or lines, where the opening is read as one
            let at = at + b[at..].iter().position(|c| b">}\n".contains(c)).map_or(0, |i| i + 1);
            let opening = OPENINGS[rnd.below(OPENINGS.len())];
            b.splice(at..at, opening.repeat(rnd.below(10_000)).into_bytes());
            return format!("{opening} repeated at {at}");
        }
    };
    format!("{how} at {at}")
}

/// Numbers from a seed (xorshift).
struct Random(u64);

impl Random {
    fn below(&mut self, n: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % n.max(1) as u64) as usize
    }
}

/// Imports a file in a thread named `how`. A panic there is noted by the hook `main` sets.
fn import(how: &str, name: String, bytes: Vec<u8>) {
    let (done, end) = mpsc::channel::<()>();
    let import = move || {
        let _done = done;
        _ = typeset_ingest::any(&bytes, &name);
    };
    let thread = thread::Builder::new().name(how.replace('\0', " ")).stack_size(STACK).spawn(import).unwrap();
    // `done` is dropped at the end of the import, or as a panic unwinds
    match end.recv_timeout(LIMIT) {
        Err(mpsc::RecvTimeoutError::Timeout) => fault(format!("over {} s", LIMIT.as_secs()), how.into()),
        _ => _ = thread.join(),
    }
}

fn main() {
    let mut args: Vec<String> = std::env::args().skip(1).collect();
    let rounds: usize = args.first().and_then(|a| a.parse().ok()).inspect(|_| drop(args.remove(0))).unwrap_or(200);
    let inputs: Vec<Input> = args.iter().map(|f| Input::read(f)).collect();
    // only from here on, so that a file that cannot be read still ends this with a message
    panic::set_hook(Box::new(|p| {
        let at = p.location().map(ToString::to_string).unwrap_or_default();
        let message = p.payload_as_str().unwrap_or_default();
        fault(at, format!("{message}\n       {}", thread::current().name().unwrap_or_default()));
    }));
    let next = AtomicUsize::new(0);
    thread::scope(|s| {
        for _ in 0..thread::available_parallelism().map_or(1, Into::into) {
            s.spawn(|| {
                while let n = next.fetch_add(1, Ordering::Relaxed)
                    && let Some(input) = inputs.get(n / (rounds + 1))
                {
                    let round = n % (rounds + 1);
                    let (how, copies) = input.damaged(round);
                    for (name, bytes) in copies {
                        import(&format!("{how}, round {round}, as {name}"), name, bytes);
                    }
                }
            });
        }
    });
    let faults = FAULTS.lock().unwrap();
    for (at, (n, first)) in faults.iter() {
        println!("{n:5}× {at}\n       {first}");
    }
    if faults.is_empty() {
        println!("no faults");
    }
    std::process::exit(i32::from(!faults.is_empty()));
}
