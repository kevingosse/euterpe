// Chapter 16: Euterpe's home, VS Code's panel: asleep there between sessions, in it during one, and
// out of it in a window of its own.
"use strict";

const { HELLO, startSession, moveOut, carryOut, panelShows, chat } = require("./lib");

/** Euterpe's window has it (taken over from the panel), and the panel shows the chat. */
async function away(t) {
    await t.overlay.ready();
    await panelShows(t, (h) => h.mode === "away", "the chat");
}

module.exports = {
    id: "panel",
    title: "16. Its panel",
    intro: "Euterpe's home is a view of its own in VS Code's side bar, behind its icon in the activity bar: it sleeps there between sessions, wakes there, and can be carried out into a window of its own, and back.",
    scenarios: [
        {
            id: "panel-problem",
            title: "Something in the way",
            summary: "Before a session, the panel says what would stop one.",
            world: { copilot: null },
            async run(t) {
                await panelShows(t, (h) => h.problem, "what's in the way");
                await t.screen("problem", "What stands in the way", "Above Wake Euterpe: what would stop a session, and the button that sees to it (here, VS Code's Copilot setup).");
                await t.panel.do("click", "#home-fix");
                await t.modal({ text: /Sign in to use AI Features/ });
            },
        },
        {
            id: "panel-session",
            title: "Woken in the panel",
            summary: "A click on Euterpe wakes it, and it can be carried anywhere in the panel.",
            world: {},
            async run(t) {
                const first = t.mind.turn({ kind: "session_start" });
                await t.panel.do("boop");
                const turn = await first;
                await t.wait(1500);
                await t.screen("waking", "Waking", "A click on Euterpe wakes it, as Wake Euterpe does: it stretches, and reads while its first look runs.");
                const answered = t.session.response();
                turn.reply(HELLO);
                await answered;
                await t.panel.bubble();
                await t.screen("hello", "Euterpe in the panel", "It stands at the panel's bottom, as big as the size setting says, or smaller to fit. The strip at the top: Let out, End session, Settings.");
                await t.panel.do("drag", -60, -260, "hold");
                await t.screen("carried", "Carried", "Euterpe can be dragged anywhere in the panel.", { settle: 200 });
                await t.panel.do("drop");
                await t.wait(1200);
                await t.screen("put-down", "Put down", "It stays where it was put, in this session and the next.");
            },
        },
        {
            id: "panel-small",
            title: "A small panel",
            summary: "Where the panel is too small for Euterpe at its size, it's smaller.",
            world: {},
            async run(t) {
                await t.page.do("aux-width", [200, 730]);
                await startSession(t);
                await t.screen("small", "A small panel", "The panel shares the side bar with another view. Euterpe shrinks to fit (keeping its shape, in whole pixels), and its bubble stays in the panel, over Euterpe if need be.");
                await t.page.do("aux-width", [300, 0]);
            },
        },
        {
            id: "panel-menu",
            title: "Right-click on Euterpe, in the panel",
            summary: "VS Code's own menu, with Euterpe's commands.",
            world: {},
            async run(t) {
                await startSession(t);
                await t.panel.do("menu");
                await t.screen("menu", "Right-click on Euterpe", "VS Code's menu for the panel: talk, move out of the panel, end the session.");
                await t.panel.do("pick", null);
            },
        },
        {
            id: "panel-carry",
            title: "Carried out of the panel, and back",
            summary: "The writer drags Euterpe out of the panel into a window of its own, then back in.",
            world: {},
            async run(t) {
                await startSession(t);
                await t.panel.do("drag", -180, -260, "hold");
                await away(t);
                await t.wait(800);
                await t.screen("out", "Carried out", "Past the panel's edge, a window of Euterpe's own takes it, under the pointer. The panel shows the session's chat.", { settle: 200 });
                await t.panel.do("carry-on", -300, 0);
                await t.wait(1500);
                await t.screen("away", "In its window", "Put down over the editor, it stays there. The panel keeps the chat; Let out becomes Call back.");
                await t.overlay.do("drag", 480, 260, "hold");
                await panelShows(t, (h) => h.over, "that it's over it");
                await t.screen("over-panel", "Over the panel", "Carried back over the panel, the panel lights up: let go, and Euterpe is back in it.", { settle: 200 });
                await t.overlay.do("drop");
                await t.until(() => !t.away(), { what: "Euterpe back in the panel" });
                await t.wait(1500);
                await t.screen("back", "Back in the panel", "Where it was put down; the chat closes.");
            },
        },
        {
            id: "panel-squeeze",
            title: "Carried out before its window is up",
            summary: "Euterpe's window can take a moment to come up (here, six seconds from when it starts): carried past the panel's edge meanwhile, Euterpe is stopped by it and strains toward the pointer, then pops out in its window.",
            world: { env: { BENCH_WINDOW_DELAY: "6000" } },
            async run(t) {
                await startSession(t);
                await t.panel.do("drag", -180, -260, "hold");
                await t.wait(200);
                await t.screen("pressing", "Against the edge", "The pointer is past the panel's edge: Euterpe heaves toward it, teeth gritted.", { settle: 0 });
                await t.wait(1000);
                await t.screen("squeezing", "Pressed against the edge", "Flat against it at each heave, none of it past the edge (its drop of sweat, on the far side, can hide under the bubble). It follows the pointer up and down the edge.", { settle: 0 });
                await away(t);
                await t.wait(800);
                await t.screen("through", "Out", "Its window has come up: Euterpe pops out under the pointer, stretched thin, and springs back into shape.");
                await t.panel.do("drop");
            },
        },
        {
            id: "panel-let-go",
            title: "Let go before its window is up",
            summary: "The writer lets go while Euterpe is still straining against the panel's edge (here, its window takes six seconds): nothing changes, and it pops out where they let go.",
            world: { env: { BENCH_WINDOW_DELAY: "6000" } },
            async run(t) {
                await startSession(t);
                await t.panel.do("drag", -180, -260, "hold");
                await t.panel.do("carry-on", -300, 0);
                await t.wait(1500);
                if (t.away()) { throw new t.ScenarioError("its window came too soon for this scenario"); }
                await t.screen("straining", "Let go, still straining", "The button is up, and Euterpe goes on as if it weren't: it strains toward where they let go.", { settle: 0 });
                await away(t);
                await t.wait(1200);
                await t.screen("out", "Out", "Its window has come: Euterpe pops out where they let go, and lands.");
            },
        },
        {
            id: "panel-let-go-asleep",
            title: "Let go at once, asleep",
            summary: "The same between sessions, with a window slower than the session: Euterpe wakes straining, and still comes out.",
            world: { env: { BENCH_WINDOW_DELAY: "9000" } },
            async run(t) {
                const first = t.mind.turn({ kind: "session_start" });
                await t.panel.do("drag", -180, -260, "hold");
                await t.panel.do("carry-on", -300, 0);
                const turn = await first;
                if (/they can drag you out of the panel/.test(t.mind.instructions || "")) { throw new t.ScenarioError("on its way out already, its hello needn't say it can be dragged out"); }
                await t.wait(2500);
                if (t.away()) { throw new t.ScenarioError("its window came too soon for this scenario"); }
                await t.screen("straining", "Still straining", "The session has started, and its window hasn't come yet.", { settle: 0 });
                await away(t);
                const answered = t.session.response();
                turn.reply(HELLO);
                await answered;
                await t.overlay.bubble();
                await t.screen("out", "Out, and hello", "");
            },
        },
        {
            id: "panel-place",
            title: "The first time out: where it goes",
            summary: "The first time Euterpe is out of its panel, it asks where it goes: in VS Code's window, or anywhere. Its right-click menu, and the settings, change it later.",
            world: { globalState: { "euterpe.placeAsked": false } },
            async run(t) {
                const stay = () => t.world.config.user["euterpe.stayInWindow"];
                await startSession(t);
                await carryOut(t);
                await t.overlay.bubble();
                await t.screen("question", "Where do you want me?", "Once it's put down: both places, each with what it means, and where to change it later. A click elsewhere in the bubble waves it away: Euterpe then stays in VS Code's window.");
                await t.overlay.do("click", '#bubble .choice[data-stay="false"]');
                await t.until(() => stay() === false, { what: "the setting" });
                await t.wait(600);
                await t.screen("answered", "Anywhere", "The bubble goes, and the setting is saved.");
                await t.overlay.do("menu");
                await t.screen("menu", "Its right-click menu", "Stay in VS Code's window: a check mark when it does.");
                await t.overlay.do("pick", "Stay in VS Code's window");
                await t.until(() => stay() === undefined, { what: "the default back" });
                await t.overlay.do("menu");
                await t.screen("menu-checked", "Back in VS Code's window", "The same menu, checked.");
                await t.overlay.do("pick", null);
                // asked once: not the next time it's out
                await t.panel.do("click", "#bar-move");
                await t.until(() => !t.away(), { what: "Euterpe back in the panel" });
                await t.wait(600);
                await moveOut(t);
                await t.wait(1500);
                if (await t.overlay.do("exists", "#bubble .question")) { throw new t.ScenarioError("it should ask only once"); }
            },
        },
        {
            id: "panel-place-asleep",
            title: "The question, then hello",
            summary: "Dragged out of its panel to wake it, the first time: the question comes first, and its hello waits for the answer (half a minute at most).",
            world: { globalState: { "euterpe.placeAsked": false } },
            async run(t) {
                const first = t.mind.turn({ kind: "session_start" });
                await t.panel.do("drag", -180, -260, "hold");
                const turn = await first;
                await away(t);
                await t.panel.do("carry-on", -300, 0);
                await t.wait(1200);
                const answered = t.session.response();
                turn.reply(HELLO);
                await answered;
                await t.overlay.bubble();
                await t.screen("question", "The question first", "Its hello has come (the panel's chat shows it), and waits behind the question.");
                await t.overlay.do("click", "#bubble .to-settings");
                await t.overlay.bubble();
                await t.webview.do("wait", "#window");
                await t.wait(1200);
                await t.screen("settings", "The settings, and hello", "The question's link opens the settings at the same choice; its hello comes now.");
            },
        },
        {
            id: "panel-away",
            title: "Let out, and called back",
            summary: "Let out, a chat while Euterpe is in its window, and Call back.",
            world: {},
            async run(t) {
                await startSession(t);
                await t.panel.do("click", "#bar-move");
                await away(t);
                await t.wait(600);
                await t.screen("away", "Let out", "Let out (also in the right-click menu): a window of Euterpe's own takes it where it stood. The panel keeps the chat.");
                await chat(t, "Is the intro too long?", { expression: "thinking", action: null, notes: [], say: "Not too long: too *slow*. What if the second paragraph came first?" }, { open: false });
                await t.overlay.bubble();
                await t.screen("chat", "Talking, while it's away", "The panel's chat goes on; Euterpe answers in its bubble, in its window, and in the chat.");
                await t.panel.do("click", "#bar-move");
                await t.until(() => !t.away(), { what: "Euterpe back in the panel" });
                await t.wait(1500);
                await t.screen("back", "Called back", "Euterpe is back in the panel, where it stood; its window hides (and goes a minute later).");
            },
        },
        {
            id: "panel-away-end",
            title: "Ending while it's away",
            summary: "End session, from the panel's strip, while Euterpe is in its window.",
            world: {},
            async run(t) {
                await startSession(t);
                await moveOut(t);
                const last = t.mind.turn({ kind: "session_end" });
                await t.panel.do("click", "#bar-end");
                (await last).reply({ expression: "happy", action: "wave", say: "Good session. See you tomorrow?", notes: [] });
                await t.overlay.bubble();
                await t.screen("goodbye", "Goodbye, from its window", "Its last words, in its window.");
                await t.session.ended();
                await t.wait(1200);
                await t.screen("asleep", "Asleep again", "Its window plays its exit, and Euterpe is asleep in the panel.");
            },
        },
        {
            id: "panel-carry-asleep",
            title: "Carried out while asleep",
            summary: "Picked up in the panel between sessions, Euterpe wakes (its window starts coming at once); dragged out, it's in a window of its own.",
            world: {},
            async run(t) {
                const first = t.mind.turn({ kind: "session_start" });
                await t.panel.do("drag", -180, -260, "hold");
                const turn = await first;
                await away(t);
                await t.panel.do("carry-on", -300, 0);
                await t.wait(1500);
                await t.screen("waking", "Woken in its window", "A session starts, in a window of Euterpe's own where it was let go. The panel shows the chat.");
                const answered = t.session.response();
                turn.reply(HELLO);
                await answered;
                await t.overlay.bubble();
                await t.screen("hello", "Hello, out of the panel", "");
            },
        },
    ],
};
