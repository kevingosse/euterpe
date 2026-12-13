// Chapter 7: who Euterpe is.
"use strict";

const { startSession, POET } = require("./lib");

module.exports = {
    id: "personas",
    title: "7. Personas",
    intro: "Choosing who Euterpe is, writing a persona of one's own, importing one someone shared.",
    scenarios: [
        {
            id: "choose-persona",
            title: "Choose Persona",
            summary: "Euterpe: Choose Persona.",
            world: { files: { "~/.euterpe/personas/my-cheeky.md": "---\nname: My Cheeky\ndescription: \n---\nYour name is Euterpe. You tease, but gently.\n" } },
            async run(t) {
                t.run("euterpe.choosePersona");
                await t.quickPick({ title: "Euterpe's Persona" });
                await t.screen("chooser", "The persona chooser", "The bundled personas and the writer's own (\"yours\", here one with no description yet, with an Edit button), then New Persona, Import a Persona and the folder.");
            },
        },
        {
            id: "persona-mid-session",
            title: "A new persona, mid-session",
            summary: "Choosing a persona during a session: it's for the next one.",
            world: {},
            async run(t) {
                await startSession(t);
                t.run("euterpe.choosePersona");
                const qp = await t.quickPick({ title: "Euterpe's Persona" });
                qp.pick("Warm");
                await t.notification({ text: /from the next session/ });
                await t.screen("info", "From the next session", "The persona is part of the mind's instructions, set when a session starts.");
            },
        },
        {
            id: "new-persona",
            title: "New Persona",
            summary: "New Persona…: blank, under a new name, opened for writing.",
            world: {},
            async run(t) {
                t.run("euterpe.newPersona");
                const qp = await t.quickPick({ title: "New Persona" });
                await t.screen("start", "Start from", "Blank, or a copy of one of the personas (the bundled ones and the writer's own).");
                qp.pick(/Blank/);
                const box = await t.input({ title: "New Persona" });
                await t.screen("name", "A name for it", "The input box, empty for a blank persona.");
                const v = await box.type("   ");
                await t.screen("empty", "A name, please", `Its validation, for a name that's only spaces: "${v}".`);
                await box.type("Night Editor");
                box.accept();
                await t.notification({ text: /Write it, and save/ });
                await t.wait(600);
                await t.screen("file", "The new persona's file", "Opened for writing: its header (name, description), a note for its author in a comment, then the line every persona opens with and \"You are \", the cursor after it. And a word on when it takes effect.");
            },
        },
        {
            id: "copy-bundled-persona",
            title: "A new persona, from a copy of another",
            summary: "New Persona…, from a copy of a bundled persona, with a name to start from.",
            world: {},
            async run(t) {
                t.run("euterpe.newPersona");
                const qp = await t.quickPick({ title: "New Persona" });
                qp.pick("Coach");
                await t.input({ title: "New Persona" });
                await t.screen("name", "My Coach", "From a bundled persona, the name starts as \"My …\".");
            },
        },
        {
            id: "new-persona-replace",
            title: "A new persona with a name that's taken",
            summary: "New Persona… with the name of one the writer already has.",
            world: { files: { "~/.euterpe/personas/night-editor.md": "---\nname: Night Editor\ndescription: The first draft of it.\n---\nYou edit at night.\n" } },
            async run(t) {
                t.run("euterpe.newPersona");
                (await t.quickPick({ title: "New Persona" })).pick(/Blank/);
                const box = await t.input({ title: "New Persona" });
                await box.type("Night Editor");
                box.accept();
                await t.notification({ text: /already have a persona/ });
                await t.screen("replace", "Replace it?", "");
            },
        },
        {
            id: "install-persona",
            title: "Import a Persona",
            summary: "A persona someone shared: read first (it's instructions to an agent), then imported.",
            world: { files: { "~/Downloads/the-poet.md": POET }, dialogFiles: { "Import a Persona": ["~/Downloads/the-poet.md"] } },
            async run(t) {
                t.run("euterpe.importPersona");
                const d = await t.dialog({ title: "Import a Persona" });
                await t.screen("dialog", "Pick the persona's file", "The system's Open dialog (the bench's stand-in), for Markdown files.");
                d.choose("~/Downloads/the-poet.md");
                const ask = await t.modal({ text: /Import the persona/ });
                await t.screen("ask", "Import it?", "The file is open beside it, to read first: a persona becomes part of the instructions of an agent that runs commands and changes files without asking.");
                ask.click("Import");
                const use = await t.notification({ text: /Imported/ });
                await t.screen("installed", "Imported", "Use it now, or later from the chooser.");
                use.click("Use It");
                await t.wait(500);
            },
        },
        {
            id: "install-persona-bad",
            title: "A persona too big to import",
            summary: "A persona file bigger than a persona should be.",
            world: { files: { "~/Downloads/novel.md": `---\nname: Novel\n---\n${"Every word matters. ".repeat(2000)}` }, dialogFiles: { "Import a Persona": ["~/Downloads/novel.md"] } },
            async run(t) {
                t.run("euterpe.importPersona");
                const d = await t.dialog({ title: "Import a Persona" });
                d.choose("~/Downloads/novel.md");
                await t.notification({ text: /Can't import that persona/ });
                await t.screen("error", "Can't import it", "A persona is at most 32 KB.");
            },
        },
        {
            id: "personas-folder",
            title: "Your personas folder",
            summary: "Open Your Personas Folder (in the chooser).",
            world: {},
            async run(t) {
                t.run("euterpe.choosePersona");
                const qp = await t.quickPick({ title: "Euterpe's Persona" });
                qp.pick(/Open Your Personas Folder/);
                await t.browser.next();
                await t.screen("folder", "The folder, in File Explorer", "");
            },
        },
    ],
};
