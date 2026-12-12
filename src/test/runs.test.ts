import * as assert from "node:assert/strict";
import { test } from "node:test";
import { describeException, OutputTail, PendingRuns, RunRecord, stripAnsi } from "../runs";

const ESC = "\x1b";

function run(command: string, over: Partial<RunRecord> = {}): RunRecord {
    return { kind: "terminal", command, exit: 0, output: "", truncated: false, ...over };
}

test("stripAnsi takes out colors, titles, shell integration marks and mode switches", () => {
    assert.equal(stripAnsi(`${ESC}[31mred${ESC}[0m and ${ESC}[1;32mbold green${ESC}[m`), "red and bold green");
    assert.equal(stripAnsi(`${ESC}]633;C\x07out${ESC}]633;D;0\x07`), "out");
    assert.equal(stripAnsi(`${ESC}]0;window title${ESC}\\text`), "text");
    assert.equal(stripAnsi(`${ESC}[?25l${ESC}(B${ESC}=${ESC}[2Kplain${ESC}[?25h`), "plain");
    assert.equal(stripAnsi(`${ESC}P+q544e${ESC}\\after`), "after");
    assert.equal(stripAnsi("bell\x07 and nul\x00 gone, tab\tkept"), "bell and nul gone, tab\tkept");
});

test("stripAnsi turns a repaint's cursor moves into line breaks", () => {
    // ConPTY moves the cursor to the next row instead of writing a newline.
    assert.equal(stripAnsi(`line one${ESC}[2;1Hline two`), "line one\nline two");
});

test("an escape sequence cut between two chunks is still stripped", () => {
    const t = new OutputTail();
    t.push(`ok ${ESC}[3`);
    t.push(`2mgreen${ESC}`);
    t.push("[0m done");
    assert.equal(t.read().output, "ok green done");

    const osc = new OutputTail();
    osc.push(`${ESC}]633;E;npm te`);
    osc.push("st\x07tests passed");
    assert.equal(osc.read().output, "tests passed");

    // A string terminator (ESC \) cut in two.
    const st = new OutputTail();
    st.push(`${ESC}]0;title${ESC}`);
    st.push("\\shown");
    assert.equal(st.read().output, "shown");
});

test("a malformed escape at the end of a chunk doesn't hold back the output after it", () => {
    const t = new OutputTail();
    t.push(`before${ESC}\nafter`);
    assert.equal(t.read().output, "before\nafter");
});

test("carriage returns write over their line: a progress bar is one line", () => {
    const t = new OutputTail();
    t.push("Downloading\n 10%");
    t.push("\r 55%");
    t.push("\r100%\r");
    t.push("\nDone.\r\n");
    assert.equal(t.read().output, "Downloading\n100%\nDone.");
});

test("a CRLF cut between two chunks is one line break", () => {
    const t = new OutputTail();
    t.push("first\r");
    t.push("\nsecond");
    assert.equal(t.read().output, "first\nsecond");
});

test("backspaces take characters back", () => {
    const t = new OutputTail();
    t.push("spin |\b/\b-\bdone\n");
    assert.equal(t.read().output, "spin done");
});

test("only the end of long output is kept, from the start of a line", () => {
    const t = new OutputTail(100);
    for (let i = 0; i < 50; i++) { t.push(`line ${i}\r\n`); }
    const { output, truncated } = t.read();
    assert.equal(truncated, true);
    assert.ok(output.length <= 100);
    assert.ok(output.endsWith("line 49"));
    assert.match(output, /^line \d+\n/, "starts at a line, not halfway into one");
    assert.ok(!output.includes("line 0\n"));
});

test("short output isn't marked cut; blank runs and trailing blanks are tidied", () => {
    const t = new OutputTail();
    t.push("\n\nresult   \n\n\n\n\nnext  \n\n");
    assert.deepEqual(t.read(), { output: "result\n\nnext", truncated: false });
});

test("take gives the output so far and starts over", () => {
    const t = new OutputTail(20);
    t.push("x".repeat(30));
    assert.deepEqual(t.take(), { output: "x".repeat(20), truncated: true });
    t.push("after");
    assert.deepEqual(t.read(), { output: "after", truncated: false });
});

test("describeException: type, message and stack, uncaught when the debugger says so", () => {
    // debugpy: the type in exceptionId, the message in description, the traceback in details.
    const py = describeException({
        stopped: { description: "Exception has occurred", text: "ZeroDivisionError" },
        info: {
            exceptionId: "ZeroDivisionError",
            description: "division by zero",
            breakMode: "unhandled",
            details: { stackTrace: '  File "main.py", line 3, in <module>\n    print(1 / 0)\n' },
        },
    });
    assert.equal(py.text, 'ZeroDivisionError: division by zero\n  File "main.py", line 3, in <module>\n    print(1 / 0)');
    assert.equal(py.uncaught, true);

    // js-debug: the description is the whole stack, the type already in it.
    const js = describeException({
        stopped: { description: "Paused on exception", text: "Error: boom" },
        info: { exceptionId: "Error", description: "Error: boom\n    at main (app.js:3:9)", breakMode: "always" },
    });
    assert.equal(js.text, "Error: boom\n    at main (app.js:3:9)");
    assert.equal(js.uncaught, undefined, "breaking on every exception doesn't say this one was uncaught");

    // No exceptionInfo: what the stopped event said.
    assert.deepEqual(describeException({ stopped: { text: "NullReferenceException" }, info: null }), { text: "NullReferenceException" });
    assert.equal(describeException({ stopped: {} }).text, "an exception");
});

test("pending runs go once the turn carrying them succeeds, and a failed turn loses none", () => {
    const p = new PendingRuns();
    p.add(run("npm test"));
    const failed = p.take();
    assert.deepEqual(failed.runs.map((r) => r.command), ["npm test"]);
    // (no commit: the turn failed)
    p.add(run("npm run build"));
    const ok = p.take();
    assert.deepEqual(ok.runs.map((r) => r.command), ["npm test", "npm run build"]);
    p.add(run("git status")); // while the turn runs
    ok.commit();
    assert.deepEqual(p.take().runs.map((r) => r.command), ["git status"]);
});

test("past the cap the oldest runs go, and the next look says how many", () => {
    const p = new PendingRuns(2);
    for (const c of ["a", "b", "c", "d"]) { p.add(run(c)); }
    const t = p.take();
    assert.deepEqual(t.runs.map((r) => r.command), ["c", "d"]);
    assert.equal(t.skipped, 2);
    t.commit();
    const after = p.take();
    assert.deepEqual([after.runs.length, after.skipped], [0, 0]);
});

test("a run shown, then dropped for room while its turn ran, isn't counted as missed", () => {
    const p = new PendingRuns(2);
    p.add(run("a"));
    p.add(run("b"));
    const t = p.take();
    p.add(run("c")); // "a" goes for room, but the mind is reading it now
    t.commit();
    const next = p.take();
    assert.deepEqual(next.runs.map((r) => r.command), ["c"]);
    assert.equal(next.skipped, 0);
});

test("runs dropped while a turn failed are still counted", () => {
    const p = new PendingRuns(1);
    p.add(run("a"));
    p.take(); // fails: no commit
    p.add(run("b"));
    p.add(run("c"));
    const t = p.take();
    assert.deepEqual(t.runs.map((r) => r.command), ["c"]);
    assert.equal(t.skipped, 2);
});
