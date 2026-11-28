// Odd Pixel Sound Engine — desktop app (Electron).
// Electron draws the interface (the same web app as the browser version, with the same Chromium on every system);
// the native Python engine (desktop/serve.py, packed by PyInstaller into resources/engine) runs hidden beside it
// and serves the page and the engine API on 127.0.0.1.
const { app, BrowserWindow, Menu, shell, dialog, session } = require("electron");
const path = require("path");
const fs = require("fs");
const os = require("os");
const http = require("http");
const { spawn } = require("child_process");

const APP = "Odd Pixel Sound Engine";
const HOME = "https://github.com/LinkAnima/Odd-Pixel-Sound-Engine";
const SMOKE = process.argv.includes("--smoke-test"); // used by the GitHub build: start, check, quit
const IS_MAC = process.platform === "darwin";

// AppImages can't set up Chromium's sandbox on some Linux systems (they can't install its helper as root), and
// the window only ever shows this app's own local page, so they run without it. The .deb install keeps it.
if (process.platform === "linux" && (process.env.APPIMAGE || process.argv.includes("--no-sandbox"))) {
  app.commandLine.appendSwitch("no-sandbox");
}

// ------------------------------------------------------------------ one copy at a time
if (!SMOKE && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
  });
}

let win = null, engine = null, base = null, env = null, quitting = false;

// ------------------------------------------------------------------ the engine
function supportDir() {
  if (process.env.OPS_SUPPORT_DIR) return process.env.OPS_SUPPORT_DIR;
  if (process.platform === "win32") return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "OddPixelSoundEngine");
  if (IS_MAC) return path.join(os.homedir(), "Library", "Application Support", APP);
  return path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share"), "odd-pixel-sound-engine");
}
const logDir = () => path.join(supportDir(), "logs");

function engineCommand() {
  const exe = process.platform === "win32" ? "engine.exe" : "engine";
  const packed = app.isPackaged ? path.join(process.resourcesPath, "engine", exe) : path.join(__dirname, "..", "dist", "engine", exe);
  if (fs.existsSync(packed)) return { cmd: packed, args: [] };
  // running from source without a built engine: use Python directly
  return { cmd: process.platform === "win32" ? "python" : "python3", args: [path.join(__dirname, "..", "desktop", "serve.py")] };
}

function startEngine() {
  return new Promise((resolve, reject) => {
    const portFile = path.join(app.getPath("temp"), "oddpixel-engine-" + process.pid + ".port");
    try { fs.unlinkSync(portFile); } catch (e) {}
    const { cmd, args } = engineCommand();
    const child = spawn(cmd, [...args, "--no-window", "--port-file", portFile, "--parent-pid", String(process.pid)],
      { windowsHide: true, stdio: "ignore" });
    engine = child;
    let ready = false;
    const started = Date.now();
    const timer = setInterval(() => {
      let port = null;
      try { port = parseInt(fs.readFileSync(portFile, "utf8"), 10); } catch (e) {}
      if (port) {
        clearInterval(timer); ready = true;
        try { fs.unlinkSync(portFile); } catch (e) {}
        resolve("http://127.0.0.1:" + port + "/");
      } else if (Date.now() - started > 90000) {
        clearInterval(timer); child.kill(); reject(new Error("The engine took too long to start."));
      }
    }, 100);
    child.on("error", (e) => { clearInterval(timer); if (!ready) reject(new Error("The engine couldn't start: " + e.message)); });
    child.on("exit", (code) => {
      clearInterval(timer);
      if (!ready) { reject(new Error("The engine stopped while starting (code " + code + ").")); return; }
      if (engine === child) { engine = null; if (!quitting) engineStopped(code); }
    });
  });
}

function getJSON(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => { let d = ""; res.on("data", (c) => (d += c)); res.on("end", () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } }); }).on("error", reject);
  });
}

async function engineStopped(code) {
  if (SMOKE) { finishSmoke({ ok: false, error: "engine stopped (code " + code + ")" }); return; }
  const r = await dialog.showMessageBox(win, {
    type: "error", title: APP, message: "The sound engine stopped unexpectedly.",
    detail: "Your project is saved on disk. Restart the engine to carry on.\n\nIf it keeps happening, the log is in:\n" + logDir(),
    buttons: ["Restart engine", "Open log folder", "Quit"], defaultId: 0, cancelId: 2,
  });
  if (r.response === 1) shell.openPath(logDir());
  if (r.response === 2) { app.quit(); return; }
  boot();
}

// ------------------------------------------------------------------ the window
const stateFile = () => path.join(app.getPath("userData"), "window.json");
function loadState() { try { return JSON.parse(fs.readFileSync(stateFile(), "utf8")); } catch (e) { return { width: 1440, height: 900 }; } }
function saveState() {
  if (!win || win.isDestroyed()) return;
  const s = Object.assign(win.isMaximized() ? loadState() : win.getBounds(), { maximized: win.isMaximized() });
  try { fs.mkdirSync(path.dirname(stateFile()), { recursive: true }); fs.writeFileSync(stateFile(), JSON.stringify(s)); } catch (e) {}
}

const isOurs = (url) => !!base && typeof url === "string" && url.startsWith(base);

function createWindow() {
  const s = loadState();
  win = new BrowserWindow({
    x: s.x, y: s.y, width: s.width || 1440, height: s.height || 900, minWidth: 960, minHeight: 620,
    title: APP, backgroundColor: "#0E0E10", show: false,
    icon: process.platform === "linux" ? path.join(__dirname, "build", "icon.png") : undefined,
    autoHideMenuBar: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  });
  if (s.maximized) win.maximize();
  win.loadFile(path.join(__dirname, "loading.html"));
  win.once("ready-to-show", () => { if (!SMOKE) win.show(); });

  // links to other sites open in the person's browser; the window itself never leaves the app
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//.test(url) && !isOurs(url)) shell.openExternal(url); return { action: "deny" }; });
  win.webContents.on("will-navigate", (e, url) => { if (!isOurs(url)) { e.preventDefault(); if (/^https?:\/\//.test(url)) shell.openExternal(url); } });

  // save the open project before the window goes (the page also saves as it closes; this waits for it)
  let flushed = false;
  win.on("close", (e) => {
    saveState();
    if (flushed || !isOurs(win.webContents.getURL())) return;
    e.preventDefault(); flushed = true;
    const flush = win.webContents.executeJavaScript(
      "(async () => { try { if (window.App && App.DESK && App.song) await App.api('api/project/save', { song: App.song }); } catch (e) {} return true; })()");
    Promise.race([flush, new Promise((r) => setTimeout(r, 3000))]).finally(() => { if (!win.isDestroyed()) win.close(); });
  });
  win.on("closed", () => { win = null; });
}

async function boot() {
  try {
    base = await startEngine();
    env = await getJSON(base + "api/env").catch(() => null);
    if (win && !win.isDestroyed()) await win.loadURL(base);
    if (SMOKE) runSmoke();
  } catch (e) {
    if (SMOKE) { finishSmoke({ ok: false, error: e.message }); return; }
    const r = await dialog.showMessageBox(win, {
      type: "error", title: APP, message: "The sound engine didn't start.",
      detail: e.message + "\n\nThe log is in:\n" + logDir(), buttons: ["Try again", "Open log folder", "Quit"], defaultId: 0, cancelId: 2,
    });
    if (r.response === 0) return boot();
    if (r.response === 1) shell.openPath(logDir());
    app.quit();
  }
}

// ------------------------------------------------------------------ menus
function page(js) { if (win && isOurs(win.webContents.getURL())) win.webContents.executeJavaScript(js).catch(() => {}); }
function dataDir() { return env && env.data_dir; }

function buildMenu() {
  // Undo / Redo and Space are the page's own shortcuts: the menu shows them but lets the keys through
  // (registerAccelerator: false), so they behave exactly as in the browser version.
  const template = [
    ...(IS_MAC ? [{ label: APP, submenu: [{ role: "about" }, { type: "separator" }, { role: "services" }, { type: "separator" },
      { role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, { type: "separator" }, { role: "quit" }] }] : []),
    { label: "File", submenu: [
      { label: "New or open project…", accelerator: "CmdOrCtrl+O", click: () => page("App.go('projects')") },
      { label: "Show projects folder", click: () => dataDir() && shell.openPath(path.join(dataDir(), "projects")) },
      { type: "separator" },
      { label: "Export…", accelerator: "CmdOrCtrl+E", click: () => page("App.song && App.go('export')") },
      { type: "separator" },
      IS_MAC ? { role: "close" } : { role: "quit", label: "Exit" },
    ] },
    { label: "Edit", submenu: [
      { label: "Undo", accelerator: "CmdOrCtrl+Z", registerAccelerator: false, click: () => page("App.undo(); App.renderView()") },
      { label: "Redo", accelerator: IS_MAC ? "Shift+Cmd+Z" : "Ctrl+Y", registerAccelerator: false, click: () => page("App.redo(); App.renderView()") },
      { type: "separator" }, { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" },
    ] },
    { label: "View", submenu: [
      ...["Projects", "Loop", "Song", "Mix", "Cues", "SFX", "Export"].map((name, i) => ({
        label: name, accelerator: String(i + 1), registerAccelerator: false,
        click: () => page("(v => (v === 'projects' || App.song) && App.go(v))('" + ["projects", "studio", "song", "mix", "cues", "sfx", "export"][i] + "')"),
      })),
      { type: "separator" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { type: "separator" }, { role: "togglefullscreen" },
    ] },
    { role: "windowMenu" },
    { role: "help", submenu: [
      { label: "Keyboard shortcuts  (?)", click: () => page("App.showShortcuts()") },
      { label: "Diagnostics…", click: () => page("App.showDiagnostics()") },
      { label: "Show log folder", click: () => shell.openPath(logDir()) },
      { type: "separator" },
      { label: "Downloads and updates", click: () => shell.openExternal(HOME + "/releases") },
      { label: "Project page", click: () => shell.openExternal(HOME) },
      { type: "separator" },
      { label: "Developer tools", accelerator: IS_MAC ? "Alt+Cmd+I" : "Ctrl+Shift+I", click: () => win && win.webContents.toggleDevTools() },
    ] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ------------------------------------------------------------------ smoke test (GitHub build)
function finishSmoke(result) {
  const out = process.env.OPS_SMOKE_OUT || path.join(app.getPath("userData"), "smoke-test.json");
  try { fs.writeFileSync(out, JSON.stringify(result, null, 2)); } catch (e) {}
  try { console.log(JSON.stringify(result)); } catch (e) {}
  quitting = true; if (engine) engine.kill();
  app.exit(result.ok ? 0 : 1);
}

async function runSmoke() {
  const js = (code) => win.webContents.executeJavaScript(code);
  const until = async (code, seconds) => {
    for (let t = 0; t < seconds * 2; t++) { if (await js(code).catch(() => false)) return true; await new Promise((r) => setTimeout(r, 500)); }
    return false;
  };
  const r = { ok: false, platform: process.platform, arch: process.arch, electron: process.versions.electron };
  try {
    r.engine_ready = await until("!!(window.App && App.engineReady)", 120);
    r.desktop = await js("!!App.DESK && App.DESK.version");
    r.render = await js(`(async () => { const ex = await (await fetch("examples.json")).json();
      const t0 = performance.now(); const res = await App.call("render", ex[0], "loop");
      return { samples: res.L.length, lufs: res.stats.lufs, ms: Math.round(performance.now() - t0) }; })()`);
    // the bundled fonts must have actually loaded (not just "nothing left to load")
    r.fonts = await js(`document.fonts.ready.then(() => { const n = (fam) => [...document.fonts].filter((f) => f.family.replace(/['"]/g, "") === fam && f.status === "loaded").length;
      return { grotesk: n("Space Grotesk") > 0, mono: n("JetBrains Mono") > 0 }; })`);
    r.projects_api = await js("App.api('api/projects').then((l) => Array.isArray(l))");
    r.midi = await js(`Promise.race([navigator.requestMIDIAccess().then((m) => "available (" + m.inputs.size + " inputs)", (e) => "refused: " + e.name),
      new Promise((res) => setTimeout(() => res("no answer"), 5000))])`);
    if (process.env.OPS_SMOKE_SHOT) {
      win.setSize(1440, 900);
      await new Promise((res) => setTimeout(res, 1500));
      fs.writeFileSync(process.env.OPS_SMOKE_SHOT, (await win.webContents.capturePage()).toPNG());
    }
    r.ok = !!(r.engine_ready && r.desktop && r.render && r.render.samples > 0 && r.fonts.grotesk && r.fonts.mono && r.projects_api);
  } catch (e) { r.error = String(e && e.message || e); }
  finishSmoke(r);
}

// ------------------------------------------------------------------ start
app.whenReady().then(() => {
  // the page may use MIDI keyboards (Web MIDI) and the clipboard; nothing else, and only from the app's own page
  const allowed = new Set(["midi", "midiSysex", "clipboard-sanitized-write", "fullscreen"]);
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb, details) => cb(allowed.has(perm) && isOurs(details.requestingUrl || wc.getURL())));
  session.defaultSession.setPermissionCheckHandler((wc, perm, origin) => allowed.has(perm) && isOurs((origin || "") + "/"));
  if (SMOKE) Menu.setApplicationMenu(null); else buildMenu();
  createWindow();
  boot();
});

app.on("window-all-closed", () => { app.quit(); });
app.on("before-quit", () => { quitting = true; });
app.on("will-quit", () => { if (engine) engine.kill(); });
