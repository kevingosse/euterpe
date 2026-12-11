import * as assert from "node:assert/strict";
import { test } from "node:test";
import { describeWhereabouts, Handling, HANDLED_GAP_MS, MOVE_WAKES, validWhereabouts } from "../handling";
import { Whereabouts } from "../protocol";

/** Euterpe's body, a tenth of the room wide, with its center at (x, y). */
const at = (x: number, y: number, room: Whereabouts["in"] = "window", extra: Partial<Whereabouts> = {}): Whereabouts =>
    ({ in: room, left: x - 0.05, top: y - 0.05, right: x + 0.05, bottom: y + 0.05, ...extra });

test("the corners of VS Code's window, its window buttons where each OS puts them", () => {
    assert.equal(describeWhereabouts(at(0.95, 0.04), "win32"), "the top-right corner of VS Code's window, next to its close button");
    assert.equal(describeWhereabouts(at(0.95, 0.04), "linux"), "the top-right corner of VS Code's window, next to its close button");
    assert.equal(describeWhereabouts(at(0.95, 0.04), "darwin"), "the top-right corner of VS Code's window");
    assert.equal(describeWhereabouts(at(0.04, 0.04), "darwin"), "the top-left corner of VS Code's window, next to its close button");
    assert.equal(describeWhereabouts(at(0.04, 0.04), "win32"), "the top-left corner of VS Code's window");
    assert.equal(describeWhereabouts(at(0.95, 0.96), "win32"), "the bottom-right corner of VS Code's window");
    assert.equal(describeWhereabouts(at(0.04, 0.96), "win32"), "the bottom-left corner of VS Code's window");
});

test("its sides and its middle", () => {
    assert.equal(describeWhereabouts(at(0.5, 0.04)), "the top of VS Code's window");
    assert.equal(describeWhereabouts(at(0.3, 0.04)), "the top of VS Code's window, toward the left");
    assert.equal(describeWhereabouts(at(0.7, 0.96)), "the bottom of VS Code's window, toward the right");
    assert.equal(describeWhereabouts(at(0.04, 0.5)), "the left side of VS Code's window");
    assert.equal(describeWhereabouts(at(0.96, 0.2)), "the right side of VS Code's window, toward the top");
    assert.equal(describeWhereabouts(at(0.5, 0.5)), "the middle of VS Code's window, where their text usually is");
    assert.equal(describeWhereabouts(at(0.25, 0.3)), "the upper left of VS Code's window");
    assert.equal(describeWhereabouts(at(0.75, 0.5)), "the middle right of VS Code's window");
    assert.equal(describeWhereabouts(at(0.5, 0.8)), "the lower middle of VS Code's window");
});

test("in the panel, or on a screen when Euterpe floats free of VS Code's window", () => {
    assert.equal(describeWhereabouts(at(0.5, 0.2, "panel")), "the upper middle of the panel you stand in");
    assert.equal(describeWhereabouts(at(0.5, 0.5, "panel")), "the middle of the panel you stand in");
    assert.equal(describeWhereabouts(at(0.95, 0.04, "screen"), "win32"), "the top-right corner of the screen");
    assert.equal(describeWhereabouts(at(0.5, 0.5, "screen", { newScreen: true })), "the middle of another screen");
});

test("a place from the overlay is kept within the room, and anything else isn't a place", () => {
    assert.deepEqual(validWhereabouts({ in: "window", left: -0.2, top: 0.1, right: 0.3, bottom: 1.4 }), { in: "window", left: 0, top: 0.1, right: 0.3, bottom: 1 });
    assert.deepEqual(validWhereabouts({ in: "screen", left: 0, top: 0, right: 1, bottom: 1, newScreen: true }), { in: "screen", left: 0, top: 0, right: 1, bottom: 1, newScreen: true });
    assert.equal(validWhereabouts(null), null);
    assert.equal(validWhereabouts({ in: "desk", left: 0, top: 0, right: 1, bottom: 1 }), null);
    assert.equal(validWhereabouts({ in: "window", left: 0, top: "0", right: 1, bottom: 1 }), null);
    assert.equal(validWhereabouts({ in: "window", left: NaN, top: 0, right: 1, bottom: 1 }), null);
});

test("a shake wakes the mind, and its next look hears of it, once", () => {
    const h = new Handling("win32");
    assert.equal(h.pending(0), null);
    assert.equal(h.carried(false, null, 1000), false, "picked up and put back down: nothing to tell");
    assert.equal(h.pending(1000), null);
    assert.equal(h.carried(true, null, 1000), true);
    const p = h.pending(3000);
    assert.equal(p?.line, "the writer picked you up and shook you dizzy (just now).");
    p?.heard();
    assert.equal(h.pending(4000), null);
});

test("news waits for the next look, with its age, when it doesn't wake the mind", () => {
    const h = new Handling("win32");
    assert.equal(h.carried(true, null, 0), true);
    h.pending(1000)?.heard();
    assert.equal(h.carried(false, at(0.5, 0.04), 10_000), false, "too soon after the last wake-up");
    assert.equal(h.pending(35_000)?.line, "the writer carried you to the top of VS Code's window (25 s ago).");
});

test("shaken and carried, one after the other, make one line; a look that didn't hear the latest leaves it", () => {
    const h = new Handling("darwin");
    h.carried(true, null, 0);
    const p = h.pending(1000);
    h.carried(false, at(0.04, 0.04), 2000);
    p?.heard();
    assert.equal(h.pending(2500)?.line, "the writer shook you dizzy and carried you to the top-left corner of VS Code's window, next to its close button (just now).");
});

test("moves wake the mind a few times a session at most; shakes still do", () => {
    const h = new Handling("win32");
    let t = 0;
    for (let i = 0; i < MOVE_WAKES; i++) {
        t += HANDLED_GAP_MS;
        assert.equal(h.carried(false, at(0.5, 0.5), t), true, `move ${i + 1}`);
        h.pending(t)?.heard();
    }
    t += HANDLED_GAP_MS;
    assert.equal(h.carried(false, at(0.95, 0.96), t), false);
    assert.equal(h.pending(t)?.line, "the writer carried you to the bottom-right corner of VS Code's window (just now).");
    t += HANDLED_GAP_MS;
    assert.equal(h.carried(true, null, t), true);
});
