// Chapter 16: Euterpe in VS Code's panel (euterpe.panel), rather than over its window.
"use strict";

const { startSession, chat } = require("./lib");

const IN_PANEL = { settings: { panel: true } };

module.exports = {
    id: "panel",
    title: "16. In a panel",
    intro: "With euterpe.panel on, Euterpe stands in a panel of VS Code's (the secondary side bar, by default) instead of over its window: for writers who'd rather have a panel, or want Euterpe out of the way for a while.",
    scenarios: [
        {
            id: "panel-session",
            title: "A session in the panel",
            summary: "Euterpe comes into the panel, says hello, and can be carried anywhere in it.",
            world: IN_PANEL,
            async run(t) {
                await startSession(t, { panel: true });
                await t.screen("hello", "Euterpe in the panel", "The panel opens with the session (it shows only during one). Euterpe stands at its bottom, as big as the size setting says, or smaller to fit.");
                await t.panel.do("drag", -60, -260, "hold");
                await t.screen("carried", "Carried", "Euterpe can be dragged anywhere in the panel.", { settle: 200 });
                await t.panel.do("drop");
                await t.wait(1200);
                await t.screen("put-down", "Put down", "It stays where it was put, in this session and the next.");
            },
        },
        {
            id: "panel-chat",
            title: "The chat, in the panel",
            summary: "A click on Euterpe opens its chat: it takes the panel, and Euterpe gets smaller under it.",
            world: IN_PANEL,
            async run(t) {
                await startSession(t, { panel: true });
                await t.panel.do("boop");
                await t.wait(400);
                await t.screen("open", "The chat, open", "Most of the panel is the chat's; Euterpe stands, smaller, under it. It doesn't resize or move: the panel does.");
                const turn = t.mind.turn({ kind: "chat" });
                await t.panel.do("type", "Is the intro too long?");
                const tt = await turn;
                const answered = t.session.response();
                tt.reply({ expression: "thinking", action: null, notes: 0, say: "Not too long: too *slow*. The second paragraph is the hook. What if it came first?" });
                await answered;
                await t.wait(1500);
                await t.screen("answer", "An answer", "As in Euterpe's window.");
                await t.panel.do("closeChat");
                await t.wait(600);
                await t.screen("closed", "Closed", "Euterpe is its size again.");
            },
        },
        {
            id: "panel-offer",
            title: "A fix offered, in the panel",
            summary: "Euterpe points out a slip and offers the fix with its words, in the panel's bubble.",
            world: IN_PANEL,
            async run(t) {
                await startSession(t, { panel: true });
                t.mind.reply({
                    tools: [{ name: "offer_edit", args: { label: "Drop the second “was”", edits: [{ old_text: "It was was the warm-up.", new_text: "It was the warm-up." }] } }],
                    expression: "curious", say: "Small one: *was was*.", notes: 0, action: "peek",
                }, { when: "pause" });
                await t.type(" It was was the warm-up.", { at: "end" });
                await t.panel.do("wait-chat", "Small one");
                await t.panel.do("wait-bubble");
                await t.screen("offer", "A fix, in the panel's bubble", "As in Euterpe's window: Apply, or Diff to see it first.");
            },
        },
        {
            id: "panel-small",
            title: "A small panel",
            summary: "Where the panel is too small for Euterpe at its size, it's smaller.",
            world: IN_PANEL,
            async run(t) {
                await t.page.do("aux-width", [200, 730]);
                await startSession(t, { panel: true });
                await t.screen("small", "A small panel", "The panel shares the side bar with another view. Euterpe shrinks to fit (keeping its shape, in whole pixels), and its bubble stays in the panel, over Euterpe if need be.");
                await t.page.do("aux-width", [300, 0]);
            },
        },
        {
            id: "panel-menu",
            title: "Right-click on Euterpe, in the panel",
            summary: "VS Code's own menu, with Euterpe's commands.",
            world: IN_PANEL,
            async run(t) {
                await startSession(t, { panel: true });
                await t.panel.do("menu");
                await t.screen("menu", "Right-click on Euterpe", "VS Code's menu for the panel: talk, move out of the panel, end the session.");
                await t.panel.do("pick", null);
            },
        },
        {
            id: "panel-move",
            title: "Into the panel and back",
            summary: "From Euterpe's window to the panel (its menu), and back (the panel's title bar), the session going on.",
            world: {},
            async run(t) {
                await startSession(t);
                await chat(t, "Is the intro too long?", { expression: "thinking", action: null, notes: 0, say: "Not too long: too *slow*. What if the second paragraph came first?" });
                await t.overlay.do("closeChat");
                await t.overlay.do("menu");
                await t.screen("menu", "Move to a panel", "Right-click on Euterpe: its menu has a way into the panel.");
                await t.overlay.do("pick", "Move to a panel");
                await t.panel.ready();
                await t.wait(2500);
                await t.screen("in-panel", "In the panel", "Euterpe walked off the screen and into the panel. The session goes on: the chat has what was said.");
                await t.panel.do("openChat");
                await t.wait(500);
                await t.screen("chat", "The same chat", "What was said in Euterpe's window.");
                await t.panel.do("closeChat");
                await t.panel.do("drag", -60, -200);   // (the writer puts Euterpe elsewhere in the panel)
                await t.wait(1200);
                await t.screen("put", "Put elsewhere", "Euterpe, where the writer put it in the panel.");
                t.run("euterpe.moveOutOfPanel");   // (the button in the panel's title bar)
                await t.until(() => /moving out of the panel[\s\S]*takes over[\s\S]*overlay connected/.test(t.output()), { what: "Euterpe's window, back where it stood" });
                await t.wait(2500);
                await t.screen("out", "Out of the panel", "The panel's title bar has a way out (its button). Euterpe doesn't move: its window opens with it where it stood, without walking in, and the panel goes.");
            },
        },
    ],
};
