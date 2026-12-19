import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { endpointFor, GROK_ENDPOINT } from "../providers";
import { CONTEXT_MAX, CONTEXT_MIN } from "../reading";
import { ApiView, AVATAR_SCALES, checkSetting, EFFORTS, MACHINE_SETTINGS, modelProblem, modelViews, OUTSIDE_WINDOW, SETTINGS } from "../settingsModel";

// The settings package.json contributes, by key (without "euterpe."), across its sections.
const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "package.json"), "utf8"));
const contributed: Record<string, any> = {};
for (const section of manifest.contributes.configuration) {
    for (const [key, schema] of Object.entries(section.properties)) {
        const k = key.replace(/^euterpe\./, "");
        if (!(OUTSIDE_WINDOW as readonly string[]).includes(k)) { contributed[k] = schema; }
    }
}

test("the settings window covers every setting but the ones it leaves to VS Code, and only those", () => {
    assert.deepEqual(Object.keys(SETTINGS).sort(), Object.keys(contributed).sort());
});

test("the paths and the API's address are exactly the machine settings, which a workspace can't set", () => {
    const machine = Object.keys(contributed).filter((k) => contributed[k].scope === "machine");
    assert.deepEqual([...MACHINE_SETTINGS].sort(), machine.sort());
});

test("the window's choices are package.json's", () => {
    assert.deepEqual([...EFFORTS], contributed.effort.enum);
    assert.deepEqual([...AVATAR_SCALES], contributed.avatarScale.enum);
    assert.equal(contributed.contextSize.minimum, CONTEXT_MIN);
    assert.equal(contributed.contextSize.maximum, CONTEXT_MAX);
    // each default is one the window accepts
    for (const [key, schema] of Object.entries(contributed)) {
        assert.deepEqual(checkSetting(key, schema.default), { key, value: schema.default }, key);
    }
});

test("choices are checked before they become settings", () => {
    assert.deepEqual(checkSetting("persona", "warm"), { key: "persona", value: "warm" });
    assert.equal(checkSetting("persona", "../warm"), null);
    assert.equal(checkSetting("mascot", "sub/boo"), null);
    assert.deepEqual(checkSetting("avatarScale", 1), { key: "avatarScale", value: 1 });
    assert.equal(checkSetting("avatarScale", 0), null);
    assert.equal(checkSetting("avatarScale", 7), null);
    assert.equal(checkSetting("avatarScale", "4"), null);
    assert.equal(checkSetting("effort", "extreme"), null);
    assert.equal(checkSetting("effort", "max"), null);
    assert.equal(checkSetting("effort", ""), null);
    assert.deepEqual(checkSetting("contextSize", 500_000), { key: "contextSize", value: 500_000 });
    assert.deepEqual(checkSetting("contextSize", 370_000), { key: "contextSize", value: 370_000 });
    assert.equal(checkSetting("contextSize", 50_000), null);
    assert.equal(checkSetting("contextSize", 2_000_000), null);
    assert.equal(checkSetting("contextSize", "250000"), null);
    assert.deepEqual(checkSetting("contextSize", "default"), { key: "contextSize", value: "default" }, "none set: the model's default");
    assert.equal(checkSetting("followActiveEditor", "true"), null);
    assert.deepEqual(checkSetting("debugMind", false), { key: "debugMind", value: false });
    // (a colour in capitals, as the default is spelled: the default isn't written to the settings)
    assert.deepEqual(checkSetting("accentColor", "#5b9bd5"), { key: "accentColor", value: "#5B9BD5" });
    assert.equal(checkSetting("accentColor", "5b9bd5"), null);
    assert.equal(checkSetting("accentColor", "#5b9"), null);
    assert.equal(checkSetting("accentColor", "blue"), null);
});

test("a model is one word Claude Code resolves", () => {
    for (const m of ["claude-sonnet-5-5", "claude-opus-5-5[1m]", "arn:aws:bedrock:us-east-1:123456789012:inference-profile/x", ""]) {
        assert.deepEqual(checkSetting("model", m), { key: "model", value: m }, m);
    }
    assert.deepEqual(checkSetting("model", " claude-sonnet-5-5 "), { key: "model", value: "claude-sonnet-5-5" });
    assert.equal(checkSetting("model", "claude sonnet"), null);
    assert.equal(checkSetting("model", "x".repeat(201)), null);
});

test("a path is one line, trimmed", () => {
    assert.deepEqual(checkSetting("homeDir", "  ~/Sync/euterpe  "), { key: "homeDir", value: "~/Sync/euterpe" });
    assert.equal(checkSetting("claudePath", "C:\\claude.exe\n--dangerous"), null);
    assert.equal(checkSetting("claudeConfigDir", "x".repeat(1025)), null);
    assert.equal(checkSetting("homeDir", 5), null);
});

test("only Euterpe's own settings can be set", () => {
    for (const key of ["claudeArgs", "__proto__", "constructor", "toString", 3, null]) {
        assert.equal(checkSetting(key, "x"), null, String(key));
    }
});

test("the models offered: Euterpe's picks, and the current one", () => {
    const ids = (current: string) => modelViews(current).map((m) => m.id);
    assert.deepEqual(ids(""), ["haiku", "sonnet", "opus", "fable"]);
    assert.deepEqual(ids("sonnet[1m]"), ["haiku", "sonnet", "opus", "fable"]);
    assert.deepEqual(ids("claude-opus-5"), ["haiku", "sonnet", "opus", "fable", "claude-opus-5"]);
});

test("the provider, the API's address and its model are checked too", () => {
    assert.deepEqual(checkSetting("provider", "openai"), { key: "provider", value: "openai" });
    assert.equal(checkSetting("provider", "gemini"), null);
    assert.deepEqual(checkSetting("openaiBaseUrl", " https://openrouter.ai/api/v1 "), { key: "openaiBaseUrl", value: "https://openrouter.ai/api/v1" });
    assert.deepEqual(checkSetting("openaiBaseUrl", ""), { key: "openaiBaseUrl", value: "" });
    for (const bad of ["openrouter.ai", "file:///etc", "javascript:alert(1)", "https://x.y/\nhttps://evil", 5]) { assert.equal(checkSetting("openaiBaseUrl", bad), null, String(bad)); }
    assert.deepEqual(checkSetting("openaiModel", "meta-llama/llama-3.3-70b-instruct:free"), { key: "openaiModel", value: "meta-llama/llama-3.3-70b-instruct:free" });
    assert.equal(checkSetting("openaiModel", "gpt 5"), null);
});

test("the models offered on an API, OpenAI's or another: only the one named (its list is for the field that names one)", () => {
    const ids = (current: string) => modelViews(current, "openai").map((m) => m.id);
    assert.deepEqual(ids(""), []);
    assert.deepEqual(ids("gpt-6.1-sol"), ["gpt-6.1-sol"]);
    assert.deepEqual(ids("qwen3-coder:30b"), ["qwen3-coder:30b"]);
    assert.equal(modelViews("gpt-6.1-sol", "openai")[0].detail, "The model you named");
    assert.equal(modelViews("claude-opus-5").at(-1)?.detail, "A model you named", "on Claude, one among Euterpe's picks");
});

test("on GitHub Copilot: the models it offers, and the one named if it's none of them", () => {
    assert.deepEqual(checkSetting("provider", "copilot"), { key: "provider", value: "copilot" });
    assert.deepEqual(checkSetting("copilotModel", "claude-sonnet-4.5"), { key: "copilotModel", value: "claude-sonnet-4.5" });
    assert.equal(checkSetting("copilotModel", "claude sonnet"), null);
    const offered = [{ id: "gpt-6.1-sol", name: "GPT-6.1 Sol", detail: "" }];
    assert.deepEqual(modelViews("", "copilot", offered).map((m) => m.id), ["gpt-6.1-sol"]);
    assert.deepEqual(modelViews("gone-model", "copilot", offered).map((m) => m.id), ["gpt-6.1-sol", "gone-model"]);
    assert.deepEqual(modelViews("", "copilot").map((m) => m.id), []);
    assert.equal(modelViews("gone-model", "copilot", offered).at(-1)?.detail, "GitHub Copilot doesn't offer it here");
    assert.equal(modelViews("gone-model", "copilot", []).at(-1)?.detail, "GitHub Copilot doesn't offer it here", "signed out");
    assert.equal(modelViews("claude-sonnet-4.5", "copilot").at(-1)?.detail, "", "its models not listed yet: no word on whether it offers it");
});

test("Grok is a mind of its own, with a model setting of its own", () => {
    assert.deepEqual(checkSetting("provider", "grok"), { key: "provider", value: "grok" });
    assert.deepEqual(checkSetting("grokModel", " grok-test "), { key: "grokModel", value: "grok-test" });
    assert.deepEqual(checkSetting("grokModel", ""), { key: "grokModel", value: "" });
});

test("on Antigravity: its default, the models it offers, and the one named if it's none of them", () => {
    assert.deepEqual(checkSetting("provider", "antigravity"), { key: "provider", value: "antigravity" });
    assert.deepEqual(checkSetting("agyModel", "gemini-4-neon"), { key: "agyModel", value: "gemini-4-neon" });
    assert.deepEqual(checkSetting("agyModel", ""), { key: "agyModel", value: "" });
    assert.deepEqual(checkSetting("agyPath", " ~/.local/bin/agy "), { key: "agyPath", value: "~/.local/bin/agy" });
    const offered = [{ id: "", name: "Antigravity's default", detail: "" }, { id: "gemini-4-neon", name: "Gemini 4 Neon", detail: "" }];
    assert.deepEqual(modelViews("", "antigravity", offered).map((m) => m.id), ["", "gemini-4-neon"]);
    assert.deepEqual(modelViews("gemini-9", "antigravity", offered).at(-1), { id: "gemini-9", name: "gemini-9", detail: "Antigravity doesn't offer it here" });
    const view: ApiView = { value: "", endpoint: endpointFor(""), key: "missing" };
    assert.match(modelProblem("antigravity", "gemini-9", view, offered) ?? "", /^Antigravity doesn't offer the model gemini-9 here/);
    assert.equal(modelProblem("antigravity", "", view, offered), undefined);
    assert.equal(modelProblem("antigravity", "gemini-9", view, []), undefined, "not listed: the CLI's own problem");
});

test("what keeps a session from starting on the model as set, for the window to show", () => {
    const view = (url: string, more: Partial<ApiView> = {}): ApiView => ({ value: url, endpoint: endpointFor(url), key: "set", ...more });
    const offered = [{ id: "auto", name: "Auto", detail: "" }, { id: "gpt-5-mini", name: "GPT-5 mini", detail: "" }];
    // GitHub Copilot: a model it doesn't offer; Euterpe's pick (empty) or one it offers is fine, and no models is Copilot's own problem.
    assert.match(modelProblem("copilot", "claude-opus-9", view(""), offered) ?? "", /doesn't offer the model claude-opus-9/);
    assert.equal(modelProblem("copilot", "", view(""), offered), undefined);
    assert.equal(modelProblem("copilot", "GPT-5-mini", view(""), offered), undefined);
    assert.equal(modelProblem("copilot", "claude-opus-9", view(""), []), undefined);
    // An API has no default, OpenAI's included: it needs a model named.
    assert.match(modelProblem("openai", "", view("https://openrouter.ai/api/v1")) ?? "", /OpenRouter has no default/);
    assert.equal(modelProblem("openai", "meta-llama/llama-3.3-70b-instruct", view("https://openrouter.ai/api/v1")), undefined);
    assert.match(modelProblem("openai", "", view("https://api.openai.com/v1")) ?? "", /OpenAI API has no default/);
    assert.equal(modelProblem("openai", "gpt-6.1-sol", view("https://api.openai.com/v1")), undefined);
    // A ChatGPT plan that answered with no models; not before a sign-in, nor when the list failed (it says so itself).
    assert.match(modelProblem("openai", "", view("", { account: { email: "w@example.com" } }), []) ?? "", /offers Euterpe no models/);
    assert.equal(modelProblem("openai", "", view("", { account: null }), undefined), undefined);
    assert.equal(modelProblem("openai", "", view("", { account: {}, modelsProblem: "OpenAI didn't answer." }), []), undefined);
    // On Grok, its plan the same, in its own name; an empty setting is Euterpe's pick there too.
    const grok = (more: Partial<ApiView>): ApiView => ({ value: "", endpoint: GROK_ENDPOINT, key: "missing", ...more });
    assert.equal(modelProblem("grok", "", grok({ account: { email: "w@example.com" } }), []), "Your Grok plan offers Euterpe no models.");
    assert.equal(modelProblem("grok", "", grok({ account: null }), undefined), undefined);
    assert.equal(modelProblem("grok", "", grok({ account: {} }), [{ id: "grok-test", name: "Grok Test", detail: "" }]), undefined);
    // Claude: Claude Code knows its models.
    assert.equal(modelProblem("claude", "", view("")), undefined);
});
