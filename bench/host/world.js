// A scenario's world: a writer's machine in a folder of its own. Their home (where ~/.euterpe and
// ~/.claude are), VS Code's storage for the extension, the extension's own folder (with the Electron
// its package carries: a stand-in, see fake/electron-host.js), a workspace with a draft, Claude Code
// where its installer would put it (a stand-in: see fake/claude.js), the Antigravity CLI on a
// writer who chose it (fake/agy.js), and what VS Code would know:
// the settings, the secrets, the extension's remembered state, whether the folder is trusted, the
// models GitHub Copilot offers there.
"use strict";

const fs = require("fs");
const path = require("path");

const REPO = path.resolve(__dirname, "..", "..");
const PKG = JSON.parse(fs.readFileSync(path.join(REPO, "package.json"), "utf8"));
const EXT_ID = `${PKG.publisher}.${PKG.name}`;
const SHIPPED = ["mind", "overlay", "mascots", "media", "docs", "settings"];

/** The draft a writer has open, unless a scenario brings its own. */
const DRAFT = `# Why my benchmarks lied to me

Last week I spent three days chasing a performance regression that didn't exist. Actually, it existed, but not where I thought, and not for the reason I thought.

The benchmark said the new allocator was 40% slower. The profiler said it wasn't. One of them was lying, and it took me an embarrassing amount of time to figure out which one.

## The setup

I was actually pretty confident in my setup. BenchmarkDotNet, a dedicated machine, the CPU governor pinned to performance. What could go wrong?
`;

/**
 * The models GitHub Copilot offers a writer signed in to it, as VS Code lists them
 * (vscode.lm.selectChatModels): what a world has unless it says otherwise.
 */
const COPILOT_MODELS = [
    // Copilot's own way of choosing: VS Code lists it among the models, with no window. The others'
    // windows as VS Code gave them in December 2026 (each model's largest context). `sizes` and
    // `prices`: what VS Code's own list of them adds (cachedModels): the two sizes Copilot offers a
    // model in, and the long-context price when it's dearer.
    { id: "auto", name: "Auto", family: "auto", version: "auto", maxInputTokens: 0 },
    { id: "claude-sonnet-4.5", name: "Claude Sonnet 4.5", family: "claude-sonnet-4.5", version: "claude-sonnet-4.5", maxInputTokens: 871793, sizes: [200000, 872000], prices: { inputCost: 200, outputCost: 1000 } },
    { id: "claude-haiku-4.5", name: "Claude Haiku 4.5", family: "claude-haiku-4.5", version: "claude-haiku-4.5", maxInputTokens: 127790, prices: { inputCost: 100, outputCost: 500 } },
    { id: "claude-haiku-5.5", name: "Claude Haiku 5.5", family: "claude-haiku-5.5", version: "claude-haiku-5.5", maxInputTokens: 871793, sizes: [100000, 872000], prices: { inputCost: 10, outputCost: 50, longContextInputCost: 50, longContextOutputCost: 250 } },
    { id: "gpt-6.1-terra", name: "GPT-6.1 Terra", family: "gpt-6.1-terra", version: "gpt-6.1-terra-2026-09-18", maxInputTokens: 871793, sizes: [272000, 872000], prices: { inputCost: 100, outputCost: 500, longContextInputCost: 200, longContextOutputCost: 750 } },
    { id: "gpt-6.1-sol", name: "GPT-6.1 Sol", family: "gpt-6.1-sol", version: "gpt-6.1-sol-2026-09-18", maxInputTokens: 921793, sizes: [272000, 922000], prices: { inputCost: 200, outputCost: 1000, longContextInputCost: 400, longContextOutputCost: 1500 } },
    { id: "gpt-5-mini", name: "GPT-5 mini", family: "gpt-5-mini", version: "gpt-5-mini", maxInputTokens: 271790 },
    { id: "grok-4.7", name: "Grok 4.7", family: "grok-4.7", version: "grok-4.7", maxInputTokens: 424794, sizes: [200000, 425001], prices: { inputCost: 200, outputCost: 600, longContextInputCost: 400, longContextOutputCost: 1200 } },
    { id: "gemini-3-pro", name: "Gemini 3 Pro", family: "gemini-3-pro", version: "gemini-3-pro-preview", maxInputTokens: 982833, sizes: [200000, 983040], prices: { inputCost: 400, outputCost: 2000 } },
];

/**
 * VS Code's own list of the models it offers (chat.cachedLanguageModels.v2, in its state database
 * beside the extensions' global storage), for `models`: what Euterpe reads where Copilot's cost more.
 */
function cachedModels(userData, models) {
    const { DatabaseSync } = require("node:sqlite");
    const dir = path.join(userData, "globalStorage");
    fs.mkdirSync(dir, { recursive: true });
    const list = models.map((m) => ({
        identifier: `copilot/${m.id}`,
        metadata: {
            id: m.id, vendor: "copilot", name: m.name, family: m.family, version: m.version, maxInputTokens: m.maxInputTokens, isUserSelectable: true, ...(m.prices || {}),
            ...(m.sizes ? { configurationSchema: { properties: { contextSize: { type: "number", title: "Context Size", enum: m.sizes, default: m.prices?.longContextInputCost ? m.sizes[0] : m.sizes[1] } } } } : {}),
        },
    }));
    const db = new DatabaseSync(path.join(dir, "state.vscdb"));
    db.exec("CREATE TABLE IF NOT EXISTS ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB)");
    db.prepare("INSERT INTO ItemTable VALUES (?, ?)").run("chat.cachedLanguageModels.v2", JSON.stringify(list));
    db.close();
}

/** The models the Antigravity CLI lists (`agy models`) on a writer signed in to it, unless a world says otherwise. */
const AGY_MODELS = [
    { id: "gemini-4-neon-low", name: "Gemini 4 Neon (Low)" },
    { id: "gemini-4-neon-medium", name: "Gemini 4 Neon (Medium)" },
    { id: "gemini-4-neon-high", name: "Gemini 4 Neon (High)" },
    { id: "gemini-4-neon-xhigh", name: "Gemini 4 Neon (XHigh)" },
    { id: "gemini-4-flash-low", name: "Gemini 4 Flash (Low)" },
    { id: "gemini-4-flash-high", name: "Gemini 4 Flash (High)" },
];

/** The settings VS Code knows for Euterpe, from package.json: defaults and scopes. */
function registry(unknown = []) {
    const out = {};
    for (const section of PKG.contributes.configuration) {
        for (const [key, p] of Object.entries(section.properties)) {
            if (unknown.includes(key.replace(/^euterpe\./, ""))) { continue; }
            out[key] = { default: p.default, scope: p.scope || "window", type: p.type };
        }
    }
    return out;
}

/** A placeholder executable: a JSON note saying what the bench runs in its place, and how it behaves. */
function writeFake(file, note) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(note, null, 2));
}

/**
 * Build the world a scenario describes (see scenarios/README in index.js for the spec), in `dir`.
 * Returns the world the host and the vscode stand-in work with.
 */
function buildWorld(dir, spec = {}) {
    fs.rmSync(dir, { recursive: true, force: true });
    const home = path.join(dir, "Users", "writer");
    const appData = path.join(home, "AppData", "Roaming");
    const localAppData = path.join(home, "AppData", "Local");
    const temp = path.join(localAppData, "Temp");
    const storage = path.join(appData, "Code", "User", "globalStorage", EXT_ID);
    const userData = path.join(appData, "Code", "User");
    const extRoot = path.join(home, ".vscode", "extensions", `${EXT_ID}-${PKG.version}`);
    const euterpeHome = path.join(home, ".euterpe");
    const claudeDir = path.join(home, ".claude");
    const docs = path.join(home, "Documents");
    for (const d of [home, appData, localAppData, temp, storage, extRoot, claudeDir, docs]) { fs.mkdirSync(d, { recursive: true }); }

    // The extension's own folder: what the .vsix ships, linked from the repository (live: an edit
    // to the overlay or the settings window shows at the next run).
    for (const sub of SHIPPED) { fs.symlinkSync(path.join(REPO, sub), path.join(extRoot, sub), "junction"); }
    for (const f of ["package.json", "README.md", "LICENSE"]) { fs.copyFileSync(path.join(REPO, f), path.join(extRoot, f)); }

    // The workspace.
    const folders = [];
    const ws = spec.workspace === null ? null : path.join(docs, spec.workspace?.name || "my-blog");
    if (ws) {
        fs.mkdirSync(ws, { recursive: true });
        folders.push({ path: ws, name: path.basename(ws) });
        const files = spec.workspace?.files || { "draft.md": DRAFT };
        for (const [rel, text] of Object.entries(files)) {
            const f = path.join(ws, rel);
            fs.mkdirSync(path.dirname(f), { recursive: true });
            fs.writeFileSync(f, text);
        }
    }

    // Files anywhere in the world: "~/…" is the writer's home, "ws/…" the workspace.
    const where = (p) => p.startsWith("~/") ? path.join(home, p.slice(2)) : p.startsWith("ws/") && ws ? path.join(ws, p.slice(3)) : path.join(dir, p);
    // In a setting's value: {home}, {ws} and {world} stand for those folders (written as Windows writes paths).
    const fill = (v) => (typeof v === "string"
        ? v.replace(/\{(home|ws|world|storage)\}([^\s"]*)/g, (_, k, rest) => path.join({ home, ws: ws || home, world: dir, storage }[k], rest))
        : v);
    for (const [p, content] of Object.entries(spec.files || {})) {
        const f = where(p);
        fs.mkdirSync(path.dirname(f), { recursive: true });
        fs.writeFileSync(f, typeof content === "string" ? content : JSON.stringify(content, null, 2));
    }

    // Claude Code: installed by its native installer unless the scenario says otherwise.
    const claude = spec.claude === null ? null : { install: "native", version: "2.1.283", auth: { loggedIn: true, authMethod: "claude.ai", apiProvider: "firstParty", subscriptionType: "max" }, ...(spec.claude || {}) };
    const claudeNote = (c) => ({ bench: "claude", version: c.version, notClaude: !!c.notClaude, auth: c.auth, permissionMode: c.permissionMode, apiKeySource: c.apiKeySource, noAuthAnswer: !!c.noAuthAnswer });
    const bin = path.join(dir, "bin");
    fs.mkdirSync(bin, { recursive: true });
    const extensions = {};
    if (claude) {
        const installs = Array.isArray(claude.installs) ? claude.installs : [claude];
        for (const c0 of installs) {
            const c = { ...claude, ...c0 };
            if (c.install === "native") { writeFake(path.join(home, ".local", "bin", "claude.exe"), claudeNote(c)); }
            else if (c.install === "path") { writeFake(path.join(bin, "claude.exe"), claudeNote(c)); }
            else if (c.install === "npm") {
                fs.mkdirSync(path.join(appData, "npm"), { recursive: true });
                fs.writeFileSync(path.join(appData, "npm", "claude.cmd"), "@echo off\r\n");
                writeFake(path.join(appData, "npm", "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe"), claudeNote(c));
            } else if (c.install === "winget") { writeFake(path.join(localAppData, "Microsoft", "WinGet", "Links", "claude.exe"), claudeNote(c)); }
            else if (c.install === "extension") {
                const extDir = path.join(home, ".vscode", "extensions", `anthropic.claude-code-${c.version}-win32-x64`);
                writeFake(path.join(extDir, "resources", "native-binary", "claude.exe"), claudeNote(c));
                extensions["anthropic.claude-code"] = { path: extDir };
            } else if (c.install === "at") { writeFake(where(c.at), claudeNote(c)); }
        }
    }
    // The Antigravity CLI: on a writer whose mind is on Antigravity (or a world that says so), where
    // its installer puts it, signed in. `agy`: null (not installed), or { install: "native", "path"
    // or "at" (with `at`), version, signedIn, models, permissionMode }.
    const agy = spec.agy === null || (spec.agy === undefined && spec.provider !== "antigravity") ? null
        : { install: "native", version: "1.5.28", signedIn: true, models: AGY_MODELS, ...(spec.agy || {}) };
    if (agy) {
        const agyNote = { bench: "agy", version: agy.version, signedIn: agy.signedIn, models: agy.models, permissionMode: agy.permissionMode };
        writeFake(agy.install === "path" ? path.join(bin, "agy.exe") : agy.install === "at" ? where(agy.at) : path.join(localAppData, "agy", "bin", "agy.exe"), agyNote);
    }
    if (spec.claudeSettings) { fs.writeFileSync(path.join(claudeDir, "settings.json"), JSON.stringify(spec.claudeSettings, null, 2)); }

    // Electron: where a Windows package carries it (build/package.js), unless the scenario says
    // otherwise ("missing": a package that carries none; { at }: an Electron of the writer's own,
    // for euterpe.electronPath).
    if (spec.electron === undefined) {
        writeFake(path.join(extRoot, "electron", "electron.exe"), { bench: "electron" });
    } else if (spec.electron && typeof spec.electron === "object" && spec.electron.at) {
        writeFake(where(spec.electron.at), { bench: "electron" });
    }

    // What VS Code knows.
    const user = {};
    if (spec.provider) { user["euterpe.provider"] = spec.provider; }
    for (const [k, v] of Object.entries(spec.settings || {})) { user[k.startsWith("euterpe.") ? k : `euterpe.${k}`] = fill(v); }
    const workspace = {};
    for (const [k, v] of Object.entries(spec.workspaceSettings || {})) { workspace[k.startsWith("euterpe.") ? k : `euterpe.${k}`] = fill(v); }
    // (Euterpe asked where it goes, the first time it was out of its panel, unless the scenario says otherwise)
    // (and, where no provider is set, on the default since before it asked; `asksMind`: a fresh install, it asks)
    const globalState = { "euterpe.placeAsked": true, "euterpe.onDefaultMind": !spec.asksMind, ...(spec.globalState || {}) };
    const secrets = { ...(spec.secrets || {}) };

    // GitHub Copilot in VS Code: signed in, offering the bench's models, unless the scenario says
    // otherwise (null: no Copilot here, or signed out of it; `models`: the ones it offers). `access`:
    // whether VS Code lets Euterpe use them (true, unless the scenario says otherwise: the writer
    // allowed it when VS Code first asked; false: declined; undefined: VS Code asks at Euterpe's first
    // request, as after a fresh install). `error`: every request fails so ({ code: "Blocked",
    // "NoPermissions", "NotFound" or none, message, cause }). `setUp`: the models signing in (VS Code's
    // Copilot setup) brings.
    const copilot = { models: spec.copilot === null ? [] : COPILOT_MODELS, access: true, error: null, setUp: COPILOT_MODELS, ...(spec.copilot || {}) };
    cachedModels(userData, [...copilot.models, ...copilot.setUp.filter((m) => !copilot.models.includes(m))]);

    const world = {
        dir, home, appData, localAppData, temp, storage, userData, extRoot, euterpeHome, claudeDir, bin, workspaceDir: ws,
        repo: REPO, extId: EXT_ID, version: PKG.version, packageJSON: PKG,
        spec,
        config: { registry: registry(spec.unknownSettings || []), user, workspace },
        globalState, workspaceState: { ...(spec.workspaceState || {}) }, secrets,
        trusted: spec.trusted !== false,
        remoteName: spec.remote || "",
        workspaceFile: spec.workspaceFile ? where(spec.workspaceFile) : "",
        folders,
        focused: true,
        extensions,
        applyEditFails: !!spec.applyEditFails,
        openExternalFails: !!spec.openExternalFails,
        claude,
        agy,
        copilot,
        where,
        fill,
        /** The files an open dialog offers: the scenario's, for that dialog's title. */
        dialogFiles(options) {
            const all = spec.dialogFiles || {};
            const list = all[options.title] || all["*"] || [];
            return list.map((p) => ({ path: where(p), name: path.basename(where(p)) }));
        },
        save() {
            const keep = { config: { user: world.config.user, workspace: world.config.workspace }, globalState: world.globalState, workspaceState: world.workspaceState, secrets: world.secrets, trusted: world.trusted };
            try { fs.writeFileSync(path.join(dir, "world.json"), JSON.stringify(keep, null, 2)); } catch { /* the world may be going */ }
        },
        /** After a reload: what VS Code kept (world.json, as it was before the world was built again). */
        restore(k) {
            if (!k) { return; }
            Object.assign(world.config.user, k.config?.user); Object.assign(world.config.workspace, k.config?.workspace);
            Object.assign(world.globalState, k.globalState); Object.assign(world.workspaceState, k.workspaceState); Object.assign(world.secrets, k.secrets);
            world.trusted = k.trusted;
            world.save();
        },
    };

    // The environment the extension host runs with: this world's, nothing of the real machine's.
    world.env = {
        SystemRoot: process.env.SystemRoot || "C:\\WINDOWS", windir: process.env.windir || "C:\\WINDOWS",
        ComSpec: process.env.ComSpec || "C:\\WINDOWS\\system32\\cmd.exe", PATHEXT: process.env.PATHEXT || ".COM;.EXE;.BAT;.CMD",
        OS: "Windows_NT", PROCESSOR_ARCHITECTURE: process.env.PROCESSOR_ARCHITECTURE || "AMD64", NUMBER_OF_PROCESSORS: process.env.NUMBER_OF_PROCESSORS || "8",
        PATH: [bin, ...(claude && claude.install === "npm" ? [path.join(appData, "npm")] : []), path.join(process.env.SystemRoot || "C:\\WINDOWS", "System32"), process.env.SystemRoot || "C:\\WINDOWS"].join(";"),
        USERPROFILE: home, HOME: home, HOMEDRIVE: home.slice(0, 2), HOMEPATH: home.slice(2), USERNAME: "writer", COMPUTERNAME: "WRITERS-PC",
        APPDATA: appData, LOCALAPPDATA: localAppData, TEMP: temp, TMP: temp,
        ...(spec.env || {}),
    };
    world.save();
    return world;
}

module.exports = { buildWorld, REPO, PKG, EXT_ID, DRAFT, COPILOT_MODELS, AGY_MODELS };
