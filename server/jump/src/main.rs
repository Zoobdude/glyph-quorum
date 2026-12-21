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
//! It never downloads anything: the CLI has already fetched every package the
//! document needs by the time someone can click on its preview.

use std::any::Any;
use std::io::{self, Read};
use std::num::NonZeroUsize;
use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::LazyLock;

use serde_json::json;
use typst::diag::{FileError, FileResult};
use typst::foundations::{Bytes, Datetime, Duration};
use typst::introspection::PagedPosition;
use typst::layout::{Abs, Point};
use typst::syntax::{FileId, RootedPath, Source, VirtualPath, VirtualRoot};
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

fn run() -> Result<serde_json::Value, String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [root, page, x, y] = args.as_slice() else {
        return Err("usage: folio-jump <root> <page> <x> <y> < source.typ".into());
    };
    let page: NonZeroUsize = page.parse().map_err(|_| "invalid page")?;
    let x: f64 = x.parse().map_err(|_| "invalid x")?;
    let y: f64 = y.parse().map_err(|_| "invalid y")?;
    if !x.is_finite() || !y.is_finite() {
        return Err("invalid coordinates".into());
    }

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
