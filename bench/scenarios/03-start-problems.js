// Chapter 3: what can stand between the writer and a session.
"use strict";

const { HELLO, chat, wake, startSession, carryOut, panelShows, settingsInstead } = require("./lib");

module.exports = {
    id: "start-problems",
    title: "3. When a session can't start",
    intro: "Everything that can stop a session from starting, or end it right away, and what Euterpe says each time.",
    scenarios: [
        {
            id: "remote-window",
            title: "A remote window",
            summary: "VS Code is connected to WSL (or SSH, a container): the files are on another machine.",
            world: { remote: "wsl" },
            async run(t) {
                await panelShows(t, (h) => h.problem, "why Euterpe can't come");
                await wake(t);
                await t.notification({ text: /remote window/ });
                await t.screen("warning", "Local folders only", "The panel says so before a session, and Wake Euterpe says why. The status bar's remote indicator (bottom left) says where VS Code is. Euterpe runs on this computer, for its window.");
            },
        },
        {
            id: "restricted-folder",
            title: "Restricted Mode",
            summary: "The folder isn't trusted: Euterpe explains why it waits, and joins once the writer trusts the folder.",
            world: { trusted: false },
            async run(t) {
                await panelShows(t, (h) => h.problem, "why Euterpe would wait");
                await t.screen("status", "The panel in Restricted Mode", "Before a session, the panel says why Euterpe would wait.");
                const first = t.mind.turn({ kind: "session_start" });
                await t.panel.do("click", "#home-fix");
                const m = await t.modal({ text: /trust this folder/ });
                await t.screen("ask", "Euterpe waits for trust", "Euterpe's mind reads the folder's files with its permission prompts off: in Restricted Mode, it explains why it waits, and offers to manage trust.");
                m.click(0);
                await t.until(() => t.tabs().some((x) => x.label === "Workspace Trust"), { what: "the Workspace Trust editor" });
                await t.screen("trust-editor", "VS Code's Workspace Trust", "VS Code's own page (the bench's rendering of it): the one line about Euterpe is the description from Euterpe's package.json, which VS Code shows for extensions Restricted Mode limits.");
                t.trust();
                const turn = await first;
                const answered = t.session.response();
                turn.reply(HELLO);
                await answered;
                await t.panel.bubble();
                await t.screen("joined", "Euterpe joins", "Once the folder is trusted (within five minutes of asking), the session starts on its own, on the document the writer asked for.");
            },
        },
        {
            id: "restricted-workspace",
            title: "Restricted Mode, in a workspace",
            summary: "The same, when VS Code has a .code-workspace open rather than a folder.",
            world: { trusted: false, workspaceFile: "~/Documents/blog.code-workspace", files: { "~/Documents/blog.code-workspace": { folders: [{ path: "my-blog" }] } } },
            async run(t) {
                await wake(t);
                const m = await t.modal({ text: /workspace/ });
                await t.screen("ask", "Euterpe waits for trust (a workspace)", "The words follow what VS Code has open: a workspace here.");
                m.close();
            },
        },
        {
            id: "start-twice",
            title: "Starting twice",
            summary: "Start Writing Session (from the palette) again while Euterpe is on the way, and once it's there.",
            world: {},
            async run(t) {
                const first = t.mind.turn({ kind: "session_start" });
                t.run("euterpe.startSession");
                t.run("euterpe.startSession");
                await t.notification({ text: /on the way/ });
                await t.screen("on-the-way", "Euterpe is on the way", "A second start while the first is under way.");
                const turn = await first;
                turn.reply(HELLO);
                await t.panel.bubble();
                t.run("euterpe.startSession");
                await t.notification({ text: /already running/ });
                await t.screen("running", "A session is already running", "Start Writing Session during a session.");
            },
        },
        {
            id: "claude-missing",
            title: "Claude Code isn't installed",
            summary: "The writer chose Claude, but Claude Code is nowhere Euterpe looks: not on PATH, not where its installers put it, not inside the Claude Code extension.",
            world: { claude: null, provider: "claude" },
            async run(t) {
                await wake(t);
                await t.webview.do("wait", '[data-run="installClaude"]');
                await t.wait(600);
                await t.screen("minds", "Claude Code isn't installed", "Euterpe's settings open at the choice of mind, as on a first run: Claude says what's missing, the other minds are one click away.");
                await t.webview.do("click", '[data-run="installClaude"]');
                await t.browser.next();
                await t.screen("install-page", "Install Claude Code", "The button opens Claude Code's setup page in the browser.");
            },
        },
        {
            id: "claude-too-old",
            title: "Claude Code is too old",
            summary: "Claude Code is there, but older than the version Euterpe needs.",
            world: { provider: "claude", claude: { version: "2.1.204" } },
            async run(t) {
                await settingsInstead(t);
                await t.screen("settings", "Claude Code is too old", "Euterpe needs a Claude Code that takes --permission-prompts: its settings open at the choice of mind, which says what to do.");
            },
        },
        {
            id: "claude-path-wrong",
            title: "euterpe.claudePath points nowhere",
            summary: "The writer set euterpe.claudePath to a program that isn't there.",
            world: { provider: "claude", settings: { claudePath: "{home}/tools/claude/claude.exe" } },
            async run(t) {
                await settingsInstead(t);
                await t.screen("settings", "euterpe.claudePath isn't a working Claude Code", "An explicit path isn't second-guessed: Euterpe doesn't look elsewhere. Its settings open at the choice of mind, with a way to choose the program.");
            },
        },
        {
            id: "claude-config-missing",
            title: "euterpe.claudeConfigDir points nowhere",
            summary: "The writer set euterpe.claudeConfigDir to a folder that doesn't exist (a typo, a folder not synced yet).",
            world: { provider: "claude", settings: { claudeConfigDir: "~/.claude-work" } },
            async run(t) {
                await settingsInstead(t);
                await t.screen("settings", "A config folder that isn't there", "A session would refuse it (Claude Code would quietly start a signed-out one): Euterpe's settings open at the choice of mind, with a way to choose the folder.");
            },
        },
        {
            id: "electron-path-wrong",
            title: "euterpe.electronPath points nowhere",
            summary: "The writer set euterpe.electronPath to an Electron that isn't there.",
            world: { settings: { electronPath: "{home}/tools/electron/electron.exe" } },
            async run(t) {
                await wake(t);
                await t.notification({ text: /electronPath/ });
                await t.screen("error", "euterpe.electronPath doesn't exist", "");
            },
        },
        {
            id: "electron-no-build",
            title: "No Electron for this computer",
            summary: "This copy of Euterpe carries no Electron for this computer (a package made for no platform in particular).",
            world: { electron: "missing" },
            async run(t) {
                await wake(t);
                await t.notification({ text: /doesn't carry/ });
                await t.screen("error", "This copy of Euterpe carries no Electron", "");
            },
        },
        {
            id: "mind-exits",
            title: "Claude Code exits before answering",
            summary: "Claude Code starts, then exits before its first answer (a broken install, a login it can't read).",
            world: { provider: "claude" },
            async run(t) {
                const first = t.mind.turn({ kind: "session_start" });
                await wake(t);
                const turn = await first;
                turn.reply({ crash: 1, stderr: ["Error: EPERM: operation not permitted, open 'C:\\Users\\writer\\.claude\\.credentials.json'"] });
                await t.notification({ text: /before answering/ });
                await t.wait(1500);
                await t.screen("error", "Euterpe's mind exited", "The session ends; the error quotes what Claude Code last printed.");
            },
        },
        {
            id: "mind-not-signed-in",
            title: "Claude Code isn't signed in",
            summary: "Claude Code runs, but isn't signed in: its first turn fails.",
            world: { provider: "claude" },
            async run(t) {
                const first = t.mind.turn({ kind: "session_start" });
                await wake(t);
                const turn = await first;
                turn.reply({ error: "Not logged in · Please run /login" });
                await t.notification({ text: /couldn't sign in/ });
                await t.wait(1200);
                await t.screen("error", "Euterpe's mind couldn't sign in", "The session ends, with what Claude Code said and what to do.");
            },
        },
        {
            id: "mind-spawn-error",
            title: "Claude Code won't run",
            summary: "The program was found, but can't be run (it vanished, or something blocks it).",
            world: { provider: "claude", claude: { spawnError: true } },
            async run(t) {
                await wake(t);
                await t.notification({ text: /Could not run/ });
                await t.wait(800);
                await t.screen("error", "Euterpe couldn't run Claude Code", "");
            },
        },
        {
            id: "mind-model-refused",
            title: "A model Claude Code can't run",
            summary: "euterpe.model names a model this account doesn't have (or that doesn't exist): the first turn fails.",
            world: { provider: "claude", settings: { model: "claude-opus-9" } },
            async run(t) {
                const first = t.mind.turn({ kind: "session_start" });
                await wake(t);
                const turn = await first;
                turn.reply({ error: "There's an issue with the selected model (claude-opus-9). It may not exist or you may not have access to it. Run --model to pick a different model." });
                await t.notification({ text: /can't run Euterpe's mind/ });
                await t.wait(1200);
                await t.screen("error", "The model can't run", "Every turn would fail the same way: the session ends, and says how to pick another model.");
            },
        },
        {
            id: "first-look-fails",
            title: "Euterpe's first look fails",
            summary: "The session starts, but its first turn fails for a reason that may pass (a server error at GitHub Copilot).",
            world: {},
            async run(t) {
                const first = t.mind.turn({ kind: "session_start" });
                await wake(t);
                const turn = await first;
                turn.reply({ error: { message: "Sorry, your request failed. Please try again. Reason: Server error: 503" } });
                const said = await t.panel.bubble();
                if (!/Server error: 503/.test(said)) { throw new t.ScenarioError(`the bubble should say why the first look failed, not "${said}"`); }
                await t.wait(600);
                await t.screen("error", "The first look failed", "Before Euterpe has said a word, a failed look is told in its bubble (and in the chat), rather than leaving the writer waiting for a hello. The session goes on; looks that keep failing are told once, until one works.");
            },
        },
        {
            id: "permission-restricted",
            title: "Permission prompts can't be skipped",
            summary: "Claude Code runs under a policy (an organization's) that forbids skipping permission prompts.",
            world: { provider: "claude", claude: { permissionMode: "default" } },
            async run(t) {
                await startSession(t);
                await t.notification({ text: /permission prompts/ });
                await t.screen("warning", "Euterpe's tools will be refused", "The session goes on, but nobody is there to answer the prompts: Euterpe can read along and talk, not use its tools.");
            },
        },
        {
            id: "overlay-closes",
            title: "Euterpe's window goes away",
            summary: "Euterpe's window goes away while Euterpe is in it (it crashed, or the computer's sleep took it down).",
            world: {},
            async run(t) {
                await startSession(t);
                await carryOut(t);
                await chat(t, "Is the intro too long?", { expression: "thinking", action: null, notes: ["*actually*, three times."], say: "A little. The second paragraph says again what the first one already did." }, { open: false });
                const windows = () => (t.output().match(/\] overlay connected$/gm) || []).length;
                const before = windows();
                t.kill("electron", 1);
                await t.until(() => windows() > before, { what: "a new window", timeout: 30_000 });
                await t.overlay.do("openChat");
                await t.overlay.chat("says again what the first one");
                await t.screen("back", "Euterpe's window comes back", "A new window opens where the old one was, with the chat as it was, and the session goes on.");
            },
        },
        {
            id: "overlay-keeps-closing",
            title: "Euterpe's window keeps going away",
            summary: "Each new window goes away too.",
            world: {},
            async run(t) {
                await startSession(t);
                await carryOut(t);
                const windows = () => (t.output().match(/\] overlay connected$/gm) || []).length;
                for (let n = 1; n <= 3; n++) {
                    const before = windows();
                    t.kill("electron", 1);
                    await t.until(() => windows() > before, { what: `new window ${n}`, timeout: 30_000 });
                }
                t.kill("electron", 1);
                await t.notification({ text: /keeps closing/ });
                await t.wait(1000);
                await t.screen("warning", "Euterpe's window keeps closing", "Three new windows in two minutes went away too: Euterpe is back in the panel, and the session goes on.");
            },
        },
    ],
};
