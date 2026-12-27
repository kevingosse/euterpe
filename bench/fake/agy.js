// A stand-in for the Antigravity CLI, as Euterpe runs it: `agy --version`, `agy models`, and the mind
// (`agy --input-format stream-json --output-format stream-json --agent euterpe …`). The mind speaks
// agy's stream-json; each turn's answer comes from the bench (the scenario, or the reviewer at the
// mind's controls), and the tools it calls are the extension's own, over its MCP server, as the
// session's .agents/mcp_config.json says. How this "installation" behaves is in the note that stands
// in for the executable (BENCH_EXE): its version, whether it's signed in, the models it lists.
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const readline = require("readline");

const note = (() => { try { return JSON.parse(fs.readFileSync(process.env.BENCH_EXE, "utf8")); } catch { return {}; } })();
const args = process.argv.slice(2);
const MODELS = note.models || [];
const LEVELS = ["minimal", "low", "medium", "high", "xhigh", "max"];

if (args[0] === "--version") {
    process.stdout.write(`${note.version || "1.5.28"}\n`);
    process.exit(0);
}
if (args[0] === "models") {
    if (note.signedIn === false) { process.stderr.write("Error: authentication required: run agy to sign in.\n"); process.exit(1); }
    process.stdout.write(`Fetching available models...\n${MODELS.map((m) => `${m.id}\t${m.name}`).join("\n")}\n`);
    process.exit(0);
}
if (!args.includes("--input-format")) {
    process.stderr.write("The bench's agy only plays --version, models and the stream-json mind.\n");
    process.exit(2);
}

// ---------- the mind ----------
const arg = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const conversation = arg("--conversation") || crypto.randomUUID();
const chosen = arg("--model") || "";
const effort = arg("--effort") || "";
const level = (slug) => LEVELS.find((l) => slug.endsWith(`-${l}`));
// What agy runs: the slug asked for, or its default (its first model) at the effort asked for.
const model = chosen || (MODELS.find((m) => level(m.id) === effort) || MODELS[0] || { id: "gemini" }).id;

// The session's .agents/ folder, in the folder Euterpe adds to agy's workspace.
const agents = path.join(arg("--add-dir") || process.cwd(), ".agents");
const read = (f) => { try { return fs.readFileSync(f, "utf8"); } catch { return null; } };
const agent = read(path.join(agents, "agents", `${arg("--agent") || "default"}.md`));
const mcp = (() => { try { return JSON.parse(read(path.join(agents, "mcp_config.json"))); } catch { return null; } })();
const server = mcp?.mcpServers && Object.entries(mcp.mcpServers)[0];

const ws = new WebSocket(`ws://127.0.0.1:${process.env.BENCH_PORT}/ws?role=proc&run=${encodeURIComponent(process.env.BENCH_RUN)}&kind=agy`);
const outbox = [];
let open = false;
function send(msg) { const line = JSON.stringify({ to: "host", run: process.env.BENCH_RUN, msg }); if (open) { ws.send(line); } else { outbox.push(line); } }
ws.addEventListener("open", () => { open = true; for (const l of outbox.splice(0)) { ws.send(l); } });
ws.addEventListener("close", () => process.exit(0));
ws.addEventListener("error", () => { });

const waiting = new Map();
ws.addEventListener("message", (e) => {
    let env;
    try { env = JSON.parse(String(e.data)); } catch { return; }
    const m = env.msg || {};
    if (m.type === "reply") { const w = waiting.get(m.turnId); if (w) { waiting.delete(m.turnId); w(m); } }
    if (m.type === "exit") { process.exit(m.code ?? 0); }
});
const ask = (id, msg) => new Promise((r) => { waiting.set(id, r); send(msg); });

function emit(event, body) { process.stdout.write(JSON.stringify({ event, ...body }) + "\n"); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let step = 0;
const stepUpdate = (s) => emit("step_update", { step_update: { conversation_id: conversation, step_index: step++, state: "DONE", ...s } });

/** What stops agy before its first turn: a model it doesn't know or one that takes no effort, no sign-in. */
function refusal() {
    if (note.signedIn === false) { return "authentication required: run agy to sign in"; }
    const selection = `invalid model selection (--model "${chosen}" --effort "${effort}"): `;
    if (chosen && !MODELS.some((m) => m.id === chosen)) {
        return `${selection}model ${chosen} is not recognized as a known model or custom model in settings\nAvailable models:\n${MODELS.map((m) => `  ${m.name}`).join("\n")}`;
    }
    if (effort && level(model) && level(model) !== effort) { return `${selection}--model ${model} conflicts with --effort=${effort}`; }
    return null;
}
const refused = refusal();

send({
    type: "proc-hello", kind: "agy-mind", pid: process.pid, args, cwd: process.cwd(), model,
    systemPrompt: agent ? agent.replace(/^---[\s\S]*?---\s*/, "") : null, settings: agent, mcp,
    env: { AGY_CLI_DISABLE_AUTO_UPDATE: process.env.AGY_CLI_DISABLE_AUTO_UPDATE || null },
});

async function mcpCall(method, params) {
    if (!server) { return { error: "no MCP server" }; }
    const res = await fetch(server[1].serverUrl, {
        method: "POST",
        headers: { ...(server[1].headers || {}), "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method, params }),
    });
    return res.json();
}

// What the mind is given (for the bench's view of it): the agent's tools, and the extension's over MCP.
const builtin = /^tools:\s*\[(.*)\]/m.exec(agent || "")?.[1].split(",").map((s) => s.trim()).filter(Boolean) || [];
setTimeout(async () => {
    try {
        const listed = await mcpCall("tools/list", {});
        send({ type: "mind-info", tools: listed?.result?.tools || [], builtin });
    } catch { /* no tools to show */ }
}, 300);

if (!refused) {
    emit("init", { conversation_id: conversation, init: { model, cwd: process.cwd(), agent: arg("--agent"), tools: builtin, permission_mode: note.permissionMode || (args.includes("--dangerously-skip-permissions") ? "always-proceed" : "request-review") } });
}

let turnSeq = 0, context = 21_000;
const usage = (input) => ({ input_tokens: 900, output_tokens: 64, thinking_tokens: 120, cache_read_tokens: Math.max(0, input - 900), total_tokens: input + 184 });
const result = (status, response, error) => emit("result", { result: { conversation_id: refused ? "" : conversation, status, response, ...(error ? { error } : {}), num_turns: turnSeq, usage: usage(context) } });

async function turn(text) {
    if (refused) {
        result("ERROR", "", refused);
        await sleep(50);
        process.exit(1);
    }
    stepUpdate({ step_type: "user_input" });
    if (text.trim() === "/compact") {
        // agy summarizes the conversation: a checkpoint, and a result with nothing to say
        await sleep(400);
        context = 14_000;
        stepUpdate({ step_type: "checkpoint", usage: usage(context) });
        result("SUCCESS", "");
        send({ type: "mind-info", compacted: true });
        return;
    }
    const turnId = `t${++turnSeq}-${process.pid}`;
    const { reply = {} } = await ask(turnId, { type: "mind-turn", api: "antigravity", turnId, text, model, effort: level(model) ? "" : effort });
    for (const l of [].concat(reply.stderr || [])) { process.stderr.write(`${l}\n`); }
    if (reply.crash !== undefined) { await sleep(50); process.exit(reply.crash); }
    if (reply.delay) { await sleep(reply.delay); }
    // (`context`: how full the conversation is after this turn, in tokens: past Euterpe's window, it summarizes)
    if (reply.context) { context = reply.context; } else { context += 1_400; }
    for (const t of reply.tools || []) {
        const name = `mcp_euterpe_${t.name}`;
        stepUpdate({ state: "ACTIVE", step_type: "tool", tool_name: name, tool_info: { name, parameters: t.args || {} } });
        let content = "", isError = false;
        try {
            const r = await mcpCall("tools/call", { name: t.name, arguments: t.args || {} });
            content = (r?.result?.content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n") || JSON.stringify(r?.error || r);
            isError = !!r?.result?.isError || !!r?.error;
        } catch (err) { content = String(err.message); isError = true; }
        stepUpdate({ step_type: "tool", tool_name: name, tool_info: { name, parameters: t.args || {}, ...(isError ? { error: content } : { output: content }) } });
        send({ type: "mind-info", toolResult: { name: t.name, args: t.args, content, isError } });
    }
    if (reply.compact) { stepUpdate({ step_type: "checkpoint", usage: usage(14_000) }); context = 14_000; }
    if (reply.error !== undefined) {
        stepUpdate({ step_type: "error_message", error: reply.error });
        result("ERROR", "", reply.error);
        return;
    }
    const out = reply.raw !== undefined ? reply.raw : JSON.stringify({ expression: reply.expression || "neutral", say: reply.say ?? null, notes: reply.notes || [], action: reply.action ?? null });
    stepUpdate({ state: "ACTIVE", step_type: "agent_response", text_delta: out });
    stepUpdate({ step_type: "agent_response", text_delta: "\n", usage: usage(context) });
    result("SUCCESS", out);
}

const queue = [];
let busy = false, closed = false;
async function pump() {
    if (busy) { return; }
    busy = true;
    while (queue.length) {
        const job = queue.shift();
        try { await job(); } catch (err) { process.stderr.write(`bench agy: ${err.stack || err}\n`); }
    }
    busy = false;
    if (closed) { process.exit(0); }
}

readline.createInterface({ input: process.stdin }).on("line", (line) => {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    // agy reads user messages only: anything else ends its session
    if (msg.event !== "user") { process.exit(1); }
    queue.push(() => turn(String(msg.message?.content ?? "")));
    void pump();
}).on("close", () => { closed = true; if (!busy) { setTimeout(() => process.exit(0), 100); } });
