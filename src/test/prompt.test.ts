import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { assemblePrompt, breaksTheIce, haveMet, markMet, MET_FILE, platformName } from "../prompt";
import { CADENCE } from "../reading";

const FILL = {
    firstMeeting: "", inPanel: true, persona: "Be kind.", memoryDir: "C:\\Users\\writer\\.euterpe", platform: "Windows (x64)", editor: "Visual Studio Code",
    cadence: CADENCE.text, body: "a small ghost; you float", mascotGuide: "C:\\ext\\docs\\mascots.md",
    web: "fetch web pages", fileTools: "write_file or edit_file",
};

test("the bundled template has no blank left once filled", () => {
    const template = fs.readFileSync(path.join(__dirname, "..", "..", "mind", "system-prompt.md"), "utf8");
    const prompt = assemblePrompt(template, FILL);
    assert.doesNotMatch(prompt, /\{\{[A-Z_]+\}\}/);
    assert.ok(prompt.includes("C:/Users/writer/.euterpe/memory.md"));
    assert.ok(prompt.includes("runs Windows (x64)"));
    assert.ok(prompt.includes("while they write in Visual Studio Code"));
    assert.ok(prompt.includes("While they write, you look every few seconds: at each breath they take"));
    assert.ok(prompt.includes("small pixel creature in the corner: a small ghost; you float. It breathes"));
    assert.ok(prompt.includes("`C:/ext/docs/mascots.md`"));
    assert.ok(prompt.includes("run shell commands, and fetch web pages. Nothing asks"));
    assert.ok(prompt.includes("use `propose_edit`, not write_file or edit_file."));
    assert.ok(prompt.trimEnd().endsWith("Be kind."));
});

const MIND = path.join(__dirname, "..", "..", "mind");

test("the first meeting's part is there on a first meeting only, without a blank line too many", () => {
    const template = fs.readFileSync(path.join(MIND, "system-prompt.md"), "utf8");
    const meeting = fs.readFileSync(path.join(MIND, "first-meeting.md"), "utf8");
    const first = assemblePrompt(template, { ...FILL, firstMeeting: meeting });
    const later = assemblePrompt(template, FILL);
    assert.doesNotMatch(first, /\{\{[A-Z_]+\}\}/);
    assert.ok(first.includes(`\n\n${meeting.replace(/\r/g, "").trim().replace("{{IN_PANEL}}", "")}\n\n## Your memory`));
    assert.ok(!later.includes(meeting.trim().split("\n")[0]));
    assert.match(later, /\S\n\n## Your memory/);
    for (const prompt of [first, later]) { assert.doesNotMatch(prompt.replace(/\r/g, ""), /\n\n\n/); }
});

test("the first meeting's part has its blanks filled, and leaves no trace when it isn't there", () => {
    const template = "Rules.\r\n\r\n{{FIRST_MEETING}}\r\n\r\n## Memory\r\n";
    assert.equal(assemblePrompt(template, FILL), "Rules.\r\n\r\n## Memory\r\n");
    assert.equal(assemblePrompt(template, { ...FILL, firstMeeting: "## Hello\r\n\r\nYou write in {{EDITOR}}.\r\n" }),
        "Rules.\r\n\r\n## Hello\n\nYou write in Visual Studio Code.\n\n## Memory\r\n");
});

test("the first hello says she can be dragged out of the panel, unless she's out already", () => {
    const template = fs.readFileSync(path.join(MIND, "system-prompt.md"), "utf8");
    const meeting = fs.readFileSync(path.join(MIND, "first-meeting.md"), "utf8");
    const inside = assemblePrompt(template, { ...FILL, firstMeeting: meeting, inPanel: true });
    const out = assemblePrompt(template, { ...FILL, firstMeeting: meeting, inPanel: false });
    assert.match(inside, /\n- \*\*Your hello says they can drag you out\.\*\*/);
    assert.doesNotMatch(out, /drag you out/);
    assert.doesNotMatch(out, /\{\{[A-Z_]+\}\}/);
    // (only that line goes)
    assert.equal(inside.split("\n").length - out.split("\n").length, 1);
});

test("Euterpe and the writer have met once it has answered something they did, remembered in its home", () => {
    const home = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "euterpe-met-")), "home");
    assert.equal(haveMet(home), false, "a home that isn't there yet");
    markMet(home, new Date("2026-12-12T17:30:00Z"));
    assert.equal(haveMet(home), true);
    assert.match(fs.readFileSync(path.join(home, MET_FILE), "utf8"), /met you on 2026-12-12.*Delete this file to meet again/);
    // the hello alone doesn't break the ice: something the writer did, answered, does
    for (const r of ["session_start", "heartbeat", "idle", "doc_switch", "run", "session_end", undefined] as const) { assert.equal(breaksTheIce(r), false, r); }
    for (const r of ["pause", "chat", "picked_up", "edit_review"] as const) { assert.equal(breaksTheIce(r), true, r); }
});

test("a persona is inserted as written, replacement patterns included", () => {
    const prompt = assemblePrompt("## Persona\n\n{{PERSONA}}", { ...FILL, persona: "Costs $& and $1, or $$." });
    assert.equal(prompt, "## Persona\n\nCosts $& and $1, or $$.");
});

test("the platform is named the way people name it", () => {
    assert.equal(platformName("darwin", "arm64"), "macOS (Apple silicon)");
    assert.equal(platformName("darwin", "x64"), "macOS (Intel)");
    assert.equal(platformName("win32", "x64"), "Windows (x64)");
    assert.equal(platformName("linux", "arm64"), "Linux (arm64)");
});
