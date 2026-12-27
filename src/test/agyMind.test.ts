import * as path from "node:path";
import * as os from "node:os";
import * as fs from "node:fs";
import * as assert from "node:assert/strict";
import { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { parseAgyModels } from "../agyCli";
import { agentDefinition, AGY_TOOLS, AgyMind, agyMcpConfig, buildAgyArgs, describeAgyFailure, isAgyModelFailure, isEffortConflict } from "../agyMind";
import { DocSnapshot, PerceptionWriter, SensorState } from "../perception";

const quiet = () => { /* no log */ };
const tick = () => new Promise((r) => setImmediate(r));
const MODELS = parseAgyModels("gemini-4-neon-low\tGemini 4 Neon (Low)\ngemini-4-neon-high\tGemini 4 Neon (High)\ngemini-4-carbon-low\tGemini 4 Carbon (Low)\n");
const ANSWER = '{"expression":"reading","say":null,"notes":[]}';

// ---------- what agy is given ----------

test("agy's arguments: stream-json both ways, Euterpe as the agent, no prompts, the session's folder in its workspace", () => {
    const args = buildAgyArgs({ sessionDir: "/tmp/euterpe-1", model: "", effort: "", conversation: "" });
    assert.deepEqual(args, [
        "--input-format", "stream-json", "--output-format", "stream-json", "--agent", "euterpe", "--dangerously-skip-permissions", "--add-dir", "/tmp/euterpe-1",
    ]);
    const resumed = buildAgyArgs({ sessionDir: "S", model: "gemini-4-neon-low", effort: "low", conversation: "C" });
    assert.deepEqual(resumed.slice(-6), ["--model", "gemini-4-neon-low", "--effort", "low", "--conversation", "C"]);
});

test("the agent carries the system prompt and the toolset; the tools are eager", () => {
    const agent = agentDefinition("You are a writing companion.");
    assert.match(agent, /^---\nname: euterpe\ndescription: .+\ntools: \[view_file, .*read_url_content\]\n---\n\nYou are a writing companion\.$/);
    assert.ok(!AGY_TOOLS.some((t) => /subagent|browser|schedule|send_message/.test(t)), "nothing that works in the background");
    assert.deepEqual(agyMcpConfig("euterpe", "http://127.0.0.1:5/mcp", { Authorization: "Bearer x" }, ["propose_edit", "offer_edit"]), {
        mcpServers: { euterpe: { serverUrl: "http://127.0.0.1:5/mcp", headers: { Authorization: "Bearer x" }, tools: { propose_edit: { eager: true }, offer_edit: { eager: true } } } },
    });
});

test("agy's failures, told apart and explained", () => {
    const unknown = 'invalid model selection (--model "gemini-9" --effort ""): model gemini-9 is not recognized as a known model or custom model in settings\nAvailable models:\n  Gemini 4 Neon (Low)';
    const conflict = 'invalid model selection (--model "gemini-4-neon-low" --effort "xhigh"): --model gemini-4-neon-low conflicts with --effort=xhigh';
    assert.ok(isAgyModelFailure(unknown) && !isEffortConflict(unknown));
    assert.ok(isEffortConflict(conflict) && !isAgyModelFailure(conflict));
    assert.equal(describeAgyFailure({ status: "ERROR", error: unknown }, false), "Antigravity can't run Euterpe's mind on gemini-9. Pick another with Euterpe: Choose Model.");
    assert.match(describeAgyFailure({ status: "ERROR", error: "authentication required" }, false), /couldn't sign in to Antigravity: run `agy` in a terminal/);
    assert.equal(describeAgyFailure({ status: "ERROR", error: "Quota exceeded for this account.\nDetails…" }, false), "Quota exceeded for this account.");
    assert.match(describeAgyFailure({ status: "CANCELED" }, true), /stuck/);
    assert.equal(describeAgyFailure({ status: "CANCELED" }, false), "Euterpe's turn failed (CANCELED).");
});

// ---------- the turns, against a fake agy ----------

class FakeAgy extends EventEmitter {
    stdin = new PassThrough();
    stdout = new PassThrough();
    stderr = new PassThrough();
    turns: string[] = [];
    killed = false;
    private buf = "";

    constructor(readonly args: string[]) {
        super();
        this.stdin.setEncoding("utf8");
        this.stdin.on("data", (chunk: string) => {
            this.buf += chunk;
            let nl: number;
            while ((nl = this.buf.indexOf("\n")) >= 0) {
                const msg = JSON.parse(this.buf.slice(0, nl));
                this.buf = this.buf.slice(nl + 1);
                assert.equal(msg.event, "user");
                this.turns.push(msg.message.content);
                this.emit("turn");
            }
        });
        // agy ends its last turn and exits once its stdin is closed
        this.stdin.on("end", () => { if (!this.killed) { this.emit("exit", 0); } });
    }

    arg(flag: string): string | undefined {
        const at = this.args.indexOf(flag);
        return at < 0 ? undefined : this.args[at + 1];
    }

    send(obj: object): void {
        this.stdout.write(JSON.stringify(obj) + "\n");
    }

    init(conversation = "conv-1", extra: object = {}): void {
        this.send({ event: "init", conversation_id: conversation, init: { permission_mode: "always-proceed", ...extra } });
    }

    step(step: object): void {
        this.send({ event: "step_update", step_update: { state: "DONE", ...step } });
    }

    reply(response: string, conversation = "conv-1"): void {
        this.send({ event: "result", result: { conversation_id: conversation, status: "SUCCESS", response } });
    }

    fail(error: string, conversation = "conv-1"): void {
        this.send({ event: "result", result: { conversation_id: conversation, status: "ERROR", response: "", error } });
    }

    kill(): boolean {
        this.killed = true;
        this.emit("exit", null);
        return true;
    }
}

function harness(opts: { model?: string; effort?: string; compactWindow?: number; sessionDir?: string } = {}) {
    const procs: FakeAgy[] = [];
    let lines = ["Hello.", "", "Second paragraph."];
    const writer = new PerceptionWriter({ largeChangeRatio: 1 });
    const snapshot = (): DocSnapshot => ({
        key: "k", name: "post.md", languageId: "markdown", workspace: "W", dirty: false,
        lines, cursor: { line: 0, character: 0 }, selection: null,
    });
    const state = (): SensorState => ({
        now: new Date(), focused: true, unfocusedMs: null, sinceLastEditMs: 1000, sinceLastSaveMs: null,
        activity: Array.from({ length: 12 }, () => ({ added: 0, removed: 0 })),
    });
    const events: string[] = [];
    const logs: string[] = [];
    const mind = new AgyMind({
        agyPath: "agy", model: opts.model ?? "", effort: opts.effort ?? "low", models: MODELS, memoryDir: "M", sessionDir: opts.sessionDir ?? "S",
        compactWindow: opts.compactWindow, log: (m) => logs.push(m), debug: false,
        perceive: (reason) => writer.render(reason, snapshot(), state()),
        invalidate: () => writer.invalidate(),
        spawnProcess: (_cmd, args, cwd) => {
            assert.equal(cwd, "M", "the mind runs in Euterpe's home");
            const p = new FakeAgy(args);
            procs.push(p);
            return p as unknown as ChildProcess;
        },
    });
    for (const e of ["response", "turn-error", "restarted", "died", "compacted", "model-refused", "restricted"]) {
        mind.on(e, (...a: unknown[]) => events.push(`${e}:${a.map(String).join(",")}`));
    }
    return { mind, procs, events, logs, writer, edit(newLines: string[]) { lines = newLines; } };
}

/** The mind started, its first look answered. */
async function started(h: ReturnType<typeof harness>): Promise<void> {
    h.mind.start();
    const first = h.mind.requestPerception("session_start");
    await tick();
    h.procs[0].init();
    h.procs[0].reply(ANSWER);
    await first;
}

test("a turn: sent as a user message, answered by the result, committed", async () => {
    const h = harness({ model: "gemini-4-neon", effort: "low" });
    h.mind.start();
    const p = h.mind.requestPerception("session_start");
    await tick();
    assert.equal(h.procs.length, 1);
    assert.equal(h.procs[0].arg("--model"), "gemini-4-neon-low", "the model's slug for the effort");
    assert.equal(h.procs[0].arg("--effort"), undefined);
    assert.match(h.procs[0].turns[0], /^<euterpe:perception reason="session_start">/);
    h.procs[0].init();
    h.procs[0].step({ step_type: "agent_response", usage: { input_tokens: 4000, cache_read_tokens: 0 } });
    h.procs[0].reply('{"expression":"happy","say":"Hi!","notes":[],"action":"wave"}');
    assert.deepEqual(await p, { expression: "happy", say: "Hi!", notes: [], action: "wave" });
    assert.ok(h.writer.hasSeen("k"), "committed on success");
    h.mind.dispose(true);
});

test("pictures the writer pasted: agy takes only words, so they go as files in the session's folder", async () => {
    const sessionDir = fs.mkdtempSync(path.join(os.tmpdir(), "euterpe-agy-"));
    try {
        const h = harness({ sessionDir });
        await started(h);
        void h.mind.sendChat("What's this?", [{ mimeType: "image/png", data: "AAAA" }, { mimeType: "image/jpeg", data: "BBBB" }]);
        await tick();
        const sent = h.procs[0].turns[1], files = [path.join(sessionDir, "pictures", "1.png"), path.join(sessionDir, "pictures", "2.jpg")];
        assert.match(sent, /What's this\?\n<\/euterpe:chat>\n\[What the writer pasted with that, as image files: open each one/);
        assert.ok(sent.endsWith(files.join("\n")), sent);
        assert.deepEqual(files.map((f) => fs.readFileSync(f).toString("base64")), ["AAAA", "BBBB"]);
        h.mind.dispose(true);
    } finally {
        fs.rmSync(sessionDir, { recursive: true, force: true });
    }
});

test("a model switch: agy starts again on it once the turn in flight is done, on the same conversation", async () => {
    const h = harness({ model: "gemini-4-neon" });
    await started(h);
    h.edit(["Hello there.", "", "Second paragraph."]);
    const look = h.mind.requestPerception("pause");
    await tick();
    assert.equal(await h.mind.setModel("gemini-4-carbon"), null);
    assert.equal(h.procs.length, 1, "not while a turn is in flight");
    h.procs[0].reply(ANSWER);
    await look;
    await tick();
    assert.equal(h.procs.length, 2);
    assert.equal(h.procs[1].arg("--model"), "gemini-4-carbon-low");
    assert.equal(h.procs[1].arg("--conversation"), "conv-1");
    // the next turn goes to the new agy
    void h.mind.sendChat("Better?");
    await tick();
    assert.equal(h.procs[0].turns.length, 2);
    assert.equal(h.procs[1].turns.length, 1);
    assert.match(h.procs[1].turns[0], /<euterpe:chat>\nBetter\?\n<\/euterpe:chat>$/);
    h.mind.dispose(true);
});

test("a model Antigravity doesn't offer is refused at once, and the mind stays where it was", async () => {
    const h = harness({ model: "gemini-4-neon" });
    await started(h);
    assert.equal(await h.mind.setModel("gemini-9"), "Antigravity doesn't offer gemini-9.");
    assert.equal(h.mind.model, "gemini-4-neon");
    assert.equal(h.procs.length, 1);
    h.mind.dispose(true);
});

test("a model agy can't run: back to the one before, and the turn again", async () => {
    const h = harness({ model: "gemini-4-neon" });
    await started(h);
    // (Antigravity lists it, but this account can't run it)
    await h.mind.setModel("gemini-4-carbon");
    await tick();
    assert.equal(h.procs.length, 2);
    const chat = h.mind.sendChat("Hi?");
    await tick();
    h.procs[1].fail('invalid model selection (--model "gemini-4-carbon-low" --effort ""): model gemini-4-carbon-low is not recognized as a known model or custom model in settings', "");
    h.procs[1].emit("exit", 1);
    await tick();
    assert.ok(h.events.includes("model-refused:gemini-4-carbon,gemini-4-neon"));
    assert.equal(h.procs.length, 3);
    assert.equal(h.procs[2].arg("--model"), "gemini-4-neon-low");
    assert.equal(h.procs[2].arg("--conversation"), "conv-1", "the conversation it had");
    assert.equal(h.procs[2].turns.length, 1, "the turn again");
    h.procs[2].reply('{"expression":"neutral","say":"Hi.","notes":[]}');
    assert.equal((await chat)?.say, "Hi.");
    h.mind.dispose(true);
});

test("a model that takes no effort: agy runs again without one, and the turn goes again", async () => {
    const h = harness({ model: "", effort: "xhigh" });
    h.mind.start();
    const p = h.mind.requestPerception("session_start");
    await tick();
    assert.equal(h.procs[0].arg("--effort"), "xhigh");
    h.procs[0].fail('invalid model selection (--model "" --effort "xhigh"): --model gemini-4-neon-low conflicts with --effort=xhigh', "");
    h.procs[0].emit("exit", 1);
    await tick();
    assert.equal(h.procs.length, 2);
    assert.equal(h.procs[1].arg("--effort"), undefined);
    assert.equal(h.procs[1].turns.length, 1);
    h.procs[1].init();
    h.procs[1].reply(ANSWER);
    assert.equal((await p)?.expression, "reading");
    assert.ok(!h.events.some((e) => e.startsWith("died")));
    h.mind.dispose(true);
});

test("a conversation past the context size is summarized before the next turn", async () => {
    const h = harness({ compactWindow: 120_000 });
    await started(h);
    h.edit(["Hello there.", "", "Second paragraph."]);
    const look = h.mind.requestPerception("pause");
    await tick();
    h.procs[0].step({ step_type: "agent_response", usage: { input_tokens: 3_000, cache_read_tokens: 90_000 } });
    h.procs[0].reply(ANSWER);
    await look;
    await tick();
    assert.equal(h.procs[0].turns.at(-1), "/compact");
    // a chat waits for the summary
    const chat = h.mind.sendChat("Still there?");
    await tick();
    assert.equal(h.procs[0].turns.length, 3);
    h.procs[0].step({ step_type: "checkpoint", usage: { input_tokens: 3_000, cache_read_tokens: 2_000 } });
    h.procs[0].send({ event: "result", result: { conversation_id: "conv-1", status: "SUCCESS", response: "" } });
    await tick();
    assert.ok(h.events.includes("compacted:"));
    assert.equal(h.procs[0].turns.length, 4);
    assert.match(h.procs[0].turns[3], /<document>/, "the whole document again");
    h.procs[0].reply('{"expression":"happy","say":"Here.","notes":[]}');
    assert.equal((await chat)?.say, "Here.");
    h.mind.dispose(true);
});

test("a summary agy makes by itself, mid-turn: the next view is full", async () => {
    const h = harness();
    await started(h);
    h.edit(["Hello there.", "", "Second paragraph."]);
    const look = h.mind.requestPerception("pause");
    await tick();
    h.procs[0].step({ step_type: "checkpoint" });
    h.procs[0].reply(ANSWER);
    await look;
    assert.ok(h.events.includes("compacted:"));
    h.edit(["Hello there, you.", "", "Second paragraph."]);
    void h.mind.requestPerception("pause");
    await tick();
    assert.match(h.procs[0].turns.at(-1)!, /<document>/);
    h.mind.dispose(true);
});

test("a stuck turn: agy is stopped, the turn fails, and agy comes back on the same conversation", async () => {
    const h = harness();
    await started(h);
    const chat = h.mind.sendChat("Are you there?");
    await tick();
    (h.mind as unknown as { interruptTurn(): void }).interruptTurn();
    assert.equal(await chat, null);
    assert.ok(h.events.some((e) => /^turn-error:.*stuck.*,chat$/.test(e)));
    assert.equal(h.procs.length, 2);
    assert.equal(h.procs[1].arg("--conversation"), "conv-1");
    assert.ok(!h.events.some((e) => e.startsWith("restarted")), "not a crash");
    h.mind.dispose(true);
});

test("agy crashing after it answered comes back on the conversation; before any answer, the mind ends", async () => {
    const h = harness();
    await started(h);
    h.procs[0].emit("exit", 3);
    await new Promise((r) => setTimeout(r, 1100));
    assert.ok(h.events.includes("restarted:1"));
    assert.equal(h.procs[1].arg("--conversation"), "conv-1");
    h.procs[1].emit("exit", 3);
    assert.ok(h.events.some((e) => e.startsWith("died:Euterpe's mind (agy) exited with code 3 before answering.")));
    h.mind.dispose(true);
});

test("signed out: the mind ends, saying how to sign in", async () => {
    const h = harness();
    h.mind.start();
    void h.mind.requestPerception("session_start");
    await tick();
    h.procs[0].fail("authentication required", "");
    assert.ok(h.events.some((e) => /^died:.*sign in to Antigravity/.test(e)));
    h.mind.dispose(true);
});

test("an agy that won't skip its permission prompts is reported", async () => {
    const h = harness();
    h.mind.start();
    void h.mind.requestPerception("session_start");
    await tick();
    h.procs[0].init("conv-1", { permission_mode: "request-review" });
    await tick();
    assert.ok(h.events.includes("restricted:request-review"));
    h.mind.dispose(true);
});
