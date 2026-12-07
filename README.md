# manifold disk

**See what's filling your disk, drawn as a treemap, sunburst, bubbles, coral or orbits.**

A disk usage explorer for Windows in the spirit of WinDirStat, built on the views from [Manifold](https://github.com/exexexexe/manifold). Pick a drive and a parallel scanner walks it in seconds. You then get the whole drive in one picture, a sorted folder list, and a breakdown by file type. Double-click your way down to the files that are eating your space, and send them to the Recycle Bin from the same window.

![Treemap of a node_modules folder](docs/treemap.png)

| | |
|---|---|
| ![Sunburst](docs/sunburst.png) | ![Coral ring, Ember theme](docs/coral-ember.png) |

## Install

**Windows 10 or 11, 64-bit.** Download from [Releases](https://github.com/exexexexe/manifold-disk/releases/latest):

- **`Manifold Disk_x.y.z_x64-setup.exe`**: installer. Adds a Start menu entry and an uninstaller, no admin rights needed.
- **`manifold-disk.exe`**: portable. A single 6 MB file you can run from anywhere. Nothing is installed.

The first time you run either one, Windows SmartScreen may say *"Windows protected your PC"*, because the app isn't code-signed. Click **More info → Run anyway**.

It uses Microsoft Edge WebView2 to draw its window. That comes with Windows 11 and up-to-date Windows 10. If it's missing, the installer fetches it for you. For the portable exe, get it from [Microsoft](https://developer.microsoft.com/microsoft-edge/webview2/).

## Using it

1. Pick a drive on the start screen, or **Scan folder** for any folder. A full 1 TB SSD with ~900k files takes about 10 seconds.
2. The left panel lists what's in the current folder, biggest first, plus the file types that take the most space.
3. Navigate:
   - **Double-click** a folder in the view, or click it in the list, to open it.
   - **Backspace** or the **↑** button goes up one folder. The breadcrumbs jump anywhere.
   - **Right-click** anything for *Open*, *Show in Explorer*, *Copy path*, *Rescan* and *Move to Recycle Bin*.
4. Switch views in the top-right. Every view has the same camera dock (zoom, rotate, spin) and keys as in Manifold.

| Key | |
|---|---|
| `Backspace` / `Alt+←` | Up one folder |
| `F5` | Rescan the current folder |
| `F` | Fullscreen |
| `Esc` | Close menu, dialog or fullscreen |
| `+` `-` `Q` `E` `R` | Zoom, rotate, reset |

### Deleting

Nothing is ever deleted without asking. **Move to Recycle Bin** shows the item, its size and its full path, and waits for you to confirm. Anything you remove can be restored from the Recycle Bin. The space comes back once you empty the bin. There is no permanent delete.

### What the numbers mean

- Sizes are file sizes (what Explorer shows as *Size*), not the space allocated on disk.
- Symbolic links and junctions are skipped, so nothing is counted twice through a link. Hard links (common in `C:\Windows\WinSxS`) are counted once per link, so a folder full of them can look bigger than the space it really uses.
- Some system folders can only be read as administrator. The panel says how many folders were skipped. Run the app as administrator to include them.
- Huge folders are summarised: each view draws a few thousand of the biggest items and folds the rest of each folder into a faded *"N smaller items"* tile. The list on the left always shows every item.

## Build from source

You need [Node.js](https://nodejs.org) 20+, [Rust](https://rustup.rs) and the Visual Studio C++ build tools (see the [Tauri prerequisites](https://tauri.app/start/prerequisites/)).

```bash
git clone https://github.com/exexexexe/manifold-disk.git
cd manifold-disk
npm install
npm run dev      # the app with hot reload
npm run build    # src-tauri/target/release/manifold-disk.exe + installer in bundle/nsis
```

## How it works

```
Rust (src-tauri)                                 Web (src)
scan: rayon parallel walk ─▶ size tree in memory ─▶ hier(path, budget) ─▶ Manifold views
                                                    list(path)          ─▶ folder list
                                                    extensions(path)    ─▶ file types
recycle / rescan update the tree in place, sizes fixed all the way up
```

- `src-tauri/src/tree.rs`: the scanner and size tree. Children are kept sorted biggest first.
- `src-tauri/src/view.rs`: cuts a slice of the tree down to a view's budget. It opens the biggest folders first and folds the rest.
- `src/views/`: the hierarchy views, copied from Manifold. New views from there drop in the same way.

## License

MIT
