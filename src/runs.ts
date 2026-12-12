// What the writer runs in VS Code — a command in its terminal, a program under its debugger — as
// perceptions carry it. Pure and vscode-free (runSensor.ts listens to VS Code and fills these), so
// it can be unit-tested: escape sequences stripped, output kept to its end, runs queued until a
// turn carrying them succeeds.

/** Something the writer ran, as the sensors caught it. */
export interface RunRecord {
    /** A command in one of VS Code's terminals, or a program under VS Code's debugger. */
    kind: "terminal" | "debug";
    /** The command line, or the debug configuration's name. */
    command: string;
    /** debug: the debugger (node, python, coreclr…). */
    debugger?: string;
    /** Where it ran, when the shell says. */
    cwd?: string;
    /** It ended, with this exit code (null: VS Code couldn't tell). Absent: it hasn't ended — it stopped on an exception. */
    exit?: number | null;
    /** debug: it stopped on an exception, as the debugger describes it. */
    exception?: string;
    /** The debugger says the exception was uncaught (most don't say either way). */
    uncaught?: true;
    /** From its start to its end (or to the exception). */
    durationMs?: number;
    /** The end of its output, escape sequences stripped. */
    output: string;
    /** Earlier output was cut. */
    truncated: boolean;
}

/** How much of a run's output is kept: its last few thousand characters. */
export const OUTPUT_CAP = 3_000;
/** Runs waiting for the mind beyond this many: the oldest go (the perception says how many). */
export const MAX_PENDING_RUNS = 5;
/** An escape sequence left open at the end of a chunk waits for the next one, up to this long. */
const MAX_CARRY = 8_192;

// One escape sequence, from its ESC (or 8-bit CSI): CSI, OSC (shell integration's 633 too), the
// string sequences (DCS, SOS, PM, APC), then the short ones (charset choices, keypad modes…).
// (A short one's final byte can't be one that opens a longer sequence: [ ] P X ^ _.)
const ESCAPE = /(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]|\x1b\][\s\S]*?(?:\x07|\x1b\\|\x9c)|\x1b[PX^_][\s\S]*?(?:\x1b\\|\x9c)|\x1b(?:[ -/]+[0-~]|[0-OQ-WYZ\\`-~])/y;
const ESCAPES = new RegExp(ESCAPE.source, "g");
/** Moving the cursor to a row and column: a terminal repainting (ConPTY does) means a new line. */
const CURSOR_TO = /^(?:\x1b\[|\x9b)[0-9;]*[Hf]$/;
/** Control characters left once the sequences are gone, but tab, newline, carriage return and backspace. */
const CONTROLS = /[\x00-\x07\x0b\x0c\x0e-\x1f\x7f-\x9f]/g;

/** Text as a terminal shows it, less its escape sequences: colors, cursor moves, titles, shell integration marks. */
export function stripAnsi(text: string): string {
    return text.replace(ESCAPES, (seq) => (CURSOR_TO.test(seq) ? "\n" : "")).replace(CONTROLS, "");
}

/** The start of an escape sequence that the end of the text cut short: the rest may come in the next chunk. */
const PARTIAL = /(?:\x1b|(?:\x1b\[|\x9b)[0-?]*[ -/]*|\x1b\][^\x07\x9c\x1b]*\x1b?|\x1b[PX^_][^\x9c\x1b]*\x1b?|\x1b[ -/]+)$/y;

/**
 * Where an escape sequence cut short by the end of `raw` starts (the rest is in the next chunk),
 * or -1. A malformed one isn't waited for: its ESC goes with the other control characters.
 */
function unfinishedEscape(raw: string): number {
    for (let i = nextEscape(raw, 0); i >= 0;) {
        ESCAPE.lastIndex = i;
        if (ESCAPE.test(raw)) {
            i = nextEscape(raw, ESCAPE.lastIndex);
            continue;
        }
        PARTIAL.lastIndex = i;
        if (PARTIAL.test(raw)) { return i; }
        i = nextEscape(raw, i + 1);
    }
    return -1;
}

function nextEscape(s: string, from: number): number {
    const esc = s.indexOf("\x1b", from);
    const csi = s.indexOf("\x9b", from);
    return esc < 0 ? csi : csi < 0 ? esc : Math.min(esc, csi);
}

/** A line as it ends up on screen: a carriage return writes over it, a backspace takes a character back. */
function settleLine(line: string): string {
    const cr = line.lastIndexOf("\r");
    if (cr >= 0) { line = line.slice(cr + 1); }
    if (!line.includes("\b")) { return line; }
    let out = "";
    for (const ch of line) { out = ch === "\b" ? out.slice(0, -1) : out + ch; }
    return out;
}

/**
 * The end of a run's output, as it streams in: escape sequences stripped (one cut between two
 * chunks waits for the rest), carriage returns writing over their line (a progress bar is one
 * line, not a thousand), and only the last `cap` characters kept, from the start of a line.
 */
export class OutputTail {
    /** The kept output; its last line may still be written to. */
    private text = "";
    /** Raw text held back: an unfinished escape sequence, or a carriage return a newline may follow. */
    private carry = "";
    private cut = false;

    constructor(private readonly cap = OUTPUT_CAP) {}

    push(chunk: string): void {
        let raw = this.carry + chunk;
        this.carry = "";
        const open = unfinishedEscape(raw);
        if (open >= 0) {
            if (raw.length - open <= MAX_CARRY) { this.carry = raw.slice(open); }
            raw = raw.slice(0, open);
        }
        let clean = stripAnsi(raw);
        if (clean.endsWith("\r")) {
            this.carry = "\r" + this.carry;
            clean = clean.slice(0, -1);
        }
        if (!clean) { return; }
        const lines = clean.replace(/\r\n/g, "\n").split("\n");
        const lastBreak = this.text.lastIndexOf("\n");
        const head = this.text.slice(0, lastBreak + 1);
        lines[0] = this.text.slice(lastBreak + 1) + lines[0];
        // Finished lines lose their trailing blanks (a repaint pads them); the last one may go on.
        const settled = lines.map((l, i) => (i < lines.length - 1 ? settleLine(l).trimEnd() : settleLine(l)));
        this.text = head + settled.join("\n");
        this.trim();
    }

    /** The output kept so far, tidied: no trailing blanks, no runs of blank lines. */
    read(): { output: string; truncated: boolean } {
        const output = this.text
            .split("\n").map((l) => l.trimEnd()).join("\n")
            .replace(/\n{3,}/g, "\n\n")
            .replace(/^\n+|\n+$/g, "");
        return { output, truncated: this.cut };
    }

    /** What read() gives, and start over: the next read has only what comes after. */
    take(): { output: string; truncated: boolean } {
        const r = this.read();
        this.text = "";
        this.cut = false;
        return r;
    }

    private trim(): void {
        if (this.text.length <= this.cap) { return; }
        let kept = this.text.slice(this.text.length - this.cap);
        // From the start of a line, when one starts in the first half of what's kept.
        const nl = kept.indexOf("\n");
        if (nl >= 0 && nl < this.cap / 2) { kept = kept.slice(nl + 1); }
        // (not half a surrogate pair)
        if (/^[\udc00-\udfff]/.test(kept)) { kept = kept.slice(1); }
        this.text = kept;
        this.cut = true;
    }
}

/** What a debugger tells of the exception it stopped on: its `stopped` event, and the answer to `exceptionInfo` if it gave one. */
export interface ExceptionFacts {
    stopped: { text?: string; description?: string };
    info?: {
        exceptionId?: string;
        description?: string;
        breakMode?: string;
        details?: { message?: string; typeName?: string; stackTrace?: string };
    } | null;
}

const EXCEPTION_CAP = 2_000;

/**
 * The exception, as the mind reads it: its type and message, then the stack when there is one.
 * Uncaught only when the debugger's break mode says so: "always" (break on every exception)
 * doesn't tell.
 */
export function describeException({ stopped, info }: ExceptionFacts): { text: string; uncaught?: true } {
    const id = info?.exceptionId || info?.details?.typeName;
    const message = info?.description || info?.details?.message;
    let head = message
        ? (id && !message.includes(id) ? `${id}: ${message}` : message)
        : id || stopped.text || stopped.description || "an exception";
    const stack = info?.details?.stackTrace;
    if (stack && !head.includes(stack.trim())) { head += `\n${stack}`; }
    let text = stripAnsi(head).replace(/\r\n?/g, "\n").trim();
    if (text.length > EXCEPTION_CAP) { text = text.slice(0, EXCEPTION_CAP) + "\n…"; }
    const mode = info?.breakMode;
    return mode === "unhandled" || mode === "userUnhandled" ? { text, uncaught: true } : { text };
}

/**
 * The runs the mind hasn't seen yet. A perception takes them, and they go once the turn carrying
 * them succeeds (commit), as the session's events do: a failed turn loses none. Past
 * MAX_PENDING_RUNS the oldest go, and the next perception says how many.
 */
export class PendingRuns {
    private items: { seq: number; run: RunRecord }[] = [];
    private seq = 0;
    /** The runs dropped for room that the mind hasn't heard of (not even as a number). */
    private dropped: number[] = [];

    constructor(private readonly max = MAX_PENDING_RUNS) {}

    add(run: RunRecord): void {
        this.items.push({ seq: ++this.seq, run });
        if (this.items.length > this.max) {
            this.dropped.push(this.items.shift()!.seq);
        }
    }

    get size(): number {
        return this.items.length;
    }

    /** The runs for the next perception, and how many earlier ones went; commit() once its turn succeeded. */
    take(): { runs: RunRecord[]; skipped: number; commit(): void } {
        // Everything up to the newest run taken is told once this turn succeeds, shown or counted
        // (a run shown, then dropped for room while the turn ran, was seen all the same).
        const last = this.items.at(-1)?.seq ?? this.dropped.at(-1) ?? 0;
        return {
            runs: this.items.map((i) => i.run),
            skipped: this.dropped.length,
            commit: () => {
                this.items = this.items.filter((i) => i.seq > last);
                this.dropped = this.dropped.filter((s) => s > last);
            },
        };
    }
}
