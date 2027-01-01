// Euterpe's body: a frameless, transparent window with Clawd in it, kept in VS Code's window as if
// it were part of it, or always on top (see "staying in VS Code's window").
// Spawned by the VS Code extension with --euterpe-port/--euterpe-scale, and the connection's token
// in EUTERPE_OVERLAY_TOKEN (the environment, since other users can read a command line);
// `npm run demo` runs a scripted tour without VS Code.
const { app, BrowserWindow, Menu, clipboard, ipcMain, powerMonitor, screen, shell } = require("electron");
const fs = require("fs");
const path = require("path");
const hostWindow = require("./host-window.js");
const { BODY, STAGE, anchorOf, aroundFeet, arrivalFeet, bodyOf, clampInto, cornerAnchor, feetOf, isAnchor, layoutIn, limits, placeAt } = require("./tether.js");

// The extension also runs this app to draw a model sheet (a mascot's preview): no window then.
if (process.argv.some((a) => a.startsWith("--euterpe-sheet="))) {
    require("./render-sheet.js");
    return;
}

// What this process prints goes to the extension's log. Once the extension host is gone, the pipe
// is broken, and printing must not fail (an error in this process would be a dialog on screen).
process.stdout.on("error", () => { });
process.stderr.on("error", () => { });

function argValue(name) {
    const arg = process.argv.find((a) => a.startsWith(`--${name}=`));
    return arg ? arg.split("=").slice(1).join("=") : null;
}

// A mascot pack file: { id, pack } for the page, or null if there's none or it can't be read.
function readMascot(file) {
    if (!file) return null;
    try {
        if (fs.statSync(file).size > 128 * 1024) throw new Error("bigger than 128 KB");
        return { id: path.basename(file).replace(/\.json$/i, ""), pack: JSON.parse(fs.readFileSync(file, "utf8")) };
    } catch (err) {
        console.error(`mascot ${file}: ${err.message}`);
        return null;
    }
}

const port = argValue("euterpe-port");
const token = process.env.EUTERPE_OVERLAY_TOKEN || "";
// DIPs per pixel of the art (euterpe.avatarScale): another one comes through the page (rescale).
let scale = Math.max(1, Math.min(6, Math.round(Number(argValue("euterpe-scale")) || 3)));
// The body to wear, if not Clawd: a mascot pack (renderer/clawd/pack.js checks and draws it). The
// fallback, the default mascot, stands in for a pack that can't be read or drawn, whatever the mind.
const fallbackMascot = readMascot(argValue("euterpe-fallback-mascot"));
const initialMascot = argValue("euterpe-mascot") ? readMascot(argValue("euterpe-mascot")) || fallbackMascot : null;
// Euterpe's colour (euterpe.accentColor, #RRGGBB): the page takes its shades of it (renderer/accent.js).
const accent = /^#[0-9a-f]{6}$/i.test(argValue("euterpe-accent") || "") ? argValue("euterpe-accent") : "";
const screenshotPath = argValue("screenshot");
const screenshotDelay = Number(argValue("screenshot-delay")) || 7000;
const demo = process.argv.includes("--demo") || !!screenshotPath;
// Screenshots and tests render offscreen: nothing appears on (or takes focus from) the desktop.
const offscreen = !!screenshotPath || process.env.EUTERPE_OVERLAY_OFFSCREEN === "1";
// In software, as render-sheet.js draws: on a CI runner's virtual display the GPU's capture can fail.
if (offscreen) app.disableHardwareAcceleration();
const isMac = process.platform === "darwin";
const isWindows = process.platform === "win32";
// Stay in VS Code's window (euterpe.stayInWindow; the extension says when it changes), and whether
// VS Code had the focus when it opened this one: its active window is then the one to stay in.
let stay = argValue("euterpe-stay") !== "0";
const hostFocusedAtStart = process.argv.includes("--euterpe-host-focused");
// Waiting, hidden, in step with the session, for the writer to carry Euterpe out of VS Code's panel
// (--euterpe-standby): then it shows with her under the pointer (takeOver). Until then nothing of
// it is on screen.
let waiting = !offscreen && process.argv.includes("--euterpe-standby");
// How high the window floats. On Windows, the highest level, to stay above other always-on-top
// windows (see keepOnTop). On macOS that level would also cover menus, the Dock and other apps'
// popups; a floating panel is already above every ordinary window, full-screen apps included.
const TOP_LEVEL = isMac ? "floating" : "screen-saver";

// No native occlusion tracking. Chromium marks a window occluded when other windows cover it, and
// every window while the screen is locked or the display is off. For this window that hides the
// child HWND that receives its clicks, and with backgroundThrottling off nothing ever shows it
// again (see reshowInputWindow). An always-on-top overlay that keeps rendering anyway gains
// nothing from occlusion tracking.
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");

// The canvas is 80×64 art pixels; the chat panel and speech bubble live above it. The default
// height is clamped to the screen once it's known (small laptop screens), see fitHeight().
// The writer can give the chat more room by dragging any of its edges or corners: the side held
// follows the pointer and the opposite one stays put. Clawd stands at the window's bottom-right
// corner, so the bottom and right edges carry Clawd along. The default size is also the smallest.
let DEFAULT_W, DEFAULT_H;
function defaults() {
    DEFAULT_W = Math.max(400, 80 * scale + 40);
    DEFAULT_H = 64 * scale + 350;
    // (room for Clawd, a bubble and a (short) chat panel)
    if (app.isReady()) DEFAULT_H = Math.max(64 * scale + 200, Math.min(DEFAULT_H, screen.getPrimaryDisplay().workArea.height));
}
defaults();
function fitHeight() {
    defaults();
    size = { width: DEFAULT_W, height: DEFAULT_H };
}
let size = { width: DEFAULT_W, height: DEFAULT_H };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

let win = null;
const alive = () => !!win && !win.isDestroyed();

// Quitting on purpose (sent off by the extension, or the computer shutting down), as opposed to
// the window being closed under the writer's hand.
let quitting = false;
app.on("before-quit", () => { quitting = true; });

// Walk off, then quit; a page that can't (gone, or stuck) doesn't hold the process.
function leave() {
    if (alive()) win.webContents.send("leave");
    else app.quit();
    setTimeout(() => app.exit(0), 5000);
}

// The extension host that spawned this window. Its line to the page can drop while it's still
// there (the computer slept, say), and the page keeps calling it back; it's once the extension host
// is gone (VS Code closed or crashed without a word) that Euterpe leaves. (On Windows, the extension
// host's job object takes this process down with it anyway; on macOS and Linux, it would linger.)
const hostPid = Number(process.env.EUTERPE_HOST_PID) || 0;
function hostAlive() {
    try { process.kill(hostPid, 0); return true; } catch (err) { return err.code === "EPERM"; }
}
function watchHost() {
    if (!hostPid) return;
    const timer = setInterval(() => {
        if (hostAlive()) return;
        clearInterval(timer);
        console.log("VS Code's extension host is gone: leaving");
        leave();
    }, 2000);
}

// ---------- remembered position and size ----------
const stateFile = () => path.join(app.getPath("userData"), "window-state.json");
function loadState() {
    try { return JSON.parse(fs.readFileSync(stateFile(), "utf8")); } catch { return null; }
}
function saveState() {
    if (!alive() || demo) return;
    try {
        const { x, y } = natural();
        fs.mkdirSync(path.dirname(stateFile()), { recursive: true });
        fs.writeFileSync(stateFile(), JSON.stringify({ x, y, ...size, ...(host.anchor ? { anchor: host.anchor } : {}) }));
    } catch { /* not worth failing over */ }
}
// Where the writer left Clawd, now that they have: in VS Code's window, how far from its sides.
function remember() {
    if (!alive()) return;
    if (tethered()) host.anchor = anchorOf(natural(), host.rect, scale);
    saveState();
    sendGaze();
}
function place(bounds) {
    size = { width: bounds.width, height: bounds.height };
    win.setBounds(bounds);
    sendResized();
}
// The chat header offers its default size back only once it's been resized.
function sendResized() {
    if (alive()) win.webContents.send("resized", size.width !== DEFAULT_W || size.height !== DEFAULT_H);
}
// A new size (never below the default), with Clawd where he was.
function resizeTo(width, height) {
    const n = natural();
    width = Math.max(DEFAULT_W, width);
    height = Math.max(DEFAULT_H, height);
    const next = { x: n.x + n.width - width, y: n.y + n.height - height, width, height };
    if (!tethered()) { place(next); return; }
    size = { width, height };
    placeNat(next);
    sendResized();
}
// The bottom-right corner of the given screen (the primary one by default).
function cornerBounds(display = screen.getPrimaryDisplay()) {
    const { workArea } = display;
    const width = Math.min(size.width, workArea.width), height = Math.min(size.height, workArea.height);
    return { x: workArea.x + workArea.width - width - 8, y: workArea.y + workArea.height - height, width, height };
}
// The screen Clawd stands on: the window's bottom-right corner, not the whole (maybe resized) window.
function clawdDisplay() {
    const b = win.getBounds();
    const w = Math.min(b.width, DEFAULT_W), h = Math.min(b.height, DEFAULT_H);
    return screen.getDisplayMatching({ x: b.x + b.width - w, y: b.y + b.height - h, width: w, height: h });
}
// The window's natural bounds of `sz` with Clawd's feet where they were in the panel (take-over's
// `a`): sx, sy, a screen point (DIPs) the page saw the pointer at; dx, dy, from it to Clawd's feet
// in the page's CSS pixels, which VS Code's zoom scales; dpr, the page's devicePixelRatio (the
// screen's scale factor times that zoom).
function arrivalNat(sz, a) {
    const d = screen.getDisplayNearestPoint({ x: Math.round(a.sx), y: Math.round(a.sy) });
    return aroundFeet(arrivalFeet(a, d.scaleFactor), sz, scale);
}
function initialBounds() {
    const s = offscreen ? null : loadState();   // offscreen renders are the same everywhere
    if (s && isAnchor(s.anchor)) host.anchor = s.anchor;
    if (tethered()) {
        // where it was in VS Code's window, at the size it had if that still fits
        const width = clamp(Number.isFinite(s?.width) ? s.width : DEFAULT_W, DEFAULT_W, Math.max(DEFAULT_W, host.rect.width));
        const height = clamp(Number.isFinite(s?.height) ? s.height : DEFAULT_H, DEFAULT_H, Math.max(DEFAULT_H, host.rect.height));
        size = { width, height };
        host.nat = placeAt(host.anchor || cornerAnchor(scale), size, host.rect, scale);
        host.layout = layoutIn(host.nat, host.rect, scale);
        return host.layout.bounds;
    }
    if (s && Number.isFinite(s.x) && Number.isFinite(s.y)) {
        const right = s.x + (Number.isFinite(s.width) ? s.width : DEFAULT_W);
        const bottom = s.y + (Number.isFinite(s.height) ? s.height : DEFAULT_H);
        // Clawd's corner, at the default size: still (mostly) on a screen?
        const home = { x: right - DEFAULT_W, y: bottom - DEFAULT_H, width: DEFAULT_W, height: DEFAULT_H };
        const d = screen.getDisplayMatching(home).workArea;
        const w = Math.min(right, d.x + d.width) - Math.max(home.x, d.x);
        const h = Math.min(bottom, d.y + d.height) - Math.max(home.y, d.y);
        if (w > DEFAULT_W * 0.5 && h > DEFAULT_H * 0.5) {
            // a bigger chat still has to fit on that screen, header included
            const width = clamp(Number.isFinite(s.width) ? s.width : DEFAULT_W, DEFAULT_W, right - d.x);
            const height = clamp(Number.isFinite(s.height) ? s.height : DEFAULT_H, DEFAULT_H, bottom - d.y);
            size = { width, height };
            return { x: right - width, y: bottom - height, width, height };
        }
    }
    return cornerBounds();
}

// Clawd looks toward the middle of the screen (or of VS Code's window), where the writer's text
// usually is.
function sendGaze() {
    if (!alive()) return;
    const n = natural(), d = tethered() ? host.rect : screen.getDisplayMatching(win.getBounds()).workArea;
    const clawdX = n.x + n.width - 40 * scale - 20;
    win.webContents.send("gaze", clawdX > d.x + d.width / 2 ? -1 : 1);
}

// The window never takes the keyboard from the writer's editor — dragging or booping Clawd,
// or dismissing a bubble, leaves VS Code focused. It only becomes focusable while the chat is
// open (the renderer asks), and hands focus back when the chat closes.
let chatWantsKeys = false;
function setFocusable(on) {
    if (!alive() || offscreen) return;
    chatWantsKeys = on;
    win.setFocusable(on);
    win.setSkipTaskbar(true);   // on Windows, setFocusable(true) would also give it a taskbar button
}

// macOS: a click on the panel shouldn't make this the active app, but macOS 27 activates it anyway
// (electron#53889), and so does a click made in software. An active app without a key window
// swallows the writer's typing, so give activation back: hiding the app activates the one the writer
// was in, and the window stays on screen (hiding the Dock icon made it one that doesn't hide). Not
// while the chat is open (the writer is typing to Euterpe) or a menu is (hiding would close it).
function handBackActivation() {
    if (isMac && alive() && !offscreen && !chatWantsKeys && !menuOpen && app.isActive()) app.hide();
}
function resetInput() {
    if (!alive() || offscreen) return;
    win.setIgnoreMouseEvents(true, { forward: true });   // click-through; the renderer opts back in
    setFocusable(false);
}

// On Windows, clicks on the non-focusable window go to Chromium's hidden child window, the
// "Chrome Legacy Window", which declines activation but keeps the click. If that child is hidden,
// clicks land on the window itself, and Chromium eats the press of every click on a
// non-activatable window: Clawd would only answer right-clicks, which fire on release. Chromium
// hides the child when it thinks the window is occluded, and with backgroundThrottling off it
// never shows it again. The switch above should prevent that. If WM_MOUSEACTIVATE still reaches
// the window itself, the child is gone, and any resize makes Chromium show it again.
const WM_MOUSEACTIVATE = 0x0021;
let reshowing = false;
function reshowInputWindow() {
    if (!alive() || reshowing) return;
    console.error("overlay: a click reached the window itself (Chromium's input window was hidden); resizing to restore it");
    resizeForInput();
}
function resizeForInput() {
    if (!alive() || reshowing) return;
    reshowing = true;
    const b = win.getBounds();
    win.setBounds({ ...b, width: b.width + 1 });
    setTimeout(() => {
        reshowing = false;
        if (!alive()) return;
        if (tethered() && host.layout) { win.setBounds(host.layout.bounds); return; }
        const [nx, ny] = win.getPosition();
        win.setBounds({ x: nx, y: ny, ...size });
    }, 50);
}

// Stay on top. Windows can leave this window below ordinary windows with its always-on-top flag
// still set (seen after switching between apps on different screens), and nothing raises it again
// unless asked, so ask every second. That also lifts it above other always-on-top windows, which
// is harmless for a mostly transparent window. Not while one of its menus is open: the menu is its
// own always-on-top window, which the overlay would then cover and take clicks from.
let menuOpen = false;
function keepOnTop() {
    if (alive() && !offscreen && !menuOpen && !tethered()) win.setAlwaysOnTop(true, TOP_LEVEL);
}
function popupMenu(template) {
    menuOpen = true;
    Menu.buildFromTemplate(template).popup({
        window: win,
        callback: () => {
            menuOpen = false;
            // a menu item that opens the chat has run by now; any other leaves the keyboard to the editor
            setTimeout(handBackActivation, 100);
        },
    });
}

// macOS and Linux may not pass the page the pointer's moves while the window lets clicks through
// (Linux never does; macOS doesn't promise it to an app in the background, which this one always
// is), and without them the page can't notice the pointer arriving over Clawd. So tell it from
// here, while the pointer is over the window.
let pointerSeen = null;
function trackPointer() {
    if (!alive()) return;
    const p = screen.getCursorScreenPoint(), b = win.getBounds();
    const inside = p.x >= b.x && p.y >= b.y && p.x < b.x + b.width && p.y < b.y + b.height;
    const at = inside ? { x: p.x - b.x, y: p.y - b.y } : null;
    if (at ? pointerSeen && at.x === pointerSeen.x && at.y === pointerSeen.y : !pointerSeen) return;
    pointerSeen = at;
    win.webContents.send("pointer", at);
}

// ---------- staying in VS Code's window ----------
// With euterpe.stayInWindow on, Euterpe behaves as if it were in VS Code's window, though it can't
// be (it would have to be drawn by VS Code): it moves with that window, stays in it when dragged,
// and isn't always on top any more but right above it, so another app's window covers it as it
// covers VS Code, and it goes when VS Code is minimized or on another desktop. The window is the
// one VS Code's main process (EUTERPE_VSCODE_PID) has active when the extension says VS Code has
// the focus: at the start, or the next time it does; it's kept until it goes. Where windows can't
// be followed (Wayland; the system's calls failing), Euterpe floats freely, as with the setting off.
// The chat and the bubble stay in it too: the window isn't always where it would be with Clawd at
// its bottom-right corner (`nat`, its natural bounds), but moved into VS Code's (tether.js's layoutIn),
// and the page draws Clawd where he is in it.
const FOLLOW_MS = 16;
let hosts;   // host-window.js's calls; null where there are none
const host = { id: 0, rect: null, anchor: null, nat: null, layout: null, own: 0, hiddenByUs: false, timer: null, looking: null, restacked: 0, reshown: 0, costs: [] };
const tethered = () => stay && !!host.id && !!host.rect;
let shown = false;   // the window has been shown once (ready-to-show)

// The window as it would be with Clawd at its bottom-right corner: where he stands.
function natural() {
    if (tethered() && host.nat) return host.nat;
    const [x, y] = win.getPosition();
    return { x, y, ...size };
}
// Clawd where natural bounds `n` (his body in VS Code's window) say, and the window around him in
// VS Code's. The chat keeps its side (above or below him) if `keep`.
function placeNat(n, keep = false) {
    const was = host.layout;
    host.nat = n;
    host.layout = layoutIn(n, host.rect, scale, was?.side, keep);
    const b = host.layout.bounds, o = was?.bounds;
    if (!o || o.x !== b.x || o.y !== b.y || o.width !== b.width || o.height !== b.height) win.setBounds(b);
    const st = host.layout.stage;
    if (!was || was.stage.right !== st.right || was.stage.bottom !== st.bottom || was.stage.top !== st.top
        || was.side !== host.layout.side || was.held !== host.layout.held) sendPlace();
}
// For the page: where Clawd's stage is from the window's right and bottom edges (or top: see
// tether.js), the chat's side, and the sides of the chat VS Code's window holds.
function placement() {
    const l = tethered() ? host.layout : null;
    return l ? { ...l.stage, below: l.side === "below", held: l.held } : { right: 0, bottom: 0, below: false, held: "" };
}
function sendPlace() {
    if (alive()) win.webContents.send("place", placement());
}

function openHosts() {
    if (hosts === undefined) {
        try {
            hosts = offscreen ? null : hostWindow.open(Number(process.env.EUTERPE_VSCODE_PID) || 0, screen);
        } catch (err) {
            console.error(`VS Code's window can't be followed here: ${err.message}`);
            hosts = null;
        }
    }
    return hosts;
}
// A call to the system; failing, it's the last: Euterpe floats freely from then on.
function sys(fn) {
    if (!hosts) return null;
    try { return fn(hosts); } catch (err) {
        console.error(`following VS Code's window: ${err.message}; floating freely from now on`);
        hosts = null;
        letGo();
        return null;
    }
}
// VS Code has the focus: is its active window there to stay in?
function findHost() {
    if (!stay || host.id || !openHosts()) return !!host.id;
    // (overlay/dev/check-tether.js names its stand-in for VS Code's window, which may not get the focus)
    const id = Number(process.env.EUTERPE_DEV_HOST_WINDOW) || sys((h) => h.active());
    const rect = id ? sys((h) => h.state(id)) : null;
    if (!rect) return false;
    host.id = id;
    host.rect = rect;
    console.log("staying in VS Code's window");
    return true;
}
// ...looking for a second, in case the focus hasn't gone to it yet; then settling in it.
function lookForHost() {
    if (host.id || host.looking || !openHosts()) return;
    let tries = 0;
    host.looking = setInterval(() => {
        if (findHost() || ++tries >= 20 || !stay) {
            clearInterval(host.looking);
            host.looking = null;
            settle();
        }
    }, 50);
}
// In VS Code's window from now on: off the top, into it if it isn't, and following it.
function settle() {
    if (!alive() || !tethered()) return;
    win.setAlwaysOnTop(false);
    if (!host.own) host.own = hostWindow.ownId(win);
    placeNat(clampInto(natural(), host.rect, scale));
    remember();
    if (!host.timer) host.timer = setInterval(follow, FOLLOW_MS);
    follow();
}
// Floating freely again (the setting turned off, VS Code's window gone, the calls failing).
function letGo() {
    clearInterval(host.timer);
    clearInterval(host.looking);
    host.timer = host.looking = null;
    const nat = host.layout && host.nat;
    host.id = 0;
    host.rect = host.nat = host.layout = null;
    if (!alive()) return;
    // the window back around Clawd, where he is
    if (nat) { win.setBounds(nat); sendPlace(); }
    if (host.hiddenByUs) showAgain();
    host.hiddenByUs = false;
    if (!offscreen && !menuOpen) win.setAlwaysOnTop(true, TOP_LEVEL);
    sendGaze();
}
// Where VS Code's window is now, and the overlay with it: shown when it is, at the same place in
// it, right above it.
function follow() {
    if (!alive() || !tethered() || !shown || waiting) return;
    const t0 = process.hrtime.bigint();
    try { followNow(); } finally {
        host.costs.push(Number(process.hrtime.bigint() - t0) / 1e6);   // (for check-tether.js)
        if (host.costs.length > 256) host.costs.shift();
    }
}
function followNow() {
    const s = sys((h) => h.state(host.id));
    if (!s) {
        if (hosts) console.log("VS Code's window is gone: floating freely");
        letGo();
        return;
    }
    if (!s.shown) {
        if (!host.hiddenByUs && win.isVisible()) { win.hide(); host.hiddenByUs = true; }
        return;
    }
    if (host.hiddenByUs) {
        host.hiddenByUs = false;
        showAgain();
    } else if (Date.now() - host.reshown > 2000 && sys((h) => h.ownHidden(win))) {
        // left on another virtual desktop than VS Code's: showing it again brings it to this one
        host.reshown = Date.now();
        win.hide();
        showAgain();
    }
    const moved = s.x !== host.rect.x || s.y !== host.rect.y || s.width !== host.rect.width || s.height !== host.rect.height;
    host.rect = s;
    if (moved && !drag && !resize) placeNat(placeAt(host.anchor || cornerAnchor(scale), size, s, scale));
    // (not again and again, should the system not have it)
    if (!menuOpen && Date.now() - host.restacked > 100 && !sys((h) => h.above(host.id, host.own))) {
        host.restacked = Date.now();
        sys((h) => h.putAbove(win, host.id));
    }
}
// Shown again after being hidden: Chromium leaves its child window that takes the clicks hidden
// then (see reshowInputWindow), and a resize shows it again.
function showAgain() {
    win.showInactive();
    win.webContents.send("shown");
    if (isWindows) resizeForInput();
}
// The extension's word: VS Code has (or hasn't) the focus, and the setting.
function onHost(s) {
    if (!s || typeof s !== "object") return;
    const was = stay;
    stay = s.stay !== false;
    if (!stay) {
        if (was && host.id) { letGo(); console.log("floating freely (euterpe.stayInWindow is off)"); }
        return;
    }
    if (!host.id && s.focused) lookForHost();
}

function createWindow() {
    fitHeight();
    win = new BrowserWindow({
        ...initialBounds(),
        show: false,
        transparent: true,
        frame: false,
        resizable: false,
        minimizable: false,     // no taskbar entry: a minimized overlay could never come back
        maximizable: false,
        fullscreenable: false,
        focusable: false,
        skipTaskbar: true,
        // On top at first even in VS Code's window (settle() takes it off before it shows): on
        // Windows, a transparent window created otherwise is drawn opaque white, framed, for a while.
        alwaysOnTop: true,
        hasShadow: false,
        backgroundColor: "#00000000",
        ...(isMac ? {
            // A non-activating panel: a click on Clawd doesn't bring this app forward, so the editor
            // keeps the keyboard. Panels also float over full-screen apps, on every Space.
            type: "panel",
            // The window is never the key one, so without this every click would only focus it.
            acceptFirstMouse: true,
            roundedCorners: false,
            hiddenInMissionControl: true,
        } : {}),
        webPreferences: {
            preload: path.join(__dirname, "preload.js"),
            contextIsolation: true,
            backgroundThrottling: false,
            offscreen,
        },
    });
    win.setAlwaysOnTop(true, TOP_LEVEL);
    if (isMac && !offscreen) {
        // No Dock icon: an accessory, like a menu bar app. That also keeps this window on screen
        // when the app is hidden, which is how it gives activation back (handBackActivation).
        app.dock?.hide();
        win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    }
    if (!offscreen) {
        win.once("ready-to-show", () => {
            if (!alive() || waiting) return;
            shown = true;
            // (not while VS Code's window is minimized: it comes with it)
            const s = tethered() ? sys((h) => h.state(host.id)) : null;
            if (s && !s.shown) host.hiddenByUs = true;
            else { win.showInactive(); win.webContents.send("shown"); }
            follow();
            setTimeout(handBackActivation, 250);   // in case launching made this the active app
        });
    }
    settle();
    // Windows can drop the window below ordinary ones (see keepOnTop); elsewhere, where the page
    // may not hear about the pointer, trackPointer.
    const timer = offscreen ? null : isWindows ? setInterval(keepOnTop, 1000) : setInterval(trackPointer, 16);
    win.on("closed", () => { clearInterval(timer); clearInterval(host.timer); win = null; });
    // Closing the window (Alt+F4, Task Manager's End task) sends Euterpe off, as its menu's "End
    // writing session" does: a window that merely went away would be opened again by the extension.
    win.on("close", (e) => {
        if (quitting || !port) return;
        e.preventDefault();
        win.webContents.send("menu", "close");
    });
    win.on("query-session-end", () => { quitting = true; });   // Windows is shutting down: let it

    const query = { scale: String(scale) };
    if (accent) query.accent = accent;
    if (port) query.port = port;
    if (token) query.token = token;
    if (demo) query.demo = "1";
    if (waiting) query.standby = "1";
    win.loadFile(path.join(__dirname, "renderer", "index.html"), { query });
    win.webContents.on("did-finish-load", () => { sendGaze(); sendResized(); });

    // This window only ever shows its own page: no navigation (a file dropped on it), no popups.
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));

    // If the page crashes, bring Clawd back rather than leave an empty window; give up after a few.
    let crashes = 0;
    win.webContents.on("render-process-gone", (_e, details) => {
        console.error(`overlay renderer gone: ${details.reason}`);
        if (!alive() || details.reason === "clean-exit") return;
        if (++crashes > 3) { app.quit(); return; }
        resetInput();
        win.webContents.reload();
    });

    resetInput();
    if (process.platform === "win32" && !offscreen) win.hookWindowMessage(WM_MOUSEACTIVATE, reshowInputWindow);

    let saveTimer = null;
    win.on("moved", () => {
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => { saveState(); sendGaze(); }, 400);
    });

    if (screenshotPath) {
        // A capture that fails, or never comes (the compositor can fail on a headless runner),
        // must end the run with an error, not keep CI waiting for hours.
        const fail = (why) => { console.error(`screenshot: ${why}`); app.exit(1); };
        const deadline = setTimeout(() => fail("no capture after 60 s more"), screenshotDelay + 60_000);
        setTimeout(async () => {
            if (!alive()) return;
            try {
                const image = await win.webContents.capturePage();
                fs.writeFileSync(screenshotPath, image.toPNG());
                clearTimeout(deadline);
                app.quit();
            } catch (err) { fail(err.message); }
        }, screenshotDelay);
    }
    runDevScript();
}

// End-to-end test hook, inert unless EUTERPE_DEV_SCRIPT points at a JSON list of steps:
// { "at": seconds, "js": "code run in the page", "write": "result.txt" (optional) },
// { "at": seconds, "size": { "width": w, "height": h } } (as if the writer resized the chat),
// { "at": seconds, "move": { "x": dx, "y": dy } } (as if the writer dragged Clawd),
// { "at": seconds, "capture": "file.png" }, { "at": seconds, "probe": "state.json" } (the window's
// and the app's focus state, see overlay/dev/check-focus.js, and where it is in VS Code's window,
// see overlay/dev/check-tether.js), { "at": seconds, "activate": true } (make this the active app,
// as a click does on macOS 27) or { "at": seconds, "host": { "focused": true, "stay": true } } (as
// the extension says). Captures are of this window's page only (transparent background), never
// the desktop.
// Where the page has Clawd's stage and the chat (when open), in the window.
const PAGE_PROBE = `(() => {
    const rect = (id) => { const el = document.getElementById(id), r = el.getBoundingClientRect(); return el.classList.contains("hidden") ? null : { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; };
    return { stage: rect("stage"), chat: rect("chat-panel"), width: innerWidth, height: innerHeight };
})()`;
function runDevScript() {
    const file = process.env.EUTERPE_DEV_SCRIPT;
    if (!file) return;
    let steps = [];
    try { steps = JSON.parse(fs.readFileSync(file, "utf8")); } catch (err) { console.error(`dev script: ${err.message}`); return; }
    const dir = path.dirname(file);
    for (const s of steps) {
        setTimeout(async () => {
            if (!alive()) return;
            try {
                if (s.size) resizeTo(s.size.width, s.size.height);
                if (s.move) {
                    const n = natural(), next = { x: n.x + s.move.x, y: n.y + s.move.y, ...size };
                    if (tethered()) { placeNat(clampInto(next, host.rect, scale)); remember(); } else win.setBounds(next);
                }
                if (s.js) {
                    const result = await win.webContents.executeJavaScript(s.js);
                    if (s.write) fs.writeFileSync(path.join(dir, s.write), JSON.stringify({ result, focused: win.isFocused() }));
                }
                if (s.capture) fs.writeFileSync(path.join(dir, s.capture), (await win.webContents.capturePage()).toPNG());
                if (s.activate) app.focus({ steal: true });
                if (s.host) onHost(s.host);
                if (s.probe) {
                    const state = {
                        visible: win.isVisible(), focused: win.isFocused(), focusable: win.isFocusable(),
                        onTop: win.isAlwaysOnTop(), pageFocused: await win.webContents.executeJavaScript("document.hasFocus()"),
                        bounds: win.getBounds(), size, tethered: tethered(), host: host.rect, anchor: host.anchor,
                        nat: tethered() ? host.nat : null, place: placement(), page: await win.webContents.executeJavaScript(PAGE_PROBE),
                        above: tethered() ? !!sys((h) => h.above(host.id, host.own)) : null, active: openHosts() ? sys((h) => h.active()) : null,
                        // (on Windows, a point by the middle of the window's left side, in the screen's pixels: see-through there)
                        ...(isWindows ? { pixel: screen.dipToScreenPoint({ x: win.getBounds().x + 24, y: win.getBounds().y + (win.getBounds().height >> 1) }) } : {}),
                        own: host.own, followMs: host.costs.length ? host.costs.slice().sort((a, b) => a - b)[host.costs.length >> 1] : null,
                        ...(isMac ? { appActive: app.isActive(), appHidden: app.isHidden(), allSpaces: win.isVisibleOnAllWorkspaces() } : {}),
                    };
                    fs.writeFileSync(path.join(dir, s.probe), JSON.stringify(state));
                }
            } catch (err) { console.error(`dev script step at ${s.at}s: ${err.message}`); }
        }, s.at * 1000);
    }
}

ipcMain.on("initial-mascot", (ev) => { ev.returnValue = initialMascot; });
ipcMain.on("fallback-mascot", (ev) => { ev.returnValue = fallbackMascot; });
ipcMain.on("initial-place", (ev) => { ev.returnValue = placement(); });
// Can she stay in VS Code's window here (whatever the setting)? Where she can't, there's nothing to ask.
ipcMain.on("can-stay", (ev) => { ev.returnValue = !!openHosts(); });

ipcMain.on("set-ignore-mouse", (_ev, ignore) => {
    if (alive() && !offscreen) win.setIgnoreMouseEvents(!!ignore, { forward: true });
});

// Manual window drag: CSS app-region doesn't work on transparent click-through windows on
// Windows, so the window follows the cursor while the renderer holds a drag. The velocity
// goes back to the renderer: Clawd dangles and swings with it.
let drag = null;
function endDrag() {
    if (!drag) return;
    clearInterval(drag.timer);
    const from = drag.from, into = drag.over;
    drag = null;
    if (into) overPanel(false);
    remember();
    // (put down over VS Code's panel: she goes back into it, where she was let go)
    if (alive()) win.webContents.send("dropped", whereabouts(from), into ? panelPoint(screen.getCursorScreenPoint()) : null);
}
// Where the writer put Clawd down (for the mind; handling.ts says it in words): his body's box as
// fractions of VS Code's window, or of the screen when he isn't held in it. Null if he's about
// where he was picked up.
const MOVED = 100;   // DIPs
function whereabouts(from) {
    const n = natural();
    if (Math.hypot(n.x - from.x, n.y - from.y) < MOVED) return null;
    const room = tethered() ? host.rect : screen.getDisplayMatching(n).bounds, b = bodyOf(n, scale);
    const fx = (v) => (v - room.x) / room.width, fy = (v) => (v - room.y) / room.height;
    return {
        in: tethered() ? "window" : "screen", left: fx(b.left), top: fy(b.top), right: fx(b.right), bottom: fy(b.bottom),
        ...(!tethered() && screen.getDisplayMatching(n).id !== screen.getDisplayMatching(from).id ? { newScreen: true } : {}),
    };
}
ipcMain.on("drag-start", () => startDrag());
function startDrag(from) {
    if (!alive() || drag || resize) return;
    const c = screen.getCursorScreenPoint(), n = natural();
    drag = { ox: c.x - n.x, oy: c.y - n.y, x: n.x, y: n.y, t: Date.now(), timer: null, from: from || n, over: false };
    drag.timer = setInterval(() => {
        if (!alive() || !drag) { endDrag(); return; }
        const p = screen.getCursorScreenPoint();
        const over = !!panelPoint(p);
        if (over !== drag.over) { drag.over = over; overPanel(over); }
        let nx = Math.round(p.x - drag.ox), ny = Math.round(p.y - drag.oy);
        // in VS Code's window, Clawd stops at its sides, and the chat stays in it
        if (tethered()) ({ x: nx, y: ny } = clampInto({ x: nx, y: ny, ...size }, host.rect, scale));
        const now = Date.now(), dt = Math.max(1, now - drag.t);
        const vx = ((nx - drag.x) * 1000) / dt, vy = ((ny - drag.y) * 1000) / dt;
        if (tethered()) placeNat({ x: nx, y: ny, ...size });
        else if (nx !== drag.x || ny !== drag.y) win.setBounds({ x: nx, y: ny, ...size });
        drag.x = nx; drag.y = ny; drag.t = now;
        win.webContents.send("drag-move", { vx, vy });
    }, 16);
}
ipcMain.on("drag-end", endDrag);

// Carried out of VS Code's panel (the extension's "take-over", through the page): the window shows
// with Clawd's feet where they were under the pointer in the panel, then follows the pointer (drag)
// until the panel says the writer let go (the page's dragEnd). Back into the panel before that
// ("standby"): the window hides again and waits.
ipcMain.on("take-over", (_ev, at, dragging) => {
    if (!alive() || offscreen) return;
    console.log(`taking over${dragging ? ", carried" : ""}`);
    let a = at && [at.sx, at.sy, at.dx, at.dy, at.dpr].every(Number.isFinite) && at.dpr > 0 ? at : null;
    if (drag) { clearInterval(drag.timer); drag = null; }
    // (in the writer's hand: under the pointer as it is now, which may have moved on while the window came)
    if (a && dragging) { const c = screen.getCursorScreenPoint(); a = { ...a, sx: c.x, sy: c.y }; }
    // (nowhere said: where she last stood in a window of her own)
    const n = a ? arrivalNat(size, a) : natural();
    if (tethered()) placeNat(clampInto(n, host.rect, scale));
    else place(n);
    waiting = false;
    shown = true;
    win.showInactive();
    win.webContents.send("shown");
    if (isWindows) resizeForInput();
    if (dragging) startDrag(n);
    else remember();
    follow();
});
ipcMain.on("standby", () => {
    if (!alive() || offscreen) return;
    console.log("waiting, hidden");
    if (drag) { clearInterval(drag.timer); if (drag.over) overPanel(false); drag = null; }
    waiting = true;
    win.hide();
});

// Where VS Code's panel is on the screen, as the page in it last saw the pointer (the extension
// passes it on): a screen point (DIPs) and the same point in the page, the page's size, and its
// devicePixelRatio, which works VS Code's zoom out (as arrivalFeet does). Carried over it, Clawd
// goes back into it when the writer lets go.
let panelRect = null;
ipcMain.on("panel-rect", (_ev, r) => {
    panelRect = r && [r.sx, r.sy, r.cx, r.cy, r.w, r.h, r.dpr].every(Number.isFinite) && r.dpr > 0 && r.w > 0 && r.h > 0 ? r : null;
});
// The screen point `p` in the panel's page (its CSS pixels), if it's over the panel.
function panelPoint(p) {
    const r = panelRect;
    if (!r) return null;
    let zoom = r.dpr / (screen.getDisplayNearestPoint({ x: Math.round(r.sx), y: Math.round(r.sy) }).scaleFactor || 1);
    if (Math.abs(zoom - 1) < 0.02) zoom = 1;
    const cx = r.cx + (p.x - r.sx) / zoom, cy = r.cy + (p.y - r.sy) / zoom;
    return cx >= 0 && cy >= 0 && cx < r.w && cy < r.h ? { cx, cy } : null;
}
function overPanel(on) {
    if (alive()) win.webContents.send("over-panel", on);
}

// Resizing the chat, the same way: while the renderer holds an edge ("n", "s", "e", "w") or a
// corner ("nw", "ne", "sw", "se"), that side of the window follows the cursor. The top and left
// stop at the edges of the screen the window is on; the bottom and right, at those of Clawd's
// screen, so Clawd isn't pushed off it. A window already past those limits isn't made smaller.
// In VS Code's window, see resizeInHost.
const EDGES = ["n", "s", "e", "w", "nw", "ne", "sw", "se"];
let resize = null;
function endResize() {
    if (!resize) return;
    clearInterval(resize.timer);
    resize = null;
    remember();
}
ipcMain.on("resize-start", (_ev, edge) => {
    if (!alive() || drag || resize || !EDGES.includes(edge) || (tethered() && !host.layout)) return;
    const c = screen.getCursorScreenPoint(), inHost = tethered();
    const step = inHost ? resizeInHost(edge) : resizeOnScreen(edge);
    resize = { timer: null };
    resize.timer = setInterval(() => {
        if (!alive() || !resize || tethered() !== inHost) { endResize(); return; }
        const p = screen.getCursorScreenPoint();
        step(p.x - c.x, p.y - c.y);
    }, 16);
});
function resizeOnScreen(edge) {
    const b = win.getBounds();
    const left = b.x, top = b.y, right = b.x + size.width, bottom = b.y + size.height, start = { ...size };
    const d = screen.getDisplayMatching(b).workArea, home = clawdDisplay().workArea;
    const maxW = edge.includes("w") ? right - d.x : edge.includes("e") ? home.x + home.width - left : start.width;
    const maxH = edge.includes("n") ? bottom - d.y : edge.includes("s") ? home.y + home.height - top : start.height;
    const sign = (side, neg) => (edge.includes(side) ? 1 : edge.includes(neg) ? -1 : 0);
    return (dx, dy) => {
        const width = clamp(start.width + sign("e", "w") * dx, DEFAULT_W, Math.max(DEFAULT_W, start.width, maxW));
        const height = clamp(start.height + sign("s", "n") * dy, DEFAULT_H, Math.max(DEFAULT_H, start.height, maxH));
        if (width === size.width && height === size.height) return;
        place({ x: edge.includes("w") ? right - width : left, y: edge.includes("n") ? bottom - height : top, width, height });
    };
}
// In VS Code's window, the chat's sides stop at its sides, and a side VS Code's window holds (the
// chat pushed against it) doesn't move. The chat's side nearest Clawd carries him along: its bottom
// with the chat above him, its top with the chat below; its right, if he's at its right end (or
// once it reaches him). The chat keeps its side meanwhile.
function resizeInHost(edge) {
    const l = host.layout, h = host.rect, n0 = host.nat, lim = limits(h, scale);
    const free = (side, held) => edge.includes(side) && !l.held.includes(held);
    const W = free("w", "l"), E = free("e", "r"), N = free("n", "t"), S = free("s", "b");
    const a = l.bounds, below = l.side === "below";
    const w0 = n0.width, h0 = n0.height, cx0 = n0.x + w0, cy0 = n0.y + h0, top0 = cy0 - h0;
    const stageTop0 = cy0 - STAGE.h * scale, atRight = a.x + a.width === cx0;
    return (dx, dy) => {
        let w = w0, ht = h0, cx = cx0, cy = cy0;
        if (W) w = clamp(w0 - dx, DEFAULT_W, Math.max(DEFAULT_W, w0, a.x + a.width - h.x));
        if (E) {
            const right = clamp(a.x + a.width + dx, a.x + DEFAULT_W, Math.max(a.x + a.width, h.x + h.width));
            w = right - a.x;
            cx = atRight ? right : Math.min(cx0, right);
        }
        if (!below && N) ht = clamp(h0 - dy, DEFAULT_H, Math.max(DEFAULT_H, h0, cy0 - h.y));
        if (!below && S) {
            ht = clamp(h0 + dy, Math.max(DEFAULT_H, lim.minBottom - top0), Math.max(DEFAULT_H, h0, lim.maxBottom - top0));
            cy = top0 + ht;
        }
        if (below && N) {
            const d = clamp(dy, lim.minBottom - cy0, Math.min(h0 - DEFAULT_H, lim.maxBottom - cy0));
            cy = cy0 + d;
            ht = h0 - d;
        }
        if (below && S) ht = clamp(h0 + dy, DEFAULT_H, Math.max(DEFAULT_H, h0, h.y + h.height - stageTop0));
        const n = { x: cx - w, y: cy - ht, width: w, height: ht };
        if (n.x === host.nat.x && n.y === host.nat.y && w === size.width && ht === size.height) return;
        size = { width: w, height: ht };
        placeNat(n, true);
        sendResized();
    };
}
ipcMain.on("resize-end", endResize);
ipcMain.on("default-size", () => {
    if (!alive() || resize) return;
    resizeTo(DEFAULT_W, DEFAULT_H);
    remember();
});

// Another size (euterpe.avatarScale; the page has taken it on): Clawd's feet stay where they are,
// his body in VS Code's window, or on its screen. The chat keeps the size the writer gave it, a
// default one the new default.
function rescale(s) {
    s = Math.round(Number(s));
    if (!alive() || !(s >= 1 && s <= 6) || s === scale) return;
    endResize();
    const n = natural(), feet = feetOf(n, scale), wasDefault = size.width === DEFAULT_W && size.height === DEFAULT_H;
    scale = s;
    defaults();
    const sz = wasDefault ? { width: DEFAULT_W, height: DEFAULT_H } : { width: Math.max(DEFAULT_W, size.width), height: Math.max(DEFAULT_H, size.height) };
    const room = tethered() ? host.rect : screen.getDisplayNearestPoint({ x: Math.round(feet.x), y: Math.round(feet.y) }).workArea;
    const next = clampInto(aroundFeet(feet, sz, scale), room, scale);
    // (in the writer's hand: still under the pointer as it was)
    if (drag) Object.assign(drag, { ox: drag.ox - (next.x - n.x), oy: drag.oy - (next.y - n.y), x: next.x, y: next.y });
    if (tethered()) {
        size = sz;
        placeNat(next);
        sendResized();
    } else place(next);
    remember();
}
ipcMain.on("rescale", (_ev, s) => rescale(s));

// The bottom-right corner of VS Code's window, or of the screen Clawd is on.
function backToCorner() {
    if (!alive()) return;
    if (tethered()) placeNat(placeAt(cornerAnchor(scale), size, host.rect, scale));
    else place(cornerBounds(clawdDisplay()));
    remember();
}
ipcMain.on("show-context-menu", () => {
    if (!alive()) return;
    const send = (cmd) => alive() && win.webContents.send("menu", cmd);
    popupMenu([
        { label: "Talk to Euterpe", click: () => send("talk") },
        { label: "Back to the corner", click: backToCorner },
        { label: "Back to the panel", click: () => send("panel") },
        // (euterpe.stayInWindow: the extension sets it, and says so)
        ...(openHosts() ? [
            { type: "separator" },
            { label: "Stay in VS Code's window", type: "checkbox", checked: stay, click: () => alive() && win.webContents.send("stay", !stay) },
        ] : []),
        { type: "separator" },
        { label: "End writing session", click: () => send("close") },
    ]);
});

// Right-click on text in the bubble or the chat: copy what's selected, paste into the input.
ipcMain.on("show-text-menu", (_ev, o) => {
    if (!alive()) return;
    const selection = typeof o?.selection === "string" ? o.selection : "";
    popupMenu([
        { label: "Copy", enabled: !!selection, click: () => clipboard.writeText(selection) },
        ...(o?.editable ? [{ role: "cut" }, { role: "paste" }, { type: "separator" }, { role: "selectAll" }] : []),
    ]);
});

// The page's clipboard API needs a focused document; the overlay usually isn't focused.
ipcMain.on("copy", (_ev, text) => { if (typeof text === "string") clipboard.writeText(text); });

ipcMain.on("open-external", (_ev, url) => {
    if (typeof url === "string" && /^https?:\/\//i.test(url)) shell.openExternal(url);
});

ipcMain.on("focus-window", () => {
    if (!alive()) return;
    setFocusable(true);
    if (!tethered()) win.setAlwaysOnTop(true, TOP_LEVEL);
    // A panel takes the keyboard without activating the app, unless the app is hidden.
    if (isMac && app.isHidden()) app.show();
    win.focus();
    win.webContents.focus();
});
ipcMain.on("set-focusable", (_ev, on) => setFocusable(!!on));
ipcMain.on("host", (_ev, s) => onHost(s));
// Hand the keyboard back to the window the writer came from. (chatStays: the chat is still open, and
// a click in it takes the keyboard again.)
ipcMain.on("blur-window", (_ev, chatStays) => {
    if (!alive()) return;
    if (isWindows && win.isFocused()) {
        // Deactivating a window activates the next visible one below it, which for an always-on-top
        // window is the taskbar or another always-on-top window, not the editor. Out of the topmost
        // band for a moment, the window sits right above the one that was active before it: that one
        // gets the keyboard. (setFocusable(false) deactivates.) In VS Code's window, it's always
        // right above VS Code.
        win.setAlwaysOnTop(false);
        if (chatStays) win.blur();   // (deactivates too)
        else setFocusable(false);
        if (!tethered()) win.setAlwaysOnTop(true, TOP_LEVEL);
        return;
    }
    if (win.isFocused()) win.blur();
    if (chatStays && !isMac) return;
    setFocusable(false);
    handBackActivation();
    if (chatStays) setFocusable(true);
});

ipcMain.on("quit", () => app.quit());
// What the page has to say for the extension's log (its line to VS Code dropping and coming back).
ipcMain.on("log", (_ev, text) => { if (typeof text === "string") console.log(text.slice(0, 500)); });

// For the log, when a window goes away: what the computer and Chromium did around it.
app.on("child-process-gone", (_e, d) => { if (d.reason !== "clean-exit") console.error(`overlay ${d.type} process gone: ${d.reason} (${d.exitCode})`); });

app.whenReady().then(() => {
    // No application menu: its default accelerators (Ctrl+W, Ctrl+R, Ctrl+M, F11...) would
    // otherwise close, reload or minimize the overlay whenever it has focus. Except on macOS, where
    // ⌘C, ⌘V, ⌘X, ⌘A and ⌘Z in the chat come from the Edit menu (unseen: an app without a Dock
    // icon has no menu bar).
    Menu.setApplicationMenu(isMac ? Menu.buildFromTemplate([{ role: "editMenu" }]) : null);
    // VS Code's active window, if VS Code had the focus: Clawd appears in it
    if (stay && hostFocusedAtStart && !findHost() && openHosts()) console.log("VS Code's window isn't the active one: floating freely until VS Code has the focus");
    createWindow();
    watchHost();
    powerMonitor.on("suspend", () => console.log("the computer is going to sleep"));
    powerMonitor.on("resume", () => console.log("the computer woke up"));
});
app.on("window-all-closed", () => app.quit());
// Wait for the click's release: if it opened the chat, the app keeps the keyboard.
app.on("did-become-active", () => setTimeout(handBackActivation, 250));
