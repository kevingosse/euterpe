import * as assert from "node:assert/strict";
import { test } from "node:test";
import { IdleMarks } from "../idle";

const MARKS = [10 * 60_000, 30 * 60_000];
const HOUR = 3600_000;

test("each mark of silence wakes the mind once", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
    let looks = 0;
    const idle = new IdleMarks(MARKS, () => { looks++; });
    idle.arm();
    t.mock.timers.tick(MARKS[0]);
    assert.equal(looks, 1);
    t.mock.timers.tick(MARKS[1] - MARKS[0]);
    assert.equal(looks, 2);
    t.mock.timers.tick(HOUR);
    assert.equal(looks, 2);
});

test("an edit or a cursor move starts the count again", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
    let looks = 0;
    const idle = new IdleMarks(MARKS, () => { looks++; });
    idle.arm();
    t.mock.timers.tick(MARKS[0] - 1000);
    idle.arm();
    t.mock.timers.tick(MARKS[0] - 1000);
    assert.equal(looks, 0);
    t.mock.timers.tick(1000);
    assert.equal(looks, 1);
});

test("marks the computer slept through don't wake the mind as it wakes: the count starts again", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
    let looks = 0;
    const idle = new IdleMarks(MARKS, () => { looks++; });
    idle.arm();
    t.mock.timers.tick(5 * 60_000);
    // The lid closes for the night: the clock moves on, and both marks come due at once on waking.
    t.mock.timers.setTime(Date.now() + 7 * HOUR);
    t.mock.timers.tick(1);
    assert.equal(looks, 0);
    // Ten minutes of silence after waking is idle again.
    t.mock.timers.tick(MARKS[0]);
    assert.equal(looks, 1);
});

test("stop() leaves no mark behind", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
    let looks = 0;
    const idle = new IdleMarks(MARKS, () => { looks++; });
    idle.arm();
    idle.stop();
    t.mock.timers.tick(HOUR);
    assert.equal(looks, 0);
});
