# PyInstaller recipe for the engine that runs behind the Electron app:
#   pyinstaller --noconfirm desktop/engine.spec      ->  dist/engine/  (a folder: starts faster than one packed file)
# The Electron build copies dist/engine into the app (see electron/package.json, extraResources).
import os, sys

ROOT = os.path.abspath(os.path.join(SPECPATH, ".."))

# the web app (without pyodide/: the engine runs natively here) and the desktop worker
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
# console=False: no console window flashing up on Windows (the app talks to it over HTTP, not stdout)
exe = EXE(pyz, a.scripts, [], exclude_binaries=True, name="engine", console=False, upx=False)
coll = COLLECT(exe, a.binaries, a.datas, name="engine", upx=False)
