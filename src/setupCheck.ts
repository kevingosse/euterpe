// "Euterpe: Check Setup": everything a session needs, checked without starting one, in
// the Euterpe log with a one-line verdict. The first thing to try when something's off.

import { execFile } from "child_process";
import * as fs from "fs";
import { APIError } from "openai";
import * as path from "path";
import * as vscode from "vscode";
import { agyFamilies, agyOffers, AgyStatus } from "./agyCli";
import { planDefault, PlanModel, SignInNeeded } from "./chatgpt";
import { resolveClaude } from "./claudeCli";
import { buildMindEnv } from "./claudeMind";
import { COPILOT_SIGNED_OUT, copilotDefault, CopilotModel } from "./copilot";
import type { RuntimeStatus } from "./avatarRuntime";
import { findElectron } from "./electronRuntime";
import { modelName, sameModel } from "./models";
import { apiModels } from "./openaiMind";
import { choosePersona } from "./personas";
import { Endpoint, endpointFor, GROK_ENDPOINT, Plan, PlanLogin, planName, providerFor, providerName } from "./providers";
import { memoryDir, resolveConfigDir } from "./session";

export interface SetupContext {
    output: vscode.OutputChannel;
    extensionRoot: string;
    storageDir: string;
    bundledClaude: string | null;
    /** The avatar runtime: there, being unpacked (macOS), or why not (avatarRuntime.ts). */
    runtime(): RuntimeStatus;
    /** The writer's key for an API, if Euterpe has one. */
    apiKey(e: Endpoint): Promise<string | undefined>;
    /** Who's signed in to a plan (ChatGPT's, Grok's), if anyone; why its last sign-in ended, if nobody signed in since; the models it offers. */
    planLogin(plan: Plan): Promise<PlanLogin | undefined>;
    planEnded(plan: Plan): Promise<string | undefined>;
    planModels(plan: Plan): Promise<PlanModel[]>;
    /** The models GitHub Copilot offers in VS Code, and whether VS Code lets Euterpe use one (undefined: it hasn't asked yet). */
    copilotModels(): Promise<CopilotModel[]>;
    copilotAccess(id: string): Promise<boolean | undefined>;
    /** The Antigravity CLI and the models it offers, or what stands in the way. */
    antigravity(): Promise<AgyStatus>;
    /** The writer picked what Euterpe thinks with. */
    mindChosen: boolean;
}

interface Line { ok: boolean; text: string }

/** How long the check runs before a notification says it's at it. */
const SLOW_CHECK_MS = 2_000;

/** The API in the settings, by name ("your ChatGPT plan"), for a check that waits for it. */
function endpointNamed(cfg: vscode.WorkspaceConfiguration): string | null {
    try {
        const endpoint = endpointFor(cfg.get<string>("openaiBaseUrl"));
        return endpoint.plan ? `your ${planName(endpoint.plan)} plan` : endpoint.name;
    } catch {
        return null;
    }
}

export async function checkSetup(ctx: SetupContext): Promise<void> {
    const lines: Line[] = [];
    const add = (ok: boolean, text: string) => { lines.push({ ok, text }); };
    const cfg = vscode.workspace.getConfiguration("euterpe");

    // Once it takes a while (GitHub Copilot starting, say), a notification says what it waits for.
    let waitingFor: string | null = null;
    let checked!: () => void;
    const done = new Promise<void>((resolve) => { checked = resolve; });
    const slow = setTimeout(() => {
        void vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Checking Euterpe's setup${waitingFor ? `: waiting for ${waitingFor}…` : "…"}` }, () => done);
    }, SLOW_CHECK_MS);
    try {
        await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: "Checking Euterpe's setup" }, async () => {
            if (vscode.env.remoteName) {
                add(false, `This is a remote window (${vscode.env.remoteName}): Euterpe only supports local folders.`);
            }
            if (!vscode.workspace.isTrusted) {
                add(false, "This folder isn't trusted (Restricted Mode): a session waits until you trust it, since Euterpe's mind reads its files with permission prompts off.");
            }

            const provider = providerFor(cfg.get("provider"));
            waitingFor = !ctx.mindChosen ? null : provider === "openai" ? endpointNamed(cfg) : provider === "grok" ? "your Grok plan" : providerName(provider);
            if (!ctx.mindChosen) {
                add(false, "Choose what Euterpe thinks with, in its panel.");
            } else if (provider === "claude") {
                await checkClaude(cfg, ctx, add);
            } else if (provider === "copilot") {
                await checkCopilot(cfg, ctx, add);
            } else if (provider === "antigravity") {
                await checkAgy(cfg, ctx, add);
            } else if (provider === "grok") {
                add(true, `Mind: your Grok plan (${GROK_ENDPOINT.baseURL})`);
                await checkPlan(cfg, ctx, add, "grok");
            } else {
                await checkApi(cfg, ctx, add);
            }
            waitingFor = null;

            try {
                const electron = findElectron({ override: cfg.get<string>("electronPath") || "", extensionRoot: ctx.extensionRoot, storageDir: ctx.storageDir });
                const run = ctx.runtime();
                if (electron) {
                    add(true, `Avatar runtime: ${electron}`);
                } else if (run.kind === "problem") {
                    add(false, run.message);
                } else if (run.kind === "failed") {
                    add(false, `Euterpe's avatar couldn't be unpacked: ${run.message}`);
                } else {
                    add(true, "Avatar runtime: unpacking Electron (once)");
                }
            } catch (err) {
                add(false, (err as Error).message);
            }

            const home = memoryDir();
            const memory = path.join(home, "memory.md");
            add(true, fs.existsSync(memory) ? `Memory: ${memory}` : `Memory: ${home} (Euterpe starts its memory there at the first session)`);

            try {
                const { persona, missing } = choosePersona(cfg.get<string>("persona") ?? "",
                    path.join(ctx.extensionRoot, "mind", "personas"), path.join(home, "personas"));
                if (missing) { add(false, `The persona "${missing}" (euterpe.persona) isn't there: Euterpe will be ${persona.name}.`); }
                else { add(true, `Persona: ${persona.name}${persona.bundled ? "" : ` (${persona.file})`}`); }
            } catch (err) {
                add(false, (err as Error).message);
            }
        });
    } finally {
        clearTimeout(slow);
        checked();
    }

    const problems = lines.filter((l) => !l.ok);
    ctx.output.appendLine("");
    ctx.output.appendLine(`Euterpe setup check (${new Date().toLocaleString()}):`);
    for (const l of lines) { ctx.output.appendLine(`  ${l.ok ? "✓" : "✗"} ${l.text}`); }

    const verdict = problems.length === 0 ? "Euterpe is all set to write with you."
        : `Euterpe's setup has ${problems.length === 1 ? "a problem" : `${problems.length} problems`}: ${problems[0].text}`;
    const show = problems.length === 0
        ? vscode.window.showInformationMessage(verdict, "Show Details")
        : vscode.window.showWarningMessage(verdict, "Show Details");
    const pick = await show;
    if (pick === "Show Details") { ctx.output.show(true); }
}

type Add = (ok: boolean, text: string) => void;

/** Claude Code, its sign-in, and the model. */
async function checkClaude(cfg: vscode.WorkspaceConfiguration, ctx: SetupContext, add: Add): Promise<void> {
    let configDir = "";
    try {
        configDir = resolveConfigDir(cfg.get<string>("claudeConfigDir") || "");
    } catch (err) {
        add(false, (err as Error).message);
    }
    const env = buildMindEnv(process.env, configDir);

    let claudePath: string | null = null;
    try {
        const claude = await resolveClaude(cfg.get<string>("claudePath") || "", ctx.bundledClaude, env, () => { /* the report says it */ });
        claudePath = claude.path;
        add(true, `Claude Code ${claude.version}: ${claude.path} (${claude.source})`);
    } catch (err) {
        add(false, (err as Error).message);
    }

    if (claudePath) {
        const where = configDir ? `${configDir} (euterpe.claudeConfigDir)`
            : env.CLAUDE_CONFIG_DIR ? `${env.CLAUDE_CONFIG_DIR} (CLAUDE_CONFIG_DIR)` : "~/.claude";
        const auth = await authStatus(claudePath, env);
        if (auth === null) {
            add(false, `Couldn't ask Claude Code whether it's signed in (config: ${where}).`);
        } else if (auth.loggedIn) {
            add(true, `Signed in: ${auth.summary} (config: ${where})`);
        } else {
            add(false, `Claude Code isn't signed in (config: ${where}). Run \`claude\` in a terminal and /login. (With Bedrock, Vertex or an API key in the environment this check can be wrong; a session will tell.)`);
        }
    }
    const model = cfg.get<string>("model")?.trim() ?? "";
    add(true, `Model: ${modelName(model)}${model && modelName(model) !== model ? ` (${model})` : ""}`);
}

/** The OpenAI-compatible API: its address, the key, and whether it answers and knows the model. */
async function checkApi(cfg: vscode.WorkspaceConfiguration, ctx: SetupContext, add: Add): Promise<void> {
    let endpoint: Endpoint;
    try {
        endpoint = endpointFor(cfg.get<string>("openaiBaseUrl"));
    } catch (err) {
        add(false, (err as Error).message);
        return;
    }
    add(true, `Mind: ${endpoint.plan ? `your ${planName(endpoint.plan)} plan` : endpoint.name} (${endpoint.baseURL})`);
    if (endpoint.plan) {
        await checkPlan(cfg, ctx, add, endpoint.plan);
        return;
    }
    const key = await ctx.apiKey(endpoint);
    if (!key && !endpoint.local) {
        add(false, `Euterpe has no API key for ${endpoint.name} yet: run Euterpe: Set API Key, or set it in Euterpe's settings.`);
        return;
    }
    const model = (cfg.get<string>("openaiModel") ?? "").trim();
    if (!model) { add(false, `No model chosen for ${endpoint.name}: name one in Euterpe's settings (euterpe.openaiModel).`); }
    try {
        const ids = (await apiModels(endpoint.baseURL, key ?? "")).map((m) => m.id);
        add(true, `${endpoint.name} answers${key ? ", and takes your key" : ""} (${ids.length} models listed)`);
        if (model) {
            const listed = ids.some((id) => sameModel(id, model));
            add(listed || !ids.length, listed || !ids.length ? `Model: ${modelName(model, "openai")}${modelName(model, "openai") !== model ? ` (${model})` : ""}`
                : `${endpoint.name} doesn't list the model ${model}: a session would fail on it. Choose another in Euterpe's settings.`);
        }
    } catch (err) {
        const status = err instanceof APIError ? err.status : undefined;
        add(false, status === 401 ? `${endpoint.name} refused your API key: set it again (Euterpe: Set API Key).`
            : `Couldn't reach ${endpoint.name} at ${endpoint.baseURL}: ${(err as Error).message.slice(0, 200)}`);
    }
}

/** A plan (ChatGPT's on OpenAI & others, Grok's): the sign-in, and the models it offers. */
async function checkPlan(cfg: vscode.WorkspaceConfiguration, ctx: SetupContext, add: Add, plan: Plan): Promise<void> {
    const name = planName(plan);
    const command = `Euterpe: Sign In with ${name}`;
    const expired = `Your ${name} sign-in expired: sign in again in Euterpe's settings (or ${command}).`;
    const login = await ctx.planLogin(plan);
    if (!login) {
        const ended = await ctx.planEnded(plan);
        add(false, ended ? expired : `Euterpe isn't signed in to ${name} yet: continue with ${name} in Euterpe's settings (or ${command}).`);
        return;
    }
    const signedIn = `Signed in to ${name}${login.email ? ` as ${login.email}` : ""}, with the use of your plan`;
    let models: PlanModel[];
    try {
        models = await ctx.planModels(plan);
    } catch (err) {
        // The sign-in ended as the check renewed it.
        if (err instanceof SignInNeeded) { add(false, expired); return; }
        add(true, signedIn);
        add(false, (err as Error).message);
        return;
    }
    add(true, signedIn);
    if (!models.length) {
        add(false, `Your ${name} plan offers Euterpe no models.`);
        return;
    }
    const chosen = (cfg.get<string>(plan === "grok" ? "grokModel" : "openaiModel") ?? "").trim();
    const model = models.find((m) => sameModel(m.id, chosen || planDefault(models) || ""));
    add(!!model, model ? `Model: ${model.name}${chosen ? "" : " (Euterpe's pick on your plan)"}`
        : `Your plan doesn't offer the model ${chosen} (it offers ${models.map((m) => m.id).join(", ")}): choose another in Euterpe's settings.`);
}

/** GitHub Copilot: the models it offers in VS Code, the one Euterpe would use, and whether VS Code lets it. */
async function checkCopilot(cfg: vscode.WorkspaceConfiguration, ctx: SetupContext, add: Add): Promise<void> {
    let models: CopilotModel[];
    try {
        models = await ctx.copilotModels();
    } catch (err) {
        add(false, (err as Error).message);
        return;
    }
    if (!models.length) {
        add(false, COPILOT_SIGNED_OUT);
        return;
    }
    add(true, `Mind: GitHub Copilot (${models.length} ${models.length === 1 ? "model" : "models"})`);
    const chosen = (cfg.get<string>("copilotModel") ?? "").trim();
    const model = models.find((m) => sameModel(m.id, chosen || copilotDefault(models) || ""));
    if (!model) {
        add(false, `GitHub Copilot doesn't offer the model ${chosen} here: choose another in Euterpe's settings.`);
        return;
    }
    add(true, `Model: ${model.name}${chosen ? "" : " (Euterpe's pick)"}`);
    if (await ctx.copilotAccess(model.id).catch(() => undefined) === false) {
        add(false, "VS Code doesn't let Euterpe use GitHub Copilot's models: you declined when it asked.");
    }
}

/** The Antigravity CLI, its sign-in (it lists its models only when signed in), and the model. */
async function checkAgy(cfg: vscode.WorkspaceConfiguration, ctx: SetupContext, add: Add): Promise<void> {
    const found = await ctx.antigravity();
    if (!found.ok) {
        add(false, found.message);
        return;
    }
    add(true, `Mind: Antigravity CLI ${found.agy.version} (${found.agy.path}, from ${found.agy.source})`);
    const chosen = (cfg.get<string>("agyModel") ?? "").trim();
    if (!agyOffers(found.models, chosen)) {
        add(false, `Antigravity doesn't offer the model ${chosen} here (it offers ${agyFamilies(found.models).map((f) => f.id).join(", ")}): choose another in Euterpe's settings.`);
        return;
    }
    add(true, `Model: ${chosen ? agyFamilies(found.models).find((f) => f.id.toLowerCase() === chosen.toLowerCase())?.name ?? chosen : "Antigravity's default"}`);
}

/** `claude auth status` (JSON): null if it couldn't say. */
export function authStatus(claudePath: string, env: NodeJS.ProcessEnv): Promise<{ loggedIn: boolean; summary: string } | null> {
    return new Promise((resolve) => {
        // Exit code 1 only means "not logged in", which the JSON says too: read it either way.
        execFile(claudePath, ["auth", "status"], { timeout: 20_000, windowsHide: true, env }, (_err, stdout) => {
            let s: any;
            try { s = JSON.parse(String(stdout)); } catch { resolve(null); return; }
            if (typeof s?.loggedIn !== "boolean") { resolve(null); return; }
            const plan = typeof s.subscriptionType === "string" && s.subscriptionType
                ? `Claude ${s.subscriptionType[0].toUpperCase()}${s.subscriptionType.slice(1)} subscription`
                : typeof s.authMethod === "string" ? s.authMethod : "signed in";
            const provider = typeof s.apiProvider === "string" && s.apiProvider !== "firstParty" ? `, through ${s.apiProvider}` : "";
            resolve({ loggedIn: s.loggedIn, summary: plan + provider });
        });
    });
}
