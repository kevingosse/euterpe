// Chapter 5: the edits Euterpe proposes, when the writer asks for one, and the fixes it offers unasked.
"use strict";

const { DRAFT } = require("../host/world");
const { HELLO, startSession, chat } = require("./lib");

/** The mind proposes an edit to the draft (through the extension's propose_edit tool), and says so. */
const propose = (edits, say, extra = {}) => ({ tools: [{ name: "propose_edit", args: { edits, ...extra } }], expression: "proud", say, notes: 0, action: null });
const CUT_ACTUALLY = [
    { old_text: "Actually, it existed", new_text: "It existed" },
    { old_text: "I was actually pretty confident", new_text: "I was pretty confident" },
];

/** The mind offers fixes, unasked (the extension's offer_edit tool: [label, edits] each), and says what they are. */
const offer = (offers, say, extra = {}) => ({
    tools: offers.map(([label, edits]) => ({ name: "offer_edit", args: { label, edits } })),
    expression: "curious", say, notes: 0, action: null, ...extra,
});
const AN_AN = ["Drop the doubled “an”", [{ old_text: "took me an an embarrassing", new_text: "took me an embarrassing" }]];
const LINK = ["Link BenchmarkDotNet", [{ old_text: "BenchmarkDotNet, a dedicated machine", new_text: "[BenchmarkDotNet](https://benchmarkdotnet.org), a dedicated machine" }]];
/** The draft, with a slip in it. */
const SLIPPED = { workspace: { files: { "draft.md": DRAFT.replace("took me an embarrassing", "took me an an embarrassing") } } };
const draft = (t) => t.vscode.window.activeTextEditor.document.getText();

async function proposed(t, edits, say, extra) {
    await startSession(t);
    await t.overlay.do("openChat");
    await chat(t, "Can you cut the actuallys? I've got too many.", propose(edits, say, extra), { open: false });
    await t.until(() => t.tabs().some((x) => /Euterpe's edit/.test(x.label)), { what: "the diff" });
    await t.wait(600);
}

module.exports = {
    id: "edits",
    title: "5. Euterpe's edits",
    intro: "Euterpe changes the writer's text only when asked, and only through a diff the writer accepts; or when the writer clicks a fix it offered. Every way an edit can end.",
    scenarios: [
        {
            id: "edit-accept",
            title: "An edit, accepted",
            summary: "The writer asks; Euterpe proposes; the diff opens in place of the draft; the writer accepts.",
            world: {},
            async run(t) {
                await proposed(t, CUT_ACTUALLY, "Two *actually*s gone. The diff's open: your call.");
                await t.overlay.do("closeChat");
                await t.screen("diff", "The diff", "In place of the draft: its title, and Accept and Reject in the editor's title bar (their tooltips are the commands' titles).");
                await t.overlay.do("openChat");
                await t.screen("row", "The edit, in the chat", "The chat keeps a row for it, with the same Accept and Reject, and a button to bring the diff back.");
                await t.overlay.do("proposal", "accept");
                await t.until(() => !t.tabs().some((x) => /Euterpe's edit/.test(x.label)), { what: "the diff to close" });
                await t.wait(800);
                await t.screen("accepted", "Accepted", "The draft has the change (one undo step), the diff is gone, and the chat's row says what happened.");
            },
        },
        {
            id: "edit-menu",
            title: "An edit waiting: the palette and the menu",
            summary: "While an edit waits for the writer, Accept and Reject join the command palette and the session's menu.",
            world: {},
            async run(t) {
                await proposed(t, CUT_ACTUALLY, "Done: have a look.");
                await t.page.do("palette", "Euterpe");
                await t.screen("palette", "The palette, with an edit waiting", "Accept Euterpe's Edit and Reject Euterpe's Edit show while there's one to decide, and End Writing Session during the session.");
                await t.page.do("close-palette");
                t.run("euterpe.sessionMenu");
                const qp = await t.quickPick({ text: "Euterpe" });
                await t.screen("menu", "The session's menu, with an edit waiting", "");
                qp.pick(/Reject/);
                await t.overlay.do("openChat");
                await t.overlay.chat("rejected");
                await t.screen("rejected", "Rejected", "Rejected from the menu: the diff closes, the draft is as it was, and the chat says so.");
            },
        },
        {
            id: "edit-dismiss",
            title: "An edit, closed without a word",
            summary: "The writer just closes the diff.",
            world: {},
            async run(t) {
                await proposed(t, CUT_ACTUALLY, "There you go.");
                t.closeTab(/Euterpe's edit/);
                await t.overlay.chat("closed without a decision");
                await t.screen("dismissed", "Closed without a decision", "Closing the diff counts as a no (Euterpe hears so at its next look).");
            },
        },
        {
            id: "edit-stale",
            title: "An edit that came too late",
            summary: "The writer keeps writing, and changes the very words the edit was for, before accepting it.",
            world: {},
            async run(t) {
                await proposed(t, CUT_ACTUALLY, "Two cuts, in the diff.");
                t.showTab("draft.md");
                const d = t.vscode.window.activeTextEditor.document;
                const at = d.getText().indexOf("Actually, it existed");
                t.wb.edit(d.uri, at, at + "Actually, it existed".length, "Well, it existed");
                await t.wait(600);
                t.run("euterpe.acceptEdit");
                await t.notification({ text: /changed/ });
                await t.screen("stale", "Nothing applied", "The text the edit was for had changed: Euterpe applies nothing, and says so in VS Code and in the chat.");
            },
        },
        {
            id: "edit-superseded",
            title: "A newer edit",
            summary: "Euterpe proposes again before the writer decided on the first one.",
            world: {},
            async run(t) {
                await proposed(t, CUT_ACTUALLY, "First pass.");
                await chat(t, "Also tighten the title?", propose([{ old_text: "# Why my benchmarks lied to me", new_text: "# My benchmarks lied" }], "Shorter title, in a new diff."), { open: false });
                await t.overlay.chat("replaced by a newer one");
                await t.screen("superseded", "Replaced by a newer one", "One edit at a time: the newer one takes the older one's place.");
            },
        },
        {
            id: "edit-new-file",
            title: "An edit that makes a file",
            summary: "The writer asks for an outline in a new file.",
            world: {},
            async run(t) {
                await startSession(t);
                await t.overlay.do("openChat");
                const outline = "# Outline\n\n1. The 40% that wasn't\n2. Two tools, two stories\n3. Who was lying\n4. What I check now\n";
                await chat(t, "Put an outline in notes/outline.md?", propose([{ old_text: "", new_text: outline }], "An outline, in a new file: accept it to create it.", { file: "notes/outline.md" }), { open: false });
                await t.until(() => t.tabs().some((x) => /Euterpe's edit/.test(x.label)), { what: "the diff" });
                await t.wait(600);
                await t.screen("diff", "A new file's diff", "Nothing on the left: the file doesn't exist yet.");
                t.run("euterpe.acceptEdit");
                await t.until(() => t.tabs().some((x) => x.label === "outline.md"), { what: "the new file" });
                await t.wait(600);
                await t.screen("created", "Created", "Accepting creates the file and opens it (unsaved, for the writer to keep or not).");
            },
        },
        {
            id: "offer-bubble",
            title: "A fix, offered",
            summary: "Euterpe points out a slip the writer didn't ask about, and offers the fix with it: one click puts it in.",
            world: {},
            async run(t) {
                await startSession(t);
                t.mind.reply(offer([["Drop the second “was”", [{ old_text: "It was was the warm-up.", new_text: "It was the warm-up." }]]], "Small one: *was was*.", { action: "peek" }), { when: "pause" });
                await t.type(" It was was the warm-up.", { at: "end" });
                await t.overlay.do("wait-chat", "Small one");
                await t.overlay.do("wait-bubble");
                await t.screen("offer", "A fix, in the bubble", "Under Euterpe's words: the fix, Apply, and Diff to see it first. Nothing changes unless the writer clicks; left alone, the bubble goes as any other.");
                await t.overlay.do("proposal", "accept", null, "bubble");
                await t.until(() => !draft(t).includes("was was"), { what: "the fix in the draft" });
                await t.screen("applied", "Applied", "The draft has the fix (one undo step), and the bubble says so. Euterpe hears of it at its next look.");
                await t.overlay.do("openChat");
                await t.screen("chat", "In the chat", "The fix stays under Euterpe's words, as a record.");
            },
        },
        {
            id: "offer-notes",
            title: "Fixes with the notes",
            summary: "The writer asks for the notes Euterpe holds: each one with an obvious fix comes with it. One is applied after a look at its diff, the other straight away.",
            world: SLIPPED,
            async run(t) {
                await startSession(t, { hello: { ...HELLO, notes: 2 } });
                const turn = t.mind.turn({ kind: "chat" });
                await t.overlay.do("badge");
                const answered = t.session.response();
                (await turn).reply(offer([AN_AN, LINK], "Two things. *an an* in the second paragraph. And BenchmarkDotNet deserves a link: it's [benchmarkdotnet.org](https://benchmarkdotnet.org).", { expression: "smug" }));
                await answered;
                await t.wait(1500);
                await t.screen("notes", "The notes, with their fixes", "Each fix under the words: Apply, or Diff to see it first. The file each is for is in its tooltip.");
                await t.overlay.do("proposal", "show", "Link");
                await t.until(() => t.tabs().some((x) => /Euterpe's edit/.test(x.label)), { what: "the diff" });
                await t.wait(600);
                await t.screen("diff", "A fix's diff", "Diff opens it in place of the draft, with Accept and Reject in the editor's title bar, as for an edit the writer asked for. Closing it leaves the fix on offer in the chat.");
                t.run("euterpe.acceptEdit");
                await t.until(() => !t.tabs().some((x) => /Euterpe's edit/.test(x.label)), { what: "the diff to close" });
                await t.overlay.do("proposal", "accept", "doubled");
                await t.until(() => !draft(t).includes("an an"), { what: "the other fix in the draft" });
                await t.wait(600);
                await t.screen("applied", "Both applied", "One accepted in its diff, the other applied from the chat: the draft has both, and the chat says so.");
            },
        },
        {
            id: "offer-lapsed",
            title: "A fix the writer made themselves",
            summary: "Euterpe offers a fix; the writer fixes it by hand instead.",
            world: SLIPPED,
            async run(t) {
                await startSession(t);
                await chat(t, "Anything jump out?", offer([AN_AN], "One slip: *an an*, second paragraph."));
                await t.wait(1200);
                const d = t.vscode.window.activeTextEditor.document;
                const at = d.getText().indexOf("an an ");
                t.wb.edit(d.uri, at, at + 3, "");
                await t.overlay.do("wait-chat", "the text has changed since");
                await t.screen("lapsed", "Overtaken", "The writer's own change got there first: the fix no longer applies, and its buttons go. Euterpe sees the text at its next look.");
            },
        },
        {
            id: "edit-apply-fails",
            title: "An edit VS Code can't apply",
            summary: "VS Code refuses the edit (a read-only file, say).",
            world: { applyEditFails: true },
            async run(t) {
                await proposed(t, CUT_ACTUALLY, "Here.");
                t.run("euterpe.acceptEdit");
                await t.notification({ text: /couldn't apply/ });
                await t.screen("error", "VS Code couldn't apply it", "");
            },
        },
    ],
};
