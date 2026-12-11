import * as assert from "node:assert/strict";
import { test } from "node:test";
import {
    agyCandidates, agyChoices, agyFamilies, AgyModelsFailed, agyModelArgs, AgyNotFound, agyOffers, findAgy, isAgySignInFailure, parseAgyModels,
    parseAgyVersion, resolveAgy,
} from "../agyCli";
import { Machine } from "../claudeCli";

const quiet = () => { /* no log */ };

function machine(platform: string, files: string[], env: NodeJS.ProcessEnv = {}, home = platform === "win32" ? "C:\\Users\\w" : "/home/w"): Machine {
    const set = new Set(files.map((f) => (platform === "win32" ? f.toLowerCase() : f)));
    return { platform, env, home, exists: (p) => set.has(platform === "win32" ? p.toLowerCase() : p) };
}

test("agy is looked for on PATH, then where its installer puts it", () => {
    const win = machine("win32", ["C:\\bin\\agy.exe", "C:\\Users\\w\\AppData\\Local\\agy\\bin\\agy.exe"], { PATH: "C:\\bin;C:\\nothing", LOCALAPPDATA: "C:\\Users\\w\\AppData\\Local" });
    assert.deepEqual(agyCandidates("", win), [
        { path: "C:\\bin\\agy.exe", source: "PATH" },
        { path: "C:\\Users\\w\\AppData\\Local\\agy\\bin\\agy.exe", source: "installer" },
    ]);
    // the installer's folder is often not on PATH for an editor started from the desktop
    const mac = machine("darwin", ["/home/w/.local/bin/agy"], { PATH: "/usr/bin" });
    assert.deepEqual(agyCandidates("", mac), [{ path: "/home/w/.local/bin/agy", source: "installer" }]);
    // the same file found twice is tried once
    const twice = machine("linux", ["/home/w/.local/bin/agy"], { PATH: "/home/w/.local/bin" });
    assert.equal(agyCandidates("", twice).length, 1);
});

test("euterpe.agyPath is the only candidate when it's set: a path, or a name on PATH", () => {
    const m = machine("linux", ["/opt/agy/agy", "/home/w/.local/bin/agy", "/usr/bin/agy-beta"], { PATH: "/usr/bin" });
    assert.deepEqual(agyCandidates("/opt/agy/agy", m), [{ path: "/opt/agy/agy", source: "euterpe.agyPath" }]);
    assert.deepEqual(agyCandidates("agy-beta", m), [{ path: "/usr/bin/agy-beta", source: "euterpe.agyPath" }]);
    assert.deepEqual(agyCandidates("/nowhere/agy", m), []);
    // "agy" is the default spelled out
    assert.equal(agyCandidates("agy", m)[0].source, "installer");
});

test("agy says its version alone on a line; another program doesn't", () => {
    assert.equal(parseAgyVersion("1.5.28\n"), "1.5.28");
    assert.equal(parseAgyVersion("Fetching…\r\n1.6.0\r\n"), "1.6.0");
    assert.equal(parseAgyVersion("2.1.283 (Claude Code)"), null);
    assert.equal(parseAgyVersion(""), null);
});

test("the first agy that answers is the one; none, or a setting that isn't one, says so", async () => {
    const m = machine("linux", ["/a/agy", "/home/w/.local/bin/agy"], { PATH: "/a" });
    const probe = async (exe: string) => (exe === "/a/agy" ? null : "1.5.28");
    assert.deepEqual(await resolveAgy("", {}, quiet, m, probe), { path: "/home/w/.local/bin/agy", source: "installer", version: "1.5.28" });
    await assert.rejects(resolveAgy("", {}, quiet, machine("linux", [], { PATH: "/a" }), probe), AgyNotFound);
    await assert.rejects(resolveAgy("/a/agy", {}, quiet, m, probe), /euterpe\.agyPath is set to \/a\/agy, which isn't a working Antigravity CLI/);
});

const LISTED = "Fetching available models...\ngemini-4-neon-high\tGemini 4 Neon (High)\ngemini-4-neon-low\tGemini 4 Neon (Low)\ngemini-4-neon-medium\tGemini 4 Neon (Medium)\ngemini-4-neon-xhigh\tGemini 4 Neon (XHigh)\n" +
    "gemini-pro-orchestrator\tGemini Pro Orchestrator\ngemini-3.1-pro-high\tGemini 3.1 Pro (High)\n";

test("agy's models, as `agy models` lists them", () => {
    const models = parseAgyModels(LISTED);
    assert.equal(models.length, 6);
    assert.deepEqual(models[0], { id: "gemini-4-neon-high", name: "Gemini 4 Neon (High)" });
    assert.deepEqual(parseAgyModels("Error: something\n"), []);
});

test("a model's efforts make one choice, named without its effort", () => {
    const families = agyFamilies(parseAgyModels(LISTED));
    assert.deepEqual(families.map((f) => [f.id, f.name]), [
        ["gemini-4-neon", "Gemini 4 Neon"], ["gemini-pro-orchestrator", "Gemini Pro Orchestrator"], ["gemini-3.1-pro", "Gemini 3.1 Pro"],
    ]);
    assert.deepEqual(families[0].levels, { high: "gemini-4-neon-high", low: "gemini-4-neon-low", medium: "gemini-4-neon-medium", xhigh: "gemini-4-neon-xhigh" });
    assert.equal(families[1].plain, "gemini-pro-orchestrator");
    assert.deepEqual(agyChoices(parseAgyModels(LISTED)).map((c) => c.id), ["", "gemini-4-neon", "gemini-pro-orchestrator", "gemini-3.1-pro"]);
});

test("agy runs the model at Euterpe's effort, by the slug for it; one effort of its own goes as it is", () => {
    const models = parseAgyModels(LISTED);
    assert.deepEqual(agyModelArgs(models, "", "low"), { model: "", effort: "low" });
    assert.deepEqual(agyModelArgs(models, "gemini-4-neon", "medium"), { model: "gemini-4-neon-medium", effort: "" });
    // (agy refuses --effort with a slug that has one)
    assert.deepEqual(agyModelArgs(models, "gemini-4-neon-high", "low"), { model: "gemini-4-neon-high", effort: "" });
    assert.deepEqual(agyModelArgs(models, "gemini-pro-orchestrator", "high"), { model: "gemini-pro-orchestrator", effort: "high" });
    // the nearest effort the model takes: the highest below, else the lowest above
    assert.deepEqual(agyModelArgs(models, "gemini-3.1-pro", "low"), { model: "gemini-3.1-pro-high", effort: "" });
    assert.deepEqual(agyModelArgs(parseAgyModels("m-low\tM (Low)\nm-high\tM (High)\n"), "m", "medium"), { model: "m-low", effort: "" });
    // one agy doesn't list goes as it is: agy says what it thinks of it
    assert.deepEqual(agyModelArgs(models, "gemini-9", "low"), { model: "gemini-9", effort: "low" });
    assert.deepEqual(agyModelArgs(models, "gemini-9-max", "low"), { model: "gemini-9-max", effort: "" });
    assert.deepEqual(agyModelArgs([], "gemini-4-neon", "low"), { model: "gemini-4-neon", effort: "low" });
});

test("what agy offers: its default, a model, or one of its slugs", () => {
    const models = parseAgyModels(LISTED);
    for (const m of ["", "gemini-4-neon", "GEMINI-4-NEON", "gemini-4-neon-xhigh", "gemini-pro-orchestrator"]) { assert.ok(agyOffers(models, m), m); }
    assert.ok(!agyOffers(models, "gemini-9"));
});

test("not signed in, in agy's words", () => {
    assert.ok(isAgySignInFailure("Error: authentication required"));
    assert.ok(isAgySignInFailure("You are not signed in. Run agy to sign in."));
    assert.ok(!isAgySignInFailure("invalid model selection"));
});

test("finding agy says what stands in the way: not installed, not signed in, or something else", async () => {
    const found = { path: "/a/agy", source: "PATH", version: "1.5.28" };
    const models = parseAgyModels(LISTED);
    assert.deepEqual(await findAgy("", {}, quiet, async () => found, async () => models), { ok: true, agy: found, models });
    assert.deepEqual(await findAgy("", {}, quiet, async () => { throw new AgyNotFound("The Antigravity CLI isn't installed."); }, async () => models),
        { ok: false, missing: true, signIn: false, message: "The Antigravity CLI isn't installed." });
    const signedOut = await findAgy("", {}, quiet, async () => found, async () => { throw new AgyModelsFailed("Not signed in to Antigravity: run agy in a terminal to sign in.", true); });
    assert.deepEqual(signedOut, { ok: false, missing: false, signIn: true, message: "Not signed in to Antigravity: run agy in a terminal to sign in." });
});
