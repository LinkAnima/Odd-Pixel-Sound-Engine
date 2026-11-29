# Odd Pixel Sound Engine 7

A music and sound engine for games and albums: synthesised sounds and your own recordings, and every project starts from a clean slate.
The same interface and the same engine run in two places:

- **Desktop app** (Windows, Mac, Linux): a normal app with its own window, menus and icon. The Python engine runs
  natively, so it renders faster. Projects are saved as folders in *Documents / Odd Pixel Sound Engine*, and exports
  (audio, stems, MIDI, the game engine packs) go straight into those folders. Works offline.
- **Sound designer features**: export as WAV, FLAC, OGG or MP3 (in both the app and the browser) at 44.1 or 48 kHz;
  loop files carry their loop points (WAV `smpl` chunk); sound effects can export as variation sets (`name_01` …
  `name_16`, with random pitch and level ranges), in mono for 3D sound; your own recordings (WAV, FLAC, OGG, MP3,
  AIFF) can be layered into sound effects, and project files carry those recordings with them.
  - **Meters**: spectrum analyser or spectrogram, stereo scope with a correlation meter, L/R peak with clip lights,
    and momentary, short-term, integrated loudness and loudness range (LRA), plus a check of each render against a
    loudness target (streaming, Apple Music, ASWG console or handheld games, EBU R128): integrated loudness, true
    peak and mono safety. The Mix tab and the Loop part list have left/right meters for every part, and sound
    effects can be viewed as a spectrogram.
  - **EQ**: a parametric EQ on every part (up to six bands: high-pass and low-pass at 12 or 24 dB/octave,
    shelves, bells, notch), drawn over the live spectrum; loops stay seamless.
  - **Reference track**: load a track you like and switch between it and your mix (key R), matched in loudness.
  - **Playback**: click the song's waveform or a section name to play from there, or loop one section while you
    work on it; a metronome (key K) and a one-bar count-in when recording from a MIDI keyboard.
  - **Dynamics**: the compressor has full settings (threshold, ratio, attack, release, knee, makeup) with a
    gain-reduction meter, and the master limiter's ceiling is adjustable, with its own gain-reduction meter.
  - **Markers and tempo**: song WAVs carry their sections as named markers and the tempo (ACID chunk), which
    DAWs, Wwise and FMOD read on import.
  - **Time signatures**: 4/4, 3/4, 2/4, 5/4, 6/8, 7/8 and 12/8. Grids, ideas, the metronome, exports (MIDI, WAV
    tempo, Godot, Unity and Unreal) all follow it; changing it fits the existing patterns into the new bars.
  - **Your recordings in the music**: an Audio part plays a recording as a loop, stretched to the tempo (keeping its
    pitch) or sped up like tape, trimmed and pitched; drum rows can play a recording too (vocal chops, foley hits).
  - **Bit depth and dither**: 16-bit, 24-bit or 32-bit float, with TPDF dither on by default when reducing to
    16 or 24 bits.
  - **UCS naming**: pick a Universal Category System category for each sound; files are named
    `CatID_FXName_CreatorID_SourceID`, and WAVs carry BWF (`bext`), `LIST/INFO` and `iXML` metadata, with a
    `metadata.csv` for library tools.
  - **Your presets**: save a sound effect (with its recordings) or a part's instrument and reuse it in any project.
    Presets are only used when you pick one: new projects still start from a clean slate.
- **Game engine packs**: Godot (`OddPixelMusic.gd`: layers, intensity, cues, variation sets, and section control:
  `go_to_section("boss")`, `next_section()`, `loop_section("calm")`, which jump on the next bar), Unity
  (`OddPixelMusic.cs`, the same features with sample-accurate scheduling) and Unreal (WAVs plus DataTable CSVs).
- **Web app** (`web/`): runs the Python engine in the browser with Pyodide. Upload `web/` to any static host
  (GitHub Pages, Netlify, Cloudflare Pages) and open `index.html`.

## Installing the desktop app

Download it from the [Releases](../../releases) page:

| System | File | First launch |
|---|---|---|
| Windows | `OddPixelSoundEngine-Windows-Setup.exe` | If Windows says it "protected your PC", click **More info › Run anyway**, then follow the installer. |
| Mac (Apple silicon) | `OddPixelSoundEngine-Mac.dmg` | Open it and drag the app to Applications. The first time, macOS blocks it: open **System Settings › Privacy & Security** and click **Open Anyway**. |
| Linux | `OddPixelSoundEngine-Linux.AppImage` or `.deb` | AppImage: make it executable (`chmod +x`) and run it. Debian/Ubuntu: `sudo apt install ./OddPixelSoundEngine-Linux.deb`. |

These warnings appear because the app isn't code-signed with a paid developer certificate yet.

## Making a new release

GitHub builds and tests the apps every time you push to `main` (see the **Actions** tab). To publish a release:

1. Go to **Releases › Draft a new release**.
2. Under **Choose a tag**, type a new version such as `v7.0.7` and pick **Create new tag**.
3. Click **Publish release**. About 15 minutes later, the installers are attached to it.

Before each build is published, GitHub tests the engine on its own (render, then export every format and the game engine packs) and the
finished app (start it, render, check the fonts and the projects folder, take a screenshot) on every system.

## Running from source

```
pip install -r desktop/requirements.txt
pyinstaller --noconfirm desktop/engine.spec     # builds the engine into dist/engine
cd electron && npm install && npm start         # runs the app
npx electron-builder                            # builds the installer for this system into dist-app/
```

`python desktop/serve.py` also runs the engine on its own and opens the interface in a browser window
(`--selftest` renders and exports an example, then quits).

## Layout

```
web/                     the interface and the engine (shared by the web app and the desktop app)
  engine/*.py.txt        the Python engine (stored as .txt so a web host serves them as text)
  fonts/                 bundled fonts, so the app looks the same offline
  pyodide/               Python for the browser (not included in the desktop app)
desktop/serve.py         the engine's local server: native engine, projects on disk, exports
desktop/engine.spec      packs the engine with PyInstaller
desktop/worker_desktop.js   replaces web/worker.js in the desktop app (calls the native engine)
electron/                the desktop app: window, menus, installers (electron-builder settings in package.json)
.github/workflows/build.yml   builds and tests the apps for Windows, Mac and Linux
```

## Third-party software

- [Electron](https://www.electronjs.org) (MIT), which includes Chromium
- [Pyodide](https://pyodide.org) 0.26.4 (MPL-2.0), stored base64-encoded in `web/pyodide/`
- [NumPy](https://numpy.org) and [SciPy](https://scipy.org) (BSD-3-Clause)
- [soundfile](https://github.com/bastibe/python-soundfile) (BSD-3-Clause), which includes
  [libsndfile](https://libsndfile.github.io/libsndfile/) (LGPL-2.1), used for OGG export in the desktop app
- [wasm-media-encoders](https://github.com/arseneyr/wasm-media-encoders) 0.7.0 (MIT), which includes
  [LAME](https://lame.sourceforge.io) (LGPL-2.0) and [libvorbis](https://xiph.org/vorbis/) (BSD-3-Clause), used for
  MP3 and OGG export in the browser
- The [Universal Category System](https://universalcategorysystem.com) 8.2.1 category list (public domain), taken from
  [foley](https://github.com/reeleehq/foley) (MIT)
- [Space Grotesk](https://github.com/floriankarsten/space-grotesk) and [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono)
  fonts (SIL Open Font License 1.1), from [Fontsource](https://fontsource.org)
