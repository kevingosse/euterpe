// "Euterpe: Open Settings": a window of Euterpe's own for its settings, since VS Code's settings
// page can't list the writer's own personas and mascots, or show a mascot. The page is
// settings/settings.js, drawing the mascots live with the overlay's engine (overlay/renderer/clawd);
// this side gathers what it shows (settingsModel.ts) and applies what the writer changes, as the
// choosers do. VS Code's settings stay where the values live.

import { randomBytes } from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";
import { AGY_SETUP_URL, agyChoices, AgyStatus } from "./agyCli";
import { MANAGE_USAGE_URL, planDefault, PlanModel } from "./chatgpt";
import type { RuntimeStatus } from "./avatarRuntime";
import { CLAUDE_SETUP_URL, ClaudeNotFound, resolveClaude } from "./claudeCli";
import { chosenContextSize, UnknownSettingError, updateSetting } from "./config";
import { COPILOT_SIGNED_OUT, copilotDefault, copilotDetail } from "./copilot";
import { chooseMascot, DEFAULT_MASCOT, listMascots } from "./mascots";
import {
    importMascot, makeWithEuterpe, MascotHost, mascotDirs, openMascotGuide, openMascotsFolder, previewMascot, wearMascot,
} from "./mascotCommands";
import { buildMindEnv } from "./claudeMind";
import { ModelHost, useModel } from "./modelCommands";
import { defaultModel, modelSetting, settingProvider } from "./models";
import { editPersona, importPersona, newPersona, openPersonasFolder, PersonaHost, personaDirs, usePersona } from "./personaCommands";
import { choosePersona, listPersonas } from "./personas";
import { Endpoint, endpointFor, GROK_ENDPOINT, Plan, PlanLogin, Provider, providerFor, signInExpired } from "./providers";
import { isContextSize } from "./reading";
import { expandHome, memoryDir, resolveConfigDir } from "./session";
import {
    ApiView, checkSetting, ClaudeFound, MACHINE_SETTINGS, mascotView, modelProblem, ModelView, modelViews, PATH_SETTINGS, PathSetting, PathView, personaView, SETTINGS,
    SettingKey, SettingsState, SettingValue,
} from "./settingsModel";

export interface SettingsHost extends MascotHost, PersonaHost, ModelHost {
    sessionState(): SettingsState["session"];
    /** The running session, started again: with the settings it doesn't take on while it runs. */
    restartSession(): Promise<void>;
    /** Euterpe wears a colour the picker is trying, unsaved, in the panel and her window (null: the setting's again). */
    tryAccent(color: string | null): void;
    /** The avatar's runtime (Electron): there, being unpacked (macOS), or why not (avatarRuntime.ts). */
    runtime(): RuntimeStatus;
    /** Unpack it again, after an unpacking that failed. */
    prepareRuntime(again?: boolean): void;
    /** The writer picked what Euterpe thinks with. */
    mindChosen(): boolean;
    /** The CLI inside the Claude Code VS Code extension, if it's installed. */
    bundledClaude(): string | null;
    /** The writer's key for an API (from VS Code's secret storage), if there's one. */
    apiKey(e: Endpoint): Promise<string | undefined>;
    setApiKey(e: Endpoint): Promise<string | undefined>;
    removeApiKey(e: Endpoint): Promise<void>;
    /** Who's signed in to a plan (ChatGPT's, Grok's), if anyone. */
    planLogin(plan: Plan): Promise<PlanLogin | undefined>;
    /** Why the plan's last sign-in ended (it wouldn't be renewed), if nobody signed in since. */
    planEnded(plan: Plan): Promise<string | undefined>;
    /** A sign-in to the plan is waiting for the writer in their browser. */
    signingIn(plan: Plan): boolean;
    /** True once signed in. */
    signIn(plan: Plan): Promise<boolean>;
    cancelSignIn(plan: Plan): void;
    signOut(plan: Plan): Promise<void>;
    /** The models the writer's plan offers. */
    planModels(plan: Plan): Promise<PlanModel[]>;
    /** The models the API lists that Euterpe can talk with (throws what stands in the way: no key, no answer). */
    apiModels(): Promise<string[]>;
    /** The Antigravity CLI as a session would find it, and the models it offers. */
    antigravity(): Promise<AgyStatus>;
}

/**
 * The GitHub account VS Code is signed in to, which GitHub Copilot uses: only when there's just one
 * (with several, Copilot's pick isn't for Euterpe to know).
 */
async function githubAccount(): Promise<string | undefined> {
    try {
        const accounts = await vscode.authentication?.getAccounts?.("github");
        return accounts?.length === 1 ? accounts[0].label : undefined;
    } catch {
        return undefined;
    }
}

/**
 * VS Code's accounts, where the writer signs out of the GitHub account Copilot uses (Euterpe has no
 * sign-in of its own there). An older VS Code has no Manage Accounts: its Accounts commands, then.
 */
async function manageAccounts(): Promise<void> {
    try {
        await vscode.commands.executeCommand("workbench.action.manageAccounts");
    } catch {
        await vscode.commands.executeCommand("workbench.action.quickOpen", ">Accounts: ");
    }
}

/** How long the window trusts the plan's models it listed. */
const PLAN_MODELS_TTL_MS = 10 * 60_000;
/** How long the window waits for a listing before it shows without it (see `listing`). */
const LISTING_WAIT_MS = 300;

type Answer<T> = { ok: true; value: T } | { ok: false; error: string };

/** The window's sections, which a link can open it at (euterpe.openSettings "mascot"); "provider": the mind's provider, and its key or sign-in. */
const SECTIONS = ["provider", "persona", "mascot", "window", "mind", "reading", "setup"];
/** The overlay's engine, in the order the overlay loads it. */
const ENGINE = ["core.js", "glyphs.js", "rig.js", "body.js", "pack.js", "emotes.js", "acting.js", "director.js"];

export class SettingsPanel implements vscode.Disposable {
    static readonly viewType = "euterpe.settings";
    private static current: SettingsPanel | undefined;

    private readonly subscriptions: vscode.Disposable[] = [];
    private refreshTimer: NodeJS.Timeout | undefined;
    /** A section to show once the page is ready. */
    private pendingSection: string | undefined;
    /** Claude Code as found, for the choice of mind and the Setup section: once per setting (`found`, once it's known). */
    private detected: { key: string; result: Promise<ClaudeFound>; found?: ClaudeFound } | undefined;
    /** The models the plan offers, as last listed for its account. */
    private plan: { account: string; at: number; models: Promise<PlanModel[]> } | undefined;
    /** What each listing answered last (by what it lists): shown while it's asked again. */
    private readonly answers = new Map<string, Answer<unknown>>();

    /** Open the window (or bring it forward), at `section` if one is named. */
    static show(host: SettingsHost, section?: unknown): void {
        const at = typeof section === "string" && SECTIONS.includes(section) ? section : undefined;
        if (SettingsPanel.current) {
            SettingsPanel.current.panel.reveal();
            if (at) { void SettingsPanel.current.panel.webview.postMessage({ type: "focus", section: at }); }
            return;
        }
        const panel = vscode.window.createWebviewPanel(SettingsPanel.viewType, "Euterpe Settings", vscode.ViewColumn.Active,
            SettingsPanel.options(host));
        SettingsPanel.current = new SettingsPanel(panel, host, at);
    }

    /** VS Code brings back the window it had open before it restarted. */
    static restore(host: SettingsHost, panel: vscode.WebviewPanel): void {
        SettingsPanel.current?.dispose();
        panel.webview.options = SettingsPanel.options(host);
        SettingsPanel.current = new SettingsPanel(panel, host);
    }

    /** Something the window shows changed outside it (a session started or ended). */
    static refresh(): void {
        SettingsPanel.current?.scheduleRefresh();
    }

    /** The avatar's runtime moved on (an unpacking began or ended): the banner alone follows, not the whole window. */
    static runtime(status: RuntimeStatus): void {
        void SettingsPanel.current?.panel.webview.postMessage({ type: "runtime", runtime: status });
    }

    private static options(host: SettingsHost): vscode.WebviewOptions & vscode.WebviewPanelOptions {
        const root = vscode.Uri.file(host.extensionRoot);
        return {
            enableScripts: true,
            localResourceRoots: [vscode.Uri.joinPath(root, "settings"), vscode.Uri.joinPath(root, "overlay", "renderer"), vscode.Uri.joinPath(root, "media")],
        };
    }

    private constructor(private readonly panel: vscode.WebviewPanel, private readonly host: SettingsHost, section?: string) {
        this.pendingSection = section;
        panel.iconPath = vscode.Uri.file(path.join(host.extensionRoot, "media", "icon.png"));
        panel.webview.html = this.html();
        this.subscriptions.push(
            panel.onDidDispose(() => this.dispose()),
            panel.webview.onDidReceiveMessage((msg) => void this.receive(msg)),
            panel.onDidChangeViewState((e) => { if (e.webviewPanel.visible) { this.scheduleRefresh(); } }),
            vscode.workspace.onDidChangeConfiguration((e) => {
                if (!e.affectsConfiguration("euterpe")) { return; }
                if (e.affectsConfiguration("euterpe.claudePath") || e.affectsConfiguration("euterpe.claudeConfigDir")) { this.detected = undefined; }
                this.scheduleRefresh();
            }),
            // GitHub Copilot's models come and go (a sign-in, a plan, a policy).
            ...(vscode.lm?.onDidChangeChatModels ? [vscode.lm.onDidChangeChatModels(() => this.scheduleRefresh())] : []),
            // (and the GitHub account it's signed in with)
            ...(vscode.authentication?.onDidChangeSessions ? [vscode.authentication.onDidChangeSessions(() => this.scheduleRefresh())] : []),
        );
    }

    dispose(): void {
        if (SettingsPanel.current === this) { SettingsPanel.current = undefined; }
        // (closed while its picker was trying a colour: the setting's again)
        this.host.tryAccent(null);
        clearTimeout(this.refreshTimer);
        for (const d of this.subscriptions.splice(0)) { d.dispose(); }
        this.panel.dispose();
    }

    private scheduleRefresh(): void {
        clearTimeout(this.refreshTimer);
        this.refreshTimer = setTimeout(() => void this.post(), 60);
    }

    private async post(): Promise<boolean> {
        let state: SettingsState;
        try {
            state = await this.state();
        } catch (err) {
            this.host.output.appendLine(`settings window: ${(err as Error).stack ?? err}`);
            return false;
        }
        return this.panel.webview.postMessage({ type: "state", state });
    }

    private async receive(msg: any): Promise<void> {
        try {
            if (msg?.type === "ready") {
                await this.post();
                if (this.pendingSection) {
                    void this.panel.webview.postMessage({ type: "focus", section: this.pendingSection });
                    this.pendingSection = undefined;
                }
                return;
            }
            // (a colour the picker is trying: worn at once, saved only once picked; the page has it already)
            if (msg?.type === "tryAccent") {
                this.host.tryAccent(typeof msg.color === "string" ? msg.color : null);
                return;
            }
            if (msg?.type === "set") {
                const change = checkSetting(msg.key, msg.value);
                if (change) {
                    try { await this.set(change.key, change.value); }
                    // (picked: the setting has it now, or it couldn't be saved and stays as it was)
                    finally { if (change.key === "accentColor") { this.host.tryAccent(null); } }
                } else { this.host.output.appendLine(`settings window: ignored ${JSON.stringify(msg).slice(0, 200)}`); }
            } else if (msg?.type === "run" && typeof msg.action === "string") {
                await this.run(msg.action, msg.arg);
            } else if (msg?.type === "detect") {
                void this.detect();
                return;
            }
        } catch (err) {
            if (err instanceof UnknownSettingError) {
                void vscode.window.showErrorMessage(err.message, "Reload Window").then((pick) => {
                    if (pick) { void vscode.commands.executeCommand("workbench.action.reloadWindow"); }
                });
            } else {
                void vscode.window.showErrorMessage(`Euterpe's settings: ${(err as Error).message}`);
            }
        }
        // What the page shows may not have happened (a refused model, a prompt declined): show what did.
        await this.post();
    }

    /** A value the writer chose in the window, applied as the choosers apply it. */
    private async set(key: SettingKey, value: SettingValue): Promise<void> {
        const host = this.host;
        if (key === "persona") {
            const { bundled, mine } = personaDirs(host);
            const p = listPersonas(bundled, mine).find((x) => x.id === value);
            if (p) { await usePersona(host, p, true); }
        } else if (key === "mascot") {
            const { bundled, mine } = mascotDirs(host);
            const m = listMascots(bundled, mine, this.provider()).find((x) => x.id === value);
            if (m) { await wearMascot(host, m); }
        } else if (key === "model" || key === "openaiModel" || key === "copilotModel" || key === "agyModel" || key === "grokModel") {
            await useModel(host, value as string, settingProvider(key));
        } else if (key === "openaiBaseUrl") {
            // (the ChatGPT plan is OpenAI's API too, with its own models; a plan is told apart by its name)
            const which = () => { const e = this.endpoint(); return e?.plan ?? e?.origin; };
            const before = which();
            await updateSetting(key, value);
            // Model names don't travel between providers: another one starts on its own default.
            if (which() !== before) { await updateSetting("openaiModel", undefined); }
        } else if (key === "contextSize") {
            // (a size is kept as set, the default's too; "default": none, and the model's default applies)
            await updateSetting(key, value === "default" ? undefined : value, true);
        } else if (key === "provider") {
            // (the default is a pick too)
            await updateSetting(key, value, true);
        } else {
            await updateSetting(key, value);
        }
    }

    private async run(action: string, arg: unknown): Promise<void> {
        const host = this.host;
        const persona = () => {
            const { bundled, mine } = personaDirs(host);
            return listPersonas(bundled, mine).find((p) => p.id === arg);
        };
        const mascot = () => {
            const { bundled, mine } = mascotDirs(host);
            return listMascots(bundled, mine, this.provider()).find((m) => m.id === arg);
        };
        switch (action) {
            case "editPersona": { const p = persona(); if (p) { await editPersona(host, p); } break; }
            case "newPersona": await newPersona(host); break;
            case "importPersona": await importPersona(host); break;
            case "personasFolder": await openPersonasFolder(host); break;
            case "importMascot": await importMascot(host); break;
            case "makeMascot": await makeWithEuterpe(host); break;
            case "mascotGuide": await openMascotGuide(host); break;
            case "mascotsFolder": await openMascotsFolder(host); break;
            case "modelSheet": { const m = mascot(); if (m) { await previewMascot(host, m); } break; }
            case "browse": if ((PATH_SETTINGS as readonly unknown[]).includes(arg)) { await this.browse(arg as PathSetting); } break;
            case "checkSetup": await vscode.commands.executeCommand("euterpe.checkSetup"); break;
            case "showLog": host.output.show(); break;
            case "openMemory": await vscode.commands.executeCommand("euterpe.openMemory"); break;
            case "settingsJson": await vscode.commands.executeCommand("workbench.action.openSettingsJson"); break;
            case "manageTrust": await vscode.commands.executeCommand("workbench.trust.manage"); break;
            case "setApiKey": { const e = this.endpoint(); if (e) { await host.setApiKey(e); } break; }
            case "removeApiKey": { const e = this.endpoint(); if (e) { await host.removeApiKey(e); } break; }
            // (not awaited: the window shows the wait meanwhile, with a way to cancel it)
            case "signIn": { const plan = this.planNow(); if (plan) { this.plan = undefined; void host.signIn(plan); } break; }
            case "manageUsage": await vscode.env.openExternal(vscode.Uri.parse(MANAGE_USAGE_URL)); break;
            case "cancelSignIn": { const plan = this.planNow(); if (plan) { host.cancelSignIn(plan); } break; }
            case "signOut": { const plan = this.planNow(); if (plan) { await host.signOut(plan); this.plan = undefined; } break; }
            case "listModels": void this.listModels(); break;
            case "setUpCopilot": await host.setUpCopilot(); break;
            case "installClaude": await vscode.env.openExternal(vscode.Uri.parse(CLAUDE_SETUP_URL)); break;
            case "installAgy": await vscode.env.openExternal(vscode.Uri.parse(AGY_SETUP_URL)); break;
            case "retryRuntime": host.prepareRuntime(true); break;
            case "electronSetting": await vscode.commands.executeCommand("workbench.action.openSettings", "euterpe.electronPath"); break;
            case "manageAccounts": await manageAccounts(); break;
            case "startSession": await host.startSession(); break;
            case "restartSession": await host.restartSession(); break;
        }
    }

    /** What the window is set up for: the mind of the next session. */
    private provider(): Provider {
        return providerFor(vscode.workspace.getConfiguration("euterpe").get("provider"));
    }

    /** The tab wears the colours of the mind's provider, as the window's header does. */
    /** The OpenAI-compatible API in the settings, or undefined when its address isn't one. */
    private endpoint(): Endpoint | undefined {
        try { return endpointFor(vscode.workspace.getConfiguration("euterpe").get<string>("openaiBaseUrl")); } catch { return undefined; }
    }

    /** The plan the window is set up for, if any: Grok's on Grok, ChatGPT's on OpenAI & others when it's chosen there. */
    private planNow(): Plan | null {
        const provider = this.provider();
        return provider === "grok" ? "grok" : provider === "openai" ? this.endpoint()?.plan ?? null : null;
    }

    /** The models the API lists (GET /models), for the window's model field. */
    private async listModels(): Promise<void> {
        const e = this.endpoint();
        let reply: { ids?: string[]; problem?: string };
        if (!e) {
            reply = { problem: "The API's address isn't a web address." };
        } else {
            try {
                const ids = await this.host.apiModels();
                reply = ids.length ? { ids } : { problem: `${e.name} lists no models.` };
            } catch (err) {
                reply = { problem: (err as Error).message };
            }
        }
        void this.panel.webview.postMessage({ type: "models", ...reply });
    }

    /** Pick a path setting's file or folder. */
    private async browse(key: PathSetting): Promise<void> {
        const folder = key === "homeDir" || key === "claudeConfigDir";
        const current = vscode.workspace.getConfiguration("euterpe").get<string>(key)?.trim();
        const [uri] = await vscode.window.showOpenDialog({
            title: { homeDir: "Euterpe's Home", claudeConfigDir: "Claude Code Config Folder", claudePath: "The claude Executable", agyPath: "The agy Executable" }[key],
            canSelectFiles: !folder,
            canSelectFolders: folder,
            canSelectMany: false,
            defaultUri: current ? vscode.Uri.file(expandHome(current)) : undefined,
        }) ?? [];
        if (uri) { await updateSetting(key, uri.fsPath); }
    }

    /**
     * Claude Code as a session would find it (it runs `claude --version`), for the choice of mind and
     * the Setup section. One that wasn't found is looked for again at the next ask: the writer may
     * have just installed it.
     */
    private async detect(): Promise<void> {
        const cfg = vscode.workspace.getConfiguration("euterpe");
        const setting = cfg.get<string>("claudePath") || "";
        const key = `${setting}\n${cfg.get<string>("claudeConfigDir") || ""}`;
        if (this.detected?.key !== key || this.detected.found?.ok === false) {
            let configDir = "";
            try { configDir = resolveConfigDir(cfg.get<string>("claudeConfigDir") || ""); } catch { /* shown as the folder's problem */ }
            const detected: NonNullable<SettingsPanel["detected"]> = {
                key,
                result: resolveClaude(setting, this.host.bundledClaude(), buildMindEnv(process.env, configDir), () => { /* the result says it */ })
                    .then((c): ClaudeFound => ({ ok: true, version: c.version, text: `In use: Claude Code ${c.version}, ${c.path}` }),
                        (err: Error): ClaudeFound => ({ ok: false, missing: err instanceof ClaudeNotFound, text: err.message })),
            };
            void detected.result.then((found) => { detected.found = found; });
            this.detected = detected;
        }
        const claude = await this.detected.result;
        void this.panel.webview.postMessage({ type: "detected", claude });
    }

    // ---------- what the window shows ----------

    private async state(): Promise<SettingsState> {
        const host = this.host;
        const cfg = vscode.workspace.getConfiguration("euterpe");
        const keys = Object.keys(SETTINGS) as SettingKey[];
        const values = Object.fromEntries(keys.map((k) => [k, cfg.get(k)])) as Record<SettingKey, SettingValue>;
        const workspace = keys.filter((k) => cfg.inspect(k)?.workspaceValue !== undefined && !(MACHINE_SETTINGS as readonly string[]).includes(k));
        const provider = providerFor(values.provider), chosen = host.mindChosen();
        // (on Grok, xAI's service and the sign-in to it)
        const api = provider === "grok" ? await this.planView("", GROK_ENDPOINT) : await this.api(String(values.openaiBaseUrl ?? ""));

        const pd = personaDirs(host);
        const personas = listPersonas(pd.bundled, pd.mine);
        let persona = String(values.persona ?? "");
        try { persona = choosePersona(persona, pd.bundled, pd.mine).persona.id; } catch { /* shown as it is */ }

        const md = mascotDirs(host);
        const s = host.session();
        const active = host.sessionState() === "active" ? s : null;
        // What the session shows is for its own provider: the other's mind and body are the next session's business.
        const live = active?.provider === provider ? active : null;
        const liveModel = live?.model;
        const modelKey = modelSetting(provider);
        // On a plan or GitHub Copilot, the models it offers (Euterpe picks one for an empty setting).
        // (undefined while they're on the way)
        let listed: ModelView[] | undefined;
        let copilot: SettingsState["copilot"];
        let antigravity: SettingsState["antigravity"];
        let pending = false;
        if (!chosen) {
            // (nothing of the default's to list: the writer hasn't picked it)
        } else if (provider === "antigravity") {
            const got = await this.listing(`agy:${values.agyPath ?? ""}`, () => host.antigravity());
            pending = !got;
            if (got?.ok) {
                const found = got.value;
                listed = found.ok ? agyChoices(found.models) : [];
                antigravity = found.ok
                    ? { ok: true, version: found.agy.version, text: `In use: Antigravity CLI ${found.agy.version}, ${found.agy.path}` }
                    : { ok: false, missing: found.missing, text: found.message };
            } else if (got) {
                listed = [];
                antigravity = { ok: false, text: got.error };
            }
        } else if ((provider === "openai" || provider === "grok") && api.endpoint?.plan && api.account) {
            const plan = api.endpoint.plan;
            const got = await this.listing(`plan:${plan}:${api.account.email ?? ""}`, () => this.planModels(plan));
            pending = !got;
            if (got && !got.ok) { api.modelsProblem = got.error; }
            listed = !got ? undefined : got.ok ? got.value?.map((m) => ({ id: m.id, name: m.name, detail: m.detail, ...(m.context ? { context: m.context } : {}) })) ?? [] : [];
        } else if (provider === "copilot") {
            const got = await this.listing("copilot", async () => {
                const models = await host.copilotModels();
                return { models, account: models.length ? await githubAccount() : undefined };
            });
            pending = !got;
            if (got?.ok) {
                const { models, account } = got.value;
                const pick = copilotDefault(models);
                listed = models.map((m) => ({
                    id: m.id, name: m.name, detail: copilotDetail(m, pick),
                    ...(m.maxInputTokens > 0 ? { context: m.maxInputTokens } : {}),
                    ...(m.longContext ? { longContext: m.longContext } : {}),
                }));
                copilot = models.length ? { account } : { problem: COPILOT_SIGNED_OUT };
            } else if (got) {
                listed = [];
                copilot = { problem: got.error };
            }
        }
        return {
            trusted: vscode.workspace.isTrusted,
            session: host.sessionState(),
            runtime: host.runtime(),
            provider,
            mindChosen: chosen,
            liveProvider: active?.provider,
            api,
            ...(copilot ? { copilot } : {}),
            ...(antigravity ? { antigravity } : {}),
            values,
            ...(isContextSize(chosenContextSize()) ? { contextChosen: chosenContextSize() as number } : {}),
            workspace,
            personas: personas.map(personaView),
            persona,
            ...(active?.startedWith ? { live: active.startedWith } : {}),
            mascots: listMascots(md.bundled, md.mine, provider).map(mascotView),
            mascot: live?.wearing.id ?? chooseMascot(String(values.mascot ?? ""), md.bundled, md.mine, provider).mascot.id,
            defaultMascot: DEFAULT_MASCOT,
            ...(pending ? { modelsPending: true } : {}),
            models: modelViews(liveModel ?? String(values[modelKey] ?? ""), provider, listed),
            modelDefault: provider === "copilot" ? copilotDefault(listed ?? []) ?? "" : provider === "antigravity" ? "" : listed ? planDefault(listed) ?? "" : defaultModel(provider),
            modelProblem: modelProblem(provider, String(values[modelKey] ?? ""), api, listed),
            liveModel,
            paths: this.paths(values),
            home: memoryDir(),
        };
    }

    /** The OpenAI-compatible API as set, and whether Euterpe has its key (or, on a plan, who's signed in). */
    private async api(value: string): Promise<ApiView> {
        let endpoint: Endpoint;
        try {
            endpoint = endpointFor(value);
        } catch (err) {
            return { value, endpoint: null, problem: (err as Error).message, key: "missing" };
        }
        if (endpoint.plan) { return this.planView(value, endpoint); }
        const key = endpoint.local ? "local" : (await this.host.apiKey(endpoint)) ? "set" : "missing";
        return { value, endpoint, key };
    }

    /** A plan's API (`endpoint`), as the window shows it: who's signed in, else why the last sign-in ended, and whether one is on its way. */
    private async planView(value: string, endpoint: Endpoint): Promise<ApiView> {
        const plan = endpoint.plan!;
        const login = await this.host.planLogin(plan);
        const ended = login ? undefined : await this.host.planEnded(plan);
        return { value, endpoint, key: "missing", account: login ? { email: login.email } : null, ...(ended ? { ended: signInExpired(plan) } : {}), signingIn: this.host.signingIn(plan) };
    }

    /**
     * The models the plan offers, listed once in a while for the account signed in; undefined when
     * nobody is signed in. Throws why they couldn't be listed.
     */
    private async planModels(which: Plan): Promise<PlanModel[] | undefined> {
        const login = await this.host.planLogin(which);
        if (!login) { return undefined; }
        const account = `${which}:${login.account}`;
        let plan = this.plan;
        if (plan?.account !== account || Date.now() - plan.at > PLAN_MODELS_TTL_MS) {
            const models = this.host.planModels(which);
            plan = this.plan = { account, at: Date.now(), models };
            // A failure is shown once, then listed again at the next look.
            models.catch(() => { if (this.plan?.models === models) { this.plan = undefined; } });
        }
        return plan.models;
    }

    /**
     * What `list` answers, if it does in a moment; else what it answered last (undefined: nothing
     * yet), and the window shows the new answer once it comes. GitHub Copilot's models wait on
     * Copilot, which can take minutes to start, and the others on a CLI or the network: the window
     * never waits for them.
     */
    private async listing<T>(key: string, list: () => Promise<T>): Promise<Answer<T> | undefined> {
        const answer = list().then((value): Answer<T> => ({ ok: true, value }), (err: Error): Answer<T> => ({ ok: false, error: err.message }));
        let timer: NodeJS.Timeout | undefined;
        const quick = await Promise.race([answer, new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), LISTING_WAIT_MS); })]);
        clearTimeout(timer);
        if (quick) {
            this.answers.set(key, quick);
            return quick;
        }
        void answer.then((a) => {
            if (SettingsPanel.current !== this) { return; }
            const was = this.answers.get(key);
            this.answers.set(key, a);
            if (JSON.stringify(a) !== JSON.stringify(was)) { this.scheduleRefresh(); }
        });
        return this.answers.get(key) as Answer<T> | undefined;
    }

    private paths(values: Record<SettingKey, SettingValue>): Record<PathSetting, PathView> {
        const value = (k: PathSetting) => String(values[k] ?? "").trim();
        const at = (k: PathSetting) => expandHome(value(k));
        const out = {} as Record<PathSetting, PathView>;

        const home = memoryDir();
        const made = fs.existsSync(home) ? "" : " (made at the first session)";
        out.homeDir = { value: value("homeDir"), hint: home === value("homeDir") ? made.trim() : `In use: ${home}${made}` };
        if (fs.existsSync(home) && !fs.statSync(home).isDirectory()) { out.homeDir.problem = `${home} is a file, not a folder.`; }

        const configDir = value("claudeConfigDir");
        out.claudeConfigDir = configDir
            ? { value: configDir, hint: at("claudeConfigDir"), problem: fs.existsSync(at("claudeConfigDir")) ? undefined : `${at("claudeConfigDir")} doesn't exist: a session would refuse to start. It should be a Claude Code config folder, like ~/.claude.` }
            : { value: "", hint: `In use: ${process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude")}` };

        for (const key of ["claudePath", "agyPath"] as const) {
            const exe = value(key);
            out[key] = exe
                ? { value: exe, hint: at(key) === exe ? "" : at(key), problem: fs.existsSync(at(key)) ? undefined : `${at(key)} doesn't exist.` }
                : { value: "", hint: "" };
        }

        return out;
    }

    private html(): string {
        const webview = this.panel.webview;
        const root = vscode.Uri.file(this.host.extensionRoot);
        const uri = (...p: string[]) => webview.asWebviewUri(vscode.Uri.joinPath(root, ...p)).toString();
        const nonce = randomBytes(16).toString("base64");
        const scripts = [
            ...ENGINE.map((f) => uri("overlay", "renderer", "clawd", f)),
            uri("overlay", "renderer", "markdown.js"),
            uri("overlay", "renderer", "accent.js"),
            uri("settings", "scenes.js"),
            uri("settings", "settings.js"),
        ];
        return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource}; style-src ${webview.cspSource}; font-src ${webview.cspSource}; script-src 'nonce-${nonce}';" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <link rel="stylesheet" href="${uri("settings", "settings.css")}" />
    <title>Euterpe Settings</title>
</head>
<body>
    <main id="app" data-icon="${uri("media", "icon.png")}" aria-busy="true"></main>
${scripts.map((s) => `    <script nonce="${nonce}" src="${s}"></script>`).join("\n")}
</body>
</html>`;
    }
}

