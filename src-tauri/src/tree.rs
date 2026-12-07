// The size tree: one Node per file and folder, built by a parallel directory walk.
// Children are kept sorted biggest first, so every consumer can stop early.

use rayon::prelude::*;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering::Relaxed};
use std::sync::Mutex;

pub struct Node {
    pub name: Box<str>,
    pub size: u64,
    /// Files in this subtree (1 for a file).
    pub files: u32,
    /// Folders in this subtree, not counting itself.
    pub dirs: u32,
    pub children: Vec<Node>,
    pub is_dir: bool,
    /// Folder that couldn't be read (access denied, in use).
    pub denied: bool,
}

impl Node {
    fn file(name: Box<str>, size: u64) -> Node {
        Node { name, size, files: 1, dirs: 0, children: Vec::new(), is_dir: false, denied: false }
    }
    fn dir(name: Box<str>) -> Node {
        Node { name, size: 0, files: 0, dirs: 0, children: Vec::new(), is_dir: true, denied: false }
    }
    fn total(&mut self) {
        self.children.sort_unstable_by(|a, b| b.size.cmp(&a.size));
        self.size = self.children.iter().map(|c| c.size).sum();
        self.files = self.children.iter().map(|c| c.files).sum();
        self.dirs = self.children.iter().map(|c| c.dirs + c.is_dir as u32).sum();
    }
    pub fn denied_count(&self) -> u32 {
        self.denied as u32 + self.children.iter().filter(|c| c.is_dir).map(|c| c.denied_count()).sum::<u32>()
    }
}

#[derive(Default)]
pub struct Progress {
    pub files: AtomicU64,
    pub dirs: AtomicU64,
    pub bytes: AtomicU64,
    pub cancel: AtomicBool,
    pub current: Mutex<String>,
}

/// Walks `path` with every core. Symlinks and junctions are skipped (not followed, not counted),
/// so nothing is counted twice through a link and the walk can't loop.
pub fn scan(path: &Path, name: Box<str>, p: &Progress) -> Node {
    let mut node = Node::dir(name);
    if p.cancel.load(Relaxed) {
        return node;
    }
    let rd = match fs::read_dir(path) {
        Ok(rd) => rd,
        Err(_) => {
            node.denied = true;
            return node;
        }
    };
    let mut subdirs = Vec::new();
    let (mut nfiles, mut nbytes) = (0u64, 0u64);
    for e in rd.flatten() {
        let Ok(ft) = e.file_type() else { continue };
        if ft.is_symlink() {
            continue;
        }
        let name: Box<str> = e.file_name().to_string_lossy().into();
        if ft.is_dir() {
            subdirs.push((e.path(), name));
        } else {
            let len = e.metadata().map(|m| m.len()).unwrap_or(0);
            nfiles += 1;
            nbytes += len;
            node.children.push(Node::file(name, len));
        }
    }
    p.files.fetch_add(nfiles, Relaxed);
    p.bytes.fetch_add(nbytes, Relaxed);
    if p.dirs.fetch_add(1, Relaxed) % 97 == 0 {
        if let Ok(mut c) = p.current.try_lock() {
            *c = path.to_string_lossy().into_owned();
        }
    }
    let kids: Vec<Node> = subdirs.into_par_iter().map(|(sub, n)| scan(&sub, n, p)).collect();
    node.children.extend(kids);
    node.total();
    node
}

/// A scanned root plus the path it was scanned from.
pub struct Tree {
    pub root_path: PathBuf,
    pub root: Node,
    pub elapsed_ms: u64,
}

impl Tree {
    /// Names from the root down to `path`, or None if `path` is outside this tree.
    pub fn comps(&self, path: &Path) -> Option<Vec<String>> {
        let rel = path.strip_prefix(&self.root_path).ok()?;
        Some(
            rel.components()
                .filter_map(|c| match c {
                    Component::Normal(s) => Some(s.to_string_lossy().into_owned()),
                    _ => None,
                })
                .collect(),
        )
    }

    pub fn find(&self, path: &Path) -> Option<&Node> {
        let mut n = &self.root;
        for c in self.comps(path)? {
            n = n.children.iter().find(|k| *k.name == *c)?;
        }
        Some(n)
    }

    /// Replaces (Some) or removes (None) the node at `path`, fixing sizes and counts all the
    /// way up. Returns false if the path isn't in the tree or is the root itself.
    pub fn replace(&mut self, path: &Path, with: Option<Node>) -> bool {
        let Some(comps) = self.comps(path) else { return false };
        if comps.is_empty() {
            return false;
        }
        fn go(n: &mut Node, comps: &[String], with: Option<Node>) -> bool {
            let Some(i) = n.children.iter().position(|k| *k.name == *comps[0]) else { return false };
            let ok = if comps.len() == 1 {
                match with {
                    Some(w) => n.children[i] = w,
                    None => {
                        n.children.remove(i);
                    }
                }
                true
            } else {
                go(&mut n.children[i], &comps[1..], with)
            };
            if ok {
                n.total();
            }
            ok
        }
        go(&mut self.root, &comps, with)
    }
}
