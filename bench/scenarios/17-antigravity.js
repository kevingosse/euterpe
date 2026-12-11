// Chapter 17: Euterpe's mind on Gemini, through the Antigravity CLI (agy) and the writer's sign-in there.
"use strict";

const { HELLO, startSession, settingsInstead, chat } = require("./lib");

/** On Antigravity, its CLI installed and signed in (unless `agy` says otherwise). */
const agy = (extra = {}) => ({ provider: "antigravity", ...extra });
const AGY_HELLO = { ...HELLO, say: "Hey you. Inky here, thinking with Gemini today. A benchmark post that admits the benchmark lied? I'm hooked." };

/** Open the settings window (at a section), and wait for it to draw. */
async function open(t, section) {
    t.run("euterpe.openSettings", ...(section ? [section] : []));
    await t.webview.do("wait", "#persona");
    await t.wait(400);
    if (section) { await t.webview.do("scroll", `#${section}`); }
}

/** Run Check Setup: its verdict (unless `report` only), then (Show Details) its report. */
async function check(t, key, title, notes, { verdict = true } = {}) {
    t.run("euterpe.checkSetup");
    const n = await t.notification({ text: /Euterpe('s setup| is all set)/, timeout: 40_000 });
    if (verdict) { await t.screen(`${key}-verdict`, `${title}: the verdict`, notes); }
    n.click("Show Details");
    await t.wait(700);
    await t.screen(`${key}-report`, `${title}: the report`, verdict ? "" : notes);
}

module.exports = {
    id: "antigravity",
    title: "17. On Antigravity",
    intro: "Euterpe's mind on Gemini, through the Antigravity CLI (agy): the writer installs it and signs in there; Euterpe runs it, as it runs Claude Code.",
    scenarios: [
        {
            id: "agy-settings",
            title: "The settings window, on Antigravity",
            summary: "The writer switches the mind to Antigravity, without its CLI installed.",
            world: { agy: null },
            async run(t) {
                await open(t);
                await t.webview.do("click", '[data-set="provider"][data-value="antigravity"]');
                await t.webview.do("wait", '[data-run="installAgy"]');
                await t.wait(600);
                await t.webview.do("top");
                await t.screen("switch", "Antigravity", "The mind's fourth choice, in Antigravity's blue. Right under it, its CLI: not installed, and the way to its install page.");
                await t.webview.do("scroll", "#mind");
                await t.screen("no-models", "No models yet", "Not until the CLI lists them.");
                await t.webview.do("top");
                await t.webview.do("click", '[data-run="installAgy"]');
                await t.browser.next();
                await t.screen("install-page", "Install the Antigravity CLI", "The button opens its install page in the browser.");
            },
        },
        {
            id: "agy-settings-models",
            title: "Antigravity's models",
            summary: "The CLI installed and signed in: its version, and the models it lists.",
            world: agy(),
            async run(t) {
                await open(t);
                await t.webview.do("top");
                await t.screen("installed", "Installed", "The CLI Euterpe found, by its version. Its path is under Setup.");
                await t.webview.do("scroll", "#mind");
                await t.screen("models", "Antigravity's models", "One choice per model, its efforts together: Euterpe's effort picks the one it runs (Gemini 4 Neon at Low: gemini-4-neon-low). Antigravity's default: the model agy starts on, as the writer set it in agy.");
                await t.webview.do("open-setup");
                await t.webview.do("scroll", "#setup");
                await t.wait(500);
                await t.screen("setup", "Setup, on Antigravity", "The agy executable in place of Claude Code's: found automatically, with the one a session would use.");
            },
        },
        {
            id: "agy-signed-out",
            title: "Not signed in to Antigravity",
            summary: "The CLI is installed, but signed out: it lists no models. Starting a session, then Choose Model.",
            world: agy({ agy: { signedIn: false } }),
            async run(t) {
                await settingsInstead(t);
                await t.screen("start", "Not signed in", "Euterpe's settings open at the choice of mind: Euterpe can't sign in to Antigravity for the writer, agy does, in a terminal.");
                t.run("euterpe.chooseModel");
                await t.notification({ text: /Not signed in to Antigravity/ });
                await t.screen("choose-model", "Choose Model, signed out", "The same, from Choose Model.");
            },
        },
        {
            id: "agy-model-not-offered",
            title: "A model Antigravity doesn't offer",
            summary: "euterpe.agyModel names a model agy doesn't list here.",
            world: agy({ settings: { agyModel: "gemini-3-pro" } }),
            async run(t) {
                await settingsInstead(t);
                await t.screen("settings", "Not offered", "Euterpe's settings open at the model: the one named, among the ones Antigravity offers.");
            },
        },
        {
            id: "agy-first-session",
            title: "A session on Antigravity",
            summary: "A session's hello, then a chat where Euterpe proposes an edit.",
            world: agy(),
            async run(t) {
                await startSession(t, { hello: AGY_HELLO });
                await t.screen("session", "A session on Antigravity", "In Antigravity's blue, in Inky.");
                await chat(t, "Is the opening too long?", {
                    tools: [{ name: "propose_edit", args: { edits: [{ old_text: "Actually, it existed, but not where I thought, and not for the reason I thought.", new_text: "It existed, just not where I thought, or for the reason I thought." }] } }],
                    expression: "proud", say: "One sentence could go faster. In the diff.", notes: 0, action: null,
                });
                await t.until(() => t.tabs().some((x) => /Euterpe's edit/.test(x.label)), { what: "the diff" });
                await t.overlay.chat("In the diff");
                await t.screen("chat", "A chat, and an edit", "Euterpe's tools work on Antigravity as elsewhere.");
            },
        },
        {
            id: "agy-choose-model",
            title: "Another model, mid-session",
            summary: "Choose Model during a session on Antigravity: agy starts again on the new model, on the same conversation.",
            world: agy(),
            async run(t) {
                await startSession(t, { hello: AGY_HELLO });
                t.run("euterpe.chooseModel");
                const qp = await t.quickPick({ title: "Euterpe's Model" });
                await t.screen("chooser", "Antigravity's models", "Antigravity's default current, then the models agy lists. No way to name another.");
                qp.pick("Gemini 4 Flash");
                await t.notification({ text: /from now on/ });
                await t.screen("switched", "Gemini 4 Flash from now on", "agy starts again on it once the turn in flight is done; the conversation carries over.");
                await t.overlay.do("openChat");
                await chat(t, "Still with me?", { expression: "happy", say: "Right here. Same post, quicker brain.", notes: 0, action: null }, { open: false });
                await t.overlay.chat("quicker brain");
                await t.screen("after", "The next turn", "On Gemini 4 Flash at Euterpe's effort (gemini-4-flash-low): the mind's panel shows it.");
            },
        },
        {
            id: "agy-errors",
            title: "When Antigravity says no",
            summary: "A turn agy fails, as Euterpe says it in its chat.",
            world: agy(),
            async run(t) {
                await startSession(t, { hello: AGY_HELLO });
                await t.overlay.do("openChat");
                await chat(t, "Read it all again?", { error: "You have exhausted your capacity on this model. Your quota will reset after 2h13m." }, { open: false });
                await t.overlay.chat("exhausted your capacity", 30_000);
                await t.screen("quota", "Out of quota", "With agy's own words. Euterpe tries again at its next look.");
            },
        },
        {
            id: "agy-check-ok",
            title: "Check Setup, all good",
            summary: "agy installed and signed in, the model set to Gemini 4 Neon.",
            world: agy({ settings: { agyModel: "gemini-4-neon" } }),
            async run(t) { await check(t, "ok", "All set, on Antigravity", "The CLI, and the model Euterpe would use.", { verdict: false }); },
        },
        {
            id: "agy-check-signed-out",
            title: "Check Setup, signed out",
            summary: "agy installed, but signed out.",
            world: agy({ agy: { signedIn: false } }),
            async run(t) { await check(t, "signed-out", "Signed out of Antigravity", "A warning: what's wrong, and the way to fix it."); },
        },
    ],
};
