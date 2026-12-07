// Manifold Disk: scan a drive or folder, then hand slices of the size tree to the web views.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod tree;
mod view;

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering::Relaxed;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{Emitter, State};
use tree::{Progress, Tree};

#[derive(Default)]
struct App {
    tree: Mutex<Option<Tree>>,
    progress: Mutex<Option<Arc<Progress>>>,
}

type Res<T> = Result<T, String>;

#[derive(Serialize, Clone)]
struct ProgressMsg {
    files: u64,
    dirs: u64,
    bytes: u64,
    current: String,
    ms: u64,
}

#[derive(Serialize)]
struct Summary {
    path: String,
    size: u64,
    files: u32,
    dirs: u32,
    denied: u32,
    ms: u64,
    cancelled: bool,
    disk_total: u64,
    disk_free: u64,
}

fn summary(t: &Tree, cancelled: bool) -> Summary {
    let (disk_total, disk_free) = disk_space(&t.root_path);
    Summary {
        path: t.root_path.to_string_lossy().into_owned(),
        size: t.root.size,
        files: t.root.files,
        dirs: t.root.dirs,
        denied: t.root.denied_count(),
        ms: t.elapsed_ms,
        cancelled,
        disk_total,
        disk_free,
    }
}

fn with_tree<T>(app: &State<App>, f: impl FnOnce(&Tree) -> Option<T>) -> Res<T> {
    let g = app.tree.lock().unwrap();
    let t = g.as_ref().ok_or("Nothing scanned yet")?;
    f(t).ok_or_else(|| "That path isn't in the scan".to_string())
}

/// Full scan of `path`. Progress streams as `scan-progress` events while it runs.
#[tauri::command]
async fn scan(path: String, win: tauri::Window, app: State<'_, App>) -> Res<Summary> {
    let root_path = PathBuf::from(&path);
    if !root_path.is_dir() {
        return Err(format!("{path} isn't a folder"));
    }
    let p = Arc::new(Progress::default());
    *app.progress.lock().unwrap() = Some(p.clone());
    let started = Instant::now();

    let (pp, rp) = (p.clone(), root_path.clone());
    let job = tauri::async_runtime::spawn_blocking(move || tree::scan(&rp, rp.to_string_lossy().into(), &pp));
    let ticker = {
        let p = p.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                let msg = ProgressMsg {
                    files: p.files.load(Relaxed),
                    dirs: p.dirs.load(Relaxed),
                    bytes: p.bytes.load(Relaxed),
                    current: p.current.lock().unwrap().clone(),
                    ms: started.elapsed().as_millis() as u64,
                };
                let _ = win.emit("scan-progress", msg);
                tokio::time::sleep(Duration::from_millis(120)).await;
            }
        })
    };
    let root = job.await.map_err(|e| e.to_string())?;
    ticker.abort();
    let cancelled = p.cancel.load(Relaxed);
    *app.progress.lock().unwrap() = None;
    let t = Tree { root_path, root, elapsed_ms: started.elapsed().as_millis() as u64 };
    let s = summary(&t, cancelled);
    *app.tree.lock().unwrap() = Some(t);
    Ok(s)
}

#[tauri::command]
fn cancel_scan(app: State<App>) {
    if let Some(p) = app.progress.lock().unwrap().as_ref() {
        p.cancel.store(true, Relaxed);
    }
}

#[tauri::command]
fn summary_now(app: State<App>) -> Res<Summary> {
    with_tree(&app, |t| Some(summary(t, false)))
}

#[tauri::command]
fn hier(path: String, budget: usize, app: State<App>) -> Res<view::Hier> {
    with_tree(&app, |t| view::build(t, Path::new(&path), budget))
}

#[derive(Serialize)]
struct Listing {
    entries: Vec<view::Entry>,
    rest_count: u32,
    rest_size: u64,
}

#[tauri::command]
fn list(path: String, app: State<App>) -> Res<Listing> {
    with_tree(&app, |t| view::list(t, Path::new(&path), 400)).map(|(entries, rest_count, rest_size)| Listing { entries, rest_count, rest_size })
}

#[tauri::command]
fn extensions(path: String, app: State<App>) -> Res<Vec<view::Ext>> {
    with_tree(&app, |t| view::extensions(t, Path::new(&path), 14))
}

/// Re-reads one folder from disk and splices it into the tree.
#[tauri::command]
async fn rescan(path: String, app: State<'_, App>) -> Res<Summary> {
    let p = PathBuf::from(&path);
    let name: Box<str> = p.file_name().map(|n| n.to_string_lossy().into()).unwrap_or_else(|| path.clone().into());
    let root_path = app.tree.lock().unwrap().as_ref().ok_or("Nothing scanned yet")?.root_path.clone();
    let started = Instant::now();
    let pp = p.clone();
    let fresh = tauri::async_runtime::spawn_blocking(move || tree::scan(&pp, name, &Progress::default())).await.map_err(|e| e.to_string())?;
    let mut g = app.tree.lock().unwrap();
    let t = g.as_mut().ok_or("Nothing scanned yet")?;
    if p == root_path {
        let mut root = fresh;
        root.name = t.root.name.clone();
        t.root = root;
        t.elapsed_ms = started.elapsed().as_millis() as u64;
    } else if !t.replace(&p, Some(fresh)) {
        return Err("That folder isn't in the scan any more".into());
    }
    Ok(summary(t, false))
}

#[derive(Serialize)]
struct Recycled {
    freed: u64,
    summary: Summary,
}

/// Sends files or folders to the Recycle Bin (restorable), then drops them from the tree.
#[tauri::command]
fn recycle(paths: Vec<String>, app: State<App>) -> Res<Recycled> {
    let mut g = app.tree.lock().unwrap();
    let t = g.as_mut().ok_or("Nothing scanned yet")?;
    let mut freed = 0;
    for p in &paths {
        let pb = PathBuf::from(p);
        if pb == t.root_path || pb.parent().is_none() {
            return Err("Won't recycle the scanned root or a whole drive".into());
        }
        let size = t.find(&pb).map(|n| n.size).ok_or_else(|| format!("{p} isn't in the scan"))?;
        trash::delete(&pb).map_err(|e| format!("Couldn't recycle {p}: {e}"))?;
        t.replace(&pb, None);
        freed += size;
    }
    Ok(Recycled { freed, summary: summary(t, false) })
}

#[cfg(windows)]
fn explorer(arg: String) -> Res<()> {
    use std::os::windows::process::CommandExt;
    std::process::Command::new("explorer.exe").raw_arg(arg).spawn().map(|_| ()).map_err(|e| e.to_string())
}

#[tauri::command]
fn reveal(path: String) -> Res<()> {
    explorer(format!("/select,\"{path}\""))
}

#[tauri::command]
fn open(path: String) -> Res<()> {
    explorer(format!("\"{path}\""))
}

#[derive(Serialize)]
struct Drive {
    path: String,
    label: String,
    total: u64,
    free: u64,
}

#[cfg(windows)]
fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

#[cfg(windows)]
fn disk_space(path: &Path) -> (u64, u64) {
    use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    let w = wide(&path.to_string_lossy());
    let (mut free, mut total, mut _all_free) = (0u64, 0u64, 0u64);
    unsafe { GetDiskFreeSpaceExW(w.as_ptr(), &mut free, &mut total, &mut _all_free) };
    (total, free)
}

/// Fixed and removable drives with their label and space.
#[tauri::command]
fn drives() -> Vec<Drive> {
    use windows_sys::Win32::Storage::FileSystem::{GetDriveTypeW, GetLogicalDrives, GetVolumeInformationW};
    let mask = unsafe { GetLogicalDrives() };
    let mut out = Vec::new();
    for i in 0..26u32 {
        if mask & (1 << i) == 0 {
            continue;
        }
        let path = format!("{}:\\", (b'A' + i as u8) as char);
        let w = wide(&path);
        // 2 removable, 3 fixed. Skip network (4), CD (5) and RAM disks.
        let ty = unsafe { GetDriveTypeW(w.as_ptr()) };
        if ty != 2 && ty != 3 {
            continue;
        }
        let mut label = [0u16; 261];
        let ok = unsafe { GetVolumeInformationW(w.as_ptr(), label.as_mut_ptr(), label.len() as u32, std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut(), 0) };
        if ok == 0 {
            continue; // empty card reader and the like
        }
        let n = label.iter().position(|&c| c == 0).unwrap_or(0);
        let (total, free) = disk_space(Path::new(&path));
        out.push(Drive { path, label: String::from_utf16_lossy(&label[..n]), total, free });
    }
    out
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(App::default())
        .invoke_handler(tauri::generate_handler![scan, cancel_scan, summary_now, hier, list, extensions, rescan, recycle, reveal, open, drives])
        .run(tauri::generate_context!())
        .expect("error while running Manifold Disk");
}
