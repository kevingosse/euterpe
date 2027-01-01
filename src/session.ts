import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";
import { agentTools } from "./agentTools";
import type { AgyModel } from "./agyCli";
import { agentDefinition, AgyMind, agyMcpConfig } from "./agyMind";
import { MANAGE_USAGE_URL } from "./chatgpt";
import { ClaudeMind, MCP_SERVER_NAME, mindSettings } from "./claudeMind";
import { accentColor, avatarScale, chosenContextSize, updateSetting } from "./config";
import { COPILOT_NAME, describeCopilotFailure } from "./copilot";
import { Handling, validWhereabouts } from "./handling";
import { chooseMascot, CLAWD, DEFAULT_MASCOT, findMascot, Mascot } from "./mascots";
import { mascotTools } from "./mascotTools";
import { McpServer, McpTool } from "./mcpServer";
import { Mind, TurnView } from "./mind";
import { MindConsole } from "./mindConsole";
import { defaultModel, modelName, modelSetting, sameModel } from "./models";
import { HeldNotes } from "./notes";
import { ModelApi, OpenAIMind, PlanAuth } from "./openaiMind";
import { OverlayBridge } from "./overlayBridge";
import { FromPanelSession, Look, PanelBridge, PanelHost } from "./panel";
import { Scene } from "./presence";
import { PassageLinks } from "./passageLinks";
import { PerceptionReason, PerceptionWriter } from "./perception";
import { PendingRuns } from "./runs";
import { choosePersona, Persona } from "./personas";
import { validPictures } from "./pictures";
import { assemblePrompt, platformName } from "./prompt";
import { Decision, EditProposals } from "./proposals";
import { ArrivalAt, HostState, MindResponse, Picture, ToOverlay } from "./protocol";
import { Endpoint, Plan, planName, Provider, providerName, signInExpired } from "./providers";
import { CADENCE, contextFor, contextWithin } from "./reading";
import { displayName, isWatchable, Sensors } from "./sensors";

const GOODBYE_TIMEOUT_MS = 25_000;
/** A window that waits, hidden, for Euterpe to be carried out of the panel goes after this long unused. */
const SPARE_WINDOW_MS = 60_000;

/** What the mind hears about its proposed edits, and the ones it offered (`offer`: its label), in the next perception. */
const DECISIONS: Record<Decision, (file: string, offer: string | null) => string> = {
    accepted: (f, o) => (o ? `the writer applied your offer to ${f} ("${o}").` : `the writer accepted your edit to ${f}.`),
    rejected: (f, o) => (o ? `the writer looked at your offer to ${f} ("${o}") in a diff, and rejected it.` : `the writer rejected your edit to ${f}.`),
    dismissed: (f) => `the writer closed your proposed edit to ${f} without accepting it.`,
    stale: (f, o) => `the writer tried to ${o ? `apply your offer to ${f} ("${o}")` : `accept your edit to ${f}`}, but the text it was meant for had changed since, so nothing was applied.`,
};

export type SessionEvent =
    | { kind: "started" }
    /** `reason`: why the mind looked (a chat's is "chat"). */
    | { kind: "response"; response: MindResponse; turn: "chat" | "perception"; reason?: PerceptionReason }
    | { kind: "turn-error"; text: string }
    | { kind: "ended" };

export interface SessionHooks {
    log: (msg: string) => void;
    /** The session is gone (ended, failed, or torn down). */
    onEnded: () => void;
    onLeaving?: () => void;
    onEvent?: (e: SessionEvent) => void;
    /** Show the writer a mascot's model sheet (for an offer from the mind). */
    previewMascot?: (m: Mascot) => Promise<void>;
    /** Euterpe went into her window (away), or back into the panel. */
    onMoved?: (away: boolean) => void;
    /** Out of the panel: is the writer yet to be asked where she goes, VS Code's window or anywhere (euterpe.stayInWindow)? */
    askPlace?: () => boolean;
    /** The writer said where (her question, or her window's menu): VS Code's window, or anywhere. */
    onPlace?: (stay: boolean) => void;
    /** Her question went without an answer (`settings`: the writer wants the settings, where it's set). */
    onPlaceAsked?: (settings: boolean) => void;
    /** Sign in to the plan again (the mind's sign-in ended): true once signed in. */
    signIn?: (plan: Plan) => Promise<boolean>;
    /** The mind waits for the writer to sign in again (true), or goes on (false). */
    onSignInWait?: (waiting: boolean) => void;
}

/**
 * Euterpe's home (euterpe.homeDir, else ~/.euterpe): memory, the writer's personas and mascots,
 * and the Claude Code project the mind runs in. EUTERPE_MEMORY_DIR overrides it (tests).
 */
export function memoryDir(): string {
    if (process.env.EUTERPE_MEMORY_DIR) { return process.env.EUTERPE_MEMORY_DIR; }
    const setting = vscode.workspace.getConfiguration("euterpe").get<string>("homeDir")?.trim();
    return setting ? expandHome(setting) : path.join(os.homedir(), ".euterpe");
}

/** A path with a leading ~ expanded. */
export function expandHome(p: string): string {
    return /^~([\\/]|$)/.test(p) ? path.join(os.homedir(), p.slice(1)) : p;
}

/**
 * euterpe.claudeConfigDir with a leading ~ expanded; "" means inherit. A folder that
 * doesn't exist is refused: claude would quietly start a fresh, logged-out config there.
 */
export function resolveConfigDir(setting: string): string {
    const raw = setting.trim();
    if (!raw) { return ""; }
    const dir = expandHome(raw);
    if (!fs.existsSync(dir)) {
        throw new Error(`euterpe.claudeConfigDir points to ${dir}, which doesn't exist (it should be a Claude Code config folder, like ~/.claude).`);
    }
    return dir;
}

/**
 * One writing session: the mind, Euterpe in VS Code's panel (and in a window of her own, when the
 * writer carries her out of it), and the sensors on the writer's documents.
 */
export class WritingSession implements vscode.Disposable {
    private mind: Mind | null = null;
    /** Euterpe in VS Code's panel: there all session long, showing her, or the chat while she's away. */
    private panel: PanelBridge | null = null;
    /** Her window: she's away in it, or it waits, hidden, for her to be carried out of the panel. */
    private window: OverlayBridge | null = null;
    /** She's in her window (it took her over), not in the panel. */
    private away = false;
    /** Where the writer's pointer is, carrying her out of the panel: past its edge, back in, or let go out there. */
    private carrying: "out" | "in" | "dropped" | null = null;
    /** In the writer's hand as she wakes (that may be what wakes her): on her way out of the panel, most likely. */
    private inHand = false;
    /** Where it left the panel, carrying her: for a window that comes up after they let go. */
    private outAt: ArrivalAt | null = null;
    private spareTimer: NodeJS.Timeout | null = null;
    /** What she shows, wherever she is: a new window, or the panel, shows the session so far. */
    private readonly scene = new Scene();
    /** Opens a window for her, hidden until it takes her over (set up by start()). */
    private opening: (() => OverlayBridge) | null = null;
    private sensors: Sensors | null = null;
    private proposals: EditProposals | null = null;
    /** The links to the writer's text in what Euterpe says. */
    private passages: PassageLinks | null = null;
    private tools: McpServer | null = null;
    /** What the session listens to of VS Code's own, until it ends. */
    private readonly watchers: vscode.Disposable[] = [];
    private readonly writer = new PerceptionWriter();
    /** Events for the next perception, until a turn carrying them succeeds. */
    private readonly events: string[] = [];
    /** What the writer ran, for the next perception, until a turn carrying it succeeds. */
    private readonly runs = new PendingRuns();
    /** What the writer did to Euterpe's body (carried it, shook it), for the next perception too. */
    private readonly handling = new Handling();
    /** The notes Euterpe holds for the writer, ready for a click on the badge. */
    private readonly notes = new HeldNotes();
    private console: MindConsole | null = null;
    /** The session's own files (prompt, settings, tool config): private to the writer, removed at the end. */
    private tmpDir = "";
    private mascot: Mascot = CLAWD;
    /** What it started with of the settings only a new session takes on (the settings window tells the writer). */
    startedWith: StartedWith | null = null;
    private ending: Promise<void> | null = null;
    private finished = false;
    /** The mind is on the way: she sleeps till it's there (start). */
    private loading = true;
    /** What the writer said to her while she slept: the mind hears it once it's there. */
    private readonly unheard: { text: string; pictures: readonly Picture[] }[] = [];
    /** Settles (null) when the session ends: start() stops waiting for the mind. */
    private stopWaiting: () => void = () => {};
    private readonly over = new Promise<null>((resolve) => { this.stopWaiting = () => resolve(null); });
    /** The writer is being asked to sign in again (the mind's sign-in ended), and why. */
    private askingSignIn = false;
    private signedOutWhy = "";
    /** The plan the mind runs on (ChatGPT's, Grok's), once it's there; null on anything else. */
    private onPlan: Plan | null = null;

    constructor(
        /** The document the session starts on; none: the first one the writer opens. */
        private readonly document: vscode.TextDocument | undefined,
        private readonly extensionRoot: string,
        private readonly runtime: SessionRuntime,
        private readonly hooks: SessionHooks,
    ) {}

    /** The plan the mind runs on, signed in to (ChatGPT's, Grok's); null before it's there, or on anything else. */
    get plan(): Plan | null {
        return this.onPlan;
    }

    /** What the mind runs on (the one on the way, until it's there). */
    get provider(): Provider {
        return this.runtime.provider;
    }

    /** The document it reads: the one it started on, or the one it followed the writer to. */
    get reading(): vscode.TextDocument | undefined {
        return this.sensors?.watched ?? this.document;
    }

    /**
     * Her body first: asleep in the panel, and a window should the writer carry her out of it,
     * while the mind gets ready (GitHub Copilot can take minutes to list its models as it starts).
     * Then the mind, and she wakes where she is. Resolves once she's awake, or once the session is
     * over: the mind couldn't come (the settings window says why), or the writer ended it.
     */
    async start(): Promise<void> {
        const cfg = vscode.workspace.getConfiguration("euterpe");
        const log = this.hooks.log;
        const provider = this.runtime.provider;
        const home = memoryDir();
        fs.mkdirSync(home, { recursive: true });
        const bundledMascots = path.join(this.extensionRoot, "mascots");
        const { mascot, missing } = chooseMascot(cfg.get<string>("mascot") ?? "", bundledMascots, path.join(home, "mascots"), provider);
        if (missing) { log(`mascot "${missing}" isn't in ${path.join(home, "mascots")} or among the bundled ones: ${mascot.name} instead`); }
        this.mascot = mascot;
        log(`mascot: ${mascot.name}${mascot.file ? ` (${mascot.file})` : ""}`);
        const overlayDir = process.env.EUTERPE_OVERLAY_DIR || this.locate("overlay");
        // A pack that can't be drawn leaves the default mascot on stage, whatever the mind.
        const fallback = findMascot(DEFAULT_MASCOT, bundledMascots, "", provider);
        const look: Look = {
            pageDir: path.join(overlayDir, "renderer"),
            mascot: { id: mascot.id, pack: mascot.pack }, fallback: fallback ? { id: fallback.id, pack: fallback.pack } : null,
        };
        const panel = new PanelBridge(this.runtime.panel, look, { scene: this.scene, mode: "asleep", reveal: true, log });
        this.panel = panel;
        panel.on("message", (msg: FromPanelSession) => this.heard(msg, "panel"));
        this.opening = () => new OverlayBridge({
            overlayDir, electronPath: this.runtime.electronPath, scale: avatarScale(), mascotFile: this.mascot.file, fallbackMascotFile: fallback?.file ?? null,
            accent: accentColor(), host: hostState(), log, scene: this.scene, resume: true, standby: true,
        });
        // Her window stays in VS Code's (the one with the focus), or anywhere: it hears when either
        // changes, and takes another size or colour at once (the panel's page hears of them from PanelHost).
        this.watchers.push(
            vscode.window.onDidChangeWindowState(() => this.window?.host(hostState())),
            vscode.workspace.onDidChangeConfiguration((e) => {
                if (e.affectsConfiguration("euterpe.stayInWindow")) { this.window?.host(hostState()); }
                if (e.affectsConfiguration("euterpe.avatarScale")) { this.window?.rescale(avatarScale()); }
                if (e.affectsConfiguration("euterpe.accentColor")) { this.recolor(); }
            }),
        );

        this.show({ type: "sleep", on: true });
        try {
            await panel.start();
        } catch (err) {
            this.teardown();
            throw err;
        }

        const runtime = await Promise.race([this.runtime.mind, this.over]);
        if (this.ending || this.finished) { return; }   // the writer ended it meanwhile
        if (!runtime) {
            // (she goes back to sleep in the panel; the settings window says what stands in the way)
            await this.end(false);
            return;
        }
        try {
            await this.awaken(runtime, overlayDir);
        } catch (err) {
            this.teardown();
            throw err;
        }
    }

    /** The mind is there: it gets its prompt, tools and senses, and she wakes. */
    private async awaken(runtime: MindRuntime, overlayDir: string): Promise<void> {
        const cfg = vscode.workspace.getConfiguration("euterpe");
        const log = this.hooks.log;
        const provider = runtime.provider;
        const home = memoryDir();
        const mascot = this.mascot;
        const configDir = runtime.provider === "claude" ? resolveConfigDir(cfg.get<string>("claudeConfigDir") || "") : "";
        const context = contextFor(chosenContextSize(), runtime.provider === "copilot" ? runtime.defaultContext : undefined);
        const persona = this.choosePersona(cfg, home);
        log(`persona: ${persona.name} (${persona.bundled ? "bundled" : persona.file})`);
        if (this.runtime.firstMeeting) { log("Euterpe meets this writer for the first time"); }
        this.startedWith = {
            persona: persona.id,
            effort: cfg.get<string>("effort") ?? "",
            contextSize: context,
            followActiveEditor: cfg.get<boolean>("followActiveEditor") ?? true,
            debugMind: cfg.get<boolean>("debugMind") ?? false,
        };
        // The API's own web search is OpenAI's (its API's, or the ChatGPT plan's) or xAI's (the Grok
        // plan's); elsewhere the mind fetches pages.
        this.onPlan = runtime.provider === "openai" || runtime.provider === "grok" ? runtime.endpoint.plan : null;
        const webSearch = runtime.provider === "claude" || runtime.provider === "antigravity" || runtime.provider === "grok" || (runtime.provider === "openai" && (runtime.endpoint.openai || !!runtime.endpoint.plan));
        const prompt = this.assemblePrompt(home, persona, mascot, provider, webSearch);
        // mkdtemp makes it 0700 on macOS and Linux, where the temp dir can be shared.
        this.tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "euterpe-"));

        const doc = this.document;
        const workspaceDir =
            (doc && vscode.workspace.getWorkspaceFolder(doc.uri)?.uri.fsPath) ??
            vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ??
            (!doc || doc.isUntitled ? home : path.dirname(doc.fileName));

        const debug = cfg.get<boolean>("debugMind") ?? false;
        if (debug) {
            this.console = new MindConsole((text) => {
                this.show({ type: "user-echo", text });
                this.talk(text);
            });
        }

        const sensors = new Sensors(this.document, {
            wake: (reason) => void this.mind?.requestPerception(reason),
            typing: (active) => this.show({ type: "activity", typing: active }),
            switched: (doc) => log(`following ${doc.fileName}`),
            ran: (run) => {
                log(`the writer ran ${run.kind === "debug" ? `${run.command} (debugger)` : run.command}: ${run.exit === undefined ? "stopped on an exception" : `exit ${run.exit ?? "unknown"}`}`);
                this.runs.add(run);
            },
        }, { cadence: CADENCE, follow: cfg.get<boolean>("followActiveEditor") ?? true });
        this.sensors = sensors;

        // Edits the writer asked for: proposed by the mind through its tool server,
        // reviewed in a diff, applied only on Accept. And the ones it offers unasked,
        // under its words in the chat: applied only on Apply.
        const proposals = new EditProposals({
            log,
            resolve: (file) => this.resolveFile(file, workspaceDir),
            displayName,
            apply: (edit) => sensors.ownEdit(() => vscode.workspace.applyEdit(edit)),
            onState: (id, file, state, label) => this.show({ type: "proposal", id, file, state, ...(label === null ? {} : { label }) }),
            onDecided: (file, decision, label) => {
                this.events.push(DECISIONS[decision](file, label));
                sensors.wake("edit_review");
            },
        });
        this.proposals = proposals;
        const passages = new PassageLinks(() => this.reading, log);
        this.passages = passages;
        // The extension's own tools: over MCP for Claude Code, called in place by a mind on an API.
        const ownTools: McpTool[] = [
            ...proposals.tools(),
            ...mascotTools({
                electronPath: this.runtime.electronPath, overlayDir, home, tmpDir: this.tmpDir,
                offer: (m) => void this.offerMascot(m),
            }),
        ];
        const effort = cfg.get<string>("effort") || "";
        const perception = {
            log,
            perceive: (reason: Parameters<Mind["requestPerception"]>[0]) => {
                const events = this.events.slice();
                const runs = this.runs.take();
                const handled = this.handling.pending(Date.now());
                const notes = this.notes.pending();
                const r = this.writer.render(reason, sensors.snapshot(), {
                    ...sensors.state(), events: [...events, ...notes.lines, ...(handled ? [handled.line] : [])], runs: runs.runs, runsSkipped: runs.skipped,
                });
                return { ...r, commit: () => { r.commit(); this.events.splice(0, events.length); runs.commit(); notes.heard(); handled?.heard(); } };
            },
            invalidate: () => this.writer.invalidate(),
        };

        let mind: Mind;
        if (runtime.provider === "claude") {
            const tools = new McpServer(MCP_SERVER_NAME, ownTools, log);
            this.tools = tools;
            mind = new ClaudeMind({
                ...perception,
                claudePath: runtime.claudePath,
                model: cfg.get<string>("model")?.trim() || defaultModel("claude"),
                effort,
                configDir,
                systemPromptFile: this.writePrivate("system-prompt.md", prompt),
                settingsFile: this.writePrivate("settings.json", JSON.stringify(this.settingsFor(configDir))),
                memoryDir: home,
                workspaceDir,
                mcpConfigFile: path.join(this.tmpDir, "tools.json"),
                // (Claude Code keeps it within the model's window)
                compactWindow: context,
                debug,
                onTraffic: this.console ? (dir, line) => this.console?.traffic(dir, line) : undefined,
            });
        } else if (runtime.provider === "antigravity") {
            const tools = new McpServer(MCP_SERVER_NAME, ownTools, log);
            this.tools = tools;
            this.writePrivate(path.join(".agents", "agents", "euterpe.md"), agentDefinition(prompt));
            mind = new AgyMind({
                ...perception,
                agyPath: runtime.agyPath,
                model: cfg.get<string>("agyModel")?.trim() ?? "",
                effort,
                models: runtime.models,
                memoryDir: home,
                sessionDir: this.tmpDir,
                compactWindow: context,
                debug,
                onEvent: this.console ? (e) => this.console?.event(e) : undefined,
            });
        } else if (runtime.provider === "copilot") {
            mind = new OpenAIMind({
                ...perception,
                baseURL: "",
                name: COPILOT_NAME,
                auth: "on your GitHub Copilot plan, through VS Code",
                apiKey: "",
                model: runtime.model,
                effort,
                api: "chat",
                instructions: prompt,
                tools: [...agentTools({ home, tmpDir: this.tmpDir }), ...ownTools],
                webSearch: false,
                openaiExtras: false,
                compactWindow: contextWithin(context, runtime.context),
                client: runtime.api,
                describeFailure: describeCopilotFailure,
                debug,
                onEvent: this.console ? (e) => this.console?.event(e) : undefined,
            });
        } else {
            const { endpoint } = runtime;
            // OpenAI's own servers are the Responses API's home, and xAI's service for Grok plans
            // speaks it too; Chat Completions is what every provider speaks.
            const responses = endpoint.openai || !!endpoint.plan;
            mind = new OpenAIMind({
                ...perception,
                baseURL: endpoint.baseURL,
                name: endpoint.plan ? planName(endpoint.plan) : undefined,
                apiKey: runtime.provider === "openai" ? runtime.apiKey : "",
                plan: endpoint.plan && runtime.plan ? { id: endpoint.plan, auth: runtime.plan } : undefined,
                model: runtime.model,
                effort,
                api: responses ? "responses" : "chat",
                instructions: prompt,
                tools: [...agentTools({ home, tmpDir: this.tmpDir }), ...ownTools],
                webSearch: responses,
                openaiExtras: responses,
                // (OpenAI bills a request past 272K input tokens at double rates: a reason for the default)
                compactWindow: contextWithin(context, runtime.context ?? 0),
                debug,
                onEvent: this.console ? (e) => this.console?.event(e) : undefined,
            });
        }
        this.mind = mind;

        // A silent look that fails now and then isn't worth bothering the writer about. One is when it
        // says something they need to know (a usage limit), and when looks fail before Euterpe has said
        // a word (they're waiting for its hello) or keep failing: told once, until a turn works again.
        let answered = false, failing = 0, told = false;
        mind.on("response", (r: MindResponse, turn: "chat" | "perception", view?: TurnView) => {
            answered = true;
            failing = 0;
            told = false;
            // (the edits it offered this turn go with its words)
            const offers = proposals.takeOffers();
            this.notes.update(r.notes, (note) => passages.link(note));
            if (!this.notes.count) { proposals.dropNoteOffers(); }
            // It read what the writer had just written, at their pause, and let them be.
            const looked = view?.reason === "pause" && !view.unchanged && !r.say && !r.action && !offers.length;
            this.show({ type: "mind", expression: r.expression, say: r.say && passages.link(r.say), notes: this.notes.count, action: r.action, ...(offers.length ? { offers } : {}), ...(looked ? { looked } : {}) });
            this.show({ type: "status", state: "idle" });
            this.hooks.onEvent?.({ kind: "response", response: r, turn, reason: view?.reason });
        });
        mind.on("thinking", () => this.show({ type: "status", state: "thinking" }));
        mind.on("turn-error", (text: string, turn: "chat" | "perception") => {
            proposals.dropOffers();
            this.show({ type: "status", state: "idle" });
            failing++;
            if (turn === "chat" || /limit|auth|log ?in|credit|key/i.test(text) || (!told && (!answered || failing > 1))) {
                told = true;
                this.show({ type: "error", text });
            }
            this.hooks.onEvent?.({ kind: "turn-error", text });
        });
        // The next perception carries the whole document again; say why.
        mind.on("compacted", () => {
            this.events.push("your conversation so far was summarized to keep it short, so the whole document comes again.");
            this.notes.remind();
        });
        mind.on("restarted", (n: number) => {
            log(`mind restarted (${n})`);
            this.show({ type: "error", text: "Euterpe's mind hiccuped and restarted — back now, still remembering the session." });
        });
        mind.on("died", (message: string) => {
            log(`mind died: ${message}`);
            if (!this.ending) {
                void vscode.window.showErrorMessage(message);
                void this.end(false);
            }
        });
        // The plan's sign-in ended (it wouldn't be renewed): the session waits for a new one.
        mind.on("signed-out", (why: string) => {
            log(`mind waits for a sign-in: ${why}`);
            this.signedOutWhy = why;
            this.show({ type: "status", state: "idle" });
            this.show({ type: "error", text: signInExpired(this.onPlan ?? "chatgpt") });
            this.hooks.onSignInWait?.(true);
            this.askToSignIn();
        });
        mind.on("restricted", (mode: string) => {
            void vscode.window.showWarningMessage(`Your ${providerName(provider)} setup doesn't let Euterpe skip permission prompts (it runs in "${mode}" mode, perhaps by your organization's policy), and nobody is there to answer them: Euterpe can read along and talk, but its tools — memory, edits, the web — will be refused.`);
        });
        // A usage limit on the writer's ChatGPT plan: the way to its settings, once a session (the looks would hit it again).
        let limitShown = false;
        mind.on("plan-limit", (why: string) => {
            if (limitShown) { return; }
            limitShown = true;
            void vscode.window.showWarningMessage(why, "Manage Usage").then((pick) => {
                if (pick) { void vscode.env.openExternal(vscode.Uri.parse(MANAGE_USAGE_URL)); }
            });
        });
        mind.on("model-refused", (failed: string, back: string) => {
            // The writer just picked it (Choose Model): the setting goes back too, or the next session would start on it.
            const key = modelSetting(provider);
            const settings = vscode.workspace.getConfiguration("euterpe");
            if (sameModel(settings.get<string>(key) ?? "", failed)) {
                void updateSetting(key, back);
            }
            const who = runtime.provider === "openai" ? runtime.endpoint.name : providerName(runtime.provider);
            // (Copilot only offers models that exist, and that the writer has)
            const maybe = runtime.provider === "copilot" ? "" : ": it may not exist, or you may not have access to it";
            void vscode.window.showWarningMessage(`${who} can't run Euterpe on ${modelName(failed, provider)}${maybe}. Euterpe is back on ${modelName(back, provider)}.`);
        });

        if (this.tools) {
            await this.tools.start();
            this.writeToolsConfig(this.tools, ownTools.map((t) => t.name));
        }
        if (this.ending || this.finished) { return; } // ended while it was starting
        // She wakes where she is, and reads while the first turn runs; what the writer said to her asleep comes after it.
        this.loading = false;
        this.show({ type: "sleep", on: false });
        if (!this.away) { this.panel?.setMode("here"); }
        mind.start();
        for (const { text, pictures } of this.unheard.splice(0)) { void mind.sendChat(text, pictures); }
        sensors.start();
        log(`session started on ${sensors.watched?.fileName ?? "no document yet"} (workspace ${workspaceDir})`);
        this.hooks.onEvent?.({ kind: "started" });
    }

    /** Waking takes a while: what she waits for (GitHub Copilot, say), said where she is. */
    waiting(what: string): void {
        if (this.loading && !this.ending) { this.show({ type: "sleep", on: true, waiting: what }); }
    }

    /** Where Euterpe is: in VS Code's panel, or away in her window. */
    get where(): "window" | "panel" {
        return this.away ? "window" : "panel";
    }

    /** "Talk to Euterpe": the panel's chat opens for it (true), wherever she is. */
    talkInPlace(): boolean {
        return !!this.panel && !this.ending && this.panel.talk();
    }

    /** The writer said something from VS Code ("Talk to Euterpe"): same path as the overlay chat. */
    chat(text: string): void {
        if (this.ending || this.finished) { return; }
        this.show({ type: "user-echo", text });
        this.talk(text);
    }

    /** A sign-in to the mind's plan (in this window or another): a mind that waited for one goes on. */
    signedIn(): void {
        if (!this.mind?.waitingForSignIn || this.ending) { return; }
        this.mind.resume();
        this.hooks.onSignInWait?.(false);
    }

    /** What the writer says reaches the mind; while it waits for a sign-in, it waits too, and they're asked again. */
    private talk(text: string, pictures: readonly Picture[] = []): void {
        if (!this.mind) { this.unheard.push({ text, pictures }); return; }   // (asleep: the mind hears it once it's there)
        if (this.mind.waitingForSignIn) {
            this.show({ type: "error", text: `Euterpe answers once you continue with ${planName(this.onPlan ?? "chatgpt")} in VS Code.` });
            // The first ask may have slipped into the notification center: they're asking for Euterpe now.
            this.askToSignIn(true);
        }
        void this.mind.sendChat(text, pictures);
    }

    /** The writer clicked the badge: the notes at once, as Euterpe wrote them, and the fixes that go with them. The mind hears of it at its next look. */
    private handOverNotes(): void {
        const text = this.notes.handOver();
        if (text === null) { return; }
        const offers = this.proposals?.takeNoteOffers() ?? [];
        this.show({ type: "notes", text, ...(offers.length ? { offers } : {}) });
    }

    /** The writer clicked a link to their text: there, in their editor, with the keyboard. */
    private async goTo(id: number): Promise<void> {
        let there = false;
        try {
            there = await this.passages?.open(id) ?? false;
        } catch (err) {
            this.hooks.log(`couldn't go to a passage: ${(err as Error).message}`);
        }
        if (!there && !this.finished) { this.show({ type: "error", text: "That text isn't there anymore." }); }
    }

    /**
     * The mind's sign-in ended: ask the writer to sign in again, and go on once they have. One ask
     * at a time, unless `again` (they spoke to Euterpe meanwhile).
     */
    private askToSignIn(again = false): void {
        const signIn = this.hooks.signIn, plan = this.onPlan;
        if ((this.askingSignIn && !again) || !signIn || !plan || this.ending) { return; }
        this.askingSignIn = true;
        void vscode.window.showWarningMessage(this.signedOutWhy, `Continue with ${planName(plan)}`).then(async (pick) => {
            try {
                if (pick && !this.ending && await signIn(plan)) { this.signedIn(); }
            } finally {
                this.askingSignIn = false;
            }
        });
    }

    /** The edit under review, if any. */
    get pendingEditId(): string | undefined {
        return this.proposals?.pendingId;
    }

    /** Accept or reject the edit under review; `id` (from a diff's buttons) must be the pending one. */
    decideEdit(accept: boolean, id?: string): void {
        if (accept) { void this.proposals?.accept(id); } else { this.proposals?.reject(id); }
    }

    /**
     * The file the mind means: the document it's watching by default, an open
     * document by the name perceptions use (or its path), else a path on disk,
     * relative to the workspace.
     */
    private resolveFile(file: string | undefined, workspaceDir: string): vscode.Uri {
        const watched = this.sensors?.watched ?? this.document;
        if (!file) {
            if (!watched) { throw new Error("The writer has no document open: name the file to change (absolute, or relative to the workspace)."); }
            return watched.uri;
        }
        const norm = (s: string) => {
            const p = s.replace(/\\/g, "/");
            return process.platform === "win32" ? p.toLowerCase() : p;
        };
        const wanted = norm(file);
        const open = vscode.workspace.textDocuments.find((d) =>
            isWatchable(d) && (norm(displayName(d.uri)) === wanted || norm(d.fileName) === wanted));
        return open?.uri ?? vscode.Uri.file(path.resolve(workspaceDir, file));
    }

    /**
     * End the session. With a goodbye, the mind gets a last perception and the
     * overlay gets time to show the answer before the exit animation.
     */
    end(goodbye = true): Promise<void> {
        if (this.ending) { return this.ending; }
        this.stopWaiting();
        this.ending = (async () => {
            this.hooks.onLeaving?.();
            this.sensors?.stop();
            const mind = this.mind;
            // A mind waiting for a sign-in has no goodbye to say.
            if (goodbye && mind?.alive && !mind.waitingForSignIn) {
                const r = await Promise.race([
                    mind.requestPerception("session_end"),
                    new Promise<null>((resolve) => setTimeout(() => resolve(null), GOODBYE_TIMEOUT_MS)),
                ]);
                if (r) {
                    await new Promise((resolve) => setTimeout(resolve, readingDelay(r.say)));
                }
            }
            // (from her window, she comes back to the panel asleep)
            this.clearSpare();
            await Promise.all([this.window?.shutdown(4_000, !this.away), this.panel?.shutdown(4_000)]);
            this.teardown();
        })();
        return this.ending;
    }

    /** Immediate teardown, no goodbye (VS Code is closing). */
    dispose(): void {
        this.sensors?.stop();
        this.window?.dispose();
        this.panel?.dispose();
        this.mind?.dispose(true);
        this.teardown();
    }

    private teardown(): void {
        if (this.finished) { return; }
        this.finished = true;
        this.stopWaiting();
        this.sensors?.dispose();
        this.mind?.dispose();
        this.proposals?.dispose();   // an edit still under review is withdrawn, its diff closed
        this.passages?.dispose();
        this.tools?.close();
        this.clearSpare();
        this.window?.dispose();
        this.panel?.dispose();
        for (const w of this.watchers.splice(0)) { w.dispose(); }
        // Terminal stays open for post-mortem reading; the next session replaces it.
        this.console?.sessionEnded();
        // The mind read these when it started; a restart (--resume) happens before teardown.
        if (this.tmpDir) {
            try { fs.rmSync(this.tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
        }
        this.hooks.log("session ended");
        this.hooks.onEvent?.({ kind: "ended" });
        this.hooks.onEnded();
    }

    /** To Euterpe, wherever she is: the panel always hears it, and her window, while there's one. */
    private show(msg: ToOverlay): void {
        this.scene.record(msg);
        this.panel?.send(msg);
        this.window?.send(msg);
    }

    private heard(msg: FromPanelSession, from: "panel" | "window"): void {
        switch (msg.type) {
            case "chat": {
                const pictures = validPictures(msg.pictures), thumbs = pictures.map((p) => p.thumb).filter(Boolean);
                if (!msg.text && !pictures.length) { return; }
                this.show({ type: "user-echo", text: msg.text, ...(thumbs.length ? { thumbs } : {}) });
                this.talk(msg.text, pictures);
                return;
            }
            case "notes": this.handOverNotes(); return;
            case "passage": void this.goTo(msg.id); return;
            case "close":
                this.hooks.log(`writer closed Euterpe from ${from === "panel" ? "the panel" : "its window"}`);
                void this.end(true);
                return;
            case "proposal":
                if (msg.decision === "accept") { void this.proposals?.accept(msg.id); }
                else if (msg.decision === "reject") { this.proposals?.reject(msg.id); }
                else if (msg.decision === "show") { void this.proposals?.show(msg.id); }
                return;
            case "carried":
                // (from where she is: the panel's page keeps her while she's away, out of reach)
                if ((from === "window") !== this.away) { return; }
                this.inHand = false;
                if (this.handling.carried(msg.shaken === true, validWhereabouts(msg.to), Date.now())) { this.sensors?.wake("picked_up"); }
                return;
            // carried out of the panel, and back
            case "carry": this.pickedUp(); return;
            case "warm": if (from === "panel" && !this.away) { this.spare(); } return;
            case "out": this.carryOut(msg.at); return;
            case "in": this.carryIn(); return;
            case "drop": this.letGo(msg.at); return;
            case "rect": this.window?.control({ type: "panel-rect", rect: msg.rect }); return;
            case "taken": if (from === "window") { this.tookOver(); } return;
            case "over-panel": if (from === "window") { this.panel?.over(msg.on); } return;
            case "into-panel": if (from === "window") { this.callBack({ cx: msg.cx, cy: msg.cy }); } return;
            // her window's menu, the panel's button
            case "panel": case "callBack": this.callBack(); return;
            case "letOut": if (from === "panel") { void this.moveOut(); } return;
            // where she goes, out of it
            case "stay": if (typeof msg.stay === "boolean") { this.hooks.onPlace?.(msg.stay); } return;
            case "place-asked": this.hooks.onPlaceAsked?.(msg.settings === true); return;
        }
    }

    /** Picked up in the panel. Again, while her window was still coming to where they let her go: it waits for where they take her now. */
    private pickedUp(): void {
        const coming = this.carrying === "dropped" && !this.away;
        if (coming) { this.window?.control({ type: "standby" }); }
        this.carrying = coming ? "in" : null;
        this.inHand = true;
        this.spare();
    }

    /**
     * The pointer on her in the panel, or picked up there: a window gets ready, hidden, should they
     * carry her out of it (a window takes a moment to come up). It goes again once she's been back in
     * the panel a while.
     */
    private spare(): OverlayBridge | null {
        if (this.ending || this.finished || !this.opening) { return null; }
        if (!this.window) {
            const w = this.opening();
            this.window = w;
            w.on("message", (m: FromPanelSession) => { if (this.window === w) { this.heard(m, "window"); } });
            w.on("died", (why?: string, again?: boolean) => this.windowDied(w, why, again));
            const rect = this.runtime.panel.rect;
            if (rect) { w.control({ type: "panel-rect", rect }); }
            w.start().catch((err: Error) => this.windowDied(w, err.message));
        }
        this.keepSpare();
        return this.window;
    }

    /** Carried past the panel's edge: her window takes her there, in the writer's hand. */
    private carryOut(at: ArrivalAt): void {
        const w = this.spare();
        if (!w) { return; }
        this.carrying = "out";
        this.outAt = at;
        this.hooks.log("carried out of the panel");
        w.control({ type: "take-over", at, drag: true });
    }

    /** Back into the panel before they let go: she's in it again, the window waits. */
    private carryIn(): void {
        if (this.carrying !== "out") { return; }
        this.carrying = "in";
        this.outAt = null;
        this.hooks.log("carried back into the panel");
        this.window?.control({ type: "standby" });
        if (this.away) { this.moved(false); }
        this.keepSpare();
    }

    /** Let go out of the panel: her window puts her down there (one still coming up opens there, and she strains against the panel's edge till it does). */
    private letGo(at: ArrivalAt | null): void {
        const w = this.window;
        if (!w || this.carrying !== "out") {
            if (!this.away) { this.carrying = null; this.panel?.putDown(); }
            return;
        }
        this.carrying = "dropped";
        this.hooks.log(`let go out of the panel${w.ready ? "" : ", before her window is up"}`);
        if (w.ready) { w.control({ type: "drop" }); }
        else { w.control({ type: "take-over", at: at ?? this.outAt, drag: false, pop: true }); }
        this.outAt = null;
    }

    /** Her window shows her: the panel lets her go, and keeps the chat. */
    private tookOver(): void {
        if (this.away || this.carrying === "in" || this.ending) { return; }
        this.moved(true);
    }

    /** Euterpe's colour as it is now (the setting, or one the settings window's picker is trying), in her window. (The panel's page hears of it from PanelHost.) */
    recolor(): void {
        this.window?.recolor(accentColor());
    }

    /** "Move Out of the Panel": her window takes her where she stands in it (where it was last, if the panel can't tell). */
    async moveOut(): Promise<void> {
        if (this.away || !this.panel || this.ending) { return; }
        const at = await this.panel.handoff();
        const w = this.spare();
        if (!w || this.away) { return; }
        this.carrying = "dropped";
        w.control({ type: "take-over", at, drag: false });
    }

    /** Back into the panel (put down over it: there): her window hides, and goes after a while. */
    callBack(at?: { cx: number; cy: number }): void {
        if (!this.away || this.ending) { return; }
        this.carrying = null;
        this.window?.control({ type: "standby" });
        this.moved(false, at);
        void this.runtime.panel.reveal();
    }

    private moved(away: boolean, at?: { cx: number; cy: number }): void {
        this.away = away;
        this.panel?.setMode(away ? "away" : this.loading ? "asleep" : "here", at);
        if (away) { this.clearSpare(); } else { this.keepSpare(); }
        this.hooks.log(away ? "Euterpe is away in its window" : "Euterpe is back in the panel");
        this.hooks.onMoved?.(away);
        if (away && this.hooks.askPlace?.()) { this.window?.send({ type: "ask-place" }); }
    }

    /** The window waits a while longer for her, hidden. */
    private keepSpare(): void {
        this.clearSpare();
        if (this.away || !this.window) { return; }
        this.spareTimer = setTimeout(() => {
            this.spareTimer = null;
            const w = this.window;
            if (!w || this.away || this.carrying === "out" || this.carrying === "dropped") { return; }   // (she's on her way to it)
            this.window = null;
            void w.shutdown(1_000, true);
        }, SPARE_WINDOW_MS);
    }

    private clearSpare(): void {
        if (this.spareTimer) { clearTimeout(this.spareTimer); }
        this.spareTimer = null;
    }

    /** Her window is gone for good (it couldn't start, or kept closing): she's back in the panel. */
    private windowDied(w: OverlayBridge, why?: string, again?: boolean): void {
        if (this.window !== w) { return; }
        this.window = null;
        this.clearSpare();
        w.dispose();
        if (this.ending || this.finished) { return; }
        const wasAway = this.away;
        if (wasAway) { this.moved(false); }
        else if (this.carrying === "dropped") { this.carrying = null; this.panel?.putDown(); }
        if (why) { void vscode.window.showErrorMessage(`Euterpe's window couldn't start: ${why}`); }
        else if (wasAway) { void vscode.window.showWarningMessage(again ? "Euterpe's window keeps closing: it's back in the panel." : "Euterpe's window closed: it's back in the panel."); }
    }

    /** A directory the extension ships (overlay/, mind/). */
    private locate(dir: string): string {
        const full = path.join(this.extensionRoot, dir);
        if (!fs.existsSync(full)) { throw new Error(`cannot locate ${dir}/ in ${this.extensionRoot}`); }
        return full;
    }

    /** Write one of the session's files (`name` may be in a folder of its own), readable by the writer only; returns its path. */
    private writePrivate(name: string, content: string): string {
        const file = path.join(this.tmpDir, name);
        fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
        fs.writeFileSync(file, content, { encoding: "utf8", mode: 0o600 });
        return file;
    }

    /** Where the mind finds the extension's tool server, now that it listens: Claude Code's --mcp-config, or agy's `.agents/`. */
    private writeToolsConfig(tools: McpServer, names: string[]): void {
        if (this.runtime.provider === "antigravity") {
            this.writePrivate(path.join(".agents", "mcp_config.json"), JSON.stringify(agyMcpConfig(MCP_SERVER_NAME, tools.url, tools.headers, names)));
        } else {
            this.writePrivate("tools.json", JSON.stringify(tools.config()));
        }
    }

    private assemblePrompt(home: string, persona: Persona, mascot: Mascot, provider: Provider, webSearch: boolean): string {
        const mindDir = this.locate("mind");
        const template = fs.readFileSync(path.join(mindDir, "system-prompt.md"), "utf8");
        return assemblePrompt(template, {
            firstMeeting: this.runtime.firstMeeting ? fs.readFileSync(path.join(mindDir, "first-meeting.md"), "utf8") : "", inPanel: !this.away && !this.inHand,
            persona: persona.body, memoryDir: home, platform: platformName(), editor: vscode.env.appName, cadence: CADENCE.text,
            body: mascot.body, mascotGuide: path.join(this.extensionRoot, "docs", "mascots.md"),
            web: webSearch ? "search and fetch the web" : "fetch web pages (there's no search tool, but a search engine's results page is a web page too)",
            fileTools: provider === "claude" ? "Write or Edit" : "write_file or edit_file",
        });
    }

    /** The body Euterpe wears now. */
    get wearing(): Mascot {
        return this.mascot;
    }

    /** The model the mind runs on now; undefined before it's there. */
    get model(): string | undefined {
        return this.mind?.model;
    }

    /** Another model for the mind (the writer picked one), from its next turn: why it was refused, or null. */
    changeModel(model: string): Promise<string | null> {
        if (!this.mind || this.ending) { return Promise.resolve(null); }
        return this.mind.setModel(model);
    }

    /** A new body (the writer picked one): the old one walks off, the new one in, and the mind hears of it. */
    changeMascot(m: Mascot): void {
        if (!this.panel || this.ending || m.id === this.mascot.id) { return; }
        this.mascot = m;
        this.show({ type: "mascot", id: m.id, pack: m.pack });
        this.panel.wear(m);
        this.window?.wear(m);
        this.events.push(`you have a new body: ${m.name}, ${m.body}.`);
        this.hooks.log(`mascot: ${m.name}${m.file ? ` (${m.file})` : ""}`);
    }

    /** The mind made a mascot (offer_mascot): the writer decides whether it's worn. */
    private async offerMascot(m: Mascot): Promise<void> {
        for (;;) {
            const pick = await vscode.window.showInformationMessage(`Euterpe made you a mascot: ${m.name}. ${m.description} Wear it?`, "Wear It", "Preview", "Not Now");
            if (this.ending || this.finished) { return; }
            if (pick === "Preview") {
                await this.hooks.previewMascot?.(m);
                continue;
            }
            if (pick === "Wear It") {
                await updateSetting("mascot", m.id);
                this.changeMascot(m);
                this.events.push(`the writer is wearing ${m.name}, the mascot you made.`);
            } else {
                this.events.push(`the writer didn't put on ${m.name}, the mascot you offered${pick ? "" : " (they let the offer go by)"}. It stays in your mascots folder.`);
            }
            this.sensors?.wake("edit_review");
            return;
        }
    }

    /** euterpe.persona (the writer's own, or a bundled one), else the default. */
    private choosePersona(cfg: vscode.WorkspaceConfiguration, home: string): Persona {
        const mine = path.join(home, "personas");
        const { persona, missing } = choosePersona(cfg.get<string>("persona") ?? "", path.join(this.locate("mind"), "personas"), mine);
        if (missing) { this.hooks.log(`persona "${missing}" isn't in ${mine} or among the bundled ones: ${persona.name} instead`); }
        return persona;
    }

    /** The mind's --settings, with the sign-in part of the writer's own Claude settings carried over. */
    private settingsFor(configDir: string): Record<string, unknown> {
        const dir = configDir || process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");
        let user: unknown = null;
        try {
            user = JSON.parse(fs.readFileSync(path.join(dir, "settings.json"), "utf8"));
        } catch { /* no settings, or unreadable: the standard login needs none */ }
        const settings = mindSettings(user);
        const carried = Object.keys(settings).filter((k) => k !== "attribution" && k !== "env")
            .concat(Object.keys((settings.env as object | undefined) ?? {}).map((k) => `env ${k}`));
        if (carried.length) { this.hooks.log(`carried over from your Claude settings: ${carried.join(", ")}`); }
        return settings;
    }
}

/** The settings a session takes on when it starts, as it started with them. */
export interface StartedWith {
    persona: string;
    effort: string;
    contextSize: number;
    followActiveEditor: boolean;
    debugMind: boolean;
}

/** What a session runs on, found before it starts (see extension.ts). */
export interface SessionRuntime {
    /** The Electron executable for the overlay (electronRuntime.ts). */
    electronPath: string;
    /** VS Code's panel, Euterpe's home. */
    panel: PanelHost;
    /** What the mind runs on, as set: her colours and body while the mind is on the way. */
    provider: Provider;
    /** The mind, once it's ready; null if it can't come (the settings window says why). */
    mind: Promise<MindRuntime | null>;
    /** Euterpe and the writer haven't met yet (prompt.ts, haveMet): its instructions say so. */
    firstMeeting: boolean;
}

/**
 * What the mind runs on: Claude Code (claudeCli.ts), or an OpenAI-compatible API with the writer's
 * key, or their ChatGPT plan with their sign-in (`plan`, chatgpt.ts), or the models their GitHub
 * Copilot plan offers in VS Code (`api`, copilot.ts), or the Antigravity CLI (agyCli.ts) and the
 * models it offers, or their Grok plan with their sign-in (grok.ts): xAI's service, an
 * OpenAI-compatible API too. `context`: the model's window, in tokens, where it's known (0: unknown).
 */
export type MindRuntime =
    | { provider: "claude"; claudePath: string }
    | { provider: "antigravity"; agyPath: string; models: AgyModel[] }
    | { provider: "openai"; endpoint: Endpoint; apiKey: string; model: string; plan?: PlanAuth; context?: number }
    | { provider: "grok"; endpoint: Endpoint; model: string; plan: PlanAuth; context?: number }
    | { provider: "copilot"; model: string; context: number; api: ModelApi; /** The size when none is set (reading.ts defaultContext). */ defaultContext?: number };

/** VS Code's focus, and whether Euterpe stays in its window (euterpe.stayInWindow). */
function hostState(): HostState {
    return { focused: vscode.window.state.focused, stay: vscode.workspace.getConfiguration("euterpe").get<boolean>("stayInWindow") ?? true };
}

/** Time to read Euterpe's last words before the overlay plays its exit. */
function readingDelay(say: string | null): number {
    return say ? Math.min(10_000, 3_000 + 40 * say.length) : 1_500;
}
