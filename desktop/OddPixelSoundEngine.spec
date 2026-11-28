# PyInstaller recipe for the desktop app:  pyinstaller --noconfirm desktop/OddPixelSoundEngine.spec
# Windows / Linux: one self-contained program file. Mac: an .app bundle.
import os, sys

ROOT = os.path.abspath(os.path.join(SPECPATH, ".."))
NAME = "Odd Pixel Sound Engine"

# the web app (without pyodide/: the desktop app runs the engine natively) and the desktop worker
datas = []
for dirpath, dirs, files in os.walk(os.path.join(ROOT, "web")):
    dirs[:] = [d for d in dirs if d != "pyodide"]
    for f in files:
        datas.append((os.path.join(dirpath, f), os.path.relpath(dirpath, ROOT)))
datas.append((os.path.join(ROOT, "desktop", "worker_desktop.js"), "desktop"))

a = Analysis(
    [os.path.join(ROOT, "desktop", "serve.py")],
    datas=datas,
    hiddenimports=["soundfile"],
    excludes=["matplotlib", "tkinter", "PyQt5", "PyQt6", "PySide6", "IPython", "pytest"],
)
pyz = PYZ(a.pure)
icon = os.path.join(ROOT, "desktop", "icon.ico" if sys.platform == "win32" else "icon.icns")
icon = icon if os.path.isfile(icon) else None

if sys.platform == "darwin":
    exe = EXE(pyz, a.scripts, [], exclude_binaries=True, name=NAME, console=False, icon=icon)
    coll = COLLECT(exe, a.binaries, a.datas, name=NAME)
    app = BUNDLE(coll, name=NAME + ".app", icon=icon, bundle_identifier="games.oddpixel.soundengine",
                 info_plist={"CFBundleShortVersionString": "6.0.0", "NSHighResolutionCapable": True})
else:
    exe = EXE(pyz, a.scripts, a.binaries, a.datas, [],
              name=NAME if sys.platform == "win32" else "OddPixelSoundEngine",
              console=False, upx=False, icon=icon)
