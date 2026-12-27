import * as assert from "node:assert/strict";
import { test } from "node:test";
import { HeldNotes, parseNotes } from "../notes";

test("the notes are ready for a click: handed over at once, as the mind wrote them", () => {
    const n = new HeldNotes();
    assert.equal(n.handOver(), null, "none yet");
    n.update(["*teh*, in the intro."]);
    assert.equal(n.count, 1);
    assert.equal(n.handOver(), "*teh*, in the intro.");
    assert.equal(n.count, 0);
    assert.equal(n.handOver(), null, "handed over once");
    n.update(["One.", "Two."]);
    assert.equal(n.handOver(), "- One.\n- Two.");
});

test("notes read while a turn runs don't come back with it, and the mind hears they were read", () => {
    const n = new HeldNotes();
    n.update(["One.", "Two."]);
    const running = n.pending();   // a turn sets off...
    assert.deepEqual(running.lines, []);
    n.handOver();                  // ...the writer reads them meanwhile...
    running.heard();
    n.update(["One.", "Two.", "Three."]);   // ...and it lists them still, with a new one
    assert.equal(n.handOver(), "Three.");

    const next = n.pending();
    assert.deepEqual(next.lines, ['the writer clicked your badge and read your notes: "One.", "Two.", "Three.".']);
    // (a turn that fails tells the mind nothing: the next one says it again)
    assert.deepEqual(n.pending().lines, next.lines);
    next.heard();
    assert.deepEqual(n.pending().lines, []);
    n.update(["One."]);
    assert.equal(n.count, 1, "the mind knew, and holds it again: its call");
});

test("a note is made ready to show once, when it's taken; the mind hears of it in its own words", () => {
    const n = new HeldNotes();
    let made = 0;
    const ready = (note: string) => `${note} (${++made})`;
    n.update(["One.", "Two."], ready);
    n.update(["Two.", "Three."], ready);
    assert.equal(n.handOver(), "- Two. (2)\n- Three. (3)");
    assert.deepEqual(n.pending().lines, ['the writer clicked your badge and read your notes: "Two.", "Three.".']);
});

test("a mind whose conversation was summarized is reminded of the notes it holds", () => {
    const n = new HeldNotes();
    n.remind();
    assert.deepEqual(n.pending().lines, [], "it holds none");
    n.pending().heard();
    n.update(["One."]);
    assert.deepEqual(n.pending().lines, []);
    n.remind();
    const p = n.pending();
    assert.deepEqual(p.lines, ['the notes you\'re holding: "One.".']);
    p.heard();
    assert.deepEqual(n.pending().lines, []);
});

test("the notes of a reply: words, one line each, once; a count or anything else is none", () => {
    assert.deepEqual(parseNotes(["- One.", " Two\n  lines. ", "", 3, null, "One."]), ["One.", "Two lines."]);
    assert.deepEqual(parseNotes("Just one."), ["Just one."]);
    assert.deepEqual(parseNotes(2), []);
    assert.deepEqual(parseNotes(undefined), []);
});
