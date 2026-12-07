// Turns a slice of the size tree into the `Hier` shape Manifold's views draw.
// A drive can hold millions of files, a view a few thousand marks, so the biggest folders are
// opened first until the budget is spent. Whatever is too small to see folds into one
// "N smaller items" tile per folder.

use crate::tree::{Node, Tree};
use serde::Serialize;
use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashMap};
use std::path::{Path, PathBuf};

#[derive(Serialize)]
pub struct Hier {
    name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    value: Option<u64>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    children: Vec<Hier>,
    #[serde(skip_serializing_if = "Option::is_none")]
    unit: Option<&'static str>,
    path: String,
    kind: &'static str,
    files: u32,
    dirs: u32,
}

struct Out<'a> {
    src: Option<&'a Node>,
    name: String,
    path: PathBuf,
    size: u64,
    files: u32,
    dirs: u32,
    kind: &'static str,
    kids: Vec<usize>,
}

const MAX_KIDS: usize = 80;

fn kind(n: &Node) -> &'static str {
    if n.is_dir {
        "dir"
    } else {
        "file"
    }
}

pub fn build(tree: &Tree, focus_path: &Path, budget: usize) -> Option<Hier> {
    let focus = tree.find(focus_path)?;
    let budget = budget.max(8);
    let cutoff = focus.size / (budget as u64 * 4);
    let mut arena = vec![Out {
        src: Some(focus),
        name: focus.name.to_string(),
        path: focus_path.to_path_buf(),
        size: focus.size,
        files: focus.files,
        dirs: focus.dirs,
        kind: "dir",
        kids: Vec::new(),
    }];
    let mut heap = BinaryHeap::new();
    heap.push((focus.size, Reverse(0usize)));
    let mut used = 1usize;

    while let Some((_, Reverse(i))) = heap.pop() {
        if used >= budget {
            break;
        }
        let n = arena[i].src.unwrap();
        let room = (budget - used).min(MAX_KIDS);
        let mut taken = 0;
        let (mut other_size, mut other_n, mut other_files) = (0u64, 0u32, 0u32);
        for (j, c) in n.children.iter().enumerate() {
            // One leftover isn't worth an "other" tile: show it if there's room.
            let last = j + 1 == n.children.len() && other_n == 0;
            if taken < room && (c.size >= cutoff || last) {
                let id = arena.len();
                arena.push(Out {
                    src: Some(c),
                    name: c.name.to_string(),
                    path: arena[i].path.join(&*c.name),
                    size: c.size,
                    files: c.files,
                    dirs: c.dirs,
                    kind: kind(c),
                    kids: Vec::new(),
                });
                arena[i].kids.push(id);
                if c.is_dir && !c.children.is_empty() {
                    heap.push((c.size, Reverse(id)));
                }
                taken += 1;
            } else {
                other_size += c.size;
                other_n += 1;
                other_files += c.files;
            }
        }
        used += taken;
        if other_n > 0 {
            let id = arena.len();
            arena.push(Out {
                src: None,
                name: format!("{} smaller item{}", other_n, if other_n == 1 { "" } else { "s" }),
                path: arena[i].path.clone(),
                size: other_size,
                files: other_files,
                dirs: 0,
                kind: "other",
                kids: Vec::new(),
            });
            arena[i].kids.push(id);
            used += 1;
        }
    }

    fn nest(a: &[Out], i: usize) -> Hier {
        let o = &a[i];
        let children: Vec<Hier> = o.kids.iter().map(|&k| nest(a, k)).collect();
        Hier {
            name: o.name.clone(),
            value: if children.is_empty() { Some(o.size) } else { None },
            children,
            unit: None,
            path: o.path.to_string_lossy().into_owned(),
            kind: o.kind,
            files: o.files,
            dirs: o.dirs,
        }
    }
    let mut h = nest(&arena, 0);
    h.unit = Some("bytes");
    Some(h)
}

#[derive(Serialize)]
pub struct Entry {
    name: String,
    path: String,
    size: u64,
    files: u32,
    dirs: u32,
    kind: &'static str,
    denied: bool,
}

/// The direct children of a folder, biggest first (capped; the rest are summed up).
pub fn list(tree: &Tree, path: &Path, cap: usize) -> Option<(Vec<Entry>, u32, u64)> {
    let n = tree.find(path)?;
    let entries = n
        .children
        .iter()
        .take(cap)
        .map(|c| Entry {
            name: c.name.to_string(),
            path: path.join(&*c.name).to_string_lossy().into_owned(),
            size: c.size,
            files: c.files,
            dirs: c.dirs,
            kind: kind(c),
            denied: c.denied,
        })
        .collect();
    let rest = n.children.iter().skip(cap);
    let rest_n = n.children.len().saturating_sub(cap) as u32;
    let rest_size = rest.map(|c| c.size).sum();
    Some((entries, rest_n, rest_size))
}

#[derive(Serialize)]
pub struct Ext {
    ext: String,
    bytes: u64,
    count: u64,
}

/// Bytes and file count per extension under `path`, biggest first.
pub fn extensions(tree: &Tree, path: &Path, top: usize) -> Option<Vec<Ext>> {
    let n = tree.find(path)?;
    let mut m: HashMap<String, (u64, u64)> = HashMap::new();
    fn walk(n: &Node, m: &mut HashMap<String, (u64, u64)>) {
        for c in &n.children {
            if c.is_dir {
                walk(c, m);
            } else {
                let ext = match c.name.rfind('.') {
                    Some(i) if i > 0 && c.name.len() - i <= 12 => c.name[i..].to_lowercase(),
                    _ => "(none)".to_string(),
                };
                let e = m.entry(ext).or_default();
                e.0 += c.size;
                e.1 += 1;
            }
        }
    }
    if n.is_dir {
        walk(n, &mut m);
    }
    let mut v: Vec<Ext> = m.into_iter().map(|(ext, (bytes, count))| Ext { ext, bytes, count }).collect();
    v.sort_unstable_by(|a, b| b.bytes.cmp(&a.bytes));
    if v.len() > top {
        let rest = v.split_off(top);
        v.push(Ext {
            ext: format!("{} other types", rest.len()),
            bytes: rest.iter().map(|e| e.bytes).sum(),
            count: rest.iter().map(|e| e.count).sum(),
        });
    }
    Some(v)
}
