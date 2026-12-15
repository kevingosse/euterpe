// Chapter 15: Euterpe's mind on the models the writer's GitHub Copilot plan offers in VS Code.
"use strict";

const { HELLO, wake, startSession, settingsInstead, chat, panelShows, carryOut } = require("./lib");

/** On Copilot, signed in to it; `access`: VS Code's answer to Euterpe (the world's: allowed; undefined: it hasn't asked yet). */
const copilot = (extra = {}) => ({ provider: "copilot", ...extra });
const allowed = (extra = {}) => copilot({ copilot: { access: true }, ...extra });
const unasked = (extra = {}) => copilot({ copilot: { access: undefined }, ...extra });
const COPILOT_HELLO = { ...HELLO, say: "Hey you. Piper here, on your GitHub Copilot plan today. A benchmark post that admits the benchmark lied? I'm hooked." };
const CONSENT = /wants to access the language models/;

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
    id: "copilot",
    title: "15. On GitHub Copilot",
    intro: "Euterpe's mind on the models the writer's GitHub Copilot plan offers in VS Code: no key, no sign-in of Euterpe's own. VS Code asks whether Euterpe may use them.",
    scenarios: [
        {
            id: "copilot-settings",
            title: "The settings window, on GitHub Copilot",
            summary: "On GitHub Copilot, Euterpe's default mind, the writer isn't signed in to it yet; then signs in (Set Up Copilot…), and picks models: the context size goes as far as each one's, and says where it costs more.",
            world: { copilot: null },
            async run(t) {
                await open(t);
                await t.webview.do("wait", '[data-run="setUpCopilot"]');
                await t.wait(600);
                await t.webview.do("top");
                await t.screen("switch", "GitHub Copilot", "The mind's third choice, in GitHub's purple. Right under it, Copilot as VS Code has it: not signed in yet, and the way to VS Code's Copilot setup.");
                await t.webview.do("scroll", "#mind");
                await t.screen("no-models", "No models yet", "Not until the writer signs in.");
                await t.webview.do("top");
                await t.webview.do("click", '[data-run="setUpCopilot"]');
                const setup = await t.modal({ text: /Sign in to use AI Features/ });
                setup.click("Continue with GitHub");
                await t.wait(1500);
                await t.webview.do("top");
                await t.screen("signed-in", "Signed in", "As soon as VS Code has Copilot's models, with the GitHub account when VS Code has just one. The account is VS Code's: the link leads to its accounts.");
                await t.webview.do("scroll", "#mind");
                await t.screen("models", "Copilot's models", "By Copilot's names, with the most each one reads (its context); Euterpe's pick is Auto, where Copilot chooses the model. Effort, as on the other minds, with what happens when a model doesn't take it.");
                const reading = async (id) => {
                    await t.webview.do("click", `[data-set="copilotModel"][data-value="${id}"]`);
                    await t.wait(800);
                    await t.webview.do("scroll", "#reading");
                };
                await reading("claude-sonnet-4.5");
                await t.screen("context", "Context size, on Claude Sonnet 4.5", "The slider goes as far as the model's context allows, less the room the summary needs (its end says how far), with the 250K mark over the point it snaps to.");
                await reading("grok-4.7");
                await t.screen("context-price", "Context size, on a model that costs more past a size", "Copilot charges twice as much on Grok 4.7 past 200K (VS Code's own list of Copilot's models says where): the slider still goes all the way, with a band where the price is higher and a line that says so. None set, the size is the model's default, 160K: clear of 200K by the room the summary needs. It snaps there, and its mark says it.");
                await reading("claude-haiku-5.5");
                await t.screen("context-price-low", "Context size, on a model that costs more past a little", "Claude Haiku 5.5 costs five times as much past 100K, the slider's least: the band runs all along, and the default is the least.");
                await reading("claude-haiku-4.5");
                await t.screen("context-small", "Context size, on a model that reads little", "Claude Haiku 4.5 reads 128K at most: no slider, only the 95K Euterpe keeps of it.");
                await t.set("contextSize", 500000);
                await reading("gpt-6.1-sol");
                await t.screen("context-price-past", "Past where the price goes up", "The writer took the size to 500K: on GPT-6.1 Sol (twice as much past 272K, so a default of 230K) the line turns to a warning, and the cost under it counts the higher price.");
            },
        },
        {
            id: "copilot-sign-out",
            title: "Signing out of GitHub Copilot",
            summary: "Euterpe has no sign-in of its own on Copilot: Manage accounts, in the settings window, leads to VS Code's accounts, where the writer signs out.",
            world: copilot(),
            async run(t) {
                await open(t);
                await t.webview.do("top");
                await t.webview.do("click", '[data-run="manageAccounts"]');
                const accounts = await t.quickPick({ text: /Select an account to manage/ });
                await t.screen("accounts", "VS Code's accounts", "VS Code's own Manage Accounts (the bench's stand-in for it).");
                accounts.pick(0);
                const actions = await t.quickPick({ text: /Select an action/ });
                actions.pick("Sign Out");
                const sure = await t.modal({ text: /Sign out from these extensions/ });
                sure.click("Sign Out");
                await t.webview.do("wait", '[data-run="setUpCopilot"]');
                await t.wait(400);
                await t.webview.do("top");
                await t.screen("signed-out", "Signed out", "Copilot offers no models anymore: the way back to its sign-in.");
            },
        },
        {
            id: "copilot-first-session",
            title: "The first session on GitHub Copilot",
            summary: "VS Code asks whether Euterpe may use Copilot's models; allowed, the session runs.",
            world: unasked(),
            async run(t) {
                const first = t.mind.turn({ kind: "session_start" });
                await wake(t);
                const ask = await t.modal({ text: CONSENT });
                await t.screen("consent", "VS Code asks", "VS Code's own dialog at Euterpe's first request, with Euterpe's reason. Once allowed, it doesn't ask again.");
                ask.click("Allow");
                const turn = await first;
                const answered = t.session.response();
                turn.reply(COPILOT_HELLO);
                await answered;
                await t.panel.bubble();
                await t.screen("session", "A session on Copilot", "In GitHub's purple, in Piper.");
                await chat(t, "Is the opening too long?", {
                    tools: [{ name: "propose_edit", args: { edits: [{ old_text: "Actually, it existed, but not where I thought, and not for the reason I thought.", new_text: "It existed, just not where I thought, or for the reason I thought." }] } }],
                    expression: "proud", say: "One sentence could go faster. In the diff.", notes: 0, action: null,
                });
                await t.until(() => t.tabs().some((x) => /Euterpe's edit/.test(x.label)), { what: "the diff" });
                await t.panel.chat("In the diff");
                await t.screen("chat", "A chat, and an edit", "Euterpe's tools work on Copilot as elsewhere.");
            },
        },
        {
            id: "copilot-declined",
            title: "VS Code's question, declined",
            summary: "The writer cancels VS Code's dialog: Euterpe may not use the models, and the session ends.",
            world: unasked(),
            async run(t) {
                await wake(t);
                const ask = await t.modal({ text: CONSENT });
                const ended = t.session.ended();
                ask.close();
                await t.notification({ text: /may not use GitHub Copilot's models/ });
                await ended;
                await t.screen("declined", "Declined", "Every turn would be refused: the session ends, and says how to go on.");
            },
        },
        {
            id: "copilot-no-models",
            title: "Not signed in to Copilot",
            summary: "The writer isn't signed in to GitHub Copilot in VS Code (so it offers Euterpe no models): starting a session, then Choose Model.",
            world: copilot({ copilot: null }),
            async run(t) {
                await settingsInstead(t, { selector: '[data-run="setUpCopilot"]' });
                await t.screen("start", "Not signed in", "Euterpe's settings open at the choice of mind, with the way to VS Code's Copilot setup.");
                await t.webview.do("click", '[data-run="setUpCopilot"]');
                const setup = await t.modal({ text: /Sign in to use AI Features/ });
                await t.screen("setup", "VS Code's Copilot setup", "What Set Up Copilot opens: VS Code's own sign-in (the bench's stand-in).");
                setup.click("Skip for now");
                await setup.closed;
                t.run("euterpe.chooseModel");
                await t.notification({ text: /Not signed in to GitHub Copilot/ });
                await t.screen("choose-model", "Choose Model, signed out", "The same, from Choose Model.");
            },
        },
        {
            id: "copilot-model-not-offered",
            title: "A model Copilot doesn't offer",
            summary: "euterpe.copilotModel names a model Copilot doesn't offer here (one the writer's plan doesn't include).",
            world: copilot({ settings: { copilotModel: "claude-opus-4.5" } }),
            async run(t) {
                await settingsInstead(t);
                await t.screen("settings", "Not offered", "Euterpe's settings open at the model: the one named, among the ones Copilot offers.");
            },
        },
        {
            id: "copilot-choose-model",
            title: "Choose Model, on GitHub Copilot",
            summary: "Copilot's models, and no way to name another: Copilot runs only these.",
            world: copilot(),
            async run(t) {
                t.run("euterpe.chooseModel");
                await t.quickPick({ title: "Euterpe's Model" });
                await t.screen("chooser", "Copilot's models", "By Copilot's names, Euterpe's pick (Auto) current. No way to name another.");
            },
        },
        {
            id: "copilot-switch-model",
            title: "Another model, mid-session",
            summary: "Choose Model during a session on Copilot; the next turn fails on the new model: Euterpe goes back.",
            world: allowed(),
            async run(t) {
                await startSession(t, { hello: COPILOT_HELLO });
                t.run("euterpe.chooseModel");
                const qp = await t.quickPick({ title: "Euterpe's Model" });
                qp.pick("Gemini 3 Pro");
                await t.notification({ text: /from now on/ });
                await t.screen("switched", "Gemini 3 Pro from now on", "");
                await t.panel.do("openChat");
                await chat(t, "Ready?", { error: { message: "The requested model is not supported." } }, { open: false });
                await t.notification({ text: /back on/ });
                await t.screen("back", "Back on the model before", "The turn runs again on it, and the setting goes back too.");
            },
        },
        {
            id: "copilot-errors",
            title: "When GitHub Copilot says no",
            summary: "Every way Copilot can refuse a turn, as Euterpe says it in its chat.",
            world: allowed(),
            async run(t) {
                await startSession(t, { hello: COPILOT_HELLO });
                await t.panel.do("openChat");
                const cases = [
                    ["blocked", { code: "Blocked", message: "Sorry, you have been rate-limited. Please wait a moment before trying again." }, "limiting Euterpe", "Rate-limited", "VS Code's own refusal (Blocked). Euterpe tries again at its next look."],
                    ["quota", { message: "You've reached your monthly chat messages quota. Upgrade to Copilot Pro (30-day free trial) or wait for your allowance to renew." }, "usage limit", "Out of requests", "The plan's allowance is spent."],
                    ["off-topic", { message: "Response got filtered. Reason: off_topic" }, "off-topic", "Off-topic", "Copilot turns down what it doesn't take for programming."],
                    ["overflow", { message: "Request Failed: 400 prompt token count of 141235 exceeds the limit of 128000" }, "can't read that much", "Too much to read", "The conversation is summarized and the turn tried again; if even that can't fit, Euterpe says so."],
                    ["other", { message: "Sorry, your request failed. Please try again. Reason: Server error: 503" }, "couldn't answer", "Anything else", "With Copilot's own words."],
                ];
                for (const [key, error, expect, title, notes] of cases) {
                    if (key === "overflow") {
                        // too long for the model: Euterpe summarizes, then tries the turn again; here neither fits
                        const tt = await chat(t, "Read it all again?", undefined, { open: false });
                        t.mind.reply({ error }, { when: "summary" });
                        t.mind.reply({ error }, { when: "chat" });
                        tt.reply({ error });
                    } else {
                        await chat(t, `Try ${key}?`, { error }, { open: false });
                    }
                    await t.panel.chat(expect, 30_000);
                    await t.screen(key, title, notes);
                }
            },
        },
        {
            id: "copilot-starting",
            title: "GitHub Copilot takes its time",
            summary: "Right after VS Code starts, Copilot can take a while to list its models (minutes, on a slow network). The settings window shows at once and says it's waiting. Woken, Euterpe sleeps on till her mind is there, and can be carried out of the panel meanwhile: her window, her bubble and the panel say what she waits for. She wakes where she is once Copilot answers.",
            world: copilot({ copilot: { access: true, starting: true } }),
            async run(t) {
                await open(t);
                await t.webview.do("wait", ".key-line");
                await t.webview.do("top");
                await t.screen("settings", "The settings window, while Copilot starts", "It doesn't wait for Copilot to draw: Copilot's line says what it waits for.");
                await t.webview.do("scroll", "#mind");
                await t.screen("settings-models", "Its models, not yet", "Until Copilot answers.");
                const first = t.mind.turn({ kind: "session_start" });
                await wake(t);
                await panelShows(t, (h) => /Waiting for/.test(h.wake || ""), "what Euterpe waits for", 10_000);
                await t.screen("panel", "Waking, while Copilot starts", "She sleeps on till her mind is there. Two seconds on, the button says what she waits for. She can be carried out of the panel meanwhile.");
                await carryOut(t);
                await t.overlay.bubble();
                await t.panel.chat("Waiting for GitHub Copilot");
                await t.screen("carried-out", "Carried out, still asleep", "Her window takes her, asleep, and her bubble says what she waits for, till she wakes. The panel's chat says it too, while she's away.");
                t.run("euterpe.chooseModel");
                await t.quickPick({ title: "Euterpe's Model", busy: true });
                await t.screen("choose-model", "Choose Model, while Copilot starts", "It opens at once, and says what it waits for.");
                t.copilot({ starting: false });
                const qp = await t.quickPick({ title: "Euterpe's Model" });
                await t.screen("choose-model-listed", "Copilot answered", "Its models come into the open list.");
                qp.hide();
                const turn = await first;
                const answered = t.session.response();
                turn.reply(COPILOT_HELLO);
                await answered;
                await t.overlay.bubble();
                if (!t.away()) { throw new t.ScenarioError("Euterpe should have woken in her window"); }
                await t.screen("awake", "Copilot answered", "She wakes where she is, in her window, and says hello.");
                await t.webview.do("wait", '[data-set="copilotModel"]');
                await t.webview.do("scroll", "#mind");
                await t.screen("answered", "The settings window, Copilot's models in", "The window lists them as soon as Copilot answers.");
            },
        },
        {
            id: "copilot-starting-signed-out",
            title: "GitHub Copilot takes its time, then isn't signed in",
            summary: "Woken while Copilot starts, Euterpe is carried out of the panel asleep; then Copilot answers that the writer isn't signed in. Her window lets her go back to the panel, asleep, and the settings window says why.",
            world: copilot({ copilot: { access: true, starting: true, models: [] } }),
            async run(t) {
                await wake(t);
                await panelShows(t, (h) => /Waiting for/.test(h.wake || ""), "what Euterpe waits for", 10_000);
                await carryOut(t);
                t.copilot({ starting: false });
                await t.session.ended();
                await t.webview.do("wait", ".need");
                await panelShows(t, (h) => h.mode === "asleep" && /Wake Euterpe/.test(h.wake || ""), "Euterpe asleep in the panel");
                if (t.away()) { throw new t.ScenarioError("Euterpe should be back in the panel"); }
                await t.webview.do("top");
                await t.screen("signed-out", "Not signed in, after the wait", "Her window lets her go, back to the panel, asleep; the settings window opens where it says what stands in the way.");
            },
        },
        {
            id: "copilot-starting-ended",
            title: "Ending the session while Euterpe waits for Copilot",
            summary: "Woken while Copilot starts, carried out asleep, then sent back (End session, in the panel). When Copilot answers, nothing comes of it: no session, no settings window. Woken again, she comes as usual.",
            world: copilot({ copilot: { access: true, starting: true } }),
            async run(t) {
                await wake(t);
                await panelShows(t, (h) => /Waiting for/.test(h.wake || ""), "what Euterpe waits for", 10_000);
                await carryOut(t);
                await t.panel.do("click", "#bar-end");
                await t.session.ended();
                await panelShows(t, (h) => h.mode === "asleep" && /Wake Euterpe/.test(h.wake || ""), "Euterpe asleep in the panel");
                t.copilot({ starting: false });
                await t.wait(1500);
                if (t.context()["euterpe.sessionActive"]) { throw new t.ScenarioError("no session should start once the writer ended it"); }
                if (t.webview.panel()) { throw new t.ScenarioError("the settings window shouldn't open for a session the writer ended"); }
                await t.screen("ended", "Sent back before her mind came", "She's back in the panel, asleep, and stays so when Copilot answers.");
                await startSession(t, { hello: COPILOT_HELLO });
                await t.screen("again", "Woken again", "As usual, now that Copilot is up.");
            },
        },
        {
            id: "copilot-check-ok",
            title: "Check Setup, all good",
            summary: "Copilot's models listed, Euterpe's pick among them, VS Code letting Euterpe use them.",
            world: allowed(),
            async run(t) { await check(t, "ok", "All set, on Copilot", "Copilot's models, and the one Euterpe would use.", { verdict: false }); },
        },
        {
            id: "copilot-check-starting",
            title: "Check Setup, while Copilot starts",
            summary: "Copilot takes a while to list its models: two seconds on, a notification says what the check waits for, and goes once it's done.",
            world: allowed({ copilot: { access: true, starting: true } }),
            async run(t) {
                t.run("euterpe.checkSetup");
                const p = await t.progress({ title: /waiting for GitHub Copilot/, timeout: 10_000 });
                await t.screen("waiting", "Waiting for Copilot", "Two seconds on, a notification says what the check waits for.");
                t.copilot({ starting: false });
                await p.done;
                await t.notification({ text: /Euterpe is all set/ });
                await t.screen("verdict", "Copilot answered", "The notification goes, and the verdict comes.");
            },
        },
        {
            id: "copilot-check-declined",
            title: "Check Setup, access declined",
            summary: "The writer declined when VS Code asked whether Euterpe may use Copilot's models.",
            world: copilot({ copilot: { access: false } }),
            async run(t) { await check(t, "declined", "Access declined", ""); },
        },
    ],
};
