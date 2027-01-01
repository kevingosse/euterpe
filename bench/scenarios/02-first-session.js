// Chapter 2: the very first session: on GitHub Copilot, before any document, and on Claude without Claude Code.
"use strict";

const { HELLO, wake } = require("./lib");

const CONSENT = /wants to access the language models/;

module.exports = {
    id: "first-session",
    title: "2. The first session",
    intro: "A writer who just installed Euterpe starts a session for the first time: on GitHub Copilot, Euterpe's default mind; before opening any document; and on Claude, without Claude Code.",
    scenarios: [
        {
            id: "first-session",
            title: "The very first session",
            summary: "The first Wake Euterpe, and Euterpe waking.",
            // (a fresh install: VS Code asks before lending Copilot's models, at Euterpe's first request)
            world: { copilot: { access: undefined } },
            async run(t) {
                const first = t.mind.turn({ kind: "session_start" });
                await wake(t);
                (await t.modal({ text: CONSENT })).click("Allow");
                const turn = await first;
                if (!/## Your first session together/.test(t.mind.instructions || "")) { throw new t.ScenarioError("a first session's instructions should have the first meeting (mind/first-meeting.md)"); }
                if (!/they can drag you out of the panel/.test(t.mind.instructions)) { throw new t.ScenarioError("waking in the panel, its hello should say it can be dragged out of it"); }
                await t.wait(1500);
                await t.screen("arriving", "Euterpe wakes", "It stretches awake in its panel. Its first turn reads its memory and the draft, so it reads for a while before it speaks.");
                const answered = t.session.response();
                turn.reply({ ...HELLO, say: "Hey you. A benchmark post that admits the benchmark lied? I'm hooked. I'll read along quietly; small catches go in my notes, and a click on me opens our chat. Oh, and drag me out of here if you want me closer to your text." });
                await answered;
                if (t.read("~/.euterpe/.met") !== null) { throw new t.ScenarioError("the hello alone shouldn't count as having met the writer"); }
                await t.panel.bubble();
                await t.screen("hello", "Hello", "Euterpe's first words, in its bubble (written by the mind: the bench's stand-in here). The first time it meets a writer, its instructions ask it to break the ice: say what it does in a few words, and that it can be dragged out of its panel, and ask what they're writing, take the lead when they talk to it, react once to what they write, then let them write (mind/first-meeting.md).");
            },
        },
        {
            id: "no-document",
            title: "No document open yet",
            summary: "The writer invites Euterpe in before opening anything: Euterpe comes, and reads the first document they open.",
            world: { open: [] },
            async run(t) {
                const first = t.mind.turn({ kind: "session_start" });
                await wake(t);
                const turn = await first;
                if (!/document: none/.test(turn.text || "")) { throw new t.ScenarioError("the first perception should say there's no document"); }
                const answered = t.session.response();
                turn.reply({ expression: "happy", action: "wave", say: "Hey you. Nothing open yet? Open a draft whenever you're ready, I'll read along. Or just talk to me.", notes: [] });
                await answered;
                await t.panel.bubble();
                await t.screen("hello", "Hello, with nothing to read", "No document open: Euterpe comes all the same. Its first look says there's none, and it can talk meanwhile.");
                const look = t.mind.turn({ kind: "doc_switch" });
                await t.open("ws/draft.md");
                const seen = await look;
                if (!/<document>/.test(seen.text || "")) { throw new t.ScenarioError("the first document should be seen in full"); }
                const read = t.session.response();
                seen.reply({ expression: "curious", action: "peek", say: null, notes: [] });
                await read;
                await t.screen("first-document", "The first document", "The first document the writer opens is the session's (even when Euterpe doesn't follow them to other documents): Euterpe reads it in full a couple of seconds later.");
            },
        },
        {
            id: "no-claude",
            title: "Without Claude Code",
            summary: "The writer chose Claude, but hasn't installed Claude Code: the first click opens Euterpe's settings at the choice of mind, and the first session runs on GitHub Copilot.",
            world: { claude: null, provider: "claude", copilot: { access: undefined } },
            async run(t) {
                await wake(t);
                await t.webview.do("wait", '[data-run="installClaude"]');
                await t.wait(800);
                await t.screen("choose", "The minds", "Claude is only one of Euterpe's minds: with Claude Code missing, Wake Euterpe opens Euterpe's settings at the choice of mind. Claude says what's missing, with the way to install it; the other minds are one click away.");
                await t.webview.do("click", '[data-set="provider"][data-value="copilot"]');
                await t.wait(1000);
                await t.webview.do("top");
                await t.screen("copilot", "GitHub Copilot", "The writer is signed in to GitHub Copilot in VS Code: nothing more to set up.");
                const first = t.mind.turn({ kind: "session_start" });
                t.run("euterpe.startSession");
                const consent = await t.modal({ text: CONSENT });
                consent.click("Allow");
                const turn = await first;
                // (started from the settings window, in front of the draft: the draft is the one read)
                if (!/file: draft\.md[\s\S]*<document>/.test(turn.text || "")) { throw new t.ScenarioError("the session should start on the draft the writer was on"); }
                const answered = t.session.response();
                turn.reply({ ...HELLO, say: "Hey you. Piper here, thinking on your GitHub Copilot plan. A benchmark post that admits the benchmark lied? I'm hooked." });
                await answered;
                await t.panel.bubble();
                await t.screen("hello", "Hello, on Copilot", "The session, on the mind the writer just chose, on the draft they were on before Euterpe's settings came up.");
            },
        },
    ],
};
