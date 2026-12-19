import * as assert from "node:assert/strict";
import { test } from "node:test";
import {
    chatModels, CLAUDE_DEFAULT_MODEL, defaultModel, MODELS, modelName, modelSetting, modelsFor, rememberModels, sameModel, settingProvider,
} from "../models";

test("a model goes by its name, whatever its spelling", () => {
    assert.equal(modelName("sonnet"), "Sonnet");
    assert.equal(modelName("opus[1m]"), "Opus");
    assert.equal(modelName(" Haiku "), "Haiku");
    assert.equal(modelName(""), "Sonnet", "an empty setting is Euterpe's default");
    assert.equal(modelName("claude-fable-5-1"), "claude-fable-5-1");
    assert.ok(sameModel("claude-opus-5-5[1m]", "claude-opus-5-5"));
    assert.ok(!sameModel("claude-opus-5-5", "claude-opus-5"));
    assert.ok(sameModel("", " "));
});

test("the picks are Claude Code's aliases, quickest first, with no [1m] suffix", () => {
    // Claude Code resolves an alias to the family's latest model, and refuses the [1m] suffix for an account without the 1M window.
    assert.deepEqual(MODELS.map((m) => m.id), ["haiku", "sonnet", "opus", "fable"]);
    assert.ok(MODELS.some((m) => m.id === CLAUDE_DEFAULT_MODEL), "the default is one of the picks");
});

test("off Claude, no picks kept here: an API's model is the writer's to name, by the API's own name for it", () => {
    assert.equal(modelsFor("claude"), MODELS);
    assert.deepEqual(modelsFor("openai"), []);
    assert.equal(defaultModel("claude"), CLAUDE_DEFAULT_MODEL);
    assert.equal(defaultModel("openai"), "", "no default on an API, OpenAI's included (on a plan, Euterpe picks among its models: planDefault)");
    assert.equal(modelName("gpt-6.1-sol", "openai"), "gpt-6.1-sol");
    assert.equal(modelName("llama3.3:70b", "openai"), "llama3.3:70b");
    assert.equal(modelName("", "openai"), "no model yet");
});

test("an API's list, as Euterpe offers it: the models it can talk with, newest first", () => {
    const day = (d: string) => Date.parse(d) / 1000;
    const openai = [
        { id: "gpt-4.1-mini", created: day("2025-04-14") },
        { id: "text-embedding-4-large", created: day("2026-03-01") },
        { id: "gpt-6.1-sol", created: day("2026-09-18") },
        { id: "gpt-image-2", created: day("2026-05-20") },
        { id: "gpt-6-astra", created: day("2026-06-02") },
        { id: "gpt-6-mini-tts", created: day("2026-07-01") },
        { id: "whisper-1", created: day("2023-02-27") },
        { id: "gpt-6-transcribe", created: day("2026-07-01") },
        { id: "omni-moderation-latest", created: day("2024-11-15") },
        { id: "gpt-realtime-2", created: day("2026-08-28") },
        { id: "gpt-6-audio", created: day("2026-08-28") },
        { id: "dall-e-3", created: day("2023-10-31") },
        { id: "sora-3", created: day("2026-10-01") },
        { id: "gpt-6-luna", created: day("2026-06-02") },
    ];
    assert.deepEqual(chatModels(openai), ["gpt-6.1-sol", "gpt-6-astra", "gpt-6-luna", "gpt-4.1-mini"]);
    // undated (a server on this computer, say): by name; what can't talk is left out whatever the provider calls it
    assert.deepEqual(chatModels([{ id: "qwen3-coder:30b" }, { id: "nomic-embed-text:latest" }, { id: "llama3.3:70b" }, { id: "embeddinggemma:300m" }]), ["llama3.3:70b", "qwen3-coder:30b"]);
    assert.deepEqual(chatModels([{ id: "meta-llama/llama-3.3-70b-instruct" }, { id: "google/gemini-3-flash-image" }, { id: "openai/gpt-6.1-sol" }]), ["meta-llama/llama-3.3-70b-instruct", "openai/gpt-6.1-sol"]);
    assert.deepEqual(chatModels([]), []);
});

test("GitHub Copilot's models are its own: no picks, no default, a setting of their own", () => {
    assert.deepEqual(modelsFor("copilot"), []);
    assert.equal(defaultModel("copilot"), "", "Euterpe picks among the models Copilot offers (copilotDefault)");
    assert.deepEqual(["claude", "openai", "copilot"].map((p) => modelSetting(p as "claude")), ["model", "openaiModel", "copilotModel"]);
});

test("Antigravity's models are its own too: \"\" is the one Antigravity starts on, and they go by the names it lists", () => {
    assert.deepEqual(modelsFor("antigravity"), []);
    assert.equal(defaultModel("antigravity"), "");
    assert.equal(modelSetting("antigravity"), "agyModel");
    for (const k of ["model", "openaiModel", "copilotModel", "agyModel"] as const) { assert.equal(modelSetting(settingProvider(k)), k); }
    assert.equal(modelName("", "antigravity"), "Antigravity's default");
    assert.equal(modelName("gemini-4-neon", "antigravity"), "gemini-4-neon");
    rememberModels("antigravity", [{ id: "gemini-4-neon", name: "Gemini 4 Neon" }]);
    assert.equal(modelName("Gemini-4-Neon", "antigravity"), "Gemini 4 Neon");
    assert.equal(modelName("gemini-4-neon", "copilot"), "gemini-4-neon", "each provider's own names");
});

test("Grok's models are its plan's: \"\" is Euterpe's pick there, and they go by the names xAI lists", () => {
    assert.deepEqual(modelsFor("grok"), []);
    assert.equal(defaultModel("grok"), "", "Euterpe picks among the models the plan offers (planDefault)");
    assert.equal(modelSetting("grok"), "grokModel");
    for (const k of ["model", "openaiModel", "copilotModel", "agyModel", "grokModel"] as const) { assert.equal(modelSetting(settingProvider(k)), k); }
    assert.equal(modelName("", "grok"), "Euterpe's pick");
    assert.equal(modelName("grok-test", "grok"), "grok-test");
    rememberModels("grok", [{ id: "grok-test", name: "Grok Test" }]);
    assert.equal(modelName("Grok-Test", "grok"), "Grok Test");
    assert.equal(modelName("grok-test", "openai"), "grok-test", "each provider's own names");
});
