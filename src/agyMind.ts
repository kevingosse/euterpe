// Euterpe's mind on Antigravity: a persistent `agy` headless process (stream-json in and out), on the
// writer's own Antigravity sign-in. Google's terms allow running the unmodified Antigravity CLI
// headless from another program. Who Euterpe is comes as a custom agent (--agent), and the
// extension's own tools as an MCP server: both in the session's private folder, which joins agy's
// workspace (--add-dir), where agy finds them in `.agents/`. The writer's own folder doesn't join it:
// agy would read its AGENTS.md, which is for coding agents, and the mind reaches any file anyway.
//
// agy takes no control messages on stdin: a model switch, or a turn stuck for minutes, restarts it on
// the same conversation (--conversation). It summarizes the conversation by itself near the model's
// window; Euterpe asks it to (/compact) once the conversation outgrows Euterpe's context size, as
// Claude Code does with CLAUDE_CODE_AUTO_COMPACT_WINDOW. vscode-free, for the tests.

import { ChildProcess, spawn } from "child_process";
import * as fs from "fs";
import * as path from "path";
import { agyEnv, AgyModel, agyModelArgs, agyOffers, isAgySignInFailure } from "./agyCli";
import { CONTEXT_MARGIN, DEFAULT_CONTEXT } from "./reading";
import { Mind, MindOptions, TurnFailure } from "./mind";
import type { MindEvent } from "./mindConsole";
import type { Picture } from "./protocol";

/** The custom agent Euterpe is, to agy (`.agents/agents/euterpe.md` in the session's folder). */
export const AGY_AGENT = "euterpe";

/**
 * A working agent's toolset, by agy's own names (the model knows them as read_file, write_file,
 * edit_file…). Left out: subagents, the browser, scheduling and messages, which work in the
 * background, outside the extension's turn-taking, and image generation.
 */
export const AGY_TOOLS = [
    "view_file", "list_dir", "find_by_name", "grep_search", "write_to_file", "replace_file_content", "multi_replace_file_content",
    "run_command", "command_status", "search_web", "read_url_content",
];

export interface AgyMindOptions extends MindOptions {
    agyPath: string;
    /** "" = agy's default effort. */
    effort: string;
    /** The models agy offers (`agy models`): the effort picks among a model's slugs. */
    models: readonly AgyModel[];
    /** The mind's working directory: Euterpe's home. */
    memoryDir: string;
    /** The session's private folder: its `.agents/` holds the agent and the tools (written by the session). */
    sessionDir: string;
    /** Past this many tokens, less the margin, the conversation is summarized (euterpe.contextSize, reading.ts). */
    compactWindow?: number;
    /** Mirror the raw stream-json traffic into the log. */
    debug: boolean;
    /** What the debug console shows. */
    onEvent?: (e: MindEvent) => void;
    /** Injectable for tests. */
    spawnProcess?: (command: string, args: string[], cwd: string) => ChildProcess;
}

/** The custom agent: Euterpe's system prompt, and the tools it works with. */
export function agentDefinition(prompt: string): string {
    return ["---", `name: ${AGY_AGENT}`, "description: Euterpe, a writing companion.", `tools: [${AGY_TOOLS.join(", ")}]`, "---", "", prompt].join("\n");
}

/**
 * The MCP config that points agy at the extension's tool server (`.agents/mcp_config.json`). Each tool
 * is eager: the model calls it by name, rather than looking it up first.
 */
export function agyMcpConfig(name: string, url: string, headers: Record<string, string>, tools: readonly string[]): object {
    return { mcpServers: { [name]: { serverUrl: url, headers, tools: Object.fromEntries(tools.map((t) => [t, { eager: true }])) } } };
}

/** The agy arguments: stream-json both ways, Euterpe as the agent, no permission prompts (no one would answer them). */
export function buildAgyArgs(o: { sessionDir: string; model: string; effort: string; conversation: string }): string[] {
    const args = [
        "--input-format", "stream-json",
        "--output-format", "stream-json",
        "--agent", AGY_AGENT,
        "--dangerously-skip-permissions",
        "--add-dir", o.sessionDir,
    ];
    if (o.model) { args.push("--model", o.model); }
    if (o.effort) { args.push("--effort", o.effort); }
    if (o.conversation) { args.push("--conversation", o.conversation); }
    return args;
}

const MAX_RESTARTS = 3;
const STDERR_TAIL = 20;
/** How long agy gets to stop by itself before it's killed. */
const STOP_GRACE_MS = 5_000;
/** How long a summary may take before agy is taken for stuck. */
const COMPACT_TIMEOUT_MS = 180_000;

/** Tokens, as agy counts them in a step's or a result's usage. */
interface Usage { input: number; cached: number; output: number }

const usageOf = (u: any): Usage => ({ input: Number(u?.input_tokens) || 0, cached: Number(u?.cache_read_tokens) || 0, output: Number(u?.output_tokens) || 0 });

/**
 * The mind on Antigravity: a persistent `agy` process, restarted on the same conversation when it
 * has to be (a model switch, a stuck turn, a crash).
 */
export class AgyMind extends Mind {
    private proc: ChildProcess | null = null;
    private buffer = "";
    private conversation = "";
    private restarts = 0;
    private okTurnsThisProcess = 0;
    private stderrLines: string[] = [];
    /** agy has to start again: on another model, or without the effort it refused. Once it's idle. */
    private restartWanted = false;
    /** The process being stopped on purpose: when it's gone, the next one resumes the conversation. */
    private stopping: ChildProcess | null = null;
    /** The process stopped because its turn was stuck. */
    private stuck: ChildProcess | null = null;
    /** agy refused the effort with the model it runs: it runs without one. */
    private noEffort = false;
    /** Euterpe asked agy to summarize the conversation, and waits for it. */
    private compacting = false;
    private compactTimer: NodeJS.Timeout | null = null;
    private compactFailures = 0;
    /** The conversation's size at the last model call, in tokens. */
    private context = 0;
    /** agy's usage counts run over the whole conversation: the last ones, for each turn's own. */
    private totals: Usage = { input: 0, cached: 0, output: 0 };
    private turnStarted = 0;
    /** The pictures the writer pasted so far, as files. */
    private pictures = 0;
    /** What agy said when it failed with no turn in flight (at its start, say): why it stopped. */
    private lastError = "";
    private loggedReady = false;
    private warnedRestricted = false;

    constructor(private readonly opts: AgyMindOptions) {
        super(opts);
    }

    private get compactAt(): number {
        return Math.max(50_000, (this.opts.compactWindow ?? DEFAULT_CONTEXT) - CONTEXT_MARGIN);
    }

    // ---------- process ----------

    protected launch(_resume: boolean): void {
        const chosen = agyModelArgs(this.opts.models, this.currentModel, this.noEffort ? "" : this.opts.effort);
        const args = buildAgyArgs({ sessionDir: this.opts.sessionDir, model: chosen.model, effort: chosen.effort, conversation: this.conversation });
        this.opts.log(`${this.conversation ? `resuming conversation ${this.conversation} on` : "spawning"} ${this.opts.agyPath}${chosen.model ? ` (${chosen.model}${chosen.effort ? `, ${chosen.effort}` : ""})` : ""}`);
        if (this.opts.debug) { this.opts.log(`args: ${JSON.stringify(args)}`); }
        this.restartWanted = false;

        // The mind lives in Euterpe's home, its memory: the same folder in every session, whatever the writer has open.
        const proc = this.opts.spawnProcess
            ? this.opts.spawnProcess(this.opts.agyPath, args, this.opts.memoryDir)
            : spawn(this.opts.agyPath, args, { cwd: this.opts.memoryDir, stdio: ["pipe", "pipe", "pipe"], windowsHide: true, env: agyEnv(process.env) });
        this.proc = proc;
        this.buffer = "";
        this.okTurnsThisProcess = 0;
        this.lastError = "";

        proc.stdout!.setEncoding("utf8");
        proc.stdout!.on("data", (chunk: string) => { if (proc === this.proc) { this.onStdout(chunk); } });
        proc.stderr!.setEncoding("utf8");
        proc.stderr!.on("data", (chunk: string) => {
            for (const l of chunk.split(/\r?\n/)) {
                if (!l.trim()) { continue; }
                this.stderrLines.push(l.trim());
                this.opts.log(`[agy stderr] ${l.trim()}`);
            }
            this.stderrLines.splice(0, Math.max(0, this.stderrLines.length - STDERR_TAIL));
        });
        // Writing to a pipe whose process just died raises EPIPE; unhandled, it would take the extension host down.
        proc.stdin!.on("error", (err) => this.opts.log(`agy stdin error: ${err.message}`));
        proc.on("exit", (code) => this.onExit(proc, code));
        proc.on("error", (err) => this.onSpawnError(proc, err));
    }

    private onSpawnError(proc: ChildProcess, err: Error): void {
        if (proc !== this.proc) { return; }
        this.proc = null;
        this.opts.log(`agy spawn error: ${err.message}`);
        this.die(`Could not run \`${this.opts.agyPath}\` (${err.message}). Is the Antigravity CLI installed? Set euterpe.agyPath if it isn't on PATH.`);
    }

    private onExit(proc: ChildProcess, code: number | null): void {
        if (proc !== this.proc) { return; }
        this.proc = null;
        this.endCompaction();
        const planned = this.stopping === proc;
        const stuck = this.stuck === proc;
        this.stopping = this.stuck = null;
        this.opts.log(`agy exited with code ${code}`);
        if (this.disposed || this.isDead) { return; }

        const inflight = this.inflight;
        if (inflight && stuck) {
            this.failTurn("Euterpe got stuck on that one for minutes and let it go.", "other");
        } else if (inflight) {
            this.inflight = null;
            this.opts.invalidate();
            inflight.turn.waiters.forEach((w) => w(null));
            if (inflight.turn.kind === "chat") {
                this.emit("turn-error", "Euterpe lost the thread mid-answer — could you say that again?", "chat");
            }
        }
        // Stopped on purpose, or after a refusal that wants it on another model: back at once, on the same conversation.
        if (planned || stuck || this.restartWanted) {
            this.launch(true);
            this.pump();
            return;
        }
        // A process that never managed a turn won't do better on a retry (not signed in, a broken install).
        if (this.okTurnsThisProcess === 0 || this.restarts >= MAX_RESTARTS) {
            const said = this.lastError;
            this.die(said && (isAgySignInFailure(said) || isAgyModelFailure(said)) ? describeAgyFailure({ error: said }, false)
                : this.okTurnsThisProcess === 0 ? `Euterpe's mind (agy) exited with code ${code} before answering.${this.stderrSuffix()}`
                : `Euterpe's mind (agy) crashed ${this.restarts + 1} times.${this.stderrSuffix()}`);
            return;
        }
        this.opts.invalidate();
        this.restarts++;
        this.opts.log(`resuming the conversation (restart ${this.restarts}/${MAX_RESTARTS})`);
        this.emit("restarted", this.restarts);
        setTimeout(() => {
            if (this.disposed || this.isDead) { return; }
            this.launch(true);
            this.pump();
        }, 1000);
    }

    private stderrSuffix(): string {
        const tail = this.stderrLines.slice(-6).join(" · ");
        return tail ? ` Last output: ${tail.slice(0, 600)}` : "";
    }

    /** Stop agy to start it again (restartWanted), once nothing is in flight. */
    private restartWhenIdle(): void {
        const proc = this.proc;
        if (!this.restartWanted || !proc || this.inflight || this.compacting || this.stopping) { return; }
        this.stopping = proc;
        try { proc.stdin?.end(); } catch { /* gone already */ }
        const timer = setTimeout(() => { if (this.stopping === proc) { try { proc.kill(); } catch { /* gone */ } } }, STOP_GRACE_MS);
        timer.unref?.();
    }

    /**
     * Use `model` from the next turn: agy starts again on it, with the conversation. A model agy
     * doesn't offer is refused at once.
     */
    protected requestModel(model: string): Promise<string | null> {
        if (this.opts.models.length && !agyOffers(this.opts.models, model)) {
            return Promise.resolve(`Antigravity doesn't offer ${model}.`);
        }
        this.noEffort = false;
        if (this.proc) {
            this.restartWanted = true;
            this.restartWhenIdle();
        }
        return Promise.resolve(null);
    }

    protected shutdown(now: boolean): void {
        this.endCompaction();
        const proc = this.proc;
        this.proc = null;
        if (!proc) { return; }
        try { proc.stdin?.end(); } catch { /* ignore */ }
        if (now) {
            try { proc.kill(); } catch { /* ignore */ }
        } else {
            setTimeout(() => { try { proc.kill(); } catch { /* ignore */ } }, 3000);
        }
    }

    /** agy has no way to stop a turn from stdin: it's stopped, and starts again on the same conversation. */
    protected interruptTurn(): void {
        const proc = this.proc;
        if (!proc) { return; }
        this.stuck = proc;
        try { proc.kill(); } catch { /* gone */ }
    }

    // ---------- turns ----------

    protected canSend(): boolean {
        return this.proc !== null && !this.restartWanted && !this.compacting && this.stopping === null;
    }

    protected sendTurn(text: string, pictures: readonly Picture[]): void {
        this.turnStarted = Date.now();
        this.opts.onEvent?.({ kind: "sent", text, pictures: pictures.length });
        this.write(pictures.length ? `${text}\n${this.asFiles(pictures)}` : text);
    }

    /** agy takes only words on stdin (a picture there ends it): pictures go through the session's folder, for the mind to open. */
    private asFiles(pictures: readonly Picture[]): string {
        try {
            const dir = path.join(this.opts.sessionDir, "pictures");
            fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
            const files = pictures.map((p) => {
                const file = path.join(dir, `${++this.pictures}.${p.mimeType === "image/png" ? "png" : "jpg"}`);
                fs.writeFileSync(file, Buffer.from(p.data, "base64"), { mode: 0o600 });
                return file;
            });
            return `[What the writer pasted with that, as image files: open each one with your file tool before you answer.]\n${files.join("\n")}`;
        } catch (err) {
            this.opts.log(`couldn't pass on what the writer pasted: ${(err as Error).message}`);
            return "[The writer pasted a picture with that, but it couldn't be passed on to you: say so.]";
        }
    }

    private write(content: string): void {
        const line = JSON.stringify({ event: "user", message: { content } });
        if (this.opts.debug) { this.opts.log(`[mind >>] ${line}`); }
        this.proc?.stdin?.write(line + "\n");
    }

    /** Ask agy to summarize the conversation now; turns wait meanwhile. */
    private compact(): void {
        this.compacting = true;
        this.opts.log(`the conversation holds ${this.context} tokens: summarizing it`);
        this.write("/compact");
        const proc = this.proc;
        this.compactTimer = setTimeout(() => {
            if (!this.compacting || this.proc !== proc || !proc) { return; }
            this.opts.log("the summary didn't come: restarting agy");
            this.stopping = proc;
            try { proc.kill(); } catch { /* gone */ }
        }, COMPACT_TIMEOUT_MS);
        this.compactTimer.unref?.();
    }

    private endCompaction(): void {
        this.compacting = false;
        if (this.compactTimer) { clearTimeout(this.compactTimer); this.compactTimer = null; }
    }

    private onStdout(chunk: string): void {
        this.buffer += chunk;
        let nl: number;
        while ((nl = this.buffer.indexOf("\n")) >= 0) {
            const line = this.buffer.slice(0, nl).trim();
            this.buffer = this.buffer.slice(nl + 1);
            if (!line) { continue; }
            if (this.opts.debug) { this.opts.log(`[mind <<] ${line}`); }
            let msg: any;
            try {
                msg = JSON.parse(line);
            } catch {
                this.opts.log(`unparseable stdout line: ${line.slice(0, 200)}`);
                continue;
            }
            if (msg?.event === "init") { this.onInit(msg); }
            else if (msg?.event === "step_update") { this.onStep(msg.step_update ?? {}); }
            else if (msg?.event === "result") { this.onResult(msg.result ?? {}); }
        }
    }

    private onInit(msg: any): void {
        const init = msg.init ?? {};
        if (typeof msg.conversation_id === "string" && msg.conversation_id) { this.conversation = msg.conversation_id; }
        const model = init.model ? `model ${init.model}` : "Antigravity's default model";
        if (!this.loggedReady) {
            this.loggedReady = true;
            this.opts.log(`mind ready: ${model}, agent ${init.agent ?? "?"}, conversation ${this.conversation}`);
            this.opts.onEvent?.({ kind: "ready", text: `${model} via Antigravity · conversation ${this.conversation}` });
        } else {
            this.opts.log(`mind back: ${model}`);
        }
        // An organization's policy can forbid skipping permission prompts; with no one to answer them, tools would be refused.
        if (typeof init.permission_mode === "string" && init.permission_mode !== "always-proceed" && !this.warnedRestricted) {
            this.warnedRestricted = true;
            this.opts.log(`permission mode is ${init.permission_mode}, not always-proceed`);
            this.emit("restricted", init.permission_mode);
        }
    }

    private onStep(step: any): void {
        if (step.state !== "DONE") { return; }
        if (step.usage) {
            const u = usageOf(step.usage);
            this.context = u.input + u.cached;
        }
        if (step.step_type === "checkpoint" && !this.compacting) {
            // agy summarized the conversation by itself (near the model's window).
            this.opts.log("conversation summarized by Antigravity");
            this.compacted();
        } else if (step.step_type === "tool") {
            const info = step.tool_info ?? {};
            this.opts.onEvent?.({ kind: "tool", name: String(step.tool_name ?? info.name ?? "?"), input: JSON.stringify(info.parameters ?? {}) });
            const error = info.error ? String(info.error.message ?? info.error.type ?? "error") : "";
            this.opts.onEvent?.({ kind: "tool-result", text: error || String(info.output ?? ""), error: !!error });
        }
    }

    private onResult(r: any): void {
        if (typeof r.conversation_id === "string" && r.conversation_id) { this.conversation = r.conversation_id; }
        const totals = usageOf(r.usage);
        const turn: Usage = { input: totals.input - this.totals.input, cached: totals.cached - this.totals.cached, output: totals.output - this.totals.output };
        this.totals = totals;
        const ok = r.status === "SUCCESS";
        const error = typeof r.error === "string" ? r.error.trim() : "";

        if (this.compacting) {
            this.endCompaction();
            if (ok) {
                this.compactFailures = 0;
                this.opts.log("conversation summarized");
                this.compacted();
            } else {
                this.compactFailures++;
                this.opts.log(`the summary failed (${r.status}): ${error.slice(0, 300)}`);
            }
            this.context = 0;   // known again at the next turn
            this.restartWhenIdle();
            this.pump();
            return;
        }
        if (!this.inflight) {
            if (!ok && error) { this.lastError = error; }
            this.opts.log(`a result with no turn in flight (${r.status}): ${(error || String(r.response ?? "")).slice(0, 200)}`);
            return;
        }
        const secs = (Date.now() - this.turnStarted) / 1000;
        if (ok) {
            this.okTurnsThisProcess++;
            const text = String(r.response ?? "");
            if (text.trim()) { this.opts.onEvent?.({ kind: "say", text }); }
            this.opts.onEvent?.({ kind: "turn", ok: true, secs, detail: `in ${turn.input} (cached ${turn.cached}) · out ${turn.output} · conversation ${this.context}` });
            // The next turns wait for the summary (canSend).
            if (this.context >= this.compactAt && this.compactFailures < 2 && this.proc) { this.compact(); }
            this.completeTurn(text);
            this.restartWhenIdle();
            return;
        }

        this.opts.log(`turn failed (${r.status}): ${error.slice(0, 400)}`);
        this.opts.onEvent?.({ kind: "turn", ok: false, secs, detail: error || String(r.status) });
        if (isEffortConflict(error) && !this.noEffort) {
            // agy's default model runs at an effort of its own: it runs without Euterpe's.
            this.opts.log("the model takes no effort: running without one");
            this.noEffort = true;
            this.restartWanted = true;
            if (!this.retryTurn()) { this.failTurn(describeAgyFailure(r, false), "other"); }
            this.restartWhenIdle();
            return;
        }
        const failure: TurnFailure = isAgySignInFailure(error) ? "sign-in" : isAgyModelFailure(error) ? "model" : "other";
        this.failTurn(describeAgyFailure(r, this.inflight?.interrupted ?? false), failure);
        this.restartWhenIdle();
    }
}

const MODEL_FAILURE = /invalid model selection|not recognized as a known model|model (\S+) (is )?not (available|supported)/i;
const EFFORT_CONFLICT = /conflicts with --effort/i;

/** A turn that failed because agy can't run the model it was given. */
export function isAgyModelFailure(error: string): boolean {
    return MODEL_FAILURE.test(error) && !EFFORT_CONFLICT.test(error);
}

/** agy refused the effort with the model ("--model gemini-4-neon-low conflicts with --effort=xhigh"). */
export function isEffortConflict(error: string): boolean {
    return EFFORT_CONFLICT.test(error);
}

/** A short explanation of a failed turn, for the writer. */
export function describeAgyFailure(r: any, interrupted: boolean): string {
    if (interrupted) { return "Euterpe got stuck on that one for minutes and let it go."; }
    const error = typeof r?.error === "string" ? r.error.trim() : "";
    if (isAgySignInFailure(error)) {
        return "Euterpe's mind couldn't sign in to Antigravity: run `agy` in a terminal to sign in, then start the session again.";
    }
    if (isAgyModelFailure(error)) {
        const model = error.match(/model (\S+) is not recognized/i)?.[1] ?? error.match(/--model "([^"]+)"/)?.[1] ?? "that model";
        return `Antigravity can't run Euterpe's mind on ${model}. Pick another with Euterpe: Choose Model.`;
    }
    if (error) {
        const first = error.split(/\r?\n/)[0];
        return first.length > 300 ? first.slice(0, 300) + "…" : first;
    }
    return `Euterpe's turn failed (${r?.status ?? "unknown error"}).`;
}
