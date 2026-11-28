# Odd Pixel Sound Engine

A synth music engine for games and albums: every sound is synthesised, and every project starts from a clean slate.
It runs two ways from the same code:

- **Web app** (`web/`): runs the Python engine in the browser with Pyodide. Upload `web/` to any static host
  (GitHub Pages, Netlify, Cloudflare Pages) and open `index.html`.
- **Desktop app** (`desktop/`): runs the engine natively, so it renders faster. Projects are saved as folders in
  *Documents / Odd Pixel Sound Engine*, and exports (WAV or OGG, stems, MIDI, Godot) go straight into those folders.

## Getting the desktop app

Download it from the [Releases](../../releases) page:

| System | File | First launch |
|---|---|---|
| Windows | `OddPixelSoundEngine-Windows.exe` | Windows may say it "protected your PC": click **More info › Run anyway**. |
| Mac | `OddPixelSoundEngine-Mac.zip` | Unzip it and drag the app to Applications. The first time, right-click it › **Open** (or System Settings › Privacy & Security › **Open Anyway**). |
| Linux | `OddPixelSoundEngine-Linux.tar.gz` | Unpack it, then run `./OddPixelSoundEngine`. |

These warnings appear because the app isn't code-signed yet (signing needs paid developer certificates).

The app opens in its own window (using Edge or Chrome if installed; otherwise a tab in your browser) and closes
when you close the window.

## Making a new release

GitHub builds all three apps every time you push to `main` (see the **Actions** tab). To publish a release:

1. Go to **Releases › Draft a new release**.
2. Under **Choose a tag**, type a new version such as `v6.0.1` and pick **Create new tag**.
3. Click **Publish release**. About 10 minutes later, the three apps are attached to it.

## Running from source

```
pip install -r desktop/requirements.txt
python desktop/serve.py              # the desktop app
python desktop/serve.py --selftest   # render and export an example, then quit
```

## Layout

```
web/                 the web app (also what the desktop app shows)
  engine/*.py.txt    the Python engine (stored as .txt so the web host serves them as text)
  pyodide/           Python for the browser (not included in the desktop app)
desktop/serve.py     desktop app: native engine, local server, app window
desktop/worker_desktop.js   replaces web/worker.js in the desktop app
desktop/OddPixelSoundEngine.spec   build recipe (PyInstaller)
.github/workflows/build.yml        builds Windows, Mac and Linux apps on GitHub
```

## Third-party software

- [Pyodide](https://pyodide.org) 0.26.4 (MPL-2.0), stored base64-encoded in `web/pyodide/`
- [NumPy](https://numpy.org) and [SciPy](https://scipy.org) (BSD-3-Clause)
- [soundfile](https://github.com/bastibe/python-soundfile) (BSD-3-Clause), which includes
  [libsndfile](https://libsndfile.github.io/libsndfile/) (LGPL-2.1), used for OGG export in the desktop app
