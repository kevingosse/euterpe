// The settings window's model: what it shows of Euterpe's settings (settingsPanel.ts gathers it,
// settings/settings.js draws it), and what it takes back. Every value from the window is checked
// here before it becomes a setting. vscode-free, for the tests.

import type { RuntimeStatus } from "./avatarRuntime";
import { isMascotId, Mascot } from "./mascots";
import { modelName, modelsFor, sameModel } from "./models";
import { isPersonaId, Persona } from "./personas";
import { Endpoint, planName, PROVIDERS, Provider } from "./providers";
import { isContextSize } from "./reading";
import type { StartedWith } from "./session";

/** The efforts Euterpe offers, of those claude --effort and the APIs take, as package.json lists them. */
export const EFFORTS = ["low", "medium", "high", "xhigh"] as const;
/** Avatar sizes: screen pixels per art pixel. */
export const AVATAR_SCALES = [1, 2, 3, 4, 5, 6] as const;
/** The settings that are paths on this computer (machine-scoped: the writer's own settings only). */
export const PATH_SETTINGS = ["homeDir", "claudeConfigDir", "claudePath", "agyPath"] as const;
export type PathSetting = typeof PATH_SETTINGS[number];
/** Settings the window leaves to VS Code's settings page: an Electron of the writer's own, instead of Euterpe's. */
export const OUTSIDE_WINDOW = ["electronPath"] as const;
/** Settings only the writer's own settings hold: the paths, and where the API key and the writing go. */
export const MACHINE_SETTINGS = [...PATH_SETTINGS, "openaiBaseUrl"] as const;

const oneOf = <T>(list: readonly T[]) => (v: unknown): T | null => (list.includes(v as T) ? v as T : null);
const bool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);
/** A path as typed: trimmed, one line, not absurdly long ("" = the default). */
const pathValue = (v: unknown): string | null => {
    if (typeof v !== "string") { return null; }
    const s = v.trim();
    return s.length <= 1024 && !/[\u0000-\u001f]/.test(s) ? s : null;
};

/** A model name: one word, no spaces (claude-sonnet-5-5, a Bedrock ARN, gpt-6.1-sol, meta-llama/llama-3.3-70b:free…). */
const modelValue = (v: unknown): string | null => {
    if (typeof v !== "string") { return null; }
    const s = v.trim();
    return s.length <= 200 && !/[\s\u0000-\u001f]/.test(s) ? s : null;
};
/** Euterpe's colour when none is set: her icon's papyrus (as package.json and overlay/renderer/accent.js have it). */
export const ACCENT_DEFAULT = "#D1B06E";
/** A colour, #RRGGBB, kept in capitals (the default's spelling: a default isn't written to the settings). */
export const colorValue = (v: unknown): string | null => {
    const s = typeof v === "string" ? v.trim() : "";
    return /^#[0-9a-f]{6}$/i.test(s) ? s.toUpperCase() : null;
};
/** An API's base URL: http(s), one line ("" = OpenAI's). */
const urlValue = (v: unknown): string | null => {
    const s = pathValue(v);
    if (s === null || s === "") { return s; }
    try { return /^https?:$/.test(new URL(s).protocol) && s.length <= 500 ? s : null; } catch { return null; }
};

/** What each setting (euterpe.<key>) takes from the window: the value to store, or null when it isn't one. */
export const SETTINGS = {
    persona: (v: unknown) => (typeof v === "string" && isPersonaId(v) ? v : null),
    mascot: (v: unknown) => (typeof v === "string" && isMascotId(v) ? v : null),
    avatarScale: oneOf(AVATAR_SCALES as readonly number[]),
    accentColor: colorValue,
    stayInWindow: bool,
    provider: oneOf(PROVIDERS as readonly string[]),
    model: modelValue,
    openaiModel: modelValue,
    openaiBaseUrl: urlValue,
    copilotModel: modelValue,
    agyModel: modelValue,
    grokModel: modelValue,
    effort: oneOf(EFFORTS as readonly string[]),
    // ("default": none set, so the size follows the model)
    contextSize: (v: unknown) => (isContextSize(v) || v === "default" ? v : null),
    followActiveEditor: bool,
    debugMind: bool,
    homeDir: pathValue,
    claudeConfigDir: pathValue,
    claudePath: pathValue,
    agyPath: pathValue,
} satisfies Record<string, (v: unknown) => string | number | boolean | null>;

export type SettingKey = keyof typeof SETTINGS;
export type SettingValue = string | number | boolean;

export function isSettingKey(key: unknown): key is SettingKey {
    return typeof key === "string" && Object.prototype.hasOwnProperty.call(SETTINGS, key);
}

/** The value to store for `key`, or null if the window sent something that isn't one. */
export function checkSetting(key: unknown, value: unknown): { key: SettingKey; value: SettingValue } | null {
    if (!isSettingKey(key)) { return null; }
    const v = SETTINGS[key](value);
    return v === null ? null : { key, value: v };
}

// ---------- what the window shows ----------

export interface PersonaView {
    id: string;
    name: string;
    description: string;
    /** The persona's own words, as the mind reads them. */
    text: string;
    bundled: boolean;
}

export interface MascotView {
    id: string;
    name: string;
    description: string;
    /** The body as the mind hears it described. */
    body: string;
    bundled: boolean;
    /** The pack the window draws (null: Clawd, whom the engine draws by hand). */
    pack: Record<string, unknown> | null;
}

export interface ModelView {
    /** What euterpe.model (or openaiModel) holds ("" = the default). */
    id: string;
    name: string;
    detail: string;
    /** Its context window, in tokens, when its provider says. */
    context?: number;
    /** A look that reads more than `from` tokens costs `times` as much (a Copilot model, copilot.ts). */
    longContext?: { from: number; times: number };
}

/** The OpenAI-compatible API a mind on "openai" uses (or the Grok mind's, xAI's service), as the window shows it. */
export interface ApiView {
    /** euterpe.openaiBaseUrl as written ("" = the ChatGPT plan); "" on Grok. */
    value: string;
    /** What it comes to; null when it isn't a web address (`problem` says why). */
    endpoint: Endpoint | null;
    problem?: string;
    /** Its key, in VS Code's secret storage: set, missing, or not needed (a server on this computer). */
    key: "set" | "missing" | "local";
    /** On a plan (ChatGPT's, Grok's): who's signed in (null: nobody yet). */
    account?: { email?: string } | null;
    /** Why the plan's last sign-in ended, when it did (it wouldn't be renewed) and nobody signed in since. */
    ended?: string;
    /** A sign-in to the plan is waiting for the writer in their browser. */
    signingIn?: boolean;
    /** Why the plan's models couldn't be listed. */
    modelsProblem?: string;
}

/** Claude Code as a session would find it: for the choice of mind, and Setup. */
export interface ClaudeFound {
    ok: boolean;
    /** Its version, when it's there. */
    version?: string;
    /** Nowhere Euterpe looks (rather than too old, or not what euterpe.claudePath names). */
    missing?: boolean;
    /** What Setup says: the one in use, or what's wrong. */
    text: string;
}

/** The Antigravity CLI as a session would find it: for the choice of mind, and Setup. */
export interface AgyFound {
    ok: boolean;
    version?: string;
    /** Nowhere Euterpe looks (rather than not what euterpe.agyPath names, or not signed in). */
    missing?: boolean;
    /** What's wrong, when it isn't ok; else where it is. */
    text: string;
}

/** A path setting, as the window shows it. */
export interface PathView {
    value: string;
    /** What an empty value means, or what the value comes to (~ expanded). */
    hint: string;
    /** Something's off with it: it isn't there, or isn't what it should be. */
    problem?: string;
}

export interface SettingsState {
    /** Workspace Trust: without it, no session starts. */
    trusted: boolean;
    session: "none" | "starting" | "active";
    /** The avatar's runtime (Electron): a banner while it's unpacked (macOS), or when there's none to use. */
    runtime: RuntimeStatus;
    /** What the mind runs on, from the next session: the window wears its colours. */
    provider: Provider;
    /** The writer picked it (none picked: the window shows no choice made, rather than the default). */
    mindChosen: boolean;
    /** What the running session's mind runs on, during one. */
    liveProvider?: Provider;
    api: ApiView;
    /** On GitHub Copilot: why it offers no models, when it doesn't (no Copilot here, or signed out of it); else the GitHub account, when VS Code is signed in to just one. */
    copilot?: { problem?: string; account?: string };
    /** On Antigravity: its CLI as found, or what's wrong (not installed, not signed in). */
    antigravity?: AgyFound;
    values: Record<SettingKey, SettingValue>;
    /** The context size the writer (or this workspace) set; none: the model's default (reading.ts defaultContext). */
    contextChosen?: number;
    /** Settings this workspace's own settings set: the window changes them there. */
    workspace: SettingKey[];
    personas: PersonaView[];
    /** The persona the next session gets (a missing one falls back). */
    persona: string;
    /** During a session: what it started with of the settings only the next one takes on. */
    live?: StartedWith;
    mascots: MascotView[];
    /** The body Euterpe wears now, or will at the next session. */
    mascot: string;
    /** The provider's default body: what a pack that doesn't hold up leaves on stage. */
    defaultMascot: string;
    models: ModelView[];
    /** The models GitHub Copilot, Antigravity or a plan (ChatGPT's, Grok's) offers are on the way: the window shows them when they come. */
    modelsPending?: boolean;
    /** What an empty model setting means: Euterpe's default on Claude and on OpenAI's API, its pick on a plan (ChatGPT's, Grok's) or GitHub Copilot, none elsewhere. */
    modelDefault: string;
    /** Why no session could start on the model as set: none named where there's no default, one GitHub Copilot doesn't offer, a plan that offers none. */
    modelProblem?: string;
    /** The model the mind runs on now, during a session. */
    liveModel?: string;
    paths: Record<PathSetting, PathView>;
    /** Euterpe's home: where the writer's own personas and mascots live. */
    home: string;
}

export const personaView = (p: Persona): PersonaView =>
    ({ id: p.id, name: p.name, description: p.description, text: p.body, bundled: p.bundled });

export const mascotView = (m: Mascot): MascotView =>
    ({ id: m.id, name: m.name, description: m.description, body: m.body, bundled: m.bundled, pack: m.pack });

/**
 * Why no session could start on the model as set (`chosen`: the provider's model setting), given
 * the models a plan or GitHub Copilot offers (`listed`); undefined when nothing's in the way. What the
 * mind itself needs (Claude Code, a key, a sign-in) is the provider's business, not the model's.
 */
export function modelProblem(provider: Provider, chosen: string, api: ApiView, listed?: readonly ModelView[]): string | undefined {
    const model = chosen.trim();
    if (provider === "copilot" || provider === "antigravity") {
        const who = provider === "copilot" ? "GitHub Copilot" : "Antigravity";
        return listed?.length && model && !listed.some((m) => sameModel(m.id, model)) ? `${who} doesn't offer the model ${model} here: choose another.` : undefined;
    }
    if ((provider !== "openai" && provider !== "grok") || !api.endpoint) { return undefined; }
    if (api.endpoint.plan) {
        // (signed in, and the plan answered: a list that failed says so itself)
        return api.account && listed && !listed.length && !api.modelsProblem ? `Your ${planName(api.endpoint.plan)} plan offers Euterpe no models.` : undefined;
    }
    return model ? undefined : `Name the model Euterpe should think with: ${api.endpoint.name} has no default.`;
}

/**
 * The models to choose from: Euterpe's picks on Claude, or the ones a plan, GitHub Copilot or
 * Antigravity offers (`listed`), and the current one if it's none of them. On an API, only the one
 * named: its list is for the field that names one.
 */
export function modelViews(current: string, provider: Provider = "claude", listed?: readonly ModelView[]): ModelView[] {
    const views: ModelView[] = provider === "claude"
        ? modelsFor("claude").map((m) => ({ id: m.id, name: m.name, detail: m.detail }))
        : listed ? [...listed] : [];
    if (current.trim() && !views.some((v) => sameModel(v.id, current))) {
        // (Copilot's or Antigravity's models not listed yet: whether it offers this one isn't known)
        const unknown = !listed && (provider === "copilot" || provider === "antigravity");
        views.push({ id: current.trim(), name: modelName(current, provider), detail: unknown ? "" : provider === "copilot" ? "GitHub Copilot doesn't offer it here" : provider === "antigravity" ? "Antigravity doesn't offer it here" : provider === "claude" ? "A model you named" : "The model you named" });
    }
    return views;
}
