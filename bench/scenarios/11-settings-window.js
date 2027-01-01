// Chapter 11: Euterpe's settings window, in each state it can be in.
"use strict";

const { HELLO, startSession, moveOut, chat, BROKEN } = require("./lib");

const LOGIN = "euterpe.chatgpt.login";
const ACCOUNT = { clientId: "app_euterpe_7Hk2Lm9Q", subject: "user-8Qm2fK", email: "writer@example.com" };
const SCOPES = ["openid", "profile", "email", "offline_access", "resource.invoke", "chatgpt.tokens.use.direct"];
const signedIn = () => JSON.stringify({ ...ACCOUNT, access: "plan-access-0", refresh: "plan-refresh-0", expires: Date.now() + 3600_000, scopes: SCOPES });
const planState = { "chatgpt.hostId": "urn:uuid:5c1f0b1e-bench", "chatgpt.registration": { ...ACCOUNT } };

/** Open the settings window (at a section), and wait for it to draw. */
async function open(t, section) {
    t.run("euterpe.openSettings", ...(section ? [section] : []));
    await t.webview.do("wait", "#persona");
    await t.wait(400);
    if (section) { await t.webview.do("scroll", `#${section}`); }
}

/** A session out of the panel, a word in its chat, and the settings window at Euterpe's colour. */
async function accentScene(t) {
    await startSession(t);
    await moveOut(t);
    await chat(t, "Is the opening too long?", { expression: "proud", say: "One sentence could go faster: **the second**. The rest earns its place.", notes: [], action: null }, { where: t.overlay });
    await t.overlay.chat("go faster");
    await open(t, "mascot");
    await t.webview.do("scroll", "#accent-color", "center");
}

module.exports = {
    id: "settings-window",
    title: "11. The settings window",
    intro: "Euterpe: Open Settings: its own window for its settings, section by section, on each mind, in each state a writer can find it in.",
    scenarios: [
        {
            id: "settings-tour",
            title: "The settings window, on Claude",
            summary: "The whole window, top to bottom, before any session, on Claude.",
            world: { provider: "claude" },
            async run(t) {
                await open(t);
                await t.screen("top", "The top, and the personas", "Its header and state, the mind's switch (everything below follows it), the sections, then the personas: the current one framed. Every change saves at once.");
                await t.webview.do("scroll", "#mascot");
                await t.screen("mascot", "The mascot", "The body Euterpe wears, moving at its real size, going through its moods (named below it), then all the mascots. Pointing at one makes it look at you.");
                await t.webview.do("scroll", "#window");
                await t.screen("window", "The window", "Where Euterpe goes out of its panel: in VS Code's window, or anywhere. Euterpe asks the same the first time it's out.");
                await t.webview.do("click", '[data-set="stayInWindow"][data-value="false"]');
                await t.until(() => t.world.config.user["euterpe.stayInWindow"] === false, { what: "the setting" });
                await t.wait(400);
                await t.screen("anywhere", "Anywhere", "One click, saved.");
                await t.webview.do("click", '[data-set="stayInWindow"][data-value="true"]');
                await t.until(() => !("euterpe.stayInWindow" in t.world.config.user), { what: "the default back" });
                await t.webview.do("scroll", "#mind");
                await t.screen("mind", "The mind", "The model (Euterpe's picks, and any other by name) and the effort.");
                for (const effort of ["medium", "high", "xhigh"]) {
                    await t.webview.do("click", `[data-set="effort"][data-value="${effort}"]`);
                    await t.wait(500);
                    await t.screen(`effort-${effort}`, `Effort: ${effort}`, "Each effort says what it does, below the buttons.", { settle: 300 });
                }
                await t.webview.do("click", '[data-set="effort"][data-value="low"]');
                await t.webview.do("scroll", "#reading");
                await t.screen("reading", "Reading along", "The context size (a slider that snaps to the default, 250K), and whether Euterpe follows you to other documents.");
                await t.webview.do("open-setup");
                await t.webview.do("scroll", "#setup");
                await t.wait(1500);
                await t.screen("setup", "Setup", "Folded until opened: the paths (with what's in use when they're empty, and the Claude Code a session would find), the debug console, and the tools for when something's off. Then the footer.");
            },
        },
        {
            id: "settings-personas",
            title: "Each persona, read in full",
            summary: "The expander on each bundled persona: what it says to Euterpe.",
            world: {},
            async run(t) {
                await open(t);
                for (const id of ["cheeky", "coach", "drill-sergeant", "editor", "fan", "warm"]) {
                    await t.webview.do("click", `[data-read="${id}"]`);
                    await t.webview.do("scroll", `[data-read="${id}"]`, "center");
                    await t.screen(`read-${id}`, `The ${id} persona, read`, "A persona's words, as they'll go into Euterpe's instructions (headings shown as bold lines). The chevron folds it again.");
                    await t.webview.do("click", `[data-read="${id}"]`);
                }
            },
        },
        {
            id: "settings-yours",
            title: "Personas and mascots of your own",
            summary: "The writer has a persona of their own (without a description yet), a mascot of their own, and one that doesn't hold up.",
            world: { files: { "~/.euterpe/personas/my-cheeky.md": "---\nname: My Cheeky\ndescription: \n---\nYour name is Euterpe. You tease, gently.\n", "~/.euterpe/mascots/smudge.json": BROKEN } },
            async run(t) {
                await open(t);
                await t.webview.do("scroll", ".grid-personas", "start");
                await t.screen("persona", "A persona of your own", "Marked \"yours\", with Edit (a bundled one has none), and a line for when it has no description.");
                await t.webview.do("scroll", ".grid-mascots", "start");
                await t.screen("mascot", "A mascot that doesn't hold up", "A mascot file of the writer's that the engine can't draw: shown, with why, and can't be picked.");
            },
        },
        {
            id: "settings-session",
            title: "The settings window during a session",
            summary: "During a session, the writer picks another persona, which waits for the next session, and another size, which Euterpe takes at once; then another mind, and restarts the session on it.",
            world: {},
            async run(t) {
                await startSession(t);
                await open(t);
                await t.webview.do("click", '[data-set="persona"][data-value="warm"]');
                await t.wait(600);
                await t.screen("persona", "Another persona: from the next session", "Only once the pick differs from what the session started with; picking that one again takes the note away.");
                await t.webview.do("scroll", "#mascot");
                await t.webview.do("click", '[data-set="avatarScale"][data-value="2"]');
                await t.wait(600);
                await t.screen("size", "Another size: at once", "Euterpe shrinks in the panel at once: no note.");
                await t.webview.do("click", '[data-set="provider"][data-value="claude"]');
                await t.webview.do("top");
                await t.wait(800);
                await t.screen("other-mind", "Another mind: the session is still on the old one", "Switching the mind during a session on GitHub Copilot: the window shows the next session's settings, says this one is still on GitHub Copilot, and offers to restart it.");
                const next = t.mind.turn({ kind: "session_start" });
                await t.webview.do("click", '[data-run="restartSession"]');
                const turn = await next;
                const answered = t.session.response();
                turn.reply(HELLO);
                await answered;
                await t.wait(800);
                await t.screen("restarted", "Restarted on the new mind", "Restart it now: the session ends, with no goodbye, and starts again on Claude, on the same document. The note is gone, and so is the persona's: the new session took both.");
            },
        },
        {
            id: "settings-accent",
            title: "Euterpe's colour",
            summary: "One colour on every mind, the writer's to pick: by default the papyrus of Euterpe's icon. Eight swatches take one in a click, and a ninth opens the picker for any other: Euterpe's chat and the window wear a colour as soon as the picker tries it, and keep it once picked: a deep one, a pale one, then back.",
            world: {},
            async run(t) {
                await accentScene(t);
                await t.screen("default", "The papyrus", "Under the size: Euterpe's colour, by default its icon's papyrus, the same on every mind. Its chat wears it: the header, the writer's words, the send button. Seven more swatches, then a rainbow: the picker, for any other.");
                await t.webview.do("click", '[data-set="accentColor"][data-value="#5C8FD6"]');
                await t.wait(900);
                await t.screen("swatch", "A swatch", "One click: Cornflower, saved, in a frame; the chat wears it.");
                // (the picker open: each colour it tries comes as an input event, and a change once it's picked)
                await t.webview.do("type", "#accent-color", "#1f4e9c", false);
                await t.wait(900);
                await t.screen("trying", "Trying a colour", "While the picker is open, its swatch, the window and Euterpe's chat wear the colour it's on. Nothing is saved till it's picked: the frame stays on Cornflower.");
                await t.webview.do("type", "#accent-color", "#5c8fd6", false);
                await t.wait(900);
                await t.screen("escaped", "Escape in the picker", "The picker goes back to the colour it had, and so do the window and the chat. The rainbow again.");
                await t.webview.do("type", "#accent-color", "#1f4e9c");
                await t.wait(900);
                await t.screen("deep", "A deep colour, picked", "Saved, the picker's swatch in the frame: in shades that read (cream words on its buttons).");
                await t.webview.do("type", "#accent-color", "#f4e9a8");
                await t.wait(900);
                await t.screen("pale", "A pale colour", "Ink words on its buttons; deeper where it's words on the editor, or on the chat's cream bubble.");
                await t.webview.do("click", `[data-set="accentColor"][data-value="#D1B06E"]`);
                await t.wait(900);
                await t.screen("back", "Back to the papyrus", "The first swatch: the default again.");
            },
        },
        {
            id: "settings-swatches",
            title: "Euterpe's colour, swatch by swatch",
            summary: "Each of the eight swatches, and Euterpe's chat in it.",
            world: {},
            async run(t) {
                await accentScene(t);
                const colors = await t.webview.do("attrs", ".swatch[data-value]", "data-value");
                const names = await t.webview.do("attrs", ".swatch[data-value]", "title");
                for (const [i, color] of colors.entries()) {
                    await t.webview.do("click", `[data-set="accentColor"][data-value="${color}"]`);
                    await t.wait(700);
                    await t.screen(names[i].split(" ")[0].toLowerCase(), names[i], `${color}.`);
                }
            },
        },
        {
            id: "settings-restricted",
            title: "The settings window in Restricted Mode",
            summary: "The folder isn't trusted.",
            world: { trusted: false },
            async run(t) {
                await open(t);
                await t.screen("banner", "Restricted Mode", "A banner: everything works, but a session waits.");
            },
        },
        {
            id: "settings-workspace",
            title: "Settings a workspace sets",
            summary: "The folder's own settings (.vscode/settings.json) set the persona and the context size: a change there goes to the workspace.",
            world: { workspaceSettings: { persona: "editor", contextSize: 500000 } },
            async run(t) {
                await open(t);
                await t.screen("persona", "Set by this workspace", "A chip says so; its tooltip says where a change goes.");
                await t.webview.do("scroll", "#reading");
                await t.screen("context", "Set by this workspace (context size)", "The slider, at 500K: past the default (it snaps to it), a note says how much more it can cost.");
            },
        },
        {
            id: "settings-setup-problems",
            title: "Setup, when the paths are wrong",
            summary: "Every path setting set to something that isn't there (or isn't what it should be).",
            world: {
                provider: "claude",
                files: { "~/euterpe-home": "not a folder" },
                settings: { homeDir: "{home}/euterpe-home", claudeConfigDir: "~/.claude-work", claudePath: "{home}/tools/claude.exe" },
            },
            async run(t) {
                await open(t);
                await t.webview.do("open-setup");
                await t.webview.do("scroll", "#setup");
                await t.wait(1200);
                await t.screen("problems", "Every path wrong", "What each path says when it's wrong. (Reset puts it back to the default.)");
            },
        },
        {
            id: "settings-setup-hints",
            title: "Setup, before the first session",
            summary: "Nothing made yet, and no Claude Code to be found.",
            world: { provider: "claude", claude: null },
            async run(t) {
                await open(t);
                await t.webview.do("open-setup");
                await t.webview.do("scroll", "#setup");
                await t.wait(1500);
                await t.screen("hints", "What's in use, and what isn't there yet", "Euterpe's home made at the first session, and why no Claude Code was found.");
            },
        },
        {
            id: "settings-runtime",
            title: "No Electron to run",
            summary: "This copy of Euterpe carries no Electron for this computer, then euterpe.electronPath points nowhere: a banner at the top says so.",
            world: { electron: "missing" },
            async run(t) {
                await open(t);
                await t.webview.do("wait", '#runtime [data-run="electronSetting"]');
                await t.wait(500);
                await t.screen("missing", "This copy of Euterpe carries no Electron", "A banner at the top, with the way to euterpe.electronPath, in VS Code's Settings editor (it isn't in this window).");
                await t.set("electronPath", `${t.world.home}\\tools\\electron\\electron.exe`);
                for (let i = 0; !/electronPath points to/.test(await t.webview.do("text", "#runtime")); i++) {
                    if (i > 50) { throw new t.ScenarioError("the banner should say where euterpe.electronPath points"); }
                    await t.wait(200);
                }
                await t.wait(500);
                await t.screen("setting", "euterpe.electronPath points nowhere", "The writer set it to an Electron that isn't there: the same banner says so.");
            },
        },
        {
            id: "settings-browse",
            title: "Browse… for each path",
            summary: "Each path's Browse… button: the dialog's title.",
            world: { provider: "claude" },
            async run(t) {
                await open(t);
                await t.webview.do("open-setup");
                await t.webview.do("scroll", "#setup");
                for (const key of ["homeDir", "claudeConfigDir", "claudePath"]) {
                    await t.webview.do("click", `[data-run="browse"][data-arg="${key}"]`);
                    const d = await t.dialog();
                    await t.screen(`browse-${key}`, `Browse for ${key}`, "The system's dialog (the bench's stand-in), with the title Euterpe gives it.");
                    d.cancel();
                }
            },
        },
        {
            id: "settings-validation",
            title: "Values the window refuses",
            summary: "A model name with a space (then one of the writer's own that holds up), an API address that isn't one.",
            world: { provider: "claude" },
            async run(t) {
                await open(t, "mind");
                await t.webview.do("type", "#other-model", "claude sonnet", false);
                await t.webview.do("submit", "form.other-model");
                await t.wait(400);
                await t.screen("model", "A model name is one word", "The field refuses it (the browser's bubble, drawn by the bench).");
                await t.webview.do("type", "#other-model", "claude-sonnet-4-5-20250929", false);
                await t.webview.do("submit", "form.other-model");
                await t.wait(800);
                await t.screen("named", "A model of the writer's own", "One that isn't among the choices: it joins them, chosen.");
                await t.webview.do("click", '[data-set="provider"][data-value="openai"]');
                await t.webview.do("top");
                await t.webview.do("click", '[data-other-url="1"]');
                await t.webview.do("type", "#api-url", "openrouter.ai/api/v1");
                await t.wait(400);
                await t.screen("url", "An address that isn't one", "");
                await t.set("openaiBaseUrl", "openrouter.ai/api/v1");
                await t.wait(800);
                await t.webview.do("scroll", "#mind");
                await t.webview.do("click", '[data-run="listModels"]');
                await t.wait(800);
                await t.webview.do("top");
                await t.screen("url-saved", "An address that isn't one, saved", "Set in settings.json by hand: the window says what's wrong with it.");
                await t.webview.do("scroll", "#mind");
                await t.screen("url-list", "Listing its models can't work", "");
            },
        },
        {
            id: "settings-unknown-setting",
            title: "A setting VS Code doesn't know yet",
            summary: "VS Code still has an older version of Euterpe's settings (it was updated in place): a change can't be written until a reload.",
            world: { unknownSettings: ["avatarScale"] },
            async run(t) {
                await open(t, "mascot");
                await t.webview.do("click", '[data-set="avatarScale"][data-value="5"]');
                const n = await t.notification({ text: /doesn't know the setting/ });
                await t.screen("error", "Reload the window", "");
                n.click("Reload Window");
                await t.wait(6000);
            },
        },
        {
            id: "settings-plan",
            title: "The mind on a ChatGPT plan",
            summary: "OpenAI and others, on the plan (the default): signed out, signing in, signed in.",
            world: () => ({ provider: "openai", globalState: { ...planState } }),
            async run(t) {
                await open(t);
                await t.screen("top", "Signed out", "On OpenAI & others, Piper (Clawd stays with Claude). Right under the mind's switch, the plan's account: not signed in yet.");
                await t.webview.do("scroll", "#mind");
                await t.screen("signed-out", "No models yet", "Not until the writer signs in.");
                await t.webview.do("top");
                await t.webview.do("click", '[data-run="signIn"]');
                const page = await t.browser.next({ url: /auth\.openai\.com/ });
                await t.wait(800);
                await t.screen("signing-in", "Signing in", "While the browser waits for the writer.");
                page.answer("allow");
                await t.wait(2500);
                page.close();
                await t.webview.do("top");
                await t.screen("signed-in", "Signed in", "Who's signed in, the way to the plan's usage settings and to sign out.");
                await t.webview.do("scroll", "#mind");
                await t.screen("models", "The plan's models", "Euterpe's pick among them, current.");
            },
        },
        {
            id: "settings-plan-problems",
            title: "The plan, when something's off",
            summary: "A sign-in that ended, and the plan's models that can't be listed.",
            world: () => ({ provider: "openai", globalState: { ...planState }, secrets: { [LOGIN]: JSON.stringify({ ...ACCOUNT, ended: "Your ChatGPT sign-in expired: sign in again.", freshLogin: true, at: Date.now() - 3600_000 }) } }),
            async run(t) {
                await open(t);
                await t.screen("ended", "A sign-in that expired", "In place of \"Not signed in yet\".");
                t.world.spec.chatgpt = { models: { status: 502, body: { detail: "Bad gateway" } } };
                await t.secret(LOGIN, signedIn());
                await t.wait(1500);
                await t.webview.do("scroll", "#mind");
                await t.screen("models-problem", "The plan's models can't be listed", "");
            },
        },
        {
            id: "settings-api",
            title: "The mind on an API",
            summary: "OpenAI's API: no key, then a key; OpenRouter, listing its models; a model server on this computer.",
            world: { provider: "openai", settings: { openaiBaseUrl: "https://api.openai.com/v1" } },
            async run(t) {
                await open(t);
                await t.screen("no-key", "OpenAI's API, no key yet", "Right under the mind's switch: the provider's presets, the key's line, and what the key is for.");
                await t.secret("euterpe.apiKey:https://api.openai.com", "sk-proj-bench");
                await t.wait(1200);
                await t.webview.do("top");
                await t.screen("key", "A key", "Change it, or forget it.");
                await t.webview.do("scroll", "#mind");
                await t.screen("models", "No model yet", "An API has no default, OpenAI's included: the window asks for one.");
                await t.webview.do("top");
                await t.webview.do("click", '[data-set="openaiBaseUrl"][data-value="https://openrouter.ai/api/v1"]');
                await t.wait(1000);
                await t.webview.do("top");
                await t.screen("openrouter", "OpenRouter, no key yet", "");
                await t.webview.do("scroll", "#mind");
                await t.webview.do("click", '[data-run="listModels"]');
                await t.wait(1200);
                await t.screen("list-no-key", "Listing needs a key", "");
                await t.secret("euterpe.apiKey:https://openrouter.ai", "sk-or-bench");
                await t.wait(1000);
                await t.webview.do("click", '[data-run="listModels"]');
                await t.wait(1500);
                await t.webview.do("scroll", "#mind");
                await t.screen("listed", "Its models, listed", "Type in the field to search them.");
                await t.webview.do("top");
                await t.webview.do("click", '[data-set="openaiBaseUrl"][data-value="http://localhost:11434/v1"]');
                await t.wait(1000);
                await t.webview.do("top");
                await t.screen("ollama", "A model server on this computer", "No key, and the writing stays here.");
            },
        },
        {
            id: "settings-another",
            title: "Another API, by its address",
            summary: "From a preset (the ChatGPT plan, whose sign-in expired, then OpenAI's API, with no key), the writer picks Another: nothing speaks of the preset's API till they give the address.",
            world: () => ({ provider: "openai", globalState: { ...planState }, secrets: { [LOGIN]: JSON.stringify({ ...ACCOUNT, ended: "Your ChatGPT sign-in expired: sign in again.", freshLogin: true, at: Date.now() - 3600_000 }) } }),
            async run(t) {
                await open(t);
                await t.webview.do("click", '[data-other-url="1"]');
                await t.wait(400);
                await t.screen("from-plan", "Another, picked over the ChatGPT plan", "An empty field for the address, and no word of the plan's sign-in, which expired.");
                await t.webview.do("scroll", "#mind");
                await t.screen("mind", "The model waits for the address", "No word of the plan's models either.");
                await t.webview.do("top");
                await t.webview.do("click", '[data-set="openaiBaseUrl"][data-value="https://api.openai.com/v1"]');
                await t.wait(1000);
                await t.webview.do("click", '[data-other-url="1"]');
                await t.wait(400);
                await t.screen("from-api", "Another, picked over OpenAI's API", "No word of OpenAI's key.");
                await t.webview.do("type", "#api-url", "https://api.example.com/v1");
                await t.wait(1200);
                await t.webview.do("top");
                await t.screen("typed", "The address, then its key", "Once the address is in: its key's line.");
            },
        },
        {
            id: "settings-api-lists",
            title: "Providers that don't list their models",
            summary: "OpenRouter's model list fails, or comes back empty: the writer names a model by hand.",
            world: { provider: "openai", settings: { openaiBaseUrl: "https://openrouter.ai/api/v1" }, secrets: { "euterpe.apiKey:https://openrouter.ai": "sk-or-bench" }, network: { models: { "openrouter.ai": { status: 503, body: { error: { message: "Service temporarily unavailable" } } } } } },
            async run(t) {
                await open(t, "mind");
                await t.webview.do("click", '[data-run="listModels"]');
                await t.wait(1500);
                await t.screen("failed", "The list fails", "");
                t.world.spec.network.models["openrouter.ai"] = [];
                await t.webview.do("click", '[data-run="listModels"]');
                await t.wait(1500);
                await t.screen("empty", "An empty list", "");
                await t.webview.do("type", "#other-model", "meta-llama/llama-3.3-70b-instruct", false);
                await t.webview.do("submit", "form.other-model");
                await t.wait(800);
                await t.webview.do("scroll", "#mind");
                await t.screen("named", "A model named by hand", "With nothing listed, the writer names the model themselves.");
            },
        },
    ],
};
