// Who Euterpe's mind runs on (euterpe.provider): Claude, through Claude Code and the writer's own
// Claude login; an OpenAI-compatible API: the writer's ChatGPT plan (Sign in with ChatGPT,
// chatgpt.ts), OpenAI's API, or another provider's, with the writer's own key; the models the
// writer's GitHub Copilot plan offers in VS Code (copilot.ts); Antigravity, through its CLI and the
// writer's own sign-in there (agyMind.ts); or the writer's Grok plan, through xAI's service for
// coding agents (Sign in with Grok, grok.ts): an OpenAI-compatible API too, but few writers know
// that, so it's a mind of its own. Claude Code is how a Claude subscription may be used at all, and
// the Antigravity CLI how a Google AI plan may; OpenAI lets open-source apps use a ChatGPT plan
// through its public API, and xAI some apps a Grok plan through its service; an API needs no
// program in between, and VS Code lends Copilot's models to extensions, so those minds run in the
// extension (openaiMind.ts). vscode-free, for the tests.

export const PROVIDERS = ["claude", "openai", "copilot", "antigravity", "grok"] as const;
export type Provider = typeof PROVIDERS[number];

/** The setting's provider; anything else is GitHub Copilot, the default (a writer who set none is asked first: extension.ts, mindChosen). */
export function providerFor(setting: unknown): Provider {
    return (PROVIDERS as readonly unknown[]).includes(setting) ? setting as Provider : "copilot";
}

/** What the writer calls the program or service a provider's mind runs through, in messages. */
export function providerName(provider: Provider): string {
    return { claude: "Claude Code", openai: "OpenAI", copilot: "GitHub Copilot", antigravity: "Antigravity", grok: "Grok" }[provider];
}

/** What the panel offers a writer who hasn't picked what Euterpe thinks with yet, in the settings window's order. */
export const MINDS: readonly { id: Provider; name: string; detail: string }[] = [
    { id: "claude", name: "Claude", detail: "Through Claude Code" },
    { id: "openai", name: "OpenAI & others", detail: "Through your ChatGPT plan, or any API" },
    { id: "copilot", name: "GitHub Copilot", detail: "Through VS Code" },
    { id: "antigravity", name: "Gemini", detail: "Through Antigravity" },
    { id: "grok", name: "Grok", detail: "Through your SuperGrok or X Premium plan" },
];

export const OPENAI_BASE_URL = "https://api.openai.com/v1";
/** xAI's service for Grok plans (grok.ts GROK_BASE_URL). */
export const GROK_BASE_URL = "https://cli-chat-proxy.grok.com/v1";

/** A subscription the writer signs in to rather than giving a key: their ChatGPT plan, or their Grok plan. */
export type Plan = "chatgpt" | "grok";

/** Who's signed in to a plan: the account (what its models are listed for), and its address. */
export interface PlanLogin {
    account: string;
    email?: string;
}

/** What the writer calls a plan, in messages: "ChatGPT", "Grok". */
export function planName(plan: Plan): string {
    return plan === "grok" ? "Grok" : "ChatGPT";
}

/** What the writer hears when a plan's sign-in ends, whatever ended it. */
export function signInExpired(plan: Plan): string {
    return `Your ${planName(plan)} sign-in expired: sign in again.`;
}

/** An OpenAI-compatible API: as euterpe.openaiBaseUrl names it, or xAI's service for Grok plans (GROK_ENDPOINT). */
export interface Endpoint {
    /** The API's base URL, as the SDK takes it. */
    baseURL: string;
    /** scheme://host[:port]: what an API key belongs to (a key is only ever sent where it was given for). */
    origin: string;
    /** OpenAI's own API, with an API key. */
    openai: boolean;
    /**
     * The writer's plan, signed in to rather than with a key, on the models it offers: ChatGPT's
     * (OpenAI's API too), or Grok's (the Grok mind's). Null: an API, with a key.
     */
    plan: Plan | null;
    /** A server on this computer, which needs no key. */
    local: boolean;
    /** How the writer knows it: "ChatGPT", "OpenAI API", "OpenRouter", "Ollama", or the host; "Grok". */
    name: string;
}

/** The Grok mind's API: xAI's service for Grok plans, signed in to with the writer's xAI account. */
export const GROK_ENDPOINT: Endpoint = Object.freeze({ baseURL: GROK_BASE_URL, origin: new URL(GROK_BASE_URL).origin, openai: false, plan: "grok", local: false, name: "Grok" });

/**
 * Providers the settings window offers in one click; any other OpenAI-compatible address works too.
 * The ChatGPT plan is the setting's default (""): it has no address of its own, being OpenAI's API
 * too.
 */
export const PRESETS = [
    { id: "chatgpt", name: "ChatGPT", url: "", detail: "Your ChatGPT plan (Plus or Pro): sign in, no API key" },
    { id: "openai", name: "OpenAI API", url: OPENAI_BASE_URL, detail: "GPT models, billed to your OpenAI API key" },
    { id: "openrouter", name: "OpenRouter", url: "https://openrouter.ai/api/v1", detail: "Hundreds of models from many labs, with one key" },
    { id: "ollama", name: "Ollama", url: "http://localhost:11434/v1", detail: "Models on this computer, no key needed" },
    { id: "lmstudio", name: "LM Studio", url: "http://localhost:1234/v1", detail: "Models on this computer, no key needed" },
] as const;

/** euterpe.openaiBaseUrl, understood ("" = the ChatGPT plan). Throws when it isn't an http(s) URL. */
export function endpointFor(setting: string | undefined): Endpoint {
    const raw = (setting ?? "").trim();
    if (!raw) {
        return { baseURL: OPENAI_BASE_URL, origin: new URL(OPENAI_BASE_URL).origin, openai: false, plan: "chatgpt", local: false, name: "ChatGPT" };
    }
    let url: URL;
    try {
        url = new URL(raw);
    } catch {
        throw new Error(`euterpe.openaiBaseUrl is "${raw}", which isn't a web address (it should look like ${OPENAI_BASE_URL}).`);
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
        throw new Error(`euterpe.openaiBaseUrl is "${raw}": an http or https address, please.`);
    }
    const baseURL = url.href.replace(/\/+$/, "");
    const local = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/i.test(url.hostname);
    const openai = url.origin === "https://api.openai.com";
    const preset = PRESETS.find((p) => p.url && new URL(p.url).origin === url.origin);
    return { baseURL, origin: url.origin, openai, plan: null, local, name: preset?.name ?? url.host };
}

/** Where an endpoint's key is kept, in VS Code's secret storage: one key per origin. */
export function secretName(origin: string): string {
    return `euterpe.apiKey:${origin}`;
}

/** Where the ChatGPT sign-in is kept, in VS Code's secret storage. */
export const CHATGPT_SECRET = "euterpe.chatgpt.login";
/** Where the Grok sign-in is kept, in VS Code's secret storage. */
export const GROK_SECRET = "euterpe.grok.login";

/** Where a plan's sign-in is kept. */
export function planSecret(plan: Plan): string {
    return plan === "grok" ? GROK_SECRET : CHATGPT_SECRET;
}
