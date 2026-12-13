import * as assert from "node:assert/strict";
import { test } from "node:test";
import { buildMindEnv } from "../claudeMind";
import { CONTEXT_MARGIN, CONTEXT_MAX, CONTEXT_MIN, CONTEXT_STEP, contextFor, contextLabel, contextWithin, DEFAULT_CONTEXT, defaultContext } from "../reading";

test("a context size is a whole number of tokens in the range, anything else is the default", () => {
    assert.equal(contextFor(500_000), 500_000);
    assert.equal(contextFor(370_000), 370_000);
    assert.equal(contextFor(CONTEXT_MIN), CONTEXT_MIN);
    assert.equal(contextFor(CONTEXT_MAX), CONTEXT_MAX);
    assert.equal(contextFor(CONTEXT_MIN - 1), DEFAULT_CONTEXT);
    assert.equal(contextFor(CONTEXT_MAX + 1), DEFAULT_CONTEXT);
    assert.equal(contextFor(250_000.5), DEFAULT_CONTEXT);
    assert.equal(contextFor("250000"), DEFAULT_CONTEXT);
    assert.equal(contextFor(undefined), DEFAULT_CONTEXT);
    // (the slider's steps land on the ends and the default)
    for (const v of [CONTEXT_MIN, DEFAULT_CONTEXT, CONTEXT_MAX]) { assert.equal((v - CONTEXT_MIN) % CONTEXT_STEP, 0, String(v)); }
});

test("none set, the size is the default, or clear of where the model costs more", () => {
    assert.equal(contextFor(undefined, 160_000), 160_000);
    assert.equal(contextFor(300_000, 160_000), 300_000, "a size set wins");
    assert.equal(defaultContext(), DEFAULT_CONTEXT);
    assert.equal(defaultContext(200_000), 160_000, "Grok 4.7: 2x past 200K, less the summary's room, a step at a time");
    assert.equal(defaultContext(272_000), 230_000, "GPT-6.1 Sol: 2x past 272K");
    assert.equal(defaultContext(100_000), CONTEXT_MIN, "Claude Haiku 5.5: 5x past 100K, and the least is 100K");
    assert.equal(defaultContext(400_000), DEFAULT_CONTEXT, "far past the default: the default");
});

test("a context size stays within the model's window, with room for the summary", () => {
    assert.equal(contextWithin(250_000, 0), 250_000, "a window nobody told is no limit");
    assert.equal(contextWithin(250_000, 921_793), 250_000);
    assert.equal(contextWithin(1_000_000, 921_793), 921_793 - CONTEXT_MARGIN);
    assert.equal(contextWithin(250_000, 127_790), 127_790 - CONTEXT_MARGIN);
    assert.equal(contextWithin(250_000, 12_078), 6_039, "never under half a small window");
});

test("a context size reads as the settings show it", () => {
    assert.deepEqual([100_000, 250_000, 370_000, 1_000_000].map(contextLabel), ["100K", "250K", "370K", "1M"]);
    assert.equal(contextLabel(871_793), "872K");
    assert.equal(contextLabel(1_500_000), "1.5M");
});

test("the context size reaches the mind's environment", () => {
    assert.equal(buildMindEnv({}, "", 100_000).CLAUDE_CODE_AUTO_COMPACT_WINDOW, "100000");
    assert.equal(buildMindEnv({}, "").CLAUDE_CODE_AUTO_COMPACT_WINDOW, String(DEFAULT_CONTEXT));
});
