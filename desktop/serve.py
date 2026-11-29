"""Odd Pixel Sound Engine — desktop app.

Runs the Python engine natively (much faster than Pyodide in a browser) behind a small local web server, and opens
the same web app in its own window. Projects are plain folders in Documents/Odd Pixel Sound Engine/projects.

    python desktop/serve.py              start the app
    python desktop/serve.py --no-window  start the server only and print its address (for testing)

The page talks to this server at /api/... (see the handlers below); the engine itself is called through
/api/engine by desktop/worker_desktop.js, which the server hands out in place of the browser's worker.js.
"""
import os, sys, io, re, json, time, shutil, struct, socket, zipfile, logging, tempfile, threading, subprocess
import webbrowser, hashlib, argparse, traceback, unicodedata
from logging.handlers import RotatingFileHandler
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, unquote

# The engine is loaded from text files at run time, so name everything it imports here: the app builder
# (PyInstaller) only packs modules it can see being imported.
import zlib, importlib, mimetypes  # noqa: F401
import numpy as np
import scipy.signal, scipy.io.wavfile, scipy.ndimage  # noqa: F401

# Requests run on threads, and the OGG encoder (libsndfile) needs a deep stack: macOS gives threads only 512 KB and
# some Linux builds little more, which crashes it. Every thread started after this line gets 32 MB.
threading.stack_size(32 * 1024 * 1024)

APP = "Odd Pixel Sound Engine"
VERSION = "7.0.6"
FROZEN = getattr(sys, "frozen", False)
BASE = getattr(sys, "_MEIPASS", os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
WEB = os.path.join(BASE, "web")
SHIM = os.path.join(BASE, "desktop", "worker_desktop.js")


# ------------------------------------------------------------------ where things live

def documents_dir():
    if sys.platform == "win32":  # the real Documents folder, even when it's moved to OneDrive
        try:
            import ctypes
            from ctypes import wintypes
            buf = ctypes.create_unicode_buffer(wintypes.MAX_PATH)
            if ctypes.windll.shell32.SHGetFolderPathW(None, 5, None, 0, buf) == 0 and buf.value:
                return buf.value
        except Exception:
            pass
    return os.path.join(os.path.expanduser("~"), "Documents")


def app_support_dir():
    if sys.platform == "win32":
        root = os.environ.get("LOCALAPPDATA") or os.path.join(os.path.expanduser("~"), "AppData", "Local")
        return os.path.join(root, "OddPixelSoundEngine")
    if sys.platform == "darwin":
        return os.path.join(os.path.expanduser("~"), "Library", "Application Support", APP)
    root = os.environ.get("XDG_DATA_HOME") or os.path.join(os.path.expanduser("~"), ".local", "share")
    return os.path.join(root, "odd-pixel-sound-engine")


DATA = os.environ.get("OPS_DATA_DIR") or os.path.join(documents_dir(), APP)
SUPPORT = os.environ.get("OPS_SUPPORT_DIR") or app_support_dir()
PROJECTS = os.path.join(DATA, "projects")
DELETED = os.path.join(DATA, "deleted")
LOGS = os.path.join(SUPPORT, "logs")
LOG_FILE = os.path.join(LOGS, "engine.log")
for d in (PROJECTS, DELETED, LOGS):
    os.makedirs(d, exist_ok=True)

log = logging.getLogger("ops")
log.setLevel(logging.INFO)
_h = RotatingFileHandler(LOG_FILE, maxBytes=1_000_000, backupCount=3, encoding="utf-8")
_h.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
log.addHandler(_h)
if not FROZEN:
    log.addHandler(logging.StreamHandler())


# ------------------------------------------------------------------ the engine (same files the web app uses)

def load_engine():
    """Copy web/engine/*.py.txt into a cache folder as .py files and import web.py from there."""
    src = os.path.join(WEB, "engine")
    names = sorted(f for f in os.listdir(src) if f.endswith(".txt"))
    h = hashlib.sha256()
    for f in names:
        with open(os.path.join(src, f), "rb") as fh:
            h.update(f.encode() + fh.read())
    dest = os.path.join(SUPPORT, "engine-" + h.hexdigest()[:12])
    if not os.path.isfile(os.path.join(dest, "web.py")):
        tmp = dest + ".tmp%d" % os.getpid()
        os.makedirs(tmp, exist_ok=True)
        for f in names:
            shutil.copyfile(os.path.join(src, f), os.path.join(tmp, f[:-4]))
        try:
            os.replace(tmp, dest)
        except OSError:  # another copy of the app got there first
            shutil.rmtree(tmp, ignore_errors=True)
    for old in os.listdir(SUPPORT):  # tidy up earlier engine versions
        if old.startswith("engine-") and os.path.join(SUPPORT, old) != dest:
            shutil.rmtree(os.path.join(SUPPORT, old), ignore_errors=True)
    sys.path.insert(0, dest)
    import web
    return web


WEB_ENGINE = None
ENGINE_LOCK = threading.Lock()  # the engine's caches aren't thread-safe: one call at a time, in order
ENGINE_CMDS = {"catalog", "render", "audition", "suggest", "render_cue", "render_sfx", "export", "clear_cache",
               "media_put", "media_list"}


try:
    import soundfile  # bundled with the app builds: libsndfile, which encodes FLAC, OGG Vorbis and MP3 (LAME)
except Exception:
    soundfile = None

# Compressed formats all go through the bundled encoder, so every computer makes the same files.
AUDIO_FORMATS = {
    "flac": dict(format="FLAC"),  # lossless; 16 or 24 bit, from the export's bit depth
    "ogg": dict(format="OGG", subtype="VORBIS", compression_level=0.3),  # about Vorbis quality 7
    "mp3": dict(format="MP3", subtype="MPEG_LAYER_III", bitrate_mode="CONSTANT", compression_level=0.0),  # 320 kbps
}


def available_formats():
    out = ["wav"]
    if soundfile is not None:
        have = soundfile.available_formats()
        out += [f for f, kw in AUDIO_FORMATS.items() if kw["format"] in have]
    return out


FORMATS_OK = available_formats()


def engine_call(cmd, args):
    """Returns (head dict, binary payload)."""
    if cmd not in ENGINE_CMDS:
        raise ValueError("unknown command " + str(cmd))
    with ENGINE_LOCK:
        if cmd in MEDIA_CMDS and args:
            load_media(args[0])
        t0 = time.perf_counter()
        res = getattr(WEB_ENGINE, cmd)(*args)
        ms = round((time.perf_counter() - t0) * 1000)
    if isinstance(res, dict) and "L" in res:
        L = np.ascontiguousarray(res["L"], np.float32)
        R = np.ascontiguousarray(res["R"], np.float32)
        stats = json.loads(res["stats"])
        stats["render_ms"] = ms
        head, body = {"kind": "audio", "n": int(L.size), "stats": stats}, L.tobytes() + R.tobytes()
        if res.get("P") is not None:  # the parts' shares (int16), for instant mute and solo
            P = np.ascontiguousarray(res["P"], np.int16)
            head["np"], body = int(P.size), body + P.tobytes()
        return head, body
    if isinstance(res, (bytes, bytearray)):
        return {"kind": "bytes"}, bytes(res)
    return {"kind": "text", "text": "" if res is None else str(res)}, b""


# ------------------------------------------------------------------ projects on disk

ID_OK = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def project_dir(pid):
    if not isinstance(pid, str) or not ID_OK.match(pid):
        raise ValueError("bad project id")
    return os.path.join(PROJECTS, pid)


def media_path(pid, mid):
    if not isinstance(mid, str) or not ID_OK.match(mid):
        raise ValueError("bad recording id")
    return os.path.join(project_dir(pid), "media", mid + ".wav")


MEDIA_CMDS = ("render", "render_cue", "render_sfx", "audition", "export")  # the ones that may play recordings


def load_media(song_json):
    """Put the project's recordings into the engine (once per run): they live in the project's media folder."""
    song = json.loads(song_json) if isinstance(song_json, str) else song_json
    for mid in WEB_ENGINE.media_used(song):
        if mid not in WEB_ENGINE.MEDIA:
            f = media_path(song.get("id"), mid)
            if os.path.isfile(f):
                with open(f, "rb") as fh:
                    WEB_ENGINE.media_put(mid, fh.read())


def save_media(pid, mid, data):
    """A recording imported in the page: the WAV the page made from it (44.1 kHz float, mono)."""
    if len(data) > 64 * 1024 * 1024:
        raise ValueError("recording too large")
    f = media_path(pid, mid)
    os.makedirs(os.path.dirname(f), exist_ok=True)
    with ENGINE_LOCK:
        info = json.loads(WEB_ENGINE.media_put(mid, data))  # also checks it's a readable WAV
    tmp = f + ".tmp"
    with open(tmp, "wb") as fh:
        fh.write(data)
    os.replace(tmp, f)
    return info


def media_names(obj):
    """{recording id: its name} from anything that uses recordings: a song, a sound effect or a part."""
    out = {}

    def walk(o):
        if isinstance(o, dict):
            if o.get("media") and isinstance(o.get("media"), str):
                out.setdefault(o["media"], o.get("media_name") or "recording")
            for v in o.values():
                walk(v)
        elif isinstance(o, list):
            for v in o:
                walk(v)
    walk(obj)
    return out


def export_project_file(song):
    """One .ops.json with the project's recordings inside (base64 WAV), in Documents/.../Project files, so a
    project can move to another computer or to the browser version (Import project)."""
    import base64
    save_project(song)
    media = {}
    for mid in WEB_ENGINE.media_used(song):
        f = media_path(song.get("id"), mid)
        if os.path.isfile(f):
            name = media_names(song).get(mid, mid)
            with open(f, "rb") as fh:
                media[mid] = {"name": name, "wav": base64.b64encode(fh.read()).decode()}
    folder = os.path.join(DATA, "Project files")
    os.makedirs(folder, exist_ok=True)
    name = WEB_ENGINE._slug(song.get("name")) + ".ops.json"
    write_json(os.path.join(folder, name), dict(song, media=media) if media else song)
    return {"name": name, "folder": folder, "recordings": len(media)}


PRESETS = os.path.join(DATA, "presets")


def list_presets():
    """Your preset library: plain .json files (one per preset) you can back up or share."""
    out = []
    if os.path.isdir(PRESETS):
        for f in sorted(os.listdir(PRESETS)):
            if f.endswith(".json"):
                try:
                    with open(os.path.join(PRESETS, f), encoding="utf-8") as fh:
                        p = json.load(fh)
                    if isinstance(p, dict) and p.get("kind") in ("sfx", "part") and isinstance(p.get("data"), dict):
                        out.append(p)
                except Exception as e:
                    log.warning("skipped preset %s: %s", f, e)
    out.sort(key=lambda p: -(p.get("created") or 0))
    return {"presets": out}


def save_preset(preset, pid=None):
    """A sound-effect preset carries the recordings it uses, so it works in any project."""
    import base64
    if not isinstance(preset, dict) or preset.get("kind") not in ("sfx", "part") or not ID_OK.match(str(preset.get("id", ""))):
        raise ValueError("bad preset")
    if pid:  # sound effects, audio parts and drum rows carry the recordings they use
        media = {}
        for mid, name in media_names(preset["data"]).items():
            f = media_path(pid, mid)
            if not os.path.isfile(f):
                raise ValueError("the recording \u201c%s\u201d is missing from this project" % name)
            with open(f, "rb") as fh:
                media[mid] = {"name": name, "wav": base64.b64encode(fh.read()).decode()}
        if media:
            preset["media"] = media
    write_json(os.path.join(PRESETS, preset["id"] + ".json"), preset)
    return {"ok": True, "id": preset["id"]}


def delete_preset(pid):
    if not isinstance(pid, str) or not ID_OK.match(pid):
        raise ValueError("bad preset id")
    f = os.path.join(PRESETS, pid + ".json")
    if os.path.isfile(f):
        os.remove(f)
    return {"ok": True}


def write_json(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(obj, fh, indent=1)
    os.replace(tmp, path)  # never leaves a half-written project behind


def list_projects():
    out = []
    for pid in sorted(os.listdir(PROJECTS)):
        f = os.path.join(PROJECTS, pid, "project.ops.json")
        if ID_OK.match(pid) and os.path.isfile(f):
            try:
                with open(f, encoding="utf-8") as fh:
                    out.append(json.load(fh))
            except Exception as e:
                log.warning("skipped unreadable project %s: %s", pid, e)
    return out


def save_project(song):
    write_json(os.path.join(project_dir(song.get("id")), "project.ops.json"), song)
    return {"ok": True}


def delete_project(pid):
    src = project_dir(pid)
    if os.path.isdir(src):
        shutil.move(src, os.path.join(DELETED, pid + "-" + time.strftime("%Y%m%d-%H%M%S")))
    return {"ok": True}


HKEEP = 25


def history_save(song):
    hdir = os.path.join(project_dir(song.get("id")), "history")
    os.makedirs(hdir, exist_ok=True)
    files = sorted(f for f in os.listdir(hdir) if f.endswith(".json"))
    if files:  # skip a snapshot that changes nothing that matters
        try:
            with open(os.path.join(hdir, files[-1]), encoding="utf-8") as fh:
                last = json.load(fh)
            if last.get("parts") == song.get("parts") and last.get("bpm") == song.get("bpm"):
                return {"ok": True, "skipped": True}
        except Exception:
            pass
    stamp = time.strftime("%Y%m%d-%H%M%S")
    write_json(os.path.join(hdir, stamp + ".json"), song)
    files = sorted(f for f in os.listdir(hdir) if f.endswith(".json"))
    for f in files[:-HKEEP]:
        os.remove(os.path.join(hdir, f))
    return {"ok": True}


def history_list(pid):
    hdir = os.path.join(project_dir(pid), "history")
    if not os.path.isdir(hdir):
        return []
    out = []
    for f in sorted((f for f in os.listdir(hdir) if f.endswith(".json")), reverse=True):
        try:
            with open(os.path.join(hdir, f), encoding="utf-8") as fh:
                out.append({"stamp": f[:-5], "song": json.load(fh)})
        except Exception:
            pass
    return out


def encode_audio(wav, fmt, album, bits):
    """Replace a WAV file with FLAC, OGG or MP3, tagged with title, artist and album."""
    # whole-number samples straight from a 16/24-bit WAV, so FLAC is a bit-exact copy; float WAVs stay float
    pcm = soundfile.info(wav).subtype.startswith("PCM")
    data, sr = soundfile.read(wav, dtype="int32" if pcm else "float32", always_2d=True)
    kw = dict(AUDIO_FORMATS[fmt])
    if fmt == "flac":
        kw["subtype"] = "PCM_16" if bits == 16 else "PCM_24"  # FLAC has no float: "float" exports become 24 bit
    out = os.path.splitext(wav)[0] + "." + fmt
    with soundfile.SoundFile(out, "w", sr, data.shape[1], **kw) as f:
        # MP3 tags here are Latin-1 only, so accents are spelled out plainly there ("Příliš" -> "Prilis")
        tag = (lambda t: unicodedata.normalize("NFKD", t).encode("ascii", "ignore").decode()) if fmt == "mp3" else str
        f.title = tag(os.path.splitext(os.path.basename(wav))[0])
        f.artist = "Odd Pixel"
        if album:
            f.album = tag(album)
        f.comment = "Made with Odd Pixel Sound Engine"
        f.write(data)
    os.remove(wav)


def export_to_disk(song, options, fmt):
    pid = song.get("id")
    data = engine_call("export", [json.dumps(song), json.dumps(options)])[1]
    stamp = os.path.join(project_dir(pid), "exports", time.strftime("%Y-%m-%d %H.%M.%S"))
    dest, n = stamp, 1
    while os.path.exists(dest):  # two exports in the same second each get their own folder
        n += 1
        dest = "%s (%d)" % (stamp, n)
    os.makedirs(dest)
    root = os.path.realpath(dest)
    files = 0
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        for info in z.infolist():
            if info.is_dir():
                continue
            rel = info.filename.split("/", 1)[-1]  # drop the zip's top folder: the dated folder is the export
            out = os.path.realpath(os.path.join(dest, *rel.split("/")))
            if not out.startswith(root + os.sep):
                continue
            os.makedirs(os.path.dirname(out), exist_ok=True)
            with open(out, "wb") as fh:
                fh.write(z.read(info))
            files += 1
    if fmt != "wav":
        if fmt not in FORMATS_OK:
            raise RuntimeError(fmt.upper() + " export isn't available in this copy of the app")
        from concurrent.futures import ThreadPoolExecutor
        packs = [os.path.join(root, d) + os.sep for d in ("godot", "unity")]
        unreal = os.path.join(root, "unreal") + os.sep
        # Godot and Unity can't import FLAC, and MP3 loops get a gap from the encoder's start padding: their packs
        # stay WAV unless the format is OGG (which both loop seamlessly). The Unreal pack is always WAV.
        def convert(path):
            p = os.path.realpath(path)
            return not p.startswith(unreal) and (fmt == "ogg" or not any(p.startswith(d) for d in packs))
        jobs = [os.path.join(dp, n) for dp, _, names in os.walk(dest) for n in names
                if n.endswith(".wav") and convert(os.path.join(dp, n))]
        album, bits = song.get("name") or "", options.get("bits", 16)
        with ThreadPoolExecutor(max(2, min(8, os.cpu_count() or 2))) as pool:
            list(pool.map(lambda w: encode_audio(w, fmt, album, bits), jobs))
        for dirpath, _, names in os.walk(dest):  # the sound-effect metadata list names the converted files
            if "metadata.csv" in names:
                p = os.path.join(dirpath, "metadata.csv")
                with open(p, encoding="utf-8", newline="") as fh:
                    txt = fh.read()
                with open(p, "w", encoding="utf-8", newline="") as fh:
                    fh.write(re.sub(r"\.wav(?=,)", "." + fmt, txt))
        if fmt == "ogg":
            for dirpath, _, names in os.walk(dest):  # point the Godot manifest at the .ogg files
                for n in names:
                    if n == "oddpixel_music.json":
                        p = os.path.join(dirpath, n)
                        with open(p, encoding="utf-8") as fh:
                            txt = fh.read()
                        m = json.loads(re.sub(r'\.wav"', '.ogg"', txt))
                        m["format"] = "ogg"
                        write_json(p, m)
    return {"path": dest, "files": files}


def reveal(body):
    if body.get("logs"):
        target = LOGS
    elif body.get("id"):
        target = project_dir(body["id"])
    else:
        target = os.path.realpath(str(body.get("path") or ""))
        if not target.startswith(os.path.realpath(DATA) + os.sep):
            raise ValueError("that folder isn't one of the app's")
    if not os.path.exists(target):
        raise FileNotFoundError("folder not found")
    if sys.platform == "win32":
        os.startfile(target)
    elif sys.platform == "darwin":
        subprocess.Popen(["open", target])
    else:
        subprocess.Popen(["xdg-open", target])
    return {"ok": True}


# ------------------------------------------------------------------ web server

LAST_PING = time.time()
PORT = 0


class Handler(BaseHTTPRequestHandler):
    server_version = "OddPixel/" + VERSION
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):  # quiet: errors are logged by hand
        pass

    def _allowed(self):
        # only this app's own page: blocks other websites (and DNS-rebinding tricks) from reaching the API
        host = self.headers.get("Host", "")
        if host not in ("127.0.0.1:%d" % PORT, "localhost:%d" % PORT):
            return False
        origin = self.headers.get("Origin")
        return origin in (None, "null", "http://127.0.0.1:%d" % PORT, "http://localhost:%d" % PORT)

    def _send(self, code, body, ctype="application/json", extra=None):
        if isinstance(body, (dict, list)):
            body = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        global LAST_PING
        if not self._allowed():
            return self._send(403, {"error": "forbidden"})
        path = unquote(urlparse(self.path).path)
        if path == "/api/env":
            return self._send(200, {"desktop": True, "version": VERSION, "data_dir": DATA, "log": LOG_FILE,
                                    "ffmpeg": "ogg" in FORMATS_OK, "formats": FORMATS_OK, "platform": sys.platform})
        if path == "/api/projects":
            return self._send(200, list_projects())
        if path == "/api/ping":
            LAST_PING = time.time()
            return self._send(200, {"ok": True})
        if path == "/api/presets":
            return self._send(200, list_presets())
        if path == "/api/media":  # a recording's WAV (for drawing it): /api/media?project=<id>&id=<recording id>
            from urllib.parse import parse_qs
            q = parse_qs(urlparse(self.path).query)
            try:
                f = media_path(q.get("project", [""])[0], q.get("id", [""])[0])
            except ValueError as e:
                return self._send(400, {"error": str(e)})
            if not os.path.isfile(f):
                return self._send(404, {"error": "no such recording"})
            with open(f, "rb") as fh:
                return self._send(200, fh.read(), "audio/wav")
        if path in ("", "/"):
            path = "/index.html"
        if path == "/worker.js":
            file = SHIM  # the native engine instead of Pyodide
        else:
            file = os.path.realpath(os.path.join(WEB, *path.lstrip("/").split("/")))
            if not file.startswith(os.path.realpath(WEB) + os.sep) or "/pyodide/" in path:
                return self._send(404, {"error": "not found"})
        if not os.path.isfile(file):
            return self._send(404, {"error": "not found"})
        with open(file, "rb") as fh:
            data = fh.read()
        ctype = mimetypes.guess_type(file)[0] or "application/octet-stream"
        if file.endswith(".js"):
            ctype = "text/javascript"
        if ctype.startswith("text/") or ctype == "application/json":
            ctype += "; charset=utf-8"
        self._send(200, data, ctype)

    def do_POST(self):
        global LAST_PING
        if not self._allowed():
            return self._send(403, {"error": "forbidden"})
        url = urlparse(self.path)
        path = url.path
        try:
            n = int(self.headers.get("Content-Length") or 0)
            raw = self.rfile.read(n) if n else b"{}"
            if path == "/api/media":  # raw WAV bytes: /api/media?project=<id>&id=<recording id>
                from urllib.parse import parse_qs
                q = parse_qs(url.query)
                return self._send(200, save_media(q.get("project", [""])[0], q.get("id", [""])[0], raw))
            body = json.loads(raw or b"{}")
            LAST_PING = time.time()
            if path == "/api/engine":
                head, payload = engine_call(body.get("cmd"), body.get("args") or [])
                hj = json.dumps(head).encode()
                return self._send(200, struct.pack("<I", len(hj)) + hj + payload, "application/octet-stream")
            if path == "/api/ping":
                return self._send(200, {"ok": True})
            if path == "/api/project/save":
                return self._send(200, save_project(body["song"]))
            if path == "/api/project/export_file":
                return self._send(200, export_project_file(body["song"]))
            if path == "/api/presets/save":
                return self._send(200, save_preset(body["preset"], body.get("project")))
            if path == "/api/presets/delete":
                return self._send(200, delete_preset(body["id"]))
            if path == "/api/project/delete":
                return self._send(200, delete_project(body["id"]))
            if path == "/api/history/save":
                return self._send(200, history_save(body["song"]))
            if path == "/api/history/list":
                return self._send(200, history_list(body["id"]))
            if path == "/api/export_to_disk":
                return self._send(200, export_to_disk(body["song"], body.get("options") or {}, body.get("fmt") or "wav"))
            if path == "/api/reveal":
                return self._send(200, reveal(body))
            if path == "/api/log":
                log.info("page: %s", str(body.get("message"))[:2000])
                return self._send(200, {"ok": True})
            return self._send(404, {"error": "unknown call " + path})
        except Exception as e:
            log.error("%s failed: %s\n%s", path, e, traceback.format_exc())
            msg = str(e).strip().splitlines()[-1] if str(e).strip() else type(e).__name__
            return self._send(500, {"error": msg[:600]})


# ------------------------------------------------------------------ the app window

def find_app_browser():
    """A Chromium browser that can open the app as its own window (Edge comes with every Windows PC)."""
    if sys.platform == "win32":
        cands = []
        for root in (os.environ.get("ProgramFiles(x86)"), os.environ.get("ProgramFiles"), os.environ.get("LOCALAPPDATA")):
            if root:
                cands += [os.path.join(root, "Microsoft", "Edge", "Application", "msedge.exe"),
                          os.path.join(root, "Google", "Chrome", "Application", "chrome.exe"),
                          os.path.join(root, "BraveSoftware", "Brave-Browser", "Application", "brave.exe")]
    elif sys.platform == "darwin":
        cands = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
                 "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
                 "/Applications/Chromium.app/Contents/MacOS/Chromium",
                 "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"]
        cands += [os.path.expanduser("~") + c for c in cands]
    else:
        cands = [shutil.which(n) for n in ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser",
                                           "microsoft-edge", "microsoft-edge-stable", "brave-browser")]
    return next((c for c in cands if c and os.path.isfile(c)), None)


def open_window(url):
    """Returns the window's process when it has its own, so the app can quit when it closes; else None."""
    exe = find_app_browser()
    if exe:
        profile = os.path.join(SUPPORT, "window")  # its own profile: its own window, and settings that stay
        args = [exe, "--app=" + url, "--user-data-dir=" + profile, "--no-first-run", "--no-default-browser-check",
                "--window-size=1440,900", "--autoplay-policy=no-user-gesture-required"]
        try:
            return subprocess.Popen(args)
        except Exception as e:
            log.warning("couldn't start %s: %s", exe, e)
    webbrowser.open(url)  # no Chromium browser: a tab in the default browser instead
    return None


def already_running():
    """If the app is already open, bring up another window on it instead of starting a second engine."""
    try:
        with open(os.path.join(SUPPORT, "port"), encoding="utf-8") as fh:
            port = int(fh.read().strip())
        with socket.create_connection(("127.0.0.1", port), timeout=1) as s:
            s.sendall(b"GET /api/env HTTP/1.1\r\nHost: 127.0.0.1:%d\r\nConnection: close\r\n\r\n" % port)
            if b'"desktop": true' in s.recv(4096):
                return port
    except Exception:
        pass
    return None


def say(msg):
    if FROZEN:  # from source, the log already prints to the terminal
        print(msg, flush=True)
    log.info("selftest: %s", msg)


def selftest():
    """Used by the GitHub build: proves the packed app can load, render and export (WAV, OGG, MIDI)."""
    global WEB_ENGINE
    WEB_ENGINE = load_engine()
    with open(os.path.join(WEB, "examples.json"), encoding="utf-8") as fh:
        song = dict(json.load(fh)[0], id="selftest")
    # an imported recording (saved to the project folder, then loaded back from it) in a sound with a variation set
    from scipy.io import wavfile
    t = np.arange(int(0.6 * 48000)) / 48000
    b = io.BytesIO()
    wavfile.write(b, 48000, (np.stack([np.sin(2 * np.pi * 220 * t), np.sin(2 * np.pi * 330 * t)], 1) * 0.4 * np.exp(-4 * t)[:, None]).astype(np.float32))
    save_media("selftest", "rec1", b.getvalue())
    WEB_ENGINE.MEDIA.clear()  # so the render below has to load it from the project folder
    song["sfx"] = [{"id": "fx1", "name": "Selftest hit", "reverb": 0.2, "crush": 0, "width": 0.3, "variation": 0,
                    "set": 3, "pitch_range": 1, "vol_range": 2,
                    "layers": [{"type": "sample", "media": "rec1", "params": {"fade": 0.05}, "start": 0, "gain": 0.8, "pitch": 0},
                               {"type": "noise_burst", "params": {"length": 0.1}, "start": 0, "gain": 0.4, "pitch": 0}]}]
    head, _ = engine_call("render_sfx", [json.dumps(song), "fx1", 2])
    assert head["kind"] == "audio" and head["n"] > 0.6 * WEB_ENGINE.SR * 0.8, head
    say("recording + variation ok: %d samples, %s semitones, %s dB" % (head["n"], head["stats"]["pitch"], head["stats"]["gain_db"]))
    save_preset({"id": "selftestp", "kind": "sfx", "name": "Selftest", "created": 1, "data": song["sfx"][0]}, "selftest")
    p = next(x for x in list_presets()["presets"] if x["id"] == "selftestp")
    assert "rec1" in p.get("media", {}), "preset lost its recording"
    delete_preset("selftestp")
    assert not any(x["id"] == "selftestp" for x in list_presets()["presets"])
    say("presets ok: saved with its recording, listed, deleted")
    eqsong = json.loads(json.dumps(song))
    eqsong["parts"][0]["eq"] = {"on": True, "bands": [{"type": "hp", "f": 200, "slope": 24}, {"type": "peak", "f": 3000, "g": 6, "q": 1}]}
    a, _ = engine_call("render", [json.dumps(song), "loop"])
    b2, _ = engine_call("render", [json.dumps(eqsong), "loop"])
    pid0 = song["parts"][0]["id"]
    assert b2["stats"]["seam_ok"] and a["stats"]["meters"][pid0]["peak"] != b2["stats"]["meters"][pid0]["peak"], "EQ had no effect"
    say("EQ ok: part peak %s -> %s dB, loop still seamless" % (a["stats"]["meters"][pid0]["peak"], b2["stats"]["meters"][pid0]["peak"]))
    head, _ = engine_call("render", [json.dumps(song), "loop"])
    assert head["kind"] == "audio" and head["n"] > 0, head
    say("render ok: %d samples in %d ms, %s LUFS" % (head["n"], head["stats"]["render_ms"], head["stats"]["lufs"]))
    opts = {"loop": True, "midi": True, "godot": True, "unity": True, "unreal": True, "sfx": True, "bits": 16}
    assert FORMATS_OK == ["wav", "flac", "ogg", "mp3"], "encoders missing: " + str(FORMATS_OK)
    for fmt in FORMATS_OK:
        out = {}  # on a thread, like a real request: catches stack-size crashes in the encoders
        t = threading.Thread(target=lambda: out.update(r=export_to_disk(song, opts, fmt)))
        t.start(); t.join()
        assert "r" in out, "export %s failed (see the log)" % fmt
        r = out["r"]
        exts = {os.path.splitext(n)[1] for _, _, ns in os.walk(r["path"]) for n in ns}
        assert ("." + fmt) in exts and ".mid" in exts, exts
        pack = {os.path.splitext(n)[1] for _, _, ns in os.walk(os.path.join(r["path"], "godot", "music")) for n in ns
                if n.endswith((".wav", ".ogg", ".mp3", ".flac"))}
        assert pack == {".ogg" if fmt == "ogg" else ".wav"}, "Godot pack: %s" % pack
        unity = os.path.join(r["path"], "unity", "OddPixelMusic")
        assert os.path.isfile(os.path.join(unity, "OddPixelMusic.cs")), "Unity script missing"
        um = json.load(open(os.path.join(unity, "Resources", "OddPixelMusic", "oddpixel_music.json"), encoding="utf-8"))
        assert um["tracks"] and um["sfx"][0]["files"], "Unity manifest"
        uext = {os.path.splitext(n)[1] for _, _, ns in os.walk(os.path.join(unity, "Resources")) for n in ns if not n.endswith(".json")}
        assert uext == {".ogg" if fmt == "ogg" else ".wav"}, "Unity pack: %s" % uext
        rext = {os.path.splitext(n)[1] for _, _, ns in os.walk(os.path.join(r["path"], "unreal")) for n in ns if not n.endswith((".csv", ".txt"))}
        assert rext == {".wav"}, "Unreal pack: %s" % rext
        sfx = sorted(n for _, _, ns in os.walk(os.path.join(r["path"], "sfx")) for n in ns if n != "metadata.csv")
        assert sfx == ["sfx_selftest_hit_%02d.%s" % (i, fmt) for i in (1, 2, 3)], sfx
        say("export %s ok: %d files" % (fmt, r["files"]))
    # 48 kHz, mono sound effects, loop points in the loop file
    data = engine_call("export", [json.dumps(song), json.dumps({"loop": True, "sfx": True, "rate": 48000, "mono_sfx": True})])[1]
    import warnings
    from scipy.io import wavfile
    warnings.filterwarnings("ignore", "Chunk", wavfile.WavFileWarning)  # scipy skips the loop-point chunk: expected
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        names = z.namelist()
        loop = z.read(next(n for n in names if n.count("/") == 1 and n.endswith(".wav")))
        sr, _ = wavfile.read(io.BytesIO(loop))
        assert sr == 48000 and b"smpl" in loop, "48 kHz loop with loop points"
        sr, x = wavfile.read(io.BytesIO(z.read(next(n for n in names if "/sfx/" in n))))
        assert sr == 48000 and x.ndim == 1, "48 kHz mono sound effect"
    say("48 kHz, mono and loop points ok")
    # 24-bit with dither, to WAV and to FLAC
    r = export_to_disk(song, {"loop": True, "bits": 24}, "flac")
    f = next(os.path.join(d, n) for d, _, ns in os.walk(r["path"]) for n in ns if n.endswith(".flac"))
    assert soundfile.info(f).subtype == "PCM_24", soundfile.info(f).subtype
    d24 = engine_call("export", [json.dumps(song), json.dumps({"loop": True, "bits": 24})])[1]
    with zipfile.ZipFile(io.BytesIO(d24)) as z:
        w = z.read(next(n for n in z.namelist() if n.count("/") == 1 and n.endswith(".wav")))
    assert soundfile.info(io.BytesIO(w)).subtype == "PCM_24" and b"smpl" in w, "24-bit loop"
    say("24-bit (dithered) WAV and FLAC ok")
    # song sections as named markers, and the tempo, in the song file
    with open(os.path.join(WEB, "examples.json"), encoding="utf-8") as fh:
        arr = next(e for e in json.load(fh) if (e.get("song") or {}).get("sections"))
    arr = dict(arr, id="selftest")
    with zipfile.ZipFile(io.BytesIO(engine_call("export", [json.dumps(arr), json.dumps({"song": True})])[1])) as z:
        w = z.read(next(n for n in z.namelist() if n.endswith("_song.wav")))
    assert b"cue " in w and b"labl" in w and b"acid" in w, "markers and tempo in the song file"
    assert all(s["name"].encode() in w for s in arr["song"]["sections"]), "section names"
    # compressor with full settings reports its gain reduction
    cs = json.loads(json.dumps(song))
    cs["parts"][0]["fx"] = [{"type": "compress", "amount": 0.5, "params": {"thresh": -30, "ratio": 6, "attack": 3, "release": 100, "knee": 4, "makeup": 4}}]
    h, _ = engine_call("render", [json.dumps(cs), "loop"])
    assert h["stats"]["gr"][cs["parts"][0]["id"]]["max"] > 1, h["stats"]["gr"]
    say("song markers, tempo and compressor gain reduction ok")
    # v7: time signatures, and recordings in music parts (an audio loop, stretched to the tempo, and a drum row)
    ms = json.loads(json.dumps(song))
    ms["meter"] = "7/8"
    for p_ in ms["parts"]:
        if p_.get("notes"):
            p_["notes"] = WEB_ENGINE._fit_steps(p_["notes"], 16, 14)
        for r_ in p_.get("rows") or []:
            r_["pattern"] = WEB_ENGINE._fit_pattern(r_["pattern"], 16, 14, int(ms["bars"]))
    t = np.arange(int(3.0 * 48000)) / 48000
    b = io.BytesIO()
    wavfile.write(b, 48000, (0.4 * np.sin(2 * np.pi * 440 * t)).astype(np.float32))
    save_media("selftest", "loop7", b.getvalue())
    ms["parts"].append({"id": "au", "name": "Audio", "kind": "audio", "media": "loop7", "media_name": "loop", "gain": 0.8,
                        "fx": [], "auto": [], "send": {}, "clip": {"bars": 2, "fit": "stretch"}})
    ms["parts"][0]["rows"].append({"sound": "rec", "media": "rec1", "media_name": "hit", "gain": 0.8,
                                   "pattern": "x" + "." * (14 * int(ms["bars"]) - 1), "rec": {"length": 0.2, "pitch": 3}})
    WEB_ENGINE.MEDIA.clear()
    h, _ = engine_call("render", [json.dumps(ms), "loop"])
    want = int(ms["bars"]) * 14 * 15 / float(ms["bpm"])
    assert abs(h["stats"]["seconds"] - want) < 0.01 and h["stats"]["seam_ok"], h["stats"]
    with zipfile.ZipFile(io.BytesIO(engine_call("export", [json.dumps(ms), json.dumps({"loop": True, "midi": True, "godot": True})])[1])) as z:
        man = json.loads(z.read(next(n for n in z.namelist() if n.endswith("oddpixel_music.json"))))
        mid = z.read(next(n for n in z.namelist() if n.endswith(".mid")))
    tr = list(man["tracks"].values())[0]
    assert tr["beats_per_bar"] == 7 and abs(tr["bar_seconds"] - want / int(ms["bars"])) < 1e-6, tr
    assert b"\xff\x58\x04\x07\x03" in mid, "MIDI time signature"
    assert sorted(WEB_ENGINE.media_used(ms)) == ["loop7", "rec1"], WEB_ENGINE.media_used(ms)
    say("7/8, audio part and recording drum row ok: %.3f s loop" % h["stats"]["seconds"])
    # each part's share of the mix (instant mute and solo): the mix itself must not change
    ps = json.loads(json.dumps(song))
    ps["parts"][1]["mute"] = True
    a = WEB_ENGINE.render(json.dumps(ps), "loop")
    b2 = WEB_ENGINE.render(json.dumps(ps), "loop", True)
    ids = json.loads(b2["stats"])["part_ids"]
    assert ps["parts"][1]["id"] in ids and "__fx" in ids and len(b2["P"]) == len(ids) * 2 * len(b2["L"]), ids
    assert float(np.abs(np.asarray(a["L"]) - np.asarray(b2["L"])).max()) < 1e-4, "part shares changed the mix"
    say("part shares ok: %d shares" % len(ids))
    shutil.rmtree(project_dir("selftest"), ignore_errors=True)
    say("selftest passed")


PREFERRED_PORT = 52501  # the same address every launch, so the page's own settings (kept by the browser per address) stay


def make_server(port):
    """Listen on `port`, or on PREFERRED_PORT, or on any free port, in that order."""
    for p in ([port] if port else []) + [PREFERRED_PORT, 0]:
        try:
            return ThreadingHTTPServer(("127.0.0.1", p), Handler)
        except OSError:
            continue


def pid_alive(pid):
    if sys.platform == "win32":
        import ctypes
        from ctypes import wintypes
        k = ctypes.WinDLL("kernel32", use_last_error=True)
        k.OpenProcess.restype = wintypes.HANDLE
        k.OpenProcess.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
        k.WaitForSingleObject.restype = wintypes.DWORD
        k.WaitForSingleObject.argtypes = (wintypes.HANDLE, wintypes.DWORD)
        k.CloseHandle.argtypes = (wintypes.HANDLE,)
        h = k.OpenProcess(0x00100000, False, pid)  # SYNCHRONIZE
        if not h:
            return False
        try:
            return k.WaitForSingleObject(h, 0) == 0x102  # WAIT_TIMEOUT: still running
        finally:
            k.CloseHandle(h)
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def main():
    global WEB_ENGINE, PORT
    ap = argparse.ArgumentParser(description=APP)
    ap.add_argument("--no-window", action="store_true", help="don't open a window (testing, or run by the Electron app)")
    ap.add_argument("--port", type=int, default=0)
    ap.add_argument("--port-file", help="write the port here once the engine is ready (used by the Electron app)")
    ap.add_argument("--parent-pid", type=int, help="quit when this process ends (the Electron app)")
    ap.add_argument("--selftest", action="store_true", help="render and export an example, then quit")
    a = ap.parse_args()
    if a.selftest:
        return selftest()
    if not a.no_window:
        port = already_running()
        if port:
            open_window("http://127.0.0.1:%d/" % port)
            return
    log.info("%s %s starting (data: %s)", APP, VERSION, DATA)
    WEB_ENGINE = load_engine()
    srv = make_server(a.port)
    srv.daemon_threads = True
    PORT = srv.server_address[1]
    with open(os.path.join(SUPPORT, "port"), "w", encoding="utf-8") as fh:
        fh.write(str(PORT))
    url = "http://127.0.0.1:%d/" % PORT
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    log.info("serving %s", url)
    if a.port_file:
        tmp = a.port_file + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            fh.write(str(PORT))
        os.replace(tmp, a.port_file)
    if a.no_window:
        if sys.stdout:
            print(url, flush=True)
        try:
            while True:
                time.sleep(1)
                if a.parent_pid and not pid_alive(a.parent_pid):
                    log.info("app closed, stopping")
                    break
        except KeyboardInterrupt:
            pass
        srv.shutdown()
        return
    proc = open_window(url)
    started = time.time()
    while True:  # quit when the window closes, or when no page has been heard from for a while
        time.sleep(2)
        if proc is not None and proc.poll() is not None:
            # a browser that was already running may hand the window over and exit at once: then fall back to pings
            if time.time() - started < 10:
                proc = None
            else:
                break
        if time.time() - LAST_PING > (45 if proc is None else 600) and time.time() - started > 60:
            break
    log.info("window closed, stopping")
    srv.shutdown()


if __name__ == "__main__":
    try:
        main()
    except Exception:
        log.error("crashed:\n%s", traceback.format_exc())
        if "--selftest" in sys.argv:  # exit quietly with an error code (a windowed build would show a dialog)
            sys.exit(1)
        raise
