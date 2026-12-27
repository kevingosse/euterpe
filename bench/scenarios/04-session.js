// Chapter 4: during a session.
"use strict";

const { DRAFT } = require("../host/world");
const fs = require("fs");
const { startSession, carryOut, moveOut, chat } = require("./lib");

/** The draft, longer than the window: what Euterpe points at isn't always on screen. */
const LONG_DRAFT = `${DRAFT}
${[
    "## The hunt",
    "My benchmark ran each allocator in turn, the old one first.",
    "By the time the new one had its go, the profiler had been watching for a minute.",
    "I swapped them, and the regression changed sides.",
    "I ran them in separate processes, and it was gone.",
    "I went for a walk.",
    "I came back, and it was still gone.",
    "Then I read the documentation, which says all of this on its first page.",
    "## The warm-up",
    "So teh first runs are slow: the JIT compiles each method as it's called, then compiles the busy ones again, better this time.",
    "Whoever goes first pays for everyone.",
    "## What I do now",
    "One process per benchmark. A warm-up I can see in the numbers. And I ask the profiler first.",
].join("\n\n")}
`;

module.exports = {
    id: "session",
    title: "4. Writing with Euterpe",
    intro: "A session: talking to Euterpe, its chat, notes and menus, what it says when its mind trips, and how a session ends.",
    scenarios: [
        {
            id: "talk-box",
            title: "Talk to Euterpe, from the editor",
            summary: "Ctrl+K Ctrl+E (Talk to Euterpe): the chat opens, the keyboard in it.",
            world: {},
            async run(t) {
                await startSession(t);
                const turn = t.mind.turn({ kind: "chat" });
                t.run("euterpe.talk");
                await t.wait(800);
                await t.screen("box", "Talk to Euterpe", "The chat opens in the panel, with the keyboard in it.");
                await t.panel.do("type", "Is the intro too long?");
                const tt = await turn;
                const answered = t.session.response();
                tt.reply({ expression: "thinking", say: "Not too long: too *slow*. The second paragraph is the hook. What if it came first?", notes: [], action: null });
                await answered;
                if (!/Delete this file to meet again/.test(t.read("~/.euterpe/.met") || "")) { throw new t.ScenarioError("an answered chat should count as having met the writer (~/.euterpe/.met)"); }
                await t.panel.chat("What if it came first?");
                await t.wait(800);
                await t.screen("answer", "The answer", "In the chat, which stays open.");
            },
        },
        {
            id: "overlay-chat",
            title: "The chat",
            summary: "A click on Euterpe opens its chat: for longer exchanges, with what Euterpe says written out in Markdown.",
            world: {},
            async run(t) {
                await startSession(t);
                await t.panel.do("openChat");
                await t.screen("open", "The chat, open", "Its title, hints and buttons; the log keeps what Euterpe said in its bubble. The chat takes most of the panel, Euterpe stands, smaller, under it.");
                const turn = t.mind.turn({ kind: "chat" });
                await t.panel.do("type", "Give me three ways to open the post.");
                const tt = await turn;
                await t.panel.do("wait-thinking");
                await t.screen("thinking", "Euterpe thinks", "The writer's message, then the thinking dots.");
                const answered = t.session.response();
                tt.reply({
                    expression: "idea", action: null, notes: [],
                    say: "Three ways in:\n\n1. **The number first**: \"The benchmark said 40% slower.\"\n2. *The confession*: \"I spent three days chasing a ghost.\"\n3. The question: what if your profiler is the one telling the truth?\n\nIf you want the first one as a sentence to start from:\n\n```\nThe benchmark said my new allocator was 40% slower. It was lying.\n```\n\nBenchmarkDotNet's docs on this: https://benchmarkdotnet.org/articles/guides/good-practices.html",
                });
                await answered;
                await t.wait(1500);
                await t.screen("answer", "An answer, in Markdown", "Lists, emphasis, a code block with its copy button (that's how a suggestion travels to the writer), and a link.");
                await t.panel.do("copy-code");
                await t.screen("copied", "Copied", "The code block's button says so for a moment.", { settle: 150 });
                await t.panel.do("click-link");
                await t.browser.next();
                await t.screen("link", "A link, followed", "A link in what Euterpe says opens in the browser.");
            },
        },
        {
            id: "notes-badge",
            title: "Notes Euterpe holds",
            summary: "Euterpe keeps its remarks for later, and says how many it holds: a badge by its head. A click shows them.",
            world: {},
            async run(t) {
                await startSession(t);
                t.mind.reply({
                    expression: "smug", say: null, action: null,
                    notes: ["You wrote *actually* three times so far.", "*teh*, at the very end."],
                    tools: [{ name: "offer_edit", args: { label: "teh → the", with_notes: true, edits: [{ old_text: "about teh other one", new_text: "about the other one" }] } }],
                }, { when: (x) => x.kind !== "chat" });
                await t.type(" Actually, I was wrong about teh other one too.", { at: "end" });
                await t.wait(4000);
                await t.screen("badge", "Two notes", "The badge by Euterpe's head counts the notes it's holding back (its tooltip says what it's for).");
                await t.panel.do("badge");
                await t.wait(300);
                await t.screen("notes", "The notes", "The chat opens with the notes in it, at once, and the fix Euterpe had ready for one of them. Its mind hears they were read at its next look.");
                const next = t.mind.turn({ kind: "chat" });
                await t.panel.do("type", "Thanks!");
                const tt = await next;
                if (!/the writer clicked your badge and read your notes: "You wrote \*actually\* three times so far\.", "\*teh\*, at the very end\."/.test(tt.text)) { throw new t.ScenarioError(`the mind should hear its notes were read: ${tt.text.slice(0, 600)}`); }
                const answered = t.session.response();
                tt.reply({ expression: "happy", say: "Any time.", notes: [], action: null });
                await answered;
            },
        },
        {
            id: "text-links",
            title: "Links to the writer's text",
            summary: "What Euterpe points at in the draft is a link: a click goes there.",
            world: { workspace: { files: { "draft.md": LONG_DRAFT } } },
            async run(t) {
                const editor = () => t.vscode.window.activeTextEditor;
                const atCursor = () => { const d = editor().document; return d.getText().slice(d.offsetAt(editor().selection.active)); };
                const goes = async (where, text) => {
                    if (!atCursor().startsWith(text) || !editor().selection.isEmpty) { throw new t.ScenarioError(`${where}: the cursor should be at "${text}", with nothing selected; it's at "${atCursor().slice(0, 60)}"`); }
                    const m = editor()._marks?.[0];
                    if (!m || !editor().document.getText().slice(m.start, m.end).startsWith(text)) { throw new t.ScenarioError(`${where}: "${text}" should be marked`); }
                };
                await startSession(t);
                t.mind.reply({
                    expression: "curious", action: null, notes: ["*teh*, in [the paragraph on the warm-up](text:So teh first runs)."],
                    say: "After [“which one”](text:to figure out which one), I'd tell them right there: it was the benchmark. [This one](text:words that are nowhere) can wait.",
                }, { when: (x) => x.kind !== "chat" });
                const answered = t.session.response();
                await t.type(" And that was that.", { at: "end" });
                await answered;
                await t.wait(300);
                await t.panel.bubble();
                await t.screen("bubble", "In the bubble", "The words that name a passage are a link. (Euterpe quotes the passage; one it misquotes stays plain words, like \"This one\" here.)");
                await t.panel.do("click-link");
                await t.until(() => /^to figure out/.test(atCursor()), { what: "the cursor to go to the passage" });
                await goes("the bubble's link", "to figure out which one");
                await t.wait(400);
                await t.screen("there", "There", "The editor shows the passage, marked for a couple of seconds, with the cursor before it.");
                await t.type("Well. ", { at: 0 });
                await t.panel.do("badge");
                await t.wait(300);
                await t.panel.do("click-link", "the paragraph on the warm-up");
                await t.until(() => /^So teh first/.test(atCursor()), { what: "the cursor to go to the note's passage" });
                await goes("the note's link", "So teh first runs");
                await t.wait(400);
                await t.screen("note", "From a note", "Notes have links too. The writer wrote above the passage meanwhile: the link goes where it is now.");
                await t.until(() => !editor()._marks.length, { what: "the mark to go" });
                const d = editor().document, at = d.getText().indexOf("So teh first runs");
                t.wb.edit(d.uri, at, at + "So teh first runs".length, "");
                await t.panel.do("click-link", "the paragraph on the warm-up");
                await t.until(() => /^ are slow/.test(atCursor()), { what: "the cursor to go where the passage was" });
                await moveOut(t);
                await t.overlay.do("openChat");
                await t.overlay.do("click-link", "“which one”");
                await t.until(() => /^to figure out/.test(atCursor()), { what: "the cursor to go to the passage, from Euterpe's window" });
                t.closeTab(/draft\.md/);
                t.wb.closeDocument(d.uri);
                fs.unlinkSync(d.uri.fsPath);
                await t.overlay.do("click-link", "“which one”");
                await t.overlay.chat("isn't there");
                await t.screen("gone", "Gone", "The draft was deleted meanwhile: the link has nowhere to go, and Euterpe's chat says so.");
            },
        },
        {
            id: "paste-image",
            title: "An image, pasted into the chat",
            summary: "Ctrl+V in the chat: a screenshot, a diagram. It waits over the input for the message it goes with.",
            world: {},
            async run(t) {
                await startSession(t);
                await t.panel.do("openChat");
                await t.panel.do("paste");
                await t.wait(400);
                await t.screen("pasted", "Pasted", "Over the input, with a button to take it out again.");
                const turn = t.mind.turn({ kind: "chat" });
                await t.panel.do("type", "Does this chart belong in the intro?");
                const tt = await turn;
                const answered = t.session.response();
                tt.reply({ expression: "curious", say: "It does if the red bar is your point. Right now the text never mentions it.", notes: [], action: null });
                await answered;
                await t.wait(1500);
                await t.screen("sent", "Sent", "In the writer's message, with their words.");
            },
        },
        {
            id: "carried",
            title: "Carried somewhere else",
            summary: "The writer carries Euterpe out of the panel, over the editor: its body dangles and lands by itself, and the mind hears where it was put.",
            world: {},
            async run(t) {
                await startSession(t);
                const turn = t.mind.turn({ kind: "picked_up" });
                await carryOut(t);
                const tt = await turn;
                if (!/since your last look: the writer carried you to /.test(tt.text || "")) { throw new t.ScenarioError("the mind should hear where it was put"); }
                const answered = t.session.response();
                tt.reply({ expression: "curious", action: "peek", notes: [], say: "Nice view. I can see your whole draft from up here." });
                await answered;
                await t.overlay.bubble();
                await t.screen("carried", "Carried", "A drag ends somewhere new: the next look says where, in words (see its turn in the mind's panel), and the first few moves of a session wake the mind for it, at most once every 45 seconds. Euterpe plays along if it fits; when it's only moved out of the way, it says nothing.");
            },
        },
        {
            id: "shaken",
            title: "Shaken",
            summary: "The writer picks Euterpe up and shakes it: it lands dizzy, by itself, and the mind hears of it.",
            world: {},
            async run(t) {
                await startSession(t);
                const turn = t.mind.turn({ kind: "picked_up" });
                await t.panel.do("shake", 12);
                const tt = await turn;
                if (!/since your last look: the writer picked you up and shook you dizzy/.test(tt.text || "")) { throw new t.ScenarioError("the mind should hear it was shaken"); }
                const answered = t.session.response();
                tt.reply({ expression: "surprised", action: "headshake", notes: [], say: "Whoa. Okay. I'm up. Which paragraph was it?" });
                await answered;
                await t.panel.bubble();
                await t.screen("heard", "Heard", "Shaken, Euterpe lands dizzy (its body does that by itself). The mind hears of it at its next look, and a shake wakes it for that, at most once every 45 seconds.");
            },
        },
        {
            id: "overlay-menus",
            title: "Euterpe's menus",
            summary: "Out of the panel, in a window of its own: right-clicks on Euterpe, on its words, and in its chat's input.",
            world: { files: { "~/AppData/Roaming/euterpe-overlay/window-state.json": { x: 380, y: 90, width: 560, height: 680 } } },
            async run(t) {
                await startSession(t);
                t.mind.reply({ expression: "curious", action: null, notes: [], say: "Nice view. I can see your whole draft from up here." }, { when: "picked_up" });
                await carryOut(t, { up: 150 });
                await t.overlay.bubble();
                await t.overlay.do("menu");
                await t.screen("body", "Right-click on Euterpe", "Its menu.");
                await t.overlay.do("pick", null);
                await t.overlay.do("text-menu", "#bubble-content");
                await t.screen("text", "Right-click on its words", "Copy what's selected (Euterpe's window usually doesn't have the keyboard, so the page's own copy can't).");
                await t.overlay.do("pick", null);
                await t.overlay.do("openChat");
                await t.overlay.do("selectAll", "a few words");
                await t.overlay.do("text-menu", "#chat-input", false);
                await t.screen("input", "Right-click in the chat's input", "Cut, Copy, Paste and Select All are Electron's own labels for its menu roles.");
                await t.overlay.do("pick", null);
                await t.screen("chat", "The chat, made bigger earlier", "In its window, the chat's edges and corners resize it (the top-left and bottom-right corners show a grip). The arrow by the close button puts it back to its default size; it shows only once the chat has been resized (the window remembers its size).");
            },
        },
        {
            id: "turn-errors",
            title: "When a turn fails",
            summary: "What Euterpe says, in its chat, when an answer doesn't come: an overloaded API, a usage limit, a turn that ran out of steps.",
            world: { provider: "claude" },
            async run(t) {
                await startSession(t);
                await t.panel.do("openChat");
                await chat(t, "What do you think of the title?", { error: "API Error: 529 {\"type\":\"error\",\"error\":{\"type\":\"overloaded_error\",\"message\":\"Overloaded\"}}" }, { open: false });
                await t.panel.chat("Overloaded");
                await t.screen("api-error", "Claude Code's own error", "What Claude Code says goes to the chat as it is (cut at 300 characters), and Euterpe looks dizzy.");
                const at = Math.floor(Date.now() / 1000) + 2 * 3600;
                await chat(t, "Hello?", { error: `Claude AI usage limit reached|${at}` }, { open: false });
                await t.panel.chat("usage limit");
                await t.screen("limit", "A usage limit", "Euterpe says when it'll be back. A look (not a chat) that hits the limit says so too, since it's something the writer needs to know.");
                await chat(t, "Still there?", { fail: { subtype: "error_max_turns", errors: ["Reached the maximum number of turns (40)"] } }, { open: false });
                await t.panel.chat("max_turns");
                await t.screen("max-turns", "A turn that couldn't finish", "When Claude Code gives no words of its own: the kind of failure.");
            },
        },
        {
            id: "mind-crashes",
            title: "When the mind crashes",
            summary: "Claude Code crashes mid-answer: Euterpe resumes the conversation. After four crashes, it gives up.",
            world: { provider: "claude" },
            async run(t) {
                await startSession(t);
                await t.panel.do("openChat");
                const ok = (n) => ({ expression: "happy", say: `Still here (${n}).`, notes: [], action: null });
                await chat(t, "Can you hear me?", ok(1), { open: false });
                await chat(t, "And now?", { crash: 3221225477, stderr: ["thread 'main' panicked at 'index out of bounds'"] }, { open: false });
                await t.panel.chat("hiccuped");
                await t.wait(1500);
                await t.screen("restarted", "Euterpe lost the thread", "The answer that was coming is lost (Euterpe asks to say it again), and the mind restarts on the same conversation.");
                for (let n = 2; n <= 4; n++) {
                    await t.wait(1500);
                    await chat(t, `Try ${n}?`, ok(n), { open: false });
                    await chat(t, `Crash ${n}?`, { crash: 1 }, { open: false });
                }
                await t.notification({ text: /crashed 4 times/, timeout: 30_000 });
                await t.wait(1500);
                await t.screen("gave-up", "Four crashes", "The session ends with the last thing Claude Code printed.");
            },
        },
        {
            id: "stuck-turn",
            title: "A turn that never ends",
            summary: "An answer that takes minutes: Euterpe lets it go, so the next ones aren't stuck behind it.",
            world: {},
            async run(t) {
                await startSession(t);
                await t.panel.do("openChat");
                const tt = await chat(t, "Rewrite the whole post as a sonnet.", undefined, { open: false });
                await t.panel.do("wait-thinking");
                await t.screen("waiting", "Euterpe thinks… for a long time", "The bench holds this answer back.");
                t.warp(250_000);
                await t.panel.chat("stuck", 30_000);
                await t.screen("let-go", "Euterpe lets it go", "After four minutes (the bench skips ahead), the turn is interrupted.");
                void tt;
            },
        },
        {
            id: "goodbye",
            title: "The end of a session",
            summary: "End session (in the panel's strip, or End Writing Session): Euterpe gets a last look, says goodbye, and falls asleep in its panel.",
            world: {},
            async run(t) {
                await startSession(t);
                const last = t.mind.turn({ kind: "session_end" });
                await t.panel.do("click", "#bar-end");
                const turn = await last;
                turn.reply({ expression: "happy", action: "wave", say: "Good session. The setup paragraph is the one to come back to. See you tomorrow?", notes: [] });
                await t.panel.bubble();
                await t.screen("goodbye", "Goodbye", "Euterpe's last words stay up long enough to read.");
                await t.session.ended();
                await t.wait(1500);
                await t.screen("ended", "Asleep", "Euterpe yawns and falls asleep in its panel, with Wake Euterpe back.");
            },
        },
        {
            id: "vscode-gone",
            title: "When VS Code goes away",
            summary: "VS Code (its extension host) goes away while Euterpe is in its own window: the window loses its line to it.",
            world: {},
            async run(t) {
                await startSession(t);
                await carryOut(t);
                await t.overlay.do("openChat");
                await t.overlay.do("cut");
                await t.overlay.do("type", "Are you still there?");
                await t.overlay.chat("Not connected");
                await t.screen("not-connected", "Not connected", "What the writer types now can't reach Euterpe's mind. The window keeps calling VS Code back, and leaves once VS Code's extension host is gone.", { settle: 200 });
            },
        },
        {
            id: "end-from-overlay",
            title: "Ending from Euterpe's menu",
            summary: "The writer ends the session from the menu of Euterpe's window.",
            world: {},
            async run(t) {
                await startSession(t);
                await carryOut(t);
                await t.overlay.do("menu");
                await t.overlay.do("pick", "End writing session");
                await t.session.ended();
                await t.wait(1500);
                await t.screen("ended", "Ended from its window", "The same goodbye as from VS Code: the window plays its exit, and Euterpe is asleep in the panel.");
            },
        },
        {
            id: "end-none",
            title: "Ending a session that isn't there",
            summary: "End Writing Session with no session (from a keybinding: the palette hides it).",
            world: {},
            async run(t) {
                t.run("euterpe.endSession");
                await t.notification({ text: /No Euterpe session/ });
                await t.screen("info", "No session", "");
            },
        },
        {
            id: "memory",
            title: "Euterpe's memory",
            summary: "Open Euterpe's Memory: the plain Markdown file Euterpe keeps about the writer (made empty if there's none yet).",
            world: {},
            async run(t) {
                t.run("euterpe.openMemory");
                await t.until(() => t.tabs().some((x) => x.label === "memory.md"), { what: "memory.md" });
                await t.screen("memory", "The memory file", "What Euterpe starts it with. From the first session on, Euterpe writes what it learns of the writer here, in its own words.");
            },
        },
        {
            id: "log",
            title: "The log",
            summary: "Show Log after a short session: what Euterpe writes in its output channel.",
            world: {},
            async run(t) {
                await startSession(t);
                await t.panel.do("openChat");
                await chat(t, "Quick one: is 'BenchmarkDotNet' one word?", { expression: "neutral", say: "One word, camel-cased: BenchmarkDotNet.", notes: [], action: null }, { open: false });
                t.run("euterpe.showLog");
                await t.wait(800);
                await t.screen("log", "The Euterpe log", "Everything a session does, for when something's off: what it runs, where it looks, what it found. Its lines are text too.");
            },
        },
        {
            id: "debug-console-api",
            title: "The mind's debug console, on an API",
            summary: "The same console when the mind runs on an API (here a model server on this computer): it shows the requests and answers the extension makes itself.",
            world: { provider: "openai", settings: { openaiBaseUrl: "http://localhost:11434/v1", openaiModel: "llama3.3:70b", debugMind: true } },
            async run(t) {
                await startSession(t, { hello: { expression: "happy", say: "Hi, from your own machine.", notes: [], action: null } });
                await t.panel.do("openChat");
                await chat(t, "Say something wrong on purpose?", { error: { status: 500, message: "model runner has unexpectedly stopped" } }, { open: false });
                await t.panel.chat("had trouble answering", 30_000);
                await t.wait(800);
                await t.screen("console", "The console, on an API", "The model and where it runs, each perception sent, what Euterpe said, and each turn's cost, or why it failed.");
            },
        },
        {
            id: "debug-console",
            title: "The mind's debug console",
            summary: "With euterpe.debugMind on: a terminal that shows what the mind reads and says, turn by turn, where the writer can talk to it too.",
            world: { provider: "claude", settings: { debugMind: true } },
            async run(t) {
                await startSession(t);
                await t.wait(1200);
                await t.screen("console", "The Euterpe Mind terminal", "Its first line, the session's start, Euterpe's first perception and its answer, with each turn's token use.");
                const turn = t.mind.turn({ kind: "chat" });
                await t.terminalType("Can you hear me from here?");
                const tt = await turn;
                const answered = t.session.response();
                tt.reply({ expression: "happy", say: "Loud and clear, from the back room.", notes: [], action: null });
                await answered;
                await t.wait(1200);
                await t.screen("typed", "Talking from the console", "What's typed here goes to Euterpe as a chat message.");
                // a turn that fails, with a long reason; a new model mid-session; the end
                const failing = t.mind.turn({ kind: "chat" });
                await t.terminalType("Still with me?");
                (await failing).reply({ error: `API Error: 500 ${JSON.stringify({ type: "error", error: { type: "api_error", message: "Internal server error. The upstream model service returned an unexpected response while generating this turn; no part of the turn was billed. Retry the request, and if the problem persists, check the status page." } })}` });
                await t.panel.chat("Internal server error", 30_000);
                t.run("euterpe.chooseModel");
                const qp = await t.quickPick({ title: "Euterpe's Model" });
                qp.pick(/Opus/);
                await t.notification({ text: /from now on/ });
                await t.wait(1200);
                await t.screen("failed", "A failed turn, then another model", "Why a turn failed (cut short when it's long), and the request that switches the model mid-session.");
                const last = t.mind.turn({ kind: "session_end" });
                t.run("euterpe.endSession");
                (await last).reply({ expression: "happy", action: "wave", say: "Off I go.", notes: [] });
                await t.session.ended();
                await t.wait(1000);
                await t.screen("ended", "After the session", "The terminal stays open, to read back.");
                t.run("euterpe.showLog");
                await t.wait(600);
                await t.screen("raw", "The raw traffic", "With debugMind on, the log has every line the mind's process exchanges (stream-json).");
            },
        },
    ],
};
