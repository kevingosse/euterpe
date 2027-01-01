import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import {
    ChatGptAuth, ChatGptLogin, EndedLogin, endLogin, fileLock, LoginStore, loginTime, MANAGE_USAGE_URL, newHostId, parseEnded, parseLogin, planDefault, PlanModel, planModels,
    PlanNotAllowed, Registration, revokeLogin, signIn, SignInCancelled, SignInNeeded,
} from "./chatgpt";
import * as grok from "./grok";
import { agyEnv, agyFamilies, agyOffers, AgyStatus, findAgy } from "./agyCli";
import { ClaudeInstall, ClaudeNotFound, resolveClaude } from "./claudeCli";
import { buildMindEnv } from "./claudeMind";
import { accentColor, avatarScale, chosenContextSize, providerSet, tryAccent, updateSetting } from "./config";
import { COPILOT_VENDOR, copilotApi, copilotDefault, CopilotModel, copilotModelsOf, copilotPricesOf, LongContext } from "./copilot";
import { AvatarRuntime } from "./avatarRuntime";
import { bundledElectron, findElectron, sweepStorage, unpackElectron } from "./electronRuntime";
import { chooseMascotCommand, importMascot, previewMascot } from "./mascotCommands";
import { chooseMascot, DEFAULT_MASCOT, findMascot } from "./mascots";
import { chooseModelCommand } from "./modelCommands";
import { chatModels, rememberCopilotModels, rememberModels, sameModel } from "./models";
import { apiModels, PlanAuth } from "./openaiMind";
import { Look, PANEL_VIEW, PanelHost } from "./panel";
import { choosePersonaCommand, importPersona, newPersona } from "./personaCommands";
import { breaksTheIce, haveMet, markMet } from "./prompt";
import { EditProposals } from "./proposals";
import type { MindOffer } from "./protocol";
import {
    CHATGPT_SECRET, Endpoint, endpointFor, GROK_ENDPOINT, GROK_SECRET, MINDS, Plan, PlanLogin, planName, planSecret, Provider, providerFor, providerName, secretName,
} from "./providers";
import { contextFor, contextLabel, defaultContext } from "./reading";
import { isWatchable } from "./sensors";
import { SettingsHost, SettingsPanel } from "./settingsPanel";
import { authStatus, checkSetup } from "./setupCheck";
import { memoryDir, MindRuntime, resolveConfigDir, SessionEvent, WritingSession } from "./session";
import { readModelCache } from "./vscodeModels";

let session: WritingSession | null = null;
let starting = false;
/**
 * The wake whose mind is on the way: given up if the writer ended the session first, and then what
 * stands in the way of the mind goes to the log, not to the settings window, minutes later.
 */
let wake: { givenUp: boolean } | null = null;
/**
 * A session the writer asked for in Restricted Mode ({ uri, at }, in workspaceState; uri null: no
 * document open): it starts if they trust the folder within TRUST_WAIT_MS. Kept there rather than in
 * memory: granting trust restarts the extension host when an extension Restricted Mode kept off can't
 * join the running one.
 */
const AWAITING_TRUST = "awaitingTrust";
const TRUST_WAIT_MS = 5 * 60_000;
let trustTimer: NodeJS.Timeout | undefined;
/** The last document the writer was on, for a session started from elsewhere (Euterpe's settings, say). */
let lastDocument: vscode.TextDocument | undefined;
/** Electron, for the avatar's window: the one Euterpe carries (unpacked in the background on macOS: avatarRuntime.ts). */
let runtime: AvatarRuntime;
let panelHost: PanelHost;
/** What the panel's button does about what stands in the way of a session (checkHome). */
let homeFix: (() => void) | null = null;
let homeChecks = 0;
let homeCheckedAt = 0;
/** The mind's sign-in to its plan ended, during the session: the panel says so. */
let signedOut = false;
let output: vscode.OutputChannel;
let root = "";
let storage = "";
let state: vscode.Memento;
let workspaceState: vscode.Memento;
let secrets: vscode.SecretStorage;
/** Whether VS Code lets Euterpe use a language model (GitHub Copilot's). */
let languageModelAccess: vscode.LanguageModelAccessInformation | undefined;
/** A sign-in to a plan waiting for the writer in their browser. */
const signingIn: Record<Plan, AbortController | null> = { chatgpt: null, grok: null };
const events = new vscode.EventEmitter<SessionEvent>();
/** In globalState: this installation's ID to OpenAI, and Euterpe's registration with the writer's ChatGPT account. */
const CHATGPT_HOST = "chatgpt.hostId", CHATGPT_REGISTRATION = "chatgpt.registration";
/**
 * The ChatGPT sign-in, in VS Code's secret storage (every window's), renewed by one window at a time.
 * Once OpenAI won't renew it, what's left of it takes its place (EndedLogin): why, and whose it was.
 */
const loginStore: LoginStore = {
    load: async () => parseLogin(await secrets.get(CHATGPT_SECRET)),
    save: async (login) => {
        await secrets.store(CHATGPT_SECRET, JSON.stringify(login));
        log(`ChatGPT sign-in kept, its token good until ${new Date(login.expires).toLocaleTimeString()}`);
    },
    end: async (login, why) => {
        const since = loginTime(login);
        log(`${why.message}${why.detail ? ` OpenAI answered: ${why.detail}` : ""}${since ? ` (the browser login it was made on: ${new Date(since).toLocaleString()})` : ""}`);
        // Unless the writer signed in again meanwhile, in another window.
        if ((await loginStore.load())?.refresh !== login.refresh) { return; }
        await secrets.store(CHATGPT_SECRET, JSON.stringify(endLogin(login, why)));
    },
    lock: (fn) => fileLock(storage)(fn),
};

/** The ChatGPT sign-in that ended (OpenAI wouldn't renew it), if nobody signed in since. */
async function endedSignIn(): Promise<EndedLogin | undefined> {
    return parseEnded(await secrets.get(CHATGPT_SECRET));
}

/** The Grok sign-in, kept and renewed as the ChatGPT one is; once xAI won't renew it, what's left of it takes its place. */
const grokStore: LoginStore<grok.GrokLogin> = {
    load: async () => grok.parseGrokLogin(await secrets.get(GROK_SECRET)),
    save: async (login) => {
        await secrets.store(GROK_SECRET, JSON.stringify(login));
        log(`Grok sign-in kept, its token good until ${new Date(login.expires).toLocaleTimeString()}`);
    },
    end: async (login, why) => {
        log(`${why.message}${why.detail ? ` xAI answered: ${why.detail}` : ""}`);
        // Unless the writer signed in again meanwhile, in another window.
        if ((await grokStore.load())?.refresh !== login.refresh) { return; }
        await secrets.store(GROK_SECRET, JSON.stringify(grok.endGrokLogin(login, why)));
    },
    lock: (fn) => fileLock(storage, undefined, "Grok")(fn),
};

/** Who's signed in to a plan, if anyone. */
async function planLogin(plan: Plan): Promise<PlanLogin | undefined> {
    if (plan === "grok") {
        const l = await grokStore.load();
        return l && { account: l.subject, email: l.email };
    }
    const l = await loginStore.load();
    return l && { account: l.clientId, email: l.email };
}

/** Why the plan's last sign-in ended (it wouldn't be renewed), if nobody signed in since. */
async function planEnded(plan: Plan): Promise<string | undefined> {
    return plan === "grok" ? grok.parseGrokEnded(await secrets.get(GROK_SECRET))?.ended : (await endedSignIn())?.ended;
}

/** The headers of the plan's sign-in, renewed as they expire; undefined when nobody's signed in. */
async function planAuth(plan: Plan): Promise<PlanAuth | undefined> {
    if (plan === "grok") {
        const l = await grokStore.load();
        return l && new grok.GrokAuth(l, grokStore);
    }
    const l = await loginStore.load();
    return l && new ChatGptAuth(l, loginStore);
}

/** The models a plan offers, asked with its sign-in (a Grok plan's names kept for later: the Grok mind's models are known by them). */
async function modelsOn(plan: Plan, auth: PlanAuth): Promise<PlanModel[]> {
    if (plan === "chatgpt") { return planModels(await auth.headers()); }
    const models = await grok.grokModels(await auth.headers());
    rememberModels("grok", models);
    return models;
}

/** Sign in to a plan, in the writer's browser: true once signed in. */
async function signInTo(plan: Plan): Promise<boolean> {
    return plan === "grok" ? signInWithGrok() : !!(await signInWithChatGpt());
}

function signOutOf(plan: Plan): Promise<void> {
    return plan === "grok" ? signOutOfGrok() : signOutOfChatGpt();
}
/** The panel's word on what stands in the way is looked at again after this long, when it comes into sight. */
const HOME_CHECK_MS = 60_000;
/** Waking takes this long: she says what she waits for, wherever she is. */
const WAITING_NAMED_MS = 2_000;
/** Euterpe's home has been shown once (it comes into sight at the first start, met or not). */
const PANEL_SHOWN = "euterpe.panelShown";
/** The writer has been asked where Euterpe goes out of its panel (or has set it: euterpe.stayInWindow). */
const PLACE_ASKED = "euterpe.placeAsked";
/** A writer who was already on the default mind before Euterpe asked what it thinks with: not asked. */
const ON_DEFAULT_MIND = "euterpe.onDefaultMind";
/** What the choosers and the settings window work with. */
const host: SettingsHost = {
    get extensionRoot() { return root; },
    get storageDir() { return storage; },
    get output() { return output; },
    obtainElectron: () => obtainElectron(),
    runtime: () => runtime.status(),
    prepareRuntime: (again) => runtime.prepare(again),
    session: () => session,
    sessionRunning: () => session !== null,
    mindChosen: () => mindChosen(),
    sessionState: () => (starting ? "starting" : session ? "active" : "none"),
    startSession: () => startSession(),
    restartSession: () => restartSession(),
    tryAccent: (color) => {
        if (tryAccent(color)) { panelHost.recolor(); session?.recolor(); }
    },
    bundledClaude: () => bundledClaude(),
    apiKey: (e) => apiKey(e),
    setApiKey: (e) => askApiKey(e),
    removeApiKey: (e) => removeApiKey(e),
    planLogin: (plan) => planLogin(plan),
    planEnded: (plan) => planEnded(plan),
    signingIn: (plan) => signingIn[plan] !== null,
    signIn: (plan) => signInTo(plan),
    cancelSignIn: (plan) => signingIn[plan]?.abort(),
    signOut: (plan) => signOutOf(plan),
    planModels: (plan) => listPlanModels(plan),
    apiModels: () => listApiModels(),
    copilotModels: () => listCopilotModels(),
    setUpCopilot: () => setUpCopilot(),
    antigravity: () => antigravity(),
    agyModels: () => agyModels(),
};

/** Returned from activate(): lets scripts (and tests) observe sessions. */
export interface EuterpeApi {
    readonly active: boolean;
    readonly onEvent: vscode.Event<SessionEvent>;
}

export function activate(context: vscode.ExtensionContext): EuterpeApi {
    root = context.extensionPath;
    storage = context.globalStorageUri.fsPath;
    state = context.globalState;
    workspaceState = context.workspaceState;
    secrets = context.secrets;
    languageModelAccess = context.languageModelAccessInformation;
    output = vscode.window.createOutputChannel("Euterpe");
    const packed = () => { const b = bundledElectron(root, storage); return b?.kind === "zip" ? b : null; };
    runtime = new AvatarRuntime({
        find: () => findElectron({ override: vscode.workspace.getConfiguration("euterpe").get<string>("electronPath") || "", extensionRoot: root, storageDir: storage }),
        packed,
        unpack: unpackElectron,
        missing: `Euterpe's avatar runs on Electron, which this copy of Euterpe doesn't carry for ${process.platform}-${process.arch}: install the one made for this computer, or point euterpe.electronPath at an Electron.`,
        log,
    });
    // The settings window's banner follows the unpacking (macOS), which begins now: it's done by the first click.
    context.subscriptions.push(runtime.onChange(() => SettingsPanel.runtime(runtime.status())));
    runtime.prepare();
    // Builds no longer in use: what earlier versions of Euterpe downloaded, and a macOS build of an
    // earlier Electron. Once the window has settled.
    const sweep = setTimeout(() => {
        void sweepStorage(storage, packed() ? path.basename(packed()!.dir) : null).then(
            (removed) => { if (removed.length) { log(`removed from storage: ${removed.join(", ")}`); } },
            (err: Error) => log(`clearing storage: ${err.message}`));
    }, 30_000);
    context.subscriptions.push({ dispose: () => clearTimeout(sweep) });

    // Euterpe's home, VS Code's panel: she sleeps there between sessions, and the page lives on
    // while the view is out of sight.
    panelHost = new PanelHost(state, {
        look: homeLook,
        scale: avatarScale,
        accent: accentColor,
        wake: () => void startSession(),
        fix: () => homeFix?.(),
        settings: () => SettingsPanel.show(host),
        chooseMind: (provider) => void chooseMind(provider),
        // (picked up asleep: she wakes, and a window comes for her should she be carried out; not
        // where waking takes a dialog, or a choice)
        pickedUp: () => {
            if (starting) { return true; }
            if (session || !vscode.workspace.isTrusted || vscode.env.remoteName) { return false; }
            if (!mindChosen()) { panelHost.askMind(); return false; }
            void startSession();
            return true;
        },
        shown: () => { if (Date.now() - homeCheckedAt > HOME_CHECK_MS) { void checkHome(); } },
        log,
    });
    context.subscriptions.push(
        output,
        events,
        vscode.window.registerWebviewViewProvider(PANEL_VIEW, panelHost, { webviewOptions: { retainContextWhenHidden: true } }),
        vscode.commands.registerCommand("euterpe.moveToPanel", () => session?.callBack()),
        vscode.commands.registerCommand("euterpe.moveOutOfPanel", () => session?.moveOut()),
        vscode.workspace.onDidChangeConfiguration((e) => {
            if (!e.affectsConfiguration("euterpe")) { return; }
            if (e.affectsConfiguration("euterpe.stayInWindow")) { void state.update(PLACE_ASKED, true); }
            panelHost.refreshLook();
            void checkHome();
        }),
        // (Copilot's models come once its extension is up, maybe after Euterpe's)
        ...(typeof vscode.lm?.onDidChangeChatModels === "function" ? [vscode.lm.onDidChangeChatModels(() => void checkHome())] : []),
        vscode.commands.registerCommand("euterpe.startSession", () => startSession()),
        vscode.commands.registerCommand("euterpe.endSession", endSession),
        vscode.commands.registerCommand("euterpe.talk", talk),
        vscode.commands.registerCommand("euterpe.showLog", () => output.show()),
        vscode.commands.registerCommand("euterpe.openMemory", openMemory),
        vscode.commands.registerCommand("euterpe.checkSetup", () => checkSetup({
            output, extensionRoot: root, storageDir: storage, bundledClaude: bundledClaude(), runtime: () => runtime.status(), apiKey,
            planLogin, planEnded, planModels: listPlanModels,
            copilotModels: listCopilotModels, copilotAccess, antigravity: () => antigravity(true), mindChosen: mindChosen(),
        })),
        vscode.commands.registerCommand("euterpe.choosePersona", () => choosePersonaCommand(host)),
        vscode.commands.registerCommand("euterpe.newPersona", () => newPersona(host)),
        vscode.commands.registerCommand("euterpe.importPersona", () => importPersona(host)),
        vscode.commands.registerCommand("euterpe.chooseMascot", () => chooseMascotCommand(host)),
        vscode.commands.registerCommand("euterpe.previewMascot", () => previewMascot(host)),
        vscode.commands.registerCommand("euterpe.importMascot", () => importMascot(host)),
        vscode.commands.registerCommand("euterpe.chooseModel", () => (mindChosen() ? chooseModelCommand(host) : panelHost.askMind())),
        vscode.commands.registerCommand("euterpe.setApiKey", () => setApiKeyCommand()),
        vscode.commands.registerCommand("euterpe.signIn", () => signInWithChatGpt()),
        vscode.commands.registerCommand("euterpe.signOut", () => signOutOfChatGpt()),
        vscode.commands.registerCommand("euterpe.signInGrok", () => signInWithGrok()),
        vscode.commands.registerCommand("euterpe.signOutGrok", () => signOutOfGrok()),
        // The settings window shows whether a key is set: tell it when one changes (a new window, say).
        // A sign-in to the session's plan, here or in another window, lets a session that waits for one go on.
        context.secrets.onDidChange((e) => {
            SettingsPanel.refresh();
            void checkHome();
            const plan = session?.plan;
            if (plan && e.key === planSecret(plan)) {
                void planLogin(plan).then((login) => { if (login) { session?.signedIn(); } });
            }
        }),
        // A link can open it at a section: command:euterpe.openSettings?["mascot"]
        vscode.commands.registerCommand("euterpe.openSettings", (section?: unknown) => SettingsPanel.show(host, section)),
        vscode.window.registerWebviewPanelSerializer(SettingsPanel.viewType, {
            deserializeWebviewPanel: async (panel) => SettingsPanel.restore(host, panel),
        }),
        // From the diff's title bar the argument is its resource, which names the proposal.
        vscode.commands.registerCommand("euterpe.acceptEdit", (uri?: unknown) => session?.decideEdit(true, EditProposals.idOf(uri))),
        vscode.commands.registerCommand("euterpe.rejectEdit", (uri?: unknown) => session?.decideEdit(false, EditProposals.idOf(uri))),
        vscode.window.onDidChangeActiveTextEditor((e) => { if (e && isWatchable(e.document)) { lastDocument = e.document; } }),
        vscode.workspace.onDidGrantWorkspaceTrust(() => {
            if (!session && !starting) { setStatus("idle"); }
            // A moment first: a host being restarted for the trust mustn't start what it can't finish.
            clearTimeout(trustTimer);
            trustTimer = setTimeout(() => void startAfterTrust(), 1_000);
        }),
    );
    // (earlier versions asked nobody: a writer it has met here with none set is on the default)
    if (state.get<boolean>(ON_DEFAULT_MIND) === undefined) {
        void state.update(ON_DEFAULT_MIND, !!state.get<boolean>(PANEL_SHOWN) && haveMet(memoryDir()));
    }
    setStatus("idle");
    // Her home comes into sight, her in it, asleep, at the first start; after that, its icon in the
    // activity bar is the way to it.
    if (!state.get<boolean>(PANEL_SHOWN)) {
        void state.update(PANEL_SHOWN, true);
        void panelHost.reveal();
    }
    const active = vscode.window.activeTextEditor?.document;
    if (active && isWatchable(active)) { lastDocument = active; }
    // After a restart for the trust, the new host is the one to start the session.
    void startAfterTrust();

    return {
        get active() { return session !== null; },
        onEvent: events.event,
    };
}

export function deactivate(): void {
    clearTimeout(trustTimer);
    session?.dispose();
    session = null;
}

function log(msg: string): void {
    output.appendLine(`[${new Date().toLocaleTimeString()}] ${msg}`);
}

/** Where the session is: the commands that apply, and the panel's home card, follow it. */
function setStatus(state: "idle" | "starting" | "active" | "signed-out" | "leaving"): void {
    void vscode.commands.executeCommand("setContext", "euterpe.sessionActive", state === "active" || state === "signed-out" || state === "starting");
    if (state === "idle") { void vscode.commands.executeCommand("setContext", "euterpe.away", false); }
    SettingsPanel.refresh();
    signedOut = state === "signed-out";
    panelHost.setHome({ state: state === "starting" ? "waking" : "asleep" });
    void checkHome();
}

/** What the panel says stands in the way: looked at again when what it depends on changes, or when it comes into sight (now and then). */
async function checkHome(): Promise<void> {
    const n = ++homeChecks;
    let found: HomeProblem | null;
    try {
        found = await homeProblem();
    } catch (err) {
        found = { text: (err as Error).message, button: "", fix: null };
    }
    if (n !== homeChecks) { return; }
    homeCheckedAt = Date.now();
    homeFix = found?.fix ?? null;
    const asks = !found && !session && !starting && !mindChosen();
    panelHost.setHome({ problem: found ? { text: found.text, button: found.button } : null, minds: asks ? mindOffers() : null });
    if (!asks) { return; }
    // Each shows as ready once it's known to be: GitHub Copilot can take minutes to answer.
    for (const { id } of MINDS) {
        void mindReady(id).catch(() => false).then((ready) => {
            if (n !== homeChecks) { return; }
            readyMinds.set(id, ready);
            panelHost.setHome({ minds: mindOffers() });
        });
    }
}

/** The writer picked what Euterpe thinks with. Until then she asks, in the panel, and nothing runs on the default. */
function mindChosen(): boolean {
    return providerSet() || !!state.get<boolean>(ON_DEFAULT_MIND);
}

/** What a session would start on right away, as last looked at. */
const readyMinds = new Map<Provider, boolean>();
const mindOffers = (): MindOffer[] => MINDS.map((m) => ({ ...m, ready: readyMinds.get(m.id) ?? null }));

/** Whether a session would start on `provider` right away: what it takes is there, and signed in. */
async function mindReady(provider: Provider): Promise<boolean> {
    if (await mindProblem(provider)) { return false; }
    if (provider === "claude") { return claudeSignedIn(); }
    const cfg = vscode.workspace.getConfiguration("euterpe");
    // (an API has no default model)
    return provider !== "openai" || !!endpointFor(cfg.get<string>("openaiBaseUrl")).plan || !!cfg.get<string>("openaiModel")?.trim();
}

/** The writer picked what Euterpe thinks with, in the panel: what stands in its way shows next, or the way to wake her. */
async function chooseMind(picked: string): Promise<void> {
    const mind = MINDS.find((m) => m.id === picked);
    if (!mind) { return; }
    log(`what Euterpe thinks with: ${mind.id}, picked in the panel`);
    homeChecks++;
    panelHost.setHome({ minds: null });
    try {
        await updateSetting("provider", mind.id, true);
    } catch (err) {
        log(`couldn't save euterpe.provider: ${(err as Error).message}`);
        void vscode.window.showErrorMessage((err as Error).message);
    }
    void checkHome();
    // (ChatGPT's plan is only one of them: the settings have the others)
    if (mind.id === "openai" && mindChosen() && !await mindReady("openai").catch(() => false)) { SettingsPanel.show(host, "provider"); }
}

type HomeProblem = { text: string; button: string; fix: (() => void) | null };

/** What stands in the way of a session, as far as can be told without starting one; during one, a sign-in that ended. */
async function homeProblem(): Promise<HomeProblem | null> {
    if (session) {
        const plan = session.plan;
        return signedOut && plan ? { text: `Your ${planName(plan)} sign-in expired.`, button: `Continue with ${planName(plan)}…`, fix: () => void signInTo(plan) } : null;
    }
    if (starting) { return null; }
    if (vscode.env.remoteName) { return { text: "Euterpe only works in local windows.", button: "", fix: null }; }
    if (!vscode.workspace.isTrusted) {
        return { text: "Euterpe waits until you trust this folder.", button: "Trust…", fix: () => void askForTrust(writingDocument()) };
    }
    const avatar = runtime.status();
    if (avatar.kind === "problem") { return { text: avatar.message, button: "", fix: null }; }
    return mindChosen() ? mindProblem(providerFor(vscode.workspace.getConfiguration("euterpe").get("provider"))) : null;
}

/** What stands in the way of a session on `provider`. */
async function mindProblem(provider: Provider): Promise<HomeProblem | null> {
    const settings = { button: "Open Settings", fix: () => SettingsPanel.show(host, "provider") };
    const cfg = vscode.workspace.getConfiguration("euterpe");
    if (provider === "claude") {
        try {
            resolveConfigDir(cfg.get<string>("claudeConfigDir") || "");
            await findClaude();
        } catch (err) {
            return { text: err instanceof ClaudeNotFound ? "Claude Code isn't installed." : (err as Error).message, ...settings };
        }
        return null;
    }
    if (provider === "copilot") {
        const models = await listCopilotModels();
        return models.length ? null : { text: "Not signed in to GitHub Copilot.", button: "Set Up Copilot…", fix: () => void setUpCopilot() };
    }
    if (provider === "antigravity") {
        const found = await antigravity();
        return found.ok ? null : { text: found.message, ...settings };
    }
    if (provider === "grok") { return planProblem("grok"); }
    const endpoint = endpointFor(cfg.get<string>("openaiBaseUrl"));
    if (endpoint.plan) { return planProblem(endpoint.plan); }
    if (!endpoint.local && !await apiKey(endpoint)) {
        return { text: `No API key for ${endpoint.name}.`, button: "Set API Key…", fix: () => void askApiKey(endpoint).then(() => checkHome()) };
    }
    return null;
}

/** What stands in the way on a plan: nobody signed in (or the sign-in ended), with the way to sign in. */
async function planProblem(plan: Plan): Promise<HomeProblem | null> {
    if (await planLogin(plan)) { return null; }
    return { text: (await planEnded(plan)) || `Not signed in to ${planName(plan)}.`, button: `Continue with ${planName(plan)}…`, fix: () => void signInTo(plan) };
}

/** Claude Code as a session would find it, for a while (it runs `claude --version`); one that isn't there is looked for again at the next ask. */
let claudeFound: { key: string; at: number; result: Promise<ClaudeInstall> } | undefined;
function findClaude(): Promise<ClaudeInstall> {
    const cfg = vscode.workspace.getConfiguration("euterpe");
    const key = `${cfg.get<string>("claudePath") || ""}\n${cfg.get<string>("claudeConfigDir") || ""}`;
    if (claudeFound && claudeFound.key === key && Date.now() - claudeFound.at < HOME_CHECK_MS) { return claudeFound.result; }
    const result = resolveClaude(cfg.get<string>("claudePath") || "", bundledClaude(), process.env, () => { /* the panel says it */ });
    const found = { key, at: Date.now(), result };
    claudeFound = found;
    result.catch(() => { if (claudeFound === found) { claudeFound = undefined; } });
    return result;
}

/** Whether the Claude Code a session would run is signed in, for as long as it's taken as found. */
let claudeAuth: { of: Promise<ClaudeInstall>; signedIn: Promise<boolean> } | undefined;
function claudeSignedIn(): Promise<boolean> {
    const of = findClaude();
    if (claudeAuth?.of !== of) {
        const env = buildMindEnv(process.env, resolveConfigDir(vscode.workspace.getConfiguration("euterpe").get<string>("claudeConfigDir") || ""));
        claudeAuth = { of, signedIn: of.then(async (c) => (await authStatus(c.path, env))?.loggedIn === true) };
    }
    return claudeAuth.signedIn;
}

/** Out of the panel, Euterpe asks where it goes, VS Code's window or anywhere: once, and not a writer who has set it already. */
function placeToAsk(): boolean {
    if (state.get<boolean>(PLACE_ASKED)) { return false; }
    const seen = vscode.workspace.getConfiguration("euterpe").inspect("stayInWindow");
    return [seen?.globalValue, seen?.workspaceValue, seen?.workspaceFolderValue].every((v) => v === undefined);
}

/** The writer said where Euterpe goes (its question, its window's menu). */
async function placeChosen(stay: boolean): Promise<void> {
    await state.update(PLACE_ASKED, true);
    try {
        await updateSetting("stayInWindow", stay);
    } catch (err) {
        log(`couldn't save euterpe.stayInWindow: ${(err as Error).message}`);
        void vscode.window.showErrorMessage((err as Error).message);
    }
}

/** What the panel's page wears between sessions: what's set now (a session wears what it started with). */
function homeLook(): Look {
    const cfg = vscode.workspace.getConfiguration("euterpe");
    const provider = providerFor(cfg.get("provider"));
    const bundled = path.join(root, "mascots");
    const { mascot } = chooseMascot(cfg.get<string>("mascot") ?? "", bundled, path.join(memoryDir(), "mascots"), provider);
    const fallback = findMascot(DEFAULT_MASCOT, bundled, "", provider);
    const overlayDir = process.env.EUTERPE_OVERLAY_DIR || path.join(root, "overlay");
    return {
        pageDir: path.join(overlayDir, "renderer"),
        mascot: { id: mascot.id, pack: mascot.pack },
        fallback: fallback ? { id: fallback.id, pack: fallback.pack } : null,
    };
}

/**
 * Start a session on `document`, else on the one the writer is on. With none open, Euterpe comes
 * anyway: it can talk, and reads the first document the writer opens.
 */
async function startSession(document?: vscode.TextDocument): Promise<void> {
    if (session || starting) {
        void vscode.window.showInformationMessage(starting ? "Euterpe is on the way." : "A Euterpe session is already running.");
        return;
    }
    // The extension runs on this computer (extensionKind "ui", for the avatar's window);
    // a remote window's files are elsewhere, beyond the mind's reach.
    if (vscode.env.remoteName) {
        void vscode.window.showWarningMessage("Euterpe only supports local folders, not remote windows.");
        return;
    }
    // (Asking for a session unpacks the avatar's runtime again, after an unpacking that failed.)
    runtime.prepare(true);
    const doc = document ?? writingDocument();
    if (!vscode.workspace.isTrusted) {
        await askForTrust(doc);
        return;
    }
    if (!mindChosen()) {
        panelHost.askMind();
        return;
    }
    starting = true;
    try {
        const provider = providerFor(vscode.workspace.getConfiguration("euterpe").get("provider"));
        setStatus("starting");   // the avatar's runtime may have to finish unpacking first (macOS)
        const electron = await obtainElectron();
        if (!electron) { return; }
        // Her body comes at once, asleep, and can be carried out of the panel; the mind when it can
        // (GitHub Copilot can take minutes to list its models while it starts). One that can't run
        // sends the writer to the settings, and she sleeps on.
        const w = { givenUp: false };
        wake = w;
        const mind = obtainMind(provider).catch((err: Error) => {
            log(`the mind couldn't start: ${err.stack ?? err.message}`);
            if (!w.givenUp) { void vscode.window.showErrorMessage(`Euterpe failed to start: ${err.message}`); }
            return null;
        }).finally(() => { if (wake === w) { wake = null; } });
        const home = memoryDir();
        let met = haveMet(home);
        const first = !met;
        const s = new WritingSession(doc, root, { electronPath: electron, provider, mind, panel: panelHost, firstMeeting: first }, {
            log,
            onLeaving: () => { if (session === s) { setStatus("leaving"); } },
            onEnded: () => {
                if (wake === w) { w.givenUp = true; }
                if (session === s) {
                    session = null;
                    setStatus("idle");
                }
            },
            onEvent: (e) => {
                // Once Euterpe has answered something they did, they've met: a hello alone doesn't count.
                if (!met && e.kind === "response" && breaksTheIce(e.reason)) {
                    met = true;
                    try { markMet(home); } catch (err) { log(`couldn't remember meeting the writer: ${(err as Error).message}`); }
                }
                events.fire(e);
            },
            previewMascot: (m) => previewMascot(host, m),
            signIn: (plan) => signInTo(plan),
            onSignInWait: (waiting) => { if (session === s) { setStatus(waiting ? "signed-out" : "active"); } },
            onMoved: (away) => { if (session === s) { void vscode.commands.executeCommand("setContext", "euterpe.away", away); } },
            askPlace: placeToAsk,
            onPlace: (stay) => void placeChosen(stay),
            onPlaceAsked: (settings) => {
                void state.update(PLACE_ASKED, true);
                if (settings) { SettingsPanel.show(host, "window"); }
            },
        });
        session = s;
        setStatus("starting");
        // (waking takes a while: she says what she waits for)
        const waiting = setTimeout(() => s.waiting(providerName(provider)), WAITING_NAMED_MS);
        void mind.finally(() => clearTimeout(waiting));
        if (vscode.workspace.getConfiguration("euterpe").get<boolean>("debugMind")) {
            output.show(true);
        }
        try {
            await s.start();
            if (session === s) { setStatus("active"); }
        } catch (err) {
            if (session === s) {
                session = null;
                setStatus("idle");
            }
            output.show(true);
            void vscode.window.showErrorMessage(`Euterpe failed to start: ${(err as Error).message}`, "Check Setup").then((pick) => {
                if (pick) { void vscode.commands.executeCommand("euterpe.checkSetup"); }
            });
        }
    } finally {
        starting = false;
        if (!session) { setStatus("idle"); }
    }
}

/**
 * The document the writer is on: the active editor's, else one on screen, else the last one they
 * were on while a tab still holds it; none when there's no text file to read.
 */
function writingDocument(): vscode.TextDocument | undefined {
    const active = vscode.window.activeTextEditor?.document;
    if (active && isWatchable(active)) { return active; }
    const onScreen = vscode.window.visibleTextEditors.map((e) => e.document).find(isWatchable);
    if (onScreen) { return onScreen; }
    const last = lastDocument?.uri.toString();
    const tabbed = !!last && vscode.window.tabGroups.all.some((g) => g.tabs.some((t) => t.input instanceof vscode.TabInputText && t.input.uri.toString() === last));
    return tabbed && !lastDocument!.isClosed ? lastDocument : undefined;
}

/**
 * Restricted Mode: the writer hasn't said they trust these files, and the mind would read them
 * with its permission prompts off, where one could carry instructions meant for an agent. So the
 * session waits for trust, and starts on `document` if it's given soon after (startAfterTrust).
 */
async function askForTrust(document: vscode.TextDocument | undefined): Promise<void> {
    const where = vscode.workspace.workspaceFile ? "workspace" : "folder";
    const trust = `Trust This ${where === "folder" ? "Folder" : "Workspace"}…`;
    const pick = await vscode.window.showInformationMessage(`Euterpe waits until you trust this ${where}`, {
        modal: true,
        detail: [
            `Euterpe's mind is an agent that reads what's in this ${where}, and it can change files and run commands without asking. In Restricted Mode, you haven't said you trust these files, and one of them could carry instructions meant for an agent.`,
            `If they're yours, trust the ${where}, and Euterpe joins you.`,
        ].join("\n\n"),
    }, trust);
    if (pick !== trust) { return; }
    await workspaceState.update(AWAITING_TRUST, { uri: document?.uri.toString() ?? null, at: Date.now() });
    await vscode.commands.executeCommand("workbench.trust.manage");
}

/** The folder is trusted now: the session the writer asked for in Restricted Mode, if they asked just now. */
async function startAfterTrust(): Promise<void> {
    const asked = workspaceState.get<{ uri: string | null; at: number }>(AWAITING_TRUST);
    if (!asked || !vscode.workspace.isTrusted) { return; }
    await workspaceState.update(AWAITING_TRUST, undefined);
    if (session || starting || !(Date.now() - asked.at < TRUST_WAIT_MS)) { return; }
    let document: vscode.TextDocument | undefined;
    if (asked.uri) {
        try {
            document = await vscode.workspace.openTextDocument(vscode.Uri.parse(asked.uri));
        } catch {
            return;   // it's gone
        }
    }
    await startSession(document);
}

/**
 * What the mind will run on: Claude Code, Copilot's models, an API and its key, the sign-in to a plan.
 * Null if something stands in the way, and Euterpe's settings open where it's shown, with the way
 * to fix it: what's badly set never stops the writer with a dialog.
 */
async function obtainMind(provider: Provider): Promise<MindRuntime | null> {
    if (provider === "claude") {
        const claude = await obtainClaude();
        return claude ? { provider, claudePath: claude.path } : null;
    }
    if (provider === "copilot") { return obtainCopilotMind(); }
    if (provider === "antigravity") { return obtainAgyMind(); }
    const cfg = vscode.workspace.getConfiguration("euterpe");
    if (provider === "grok") { return obtainPlanMind(GROK_ENDPOINT, "grok", (cfg.get<string>("grokModel") ?? "").trim()); }
    let endpoint: Endpoint;
    try {
        endpoint = endpointFor(cfg.get<string>("openaiBaseUrl"));
    } catch (err) {
        showSettings((err as Error).message, "provider");
        return null;
    }
    if (endpoint.plan) { return obtainPlanMind(endpoint, endpoint.plan, (cfg.get<string>("openaiModel") ?? "").trim()); }
    const key = await apiKey(endpoint);
    if (!key && !endpoint.local) {
        showSettings(`no API key for ${endpoint.origin}`, "provider");
        return null;
    }
    const model = (cfg.get<string>("openaiModel") ?? "").trim();
    if (!model) {
        showSettings(`no model named for ${endpoint.name} (euterpe.openaiModel), which has no default`, "mind");
        return null;
    }
    log(`mind: ${model} on ${endpoint.baseURL}${key ? "" : " (no key)"}`);
    return { provider, endpoint, apiKey: key ?? "", model };
}

/**
 * The mind on the writer's plan (ChatGPT's, Grok's): their sign-in, and the model (Euterpe's pick
 * among the plan's, unless they chose one).
 */
async function obtainPlanMind(endpoint: Endpoint, plan: Plan, chosen: string): Promise<MindRuntime | null> {
    const auth = await planAuth(plan);
    if (!auth) {
        // (or it ended: the settings window says why)
        showSettings(`not signed in to ${planName(plan)}`, "provider");
        return null;
    }
    let model = chosen, context: number | undefined;
    try {
        const models = await modelsOn(plan, auth);
        if (!model) {
            model = planDefault(models) ?? "";
            if (!model) { showSettings(`your ${planName(plan)} plan offers Euterpe no models`, "mind"); return null; }
        } else if (models.length && !models.some((m) => sameModel(m.id, model))) {
            log(`${model} isn't among your plan's models (${models.map((m) => m.id).join(", ")}): trying it anyway`);
        }
        context = models.find((m) => sameModel(m.id, model))?.context;
    } catch (err) {
        // It ended just now (it wouldn't be renewed).
        if (err instanceof SignInNeeded) { showSettings(err.message, "provider"); return null; }
        // A model chosen already can go without the list; Euterpe's pick among the plan's can't.
        // (Nothing's badly set: the plan's service didn't answer.)
        const detail = (err as { detail?: string }).detail;
        log(`couldn't list your plan's models: ${(err as Error).message}${detail ? ` (${detail})` : ""}`);
        if (!model) { void vscode.window.showErrorMessage((err as Error).message); return null; }
    }
    log(`mind: ${model} on your ${planName(plan)} plan`);
    return plan === "grok"
        ? { provider: "grok", endpoint, model, plan: auth, context }
        : { provider: "openai", endpoint, apiKey: "", model, plan: auth, context };
}

/**
 * Sign in with ChatGPT, in the writer's browser: the login, or undefined if it didn't happen (and
 * they're told why). The first sign-in registers Euterpe with their account; later ones reuse it.
 */
async function signInWithChatGpt(): Promise<ChatGptLogin | undefined> {
    if (signingIn.chatgpt) {
        void vscode.window.showInformationMessage("Euterpe is waiting for you to sign in to ChatGPT in your browser.");
        return undefined;
    }
    const ctl = new AbortController();
    signingIn.chatgpt = ctl;
    SettingsPanel.refresh();
    let hostId = state.get<string>(CHATGPT_HOST);
    if (!hostId) { hostId = newHostId(); await state.update(CHATGPT_HOST, hostId); }
    const registration = state.get<Registration>(CHATGPT_REGISTRATION);
    // The last sign-in, live or ended: its ID token names the account (id_token_hint).
    const current = await loginStore.load() ?? await endedSignIn();
    // OpenAI wouldn't renew the last one: this one asks the writer to log in again.
    const freshLogin = !!current && "ended" in current && !!current.freshLogin;
    try {
        const login = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: "Euterpe: continue with ChatGPT in your browser…", cancellable: true }, (_progress, token) => {
            token.onCancellationRequested(() => ctl.abort());
            return signIn({
                open: async (url) => vscode.env.openExternal(vscode.Uri.parse(url)),
                hostId: hostId!,
                registration,
                idTokenHint: current?.clientId === registration?.clientId ? current?.idToken : undefined,
                freshLogin,
                registered: async (r) => { await state.update(CHATGPT_REGISTRATION, r); },
                signal: ctl.signal,
            });
        });
        await loginStore.save(login);
        await state.update(CHATGPT_REGISTRATION, { clientId: login.clientId, subject: login.subject, email: login.email } satisfies Registration);
        const since = loginTime(login);
        log(`signed in to ChatGPT, with the use of the plan (registration ${login.clientId}${since ? `, on a browser login from ${new Date(since).toLocaleString()}` : ""}${freshLogin ? ", asked for anew" : ""})`);
        return login;
    } catch (err) {
        if (err instanceof SignInCancelled) { return undefined; }
        const message = (err as Error).message;
        log(`ChatGPT sign-in failed: ${message}`);
        if (err instanceof PlanNotAllowed) {
            // Next time, ask for consent again.
            await state.update(CHATGPT_REGISTRATION, err.registration);
            void vscode.window.showWarningMessage(message, "Sign In Again", "Use an API Key").then((pick) => {
                if (pick === "Sign In Again") { void signInWithChatGpt(); }
                else if (pick) { SettingsPanel.show(host, "provider"); }
            });
        } else if (registration && /another chatgpt account|registration|invalid_client|unauthorized_client/i.test(message)) {
            // The saved registration doesn't fit anymore: the next sign-in registers Euterpe anew.
            await state.update(CHATGPT_REGISTRATION, undefined);
            void vscode.window.showErrorMessage(`${message} The next sign-in registers Euterpe with the account you choose.`, "Sign In Again").then((pick) => {
                if (pick) { void signInWithChatGpt(); }
            });
        } else {
            void vscode.window.showErrorMessage(message);
        }
        return undefined;
    } finally {
        signingIn.chatgpt = null;
        SettingsPanel.refresh();
    }
}

/**
 * Sign in to Grok, in the writer's browser: xAI's page, with a code they approve there (the
 * notification shows it too). True once signed in; else they're told why it didn't happen.
 */
async function signInWithGrok(): Promise<boolean> {
    if (signingIn.grok) {
        void vscode.window.showInformationMessage("Euterpe is waiting for you to sign in to Grok in your browser.");
        return false;
    }
    const ctl = new AbortController();
    signingIn.grok = ctl;
    SettingsPanel.refresh();
    try {
        const started = await grok.startSignIn({ signal: ctl.signal });
        const login = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Euterpe: continue with Grok in your browser (code ${started.code})…`, cancellable: true }, async (_progress, token) => {
            token.onCancellationRequested(() => ctl.abort());
            if (!await vscode.env.openExternal(vscode.Uri.parse(started.page))) { throw new Error("Euterpe couldn't open your browser for the Grok sign-in."); }
            return grok.finishSignIn(started, { signal: ctl.signal });
        });
        await grokStore.save(login);
        log("signed in to Grok, with the use of the plan");
        return true;
    } catch (err) {
        if (err instanceof SignInCancelled) { return false; }
        const message = (err as Error).message;
        log(`Grok sign-in failed: ${message}`);
        void vscode.window.showErrorMessage(message);
        return false;
    } finally {
        signingIn.grok = null;
        SettingsPanel.refresh();
    }
}

async function signOutOfGrok(): Promise<void> {
    const login = await grokStore.load();
    if (!login) {
        // What's left of an ended sign-in has nothing to revoke: it's simply forgotten.
        if (await planEnded("grok")) { await secrets.delete(GROK_SECRET); }
        void vscode.window.showInformationMessage("Euterpe isn't signed in to Grok.");
        return;
    }
    const pick = await vscode.window.showWarningMessage(`Sign Euterpe out of Grok${login.email ? ` (${login.email})` : ""}?`, {
        modal: true,
        detail: "Euterpe stops using your Grok plan, and forgets its sign-in. Grok and other apps stay signed in.",
    }, "Sign Out");
    if (pick !== "Sign Out") { return; }
    const revoked = await grok.revokeLogin(login);
    await secrets.delete(GROK_SECRET);
    log(`signed out of Grok${revoked ? "" : " (revocation not confirmed)"}`);
}

async function signOutOfChatGpt(): Promise<void> {
    const login = await loginStore.load();
    if (!login) {
        // What's left of an ended sign-in has nothing to revoke: it's simply forgotten.
        if (await endedSignIn()) { await secrets.delete(CHATGPT_SECRET); }
        void vscode.window.showInformationMessage("Euterpe isn't signed in to ChatGPT.");
        return;
    }
    const pick = await vscode.window.showWarningMessage(`Sign Euterpe out of ChatGPT${login.email ? ` (${login.email})` : ""}?`, {
        modal: true,
        detail: "Euterpe stops using your ChatGPT plan, and forgets its sign-in. ChatGPT, Codex and other apps stay signed in.",
    }, "Sign Out");
    if (pick !== "Sign Out") { return; }
    // Revoked first: the renewable session ends on OpenAI's side too (the registration stays, for the next sign-in).
    const revoked = await revokeLogin(login);
    await secrets.delete(CHATGPT_SECRET);
    log(`signed out of ChatGPT${revoked ? "" : " (revocation not confirmed)"}`);
    if (!revoked) {
        void vscode.window.showWarningMessage("Euterpe forgot its ChatGPT sign-in, but couldn't confirm OpenAI ended it. To be sure, disconnect Euterpe in ChatGPT's settings.", "Open ChatGPT Settings").then((p) => {
            if (p) { void vscode.env.openExternal(vscode.Uri.parse(MANAGE_USAGE_URL)); }
        });
    }
}

/**
 * The models the OpenAI-compatible API in the settings lists that Euterpe can talk with (the settings
 * window, Choose Model); throws what stands in the way: no key, no answer.
 */
async function listApiModels(): Promise<string[]> {
    const endpoint = endpointFor(vscode.workspace.getConfiguration("euterpe").get<string>("openaiBaseUrl"));
    const key = await apiKey(endpoint);
    if (!key && !endpoint.local) { throw new Error(`Set your API key for ${endpoint.name} first.`); }
    try {
        return chatModels(await apiModels(endpoint.baseURL, key ?? ""));
    } catch (err) {
        throw new Error(`${endpoint.name} didn't list its models: ${(err as Error).message.slice(0, 200)}`);
    }
}

/** The models the writer's plan offers (the settings window, Choose Model); throws when there's no sign-in or no answer. */
async function listPlanModels(plan: Plan): Promise<PlanModel[]> {
    const auth = await planAuth(plan);
    if (!auth) { throw new Error(`Sign in with ${planName(plan)} to see your plan's models.`); }
    return modelsOn(plan, auth);
}

/**
 * The mind on the writer's GitHub Copilot plan: a model Copilot offers in VS Code (the one they chose,
 * else Euterpe's pick). VS Code asks them, at the first request, whether Euterpe may use it.
 */
async function obtainCopilotMind(): Promise<MindRuntime | null> {
    let models: CopilotModel[];
    try {
        models = await listCopilotModels();
    } catch (err) {
        showSettings((err as Error).message, "provider");
        return null;
    }
    if (!models.length) {
        // The settings window has the way to VS Code's Copilot setup.
        showSettings("not signed in to GitHub Copilot in VS Code (it offers Euterpe no models)", "provider");
        return null;
    }
    const chosen = (vscode.workspace.getConfiguration("euterpe").get<string>("copilotModel") ?? "").trim();
    const model = models.find((m) => sameModel(m.id, chosen || copilotDefault(models) || ""));
    if (!model) {
        showSettings(`GitHub Copilot doesn't offer the model ${chosen} here`, "mind");
        return null;
    }
    log(`mind: ${model.id} on GitHub Copilot${chosen ? "" : " (Euterpe's pick)"}, of ${models.map((m) => m.id).join(", ")}`);
    if (model.longContext) {
        log(`mind: on ${model.id}, Copilot charges ${model.longContext.times}× as much past ${contextLabel(model.longContext.from)}`);
    } else if (!copilotPrices) {
        log("mind: VS Code's model list unread: where Copilot's models cost more is unknown");
    }
    const fallback = defaultContext(model.longContext?.from);
    const api = copilotApi({
        vs: vscode,
        context: contextFor(chosenContextSize(), fallback),
        model: async (id) => (await vscode.lm.selectChatModels({ vendor: COPILOT_VENDOR, id }))[0],
    });
    return { provider: "copilot", model: model.id, context: model.maxInputTokens, api, defaultContext: fallback };
}

/**
 * The mind on Antigravity: its CLI, signed in, and the model the writer chose among those it offers
 * (none: the one Antigravity starts on). Looked for afresh: the writer may have just signed in.
 */
async function obtainAgyMind(): Promise<MindRuntime | null> {
    const found = await antigravity(true);
    if (!found.ok) {
        showSettings(found.message, "provider");
        return null;
    }
    const chosen = (vscode.workspace.getConfiguration("euterpe").get<string>("agyModel") ?? "").trim();
    if (!agyOffers(found.models, chosen)) {
        showSettings(`Antigravity doesn't offer the model ${chosen} here`, "mind");
        return null;
    }
    log(`agy: ${found.agy.path} (${found.agy.version}, from ${found.agy.source}); mind: ${chosen || "Antigravity's default"}, of ${agyFamilies(found.models).map((f) => f.id).join(", ")}`);
    return { provider: "antigravity", agyPath: found.agy.path, models: found.models };
}

/** The Antigravity CLI as last found, for a while (the settings window asks at every change); a problem is looked at again at the next ask. */
let agyFound: { key: string; at: number; status: Promise<AgyStatus> } | undefined;
const AGY_TTL_MS = 60_000;

/** The Antigravity CLI and the models it offers, or what stands in the way; `again`: not from what was found earlier. */
function antigravity(again = false): Promise<AgyStatus> {
    const setting = vscode.workspace.getConfiguration("euterpe").get<string>("agyPath") || "";
    if (!again && agyFound && agyFound.key === setting && Date.now() - agyFound.at < AGY_TTL_MS) { return agyFound.status; }
    const status = findAgy(setting, agyEnv(process.env), log).then((s) => {
        if (s.ok) { rememberModels("antigravity", agyFamilies(s.models)); }
        else if (agyFound?.status === status) { agyFound = undefined; }
        return s;
    });
    agyFound = { key: setting, at: Date.now(), status };
    return status;
}

/** The models Antigravity offers; throws what stands in the way. */
async function agyModels() {
    const found = await antigravity();
    if (!found.ok) { throw new Error(found.message); }
    return found.models;
}

/** Where Copilot's models cost more, from VS Code's own list of them, as last read (null: unread). */
let copilotPrices: Map<string, LongContext> | null = null;

/** The models the writer's GitHub Copilot plan offers in VS Code (none without Copilot, or signed out of it). */
async function listCopilotModels(): Promise<CopilotModel[]> {
    if (typeof vscode.lm?.selectChatModels !== "function") {
        throw new Error("This VS Code can't lend Euterpe GitHub Copilot's models: update VS Code.");
    }
    const cache = readModelCache(storage);
    copilotPrices = cache === undefined ? null : copilotPricesOf(cache);
    const models = copilotModelsOf(await vscode.lm.selectChatModels({ vendor: COPILOT_VENDOR }), copilotPrices ?? undefined);
    rememberCopilotModels(models);
    return models;
}

/** Whether VS Code lets Euterpe use a Copilot model: undefined until it has asked the writer. */
async function copilotAccess(id: string): Promise<boolean | undefined> {
    const [chat] = await vscode.lm.selectChatModels({ vendor: COPILOT_VENDOR, id });
    return chat ? languageModelAccess?.canSendRequest(chat) : undefined;
}

/** VS Code's own way to sign in to GitHub Copilot (its chat, where an older VS Code has no setup command). */
async function setUpCopilot(): Promise<void> {
    try {
        await vscode.commands.executeCommand("workbench.action.chat.triggerSetup");
    } catch {
        await vscode.commands.executeCommand("workbench.action.chat.open");
    }
}

/**
 * Something in the settings stands in the way: Euterpe's settings window opens where it shows it,
 * with the way to fix it (the log says what it was). No dialog in the writer's way.
 */
function showSettings(why: string, section: "provider" | "mind"): void {
    if (wake?.givenUp) {
        log(`(the session was ended before its mind came) ${why}`);
        return;
    }
    log(`Euterpe's settings, at ${section === "provider" ? "the choice of mind" : "the model"}: ${why}`);
    SettingsPanel.show(host, section);
}

/** The writer's key for an API, from VS Code's secret storage; undefined if there's none. */
async function apiKey(endpoint: Endpoint): Promise<string | undefined> {
    return (await secrets.get(secretName(endpoint.origin)))?.trim() || undefined;
}

/** Ask the writer for their key to an API, and keep it (for that address only); undefined if they didn't give one. */
async function askApiKey(endpoint: Endpoint): Promise<string | undefined> {
    const key = (await vscode.window.showInputBox({
        title: `Euterpe: API Key for ${endpoint.name}`,
        prompt: `Your API key for ${endpoint.origin}. Euterpe keeps it in VS Code's secret storage, and only ever sends it there.`,
        placeHolder: endpoint.openai ? "sk-…" : "Your key",
        password: true,
        ignoreFocusOut: true,
        validateInput: (v) => (/\s/.test(v.trim()) ? "A key is one word, with no spaces." : null),
    }))?.trim();
    if (!key) { return undefined; }
    await secrets.store(secretName(endpoint.origin), key);
    log(`API key kept for ${endpoint.origin}`);
    return key;
}

async function removeApiKey(endpoint: Endpoint): Promise<void> {
    const remove = await vscode.window.showWarningMessage(`Forget your API key for ${endpoint.name} (${endpoint.origin})?`, { modal: true }, "Forget It");
    if (remove !== "Forget It") { return; }
    await secrets.delete(secretName(endpoint.origin));
    log(`API key removed for ${endpoint.origin}`);
}

/** "Euterpe: Set API Key…": the key for the API in euterpe.openaiBaseUrl (on Grok, its plan's sign-in instead). */
async function setApiKeyCommand(): Promise<void> {
    const cfg = vscode.workspace.getConfiguration("euterpe");
    let endpoint: Endpoint;
    try {
        endpoint = providerFor(cfg.get("provider")) === "grok" ? GROK_ENDPOINT : endpointFor(cfg.get<string>("openaiBaseUrl"));
    } catch (err) {
        showSettings((err as Error).message, "provider");
        return;
    }
    // A plan has a sign-in, not a key.
    if (endpoint.plan) {
        const plan = endpoint.plan, name = planName(plan);
        const login = await planLogin(plan);
        const pick = await vscode.window.showInformationMessage(login
            ? `Euterpe thinks on your ${name} plan, with no API key: it's signed in${login.email ? ` as ${login.email}` : ""}.`
            : `Euterpe thinks on your ${name} plan, with no API key: continue with ${name} instead.`, login ? "Sign Out" : `Continue with ${name}`);
        if (pick === "Sign Out") { await signOutOf(plan); } else if (pick) { await signInTo(plan); }
        return;
    }
    if (await apiKey(endpoint)) {
        const pick = await vscode.window.showQuickPick([
            { label: "$(key) Replace the Key…", id: "replace" },
            { label: "$(trash) Forget the Key", id: "remove" },
        ], { title: `Euterpe: API Key for ${endpoint.name}`, placeHolder: `Euterpe has your key for ${endpoint.origin}` });
        if (pick?.id === "replace") { await askApiKey(endpoint); }
        else if (pick?.id === "remove") { await removeApiKey(endpoint); }
        return;
    }
    if (await askApiKey(endpoint)) {
        void vscode.window.showInformationMessage(`Euterpe has your key for ${endpoint.name}.`);
    }
}

/**
 * The Claude Code the mind runs on, or null when it's missing, too old, or not where the settings
 * say, or when its config folder isn't there: the settings window's choice of mind says which, with
 * the way out (and the other minds one click away).
 */
async function obtainClaude(): Promise<ClaudeInstall | null> {
    const cfg = vscode.workspace.getConfiguration("euterpe");
    try {
        resolveConfigDir(cfg.get<string>("claudeConfigDir") || "");   // (the session would refuse one that isn't there)
        const claude = await resolveClaude(cfg.get<string>("claudePath") || "", bundledClaude(), process.env, log);
        log(`claude: ${claude.path} (${claude.version}, from ${claude.source})`);
        return claude;
    } catch (err) {
        showSettings((err as Error).message, "provider");
        return null;
    }
}

/** The CLI inside the Claude Code VS Code extension, when that's installed: a fallback if nothing else is. */
function bundledClaude(): string | null {
    const ext = vscode.extensions.getExtension("anthropic.claude-code");
    return ext ? path.join(ext.extensionPath, "resources", "native-binary", process.platform === "win32" ? "claude.exe" : "claude") : null;
}

/**
 * The Electron the overlay runs on: the one Euterpe carries, once it's unpacked on macOS (begun at
 * the extension's start). Null if there's none to use (and the writer is told why).
 */
async function obtainElectron(): Promise<string | null> {
    const now = runtime.status();
    if (now.kind === "problem") {
        void vscode.window.showErrorMessage(now.message);
        return null;
    }
    const exe = await runtime.obtain();
    const after = runtime.status();
    if (!exe && after.kind === "failed") {
        void vscode.window.showErrorMessage(`Euterpe's avatar couldn't be unpacked: ${after.message}`);
    }
    return exe;
}

async function endSession(): Promise<void> {
    if (!session) {
        void vscode.window.showInformationMessage("No Euterpe session is running.");
        return;
    }
    await session.end(true);
}

/**
 * The session, started again on the document it reads: with what it doesn't take on while it runs
 * (another mind, another persona…). No goodbye: the writer asked for her back at once.
 */
async function restartSession(): Promise<void> {
    const s = session;
    if (!s || starting) { return; }
    const doc = s.reading;
    await s.end(false);
    await startSession(doc && !doc.isClosed ? doc : undefined);
}

/**
 * "Talk to Euterpe": ask something without leaving the editor. The keyboard
 * stays in VS Code (Windows won't let a background window take focus anyway);
 * Euterpe sees the document, cursor and selection with the message, and answers
 * in the bubble. The overlay's own chat (click Euterpe) is there for longer exchanges.
 */
async function talk(): Promise<void> {
    if (!session) {
        if (!starting) { await startSession(); }
        return;
    }
    // (asleep while her mind is on the way: the panel says what she waits for)
    if (starting) {
        void panelHost.reveal();
        return;
    }
    const s = session;
    if (s.talkInPlace()) { return; }
    const text = await vscode.window.showInputBox({
        title: "Talk to Euterpe",
        prompt: "Euterpe sees your document, cursor and selection. Enter to send, Esc to cancel.",
        placeHolder: "Say something…",
    });
    if (text?.trim() && session === s) {
        s.chat(text.trim());
    }
}

/** Euterpe's memory is plain Markdown the writer may read and edit. */
async function openMemory(): Promise<void> {
    const file = path.join(memoryDir(), "memory.md");
    if (!fs.existsSync(file)) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, "# Euterpe memory\n", "utf8");
    }
    const doc = await vscode.workspace.openTextDocument(file);
    await vscode.window.showTextDocument(doc, { preview: false });
}
