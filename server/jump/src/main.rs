//! `folio-jump <root> <page> <x> <y>`, with the Typst source on stdin.
//!
//! Compiles the source exactly as `typst compile - --root <root>` does (same
//! Typst version, fonts and package cache) and reports what is under the point
//! `(x, y)`, in points from the top left of page `<page>` (1-based):
//!
//! - `{"offset": n}`: a position in the source, in UTF-16 code units
//! - `{"url": "…"}`: a link to a web address
//! - `{"page": n, "x": …, "y": …}`: an internal link to a point in the document
//! - `{}`: nothing there that maps back to the source
//!
//! `folio-jump map <root>` answers the opposite question for the whole document at
//! once: `{"map": [[offset, page, y], …]}` in source order, one entry for each line
//! on the pages, saying which place in the source it starts with. `y` is its baseline.
//!
//! It never downloads anything: the CLI has already fetched every package the
//! document needs by the time someone can click on its preview.

use std::any::Any;
use std::io::{self, Read};
use std::num::NonZeroUsize;
use std::ops::Range;
use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::LazyLock;

use serde_json::json;
use typst::diag::{FileError, FileResult};
use typst::foundations::{Bytes, Datetime, Duration};
use typst::introspection::{Location, PagedPosition, Tag};
use typst::layout::{Abs, Frame, FrameItem, Point, Transform};
use typst::model::OutlineElem;
use typst::syntax::{FileId, RootedPath, Source, Span, SyntaxKind, VirtualPath, VirtualRoot};
use typst::text::{Font, FontBook};
use typst::utils::LazyHash;
use typst::{Library, LibraryExt, World};
use typst_ide::{IdeWorld, Jump, jump_from_click};
use typst_kit::datetime::Time;
use typst_kit::downloader::Downloader;
use typst_kit::files::{FileLoader, FileStore, FsRoot};
use typst_kit::fonts::{self, FontStore};
use typst_kit::packages::{FsPackages, SystemPackages, UniversePackages};
use typst_layout::PagedDocument;

/// The main file has the same id as the CLI gives stdin, so it resolves
/// relative paths and reports itself the same way.
static MAIN: LazyLock<FileId> = LazyLock::new(|| {
    FileId::unique(RootedPath::new(VirtualRoot::Project, VirtualPath::new("<stdin>").unwrap()))
});

struct Files {
    main: Bytes,
    project: FsRoot,
    packages: SystemPackages,
}

impl FileLoader for Files {
    fn load(&self, id: FileId) -> FileResult<Bytes> {
        if id == *MAIN {
            return Ok(self.main.clone());
        }
        match id.root() {
            VirtualRoot::Project => self.project.load(id.vpath()),
            VirtualRoot::Package(spec) => self.packages.obtain(spec)?.load(id.vpath()),
        }
    }
}

struct NoDownloads;

impl Downloader for NoDownloads {
    fn stream(&self, _: &dyn Any, _: &str) -> io::Result<(Option<usize>, Box<dyn Read>)> {
        Err(io::Error::new(io::ErrorKind::NotFound, "downloads are disabled"))
    }
}

struct JumpWorld {
    library: LazyHash<Library>,
    fonts: FontStore,
    files: FileStore<Files>,
    now: Time,
}

impl World for JumpWorld {
    fn library(&self) -> &LazyHash<Library> {
        &self.library
    }
    fn book(&self) -> &LazyHash<FontBook> {
        self.fonts.book()
    }
    fn main(&self) -> FileId {
        *MAIN
    }
    fn source(&self, id: FileId) -> FileResult<Source> {
        self.files.source(id)
    }
    fn file(&self, id: FileId) -> FileResult<Bytes> {
        self.files.file(id)
    }
    fn font(&self, index: usize) -> Option<Font> {
        self.fonts.font(index)
    }
    fn today(&self, offset: Option<Duration>) -> Option<Datetime> {
        self.now.today(offset)
    }
}

impl IdeWorld for JumpWorld {
    fn upcast(&self) -> &dyn World {
        self
    }
}

/// Something on one line of a page, and the stretch of the main file (in bytes) it comes from.
struct Placed {
    offset: usize,
    /// Where its last character starts.
    last: usize,
    page: usize,
    y: f64,
}

/// Collects where the main file's text and images ended up, in layout order.
struct Placer<'a> {
    main: &'a Source,
    page: usize,
    found: Vec<Placed>,
    /// The tables of contents, of figures and so on that are being gone through, and the
    /// stretch of the main file each was made by (empty if it comes from elsewhere).
    outlines: Vec<(Location, Range<usize>)>,
}

impl Placer<'_> {
    fn frame(&mut self, frame: &Frame, transform: Transform) {
        for (pos, item) in frame.items() {
            let at = transform.pre_concat(Transform::translate(pos.x, pos.y));
            match item {
                FrameItem::Group(group) => self.frame(&group.frame, at.pre_concat(group.transform)),
                FrameItem::Text(text) => {
                    for run in text.glyphs.chunk_by(|a, b| a.span.0 == b.span.0) {
                        let within = || run.iter().map(|glyph| usize::from(glyph.span.1));
                        self.place(run[0].span.0, within().min().unwrap_or(0), within().max().unwrap_or(0), at);
                    }
                }
                FrameItem::Shape(_, span) | FrameItem::Image(_, _, span) => self.place(*span, 0, 0, at),
                FrameItem::Tag(Tag::Start(elem, _)) if elem.is::<OutlineElem>() => {
                    let made_by = self.main.find(elem.span()).map_or(0..0, |node| node.range());
                    self.outlines.extend(elem.location().map(|location| (location, made_by)));
                }
                FrameItem::Tag(Tag::End(location, ..)) => self.outlines.retain(|(open, _)| open != location),
                FrameItem::Link(..) | FrameItem::Tag(..) => {}
            }
        }
    }

    fn place(&mut self, span: Span, from: usize, to: usize, at: Transform) {
        if span.id() != Some(*MAIN) {
            return;
        }
        let Some(node) = self.main.find(span) else { return };
        let (offset, last) = match node.kind() {
            SyntaxKind::Text | SyntaxKind::MathText => {
                let within = |n: usize| (node.offset() + n).min(node.range().end);
                (within(from), within(to))
            }
            _ => (node.offset(), node.offset()),
        };
        // An outline only repeats headings and captions. What is meant is always the original, even where
        // it seems to be missing: a space being typed at the end of a caption shows in the outline alone.
        if self.outlines.iter().any(|(_, made_by)| !made_by.contains(&offset)) {
            return;
        }
        let y = Point::zero().transform(at).y.to_pt();
        // More output of the same piece of code: where it starts is enough.
        if self.found.last().is_some_and(|before| before.offset == offset && before.last == last) {
            return;
        }
        self.found.push(Placed { offset, last, page: self.page, y });
    }
}

/// Text can appear more than once: a heading may also be at the top of every page. The place meant is the one next to what follows it in the source.
fn settle(found: &[Placed]) -> Vec<(usize, &Placed)> {
    // Every place showing the text at each offset. Lines break differently in different places,
    // so what counts is that a line includes the offset, not that it starts there.
    let mut order: Vec<usize> = (0..found.len()).collect();
    order.sort_by_key(|&i| found[i].offset);
    let mut places: Vec<(usize, Vec<usize>)> = Vec::new();
    let mut open: Vec<usize> = Vec::new();
    for same in order.chunk_by(|&a, &b| found[a].offset == found[b].offset) {
        let offset = found[same[0]].offset;
        open.retain(|&i| found[i].last >= offset);
        open.extend(same);
        places.push((offset, open.clone()));
    }

    let mut next = found.len();
    let mut settled = Vec::with_capacity(places.len());
    for (offset, candidates) in places.iter().rev() {
        let index = *candidates.iter().min_by_key(|i| i.abs_diff(next)).unwrap();
        // Only text that is in one place says for certain where its surroundings are.
        if candidates.len() == 1 {
            next = index;
        }
        settled.push((*offset, &found[index]));
    }
    settled.reverse();
    // One entry per line will do. (Only now: which of several places is meant had to be decided first.)
    settled.dedup_by(|(_, b), (_, a)| a.page == b.page && (a.y - b.y).abs() < 0.5);
    settled
}

fn map(document: &PagedDocument, main: &Source) -> serde_json::Value {
    let mut placer = Placer { main, page: 0, found: vec![], outlines: vec![] };
    for page in document.pages() {
        placer.page += 1;
        placer.frame(&page.frame, Transform::identity());
    }
    let map: Vec<_> = settle(&placer.found)
        .into_iter()
        .filter_map(|(offset, p)| Some(json!([main.lines().byte_to_utf16(offset)?, p.page, p.y.round()])))
        .collect();
    json!({ "map": map })
}

fn run() -> Result<serde_json::Value, String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    match args.as_slice() {
        ["map", root] => {
            let (world, document) = compile(root)?;
            let main = world.source(*MAIN).map_err(|e: FileError| e.to_string())?;
            Ok(map(&document, &main))
        }
        [root, page, x, y] => click(root, page, x, y),
        _ => Err("usage: folio-jump <root> <page> <x> <y> < source.typ\n       folio-jump map <root> < source.typ".into()),
    }
}

fn click(root: &str, page: &str, x: &str, y: &str) -> Result<serde_json::Value, String> {
    let page: NonZeroUsize = page.parse().map_err(|_| "invalid page")?;
    let x: f64 = x.parse().map_err(|_| "invalid x")?;
    let y: f64 = y.parse().map_err(|_| "invalid y")?;
    if !x.is_finite() || !y.is_finite() {
        return Err("invalid coordinates".into());
    }
    let (world, document) = compile(root)?;

    let position = PagedPosition { page, point: Point::new(Abs::pt(x), Abs::pt(y)) };
    Ok(match jump_from_click(&world, &document, &position) {
        Some(Jump::File(id, offset)) if id == *MAIN => {
            let main = world.source(id).map_err(|e: FileError| e.to_string())?;
            match main.lines().byte_to_utf16(offset) {
                Some(utf16) => json!({ "offset": utf16 }),
                None => json!({}),
            }
        }
        Some(Jump::Url(url)) => json!({ "url": url.into_inner().as_str() }),
        Some(Jump::Position(pos)) => json!({
            "page": pos.page.get(),
            "x": pos.point.x.to_pt(),
            "y": pos.point.y.to_pt(),
        }),
        // A position inside a package or an imported file is not in the editor.
        Some(Jump::File(..)) | None => json!({}),
    })
}

/// Lay out the source on stdin.
fn compile(root: &str) -> Result<(JumpWorld, PagedDocument), String> {
    let mut source = Vec::new();
    io::stdin().read_to_end(&mut source).map_err(|e| e.to_string())?;
    let root = PathBuf::from(root).canonicalize().map_err(|e| format!("root: {e}"))?;

    // Same font sources as the CLI's defaults: system fonts, then the embedded ones.
    let mut fonts = FontStore::new();
    fonts.extend(fonts::system());
    fonts.extend(fonts::embedded());

    let packages = SystemPackages::from_parts(
        FsPackages::system_data(),
        FsPackages::system_cache(),
        UniversePackages::new(NoDownloads),
    );

    let world = JumpWorld {
        library: LazyHash::new(Library::builder().build()),
        fonts,
        files: FileStore::new(Files { main: Bytes::new(source), project: FsRoot::new(root), packages }),
        now: Time::system(),
    };

    let document = typst::compile::<PagedDocument>(&world)
        .output
        .map_err(|_| "the document has errors".to_string())?;
    Ok((world, document))
}

fn main() -> ExitCode {
    match run() {
        Ok(value) => {
            println!("{value}");
            ExitCode::SUCCESS
        }
        Err(message) => {
            eprintln!("{message}");
            ExitCode::FAILURE
        }
    }
}
