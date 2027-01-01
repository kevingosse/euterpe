import * as assert from "node:assert/strict";
import { test } from "node:test";
import {
    CHATGPT_SECRET, endpointFor, GROK_BASE_URL, GROK_ENDPOINT, GROK_SECRET, MINDS, OPENAI_BASE_URL, planName, planSecret, PRESETS, providerFor, providerName, PROVIDERS, secretName, signInExpired,
} from "../providers";

test("the panel offers every provider, in the settings' order", () => {
    assert.deepEqual(MINDS.map((m) => m.id), [...PROVIDERS]);
    for (const m of MINDS) { assert.ok(m.name && m.detail); }
});

test("the provider is GitHub Copilot unless the setting says claude, openai, antigravity or grok", () => {
    assert.equal(providerFor("openai"), "openai");
    assert.equal(providerFor("copilot"), "copilot");
    assert.equal(providerFor("antigravity"), "antigravity");
    assert.equal(providerFor("grok"), "grok");
    assert.equal(providerFor("claude"), "claude");
    for (const v of ["", undefined, "gemini", "xai", "toString", 3]) { assert.equal(providerFor(v), "copilot", String(v)); }
    assert.deepEqual(PROVIDERS.map(providerName), ["Claude Code", "OpenAI", "GitHub Copilot", "Antigravity", "Grok"]);
});

test("an empty address is the ChatGPT plan: OpenAI's API, signed in rather than keyed", () => {
    const e = endpointFor("");
    assert.deepEqual(e, { baseURL: OPENAI_BASE_URL, origin: "https://api.openai.com", openai: false, plan: "chatgpt", local: false, name: "ChatGPT" });
    assert.deepEqual(endpointFor(undefined), e);
    assert.deepEqual(endpointFor("  "), e);
    assert.deepEqual(endpointFor(PRESETS[0].url), e);
    assert.equal(endpointFor(OPENAI_BASE_URL).plan, null, "OpenAI's API by its address: a key");
});

test("the Grok mind is on xAI's service for Grok plans, signed in; under OpenAI and others, xAI is an API like any other", () => {
    assert.deepEqual({ ...GROK_ENDPOINT }, { baseURL: GROK_BASE_URL, origin: "https://cli-chat-proxy.grok.com", openai: false, plan: "grok", local: false, name: "Grok" });
    assert.ok(Object.isFrozen(GROK_ENDPOINT), "one for every session");
    assert.ok(!PRESETS.some((p) => /grok|x\.ai/i.test(`${p.id} ${p.url}`)), "Grok is a mind of its own, not a provider under OpenAI and others");
    // (an address is a key's, xAI's public API included)
    assert.equal(endpointFor("https://api.x.ai/v1").plan, null);
    assert.equal(endpointFor(GROK_BASE_URL).plan, null);
});

test("each plan has its name, its words for a sign-in that ended, and its own place in the secret storage", () => {
    assert.deepEqual([planName("chatgpt"), planName("grok")], ["ChatGPT", "Grok"]);
    assert.equal(signInExpired("grok"), "Your Grok sign-in expired: sign in again.");
    assert.equal(signInExpired("chatgpt"), "Your ChatGPT sign-in expired: sign in again.");
    assert.deepEqual([planSecret("chatgpt"), planSecret("grok")], [CHATGPT_SECRET, GROK_SECRET]);
    assert.notEqual(CHATGPT_SECRET, GROK_SECRET);
});

test("OpenAI's own API, at its own origin only", () => {
    assert.deepEqual(endpointFor(OPENAI_BASE_URL), { baseURL: OPENAI_BASE_URL, origin: "https://api.openai.com", openai: true, plan: null, local: false, name: "OpenAI API" });
    assert.ok(!endpointFor("https://api.openai.com.evil.example/v1").openai);
});

test("other APIs: named when they're a preset, local when on this computer, trailing slashes dropped", () => {
    const router = endpointFor(" https://openrouter.ai/api/v1/ ");
    assert.equal(router.baseURL, "https://openrouter.ai/api/v1");
    assert.equal(router.name, "OpenRouter");
    assert.ok(!router.openai && !router.local && !router.plan);
    const ollama = endpointFor("http://localhost:11434/v1");
    assert.equal(ollama.name, "Ollama");
    assert.ok(ollama.local);
    assert.ok(endpointFor("http://127.0.0.1:8080/v1").local);
    assert.ok(endpointFor("http://[::1]:8080/v1").local);
    assert.equal(endpointFor("https://my-gateway.example.com/openai/v1").name, "my-gateway.example.com");
    for (const p of PRESETS) { assert.equal(endpointFor(p.url).name, p.name); }
});

test("an address that isn't one is refused, saying why", () => {
    assert.throws(() => endpointFor("openrouter.ai"), /isn't a web address/);
    assert.throws(() => endpointFor("file:///etc/passwd"), /http or https/);
});

test("a key belongs to one origin", () => {
    assert.equal(secretName(endpointFor("https://openrouter.ai/api/v1").origin), "euterpe.apiKey:https://openrouter.ai");
    assert.notEqual(secretName(endpointFor(OPENAI_BASE_URL).origin), secretName(endpointFor("https://api.openai.com.evil.example/v1").origin));
});
