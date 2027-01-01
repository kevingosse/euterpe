import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { OverlayBridge, OverlayOptions } from "../overlayBridge";
import { Scene } from "../presence";
import { FromOverlay, ToOverlay } from "../protocol";

// A stand-in for Euterpe's window, run by Node as Electron would run the overlay: it connects as
// the page does, prints what it gets, and acts on a few cues. Typing activity: it crashes; a mascot
// named "reconnect": its line drops and it calls back; one named "close": the writer closes it.
const WINDOW = `
const WebSocket = require(${JSON.stringify(require.resolve("ws"))});
const arg = (n) => (process.argv.find((a) => a.startsWith("--" + n + "=")) || "").split("=").slice(1).join("=");
console.log("mascot " + (arg("euterpe-mascot") || "none"));
console.log("scale " + arg("euterpe-scale"));
console.log("standby " + (process.argv.includes("--euterpe-standby") ? "yes" : "no"));
console.log("stay " + arg("euterpe-stay") + (process.argv.includes("--euterpe-host-focused") ? " focused" : "") + " in " + process.env.EUTERPE_VSCODE_PID);
if (process.env.FAKE_WINDOW_BROKEN === "1") { process.exit(3); }
let everOpen = false;
function connect() {
    const ws = new WebSocket("ws://127.0.0.1:" + arg("euterpe-port") + "/?token=" + process.env.EUTERPE_OVERLAY_TOKEN + (everOpen ? "" : "&fresh=1"));
    ws.on("open", () => { everOpen = true; });
    ws.on("message", (data) => {
        const m = JSON.parse(String(data));
        console.log("got " + JSON.stringify(m));
        if (m.type === "activity") { process.exit(1); }
        if (m.type === "shutdown") { process.exit(0); }
        if (m.type === "mascot" && m.id === "reconnect") { ws.close(); setTimeout(connect, 300); }
        // (and crashes during the goodbye)
        if (m.type === "mascot" && m.id === "close") { ws.send(JSON.stringify({ type: "close" })); setTimeout(() => process.exit(1), 100); }
    });
}
connect();
`;

function harness(t: { after: (fn: () => void) => void }, more: Partial<OverlayOptions> = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "euterpe-window-"));
    fs.writeFileSync(path.join(dir, "index.js"), WINDOW);
    const logs: string[] = [];
    const died: Array<[string | undefined, boolean | undefined]> = [];
    const messages: FromOverlay[] = [];
    const bridge = new OverlayBridge({
        overlayDir: dir,
        electronPath: process.execPath,
        scale: 4,
        log: (m) => { logs.push(m); },
        respawnDelaysMs: [10, 10, 10],
        ...more,
    });
    bridge.on("died", (why?: string, again?: boolean) => { died.push([why, again]); });
    bridge.on("message", (m: FromOverlay) => { messages.push(m); });
    t.after(() => {
        bridge.dispose();
        fs.rmSync(dir, { recursive: true, force: true });
    });
    const lines = () => logs.flatMap((l) => l.split("\n")).map((l) => l.replace(/^\[overlay\] /, ""));
    const count = (re: RegExp) => lines().filter((l) => re.test(l)).length;
    const until = async (what: string, ok: () => boolean, timeout = 15_000) => {
        const start = Date.now();
        while (!ok()) {
            if (Date.now() - start > timeout) { throw new Error(`timed out waiting for ${what}\n${lines().join("\n")}`); }
            await new Promise((r) => setTimeout(r, 20));
        }
    };
    /** What the windows got, in order. */
    const got = () => lines().filter((l) => l.startsWith("got ")).flatMap((l) => {
        try { return [JSON.parse(l.slice(4)) as ToOverlay]; } catch { return []; }
    });
    return { bridge, logs, lines, count, until, got, died, messages };
}

const crash: ToOverlay = { type: "activity", typing: true };

test("a window that goes away is opened again, showing the session so far, in the body worn now", async (t) => {
    const h = harness(t);
    await h.bridge.start();
    await h.until("the window", () => h.count(/^overlay connected$/) === 1);
    h.bridge.send({ type: "mind", expression: "happy", action: "wave", say: "Hello there.", notes: 0 });
    h.bridge.send({ type: "user-echo", text: "Is the intro too long?" });
    h.bridge.send({
        type: "mind", expression: "laugh", action: null, say: "A little. And a typo.", notes: 2,
        offers: [{ id: "o1", file: "draft.md", label: "Fix the typo" }, { id: "o2", file: "notes.md", label: "Add the links" }],
    });
    // (the writer looks at the first in a diff, closes it, then applies it)
    h.bridge.send({ type: "proposal", id: "o1", file: "draft.md", state: "pending", label: "Fix the typo" });
    h.bridge.send({ type: "proposal", id: "o1", file: "draft.md", state: "offered", label: "Fix the typo" });
    h.bridge.send({ type: "proposal", id: "o1", file: "draft.md", state: "accepted", label: "Fix the typo" });
    h.bridge.send({ type: "proposal", id: "p1", file: "draft.md", state: "pending" });
    h.bridge.send({ type: "proposal", id: "p1", file: "draft.md", state: "accepted" });
    h.bridge.send({ type: "proposal", id: "p2", file: "draft.md", state: "pending" });
    h.bridge.send({ type: "error", text: "Euterpe lost the thread." });
    h.bridge.send({ type: "status", state: "thinking" });
    await h.until("the window to get it all", () => h.got().some((m) => m.type === "status"));
    h.bridge.wear({ file: "/mascots/inky.json" });

    h.bridge.send(crash);
    await h.until("the window to go", () => h.count(/^overlay exited/) === 1);
    // (while no window is there)
    h.bridge.send({ type: "user-echo", text: "Hello?", thumbs: ["data:image/png;base64,AAAA"] });
    h.bridge.send({ type: "notes", text: "*teh*, in the intro.", offers: [{ id: "o3", file: "draft.md", label: "the" }] });
    h.bridge.send({ type: "activity", typing: false });
    h.bridge.send({ type: "mascot", id: "boo", pack: null });
    await h.until("a new window", () => h.count(/^overlay connected$/) === 2);
    await h.until("the new body", () => h.got().some((m) => m.type === "mascot" && m.id === "boo"));

    const after = h.got().slice(h.got().findIndex((m) => m.type === "history"));
    assert.deepEqual(after, [{
        type: "history",
        rows: [
            { kind: "euterpe", text: "Hello there." },
            { kind: "user", text: "Is the intro too long?" },
            { kind: "euterpe", text: "A little. And a typo." },
            { kind: "proposal", id: "o1", file: "draft.md", state: "accepted", label: "Fix the typo" },
            { kind: "proposal", id: "o2", file: "notes.md", state: "offered", label: "Add the links" },
            { kind: "proposal", id: "p1", file: "draft.md", state: "accepted" },
            { kind: "proposal", id: "p2", file: "draft.md", state: "pending" },
            { kind: "error", text: "Euterpe lost the thread." },
            { kind: "user", text: "Hello?", thumbs: ["data:image/png;base64,AAAA"] },
            { kind: "euterpe", text: "*teh*, in the intro." },
            { kind: "proposal", id: "o3", file: "draft.md", state: "offered", label: "the" },
        ],
        notes: 0,
        expression: "laugh",
        thinking: true,
    }, { type: "mascot", id: "boo", pack: null }]);
    assert.ok(h.lines().includes("mascot /mascots/inky.json"), h.lines().join("\n"));
    assert.deepEqual(h.died, []);

    // ...and it goes on as the old one did.
    h.bridge.send({ type: "user-echo", text: "Still there?" });
    await h.until("the next message", () => h.got().some((m) => m.type === "user-echo" && m.text === "Still there?"));
});

test("a window whose line drops and comes back gets what it missed, not the history", async (t) => {
    const h = harness(t);
    await h.bridge.start();
    await h.until("the window", () => h.count(/^overlay connected$/) === 1);
    h.bridge.send({ type: "mascot", id: "reconnect", pack: null });
    await h.until("the line to drop", () => h.count(/^overlay disconnected/) === 1);
    h.bridge.send({ type: "user-echo", text: "Missed this?" });
    await h.until("the window to call back", () => h.count(/^overlay connected$/) === 2);
    await h.until("what it missed", () => h.got().some((m) => m.type === "user-echo" && m.text === "Missed this?"));
    assert.ok(!h.got().some((m) => m.type === "history"));
    assert.ok(!h.lines().some((l) => /overlay exited/.test(l)));
});

test("windows that keep going away end the session", async (t) => {
    const h = harness(t);
    await h.bridge.start();
    for (let n = 1; n <= 3; n++) {
        await h.until(`window ${n}`, () => h.count(/^overlay connected$/) === n);
        h.bridge.send(crash);
    }
    await h.until("window 4", () => h.count(/^overlay connected$/) === 4);
    h.bridge.send(crash);
    await h.until("the end", () => h.died.length > 0);
    assert.deepEqual(h.died, [[undefined, true]]);
    assert.equal(h.count(/^spawning overlay/), 4);
});

test("a first window that never comes up isn't opened again", async (t) => {
    process.env.FAKE_WINDOW_BROKEN = "1";
    t.after(() => { delete process.env.FAKE_WINDOW_BROKEN; });
    const h = harness(t);
    await h.bridge.start();
    await h.until("the end", () => h.died.length > 0);
    assert.deepEqual(h.died, [[undefined, undefined]]);
    assert.equal(h.count(/^spawning overlay/), 1);
});

test("a window the writer closes stays closed", async (t) => {
    const h = harness(t);
    await h.bridge.start();
    await h.until("the window", () => h.count(/^overlay connected$/) === 1);
    h.bridge.send({ type: "mascot", id: "close", pack: null });
    await h.until("it to go", () => h.count(/^overlay exited/) === 1);
    await new Promise((r) => setTimeout(r, 200));
    assert.deepEqual(h.messages, [{ type: "close" }]);
    assert.equal(h.count(/^spawning overlay/), 1);
    assert.deepEqual(h.died, []);
});

test("the window hears where to stay (VS Code's focus, euterpe.stayInWindow) when it opens and when that changes", async (t) => {
    const h = harness(t, { host: { focused: true, stay: true }, vscodePid: 4242 });
    await h.bridge.start();
    await h.until("the window", () => h.count(/^overlay connected$/) === 1);
    assert.ok(h.lines().includes("stay 1 focused in 4242"), h.lines().join("\n"));
    const heard = () => h.got().filter((m) => m.type === "host");
    await h.until("what it opened with", () => heard().length === 1);
    h.bridge.host({ focused: false, stay: false });
    await h.until("the change", () => heard().length === 2);
    assert.deepEqual(heard(), [{ type: "host", focused: true, stay: true }, { type: "host", focused: false, stay: false }]);

    // a new window opens with what's true now
    h.bridge.send(crash);
    await h.until("a new window", () => h.count(/^overlay connected$/) === 2);
    assert.ok(h.lines().includes("stay 0 in 4242"), h.lines().join("\n"));
});

test("a window waiting for Euterpe opens hidden, and once it's up does only the last thing it was asked; one opened again after she was taken over opens as usual", async (t) => {
    const scene = new Scene();
    scene.record({ type: "mind", expression: "happy", action: null, say: "Not too long: too *slow*.", notes: 1 });
    const h = harness(t, { scene, resume: true, standby: true });
    const at = { sx: 1475, sy: 553.25, dx: 25, dy: 165, dpr: 2.4 };
    const rect = { sx: 1500, sy: 600, cx: 40, cy: 80, w: 300, h: 900, dpr: 2.4 };
    // carried out, back in, out again and let go, before the window is up
    h.bridge.control({ type: "take-over", at, drag: true });
    h.bridge.control({ type: "standby" });
    h.bridge.control({ type: "panel-rect", rect });
    h.bridge.control({ type: "take-over", at: { ...at, sx: 900 }, drag: false, pop: true });
    await h.bridge.start();
    await h.until("the window", () => h.count(/^overlay connected$/) === 1);
    await h.until("what it's to do", () => h.got().some((m) => m.type === "take-over"));
    assert.equal(h.count(/^standby yes$/), 1);
    const first = h.got();
    assert.equal(first[0].type, "history");
    assert.deepEqual(first.slice(1), [{ type: "panel-rect", rect }, { type: "take-over", at: { ...at, sx: 900 }, drag: false, pop: true }]);
    // (the session's scene is the session's: what the window is told isn't recorded there)
    h.bridge.send({ type: "user-echo", text: "Hello?" });
    const kept = scene.snapshot();
    assert.deepEqual(kept.type === "history" && kept.rows, [{ kind: "euterpe", text: "Not too long: too *slow*." }]);

    h.bridge.send(crash);
    await h.until("a new window", () => h.count(/^overlay connected$/) === 2);
    assert.equal(h.count(/^standby no$/), 1);
    // ...and one opened while she waits in the panel again waits too
    h.bridge.control({ type: "standby" });
    await h.until("standby", () => h.got().filter((m) => m.type === "standby").length === 1);
    h.bridge.send(crash);
    await h.until("a third window", () => h.count(/^overlay connected$/) === 3);
    assert.equal(h.count(/^standby yes$/), 2);
});

test("another size reaches the window at once, one that opened at the last size too; a new one opens at it", async (t) => {
    const h = harness(t);
    const heard = () => h.got().filter((m) => m.type === "scale");
    await h.bridge.start();
    h.bridge.rescale(3);   // (before the window is up)
    await h.until("the window", () => h.count(/^overlay connected$/) === 1);
    await h.until("the size", () => heard().length === 1);
    assert.equal(h.count(/^scale 4$/), 1);
    h.bridge.rescale(3);   // (the size it has)
    h.bridge.rescale(2);
    await h.until("the new size", () => heard().length === 2);
    assert.deepEqual(heard(), [{ type: "scale", scale: 3 }, { type: "scale", scale: 2 }]);

    h.bridge.send(crash);
    await h.until("a new window", () => h.count(/^overlay connected$/) === 2);
    assert.equal(h.count(/^scale 2$/), 1);
    h.bridge.send({ type: "user-echo", text: "Hello?" });
    await h.until("the next message", () => h.got().some((m) => m.type === "user-echo" && m.text === "Hello?"));
    assert.equal(heard().length, 2);
});
