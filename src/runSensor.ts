import * as vscode from "vscode";
import { describeException, ExceptionFacts, OutputTail, RunRecord } from "./runs";

// What the writer runs, heard from VS Code: commands in its terminal (through shell integration),
// and programs under its debugger. Silent while nothing runs. A program the debugger starts in a
// terminal (Python's, or Node's with "console": "integratedTerminal") is one run, the debug
// session's: its command there isn't told again.

/** After a command ends, the last of its output may still be on its way. */
const DRAIN_MS = 1_000;
/** A debugger asked VS Code to run the program in a terminal: the command it types there starts within this. */
const LAUNCH_CLAIM_MS = 10_000;
/** The program's command can end a little after its debug session: its output is waited for this long. */
const TERMINAL_WAIT_MS = 1_500;
/** How long the debugger has to describe an exception. */
const EXCEPTION_INFO_MS = 2_000;

interface Command {
    startedAt: number;
    tail: OutputTail;
    /** Its output, read to the end. */
    reading: Promise<void>;
    /** It ended and its output was read. */
    done: Promise<void>;
    finish(): void;
    exit?: number | null;
    /** The debug session that started it, which tells it. */
    owner?: Debugged;
}

/** A debug session, with the sessions under it (js-debug runs the program in a child session). */
interface Debugged {
    name: string;
    type: string;
    startedAt: number;
    tail: OutputTail;
    /** From the debugger's `exited` event. */
    exit?: number;
    /** When the debugger asked VS Code to run the program in a terminal, until a command there is the one. */
    launchAt?: number;
    /** The program's command in the terminal. */
    command?: Command;
    /** It attached to a command already running (auto attach, the JavaScript Debug Terminal): the command tells its end. */
    inside: boolean;
}

/** A debug adapter's message, as far as runs go (see the Debug Adapter Protocol). */
interface DapMessage {
    type?: string;
    event?: string;
    command?: string;
    body?: {
        category?: string;
        output?: unknown;
        exitCode?: unknown;
        reason?: string;
        threadId?: unknown;
        text?: string;
        description?: string;
    };
}

export class RunSensor implements vscode.Disposable {
    private readonly subscriptions: vscode.Disposable[] = [];
    private readonly commands = new Map<vscode.TerminalShellExecution, Command>();
    /** By their root session's id. */
    private readonly sessions = new Map<string, Debugged>();
    private stopped = false;

    constructor(private readonly ran: (run: RunRecord) => void) {
        const w = vscode.window;
        // Shell integration's events came with VS Code 1.93: before, the terminal goes unheard.
        if (typeof w.onDidStartTerminalShellExecution === "function" && typeof w.onDidEndTerminalShellExecution === "function") {
            this.subscriptions.push(
                w.onDidStartTerminalShellExecution((e) => this.commandStarted(e)),
                w.onDidEndTerminalShellExecution((e) => void this.commandEnded(e)),
            );
        }
        this.subscriptions.push(
            vscode.debug.registerDebugAdapterTrackerFactory("*", {
                createDebugAdapterTracker: (session) => {
                    this.debugged(session, true);
                    return { onDidSendMessage: (m: DapMessage) => this.heard(session, m) };
                },
            }),
            vscode.debug.onDidTerminateDebugSession((s) => void this.debugEnded(s)),
        );
    }

    dispose(): void {
        this.stopped = true;
        this.subscriptions.forEach((s) => s.dispose());
        this.subscriptions.length = 0;
        this.commands.clear();
        this.sessions.clear();
    }

    // ---------- the terminal ----------

    private commandStarted(e: vscode.TerminalShellExecutionStartEvent): void {
        if (this.stopped) { return; }
        let stream: AsyncIterable<string>;
        try {
            stream = e.execution.read(); // now, or the start of its output is lost
        } catch {
            return;
        }
        const tail = new OutputTail();
        let finish = () => { /* set below */ };
        const done = new Promise<void>((resolve) => { finish = resolve; });
        const reading = (async () => {
            try {
                for await (const data of stream) { tail.push(data); }
            } catch { /* the terminal went away */ }
        })();
        const command: Command = { startedAt: Date.now(), tail, reading, done, finish };
        // The program a debugger asked VS Code to run in a terminal.
        for (const d of this.sessions.values()) {
            if (d.launchAt !== undefined && !d.command && command.startedAt - d.launchAt <= LAUNCH_CLAIM_MS) {
                d.command = command;
                d.launchAt = undefined;
                command.owner = d;
                break;
            }
        }
        this.commands.set(e.execution, command);
    }

    private async commandEnded(e: vscode.TerminalShellExecutionEndEvent): Promise<void> {
        const command = this.commands.get(e.execution);
        if (!command) { return; } // it started before the session
        this.commands.delete(e.execution);
        const endedAt = Date.now();
        command.exit = e.exitCode ?? null;
        await Promise.race([command.reading, delay(DRAIN_MS)]);
        command.finish();
        if (this.stopped || command.owner) { return; }
        const line = e.execution.commandLine.value.trim();
        const out = command.tail.read();
        if (!line && !out.output) { return; } // Enter at an empty prompt
        const cwd = e.execution.cwd;
        this.ran({
            kind: "terminal",
            command: line || "(unknown)",
            ...(cwd ? { cwd: cwd.scheme === "file" ? cwd.fsPath : cwd.toString() } : {}),
            exit: command.exit,
            durationMs: endedAt - command.startedAt,
            ...out,
        });
    }

    // ---------- the debugger ----------

    /** The run a session belongs to: its root's. `create`: a new root starts one. */
    private debugged(session: vscode.DebugSession, create = false): Debugged | undefined {
        let root = session;
        while (root.parentSession) { root = root.parentSession; }
        let d = this.sessions.get(root.id);
        if (!d && create && !this.stopped) {
            const attach = root.configuration.request === "attach";
            d = {
                name: root.name,
                type: root.type,
                startedAt: Date.now(),
                tail: new OutputTail(),
                inside: attach && [...this.commands.values()].some((c) => !c.owner),
            };
            this.sessions.set(root.id, d);
        }
        return d;
    }

    private heard(session: vscode.DebugSession, m: DapMessage): void {
        if (this.stopped || !m || typeof m !== "object") { return; }
        const d = this.debugged(session);
        if (!d) { return; }
        const body = m.body;
        if (m.type === "event") {
            if (m.event === "output") {
                // Not "console": that's the debugger talking, not the program.
                if ((body?.category === "stdout" || body?.category === "stderr") && typeof body.output === "string") {
                    d.tail.push(body.output);
                }
            } else if (m.event === "exited") {
                if (typeof body?.exitCode === "number") { d.exit = body.exitCode; }
            } else if (m.event === "stopped" && body?.reason === "exception") {
                void this.exception(session, d, body);
            }
        } else if (m.type === "request" && m.command === "runInTerminal") {
            d.launchAt = Date.now();
        }
    }

    private async exception(session: vscode.DebugSession, d: Debugged, stopped: NonNullable<DapMessage["body"]>): Promise<void> {
        const at = Date.now();
        let info: ExceptionFacts["info"] = null;
        if (typeof stopped.threadId === "number") {
            // (a debugger that doesn't know the request refuses it)
            info = await Promise.race([
                Promise.resolve(session.customRequest("exceptionInfo", { threadId: stopped.threadId })).catch(() => null),
                delay(EXCEPTION_INFO_MS).then(() => null),
            ]);
        }
        if (this.stopped) { return; }
        const { text, uncaught } = describeException({ stopped, info });
        this.ran({
            kind: "debug",
            command: d.name,
            debugger: d.type,
            exception: text,
            ...(uncaught ? { uncaught } : {}),
            durationMs: at - d.startedAt,
            ...output(d),
        });
    }

    private async debugEnded(session: vscode.DebugSession): Promise<void> {
        if (session.parentSession) { return; } // its root tells the run
        const d = this.sessions.get(session.id);
        if (!d) { return; } // it started before the session
        this.sessions.delete(session.id);
        if (d.inside) { return; }
        const endedAt = Date.now();
        if (d.command) { await Promise.race([d.command.done, delay(TERMINAL_WAIT_MS)]); }
        if (this.stopped) { return; }
        this.ran({
            kind: "debug",
            command: d.name,
            debugger: d.type,
            exit: d.exit ?? d.command?.exit ?? null,
            durationMs: endedAt - d.startedAt,
            ...output(d),
        });
    }
}

/**
 * The output a debug run hasn't told yet: the program's terminal when it ran in one (the debugger
 * may echo some of it, from console calls), else what the debugger passed on.
 */
function output(d: Debugged): { output: string; truncated: boolean } {
    const own = d.tail.take();
    const terminal = d.command?.tail.take();
    return terminal?.output ? terminal : own;
}

function delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
