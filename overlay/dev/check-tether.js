// CI check: the overlay stays in VS Code's window (euterpe.stayInWindow). A stand-in for VS Code's
// window (an Electron window of another process) moves, shrinks, is minimized and comes back,
// rises above the overlay; the overlay should follow it, keep Clawd and its own window in it, hide
// and come back with it, stay right above it, and let it show through (on Windows, where that was
// lost once); then float freely when the setting goes off,
// and come back to it. Then, the chat open, Clawd goes to its left side and its top: the chat
// should stay in it, stretching right of him, then below him.
// Pops real windows: for CI or a spare machine, not a desktop someone is working on.
//   node overlay/dev/check-tether.js [--bundled]
// --bundled runs the overlay on the Electron that Euterpe's package carries for writers, as
// check-focus.js does (with the koffi.node the package carries: `npm run package` first).
const { spawn, execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { anchorOf, bodyOf } = require("../tether.js");

const overlayDir = path.join(__dirname, "..");
const work = fs.mkdtempSync(path.join(os.tmpdir(), "euterpe-tether-"));
// The size writers get by default (package.json's euterpe.avatarScale), told to the overlay.
const SCALE = 3;

async function electronPath() {
    if (!process.argv.includes("--bundled")) return require("electron");
    const { bundledElectron, unpackElectron } = require(path.join(__dirname, "..", "..", "out", "electronRuntime.js"));
    const bundled = bundledElectron(path.join(__dirname, "..", ".."), path.join(work, "storage"));
    if (!bundled) throw new Error("no Electron in electron/: run `npm run package` first");
    if (bundled.kind !== "zip") return bundled.exe;   // (which runs the overlay whatever it's asked: no --version)
    const exe = await unpackElectron(bundled);
    console.log(execFileSync(exe, ["--version"], { encoding: "utf8" }).trim(), "runs");
    return exe;
}

// The stand-in: a plain window, told what to do by lines added to a file (Electron's stdin doesn't
// work on Windows); it says its window's id and its pid.
const STAND_IN = `
const { app, BrowserWindow } = require("electron");
const fs = require("fs");
app.whenReady().then(() => {
    const w = new BrowserWindow({ x: 200, y: 150, width: 1000, height: 700, show: false, backgroundColor: "#1e1e1e", title: "Stand-in for VS Code" });
    w.loadURL("data:text/html,<body style='color:rgb(204,204,204);background:rgb(30,30,30);font:24px sans-serif'>Stand-in for VS Code</body>");
    w.once("ready-to-show", () => {
        w.showInactive();
        console.log("ready " + /^window:(\\d+):/.exec(w.getMediaSourceId())[1] + " " + process.pid);
    });
    let done = 0;
    setInterval(() => {
        let lines = [];
        try { lines = fs.readFileSync(process.argv[process.argv.length - 1], "utf8").split("\\n").filter(Boolean); } catch { return; }
        for (const line of lines.slice(done)) {
            done++;
            const [cmd, ...a] = line.trim().split(" ");
            if (cmd === "bounds") w.setBounds({ x: +a[0], y: +a[1], width: +a[2], height: +a[3] });
            if (cmd === "minimize") w.minimize();
            if (cmd === "restore") { w.restore(); w.showInactive(); }
            if (cmd === "raise") w.moveTop();
            if (cmd === "quit") app.quit();
        }
    }, 50);
});
`;

// What the stand-in does, and when (seconds after the overlay opens its window); what the overlay's probes
// find, a bit after.
const moves = [
    { at: 4, cmd: "bounds 350 230 1000 700" },
    { at: 6, cmd: "bounds 350 230 760 560" },
    { at: 8, cmd: "minimize" },
    { at: 10, cmd: "restore" },
    { at: 12, cmd: "raise" },
];
const steps = [
    { at: 1, probe: "early.json" },
    { at: 3, probe: "start.json" },
    { at: 5, probe: "moved.json" },
    { at: 7, probe: "shrunk.json" },
    { at: 9, probe: "minimized.json" },
    { at: 11, probe: "restored.json" },
    { at: 13, probe: "raised.json" },
    { at: 13.5, host: { focused: true, stay: false } },
    { at: 14.5, probe: "free.json" },
    { at: 15, host: { focused: true, stay: true } },
    { at: 16.5, probe: "back.json" },
    { at: 17, js: "window.__euterpe.openChat(false)" },
    { at: 17.3, move: { x: -5000, y: 0 } },
    { at: 18, probe: "left.json" },
    { at: 18.3, move: { x: 0, y: -5000 } },
    { at: 19, probe: "top.json" },
    { at: 19.5, js: "window.euterpe.quit()" },
];

const near = (a, b) => Math.abs(a - b) <= 2;
const within = (b, h) => b.x >= h.x - 1 && b.y >= h.y - 1 && b.x + b.width <= h.x + h.width + 1 && b.y + b.height <= h.y + h.height + 1;
/** Clawd's body inside VS Code's window (where his window would be around him may stick out). */
function inside(s) {
    if (!s.nat || !s.host) return false;
    const b = bodyOf(s.nat, SCALE), h = s.host;
    return b.left >= h.x - 1 && b.top >= h.y - 1 && b.right <= h.x + h.width + 1 && b.bottom <= h.y + h.height + 1;
}
/** The overlay's window inside VS Code's, the chat too if it's open. */
function contained(s) {
    if (!s.host) return false;
    const c = s.page.chat;
    return within(s.bounds, s.host) && (!c || within({ x: s.bounds.x + c.left, y: s.bounds.y + c.top, width: c.right - c.left, height: c.bottom - c.top }, s.host));
}
/** The page draws Clawd where he is (the stage's bottom-right corner is his window's natural one). */
function drawn(s) {
    const n = s.nat || s.bounds, st = s.page.stage;
    return near(s.bounds.x + st.right, n.x + n.width) && near(s.bounds.y + st.bottom, n.y + n.height);
}
/** Clawd kept his distance from the sides he's nearest (anchor), or VS Code's window is too small for it and he's in it. */
function anchored(s) {
    if (!s.anchor || !s.nat) return false;
    const now = anchorOf(s.nat, s.host, SCALE);
    return (now.h === s.anchor.h && near(now.dx, s.anchor.dx) && now.v === s.anchor.v && near(now.dy, s.anchor.dy)) || inside(s);
}
const tethered = { tethered: true, inside, contained, drawn };
const checks = {
    "start.json": { visible: true, onTop: false, above: true, anchored, ...tethered },
    "moved.json": { visible: true, anchored, ...tethered },
    "shrunk.json": { visible: true, anchored, ...tethered },
    "minimized.json": { visible: false, tethered: true },
    "restored.json": { visible: true, above: true, ...tethered },
    "raised.json": { visible: true, above: true, ...tethered },
    "free.json": { visible: true, tethered: false, onTop: true, drawn },
    "back.json": { visible: true, onTop: false, above: true, ...tethered },
    // by its left side, the chat stretches right of Clawd: the page draws him away from the window's corner
    "left.json": { visible: true, ...tethered, chat: (s) => !!s.page.chat, pushed: (s) => s.place.held.includes("l") && s.place.right > 0 },
    // at its top, the chat is below him
    "top.json": { visible: true, ...tethered, below: (s) => s.place.below && s.page.chat && s.page.chat.top > s.page.stage.bottom - 8 * SCALE },
};

async function main() {
    const exe = await electronPath();
    const dev = require("electron");   // the stand-in runs on the development Electron
    const appDir = path.join(work, "stand-in");
    fs.mkdirSync(appDir);
    fs.writeFileSync(path.join(appDir, "package.json"), JSON.stringify({ name: "stand-in", main: "main.js" }));
    fs.writeFileSync(path.join(appDir, "main.js"), STAND_IN);
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const linux = process.platform === "linux" ? ["--ozone-platform=x11"] : [];
    const commands = path.join(work, "commands.txt");
    const tell = (cmd) => fs.appendFileSync(commands, `${cmd}\n`);
    const standIn = spawn(dev, [appDir, ...linux, commands], { env, stdio: ["ignore", "pipe", "inherit"] });
    const [id, pid] = await new Promise((resolve, reject) => {
        let out = "";
        standIn.stdout.on("data", (d) => {
            out += d;
            const m = /ready (\d+) (\d+)/.exec(out);
            if (m) resolve([m[1], m[2]]);
        });
        standIn.on("exit", (code) => reject(new Error(`the stand-in exited (${code})`)));
        setTimeout(() => reject(new Error("the stand-in didn't come up")), 30_000);
    });
    console.log(`stand-in: window ${id}, process ${pid}`);

    const script = path.join(work, "steps.json");
    fs.writeFileSync(script, JSON.stringify(steps));
    const child = spawn(exe, [overlayDir, "--demo", "--euterpe-stay=1", "--euterpe-host-focused", `--euterpe-scale=${SCALE}`, ...linux], {
        env: { ...env, EUTERPE_DEV_SCRIPT: script, EUTERPE_VSCODE_PID: pid, EUTERPE_DEV_HOST_WINDOW: id },
        stdio: "inherit",
    });
    // What follows is timed from when the overlay opened its window, as its own steps are (on a
    // slow runner that's seconds after it starts): its first probe, a second in, says when.
    const timers = [];
    const opened = new Promise((resolve) => {
        const poll = setInterval(() => {
            if (fs.existsSync(path.join(work, "early.json"))) { clearInterval(poll); resolve(Date.now() - 1000); }
        }, 25);
        child.on("exit", () => { clearInterval(poll); resolve(null); });
    });
    const after = (s, fn) => opened.then((t0) => { if (t0 !== null) timers.push(setTimeout(fn, Math.max(0, t0 + s * 1000 - Date.now()))); });
    moves.forEach((m) => after(m.at, () => tell(m.cmd)));
    let inputShown = null, seeThrough = null;
    // Linux: the X server's stacking (bottom to top), to show when the overlay isn't right above
    // the stand-in (xwininfo, from x11-utils, if it's there).
    const stacking = [];
    if (process.platform === "linux") {
        for (const at of [5.5, 13.3]) {
            after(at, () => {
                try {
                    const own = JSON.parse(fs.readFileSync(path.join(work, "start.json"), "utf8")).own;
                    const hex = (n) => `0x${Number(n).toString(16)}`;
                    const tree = execFileSync("xwininfo", ["-root", "-children"], { encoding: "utf8" }).split("\n").filter((l) => /^\s+0x/.test(l));
                    stacking.push(`at ${at} s: stand-in ${hex(id)}, overlay ${hex(own)}; the root's children, top to bottom:\n${tree.slice(0, 30).join("\n")}`);
                } catch (err) { stacking.push(`at ${at} s: ${err.message}`); }
            });
        }
    }
    if (process.platform === "win32") {
        const koffi = require("koffi"), user32 = koffi.load("user32.dll"), gdi32 = koffi.load("gdi32.dll");
        // Windows: once the window has been hidden with VS Code's and shown again, Chromium's child
        // window that takes the clicks is still there (without it, Clawd would only hear right-clicks).
        after(11.5, () => {
            try {
                const own = JSON.parse(fs.readFileSync(path.join(work, "start.json"), "utf8")).own;
                const FindWindowExW = user32.func("intptr_t __stdcall FindWindowExW(intptr_t parent, intptr_t after, const char16_t *cls, const char16_t *title)");
                const IsWindowVisible = user32.func("bool __stdcall IsWindowVisible(intptr_t hwnd)");
                const child = Number(FindWindowExW(own, 0, "Chrome_RenderWidgetHostHWND", null));
                inputShown = !!child && IsWindowVisible(child);
            } catch (err) { console.error(`input window: ${err.message}`); inputShown = false; }
        });
        // ...and from the start, VS Code's window shows through where the overlay draws nothing (a
        // transparent window can be drawn opaque white, framed, for a while: see createWindow).
        user32.func("bool __stdcall SetProcessDpiAwarenessContext(intptr_t context)")(-4);   // the screen's own pixels
        const GetDC = user32.func("intptr_t __stdcall GetDC(intptr_t hwnd)");
        const ReleaseDC = user32.func("int __stdcall ReleaseDC(intptr_t hwnd, intptr_t dc)");
        const GetPixel = gdi32.func("uint32 __stdcall GetPixel(intptr_t dc, int x, int y)");
        for (const at of [2.2, 2.8, 3.4]) {
            after(at, () => {
                let p;
                try { p = JSON.parse(fs.readFileSync(path.join(work, "early.json"), "utf8")).pixel; } catch { return; }
                const dc = GetDC(0), c = GetPixel(dc, p.x, p.y);
                ReleaseDC(0, dc);
                if (c === 0xFFFFFFFF) return;   // (no screen to read)
                const rgb = [c & 255, (c >>> 8) & 255, (c >>> 16) & 255];
                // the stand-in's background is #1e1e1e
                if (rgb.some((v) => Math.abs(v - 0x1e) > 12)) seeThrough = `rgb(${rgb.join(", ")}) at ${at} s`;
                else seeThrough ??= true;
            });
        }
    }
    const killer = setTimeout(() => child.kill(), 45_000);
    const code = await new Promise((resolve) => child.on("exit", resolve));
    clearTimeout(killer);
    timers.forEach(clearTimeout);
    tell("quit");
    setTimeout(() => standIn.kill(), 3000).unref();

    let failed = code !== 0;
    if (failed) console.error(`the overlay exited with ${code}`);
    for (const s of steps.filter((x) => x.probe)) {
        const file = path.join(work, s.probe);
        if (!fs.existsSync(file)) { console.error(`✗ ${s.probe}: no probe (did the step throw?)`); failed = true; continue; }
        const state = JSON.parse(fs.readFileSync(file, "utf8"));
        const wrong = Object.entries(checks[s.probe] || {}).filter(([k, v]) => (typeof v === "function" ? !v(state) : state[k] !== v));
        console.log(`${wrong.length ? "✗" : "✓"} ${s.probe} ${JSON.stringify({ bounds: state.bounds, nat: state.nat, host: state.host, place: state.place, chat: state.page?.chat, visible: state.visible, onTop: state.onTop, above: state.above })}`);
        for (const [k, v] of wrong) console.log(`    expected ${k}${typeof v === "function" ? "" : ` = ${v}`}`);
        failed ||= wrong.length > 0;
    }
    if (failed && stacking.length) console.log(`stacking:\n${stacking.join("\n")}`);
    if (process.platform === "win32") {
        console.log(`${inputShown ? "✓" : "✗"} the window that takes the clicks is there after VS Code's came back`);
        failed ||= !inputShown;
        if (seeThrough === null) console.log("? couldn't read the screen to see VS Code's window through the overlay");
        else console.log(`${seeThrough === true ? "✓" : "✗"} VS Code's window shows through the overlay from the start${seeThrough === true ? "" : ` (${seeThrough} instead)`}`);
        failed ||= typeof seeThrough === "string";
    }
    const end = (() => { try { return JSON.parse(fs.readFileSync(path.join(work, "back.json"), "utf8")); } catch { return null; } })();
    if (end?.followMs != null) console.log(`following VS Code's window: ${end.followMs.toFixed(3)} ms a look (median), every 16 ms`);
    // Worth knowing, not a failure: the stand-in shows without the focus, so the active window may be another.
    const start = (() => { try { return JSON.parse(fs.readFileSync(path.join(work, "start.json"), "utf8")); } catch { return null; } })();
    if (start && String(start.active) !== id) console.log(`note: the active window isn't the stand-in (${start.active}), as expected when it doesn't have the focus`);
    process.exitCode = failed ? 1 : 0;
}

main().catch((err) => { console.error(err); process.exitCode = 1; })
    .finally(() => { try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ } });
