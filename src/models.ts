// The models Euterpe offers to think with (Choose Model, the settings window), and how the writer
// knows them.

import { Provider } from "./providers";

export interface ModelChoice {
    /** What claude --model, or the API, gets. */
    id: string;
    name: string;
    detail: string;
}

/**
 * Euterpe's picks on Claude; any other model Claude Code knows works too (euterpe.model). Aliases,
 * which Claude Code resolves to the family's latest model: no version to keep up to date. No [1m]
 * suffix, which Claude Code refuses for an account without the 1M-token window.
 */
export const MODELS: readonly ModelChoice[] = [
    { id: "haiku", name: "Haiku", detail: "The quickest and cheapest: light company" },
    { id: "sonnet", name: "Sonnet", detail: "Quick, and thoughtful enough for most writing. Euterpe's default" },
    { id: "opus", name: "Opus", detail: "A more thoughtful reader and writer, slower and pricier" },
    { id: "fable", name: "Fable", detail: "The most thoughtful of all, and by far the most expensive" },
];
export const CLAUDE_DEFAULT_MODEL = "sonnet";

/**
 * The picks for a provider: Claude's. Every other provider's are the ones it offers, listed then (a
 * plan's, ChatGPT's or Grok's, an API's, GitHub Copilot's, Antigravity's): new models come out too often for a
 * list kept here.
 */
export function modelsFor(provider: Provider): readonly ModelChoice[] {
    return provider === "claude" ? MODELS : [];
}

/**
 * Not a model to talk with, as its name says: one made for embeddings, images or video, speech or
 * transcription, moderation, or live audio. (OpenAI's API lists them among its chat models.)
 */
const NOT_FOR_TALK = /(^|[-_./:])(embed\w*|image|imagen|dall-e|sora|veo|tts|speech|whisper|transcribe|moderation|realtime|audio)(?=$|[-_./:\d])/i;

/** The models an API lists that Euterpe can talk with: newest first where the API dates them (`created`), else by name. */
export function chatModels(listed: readonly { id: string; created?: number }[]): string[] {
    return listed
        .filter((m) => !NOT_FOR_TALK.test(m.id))
        .sort((a, b) => (b.created ?? 0) - (a.created ?? 0) || a.id.localeCompare(b.id))
        .map((m) => m.id);
}

export type ModelSetting = "model" | "openaiModel" | "copilotModel" | "agyModel" | "grokModel";

/** The setting that holds a provider's model. */
export function modelSetting(provider: Provider): ModelSetting {
    return ({ claude: "model", openai: "openaiModel", copilot: "copilotModel", antigravity: "agyModel", grok: "grokModel" } as const)[provider];
}

/** The provider whose model a setting holds. */
export function settingProvider(key: ModelSetting): Provider {
    return ({ model: "claude", openaiModel: "openai", copilotModel: "copilot", agyModel: "antigravity", grokModel: "grok" } as const)[key];
}

/**
 * The model a session starts on when the setting is empty: Euterpe's default on Claude. On an API,
 * OpenAI's or another, none: the writer names one. (On a plan, ChatGPT's or Grok's, or GitHub Copilot, Euterpe
 * picks among the models it offers: planDefault, copilotDefault. On Antigravity, "" is the model the
 * writer chose in Antigravity.)
 */
export function defaultModel(provider: Provider): string {
    return provider === "claude" ? CLAUDE_DEFAULT_MODEL : "";
}

/** What Antigravity's "" is, to the writer. */
export const AGY_DEFAULT_NAME = "Antigravity's default";

/** The models GitHub Copilot, Antigravity and a Grok plan offer, by id, as they named them when they last listed them. */
type Listing = "copilot" | "antigravity" | "grok";
const listedNames: Record<Listing, Map<string, string>> = { copilot: new Map(), antigravity: new Map(), grok: new Map() };
const listing = (provider: Provider): provider is Listing => provider === "copilot" || provider === "antigravity" || provider === "grok";

/** What GitHub Copilot, Antigravity or xAI calls its models (copilot.ts, agyCli.ts, grok.ts list them): for the names shown later. */
export function rememberModels(provider: Listing, models: readonly { id: string; name: string }[]): void {
    for (const m of models) { listedNames[provider].set(m.id.toLowerCase(), m.name); }
}

/** What GitHub Copilot calls its models: for the names shown later. */
export function rememberCopilotModels(models: readonly { id: string; name: string }[]): void {
    rememberModels("copilot", models);
}

/** The same model, whatever the case, and with or without the [1m] suffix. */
export function sameModel(a: string, b: string): boolean {
    const base = (m: string) => m.trim().toLowerCase().replace(/\[1m\]$/, "");
    return base(a) === base(b);
}

/** A model as the writer knows it: "Sonnet", Euterpe's default for "" on Claude, else its name for the API. */
export function modelName(id: string, provider: Provider = "claude"): string {
    if (!id.trim()) {
        return provider === "claude" ? modelName(CLAUDE_DEFAULT_MODEL) : provider === "copilot" || provider === "grok" ? "Euterpe's pick" : provider === "antigravity" ? AGY_DEFAULT_NAME : "no model yet";
    }
    if (listing(provider)) { return listedNames[provider].get(id.trim().toLowerCase()) ?? id.trim(); }
    return modelsFor(provider).find((m) => sameModel(m.id, id))?.name ?? id.trim();
}
